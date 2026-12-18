<?php
// Dificuldade por família (primeira tentativa por aluno), mínimo de participantes, quatro níveis, idempotência e reconstrução.
// Desde a ronda 5 (C15) as respostas contam por versão da correção e só se o dono qualificar; aqui as regras de qualificação
// ficam desligadas (um dia, sem mínimo de segundos) para provar o resto; 74_estatisticas.php testa-as. As famílias são as do
// catálogo de testes (a dificuldade só usa a versão atual do catálogo).

const BA_TD_SUBJECT = '12-matematica-a';
const BA_TD_NOQ = 'NOQ';

function ba_td_cfg($extra = array())
{
    return array('config' => array_merge(array('stats_qualify' => array('visitor_distinct_days' => 1, 'min_seconds_per_item' => 0)), $extra));
}

/** Regista a entrega de um «aluno» (dono) com itens array(array(família, veredicto[, eval])). Sem tabelas de tentativas. */
function ba_td_deliver($owner, $items, $at = null, $attId = null)
{
    $rows = array();
    foreach ($items as $i => $it) {
        $rows[] = array('item_id' => $it[0], 'v' => 1, 'verdict' => $it[1], 'eval' => isset($it[2]) ? $it[2] : 'choice', 'pos' => $i + 1);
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
    ba_td_fill('baFX0101', 49, 40);
    ba_eq(ba_difficulty_of(array('baFX0101')), array(), '49: sem classificação');
    $s = ba_difficulty_summary(array('baFX0101', 'baFX0102'));
    ba_eq($s['available'], false);
    ba_eq($s['min'], 50);
    ba_eq($s['unclassified'], 2);
    ba_eq($s['levels'], array('facil' => 0, 'intermedia' => 0, 'dificil' => 0, 'muito_dificil' => 0));
    // o 50.º participante
    ba_td_deliver('ofam49-new', array(array('baFX0101', 'correct')), BA_T0 + 100);
    $d = ba_difficulty_of(array('baFX0101', 'baFX0102'));
    ba_eq(array_keys($d), array('baFX0101'));
    ba_eq($d['baFX0101']['participants'], 50);
    ba_eq($d['baFX0101']['level'], 'facil', '41/50 = 0,82');
    ba_eq($d['baFX0101']['rate'], 0.82);
    ba_eq(ba_difficulty_summary(array('baFX0101', 'baFX0102'))['available'], true);
    // o mesmo aluno em duas versões do mesmo item (mesma família): conta uma vez, a primeira (certa)
    ba_td_deliver('repetente', array(array('baFX0101', 'wrong')), BA_T0 + 200, 'a-v1'); // novo aluno: conta
    $before = ba_difficulty_of(array('baFX0101'));
    ba_eq($before['baFX0101']['participants'], 51);
    ba_td_deliver('repetente', array(array('baFX0101', 'correct')), BA_T0 + 300, 'a-v2'); // 2.ª tentativa (outra versão): ignorada
    ba_eq(ba_difficulty_of(array('baFX0101')), $before, 'segunda tentativa do mesmo aluno não altera');
    ba_eq((int)ba_val("SELECT correct FROM ba_first_answers WHERE owner_id = 'repetente' AND family = 'baFX0101'"), 0, 'ficou a primeira (errada)');
}, ba_td_cfg());

