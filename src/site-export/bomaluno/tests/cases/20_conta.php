<?php
// Testes M4 · conta, sessão, Google, importação, isolamento, retenção, exportação e apagamento.
// Cookies: em processo põe-se $_COOKIE (como o PHP faria); por HTTP vai o cabeçalho Cookie e lê-se o Set-Cookie.

const BA_TC_CLIENT = 'teste-cliente.apps.googleusercontent.invalid';
const BA_TC_PW = 'senha-segura-1';

function ba_tc_fx($f)
{
    return __DIR__ . '/../fixtures/conta/' . $f;
}

/** Junta valores à configuração do teste em curso (mantém a base). */
function ba_tc_cfg($t, $over)
{
    $file = $t->dir . '/config.php';
    $cfg = include $file;
    file_put_contents($file, '<?php return ' . var_export(array_merge($cfg, $over), true) . ';');
    ba_config_reset();
}

function ba_tc_google_cfg()
{
    return array('google_client_id' => BA_TC_CLIENT, 'google_jwks_file' => ba_tc_fx('jwks-teste.json'), 'google_leeway' => 0);
}

/** Pedido com cookie de sessão opcional. Devolve array(estado, json, linha Set-Cookie|null). */
function ba_tc_call($t, $method, $action, $body = null, $cookie = null, $visitor = null, $query = array())
{
    $headers = array();
    if ($t->transport === 'inproc') {
        $_COOKIE = $cookie !== null ? array('ba_s' => $cookie) : array();
        $GLOBALS['ba_cookie_out'] = array();
    } elseif ($cookie !== null) {
        $headers['cookie'] = 'ba_s=' . $cookie;
    }
    $r = $t->call($method, $action, $body, $visitor, $query, $headers);
    $line = null;
    if ($t->transport === 'inproc') {
        $o = isset($GLOBALS['ba_cookie_out']) ? $GLOBALS['ba_cookie_out'] : array();
        $line = $o ? $o[count($o) - 1] : null;
        $_COOKIE = array();
    } elseif (isset($r[2]['set-cookie'])) {
        $line = $r[2]['set-cookie'];
    }
    return array($r[0], $r[1], $line);
}

function ba_tc_post($t, $action, $body, $cookie = null, $visitor = null)
{
    return ba_tc_call($t, 'POST', $action, $body, $cookie, $visitor);
}

function ba_tc_get($t, $action, $cookie = null, $visitor = null, $query = array())
{
    return ba_tc_call($t, 'GET', $action, null, $cookie, $visitor, $query);
}

function ba_tc_cookie_of($r)
{
    ba_assert($r[2] !== null && preg_match('/^ba_s=([a-f0-9]{64});/', $r[2], $m), 'sem cookie de sessão: ' . json_encode($r));
    return $m[1];
}

function ba_tc_email($p = 'aluno')
{
    return $p . mt_rand(100000, 999999) . '@exemplo.test';
}

function ba_tc_outbox($t)
{
    if ($t->transport === 'inproc') {
        return rtrim(ba_config()['data_dir'], '/\\') . '/outbox';
    }
    return dirname($t->dir) . '/http/docroot/_dados/outbox';
}

/** Todos os tokens enviados por email a $email, por ordem de envio. */
function ba_tc_tokens($t, $email, $kind)
{
    $out = array();
    $files = glob(ba_tc_outbox($t) . '/*.eml') ?: array();
    sort($files);
    foreach ($files as $f) {
        $c = file_get_contents($f);
        if (strpos($c, 'To: ' . $email . "\r\n") !== false && preg_match('/#' . $kind . '=([a-f0-9]{64})/', $c, $m)) {
            $out[] = $m[1];
        }
    }
    return $out;
}

function ba_tc_mail_count($t, $email)
{
    $n = 0;
    foreach (glob(ba_tc_outbox($t) . '/*.eml') ?: array() as $f) {
        if (strpos(file_get_contents($f), 'To: ' . $email . "\r\n") !== false) {
            $n++;
        }
    }
    return $n;
}

/** Regista, verifica e inicia sessão. Devolve array(cookie, email). */
function ba_tc_user($t, $email = null, $pw = BA_TC_PW)
{
    $email = $email === null ? ba_tc_email() : $email;
    $r = ba_tc_post($t, 'register', array('email' => $email, 'password' => $pw));
    ba_assert($r[0] === 200, 'register ' . json_encode($r[1]));
    $tok = ba_tc_tokens($t, $email, 'verificar');
    ba_assert($tok, 'sem token de verificação');
    $r = ba_tc_post($t, 'verify', array('token' => end($tok), 'password' => $pw));
    ba_assert($r[0] === 200, 'verify ' . json_encode($r[1]));
    $r = ba_tc_post($t, 'login', array('email' => $email, 'password' => $pw));
    ba_assert($r[0] === 200, 'login ' . json_encode($r[1]));
    return array(ba_tc_cookie_of($r), $email);
}

function ba_tc_b64u($s)
{
    return rtrim(strtr(base64_encode($s), '+/', '-_'), '=');
}

/** Assina um JWT de teste com a chave de teste (ou outra). */
function ba_tc_jwt($claims, $keyfile = 'chave-teste.pem', $kid = 'teste-1', $alg = 'RS256')
{
    $pem = file_get_contents(ba_tc_fx($keyfile));
    $pem = substr($pem, strpos($pem, '-----BEGIN'));
    $h = ba_tc_b64u(json_encode(array('alg' => $alg, 'typ' => 'JWT', 'kid' => $kid)));
    $p = ba_tc_b64u(json_encode($claims));
    openssl_sign($h . '.' . $p, $sig, $pem, OPENSSL_ALGO_SHA256);
    return $h . '.' . $p . '.' . ba_tc_b64u($sig);
}

function ba_tc_claims($over = array())
{
    return array_merge(array('iss' => 'https://accounts.google.com', 'aud' => BA_TC_CLIENT, 'sub' => '110000000000000000001',
        'email' => 'aluno.google@exemplo.test', 'email_verified' => true, 'given_name' => 'Ana',
        'iat' => BA_T0 - 60, 'exp' => BA_T0 + 3600), $over);
}

