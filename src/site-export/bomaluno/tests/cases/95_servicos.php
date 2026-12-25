<?php
require_once dirname(__DIR__, 2) . '/lib/diagnostico.php';
/** Fase M: inscrições por disciplina e origem, interruptor das contas, SMTP, diagnóstico e cópias. Nada sai desta máquina. */

function ba_ts_cli($script, $args, $ini = array())
{
    $cmd = array(PHP_BINARY);
    foreach ($ini as $k => $v) {
        $cmd[] = '-d';
        $cmd[] = $k . '=' . $v;
    }
    $p = proc_open(array_merge($cmd, array(dirname(__DIR__, 2) . '/lib/' . $script), $args), array(1 => array('pipe', 'w'), 2 => array('pipe', 'w')), $pipes);
    $out = stream_get_contents($pipes[1]);
    $err = stream_get_contents($pipes[2]);
    return array(proc_close($p), $out, $err);
}

/** Certificado de ensaio para «localhost», feito na hora com a chave de teste (não versionado). Devolve array(certificado, certificado + chave). */
function ba_ts_cert($t)
{
    $crt = $t->dir . '/smtp-teste.crt';
    $pem = $t->dir . '/smtp-teste.pem';
    $cnf = $t->dir . '/smtp-teste.cnf';
    file_put_contents($cnf, "[req]\ndistinguished_name = dn\n[dn]\n[v3]\nsubjectAltName = DNS:localhost\nbasicConstraints = CA:TRUE\n");
    $raw = file_get_contents(ba_tc_fx('chave-teste.pem'));
    $raw = substr($raw, strpos($raw, '-----BEGIN'));
    $key = openssl_pkey_get_private($raw);
    $o = array('config' => $cnf, 'digest_alg' => 'sha256', 'x509_extensions' => 'v3');
    $csr = openssl_csr_new(array('commonName' => 'localhost'), $key, $o);
    openssl_x509_export(openssl_csr_sign($csr, null, $key, 30, $o), $txt);
    file_put_contents($crt, $txt);
    file_put_contents($pem, $txt . $raw);
    return array($crt, $pem);
}

/** Liga o servidor SMTP falso; devolve array(porta, registo, processo). */
function ba_ts_smtp($t, $mode, $n = 1)
{
    $probe = stream_socket_server('tcp://127.0.0.1:0');
    $port = (int)substr(strrchr(stream_socket_get_name($probe, false), ':'), 1);
    fclose($probe);
    $log = $t->dir . '/smtp-' . $port . '.txt';
    $p = proc_open(array(PHP_BINARY, dirname(__DIR__) . '/fixtures/conta/smtp-falso.php', (string)$port, $log, $mode, (string)$n, $mode === 'tls' ? ba_ts_cert($t)[1] : ''), array(), $pipes);
    for ($i = 0; $i < 100 && !is_file($log); $i++) {
        usleep(50000);
    }
    ba_assert(is_file($log), 'servidor falso não arrancou');
    return array($port, $log, $p);
}

function ba_ts_smtp_end($s)
{
    for ($i = 0; $i < 60 && proc_get_status($s[2])['running']; $i++) {
        usleep(50000);
    }
    proc_terminate($s[2]);
    proc_close($s[2]);
    return file_get_contents($s[1]);
}

function ba_ts_levels($json)
{
    $o = array();
    foreach (json_decode($json, true)['checks'] as $c) {
        $o[$c['area']][] = $c['level'];
    }
    return $o;
}

ba_test('serviços · inscrição: aceita histórico e progresso, com a disciplina; a antiga passa a atual', function ($t) {
    ba_tc_cfg($t, array('signup' => array('enabled' => true, 'url' => 'https://destino.exemplo.invalid/f')));
    foreach (array('resultado', 'historico', 'progresso') as $o) {
        ba_eq($t->ok($t->get('signup', array('origin' => $o, 'subject' => '12-portugues')))['href'],
            'https://destino.exemplo.invalid/f?subject=12-portugues&origem=' . $o);
    }
    $t->err($t->get('signup', array('origin' => 'tema')), 400, 'origem_invalida');
});