ba_test('dificuldade · autoavaliação, papel, em branco e pendentes nunca contam; correção numérica conta', function ($t) {
    for ($i = 0; $i < 60; $i++) {
        ba_td_deliver('u' . $i, array(
            array('baFX0008', 'correct', 'self'), array('famPaper', 'paper', 'self'), array('famBlank', 'blank'), array('famPend', 'pending'),
            array('famExcl', 'wrong', 'excluded'), array('baFX0103', $i < 45 ? 'correct' : 'wrong', 'numeric'), array('baFX0104', 'wrong', 'tf')), BA_T0 + $i);
    }
    // 0104: 60 respostas erradas (taxa 0), para provar que a correção automática conta; 0103: 45 de 60
    $d = ba_difficulty_of(array('baFX0008', 'famPaper', 'famBlank', 'famPend', 'famExcl', 'baFX0103', 'baFX0104'));
    ba_eq(array_keys($d), array('baFX0103'), 'só as corrigidas automaticamente (0104 é suspeita: 0 de 60)');
    ba_eq($d['baFX0103']['level'], 'intermedia', '45/60 = 0,75 bruto; a média da disciplina (45/120) puxa a taxa suavizada para baixo');
    ba_eq($d['baFX0103']['participants'], 60);
    ba_eq((int)ba_val('SELECT COUNT(*) FROM ba_family_stats'), 2, 'as duas corrigidas automaticamente');
    ba_eq((int)ba_val("SELECT COUNT(*) FROM ba_first_answers WHERE family IN ('baFX0008', 'famPaper', 'famBlank', 'famPend', 'famExcl')"), 0);
    // um aluno que deixou em branco e depois (noutra tentativa) respondeu: a primeira RESPOSTA conta
    ba_td_deliver('tardio', array(array('baFX0103', 'blank', 'numeric')), BA_T0 + 500, 'b1');
    ba_td_deliver('tardio', array(array('baFX0103', 'wrong', 'numeric')), BA_T0 + 600, 'b2');
    ba_eq((int)ba_val("SELECT correct FROM ba_first_answers WHERE owner_id = 'tardio' AND family = 'baFX0103'"), 0);
    ba_eq(ba_difficulty_of(array('baFX0103'))['baFX0103']['participants'], 61);
}, ba_td_cfg());

ba_test('dificuldade · quatro níveis e fronteiras (omissão 0,75 / 0,50 / 0,25)', function ($t) {
    // taxa bruta (sem suavização): a suavização e as suas fronteiras estão em 74_estatisticas.php
    $cases = array('baFX0101' => array(100, 75, 'facil'), 'baFX0102' => array(100, 74, 'intermedia'), 'baFX0103' => array(100, 50, 'intermedia'),
        'baFX0104' => array(100, 49, 'dificil'), 'baFX0105' => array(100, 25, 'dificil'), 'baFX0106' => array(100, 24, 'muito_dificil'),
        'baFX0107' => array(50, 5, 'muito_dificil'), 'baFX0108' => array(50, 48, 'facil'));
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
}, ba_td_cfg(array('difficulty_smoothing' => 0)));

ba_test('dificuldade · limiares e mínimo configuráveis', function ($t) {
    ba_td_fill('baFX0101', 10, 9);
    ba_td_fill('baFX0102', 10, 6);
    ba_td_fill('baFX0103', 10, 3);
    ba_td_fill('baFX0104', 10, 2);
    $d = ba_difficulty_of(array('baFX0101', 'baFX0102', 'baFX0103', 'baFX0104'));
    ba_eq(array($d['baFX0101']['level'], $d['baFX0102']['level'], $d['baFX0103']['level'], $d['baFX0104']['level']), array('facil', 'intermedia', 'dificil', 'muito_dificil'), 'limiares 0,9/0,6/0,3');
    ba_eq(ba_difficulty_summary(array('baFX0101'))['min'], 10);
}, ba_td_cfg(array('stats_min_participants' => 10, 'difficulty_smoothing' => 0, 'difficulty_thresholds' => array('facil' => 0.9, 'intermedia' => 0.6, 'dificil' => 0.3))));

ba_test('dificuldade · limiares incoerentes caem nos valores por omissão', function ($t) {
    ba_td_fill('baFX0101', 5, 4);
    ba_eq(ba_difficulty_of(array('baFX0101'))['baFX0101']['level'], 'facil', '0,8 com os limiares por omissão');
}, ba_td_cfg(array('stats_min_participants' => 5, 'difficulty_smoothing' => 0, 'difficulty_thresholds' => array('facil' => 0.2, 'intermedia' => 0.9, 'dificil' => 0.5))));

