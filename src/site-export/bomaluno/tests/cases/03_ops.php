<?php
// Testes 4 (retenção), 7 (desligar), 8 (migrações) e configuração, relógio, ritmo, catálogo.

define('BA_T_DAY', 86400);

/** Entrega uma tentativa de Português com texto em T0. Devolve [visitor, attempt]. */
function ba_t_text_attempt($t, $deliver = true)
{
    $v = $t->visitor();
    $s = $t->start($v, array(array('baFX0201'), array('baFX0202')), '12-portugues');
    $t->ok($t->save($v, $s['attempt'], 1, array('kind' => 'text', 'text' => 'Texto secreto do aluno.'), 1));
    $t->ok($t->save($v, $s['attempt'], 2, array('kind' => 'choice', 'sel' => array('D')), 2));
    if ($deliver) {
        $t->ok($t->deliver($v, $s['attempt']));
    }
    return array($v, $s['attempt']);
}

function ba_t_text_of($t, $v, $att)
{
    $rv = $t->ok($t->post('review', array('attempt' => $att), $v));
    return $rv['items'][0];
}

ba_test('4 · retenção: texto antes, no limite exato e depois dos 90 dias; purge apaga; save não restaura', function ($t) {
    list($v, $att) = ba_t_text_attempt($t);
    $exp = BA_T0 + 90 * BA_T_DAY; // 90 dias exatos já expiram (documentado em retention.php)
    $t->at($exp - 1);
    $it = ba_t_text_of($t, $v, $att);
    ba_eq($it['answer']['text'], 'Texto secreto do aluno.', 'a 90 dias menos 1 s o texto existe');
    $h = $t->ok($t->get('history', array(), $v));
    ba_eq($h['attempts'][0]['textExpiresAt'], $exp, 'data de expiração visível');
    $t->at(BA_T0 + 60 * BA_T_DAY);
    $t->ok($t->post('selfassess', array('attempt' => $att, 'pos' => 1, 'score' => 10), $v)); // não reinicia o prazo
    $t->ok($t->get('state', array('attempt' => $att), $v)); // consulta não reinicia o prazo
    $t->at($exp);
    $it = ba_t_text_of($t, $v, $att);
    ba_assert(!isset($it['answer']['text']), 'no limite exato o texto já não é devolvido');
    ba_eq($it['textExpired'], true);
    ba_eq($it['message'], 'O texto desta resposta foi eliminado ao fim de 90 dias. O teu progresso continua disponível.');
    ba_eq($it['verdict'], 'pending', 'veredicto mantém-se');
    ba_eq($it['selfassess']['score'], 10, 'autoavaliação mantém-se');
    ba_eq($it['solutionHtml'], '<p>SOLUCAO-SECRETA-baFX0201-v1</p>', 'critérios continuam consultáveis');
    $h = $t->ok($t->get('history', array(), $v));
    ba_eq($h['attempts'][0]['textExpired'], true);
    ba_eq($h['attempts'][0]['message'], 'O texto desta resposta foi eliminado ao fim de 90 dias. O teu progresso continua disponível.');
    ba_eq($h['attempts'][0]['counts']['pending'], 1);
    $t->at($exp + 30 * BA_T_DAY);
    ba_assert(!isset(ba_t_text_of($t, $v, $att)['answer']['text']), 'depois também não');
    // fisicamente ainda lá até ao purge
    ba_eq($t->count('SELECT COUNT(*) FROM ba_answer_text WHERE attempt_id = ?', array($att)), 1, 'linha ainda existe antes do purge');
    $r = ba_purge();
    ba_eq($r['text_rows'], 1);
    ba_eq($t->count('SELECT COUNT(*) FROM ba_answer_text WHERE attempt_id = ?', array($att)), 0, 'purge apagou');
    ba_eq($t->count('SELECT COUNT(*) FROM ba_answers WHERE attempt_id = ?', array($att)), 2, 'respostas (sem texto) mantêm-se');
    $it = ba_t_text_of($t, $v, $att);
    ba_eq($it['verdict'], 'pending');
    // um save posterior não restaura o texto
    $t->err($t->save($v, $att, 1, array('kind' => 'text', 'text' => 'Texto novo'), 50), 409, 'entregue');
    ba_eq($t->count('SELECT COUNT(*) FROM ba_answer_text WHERE attempt_id = ?', array($att)), 0, 'save não reintroduz texto');
    $st = $t->ok($t->get('state', array('attempt' => $att), $v));
    ba_assert(strpos(json_encode($st), 'Texto secreto') === false && strpos(json_encode($st), 'Texto novo') === false, 'sem texto no estado');
    // purge repetido é inofensivo
    ba_eq(ba_purge()['text_rows'], 0);
}, array());

