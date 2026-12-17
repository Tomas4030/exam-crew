<?php
/**
 * Corre todos os testes:  php tests/run.php [--no-http] [--filter=texto] [--port=8794]
 * Sai com código != 0 se algum falhar.
 * Variáveis: BA_TEST_TMP (pasta de trabalho; omissão: temp do sistema), BA_ROUTER (router do servidor embutido),
 *            BA_TEST_DSN / BA_TEST_USER / BA_TEST_PASS (correr contra MySQL/MariaDB em vez de SQLite).
 */
define('BA_NO_RUN', 1);
error_reporting(E_ALL);
ini_set('display_errors', '1');

$root = dirname(__DIR__);
require $root . '/lib/api.php';
require __DIR__ . '/lib.php';

$args = array();
foreach (array_slice($argv, 1) as $a) {
    if (preg_match('/^--([a-z-]+)(?:=(.*))?$/', $a, $m)) {
        $args[$m[1]] = isset($m[2]) ? $m[2] : true;
    }
}
$filter = isset($args['filter']) ? $args['filter'] : '';
$port = isset($args['port']) ? (int)$args['port'] : 8794;

define('BA_FIXTURE_DIR', __DIR__ . '/fixtures/catalogo');
if (!is_file(BA_FIXTURE_DIR . '/catalogo.json')) {
    passthru(escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg(__DIR__ . '/fixtures/build_fixture.php'));
}

$tmpRoot = getenv('BA_TEST_TMP') ?: sys_get_temp_dir() . '/bomaluno-tests';
$work = $tmpRoot . '/run-' . date('Ymd-His') . '-' . getmypid();
mkdir($work, 0777, true);

function ba_rrmdir($d)
{
    if (!is_dir($d)) {
        return;
    }
    foreach (scandir($d) as $f) {
        if ($f === '.' || $f === '..') {
            continue;
        }
        is_dir("$d/$f") && !is_link("$d/$f") ? ba_rrmdir("$d/$f") : @unlink("$d/$f");
    }
    @rmdir($d);
}

function ba_rcopy($src, $dst)
{
    if (!is_dir($dst)) {
        mkdir($dst, 0777, true);
    }
    foreach (scandir($src) as $f) {
        if ($f === '.' || $f === '..') {
            continue;
        }
        is_dir("$src/$f") ? ba_rcopy("$src/$f", "$dst/$f") : copy("$src/$f", "$dst/$f");
    }
}

// The account keys and tokens are test-only and not versioned: generate them on the first run.
if (!is_file(__DIR__ . '/fixtures/conta/chave-teste.pem')) {
    $cnf = getenv('OPENSSL_CONF') ?: '';
    $guess = dirname(PHP_BINARY) . '/extras/ssl/openssl.cnf';
    if ($cnf === '' && is_file($guess)) {
        $cnf = $guess;
    }
    passthru(escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg(__DIR__ . '/fixtures/conta/gerar.php')
        . ($cnf !== '' ? ' ' . escapeshellarg($cnf) : ''), $code);
    if ($code !== 0 || !is_file(__DIR__ . '/fixtures/conta/chave-teste.pem')) {
        fwrite(STDERR, "Não foi possível gerar as chaves de teste (tests/fixtures/conta/gerar.php).\n");
        exit(1);
    }
}

foreach (glob(__DIR__ . '/cases/*.php') as $f) {
    require $f;
}

$mysql = getenv('BA_TEST_DSN') !== false && getenv('BA_TEST_DSN') !== '';
$wantHttp = !isset($args['no-http']);
$httpTests = 0;
foreach (ba_tests() as $t) {
    if (!empty($t['opts']['http'])) {
        $httpTests++;
    }
}

