<?php
/**
 * Mini-framework de testes sem dependências. Cada teste recebe um BaEnv ($t) com:
 *   $t->post($action, $body, $visitor), $t->get($action, $query, $visitor), $t->visitor(), $t->db() (só in-process),
 *   $t->at($ts) (relógio, só in-process), $t->transport ('inproc' | 'http').
 */

const BA_T0 = 1798761600; // 2027-01-01T00:00:00Z

class BaTestFail extends Exception
{
}

class BaTestSkip extends Exception
{
}

function &ba_tests()
{
    static $t = array();
    return $t;
}

/** Regista um teste. $opts: http => true para também correr por HTTP; mysql_skip => true (sem utilidade em MySQL). */
function ba_test($name, $fn, $opts = array())
{
    $t = &ba_tests();
    $t[] = array('name' => $name, 'fn' => $fn, 'opts' => $opts);
}

function ba_assert($cond, $msg = 'asserção falhou')
{
    if (!$cond) {
        throw new BaTestFail($msg);
    }
}

function ba_eq($a, $b, $msg = '')
{
    $ja = json_encode($a);
    $jb = json_encode($b);
    if ($ja !== $jb) {
        throw new BaTestFail(($msg !== '' ? $msg . ': ' : '') . 'esperado ' . substr($jb, 0, 300) . ' obtido ' . substr($ja, 0, 300));
    }
}

/** Procura recursivamente chaves proibidas e marcadores de solução num valor de resposta. */
function ba_find_leaks($data, $path = '')
{
    $bad = array('key', 'solutionHtml', 'criterionHtml', 'verdict', 'detail');
    $found = array();
    if (is_array($data)) {
        foreach ($data as $k => $v) {
            if (is_string($k) && in_array($k, $bad, true)) {
                $found[] = $path . '/' . $k;
            }
            $found = array_merge($found, ba_find_leaks($v, $path . '/' . $k));
        }
    } elseif (is_string($data)) {
        if (strpos($data, 'SOLUCAO-SECRETA') !== false || strpos($data, 'CRITERIO-SECRETO') !== false) {
            $found[] = $path . ' (texto)';
        }
    }
    return $found;
}

class BaEnv
{
    public $transport;
    public $dir;
    public $base; // URL base do servidor HTTP
    public $driver;

    public function __construct($transport, $dir, $base, $driver)
    {
        $this->transport = $transport;
        $this->dir = $dir;
        $this->base = $base;
        $this->driver = $driver;
    }

    /** (Re)configura o ambiente in-process: base nova, config nova. */
    public function setup($over = array())
    {
        if ($this->transport !== 'inproc') {
            return;
        }
        if (!is_dir($this->dir)) {
            mkdir($this->dir, 0777, true);
        }
        $cfg = array(
            'test_mode' => true,
            'data_dir' => $this->dir . '/_dados',
            'catalog_dir' => BA_FIXTURE_DIR,
            'opportunistic_purge' => false,
            'purge_on_open' => false, // os testes controlam o purge à mão (um teste próprio liga-o)
            'rate_ip_per_min' => 100000,
            'rate_owner_per_min' => 100000,
        );
        $dsn = getenv('BA_TEST_DSN');
        if ($dsn !== false && $dsn !== '') {
            $cfg['dsn'] = $dsn;
            $cfg['user'] = getenv('BA_TEST_USER') !== false ? getenv('BA_TEST_USER') : 'root';
            $cfg['pass'] = getenv('BA_TEST_PASS') !== false ? getenv('BA_TEST_PASS') : '';
        }
        $cfg = array_merge($cfg, $over);
        $file = $this->dir . '/config.php';
        file_put_contents($file, '<?php return ' . var_export($cfg, true) . ';');
        putenv('BA_CONFIG=' . $file);
        putenv('BA_TEST_NOW');
        ba_config_reset();
        ba_db_reset();
        foreach (glob($this->dir . '/_dados/bomaluno.sqlite*') ?: array() as $old) {
            @unlink($old); // base nova a cada configuração
        }
        ba_catalog_reset();
        BaClock::$override = null;
        if (!empty($cfg['test_mode'])) {
            ba_clock_set(BA_T0);
        }
        if (!empty($cfg['dsn'])) {
            $this->dropMysql($cfg);
        }
    }

    public function dropMysql($cfg)
    {
        $pdo = new PDO($cfg['dsn'], $cfg['user'], $cfg['pass'], array(PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION));
        // todas as tabelas ba_* (as de cada migração), não só as da 001
        $names = $pdo->query("SELECT table_name FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name LIKE 'ba\\_%'")
            ->fetchAll(PDO::FETCH_COLUMN);
        foreach ($names as $t) {
            $pdo->exec('DROP TABLE IF EXISTS `' . str_replace('`', '', $t) . '`');
        }
    }

    /** Esvazia as tabelas ba_* (menos ba_meta, que guarda o registo das migrações) mantendo o esquema. */
    public function clearMysqlRows($cfg)
    {
        $pdo = new PDO($cfg['dsn'], $cfg['user'], $cfg['pass'], array(PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION));
        $names = $pdo->query("SELECT table_name FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name LIKE 'ba\\_%'")
            ->fetchAll(PDO::FETCH_COLUMN);
        foreach ($names as $t) {
            if ($t !== 'ba_meta') {
                $pdo->exec('DELETE FROM `' . str_replace('`', '', $t) . '`');
            }
        }
    }

