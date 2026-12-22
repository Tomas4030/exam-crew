<?php
/**
 * Bom Aluno · conta, dados pessoais e sessão (cartão M4). Compatível com PHP 7.4 a 8.3.
 *
 * Ações (todas registadas com ba_register_routes; as de escrita são POST e exigem X-Requested-With, como no núcleo):
 *   register, verify, login, logout, forgot, reset, google, me (GET), profile, import, account_export (GET), account_delete.
 *
 * Princípios
 *  - Visitante continua sem barreira: nada aqui é exigido para treinar. A conta é opcional.
 *  - Identidade = (fornecedor, assunto): 'password' + email normalizado, 'google' + sub. NUNCA se funde por email.
 *  - Palavras-passe: password_hash/password_verify sobre SHA-256(palavra-passe) em base64 (evita o corte aos 72 bytes do bcrypt).
 *  - Tokens (verificação, recuperação) e sessões: valor aleatório de 256 bits; só o hash SHA-256 fica na base. Uso único.
 *  - Respostas que não revelam contas: register e forgot respondem sempre o mesmo; login falha sempre com o mesmo erro.
 *  - Sessão: cookie ba_s, HttpOnly, SameSite=Lax, Secure (configurável só para http local). O núcleo recebe o dono por
 *    ba_resolve_user_owner($ctx), que lê o cookie (de $ctx['cookies'] se existir, senão de $_COOKIE).
 *  - Email: adaptador 'file' por omissão (escreve <dados>/outbox/*.eml, nunca envia). 'mail' e 'smtp' só por configuração.
 *  - A retenção do texto (90 dias) não é tocada aqui: importar muda só o dono da tentativa (owner_id); delivered_at,
 *    last_activity e ba_answer_text ficam como estão. Nada restaura texto expirado.
 *
 * Chaves de configuração novas (todas opcionais; valores por omissão em ba_acc_defaults(), documentados em config.exemplo.php).
 */

function ba_acc_defaults()
{
    return array(
        'accounts_enabled' => null,      // true liga registo e entrada; null ou false: desligados (null só liga em test_mode)
        'session_ttl' => 2592000,        // 30 dias
        'cookie_secure' => true,         // false só para http local
        'cookie_path' => null,           // null => pasta-mãe de treino/ (ex.: /exercicios/)
        'site_url' => '',                // origem usada nas ligações dos emails (ex.: https://exemplo.pt)
        'verify_ttl' => 172800,          // 48 h
        'reset_ttl' => 3600,             // 1 h
        'password_min' => 8,
        'google_client_id' => '',        // vazio => entrar com Google indisponível (503 google_indisponivel)
        'google_jwks_file' => null,      // caminho de um JWKS local (testes ou cópia fixa)
        'google_jwks_url' => 'https://www.googleapis.com/oauth2/v3/certs',
        'google_jwks_ttl' => 21600,
        'google_leeway' => 30,
        'mail_adapter' => 'file',        // 'file' | 'mail' | 'smtp' | 'null'
        'mail_from' => 'nao-responder@localhost.invalid',
        'mail_smtp' => array('host' => '', 'port' => 587, 'secure' => 'tls', 'user' => '', 'pass' => '', 'timeout' => 10),
        // [máximo, janela em segundos]
        'auth_limits' => array(
            'login_ip' => array(100, 900), 'login_email' => array(8, 900),
            'register_ip' => array(60, 3600), 'register_email' => array(5, 3600),
            'forgot_ip' => array(60, 3600), 'forgot_email' => array(3, 3600),
            'token_ip' => array(60, 3600), 'google_ip' => array(100, 900),
        ),
    );
}

/** Valor de configuração do módulo: ba_config() por cima de ba_acc_defaults() (arrays aninhados fundem-se). */
function ba_acc_cfg($k)
{
    $d = ba_acc_defaults();
    $c = ba_config();
    if (!array_key_exists($k, $d)) {
        return isset($c[$k]) ? $c[$k] : null;
    }
    if (isset($c[$k]) && is_array($d[$k]) && is_array($c[$k])) {
        return array_merge($d[$k], $c[$k]);
    }
    return isset($c[$k]) ? $c[$k] : $d[$k];
}

/** Contas ligadas? Só por decisão expressa (accounts_enabled => true); o modo de teste liga-as por omissão. */
function ba_acc_enabled()
{
    $v = ba_acc_cfg('accounts_enabled');
    return $v === null ? !empty(ba_config()['test_mode']) : $v === true;
}

/** Mostrar ligações para a conta? Com as contas desligadas, só a quem ainda tem sessão (para sair, exportar ou eliminar). */
function ba_acc_visible($ctx)
{
    return ba_acc_enabled() || ba_acc_session_user($ctx) !== null;
}

/** Há envio real de email? 'file' só guarda em disco, por isso só conta em modo de teste. Sem site_url as ligações não abrem. */
function ba_acc_email_ready()
{
    $ad = (string)ba_acc_cfg('mail_adapter');
    if (!empty(ba_config()['test_mode'])) {
        return true;
    }
    return ($ad === 'mail' || ($ad === 'smtp' && ba_acc_cfg('mail_smtp')['host'] !== '')) && (string)ba_acc_cfg('site_url') !== '';
}

/** Registo e entrada param aqui com as contas desligadas; com $email, também quando não há como enviar a mensagem prometida. */
function ba_acc_gate($email = false)
{
    if (!ba_acc_enabled()) {
        ba_fail('contas_desligadas', 'A conta ainda não está disponível. Podes treinar sem conta.', 503);
    }
    if ($email && !ba_acc_email_ready()) {
        ba_fail('email_indisponivel', 'De momento não conseguimos enviar emails. Tenta mais tarde.', 503);
    }
}

ba_register_routes(array(
    'register' => array('methods' => array('POST'), 'owner' => false, 'fn' => 'ba_act_conta_register'),
    'verify' => array('methods' => array('POST'), 'owner' => false, 'fn' => 'ba_act_conta_verify'),
    'login' => array('methods' => array('POST'), 'owner' => false, 'fn' => 'ba_act_conta_login'),
    'logout' => array('methods' => array('POST'), 'owner' => false, 'fn' => 'ba_act_conta_logout'),
    'forgot' => array('methods' => array('POST'), 'owner' => false, 'fn' => 'ba_act_conta_forgot'),
    'reset' => array('methods' => array('POST'), 'owner' => false, 'fn' => 'ba_act_conta_reset'),
    'google' => array('methods' => array('POST'), 'owner' => false, 'fn' => 'ba_act_conta_google'),
    'me' => array('methods' => array('GET'), 'owner' => false, 'fn' => 'ba_act_conta_me'),
    'profile' => array('methods' => array('POST'), 'owner' => false, 'fn' => 'ba_act_conta_profile'),
    'import' => array('methods' => array('POST'), 'owner' => false, 'fn' => 'ba_act_conta_import'),
    'account_export' => array('methods' => array('GET'), 'owner' => false, 'fn' => 'ba_act_conta_export'),
    'account_delete' => array('methods' => array('POST'), 'owner' => false, 'fn' => 'ba_act_conta_delete'),
));

// --- utilitários -----------------------------------------------------------------------------------

/**
 * Limitação de ritmo com janela configurável. Conta SEMPRE (existam ou não contas), para não servir de oráculo.
 * @param string $bucket nome do limite em auth_limits (ou array(máx, janela))
 */
function ba_acc_throttle($bucket, $key, $now, $limit = null)
{
    if ($limit === null) {
        $l = ba_acc_cfg('auth_limits');
        $limit = isset($l[$bucket]) ? $l[$bucket] : array(60, 3600);
    }
    $max = (int)$limit[0];
    $win = max(1, (int)$limit[1]);
    $slot = (int)floor($now / $win);
    $k = substr(sha1($bucket . '|' . $key . '|' . $slot), 0, 40);
    $exp = ($slot + 1) * $win;
    $st = ba_exec('UPDATE ba_throttle SET hits = hits + 1 WHERE k = ?', array($k));
    if ($st->rowCount() < 1) {
        try {
            ba_exec('INSERT INTO ba_throttle (k, hits, exp) VALUES (?,?,?)', array($k, 1, $exp));
        } catch (PDOException $e) {
            ba_exec('UPDATE ba_throttle SET hits = hits + 1 WHERE k = ?', array($k));
        }
    }
    $hits = (int)ba_val('SELECT hits FROM ba_throttle WHERE k = ?', array($k));
    if ($hits > $max) {
        ba_fail('ritmo_excedido', 'Demasiados pedidos. Espera um pouco e tenta de novo.', 429, array(),
            array('Retry-After' => (string)max(1, $exp - $now)));
    }
}

