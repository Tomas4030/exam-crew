<?php
// Testes 3 (papel/autoavaliação) e 6 (correção por tipo).

function ba_t_all_p1()
{
    return array(array('baFX0001'), array('baFX0002'), array('baFX0003'), array('baFX0004'), array('baFX0005'), array('baFX0006'), array('baFX0008'));
}

function ba_t_answers($mode)
{
    // posições: 1 simples, 2 múltipla, 3 parts, 4 tf, 5 pairs, 6 order, 7 escrita
    if ($mode === 'right') {
        return array(
            1 => array('kind' => 'choice', 'sel' => array('B')),
            2 => array('kind' => 'choice', 'sel' => array('C', 'A')),
            3 => array('kind' => 'parts', 'sel' => array('2.1' => array('B'), '2.2' => array('C'))),
            4 => array('kind' => 'tf', 'map' => array('A' => 'V', 'B' => 'F', 'C' => 'V')),
            5 => array('kind' => 'pairs', 'map' => array('A' => '2', 'B' => '3', 'C' => '1')),
            6 => array('kind' => 'order', 'seq' => array('C', 'A', 'B', 'D')),
            7 => array('kind' => 'text', 'text' => 'Resposta escrita.'),
        );
    }
    if ($mode === 'wrong') {
        return array(
            1 => array('kind' => 'choice', 'sel' => array('A')),
            2 => array('kind' => 'choice', 'sel' => array('A')),               // incompleta
            3 => array('kind' => 'parts', 'sel' => array('2.1' => array('B'), '2.2' => array('D'))), // 1 de 2
            4 => array('kind' => 'tf', 'map' => array('A' => 'V', 'B' => 'V', 'C' => 'V')),
            5 => array('kind' => 'pairs', 'map' => array('A' => '2', 'B' => '1', 'C' => '3')),
            6 => array('kind' => 'order', 'seq' => array('A', 'C', 'B', 'D')),
            7 => array('kind' => 'paper'),
        );
    }
    return array(); // em branco
}

function ba_t_run($t, $v, $mode, $key = 'k-entrega-0001')
{
    $s = $t->start($v, ba_t_all_p1());
    $seq = 0;
    foreach (ba_t_answers($mode) as $pos => $a) {
        $t->ok($t->save($v, $s['attempt'], $pos, $a, ++$seq), "save $pos");
    }
    return array($s['attempt'], $t->ok($t->deliver($v, $s['attempt'], $key), 'deliver'));
}

ba_test('6 · correção: todos os tipos certos', function ($t) {
    $v = $t->visitor();
    list($att, $d) = ba_t_run($t, $v, 'right');
    ba_eq($d['counts'], array('correct' => 6, 'wrong' => 0, 'blank' => 0, 'pending' => 1, 'paper' => 0));
    ba_eq($d['points']['auto_scored'], 46);
    ba_eq($d['points']['auto_max'], 46);
    ba_eq($d['points']['pending_max'], 15);
    ba_assert($d['final'] === null, 'sem nota final quando há pendentes');
    foreach ($d['items'] as $it) {
        ba_assert(in_array($it['verdict'], array('correct', 'pending'), true), 'veredicto ' . json_encode($it));
    }
}, array('http' => false));

ba_test('6 · correção: todos os tipos errados (parts dá «x de y»; escrita em papel nunca é errada)', function ($t) {
    $v = $t->visitor();
    list($att, $d) = ba_t_run($t, $v, 'wrong');
    ba_eq($d['counts'], array('correct' => 0, 'wrong' => 6, 'blank' => 0, 'pending' => 0, 'paper' => 1));
    ba_eq($d['points']['auto_scored'], 0);
    ba_eq($d['points']['auto_max'], 46);
    ba_eq($d['items'][2]['detail'], '1 de 2', 'parts informativo');
    ba_eq($d['items'][2]['verdict'], 'wrong', 'sem pontuação parcial');
    ba_eq($d['items'][6]['verdict'], 'paper');
});

ba_test('6 · correção: todos em branco', function ($t) {
    $v = $t->visitor();
    list($att, $d) = ba_t_run($t, $v, 'blank');
    ba_eq($d['counts'], array('correct' => 0, 'wrong' => 0, 'blank' => 7, 'pending' => 0, 'paper' => 0));
    ba_eq($d['points']['auto_scored'], 0);
    ba_eq($d['points']['unanswered_max'], 15);
    ba_eq($d['final'], array('score' => 0, 'max' => 61), 'sem pendentes há nota final');
});

