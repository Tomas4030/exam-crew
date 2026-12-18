<?php
// Testes 1, 2 e 5 (também por HTTP) + validações de pedido.

/** Composição de 21 itens: c01, 0001, 0002..0006, 0008, c02..c14. Posição 2 = baFX0001 (escolha simples, chave B). */
function ba_t_items21()
{
    $p = array(array('baFX0101'), array('baFX0001'), array('baFX0002'), array('baFX0003'), array('baFX0004'),
        array('baFX0005'), array('baFX0006'), array('baFX0008'));
    for ($i = 2; $i <= 14; $i++) {
        $p[] = array(sprintf('baFX01%02d', $i));
    }
    return $p;
}

ba_test('1 · antes da entrega nenhuma resposta contém key, solutionHtml, criterionHtml nem veredicto', function ($t) {
    $v = $t->visitor();
    $s = $t->start($v, ba_t_items21());
    $all = array('start' => $s);
    ba_eq(count($s['items']), 21, 'itens');
    $att = $s['attempt'];
    $r = $t->ok($t->save($v, $att, 2, array('kind' => 'choice', 'sel' => array('B')), 1), 'save');
    $all['save'] = $r;
    $all['save2'] = $t->ok($t->save($v, $att, 8, array('kind' => 'text', 'text' => 'Um texto do aluno.'), 2, true), 'save texto');
    $all['save3'] = $t->ok($t->save($v, $att, 4, array('kind' => 'parts', 'sel' => array('2.1' => array('B'))), 3), 'save parts');
    $all['state'] = $t->ok($t->get('state', array('attempt' => $att), $v), 'state GET');
    $all['state2'] = $t->ok($t->post('state', array('attempt' => $att), $v), 'state POST');
    foreach ($all as $name => $resp) {
        $leaks = ba_find_leaks($resp);
        ba_assert(!$leaks, "fuga em $name: " . implode(', ', $leaks));
        $txt = json_encode($resp);
        foreach (array('"key"', 'solutionHtml', 'criterionHtml', '"verdict"', 'SOLUCAO', 'CRITERIO') as $bad) {
            ba_assert(strpos($txt, $bad) === false, "$name contém $bad");
        }
    }
    // revisão, entrega e autoavaliação antes da entrega são recusadas
    $t->err($t->post('review', array('attempt' => $att), $v), 409, 'nao_entregue', 'review antes');
    $t->err($t->post('selfassess', array('attempt' => $att, 'pos' => 8, 'score' => 3), $v), 409, 'nao_entregue', 'selfassess antes');
    // o histórico em curso também não tem veredicto
    $h = $t->ok($t->get('history', array(), $v), 'history');
    ba_assert(!ba_find_leaks($h), 'fuga no histórico');
    // o item excluído e o inexistente são recusados (sem substituição)
    $t->err($t->post('start', array('subject' => '12-matematica-a', 'mode' => 'treino', 'items' => array(array('id' => 'baFX0007', 'v' => 1))), $v), 422, 'item_excluido');
    $t->err($t->post('start', array('subject' => '12-matematica-a', 'mode' => 'treino', 'items' => array(array('id' => 'baFX9999', 'v' => 1))), $v), 422, 'item_inexistente');
    $t->err($t->post('start', array('subject' => '12-matematica-a', 'mode' => 'treino', 'items' => array(array('id' => 'baFX0001', 'v' => 1), array('id' => 'baFX0001', 'v' => 1))), $v), 400, 'item_repetido');
}, array('http' => true));

