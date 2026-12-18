<?php
// Testes M5 · relatos públicos, exportação, estatísticas coletivas, inscrição e contadores agregados.

/** Linhas da base do teste (em processo ou, por HTTP, o SQLite do servidor de teste). */
function ba_tm_rows($t, $sql, $params = array())
{
    if ($t->transport === 'inproc') {
        return ba_rows($sql, $params);
    }
    return $t->httpRows($sql, $params);
}

function ba_tm_n($t, $sql, $params = array())
{
    $r = ba_tm_rows($t, $sql, $params);
    return (int)current($r[0]);
}

function ba_tm_report($t, $item = 'baFX0001', $cat = 'chave', $extra = array(), $visitor = null)
{
    return $t->post('report', array_merge(array('itemId' => $item, 'v' => 1, 'category' => $cat), $extra), $visitor);
}

/** Fotografia do estado que um relato NUNCA pode alterar. */
function ba_tm_snapshot($t)
{
    $s = array();
    foreach (array('ba_attempts', 'ba_attempt_items', 'ba_answers', 'ba_answer_text', 'ba_selfassess', 'ba_owners', 'ba_users', 'ba_saved') as $tb) {
        $s[$tb] = md5(json_encode(ba_rows('SELECT * FROM ' . $tb . ' ORDER BY 1, 2')));
    }
    $files = array();
    $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator(BA_FIXTURE_DIR, FilesystemIterator::SKIP_DOTS));
    foreach ($it as $f) {
        $files[$f->getPathname()] = md5_file($f->getPathname());
    }
    ksort($files);
    $s['catalogo'] = md5(json_encode($files));
    return $s;
}

ba_test('comunidade · relato: guarda rev e versão do catálogo, remove contactos, sem respostas do aluno', function ($t) {
    $r = ba_tm_report($t, 'baFX0001', 'chave', array(
        'comment' => 'A chave parece errada. Escreve para ana.silva@exemplo.pt ou liga 912 345 678 (ou +351 912345678). Nota 18.',
        'page' => 'https://exemplo.invalid/exercicios/12-ano/matematica-a/2026-1-fase/?aluno=joao#pergunta-1',
        'answer' => 'B', 'attempt' => str_repeat('a', 32), 'email' => 'x@y.pt'));
    $b = $t->ok($r, 'report');
    ba_eq($b['received'], true);
    ba_assert(stripos($b['message'], 'corrigid') === false && stripos($b['message'], 'garantir') !== false, 'agradece sem prometer alteração');
    $rows = ba_tm_rows($t, 'SELECT * FROM ba_reports');
    ba_eq(count($rows), 1);
    $x = $rows[0];
    ba_eq($x['item_id'], 'baFX0001');
    ba_eq((int)$x['v'], 1);
    ba_eq($x['rev'], '93fe3ab4a0', 'rev atual do catálogo');
    ba_eq($x['catalog_version'], 'fx-2026-12-17');
    ba_eq($x['category'], 'chave');
    ba_eq($x['page'], '/exercicios/12-ano/matematica-a/2026-1-fase/#pergunta-1', 'só o caminho e a âncora');
    ba_assert(strpos($x['comment'], '@') === false && strpos($x['comment'], '912') === false, 'contactos removidos: ' . $x['comment']);
    ba_assert(strpos($x['comment'], 'Nota 18') !== false && strpos($x['comment'], 'A chave parece errada') !== false, 'o resto mantém-se');
    $cols = array_keys($x);
    foreach ($cols as $c) {
        ba_assert(!in_array($c, array('answer', 'attempt', 'email', 'text'), true), 'coluna inesperada ' . $c);
    }
    ba_assert(strpos(json_encode($x), str_repeat('a', 32)) === false, 'sem id de tentativa');
}, array('http' => true));

