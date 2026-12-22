<?php
// Disciplina que passa a fazer parte de outra (História → História A): o que o aluno já tinha guardado continua a valer.

/** Muda «12-quimica» para «11-quimica-nova» na cópia do catálogo, como o exportador (moved + movidas.json). */
function ba_mv_move($t)
{
    $d = $t->dir . '/cat';
    $new = array('id' => '11-quimica-nova', 'slug' => 'quimica-nova', 'name' => 'Química Nova', 'grade' => 11);
    $j = json_decode(file_get_contents($d . '/disciplinas/12-quimica.json'), true);
    $papers = array();
    foreach ($j['items'] as $i => $it) {
        $j['items'][$i]['code'] = '042';
        $papers[$it['file']] = 'nova-' . $it['file'];
        $j['items'][$i]['file'] = 'nova-' . $it['file'];
    }
    $j['subject'] = array_merge($j['subject'], $new);
    file_put_contents($d . '/disciplinas/11-quimica-nova.json', json_encode($j));
    unlink($d . '/disciplinas/12-quimica.json');
    foreach ($papers as $a => $b) {
        rename($d . '/provas/' . $a . '.json', $d . '/provas/' . $b . '.json');
    }
    file_put_contents($d . '/movidas.json', json_encode($papers + array('12-quimica-2006-1-fase' => '11-quimica-nova-2006-1-fase-prova-142')));
    $c = json_decode(file_get_contents($d . '/catalogo.json'), true);
    foreach ($c['subjects'] as $i => $s) {
        if ($s['id'] === '12-quimica') {
            $c['subjects'][$i] = array_merge($s, $new, array('indexFile' => 'disciplinas/11-quimica-nova.json'));
        }
    }
    $c['moved'] = array('12-quimica' => '11-quimica-nova');
    $c['movedTo'] = array('12-quimica' => array('11-quimica-nova'));
    file_put_contents($d . '/catalogo.json', json_encode($c));
    ba_catalog_reset();
}

ba_test('90 · disciplina movida: retomar, entregar, rever, histórico, guardadas e retificação', function ($t) {
    ba_rg_setup($t);
    $j = json_decode(file_get_contents($t->dir . '/cat/disciplinas/12-quimica.json'), true);
    $use = array_values(array_filter($j['items'], function ($it) { return $it['eval'] !== 'excluded' && empty($it['excl']); }));
    ba_assert(count($use) > 0, 'fixture sem itens');
    $body = array('subject' => '12-quimica', 'mode' => 'treino', 'items' => array(array('id' => $use[0]['id'], 'v' => $use[0]['v'])));
    $v = $t->visitor();
    $open = $t->ok($t->post('start', $body, $v), 'start 1')['attempt'];
    $done = $t->ok($t->post('start', $body, $v), 'start 2')['attempt'];
    $t->ok($t->deliver($v, $done), 'entrega antes');
    ba_mv_move($t);

    $st = $t->ok($t->get('state', array('attempt' => $open), $v), 'retomar');
    ba_eq($st['subject'], '11-quimica-nova');
    ba_eq(count($st['items']), 1);
    $t->ok($t->deliver($v, $open), 'entregar');
    $t->ok($t->post('review', array('attempt' => $open), $v), 'rever a nova');
    $t->ok($t->post('review', array('attempt' => $done), $v), 'rever a antiga');
    foreach ($t->ok($t->get('history', array(), $v), 'histórico')['attempts'] as $a) {
        ba_eq($a['subject'], '11-quimica-nova');
    }
    // o progresso feito antes conta na disciplina atual, pedida pelo id novo ou pelo antigo
    $new = $t->ok($t->get('options', array('subject' => '11-quimica-nova'), $v), 'options');
    ba_eq($new['mine']['seen'], 1, 'vistas');
    ba_eq($new['moved'], null);
    ba_assert(strpos($new['papers'][0]['label'], ' 042 ') !== false, 'a prova mostra o seu próprio número: ' . $new['papers'][0]['label']);
    $old = $t->ok($t->get('options', array('subject' => '12-quimica'), $v), 'options com o id antigo');
    ba_eq($old['subject']['id'], '11-quimica-nova');
    ba_eq($old['moved']['to'], '11-quimica-nova');
    ba_eq($old['moved']['papers']['2006-1-fase'], array('to' => '11-quimica-nova', 'file' => '11-quimica-nova-2006-1-fase-prova-142'));
    $t->ok($t->get('progress', array('subject' => '12-quimica'), $v), 'progresso');
    // começar de novo com o id antigo grava já a atual; nada do que estava guardado foi reescrito
    $n = $t->ok($t->post('start', $body, $v), 'start com o id antigo')['attempt'];
    ba_eq(ba_val('SELECT subject FROM ba_attempts WHERE id = ?', array($n)), '11-quimica-nova');
    ba_eq(ba_val('SELECT subject FROM ba_attempts WHERE id = ?', array($done)), '12-quimica');
    $r = ba_regrade_run(true);
    ba_eq($r['missing'], 0, 'retificação sem posições perdidas');
    $t->err($t->get('options', array('subject' => '12-nao-existe'), $v), 404, 'disciplina_inexistente');
});