ba_test('dificuldade · registo idempotente (duas chamadas para a mesma tentativa) e dentro de transação existente', function ($t) {
    $items = array(array('item_id' => 'baFX0101', 'v' => 1, 'verdict' => 'correct', 'eval' => 'choice'), array('item_id' => 'baFX0102', 'v' => 1, 'verdict' => 'wrong', 'eval' => 'tf'),
        array('item_id' => 'baFX0101', 'v' => 1, 'verdict' => 'wrong', 'eval' => 'choice'));
    $att = array('id' => 'attIdem', 'owner_id' => 'dono1', 'subject' => BA_TD_SUBJECT, 'delivered_at' => BA_T0);
    ba_eq(ba_stats_record_delivery($att, $items), 2, 'primeira chamada: 2 famílias (a repetida dentro da tentativa conta uma vez)');
    $snap = array(ba_rows('SELECT * FROM ba_first_answers ORDER BY owner_id, family'), ba_rows('SELECT * FROM ba_family_stats ORDER BY family'));
    ba_eq(ba_stats_record_delivery($att, $items), 0, 'segunda chamada: nada novo');
    ba_eq(array(ba_rows('SELECT * FROM ba_first_answers ORDER BY owner_id, family'), ba_rows('SELECT * FROM ba_family_stats ORDER BY family')), $snap);
    ba_eq((int)ba_val("SELECT correct FROM ba_first_answers WHERE family = 'baFX0101'"), 1, 'conta a primeira ocorrência na tentativa');
    $ix = ba_catalog_subject_index(BA_TD_SUBJECT)['byKey']['baFX0101@1'];
    ba_eq(ba_val("SELECT key_version FROM ba_first_answers WHERE family = 'baFX0101'"), ba_item_key_version($ix), 'grava a versão da correção do catálogo');
    // dentro de uma transação aberta pelo chamador (a entrega): não abre outra e o rollback desfaz tudo
    $db = ba_db();
    $db->beginTransaction();
    ba_stats_record_delivery(array('id' => 'a2', 'owner_id' => 'dono2', 'subject' => BA_TD_SUBJECT, 'delivered_at' => BA_T0 + 1), array(array('item_id' => 'baFX0103', 'v' => 1, 'verdict' => 'correct', 'eval' => 'choice')));
    ba_assert($db->inTransaction(), 'a transação do chamador mantém-se');
    $db->rollBack();
    ba_eq((int)ba_val("SELECT COUNT(*) FROM ba_first_answers WHERE family = 'baFX0103'"), 0, 'rollback desfaz');
    ba_eq((int)ba_val("SELECT COUNT(*) FROM ba_family_stats WHERE family = 'baFX0103'"), 0, 'rollback desfaz também o agregado');
    // sem dono/disciplina: ignora sem falhar
    ba_eq(ba_stats_record_delivery(array('id' => 'x'), $items), 0);
    // sem $items lê ba_attempt_items da tentativa
    ba_exec("INSERT INTO ba_attempts (id, owner_id, subject, mode, meta, status, catalog_version, created_at, last_activity, last_seq, item_count, delivered_at)
             VALUES ('attDb', 'dono3', ?, 'treino', NULL, 'delivered', 'cv', ?, ?, 0, 1, ?)", array(BA_TD_SUBJECT, BA_T0, BA_T0, BA_T0 + 5));
    ba_exec("INSERT INTO ba_attempt_items (attempt_id, pos, item_id, v, rev, file, eval, fmt, shape, points, verdict) VALUES ('attDb', 1, 'baFX0109', 1, 'r', 'f', 'choice', 'escolha', 'mc', 1, 'wrong')");
    ba_eq(ba_stats_record_delivery(ba_row("SELECT * FROM ba_attempts WHERE id = 'attDb'"), null), 1);
}, ba_td_cfg());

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
    $att = array();
    // 60 alunos; cada um tem 2 tentativas entregues em tempos baralhados; a 1.ª entregue (por tempo) é que conta
    for ($o = 0; $o < 60; $o++) {
        $t1 = BA_T0 + 1000 + $o * 7;
        $t2 = BA_T0 + 5000 + $o * 3;
        $v1 = $verdicts[$o % 3 === 0 ? 1 : 0];
        $v2 = $verdicts[$o % 2];
        $att[] = array('t' . $o . 'b', 'dono' . $o, $t2, array(array('baFX0101', $v2), array('baFX0102', $v1), array('baFX0008', 'correct', 'self'), array('baFX0103', 'blank')));
        $att[] = array('t' . $o . 'a', 'dono' . $o, $t1, array(array('baFX0101', $v1), array('baFX0102', $v2)));
    }
    $att[] = array('emcurso', 'donoX', BA_T0 + 9, array(array('baFX0101', 'wrong')), 'in_progress');
    $att[] = array('expirada', 'donoY', BA_T0 + 9, array(array('baFX0101', 'wrong')), 'expired');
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
    $snap = function () {
        return array(ba_rows('SELECT owner_id, family, subject, key_version, correct, attempt_id, pos, at, qualified, reason FROM ba_first_answers ORDER BY owner_id, family'),
            ba_rows('SELECT family, key_version, subject, participants, correct FROM ba_family_stats ORDER BY family, key_version'),
            ba_rows('SELECT owner_id, qualified FROM ba_owner_quality ORDER BY owner_id'));
    };
    $inc = $snap();
    ba_eq(count($inc[1]), 2, 'baFX0101 e baFX0102; nem a autoavaliação nem o em branco; nem tentativas por entregar');
    ba_eq((int)$inc[1][0]['participants'], 60);
    // reconstruir do zero
    $r = ba_stats_rebuild();
    ba_eq($snap(), $inc, 'rebuild = incremental');
    ba_eq($r['attempts'], 120);
    ba_eq($r['families'], 2);
    ba_eq($r['participants'], 120);
    // lixo prévio é apagado pela reconstrução
    ba_exec("INSERT INTO ba_first_answers (owner_id, family, subject, key_version, correct, attempt_id, pos, at, qualified, reason) VALUES ('fantasma', 'baFX0101', ?, 'r', 1, 'x', 1, 1, 1, NULL)", array(BA_TD_SUBJECT));
    ba_exec("UPDATE ba_family_stats SET participants = 999, correct = 999 WHERE family = 'baFX0101'");
    ba_stats_rebuild();
    ba_eq($snap(), $inc, 'rebuild limpa o que lá estava');
    // a ordem por delivered_at decide a «primeira»: dono0 entregou 'a' (t1) antes de 'b' (t2) apesar de 'b' ter sido inserida antes
    $firstA = ba_val("SELECT correct FROM ba_first_answers WHERE owner_id = 'dono0' AND family = 'baFX0101'");
    ba_eq((int)$firstA, 0, 'dono0: a primeira entrega (t1) tinha baFX0101 errada');
}, ba_td_cfg());

