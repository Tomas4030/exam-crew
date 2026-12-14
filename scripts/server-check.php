<?php
// Verificação única do alojamento para a exportação do site de exercícios (feature/lossless-site-export).
// Envia este ficheiro para /exercicios/ no servidor, abre-o uma vez no browser e copia o resultado.
// Não mostra credenciais nem caminhos; apaga-se a si próprio no fim.
header('Content-Type: text/plain; charset=utf-8');
header('X-Robots-Tag: noindex');
header('Cache-Control: no-store');

$yes = function ($b) { return $b ? 'sim' : 'NÃO'; };
echo "PHP: " . PHP_VERSION . " (" . PHP_SAPI . ")\n";
echo "zlib (gzdecode/readgzfile): " . $yes(extension_loaded('zlib') && function_exists('gzdecode') && function_exists('readgzfile')) . "\n";
echo "zlib.output_compression: " . (ini_get('zlib.output_compression') ?: 'desligado') . "\n";
echo "PDO: " . $yes(class_exists('PDO')) . "\n";
echo "PDO SQLite: " . $yes(class_exists('PDO') && in_array('sqlite', PDO::getAvailableDrivers(), true)) . "\n";
if (class_exists('SQLite3')) echo "SQLite3: sim (" . SQLite3::version()['versionString'] . ")\n"; else echo "SQLite3: NÃO\n";
echo "OPcache: " . $yes(function_exists('opcache_get_status') && @opcache_get_status(false)) . "\n";
echo "memory_limit: " . ini_get('memory_limit') . "\n";
echo "max_execution_time: " . ini_get('max_execution_time') . "\n";
echo "open_basedir: " . (ini_get('open_basedir') ? 'definido' : 'não definido') . "\n";
echo "Pasta /exercicios/ com escrita: " . $yes(is_writable(__DIR__)) . "\n";
echo "Servidor: " . (isset($_SERVER['SERVER_SOFTWARE']) ? preg_replace('/[\d.]+/', 'x', $_SERVER['SERVER_SOFTWARE']) : '?') . "\n";
echo "mod_rewrite (se o Apache o disser): " . (function_exists('apache_get_modules') ? $yes(in_array('mod_rewrite', apache_get_modules(), true)) : 'desconhecido') . "\n";

// Teste rápido real: comprimir e descomprimir, criar uma base SQLite temporária.
$t = microtime(true);
$html = str_repeat('<details class="ex-q"><p>Teste de descompressão</p></details>', 2000);
$ok = function_exists('gzencode') && gzdecode(gzencode($html, 9)) === $html;
echo "Teste gzip: " . $yes($ok) . sprintf(" (%.2f ms)\n", (microtime(true) - $t) * 1000);
if (class_exists('PDO') && in_array('sqlite', PDO::getAvailableDrivers(), true)) {
  try {
    $db = new PDO('sqlite::memory:');
    $db->exec('CREATE TABLE t (k TEXT PRIMARY KEY, v BLOB)');
    $db->prepare('INSERT INTO t VALUES (?, ?)')->execute(array('a', 'b'));
    echo "Teste SQLite: " . $yes($db->query('SELECT v FROM t')->fetchColumn() === 'b') . "\n";
  } catch (Exception $e) { echo "Teste SQLite: NÃO (" . get_class($e) . ")\n"; }
}
@unlink(__FILE__);
echo "\n(Este ficheiro já se apagou.)\n";