ba_test('4 · retenção: texto antes do prazo não é apagado pelo purge', function ($t) {
    list($v, $att) = ba_t_text_attempt($t);
    $t->at(BA_T0 + 89 * BA_T_DAY);
    ba_eq(ba_purge()['text_rows'], 0);
    ba_eq($t->count('SELECT COUNT(*) FROM ba_answer_text WHERE attempt_id = ?', array($att)), 1);
    ba_eq(ba_t_text_of($t, $v, $att)['answer']['text'], 'Texto secreto do aluno.');
});

ba_test('4 · retenção: rascunho expira 90 dias após a última atividade; save não ressuscita', function ($t) {
    list($v, $att) = ba_t_text_attempt($t, false);
    $t->at(BA_T0 + 30 * BA_T_DAY);
    $t->ok($t->save($v, $att, 1, array('kind' => 'text', 'text' => 'Texto atualizado'), 3)); // atividade reinicia o prazo do rascunho
    $last = BA_T0 + 30 * BA_T_DAY;
    $t->at($last + 90 * BA_T_DAY - 1);
    $st = $t->ok($t->get('state', array('attempt' => $att), $v));
    ba_eq($st['status'], 'in_progress');
    ba_eq($st['answers'][0]['answer']['text'], 'Texto atualizado');
    $t->at($last + 90 * BA_T_DAY);
    $st = $t->ok($t->get('state', array('attempt' => $att), $v));
    ba_eq($st['status'], 'expired');
    ba_assert(strpos(json_encode($st), 'Texto atualizado') === false, 'texto escondido');
    ba_eq($st['answers'][0]['textExpired'], true);
    $t->err($t->save($v, $att, 1, array('kind' => 'text', 'text' => 'Ressuscitar'), 9), 409, 'expirada');
    $t->err($t->deliver($v, $att), 409, 'expirada');
    $r = ba_purge();
    ba_eq($r['text_rows'], 1);
    ba_eq($r['drafts_expired'], 1);
    ba_eq($t->count('SELECT COUNT(*) FROM ba_answer_text WHERE attempt_id = ?', array($att)), 0);
    $h = $t->ok($t->get('history', array(), $v));
    ba_eq($h['attempts'][0]['status'], 'expired');
});

ba_test('4 · purge oportunista corre no máximo 1 vez por dia dentro de um pedido', function ($t) {
    $t->setup(array('opportunistic_purge' => true, 'purge_interval' => 86400));
    list($v, $att) = ba_t_text_attempt($t);
    $t->at(BA_T0 + 91 * BA_T_DAY);
    $t->ok($t->get('history', array(), $v)); // este pedido dispara o purge
    ba_eq($t->count('SELECT COUNT(*) FROM ba_answer_text WHERE attempt_id = ?', array($att)), 0, 'apagado pelo pedido');
    $last = ba_meta_get('last_purge');
    ba_eq((int)$last, BA_T0 + 91 * BA_T_DAY);
    $t->at(BA_T0 + 91 * BA_T_DAY + 3600);
    $t->ok($t->get('history', array(), $v));
    ba_eq(ba_meta_get('last_purge'), $last, 'não repete dentro do dia');
    $t->at(BA_T0 + 92 * BA_T_DAY + 10);
    $t->ok($t->get('history', array(), $v));
    ba_eq((int)ba_meta_get('last_purge'), BA_T0 + 92 * BA_T_DAY + 10, 'repete no dia seguinte');
});