/** Limpeza barata e oportunista (sessões, tokens e janelas expirados). Nunca toca em texto de respostas. */
function ba_acc_cleanup($now)
{
    ba_exec('DELETE FROM ba_sessions WHERE expires_at <= ?', array($now));
    ba_exec('DELETE FROM ba_tokens WHERE expires_at <= ?', array($now - 86400));
    ba_exec('DELETE FROM ba_throttle WHERE exp <= ?', array($now));
}

function ba_acc_norm_email($v)
{
    if (!is_string($v)) {
        return null;
    }
    $e = trim($v);
    if ($e === '' || strlen($e) > 160) {
        return null;
    }
    $e = function_exists('mb_strtolower') ? mb_strtolower($e, 'UTF-8') : strtolower($e);
    if (!preg_match('/^[\x21-\x7e]+$/', $e) || !filter_var($e, FILTER_VALIDATE_EMAIL)) {
        return null;
    }
    return $e;
}

function ba_acc_check_password($pw)
{
    if (!is_string($pw)) {
        ba_fail('pedido_invalido', 'Falta a palavra-passe.', 400);
    }
    if (!preg_match('//u', $pw)) {
        ba_fail('pedido_invalido', 'A palavra-passe tem caracteres inválidos.', 400);
    }
    $min = max(8, (int)ba_acc_cfg('password_min'));
    if (ba_strlen($pw) < $min) {
        ba_fail('palavra_passe_curta', 'A palavra-passe tem de ter pelo menos ' . $min . ' caracteres.', 400);
    }
    if (strlen($pw) > 1024) {
        ba_fail('palavra_passe_longa', 'A palavra-passe é demasiado longa.', 400);
    }
    return $pw;
}

function ba_acc_prehash($pw)
{
    return base64_encode(hash('sha256', $pw, true));
}

function ba_acc_hash_password($pw)
{
    return password_hash(ba_acc_prehash($pw), PASSWORD_DEFAULT);
}

/** Hash bcrypt (custo 10) pré-calculado: o ramo «conta inexistente» não paga password_hash no pedido. */
function ba_acc_dummy_hash()
{
    return '$2y$10$kspWuxZdcz/m5bCaxNrG5.oi3TH0vlaFbHhk2tS17UXC.1x9PLypi';
}

function ba_acc_name($v)
{
    if (!is_string($v)) {
        return null;
    }
    $n = trim(preg_replace('/[\x00-\x1f\x7f]+/u', ' ', $v));
    if ($n === '' || !preg_match('//u', $n)) {
        return null;
    }
    if (ba_strlen($n) > 40) {
        $n = function_exists('mb_substr') ? mb_substr($n, 0, 40, 'UTF-8') : substr($n, 0, 40);
    }
    return $n;
}

function ba_acc_token_in($in, $k = 'token')
{
    if (!isset($in[$k]) || !is_string($in[$k]) || !preg_match('/^[a-f0-9]{64}$/', $in[$k])) {
        ba_fail('token_invalido', 'A ligação é inválida ou expirou. Pede uma nova.', 400);
    }
    return $in[$k];
}

// --- email -----------------------------------------------------------------------------------------

function ba_acc_mime_subject($s)
{
    return '=?UTF-8?B?' . base64_encode($s) . '?=';
}

/** Envia (ou guarda) uma mensagem. Devolve true se entregue ao adaptador. Nunca lança nem regista o conteúdo. */
function ba_acc_mail($to, $subject, $body, $now)
{
    $ad = (string)ba_acc_cfg('mail_adapter');
    $from = (string)ba_acc_cfg('mail_from');
    try {
        if ($ad === 'file') {
            $dir = rtrim(ba_config()['data_dir'], '/\\') . '/outbox';
            if (!is_dir($dir) && !@mkdir($dir, 0755, true) && !is_dir($dir)) {
                return false;
            }
            $raw = ba_acc_mail_raw($from, $to, $subject, $body, $now);
            $file = $dir . '/' . gmdate('Ymd-His') . '-' . sprintf('%06d', (int)(fmod(microtime(true), 1) * 1000000)) . '-' . substr(ba_new_id(), 0, 6) . '.eml';
            return file_put_contents($file, "X-BA-Local-Outbox: guardado em ficheiro, nunca enviado\r\n" . $raw, LOCK_EX) !== false;
        }
        if ($ad === 'mail') {
            $headers = 'From: ' . $from . "\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: 8bit";
            return (bool)@mail($to, ba_acc_mime_subject($subject), $body, $headers);
        }
        if ($ad === 'smtp') {
            $r = ba_acc_smtp_run(ba_acc_cfg('mail_smtp'), $from, $to, ba_acc_mail_raw($from, $to, $subject, $body, $now));
            if (!$r['ok']) {
                error_log('[bomaluno] falha ao enviar email: SMTP ' . $r['step'] . ' ' . $r['code']); // sem endereços nem conteúdo
            }
            return $r['ok'];
        }
    } catch (Throwable $e) {
        error_log('[bomaluno] falha ao enviar email: ' . get_class($e));
        return false;
    }
    return false; // 'null' ou desconhecido: desligado
}

function ba_acc_mail_raw($from, $to, $subject, $body, $now)
{
    return 'From: ' . $from . "\r\n"
        . 'To: ' . $to . "\r\n"
        . 'Subject: ' . ba_acc_mime_subject($subject) . "\r\n"
        . 'Date: ' . gmdate('D, d M Y H:i:s', $now) . " +0000\r\n"
        . 'Message-ID: <' . ba_new_id() . '@' . ba_acc_mail_host($from) . ">\r\n"
        . "MIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\n"
        . str_replace("\n", "\r\n", str_replace("\r\n", "\n", $body)) . "\r\n";
}

/** Endereço simples de «Nome <a@b.pt>» ou «a@b.pt» (o envelope SMTP não aceita o nome). */
function ba_acc_mail_addr($v)
{
    return trim(preg_match('/<([^<>]+)>/', (string)$v, $m) ? $m[1] : (string)$v);
}

/** Domínio com que o servidor se apresenta (EHLO, Message-ID): o do remetente. Um nome inventado conta como sinal de spam. */
function ba_acc_mail_host($from)
{
    $h = strtolower(substr((string)strrchr(ba_acc_mail_addr($from), '@'), 1));
    return preg_match('/^[a-z0-9.-]+$/', $h) ? $h : 'localhost';
}

/**
 * SMTP mínimo (STARTTLS ou SSL, com o certificado verificado, e AUTH LOGIN). Com $raw === null só liga, cifra e autentica: não
 * envia nada. Devolve {ok, step: etapa onde parou, code: código do servidor ou ''}; nunca credenciais, endereços nem conteúdo.
 */
function ba_acc_smtp_run($s, $from, $to, $raw)
{
    $step = 'configuração';
    $code = '';
    $end = function ($ok) use (&$step, &$code) {
        return array('ok' => $ok, 'step' => $ok ? 'fim' : $step, 'code' => $code);
    };
    $from = ba_acc_mail_addr($from);
    $to = ba_acc_mail_addr($to);
    if (empty($s['host']) || preg_match('/[\s<>]/', $from . $to) || !in_array($s['secure'], array('tls', 'ssl', ''), true)) {
        return $end(false);
    }
    $timeout = max(1, (int)$s['timeout']);
    $step = 'ligação';
    $ctx = stream_context_create(array('ssl' => array('peer_name' => $s['host'])));
    $fp = @stream_socket_client(($s['secure'] === 'ssl' ? 'ssl://' : 'tcp://') . $s['host'] . ':' . (int)$s['port'], $en, $es, $timeout, STREAM_CLIENT_CONNECT, $ctx);
    if (!$fp) {
        return $end(false);
    }
    stream_set_timeout($fp, $timeout);
    $reply = function ($name, $expect) use ($fp, &$step, &$code) {
        $step = $name;
        $code = '';
        while (($l = fgets($fp, 1024)) !== false) {
            $code = substr($l, 0, 3);
            if (!isset($l[3]) || $l[3] !== '-') {
                break;
            }
        }
        $code = preg_match('/^\d{3}$/', $code) ? $code : '';
        return in_array($code, (array)$expect, true);
    };
    $cmd = function ($name, $c, $expect) use ($fp, $reply) {
        @fwrite($fp, $c . "\r\n");
        return $reply($name, $expect);
    };
    $ehlo = 'EHLO ' . ba_acc_mail_host($from);
    $ok = $reply('saudação', '220') && $cmd('EHLO', $ehlo, '250');
    if ($ok && $s['secure'] === 'tls') {
        $ok = $cmd('STARTTLS', 'STARTTLS', '220');
        if ($ok) {
            $step = 'certificado TLS';
            $ok = @stream_socket_enable_crypto($fp, true, STREAM_CRYPTO_METHOD_TLS_CLIENT) === true && $cmd('EHLO', $ehlo, '250');
        }
    }
    if ($ok && (string)$s['user'] !== '') {
        $ok = $cmd('autenticação', 'AUTH LOGIN', '334') && $cmd('autenticação', base64_encode($s['user']), '334')
            && $cmd('autenticação', base64_encode($s['pass']), '235');
    }
    if ($ok && $raw !== null) {
        $ok = $cmd('remetente', 'MAIL FROM:<' . $from . '>', '250') && $cmd('destinatário', 'RCPT TO:<' . $to . '>', array('250', '251'))
            && $cmd('DATA', 'DATA', '354') && $cmd('mensagem', preg_replace('/^\./m', '..', rtrim($raw, "\r\n")) . "\r\n.", '250');
    }
    @fwrite($fp, "QUIT\r\n");
    fclose($fp);
    return $end($ok);
}

