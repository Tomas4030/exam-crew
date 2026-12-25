<?php
/**
 * Base de dados (PDO). SQLite por omissão; MySQL/MariaDB por configuração (dsn/user/pass).
 * Migrações versionadas em lib/migrations/NNN_nome.php. Cada migração aplicada fica registada em ba_meta('migration:<n>') e
 * aplicam-se todas as que faltam, por ordem; ba_meta('schema_version') é a maior aplicada.
 *
 * COMO REVERTER UMA MIGRAÇÃO: antes de aplicar migrações a uma base existente, em SQLite a biblioteca
 * copia o ficheiro para <ficheiro>.pre-v<versão>.bak (na mesma pasta fechada _dados/). Para reverter, pare o site
 * (enabled => false), apague os ficheiros .sqlite-wal, .sqlite-shm e .sqlite-journal que existirem (o SQLite aplicava-os à
 * cópia e podia estragá-la), substitua o ficheiro .sqlite por essa cópia e reponha a versão anterior do código.
 * Em MySQL/MariaDB faça uma cópia (mysqldump) antes de atualizar o código. As migrações não apagam dados.
 * ATENÇÃO: estas cópias contêm texto de respostas. O purge diário apaga-as ao fim de backup_keep_days (omissão 7, máximo 30).
 */

function ba_ensure_data_dir($dir)
{
    $dir = rtrim($dir, '/\\');
    if (!is_dir($dir)) {
        if (!@mkdir($dir, 0755, true) && !is_dir($dir)) {
            throw new RuntimeException('Não foi possível criar a pasta de dados.');
        }
    }
    ba_close_data_dir($dir);
}

/** Fecha à web uma pasta de dados que já existe (criada à mão para o config.php, por exemplo). Não cria a pasta. */
function ba_close_data_dir($dir)
{
    $dir = rtrim($dir, '/\\');
    if (!is_dir($dir)) {
        return;
    }
    if (!is_file($dir . '/.htaccess')) {
        @file_put_contents($dir . '/.htaccess',
            "Require all denied\n<IfModule !mod_authz_core.c>\nDeny from all\n</IfModule>\n");
    }
    if (!is_file($dir . '/index.html')) {
        @file_put_contents($dir . '/index.html', '');
    }
}

function &ba_db_holder()
{
    static $h = array('pdo' => null);
    return $h;
}

function ba_db_reset()
{
    $h = &ba_db_holder();
    $h['pdo'] = null;
}

/** Devolve a ligação PDO (migra se necessário). */
function ba_db()
{
    $h = &ba_db_holder();
    if ($h['pdo'] !== null) {
        return $h['pdo'];
    }
    $cfg = ba_config();
    ba_ensure_data_dir($cfg['data_dir']);
    $dsn = $cfg['dsn'];
    if (!$dsn) {
        $dsn = 'sqlite:' . rtrim($cfg['data_dir'], '/\\') . '/bomaluno.sqlite';
    }
    $opts = array(
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_TIMEOUT => 5,
    );
    $isMysql = strpos($dsn, 'mysql:') === 0;
    if ($isMysql) {
        $opts[PDO::ATTR_EMULATE_PREPARES] = false;
        if (defined('PDO::MYSQL_ATTR_FOUND_ROWS')) {
            $opts[PDO::MYSQL_ATTR_FOUND_ROWS] = true;
        }
    }
    $pdo = new PDO($dsn, $cfg['user'], $cfg['pass'], $opts);
    if ($isMysql) {
        $pdo->exec("SET NAMES utf8mb4");
    } else {
        $pdo->exec('PRAGMA busy_timeout = 5000');
        // WAL: ler não espera por quem grava e cada gravação não espera pelo disco. Sem isto, 60 alunos ao mesmo tempo
        // esgotam os 5 s de espera (ensaio de carga da fase O). Fica no ficheiro; numa pasta de rede, pôr sqlite_wal => false.
        try {
            $wal = !empty($cfg['sqlite_wal']);
            $mode = strtolower((string)$pdo->query('PRAGMA journal_mode')->fetchColumn());
            if ($wal !== ($mode === 'wal') && $mode !== 'memory') {
                $mode = strtolower((string)$pdo->query('PRAGMA journal_mode = ' . ($wal ? 'WAL' : 'DELETE'))->fetchColumn());
            }
            if ($mode === 'wal') {
                $pdo->exec('PRAGMA synchronous = NORMAL');
            }
        } catch (PDOException $e) {
            // outro pedido está a usar a base: continua no modo atual e o próximo pedido tenta de novo
        }
        // O texto apagado (purge) tem de desaparecer dos bytes do ficheiro, não só da tabela: as páginas libertadas são
        // sobrescritas com zeros. Tem de estar ativo em CADA ligação (não persiste no ficheiro).
        $pdo->exec('PRAGMA secure_delete = ON');
    }
    ba_migrate($pdo, $dsn);
    $h['pdo'] = $pdo;
    return $pdo;
}