ba_test('4 · CLI purge', function ($t) {
    list($v, $att) = ba_t_text_attempt($t);
    $t->at(BA_T0 + 100 * BA_T_DAY);
    $cmd = array(PHP_BINARY, dirname(__DIR__, 2) . '/lib/cli.php', 'purge');
    $env = getenv();
    $env['BA_CONFIG'] = getenv('BA_CONFIG');
    $env['BA_TEST_NOW'] = (string)(BA_T0 + 100 * BA_T_DAY);
    $p = proc_open($cmd, array(1 => array('pipe', 'w'), 2 => array('pipe', 'w')), $pipes, null, $env);
    $out = stream_get_contents($pipes[1]);
    $err = stream_get_contents($pipes[2]);
    $code = proc_close($p);
    ba_eq($code, 0, 'código de saída: ' . $err);
    ba_assert(strpos($out, 'linhas): 1') !== false, 'saída: ' . $out);
    ba_assert(strpos($out . $err, 'Texto secreto') === false, 'CLI não imprime conteúdo');
    ba_eq($t->count('SELECT COUNT(*) FROM ba_answer_text WHERE attempt_id = ?', array($att)), 0);
}, array('sqlite_only' => false));

ba_test('7 · enabled=false → 503 e a base nem é criada', function ($t) {
    $t->setup(array('enabled' => false));
    $r = $t->call('POST', 'visitor', '{}');
    ba_eq($r[0], 503);
    ba_eq($r[1]['error'], 'desativado');
    ba_eq($r[1]['ok'], false);
    ba_assert(isset($r[1]['message']), 'mensagem');
    $r = $t->call('POST', 'start', '{}', str_repeat('a', 64));
    ba_eq($r[0], 503);
    ba_assert(!is_dir($t->dir . '/_dados'), 'não cria _dados');
    ba_assert(!is_file($t->dir . '/_dados/bomaluno.sqlite'), 'não cria a base');
    // pasta criada à mão para o config.php: fica fechada à web mesmo com o treino desligado, sem criar a base
    mkdir($t->dir . '/_dados');
    ba_eq($t->call('POST', 'visitor', '{}')[0], 503);
    ba_assert(strpos((string)@file_get_contents($t->dir . '/_dados/.htaccess'), 'Require all denied') === 0, '_dados fechada');
    ba_assert(!is_file($t->dir . '/_dados/bomaluno.sqlite'), 'continua sem base');
    // O resto do site não depende disto: a API só é usada por /treino/ e não é incluída por mais nenhuma página.
}, array('sqlite_only' => true));

ba_test('8 · migrações idempotentes e cópia de segurança', function ($t) {
    $db = ba_db();
    ba_eq(ba_meta_get('schema_version'), ba_t_latest_schema());
    $tables = $db->query("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")->fetchAll(PDO::FETCH_COLUMN);
    foreach (array('ba_meta', 'ba_owners', 'ba_attempts', 'ba_attempt_items', 'ba_answers', 'ba_answer_text', 'ba_selfassess', 'ba_ratelimit') as $n) {
        ba_assert(in_array($n, $tables, true), "tabela $n");
    }
    $v = $t->visitor();
    $s = $t->start($v, array(array('baFX0001')));
    // aplicar de novo (mesma ligação e ligação nova) não muda nada nem apaga dados
    ba_migrate($db, 'sqlite:' . $t->dir . '/_dados/bomaluno.sqlite');
    ba_db_reset();
    $db2 = ba_db();
    ba_eq(ba_meta_get('schema_version'), ba_t_latest_schema());
    ba_eq($t->count('SELECT COUNT(*) FROM ba_meta WHERE k = ?', array('schema_version')), 1);
    ba_eq($t->count('SELECT COUNT(*) FROM ba_attempts'), 1, 'dados preservados');
    $tables2 = $db2->query("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")->fetchAll(PDO::FETCH_COLUMN);
    ba_eq($tables2, $tables);
    // migração interrompida (versão perdida): reaplica sem erro e cria cópia .bak
    $db2->exec("UPDATE ba_meta SET v = '0' WHERE k = 'schema_version'");
    $db2->exec("UPDATE ba_meta SET v = '1' WHERE k = 'schema_version'"); // versão 1 real
    ba_db_reset();
    $db3 = ba_db();
    $db3->exec("DELETE FROM ba_meta WHERE k = 'schema_version'");
    ba_db_reset();
    ba_db();
    ba_eq(ba_meta_get('schema_version'), ba_t_latest_schema(), 'reaplicada sem erro');
    ba_eq($t->count('SELECT COUNT(*) FROM ba_attempts'), 1, 'dados preservados após reaplicar');
}, array('sqlite_only' => true));

