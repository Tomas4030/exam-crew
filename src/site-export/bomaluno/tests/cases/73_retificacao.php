<?php
// Ronda 5 · C14/C15: versão da correção (kh) gravada na entrega, nunca enviada ao navegador, e retificações
// (php lib/cli.php regrade): chave que muda, item que passa a excluído, simulação recalculada, histórico preservado,
// idempotência, ensaio sem escritas, autoavaliação/papel/texto intactos e aviso em history/review.

const BA_RG_SUBJ = '12-matematica-a';
const BA_RG_FLAGS = 448; // JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT

function ba_rg_kh($full)
{
    return substr(sha1(json_encode(array($full['eval'], isset($full['key']) ? $full['key'] : null))), 0, 12);
}

/**
 * Copia o catálogo de testes para o dir do teste. Com $withKh acrescenta o `kh` (C14) a cada item (índice e provas), como o
 * exportador; sem ele reproduz uma exportação antiga. Qualificação das estatísticas desligada (um dia, sem mínimo de segundos).
 */
function ba_rg_setup($t, $over = array(), $withKh = true)
{
    $dst = $t->dir . '/cat';
    ba_rcopy(BA_FIXTURE_DIR, $dst);
    if ($withKh) {
        $kh = array();
        foreach (glob($dst . '/provas/*.json') as $f) {
            $j = json_decode(file_get_contents($f), true);
            foreach ($j['items'] as $k => $it) {
                $j['items'][$k]['kh'] = ba_rg_kh($it);
                $kh[$k] = $j['items'][$k]['kh'];
            }
            file_put_contents($f, json_encode($j, BA_RG_FLAGS));
        }
        foreach (glob($dst . '/disciplinas/*.json') as $f) {
            $j = json_decode(file_get_contents($f), true);
            foreach ($j['items'] as $i => $it) {
                $j['items'][$i]['kh'] = $kh[$it['id'] . '@' . $it['v']];
            }
            file_put_contents($f, json_encode($j, BA_RG_FLAGS));
        }
    }
    $t->setup(array_merge(array('catalog_dir' => $dst, 'allow_synthetic_simulation' => true,
        'stats_qualify' => array('visitor_distinct_days' => 1, 'min_seconds_per_item' => 0)), $over));
}

/** Altera um item no catálogo copiado (prova e índice), como uma nova exportação: novo rev e, se houver kh, novo kh. */
function ba_rg_edit($t, $id, $v, $fn)
{
    $dst = $t->dir . '/cat';
    $file = null;
    foreach (glob($dst . '/disciplinas/*.json') as $f) {
        $j = json_decode(file_get_contents($f), true);
        foreach ($j['items'] as $i => $it) {
            if ($it['id'] === $id && (int)$it['v'] === (int)$v) {
                $file = $it['file'];
            }
        }
    }
    ba_assert($file !== null, 'item não encontrado no catálogo de teste: ' . $id);
    $pf = $dst . '/provas/' . $file . '.json';
    $pj = json_decode(file_get_contents($pf), true);
    $k = $id . '@' . $v;
    $full = $pj['items'][$k];
    $fn($full);
    $hadKh = isset($full['kh']);
    if ($hadKh) {
        $full['kh'] = ba_rg_kh($full);
    }
    $full['rev'] = substr(sha1(json_encode($full) . microtime(true) . mt_rand()), 0, 10);
    $pj['items'][$k] = $full;
    file_put_contents($pf, json_encode($pj, BA_RG_FLAGS));
    foreach (glob($dst . '/disciplinas/*.json') as $f) {
        $j = json_decode(file_get_contents($f), true);
        $touch = false;
        foreach ($j['items'] as $i => $it) {
            if ($it['id'] === $id && (int)$it['v'] === (int)$v) {
                $j['items'][$i]['rev'] = $full['rev'];
                $j['items'][$i]['eval'] = $full['eval'];
                $j['items'][$i]['excl'] = isset($full['excl']) ? $full['excl'] : array();
                if ($hadKh) {
                    $j['items'][$i]['kh'] = $full['kh'];
                }
                $touch = true;
            }
        }
        if ($touch) {
            file_put_contents($f, json_encode($j, BA_RG_FLAGS));
        }
    }
    $cf = $dst . '/catalogo.json';
    $c = json_decode(file_get_contents($cf), true);
    $c['catalogVersion'] = 'fx-' . $full['rev'];
    file_put_contents($cf, json_encode($c, BA_RG_FLAGS));
    ba_catalog_reset();
}

function ba_rg_set_key($t, $id, $answer)
{
    ba_rg_edit($t, $id, 1, function (&$full) use ($answer) {
        $full['key'] = array('answer' => $answer);
    });
}

function ba_rg_exclude($t, $id)
{
    ba_rg_edit($t, $id, 1, function (&$full) {
        $full['eval'] = 'excluded';
        $full['excl'] = array('chave_duvidosa');
    });
}

/** kh (ou rev) atual de um item no catálogo copiado. */
function ba_rg_kv($id, $v = 1, $subject = BA_RG_SUBJ)
{
    return ba_item_key_version(ba_catalog_subject_index($subject)['byKey'][$id . '@' . $v]);
}

/** Um aluno entrega 0001 (B certa), 0002 (A e C certa) e 0008 (papel). $answers sobrepõe as respostas das duas primeiras. */
function ba_rg_deliver_basic($t, $v = null, $sel1 = 'B', $sel2 = array('A', 'C'))
{
    $v = $v === null ? $t->visitor() : $v;
    $s = $t->start($v, array(array('baFX0001'), array('baFX0002'), array('baFX0008')));
    $a = $s['attempt'];
    $t->ok($t->save($v, $a, 1, array('kind' => 'choice', 'sel' => array($sel1)), 1));
    $t->ok($t->save($v, $a, 2, array('kind' => 'choice', 'sel' => $sel2), 2));
    $t->ok($t->save($v, $a, 3, array('kind' => 'paper'), 3));
    $t->ok($t->deliver($v, $a));
    return array($v, $a);
}

/** Todas as tabelas que a retificação escreve (para provar o ensaio e a idempotência). */
function ba_rg_snapshot()
{
    $o = array();
    foreach (array('ba_attempts', 'ba_attempt_items', 'ba_item_keys', 'ba_regrades', 'ba_regrade_attempts', 'ba_first_answers', 'ba_family_stats', 'ba_owner_quality',
        'ba_answers', 'ba_answer_text', 'ba_selfassess') as $tb) {
        $o[$tb] = ba_rows('SELECT * FROM ' . $tb . ' ORDER BY 1, 2');
    }
    return $o;
}

