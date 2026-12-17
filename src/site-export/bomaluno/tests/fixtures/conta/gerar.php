<?php
/**
 * SÓ TESTES. Gera as chaves e os tokens de teste da conta (Google) desta pasta:
 *   php tests/fixtures/conta/gerar.php [caminho/openssl.cnf]
 * Em Windows/XAMPP é preciso indicar o openssl.cnf (ex.: C:/xampp/php/extras/ssl/openssl.cnf).
 * As chaves e os tokens NÃO são válidos em lado nenhum (client id e emissor de exemplo); não usar em produção.
 * Os tokens são válidos em torno de BA_T0 = 1798761600 (relógio controlado dos testes).
 */
if (PHP_SAPI !== 'cli') {
    exit;
}
$T0 = 1798761600;
$dir = __DIR__;
$cnf = isset($argv[1]) ? $argv[1] : (getenv('OPENSSL_CONF') ?: null);

function b64u($s)
{
    return rtrim(strtr(base64_encode($s), '+/', '-_'), '=');
}

function newKey($cnf)
{
    $o = array('private_key_bits' => 2048, 'private_key_type' => OPENSSL_KEYTYPE_RSA);
    if ($cnf) {
        $o['config'] = $cnf;
    }
    $k = openssl_pkey_new($o);
    if (!$k) {
        fwrite(STDERR, "openssl_pkey_new falhou: " . openssl_error_string() . "\n");
        exit(1);
    }
    return $k;
}

function pem($k, $cnf)
{
    $o = $cnf ? array('config' => $cnf) : array();
    openssl_pkey_export($k, $out, null, $o);
    return $out;
}

function jwt($claims, $privPem, $kid, $alg = 'RS256')
{
    $h = b64u(json_encode(array('alg' => $alg, 'typ' => 'JWT', 'kid' => $kid)));
    $p = b64u(json_encode($claims));
    openssl_sign($h . '.' . $p, $sig, $privPem, OPENSSL_ALGO_SHA256);
    return $h . '.' . $p . '.' . b64u($sig);
}

$good = newKey($cnf);
$other = newKey($cnf);
$d = openssl_pkey_get_details($good);
$note = "SÓ TESTES · chave privada de teste do Bom Aluno. Não é válida em lado nenhum. Não usar em produção.\n";
file_put_contents($dir . '/chave-teste.pem', $note . pem($good, $cnf));
file_put_contents($dir . '/chave-outra.pem', $note . pem($other, $cnf));
$jwks = array(
    '_nota' => 'SÓ TESTES · JWKS de teste do Bom Aluno (nada a ver com a Google).',
    'keys' => array(array('kty' => 'RSA', 'alg' => 'RS256', 'use' => 'sig', 'kid' => 'teste-1',
        'n' => b64u($d['rsa']['n']), 'e' => b64u($d['rsa']['e']))),
);
file_put_contents($dir . '/jwks-teste.json', json_encode($jwks, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE) . "\n");

$aud = 'teste-cliente.apps.googleusercontent.invalid';
$base = array('iss' => 'https://accounts.google.com', 'aud' => $aud, 'sub' => '110000000000000000001',
    'email' => 'aluno.google@exemplo.test', 'email_verified' => true, 'given_name' => 'Ana',
    'iat' => $T0 - 60, 'exp' => $T0 + 3600);
$goodPem = pem($good, $cnf);
$otherPem = pem($other, $cnf);
@mkdir($dir . '/tokens');
$set = array(
    'valido' => jwt($base, $goodPem, 'teste-1'),
    'aud-errado' => jwt(array_merge($base, array('aud' => 'outro-cliente.invalid')), $goodPem, 'teste-1'),
    'iss-errado' => jwt(array_merge($base, array('iss' => 'https://accounts.exemplo.invalid')), $goodPem, 'teste-1'),
    'expirado' => jwt(array_merge($base, array('iat' => $T0 - 7200, 'exp' => $T0 - 3600)), $goodPem, 'teste-1'),
    'assinatura-errada' => jwt($base, $otherPem, 'teste-1'), // chave diferente, mesmo kid
);
foreach ($set as $n => $t) {
    file_put_contents($dir . '/tokens/' . $n . '.jwt', $t . "\n");
}
echo "ok\n";