ba_test('dificuldade · CLI stats-rebuild só imprime totais e não depende do conteúdo', function ($t) {
    ba_td_db_attempt('c1', 'donoC', BA_T0 + 10, array(array('baFX0101', 'correct'), array('baFX0102', 'wrong')));
    ba_td_db_attempt('c2', 'donoD', BA_T0 + 20, array(array('baFX0101', 'wrong')));
    $cli = dirname(__DIR__, 2) . '/lib/cli.php';
    $out = array();
    $code = 0;
    exec(escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg($cli) . ' stats-rebuild 2>&1', $out, $code);
    $txt = implode("\n", $out);
    ba_eq($code, 0, $txt);
    ba_assert(strpos($txt, 'tentativas entregues lidas: 2') !== false, $txt);
    ba_assert(strpos($txt, 'famílias: 2') !== false && strpos($txt, 'participações (primeiras respostas): 3') !== false, $txt);
    ba_assert(strpos($txt, 'baFX0101') === false && strpos($txt, 'donoC') === false, 'sem conteúdo');
    ba_eq((int)ba_val("SELECT participants FROM ba_family_stats WHERE family = 'baFX0101'"), 2);
}, ba_td_cfg());

ba_test('dificuldade · estatísticas coletivas visíveis só com ≥ 50 e já com o nível; sobrevivem ao apagar das tentativas', function ($t) {
    ba_td_fill('baFX0101', 49, 49);
    $s = $t->ok($t->get('stats', array('subject' => BA_TD_SUBJECT)));
    ba_eq($s['items'], array(), '49: nada');
    ba_td_deliver('o50', array(array('baFX0101', 'wrong')), BA_T0 + 300);
    $s = $t->ok($t->get('stats', array('subject' => BA_TD_SUBJECT)));
    ba_eq(count($s['items']), 1);
    ba_eq($s['items'][0]['id'], 'baFX0101');
    ba_eq($s['items'][0]['participants'], 50);
    ba_eq($s['items'][0]['level'], 'facil', '49/50');
    // a estatística é um agregado: apagar as tentativas (retenção) não a altera
    ba_exec('DELETE FROM ba_attempt_items');
    ba_exec('DELETE FROM ba_attempts');
    ba_eq($t->ok($t->get('stats', array('subject' => BA_TD_SUBJECT)))['items'][0]['participants'], 50);
    // outra disciplina: nada
    ba_eq($t->ok($t->get('stats', array('subject' => '12-portugues')))['items'], array());
}, ba_td_cfg());