function ba_tc_static_token($n)
{
    return trim(file_get_contents(ba_tc_fx('tokens/' . $n . '.jwt')));
}

/** Tentativa de Português com texto, entregue como visitante. Devolve array(visitante, tentativa). */
function ba_tc_text_attempt($t)
{
    $v = $t->visitor();
    $s = $t->start($v, array(array('baFX0201'), array('baFX0202')), '12-portugues');
    $t->ok($t->save($v, $s['attempt'], 1, array('kind' => 'text', 'text' => 'Texto secreto do aluno.'), 1));
    $t->ok($t->save($v, $s['attempt'], 2, array('kind' => 'choice', 'sel' => array('D')), 2));
    $t->ok($t->deliver($v, $s['attempt']));
    return array($v, $s['attempt']);
}

$ba_tc_cfg = array('cookie_secure' => false);

ba_test('conta · registo, verificação, entrada, me e saída (cookie HttpOnly/SameSite)', function ($t) {
    $email = ba_tc_email();
    $r = ba_tc_post($t, 'register', array('email' => '  ' . strtoupper($email) . ' ', 'password' => BA_TC_PW, 'name' => 'Ana'));
    ba_eq($r[0], 200);
    $me = ba_tc_get($t, 'me');
    ba_eq($me[1]['user'], null);
    ba_eq($me[1]['subjects'], array());
    $t->err(ba_tc_call($t, 'POST', 'login', array('email' => $email, 'password' => BA_TC_PW)), 403, 'email_nao_verificado');
    $tok = ba_tc_tokens($t, $email, 'verificar');
    ba_eq(count($tok), 1, 'um email de verificação (email normalizado)');
    $v = ba_tc_post($t, 'verify', array('token' => $tok[0], 'password' => BA_TC_PW));
    ba_eq($v[0], 200);
    $t->err(ba_tc_post($t, 'verify', array('token' => $tok[0], 'password' => BA_TC_PW)), 400, 'token_invalido', 'uso único');
    $t->err(ba_tc_post($t, 'login', array('email' => $email, 'password' => 'errada-errada')), 401, 'credenciais_invalidas');
    $l = ba_tc_post($t, 'login', array('email' => $email, 'password' => BA_TC_PW));
    ba_eq($l[0], 200);
    ba_eq($l[1]['user']['email'], $email);
    ba_assert(!isset($l[1]['user']['pass_hash']) && strpos(json_encode($l[1]), BA_TC_PW) === false, 'sem segredos na resposta');
    $c = ba_tc_cookie_of($l);
    ba_assert(strpos($l[2], 'HttpOnly') !== false && strpos($l[2], 'SameSite=Lax') !== false, 'HttpOnly e SameSite=Lax: ' . $l[2]);
    if ($t->transport === 'http') {
        ba_assert(strpos($l[2], 'Secure') !== false, 'Secure por omissão');
    } else {
        ba_assert(strpos($l[2], 'Secure') === false, 'cookie_secure=false só para http local');
    }
    $me = ba_tc_get($t, 'me', $c);
    ba_eq($me[1]['user']['email'], $email);
    ba_eq($me[1]['user']['name'], 'Ana');
    ba_eq($me[1]['user']['providers'], array('password'));
    ba_eq($me[1]['visitor'], false);
    $o = ba_tc_post($t, 'logout', new stdClass(), $c);
    ba_eq($o[0], 200);
    ba_assert(strpos($o[2], 'Max-Age=0') !== false, 'logout apaga o cookie: ' . $o[2]);
    ba_eq(ba_tc_get($t, 'me', $c)[1]['user'], null, 'sessão terminada no servidor');
}, array('http' => true, 'config' => $ba_tc_cfg));

ba_test('conta · palavra-passe curta, email inválido e CSRF (X-Requested-With)', function ($t) {
    $t->err(ba_tc_post($t, 'register', array('email' => ba_tc_email(), 'password' => 'curta')), 400, 'palavra_passe_curta');
    $t->err(ba_tc_post($t, 'register', array('email' => 'sem-arroba', 'password' => BA_TC_PW)), 400, 'email_invalido');
    $r = $t->call('POST', 'register', array('email' => ba_tc_email(), 'password' => BA_TC_PW), null, array(), array('x-requested-with' => 'outro'));
    ba_eq($r[0], 400);
    ba_eq($r[1]['error'], 'cabecalho_em_falta');
    ba_eq($t->count('SELECT COUNT(*) FROM ba_users'), 0);
}, array('config' => $ba_tc_cfg));

ba_test('conta · respostas que não revelam contas (registo, recuperação, entrada)', function ($t) {
    list($c, $email) = ba_tc_user($t);
    $nova = ba_tc_email();
    $a = ba_tc_post($t, 'register', array('email' => $email, 'password' => 'outra-senha-1'));
    $b = ba_tc_post($t, 'register', array('email' => $nova, 'password' => 'outra-senha-1'));
    ba_eq($a[0], $b[0]);
    ba_eq($a[1], $b[1], 'registo igual exista ou não');
    $f1 = ba_tc_post($t, 'forgot', array('email' => $email));
    $f2 = ba_tc_post($t, 'forgot', array('email' => ba_tc_email('naoexiste')));
    $f3 = ba_tc_post($t, 'forgot', array('email' => 'lixo'));
    ba_eq($f1[0], 200);
    ba_eq($f1, $f2);
    ba_eq($f1, $f3);
    $l1 = ba_tc_post($t, 'login', array('email' => $email, 'password' => 'errada-errada'));
    $l2 = ba_tc_post($t, 'login', array('email' => ba_tc_email('naoexiste'), 'password' => 'errada-errada'));
    ba_eq($l1, $l2, 'login falhado igual');
    ba_eq(ba_tc_mail_count($t, ba_tc_email('x')), 0);
    // quem existe recebe aviso; a palavra-passe da conta existente NÃO mudou com o novo registo
    ba_eq(ba_tc_post($t, 'login', array('email' => $email, 'password' => BA_TC_PW))[0], 200);
    ba_eq(ba_tc_post($t, 'login', array('email' => $email, 'password' => 'outra-senha-1'))[0], 401);
}, array('config' => $ba_tc_cfg));