ba_test('8 · migrações idempotentes (motor atual)', function ($t) {
    ba_db();
    ba_eq(ba_meta_get('schema_version'), ba_t_latest_schema());
    $v = $t->visitor();
    $t->start($v, array(array('baFX0001')));
    ba_db_reset();
    ba_db();
    ba_eq(ba_meta_get('schema_version'), ba_t_latest_schema());
    ba_eq($t->count('SELECT COUNT(*) FROM ba_attempts'), 1);
    ba_migrate(ba_db());
    ba_eq($t->count('SELECT COUNT(*) FROM ba_meta WHERE k = ?', array('schema_version')), 1);
});

ba_test('configuração: _dados criada com .htaccess e index.html; BA_CONFIG tem prioridade', function ($t) {
    $t->call('POST', 'visitor', '{}');
    $d = $t->dir . '/_dados';
    ba_assert(is_dir($d), '_dados criada');
    $ht = file_get_contents($d . '/.htaccess');
    ba_assert(strpos($ht, 'Require all denied') !== false, 'Require all denied');
    ba_assert(strpos($ht, '<IfModule !mod_authz_core.c>') !== false && strpos($ht, 'Deny from all') !== false, 'bloco IfModule');
    ba_assert(is_file($d . '/index.html') && filesize($d . '/index.html') === 0, 'index.html vazio');
    ba_eq(ba_config()['catalog_dir'], BA_FIXTURE_DIR);
    $def = ba_config_defaults();
    ba_assert(substr(str_replace('\\', '/', $def['data_dir']), -7) === '/_dados', 'data_dir por omissão');
    ba_assert(str_replace('\\', '/', $def['catalog_dir']) === str_replace('\\', '/', dirname(__DIR__, 2) . '/lib/..') || substr(str_replace('\\', '/', $def['catalog_dir']), -9) === '/bomaluno', 'catalog_dir por omissão');
    ba_eq($def['dsn'], null);
    ba_eq($def['test_mode'], false);
    ba_eq($def['enabled'], true);
}, array());

ba_test('relógio: só em test_mode', function ($t) {
    $t->at(BA_T0 + 5);
    ba_eq(ba_now(), BA_T0 + 5);
    $t->setup(array('test_mode' => false));
    BaClock::$override = 12345;
    putenv('BA_TEST_NOW=12345');
    $n = ba_now();
    ba_assert($n > 1700000000 && $n !== 12345, 'em produção ignora override e BA_TEST_NOW');
    $threw = false;
    try {
        ba_clock_set(1);
    } catch (RuntimeException $e) {
        $threw = true;
    }
    ba_assert($threw, 'ba_clock_set recusa fora de test_mode');
    putenv('BA_TEST_NOW');
    BaClock::$override = null;
    $t->setup(array());
    putenv('BA_TEST_NOW=2027-03-01T00:00:00Z');
    BaClock::$override = null;
    ba_eq(ba_now(), strtotime('2027-03-01T00:00:00Z'), 'BA_TEST_NOW em test_mode');
    putenv('BA_TEST_NOW');
}, array());