ba_test('retificação · a entrega grava ba_item_keys com o kh do catálogo (rev se a exportação não tiver kh)', function ($t) {
    ba_rg_setup($t);
    $at = BA_T0 + 77;
    $t->at($at);
    list($v, $a) = ba_rg_deliver_basic($t);
    $rows = ba_rows('SELECT pos, key_version, graded_at FROM ba_item_keys WHERE attempt_id = ? ORDER BY pos', array($a));
    ba_eq(count($rows), 3, 'uma linha por posição');
    ba_eq($rows[0]['key_version'], ba_rg_kv('baFX0001'));
    ba_eq($rows[1]['key_version'], ba_rg_kv('baFX0002'));
    ba_eq($rows[2]['key_version'], ba_rg_kv('baFX0008'));
    ba_assert(strlen($rows[0]['key_version']) === 12 && $rows[0]['key_version'] !== ba_catalog_subject_index(BA_RG_SUBJ)['byKey']['baFX0001@1']['rev'], 'é o kh, não o rev');
    ba_eq((int)$rows[0]['graded_at'], $at);
    // entregar outra vez (idempotente) não duplica linhas
    $t->ok($t->deliver($v, $a));
    ba_eq($t->count('SELECT COUNT(*) FROM ba_item_keys WHERE attempt_id = ?', array($a)), 3);
});

ba_test('retificação · sem kh no catálogo (exportação antiga) a versão da correção é o rev', function ($t) {
    ba_rg_setup($t, array(), false);
    list($v, $a) = ba_rg_deliver_basic($t);
    $ix = ba_catalog_subject_index(BA_RG_SUBJ)['byKey']['baFX0001@1'];
    ba_assert(!isset($ix['kh']));
    ba_eq(ba_val('SELECT key_version FROM ba_item_keys WHERE attempt_id = ? AND pos = 1', array($a)), $ix['rev']);
});

ba_test('retificação · kh nunca é enviado ao navegador (options, select, start, save, state, history, simulate, deliver, review)', function ($t) {
    ba_rg_setup($t);
    $khs = array();
    foreach (array('12-matematica-a', '12-portugues', '12-quimica') as $sid) {
        foreach (ba_catalog_subject_index($sid)['byKey'] as $it) {
            $khs[] = $it['kh'];
        }
    }
    ba_assert(count($khs) > 30);
    $seen = array();
    $log = function ($r) use (&$seen) {
        $seen[] = json_encode($r[1], JSON_UNESCAPED_UNICODE);
        return $r;
    };
    $v = $t->visitor();
    $log($t->get('options', array('subject' => BA_RG_SUBJ), $v));
    $sel = $t->ok($log($t->post('select', array('subject' => BA_RG_SUBJ, 'source' => 'novas', 'n' => 4), $v)), 'select');
    $items = array();
    foreach ($sel['items'] as $it) {
        $items[] = array('id' => $it['id'], 'v' => $it['v']);
    }
    $st = $t->ok($log($t->post('start', array('subject' => BA_RG_SUBJ, 'mode' => 'treino', 'items' => $items), $v)), 'start');
    $a = $st['attempt'];
    $log($t->save($v, $a, 1, array('kind' => 'choice', 'sel' => array('A')), 1));
    $log($t->get('state', array('attempt' => $a), $v));
    $log($t->get('history', array(), $v));
    $log($t->get('recommend', array('subject' => BA_RG_SUBJ), $v));
    $log($t->get('reviews', array('subject' => BA_RG_SUBJ), $v));
    $log($t->get('saved', array('subject' => BA_RG_SUBJ), $v));
    $log($t->get('stats', array('subject' => BA_RG_SUBJ), $v));
    $w = $t->visitor();
    $q = $log($t->get('options', array('subject' => '12-quimica'), $w));
    $sim = $log($t->post('simulate', array('subject' => '12-quimica'), $w));
    ba_assert($sim[0] === 200, 'simulate: ' . json_encode($sim[1]));
    $log($t->get('state', array('attempt' => $sim[1]['attempt']), $w));
    foreach ($seen as $txt) {
        ba_assert(strpos($txt, '"kh"') === false, 'campo kh na resposta');
        foreach ($khs as $kh) {
            ba_assert(strpos($txt, $kh) === false, 'valor de kh na resposta: ' . $kh);
        }
    }
    // depois da entrega também não (a versão da correção não é para o aluno)
    $log($t->deliver($v, $a));
    $log($t->get('review', array('attempt' => $a), $v));
    $log($t->get('history', array(), $v));
    foreach (array_slice($seen, -3) as $txt) {
        ba_assert(strpos($txt, '"kh"') === false, 'campo kh depois da entrega');
        foreach ($khs as $kh) {
            ba_assert(strpos($txt, $kh) === false, 'valor de kh depois da entrega');
        }
    }
});

ba_test('retificação · state devolve lastActivity (última atividade no servidor)', function ($t) {
    ba_rg_setup($t);
    $v = $t->visitor();
    $s = $t->start($v, array(array('baFX0001'), array('baFX0002')));
    $a = $s['attempt'];
    ba_eq($t->ok($t->get('state', array('attempt' => $a), $v))['lastActivity'], BA_T0, 'logo depois de começar');
    $t->at(BA_T0 + 50);
    $t->ok($t->save($v, $a, 1, array('kind' => 'choice', 'sel' => array('B')), 1));
    $t->at(BA_T0 + 5000); // ler não é atividade
    $st = $t->ok($t->get('state', array('attempt' => $a), $v));
    ba_eq($st['lastActivity'], BA_T0 + 50);
    ba_eq($st['createdAt'], BA_T0);
    $t->at(BA_T0 + 6000);
    $t->ok($t->deliver($v, $a));
    ba_eq($t->ok($t->get('state', array('attempt' => $a), $v))['lastActivity'], BA_T0 + 6000, 'entregar também conta');
});