function ba_acc_link($fragment, $token)
{
    return rtrim((string)ba_acc_cfg('site_url'), '/') . '/exercicios/conta/#' . $fragment . '=' . $token;
}

// --- utilizadores, tokens, sessões ---------------------------------------------------------------------

/** Cria utilizador + owner + identidade numa transação. Devolve o id do utilizador. */
function ba_acc_create_user($provider, $subject, $email, $verified, $passHash, $name, $now)
{
    $uid = ba_new_id();
    $db = ba_db();
    $db->beginTransaction();
    try {
        ba_exec('INSERT INTO ba_users (id, name, email, created_at, last_login) VALUES (?,?,?,?,?)', array($uid, $name, $email, $now, null));
        ba_exec('INSERT INTO ba_identities (provider, subject, user_id, email, email_verified, pass_hash, created_at) VALUES (?,?,?,?,?,?,?)',
            array($provider, $subject, $uid, $email, $verified ? 1 : 0, $passHash, $now));
        ba_exec('INSERT INTO ba_owners (id, kind, token_hash, user_id, created_at, last_seen) VALUES (?,?,?,?,?,?)',
            array(ba_new_id(), 'user', null, $uid, $now, $now));
        $db->commit();
    } catch (Exception $e) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $e;
    }
    return $uid;
}

function ba_acc_owner_for($uid, $now)
{
    $o = ba_row("SELECT * FROM ba_owners WHERE user_id = ? AND kind = 'user'", array($uid));
    if (!$o) {
        $id = ba_new_id();
        ba_exec('INSERT INTO ba_owners (id, kind, token_hash, user_id, created_at, last_seen) VALUES (?,?,?,?,?,?)',
            array($id, 'user', null, $uid, $now, $now));
        $o = ba_row('SELECT * FROM ba_owners WHERE id = ?', array($id));
    }
    return $o;
}

/**
 * Emite um token de uso único. Devolve o valor em claro (só vai por email).
 * 'reset': apaga os anteriores. 'verify': NÃO apaga as ligações pendentes (cada uma fica presa à palavra-passe do registo
 * que a gerou, em $passHash; no máximo 5 pendentes, as mais antigas caem primeiro).
 */
function ba_acc_token_issue($uid, $kind, $ttl, $now, $passHash = null)
{
    $token = bin2hex(random_bytes(32));
    if ($kind === 'verify') {
        ba_exec('DELETE FROM ba_tokens WHERE user_id = ? AND kind = ? AND (expires_at <= ? OR used_at IS NOT NULL)', array($uid, $kind, $now));
        $old = ba_rows('SELECT token_hash FROM ba_tokens WHERE user_id = ? AND kind = ? ORDER BY created_at DESC, token_hash', array($uid, $kind));
        foreach (array_slice($old, 4) as $r) {
            ba_exec('DELETE FROM ba_tokens WHERE token_hash = ?', array($r['token_hash']));
        }
    } else {
        ba_exec('DELETE FROM ba_tokens WHERE user_id = ? AND kind = ?', array($uid, $kind));
    }
    ba_exec('INSERT INTO ba_tokens (token_hash, kind, user_id, expires_at, used_at, created_at, pass_hash) VALUES (?,?,?,?,?,?,?)',
        array(hash('sha256', $token), $kind, $uid, $now + (int)$ttl, null, $now, $passHash));
    return $token;
}

/** Consome um token (atómico: só uma execução ganha). Devolve o user_id ou lança token_invalido. */
function ba_acc_token_claim($token, $kind, $now)
{
    $h = hash('sha256', $token);
    $row = ba_row('SELECT user_id FROM ba_tokens WHERE token_hash = ? AND kind = ?', array($h, $kind));
    $st = ba_exec('UPDATE ba_tokens SET used_at = ? WHERE token_hash = ? AND kind = ? AND used_at IS NULL AND expires_at > ?',
        array($now, $h, $kind, $now));
    if (!$row || $st->rowCount() < 1) {
        ba_fail('token_invalido', 'A ligação é inválida ou expirou. Pede uma nova.', 400);
    }
    return $row['user_id'];
}

function ba_acc_cookie_value($ctx)
{
    $v = null;
    if (isset($ctx['cookies']) && is_array($ctx['cookies']) && isset($ctx['cookies']['ba_s'])) {
        $v = $ctx['cookies']['ba_s'];
    } elseif (isset($_COOKIE['ba_s'])) {
        $v = $_COOKIE['ba_s'];
    }
    return (is_string($v) && preg_match('/^[a-f0-9]{64}$/', $v)) ? $v : null;
}

function ba_acc_cookie_path()
{
    $p = ba_acc_cfg('cookie_path');
    if (is_string($p) && $p !== '') {
        return $p;
    }
    if (!empty($_SERVER['SCRIPT_NAME']) && is_string($_SERVER['SCRIPT_NAME'])) {
        $d = dirname(dirname(str_replace('\\', '/', $_SERVER['SCRIPT_NAME'])));
        return rtrim($d === '.' ? '' : $d, '/') . '/';
    }
    return '/';
}

/** Emite Set-Cookie (e regista a linha em $GLOBALS['ba_cookie_out'], que os testes em processo leem). */
function ba_acc_set_cookie($value, $expires, $now)
{
    $line = 'ba_s=' . $value . '; Path=' . ba_acc_cookie_path()
        . '; Expires=' . gmdate('D, d M Y H:i:s', $expires) . ' GMT; Max-Age=' . max(0, $expires - $now)
        . '; HttpOnly; SameSite=Lax' . (ba_acc_cfg('cookie_secure') ? '; Secure' : '');
    if (!isset($GLOBALS['ba_cookie_out']) || !is_array($GLOBALS['ba_cookie_out'])) {
        $GLOBALS['ba_cookie_out'] = array();
    }
    $GLOBALS['ba_cookie_out'][] = $line;
    if (PHP_SAPI !== 'cli' && !headers_sent()) {
        header('Set-Cookie: ' . $line, false);
    }
}

/** Abre uma sessão nova (id novo a cada login) e envia o cookie. */
function ba_acc_session_open($ctx, $uid, $now)
{
    $old = ba_acc_cookie_value($ctx);
    if ($old !== null) {
        ba_exec('DELETE FROM ba_sessions WHERE token_hash = ?', array(hash('sha256', $old)));
    }
    $token = bin2hex(random_bytes(32));
    $exp = $now + max(60, (int)ba_acc_cfg('session_ttl'));
    ba_exec('INSERT INTO ba_sessions (token_hash, user_id, created_at, expires_at, last_seen) VALUES (?,?,?,?,?)',
        array(hash('sha256', $token), $uid, $now, $exp, $now));
    ba_exec('UPDATE ba_users SET last_login = ? WHERE id = ?', array($now, $uid));
    ba_acc_set_cookie($token, $exp, $now);
}