ba_test('comunidade · relato: validações (categoria, tamanho, item inexistente, JSON)', function ($t) {
    $t->err(ba_tm_report($t, 'baFX0001', 'inventada'), 400, 'categoria_invalida');
    $t->err(ba_tm_report($t, 'baFX0001', 'chave', array('comment' => str_repeat('a', 1001))), 400, 'comentario_demasiado_longo');
    ba_eq(ba_tm_report($t, 'baFX0001', 'tema', array('comment' => str_repeat('ã', 1000)))[0], 200, '1000 caracteres (não bytes) cabem');
    $t->err(ba_tm_report($t, 'baFX9999', 'chave'), 404, 'item_inexistente');
    $t->err($t->post('report', array('itemId' => 'baFX0001', 'v' => 99, 'category' => 'chave')), 404, 'item_inexistente');
    $t->err($t->post('report', array('v' => 1, 'category' => 'chave')), 400, 'pedido_invalido');
    ba_eq(ba_tm_report($t, 'baFX0007', 'enunciado_incompleto')[0], 200, 'itens excluídos também podem ser comunicados');
    foreach (array('enunciado_incompleto', 'figura_em_falta', 'formatacao', 'tema', 'chave', 'criterios', 'outro') as $i => $c) {
        ba_eq(ba_tm_report($t, 'baFX0002', $c)[0], 200, $c);
    }
}, array());

ba_test('comunidade · relato repetido 100× do mesmo dono = 1 registo e ZERO efeitos no catálogo e nas tentativas', function ($t) {
    $v = $t->visitor();
    $s = $t->start($v, array(array('baFX0001'), array('baFX0008')));
    $t->ok($t->save($v, $s['attempt'], 1, array('kind' => 'choice', 'sel' => array('B')), 1));
    $before = ba_tm_snapshot($t);
    for ($i = 0; $i < 100; $i++) {
        $r = ba_tm_report($t, 'baFX0001', 'chave', array('comment' => 'repetido ' . $i), $v);
        ba_eq($r[0], 200, 'repetição ' . $i);
    }
    ba_eq($t->count('SELECT COUNT(*) FROM ba_reports'), 1, 'um só registo');
    ba_eq(ba_tm_snapshot($t), $before, 'catálogo, tentativas, respostas e donos intactos');
    ba_eq($t->count("SELECT COUNT(*) FROM ba_attempts WHERE status = 'in_progress'"), 1, 'a tentativa continua em curso');
    // outra categoria ou outro item contam; outro dono também
    ba_eq(ba_tm_report($t, 'baFX0001', 'tema', array(), $v)[0], 200);
    ba_eq(ba_tm_report($t, 'baFX0002', 'chave', array(), $v)[0], 200);
    ba_eq(ba_tm_report($t, 'baFX0001', 'chave', array(), $t->visitor())[0], 200);
    ba_eq($t->count('SELECT COUNT(*) FROM ba_reports'), 4);
    // passadas 24 h o mesmo relato volta a contar
    $t->at(BA_T0 + 86400 + 1);
    ba_tm_report($t, 'baFX0001', 'chave', array(), $v);
    ba_eq($t->count('SELECT COUNT(*) FROM ba_reports'), 5);
}, array());

ba_test('comunidade · relato sem conta: repetido por HTTP (sem visitante) conta uma vez', function ($t) {
    $before = ba_tm_n($t, 'SELECT COUNT(*) FROM ba_reports WHERE item_id = ?', array('baFX0003'));
    for ($i = 0; $i < 5; $i++) {
        $t->ok(ba_tm_report($t, 'baFX0003', 'figura_em_falta', array('comment' => 'x')));
    }
    ba_eq(ba_tm_n($t, 'SELECT COUNT(*) FROM ba_reports WHERE item_id = ?', array('baFX0003')) - $before, 1);
}, array('http' => true));

ba_test('comunidade · limitação de ritmo dos relatos (duplicados não gastam ritmo)', function ($t) {
    $v = $t->visitor();
    foreach (array('chave', 'tema', 'criterios') as $c) {
        ba_eq(ba_tm_report($t, 'baFX0001', $c, array(), $v)[0], 200);
    }
    $r = ba_tm_report($t, 'baFX0001', 'outro', array(), $v);
    $t->err($r, 429, 'ritmo_excedido');
    ba_eq(ba_tm_report($t, 'baFX0001', 'chave', array(), $v)[0], 200, 'duplicado continua a responder bem');
    ba_eq($t->count('SELECT COUNT(*) FROM ba_reports'), 3);
}, array('config' => array('report_limits' => array('owner' => array(3, 3600)))));