ba_test('90 · disciplina que se divide: cada pergunta conta, e fica guardada, na disciplina onde está hoje', function ($t) {
    ba_rg_setup($t);
    $d = $t->dir . '/cat';
    $file = $d . '/disciplinas/12-matematica-a.json';
    $j = json_decode(file_get_contents($file), true);
    $by = array();
    foreach ($j['items'] as $it) {
        if ($it['eval'] !== 'excluded' && empty($it['excl'])) {
            $by[$it['file']][] = $it;
        }
    }
    $names = array_keys($by);
    ba_assert(count($names) > 1, 'a fixture precisa de duas provas');
    $gone = $by[$names[0]][0]; // a prova que muda para Química; a disciplina continua a existir sem ela
    $stay = null;
    foreach ($by[$names[1]] as $it) {
        if ($it['id'] !== $gone['id']) {
            $stay = $it;
            break;
        }
    }
    $v = $t->visitor();
    foreach (array($gone, $stay) as $k => $it) {
        $a = $t->start($v, array(array($it['id'], (int)$it['v'])))['attempt'];
        $t->ok($t->deliver($v, $a), 'entrega');
        $t->ok($t->post('saved', array('itemId' => $it['id'], 'saved' => true, 'subject' => '12-matematica-a'), $v), 'guardar');
    }
    $q = json_decode(file_get_contents($d . '/disciplinas/12-quimica.json'), true);
    $keep = array();
    foreach ($j['items'] as $it) {
        if ($it['id'] === $gone['id'] || $it['file'] === $names[0]) {
            $q['items'][] = $it;
        } else {
            $keep[] = $it;
        }
    }
    $j['items'] = $keep;
    file_put_contents($file, json_encode($j));
    file_put_contents($d . '/disciplinas/12-quimica.json', json_encode($q));
    $c = json_decode(file_get_contents($d . '/catalogo.json'), true);
    $c['movedTo'] = array('12-matematica-a' => array('12-quimica'));
    file_put_contents($d . '/catalogo.json', json_encode($c));
    file_put_contents($d . '/movidas.json', json_encode(array('12-matematica-a-2006-1-fase' => '12-quimica-2006-1-fase')));
    ba_catalog_reset();
    $m = $t->ok($t->get('options', array('subject' => '12-matematica-a'), $v), 'options da que ficou');
    $n = $t->ok($t->get('options', array('subject' => '12-quimica'), $v), 'options da que recebeu');
    ba_eq($m['mine']['savedIds'], array($stay['id']));
    ba_eq($n['mine']['savedIds'], array($gone['id']));
    ba_eq(array($m['mine']['seen'], $n['mine']['seen']), array(1, 1), 'vistas');
    ba_eq($m['moved'], array('to' => '12-matematica-a', 'papers' => array('2006-1-fase' => array('to' => '12-quimica', 'file' => '12-quimica-2006-1-fase'))));
    ba_eq($n['moved'], null);
    foreach (array('12-matematica-a', '12-quimica') as $s) {
        $t->ok($t->get('progress', array('subject' => $s), $v), 'progresso ' . $s);
    }
    // guardar de novo a partir da disciplina antiga fica na que tem hoje a pergunta
    ba_eq($t->ok($t->post('saved', array('itemId' => $gone['id'], 'saved' => true, 'subject' => '12-matematica-a'), $v), 'guardar')['subject'], '12-quimica');
});

ba_test('90 · preferências: herdam-se só de uma disciplina que deixou de existir', function ($t) {
    ba_rg_setup($t);
    list($c) = ba_tc_user($t);
    ba_eq(ba_tc_post($t, 'profile', array('subject' => '12-quimica', 'archived' => true), $c)[0], 200);
    ba_eq(ba_tc_post($t, 'profile', array('subject' => '12-portugues', 'prefs' => array('goal' => 16)), $c)[0], 200);
    $f = $t->dir . '/cat/catalogo.json';
    $k = json_decode(file_get_contents($f), true);
    $k['movedTo'] = array('12-quimica' => array('12-matematica-a')); // Química continua a existir: só provas suas mudaram
    file_put_contents($f, json_encode($k));
    ba_catalog_reset();
    $by = array_column(ba_tc_post($t, 'profile', array('subject' => '12-matematica-a', 'prefs' => array('year' => 2027)), $c)[1]['subjects'], null, 'subject');
    ba_eq($by['12-matematica-a']['archived'], false, 'não herda o arquivo de Química');
    ba_eq($by['12-quimica']['archived'], true);
}, array('config' => array('cookie_secure' => false)));

ba_test('90 · estatísticas: de outra disciplina só contam alunos com perguntas que são hoje desta', function ($t) {
    ba_rg_setup($t);
    $f = $t->dir . '/cat/catalogo.json';
    $k = json_decode(file_get_contents($f), true);
    $k['movedTo'] = array('12-quimica' => array('12-matematica-a'));
    file_put_contents($f, json_encode($k));
    ba_catalog_reset();
    $q = ba_catalog_subject_index('12-quimica')['byKey'];
    $mine = ba_catalog_subject_index('12-matematica-a')['byKey'];
    $put = function ($fam, $who) {
        for ($i = 0; $i < 60; $i++) {
            ba_exec("INSERT INTO ba_first_answers (owner_id, family, subject, key_version, correct, attempt_id, pos, at, qualified, reason) VALUES (?, ?, '12-quimica', 'r', 1, 'x', 1, 1, 1, NULL)", array($who . $i, $fam));
        }
    };
    $put(reset($q)['id'], 'fora');
    ba_eq(isset($t->ok($t->get('stats', array('subject' => '12-matematica-a')), 'stats')['area']), false, '60 alunos só de Química');
    $put(reset($mine)['id'], 'dentro');
    ba_eq($t->ok($t->get('stats', array('subject' => '12-matematica-a')), 'stats')['area']['participants'], 60, 'só os que responderam a uma pergunta que é hoje desta');
});