/** Utilizador da sessão do pedido (ou null). Não lança. */
function ba_acc_session_user($ctx)
{
    $c = ba_acc_cookie_value($ctx);
    if ($c === null) {
        return null;
    }
    $now = isset($ctx['now']) ? $ctx['now'] : ba_now();
    $h = hash('sha256', $c);
    $r = ba_row('SELECT u.*, s.last_seen AS s_last_seen FROM ba_sessions s JOIN ba_users u ON u.id = s.user_id
                 WHERE s.token_hash = ? AND s.expires_at > ?', array($h, $now));
    if (!$r) {
        return null;
    }
    if ($now - (int)$r['s_last_seen'] > 600) {
        ba_exec('UPDATE ba_sessions SET last_seen = ? WHERE token_hash = ?', array($now, $h));
    }
    return $r;
}

function ba_acc_require_user($ctx)
{
    $u = ba_acc_session_user($ctx);
    if (!$u) {
        ba_fail('sessao_necessaria', 'Inicia sessão para continuar.', 401);
    }
    return $u;
}

/** Contrato com o núcleo (attempts.php): dono da sessão de conta, ou null se não houver sessão válida. */
function ba_resolve_user_owner($ctx)
{
    $u = ba_acc_session_user($ctx);
    if (!$u) {
        return null;
    }
    return ba_acc_owner_for($u['id'], isset($ctx['now']) ? $ctx['now'] : ba_now());
}

function ba_acc_user_public($u)
{
    $prov = array();
    foreach (ba_rows('SELECT provider FROM ba_identities WHERE user_id = ? ORDER BY provider', array($u['id'])) as $r) {
        $prov[] = $r['provider'];
    }
    return array('id' => $u['id'], 'name' => $u['name'], 'email' => $u['email'], 'emailVerified' => true,
        'providers' => $prov, 'createdAt' => (int)$u['created_at']);
}

// --- registo, verificação, entrada, saída -------------------------------------------------------------

const BA_ACC_MSG_GENERIC = 'Se este email puder ser usado, enviámos uma mensagem com os próximos passos. Vê também a pasta de spam.';

function ba_act_conta_register($ctx)
{
    ba_acc_gate(true);
    $in = $ctx['in'];
    $now = $ctx['now'];
    ba_acc_throttle('register_ip', $ctx['ip'], $now);
    $email = ba_acc_norm_email(isset($in['email']) ? $in['email'] : null);
    if ($email === null) {
        ba_fail('email_invalido', 'O email não é válido.', 400);
    }
    $pw = ba_acc_check_password(isset($in['password']) ? $in['password'] : null);
    $name = isset($in['name']) ? ba_acc_name($in['name']) : null;
    ba_acc_throttle('register_email', $email, $now);
    ba_acc_cleanup($now);
    // O custo do hash paga-se sempre, exista ou não a conta (sem diferença de tempo útil).
    $hash = ba_acc_hash_password($pw);

    $idn = ba_row('SELECT * FROM ba_identities WHERE provider = ? AND subject = ?', array('password', $email));
    if (!$idn) {
        try {
            $uid = ba_acc_create_user('password', $email, $email, false, $hash, $name, $now);
            $idn = array('user_id' => $uid, 'email_verified' => 0);
        } catch (PDOException $e) {
            $idn = ba_row('SELECT * FROM ba_identities WHERE provider = ? AND subject = ?', array('password', $email));
            if (!$idn) {
                throw $e;
            }
        }
    }
    if ((int)$idn['email_verified'] === 0) {
        // Conta ainda por verificar: nova ligação presa à palavra-passe DESTE registo ($hash). A palavra-passe da conta só
        // passa a ser a de quem abrir a ligação e a confirmar (verify exige {token, password}); um registo anterior de
        // outra pessoa não fica com a conta.
        $t = ba_acc_token_issue($idn['user_id'], 'verify', (int)ba_acc_cfg('verify_ttl'), $now, $hash);
        ba_acc_mail($email, 'Confirma o teu email no Bom Aluno',
            "Olá,\n\nPara confirmares o teu email, abre esta ligação nas próximas 48 horas:\n"
            . ba_acc_link('verificar', $t) . "\n\nSe não foste tu, ignora esta mensagem.\n", $now);
    } else {
        ba_acc_mail($email, 'Tentativa de registo no Bom Aluno',
            "Olá,\n\nAlguém pediu para criar uma conta com este email, mas já existe uma.\n"
            . "Se foste tu, entra normalmente ou usa «Recuperar palavra-passe».\nSe não foste tu, ignora esta mensagem.\n", $now);
    }
    return array('message' => BA_ACC_MSG_GENERIC);
}

/**
 * Verifica o email. Corpo: {token, password}. A palavra-passe tem de ser a do registo que gerou ESTA ligação; só então a conta
 * fica verificada, com ESSA palavra-passe, e todas as outras ligações pendentes do email deixam de valer.
 * Qualquer falha (ligação desconhecida, expirada, usada ou palavra-passe diferente) dá a mesma resposta e não gasta a ligação.
 */
function ba_act_conta_verify($ctx)
{
    ba_acc_gate();
    $now = $ctx['now'];
    ba_acc_throttle('token_ip', $ctx['ip'], $now);
    $token = ba_acc_token_in($ctx['in']);
    $pw = isset($ctx['in']['password']) && is_string($ctx['in']['password']) ? $ctx['in']['password'] : '';
    $h = hash('sha256', $token);
    $row = ba_row('SELECT user_id, pass_hash FROM ba_tokens WHERE token_hash = ? AND kind = ? AND used_at IS NULL AND expires_at > ?',
        array($h, 'verify', $now));
    $hash = ($row && $row['pass_hash']) ? $row['pass_hash'] : ba_acc_dummy_hash();
    $match = password_verify(ba_acc_prehash($pw), $hash) && $row && $row['pass_hash'] && $pw !== '';
    if (!$match) {
        ba_fail('token_invalido', 'A ligação ou a palavra-passe não estão corretas. Usa a palavra-passe que escolheste ao registar-te ou pede uma nova ligação.', 400);
    }
    $db = ba_db();
    $db->beginTransaction();
    try {
        $uid = ba_acc_token_claim($token, 'verify', $now); // atómico: só um pedido ganha
        ba_exec('UPDATE ba_identities SET pass_hash = ?, email_verified = 1 WHERE user_id = ? AND provider = ?',
            array($row['pass_hash'], $uid, 'password'));
        ba_exec("DELETE FROM ba_tokens WHERE user_id = ? AND kind = 'verify'", array($uid)); // as outras ligações pendentes
        ba_exec('DELETE FROM ba_sessions WHERE user_id = ?', array($uid));
        $db->commit();
    } catch (Exception $e) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $e;
    }
    return array('verified' => true);
}

function ba_act_conta_login($ctx)
{
    ba_acc_gate();
    $in = $ctx['in'];
    $now = $ctx['now'];
    ba_acc_throttle('login_ip', $ctx['ip'], $now);
    $email = ba_acc_norm_email(isset($in['email']) ? $in['email'] : null);
    $pw = isset($in['password']) && is_string($in['password']) ? $in['password'] : '';
    if ($email !== null) {
        ba_acc_throttle('login_email', $email, $now);
    }
    ba_acc_cleanup($now);
    $idn = $email !== null ? ba_row('SELECT * FROM ba_identities WHERE provider = ? AND subject = ?', array('password', $email)) : null;
    $hash = ($idn && $idn['pass_hash']) ? $idn['pass_hash'] : ba_acc_dummy_hash();
    $ok = password_verify(ba_acc_prehash($pw), $hash) && $idn && $pw !== '';
    if (!$ok) {
        ba_fail('credenciais_invalidas', 'Email ou palavra-passe incorretos.', 401);
    }
    if ((int)$idn['email_verified'] !== 1) {
        ba_fail('email_nao_verificado', 'Confirma primeiro o email pela ligação que enviámos.', 403);
    }
    if (password_needs_rehash($idn['pass_hash'], PASSWORD_DEFAULT)) {
        ba_exec('UPDATE ba_identities SET pass_hash = ? WHERE provider = ? AND subject = ?',
            array(ba_acc_hash_password($pw), 'password', $email));
    }
    ba_acc_session_open($ctx, $idn['user_id'], $now);
    $u = ba_row('SELECT * FROM ba_users WHERE id = ?', array($idn['user_id']));
    return array('user' => ba_acc_user_public($u));
}

function ba_act_conta_logout($ctx)
{
    $now = $ctx['now'];
    $c = ba_acc_cookie_value($ctx);
    if ($c !== null) {
        $h = hash('sha256', $c);
        if (!empty($ctx['in']['all'])) {
            $s = ba_row('SELECT user_id FROM ba_sessions WHERE token_hash = ?', array($h));
            if ($s) {
                ba_exec('DELETE FROM ba_sessions WHERE user_id = ?', array($s['user_id']));
            }
        }
        ba_exec('DELETE FROM ba_sessions WHERE token_hash = ?', array($h));
    }
    ba_acc_set_cookie('apagado', $now - 86400, $now);
    return array('loggedOut' => true);
}

