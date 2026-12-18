<?php
// Testes do módulo de estudo (M3): seleção, revisão 1/3/7, recomendação, guardadas, simulação, isolamento.
require_once __DIR__ . '/../fixtures/estudo/make.php';

const BA_ES_DAY = 86400;
const BA_ES_MAT = '12-matematica-a';

/** Base nova com o catálogo de estudo e relógio em BA_T0. */
function ba_es_setup($t)
{
    ba_es_make_catalog($t->dir . '/cat');
    $t->setup(array('catalog_dir' => $t->dir . '/cat'));
    ba_exec('DELETE FROM ba_saved');
}

/** Faz e entrega uma tentativa à hora $at. $answers: id => 'A' (certa) | 'B' (errada) | 'T' (texto) | null (em branco). */
function ba_es_attempt($t, $v, $at, $answers, $subject = BA_ES_MAT)
{
    $t->at($at);
    $pairs = array();
    foreach (array_keys($answers) as $id) {
        $pairs[] = array($id);
    }
    $s = $t->start($v, $pairs, $subject, 'treino');
    $pos = 0;
    $seq = 0;
    foreach ($answers as $id => $a) {
        $pos++;
        if ($a === 'A' || $a === 'B') {
            $t->ok($t->save($v, $s['attempt'], $pos, array('kind' => 'choice', 'sel' => array($a)), ++$seq), 'save');
        } elseif ($a === 'T') {
            $t->ok($t->save($v, $s['attempt'], $pos, array('kind' => 'text', 'text' => 'Resposta escrita.'), ++$seq), 'save texto');
        }
    }
    $t->ok($t->deliver($v, $s['attempt'], 'k-' . substr(md5($s['attempt']), 0, 12)), 'deliver');
    return $s['attempt'];
}

function ba_es_select($t, $v, $over = array())
{
    $b = array_merge(array('subject' => BA_ES_MAT, 'scope' => 'livre', 'topics' => array(), 'fmt' => 'ambos', 'source' => 'misto', 'n' => 10), $over);
    return $t->ok($t->post('select', $b, $v), 'select');
}

function ba_es_ids($sel)
{
    $o = array();
    foreach ($sel['items'] as $i) {
        $o[] = $i['id'];
    }
    return $o;
}

function ba_es_reviews($t, $v, $subject = BA_ES_MAT)
{
    return $t->ok($t->get('reviews', array('subject' => $subject), $v), 'reviews');
}

function ba_es_rids($list)
{
    $o = array();
    foreach ($list as $x) {
        $o[] = $x['itemId'];
    }
    return $o;
}

function ba_es_topics_of($t, $subject = BA_ES_MAT)
{
    $j = json_decode(file_get_contents($t->dir . '/cat/disciplinas/' . $subject . '.json'), true);
    $m = array();
    foreach ($j['items'] as $i) {
        $m[$i['id']] = $i['topics'];
    }
    return $m;
}

ba_test('10 · pedir 10 inéditas com só 3: enough:false, disponíveis certos, alternativas explícitas, sem repetidas nem excluídas', function ($t) {
    ba_es_setup($t);
    $v = $t->visitor();
    $r = ba_es_select($t, $v, array('subject' => '12-fisica', 'source' => 'novas', 'fmt' => 'escolha', 'n' => 10));
    ba_eq($r['enough'], false);
    ba_eq($r['available'], array('escolha' => 3, 'escrita' => 4, 'total' => 7));
    ba_assert(strpos($r['message'], 'Há 3 de escolha e 4 de resposta escrita.') === 0, 'mensagem: ' . $r['message']);
    $kinds = array();
    foreach ($r['alternatives'] as $a) {
        $kinds[] = $a['kind'];
        ba_assert(isset($a['request']['subject']) && $a['label'] !== '', 'alternativa completa');
        $x = ba_es_select($t, $v, $a['request']);
        ba_eq($x['enough'], true, 'alternativa ' . $a['kind'] . ' tem de resultar');
        $ids = ba_es_ids($x);
        ba_eq(count($ids), count(array_unique($ids)), 'sem repetidas');
        ba_assert(!in_array('baFI0008', $ids, true), 'excluída apareceu');
        ba_assert(count($ids) <= 7, 'mais do que existe');
    }
    ba_assert(in_array('fazer', $kinds, true) && in_array('escrita', $kinds, true), 'alternativas: ' . implode(',', $kinds));
    ba_eq($r['alternatives'][0]['request']['n'], 3, 'fazer as 3');
    // depois de ver uma, restam menos
    $s = $t->start($v, array(array('baFI0001')), '12-fisica', 'novas');
    $r2 = ba_es_select($t, $v, array('subject' => '12-fisica', 'source' => 'novas', 'fmt' => 'escolha', 'n' => 3));
    ba_eq($r2['enough'], false);
    ba_eq($r2['available']['escolha'], 2, 'vistas descontadas (mesmo em curso)');
    ba_assert(!ba_find_leaks($r) && !ba_find_leaks($r2), 'fuga');
});

