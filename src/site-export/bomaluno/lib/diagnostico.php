<?php
/**
 * Diagnóstico da configuração (só linha de comandos: php lib/cli.php diagnostico [--rede] [--json]).
 *  - Só lê: não cria nem migra a base, não escreve em _dados e nunca envia emails.
 *  - Nunca imprime credenciais, endereços de email, nomes de servidores nem o DSN: só se estão preenchidos e se funcionam.
 *  - Sem --rede não sai do servidor (exceto a ligação ao MySQL configurado). Com --rede liga ao SMTP (até à autenticação) e
 *    pede as chaves públicas do Google.
 * Corre também com enabled => false, para se confirmar tudo antes de ligar.
 */

/** Lista de {area, level: ok|desligado|aviso|erro, text}. */
function ba_diag($net = false)
{
    $out = array();
    $add = function ($area, $level, $text) use (&$out) {
        $out[] = array('area' => $area, 'level' => $level, 'text' => $text);
    };
    $c = ba_config();

    // servidor
    $add('PHP', PHP_VERSION_ID >= 70400 ? 'ok' : 'erro', 'versão ' . PHP_MAJOR_VERSION . '.' . PHP_MINOR_VERSION . (PHP_VERSION_ID >= 70400 ? '' : ' (é preciso 7.4 ou mais)'));
    $mysql = is_string($c['dsn']) && strpos($c['dsn'], 'mysql:') === 0;
    foreach (array('pdo', $mysql ? 'pdo_mysql' : 'pdo_sqlite', 'openssl', 'zlib', 'json') as $x) {
        if (!extension_loaded($x)) {
            $add('PHP', 'erro', 'falta a extensão ' . $x);
        }
    }
    $add('Modo de teste', empty($c['test_mode']) ? 'ok' : 'erro', empty($c['test_mode']) ? 'desligado' : 'test_mode está ligado: nunca em produção');
    if (!empty($c['allow_synthetic_simulation'])) {
        $add('Modo de teste', 'erro', 'allow_synthetic_simulation está ligado: nunca em produção');
    }
    $add('Treino', empty($c['enabled']) ? 'desligado' : 'ok', empty($c['enabled']) ? 'enabled => false: a API responde 503' : 'ligado');

    // catálogo
    try {
        $n = count(ba_catalog_root()['subjects']);
        $add('Catálogo', $n > 0 ? 'ok' : 'erro', $n . ' disciplinas');
    } catch (Throwable $e) {
        $add('Catálogo', 'erro', 'não se consegue ler (' . get_class($e) . ')');
    }

    // base de dados: sem ba_db(), que criava e migrava
    $last = null;
    $users = null;
    try {
        $file = null;
        if (!$mysql) {
            $file = is_string($c['dsn']) && strpos($c['dsn'], 'sqlite:') === 0 ? substr($c['dsn'], 7) : rtrim($c['data_dir'], '/\\') . '/bomaluno.sqlite';
        }
        if ($file !== null && !is_file($file)) {
            $dir = dirname($file);
            $w = is_dir($dir) ? is_writable($dir) : is_writable(dirname($dir)); // a pasta de dados também se cria sozinha
            $add('Base de dados', $w ? 'aviso' : 'erro', $w ? 'SQLite ainda por criar (cria-se no primeiro pedido)' : 'a pasta de dados não deixa escrever');
        } else {
            $pdo = $mysql
                ? new PDO($c['dsn'], $c['user'], $c['pass'], array(PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_TIMEOUT => 5))
                : new PDO('sqlite:' . $file, null, null, array(PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_TIMEOUT => 5));
            $kind = $mysql ? 'MySQL/MariaDB' : 'SQLite';
            try {
                $m = $pdo->query("SELECT k, v FROM ba_meta WHERE k IN ('schema_version', 'last_purge')")->fetchAll(PDO::FETCH_KEY_PAIR);
                $have = isset($m['schema_version']) ? (int)$m['schema_version'] : 0;
                $last = isset($m['last_purge']) ? (int)$m['last_purge'] : null;
                $want = 0;
                foreach (glob(__DIR__ . '/migrations/*.php') ?: array() as $f) {
                    $want = max($want, (int)basename($f));
                }
                $add('Base de dados', $have === $want ? 'ok' : 'aviso', $kind . ', versão ' . $have . ($have === $want ? '' : ' de ' . $want . ' (migra no próximo pedido; faça antes uma cópia)'));
            } catch (PDOException $e) {
                $add('Base de dados', 'aviso', $kind . ' responde; tabelas ainda por criar');
            }
            try {
                $users = array((int)$pdo->query('SELECT COUNT(*) FROM ba_users')->fetchColumn(),
                    (int)$pdo->query('SELECT COUNT(DISTINCT user_id) FROM ba_identities WHERE email_verified = 1')->fetchColumn());
            } catch (PDOException $e) {
                $users = null; // tabelas ainda por criar
            }
            if ($file !== null && (!is_writable($file) || !is_writable(dirname($file)))) {
                $add('Base de dados', 'erro', 'o ficheiro ou a pasta não deixa escrever');
            }
            $pdo = null;
        }
    } catch (Throwable $e) {
        $add('Base de dados', 'erro', 'não liga (' . get_class($e) . ', código ' . preg_replace('/[^A-Za-z0-9]/', '', (string)$e->getCode()) . ')');
    }
    $age = $last === null ? null : ba_now() - $last;
    $add('Limpeza dos 90 dias', $age === null || $age > 2 * 86400 ? 'aviso' : 'ok',
        $age === null ? 'ainda não correu' : 'última há ' . max(0, (int)floor($age / 3600)) . ' h' . ($age > 2 * 86400 ? ': agende «php lib/cli.php purge» todos os dias' : ''));

    // contas
    $on = ba_acc_enabled();
    $site = (string)ba_acc_cfg('site_url');
    $gid = (string)ba_acc_cfg('google_client_id');
    $ad = (string)ba_acc_cfg('mail_adapter');
    $smtp = ba_acc_cfg('mail_smtp');
    $add('Contas', $on ? 'ok' : 'desligado', $on ? 'ligadas (confirme a decisão sobre menores e proteção de dados)' : 'registo e entrada fechados (accounts_enabled)');
    if ($users !== null && $users[0] > 0) {
        $add('Contas', $on ? 'ok' : 'aviso', $users[0] . ' na base, ' . $users[1] . ' confirmadas' . ($on ? '' : ': com as contas fechadas, quem não tem sessão aberta não consegue entrar, exportar nem apagar os dados'));
    }
    $box = glob(rtrim($c['data_dir'], '/\\') . '/outbox/*.eml');
    if ($box && empty($c['test_mode'])) {
        $add('Email', 'aviso', count($box) . ' mensagens guardadas em _dados/outbox, nunca enviadas (têm nomes e emails de alunos)');
    }
    if ($on && !ba_acc_cfg('cookie_secure')) {
        $add('Contas', 'erro', 'cookie_secure está desligado: só para http local');
    }
    if ($on && $gid === '' && !ba_acc_email_ready()) {
        $add('Contas', 'erro', 'ligadas, mas sem Google nem envio de email ninguém se consegue registar');
    }
    // Endereço do site: usado nas ligações dos emails
    if ($site === '') {
        $add('Endereço do site', $on ? 'erro' : 'desligado', 'site_url por preencher: as ligações dos emails não abrem');
    } else {
        $okSite = preg_match('#^https://[a-z0-9.-]+(:\d+)?/?$#i', $site) === 1;
        $add('Endereço do site', $okSite ? 'ok' : 'erro', $okSite ? 'preenchido' : 'site_url tem de ser só https:// e o domínio, sem /exercicios');
    }
    // email
    $lv = $on ? 'erro' : 'desligado';
    if ($ad === 'smtp') {
        $miss = array();
        foreach (array('host', 'user', 'pass') as $k) {
            if ((string)$smtp[$k] === '') {
                $miss[] = $k;
            }
        }
        $add('Email', $smtp['host'] === '' ? 'erro' : ($miss ? 'aviso' : 'ok'), 'SMTP' . ($miss ? ', por preencher: ' . implode(', ', $miss) : ' preenchido'));
        if (!in_array($smtp['secure'], array('tls', 'ssl'), true)) {
            $add('Email', 'erro', "secure tem de ser 'tls' ou 'ssl': sem cifra a palavra-passe segue à vista");
        }
        if ($net && $smtp['host'] !== '') {
            $r = ba_acc_smtp_run($smtp, ba_acc_cfg('mail_from'), ba_acc_cfg('mail_from'), null);
            $add('Email', $r['ok'] ? 'ok' : 'erro', $r['ok'] ? 'o servidor aceitou a ligação' . ((string)$smtp['user'] !== '' ? ' e as credenciais' : '') . ' (nada foi enviado)'
                : 'o servidor falhou na etapa «' . $r['step'] . '»' . ($r['code'] !== '' ? ', código ' . $r['code'] : ''));
        }
    } elseif ($ad === 'mail') {
        $add('Email', 'aviso', 'usa a função mail() do PHP: as mensagens vão muitas vezes para o spam; prefira SMTP');
    } else {
        $add('Email', $gid !== '' && $on ? 'aviso' : $lv, "sem envio (mail_adapter '" . ($ad === 'file' ? 'file' : 'null') . "'): registo por email e recuperação fechados");
    }
    if ($ad === 'smtp' || $ad === 'mail') {
        $h = ba_acc_mail_host(ba_acc_cfg('mail_from'));
        $bad = $h === 'localhost' || preg_match('/(^|\.)(invalid|localhost|test|example|exemplo\.pt)$/', $h);
        $add('Email', $bad ? 'erro' : 'ok', $bad ? 'mail_from por preencher com um endereço do domínio' : 'remetente preenchido');
    }
    // Google
    if ($gid === '') {
        $add('Google', 'desligado', 'google_client_id por preencher: botão escondido');
    } else {
        $okG = preg_match('/^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/', $gid) === 1;
        $add('Google', $okG ? 'ok' : 'erro', $okG ? 'client id com a forma certa' . ($on ? '' : ' (contas desligadas: botão escondido)') : 'google_client_id não tem a forma de um client id');
        if ($net) {
            $f = ba_acc_cfg('google_jwks_file');
            $raw = is_string($f) && $f !== '' ? @file_get_contents($f) : ba_acc_jwks_fetch(trim((string)ba_acc_cfg('google_jwks_url')));
            $j = $raw === false ? null : json_decode($raw, true);
            $okJ = is_array($j) && !empty($j['keys']);
            $add('Google', $okJ ? 'ok' : 'erro', $okJ ? 'chaves públicas lidas' : 'não se consegue ler as chaves públicas (o alojamento bloqueia pedidos para fora?)');
        }
    }

    // inscrições, medição e publicidade
    $sg = ba_com_cfg('signup');
    $url = is_string($sg['url']) ? trim($sg['url']) : '';
    if (empty($sg['enabled'])) {
        $add('Inscrições', 'desligado', 'convite escondido (signup)');
    } else {
        $host = strtolower((string)parse_url($url, PHP_URL_HOST));
        $okU = preg_match('#^https://\S+$#i', $url) && strpos($host, '.') !== false && !preg_match('/(^|\.)(invalid|test|example|localhost)$/', $host);
        $add('Inscrições', $okU ? 'ok' : 'erro', $okU ? 'convite ligado; leva a campanha, a disciplina e a origem' : 'signup.url tem de ser o endereço https:// verdadeiro do formulário');
        if (empty($sg['params']['utm_campaign'])) {
            $add('Inscrições', 'aviso', 'falta params.utm_campaign: não se distingue esta campanha das outras');
        }
        if (!ba_com_cfg('metrics_enabled')) {
            $add('Inscrições', 'aviso', 'metrics_enabled está desligado: convites e cliques não são contados');
        }
    }
    $add('Medição', ba_com_cfg('metrics_enabled') ? 'ok' : 'desligado', ba_com_cfg('metrics_enabled') ? 'contadores diários agregados' : 'nada é contado (metrics_enabled)');
    $ads = ba_com_ads_public();
    $add('Publicidade', $ads['enabled'] ? 'aviso' : 'desligado', $ads['enabled'] ? 'ligada: só aparece se a página definir window.BA_AD_RENDER' : 'sem espaços');
    return $out;
}