function ba_act_conta_forgot($ctx)
{
    ba_acc_gate(true);
    $now = $ctx['now'];
    ba_acc_throttle('forgot_ip', $ctx['ip'], $now);
    $email = ba_acc_norm_email(isset($ctx['in']['email']) ? $ctx['in']['email'] : null);
    if ($email !== null) {
        ba_acc_throttle('forgot_email', $email, $now);
        $idn = ba_row('SELECT * FROM ba_identities WHERE provider = ? AND subject = ?', array('password', $email));
        if ($idn) {
            $t = ba_acc_token_issue($idn['user_id'], 'reset', (int)ba_acc_cfg('reset_ttl'), $now);
            ba_acc_mail($email, 'Recuperar a palavra-passe do Bom Aluno',
                "Olá,\n\nPara escolheres uma nova palavra-passe, abre esta ligação na próxima hora (só funciona uma vez):\n"
                . ba_acc_link('recuperar', $t) . "\n\nSe não foste tu, ignora esta mensagem: a tua palavra-passe não muda.\n", $now);
        }
    }
    return array('message' => 'Se existir uma conta com este email, enviámos uma mensagem para recuperar a palavra-passe. Vê também a pasta de spam.');
}

function ba_act_conta_reset($ctx)
{
    ba_acc_gate();
    $now = $ctx['now'];
    ba_acc_throttle('token_ip', $ctx['ip'], $now);
    $token = ba_acc_token_in($ctx['in']);
    $pw = ba_acc_check_password(isset($ctx['in']['password']) ? $ctx['in']['password'] : null);
    $db = ba_db();
    $db->beginTransaction();
    try {
        $uid = ba_acc_token_claim($token, 'reset', $now);
        ba_exec('UPDATE ba_identities SET pass_hash = ?, email_verified = 1 WHERE user_id = ? AND provider = ?',
            array(ba_acc_hash_password($pw), $uid, 'password'));
        ba_exec('DELETE FROM ba_sessions WHERE user_id = ?', array($uid)); // invalida todas as sessões
        ba_exec("DELETE FROM ba_tokens WHERE user_id = ? AND kind IN ('reset','verify')", array($uid));
        $db->commit();
    } catch (Exception $e) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $e;
    }
    return array('reset' => true);
}

// --- Google (ID token RS256 verificado no servidor) --------------------------------------------------------

function ba_acc_b64u_decode($s)
{
    if (!is_string($s) || $s === '' || !preg_match('/^[A-Za-z0-9_-]+$/', $s)) {
        return false;
    }
    $r = strlen($s) % 4;
    if ($r === 1) {
        return false;
    }
    if ($r) {
        $s .= str_repeat('=', 4 - $r);
    }
    return base64_decode(strtr($s, '-_', '+/'), true);
}

function ba_acc_der_len($n)
{
    if ($n < 128) {
        return chr($n);
    }
    $b = '';
    while ($n > 0) {
        $b = chr($n & 0xff) . $b;
        $n >>= 8;
    }
    return chr(0x80 | strlen($b)) . $b;
}

function ba_acc_der_int($bin)
{
    $bin = ltrim($bin, "\x00");
    if ($bin === '' || (ord($bin[0]) & 0x80)) {
        $bin = "\x00" . $bin;
    }
    return "\x02" . ba_acc_der_len(strlen($bin)) . $bin;
}

/** Chave pública PEM (SubjectPublicKeyInfo) a partir de uma entrada RSA de um JWKS (n, e em base64url). */
function ba_acc_jwk_to_pem($jwk)
{
    $n = isset($jwk['n']) ? ba_acc_b64u_decode($jwk['n']) : false;
    $e = isset($jwk['e']) ? ba_acc_b64u_decode($jwk['e']) : false;
    if ($n === false || $e === false || $n === '' || $e === '') {
        return null;
    }
    $seq = ba_acc_der_int($n) . ba_acc_der_int($e);
    $rsa = "\x30" . ba_acc_der_len(strlen($seq)) . $seq;
    $bit = "\x00" . $rsa;
    $bitstr = "\x03" . ba_acc_der_len(strlen($bit)) . $bit;
    $alg = hex2bin('300d06092a864886f70d0101010500'); // rsaEncryption, NULL
    $body = $alg . $bitstr;
    $spki = "\x30" . ba_acc_der_len(strlen($body)) . $body;
    return "-----BEGIN PUBLIC KEY-----\n" . chunk_split(base64_encode($spki), 64, "\n") . "-----END PUBLIC KEY-----\n";
}

function ba_acc_google_unavailable()
{
    ba_fail('google_indisponivel', 'Entrar com Google não está disponível neste momento.', 503);
}

/** Intervalo mínimo entre idas à rede ao JWKS por «kid» desconhecido (cache negativa): 10 minutos. */
const BA_ACC_JWKS_MISS_SECONDS = 600;

function ba_acc_jwks_paths()
{
    $d = rtrim(ba_config()['data_dir'], '/\\');
    return array($d . '/google_jwks.cache.json', $d . '/google_jwks.meta.json');
}

/** Estado do cache (relógio do servidor): array('fetched' => último instante em que se foi à rede). */
function ba_acc_jwks_meta()
{
    list(, $mf) = ba_acc_jwks_paths();
    $m = is_file($mf) ? json_decode((string)@file_get_contents($mf), true) : null;
    return array('fetched' => is_array($m) && isset($m['fetched']) ? (int)$m['fetched'] : 0);
}

/** Vai buscar o JWKS à URL configurada (só https://). Nos testes (test_mode) aceita um substituto em $GLOBALS. */
function ba_acc_jwks_fetch($url)
{
    if (strpos($url, 'https://') !== 0) {
        return false; // só por URL configurada e segura
    }
    if (!empty(ba_config()['test_mode']) && isset($GLOBALS['ba_test_jwks_fetch']) && is_callable($GLOBALS['ba_test_jwks_fetch'])) {
        return call_user_func($GLOBALS['ba_test_jwks_fetch'], $url);
    }
    $ctx = stream_context_create(array('http' => array('timeout' => 5, 'ignore_errors' => false, 'follow_location' => 0)));
    return @file_get_contents($url, false, $ctx);
}

/** Se já se pode voltar a ir à rede por causa de um «kid» desconhecido (cache negativa de 10 min). */
function ba_acc_jwks_may_refresh($now)
{
    return $now - ba_acc_jwks_meta()['fetched'] >= BA_ACC_JWKS_MISS_SECONDS;
}

/**
 * Lê o JWKS (ficheiro local, ou URL configurada com cache em <dados>). Lança 503 se não for possível.
 * Cada ida à rede fica registada (google_jwks.meta.json); com $force só vai à rede se a última foi há >= 10 minutos,
 * por isso um «kid» desconhecido (ou inventado) não provoca idas repetidas à rede. Em testes usa-se só o ficheiro.
 */
function ba_acc_google_jwks($force = false)
{
    $f = ba_acc_cfg('google_jwks_file');
    if (is_string($f) && $f !== '') {
        $raw = is_file($f) ? file_get_contents($f) : false;
    } else {
        $url = trim((string)ba_acc_cfg('google_jwks_url'));
        list($cache, $metaFile) = ba_acc_jwks_paths();
        $now = ba_now();
        $meta = ba_acc_jwks_meta();
        $fresh = is_file($cache) && $meta['fetched'] > 0 && ($now - $meta['fetched']) < (int)ba_acc_cfg('google_jwks_ttl');
        $raw = false;
        if ($fresh && !($force && ba_acc_jwks_may_refresh($now))) {
            $raw = file_get_contents($cache);
        } elseif ($url !== '' && ($force ? ba_acc_jwks_may_refresh($now) : true)) {
            $raw = ba_acc_jwks_fetch($url);
            @file_put_contents($metaFile, json_encode(array('fetched' => $now)), LOCK_EX); // regista também as falhas
            if ($raw !== false && is_array(json_decode($raw, true))) {
                @file_put_contents($cache, $raw, LOCK_EX);
            } elseif (is_file($cache)) {
                $raw = file_get_contents($cache); // cópia antiga é melhor do que nada
            } else {
                $raw = false;
            }
        } elseif (is_file($cache)) {
            $raw = file_get_contents($cache);
        }
    }
    $j = $raw === false ? null : json_decode($raw, true);
    if (!is_array($j) || !isset($j['keys']) || !is_array($j['keys'])) {
        error_log('[bomaluno] google: JWKS indisponível');
        ba_acc_google_unavailable();
    }
    return $j['keys'];
}