ba_test('10 · «novas» nunca devolve um item já visto; «prova» devolve a ordem original sem excluídos', function ($t) {
    ba_es_setup($t);
    $v = $t->visitor();
    $seen = array('baES0001' => 'A', 'baES0002' => 'B', 'baES0003' => 'A', 'baES0004' => null, 'baES0005' => 'A');
    ba_es_attempt($t, $v, BA_T0, $seen);
    $t->start($v, array(array('baES0011')), BA_ES_MAT, 'treino'); // em curso também conta como visto
    $r = ba_es_select($t, $v, array('source' => 'novas', 'n' => 20, 'seed' => 7));
    ba_eq($r['enough'], true);
    $ids = ba_es_ids($r);
    ba_eq(count($ids), 20);
    ba_eq(count(array_unique($ids)), 20);
    foreach (array_merge(array_keys($seen), array('baES0011', 'baES0008')) as $bad) {
        ba_assert(!in_array($bad, $ids, true), "$bad não devia sair");
    }
    ba_eq($r['mode'], 'novas');
    ba_eq(ba_es_select($t, $v, array('source' => 'novas', 'n' => 21))['enough'], false, 'só há 20 inéditas');
    // prova
    $p = ba_es_select($t, $v, array('source' => 'prova', 'paper' => 'prova-2025', 'n' => 5));
    ba_eq(ba_es_ids($p), array('baES0001', 'baES0002', 'baES0003', 'baES0004', 'baES0005', 'baES0006', 'baES0007'), 'ordem original');
    ba_eq($p['excluded'], 1);
    ba_eq($p['mode'], 'prova');
    $t->err($t->post('select', array('subject' => BA_ES_MAT, 'source' => 'prova', 'paper' => 'nao-existe'), $v), 404, 'prova_inexistente');
    $o = $t->ok($t->get('options', array('subject' => BA_ES_MAT), $v), 'options');
    $cnt = null;
    foreach ($o['papers'] as $pp) {
        if ($pp['file'] === 'prova-2025') {
            $cnt = $pp['count'];
        }
    }
    ba_eq($cnt, 7, 'contagem da prova sem excluídas');
    // a seleção pode ser iniciada tal como veio
    $st = $t->post('start', array('subject' => BA_ES_MAT, 'mode' => $p['mode'], 'items' => $p['items'], 'meta' => $p['meta']), $v);
    $t->ok($st, 'start da prova');
});