// --- servidor HTTP real (php -S + router do repositório) ------------------------
$proc = null;
$httpBase = null;
$httpNote = '';
$docroot = $work . '/http/docroot';
if ($wantHttp && $httpTests > 0) {
    $router = getenv('BA_ROUTER') ?: dirname($root, 3) . '/scripts/bom-aluno/php-router.php';
    if (!is_file($router)) {
        $httpNote = 'router em falta: ' . $router;
    } else {
        ba_rcopy($root . '/lib', $docroot . '/_app/bomaluno/lib');
        ba_rcopy($root . '/public/treino', $docroot . '/treino');
        ba_rcopy(BA_FIXTURE_DIR, $docroot . '/_app/bomaluno');
        $sc = array('test_mode' => true, 'rate_ip_per_min' => 100000, 'rate_owner_per_min' => 100000, 'opportunistic_purge' => false, 'purge_on_open' => false);
        if ($mysql) {
            $sc['dsn'] = getenv('BA_TEST_DSN');
            $sc['user'] = getenv('BA_TEST_USER') !== false ? getenv('BA_TEST_USER') : 'root';
            $sc['pass'] = getenv('BA_TEST_PASS') !== false ? getenv('BA_TEST_PASS') : '';
        }
        file_put_contents($work . '/http/config.php', '<?php return ' . var_export($sc, true) . ';');
        $env = getenv();
        $env['BA_CONFIG'] = $work . '/http/config.php';
        $env['BA_TEST_NOW'] = (string)BA_T0;
        $cmd = array(PHP_BINARY, '-S', '127.0.0.1:' . $port, '-t', $docroot, $router);
        $proc = proc_open($cmd, array(0 => array('pipe', 'r'), 1 => array('file', $work . '/http/server.log', 'a'), 2 => array('file', $work . '/http/server.err', 'a')), $pipes, $docroot, $env);
        if (!is_resource($proc)) {
            $httpNote = 'não foi possível arrancar o servidor';
            $proc = null;
        } else {
            $ok = false;
            for ($i = 0; $i < 50; $i++) {
                $s = @fsockopen('127.0.0.1', $port, $en, $es, 0.2);
                if ($s) {
                    fclose($s);
                    $ok = true;
                    break;
                }
                usleep(100000);
            }
            if ($ok) {
                $httpBase = 'http://127.0.0.1:' . $port;
            } else {
                $httpNote = 'servidor não respondeu';
            }
        }
    }
}
function ba_stop_server()
{
    global $proc;
    if ($proc) {
        $st = proc_get_status($proc);
        @proc_terminate($proc);
        if (!empty($st['pid']) && stripos(PHP_OS, 'WIN') === 0) {
            @exec('taskkill /F /T /PID ' . (int)$st['pid'] . ' 2>NUL');
        }
        @proc_close($proc);
        $proc = null;
    }
}
register_shutdown_function('ba_stop_server');

// --- execução ------------------------------------------------------------------------
$pass = 0;
$fail = 0;
$skip = 0;
$n = 0;
$failures = array();
foreach (ba_tests() as $t) {
    $transports = array('inproc');
    if (!empty($t['opts']['http'])) {
        $transports[] = 'http';
    }
    foreach ($transports as $tr) {
        $label = $t['name'] . ' [' . $tr . ($mysql && $tr === 'inproc' ? '/mysql' : '') . ']';
        if ($filter !== '' && stripos($label, $filter) === false) {
            continue;
        }
        if ($tr === 'http' && $httpBase === null) {
            echo "NÃO EXECUTADO  $label (" . ($wantHttp ? $httpNote : '--no-http') . ")\n";
            $skip++;
            continue;
        }
        if ($mysql && !empty($t['opts']['sqlite_only'])) {
            echo "NÃO EXECUTADO  $label (específico de SQLite)\n";
            $skip++;
            continue;
        }
        $n++;
        $env = new BaEnv($tr, $work . '/t' . $n, $httpBase, $mysql ? 'mysql' : 'sqlite');
        try {
            if ($tr === 'inproc') {
                $env->setup(isset($t['opts']['config']) ? $t['opts']['config'] : array());
            } elseif ($mysql) {
                // o servidor HTTP usa a mesma DSN: começa cada teste HTTP com as tabelas vazias
                $env->clearMysqlRows(array('dsn' => getenv('BA_TEST_DSN'),
                    'user' => getenv('BA_TEST_USER') !== false ? getenv('BA_TEST_USER') : 'root',
                    'pass' => getenv('BA_TEST_PASS') !== false ? getenv('BA_TEST_PASS') : ''));
            }
            call_user_func($t['fn'], $env);
            echo "ok             $label\n";
            $pass++;
        } catch (BaTestSkip $e) {
            echo "NÃO EXECUTADO  $label (" . $e->getMessage() . ")\n";
            $skip++;
        } catch (Throwable $e) {
            echo "FALHOU         $label\n    " . get_class($e) . ': ' . $e->getMessage() . "\n";
            if (!($e instanceof BaTestFail)) {
                echo '    ' . $e->getFile() . ':' . $e->getLine() . "\n";
            }
            $fail++;
            $failures[] = $label;
        }
    }
}
ba_stop_server();
ba_db_reset();
if (!isset($args['keep'])) {
    ba_rrmdir($work);
}
echo "\n$pass passaram, $fail falharam, $skip não executados" . ($mysql ? ' (MySQL/MariaDB)' : ' (SQLite)') . "\n";
exit($fail > 0 ? 1 : 0);
