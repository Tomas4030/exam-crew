<?php
/**
 * Servidor SMTP de ensaio (só 127.0.0.1): nunca reenvia nada; escreve o que recebeu em <registo>.
 *   php smtp-falso.php <porta> <registo> <modo> <ligações> [<pem com certificado e chave>]      modo: simples | tls | recusa
 */
list(, $port, $log, $mode, $n) = $argv;
$pem = isset($argv[5]) ? $argv[5] : '';
$srv = stream_socket_server('tcp://127.0.0.1:' . (int)$port, $en, $es, STREAM_SERVER_BIND | STREAM_SERVER_LISTEN,
    stream_context_create(array('ssl' => $pem === '' ? array() : array('local_cert' => $pem))));
file_put_contents($log, "PRONTO\n");
for ($i = 0; $srv && $i < (int)$n; $i++) {
    $c = @stream_socket_accept($srv, 20);
    if (!$c) {
        break;
    }
    stream_set_timeout($c, 5);
    $say = function ($s) use ($c) {
        @fwrite($c, $s . "\r\n");
    };
    $auth = 0;
    $say('220 falso');
    while (($l = @fgets($c)) !== false && $l !== '') {
        $l = rtrim($l, "\r\n");
        file_put_contents($log, $l . "\n", FILE_APPEND);
        if ($auth > 0) {
            $auth--;
            $say($auth > 0 ? '334 UGFzc3dvcmQ6' : ($mode === 'recusa' ? '535 nao' : '235 ok'));
        } elseif (strpos($l, 'EHLO') === 0) {
            $say("250-falso\r\n250-SIZE 1000\r\n250 OK");
        } elseif ($l === 'STARTTLS') {
            $say('220 vamos');
            if (@stream_socket_enable_crypto($c, true, STREAM_CRYPTO_METHOD_TLS_SERVER) !== true) {
                file_put_contents($log, "TLS-RECUSADO\n", FILE_APPEND);
                break;
            }
            file_put_contents($log, "TLS-OK\n", FILE_APPEND);
        } elseif ($l === 'AUTH LOGIN') {
            $auth = 2;
            $say('334 VXNlcm5hbWU6');
        } elseif ($l === 'DATA') {
            $say('354 envia');
            while (($d = fgets($c)) !== false && $d !== ".\r\n") {
                file_put_contents($log, 'D ' . rtrim($d, "\r\n") . "\n", FILE_APPEND);
            }
            $say('250 aceite');
        } elseif ($l === 'QUIT') {
            break;
        } else {
            $say('250 ok');
        }
    }
    fclose($c);
}