ba_test('serviços · relatório de inscrições por disciplina: soma, intervalo, CSV e disciplina inexistente recusada', function ($t) {
    foreach (array(array('2027-01-01', 'treino_entregue', '12-portugues', 9), array('2027-01-01', 'inscricao_vista', '12-portugues', 6),
        array('2027-01-02', 'inscricao_clique', '12-portugues', 2), array('2027-01-02', 'inscricao_vista', '12-matematica-a', 4),
        array('2027-01-02', 'treino_inicio', '12-matematica-a', 50), array('2027-01-03', 'treino_entregue', '', 1)) as $r) {
        ba_com_bump($r[0], $r[1], $r[2], $r[3]);
    }
    $a = ba_ts_cli('export-relatos.php', array('--inscricao-confirmada=1', '--disciplina=12-portugues', '--dia=2027-01-03'));
    ba_eq($a[0], 0, $a[2]);
    $bad = ba_ts_cli('export-relatos.php', array('--inscricao-confirmada=1', '--disciplina=12-portuges', '--dia=2027-01-03'));
    ba_eq($bad[0], 1, 'erro de escrita na disciplina');
    ba_eq(ba_ts_cli('export-relatos.php', array('--inscricao-confirmada=1', '--dia=2027-02-31'))[0], 1, 'dia que não existe');
    $r = ba_com_signup_report();
    ba_eq($r['total'], array('delivered' => 10, 'seen' => 10, 'clicks' => 2, 'confirmed' => 1));
    ba_eq(array_column($r['subjects'], 'subject'), array('12-portugues', '12-matematica-a', ''));
    ba_eq(array($r['subjects'][0]['delivered'], $r['subjects'][0]['seen'], $r['subjects'][0]['clicks'], $r['subjects'][0]['confirmed']), array(9, 6, 2, 1));
    ba_eq(ba_com_signup_report('2027-01-02', '2027-01-02')['total'], array('delivered' => 0, 'seen' => 4, 'clicks' => 2, 'confirmed' => 0));
    $csv = ba_ts_cli('export-relatos.php', array('--inscricoes', '--csv'));
    ba_eq($csv[0], 0, $csv[2]);
    ba_assert(strpos($csv[1], "Disciplina;Treinos;Convites;Cliques;Inscrições\r\n") === 3, 'cabeçalho com BOM');
    ba_assert(strpos($csv[1], '(12-portugues);9;6;2;1') !== false, $csv[1]);
    ba_eq(ba_ts_cli('export-relatos.php', array('--inscricoes', '--desde=ontem'))[0], 1);
});

ba_test('serviços · contas desligadas por omissão fora do modo de teste: registo e entrada fechados, treino aberto', function ($t) {
    $v = $t->visitor();
    ba_tc_cfg($t, array('test_mode' => false));
    $pw = 'palavra-passe-1';
    foreach (array('register' => array('email' => 'a@exemplo.test', 'password' => $pw, 'name' => 'A'), 'login' => array('email' => 'a@exemplo.test', 'password' => $pw),
        'forgot' => array('email' => 'a@exemplo.test'), 'verify' => array('token' => str_repeat('a', 43), 'password' => $pw),
        'reset' => array('token' => str_repeat('a', 43), 'password' => $pw), 'google' => array('credential' => 'x')) as $a => $body) {
        $t->err($t->post($a, $body), 503, 'contas_desligadas', $a);
    }
    ba_eq($t->count('SELECT COUNT(*) FROM ba_users'), 0);
    ba_eq($t->ok($t->get('me'))['accounts'], array('enabled' => false, 'email' => false));
    ba_eq($t->ok($t->get('options', array(), $v))['accounts'], false);
    ba_eq($t->ok($t->get('signup', array('origin' => 'resultado')))['accounts'], false);
    $t->start($v, array(array('baFX0001'))); // sem conta treina-se na mesma
    // ligadas mas sem envio de email: não se promete uma mensagem que nunca chega
    ba_tc_cfg($t, array('test_mode' => false, 'accounts_enabled' => true));
    $t->err($t->post('register', array('email' => 'a@exemplo.test', 'password' => $pw, 'name' => 'A')), 503, 'email_indisponivel');
    $t->err($t->post('forgot', array('email' => 'a@exemplo.test')), 503, 'email_indisponivel');
    ba_eq($t->count('SELECT COUNT(*) FROM ba_users'), 0, 'nenhuma conta presa por verificar');
    ba_eq($t->ok($t->get('me'))['accounts'], array('enabled' => true, 'email' => false));
    $t->err($t->post('login', array('email' => 'a@exemplo.test', 'password' => $pw)), 401, 'credenciais_invalidas');
    // valores que só parecem «ligado» não ligam
    ba_tc_cfg($t, array('test_mode' => false, 'accounts_enabled' => 'false'));
    ba_eq($t->ok($t->get('me'))['accounts']['enabled'], false);
});