function ba_acc_google_bad($reason)
{
    error_log('[bomaluno] google: token recusado (' . $reason . ')');
    ba_fail('google_invalido', 'Não foi possível validar o início de sessão com Google.', 401);
}

/**
 * Verifica o ID token. Devolve as alegações validadas. O token NÃO é guardado nem registado.
 * Regras: RS256 com a chave do JWKS (kid), iss ∈ {accounts.google.com, https://accounts.google.com}, aud = google_client_id,
 * iat/exp contra o relógio do servidor (ba_now), email_verified, sub presente.
 */
function ba_acc_google_verify($jwt, $now)
{
    $client = (string)ba_acc_cfg('google_client_id');
    if ($client === '' || !function_exists('openssl_verify')) {
        ba_acc_google_unavailable();
    }
    if (!is_string($jwt) || strlen($jwt) > 4096 || substr_count($jwt, '.') !== 2) {
        ba_acc_google_bad('formato');
    }
    list($h64, $p64, $s64) = explode('.', $jwt);
    $hdr = ba_acc_b64u_decode($h64);
    $pay = ba_acc_b64u_decode($p64);
    $sig = ba_acc_b64u_decode($s64);
    $header = $hdr === false ? null : json_decode($hdr, true);
    $claims = $pay === false ? null : json_decode($pay, true);
    if (!is_array($header) || !is_array($claims) || $sig === false || $sig === '') {
        ba_acc_google_bad('partes');
    }
    if (!isset($header['alg']) || $header['alg'] !== 'RS256' || !isset($header['kid']) || !is_string($header['kid'])) {
        ba_acc_google_bad('alg');
    }
    $find = function ($keys) use ($header) {
        foreach ($keys as $k) {
            if (is_array($k) && isset($k['kid']) && $k['kid'] === $header['kid'] && isset($k['kty']) && $k['kty'] === 'RSA') {
                return $k;
            }
        }
        return null;
    };
    $key = $find(ba_acc_google_jwks());
    if ($key === null && !(is_string(ba_acc_cfg('google_jwks_file')) && ba_acc_cfg('google_jwks_file') !== '')) {
        // rotação de chaves: uma atualização, no máximo de 10 em 10 minutos (cache negativa do «kid» desconhecido)
        $key = $find(ba_acc_google_jwks(true));
    }
    $pem = $key === null ? null : ba_acc_jwk_to_pem($key);
    if ($pem === null) {
        ba_acc_google_bad('kid');
    }
    if (openssl_verify($h64 . '.' . $p64, $sig, $pem, OPENSSL_ALGO_SHA256) !== 1) {
        ba_acc_google_bad('assinatura');
    }
    $leeway = max(0, (int)ba_acc_cfg('google_leeway'));
    if (!isset($claims['iss']) || !in_array($claims['iss'], array('accounts.google.com', 'https://accounts.google.com'), true)) {
        ba_acc_google_bad('iss');
    }
    $aud = isset($claims['aud']) ? $claims['aud'] : null;
    if (!(is_string($aud) && $aud === $client) && !(is_array($aud) && in_array($client, $aud, true))) {
        ba_acc_google_bad('aud');
    }
    if (!isset($claims['exp']) || !is_numeric($claims['exp']) || $now > (int)$claims['exp'] + $leeway) {
        ba_acc_google_bad('exp');
    }
    if (!isset($claims['iat']) || !is_numeric($claims['iat']) || (int)$claims['iat'] > $now + $leeway) {
        ba_acc_google_bad('iat');
    }
    if (!isset($claims['sub']) || !is_string($claims['sub']) || !preg_match('/^[\x21-\x7e]{1,160}$/', $claims['sub'])) {
        ba_acc_google_bad('sub');
    }
    $ev = isset($claims['email_verified']) ? $claims['email_verified'] : false;
    if ($ev !== true && $ev !== 'true') {
        ba_acc_google_bad('email_nao_verificado');
    }
    $email = ba_acc_norm_email(isset($claims['email']) ? $claims['email'] : null);
    if ($email === null) {
        ba_acc_google_bad('email');
    }
    $first = null;
    if (isset($claims['given_name'])) {
        $first = ba_acc_name($claims['given_name']);
    }
    if ($first === null && isset($claims['name']) && is_string($claims['name'])) {
        $parts = preg_split('/\s+/u', trim($claims['name']));
        $first = ba_acc_name($parts ? $parts[0] : '');
    }
    return array('sub' => $claims['sub'], 'email' => $email, 'name' => $first);
}

function ba_act_conta_google($ctx)
{
    ba_acc_gate();
    $now = $ctx['now'];
    if ((string)ba_acc_cfg('google_client_id') === '') {
        ba_acc_google_unavailable(); // sem rede nem leitura da base
    }
    ba_acc_throttle('google_ip', $ctx['ip'], $now);
    $cred = isset($ctx['in']['credential']) ? $ctx['in']['credential'] : null;
    $g = ba_acc_google_verify($cred, $now);
    $idn = ba_row('SELECT * FROM ba_identities WHERE provider = ? AND subject = ?', array('google', $g['sub']));
    if (!$idn) {
        // Identidade nova = conta nova. O email igual ao de outra conta NÃO funde (decisão de segurança).
        try {
            $uid = ba_acc_create_user('google', $g['sub'], $g['email'], true, null, $g['name'], $now);
        } catch (PDOException $e) {
            $idn = ba_row('SELECT * FROM ba_identities WHERE provider = ? AND subject = ?', array('google', $g['sub']));
            if (!$idn) {
                throw $e;
            }
            $uid = $idn['user_id'];
        }
    } else {
        $uid = $idn['user_id'];
        ba_exec('UPDATE ba_identities SET email = ? WHERE provider = ? AND subject = ?', array($g['email'], 'google', $g['sub']));
        ba_exec('UPDATE ba_users SET email = ? WHERE id = ?', array($g['email'], $uid));
    }
    ba_acc_session_open($ctx, $uid, $now);
    $u = ba_row('SELECT * FROM ba_users WHERE id = ?', array($uid));
    return array('user' => ba_acc_user_public($u));
}

// --- perfil ------------------------------------------------------------------------------------------------

function ba_acc_subject_rows($uid)
{
    $out = array();
    $rows = ba_rows('SELECT * FROM ba_user_subjects WHERE user_id = ? ORDER BY subject', array($uid));
    $have = array_column($rows, 'subject');
    foreach ($rows as $r) {
        $cur = ba_subject_current($r['subject']);
        if ($cur !== $r['subject']) {
            if (in_array($cur, $have, true)) {
                continue; // já há preferências na disciplina atual: valem essas
            }
            $have[] = $cur;
            $r['subject'] = $cur;
        }
        $p = $r['prefs'] === null ? array() : json_decode($r['prefs'], true);
        $out[] = array('subject' => $r['subject'], 'prefs' => is_array($p) && $p ? $p : new stdClass(),
            'archived' => (int)$r['archived'] === 1, 'updatedAt' => (int)$r['updated_at']);
    }
    return $out;
}

function ba_act_conta_me($ctx)
{
    $u = ba_acc_session_user($ctx);
    $visitor = isset($ctx['token']) && $ctx['token'] !== '' && ba_owner_by_token($ctx['token']) ? true : false;
    // O client id do Google é público (vai no botão); null = entrar com Google indisponível.
    $gid = (string)ba_acc_cfg('google_client_id');
    $on = ba_acc_enabled();
    $google = $on && $gid !== '' ? array('clientId' => $gid) : null;
    $acc = array('enabled' => $on, 'email' => $on && ba_acc_email_ready());
    if (!$u) {
        return array('user' => null, 'visitor' => $visitor, 'subjects' => array(), 'google' => $google, 'accounts' => $acc);
    }
    return array('user' => ba_acc_user_public($u), 'visitor' => $visitor, 'subjects' => ba_acc_subject_rows($u['id']), 'google' => $google, 'accounts' => $acc);
}