ba_test('10 · âmbito programa: sem programa validado dá erro; com programa só temas elegíveis', function ($t) {
    ba_es_setup($t);
    $v = $t->visitor();
    $t->err($t->post('select', array('subject' => '12-fisica', 'scope' => 'programa', 'source' => 'novas', 'n' => 5), $v), 409, 'programa_indisponivel');
    $r = ba_es_select($t, $v, array('scope' => 'programa', 'source' => 'novas', 'fmt' => 'escolha', 'n' => 12));
    ba_eq($r['enough'], true);
    $tp = ba_es_topics_of($t);
    foreach (ba_es_ids($r) as $id) {
        ba_assert(in_array($tp[$id][0], array('a1', 'g1'), true), "$id fora do programa");
    }
    // tema escolhido fora do programa não é servido
    $x = ba_es_select($t, $v, array('scope' => 'programa', 'topics' => array('p1'), 'source' => 'novas', 'n' => 3));
    ba_eq($x['enough'], false);
    ba_eq($x['available']['total'], 0);
    $o = $t->ok($t->get('options', array('subject' => BA_ES_MAT), $v), 'options');
    ba_eq($o['program']['current']['eligibleTopics'], array('a1', 'g1'));
    ba_eq($o['program']['current']['status'], 'treino_validado');
    ba_eq($o['program']['examYear'], 2027);
    $o2 = $t->ok($t->get('options', array('subject' => '12-fisica'), $v), 'options fisica');
    ba_eq($o2['program']['current'], null);
    ba_eq($o2['program']['archive'], array());
    ba_eq($o2['difficulty']['available'], false);
    ba_eq($o2['topics'][0]['counts'], array('escolha' => 3, 'escrita' => 4, 'usable' => 7), 'contagens sem excluídas');
    $t->err($t->post('select', array('subject' => BA_ES_MAT, 'n' => 5, 'difficulty' => 'dificil'), $v), 409, 'dificuldade_indisponivel');
    $t->err($t->post('select', array('subject' => BA_ES_MAT, 'n' => 0), $v), 400, 'pedido_invalido');
});

ba_test('10 · revisão: erro devido ao fim de 1 dia (config review_days)', function ($t) {
    ba_es_setup($t);
    $v = $t->visitor();
    ba_es_attempt($t, $v, BA_T0, array('baES0001' => 'B', 'baES0003' => 'A'));
    $t->at(BA_T0 + BA_ES_DAY - 1);
    $r = ba_es_reviews($t, $v);
    ba_eq($r['due'], array());
    ba_eq(ba_es_rids($r['upcoming']), array('baES0001'));
    $o = $t->ok($t->get('options', array('subject' => BA_ES_MAT), $v), 'options');
    ba_eq($o['mine']['pendingErrors'], 1);
    ba_eq($o['mine']['dueReviews'], 0);
    ba_eq($o['mine']['seen'], 2);
    $t->at(BA_T0 + BA_ES_DAY);
    $r = ba_es_reviews($t, $v);
    ba_eq(ba_es_rids($r['due']), array('baES0001'));
    ba_eq($r['due'][0]['dueAt'], BA_T0 + BA_ES_DAY);
    ba_eq($r['calendar'], array(1, 3, 7));
    $o = $t->ok($t->get('options', array('subject' => BA_ES_MAT), $v), 'options');
    ba_eq($o['mine']['dueReviews'], 1);
    $e = ba_es_select($t, $v, array('source' => 'erros', 'n' => 1));
    ba_eq(ba_es_ids($e), array('baES0001'));
    ba_assert(!ba_find_leaks($r) && !ba_find_leaks($e) && !ba_find_leaks($o), 'fuga');
    // acerto no dia 1: passa a aguardar o dia 3
    ba_es_attempt($t, $v, BA_T0 + BA_ES_DAY, array('baES0001' => 'A'));
    $r = ba_es_reviews($t, $v);
    ba_eq($r['due'], array());
    ba_eq($r['upcoming'][0]['dueAt'], BA_T0 + 3 * BA_ES_DAY);
    ba_eq($r['recovered'], array(), '1 acerto não recupera');
}, array('config' => array()));

