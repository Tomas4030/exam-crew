<?php
// Dificuldade por família (primeira tentativa por aluno), mínimo de participantes, quatro níveis, idempotência e reconstrução.

const BA_TD_SUBJECT = '12-matematica-a';

/** Regista a entrega de um «aluno» (dono) com itens array(array(família, veredicto[, eval])). Sem tabelas de tentativas. */
function ba_td_deliver($owner, $items, $at = null, $attId = null)
{
    $rows = array();
    foreach ($items as $i => $it) {
        $rows[] = array('item_id' => $it[0], 'verdict' => $it[1], 'eval' => isset($it[2]) ? $it[2] : 'choice', 'pos' => $i + 1);
    }
    $att = array('id' => $attId === null ? 'att' . $owner . $at : $attId, 'owner_id' => $owner, 'subject' => BA_TD_SUBJECT,
        'delivered_at' => $at === null ? BA_T0 : $at);
    return ba_stats_record_delivery($att, $rows);
}

function ba_td_fill($family, $n, $right, $prefix = 'o')
{
    for ($i = 0; $i < $n; $i++) {
        ba_td_deliver($prefix . $family . '-' . $i, array(array($family, $i < $right ? 'correct' : 'wrong')), BA_T0 + $i);
    }
}

ba_test('dificuldade · 49 participantes não classificam, 50 sim; o mesmo aluno em duas versões conta uma vez', function ($t) {
    ba_td_fill('fam49', 49, 40);
    ba_eq(ba_difficulty_of(array('fam49')), array(), '49: sem classificação');
    $s = ba_difficulty_summary(array('fam49', 'famX'));
    ba_eq($s['available'], false);
    ba_eq($s['min'], 50);
    ba_eq($s['unclassified'], 2);
    ba_eq($s['levels'], array('facil' => 0, 'intermedia' => 0, 'dificil' => 0, 'muito_dificil' => 0));
    // o 50.º participante
    ba_td_deliver('ofam49-new', array(array('fam49', 'correct')), BA_T0 + 100);
    $d = ba_difficulty_of(array('fam49', 'famX'));
    ba_eq(array_keys($d), array('fam49'));
    ba_eq($d['fam49']['participants'], 50);
    ba_eq($d['fam49']['level'], 'facil', '41/50 = 0,82');
    ba_eq($d['fam49']['rate'], 0.82);
    ba_eq(ba_difficulty_summary(array('fam49', 'famX'))['available'], true);
    // o mesmo aluno em duas versões do mesmo item (mesma família): conta uma vez, a primeira (certa)
    ba_td_deliver('repetente', array(array('fam49', 'wrong')), BA_T0 + 200, 'a-v1'); // não conta: já era participante? não, novo aluno
    $before = ba_difficulty_of(array('fam49'));
    ba_eq($before['fam49']['participants'], 51);
    ba_td_deliver('repetente', array(array('fam49', 'correct')), BA_T0 + 300, 'a-v2'); // 2.ª tentativa (outra versão): ignorada
    ba_eq(ba_difficulty_of(array('fam49')), $before, 'segunda tentativa do mesmo aluno não altera');
    ba_eq((int)ba_val("SELECT correct FROM ba_item_first WHERE owner_id = 'repetente' AND family = 'fam49'"), 0, 'ficou a primeira (errada)');
});

ba_test('dificuldade · autoavaliação, papel, em branco e pendentes nunca contam; correção numérica conta', function ($t) {
    for ($i = 0; $i < 60; $i++) {
        ba_td_deliver('u' . $i, array(
            array('famSelf', 'correct', 'self'), array('famPaper', 'paper', 'self'), array('famBlank', 'blank'), array('famPend', 'pending'),
            array('famExcl', 'wrong', 'excluded'), array('famNum', $i < 45 ? 'correct' : 'wrong', 'numeric'), array('famTf', 'correct', 'tf')), BA_T0 + $i);
    }
    $d = ba_difficulty_of(array('famSelf', 'famPaper', 'famBlank', 'famPend', 'famExcl', 'famNum', 'famTf'));
    ba_eq(array_keys($d), array('famNum', 'famTf'), 'só as corrigidas automaticamente');
    ba_eq($d['famNum']['level'], 'facil', '45/60 = 0,75: fronteira inclusiva');
    ba_eq($d['famNum']['participants'], 60);
    ba_eq((int)ba_val('SELECT COUNT(*) FROM ba_item_stats'), 2);
    ba_eq((int)ba_val("SELECT COUNT(*) FROM ba_item_first WHERE family = 'famSelf'"), 0);
    // um aluno que deixou em branco e depois (noutra tentativa) respondeu: a primeira RESPOSTA conta
    ba_td_deliver('tardio', array(array('famNum', 'blank', 'numeric')), BA_T0 + 500, 'b1');
    ba_td_deliver('tardio', array(array('famNum', 'wrong', 'numeric')), BA_T0 + 600, 'b2');
    ba_eq((int)ba_val("SELECT correct FROM ba_item_first WHERE owner_id = 'tardio' AND family = 'famNum'"), 0);
    ba_eq(ba_difficulty_of(array('famNum'))['famNum']['participants'], 61);
});