ba_test('2 · pergunta 21 → 2: última alteração guardada, entrega idempotente, outro separador recusado', function ($t) {
    $v = $t->visitor();
    $s = $t->start($v, ba_t_items21());
    $att = $s['attempt'];
    ba_eq(count($s['items']), 21);
    ba_eq($s['items'][1]['id'], 'baFX0001', 'ordem guardada');
    // responde à 21, volta à 2 e altera; grava fora de ordem uma versão antiga
    $t->ok($t->save($v, $att, 21, array('kind' => 'choice', 'sel' => array('A')), 1), 'p21');
    $t->ok($t->save($v, $att, 2, array('kind' => 'choice', 'sel' => array('C')), 2), 'p2 primeira');
    $r = $t->ok($t->save($v, $att, 2, array('kind' => 'choice', 'sel' => array('B')), 5), 'p2 final');
    ba_eq($r['seq'], 5);
    $old = $t->ok($t->save($v, $att, 2, array('kind' => 'choice', 'sel' => array('D')), 4), 'p2 atrasada');
    ba_assert($old['ignored'] === true && $old['seq'] === 5, 'gravação fora de ordem devia ser ignorada');
    $st = $t->ok($t->get('state', array('attempt' => $att), $v));
    foreach ($st['answers'] as $a) {
        if ($a['pos'] === 2) {
            ba_eq($a['answer']['sel'], array('B'), 'estado da posição 2');
        }
    }
    // entrega logo
    $d1 = $t->ok($t->deliver($v, $att, 'chave-A-000001'), 'deliver 1');
    $d2 = $t->ok($t->deliver($v, $att, 'chave-A-000001'), 'deliver repetida (mesma chave)');
    $d3 = $t->ok($t->deliver($v, $att, 'chave-B-000002'), 'deliver repetida (outra chave)');
    // ownDelivery:false diz ao cliente que a entrega não foi feita com a chave que enviou (outro separador); nunca revela a chave.
    // Com outra chave o cliente avisa e não apaga o texto que não chegou a enviar. Com a mesma chave a resposta não muda.
    ba_assert(!isset($d1['ownDelivery']) && !isset($d2['ownDelivery']), 'entrega própria e a sua repetição: resposta de sempre');
    ba_assert(isset($d3['ownDelivery']) && $d3['ownDelivery'] === false, 'outra chave: ownDelivery false');
    ba_assert(!isset($d3['deliveredBy']), 'outro separador não é «fim do tempo»');
    ba_assert(strpos(json_encode($d3), 'chave-A') === false, 'a chave da entrega nunca é devolvida');
    unset($d3['ownDelivery']);
    ba_eq($d2, $d1, 'mesma chave');
    ba_eq($d3, $d1, 'outra chave');
    ba_eq($d1['counts']['correct'], 2, 'só a 2 e a 21 respondidas, ambas certas');
    ba_eq($d1['counts']['blank'], 19, 'em branco (inclui a escrita não respondida)');
    ba_eq($d1['counts']['pending'] + $d1['counts']['paper'], 0, 'nada por avaliar');
    ba_eq($d1['counts']['wrong'], 0, 'nenhuma errada');
    // «outro separador» grava depois da entrega: 409 e nada muda
    $late = $t->save($v, $att, 2, array('kind' => 'choice', 'sel' => array('D')), 99);
    $t->err($late, 409, 'entregue', 'save tardio');
    $t->err($t->save($v, $att, 5, array('kind' => 'tf', 'map' => array('A' => 'V')), 100), 409, 'entregue', 'save tardio 2');
    $rv = $t->ok($t->post('review', array('attempt' => $att), $v), 'review');
    ba_eq($rv['items'][1]['answer']['sel'], array('B'), 'resposta da 2 inalterada');
    ba_eq($rv['items'][1]['verdict'], 'correct');
    ba_eq($rv['items'][20]['verdict'], 'correct');
    $d1x = $d1;
    unset($d1x['ok']);
    ba_eq($rv['result'], $d1x, 'resultado da revisão = resultado da entrega');
    ba_eq(count($rv['items']), 21);
    $d4 = $t->ok($t->deliver($v, $att, 'chave-C-000003'), 'deliver depois do save recusado');
    ba_assert(isset($d4['ownDelivery']) && $d4['ownDelivery'] === false, 'outra chave depois da entrega: ownDelivery false');
    unset($d4['ownDelivery']);
    ba_eq($d4, $d1);
    if ($t->transport === 'inproc') {
        ba_eq($t->count('SELECT COUNT(*) FROM ba_attempts'), 1, 'uma só tentativa');
        ba_eq($t->count('SELECT COUNT(*) FROM ba_attempt_items WHERE attempt_id = ?', array($att)), 21, 'itens não duplicados');
        ba_eq($t->count('SELECT COUNT(*) FROM ba_answers WHERE attempt_id = ?', array($att)), 2, 'respostas não duplicadas');
        ba_eq($t->count("SELECT COUNT(*) FROM ba_attempt_items WHERE attempt_id = ? AND verdict IS NOT NULL", array($att)), 21);
    }
}, array('http' => true));

