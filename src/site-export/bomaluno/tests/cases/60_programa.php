<?php
// Lote A · programa anual: ano do exame, anos de arquivo, regra de matéria, congelamento no start, 2028/2029 sem mudar código.

const BA_PG_SUBJ = '12-quimica';

/** Copia o catálogo de testes para o dir do teste e deixa $mut alterar catalogo.json. */
function ba_pg_setup($t, $over = array(), $mut = null)
{
    $dst = $t->dir . '/cat';
    ba_rcopy(BA_FIXTURE_DIR, $dst);
    if ($mut) {
        $f = $dst . '/catalogo.json';
        $c = json_decode(file_get_contents($f), true);
        $c = $mut($c);
        file_put_contents($f, json_encode($c, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
    }
    $t->setup(array_merge(array('catalog_dir' => $dst), $over));
}

function ba_pg_ids($sel)
{
    $o = array();
    foreach ($sel['items'] as $i) {
        $o[] = $i['id'];
    }
    sort($o);
    return $o;
}

ba_test('60 · ba_exam_year: 31-12 → 01-01 não muda; muda na data de rollover (Europe/Lisbon) e é configurável', function ($t) {
    ba_pg_setup($t);
    ba_eq(ba_exam_year(gmmktime(23, 59, 59, 12, 31, 2027)), 2028, '31-12-2027');
    ba_eq(ba_exam_year(gmmktime(0, 0, 0, 1, 1, 2028)), 2028, '01-01-2028');
    ba_eq(ba_exam_year(gmmktime(12, 0, 0, 7, 31, 2027)), 2027, '31-07');
    ba_eq(ba_exam_year(gmmktime(23, 30, 0, 7, 31, 2027)), 2028, '23:30 UTC de 31-07 já é 01-08 em Lisboa (UTC+1)');
    ba_eq(ba_exam_year(gmmktime(12, 0, 0, 8, 1, 2027)), 2028, '01-08');
    ba_eq(ba_exam_year(gmmktime(12, 0, 0, 12, 31, 2028)), 2029, '2029 sem mudar código');
    $t->setup(array('exam_year_rollover' => '09-15'));
    ba_eq(ba_exam_year(gmmktime(12, 0, 0, 9, 14, 2027)), 2027);
    ba_eq(ba_exam_year(gmmktime(12, 0, 0, 9, 15, 2027)), 2028);
    $t->setup(array('exam_year_rollover' => 'lixo'));
    ba_eq(ba_exam_year(gmmktime(12, 0, 0, 8, 1, 2027)), 2028, 'valor inválido volta à omissão');
});

ba_test('60 · modo programa: todos os temas elegíveis e nenhum excluído; mistos contados; anos de arquivo', function ($t) {
    ba_pg_setup($t);
    $v = $t->visitor();
    $o = $t->ok($t->get('options', array('subject' => BA_PG_SUBJ), $v), 'options');
    ba_eq($o['program']['examYear'], 2027);
    ba_eq($o['program']['current']['year'], 2027);
    ba_eq($o['program']['current']['status'], 'simulacao_validada');
    ba_eq($o['program']['current']['archive'], false);
    ba_eq($o['program']['current']['excludedTopics'], array('qc'));
    ba_eq($o['program']['mixedPending'], 1, 'baFX0309 (qa+qc) fica de fora');
    ba_eq(array_column($o['program']['archive'], 'year'), array(2026, 2025));
    ba_eq($o['program']['archive'][1]['fromSnapshot'], true);
    ba_eq($o['program']['archive'][0]['archive'], true);
    $r = $t->ok($t->post('select', array('subject' => BA_PG_SUBJ, 'scope' => 'programa', 'source' => 'novas', 'n' => 13), $v), 'select 2027');
    ba_eq($r['enough'], true);
    ba_eq($r['meta']['year'], 2027);
    $ids = ba_pg_ids($r);
    ba_assert(!in_array('baFX0309', $ids, true) && !in_array('baFX0310', $ids, true), 'misto e fora do programa ficam de fora');
    $x = $t->ok($t->post('select', array('subject' => BA_PG_SUBJ, 'scope' => 'programa', 'source' => 'novas', 'n' => 14), $v), 'select 14');
    ba_eq($x['enough'], false);
    ba_eq($x['available']['total'], 13);
    ba_eq($x['mixedPending'], 1);
    // ano de arquivo explícito: em 2026 qc é elegível, logo 09 e 10 entram
    $a = $t->ok($t->post('select', array('subject' => BA_PG_SUBJ, 'scope' => 'programa', 'year' => 2026, 'source' => 'novas', 'n' => 15), $v), 'select 2026');
    ba_eq($a['enough'], true);
    ba_assert(in_array('baFX0310', ba_pg_ids($a), true), 'qc elegível em 2026');
    // 2025 (instantâneo): só qa; o misto 09 fica de fora
    $b = $t->ok($t->post('select', array('subject' => BA_PG_SUBJ, 'scope' => 'programa', 'year' => 2025, 'source' => 'novas', 'n' => 5), $v), 'select 2025');
    ba_assert(!in_array('baFX0309', ba_pg_ids($b), true));
    // estudo livre mantém tudo
    $l = $t->ok($t->post('select', array('subject' => BA_PG_SUBJ, 'scope' => 'livre', 'source' => 'novas', 'n' => 15), $v), 'livre');
    ba_eq($l['enough'], true);
});

ba_test('60 · programa_indisponivel nomeia o ano efetivo e os anos de arquivo; 2027 aprovado, 2030 não', function ($t) {
    ba_pg_setup($t);
    $v = $t->visitor();
    $r = $t->post('select', array('subject' => BA_PG_SUBJ, 'scope' => 'programa', 'year' => 2030, 'source' => 'novas', 'n' => 3), $v);
    $t->err($r, 409, 'programa_indisponivel');
    ba_eq($r[1]['year'], 2030);
    ba_eq($r[1]['archive'], array(2027, 2026, 2025));
    ba_assert(strpos($r[1]['message'], '2030') !== false && strpos($r[1]['message'], '2026') !== false);
    $t->err($t->post('select', array('subject' => '12-portugues', 'scope' => 'programa', 'source' => 'novas', 'n' => 1), $v), 409, 'programa_indisponivel');
    $t->err($t->post('select', array('subject' => BA_PG_SUBJ, 'year' => 'x', 'source' => 'novas', 'n' => 1), $v), 400, 'pedido_invalido');
});

ba_test('60 · start em modo programa congela as regras, recusa itens fora do programa e devolve program em state/review/history', function ($t) {
    ba_pg_setup($t);
    $v = $t->visitor();
    $bad = $t->post('start', array('subject' => BA_PG_SUBJ, 'mode' => 'treino', 'program' => array('year' => 2027),
        'items' => array(array('id' => 'baFX0301', 'v' => 1), array('id' => 'baFX0310', 'v' => 1))), $v);
    $t->err($bad, 409, 'fora_do_programa');
    ba_eq($bad[1]['id'], 'baFX0310');
    $t->err($t->post('start', array('subject' => BA_PG_SUBJ, 'mode' => 'treino', 'meta' => array('scope' => 'programa'),
        'items' => array(array('id' => 'baFX0309', 'v' => 1))), $v), 409, 'fora_do_programa');
    $t->err($t->post('start', array('subject' => BA_PG_SUBJ, 'mode' => 'treino', 'program' => array('year' => 2031),
        'items' => array(array('id' => 'baFX0301', 'v' => 1))), $v), 409, 'programa_indisponivel');
    $s = $t->ok($t->post('start', array('subject' => BA_PG_SUBJ, 'mode' => 'treino', 'meta' => array('scope' => 'programa'),
        'items' => array(array('id' => 'baFX0301', 'v' => 1), array('id' => 'baFX0302', 'v' => 1))), $v), 'start');
    ba_eq($s['program']['year'], 2027);
    ba_eq($s['program']['archive'], false);
    ba_eq($s['program']['rulesVersion'], 'fx1420000027');
    $row = ba_row('SELECT * FROM ba_attempt_rules WHERE attempt_id = ?', array($s['attempt']));
    ba_eq($row['kind'], 'programa');
    ba_eq((int)$row['program_year'], 2027);
    ba_eq($row['program_code'], '142');
    // um treino sem modo programa não cria regras
    $s2 = $t->start($v, array(array('baFX0310')), BA_PG_SUBJ);
    ba_eq($t->count('SELECT COUNT(*) FROM ba_attempt_rules WHERE attempt_id = ?', array($s2['attempt'])), 0);
    // fim do ano: continua a ser 2027, mas passa a ser arquivo
    $t->ok($t->deliver($v, $s['attempt']), 'deliver');
    $t->at(gmmktime(12, 0, 0, 9, 1, 2027));
    $st = $t->ok($t->get('state', array('attempt' => $s['attempt']), $v), 'state');
    ba_eq($st['program']['year'], 2027);
    ba_eq($st['program']['archive'], true);
    $rv = $t->ok($t->get('review', array('attempt' => $s['attempt']), $v), 'review');
    ba_eq($rv['program']['archive'], true);
    $h = $t->ok($t->get('history', array(), $v), 'history');
    $withProg = 0;
    foreach ($h['attempts'] as $a) {
        if (isset($a['program'])) {
            $withProg++;
            ba_eq($a['program']['year'], 2027);
        }
    }
    ba_eq($withProg, 1);
});

ba_test('60 · 2028 e 2029 funcionam sem mudar código (só o catálogo e o relógio)', function ($t) {
    ba_pg_setup($t, array(), function ($c) {
        foreach (array(2028, 2029) as $y) {
            $p = $c['programs']['142']['years']['2027'];
            $p['year'] = $y;
            $p['rulesVersion'] = 'fx142000' . $y;
            $p['status'] = 'treino_validado';
            $p['simulation'] = null;
            $c['programs']['142']['years'][(string)$y] = $p;
        }
        return $c;
    });
    $v = $t->visitor();
    $t->at(gmmktime(12, 0, 0, 3, 1, 2028));
    $o = $t->ok($t->get('options', array('subject' => BA_PG_SUBJ), $v), 'options 2028');
    ba_eq($o['program']['examYear'], 2028);
    ba_eq($o['program']['current']['year'], 2028);
    ba_eq(array_column($o['program']['archive'], 'year'), array(2029, 2027, 2026, 2025));
    $s = $t->ok($t->post('start', array('subject' => BA_PG_SUBJ, 'mode' => 'treino', 'program' => array(),
        'items' => array(array('id' => 'baFX0301', 'v' => 1))), $v), 'start 2028');
    ba_eq($s['program']['year'], 2028);
    $t->at(gmmktime(12, 0, 0, 9, 1, 2028));
    $o = $t->ok($t->get('options', array('subject' => BA_PG_SUBJ), $v), 'options 2029');
    ba_eq($o['program']['examYear'], 2029);
    ba_eq($o['program']['current']['year'], 2029);
    $r = $t->ok($t->post('select', array('subject' => BA_PG_SUBJ, 'scope' => 'programa', 'source' => 'novas', 'n' => 3), $v), 'select 2029');
    ba_eq($r['meta']['year'], 2029);
    $t->at(gmmktime(12, 0, 0, 9, 1, 2029));
    $t->err($t->post('select', array('subject' => BA_PG_SUBJ, 'scope' => 'programa', 'source' => 'novas', 'n' => 3), $v), 409, 'programa_indisponivel');
});

ba_test('60 · programa só com instantâneo (fromSnapshot) continua utilizável e identificado', function ($t) {
    ba_pg_setup($t);
    $v = $t->visitor();
    $s = $t->ok($t->post('start', array('subject' => BA_PG_SUBJ, 'mode' => 'treino', 'program' => array('year' => 2025),
        'items' => array(array('id' => 'baFX0302', 'v' => 1))), $v), 'start 2025');
    ba_eq($s['program']['fromSnapshot'], true);
    ba_eq($s['program']['archive'], true);
    $t->err($t->post('start', array('subject' => BA_PG_SUBJ, 'mode' => 'treino', 'program' => array('year' => 2025),
        'items' => array(array('id' => 'baFX0301', 'v' => 1))), $v), 409, 'fora_do_programa'); // qb não é elegível em 2025
});
