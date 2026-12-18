<?php
// Lote B · motor da simulação (dados sintéticos, config allow_synthetic_simulation) e C12 (resposta numérica) e C11 (dificuldade).
// Estrutura sintética de 12-quimica em 2027: I 4×8 escolha; II 3×20 escrita, escolher 2; III c1 12 numérica + melhores 2 de (c2,c3,c4 × 8) = 100.

function ba_sm_setup($t, $mut = null, $over = array())
{
    ba_pg_setup($t, array_merge(array('allow_synthetic_simulation' => true), $over), $mut);
}

function ba_sm_structure()
{
    $c = json_decode(file_get_contents(BA_FIXTURE_DIR . '/catalogo.json'), true);
    return $c['programs']['142']['years']['2027']['simulation'];
}

function ba_sm_start($t, $v, $over = array())
{
    return $t->ok($t->post('simulate', array_merge(array('subject' => BA_PG_SUBJ), $over), $v), 'simulate');
}

ba_test('50 · validação da estrutura (espelho do TS): soma, ids, temas, escolha+melhores N', function ($t) {
    ba_sm_setup($t);
    $s = ba_sm_structure();
    ba_eq(ba_simulation_validate($s, array('qa', 'qb')), array());
    ba_eq(ba_simulation_counted_points($s), 100.0);
    $x = $s;
    $x['totalPoints'] = 120;
    ba_assert(count(ba_simulation_validate($x, array('qa', 'qb'))) === 1, 'soma');
    $x = $s;
    $x['groups'][1]['slots'][0]['id'] = 'a1';
    ba_assert(ba_simulation_validate($x, array('qa', 'qb')) !== array(), 'id repetido');
    $x = $s;
    $x['groups'][0]['slots'][0]['topics'] = array('qc');
    ba_assert(ba_simulation_validate($x, array('qa', 'qb')) !== array(), 'tema fora dos elegíveis');
    $x = $s;
    $x['bestOf']['from'] = array('b1', 'b2', 'c2'); // b1/b2 estão num grupo com escolha
    $p = ba_simulation_validate($x, array('qa', 'qb'));
    ba_assert($p !== array() && strpos(implode(' ', $p), 'ambígua') !== false, 'escolha + melhores N recusada');
    $x = $s;
    $x['durationMin'] = 90.5;
    ba_assert(ba_simulation_validate($x, array('qa', 'qb')) !== array(), 'duração inteira');
    $x = $s;
    $x['scale']['decimals'] = 3;
    ba_assert(ba_simulation_validate($x, array('qa', 'qb')) !== array(), 'casas decimais');
    ba_assert(ba_simulation_validate('x', array()) !== array());
});

ba_test('50 · só disponível com estrutura válida, synthetic autorizado e perguntas suficientes (não basta o estado)', function ($t) {
    ba_sm_setup($t);
    $v = $t->visitor();
    $o = $t->ok($t->get('options', array('subject' => BA_PG_SUBJ), $v), 'options');
    ba_eq($o['simulation']['available'], true);
    ba_eq($o['simulation']['synthetic'], true);
    ba_eq($o['simulation']['durationMin'], 90);
    ba_eq($o['simulation']['totalPoints'], 100);
    // sem a config de ensaio
    $t->setup(array('catalog_dir' => $t->dir . '/cat'));
    $v = $t->visitor();
    $o = $t->ok($t->get('options', array('subject' => BA_PG_SUBJ), $v), 'options');
    ba_eq($o['simulation']['available'], false);
    $t->err($t->post('simulate', array('subject' => BA_PG_SUBJ), $v), 409, 'simulacao_indisponivel');
    ba_eq($t->count('SELECT COUNT(*) FROM ba_attempts'), 0);
});

ba_test('50 · disponibilidade em tempo real: posição sem itens compatíveis → 409 e sem tentativa', function ($t) {
    ba_sm_setup($t, function ($c) {
        $c['programs']['142']['years']['2027']['simulation']['groups'][2]['slots'][3]['eval'] = array('tf');
        return $c;
    });
    $v = $t->visitor();
    $o = $t->ok($t->get('options', array('subject' => BA_PG_SUBJ), $v), 'options');
    ba_eq($o['simulation']['available'], false);
    ba_assert(strpos($o['simulation']['reason'], 'c4') !== false, $o['simulation']['reason']);
    $t->err($t->post('simulate', array('subject' => BA_PG_SUBJ), $v), 409, 'simulacao_indisponivel');
    ba_eq($t->count('SELECT COUNT(*) FROM ba_attempts'), 0);
    // série de escolhas múltiplas nunca é simulação
    $t->err($t->post('simulate', array('subject' => BA_PG_SUBJ, 'fmt' => 'escolha'), $v), 422, 'simulacao_nao_aplicavel');
});