ba_test('6 · correção: versão v2 usa a chave da v2', function ($t) {
    $v = $t->visitor();
    $s1 = $t->start($v, array(array('baFX0001', 1)));
    $s2 = $t->start($v, array(array('baFX0001', 2)));
    $s3 = $t->start($v, array(array('baFX0001', 2)));
    $t->ok($t->save($v, $s1['attempt'], 1, array('kind' => 'choice', 'sel' => array('B')), 1));
    $t->ok($t->save($v, $s2['attempt'], 1, array('kind' => 'choice', 'sel' => array('B')), 1));
    $t->ok($t->save($v, $s3['attempt'], 1, array('kind' => 'choice', 'sel' => array('C')), 1));
    ba_eq($t->deliver($v, $s1['attempt'])[1]['items'][0]['verdict'], 'correct', 'B certa em v1');
    ba_eq($t->deliver($v, $s2['attempt'])[1]['items'][0]['verdict'], 'wrong', 'B errada em v2');
    ba_eq($t->deliver($v, $s3['attempt'])[1]['items'][0]['verdict'], 'correct', 'C certa em v2');
    $rv = $t->ok($t->post('review', array('attempt' => $s3['attempt']), $v));
    ba_eq($rv['items'][0]['key'], array('answer' => array('C')));
    ba_eq($rv['items'][0]['v'], 2);
    // mesma versão de uma pergunta que não existe em v3
    $t->err($t->post('start', array('subject' => '12-matematica-a', 'mode' => 'treino', 'items' => array(array('id' => 'baFX0001', 'v' => 3))), $v), 422, 'item_inexistente');
});

ba_test('6 · validação do formato de resposta por tipo', function ($t) {
    $v = $t->visitor();
    $s = $t->start($v, ba_t_all_p1());
    $a = $s['attempt'];
    $t->err($t->save($v, $a, 1, array('kind' => 'choice', 'sel' => array('A', 'B')), 1), 400, 'resposta_invalida', 'escolha simples com 2 letras');
    $t->err($t->save($v, $a, 1, array('kind' => 'tf', 'map' => array('A' => 'V')), 2), 400, 'resposta_invalida', 'tipo errado');
    $t->err($t->save($v, $a, 3, array('kind' => 'choice', 'sel' => array('A')), 3), 400, 'resposta_invalida', 'parts exige kind parts');
    $t->err($t->save($v, $a, 4, array('kind' => 'tf', 'map' => array('A' => 'X')), 4), 400, 'resposta_invalida', 'tf só V/F');
    $t->err($t->save($v, $a, 6, array('kind' => 'order', 'seq' => array('A', 'A')), 5), 400, 'resposta_invalida', 'ordem sem repetições');
    $t->err($t->save($v, $a, 1, array('kind' => 'paper'), 6), 400, 'resposta_invalida', 'papel só em escrita');
    $t->err($t->save($v, $a, 99, array('kind' => 'blank'), 7), 404, 'posicao_invalida');
    $t->err($t->save($v, $a, 7, array('kind' => 'text', 'text' => str_repeat('a', 20001)), 8), 400, 'texto_demasiado_longo');
    $t->ok($t->save($v, $a, 7, array('kind' => 'text', 'text' => str_repeat('ã', 20000)), 9), '20000 caracteres (não bytes)');
    $t->ok($t->save($v, $a, 7, array('kind' => 'blank'), 10), 'apagar a resposta');
    ba_eq(count($t->ok($t->get('state', array('attempt' => $a), $v))['answers']), 1);
    // gravar só a marca «rever» não perde a resposta
    $t->ok($t->save($v, $a, 1, array('kind' => 'choice', 'sel' => array('B')), 11));
    $t->ok($t->post('save', array('attempt' => $a, 'pos' => 1, 'flagged' => true, 'seq' => 12), $v));
    $st = $t->ok($t->get('state', array('attempt' => $a), $v));
    foreach ($st['answers'] as $x) {
        if ($x['pos'] === 1) {
            ba_eq($x['answer']['sel'], array('B'));
            ba_assert($x['flagged'] === true, 'flagged');
        }
    }
});