    /** Linhas lidas diretamente da base que o servidor HTTP usa (mesma DSN em MySQL; o SQLite do docroot em SQLite). */
    public function httpRows($sql, $params = array())
    {
        $dsn = getenv('BA_TEST_DSN');
        if ($this->driver === 'mysql' && $dsn !== false && $dsn !== '') {
            $u = getenv('BA_TEST_USER') !== false ? getenv('BA_TEST_USER') : 'root';
            $p = getenv('BA_TEST_PASS') !== false ? getenv('BA_TEST_PASS') : '';
            $pdo = new PDO($dsn, $u, $p, array(PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC));
        } else {
            $pdo = new PDO('sqlite:' . dirname($this->dir) . '/http/docroot/_dados/bomaluno.sqlite', null, null,
                array(PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC));
        }
        $st = $pdo->prepare($sql);
        $st->execute($params);
        return $st->fetchAll();
    }

    /** Nomes das colunas de uma tabela, em ordem (portável SQLite/MySQL). */
    public function columns($table)
    {
        if ($this->driver === 'mysql') {
            return array_map('strval', array_column(ba_rows('SELECT column_name AS name FROM information_schema.columns
                WHERE table_schema = DATABASE() AND table_name = ? ORDER BY ordinal_position', array($table)), 'name'));
        }
        return array_column(ba_rows('PRAGMA table_info(' . $table . ')'), 'name');
    }

    /** Reabre a configuração (por exemplo, depois de mudar o relógio ou a base). */
    public function at($ts)
    {
        ba_assert($this->transport === 'inproc', 'at() só in-process');
        ba_clock_set($ts);
    }

    public function db()
    {
        ba_assert($this->transport === 'inproc', 'db() só in-process');
        return ba_db();
    }

    public function count($sql, $params = array())
    {
        return (int)ba_val($sql, $params);
    }

    /** Chamada genérica. Devolve array(status, json, headers). */
    public function call($method, $action, $body = null, $visitor = null, $query = array(), $headers = array())
    {
        $query = array_merge(array('a' => $action), $query);
        $h = array_merge(array('content-type' => 'application/json', 'x-requested-with' => 'bomaluno'), $headers);
        if ($visitor !== null) {
            $h['x-ba-visitor'] = $visitor;
        }
        $raw = $body === null ? '' : (is_string($body) ? $body : json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
        if ($this->transport === 'inproc') {
            $r = ba_handle(array('method' => $method, 'query' => $query, 'headers' => $h, 'body' => $raw, 'ip' => '10.0.0.1'));
            return array($r[0], json_decode(ba_json_encode($r[1]), true), $r[2]);
        }
        $hl = array();
        foreach ($h as $k => $v) {
            $hl[] = $k . ': ' . $v;
        }
        $opts = array('http' => array('method' => $method, 'header' => implode("\r\n", $hl), 'ignore_errors' => true, 'timeout' => 20));
        if ($method === 'POST') {
            $opts['http']['content'] = $raw;
        }
        $url = $this->base . '/treino/api.php?' . http_build_query($query);
        $resp = @file_get_contents($url, false, stream_context_create($opts));
        $status = 0;
        $rh = array();
        if (isset($http_response_header)) {
            foreach ($http_response_header as $line) {
                if (preg_match('#^HTTP/\S+\s+(\d+)#', $line, $m)) {
                    $status = (int)$m[1];
                } elseif (strpos($line, ':') !== false) {
                    list($k, $v) = explode(':', $line, 2);
                    $rh[strtolower(trim($k))] = trim($v);
                }
            }
        }
        return array($status, json_decode((string)$resp, true), $rh);
    }

    public function post($action, $body = array(), $visitor = null)
    {
        return $this->call('POST', $action, $body, $visitor);
    }

    public function get($action, $query = array(), $visitor = null)
    {
        return $this->call('GET', $action, null, $visitor, $query);
    }

    public function visitor()
    {
        $r = $this->post('visitor', new stdClass());
        ba_assert($r[0] === 200 && !empty($r[1]['visitor']), 'visitor falhou: ' . json_encode($r[1]));
        return $r[1]['visitor'];
    }

    /** Pedido que tem de correr bem (200). */
    public function ok($r, $what = '')
    {
        ba_assert($r[0] === 200 && !empty($r[1]['ok']), $what . ' esperava 200, obtido ' . $r[0] . ' ' . json_encode($r[1]));
        return $r[1];
    }

    /** Pedido que tem de falhar com este estado e código. */
    public function err($r, $status, $code, $what = '')
    {
        ba_assert($r[0] === $status && isset($r[1]['error']) && $r[1]['error'] === $code,
            $what . ' esperava ' . $status . ' ' . $code . ', obtido ' . $r[0] . ' ' . json_encode($r[1]));
        ba_assert(isset($r[1]['ok']) && $r[1]['ok'] === false, 'ok devia ser false');
    }

    /** Começa uma tentativa com a lista de [id, v]. */
    public function start($visitor, $pairs, $subject = '12-matematica-a', $mode = 'treino')
    {
        $items = array();
        foreach ($pairs as $p) {
            $items[] = array('id' => $p[0], 'v' => isset($p[1]) ? $p[1] : 1);
        }
        return $this->ok($this->post('start', array('subject' => $subject, 'mode' => $mode, 'items' => $items, 'meta' => array('t' => 'x')), $visitor), 'start');
    }

    public function save($visitor, $att, $pos, $answer, $seq, $flagged = null)
    {
        $b = array('attempt' => $att, 'pos' => $pos, 'answer' => $answer, 'seq' => $seq);
        if ($flagged !== null) {
            $b['flagged'] = $flagged;
        }
        return $this->post('save', $b, $visitor);
    }

    public function deliver($visitor, $att, $key = 'chave-entrega-1')
    {
        return $this->post('deliver', array('attempt' => $att, 'deliverKey' => $key), $visitor);
    }
}