ba_test('serviços · SMTP: registo real envia a ligação pelo servidor (falso), com nome no remetente e pontos no início de linha', function ($t) {
    $s = ba_ts_smtp($t, 'simples', 2);
    ba_tc_cfg($t, array('test_mode' => false, 'accounts_enabled' => true, 'cookie_secure' => false, 'site_url' => 'https://exemplo.pt/', 'mail_adapter' => 'smtp',
        'mail_from' => 'Bom Aluno <nao-responder@bom.exemplo.pt>',
        'mail_smtp' => array('host' => '127.0.0.1', 'port' => $s[0], 'secure' => '', 'user' => 'utilizador', 'pass' => 'segredo-smtp', 'timeout' => 5)));
    $t->ok($t->post('register', array('email' => 'aluno@exemplo.test', 'password' => 'palavra-passe-1', 'name' => 'A')));
    ba_eq(ba_acc_mail('b@exemplo.test', 'Ponto', "linha\n.escondida\n", ba_now()), true);
    $log = ba_ts_smtp_end($s);
    foreach (array("EHLO bom.exemplo.pt\n", 'MAIL FROM:<nao-responder@bom.exemplo.pt>', 'RCPT TO:<aluno@exemplo.test>', 'D From: Bom Aluno <nao-responder@bom.exemplo.pt>',
        '@bom.exemplo.pt>', 'https://exemplo.pt/exercicios/conta/#verificar=', "D ..escondida\n", base64_encode('segredo-smtp')) as $x) {
        ba_assert(strpos($log, $x) !== false, 'falta: ' . $x);
    }
    preg_match('/verificar=([A-Za-z0-9_-]+)/', $log, $m);
    $t->ok($t->post('verify', array('token' => $m[1], 'password' => 'palavra-passe-1')));
    $t->ok($t->post('login', array('email' => 'aluno@exemplo.test', 'password' => 'palavra-passe-1')));
});

ba_test('serviços · SMTP: palavra-passe recusada, servidor parado e certificado não confiável falham sem enviar', function ($t) {
    $cfg = array('host' => '127.0.0.1', 'secure' => '', 'user' => 'u', 'pass' => 'p', 'timeout' => 3);
    $s = ba_ts_smtp($t, 'recusa');
    ba_eq(ba_acc_smtp_run(array('port' => $s[0]) + $cfg, 'a@b.pt', 'c@d.pt', "x"), array('ok' => false, 'step' => 'autenticação', 'code' => '535'));
    ba_assert(strpos(ba_ts_smtp_end($s), 'MAIL FROM') === false, 'não avança');
    ba_eq(ba_acc_smtp_run(array('port' => $s[0]) + $cfg, 'a@b.pt', 'c@d.pt', "x"), array('ok' => false, 'step' => 'ligação', 'code' => ''));
    ba_eq(ba_acc_smtp_run(array('port' => 1) + $cfg, 'a@b.pt', "c@d.pt>\r\nRCPT TO:<e@f.pt", "x")['step'], 'configuração', 'sem comandos injetados');
    ba_eq(ba_acc_smtp_run(array('port' => 1, 'secure' => 'nenhum') + $cfg, 'a@b.pt', 'c@d.pt', "x")['step'], 'configuração');
    $s = ba_ts_smtp($t, 'tls');
    ba_eq(ba_acc_smtp_run(array('port' => $s[0], 'host' => 'localhost', 'secure' => 'tls') + $cfg, 'a@b.pt', 'c@d.pt', "x")['step'], 'certificado TLS');
    ba_assert(strpos(ba_ts_smtp_end($s), 'AUTH') === false, 'as credenciais não seguem');
});