ba_test('10 · recuperação: 1 acerto, 2 na mesma sessão ou no mesmo dia não bastam; 2 em sessões e dias distintos sim', function ($t) {
    ba_es_setup($t);
    $D = BA_ES_DAY;
    $mk = function ($steps) use ($t) {
        $v = $t->visitor();
        ba_es_attempt($t, $v, BA_T0, $steps[0]);
        for ($i = 1; $i < count($steps); $i++) {
            ba_es_attempt($t, $v, $steps[$i][0], $steps[$i][1]);
        }
        $t->at(BA_T0 + 10 * 86400);
        return array($v, ba_es_reviews($t, $v));
    };
    // A: um acerto
    $r = $mk(array(array('baES0001' => 'B'), array(BA_T0 + $D, array('baES0001' => 'A'))));
    ba_eq($r[1]['recovered'], array());
    ba_eq(ba_es_rids($r[1]['due']), array('baES0001'));
    // B: dois acertos na mesma sessão (o item e outro do mesmo tema)
    $r = $mk(array(array('baES0001' => 'B'), array(BA_T0 + $D, array('baES0001' => 'A', 'baES0002' => 'A'))));
    ba_eq($r[1]['recovered'], array(), 'mesma sessão');
    // F: duas sessões no mesmo dia
    $r = $mk(array(array('baES0001' => 'B'), array(BA_T0 + $D, array('baES0001' => 'A')), array(BA_T0 + $D + 3600, array('baES0002' => 'A'))));
    ba_eq($r[1]['recovered'], array(), 'mesmo dia');
    // C: sessões e dias distintos, um deles outro item do mesmo tema
    $r = $mk(array(array('baES0001' => 'B'), array(BA_T0 + $D, array('baES0001' => 'A')), array(BA_T0 + 3 * $D, array('baES0002' => 'A'))));
    ba_eq(ba_es_rids($r[1]['recovered']), array('baES0001'));
    ba_eq($r[1]['recovered'][0]['onlyRepeated'], false);
    ba_eq($r[1]['due'], array());
    // D: dois acertos só do mesmo item, havendo outro no tema: ainda não; um acerto noutro item fecha
    $steps = array(array('baES0001' => 'B'), array(BA_T0 + $D, array('baES0001' => 'A')), array(BA_T0 + 3 * $D, array('baES0001' => 'A')));
    $r = $mk($steps);
    ba_eq($r[1]['recovered'], array(), 'só repetido, havendo outro item');
    ba_eq(ba_es_rids($r[1]['due']), array('baES0001'));
    ba_eq($r[1]['due'][0]['needsOtherItem'], true);
    ba_es_attempt($t, $r[0], BA_T0 + 5 * $D, array('baES0011' => 'A'));
    $t->at(BA_T0 + 10 * $D);
    $x = ba_es_reviews($t, $r[0]);
    ba_eq(ba_es_rids($x['recovered']), array('baES0001'));
    // E: tema com um só item: recupera, marcado como só repetido
    $r = $mk(array(array('baES0020' => 'B'), array(BA_T0 + $D, array('baES0020' => 'A')), array(BA_T0 + 3 * $D, array('baES0020' => 'A'))));
    ba_eq(ba_es_rids($r[1]['recovered']), array('baES0020'));
    ba_eq($r[1]['recovered'][0]['onlyRepeated'], true);
    // novo erro depois de recuperar volta a abrir o ciclo
    $v = $r[0];
    ba_es_attempt($t, $v, BA_T0 + 11 * $D, array('baES0020' => 'B'));
    $t->at(BA_T0 + 12 * $D);
    $x = ba_es_reviews($t, $v);
    ba_eq($x['recovered'], array());
    ba_eq(ba_es_rids($x['due']), array('baES0020'));
    ba_assert(!ba_find_leaks($x), 'fuga');
});

ba_test('10 · autoavaliação pendente, em papel ou em branco nunca entra em erros', function ($t) {
    ba_es_setup($t);
    $v = $t->visitor();
    ba_es_attempt($t, $v, BA_T0, array('baES0006' => 'T', 'baES0007' => null, 'baES0001' => 'A'));
    $t->at(BA_T0 + 30 * BA_ES_DAY);
    $r = ba_es_reviews($t, $v);
    ba_eq(array($r['due'], $r['upcoming'], $r['recovered']), array(array(), array(), array()));
    $o = $t->ok($t->get('options', array('subject' => BA_ES_MAT), $v), 'options');
    ba_eq($o['mine']['pendingErrors'], 0);
    $e = ba_es_select($t, $v, array('source' => 'erros', 'n' => 1));
    ba_eq($e['enough'], false);
    ba_eq($e['available']['total'], 0);
});