ba_test('retificação · chave muda: tentativa afetada, veredicto e resultado novos, histórico preservado, 2.ª execução sem efeito, aviso em history e review', function ($t) {
    ba_rg_setup($t);
    $t->at(BA_T0 + 100);
    list($v, $a) = ba_rg_deliver_basic($t);
    list($v2, $a2) = ba_rg_deliver_basic($t, null, 'A', array('A')); // outro aluno: 0001 errada e 0002 errada, sem relação com a chave mudada... (0002 não muda)
    $before = $t->ok($t->get('review', array('attempt' => $a), $v));
    ba_eq($before['result']['counts']['correct'], 2);
    ba_assert(!isset($before['result']['counts']['void']), 'sem void por omissão: o formato dos resultados não muda');
    ba_assert(!isset($before['retification']) && !isset($before['items'][0]['retified']), 'sem aviso antes de qualquer retificação');
    $oldKv = ba_rg_kv('baFX0001');
    ba_rg_set_key($t, 'baFX0001', array('C')); // a chave da pergunta 1 passa de B para C
    $newKv = ba_rg_kv('baFX0001');
    ba_assert($oldKv !== $newKv);

    // ensaio: não escreve nada além de ba_regrade_runs; devolve tentativas e perguntas afetadas por item
    $snap = ba_rg_snapshot();
    $t->at(BA_T0 + 200);
    $dry = ba_regrade_run(true);
    $snapAfter = ba_rg_snapshot();
    ba_eq($snapAfter, $snap, 'ensaio sem escritas nas tabelas de dados');
    ba_eq($dry['dryRun'], true);
    ba_eq($dry['changed'], 1, 'só um veredicto muda (o outro aluno errou com A e continua errado)');
    ba_eq($dry['keyUpdates'], 2, 'as duas posições mudam de versão da correção');
    ba_eq(count($dry['items']), 1);
    ba_eq($dry['items'][0]['itemId'], 'baFX0001');
    ba_eq($dry['items'][0]['attemptsTotal'], 2);
    $ats = $dry['items'][0]['attempts'];
    sort($ats);
    $exp = array($a, $a2);
    sort($exp);
    ba_eq($ats, $exp);
    ba_eq($dry['items'][0]['transitions'], array('correct>wrong' => 1));
    ba_eq(array($dry['items'][0]['positions'], $dry['items'][0]['changed'], $dry['items'][0]['unchanged']), array(2, 1, 1));
    ba_eq($t->count('SELECT COUNT(*) FROM ba_regrade_runs WHERE dry_run = 1'), 1);
    ba_eq($t->count('SELECT COUNT(*) FROM ba_regrades'), 0);

    // execução real
    $t->at(BA_T0 + 300);
    $r = ba_regrade_run(false);
    ba_eq($r['dryRun'], false);
    ba_eq($r['changed'], 1, 'só a primeira tentativa muda de veredicto: o outro aluno errou com A (continua errada)');
    ba_eq($r['attemptsChanged'], 1);
    ba_eq($r['keyUpdates'], 2, 'a versão da correção das duas posições é atualizada');
    $new = $t->ok($t->get('review', array('attempt' => $a), $v));
    ba_eq($new['items'][0]['verdict'], 'wrong');
    ba_eq($new['items'][1]['verdict'], 'correct', 'a 2.ª pergunta não mudou');
    ba_eq($new['result']['counts']['correct'], 1);
    ba_eq($new['result']['counts']['wrong'], 1);
    ba_eq($new['result']['points']['auto_scored'], 8);
    ba_eq($new['result']['items'][0]['verdict'], 'wrong');
    ba_eq($new['items'][0]['revChanged'], false, 'o rev corrigido é o atual');
    ba_eq(ba_val('SELECT key_version FROM ba_item_keys WHERE attempt_id = ? AND pos = 1', array($a)), $newKv);
    // a resposta e a data de entrega ficam
    ba_eq($new['items'][0]['answer'], $before['items'][0]['answer']);
    ba_eq($new['result']['deliveredAt'], $before['result']['deliveredAt']);
    // histórico preservado
    $h = ba_rows('SELECT * FROM ba_regrades');
    ba_eq(count($h), 1);
    ba_eq($h[0]['attempt_id'], $a);
    ba_eq((int)$h[0]['pos'], 1);
    ba_eq(array($h[0]['old_verdict'], $h[0]['new_verdict']), array('correct', 'wrong'));
    ba_eq(array($h[0]['old_key'], $h[0]['new_key']), array($oldKv, $newKv));
    ba_eq($h[0]['item_id'], 'baFX0001');
    ba_eq((int)$h[0]['at'], BA_T0 + 300);
    $ra = ba_rows('SELECT * FROM ba_regrade_attempts');
    ba_eq(count($ra), 1);
    ba_eq(json_decode($ra[0]['old_result'], true)['counts']['correct'], 2, 'resultado antigo guardado');
    ba_eq(json_decode($ra[0]['new_result'], true)['counts']['correct'], 1);
    ba_eq($t->count('SELECT COUNT(*) FROM ba_regrade_runs'), 2);
    // o outro aluno não foi tocado
    $o2 = $t->ok($t->get('review', array('attempt' => $a2), $v2));
    ba_assert(!isset($o2['retification']) && !isset($o2['items'][0]['retified']), 'sem aviso para quem não foi afetado');
    ba_eq($t->ok($t->get('history', array(), $v2))['attempts'][0]['retified'] ?? null, null);

    // aviso ao aluno
    $h = $t->ok($t->get('history', array(), $v));
    ba_eq($h['attempts'][0]['retified'], array('at' => BA_T0 + 300, 'changes' => 1));
    ba_eq($h['attempts'][0]['counts']['correct'], 1, 'o histórico mostra o resultado atualizado');
    ba_eq($new['retification']['at'], BA_T0 + 300);
    ba_eq($new['retification']['items'], array(array('pos' => 1, 'from' => 'correct', 'to' => 'wrong')));
    ba_eq($new['retification']['before']['counts']['correct'], 2);
    ba_eq($new['retification']['after']['counts']['correct'], 1);
    ba_eq($new['items'][0]['retified'], array('at' => BA_T0 + 300, 'from' => 'correct', 'to' => 'wrong'));
    ba_assert(!isset($new['items'][1]['retified']), 'só a pergunta afetada tem o aviso');
    // entregar outra vez devolve o resultado novo (idempotente)
    ba_eq($t->ok($t->deliver($v, $a))['counts']['correct'], 1);

    // 2.ª execução: sem efeito
    $snap = ba_rg_snapshot();
    $t->at(BA_T0 + 400);
    $r2 = ba_regrade_run(false);
    ba_eq(array($r2['changed'], $r2['attemptsChanged'], $r2['keyUpdates']), array(0, 0, 0));
    $snapAfter = ba_rg_snapshot();
    ba_eq($snapAfter, $snap, '2.ª execução não cria nem altera linhas (além do registo da execução)');
    ba_eq($t->count('SELECT COUNT(*) FROM ba_regrade_runs'), 3);
    ba_eq($t->count('SELECT COUNT(*) FROM ba_regrades'), 1);
});