ba_test('3 · Português em papel: pendente/papel, nunca errada; autoavaliação não altera a resposta', function ($t) {
    $v = $t->visitor();
    $s = $t->start($v, array(array('baFX0201'), array('baFX0202')), '12-portugues');
    $att = $s['attempt'];
    ba_eq($s['items'][0]['ui'], array('lines' => 30, 'paper' => true));
    $t->ok($t->save($v, $att, 1, array('kind' => 'paper'), 1));
    $d = $t->ok($t->deliver($v, $att));
    ba_eq($d['items'][0]['verdict'], 'paper');
    ba_eq($d['counts']['wrong'], 0, 'o papel não é errado');
    ba_eq($d['counts']['paper'], 1);
    ba_eq($d['counts']['blank'], 1, 'a escolha em branco');
    ba_eq($d['points']['pending_max'], 40);
    ba_assert($d['final'] === null, 'sem nota final');
    // autoavaliação
    $answerBefore = $t->ok($t->post('review', array('attempt' => $att), $v))['items'][0]['answer'];
    ba_eq($answerBefore, array('kind' => 'paper'));
    $sa = $t->ok($t->post('selfassess', array('attempt' => $att, 'pos' => 1, 'score' => 28, 'cant' => false), $v));
    ba_eq($sa['score'], 28);
    $rv = $t->ok($t->post('review', array('attempt' => $att), $v));
    ba_eq($rv['items'][0]['answer'], array('kind' => 'paper'), 'resposta entregue inalterada');
    ba_eq($rv['items'][0]['verdict'], 'paper', 'veredicto inalterado');
    ba_eq($rv['items'][0]['selfassess']['score'], 28);
    ba_eq($rv['selfEstimate'], 28, 'estimativa separada');
    $dx = $d;
    unset($dx['ok']);
    ba_eq($rv['result'], $dx, 'resultado automático inalterado');
    // «Não consigo avaliar» mantém pendente; repetir conta a última
    $sc = $t->ok($t->post('selfassess', array('attempt' => $att, 'pos' => 1, 'cant' => true), $v));
    ba_assert($sc['cant'] === true && $sc['score'] === null && $sc['assessed'] === false, 'cant');
    $rv = $t->ok($t->post('review', array('attempt' => $att), $v));
    ba_eq($rv['items'][0]['selfassess']['cant'], true);
    ba_eq($rv['items'][0]['verdict'], 'paper');
    ba_eq($rv['selfEstimate'], 0);
    ba_assert($rv['result']['final'] === null, 'continua sem nota final');
    $t->ok($t->post('selfassess', array('attempt' => $att, 'pos' => 1, 'score' => 31), $v));
    $t->ok($t->post('selfassess', array('attempt' => $att, 'pos' => 1, 'score' => 35), $v));
    ba_eq($t->ok($t->post('review', array('attempt' => $att), $v))['selfEstimate'], 35, 'última conta');
    // limites e tipos
    $t->err($t->post('selfassess', array('attempt' => $att, 'pos' => 1, 'score' => 41), $v), 400, 'pontuacao_invalida');
    $t->err($t->post('selfassess', array('attempt' => $att, 'pos' => 2, 'score' => 1), $v), 422, 'nao_autoavaliavel');
    // nada mudou nas tabelas da resposta
    if ($t->transport === 'inproc') {
        ba_eq($t->count("SELECT COUNT(*) FROM ba_answers WHERE attempt_id = ? AND kind = 'paper'", array($att)), 1);
        ba_eq($t->count('SELECT COUNT(*) FROM ba_answer_text WHERE attempt_id = ?', array($att)), 0);
    }
});

ba_test('3 · texto entregue fica pendente (não errado) e a autoavaliação não o altera', function ($t) {
    $v = $t->visitor();
    $s = $t->start($v, array(array('baFX0201')), '12-portugues');
    $att = $s['attempt'];
    $t->ok($t->save($v, $att, 1, array('kind' => 'text', 'text' => "Primeira linha.\nSegunda linha com acentuação: ção, ã, é."), 1));
    $d = $t->ok($t->deliver($v, $att));
    ba_eq($d['items'][0]['verdict'], 'pending');
    ba_eq($d['counts']['wrong'], 0);
    $t->ok($t->post('selfassess', array('attempt' => $att, 'pos' => 1, 'score' => 20), $v));
    $rv = $t->ok($t->post('review', array('attempt' => $att), $v));
    ba_eq($rv['items'][0]['answer']['text'], "Primeira linha.\nSegunda linha com acentuação: ção, ã, é.");
    ba_eq($rv['items'][0]['verdict'], 'pending');
});