ba_test('10 · recommend: sem histórico «Perguntas novas»; com erros devidos inclui revisões e explica', function ($t) {
    ba_es_setup($t);
    $v = $t->visitor();
    $r = $t->ok($t->get('recommend', array('subject' => BA_ES_MAT), $v), 'recommend');
    ba_eq($r['request']['source'], 'novas');
    ba_eq($r['request']['scope'], 'programa');
    ba_assert(strpos($r['reason'], 'Perguntas novas') === 0, $r['reason']);
    $s = ba_es_select($t, $v, $r['request']);
    ba_eq($s['enough'], true);
    ba_eq(count($s['items']), 10);
    ba_es_attempt($t, $v, BA_T0, array('baES0001' => 'B', 'baES0004' => 'B', 'baES0013' => 'A'));
    $t->at(BA_T0 + BA_ES_DAY);
    $r = $t->ok($t->get('recommend', array('subject' => BA_ES_MAT), $v), 'recommend');
    ba_eq($r['request']['source'], 'misto');
    ba_eq($r['composition']['revisoes'], 2);
    ba_assert(strpos($r['reason'], 'rever') !== false && strpos($r['reason'], 'revisões já devidas') !== false, $r['reason']);
    $s = ba_es_select($t, $v, $r['request']);
    ba_eq($s['enough'], true);
    $ids = ba_es_ids($s);
    ba_assert(in_array('baES0001', $ids, true) && in_array('baES0004', $ids, true), 'revisões na seleção');
    ba_assert(!in_array('baES0013', $ids, true), 'item já visto e certo não volta como nova');
    ba_assert(!ba_find_leaks($r) && !ba_find_leaks($s), 'fuga');
});

ba_test('10 · misto: 5 novas + 3 sobre dificuldades + 2 revisões, determinístico para a seed; primeiro treino por áreas', function ($t) {
    ba_es_setup($t);
    $first = $t->visitor();
    $f = ba_es_select($t, $first, array('seed' => 5));
    ba_eq($f['composition'], array('novas' => 10, 'dificuldades' => 0, 'revisoes' => 0));
    ba_assert(strpos($f['explain'], 'Primeiro treino') === 0, $f['explain']);
    $tp = ba_es_topics_of($t);
    $themes = array();
    foreach (ba_es_ids($f) as $id) {
        $themes[$tp[$id][0] === 'a1' || $tp[$id][0] === 'a2' ? 'alg' : $tp[$id][0]] = true;
    }
    ba_eq(count($themes), 4, 'áreas: álgebra, geometria, probabilidades, outros');
    ba_eq($f['meta']['seed'], 5);

    $v = $t->visitor();
    ba_es_attempt($t, $v, BA_T0, array('baES0001' => 'B', 'baES0003' => 'B', 'baES0005' => 'A'));
    $t->at(BA_T0 + 2 * BA_ES_DAY);
    $a = ba_es_select($t, $v, array('seed' => 42));
    $b = ba_es_select($t, $v, array('seed' => 42));
    ba_eq($a['items'], $b['items'], 'mesma seed, mesma ordem');
    ba_eq($a['composition'], array('novas' => 5, 'dificuldades' => 3, 'revisoes' => 2));
    $ids = ba_es_ids($a);
    ba_eq(count(array_unique($ids)), 10);
    ba_assert(in_array('baES0001', $ids, true) && in_array('baES0003', $ids, true), 'revisões devidas incluídas');
    ba_assert(!in_array('baES0005', $ids, true), 'vista e certa não volta');
    ba_assert(strpos($a['explain'], 'revisões já devidas') !== false, $a['explain']);
    $diff = false;
    foreach (array(1, 2, 3, 4) as $sd) {
        if (ba_es_ids(ba_es_select($t, $v, array('seed' => $sd))) !== $ids) {
            $diff = true;
        }
    }
    ba_assert($diff, 'seeds diferentes dão composições diferentes');
});