ba_test('dificuldade · quatro níveis e fronteiras (omissão 0,75 / 0,50 / 0,25)', function ($t) {
    $cases = array('fF75' => array(100, 75, 'facil'), 'fI74' => array(100, 74, 'intermedia'), 'fI50' => array(100, 50, 'intermedia'),
        'fD49' => array(100, 49, 'dificil'), 'fD25' => array(100, 25, 'dificil'), 'fM24' => array(100, 24, 'muito_dificil'),
        'fM00' => array(50, 0, 'muito_dificil'), 'fF100' => array(50, 50, 'facil'));
    foreach ($cases as $fam => $c) {
        ba_td_fill($fam, $c[0], $c[1]);
    }
    $d = ba_difficulty_of(array_keys($cases));
    foreach ($cases as $fam => $c) {
        ba_eq($d[$fam]['level'], $c[2], $fam);
    }
    $s = ba_difficulty_summary(array_merge(array_keys($cases), array('semDados')));
    ba_eq($s['levels'], array('facil' => 2, 'intermedia' => 2, 'dificil' => 2, 'muito_dificil' => 2));
    ba_eq($s['unclassified'], 1);
    ba_eq($s['available'], true);
});

ba_test('dificuldade · limiares e mínimo configuráveis', function ($t) {
    ba_td_fill('c90', 10, 9);
    ba_td_fill('c60', 10, 6);
    ba_td_fill('c30', 10, 3);
    ba_td_fill('c20', 10, 2);
    $d = ba_difficulty_of(array('c90', 'c60', 'c30', 'c20'));
    ba_eq(array($d['c90']['level'], $d['c60']['level'], $d['c30']['level'], $d['c20']['level']), array('facil', 'intermedia', 'dificil', 'muito_dificil'), 'limiares 0,9/0,6/0,3');
    ba_eq(ba_difficulty_summary(array('c90'))['min'], 10);
}, array('config' => array('stats_min_participants' => 10, 'difficulty_thresholds' => array('facil' => 0.9, 'intermedia' => 0.6, 'dificil' => 0.3))));

ba_test('dificuldade · limiares incoerentes caem nos valores por omissão', function ($t) {
    ba_td_fill('z', 5, 4);
    ba_eq(ba_difficulty_of(array('z'))['z']['level'], 'facil', '0,8 com os limiares por omissão');
}, array('config' => array('stats_min_participants' => 5, 'difficulty_thresholds' => array('facil' => 0.2, 'intermedia' => 0.9, 'dificil' => 0.5))));

