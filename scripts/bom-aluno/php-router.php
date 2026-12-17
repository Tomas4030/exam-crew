<?php
// Router for PHP's built-in server, to serve a local build like the host's Apache does:
//   php -S 127.0.0.1:8790 -t <document-root> scripts/bom-aluno/php-router.php
// - folders answer with their index.php (or 301 to the slash form, like Apache's DirectorySlash);
// - _inc/, _app/ and _dados/ inside any folder are closed to the web (the export's .htaccess does this on Apache);
// - a path that does not exist answers 404 with an empty body (the real host serves its own 404 page).
$root = rtrim($_SERVER['DOCUMENT_ROOT'], '/\\');
$uri = rawurldecode(parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH));
if (strpos($uri, "\0") !== false || preg_match('#(^|/)\.\.(/|$)#', $uri)) { http_response_code(400); return true; }
if (preg_match('#/(_inc|_app|_dados)(/|$)#', $uri)) { http_response_code(403); echo 'Forbidden'; return true; }
$path = $root . str_replace('/', DIRECTORY_SEPARATOR, $uri);
if (is_dir($path)) {
  if (substr($uri, -1) !== '/') {
    $q = isset($_SERVER['QUERY_STRING']) && $_SERVER['QUERY_STRING'] !== '' ? '?' . $_SERVER['QUERY_STRING'] : '';
    header('Location: ' . $uri . '/' . $q, true, 301);
    return true;
  }
  $index = $path . 'index.php';
  if (is_file($index)) {
    $_SERVER['SCRIPT_NAME'] = $uri . 'index.php';
    $_SERVER['SCRIPT_FILENAME'] = $index;
    chdir(dirname($index));
    require $index;
    return true;
  }
  http_response_code(403);
  return true;
}
if (is_file($path)) {
  if (substr($path, -4) === '.php') {
    $_SERVER['SCRIPT_NAME'] = $uri;
    $_SERVER['SCRIPT_FILENAME'] = $path;
    chdir(dirname($path));
    require $path;
    return true;
  }
  return false; // static file: the built-in server sends it with its MIME type
}
http_response_code(404);
return true;