ba_test('10 · guardadas: guardar, listar em options.mine e selecionar', function ($t) {
    ba_es_setup($t);
    $v = $t->visitor();
    $t->err($t->post('saved', array('itemId' => 'baES9999', 'saved' => true), $v), 404, 'item_inexistente');
    $t->err($t->post('saved', array('itemId' => 'baES0008', 'saved' => true), $v), 404, 'item_inexistente');
    $t->err($t->post('saved', array('itemId' => 'baES0002', 'saved' => 'sim'), $v), 400, 'pedido_invalido');
    $t->ok($t->post('saved', array('itemId' => 'baES0002', 'saved' => true), $v), 'guardar');
    $t->ok($t->post('saved', array('itemId' => 'baES0002', 'saved' => true), $v), 'guardar de novo');
    $t->ok($t->post('saved', array('itemId' => 'baES0011', 'saved' => true, 'subject' => BA_ES_MAT), $v), 'guardar 2');
    $o = $t->ok($t->get('options', array('subject' => BA_ES_MAT), $v), 'options');
    ba_eq($o['mine']['saved'], 2);
    ba_eq($o['mine']['savedIds'], array('baES0002', 'baES0011'));
    $s = ba_es_select($t, $v, array('source' => 'guardadas', 'n' => 2));
    ba_eq(ba_es_ids($s) === array('baES0002', 'baES0011') || ba_es_ids($s) === array('baES0011', 'baES0002'), true);
    ba_eq($s['mode'], 'guardadas');
    $t->ok($t->post('saved', array('itemId' => 'baES0002', 'saved' => false), $v), 'tirar');
    $s = ba_es_select($t, $v, array('source' => 'guardadas', 'n' => 2));
    ba_eq($s['enough'], false);
    ba_eq($s['available']['total'], 1);
});

ba_test('10 · simulate: 409 sem programa simulacao_validada; bloqueio de escolhas múltiplas', function ($t) {
    ba_es_setup($t);
    $v = $t->visitor();
    $t->err($t->post('simulate', array('subject' => BA_ES_MAT), $v), 409, 'simulacao_indisponivel', 'treino_validado');
    $t->err($t->post('simulate', array('subject' => '12-fisica'), $v), 409, 'simulacao_indisponivel', 'sem programa');
    $o = $t->ok($t->get('options', array('subject' => BA_ES_MAT), $v), 'options');
    ba_eq($o['simulation']['available'], false);
    ba_assert($o['simulation']['reason'] !== '');
    // simulacao_validada sem estrutura oficial carregada: nunca disponível (não basta o estado)
    $o = $t->ok($t->get('options', array('subject' => '12-portugues'), $v), 'options');
    ba_eq($o['simulation']['available'], false);
    $t->err($t->post('simulate', array('subject' => '12-portugues', 'fmt' => 'escolha'), $v), 422, 'simulacao_nao_aplicavel');
    $t->err($t->post('simulate', array('subject' => '12-portugues'), $v), 409, 'simulacao_indisponivel', 'sem estrutura');
});

ba_test('10 · isolamento: as ações não revelam dados de outro dono', function ($t) {
    ba_es_setup($t);
    $a = $t->visitor();
    $b = $t->visitor();
    ba_es_attempt($t, $a, BA_T0, array('baES0001' => 'B', 'baES0002' => 'A'));
    $t->ok($t->post('saved', array('itemId' => 'baES0004', 'saved' => true), $a), 'guardar');
    $t->at(BA_T0 + 2 * BA_ES_DAY);
    $oa = $t->ok($t->get('options', array('subject' => BA_ES_MAT), $a), 'options A');
    ba_eq(array($oa['mine']['seen'], $oa['mine']['pendingErrors'], $oa['mine']['dueReviews'], $oa['mine']['saved']), array(2, 1, 1, 1));
    $ob = $t->ok($t->get('options', array('subject' => BA_ES_MAT), $b), 'options B');
    ba_eq(array($ob['mine']['seen'], $ob['mine']['pendingErrors'], $ob['mine']['dueReviews'], $ob['mine']['saved']), array(0, 0, 0, 0));
    $rb = ba_es_reviews($t, $b);
    ba_eq(array($rb['due'], $rb['upcoming'], $rb['recovered']), array(array(), array(), array()));
    $rec = $t->ok($t->get('recommend', array('subject' => BA_ES_MAT), $b), 'recommend B');
    ba_eq($rec['request']['source'], 'novas');
    $nb = ba_es_select($t, $b, array('source' => 'novas', 'n' => 26));
    ba_assert(in_array('baES0001', ba_es_ids($nb), true), 'B ainda não viu a 0001');
    $eb = ba_es_select($t, $b, array('source' => 'erros', 'n' => 1));
    ba_eq($eb['enough'], false);
    $gb = ba_es_select($t, $b, array('source' => 'guardadas', 'n' => 1));
    ba_eq($gb['enough'], false);
    $t->err($t->get('options', array('subject' => BA_ES_MAT)), 401, 'visitante_em_falta');
    $all = array($oa, $ob, $rb, $rec, $nb, $eb, $gb, ba_es_reviews($t, $a));
    foreach ($all as $i => $resp) {
        ba_assert(!ba_find_leaks($resp), "fuga na resposta $i");
        $txt = json_encode($resp);
        foreach (array('"key"', 'solutionHtml', 'criterionHtml', 'SOLUCAO', 'CRITERIO') as $bad) {
            ba_assert(strpos($txt, $bad) === false, "resposta $i contém $bad");
        }
    }
});