ba_test('retificação · outra mudança de chave depois: o aviso junta a 1.ª correção e a atual', function ($t) {
    ba_rg_setup($t);
    list($v, $a) = ba_rg_deliver_basic($t);
    ba_rg_set_key($t, 'baFX0001', array('C'));
    $t->at(BA_T0 + 10);
    ba_regrade_run(false);
    ba_rg_set_key($t, 'baFX0001', array('B')); // volta à chave original (kh = outro rev, mesmo kh)
    $t->at(BA_T0 + 20);
    $r = ba_regrade_run(false);
    ba_eq($r['changed'], 1);
    $rv = $t->ok($t->get('review', array('attempt' => $a), $v));
    ba_eq($rv['items'][0]['verdict'], 'correct');
    ba_eq($rv['result']['counts']['correct'], 2);
    ba_eq($rv['retification']['at'], BA_T0 + 20);
    ba_eq($rv['retification']['items'], array(array('pos' => 1, 'from' => 'correct', 'to' => 'correct')), 'de certa a certa: o líquido não muda, mas o aviso existe');
    ba_eq($rv['retification']['before']['counts']['correct'], 2);
    ba_eq($t->count('SELECT COUNT(*) FROM ba_regrades'), 2, 'as duas retificações ficam no histórico');
});

ba_test('retificação · autoavaliação, papel e texto nunca são tocados; a mudança de uma pergunta de escolha não os altera', function ($t) {
    ba_rg_setup($t);
    $v = $t->visitor();
    $s = $t->start($v, array(array('baFX0001'), array('baFX0008')));
    $a = $s['attempt'];
    $t->ok($t->save($v, $a, 1, array('kind' => 'choice', 'sel' => array('B')), 1));
    $t->ok($t->save($v, $a, 2, array('kind' => 'text', 'text' => 'O meu texto sobre a pergunta.'), 2));
    $t->ok($t->deliver($v, $a));
    $w = $t->visitor();
    $s2 = $t->start($w, array(array('baFX0001'), array('baFX0008')));
    $t->ok($t->save($w, $s2['attempt'], 1, array('kind' => 'choice', 'sel' => array('B')), 1));
    $t->ok($t->save($w, $s2['attempt'], 2, array('kind' => 'paper'), 2));
    $t->ok($t->deliver($w, $s2['attempt']));
    $own = function () {
        return array(ba_rows('SELECT * FROM ba_attempt_items WHERE pos = 2 ORDER BY attempt_id'), ba_rows('SELECT * FROM ba_answers WHERE pos = 2 ORDER BY attempt_id'),
            ba_rows('SELECT * FROM ba_answer_text ORDER BY attempt_id, pos'), ba_rows('SELECT * FROM ba_item_keys WHERE pos = 2 ORDER BY attempt_id'));
    };
    $before = $own();
    ba_eq(count($before[0]), 2);
    // a pergunta 8 (autoavaliação) também muda de revisão e de kh no catálogo: continua intocada
    ba_rg_edit($t, 'baFX0008', 1, function (&$full) {
        $full['criterionHtml'] = '<p>Critério revisto</p>';
    });
    ba_rg_set_key($t, 'baFX0001', array('C'));
    $r = ba_regrade_run(false);
    ba_eq($r['changed'], 2, 'só as duas respostas de escolha');
    ba_eq($own(), $before, 'posições de autoavaliação (texto e papel), respostas, texto e versões da correção intactos');
    $rv = $t->ok($t->get('review', array('attempt' => $a), $v));
    ba_eq($rv['items'][1]['verdict'], 'pending');
    ba_eq($rv['result']['counts']['pending'], 1);
    ba_eq($t->ok($t->get('review', array('attempt' => $s2['attempt']), $w))['items'][1]['verdict'], 'paper');
});

ba_test('retificação · pergunta excluída fica void: sai do numerador e do denominador; se voltar a ser corrigível, volta a contar', function ($t) {
    ba_rg_setup($t);
    list($v, $a) = ba_rg_deliver_basic($t);
    $b = $t->ok($t->get('review', array('attempt' => $a), $v));
    ba_eq($b['result']['points']['auto_max'], 16);
    ba_rg_exclude($t, 'baFX0002');
    $r = ba_regrade_run(false);
    ba_eq($r['voided'], 1);
    ba_eq($r['changed'], 1);
    $rv = $t->ok($t->get('review', array('attempt' => $a), $v));
    ba_eq($rv['items'][1]['verdict'], 'void');
    ba_eq($rv['result']['counts']['void'], 1);
    ba_eq($rv['result']['counts']['correct'], 1);
    ba_eq($rv['result']['points']['auto_max'], 8, 'o denominador perde a pergunta anulada');
    ba_eq($rv['result']['points']['auto_scored'], 8);
    ba_eq($rv['retification']['items'], array(array('pos' => 2, 'from' => 'correct', 'to' => 'void')));
    $h = $t->ok($t->get('history', array(), $v));
    ba_eq($h['attempts'][0]['retified']['changes'], 1);
    // a estatística de família já não vê a pergunta anulada
    ba_eq($t->count("SELECT COUNT(*) FROM ba_first_answers WHERE family = 'baFX0002'"), 0, 'primeira resposta de uma pergunta anulada deixa de contar');
    // segunda execução: nada
    $r2 = ba_regrade_run(false);
    ba_eq(array($r2['changed'], $r2['voided']), array(0, 0));
    // volta a ser corrigível (a chave certa é A e C)
    ba_rg_edit($t, 'baFX0002', 1, function (&$full) {
        $full['eval'] = 'choice';
        $full['excl'] = array();
    });
    $r3 = ba_regrade_run(false);
    ba_eq($r3['changed'], 1);
    $rv = $t->ok($t->get('review', array('attempt' => $a), $v));
    ba_eq($rv['items'][1]['verdict'], 'correct');
    ba_assert(!isset($rv['result']['counts']['void']));
    ba_eq($rv['result']['points']['auto_max'], 16);
    ba_eq($t->count('SELECT COUNT(*) FROM ba_regrades WHERE attempt_id = ?', array($a)), 2);
});