ba_test('comunidade · exportação para o ExamCrew: formato fixo v:1, ids estáveis, CLI igual à função', function ($t) {
    $v = $t->visitor();
    ba_tm_report($t, 'baFX0001', 'chave', array('comment' => 'a', 'page' => '/p/#x'), $v);
    $t->at(BA_T0 + 60);
    ba_tm_report($t, 'baFX0002', 'tema', array(), $v);
    $e1 = ba_reports_export();
    ba_eq(array_keys($e1), array('v', 'exportedAt', 'source', 'reports'));
    ba_eq($e1['v'], 1);
    ba_eq($e1['exportedAt'], '2027-01-01T00:01:00Z');
    ba_eq(count($e1['reports']), 2);
    foreach ($e1['reports'] as $r) {
        ba_eq(array_keys($r), array('id', 'itemId', 'v', 'rev', 'category', 'comment', 'page', 'createdAt'));
        ba_assert(preg_match('/^[a-f0-9]{32}$/', $r['id']) === 1, 'id estável');
        ba_assert(preg_match('/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/', $r['createdAt']) === 1, 'ISO 8601');
        ba_assert(is_int($r['v']), 'v inteiro');
    }
    ba_eq($e1['reports'][0]['createdAt'], '2027-01-01T00:00:00Z');
    ba_eq($e1['reports'][0]['page'], '/p/#x');
    ba_eq($e1['reports'][1]['comment'], null);
    ba_assert(strpos(json_encode($e1), 'owner') === false, 'sem identificador do dono');
    // CLI
    putenv('BA_TEST_NOW=' . (BA_T0 + 60));
    $cmd = array(PHP_BINARY, dirname(__DIR__, 2) . '/lib/export-relatos.php');
    $p = proc_open($cmd, array(1 => array('pipe', 'w'), 2 => array('pipe', 'w')), $pipes);
    $out = stream_get_contents($pipes[1]);
    $err = stream_get_contents($pipes[2]);
    proc_close($p);
    putenv('BA_TEST_NOW');
    $j = json_decode($out, true);
    ba_assert(is_array($j), 'CLI devolveu JSON: ' . substr($out . $err, 0, 200));
    ba_eq($j, json_decode(json_encode($e1), true), 'CLI = função');
    $e2 = ba_reports_export();
    ba_eq($e2['reports'], $e1['reports'], 'ids estáveis entre exportações');
    ba_eq(ba_reports_export(BA_T0 + 30)['reports'][0]['itemId'], 'baFX0002', '--desde filtra');
}, array());

/** Um participante entrega 0001 (certa ou errada), 0002 (sempre errada) e 0008 (autoavaliação, em papel). */
function ba_tm_participant($t, $right)
{
    $v = $t->visitor();
    $s = $t->start($v, array(array('baFX0001'), array('baFX0002'), array('baFX0008')));
    $a = $s['attempt'];
    $t->ok($t->save($v, $a, 1, array('kind' => 'choice', 'sel' => array($right ? 'B' : 'A')), 1));
    $t->ok($t->save($v, $a, 2, array('kind' => 'choice', 'sel' => array('A')), 2));
    $t->ok($t->save($v, $a, 3, array('kind' => 'paper'), 3));
    $t->ok($t->deliver($v, $a));
    ba_tm_record($a); // idempotente: se a entrega já registou, não muda nada
    return $v;
}

/** Regista a primeira resposta da tentativa entregue nos agregados de dificuldade (C11). */
function ba_tm_record($attemptId)
{
    ba_stats_record_delivery(ba_row('SELECT * FROM ba_attempts WHERE id = ?', array($attemptId)), null);
}

ba_test('comunidade · estatísticas: escondidas com 49, visíveis com 50; sem autoavaliação; só primeira resposta por família', function ($t) {
    $first = null;
    for ($i = 0; $i < 49; $i++) {
        $v = ba_tm_participant($t, $i < 40);
        $first = $first === null ? $v : $first;
    }
    $s = $t->ok($t->get('stats', array('subject' => '12-matematica-a')));
    ba_eq($s['items'], array(), '49 participantes: nada');
    ba_assert(!isset($s['area']), 'sem área abaixo do mínimo');
    ba_eq($s['min'], 50);
    ba_assert(strpos(json_encode($s), 'baFX') === false, 'nem os ids aparecem');
    // um participante repetir não conta de novo
    $t->at(BA_T0 + 100);
    $s2 = $t->start($first, array(array('baFX0001')));
    $t->ok($t->save($first, $s2['attempt'], 1, array('kind' => 'choice', 'sel' => array('A')), 1));
    $t->ok($t->deliver($first, $s2['attempt']));
    ba_tm_record($s2['attempt']);
    ba_eq($t->ok($t->get('stats', array('subject' => '12-matematica-a')))['items'], array(), 'repetir não passa de 49');
    // o 50.º
    ba_participant_50($t);
}, array('config' => array('stats_qualify' => array('visitor_distinct_days' => 1, 'min_seconds_per_item' => 0))));
// (as regras contra visitantes artificiais, C15, estão desligadas aqui: cada «aluno» é um visitante de um só dia e instantâneo; testadas em 74)