function ba_driver($pdo = null)
{
    if ($pdo === null) {
        $pdo = ba_db();
    }
    return $pdo->getAttribute(PDO::ATTR_DRIVER_NAME);
}

/**
 * Abre uma transação de escrita. Em SQLite reserva logo a vez de gravar: uma transação que lê primeiro e grava depois é
 * recusada na hora, sem espera, se outro pedido gravar pelo meio. O UPDATE não muda nenhuma linha.
 */
function ba_begin($db)
{
    $db->beginTransaction();
    if (ba_driver($db) !== 'sqlite') {
        return;
    }
    try {
        $db->exec('UPDATE ba_meta SET v = v WHERE 0');
    } catch (PDOException $e) {
        $db->rollBack();
        throw $e;
    }
}

/**
 * Corre $fn e repete-a se o MySQL/MariaDB a anular por conflito com outra gravação (40001). Só para trabalho que está todo
 * dentro da sua transação: quando isto acontece, a transação já foi desfeita por inteiro.
 */
function ba_retry_conflict($fn)
{
    for ($i = 1; ; $i++) {
        try {
            return $fn();
        } catch (PDOException $e) {
            if ($i >= 4 || (string)$e->getCode() !== '40001') {
                throw $e;
            }
            usleep(random_int(5000, 30000) * $i);
        }
    }
}

function ba_exec($sql, $params = array())
{
    $st = ba_db()->prepare($sql);
    $st->execute($params);
    return $st;
}

function ba_row($sql, $params = array())
{
    $r = ba_exec($sql, $params)->fetch(PDO::FETCH_ASSOC);
    return $r === false ? null : $r;
}

function ba_rows($sql, $params = array())
{
    return ba_exec($sql, $params)->fetchAll(PDO::FETCH_ASSOC);
}

function ba_val($sql, $params = array())
{
    $v = ba_exec($sql, $params)->fetchColumn();
    return $v === false ? null : $v;
}

function ba_meta_get($k)
{
    return ba_val('SELECT v FROM ba_meta WHERE k = ?', array($k));
}

/** Atualiza ou insere (portável): UPDATE e, se nada mudou, INSERT. */
function ba_meta_set($k, $v)
{
    $st = ba_exec('UPDATE ba_meta SET v = ? WHERE k = ?', array((string)$v, $k));
    if ($st->rowCount() < 1) {
        try {
            ba_exec('INSERT INTO ba_meta (k, v) VALUES (?, ?)', array($k, (string)$v));
        } catch (PDOException $e) {
            ba_exec('UPDATE ba_meta SET v = ? WHERE k = ?', array((string)$v, $k));
        }
    }
}

// --- migrações ---------------------------------------------------------------

function ba_migration_files()
{
    $files = glob(__DIR__ . '/migrations/*.php');
    sort($files);
    return $files ? $files : array();
}