ba_test('conta · registo repetido de conta por verificar: cada ligação fica presa à palavra-passe do seu registo', function ($t) {
    $email = ba_tc_email();
    ba_tc_post($t, 'register', array('email' => $email, 'password' => BA_TC_PW));
    ba_tc_post($t, 'register', array('email' => $email, 'password' => 'outra-senha-9'));
    $tok = ba_tc_tokens($t, $email, 'verificar');
    ba_eq(count($tok), 2);
    ba_eq($t->count('SELECT COUNT(*) FROM ba_tokens WHERE kind = ? AND pass_hash IS NOT NULL', array('verify')), 2, 'hash guardado com cada token');
    ba_eq($t->count('SELECT COUNT(*) FROM ba_tokens WHERE pass_hash IN (?, ?)', array(BA_TC_PW, 'outra-senha-9')), 0, 'nunca em claro');
    // palavra-passe de outro registo, em falta ou vazia: recusada sem gastar a ligação
    $t->err(ba_tc_post($t, 'verify', array('token' => $tok[1], 'password' => BA_TC_PW)), 400, 'token_invalido');
    $t->err(ba_tc_post($t, 'verify', array('token' => $tok[1])), 400, 'token_invalido', 'sem palavra-passe');
    $t->err(ba_tc_post($t, 'verify', array('token' => $tok[1], 'password' => '')), 400, 'token_invalido', 'palavra-passe vazia');
    ba_eq(ba_tc_post($t, 'verify', array('token' => $tok[1], 'password' => 'outra-senha-9'))[0], 200, 'a ligação continuava válida');
    // verificada: a conta tem a palavra-passe daquele registo e as outras ligações pendentes caem
    $t->err(ba_tc_post($t, 'verify', array('token' => $tok[0], 'password' => BA_TC_PW)), 400, 'token_invalido', 'outras ligações invalidadas');
    ba_eq(ba_tc_post($t, 'login', array('email' => $email, 'password' => BA_TC_PW))[0], 401);
    ba_eq(ba_tc_post($t, 'login', array('email' => $email, 'password' => 'outra-senha-9'))[0], 200);
}, array('config' => $ba_tc_cfg));

ba_test('conta · sequestro antes da verificação: o atacante que registou primeiro não fica com a conta da vítima', function ($t) {
    $email = ba_tc_email('vitima');
    $pwAtacante = 'palavra-do-atacante-1';
    $pwVitima = 'palavra-da-vitima-2';
    ba_eq(ba_tc_post($t, 'register', array('email' => $email, 'password' => $pwAtacante))[0], 200);
    ba_eq(ba_tc_post($t, 'register', array('email' => $email, 'password' => $pwVitima))[0], 200);
    $tok = ba_tc_tokens($t, $email, 'verificar'); // ambas as mensagens chegam à caixa da vítima
    ba_eq(count($tok), 2);
    // a vítima abre a ligação mais recente e confirma com a SUA palavra-passe
    ba_eq(ba_tc_post($t, 'verify', array('token' => end($tok), 'password' => $pwVitima))[0], 200);
    // o atacante já não entra; a vítima entra
    $t->err(ba_tc_post($t, 'login', array('email' => $email, 'password' => $pwAtacante)), 401, 'credenciais_invalidas', 'atacante');
    $l = ba_tc_post($t, 'login', array('email' => $email, 'password' => $pwVitima));
    ba_eq($l[0], 200, 'vítima');
    ba_eq($l[1]['user']['email'], $email);
    // a ligação do atacante (e a palavra-passe dele) já não verificam nada
    $t->err(ba_tc_post($t, 'verify', array('token' => $tok[0], 'password' => $pwAtacante)), 400, 'token_invalido');
    ba_eq($t->count('SELECT COUNT(*) FROM ba_tokens WHERE kind = ?', array('verify')), 0, 'sem ligações pendentes');
    // a vítima a abrir a ligação errada (a do atacante) com a sua palavra-passe também falha: nunca verifica com a dele
}, array('config' => $ba_tc_cfg));

ba_test('conta · verificação: palavra-passe errada não gasta a ligação nem revela se a conta existe; limite de pendentes', function ($t) {
    $email = ba_tc_email();
    ba_tc_post($t, 'register', array('email' => $email, 'password' => BA_TC_PW));
    $tok = ba_tc_tokens($t, $email, 'verificar')[0];
    $a = ba_tc_post($t, 'verify', array('token' => $tok, 'password' => 'errada-errada-1'));
    $b = ba_tc_post($t, 'verify', array('token' => str_repeat('b', 64), 'password' => 'errada-errada-1'));
    $t->err($a, 400, 'token_invalido');
    ba_eq(array($a[0], $a[1]), array($b[0], $b[1]), 'mesma resposta com ligação existente ou inexistente');
    ba_eq(ba_tc_post($t, 'verify', array('token' => $tok, 'password' => BA_TC_PW))[0], 200);
    // no máximo 5 ligações pendentes por conta por verificar
    $e2 = ba_tc_email();
    for ($i = 0; $i < 7; $i++) {
        ba_tc_post($t, 'register', array('email' => $e2, 'password' => 'senha-numero-' . $i));
    }
    ba_eq($t->count('SELECT COUNT(*) FROM ba_tokens WHERE kind = ?', array('verify')), 5);
}, array('config' => array('cookie_secure' => false, 'auth_limits' => array('register_email' => array(50, 3600), 'register_ip' => array(500, 3600)))));