function ba_participant_50($t)
{
    ba_tm_participant($t, false); // erra a 0001 à primeira (dos 50: 40 certas, 10 erradas)
    $s = $t->ok($t->get('stats', array('subject' => '12-matematica-a')));
    ba_eq(count($s['items']), 2, 'só as duas automáticas; a autoavaliação 0008 nunca aparece');
    ba_eq($s['items'][0]['id'], 'baFX0001', 'ordem fixa por id, sem ranking');
    ba_eq($s['items'][1]['id'], 'baFX0002');
    $a = $s['items'][0];
    ba_eq($a['participants'], 50);
    ba_eq($a['level'], 'intermedia', '40 de 50 = 0,8 em bruto, mas o nível usa a taxa suavizada 0,733 (C15)');
    ba_eq($s['items'][1]['level'], 'muito_dificil');
    // área = (40 + 0) / 100 = 0.4 ; 0001: (40 + 10*0.4)/60 = 0.7333 ; 0002: (0 + 4)/60 = 0.0667
    ba_eq($a['rate'], 0.733, 'suavização (acertos + k·área)/(n + k)');
    ba_eq($s['items'][1]['rate'], 0.067);
    ba_eq($s['area']['participants'], 50);
    ba_eq($s['area']['rate'], 0.4);
    ba_assert(strpos(json_encode($s), 'baFX0008') === false, 'sem autoavaliação');
    ba_assert(!isset($a['correct']) && !isset($a['owner']) && !isset($a['revs']), 'sem contagens brutas, donos nem revs');
    // a família junta todas as versões e revisões: mudar a rev corrigida não separa a amostra
    $first10 = array_column(ba_rows('SELECT id FROM ba_attempts ORDER BY id LIMIT 10'), 'id');
    ba_exec("UPDATE ba_attempt_items SET graded_rev = 'novarev001' WHERE item_id = 'baFX0001' AND attempt_id IN ('"
        . implode("','", $first10) . "')");
    $s = $t->ok($t->get('stats', array('subject' => '12-matematica-a')));
    ba_eq(count($s['items']), 2, 'por família, a rev não separa');
    $t->err($t->get('stats', array('subject' => 'inexistente')), 404, 'disciplina_inexistente');
    $t->err($t->get('stats', array()), 400, 'pedido_invalido');
}

ba_test('comunidade · estatísticas: o mínimo é configurável e a autoavaliação não conta mesmo com muitos participantes', function ($t) {
    for ($i = 0; $i < 3; $i++) {
        ba_tm_participant($t, true);
    }
    $s = $t->ok($t->get('stats', array('subject' => '12-matematica-a')));
    ba_eq(count($s['items']), 2);
    ba_assert(strpos(json_encode($s), 'baFX0008') === false, 'autoavaliação excluída');
    ba_eq($s['min'], 3);
}, array('config' => array('community_min' => 3, 'stats_min_participants' => 3, 'stats_qualify' => array('visitor_distinct_days' => 1, 'min_seconds_per_item' => 0))));