ba_test('serviços · diagnóstico: aponta o que falta, liga ao SMTP cifrado sem enviar e nunca mostra segredos', function ($t) {
    ba_tc_cfg($t, array());
    $r = ba_ts_cli('cli.php', array('diagnostico', '--json'));
    ba_eq($r[0], 3, 'test_mode ligado é erro');
    ba_assert(in_array('erro', ba_ts_levels($r[1])['Modo de teste'], true));
    ba_tc_cfg($t, array('test_mode' => false, 'enabled' => false));
    $r = ba_ts_cli('cli.php', array('diagnostico'));
    ba_eq($r[0], 0, 'tudo desligado não é erro: ' . $r[1] . $r[2]);
    ba_assert(strpos($r[1], 'DESLIGADO  Contas') !== false, $r[1]);
    // ligado e mal configurado
    ba_tc_cfg($t, array('test_mode' => false, 'accounts_enabled' => true, 'cookie_secure' => false, 'site_url' => 'http://exemplo.pt/exercicios', 'google_client_id' => 'abc',
        'signup' => array('enabled' => true, 'url' => 'https://davinci.invalid/x')));
    $l = ba_ts_levels(ba_ts_cli('cli.php', array('diagnostico', '--json'))[1]);
    foreach (array('Contas', 'Endereço do site', 'Google', 'Inscrições') as $a) {
        ba_assert(in_array('erro', $l[$a], true), $a);
    }
    // bem configurado, com rede: SMTP cifrado (certificado de ensaio dado como confiável só neste processo) e chaves do Google em ficheiro
    $s = ba_ts_smtp($t, 'tls');
    ba_tc_cfg($t, array('test_mode' => false, 'accounts_enabled' => true, 'cookie_secure' => true, 'signup' => array(), 'site_url' => 'https://bomaluno.pt', 'mail_adapter' => 'smtp', 'mail_from' => 'nao-responder@bomaluno.pt',
        'mail_smtp' => array('host' => 'localhost', 'port' => $s[0], 'secure' => 'tls', 'user' => 'utilizador-smtp', 'pass' => 'segredo-smtp', 'timeout' => 5),
        'google_client_id' => '123-abc.apps.googleusercontent.com', 'google_jwks_file' => ba_tc_fx('jwks-teste.json')));
    $r = ba_ts_cli('cli.php', array('diagnostico', '--rede'), array('openssl.cafile' => $t->dir . '/smtp-teste.crt'));
    $log = ba_ts_smtp_end($s);
    ba_eq($r[0], 0, $r[1] . $r[2]);
    ba_assert(strpos($r[1], 'aceitou a ligação e as credenciais') !== false && strpos($r[1], 'chaves públicas lidas') !== false, $r[1]);
    ba_assert(strpos($log, 'TLS-OK') !== false && strpos($log, 'MAIL FROM') === false, 'cifrado e sem envio');
    foreach (array('segredo-smtp', 'utilizador-smtp', 'nao-responder', 'bomaluno.pt', '123-abc', 'localhost') as $x) {
        ba_assert(strpos($r[1] . $r[2], $x) === false, 'mostra ' . $x);
    }
});

ba_test('serviços · diagnóstico não cria a base; email-teste recusa sem envio configurado', function ($t) {
    if ($t->driver !== 'sqlite') {
        return;
    }
    $dir = $t->dir . '/_vazio';
    @mkdir($dir);
    ba_tc_cfg($t, array('test_mode' => false, 'data_dir' => $dir));
    $r = ba_ts_cli('cli.php', array('diagnostico'));
    ba_eq($r[0], 0, $r[1] . $r[2]);
    ba_eq(array_diff(scandir($dir), array('.', '..')), array(), 'nada escrito');
    ba_eq(ba_ts_cli('cli.php', array('email-teste', '--para=a@exemplo.test'))[0], 1);
    ba_eq(ba_ts_cli('cli.php', array('email-teste'))[0], 1);
    @rmdir($dir);
});

ba_test('serviços · diagnóstico: contas e emails que ficaram da versão com registo aberto, só em número', function ($t) {
    if ($t->driver !== 'sqlite') {
        return;
    }
    ba_tc_cfg($t, array('cookie_secure' => false));
    ba_tc_user($t);
    ba_tc_cfg($t, array('test_mode' => false, 'accounts_enabled' => false));
    $r = ba_ts_cli('cli.php', array('diagnostico'));
    ba_eq($r[0], 0, $r[1] . $r[2]);
    ba_assert(preg_match('/AVISO\s+Contas: 1 na base, 1 confirmadas/u', $r[1]) === 1, $r[1]);
    ba_assert(preg_match('/AVISO\s+Email: \d+ mensagens guardadas em _dados\/outbox/u', $r[1]) === 1, $r[1]);
    ba_assert(strpos($r[1], '@') === false, 'sem endereços');
});