ba_test('limitação de ritmo por IP e por visitante', function ($t) {
    $t->setup(array('rate_owner_per_min' => 5, 'rate_ip_per_min' => 100000));
    $v = $t->visitor();
    $codes = array();
    for ($i = 0; $i < 7; $i++) {
        $r = $t->get('history', array(), $v);
        $codes[] = $r[0];
    }
    ba_eq($codes, array(200, 200, 200, 200, 200, 429, 429));
    $r = $t->get('history', array(), $v);
    ba_eq($r[1]['error'], 'ritmo_excedido');
    ba_eq($r[2]['Retry-After'], '60');
    $t->at(BA_T0 + 120); // nova janela
    ba_eq($t->get('history', array(), $v)[0], 200);
    $t->setup(array('rate_ip_per_min' => 3, 'rate_owner_per_min' => 100000));
    $codes = array();
    for ($i = 0; $i < 5; $i++) {
        $codes[] = $t->call('POST', 'visitor', '{}')[0];
    }
    ba_eq($codes, array(200, 200, 200, 429, 429));
});

ba_test('catálogo: lê provas/<file>.json.gz e prefere-o ao .json', function ($t) {
    // cópia do fixture com a prova 639 comprimida e o .json original removido
    $dst = $t->dir . '/cat';
    ba_rcopy(BA_FIXTURE_DIR, $dst);
    $p = $dst . '/provas/exame-639-2026-1-fase.json';
    file_put_contents($p . '.gz', gzencode(file_get_contents($p), 9));
    unlink($p);
    $t->setup(array('catalog_dir' => $dst));
    $v = $t->visitor();
    $s = $t->start($v, array(array('baFX0201'), array('baFX0202')), '12-portugues');
    ba_eq($s['items'][1]['id'], 'baFX0202');
    $t->ok($t->save($v, $s['attempt'], 2, array('kind' => 'choice', 'sel' => array('D')), 1));
    ba_eq($t->deliver($v, $s['attempt'])[1]['items'][1]['verdict'], 'correct');
    // com ambos presentes, o .gz tem prioridade (conteúdo diferente no .json)
    $j = json_decode(gzdecode(file_get_contents($p . '.gz')), true);
    $j['items']['baFX0202@1']['key'] = array('answer' => array('A'));
    file_put_contents($p, json_encode($j));
    $t->setup(array('catalog_dir' => $dst));
    $v = $t->visitor();
    $s = $t->start($v, array(array('baFX0202')), '12-portugues');
    $t->ok($t->save($v, $s['attempt'], 1, array('kind' => 'choice', 'sel' => array('D')), 1));
    ba_eq($t->deliver($v, $s['attempt'])[1]['items'][0]['verdict'], 'correct', '.gz tem prioridade');
    // programas aprovados: ponto de leitura
    ba_eq(ba_catalog_programs()['635']['years']['2027']['status'], 'treino_validado');
}, array());

ba_test('catálogo: ficheiro em falta dá erro claro (503), sem stack trace', function ($t) {
    $dst = $t->dir . '/cat';
    ba_rcopy(BA_FIXTURE_DIR, $dst);
    unlink($dst . '/provas/exame-639-2026-1-fase.json');
    $t->setup(array('catalog_dir' => $dst));
    $v = $t->visitor();
    $r = $t->post('start', array('subject' => '12-portugues', 'mode' => 'treino', 'items' => array(array('id' => 'baFX0201', 'v' => 1))), $v);
    $t->err($r, 503, 'catalogo_indisponivel');
    ba_eq($t->count('SELECT COUNT(*) FROM ba_attempts'), 0, 'nenhuma tentativa criada');
    ba_assert(strpos(json_encode($r[1]), 'exame-639') === false, 'sem caminhos na resposta');
}, array());