ba_test('comunidade · inscrição: desligada por omissão; ligada só com parâmetros fixos + disciplina + origem', function ($t) {
    $r = $t->ok($t->get('signup', array('origin' => 'resultado')));
    ba_eq($r['enabled'], false);
    ba_eq($r['href'], null);
    $cfg = array('signup' => array('enabled' => true, 'url' => 'https://destino.exemplo.invalid/contacto?x=1#form', 'label' => 'Falar com um professor',
        'params' => array('utm_source' => 'bomaluno', 'utm_medium' => 'resultado treino')));
    ba_tc_cfg($t, $cfg);
    $v = $t->visitor();
    $s = $t->start($v, array(array('baFX0001')));
    $r = $t->ok($t->get('signup', array('origin' => 'resultado', 'subject' => '12-matematica-a', 'score' => '18',
        'email' => 'ana@exemplo.pt', 'attempt' => $s['attempt'], 'visitor' => $v, 'nota' => '12', 'respostas' => 'B'), $v));
    ba_eq($r['enabled'], true);
    ba_eq($r['label'], 'Falar com um professor');
    ba_eq($r['href'], 'https://destino.exemplo.invalid/contacto?x=1&utm_source=bomaluno&utm_medium=resultado%20treino&subject=12-matematica-a&origem=resultado#form');
    foreach (array('18', 'ana@', $s['attempt'], $v, 'nota', 'respostas', 'score') as $bad) {
        ba_assert(strpos($r['href'], $bad) === false, 'href contém ' . $bad);
    }
    ba_eq($t->ok($t->get('signup', array('origin' => 'revisao')))['href'],
        'https://destino.exemplo.invalid/contacto?x=1&utm_source=bomaluno&utm_medium=resultado%20treino&origem=revisao#form');
    $t->err($t->get('signup', array('origin' => 'outra')), 400, 'origem_invalida');
    $t->err($t->get('signup', array()), 400, 'origem_invalida');
    // sessão de conta: nenhum identificador no href
    list($c) = ba_tc_user($t);
    $r = ba_tc_get($t, 'signup', $c, $v, array('origin' => 'revisao', 'subject' => '12-portugues'));
    ba_assert(preg_match('/[a-f0-9]{32}/', $r[1]['href']) !== 1, 'sem identificadores');
    // destino inválido (javascript:) => desligado
    ba_tc_cfg($t, array('signup' => array('enabled' => true, 'url' => 'javascript:alert(1)', 'label' => 'x')));
    ba_eq($t->ok($t->get('signup', array('origin' => 'resultado')))['enabled'], false);
    // ligado mas sem url
    ba_tc_cfg($t, array('signup' => array('enabled' => true, 'url' => '')));
    ba_eq($t->ok($t->get('signup', array('origin' => 'resultado')))['href'], null);
}, array('config' => array('cookie_secure' => false)));