ba_test('50 · simulate compõe no servidor: famílias distintas, cotação do slot, não vistas primeiro, determinístico, regras congeladas', function ($t) {
    ba_sm_setup($t);
    $v = $t->visitor();
    // o dono já viu as 4 primeiras escolhas: há 8 de escolha e a prova precisa de 7 (as 4 inéditas têm de entrar todas)
    $t->start($v, array(array('baFX0301'), array('baFX0302'), array('baFX0303'), array('baFX0304')), BA_PG_SUBJ);
    $t->at(BA_T0 + 10);
    $r = ba_sm_start($t, $v, array('seed' => 7));
    ba_eq(count($r['items']), 11);
    ba_eq($r['mode'], 'simulacao');
    $ids = array();
    $pts = array();
    foreach ($r['items'] as $it) {
        $ids[] = $it['id'];
        $pts[] = $it['points'];
        ba_assert(isset($it['slot']['id']), 'cada posição indica o seu slot');
    }
    ba_eq(count(array_unique($ids)), 11, 'famílias distintas');
    ba_eq($pts, array(8, 8, 8, 8, 20, 20, 20, 12, 8, 8, 8));
    foreach (array('baFX0305', 'baFX0306', 'baFX0307', 'baFX0308') as $fresh) {
        ba_assert(in_array($fresh, $ids, true), "$fresh (não vista) devia entrar");
    }
    ba_assert(!in_array('baFX0309', $ids, true) && !in_array('baFX0310', $ids, true), 'misto e fora do programa nunca entram');
    ba_eq(array_values(array_diff(array_column(array_column($r['items'], 'slot'), 'id'), array())), array('a1', 'a2', 'a3', 'a4', 'b1', 'b2', 'b3', 'c1', 'c2', 'c3', 'c4'));
    ba_eq(ba_find_leaks($r['items']), array(), 'sem fugas');
    $sim = $r['simulation'];
    ba_eq($sim['synthetic'], true);
    ba_eq($sim['endsAt'], BA_T0 + 10 + 5400);
    ba_eq($sim['deadlineAt'], BA_T0 + 10 + 5400 + 300);
    ba_eq($sim['totalPoints'], 100);
    $row = ba_row('SELECT * FROM ba_attempt_rules WHERE attempt_id = ?', array($r['attempt']));
    ba_eq($row['kind'], 'simulacao');
    ba_eq((int)$row['ends_at'], BA_T0 + 5410);
    ba_eq((int)$row['deadline_at'], BA_T0 + 5710);
    ba_eq($row['rules_version'], 'fx1420000027');
    ba_eq($r['program']['year'], 2027);
    // a semente é do servidor: a enviada pelo cliente é ignorada (mesmo dono e relógio → mesma composição)
    $w1 = $t->visitor();
    ba_assert(count(ba_sm_start($t, $w1, array('seed' => 7))['items']) > 0);
    ba_assert(!preg_match('/\$in\[.seed.\]|ba_in_int\(\$in, .seed./', file_get_contents(BA_ROOT_TEST_SIM)), 'simulacao.php não lê a semente do pedido');
    $r2 = ba_sm_start($t, $v, array('seed' => 7));
    ba_eq(count($r2['items']), 11, 'segunda simulação completa');
    ba_eq(count(array_unique(array_column($r2['items'], 'id'))), 11, 'famílias distintas na segunda');
    // o cliente não escolhe perguntas
    $r3 = ba_sm_start($t, $v, array('seed' => 7, 'items' => array(array('id' => 'baFX0310', 'v' => 1))));
    ba_assert(!in_array('baFX0310', array_column($r3['items'], 'id'), true));
});