ba_test('serviços · contas desligadas: quem tem sessão continua a ver a ligação e pode sair', function ($t) {
    ba_tc_cfg($t, array('cookie_secure' => false));
    list($c) = ba_tc_user($t);
    ba_tc_cfg($t, array('accounts_enabled' => false));
    ba_eq(ba_tc_get($t, 'signup', $c, null, array('origin' => 'resultado'))[1]['accounts'], true);
    ba_eq($t->ok($t->get('signup', array('origin' => 'resultado')))['accounts'], false, 'sem sessão');
    ba_eq(ba_tc_post($t, 'logout', array(), $c)[0], 200);
    ba_eq(ba_tc_get($t, 'signup', $c, null, array('origin' => 'resultado'))[1]['accounts'], false, 'depois de sair');
});

/** Tentativa entregue com texto próprio no instante atual. */
function ba_ts_text($t, $txt)
{
    $v = $t->visitor();
    $s = $t->start($v, array(array('baFX0201')), '12-portugues');
    $t->ok($t->save($v, $s['attempt'], 1, array('kind' => 'text', 'text' => $txt), 1));
    $t->ok($t->deliver($v, $s['attempt']));
}

ba_test('serviços · cópia: nunca guarda texto para lá dos 90 dias; o resto segue inteiro; o purge apaga-a no prazo', function ($t) {
    if ($t->driver !== 'sqlite') {
        try {
            ba_backup_copy(ba_now());
        } catch (RuntimeException $e) {
            return;
        }
        ba_assert(false, 'só SQLite');
    }
    ba_ts_text($t, 'TEXTO-DO-DIA-ZERO');
    $t->at(BA_T0 + 7 * 86400);
    ba_ts_text($t, 'TEXTO-DO-DIA-SETE');
    $t->at(BA_T0 + 90 * 86400 - 1); // o do dia zero ainda está vivo na base, mas faria 90 dias dentro da cópia
    $now = ba_now();
    $r = ba_backup_copy($now);
    ba_eq($r['text_left_out'], 1);
    ba_eq($t->count('SELECT COUNT(*) FROM ba_answer_text'), 2, 'a base fica como estava');
    $c = new PDO('sqlite:' . $r['file']);
    foreach (array('ba_attempts', 'ba_answers', 'ba_attempt_items', 'ba_owners') as $tb) {
        ba_eq((int)$c->query('SELECT COUNT(*) FROM ' . $tb)->fetchColumn(), $t->count('SELECT COUNT(*) FROM ' . $tb), $tb);
    }
    $c = null;
    $raw = file_get_contents($r['file']);
    ba_assert(strpos($raw, 'TEXTO-DO-DIA-SETE') !== false && strpos($raw, 'TEXTO-DO-DIA-ZERO') === false, 'nem nos bytes do ficheiro');
    $t->at($now + 7 * 86400 - 1);
    ba_purge(ba_now());
    ba_assert(is_file($r['file']), 'dentro do prazo fica');
    $t->at($now + 7 * 86400);
    ba_purge(ba_now());
    ba_assert(!is_file($r['file']), 'sai no prazo, antes de o texto do dia sete fazer 90 dias');
});