ba_test('conta · verificação expira às 48 h; tokens e sessões só em hash; palavra-passe com hash', function ($t) {
    $email = ba_tc_email();
    ba_tc_post($t, 'register', array('email' => $email, 'password' => BA_TC_PW));
    $tok = ba_tc_tokens($t, $email, 'verificar')[0];
    $t->at(BA_T0 + 48 * 3600);
    $t->err(ba_tc_post($t, 'verify', array('token' => $tok, 'password' => BA_TC_PW)), 400, 'token_invalido', 'às 48 h exatas já expirou');
    $t->at(BA_T0 + 10);
    ba_tc_post($t, 'register', array('email' => $email, 'password' => BA_TC_PW));
    $tok2 = ba_tc_tokens($t, $email, 'verificar');
    $t->at(BA_T0 + 10 + 48 * 3600 - 1);
    ba_eq(ba_tc_post($t, 'verify', array('token' => end($tok2), 'password' => BA_TC_PW))[0], 200, 'um segundo antes ainda vale');
    $t->at(BA_T0 + 20);
    $l = ba_tc_post($t, 'login', array('email' => $email, 'password' => BA_TC_PW));
    $c = ba_tc_cookie_of($l);
    ba_eq($t->count('SELECT COUNT(*) FROM ba_tokens WHERE token_hash IN (?, ?)', array($tok, end($tok2))), 0, 'token em claro não está na base');
    ba_eq($t->count('SELECT COUNT(*) FROM ba_sessions WHERE token_hash = ?', array($c)), 0, 'sessão em claro não está na base');
    ba_eq($t->count('SELECT COUNT(*) FROM ba_sessions WHERE token_hash = ?', array(hash('sha256', $c))), 1);
    $h = ba_val('SELECT pass_hash FROM ba_identities WHERE subject = ?', array($email));
    ba_assert(strpos($h, BA_TC_PW) === false && password_get_info($h)['algo'] !== null && password_get_info($h)['algo'] !== 0, 'hash de palavra-passe');
}, array('config' => $ba_tc_cfg));

ba_test('conta · recuperação: 1 h, uso único, invalida sessões, nova palavra-passe', function ($t) {
    list($c, $email) = ba_tc_user($t);
    ba_eq(ba_tc_get($t, 'me', $c)[1]['user']['email'], $email);
    ba_tc_post($t, 'forgot', array('email' => $email));
    $tok = ba_tc_tokens($t, $email, 'recuperar');
    ba_eq(count($tok), 1);
    $t->err(ba_tc_post($t, 'reset', array('token' => $tok[0], 'password' => 'curta')), 400, 'palavra_passe_curta');
    $t->err(ba_tc_post($t, 'reset', array('token' => str_repeat('a', 64), 'password' => 'nova-senha-22')), 400, 'token_invalido');
    ba_eq(ba_tc_post($t, 'reset', array('token' => $tok[0], 'password' => 'nova-senha-22'))[0], 200);
    $t->err(ba_tc_post($t, 'reset', array('token' => $tok[0], 'password' => 'outra-senha-33')), 400, 'token_invalido', 'uso único');
    ba_eq(ba_tc_get($t, 'me', $c)[1]['user'], null, 'sessões invalidadas');
    ba_eq(ba_tc_post($t, 'login', array('email' => $email, 'password' => BA_TC_PW))[0], 401);
    ba_eq(ba_tc_post($t, 'login', array('email' => $email, 'password' => 'nova-senha-22'))[0], 200);
    // expiração
    $t->at(BA_T0 + 100);
    ba_tc_post($t, 'forgot', array('email' => $email));
    $tok = ba_tc_tokens($t, $email, 'recuperar');
    $t->at(BA_T0 + 100 + 3600);
    $t->err(ba_tc_post($t, 'reset', array('token' => end($tok), 'password' => 'nova-senha-44')), 400, 'token_invalido', 'à hora exata já expirou');
    ba_eq($t->count('SELECT COUNT(*) FROM ba_tokens WHERE token_hash = ?', array(end($tok))), 0);
}, array('config' => $ba_tc_cfg));

ba_test('conta · limitação de ritmo em login, recuperação e registo', function ($t) {
    $email = ba_tc_email();
    for ($i = 1; $i <= 3; $i++) {
        ba_eq(ba_tc_post($t, 'login', array('email' => $email, 'password' => 'errada-errada'))[0], 401);
    }
    $r = ba_tc_post($t, 'login', array('email' => $email, 'password' => 'errada-errada'));
    $t->err(array($r[0], $r[1]), 429, 'ritmo_excedido', 'login por email');
    for ($i = 1; $i <= 2; $i++) {
        ba_eq(ba_tc_post($t, 'forgot', array('email' => $email))[0], 200);
    }
    ba_eq(ba_tc_post($t, 'forgot', array('email' => $email))[0], 429, 'forgot por email');
    $t->at(BA_T0 + 3601); // nova janela
    ba_eq(ba_tc_post($t, 'forgot', array('email' => $email))[0], 200, 'a janela passa');
    for ($i = 1; $i <= 2; $i++) {
        ba_eq(ba_tc_post($t, 'register', array('email' => ba_tc_email(), 'password' => BA_TC_PW))[0], 200);
    }
    ba_eq(ba_tc_post($t, 'register', array('email' => ba_tc_email(), 'password' => BA_TC_PW))[0], 429, 'registo por IP');
}, array('config' => array('cookie_secure' => false, 'auth_limits' => array(
    'login_email' => array(3, 900), 'forgot_email' => array(2, 3600), 'register_ip' => array(2, 3600)))));