ba_test('retificação · tentativa anterior à migração (sem ba_item_keys): compara graded_rev; sem mudança nada acontece', function ($t) {
    ba_rg_setup($t);
    list($v, $a) = ba_rg_deliver_basic($t);
    ba_exec('DELETE FROM ba_item_keys');
    $snap = ba_rg_snapshot();
    $r = ba_regrade_run(false);
    ba_eq(array($r['changed'], $r['keyUpdates'], $r['attemptsChanged']), array(0, 0, 0), 'graded_rev igual ao do catálogo: nada a fazer');
    ba_eq(ba_rg_snapshot(), $snap);
    ba_rg_set_key($t, 'baFX0001', array('C'));
    $r = ba_regrade_run(false);
    ba_eq($r['changed'], 1);
    ba_eq(ba_val('SELECT key_version FROM ba_item_keys WHERE attempt_id = ? AND pos = 1', array($a)), ba_rg_kv('baFX0001'), 'passa a ter versão registada');
    ba_eq(ba_val('SELECT old_key FROM ba_regrades WHERE attempt_id = ? AND pos = 1', array($a)), null, 'sem versão antiga conhecida');
    ba_eq($t->ok($t->get('review', array('attempt' => $a), $v))['items'][0]['verdict'], 'wrong');
});

/** Simulação de 12-quimica entregue: a1..a4 certas, c2 e c3 certas, c4 errada, b1 e b2 respondidas por escrito e autoavaliadas (15 e 20). */
function ba_rg_sim($t)
{
    $v = $t->visitor();
    $r = $t->ok($t->post('simulate', array('subject' => '12-quimica'), $v), 'simulate');
    $att = $r['attempt'];
    $seq = 0;
    $slots = array();
    foreach ($r['items'] as $it) {
        $slot = $it['slot']['id'];
        $slots[$slot] = array('pos' => $it['pos'], 'id' => $it['id']);
        if ($it['eval'] === 'choice') {
            $t->ok($t->save($v, $att, $it['pos'], array('kind' => 'choice', 'sel' => array($slot === 'c4' ? 'B' : 'A')), ++$seq));
        } elseif ($it['eval'] === 'self') {
            $t->ok($t->save($v, $att, $it['pos'], array('kind' => 'text', 'text' => 'Resposta ' . $slot), ++$seq));
        }
    }
    $t->ok($t->deliver($v, $att));
    $t->ok($t->post('selfassess', array('attempt' => $att, 'pos' => $slots['b1']['pos'], 'score' => 15), $v));
    $t->ok($t->post('selfassess', array('attempt' => $att, 'pos' => $slots['b2']['pos'], 'score' => 20), $v));
    return array($v, $att, $slots);
}

ba_test('retificação · simulação recalculada (escolha de k, melhores N, escala) com as regras congeladas; autoavaliações intactas', function ($t) {
    ba_rg_setup($t);
    list($v, $att, $slots) = ba_rg_sim($t);
    $b = $t->ok($t->get('review', array('attempt' => $att), $v));
    ba_eq($b['result']['simulation']['earned'], 83);
    ba_eq($b['result']['simulation']['scaled'], 16.6);
    $self = ba_rows('SELECT * FROM ba_selfassess WHERE attempt_id = ? ORDER BY pos', array($att));
    ba_eq(count($self), 2);
    // a chave de a1 muda: passa a errada
    ba_rg_set_key($t, $slots['a1']['id'], array('B'));
    $r = ba_regrade_run(false);
    ba_eq($r['changed'], 1);
    $rv = $t->ok($t->get('review', array('attempt' => $att), $v));
    $s = $rv['result']['simulation'];
    ba_eq($s['earned'], 75, '83 - 8');
    ba_eq($s['max'], 100);
    ba_eq($s['scaled'], 15.0);
    ba_eq($rv['result']['final']['score'], 75);
    ba_eq($s['chooseApplied'][0]['counted'], array('b1', 'b2'));
    ba_eq(ba_rows('SELECT * FROM ba_selfassess WHERE attempt_id = ? ORDER BY pos', array($att)), $self, 'autoavaliações intactas');
    // c4 passa a certa (respondeu B) e c3 a errada: melhores 2 de (8, 0, 8) = 16
    ba_rg_set_key($t, $slots['c4']['id'], array('B'));
    ba_rg_set_key($t, $slots['c3']['id'], array('B'));
    $r = ba_regrade_run(false);
    ba_eq($r['changed'], 2);
    $s = $t->ok($t->get('review', array('attempt' => $att), $v))['result']['simulation'];
    ba_eq($s['bestOfApplied']['counted'], array('c2', 'c4'), 'c3 caiu para 0; c4 subiu');
    ba_eq($s['earned'], 75, 'melhores 2 de (8, 0, 8) = 16 como antes');
    // anular a1 (excluída): sai da nota e do total, a escala usa o novo total
    ba_rg_exclude($t, $slots['a1']['id']);
    $r = ba_regrade_run(false);
    ba_eq($r['voided'], 1);
    $s = $t->ok($t->get('review', array('attempt' => $att), $v))['result']['simulation'];
    ba_eq($s['max'], 92);
    ba_eq($s['earned'], 75);
    ba_eq($s['scaled'], 16.3);
    $row = ba_attempt_rules_row($att);
    ba_eq($row['rules']['structure']['totalPoints'], 100, 'as regras congeladas não são reescritas');
    // revisão independente: uma autoavaliação depois da retificação não pode trazer de volta a pergunta anulada
    $sa = $t->ok($t->post('selfassess', array('attempt' => $att, 'pos' => $slots['b1']['pos'], 'score' => 15), $v));
    ba_eq(array($sa['simulation']['earned'], $sa['simulation']['max'], $sa['simulation']['scaled']), array(75, 92, 16.3), 'autoavaliar de novo mantém a anulação');
    $s = $t->ok($t->get('review', array('attempt' => $att), $v))['result']['simulation'];
    ba_eq(array($s['max'], $s['scaled']), array(92, 16.3), 'o resultado guardado também');
});