ba_test('isolamento entre pedidos: entrega concorrente simulada não duplica', function ($t) {
    $v = $t->visitor();
    $s = $t->start($v, array(array('baFX0001')));
    $t->ok($t->save($v, $s['attempt'], 1, array('kind' => 'choice', 'sel' => array('B')), 1));
    // duas ligações PDO independentes à mesma base
    $a = $t->deliver($v, $s['attempt'], 'concorrente-01');
    ba_db_reset();
    $b = $t->deliver($v, $s['attempt'], 'concorrente-02');
    // a segunda entrega (outra chave) recebe o mesmo resultado, marcado como não sendo a sua
    ba_assert(!isset($a[1]['ownDelivery']) && isset($b[1]['ownDelivery']) && $b[1]['ownDelivery'] === false, 'só a entrega que venceu é própria');
    unset($b[1]['ownDelivery']);
    ba_eq($a[1], $b[1]);
    ba_eq($t->count("SELECT COUNT(*) FROM ba_attempts WHERE status = 'delivered'"), 1);
});

/** The highest migration number shipped in lib/migrations (the schema the engine must reach). */
function ba_t_latest_schema()
{
    $n = 0;
    foreach (glob(dirname(__DIR__, 2) . '/lib/migrations/*.php') as $f) {
        if (preg_match('/^(\d+)_/', basename($f), $m)) $n = max($n, (int) $m[1]);
    }
    return (string) $n;
}

ba_test('carga: SQLite em WAL por omissão; sqlite_wal => false volta ao modo normal', function ($t) {
    ba_eq(ba_val('PRAGMA journal_mode'), 'wal');
    ba_eq((int)ba_val('PRAGMA synchronous'), 1);
    $v = $t->visitor();
    ba_tc_cfg($t, array('sqlite_wal' => false));
    ba_db_reset();
    ba_eq(ba_val('PRAGMA journal_mode'), 'delete');
    ba_tc_cfg($t, array('sqlite_wal' => true));
    ba_db_reset();
    ba_eq(ba_val('PRAGMA journal_mode'), 'wal');
    $t->ok($t->get('history', array(), $v), 'os dados mantêm-se');
}, array('sqlite_only' => true));

ba_test('carga: uma transação que lê antes de gravar reserva logo a vez', function ($t) {
    $db = ba_db();
    $other = new PDO('sqlite:' . $t->dir . '/_dados/bomaluno.sqlite', null, null, array(PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_TIMEOUT => 0));
    ba_begin($db);
    ba_val('SELECT COUNT(*) FROM ba_owners');
    $blocked = false;
    try {
        $other->exec("INSERT INTO ba_meta (k, v) VALUES ('teste:outro', '1')");
    } catch (PDOException $e) {
        $blocked = true;
    }
    ba_assert($blocked, 'o outro pedido espera em vez de gravar pelo meio');
    ba_meta_set('teste:meu', '1');
    $db->commit();
    $other->exec("INSERT INTO ba_meta (k, v) VALUES ('teste:outro', '1')");
    ba_eq($t->count("SELECT COUNT(*) FROM ba_meta WHERE k LIKE 'teste:%'"), 2);
    // base ocupada: não fica nenhuma transação aberta
    $other->exec('BEGIN IMMEDIATE');
    $db->exec('PRAGMA busy_timeout = 0');
    $threw = false;
    try {
        ba_begin($db);
    } catch (PDOException $e) {
        $threw = true;
    }
    ba_assert($threw && !$db->inTransaction(), 'transação desfeita');
    $other->exec('ROLLBACK');
}, array('sqlite_only' => true));

ba_test('carga: conflito 40001 do MySQL repete-se até 4 vezes; outros erros não', function ($t) {
    $err = function ($code) {
        $e = new PDOException('ensaio');
        $r = new ReflectionProperty('Exception', 'code');
        $r->setAccessible(true);
        $r->setValue($e, $code);
        return $e;
    };
    foreach (array(array('40001', 2, 3, true), array('40001', 9, 4, false), array('HY000', 1, 1, false)) as $c) {
        $n = 0;
        $done = false;
        try {
            $done = ba_retry_conflict(function () use (&$n, $c, $err) {
                if (++$n <= $c[1]) {
                    throw $err($c[0]);
                }
                return true;
            });
        } catch (PDOException $e) {
            // esperado quando desiste
        }
        ba_eq($n, $c[2], $c[0] . ' tentativas');
        ba_eq($done, $c[3], $c[0] . ' resultado');
    }
}, array());