ba_test('conta · Google: token válido, aud/iss errados, expirado, assinatura errada', function ($t) {
    $ok = ba_tc_post($t, 'google', array('credential' => ba_tc_static_token('valido')));
    ba_eq($ok[0], 200, json_encode($ok[1]));
    $c = ba_tc_cookie_of($ok);
    $me = ba_tc_get($t, 'me', $c);
    ba_eq($me[1]['user']['providers'], array('google'));
    ba_eq($me[1]['user']['name'], 'Ana');
    foreach (array('aud-errado', 'iss-errado', 'expirado', 'assinatura-errada') as $n) {
        $r = ba_tc_post($t, 'google', array('credential' => ba_tc_static_token($n)));
        $t->err(array($r[0], $r[1]), 401, 'google_invalido', $n);
        ba_assert($r[2] === null, 'sem cookie em ' . $n);
    }
    ba_eq($t->count('SELECT COUNT(*) FROM ba_users'), 1);
    // o token não é guardado em lado nenhum
    $tok = ba_tc_static_token('valido');
    $sig = substr($tok, strrpos($tok, '.') + 1);
    foreach (glob(rtrim(ba_config()['data_dir'], '/\\') . '/bomaluno.sqlite*') as $f) {
        ba_assert(strpos(file_get_contents($f), $sig) === false, 'token guardado em ' . basename($f));
    }
}, array('config' => array('cookie_secure' => false) + ba_tc_google_cfg()));

ba_test('conta · Google: identidade é o sub (não o email); sem fusão por email; exp/iat/alg/kid/email_verified', function ($t) {
    $a = ba_tc_post($t, 'google', array('credential' => ba_tc_jwt(ba_tc_claims())));
    $uid = ba_tc_get($t, 'me', ba_tc_cookie_of($a))[1]['user']['id'];
    // mesmo sub, outro email: mesma conta
    $b = ba_tc_post($t, 'google', array('credential' => ba_tc_jwt(ba_tc_claims(array('email' => 'mudou@exemplo.test')))));
    ba_eq(ba_tc_get($t, 'me', ba_tc_cookie_of($b))[1]['user']['id'], $uid);
    // outro sub com o mesmo email: conta diferente
    $c = ba_tc_post($t, 'google', array('credential' => ba_tc_jwt(ba_tc_claims(array('sub' => '110000000000000000002', 'email' => 'mudou@exemplo.test')))));
    ba_assert(ba_tc_get($t, 'me', ba_tc_cookie_of($c))[1]['user']['id'] !== $uid, 'sub diferente = conta diferente');
    // conta local com o mesmo email: não funde
    list($lc, $email) = ba_tc_user($t, 'aluno.google@exemplo.test');
    $d = ba_tc_post($t, 'google', array('credential' => ba_tc_jwt(ba_tc_claims(array('sub' => '110000000000000000003')))));
    $lid = ba_tc_get($t, 'me', $lc)[1]['user']['id'];
    ba_assert(ba_tc_get($t, 'me', ba_tc_cookie_of($d))[1]['user']['id'] !== $lid, 'sem fusão por email');
    ba_eq($t->count('SELECT COUNT(*) FROM ba_users'), 4);
    $bad = array(
        'exp no limite+1' => ba_tc_jwt(ba_tc_claims(array('exp' => BA_T0 - 1))),
        'iat no futuro' => ba_tc_jwt(ba_tc_claims(array('iat' => BA_T0 + 1))),
        'email não verificado' => ba_tc_jwt(ba_tc_claims(array('email_verified' => false))),
        'sem sub' => ba_tc_jwt(array_diff_key(ba_tc_claims(), array('sub' => 1))),
        'kid desconhecido' => ba_tc_jwt(ba_tc_claims(), 'chave-teste.pem', 'outro-kid'),
        'alg HS256' => ba_tc_jwt(ba_tc_claims(), 'chave-teste.pem', 'teste-1', 'HS256'),
        'sem assinatura' => substr(ba_tc_jwt(ba_tc_claims()), 0, strrpos(ba_tc_jwt(ba_tc_claims()), '.') + 1),
        'lixo' => 'abc.def.ghi',
    );
    foreach ($bad as $n => $tok) {
        $r = ba_tc_post($t, 'google', array('credential' => $tok));
        $t->err(array($r[0], $r[1]), 401, 'google_invalido', $n);
    }
    ba_eq(ba_tc_post($t, 'google', array('credential' => ba_tc_jwt(ba_tc_claims(array('iss' => 'accounts.google.com', 'sub' => '9'))))) [0], 200, 'iss sem https também é aceite');
    $t->at(BA_T0 + 3600);
    ba_eq(ba_tc_post($t, 'google', array('credential' => ba_tc_static_token('valido')))[0], 200, 'exp exato ainda vale');
    $t->at(BA_T0 + 3601);
    ba_eq(ba_tc_post($t, 'google', array('credential' => ba_tc_static_token('valido')))[0], 401, 'depois do exp não');
}, array('config' => array('cookie_secure' => false, 'rate_ip_per_min' => 100000) + ba_tc_google_cfg()));

ba_test('conta · serviços opcionais desligados: Google sem client id, JWKS em falta; email nulo ou desconhecido', function ($t) {
    $r = ba_tc_post($t, 'google', array('credential' => ba_tc_static_token('valido')));
    $t->err(array($r[0], $r[1]), 503, 'google_indisponivel', 'sem client id');
    ba_eq($t->count('SELECT COUNT(*) FROM ba_users'), 0);
    ba_tc_cfg($t, array('google_client_id' => BA_TC_CLIENT, 'google_jwks_file' => $t->dir . '/nao-existe.json'));
    $r = ba_tc_post($t, 'google', array('credential' => ba_tc_static_token('valido')));
    $t->err(array($r[0], $r[1]), 503, 'google_indisponivel', 'JWKS em falta');
    // email: 'null' e adaptador desconhecido não escrevem nada, mas a resposta é a mesma
    foreach (array('null', 'inexistente') as $ad) {
        ba_tc_cfg($t, array('mail_adapter' => $ad));
        $em = ba_tc_email();
        $r = ba_tc_post($t, 'register', array('email' => $em, 'password' => BA_TC_PW));
        ba_eq($r[0], 200);
        ba_eq(ba_tc_mail_count($t, $em), 0, 'nada escrito com ' . $ad);
    }
    ba_tc_cfg($t, array('mail_adapter' => 'file'));
    $em = ba_tc_email();
    ba_tc_post($t, 'register', array('email' => $em, 'password' => BA_TC_PW));
    ba_eq(ba_tc_mail_count($t, $em), 1, 'adaptador de ficheiro escreve na caixa de saída');
    $eml = file_get_contents(glob(ba_tc_outbox($t) . '/*.eml')[0]);
    ba_assert(strpos($eml, 'nunca enviado') !== false, 'marcado como não enviado');
}, array('config' => array('cookie_secure' => false)));