ba_test('retificação · CLI regrade: --dry-run --json não escreve; --json aplica; sem opções imprime totais', function ($t) {
    ba_rg_setup($t);
    list($v, $a) = ba_rg_deliver_basic($t);
    ba_rg_set_key($t, 'baFX0001', array('C'));
    $cli = dirname(__DIR__, 2) . '/lib/cli.php';
    $run = function ($args) use ($cli) {
        $out = array();
        $code = 0;
        exec(escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg($cli) . ' ' . $args . ' 2>&1', $out, $code);
        return array($code, implode("\n", $out));
    };
    $snap = ba_rg_snapshot();
    $d = $run('regrade --dry-run --json');
    ba_eq($d[0], 0, $d[1]);
    $j = json_decode($d[1], true);
    ba_assert(is_array($j), 'JSON inválido: ' . $d[1]);
    ba_eq($j['dryRun'], true);
    ba_eq($j['changed'], 1);
    ba_eq($j['items'][0]['itemId'], 'baFX0001');
    ba_eq($j['items'][0]['transitions'], array('correct>wrong' => 1));
    ba_assert(strpos($d[1], 'SOLUCAO') === false && strpos($d[1], $v) === false, 'sem conteúdo nem identificadores de dono');
    ba_eq(ba_rg_snapshot(), $snap, 'ensaio sem escritas');
    $r = $run('regrade --json');
    ba_eq($r[0], 0, $r[1]);
    $j = json_decode($r[1], true);
    ba_eq($j['dryRun'], false);
    ba_eq($j['attemptsChanged'], 1);
    ba_eq($t->count('SELECT COUNT(*) FROM ba_regrades'), 1);
    $p = $run('regrade');
    ba_eq($p[0], 0, $p[1]);
    ba_assert(strpos($p[1], 'posições com correção alterada: 0') !== false, $p[1]);
    $s = $run('stats-suspects --json');
    ba_eq($s[0], 0, $s[1]);
    ba_assert(is_array(json_decode($s[1], true)), $s[1]);
});

ba_test('retificação · as estatísticas só são reconstruídas para as famílias afetadas', function ($t) {
    ba_rg_setup($t);
    $verd = function ($fam, $correct, $i) use ($t) {
        $v = $t->visitor();
        $s = $t->start($v, array(array($fam)));
        $t->ok($t->save($v, $s['attempt'], 1, array('kind' => 'choice', 'sel' => array($correct ? 'A' : 'B')), 1));
        $t->ok($t->deliver($v, $s['attempt']));
    };
    for ($i = 0; $i < 3; $i++) {
        $verd('baFX0101', true, $i);
        $verd('baFX0102', true, $i);
    }
    ba_eq($t->count("SELECT correct FROM ba_family_stats WHERE family = 'baFX0101'"), 3);
    ba_exec("UPDATE ba_family_stats SET correct = 1 WHERE family = 'baFX0102'"); // marca: não pode ser reconstruída
    ba_rg_set_key($t, 'baFX0101', array('B'));
    $r = ba_regrade_run(false);
    ba_eq($r['families'], 1);
    ba_eq($t->count("SELECT COUNT(*) FROM ba_family_stats WHERE family = 'baFX0101' AND key_version = ? AND correct = 0 AND participants = 3", array(ba_rg_kv('baFX0101'))), 1, 'reconstruída com a nova versão');
    ba_eq($t->count("SELECT correct FROM ba_family_stats WHERE family = 'baFX0102'"), 1, 'família não afetada ficou como estava');
});

// --- ronda 5b: recuperação das estatísticas, privacidade (conta), void em simulação e disciplina em falta ---------------

ba_test('retificação · se a reconstrução das estatísticas falhar, a execução seguinte (real) recupera com reconstrução completa', function ($t) {
    ba_rg_setup($t);
    for ($i = 0; $i < 3; $i++) {
        ba_rg_deliver_basic($t);
    }
    ba_eq($t->count("SELECT correct FROM ba_family_stats WHERE family = 'baFX0001'"), 3);
    ba_rg_set_key($t, 'baFX0001', array('C'));
    $GLOBALS['ba_test_fail_regrade_stats'] = true;
    $threw = false;
    try {
        ba_regrade_run(false);
    } catch (Exception $e) {
        $threw = true;
    }
    $GLOBALS['ba_test_fail_regrade_stats'] = false;
    ba_assert($threw, 'a falha injetada tem de rebentar a execução');
    ba_eq($t->count('SELECT COUNT(*) FROM ba_regrade_runs WHERE dry_run = 0 AND finished_at IS NULL'), 1, 'execução por acabar');
    ba_eq($t->count("SELECT correct FROM ba_family_stats WHERE family = 'baFX0001'"), 3, 'estatísticas ainda com a chave antiga');
    // ensaio: não recupera, mas avisa
    $d = ba_regrade_run(true);
    ba_eq($d['pendingRecoveryRuns'], 1);
    ba_eq($t->count('SELECT COUNT(*) FROM ba_regrade_runs WHERE dry_run = 0 AND finished_at IS NULL'), 1);
    // execução real: já não há nada a retificar, mas a recuperação reconstrói tudo
    $r = ba_regrade_run(false);
    ba_eq($r['changed'], 0);
    ba_eq($r['recoveredRuns'], 1);
    ba_eq($r['statsFullRebuild'], true);
    ba_eq($t->count("SELECT COUNT(*) FROM ba_family_stats WHERE family = 'baFX0001' AND correct = 0 AND participants = 3"), 1, 'estatísticas com a chave nova');
    ba_eq($t->count('SELECT COUNT(*) FROM ba_regrade_runs WHERE dry_run = 0 AND finished_at IS NULL'), 0);
    $r = ba_regrade_run(false);
    ba_eq(array($r['recoveredRuns'], $r['statsFullRebuild']), array(0, false), 'só recupera uma vez');
});

/** Pedido com sessão (cookie) a começar, responder e entregar uma tentativa de uma pergunta. */
function ba_rg_user_attempt($t, $cookie, $id, $sel)
{
    $s = ba_tc_post($t, 'start', array('subject' => BA_RG_SUBJ, 'mode' => 'treino', 'items' => array(array('id' => $id, 'v' => 1)), 'meta' => array('t' => 'x')), $cookie);
    ba_assert($s[0] === 200, 'start ' . json_encode($s[1]));
    $a = $s[1]['attempt'];
    ba_assert(ba_tc_post($t, 'save', array('attempt' => $a, 'pos' => 1, 'answer' => array('kind' => 'choice', 'sel' => array($sel)), 'seq' => 1), $cookie)[0] === 200);
    ba_assert(ba_tc_post($t, 'deliver', array('attempt' => $a, 'deliverKey' => 'k' . $a), $cookie)[0] === 200);
    return $a;
}

function ba_rg_owner_of_email($email)
{
    return ba_val('SELECT o.id FROM ba_owners o JOIN ba_users u ON u.id = o.user_id WHERE u.email = ?', array($email));
}

