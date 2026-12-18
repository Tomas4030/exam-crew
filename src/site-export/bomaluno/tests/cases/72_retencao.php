<?php
// Retenção: texto escrito apagado 90 dias depois da entrega; rascunhos nunca entregues 90 dias depois da última atividade;
// resultados, ba_first_answers/ba_family_stats e agregados ficam.

const BA_TR_DAY = 86400;

/** Tentativa com texto e uma resposta/item (sem texto na tabela de respostas), diretamente na base. */
function ba_tr_attempt($id, $status, $deliveredAt, $lastActivity, $owner = 'dono')
{
    ba_exec("INSERT INTO ba_attempts (id, owner_id, subject, mode, meta, status, catalog_version, created_at, last_activity, last_seq, item_count, delivered_at, result_json)
             VALUES (?, ?, '12-matematica-a', 'treino', NULL, ?, 'cv', ?, ?, 1, 1, ?, ?)",
        array($id, $owner, $status, $lastActivity - 5, $lastActivity, $deliveredAt, $status === 'delivered' ? '{"score":1}' : null));
    ba_exec("INSERT INTO ba_attempt_items (attempt_id, pos, item_id, v, rev, file, eval, fmt, shape, points, verdict)
             VALUES (?, 1, 'retA', 1, 'r', 'f', 'self', 'escrita', 'wr', 1, ?)", array($id, $status === 'delivered' ? 'pending' : null));
    ba_exec("INSERT INTO ba_answers (attempt_id, pos, kind, data, flagged, seq, updated_at) VALUES (?, 1, 'text', '{}', 0, 1, ?)", array($id, $lastActivity));
    ba_exec('INSERT INTO ba_answer_text (attempt_id, pos, body, updated_at) VALUES (?, 1, ?, ?)', array($id, 'texto da resposta ' . $id, $lastActivity));
}

function ba_tr_has_text($id)
{
    return (int)ba_val('SELECT COUNT(*) FROM ba_answer_text WHERE attempt_id = ?', array($id)) > 0;
}

ba_test('retenção · tentativa entregue: texto existe aos 89 dias, desaparece aos 90 e 91 (contados da entrega)', function ($t) {
    $now = BA_T0 + 200 * BA_TR_DAY;
    // a última atividade é recente em todas: só a data de ENTREGA conta
    ba_tr_attempt('d89', 'delivered', $now - 89 * BA_TR_DAY, $now - BA_TR_DAY);
    ba_tr_attempt('d90', 'delivered', $now - 90 * BA_TR_DAY, $now - BA_TR_DAY);
    ba_tr_attempt('d91', 'delivered', $now - 91 * BA_TR_DAY, $now - BA_TR_DAY);
    ba_tr_attempt('d89m', 'delivered', $now - 89 * BA_TR_DAY - 86399, $now - BA_TR_DAY); // 89 d 23 h 59 min 59 s
    $t->at($now);
    $r = ba_purge($now);
    ba_assert(ba_tr_has_text('d89'), 'aos 89 dias o texto ainda existe');
    ba_assert(ba_tr_has_text('d89m'), 'a 1 s dos 90 dias ainda existe');
    ba_assert(!ba_tr_has_text('d90'), 'aos 90 dias exatos já foi apagado');
    ba_assert(!ba_tr_has_text('d91'), 'aos 91 dias apagado');
    ba_eq($r['text_rows'], 2);
    ba_assert(ba_val("SELECT text_purged_at FROM ba_attempts WHERE id = 'd90'") !== null, 'marca o instante do purge');
    ba_assert(ba_val("SELECT text_purged_at FROM ba_attempts WHERE id = 'd89'") === null);
    // a leitura aplica a expiração mesmo antes do purge
    ba_eq(ba_text_expired(ba_row("SELECT * FROM ba_attempts WHERE id = 'd89'"), $now), false);
    ba_eq(ba_text_expired(ba_row("SELECT * FROM ba_attempts WHERE id = 'd90'"), $now), true);
    // um dia depois, as de 89 dias passam dos 90 e vão também
    ba_eq(ba_purge($now + BA_TR_DAY)['text_rows'], 2);
    ba_assert(!ba_tr_has_text('d89') && !ba_tr_has_text('d89m'), 'passado um dia');
});

ba_test('retenção · rascunhos nunca entregues (abandonados/expirados): texto apagado 90 dias depois da última atividade', function ($t) {
    $now = BA_T0 + 300 * BA_TR_DAY;
    ba_tr_attempt('r89', 'in_progress', null, $now - 89 * BA_TR_DAY);
    ba_tr_attempt('r90', 'in_progress', null, $now - 90 * BA_TR_DAY);
    ba_tr_attempt('r200', 'in_progress', null, $now - 200 * BA_TR_DAY);
    ba_tr_attempt('x120', 'expired', null, $now - 120 * BA_TR_DAY);
    ba_tr_attempt('x10', 'expired', null, $now - 10 * BA_TR_DAY); // expirada «à mão»: ainda recente
    ba_eq(ba_effective_status(ba_row("SELECT * FROM ba_attempts WHERE id = 'r90'"), $now), 'expired', 'rascunho vencido lê-se como expirado');
    ba_eq(ba_effective_status(ba_row("SELECT * FROM ba_attempts WHERE id = 'r89'"), $now), 'in_progress');
    $r = ba_purge($now);
    ba_assert(ba_tr_has_text('r89') && ba_tr_has_text('x10'), 'recentes ficam');
    ba_assert(!ba_tr_has_text('r90') && !ba_tr_has_text('r200') && !ba_tr_has_text('x120'), 'abandonados apagados');
    ba_eq($r['text_rows'], 3);
    ba_eq($r['drafts_expired'], 2, 'r90 e r200 passam a expirados');
    ba_eq(ba_val("SELECT status FROM ba_attempts WHERE id = 'r90'"), 'expired');
    ba_eq(ba_val("SELECT status FROM ba_attempts WHERE id = 'r89'"), 'in_progress');
    // o rascunho com atividade recente (ex.: o aluno voltou) reinicia o prazo
    ba_tr_attempt('rviva', 'in_progress', null, $now - 10 * BA_TR_DAY);
    ba_eq(ba_purge($now + 79 * BA_TR_DAY)['text_rows'], 1, 'só r89 (rviva e x10 têm 89 dias)');
    ba_assert(ba_tr_has_text('rviva'));
    ba_eq(ba_purge($now + 80 * BA_TR_DAY)['text_rows'], 2, 'rviva e x10 chegam aos 90 dias');
    ba_assert(!ba_tr_has_text('rviva') && !ba_tr_has_text('x10'));
});

ba_test('retenção · resultados, respostas não textuais e agregados de dificuldade intactos depois do purge', function ($t) {
    $now = BA_T0 + 400 * BA_TR_DAY;
    // 50 participantes numa família (agregado) + tentativas antigas com texto
    for ($i = 0; $i < 50; $i++) {
        ba_stats_record_delivery(array('id' => 'ag' . $i, 'owner_id' => 'alu' . $i, 'subject' => '12-matematica-a', 'delivered_at' => $now - 200 * BA_TR_DAY + $i),
            array(array('item_id' => 'baFX0001', 'v' => 1, 'verdict' => $i < 30 ? 'correct' : 'wrong', 'eval' => 'choice')));
    }
    ba_tr_attempt('velha', 'delivered', $now - 150 * BA_TR_DAY, $now - 150 * BA_TR_DAY);
    ba_tr_attempt('rasc', 'in_progress', null, $now - 150 * BA_TR_DAY);
    ba_exec("INSERT INTO ba_answers (attempt_id, pos, kind, data, flagged, seq, updated_at) VALUES ('velha', 2, 'numeric', '{\"text\":\"2,5\"}', 0, 2, ?)", array($now - 150 * BA_TR_DAY));
    $snap = function () {
        return array(
            'first' => ba_rows('SELECT * FROM ba_first_answers ORDER BY owner_id, family'),
            'stats' => ba_rows('SELECT * FROM ba_family_stats ORDER BY family, key_version'),
            'items' => ba_rows('SELECT * FROM ba_attempt_items ORDER BY attempt_id, pos'),
            'answers' => ba_rows('SELECT * FROM ba_answers ORDER BY attempt_id, pos'),
            'result' => ba_val("SELECT result_json FROM ba_attempts WHERE id = 'velha'"),
        );
    };
    $before = $snap();
    ba_eq(ba_difficulty_of(array('baFX0001'))['baFX0001']['participants'], 50);
    $r = ba_purge($now);
    ba_eq($r['text_rows'], 2);
    ba_assert(!ba_tr_has_text('velha') && !ba_tr_has_text('rasc'));
    ba_eq($snap(), $before, 'nada, exceto o texto, mudou (o estado do rascunho muda para expirado, mas não os itens/respostas)');
    $d = ba_difficulty_of(array('baFX0001'));
    ba_eq($d['baFX0001']['participants'], 50);
    ba_eq($d['baFX0001']['level'], 'intermedia', '30/50 = 0,6');
    ba_eq(ba_val("SELECT result_json FROM ba_attempts WHERE id = 'velha'"), '{"score":1}', 'resultado preservado');
    ba_eq(ba_val("SELECT COUNT(*) FROM ba_answers WHERE kind = 'numeric'"), 1, 'a resposta numérica não é texto escrito: não vai no purge');
    ba_eq(ba_purge($now + 1)['text_rows'], 0, 'segundo purge: nada a fazer (idempotente)');
}, array('config' => array('stats_qualify' => array('visitor_distinct_days' => 1, 'min_seconds_per_item' => 0))));

ba_test('retenção · retention_days nunca passa de 90 e é configurável abaixo disso', function ($t) {
    ba_eq(ba_retention_seconds(), 90 * BA_TR_DAY, 'valor acima de 90 é limitado');
}, array('config' => array('retention_days' => 365)));

ba_test('retenção · com retention_days = 30: 29 dias fica, 30 dias apaga (entregue e rascunho)', function ($t) {
    $now = BA_T0 + 100 * BA_TR_DAY;
    ba_tr_attempt('e29', 'delivered', $now - 29 * BA_TR_DAY, $now - 29 * BA_TR_DAY);
    ba_tr_attempt('e30', 'delivered', $now - 30 * BA_TR_DAY, $now - 30 * BA_TR_DAY);
    ba_tr_attempt('r29', 'in_progress', null, $now - 29 * BA_TR_DAY);
    ba_tr_attempt('r30', 'in_progress', null, $now - 30 * BA_TR_DAY);
    ba_purge($now);
    ba_assert(ba_tr_has_text('e29') && ba_tr_has_text('r29'));
    ba_assert(!ba_tr_has_text('e30') && !ba_tr_has_text('r30'));
}, array('config' => array('retention_days' => 30)));