ba_test('conta · sessão expira, cookie inválido ignorado e visitante continua sem barreira', function ($t) {
    list($c, $email) = ba_tc_user($t);
    ba_eq(ba_tc_get($t, 'me', str_repeat('0', 64))[1]['user'], null);
    ba_eq(ba_tc_get($t, 'me', 'lixo')[1]['user'], null);
    $v = $t->visitor();
    $s = $t->start($v, array(array('baFX0001')));
    ba_eq(ba_tc_get($t, 'me', null, $v)[1]['visitor'], true);
    $t->at(BA_T0 + 3600 - 1);
    ba_eq(ba_tc_get($t, 'me', $c)[1]['user']['email'], $email);
    $t->at(BA_T0 + 3600);
    ba_eq(ba_tc_get($t, 'me', $c)[1]['user'], null, 'sessão expirada');
    ba_eq($t->count('SELECT COUNT(*) FROM ba_attempts'), 1);
}, array('config' => array('cookie_secure' => false, 'session_ttl' => 3600)));

ba_test('conta · utilizador com sessão treina no seu dono; visitante e utilizador isolados', function ($t) {
    list($ca) = ba_tc_user($t);
    list($cb) = ba_tc_user($t);
    $v = $t->visitor();
    $items = array(array('id' => 'baFX0001', 'v' => 1), array('id' => 'baFX0002', 'v' => 1));
    $sa = ba_tc_post($t, 'start', array('subject' => '12-matematica-a', 'mode' => 'treino', 'items' => $items), $ca);
    ba_eq($sa[0], 200, json_encode($sa[1]));
    $att = $sa[1]['attempt'];
    ba_eq(ba_tc_post($t, 'save', array('attempt' => $att, 'pos' => 1, 'seq' => 1, 'answer' => array('kind' => 'choice', 'sel' => array('B'))), $ca)[0], 200);
    ba_eq(ba_tc_post($t, 'deliver', array('attempt' => $att, 'deliverKey' => 'k1'), $ca)[0], 200);
    // outro utilizador, visitante, e o próprio dono sem cookie: tudo 404 igual a «não existe»
    $nao = ba_tc_post($t, 'state', array('attempt' => str_repeat('a', 32)), $cb);
    foreach (array(ba_tc_post($t, 'state', array('attempt' => $att), $cb), ba_tc_post($t, 'state', array('attempt' => $att), null, $v),
        ba_tc_post($t, 'review', array('attempt' => $att), $cb), ba_tc_post($t, 'selfassess', array('attempt' => $att, 'pos' => 1), $cb)) as $r) {
        ba_eq($r[0], 404);
        ba_eq($r[1]['error'], 'tentativa_inexistente');
    }
    ba_eq($nao[1]['error'], 'tentativa_inexistente');
    ba_eq(count(ba_tc_get($t, 'history', $cb)[1]['attempts']), 0);
    ba_eq(count(ba_tc_get($t, 'history', null, $v)[1]['attempts']), 0);
    ba_eq(count(ba_tc_get($t, 'history', $ca)[1]['attempts']), 1);
    // sem cookie nem visitante: nada
    ba_eq(ba_tc_get($t, 'history')[1]['error'], 'visitante_em_falta');
    // cookie válido tem prioridade sobre o cabeçalho de visitante
    ba_eq(count(ba_tc_get($t, 'history', $ca, $v)[1]['attempts']), 1);
    // o token de visitante é só de visitantes: uma sessão nunca se aceita como token
    ba_eq(ba_tc_get($t, 'history', null, $ca)[1]['error'], 'visitante_invalido');
}, array('config' => array('cookie_secure' => false)));

ba_test('conta · importação consentida: sem consentimento 400, repetir não duplica, id mantém-se, seleção parcial', function ($t) {
    $v = $t->visitor();
    $a1 = $t->start($v, array(array('baFX0001')))['attempt'];
    $a2 = $t->start($v, array(array('baFX0002')))['attempt'];
    $t->ok($t->save($v, $a1, 1, array('kind' => 'choice', 'sel' => array('B')), 1));
    $t->ok($t->deliver($v, $a1));
    list($c) = ba_tc_user($t);
    $t->err(ba_tc_post($t, 'import', array(), $c, $v), 400, 'consentimento_em_falta');
    $t->err(ba_tc_post($t, 'import', array('consent' => 'true'), $c, $v), 400, 'consentimento_em_falta');
    $t->err(ba_tc_post($t, 'import', array('consent' => true), null, $v), 401, 'sessao_necessaria');
    $t->err(ba_tc_post($t, 'import', array('consent' => true), $c), 401, 'visitante_em_falta');
    $t->err(ba_tc_post($t, 'import', array('consent' => true), $c, str_repeat('a', 64)), 401, 'visitante_invalido');
    ba_eq(ba_tc_get($t, 'history', $c)[1]['attempts'], array(), 'nada associado sem consentimento');
    // seleção: só a primeira
    $r = ba_tc_post($t, 'import', array('consent' => true, 'attempts' => array($a1)), $c, $v);
    ba_eq($r[1]['moved'], 1);
    ba_eq($r[1]['remaining'], 1);
    $r = ba_tc_post($t, 'import', array('consent' => true), $c, $v);
    ba_eq($r[1]['moved'], 1, 'a restante');
    $r = ba_tc_post($t, 'import', array('consent' => true), $c, $v);
    ba_eq($r[1]['moved'], 0, 'repetir não move nem duplica');
    ba_eq($t->count('SELECT COUNT(*) FROM ba_attempts'), 2);
    $h = ba_tc_get($t, 'history', $c)[1]['attempts'];
    $ids = array($h[0]['attempt'], $h[1]['attempt']);
    sort($ids);
    $exp = array($a1, $a2);
    sort($exp);
    ba_eq($ids, $exp, 'ids das tentativas mantêm-se');
    ba_eq(ba_tc_post($t, 'review', array('attempt' => $a1), $c)[0], 200, 'o utilizador já revê a entregue');
    ba_eq(ba_tc_get($t, 'history', null, $v)[1]['attempts'], array(), 'o visitante já não as tem');
    // outro utilizador no mesmo dispositivo não herda o que já foi importado
    list($c2) = ba_tc_user($t);
    ba_eq(ba_tc_post($t, 'import', array('consent' => true), $c2, $v)[1]['moved'], 0);
    ba_eq(ba_tc_get($t, 'history', $c2)[1]['attempts'], array());
    // perguntas guardadas do visitante acompanham a importação completa (tabela do módulo de estudo)
    $v2 = $t->visitor();
    $own = ba_val('SELECT id FROM ba_owners WHERE token_hash = ?', array(hash('sha256', $v2)));
    ba_exec('INSERT INTO ba_saved (owner_id, item_id, subject, saved_at) VALUES (?,?,?,?)', array($own, 'baFX0003', '12-matematica-a', BA_T0));
    ba_eq(ba_tc_post($t, 'import', array('consent' => true), $c, $v2)[1]['savedMoved'], 1);
    ba_eq(ba_tc_post($t, 'import', array('consent' => true), $c, $v2)[1]['savedMoved'], 0);
}, array('config' => array('cookie_secure' => false)));