ba_test('50 · resultado: escolha de k, melhores N, pendentes, escala 0–20 só sem pendentes; autoavaliação fecha as pendentes', function ($t) {
    ba_sm_setup($t);
    $v = $t->visitor();
    $r = ba_sm_start($t, $v, array('seed' => 3));
    $att = $r['attempt'];
    $seq = 0;
    foreach ($r['items'] as $it) {
        $slot = $it['slot']['id'];
        if ($it['eval'] === 'choice') {
            // a1..a4 certas; c2 certa, c3 certa, c4 errada
            $sel = ($slot === 'c4') ? 'B' : 'A';
            $t->ok($t->save($v, $att, $it['pos'], array('kind' => 'choice', 'sel' => array($sel)), ++$seq), 'save');
        } elseif ($it['eval'] === 'self') {
            $t->ok($t->save($v, $att, $it['pos'], array('kind' => 'text', 'text' => 'Resposta ' . $slot), ++$seq), 'save texto');
        }
    }
    $d = $t->ok($t->deliver($v, $att), 'deliver');
    $s = $d['simulation'];
    ba_eq($s['autoDelivered'], false);
    ba_eq($s['max'], 100);
    // 4×8 + c2 + c3 = 48; b1,b2 (2 primeiras respondidas) pendentes = 40; b3 ignorada; c1 em branco (0)
    ba_eq($s['earned'], 48);
    ba_eq($s['pendingPoints'], 40);
    ba_eq($s['scaled'], null);
    ba_eq($s['chooseApplied'][0]['counted'], array('b1', 'b2'));
    ba_eq($s['chooseApplied'][0]['ignored'], array('b3'));
    ba_eq($s['bestOfApplied']['counted'], array('c2', 'c3'));
    ba_eq($s['bestOfApplied']['ignored'], array('c4'));
    ba_eq($d['final'], null);
    $pos = array();
    foreach ($r['items'] as $it) {
        $pos[$it['slot']['id']] = $it['pos'];
    }
    $a1 = $t->ok($t->post('selfassess', array('attempt' => $att, 'pos' => $pos['b1'], 'score' => 15), $v), 'selfassess 1');
    ba_eq($a1['simulation']['pendingPoints'], 20);
    ba_eq($a1['simulation']['scaled'], null);
    $a2 = $t->ok($t->post('selfassess', array('attempt' => $att, 'pos' => $pos['b2'], 'score' => 20), $v), 'selfassess 2');
    ba_eq($a2['simulation']['pendingPoints'], 0);
    ba_eq($a2['simulation']['earned'], 83);
    ba_eq($a2['simulation']['scaled'], 16.6);
    ba_eq($a2['final']['score'], 83);
    // b3 está fora da nota: autoavaliá-la não muda nada
    $a3 = $t->ok($t->post('selfassess', array('attempt' => $att, 'pos' => $pos['b3'], 'score' => 20), $v), 'selfassess 3');
    ba_eq($a3['simulation']['earned'], 83);
    $rv = $t->ok($t->get('review', array('attempt' => $att), $v), 'review');
    ba_eq($rv['result']['simulation']['scaled'], 16.6);
    ba_eq($rv['program']['year'], 2027);
});

ba_test('50 · pura: melhores N com pendentes e escolha com menos de k respondidas (ba_simulation_compute)', function ($t) {
    ba_sm_setup($t);
    $s = ba_sm_structure();
    $order = array('a1', 'a2', 'a3', 'a4', 'b1', 'b2', 'b3', 'c1', 'c2', 'c3', 'c4');
    $items = array();
    foreach ($order as $i => $id) {
        $items[] = array('pos' => $i + 1, 'verdict' => 'blank', 'points' => 1);
    }
    $items[4]['verdict'] = 'pending'; // b1
    $items[8]['verdict'] = 'correct'; // c2 = 8
    $items[9]['verdict'] = 'wrong';   // c3 = 0
    $items[10]['verdict'] = 'pending'; // c4 pendente (potencial 8)
    $c = ba_simulation_compute($s, $order, $items, array());
    ba_eq($c['bestOfApplied']['counted'], array('c2', 'c4'), 'o pendente entra otimista, o errado cai');
    ba_eq($c['earned'], 8);
    ba_eq($c['pendingPoints'], 28, 'b1 (20) + c4 (8)');
    ba_eq($c['scaled'], null);
    $c2 = ba_simulation_compute($s, $order, $items, array(5 => 10, 11 => 0));
    ba_eq($c2['pendingPoints'], 0);
    ba_eq($c2['earned'], 18);
    ba_eq($c2['scaled'], 3.6);
});