ba_test('serviços · cópia: funciona enquanto outro processo cria tentativas sem parar', function ($t) {
    if ($t->driver !== 'sqlite') {
        return;
    }
    ba_ts_text($t, 'base');
    ba_db()->exec('CREATE TABLE enche (x)'); // base maior: a cópia demora o bastante para apanhar escritas
    ba_db()->exec('WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 20000) INSERT INTO enche SELECT hex(randomblob(400)) FROM n');
    $w = $t->dir . '/escritor.php';
    $cols = implode(',', array_diff($t->columns('ba_attempts'), array('id')));
    file_put_contents($w, '<?php $d = new PDO("sqlite:" . $argv[1]); $d->setAttribute(PDO::ATTR_TIMEOUT, 10); $end = microtime(true) + 20;'
        . '$s = $d->prepare("INSERT INTO ba_attempts (id, ' . $cols . ') SELECT ?, ' . $cols . ' FROM ba_attempts LIMIT 1");'
        . 'for ($i = 0; microtime(true) < $end && !is_file($argv[2]); $i++) { $s->execute(array(sprintf("%032x", $i))); usleep(2000); }');
    $stop = $t->dir . '/parar';
    $n = function () use ($t) {
        return $t->count('SELECT COUNT(*) FROM ba_attempts');
    };
    $p = proc_open(array(PHP_BINARY, $w, $t->dir . '/_dados/bomaluno.sqlite', $stop), array(), $pipes);
    for ($i = 0; $i < 100 && $n() < 2; $i++) {
        usleep(50000);
    }
    $caught = 0;
    try {
        for ($i = 0; $i < 4; $i++) {
            $before = $n();
            $r = ba_backup_copy(ba_now() + $i);
            $after = $n();
            $c = new PDO('sqlite:' . $r['file']);
            $got = (int)$c->query('SELECT COUNT(*) FROM ba_attempts')->fetchColumn();
            $c = null;
            ba_assert($got >= $before && $got <= $after, "$before <= $got <= $after");
            $caught += $after > $before ? 1 : 0;
        }
    } finally {
        touch($stop);
        proc_close($p);
    }
    ba_eq($caught, 4, 'houve escritas durante cada cópia');
});

ba_test('serviços · cópia interrompida: nada fica com nome de cópia boa e os restos saem ao fim de uma hora', function ($t) {
    if ($t->driver !== 'sqlite') {
        return;
    }
    ba_ts_text($t, 'TEXTO-A-MEIO');
    ba_db()->exec('CREATE TABLE enche (x)');
    ba_db()->exec('WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 60000) INSERT INTO enche SELECT hex(randomblob(400)) FROM n');
    $dir = $t->dir . '/_dados';
    $p = proc_open(array(PHP_BINARY, dirname(__DIR__, 2) . '/lib/cli.php', 'copia'), array(1 => array('file', $t->dir . '/copia.txt', 'w')), $pipes);
    for ($i = 0; $i < 2000 && !glob($dir . '/*.copia-*'); $i++) {
        usleep(2000);
    }
    proc_terminate($p, 9);
    proc_close($p);
    ba_eq(glob($dir . '/*.copia-*.bak*'), array(), 'nenhuma cópia com o nome final');
    ba_assert(count(glob($dir . '/*.copia-*.parte*')) > 0, 'ficou o resto do trabalho');
    foreach (glob($dir . '/*.copia-*.parte*') as $f) {
        touch($f, BA_T0 - 3599);
    }
    clearstatcache();
    ba_purge(BA_T0);
    ba_assert(count(glob($dir . '/*.copia-*.parte*')) > 0, 'menos de uma hora: pode estar a decorrer');
    foreach (glob($dir . '/*.copia-*.parte*') as $f) {
        touch($f, BA_T0 - 3600);
    }
    clearstatcache();
    ba_purge(BA_T0);
    ba_eq(glob($dir . '/*.copia-*'), array(), 'sem restos');
});

ba_test('serviços · cópia pela linha de comandos: com o site parado e sem migrar a base', function ($t) {
    if ($t->driver !== 'sqlite') {
        return;
    }
    $t->visitor();
    ba_exec("UPDATE ba_meta SET v = '6' WHERE k = 'schema_version'");
    ba_exec("DELETE FROM ba_meta WHERE k = 'migration:7'");
    ba_tc_cfg($t, array('enabled' => false));
    $r = ba_ts_cli('cli.php', array('copia'));
    ba_eq($r[0], 0, $r[1] . $r[2]);
    ba_assert(strpos($r[1], 'ATENÇÃO') !== false, 'avisa que o purge não corre');
    ba_eq(glob($t->dir . '/_dados/*.parte*'), array());
    ba_eq(ba_val("SELECT v FROM ba_meta WHERE k = 'schema_version'"), '6', 'a base não foi migrada');
    $f = glob($t->dir . '/_dados/*.copia-*.bak');
    ba_eq(count($f), 1);
    $c = new PDO('sqlite:' . $f[0]);
    ba_eq($c->query("SELECT v FROM ba_meta WHERE k = 'schema_version'")->fetchColumn(), '6', 'cópia anterior à migração');
    $c = null;
    unlink($f[0]);
});
