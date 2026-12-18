<?php
// Ronda 5 · C15: estatísticas por versão da correção e contra visitantes artificiais.
// Qualificação (conta verificada | visitante com entregas em 2 dias distintos de Europe/Lisbon | pelo menos 3 s por pergunta
// corrigida automaticamente), mínimo de 50 participantes por (família, versão), taxa suavizada (m = 10), quatro níveis,
// suspeitas, ba_community_rates e a retificação que reconstrói a versão nova.

const BA_ST_SUBJ = '12-matematica-a';

/** Entrega «real» na base: tentativa entregue + posições + versão da correção + registo das estatísticas. */
function ba_st_attempt($id, $owner, $deliveredAt, $duration, $items)
{
    ba_exec("INSERT INTO ba_attempts (id, owner_id, subject, mode, meta, status, catalog_version, created_at, last_activity, last_seq, item_count, delivered_at, duration)
             VALUES (?, ?, ?, 'treino', NULL, 'delivered', 'cv', ?, ?, 0, ?, ?, ?)",
        array($id, $owner, BA_ST_SUBJ, $deliveredAt - $duration, $deliveredAt, count($items), $deliveredAt, $duration));
    $idx = ba_catalog_subject_index(BA_ST_SUBJ);
    foreach ($items as $pos => $it) {
        $e = $idx['byKey'][$it[0] . '@1'];
        ba_exec("INSERT INTO ba_attempt_items (attempt_id, pos, item_id, v, rev, file, eval, fmt, shape, points, verdict, graded_rev)
                 VALUES (?, ?, ?, 1, ?, ?, ?, 'escolha', 'mc', 1, ?, ?)", array($id, $pos + 1, $it[0], $e['rev'], $e['file'], isset($it[2]) ? $it[2] : 'choice', $it[1], $e['rev']));
        ba_exec('INSERT INTO ba_item_keys (attempt_id, pos, key_version, graded_at) VALUES (?,?,?,?)', array($id, $pos + 1, ba_item_key_version($e), $deliveredAt));
    }
    return ba_stats_record_delivery(ba_row('SELECT * FROM ba_attempts WHERE id = ?', array($id)), null);
}

function ba_st_fam($family)
{
    return ba_row('SELECT * FROM ba_family_stats WHERE family = ?', array($family));
}

function ba_st_first($owner, $family)
{
    return ba_row('SELECT * FROM ba_first_answers WHERE owner_id = ? AND family = ?', array($owner, $family));
}

ba_test('estatísticas · visitante só conta com entregas em 2 dias distintos; a 1.ª resposta é promovida ao qualificar', function ($t) {
    ba_eq(ba_st_attempt('a1', 'vis1', BA_T0 + 100, 60, array(array('baFX0101', 'correct'))), 1);
    $f = ba_st_first('vis1', 'baFX0101');
    ba_eq(array((int)$f['qualified'], $f['reason']), array(0, 'dono'), 'um só dia: guardada mas não conta');
    ba_eq(ba_st_fam('baFX0101'), null, 'não entra no agregado');
    ba_st_attempt('a2', 'vis1', BA_T0 + 5000, 60, array(array('baFX0102', 'wrong')));
    ba_eq(ba_st_fam('baFX0101'), null, 'mesmo dia (Lisboa): continua sem contar');
    ba_st_attempt('a3', 'vis1', BA_T0 + 86400 + 10, 60, array(array('baFX0103', 'correct')));
    $f = ba_st_first('vis1', 'baFX0101');
    ba_eq(array((int)$f['qualified'], $f['reason']), array(1, null), 'segundo dia: a 1.ª resposta antiga é promovida');
    ba_eq(ba_st_fam('baFX0101')['participants'], 1);
    ba_eq(ba_st_fam('baFX0101')['correct'], 1);
    ba_eq(ba_st_fam('baFX0102')['correct'], 0);
    ba_eq(ba_st_fam('baFX0102')['participants'], 1);
    ba_eq(ba_val("SELECT qualified FROM ba_owner_quality WHERE owner_id = 'vis1'"), 1);
    // reconstruir dá o mesmo
    $snap = function () {
        return array(ba_rows('SELECT family, key_version, subject, participants, correct FROM ba_family_stats ORDER BY family'),
            ba_rows('SELECT owner_id, family, qualified, reason FROM ba_first_answers ORDER BY family'));
    };
    $inc = $snap();
    ba_stats_rebuild();
    ba_eq($snap(), $inc, 'rebuild = incremental');
});

ba_test('estatísticas · o dia é o de Europe/Lisbon (verão: 23:30 UTC já é o dia seguinte)', function ($t) {
    $a = gmmktime(12, 0, 0, 7, 1, 2027);
    $b = gmmktime(23, 30, 0, 7, 1, 2027); // 00:30 de 2 de julho em Lisboa
    ba_st_attempt('s1', 'verao', $a, 60, array(array('baFX0101', 'correct')));
    ba_st_attempt('s2', 'verao', $b, 60, array(array('baFX0102', 'correct')));
    ba_eq(ba_val("SELECT qualified FROM ba_owner_quality WHERE owner_id = 'verao'"), 1, 'dois dias em Lisboa, um só em UTC');
    // inverno: 23:30 UTC é 23:30 em Lisboa, o mesmo dia
    ba_st_attempt('w1', 'inverno', gmmktime(12, 0, 0, 1, 5, 2027), 60, array(array('baFX0101', 'correct')));
    ba_st_attempt('w2', 'inverno', gmmktime(23, 30, 0, 1, 5, 2027), 60, array(array('baFX0102', 'correct')));
    ba_eq(ba_val("SELECT qualified FROM ba_owner_quality WHERE owner_id = 'inverno'"), 0);
    ba_eq(ba_val("SELECT days FROM ba_owner_quality WHERE owner_id = 'inverno'"), 1);
});

ba_test('estatísticas · conta com identidade verificada conta de imediato; não verificada não', function ($t) {
    ba_exec("INSERT INTO ba_owners (id, kind, user_id, created_at, last_seen) VALUES ('oV', 'user', 'uV', 1, 1)");
    ba_exec("INSERT INTO ba_identities (provider, subject, user_id, email, email_verified, pass_hash, created_at) VALUES ('email', 'v@x.pt', 'uV', 'v@x.pt', 1, NULL, 1)");
    ba_exec("INSERT INTO ba_owners (id, kind, user_id, created_at, last_seen) VALUES ('oN', 'user', 'uN', 1, 1)");
    ba_exec("INSERT INTO ba_identities (provider, subject, user_id, email, email_verified, pass_hash, created_at) VALUES ('email', 'n@x.pt', 'uN', 'n@x.pt', 0, NULL, 1)");
    ba_st_attempt('c1', 'oV', BA_T0 + 100, 60, array(array('baFX0101', 'correct')));
    ba_st_attempt('c2', 'oN', BA_T0 + 100, 60, array(array('baFX0101', 'correct')));
    ba_eq((int)ba_st_first('oV', 'baFX0101')['qualified'], 1);
    ba_eq(ba_st_first('oN', 'baFX0101')['reason'], 'dono');
    ba_eq(ba_st_fam('baFX0101')['participants'], 1, 'só a conta verificada');
});

ba_test('estatísticas · tentativa rápida (menos de 3 s por pergunta automática) nunca conta, nem depois de o dono qualificar', function ($t) {
    // 5 perguntas automáticas: o limite são 15 s
    $five = array(array('baFX0101', 'correct'), array('baFX0102', 'correct'), array('baFX0103', 'correct'), array('baFX0104', 'correct'), array('baFX0105', 'correct'));
    ba_exec("INSERT INTO ba_owners (id, kind, user_id, created_at, last_seen) VALUES ('oR', 'user', 'uR', 1, 1)");
    ba_exec("INSERT INTO ba_identities (provider, subject, user_id, email, email_verified, pass_hash, created_at) VALUES ('email', 'r@x.pt', 'uR', 'r@x.pt', 1, NULL, 1)");
    ba_st_attempt('r1', 'oR', BA_T0 + 100, 14, $five);
    ba_eq(ba_st_first('oR', 'baFX0101')['reason'], 'rapida', '14 s < 15 s');
    ba_eq((int)ba_st_first('oR', 'baFX0101')['qualified'], 0);
    ba_st_attempt('r2', 'oR', BA_T0 + 200, 15, array(array('baFX0106', 'correct'), array('baFX0107', 'correct'), array('baFX0108', 'correct'), array('baFX0109', 'correct'), array('baFX0110', 'correct')));
    ba_eq((int)ba_st_first('oR', 'baFX0106')['qualified'], 1, '15 s = 3 s por pergunta: conta');
    // a autoavaliação não conta para o limite: 1 automática + 1 autoavaliação, 3 s chegam
    ba_st_attempt('r3', 'oR', BA_T0 + 300, 3, array(array('baFX0111', 'correct'), array('baFX0008', 'correct', 'self')));
    ba_eq((int)ba_st_first('oR', 'baFX0111')['qualified'], 1);
    // um visitante rápido que depois qualifica por dias: as rápidas não são promovidas
    ba_st_attempt('q1', 'vq', BA_T0 + 100, 2, array(array('baFX0101', 'correct')));
    ba_st_attempt('q2', 'vq', BA_T0 + 86400 + 100, 60, array(array('baFX0102', 'correct')));
    ba_eq(ba_st_first('vq', 'baFX0101')['reason'], 'rapida');
    ba_eq((int)ba_st_first('vq', 'baFX0101')['qualified'], 0);
    ba_eq((int)ba_st_first('vq', 'baFX0102')['qualified'], 1);
    ba_stats_rebuild();
    ba_eq(ba_st_first('vq', 'baFX0101')['reason'], 'rapida', 'continua depois da reconstrução');
    ba_eq((int)ba_st_first('vq', 'baFX0102')['qualified'], 1);
    ba_eq((int)ba_val("SELECT COUNT(*) FROM ba_first_answers WHERE family = 'baFX0101' AND qualified = 1"), 0, 'nenhuma das duas rápidas conta');
});

ba_test('estatísticas · mínimo 50 qualificados por (família, versão): 49 qualificados + 1 não qualificado ainda não classificam', function ($t) {
    for ($i = 0; $i < 49; $i++) {
        ba_st_attempt('m' . $i . 'a', 'q' . $i, BA_T0 + 10, 60, array(array('baFX0101', $i < 40 ? 'correct' : 'wrong')));
        ba_st_attempt('m' . $i . 'b', 'q' . $i, BA_T0 + 86400 + 10, 60, array(array('baFX0102', 'correct')));
    }
    ba_st_attempt('mx', 'q49', BA_T0 + 10, 60, array(array('baFX0101', 'correct'))); // um só dia
    ba_eq(ba_st_fam('baFX0101')['participants'], 49);
    ba_eq(ba_community_rates(array('baFX0101')), array(), '49 qualificados: sem taxa');
    ba_eq(ba_difficulty_summary(array('baFX0101'))['reasons'], array('poucos_dados' => 1));
    ba_st_attempt('mx2', 'q49', BA_T0 + 86400 + 50, 60, array(array('baFX0103', 'correct'))); // 2.º dia: o 50.º qualificado
    $r = ba_community_rates(array('baFX0101'));
    ba_eq($r['baFX0101']['participants'], 50);
    ba_eq($r['baFX0101']['raw'], 0.82);
    ba_eq(array_keys($r['baFX0101']), array('rate', 'raw', 'participants', 'level', 'suspect', 'keyVersion'));
    ba_eq($r['baFX0101']['keyVersion'], ba_item_key_version(ba_catalog_subject_index(BA_ST_SUBJ)['byKey']['baFX0101@1']));
});

ba_test('estatísticas · taxa suavizada (m = 10) com a média da disciplina e quatro níveis nas fronteiras', function ($t) {
    // média da disciplina 385/770 = 0,5; taxa suavizada = (c + 5) / 120
    $c = array('baFX0101' => 85, 'baFX0102' => 84, 'baFX0103' => 55, 'baFX0104' => 54, 'baFX0105' => 25, 'baFX0106' => 24, 'baFX0107' => 58);
    for ($i = 0; $i < 110; $i++) {
        $items = array();
        foreach ($c as $f => $n) {
            $items[] = array($f, $i < $n ? 'correct' : 'wrong');
        }
        ba_td_deliver('o' . $i, $items, BA_T0 + $i);
    }
    $r = ba_community_rates(array_keys($c));
    ba_eq(array_map(function ($x) {
        return $x['level'];
    }, $r), array('baFX0101' => 'facil', 'baFX0102' => 'intermedia', 'baFX0103' => 'intermedia', 'baFX0104' => 'dificil', 'baFX0105' => 'dificil',
        'baFX0106' => 'muito_dificil', 'baFX0107' => 'intermedia'));
    ba_eq($r['baFX0101']['rate'], 0.75, '(85 + 5) / 120');
    ba_eq($r['baFX0104']['rate'], 0.4917);
    ba_eq($r['baFX0101']['raw'], round(85 / 110, 4));
    ba_eq($r['baFX0101']['suspect'], false);
}, ba_td_cfg());

ba_test('estatísticas · difficulty_smoothing = 0 dá a taxa bruta; os limiares continuam configuráveis', function ($t) {
    for ($i = 0; $i < 60; $i++) {
        ba_td_deliver('o' . $i, array(array('baFX0101', $i < 30 ? 'correct' : 'wrong')), BA_T0 + $i);
    }
    $r = ba_community_rates(array('baFX0101'));
    ba_eq($r['baFX0101']['rate'], 0.5);
    ba_eq($r['baFX0101']['level'], 'intermedia');
}, ba_td_cfg(array('difficulty_smoothing' => 0)));

ba_test('estatísticas · taxas extremas são suspeitas: fora da classificação, listadas por stats-suspects', function ($t) {
    for ($i = 0; $i < 60; $i++) {
        ba_td_deliver('o' . $i, array(array('baFX0101', 'wrong'), array('baFX0102', $i < 59 ? 'correct' : 'wrong'), array('baFX0103', $i < 30 ? 'correct' : 'wrong')), BA_T0 + $i);
    }
    $r = ba_community_rates(array('baFX0101', 'baFX0102', 'baFX0103'));
    ba_eq(array($r['baFX0101']['suspect'], $r['baFX0102']['suspect'], $r['baFX0103']['suspect']), array(true, true, false), '0/60 e 59/60 (0,983 >= 0,98)');
    ba_eq(array_keys(ba_difficulty_of(array('baFX0101', 'baFX0102', 'baFX0103'))), array('baFX0103'), 'fora do «difíceis para a comunidade»');
    $s = ba_difficulty_summary(array('baFX0101', 'baFX0102', 'baFX0103'));
    ba_eq($s['suspect'], 2);
    ba_eq($s['reasons']['suspeita'], 2);
    $list = ba_stats_suspects();
    ba_eq(array_column($list, 'family'), array('baFX0101', 'baFX0102'));
    ba_eq($list[0]['participants'], 60);
    ba_eq($list[0]['correct'], 0);
    $cli = dirname(__DIR__, 2) . '/lib/cli.php';
    $out = array();
    exec(escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg($cli) . ' stats-suspects --json 2>&1', $out, $code);
    ba_eq($code, 0, implode("\n", $out));
    $j = json_decode(implode("\n", $out), true);
    ba_eq(array_column($j['suspects'], 'family'), array('baFX0101', 'baFX0102'));
    $out = array();
    exec(escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg($cli) . ' stats-suspects 2>&1', $out, $code);
    ba_assert(strpos(implode("\n", $out), 'famílias suspeitas: 2') !== false, implode("\n", $out));
    // a ação pública mostra a família mas marca-a como suspeita
    $pub = $t->ok($t->get('stats', array('subject' => BA_ST_SUBJ)));
    $byId = array();
    foreach ($pub['items'] as $it) {
        $byId[$it['id']] = $it;
    }
    ba_eq(!empty($byId['baFX0101']['suspect']), true);
    ba_assert(empty($byId['baFX0103']['suspect']));
}, ba_td_cfg());

ba_test('estatísticas · versões da correção não se misturam: a chave que muda esconde a dificuldade até à retificação', function ($t) {
    ba_rg_setup($t, array('stats_min_participants' => 50));
    for ($i = 0; $i < 50; $i++) {
        $v = $t->visitor();
        $s = $t->start($v, array(array('baFX0101')));
        $t->ok($t->save($v, $s['attempt'], 1, array('kind' => 'choice', 'sel' => array($i < 30 ? 'A' : 'B')), 1));
        $t->ok($t->deliver($v, $s['attempt']));
    }
    $oldKv = ba_rg_kv('baFX0101');
    $r = ba_community_rates(array('baFX0101'));
    ba_eq($r['baFX0101']['participants'], 50);
    ba_eq($r['baFX0101']['keyVersion'], $oldKv);
    ba_eq($r['baFX0101']['raw'], 0.6);
    ba_rg_set_key($t, 'baFX0101', array('B')); // a chave muda: certas passam a ser as 20 respostas B
    ba_eq(ba_community_rates(array('baFX0101')), array(), 'só a versão antiga tem dados: nada classificado');
    ba_eq(ba_difficulty_summary(array('baFX0101'))['reasons'], array('chave_alterada' => 1));
    ba_eq(ba_difficulty_of(array('baFX0101')), array());
    // a retificação reconstrói a família já com a versão nova
    $run = ba_regrade_run(false);
    ba_eq($run['families'], 1);
    $newKv = ba_rg_kv('baFX0101');
    ba_assert($newKv !== $oldKv);
    $r = ba_community_rates(array('baFX0101'));
    ba_eq($r['baFX0101']['keyVersion'], $newKv);
    ba_eq($r['baFX0101']['participants'], 50);
    ba_eq($r['baFX0101']['raw'], 0.4, '20 de 50 com a chave nova');
    ba_eq($t->count("SELECT COUNT(*) FROM ba_family_stats WHERE family = 'baFX0101'"), 1, 'a versão antiga deixou de existir depois da reconstrução');
    // versões diferentes nunca se somam: 49 antigos + 49 atuais não classificam
    ba_exec("INSERT INTO ba_family_stats (family, key_version, subject, participants, correct, updated_at) VALUES ('baFX0102', 'antiga00000', ?, 49, 40, 1)", array(BA_ST_SUBJ));
    ba_exec("INSERT INTO ba_family_stats (family, key_version, subject, participants, correct, updated_at) VALUES ('baFX0102', ?, ?, 49, 40, 1)", array(ba_rg_kv('baFX0102'), BA_ST_SUBJ));
    ba_eq(ba_community_rates(array('baFX0102')), array(), '49 + 49 = 98, mas não se misturam');
});

ba_test('estatísticas · incremental = reconstrução com várias versões, rápidas e donos por qualificar', function ($t) {
    for ($i = 0; $i < 12; $i++) {
        ba_st_attempt('i' . $i . 'a', 'p' . $i, BA_T0 + 100 + $i, $i % 4 === 0 ? 1 : 60, array(array('baFX0101', $i % 3 ? 'correct' : 'wrong'), array('baFX0102', 'correct')));
        if ($i % 2) {
            ba_st_attempt('i' . $i . 'b', 'p' . $i, BA_T0 + 86400 + $i, 60, array(array('baFX0103', 'wrong')));
        }
    }
    $snap = function () {
        return array(ba_rows('SELECT owner_id, family, key_version, correct, qualified, reason FROM ba_first_answers ORDER BY owner_id, family'),
            ba_rows('SELECT family, key_version, participants, correct FROM ba_family_stats ORDER BY family, key_version'),
            ba_rows('SELECT owner_id, qualified, reason, days FROM ba_owner_quality ORDER BY owner_id'));
    };
    $inc = $snap();
    ba_assert(count($inc[0]) >= 24);
    ba_stats_rebuild();
    ba_eq($snap(), $inc);
    ba_stats_rebuild(array('baFX0101'));
    ba_eq($snap(), $inc, 'reconstrução parcial de uma família dá o mesmo');
});