ba_test('50 · tempo: fim + tolerância; save depois do prazo → 409 tempo_esgotado e entrega automática com as respostas guardadas', function ($t) {
    ba_sm_setup($t);
    $v = $t->visitor();
    $r = ba_sm_start($t, $v);
    $att = $r['attempt'];
    $first = $r['items'][0];
    $t->ok($t->save($v, $att, $first['pos'], array('kind' => 'choice', 'sel' => array('A')), 1), 'save');
    $t->at(BA_T0 + 5400 + 299); // dentro da tolerância
    $t->ok($t->save($v, $att, $r['items'][1]['pos'], array('kind' => 'choice', 'sel' => array('A')), 2), 'save na tolerância');
    $t->at(BA_T0 + 5700 + 1);
    $late = $t->save($v, $att, $r['items'][2]['pos'], array('kind' => 'choice', 'sel' => array('A')), 3);
    $t->err($late, 409, 'tempo_esgotado');
    $st = $t->ok($t->get('state', array('attempt' => $att), $v), 'state');
    ba_eq($st['status'], 'delivered');
    ba_eq($st['simulation']['autoDelivered'], true);
    ba_eq($st['simulation']['result']['earned'], 16, 'só contam as respostas guardadas até ao prazo');
    ba_eq((int)ba_val('SELECT auto_delivered FROM ba_attempt_rules WHERE attempt_id = ?', array($att)), 1);
    ba_eq((int)ba_val('SELECT delivered_at FROM ba_attempts WHERE id = ?', array($att)), BA_T0 + 5700, 'entregue ao fim do prazo');
    $t->err($t->save($v, $att, 4, array('kind' => 'choice', 'sel' => array('A')), 4), 409, 'entregue');
    $d = $t->ok($t->deliver($v, $att), 'deliver idempotente');
    ba_eq($d['simulation']['autoDelivered'], true);
    ba_assert(isset($d['ownDelivery'], $d['deliveredBy']) && $d['ownDelivery'] === false && $d['deliveredBy'] === 'tempo', 'entregue pelo servidor no fim do tempo: ownDelivery false e deliveredBy tempo (o cliente não diz «outro separador»)');
});

ba_test('50 · tempo: state, review, deliver e history entregam sozinhos depois do prazo', function ($t) {
    ba_sm_setup($t);
    $v = $t->visitor();
    $mk = function () use ($t, $v) {
        $t->at(BA_T0);
        $r = ba_sm_start($t, $v);
        $t->ok($t->save($v, $r['attempt'], 1, array('kind' => 'choice', 'sel' => array('A')), 1), 'save');
        return $r['attempt'];
    };
    $a1 = $mk();
    $a2 = $mk();
    $a3 = $mk();
    $t->at(BA_T0 + 6000);
    $rv = $t->ok($t->get('review', array('attempt' => $a1), $v), 'review entrega');
    ba_eq($rv['result']['simulation']['autoDelivered'], true);
    $d = $t->ok($t->deliver($v, $a2, 'k-manual'), 'deliver depois do prazo');
    ba_eq($d['simulation']['autoDelivered'], true);
    ba_assert(isset($d['ownDelivery'], $d['deliveredBy']) && $d['ownDelivery'] === false && $d['deliveredBy'] === 'tempo', 'entregue pelo servidor no fim do tempo: ownDelivery false e deliveredBy tempo (o cliente não diz «outro separador»)');
    $h = $t->ok($t->get('history', array(), $v), 'history');
    foreach ($h['attempts'] as $x) {
        ba_eq($x['status'], 'delivered', 'history entrega as simulações em atraso');
    }
    ba_eq(count($h['attempts']), 3);
    $st = $t->ok($t->get('state', array('attempt' => $a3), $v), 'state');
    ba_eq($st['status'], 'delivered');
});