/** Preferências permitidas por disciplina (nada de dados pessoais além do que o aluno escolhe). */
function ba_acc_clean_prefs($p)
{
    if (!is_array($p)) {
        ba_fail('prefs_invalidas', 'As preferências são inválidas.', 400);
    }
    $out = array();
    foreach ($p as $k => $v) {
        switch ($k) {
            case 'scope':
            case 'fmt':
                if (!is_string($v) || !preg_match('/^[A-Za-z0-9._-]{1,32}$/', $v)) {
                    ba_fail('prefs_invalidas', 'As preferências são inválidas.', 400);
                }
                $out[$k] = $v;
                break;
            case 'year': // ano em que a prova se realiza
                if (!is_int($v) || $v < 2000 || $v > 2100) {
                    ba_fail('prefs_invalidas', 'As preferências são inválidas.', 400);
                }
                $out[$k] = $v;
                break;
            case 'grade': // ano de escolaridade do aluno
                if (!is_int($v) || $v < 1 || $v > 12) {
                    ba_fail('prefs_invalidas', 'As preferências são inválidas.', 400);
                }
                $out[$k] = $v;
                break;
            case 'goal': // meta de classificação (0 a 20)
                if (!(is_int($v) || is_float($v)) || $v < 0 || $v > 20) {
                    ba_fail('prefs_invalidas', 'As preferências são inválidas.', 400);
                }
                $out[$k] = $v;
                break;
            case 'topics':
                if (!is_array($v) || count($v) > 60) {
                    ba_fail('prefs_invalidas', 'As preferências são inválidas.', 400);
                }
                $l = array();
                foreach ($v as $t) {
                    if (!is_string($t) || !preg_match('/^[A-Za-z0-9._-]{1,48}$/', $t)) {
                        ba_fail('prefs_invalidas', 'As preferências são inválidas.', 400);
                    }
                    $l[] = $t;
                }
                $out[$k] = $l;
                break;
            default:
                ba_fail('prefs_invalidas', 'Preferência desconhecida: ' . (is_string($k) ? substr(preg_replace('/[^A-Za-z0-9._-]/', '', $k), 0, 24) : '?'), 400);
        }
    }
    return $out;
}

function ba_act_conta_profile($ctx)
{
    $u = ba_acc_require_user($ctx);
    $in = $ctx['in'];
    $now = $ctx['now'];
    $did = false;
    if (array_key_exists('name', $in)) {
        $n = ba_acc_name($in['name']);
        if ($n === null) {
            ba_fail('pedido_invalido', 'O nome é inválido.', 400);
        }
        ba_exec('UPDATE ba_users SET name = ? WHERE id = ?', array($n, $u['id']));
        $did = true;
    }
    if (array_key_exists('subject', $in)) {
        $subject = ba_in_subject($in);
        ba_catalog_subject_index($subject); // 404 disciplina_inexistente
        $row = null;
        // o id atual primeiro; sem linha, a de uma disciplina que deixou de existir e passou a ser esta
        foreach (array_merge(array($subject), array_map('strval', array_keys(ba_catalog_moved(), $subject, true))) as $sid) {
            $row = $row ?: ba_row('SELECT * FROM ba_user_subjects WHERE user_id = ? AND subject = ?', array($u['id'], $sid));
        }
        $prefs = $row && $row['prefs'] !== null ? json_decode($row['prefs'], true) : array();
        $prefs = is_array($prefs) ? $prefs : array();
        if (array_key_exists('prefs', $in)) {
            $prefs = ba_acc_clean_prefs($in['prefs']);
        }
        $archived = $row ? (int)$row['archived'] : 0;
        if (array_key_exists('archived', $in)) {
            if (!is_bool($in['archived'])) {
                ba_fail('pedido_invalido', 'O campo «archived» é inválido.', 400);
            }
            $archived = $in['archived'] ? 1 : 0;
        }
        $json = $prefs ? ba_json_encode($prefs) : null;
        if ($json !== null && strlen($json) > 2000) {
            ba_fail('prefs_invalidas', 'As preferências são demasiado grandes.', 400);
        }
        $st = ba_exec('UPDATE ba_user_subjects SET prefs = ?, archived = ?, updated_at = ? WHERE user_id = ? AND subject = ?',
            array($json, $archived, $now, $u['id'], $subject));
        if ($st->rowCount() < 1) {
            try {
                ba_exec('INSERT INTO ba_user_subjects (user_id, subject, prefs, archived, updated_at) VALUES (?,?,?,?,?)',
                    array($u['id'], $subject, $json, $archived, $now));
            } catch (PDOException $e) {
                ba_exec('UPDATE ba_user_subjects SET prefs = ?, archived = ?, updated_at = ? WHERE user_id = ? AND subject = ?',
                    array($json, $archived, $now, $u['id'], $subject));
            }
        }
        $did = true;
    }
    if (!$did) {
        ba_fail('pedido_invalido', 'Nada para gravar.', 400);
    }
    $fresh = ba_row('SELECT * FROM ba_users WHERE id = ?', array($u['id']));
    return array('user' => ba_acc_user_public($fresh), 'subjects' => ba_acc_subject_rows($u['id']));
}

// --- importação consentida -------------------------------------------------------------------------------------

/**
 * Move as tentativas do visitante (X-BA-Visitor) para o dono da conta. O id da tentativa não muda, logo repetir não duplica.
 * Só muda ba_attempts.owner_id: delivered_at, last_activity e o texto (ba_answer_text) ficam como estão, por isso
 * a importação nunca reinicia nem restaura o prazo de 90 dias. Corpo: {consent:true, attempts?: [ids]} (omitido = todas).
 */
function ba_act_conta_import($ctx)
{
    $u = ba_acc_require_user($ctx);
    $in = $ctx['in'];
    if (!isset($in['consent']) || $in['consent'] !== true) {
        ba_fail('consentimento_em_falta', 'Precisamos do teu consentimento para associar o histórico deste dispositivo à conta.', 400);
    }
    $token = isset($ctx['token']) ? $ctx['token'] : '';
    if ($token === '') {
        ba_fail('visitante_em_falta', 'Falta a identificação do visitante. Recarrega a página.', 401);
    }
    $vis = ba_owner_by_token($token);
    if (!$vis) {
        ba_fail('visitante_invalido', 'A identificação do visitante não é válida. Recarrega a página.', 401);
    }
    $only = null;
    if (array_key_exists('attempts', $in)) {
        if (!is_array($in['attempts']) || count($in['attempts']) > 500) {
            ba_fail('pedido_invalido', 'A lista de tentativas é inválida.', 400);
        }
        $only = array();
        foreach ($in['attempts'] as $id) {
            if (!is_string($id) || !preg_match('/^[a-f0-9]{32}$/', $id)) {
                ba_fail('pedido_invalido', 'A lista de tentativas é inválida.', 400);
            }
            $only[$id] = true;
        }
        $only = array_keys($only);
    }
    $owner = ba_acc_owner_for($u['id'], $ctx['now']);
    $db = ba_db();
    $db->beginTransaction();
    try {
        $moved = 0;
        $ids = array();
        foreach (ba_rows('SELECT id FROM ba_attempts WHERE owner_id = ?', array($vis['id'])) as $r) {
            if ($only === null || in_array($r['id'], $only, true)) {
                $ids[] = $r['id'];
            }
        }
        foreach ($ids as $id) {
            $st = ba_exec('UPDATE ba_attempts SET owner_id = ? WHERE id = ? AND owner_id = ?', array($owner['id'], $id, $vis['id']));
            $moved += $st->rowCount();
        }
        $savedMoved = 0;
        if ($only === null) {
            $savedMoved = ba_acc_move_saved($vis['id'], $owner['id']);
        }
        $statFams = ba_acc_move_first_answers($vis['id'], $owner['id'], $ids);
        $db->commit();
    } catch (Exception $e) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $e;
    }
    if ($statFams && function_exists('ba_stats_rebuild')) {
        try {
            ba_stats_rebuild($statFams); // o mesmo aluno deixa de contar duas vezes; a conta pode já estar qualificada
        } catch (Exception $e) {
            error_log('[bomaluno] estatísticas após importação: ' . $e->getMessage());
        }
    }
    $left = (int)ba_val('SELECT COUNT(*) FROM ba_attempts WHERE owner_id = ?', array($vis['id']));
    return array('moved' => $moved, 'remaining' => $left, 'savedMoved' => $savedMoved);
}

/**
 * Primeiras respostas (estatísticas) das tentativas importadas passam do visitante para o dono da conta. A chave é
 * (dono, família): se a conta já tiver a família, fica a mais antiga (empate: a da conta). Devolve as famílias afetadas
 * (para reconstruir os agregados fora da transação).
 * @param string[] $attemptIds
 */
