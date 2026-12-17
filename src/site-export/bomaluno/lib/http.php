<?php
/** Respostas JSON, erros estáveis e leitura do pedido. */

class BaError extends Exception
{
    public $status;
    public $errCode;
    public $extra;
    public $headers;

    public function __construct($errCode, $message, $status = 400, $extra = array(), $headers = array())
    {
        parent::__construct($message);
        $this->errCode = $errCode;
        $this->status = $status;
        $this->extra = $extra;
        $this->headers = $headers;
    }
}

function ba_fail($code, $msg, $status = 400, $extra = array(), $headers = array())
{
    throw new BaError($code, $msg, $status, $extra, $headers);
}

function ba_error_body($code, $msg, $extra = array())
{
    return array_merge(array('ok' => false, 'error' => $code, 'message' => $msg), $extra);
}

function ba_json_encode($data)
{
    $f = JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES;
    if (defined('JSON_INVALID_UTF8_SUBSTITUTE')) {
        $f |= JSON_INVALID_UTF8_SUBSTITUTE;
    }
    $s = json_encode($data, $f);
    if ($s === false) {
        $s = '{"ok":false,"error":"erro_interno","message":"Ocorreu um erro interno."}';
    }
    return $s;
}

function ba_send($status, $data, $headers = array())
{
    if (!headers_sent()) {
        http_response_code($status);
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
        header('X-Robots-Tag: noindex, nofollow');
        header('X-Content-Type-Options: nosniff');
        foreach ($headers as $k => $v) {
            header($k . ': ' . $v);
        }
    }
    echo ba_json_encode($data);
}

/** Constrói o pedido normalizado a partir dos globais do PHP. */
function ba_request_from_globals()
{
    $cfg = ba_config();
    $hdr = array();
    foreach ($_SERVER as $k => $v) {
        if (strpos($k, 'HTTP_') === 0) {
            $hdr[strtolower(str_replace('_', '-', substr($k, 5)))] = $v;
        }
    }
    if (isset($_SERVER['CONTENT_TYPE'])) {
        $hdr['content-type'] = $_SERVER['CONTENT_TYPE'];
    }
    if (isset($_SERVER['CONTENT_LENGTH'])) {
        $hdr['content-length'] = $_SERVER['CONTENT_LENGTH'];
    }
    $body = '';
    $method = isset($_SERVER['REQUEST_METHOD']) ? strtoupper($_SERVER['REQUEST_METHOD']) : 'GET';
    if ($method === 'POST') {
        $max = (int)$cfg['max_body_bytes'];
        $body = (string)file_get_contents('php://input', false, null, 0, $max + 1);
    }
    return array(
        'method' => $method,
        'query' => $_GET,
        'headers' => $hdr,
        'body' => $body,
        'ip' => isset($_SERVER['REMOTE_ADDR']) ? $_SERVER['REMOTE_ADDR'] : '0.0.0.0',
    );
}

// --- validação de entradas -------------------------------------------------

function ba_in_int($in, $k, $min, $max, $required = true)
{
    if (!isset($in[$k])) {
        if ($required) {
            ba_fail('pedido_invalido', 'Falta o campo «' . $k . '».', 400);
        }
        return null;
    }
    $v = $in[$k];
    if (is_string($v) && preg_match('/^-?[0-9]{1,15}$/', $v)) {
        $v = (int)$v;
    }
    if (!is_int($v) || $v < $min || $v > $max) {
        ba_fail('pedido_invalido', 'O campo «' . $k . '» é inválido.', 400);
    }
    return $v;
}

function ba_in_token($in, $k, $maxLen = 64)
{
    if (!isset($in[$k]) || !is_string($in[$k]) || !preg_match('/^[A-Za-z0-9._-]{1,' . (int)$maxLen . '}$/', $in[$k])) {
        ba_fail('pedido_invalido', 'O campo «' . $k . '» é inválido.', 400);
    }
    return $in[$k];
}