ba_test('comunidade · contadores agregados: desligados não guardam; ligados contam por dia, nome e disciplina', function ($t) {
    $r = $t->ok($t->post('event', array('name' => 'treino_inicio', 'subject' => '12-matematica-a')));
    ba_eq($r['counted'], false);
    ba_eq($t->count('SELECT COUNT(*) FROM ba_event_daily'), 0, 'metrics_enabled=false não guarda');
    $t->err($t->post('event', array('name' => 'nome_inventado')), 400, 'evento_invalido');
    ba_tc_cfg($t, array('metrics_enabled' => true));
    $t->ok($t->post('event', array('name' => 'treino_inicio', 'subject' => '12-matematica-a')));
    $t->ok($t->post('event', array('name' => 'treino_inicio', 'subject' => '12-matematica-a')));
    $t->ok($t->post('event', array('name' => 'treino_inicio', 'subject' => '12-portugues')));
    $t->ok($t->post('event', array('name' => 'treino_entregue')));
    $t->err($t->post('event', array('name' => 'treino_inicio', 'subject' => 'invent4da')), 404, 'disciplina_inexistente');
    $t->err($t->post('event', array('name' => 'inscricao_confirmada')), 400, 'evento_invalido');
    $rows = ba_rows('SELECT day, name, subject, hits FROM ba_event_daily ORDER BY name, subject');
    ba_eq($rows, array(
        array('day' => '2027-01-01', 'name' => 'treino_entregue', 'subject' => '', 'hits' => 1),
        array('day' => '2027-01-01', 'name' => 'treino_inicio', 'subject' => '12-matematica-a', 'hits' => 2),
        array('day' => '2027-01-01', 'name' => 'treino_inicio', 'subject' => '12-portugues', 'hits' => 1),
    ));
    $cols = $t->columns('ba_event_daily');
    ba_eq($cols, array('day', 'name', 'subject', 'hits'), 'sem colunas pessoais');
    // clique em inscrição: 1 por sessão e dia; outro visitante conta; outro dia conta
    $v1 = $t->visitor();
    $v2 = $t->visitor();
    for ($i = 0; $i < 3; $i++) {
        $t->ok($t->post('event', array('name' => 'inscricao_clique', 'subject' => '12-matematica-a'), $v1));
    }
    $t->ok($t->post('event', array('name' => 'inscricao_clique', 'subject' => '12-matematica-a'), $v2));
    $q = "SELECT SUM(hits) FROM ba_event_daily WHERE name = 'inscricao_clique'";
    ba_eq($t->count($q), 2, 'clique repetido conta 1 por sessão');
    $t->at(BA_T0 + 86400);
    $t->ok($t->post('event', array('name' => 'inscricao_clique', 'subject' => '12-matematica-a'), $v1));
    ba_eq($t->count($q), 3);
    ba_assert($t->count('SELECT COUNT(*) FROM ba_event_seen') <= 3, 'chaves de «visto» limpas');
    // «inscrição confirmada» só por ação manual (CLI)
    putenv('BA_TEST_NOW=' . (BA_T0 + 86400));
    foreach (array(array('--inscricao-confirmada=2', '--disciplina=12-portugues'), array('--inscricao-confirmada=0')) as $i => $args) {
        $p = proc_open(array_merge(array(PHP_BINARY, dirname(__DIR__, 2) . '/lib/export-relatos.php'), $args),
            array(1 => array('pipe', 'w'), 2 => array('pipe', 'w')), $pipes);
        stream_get_contents($pipes[1]);
        stream_get_contents($pipes[2]);
        $code = proc_close($p);
        ba_eq($code, $i === 0 ? 0 : 1, 'saída da CLI ' . $i);
    }
    $p = proc_open(array(PHP_BINARY, dirname(__DIR__, 2) . '/lib/export-relatos.php', '--contadores'), array(1 => array('pipe', 'w'), 2 => array('pipe', 'w')), $pipes);
    $out = json_decode(stream_get_contents($pipes[1]), true);
    stream_get_contents($pipes[2]);
    proc_close($p);
    putenv('BA_TEST_NOW');
    $found = array_values(array_filter($out['counters'], function ($c) {
        return $c['name'] === 'inscricao_confirmada';
    }));
    ba_eq($found, array(array('day' => '2027-01-02', 'name' => 'inscricao_confirmada', 'subject' => '12-portugues', 'hits' => 2)));
}, array());

ba_test('comunidade · publicidade: desligada por omissão; com ads ligada, a resposta de signup traz os espaços (mesmo com a inscrição desligada)', function ($t) {
    $r = $t->ok($t->get('signup', array('origin' => 'resultado')));
    ba_eq($r['ads'], array('enabled' => false, 'slots' => array()), 'desligada por omissão, sem espaços');
    ba_tc_cfg($t, array('ads' => array('enabled' => true, 'slots' => array('resultado' => array('height' => 280), 'historico' => array('height' => 5000),
        'sessao' => array('height' => 250), 'progresso' => 'x'))));
    $r = $t->ok($t->get('signup', array('origin' => 'resultado')));
    ba_eq($r['enabled'], false, 'a inscrição continua desligada');
    ba_eq($r['ads'], array('enabled' => true, 'slots' => array('resultado' => array('height' => 280), 'historico' => array('height' => 600))),
        'só os espaços permitidos (nunca a sessão), altura limitada a 90–600');
});

ba_test('comunidade · convite visto: conta 1 por sessão e dia, como o clique; a taxa de cliques fica medível', function ($t) {
    ba_tc_cfg($t, array('metrics_enabled' => true));
    $v1 = $t->visitor();
    $v2 = $t->visitor();
    for ($i = 0; $i < 3; $i++) {
        $t->ok($t->post('event', array('name' => 'inscricao_vista', 'subject' => '12-matematica-a'), $v1));
    }
    $t->ok($t->post('event', array('name' => 'inscricao_vista', 'subject' => '12-matematica-a'), $v2));
    $t->ok($t->post('event', array('name' => 'inscricao_clique', 'subject' => '12-matematica-a'), $v2));
    ba_eq($t->count("SELECT SUM(hits) FROM ba_event_daily WHERE name = 'inscricao_vista'"), 2, 'visto repetido conta 1 por sessão');
    ba_eq($t->count("SELECT SUM(hits) FROM ba_event_daily WHERE name = 'inscricao_clique'"), 1, 'o visto não consome o clique da mesma sessão');
});