ba_test('dificuldade · registo idempotente (duas chamadas para a mesma tentativa) e dentro de transação existente', function ($t) {
    $items = array(array('item_id' => 'idem1', 'verdict' => 'correct', 'eval' => 'choice'), array('item_id' => 'idem2', 'verdict' => 'wrong', 'eval' => 'tf'),
        array('item_id' => 'idem1', 'verdict' => 'wrong', 'eval' => 'choice'));
    $att = array('id' => 'attIdem', 'owner_id' => 'dono1', 'subject' => BA_TD_SUBJECT, 'delivered_at' => BA_T0);
    ba_eq(ba_stats_record_delivery($att, $items), 2, 'primeira chamada: 2 famílias (a repetida dentro da tentativa conta uma vez)');
    $snap = array(ba_rows('SELECT * FROM ba_item_first ORDER BY owner_id, family'), ba_rows('SELECT * FROM ba_item_stats ORDER BY family'));
    ba_eq(ba_stats_record_delivery($att, $items), 0, 'segunda chamada: nada novo');
    ba_eq(array(ba_rows('SELECT * FROM ba_item_first ORDER BY owner_id, family'), ba_rows('SELECT * FROM ba_item_stats ORDER BY family')), $snap);
    ba_eq((int)ba_val("SELECT correct FROM ba_item_first WHERE family = 'idem1'"), 1, 'conta a primeira ocorrência na tentativa');
    // dentro de uma transação aberta pelo chamador (a entrega): não abre outra e o rollback desfaz tudo
    $db = ba_db();
    $db->beginTransaction();
    ba_stats_record_delivery(array('id' => 'a2', 'owner_id' => 'dono2', 'subject' => BA_TD_SUBJECT, 'delivered_at' => BA_T0 + 1), array(array('item_id' => 'idem3', 'verdict' => 'correct', 'eval' => 'choice')));
    ba_assert($db->inTransaction(), 'a transação do chamador mantém-se');
    $db->rollBack();
    ba_eq((int)ba_val("SELECT COUNT(*) FROM ba_item_first WHERE family = 'idem3'"), 0, 'rollback desfaz');
    // sem dono/disciplina: ignora sem falhar
    ba_eq(ba_stats_record_delivery(array('id' => 'x'), $items), 0);
    // sem $items lê ba_attempt_items da tentativa
    ba_exec("INSERT INTO ba_attempts (id, owner_id, subject, mode, meta, status, catalog_version, created_at, last_activity, last_seq, item_count, delivered_at)
             VALUES ('attDb', 'dono3', ?, 'treino', NULL, 'delivered', 'cv', ?, ?, 0, 1, ?)", array(BA_TD_SUBJECT, BA_T0, BA_T0, BA_T0 + 5));
    ba_exec("INSERT INTO ba_attempt_items (attempt_id, pos, item_id, v, rev, file, eval, fmt, shape, points, verdict) VALUES ('attDb', 1, 'idem9', 1, 'r', 'f', 'choice', 'escolha', 'mc', 1, 'wrong')");
    ba_eq(ba_stats_record_delivery(ba_row("SELECT * FROM ba_attempts WHERE id = 'attDb'"), null), 1);
});

/** Cria uma tentativa entregue na base (para o stats-rebuild). */
function ba_td_db_attempt($id, $owner, $at, $items, $status = 'delivered')
{
    ba_exec("INSERT INTO ba_attempts (id, owner_id, subject, mode, meta, status, catalog_version, created_at, last_activity, last_seq, item_count, delivered_at)
             VALUES (?, ?, ?, 'treino', NULL, ?, 'cv', ?, ?, 0, ?, ?)",
        array($id, $owner, BA_TD_SUBJECT, $status, $at - 10, $at - 5, count($items), $status === 'delivered' ? $at : null));
    foreach ($items as $pos => $it) {
        ba_exec("INSERT INTO ba_attempt_items (attempt_id, pos, item_id, v, rev, file, eval, fmt, shape, points, verdict)
                 VALUES (?, ?, ?, 1, 'r', 'f', ?, 'escolha', 'mc', 1, ?)", array($id, $pos + 1, $it[0], isset($it[2]) ? $it[2] : 'choice', $it[1]));
    }
}

ba_test('dificuldade · stats-rebuild dá o mesmo que o registo incremental e respeita delivered_at', function ($t) {
    $verdicts = array('correct', 'wrong');
    $n = 0;
    $att = array();
    // 60 alunos; cada um tem 2 tentativas entregues em tempos baralhados; a 1.ª entregue (por tempo) é que conta
    for ($o = 0; $o < 60; $o++) {
        $t1 = BA_T0 + 1000 + $o * 7;
        $t2 = BA_T0 + 5000 + $o * 3;
        $v1 = $verdicts[$o % 3 === 0 ? 1 : 0];
        $v2 = $verdicts[$o % 2];
        $att[] = array('t' . $o . 'b', 'dono' . $o, $t2, array(array('rebA', $v2), array('rebB', $v1), array('rebS', 'correct', 'self'), array('rebN', 'blank')));
        $att[] = array('t' . $o . 'a', 'dono' . $o, $t1, array(array('rebA', $v1), array('rebB', $v2)));
    }
    $att[] = array('emcurso', 'donoX', BA_T0 + 9, array(array('rebA', 'wrong')), 'in_progress');
    $att[] = array('expirada', 'donoY', BA_T0 + 9, array(array('rebA', 'wrong')), 'expired');
    foreach ($att as $a) {
        ba_td_db_attempt($a[0], $a[1], $a[2], $a[3], isset($a[4]) ? $a[4] : 'delivered');
    }
    // incremental: pela ordem de entrega
    usort($att, function ($x, $y) {
        return $x[2] === $y[2] ? strcmp($x[0], $y[0]) : $x[2] - $y[2];
    });
    foreach ($att as $a) {
        if (!isset($a[4])) {
            ba_stats_record_delivery(ba_row('SELECT * FROM ba_attempts WHERE id = ?', array($a[0])), null);
        }
    }
    $inc = array(ba_rows('SELECT owner_id, family, correct, at FROM ba_item_first ORDER BY owner_id, family'),
        ba_rows('SELECT family, subject, participants, correct, updated_at FROM ba_item_stats ORDER BY family'));
    ba_eq(count($inc[1]), 2, 'rebA e rebB; nem a autoavaliação nem o em branco; nem tentativas por entregar');
    ba_eq((int)$inc[1][0]['participants'], 60);
    // reconstruir do zero
    $r = ba_stats_rebuild();
    ba_eq(array(ba_rows('SELECT owner_id, family, correct, at FROM ba_item_first ORDER BY owner_id, family'),
        ba_rows('SELECT family, subject, participants, correct, updated_at FROM ba_item_stats ORDER BY family')), $inc, 'rebuild = incremental');
    ba_eq($r['attempts'], 120);
    ba_eq($r['families'], 2);
    ba_eq($r['participants'], 120);
    // lixo prévio é apagado pela reconstrução
    ba_exec("INSERT INTO ba_item_first (owner_id, family, correct, at) VALUES ('fantasma', 'rebA', 1, 1)");
    ba_exec("UPDATE ba_item_stats SET participants = 999, correct = 999 WHERE family = 'rebA'");
    ba_stats_rebuild();
    ba_eq(array(ba_rows('SELECT owner_id, family, correct, at FROM ba_item_first ORDER BY owner_id, family'),
        ba_rows('SELECT family, subject, participants, correct, updated_at FROM ba_item_stats ORDER BY family')), $inc, 'rebuild limpa o que lá estava');
    // a ordem por delivered_at decide a «primeira»: dono0 entregou 'a' (t1) antes de 'b' (t2) apesar de 'b' ter sido inserida antes
    $firstA = ba_val("SELECT correct FROM ba_item_first WHERE owner_id = 'dono0' AND family = 'rebA'");
    ba_eq((int)$firstA, 0, 'dono0: a primeira entrega (t1) tinha rebA errada');
});

ba_test('dificuldade · CLI stats-rebuild só imprime totais e não depende do conteúdo', function ($t) {
    ba_td_db_attempt('c1', 'donoC', BA_T0 + 10, array(array('cliA', 'correct'), array('cliB', 'wrong')));
    ba_td_db_attempt('c2', 'donoD', BA_T0 + 20, array(array('cliA', 'wrong')));
    $cli = dirname(__DIR__, 2) . '/lib/cli.php';
    $out = array();
    $code = 0;
    exec(escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg($cli) . ' stats-rebuild 2>&1', $out, $code);
    $txt = implode("\n", $out);
    ba_eq($code, 0, $txt);
    ba_assert(strpos($txt, 'tentativas entregues lidas: 2') !== false, $txt);
    ba_assert(strpos($txt, 'famílias: 2') !== false && strpos($txt, 'participações (primeiras respostas): 3') !== false, $txt);
    ba_assert(strpos($txt, 'cliA') === false && strpos($txt, 'donoC') === false, 'sem conteúdo');
    ba_eq((int)ba_val("SELECT participants FROM ba_item_stats WHERE family = 'cliA'"), 2);
});

ba_test('dificuldade · estatísticas coletivas visíveis só com ≥ 50 e já com o nível; sobrevivem ao apagar das tentativas', function ($t) {
    ba_td_fill('visA', 49, 49);
    $s = $t->ok($t->get('stats', array('subject' => BA_TD_SUBJECT)));
    ba_eq($s['items'], array(), '49: nada');
    ba_td_deliver('o50', array(array('visA', 'wrong')), BA_T0 + 300);
    $s = $t->ok($t->get('stats', array('subject' => BA_TD_SUBJECT)));
    ba_eq(count($s['items']), 1);
    ba_eq($s['items'][0]['id'], 'visA');
    ba_eq($s['items'][0]['participants'], 50);
    ba_eq($s['items'][0]['level'], 'facil', '49/50');
    // a estatística é um agregado: apagar as tentativas (retenção) não a altera
    ba_exec('DELETE FROM ba_attempt_items');
    ba_exec('DELETE FROM ba_attempts');
    ba_eq($t->ok($t->get('stats', array('subject' => BA_TD_SUBJECT)))['items'][0]['participants'], 50);
    // outra disciplina: nada
    ba_eq($t->ok($t->get('stats', array('subject' => '12-portugues')))['items'], array());
});