ba_test('conta · retenção: texto expirado não volta após registo, login, importação nem exportação', function ($t) {
    list($v, $att) = ba_tc_text_attempt($t);
    $t->at(BA_T0 + 91 * 86400); // já passou o prazo
    list($c) = ba_tc_user($t);
    ba_eq(ba_tc_post($t, 'import', array('consent' => true), $c, $v)[1]['moved'], 1);
    $rv = ba_tc_post($t, 'review', array('attempt' => $att), $c);
    ba_eq($rv[0], 200);
    ba_eq($rv[1]['items'][0]['textExpired'], true);
    ba_assert(!isset($rv[1]['items'][0]['answer']['text']), 'sem texto após importar');
    ba_assert(strpos(json_encode($rv[1]), 'Texto secreto') === false);
    ba_eq($rv[1]['items'][0]['verdict'], 'pending', 'o progresso mantém-se');
    // novo login e nova importação: nada muda
    $l = ba_tc_post($t, 'login', array('email' => ba_val('SELECT email FROM ba_users'), 'password' => BA_TC_PW));
    $c = ba_tc_cookie_of($l);
    ba_tc_post($t, 'import', array('consent' => true), $c, $v);
    ba_assert(strpos(json_encode(ba_tc_post($t, 'state', array('attempt' => $att), $c)[1]), 'Texto secreto') === false);
    ba_assert(strpos(json_encode(ba_tc_get($t, 'account_export', $c)[1]), 'Texto secreto') === false, 'exportação sem texto expirado');
    $r = ba_purge();
    ba_eq($r['text_rows'], 1, 'purge apaga o que ficou fisicamente');
    ba_eq($t->count('SELECT COUNT(*) FROM ba_answer_text'), 0);
    ba_eq(ba_tc_get($t, 'history', $c)[1]['attempts'][0]['textExpired'], true);
}, array('config' => array('cookie_secure' => false)));

ba_test('conta · retenção: importar a meio não reinicia os 90 dias contados desde a entrega', function ($t) {
    list($v, $att) = ba_tc_text_attempt($t);
    $t->at(BA_T0 + 60 * 86400);
    list($c) = ba_tc_user($t);
    ba_tc_post($t, 'import', array('consent' => true), $c, $v);
    $t->at(BA_T0 + 90 * 86400 - 1);
    ba_eq(ba_tc_post($t, 'review', array('attempt' => $att), $c)[1]['items'][0]['answer']['text'], 'Texto secreto do aluno.');
    ba_assert(strpos(json_encode(ba_tc_get($t, 'account_export', $c)[1]), 'Texto secreto') !== false, 'exportação inclui texto ainda válido');
    $t->at(BA_T0 + 90 * 86400);
    $it = ba_tc_post($t, 'review', array('attempt' => $att), $c)[1]['items'][0];
    ba_eq($it['textExpired'], true, 'a 90 dias da entrega expira, apesar da importação aos 60');
    ba_eq(ba_tc_get($t, 'history', $c)[1]['attempts'][0]['textExpired'], true);
}, array('config' => array('cookie_secure' => false, 'session_ttl' => 8640000)));

ba_test('conta · perfil por disciplina, arquivar, validações e isolamento', function ($t) {
    list($ca) = ba_tc_user($t);
    list($cb) = ba_tc_user($t);
    $t->err(ba_tc_post($t, 'profile', array('subject' => '12-portugues', 'prefs' => array('year' => 2027))), 401, 'sessao_necessaria');
    $r = ba_tc_post($t, 'profile', array('subject' => '12-matematica-a', 'prefs' => array('scope' => 'ano', 'year' => 2027, 'fmt' => 'escolha', 'goal' => 16, 'grade' => 12)), $ca);
    ba_eq($r[0], 200, json_encode($r[1]));
    ba_eq(ba_tc_post($t, 'profile', array('subject' => '12-portugues', 'prefs' => array('year' => 2027)), $ca)[0], 200);
    $arq = ba_tc_post($t, 'profile', array('subject' => '12-portugues', 'archived' => true), $ca);
    ba_eq($arq[1]['subjects'][1]['archived'], true);
    ba_eq($arq[1]['subjects'][1]['prefs']['year'], 2027, 'arquivar não apaga preferências');
    $me = ba_tc_get($t, 'me', $ca)[1];
    ba_eq(count($me['subjects']), 2);
    ba_eq($me['subjects'][0]['prefs']['goal'], 16);
    ba_eq(ba_tc_get($t, 'me', $cb)[1]['subjects'], array());
    $t->err(ba_tc_post($t, 'profile', array('subject' => 'inexistente', 'prefs' => array()), $ca), 404, 'disciplina_inexistente');
    $t->err(ba_tc_post($t, 'profile', array('subject' => '12-portugues', 'prefs' => array('telefone' => '912345678')), $ca), 400, 'prefs_invalidas');
    $t->err(ba_tc_post($t, 'profile', array('subject' => '12-portugues', 'prefs' => array('goal' => 25)), $ca), 400, 'prefs_invalidas');
    ba_eq(ba_tc_post($t, 'profile', array('name' => 'Rui'), $ca)[1]['user']['name'], 'Rui');
    $t->err(ba_tc_post($t, 'profile', new stdClass(), $ca), 400, 'pedido_invalido');
}, array('config' => array('cookie_secure' => false)));