ba_test('retificação · apagar a conta apaga também chaves, retificações e primeiras respostas do dono; o aluno deixa logo de contar nos agregados', function ($t) {
    ba_rg_setup($t, array('cookie_secure' => false));
    list($c, $email) = ba_tc_user($t);
    $a = ba_rg_user_attempt($t, $c, 'baFX0001', 'B');
    $owner = ba_rg_owner_of_email($email);
    list($v, $va) = ba_rg_deliver_basic($t); // outro dono (visitante) com a mesma família
    ba_rg_set_key($t, 'baFX0001', array('C'));
    ba_regrade_run(false);
    ba_eq($t->count('SELECT COUNT(*) FROM ba_regrades WHERE attempt_id = ?', array($a)), 1, 'preparação: retificação da conta');
    ba_eq($t->count('SELECT COUNT(*) FROM ba_regrade_attempts WHERE attempt_id = ?', array($a)), 1);
    ba_eq($t->count('SELECT COUNT(*) FROM ba_item_keys WHERE attempt_id = ?', array($a)), 1);
    ba_eq($t->count('SELECT COUNT(*) FROM ba_first_answers WHERE owner_id = ?', array($owner)), 1);
    ba_eq($t->count('SELECT COUNT(*) FROM ba_owner_quality WHERE owner_id = ?', array($owner)), 1);
    $fam = ba_row("SELECT participants, correct FROM ba_family_stats WHERE family = 'baFX0001'");
    ba_eq((int)$fam['participants'], 2);
    ba_exec('INSERT INTO ba_item_first (owner_id, family, correct, at) VALUES (?,?,?,?)', array($owner, 'baFX0001', 1, 1)); // resíduo da migração 6
    $d = ba_tc_post($t, 'account_delete', array('confirm' => 'APAGAR'), $c);
    ba_eq($d[0], 200);
    foreach (array('ba_item_keys', 'ba_regrades', 'ba_regrade_attempts') as $tb) {
        ba_eq($t->count('SELECT COUNT(*) FROM ' . $tb . ' WHERE attempt_id = ?', array($a)), 0, $tb);
    }
    ba_eq($t->count('SELECT COUNT(*) FROM ba_first_answers WHERE owner_id = ?', array($owner)), 0, 'primeiras respostas');
    ba_eq($t->count('SELECT COUNT(*) FROM ba_owner_quality WHERE owner_id = ?', array($owner)), 0, 'qualidade do dono');
    ba_eq($t->count('SELECT COUNT(*) FROM ba_item_keys WHERE attempt_id = ?', array($va)), 3, 'o outro dono fica intacto');
    ba_eq($t->count('SELECT COUNT(*) FROM ba_regrade_attempts WHERE attempt_id = ?', array($va)), 1);
    // revisão independente: o aluno apagado deixa logo de contar nos agregados (e no mínimo de participantes)
    ba_eq((int)ba_val("SELECT participants FROM ba_family_stats WHERE family = 'baFX0001'"), 1, 'agregado sem o aluno apagado');
    ba_eq($t->count('SELECT COUNT(*) FROM ba_item_first WHERE owner_id = ?', array($owner)), 0, 'tabela antiga ba_item_first sem o dono');
    ba_stats_rebuild();
    ba_eq((int)ba_val("SELECT participants FROM ba_family_stats WHERE family = 'baFX0001'"), 1, 'a reconstrução dá o mesmo');
});

ba_test('retificação · importar o visitante para a conta passa as primeiras respostas para a conta (a mais antiga ganha)', function ($t) {
    ba_rg_setup($t, array('cookie_secure' => false));
    list($c, $email) = ba_tc_user($t);
    $t->at(BA_T0 + 100);
    $acc2 = ba_rg_user_attempt($t, $c, 'baFX0002', 'A'); // a conta responde a 0002 primeiro (mais antigo)
    $owner = ba_rg_owner_of_email($email);
    $v = $t->visitor();
    $t->at(BA_T0 + 200);
    $s = $t->start($v, array(array('baFX0001'), array('baFX0002'), array('baFX0101')));
    foreach (array(1 => 'B', 2 => 'A', 3 => 'A') as $p => $sel) {
        $t->ok($t->save($v, $s['attempt'], $p, array('kind' => 'choice', 'sel' => array($sel)), $p));
    }
    $t->ok($t->deliver($v, $s['attempt']));
    $t->at(BA_T0 + 300);
    $acc3 = ba_rg_user_attempt($t, $c, 'baFX0101', 'B'); // 0003: a conta é mais recente que o visitante
    $visOwner = ba_val('SELECT owner_id FROM ba_attempts WHERE id = ?', array($s['attempt']));
    ba_eq($t->count("SELECT COUNT(*) FROM ba_first_answers WHERE owner_id = ?", array($visOwner)), 3);
    ba_eq((int)ba_val("SELECT participants FROM ba_family_stats WHERE family = 'baFX0002'"), 2);
    $r = ba_tc_post($t, 'import', array('consent' => true), $c, $v);
    ba_eq($r[1]['moved'], 1);
    ba_eq($t->count("SELECT COUNT(*) FROM ba_first_answers WHERE owner_id = ?", array($visOwner)), 0, 'nada fica com o dono antigo');
    ba_eq($t->count("SELECT COUNT(*) FROM ba_first_answers WHERE owner_id = ?", array($owner)), 3, 'uma por família');
    ba_eq(ba_val("SELECT attempt_id FROM ba_first_answers WHERE owner_id = ? AND family = 'baFX0002'", array($owner)), $acc2, 'a mais antiga (da conta) fica');
    ba_eq(ba_val("SELECT attempt_id FROM ba_first_answers WHERE owner_id = ? AND family = 'baFX0101'", array($owner)), $s['attempt'], 'aqui a do visitante era mais antiga');
    ba_eq(ba_val("SELECT attempt_id FROM ba_first_answers WHERE owner_id = ? AND family = 'baFX0001'", array($owner)), $s['attempt']);
    ba_eq((int)ba_val("SELECT participants FROM ba_family_stats WHERE family = 'baFX0002'"), 1, 'o mesmo aluno deixa de contar duas vezes');
    ba_eq((int)ba_val("SELECT participants FROM ba_family_stats WHERE family = 'baFX0001'"), 1);
    // reconstruir confirma o estado incremental
    $snap = ba_rows('SELECT owner_id, family, attempt_id FROM ba_first_answers ORDER BY family');
    ba_stats_rebuild();
    ba_eq(ba_rows('SELECT owner_id, family, attempt_id FROM ba_first_answers ORDER BY family'), $snap);
});

function ba_rg_sim_items($structure, $order, $verdicts)
{
    $pts = array();
    foreach ($structure['groups'] as $g) {
        foreach ($g['slots'] as $s) {
            $pts[$s['id']] = (float)$s['points'];
        }
    }
    $items = array();
    foreach ($order as $i => $sid) {
        $items[] = array('pos' => $i + 1, 'verdict' => isset($verdicts[$sid]) ? $verdicts[$sid] : 'correct', 'points' => $pts[$sid]);
    }
    return $items;
}