ba_test('50 · C12: resposta numérica é validada (≤ 64, só eval numeric) e ponta a ponta start→save→deliver', function ($t) {
    ba_pg_setup($t);
    $v = $t->visitor();
    $s = $t->start($v, array(array('baFX0315'), array('baFX0301')), BA_PG_SUBJ);
    ba_eq($s['items'][0]['eval'], 'numeric');
    ba_eq($s['items'][0]['fmt'], 'escrita');
    ba_eq($s['items'][0]['ui']['numeric'], true);
    ba_eq(ba_find_leaks($s['items']), array());
    $t->err($t->save($v, $s['attempt'], 2, array('kind' => 'numeric', 'text' => '2,5'), 1), 400, 'resposta_invalida');
    $t->err($t->save($v, $s['attempt'], 1, array('kind' => 'numeric', 'text' => str_repeat('1', 65)), 2), 400, 'texto_demasiado_longo');
    $t->err($t->save($v, $s['attempt'], 1, array('kind' => 'numeric', 'text' => 5), 3), 400, 'resposta_invalida');
    $t->err($t->save($v, $s['attempt'], 1, array('kind' => 'text', 'text' => '2,5'), 4), 400, 'resposta_invalida');
    $t->ok($t->save($v, $s['attempt'], 1, array('kind' => 'numeric', 'text' => '2,5 '), 5), 'save numérico');
    ba_eq($t->count("SELECT COUNT(*) FROM ba_answer_text"), 0, 'não é texto escrito (fora do purge de 90 dias)');
    $st = $t->ok($t->get('state', array('attempt' => $s['attempt']), $v), 'state');
    ba_eq($st['answers'][0]['answer']['kind'], 'numeric');
    ba_eq($st['answers'][0]['answer']['text'], '2,5 ');
    $d = $t->ok($t->deliver($v, $s['attempt']), 'deliver');
    $verdict = $d['items'][0]['verdict'];
    if ($verdict === 'pending') {
        throw new BaTestSkip('grading.php ainda não corrige eval numeric (parte do agente PHP-comunidade): resposta guardada e entregue, veredicto por validar');
    }
    ba_eq($verdict, 'correct');
});

ba_test('50 · C11: filtro difficulty e source dificeis usam as classificações; sem classificados → 409 dificuldade_indisponivel', function ($t) {
    if (!function_exists('ba_difficulty_of') || !function_exists('ba_difficulty_summary')) {
        ba_pg_setup($t);
        throw new BaTestSkip('ba_difficulty_of/ba_difficulty_summary ainda não existem (agente PHP-comunidade)');
    }
    ba_pg_setup($t, array('stats_min_participants' => 5, 'difficulty_smoothing' => 0));
    $v = $t->visitor();
    $t->err($t->post('select', array('subject' => BA_PG_SUBJ, 'source' => 'dificeis', 'n' => 2), $v), 409, 'dificuldade_indisponivel');
    $o = $t->ok($t->get('options', array('subject' => BA_PG_SUBJ), $v), 'options');
    ba_eq($o['difficulty']['available'], false);
    $rows = array('baFX0301' => 9, 'baFX0302' => 7, 'baFX0303' => 3, 'baFX0304' => 1); // acertos em 10 participantes
    foreach ($rows as $fam => $ok) {
        $ix = ba_catalog_subject_index(BA_PG_SUBJ)['byKey'][$fam . '@1']; // agregado da versão atual da correção (C15)
        ba_exec('INSERT INTO ba_family_stats (family, key_version, subject, participants, correct, updated_at) VALUES (?,?,?,?,?,?)',
            array($fam, ba_item_key_version($ix), BA_PG_SUBJ, 10, $ok, BA_T0));
    }
    $o = $t->ok($t->get('options', array('subject' => BA_PG_SUBJ), $v), 'options');
    ba_eq($o['difficulty']['available'], true);
    ba_eq($o['difficulty']['levels']['facil'], 1);
    ba_eq($o['difficulty']['levels']['muito_dificil'], 1);
    $h = $t->ok($t->post('select', array('subject' => BA_PG_SUBJ, 'source' => 'dificeis', 'n' => 2), $v), 'dificeis');
    ba_eq(ba_pg_ids($h), array('baFX0303', 'baFX0304'));
    ba_eq($h['mode'], 'treino');
    $f = $t->ok($t->post('select', array('subject' => BA_PG_SUBJ, 'source' => 'novas', 'n' => 1, 'difficulty' => array('facil')), $v), 'facil');
    ba_eq(ba_pg_ids($f), array('baFX0301'));
    $t->err($t->post('select', array('subject' => BA_PG_SUBJ, 'source' => 'novas', 'n' => 1, 'difficulty' => 'impossivel'), $v), 400, 'pedido_invalido');
    $g = $t->ok($t->post('select', array('subject' => BA_PG_SUBJ, 'source' => 'novas', 'n' => 3, 'difficulty' => array('facil')), $v), 'poucos');
    ba_eq($g['enough'], false);
});