function ba_acc_move_first_answers($fromOwner, $toOwner, array $attemptIds)
{
    $fams = array();
    if (!$attemptIds) {
        return $fams;
    }
    try {
        foreach (ba_rows('SELECT * FROM ba_first_answers WHERE owner_id = ?', array($fromOwner)) as $r) {
            if (!in_array($r['attempt_id'], $attemptIds, true)) {
                continue;
            }
            $fams[] = $r['family'];
            $cur = ba_row('SELECT * FROM ba_first_answers WHERE owner_id = ? AND family = ?', array($toOwner, $r['family']));
            if ($cur && (int)$cur['at'] <= (int)$r['at']) {
                ba_exec('DELETE FROM ba_first_answers WHERE owner_id = ? AND family = ?', array($fromOwner, $r['family']));
                continue;
            }
            if ($cur) {
                ba_exec('DELETE FROM ba_first_answers WHERE owner_id = ? AND family = ?', array($toOwner, $r['family']));
            }
            ba_exec('UPDATE ba_first_answers SET owner_id = ? WHERE owner_id = ? AND family = ?', array($toOwner, $fromOwner, $r['family']));
        }
        if (!(int)ba_val('SELECT COUNT(*) FROM ba_first_answers WHERE owner_id = ?', array($fromOwner))) {
            ba_exec('DELETE FROM ba_owner_quality WHERE owner_id = ?', array($fromOwner));
        }
    } catch (PDOException $e) {
        // nunca engolir a meio da transação da importação: o chamador desfaz tudo (sem linhas meio movidas)
        throw $e;
    }
    return array_values(array_unique($fams));
}

/** Perguntas guardadas (módulo estudo, tabela ba_saved) acompanham a importação completa; sem a tabela, não faz nada. */
function ba_acc_move_saved($fromOwner, $toOwner)
{
    try {
        $st = ba_exec('INSERT INTO ba_saved (owner_id, item_id, subject, saved_at)
                       SELECT ?, item_id, subject, saved_at FROM ba_saved WHERE owner_id = ?
                       AND item_id NOT IN (SELECT item_id FROM ba_saved WHERE owner_id = ?)', array($toOwner, $fromOwner, $toOwner));
        $n = $st->rowCount();
        ba_exec('DELETE FROM ba_saved WHERE owner_id = ?', array($fromOwner));
        return $n;
    } catch (PDOException $e) {
        return 0;
    }
}

// --- exportação e apagamento --------------------------------------------------------------------------------------

function ba_act_conta_export($ctx)
{
    $u = ba_acc_require_user($ctx);
    $now = $ctx['now'];
    $owner = ba_acc_owner_for($u['id'], $now);
    $attempts = array();
    foreach (ba_rows('SELECT * FROM ba_attempts WHERE owner_id = ? ORDER BY created_at, id', array($owner['id'])) as $a) {
        $answers = ba_answers_by_pos($a, $now); // o texto expirado nunca sai
        $self = array();
        foreach (ba_rows('SELECT pos, score, cant, updated_at FROM ba_selfassess WHERE attempt_id = ? ORDER BY pos', array($a['id'])) as $s) {
            $self[] = array('pos' => (int)$s['pos'], 'score' => $s['score'] === null ? null : ba_num($s['score']),
                'cant' => (int)$s['cant'] === 1, 'updatedAt' => (int)$s['updated_at']);
        }
        $items = array();
        foreach (ba_rows('SELECT * FROM ba_attempt_items WHERE attempt_id = ? ORDER BY pos', array($a['id'])) as $it) {
            $e = array('pos' => (int)$it['pos'], 'itemId' => $it['item_id'], 'v' => (int)$it['v'], 'rev' => $it['rev'],
                'eval' => $it['eval'], 'points' => ba_num($it['points']));
            if ($a['status'] === 'delivered') {
                $e['verdict'] = $it['verdict'];
                $e['detail'] = $it['detail'];
            }
            $items[] = $e;
        }
        $e = array('attempt' => $a['id'], 'subject' => $a['subject'], 'mode' => $a['mode'],
            'status' => ba_effective_status($a, $now), 'createdAt' => (int)$a['created_at'],
            'catalogVersion' => $a['catalog_version'], 'items' => $items, 'answers' => array_values($answers), 'selfassess' => $self);
        if ($a['status'] === 'delivered') {
            $e['deliveredAt'] = (int)$a['delivered_at'];
            $e['result'] = json_decode($a['result_json'], true);
        }
        $attempts[] = $e;
    }
    return array(
        'v' => 1,
        'exportedAt' => $now,
        'user' => ba_acc_user_public($u),
        'subjects' => ba_acc_subject_rows($u['id']),
        'attempts' => $attempts,
    );
}

function ba_act_conta_delete($ctx)
{
    $u = ba_acc_require_user($ctx);
    $now = $ctx['now'];
    if (!isset($ctx['in']['confirm']) || $ctx['in']['confirm'] !== 'APAGAR') {
        ba_fail('confirmacao_em_falta', 'Para apagares a conta escreve APAGAR.', 400);
    }
    $uid = $u['id'];
    $owners = array();
    foreach (ba_rows("SELECT id FROM ba_owners WHERE user_id = ? AND kind = 'user'", array($uid)) as $r) {
        $owners[] = $r['id'];
    }
    // famílias em que estes donos contam nos agregados: reconstruídas depois de apagar (o aluno deixa logo de contar)
    $statFams = array();
    foreach ($owners as $oid) {
        try {
            foreach (ba_rows('SELECT family FROM ba_first_answers WHERE owner_id = ?', array($oid)) as $r) {
                $statFams[] = $r['family'];
            }
        } catch (PDOException $e) {
            // sem a tabela (antes da migração 7)
        }
    }
    $db = ba_db();
    $db->beginTransaction();
    try {
        foreach ($owners as $oid) {
            try {
                ba_exec('DELETE FROM ba_item_first WHERE owner_id = ?', array($oid)); // tabela antiga da migração 6
            } catch (PDOException $e) {
                // sem a tabela
            }
            // retificações e versões da correção das tentativas apagadas (contêm resultados do aluno) e estatísticas do dono
            foreach (array('ba_item_keys', 'ba_regrades', 'ba_regrade_attempts', 'ba_attempt_rules') as $t) {
                ba_exec('DELETE FROM ' . $t . ' WHERE attempt_id IN (SELECT id FROM ba_attempts WHERE owner_id = ?)', array($oid));
            }
            ba_exec('DELETE FROM ba_first_answers WHERE owner_id = ?', array($oid));
            ba_exec('DELETE FROM ba_owner_quality WHERE owner_id = ?', array($oid));
            foreach (array('ba_answer_text', 'ba_answers', 'ba_selfassess', 'ba_attempt_items') as $t) {
                ba_exec('DELETE FROM ' . $t . ' WHERE attempt_id IN (SELECT id FROM ba_attempts WHERE owner_id = ?)', array($oid));
            }
            ba_exec('DELETE FROM ba_attempts WHERE owner_id = ?', array($oid));
            try {
                ba_exec('DELETE FROM ba_saved WHERE owner_id = ?', array($oid)); // módulo estudo (se existir)
            } catch (PDOException $e) {
                // sem a tabela: nada a apagar
            }
            ba_exec("DELETE FROM ba_owners WHERE id = ? AND kind = 'user'", array($oid));
        }
        if (function_exists('ba_com_hmac')) { // relatos feitos com esta conta: apaga o pseudónimo (o texto fica, sem ligação à conta)
            try {
                ba_exec('UPDATE ba_reports SET owner_key = ? WHERE owner_key = ?', array(hash('sha256', ba_new_id()), ba_com_hmac('u:' . $uid)));
            } catch (PDOException $e) {
                // sem a tabela
            }
        }
        ba_exec('DELETE FROM ba_tokens WHERE user_id = ?', array($uid));
        ba_exec('DELETE FROM ba_sessions WHERE user_id = ?', array($uid));
        ba_exec('DELETE FROM ba_user_subjects WHERE user_id = ?', array($uid));
        ba_exec('DELETE FROM ba_identities WHERE user_id = ?', array($uid));
        ba_exec('DELETE FROM ba_users WHERE id = ?', array($uid));
        $db->commit();
    } catch (Exception $e) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $e;
    }
    if ($statFams && function_exists('ba_stats_rebuild')) {
        try {
            ba_stats_rebuild(array_values(array_unique($statFams)));
        } catch (Exception $e) {
            error_log('[bomaluno] estatísticas não reconstruídas depois de apagar uma conta (corre stats-rebuild): ' . get_class($e));
        }
    }
    ba_acc_set_cookie('apagado', $now - 86400, $now);
    return array('deleted' => true);
}