ba_test('retificação · void em simulação: escolha k de n (também o slot escolhido), melhores N, tudo anulado', function ($t) {
    ba_sm_setup($t);
    $s = ba_sm_structure();
    $order = array('a1', 'a2', 'a3', 'a4', 'b1', 'b2', 'b3', 'c1', 'c2', 'c3', 'c4');
    $rules = array('rules' => array('structure' => $s, 'order' => $order));
    $self = array(5 => 20, 6 => 20, 7 => 20); // b1, b2, b3 autoavaliadas com 20
    $run = function ($verdicts) use ($s, $order, $rules, $self) {
        $items = ba_rg_sim_items($s, $order, array_merge(array('b1' => 'pending', 'b2' => 'pending', 'b3' => 'pending', 'c4' => 'wrong'), $verdicts));
        $r = ba_regrade_apply_sim(array('attempt' => 'x'), $rules, $items, $self, false);
        return $r;
    };
    $base = $run(array());
    ba_eq(array($base['simulation']['earned'], $base['simulation']['max'], $base['simulation']['scaled']), array(100, 100, 20), 'sem void: 32 + 40 + 12 + 16');
    ba_eq($base['simulation']['chooseApplied'][0]['counted'], array('b1', 'b2'));
    // anular o slot escolhido b1: o conjunto passa a b2 e b3; o total mantém-se (k = 2 de 2)
    $r = $run(array('b1' => 'void'));
    ba_eq($r['simulation']['chooseApplied'][0]['counted'], array('b2', 'b3'));
    ba_eq(array($r['simulation']['earned'], $r['simulation']['max']), array(100, 100));
    // anular b1 e b2: sobra um slot, k baixa para 1 e o total perde 20
    $r = $run(array('b1' => 'void', 'b2' => 'void'));
    ba_eq($r['simulation']['chooseApplied'][0]['counted'], array('b3'));
    ba_eq(array($r['simulation']['earned'], $r['simulation']['max'], $r['simulation']['scaled']), array(80, 80, 20));
    // anular os três: o grupo deixa de contar (40 pontos a menos)
    $r = $run(array('b1' => 'void', 'b2' => 'void', 'b3' => 'void'));
    ba_eq(array($r['simulation']['earned'], $r['simulation']['max']), array(60, 60));
    // melhores N: anular c2 mantém 2 de 2 (c3 8 + c4 0)
    $r = $run(array('c2' => 'void'));
    ba_eq($r['simulation']['bestOfApplied']['counted'], array('c3', 'c4'));
    ba_eq(array($r['simulation']['earned'], $r['simulation']['max']), array(92, 100));
    // anular c2 e c3: N baixa para 1, o total perde 8
    $r = $run(array('c2' => 'void', 'c3' => 'void'));
    ba_eq($r['simulation']['bestOfApplied']['counted'], array('c4'));
    ba_eq(array($r['simulation']['earned'], $r['simulation']['max']), array(84, 92));
    // slot isolado (c1, 12 pontos)
    $r = $run(array('c1' => 'void'));
    ba_eq(array($r['simulation']['earned'], $r['simulation']['max']), array(88, 88));
    // as regras de entrada não são alteradas
    ba_eq($rules['rules']['structure'], $s);
    // todas as posições anuladas: sem total, sem escala, com explicação
    $all = array();
    foreach ($order as $sid) {
        $all[$sid] = 'void';
    }
    $r = $run($all);
    ba_eq($r['simulation']['max'], 0);
    ba_eq($r['simulation']['earned'], 0);
    ba_eq($r['simulation']['scaled'], null);
    ba_eq($r['simulation']['allVoid'], true);
    ba_assert(is_string($r['simulation']['note']) && $r['simulation']['note'] !== '', 'explicação');
    ba_eq($r['final']['max'], 0);
    ba_eq($r['final']['scaled'], null);
    ba_assert(strpos(json_encode($r), 'e-9') === false && strpos(json_encode($r), '1.0E-9') === false, 'sem o total fictício');
});

ba_test('retificação · disciplina que desaparece do catálogo é contada em missing e reportada', function ($t) {
    ba_rg_setup($t);
    $v = $t->visitor();
    $s = $t->start($v, array(array('baFX0201'), array('baFX0202')), '12-portugues');
    $t->ok($t->save($v, $s['attempt'], 1, array('kind' => 'text', 'text' => 'Texto.'), 1));
    $t->ok($t->save($v, $s['attempt'], 2, array('kind' => 'choice', 'sel' => array('D')), 2));
    $t->ok($t->deliver($v, $s['attempt']));
    ba_rg_deliver_basic($t);
    $cf = $t->dir . '/cat/catalogo.json';
    $c = json_decode(file_get_contents($cf), true);
    $c['subjects'] = array_values(array_filter($c['subjects'], function ($x) {
        return $x['id'] !== '12-portugues';
    }));
    file_put_contents($cf, json_encode($c, BA_RG_FLAGS));
    ba_catalog_reset();
    $r = ba_regrade_run(true);
    ba_eq($r['missing'], 1, 'só a posição corrigida automaticamente');
    ba_eq($r['missingSubjects'], array('12-portugues' => 1));
    ba_eq($r['checked'], 2, 'as outras disciplinas continuam a ser verificadas');
    $cli = dirname(__DIR__, 2) . '/lib/cli.php';
    $out = array();
    exec(escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg($cli) . ' regrade --dry-run 2>&1', $out, $code);
    ba_assert(strpos(implode("\n", $out), '12-portugues') !== false, implode("\n", $out));
});

ba_test('retificação · stats-rebuild completo limpa as tabelas antigas da migração 6 (já não usadas, com dados por dono)', function ($t) {
    ba_rg_setup($t);
    ba_exec('INSERT INTO ba_item_first (owner_id, family, correct, at) VALUES (?,?,?,?)', array('dono-antigo', 'baFX0001', 1, 1));
    ba_exec('INSERT INTO ba_item_stats (family, subject, participants, correct, updated_at) VALUES (?,?,?,?,?)', array('baFX0001', '12-matematica-a', 1, 1, 1));
    ba_stats_rebuild();
    ba_eq(array($t->count('SELECT COUNT(*) FROM ba_item_first'), $t->count('SELECT COUNT(*) FROM ba_item_stats')), array(0, 0));
});