ba_test('5 · isolamento: o visitante B não vê nem altera a tentativa de A', function ($t) {
    $a = $t->visitor();
    $b = $t->visitor();
    ba_assert($a !== $b && strlen($a) === 64, 'tokens');
    $s = $t->start($a, array(array('baFX0001'), array('baFX0008')));
    $att = $s['attempt'];
    $t->ok($t->save($a, $att, 1, array('kind' => 'choice', 'sel' => array('B')), 1));
    $nope = 'tentativa_inexistente';
    $t->err($t->get('state', array('attempt' => $att), $b), 404, $nope, 'state');
    $t->err($t->save($b, $att, 1, array('kind' => 'choice', 'sel' => array('A')), 9), 404, $nope, 'save');
    $t->err($t->deliver($b, $att), 404, $nope, 'deliver');
    $t->err($t->post('review', array('attempt' => $att), $b), 404, $nope, 'review');
    $t->err($t->post('selfassess', array('attempt' => $att, 'pos' => 2, 'score' => 1), $b), 404, $nope, 'selfassess');
    // a resposta para uma tentativa inexistente é igual (sem fuga de existência)
    $x = $t->get('state', array('attempt' => str_repeat('0', 32)), $b);
    $y = $t->get('state', array('attempt' => $att), $b);
    ba_eq($x[1], $y[1], 'mesma resposta');
    $h = $t->ok($t->get('history', array(), $b));
    ba_eq($h['attempts'], array(), 'histórico de B vazio');
    $ha = $t->ok($t->get('history', array(), $a));
    ba_eq(count($ha['attempts']), 1);
    // sem token ou com token inválido
    $t->err($t->get('state', array('attempt' => $att), null), 401, 'visitante_em_falta');
    $t->err($t->get('state', array('attempt' => $att), str_repeat('a', 64)), 401, 'visitante_invalido');
    $t->err($t->get('state', array('attempt' => $att), 'lixo'), 401, 'visitante_invalido');
    // A continua a poder entregar e a entrega não foi afetada por B
    $d = $t->ok($t->deliver($a, $att));
    ba_eq($d['counts']['correct'], 1);
}, array('http' => true));

ba_test('pedidos: cabeçalhos, tipo, tamanho e métodos', function ($t) {
    $v = $t->visitor();
    $r = $t->call('POST', 'start', '{}', $v, array(), array('x-requested-with' => 'outro'));
    $t->err($r, 400, 'cabecalho_em_falta');
    $r = $t->call('POST', 'start', '{}', $v, array(), array('content-type' => 'text/plain'));
    $t->err($r, 415, 'tipo_invalido');
    $r = $t->call('POST', 'start', '{nao json', $v);
    $t->err($r, 400, 'json_invalido');
    $r = $t->call('POST', 'start', json_encode(array('x' => str_repeat('a', 70000))), $v);
    $t->err($r, 413, 'corpo_demasiado_grande');
    $t->err($t->call('GET', 'start', null, $v), 405, 'metodo_invalido');
    $t->err($t->call('GET', 'save', null, $v), 405, 'metodo_invalido');
    $t->err($t->call('POST', 'nada', '{}', $v), 404, 'acao_desconhecida');
    $t->err($t->call('POST', 'start', json_encode(array('subject' => 'nao-existe', 'mode' => 'treino', 'items' => array(array('id' => 'a', 'v' => 1)))), $v), 404, 'disciplina_inexistente');
    $t->err($t->call('POST', 'start', json_encode(array('subject' => '12-matematica-a', 'mode' => 'xpto', 'items' => array(array('id' => 'a', 'v' => 1)))), $v), 400, 'pedido_invalido');
    $r = $t->post('state', array('attempt' => 'x'), $v);
    ba_assert(isset($r[1]['message']) && strpos(json_encode($r[1]), 'Stack') === false, 'erro sem stack trace');
});

ba_test('cabeçalhos de resposta: no-store e noindex (HTTP)', function ($t) {
    $r = $t->call('POST', 'visitor', '{}');
    ba_assert(isset($r[2]['cache-control']) || $t->transport === 'inproc', 'cache-control');
    if ($t->transport === 'http') {
        ba_eq($r[2]['cache-control'], 'no-store');
        ba_assert(stripos($r[2]['x-robots-tag'], 'noindex') !== false, 'x-robots-tag');
        ba_assert(stripos($r[2]['content-type'], 'application/json') === 0, 'content-type');
    }
}, array('http' => true));
ba_test('HTTP: _dados e _app não são servidos; _dados foi criada pela API', function ($t) {
    if ($t->transport !== 'http') {
        return;
    }
    $t->visitor();
    foreach (array('/_dados/bomaluno.sqlite', '/_dados/.htaccess', '/_app/bomaluno/lib/config.php', '/_app/bomaluno/catalogo.json') as $p) {
        @file_get_contents($t->base . $p);
        ba_assert(isset($http_response_header[0]) && strpos($http_response_header[0], '403') !== false, "$p devia dar 403");
    }
}, array('http' => true));