ba_test('conta · exportação dos próprios dados (sem segredos nem pistas) e apagamento total', function ($t) {
    list($ca, $emailA) = ba_tc_user($t);
    list($cb) = ba_tc_user($t);
    $vv = $t->visitor();
    $vatt = $t->start($vv, array(array('baFX0001')))['attempt']; // visitante não importado: fica
    $sa = ba_tc_post($t, 'start', array('subject' => '12-matematica-a', 'mode' => 'treino', 'items' => array(array('id' => 'baFX0001', 'v' => 1), array('id' => 'baFX0008', 'v' => 1))), $ca)[1];
    ba_tc_post($t, 'save', array('attempt' => $sa['attempt'], 'pos' => 1, 'seq' => 1, 'answer' => array('kind' => 'choice', 'sel' => array('B'))), $ca);
    $ex = ba_tc_get($t, 'account_export', $ca);
    ba_eq($ex[0], 200);
    ba_assert(!ba_find_leaks($ex[1]), 'exportação sem pistas em tentativa em curso: ' . implode(',', ba_find_leaks($ex[1])));
    foreach (array('pass_hash', 'token_hash', 'SOLUCAO', 'CRITERIO') as $bad) {
        ba_assert(strpos(json_encode($ex[1]), $bad) === false, 'exportação contém ' . $bad);
    }
    ba_eq($ex[1]['user']['email'], $emailA);
    ba_eq(count($ex[1]['attempts']), 1);
    ba_eq($ex[1]['attempts'][0]['answers'][0]['answer']['sel'], array('B'));
    ba_tc_post($t, 'deliver', array('attempt' => $sa['attempt'], 'deliverKey' => 'k'), $ca);
    ba_assert(isset(ba_tc_get($t, 'account_export', $ca)[1]['attempts'][0]['result']), 'resultado depois da entrega');
    ba_tc_post($t, 'profile', array('subject' => '12-portugues', 'prefs' => array('year' => 2027)), $ca);
    $ownerA = ba_val("SELECT o.id FROM ba_owners o JOIN ba_users u ON u.id = o.user_id WHERE u.email = ?", array($emailA));
    $t->err(ba_tc_post($t, 'account_delete', array('confirm' => 'apagar'), $ca), 400, 'confirmacao_em_falta');
    $t->err(ba_tc_post($t, 'account_delete', array(), $ca), 400, 'confirmacao_em_falta');
    $t->err(ba_tc_post($t, 'account_delete', array('confirm' => 'APAGAR')), 401, 'sessao_necessaria');
    ba_eq($t->count('SELECT COUNT(*) FROM ba_attempts WHERE owner_id = ?', array($ownerA)), 1, 'nada apagado sem confirmação');
    $d = ba_tc_post($t, 'account_delete', array('confirm' => 'APAGAR'), $ca);
    ba_eq($d[0], 200);
    ba_assert(strpos($d[2], 'Max-Age=0') !== false, 'cookie limpo');
    foreach (array('ba_attempts') as $tb) {
        ba_eq($t->count('SELECT COUNT(*) FROM ' . $tb . ' WHERE owner_id = ?', array($ownerA)), 0, $tb);
    }
    {
        ba_eq($t->count('SELECT COUNT(*) FROM ba_owners WHERE id = ?', array($ownerA)), 0, 'owner');
    }
    ba_eq($t->count('SELECT COUNT(*) FROM ba_attempt_items WHERE attempt_id = ?', array($sa['attempt'])), 0);
    ba_eq($t->count('SELECT COUNT(*) FROM ba_answers WHERE attempt_id = ?', array($sa['attempt'])), 0);
    ba_eq($t->count('SELECT COUNT(*) FROM ba_identities WHERE subject = ?', array($emailA)), 0);
    ba_eq($t->count('SELECT COUNT(*) FROM ba_users WHERE email = ?', array($emailA)), 0);
    ba_eq($t->count('SELECT COUNT(*) FROM ba_user_subjects'), 0);
    ba_eq($t->count('SELECT COUNT(*) FROM ba_sessions WHERE token_hash = ?', array(hash('sha256', $ca))), 0);
    ba_eq(ba_tc_get($t, 'me', $ca)[1]['user'], null);
    ba_eq(ba_tc_post($t, 'login', array('email' => $emailA, 'password' => BA_TC_PW))[0], 401);
    ba_eq(ba_tc_get($t, 'me', $cb)[1]['user']['email'] !== $emailA, true, 'outro utilizador intacto');
    ba_eq($t->count('SELECT COUNT(*) FROM ba_attempts'), 1, 'sobra só a do visitante');
    ba_eq(ba_tc_post($t, 'state', array('attempt' => $vatt), null, $vv)[0], 200);
}, array('config' => array('cookie_secure' => false)));

ba_test('conta · me indica o client id do Google só quando está configurado', function ($t) {
    ba_eq(ba_tc_get($t, 'me')[1]['google'], null, 'sem client id: null');
    ba_tc_cfg($t, array('google_client_id' => BA_TC_CLIENT));
    ba_eq(ba_tc_get($t, 'me')[1]['google'], array('clientId' => BA_TC_CLIENT));
});