/**
 * Cópia de segurança da base SQLite, coerente mesmo com o site a funcionar (VACUUM INTO: uma fotografia de um só instante).
 *  - Só lê a base: não a migra nem a limpa, por isso serve de cópia antes de migrar e corre também com enabled => false.
 *  - O texto que faria 90 dias enquanto a cópia existe (backup_keep_days) não segue nela; tudo o resto segue. Assim nenhuma
 *    cópia dentro do prazo guarda texto para lá da retenção. O purge apaga as cópias de _dados ao fim desse prazo.
 *  - Trabalha num ficheiro .parte e só lhe dá o nome final depois de limpo e verificado. Se o processo for morto, o resto
 *    (.parte e o respetivo -journal) sai na cópia ou no purge seguintes, ao fim de uma hora.
 * Devolve {file, bytes, text_left_out}.
 */
function ba_backup_copy($now)
{
    $c = ba_config();
    $dsn = is_string($c['dsn']) ? $c['dsn'] : '';
    if ($dsn !== '' && strpos($dsn, 'sqlite:') !== 0) {
        throw new RuntimeException('Esta cópia é só para SQLite. Em MySQL/MariaDB use mysqldump ou as cópias do alojamento.');
    }
    $dir = rtrim($c['data_dir'], '/\\');
    $src = $dsn !== '' ? substr($dsn, 7) : $dir . '/bomaluno.sqlite';
    if (!is_file($src)) {
        throw new RuntimeException('Ainda não há base de dados para copiar.');
    }
    $file = $dir . '/bomaluno.sqlite.copia-' . gmdate('Ymd-His', $now) . '.bak';
    if (file_exists($file)) {
        throw new RuntimeException('Já existe uma cópia deste segundo.');
    }
    ba_purge_partial_backups($now);
    $part = substr($file, 0, -4) . '.parte';
    $opt = array(PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_TIMEOUT => 10);
    $db = null;
    $st = null;
    try {
        $db = new PDO('sqlite:' . $src, null, null, $opt);
        $db->exec('VACUUM INTO ' . $db->quote($part));
        @chmod($part, 0600);
        $db = new PDO('sqlite:' . $part, null, null, $opt);
        $db->exec('PRAGMA journal_mode = MEMORY'); // sem journal em disco: levaria o texto que se vai tirar
        $db->exec('PRAGMA secure_delete = ON');
        $cut = $now - max(0, ba_retention_seconds() - (int)$c['backup_keep_days'] * 86400);
        $old = "SELECT id FROM ba_attempts WHERE (status = 'delivered' AND delivered_at <= ?) OR (status IN ('in_progress','expired') AND last_activity <= ?)";
        $st = $db->prepare('UPDATE ba_attempts SET text_purged_at = ? WHERE text_purged_at IS NULL AND id IN (SELECT attempt_id FROM ba_answer_text) AND id IN (' . $old . ')');
        $st->execute(array($now, $cut, $cut));
        $st = $db->prepare('DELETE FROM ba_answer_text WHERE attempt_id IN (' . $old . ')');
        $st->execute(array($cut, $cut));
        $left = $st->rowCount();
        $st = null;
        $db->exec('VACUUM');
        if ($db->query('PRAGMA integrity_check')->fetchColumn() !== 'ok') {
            throw new RuntimeException('A cópia não passou na verificação.');
        }
        $db = null;
        @touch($part, $now);
        if (!@rename($part, $file)) {
            throw new RuntimeException('Não foi possível dar o nome final à cópia.');
        }
    } catch (Throwable $e) {
        $st = null;
        $db = null;
        @unlink($part); // meia cópia é pior do que nenhuma
        @unlink($part . '-journal');
        throw $e;
    }
    clearstatcache();
    return array('file' => $file, 'bytes' => filesize($file), 'text_left_out' => $left);
}