ba_test('10 · HTTP: select e start de uma seleção', function ($t) {
    $v = $t->visitor();
    $sel = $t->ok($t->post('select', array('subject' => '12-matematica-a', 'scope' => 'livre', 'topics' => array('t1'), 'fmt' => 'escolha',
        'source' => 'novas', 'n' => 5, 'seed' => 3), $v), 'select');
    ba_eq($sel['enough'], true);
    ba_eq(count($sel['items']), 5);
    ba_assert(!ba_find_leaks($sel), 'fuga');
    ba_assert(!in_array('baFX0007', ba_es_ids($sel), true), 'excluída');
    $s = $t->ok($t->post('start', array('subject' => '12-matematica-a', 'mode' => $sel['mode'], 'items' => $sel['items'], 'meta' => $sel['meta']), $v), 'start');
    ba_eq(count($s['items']), 5);
    ba_eq($s['mode'], 'novas');
    $again = $t->ok($t->post('select', array('subject' => '12-matematica-a', 'fmt' => 'escolha', 'source' => 'novas', 'n' => 20, 'seed' => 3), $v), 'select 2');
    ba_eq($again['enough'], false, 'só restam 15 inéditas de escolha... menos as vistas');
    $o = $t->ok($t->get('options', array('subject' => '12-matematica-a'), $v), 'options');
    ba_eq($o['mine']['seen'], 5);
}, array('http' => true));

ba_test('10 · options sem disciplina: lista das disciplinas do catálogo, sem itens nem chaves', function ($t) {
    ba_es_setup($t);
    $v = $t->visitor();
    $o = $t->ok($t->get('options', array(), $v), 'options sem disciplina');
    ba_assert(count($o['subjects']) >= 2, 'várias disciplinas');
    foreach ($o['subjects'] as $s) {
        ba_eq(array_keys($s), array('id', 'name', 'grade', 'url'));
    }
    ba_assert(strpos(json_encode($o), '"key"') === false, 'sem chaves');
});

ba_test('10 · ids de tema longos como os reais (156 caracteres) são aceites no select', function ($t) {
    ba_es_setup($t);
    $v = $t->visitor();
    $long = 'historia-da-cultura-e-das-artes.10.modulo-5-a-cultura-do-palacio-homens-novos-espacos-novos-uma.pintura-e-escultura-renascentistas-grandes-artistas-e-maneir';
    // bem formado: passa a validação e só falha por não existir nesta disciplina de teste (422, não 400)
    $t->err($t->post('select', array('subject' => BA_ES_MAT, 'scope' => 'livre', 'topics' => array($long), 'source' => 'novas', 'n' => 5), $v), 422, 'tema_inexistente');
    $t->err($t->post('select', array('subject' => BA_ES_MAT, 'scope' => 'livre', 'topics' => array(str_repeat('a', 201)), 'source' => 'novas', 'n' => 5), $v), 400, 'pedido_invalido');
});