function ba_migration_sql($sql, $driver)
{
    $mysql = ($driver === 'mysql');
    return str_replace(
        array('{LONGTEXT}', '{ENGINE}'),
        array($mysql ? 'LONGTEXT' : 'TEXT', $mysql ? ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4' : ''),
        $sql
    );
}

/** Número de uma migração a partir do nome do ficheiro (NNN_nome.php). */
function ba_migration_number($file)
{
    return preg_match('/^(\d+)_/', basename($file), $m) ? (int)$m[1] : 0;
}

/** Regista (ou atualiza) uma chave de ba_meta; tolera a corrida de dois pedidos. */
function ba_migrate_meta_set($pdo, $k, $v)
{
    $u = $pdo->prepare('UPDATE ba_meta SET v = ? WHERE k = ?');
    $u->execute(array((string)$v, $k));
    if ($u->rowCount() < 1) {
        try {
            $i = $pdo->prepare('INSERT INTO ba_meta (k, v) VALUES (?, ?)');
            $i->execute(array($k, (string)$v));
        } catch (PDOException $e) {
            $u->execute(array((string)$v, $k));
        }
    }
}

/**
 * Cópia da base antes de migrar. Com WAL as últimas gravações podem estar só no -wal, por isso copiar o ficheiro não chega:
 * o VACUUM INTO (SQLite 3.27+) escreve uma cópia completa de um só instante. Em versões antigas passa o -wal para o
 * ficheiro e copia-o.
 */
function ba_copy_before_migration($pdo, $path, $bak)
{
    $part = $bak . '.' . getmypid() . '.parte';
    try {
        $pdo->exec('VACUUM INTO ' . $pdo->quote($part));
        if (@rename($part, $bak)) {
            return true;
        }
    } catch (PDOException $e) {
        // SQLite antigo ou base ocupada: tenta da outra forma
    }
    @unlink($part);
    try {
        $pdo->query('PRAGMA wal_checkpoint(TRUNCATE)')->fetchAll();
    } catch (PDOException $e) {
        error_log('[bomaluno] cópia antes de migrar: o -wal não passou todo para o ficheiro');
    }
    return @copy($path, $bak);
}

/**
 * Aplica TODAS as migrações que faltam, por ordem, mesmo que tenham número inferior ao da última aplicada
 * (por exemplo uma migração publicada depois de outras com número maior). Cada migração aplicada fica registada em
 * ba_meta('migration:<n>'). 'schema_version' continua a ser a maior aplicada.
 * Bases anteriores a este registo (sem nenhuma chave migration:*): consideram-se aplicadas as de número <= schema_version.
 * As migrações têm de ser idempotentes (CREATE ... IF NOT EXISTS; índices repetidos são tolerados). Idempotente.
 */
function ba_migrate($pdo, $dsn = '')
{
    $driver = $pdo->getAttribute(PDO::ATTR_DRIVER_NAME);
    $pdo->exec(ba_migration_sql(
        'CREATE TABLE IF NOT EXISTS ba_meta (k VARCHAR(64) NOT NULL PRIMARY KEY, v VARCHAR(255) NOT NULL){ENGINE}',
        $driver
    ));
    $st = $pdo->prepare('SELECT v FROM ba_meta WHERE k = ?');
    $st->execute(array('schema_version'));
    $cur = $st->fetchColumn();
    $st->closeCursor(); // uma leitura por fechar impede a cópia feita antes de migrar
    $legacy = $cur === false ? 0 : (int)$cur;

    $applied = array();
    foreach ($pdo->query("SELECT k FROM ba_meta WHERE k LIKE 'migration:%'")->fetchAll(PDO::FETCH_COLUMN) as $k) {
        $applied[(int)substr($k, 10)] = true;
    }
    $files = array();
    foreach (ba_migration_files() as $f) {
        $n = ba_migration_number($f);
        if ($n > 0) {
            $files[$n] = $f;
        }
    }
    ksort($files);
    // preenchimento retroativo: base sem registo por migração
    if (!$applied && $legacy > 0) {
        foreach ($files as $n => $f) {
            if ($n <= $legacy) {
                ba_migrate_meta_set($pdo, 'migration:' . $n, time());
                $applied[$n] = true;
            }
        }
    }
    $pending = array();
    foreach ($files as $n => $f) {
        if (!isset($applied[$n])) {
            $pending[$n] = $f;
        }
    }
    $maxApplied = $applied ? max(array_keys($applied)) : 0;
    if (!$pending) {
        if ($maxApplied !== $legacy) {
            ba_migrate_meta_set($pdo, 'schema_version', $maxApplied);
        }
        return $maxApplied;
    }
    // cópia de segurança antes de migrar uma base SQLite que já tinha migrações aplicadas. Guarda texto de respostas:
    // o purge apaga estas cópias ao fim de backup_keep_days (omissão 7, máximo 30).
    if ($driver === 'sqlite' && $maxApplied > 0 && strpos($dsn, 'sqlite:') === 0) {
        $path = substr($dsn, 7);
        if ($path !== ':memory:' && is_file($path)) {
            $bak = $path . '.pre-v' . $maxApplied . '.bak';
            if (ba_copy_before_migration($pdo, $path, $bak) && function_exists('ba_now')) {
                @touch($bak, ba_now());
            }
        }
    }
    foreach ($pending as $n => $f) {
        $m = include $f;
        if ((int)$m['version'] !== $n) {
            throw new RuntimeException('A migração ' . basename($f) . ' declara a versão ' . (int)$m['version'] . '.');
        }
        foreach ($m['up'] as $sql) {
            $sql = ba_migration_sql($sql, $driver);
            try {
                $pdo->exec($sql);
            } catch (PDOException $e) {
                // índices já criados por uma migração interrompida: ignorar
                if (stripos($sql, 'CREATE') === 0 && stripos($sql, 'INDEX') !== false
                    && (stripos($e->getMessage(), 'already exists') !== false || stripos($e->getMessage(), 'Duplicate key name') !== false)) {
                    continue;
                }
                throw $e;
            }
        }
        ba_migrate_meta_set($pdo, 'migration:' . $n, time());
        $maxApplied = max($maxApplied, $n);
        ba_migrate_meta_set($pdo, 'schema_version', $maxApplied);
    }
    return $maxApplied;
}