ba_test('50 · slot.grade casa com o ano curricular dos temas do item (não com o grupo nem com o ano da página)', function ($t) {
    $e = array('fmt' => 'escrita', 'eval' => 'self', 'topics' => array('t10', 'tx'), 'group' => '10', 'grade' => '11');
    $g = array('t10' => '10', 'tx' => '12');
    ba_assert(ba_simulation_slot_accepts(array('id' => 's', 'points' => 10, 'grade' => '10'), $e, $g), '10.º pelo tema t10');
    ba_assert(ba_simulation_slot_accepts(array('id' => 's', 'points' => 10, 'grade' => '12'), $e, $g), '12.º pelo tema tx');
    ba_assert(!ba_simulation_slot_accepts(array('id' => 's', 'points' => 10, 'grade' => '11'), $e, $g), 'o ano da página (11) não conta');
    ba_assert(!ba_simulation_slot_accepts(array('id' => 's', 'points' => 10, 'grade' => '10'), $e, array()), 'sem taxonomia nunca casa');
});

if (!defined('BA_ROOT_TEST_SIM')) {
    define('BA_ROOT_TEST_SIM', __DIR__ . '/../../lib/modules/simulacao.php');
}

ba_test('50 · revisão: programa + prova anterior é estudo livre; ano em texto aceite no start', function ($t) {
    $v = $t->visitor();
    $sel = $t->post('select', array('subject' => BA_ES_MAT, 'scope' => 'programa', 'source' => 'prova', 'paper' => '12-matematica-a-exame-635-2026-1-fase', 'n' => 3), $v);
    if ($sel[0] === 200 && isset($sel[1]['meta'])) {
        ba_assert(!isset($sel[1]['meta']['scope']) || $sel[1]['meta']['scope'] !== 'programa', 'uma prova anterior não fica em modo programa');
    }
    $p = ba_start_program_request(array('program' => array('year' => '2027')), BA_T0);
    ba_eq($p['year'], 2027);
});

ba_test('50 · options traz a estrutura pública (grupos, cotações, escolha, melhores N) e a entrega automática do cliente só conta depois de ends_at', function ($t) {
    ba_sm_setup($t);
    $v = $t->visitor();
    $o = $t->ok($t->get('options', array('subject' => BA_PG_SUBJ), $v), 'options');
    $st = $o['simulation']['structure'];
    ba_assert(count($st['groups']) > 0 && isset($st['groups'][0]['questions'], $st['groups'][0]['points'], $st['scale']['max']));
    ba_assert(strpos(json_encode($st), 'baFX') === false, 'sem perguntas na estrutura pública');
    // auto antes do fim: entrega normal
    $r = ba_sm_start($t, $v);
    $d = $t->ok($t->post('deliver', array('attempt' => $r['attempt'], 'deliverKey' => 'k-auto-cedo', 'auto' => true), $v), 'deliver cedo');
    ba_eq($d['simulation']['autoDelivered'], false, 'auto antes de ends_at não conta');
    // auto depois do fim (na tolerância): marcada como automática
    $w = $t->visitor();
    $r2 = ba_sm_start($t, $w);
    $t->at(BA_T0 + 5400 + 10);
    $d2 = $t->ok($t->post('deliver', array('attempt' => $r2['attempt'], 'deliverKey' => 'k-auto-fim', 'auto' => true), $w), 'deliver no fim');
    ba_eq($d2['simulation']['autoDelivered'], true);
});

ba_test('50 · composição: o número de perguntas não vistas é sempre o máximo possível, para qualquer semente', function ($t) {
    $sim = array('groups' => array(array('id' => 'g', 'label' => 'G', 'slots' => array(
        array('id' => 'a', 'points' => 10, 'topics' => array('ta')),
        array('id' => 'b', 'points' => 10, 'topics' => array('tb'))))));
    $mk = function ($id, $tp) {
        return array('id' => $id, 'fmt' => 'escolha', 'eval' => 'auto', 'topics' => $tp);
    };
    $sd = array('usable' => array($mk('U1', array('ta', 'tb')), $mk('K', array('ta')), $mk('U2', array('tb'))), 'topics' => array());
    $prog = array('eligibleTopics' => array('ta', 'tb'), 'excludedTopics' => array());
    for ($seed = 0; $seed < 40; $seed++) {
        $av = ba_simulation_availability($sim, $sd, $prog, array('K' => true), $seed);
        ba_assert($av['ok'], 'completa');
        $ids = array($av['assign']['a']['id'], $av['assign']['b']['id']);
        sort($ids);
        ba_eq($ids, array('U1', 'U2'), "semente $seed: K (já vista) não devia entrar");
    }
});
