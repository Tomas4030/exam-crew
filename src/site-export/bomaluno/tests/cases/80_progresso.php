<?php
// Ronda 5 · C17: progresso por disciplina (`progress`) e plano diário (`plan`), mais as mudanças do estudo (sem repetições
// recentes, revisões limitadas por dia, `recommend` coerente com o primeiro bloco do plano).
// Catálogo: o de estudo (12-matematica-a, 26 perguntas utilizáveis), com programa de 2027 (temas elegíveis a1 e g1), uma pergunta
// mista (baES0015: a1 + a2) e a versão da correção `kh` em todos os itens. Depende dos auxiliares de 10_estudo.php.
//
// Comunidade (C15): `ba_community_rates()` é do agente PHP-integridade. Se ainda não existir quando estes testes correm, define-se
// aqui um substituto que devolve as taxas indicadas pelo teste (BA_PR_COMM_STUB) e o teste dos dados reais (migração 7) não se executa.

require_once __DIR__ . '/../fixtures/estudo/make.php';

if (!function_exists('ba_community_rates')) {
    define('BA_PR_COMM_STUB', true);
    function ba_community_rates(array $families)
    {
        $g = isset($GLOBALS['ba_pr_rates']) ? $GLOBALS['ba_pr_rates'] : array();
        $o = array();
        foreach ($families as $f) {
            if (isset($g[$f])) {
                $o[$f] = $g[$f];
            }
        }
        return $o;
    }
}

const BA_PR_DAY = 86400;
const BA_PR_MAT = '12-matematica-a';

function ba_pr_structure()
{
    return array('version' => 1, 'synthetic' => true, 'durationMin' => 90, 'toleranceMin' => 5, 'totalPoints' => 20,
        'scale' => array('max' => 20, 'decimals' => 1), 'materials' => array('Calculadora (ensaio)'),
        'groups' => array(
            array('id' => 'g1', 'label' => 'Grupo I', 'slots' => array(
                array('id' => 'a1', 'points' => 5, 'fmt' => 'escolha', 'eval' => array('choice'), 'topics' => array('a1', 'g1')),
                array('id' => 'a2', 'points' => 5, 'fmt' => 'escolha', 'eval' => array('choice'), 'topics' => array('a1', 'g1')),
                array('id' => 'a3', 'points' => 5, 'fmt' => 'escolha', 'eval' => array('choice'), 'topics' => array('a1', 'g1')),
            )),
            array('id' => 'g2', 'label' => 'Grupo II', 'slots' => array(
                array('id' => 'b1', 'points' => 5, 'fmt' => 'escrita', 'eval' => array('self'), 'topics' => array('a1', 'g1')),
            )),
        ));
}

/**
 * Base nova com o catálogo de estudo + programa 2027 (a1, g1) com simulação sintética. $extra: nº de perguntas utilizáveis a
 * acrescentar (medição de desempenho).
 */
function ba_pr_setup($t, $over = array(), $extra = 0, $mut = null)
{
    $dir = $t->dir . '/cat';
    ba_es_make_catalog($dir);
    $f = $dir . '/disciplinas/' . BA_PR_MAT . '.json';
    $j = json_decode(file_get_contents($f), true);
    $tpl = $j['items'][0];
    foreach ($j['items'] as $i => $it) {
        $j['items'][$i]['kh'] = 'khTEST1';
        if ($it['id'] === 'baES0015') {
            $j['items'][$i]['topics'] = array('a1', 'a2');
        }
    }
    $cyc = array('a1', 'a2', 'g1', 'p1');
    for ($k = 1; $k <= $extra; $k++) {
        $x = $tpl;
        $x['id'] = 'baXP' . sprintf('%04d', $k);
        $x['topics'] = array($cyc[$k % 4]);
        $x['file'] = 'prova-2024';
        $x['year'] = 2024;
        $x['number'] = 100 + $k;
        $x['kh'] = 'khTEST1';
        $j['items'][] = $x;
    }
    if ($mut) {
        $j = $mut($j);
    }
    file_put_contents($f, json_encode($j, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
    $cf = $dir . '/catalogo.json';
    $c = json_decode(file_get_contents($cf), true);
    $c['programs']['635'] = array('years' => array('2027' => array('year' => 2027, 'status' => 'simulacao_validada',
        'approvedAt' => '2026-12-01T00:00:00Z', 'fromSnapshot' => false, 'rulesVersion' => 'pr635v1',
        'eligibleTopics' => array('a1', 'g1'), 'excludedTopics' => array(), 'simulation' => ba_pr_structure(), 'simulationCheck' => null)));
    file_put_contents($cf, json_encode($c, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
    $t->setup(array_merge(array('catalog_dir' => $dir, 'allow_synthetic_simulation' => true), $over));
    ba_exec('DELETE FROM ba_saved');
    $GLOBALS['ba_pr_rates'] = array();
}

function ba_pr_progress($t, $v, $q = array())
{
    return $t->ok($t->get('progress', array_merge(array('subject' => BA_PR_MAT), $q), $v), 'progress');
}

function ba_pr_plan($t, $v, $q = array())
{
    return $t->ok($t->get('plan', array_merge(array('subject' => BA_PR_MAT), $q), $v), 'plan');
}

function ba_pr_topic($p, $id)
{
    foreach ($p['coverage']['topics'] as $x) {
        if ($x['id'] === $id) {
            return $x;
        }
    }
    return null;
}

function ba_pr_kinds($plan)
{
    return array_column($plan['blocks'], 'kind');
}

function ba_pr_block($plan, $kind)
{
    foreach ($plan['blocks'] as $b) {
        if ($b['kind'] === $kind) {
            return $b;
        }
    }
    return null;
}

function ba_pr_skipped($plan, $kind)
{
    foreach ($plan['skipped'] as $s) {
        if ($s['kind'] === $kind) {
            return $s['why'];
        }
    }
    return null;
}

/** Faz o `select` do pedido de um bloco e devolve os ids (a seleção tem de resultar). */
function ba_pr_ids($t, $v, $block)
{
    $r = $t->ok($t->post('select', $block['request'], $v), 'select do bloco ' . $block['kind']);
    ba_eq($r['enough'], true, 'o pedido do bloco ' . $block['kind'] . ' tem de resultar');
    return ba_es_ids($r);
}

/** Taxas da comunidade: família => array(participantes, certas à primeira). Substituto ou linhas da migração 7. */
function ba_pr_community($t, $map)
{
    if (defined('BA_PR_COMM_STUB')) {
        $o = array();
        foreach ($map as $f => $x) {
            $raw = $x[1] / $x[0];
            $o[$f] = array('rate' => $raw, 'raw' => $raw, 'participants' => $x[0], 'level' => ba_difficulty_level($raw),
                'suspect' => ($raw <= 0.05 || $raw >= 0.98), 'keyVersion' => 'khTEST1');
        }
        $GLOBALS['ba_pr_rates'] = $o;
        return;
    }
    foreach ($map as $f => $x) {
        ba_exec('INSERT INTO ba_family_stats (family, key_version, subject, participants, correct, updated_at) VALUES (?,?,?,?,?,?)',
            array($f, 'khTEST1', BA_PR_MAT, $x[0], $x[1], BA_T0));
        for ($i = 0; $i < $x[0]; $i++) {
            ba_exec('INSERT INTO ba_first_answers (owner_id, family, subject, key_version, correct, attempt_id, pos, at, qualified, reason)
                     VALUES (?,?,?,?,?,?,?,?,?,?)', array('o' . $f . $i, $f, BA_PR_MAT, 'khTEST1', $i < $x[1] ? 1 : 0, 'a' . $i, 1, BA_T0, 1, null));
        }
    }
}

/** recommend tem de ser o primeiro bloco do plano (kind equivalente e, quando é uma sessão a começar, o mesmo pedido). */
function ba_pr_coherent($t, $v, $minutes = null)
{
    $plan = ba_pr_plan($t, $v);
    $rec = $t->ok($t->get('recommend', array('subject' => BA_PR_MAT), $v), 'recommend');
    if (!$plan['blocks']) {
        ba_eq($rec['kind'], 'nenhuma');
        return $rec;
    }
    $b = $plan['blocks'][0];
    $map = array('continuar' => 'continuar', 'revisoes' => 'revisoes', 'recuperar' => 'dificuldades', 'cobertura' => 'cobertura',
        'novas_tema' => 'novas', 'simulacao' => 'simulacao');
    ba_eq($rec['kind'], $map[$b['kind']], 'recommend segue o primeiro bloco');
    if ($b['kind'] === 'novas_tema') {
        ba_eq($rec['request'], $b['request'], 'mesmo pedido');
        ba_eq($rec['reason'], $b['reason']);
    }
    if (in_array($b['kind'], array('recuperar', 'cobertura'), true)) {
        // a mesma intenção (âmbito, temas, origem), alargada até 10 perguntas no botão principal (H9)
        $strip = function ($r) {
            unset($r['n'], $r['seed']);
            return $r;
        };
        ba_eq($strip($rec['request']), $strip($b['request']), 'mesmo pedido, salvo o número');
        ba_assert($rec['n'] >= $b['n'] && $rec['n'] <= 10, 'n do botão principal: ' . $rec['n']);
        ba_eq($rec['request']['n'], $rec['n']);
    }
    return $rec;
}

// ---------------------------------------------------------------------------------------------------------------------

ba_test('80 · sem histórico: totais a zero, todos os temas sem_dados com denominador real, plano de perguntas novas', function ($t) {
    ba_pr_setup($t);
    $v = $t->visitor();
    $p = ba_pr_progress($t, $v);
    ba_eq($p['subject'], BA_PR_MAT);
    ba_eq($p['scope'], array('kind' => 'programa', 'year' => 2027, 'rulesVersion' => 'pr635v1'));
    ba_eq($p['totals'], array('attempts' => 0, 'delivered' => 0, 'answered' => 0, 'autoGraded' => 0, 'firstTry' => array('correct' => 0, 'total' => 0),
        'pending' => 0, 'simulations' => 0));
    ba_eq(array_column($p['coverage']['topics'], 'id'), array('a1', 'g1'));
    ba_eq(array_column($p['coverage']['topics'], 'available'), array(7, 6));
    ba_eq(array_column($p['coverage']['topics'], 'state'), array('sem_dados', 'sem_dados'));
    ba_eq($p['coverage']['covered'], 0);
    ba_eq($p['coverage']['total'], 2);
    ba_eq(ba_pr_topic($p, 'a1')['why'], 'Ainda não viste nenhuma das 7 perguntas deste tema.');
    ba_eq(ba_pr_topic($p, 'a1')['lastAt'], null);
    ba_eq(array($p['strengths'], $p['weaknesses'], $p['scores'], $p['mostMissed']), array(array(), array(), array(), array()));
    ba_eq($p['communityHard'], null);
    ba_eq($p['comparison'], null);
    ba_assert(in_array('Ainda não há dados suficientes da comunidade.', $p['notes'], true), 'nota da comunidade');
    $plan = ba_pr_plan($t, $v);
    ba_eq($plan['date'], '2027-01-01');
    ba_eq($plan['minutes'], 25);
    ba_eq(ba_pr_kinds($plan), array('novas_tema'));
    $b = $plan['blocks'][0];
    ba_eq($b['n'], 10);
    ba_eq($b['request']['source'], 'novas');
    ba_eq($b['request']['scope'], 'programa');
    ba_eq($b['request']['year'], 2027);
    ba_assert(strpos($b['reason'], 'Perguntas novas') === 0 && $b['minutes'] > 0 && $b['minutes'] <= 25, json_encode($b));
    ba_eq(count(ba_pr_ids($t, $v, $b)), 10);
    ba_assert(ba_pr_skipped($plan, 'simulacao') !== null, 'a simulação é explicada em skipped');
    ba_pr_coherent($t, $v);
    ba_assert(!ba_find_leaks($p) && !ba_find_leaks($plan), 'fuga');
});

ba_test('80 · denominadores reais: programa (todos os temas elegíveis), estudo livre, outra disciplina; o item misto fica de fora', function ($t) {
    ba_pr_setup($t);
    $v = $t->visitor();
    // programa 2027: a1 = 8 perguntas menos a mista (0015) = 7; g1 = 6
    $p = ba_pr_progress($t, $v);
    ba_eq(array_column($p['coverage']['topics'], 'available'), array(7, 6));
    ba_assert(strpos(implode(' ', $p['notes']), '1 pergunta mistura temas dentro e fora do programa de 2027') !== false, json_encode($p['notes']));
    // ano sem programa: estudo livre, todas as utilizáveis (a mista conta nos dois temas; a excluída nunca)
    $l = ba_pr_progress($t, $v, array('year' => 2030));
    ba_eq($l['scope'], array('kind' => 'livre'));
    ba_eq(array_column($l['coverage']['topics'], 'id'), array('a1', 'a2', 'g1', 'p1', 'x1'));
    ba_eq(array_column($l['coverage']['topics'], 'available'), array(8, 7, 6, 5, 1));
    // disciplina sem programa
    $f = $t->ok($t->get('progress', array('subject' => '12-fisica'), $v), 'fisica');
    ba_eq($f['scope'], array('kind' => 'livre'));
    ba_eq(array_column($f['coverage']['topics'], 'available'), array(7));
    $t->err($t->get('progress', array('subject' => 'nao-existe'), $v), 404, 'disciplina_inexistente');
});

ba_test('80 · estados forte, fraco e em_curso com a evidência mínima, e o porquê com números', function ($t) {
    ba_pr_setup($t);
    $v = $t->visitor();
    ba_es_attempt($t, $v, BA_T0, array('baES0001' => 'A', 'baES0002' => 'A', 'baES0011' => 'A', 'baES0024' => 'A', 'baES0004' => 'B',
        'baES0003' => 'A', 'baES0012' => 'B'));
    ba_es_attempt($t, $v, BA_T0 + BA_PR_DAY, array('baES0028' => 'A', 'baES0032' => 'B', 'baES0013' => 'B', 'baES0022' => 'B',
        'baES0026' => 'B', 'baES0021' => 'A', 'baES0025' => 'B'));
    $t->at(BA_T0 + 2 * BA_PR_DAY);
    $p = ba_pr_progress($t, $v);
    $a1 = ba_pr_topic($p, 'a1');
    ba_eq($a1['state'], 'forte');
    ba_eq($a1['why'], '5 de 6 certas à primeira, em 2 sessões (83 %).');
    ba_eq(array($a1['available'], $a1['seen'], $a1['firstTry'], $a1['lastAt']), array(7, 6, array('correct' => 5, 'total' => 6), BA_T0 + BA_PR_DAY));
    $g1 = ba_pr_topic($p, 'g1');
    ba_eq($g1['state'], 'fraco');
    ba_eq($g1['why'], '0 de 4 certas à primeira, em 2 sessões (0 %).');
    ba_eq(array($p['strengths'], $p['weaknesses']), array(array('a1'), array('g1')));
    ba_eq($p['coverage']['covered'], 2);
    ba_eq($p['totals'], array('attempts' => 2, 'delivered' => 2, 'answered' => 14, 'autoGraded' => 14, 'firstTry' => array('correct' => 7, 'total' => 14),
        'pending' => 0, 'simulations' => 0));
    // estudo livre: a2 fica no meio (2 de 4) e conta como em_curso
    $l = ba_pr_progress($t, $v, array('year' => 2030));
    $a2 = ba_pr_topic($l, 'a2');
    ba_eq($a2['state'], 'em_curso');
    ba_eq($a2['why'], '2 de 4 certas à primeira, em 2 sessões (50 %).');
    ba_eq(ba_pr_topic($l, 'p1')['state'], 'sem_dados');
    ba_eq($l['strengths'], array('a1'));
    ba_assert(!ba_find_leaks($p), 'fuga');
});

ba_test('80 · uma só sessão nunca declara dificuldade; o mínimo de 4 respostas em 2 sessões marca o limite', function ($t) {
    ba_pr_setup($t);
    $a = $t->visitor();
    ba_es_attempt($t, $a, BA_T0, array('baES0001' => 'B', 'baES0002' => 'B', 'baES0011' => 'B', 'baES0024' => 'B', 'baES0028' => 'B'));
    $t->at(BA_T0 + BA_PR_DAY);
    $p = ba_pr_progress($t, $a);
    $x = ba_pr_topic($p, 'a1');
    ba_eq($x['state'], 'a_comecar');
    ba_eq($x['firstTry'], array('correct' => 0, 'total' => 5));
    ba_assert(strpos($x['why'], '0 de 5 certas à primeira, em 1 sessão') === 0 && strpos($x['why'], 'ainda é pouco') !== false, $x['why']);
    ba_eq($p['weaknesses'], array());
    ba_assert(in_array('Só tens uma sessão nesta disciplina; ainda é cedo para falar de pontos fortes ou fracos.', $p['notes'], true), json_encode($p['notes']));
    $plan = ba_pr_plan($t, $a);
    ba_assert(strpos(json_encode($plan, JSON_UNESCAPED_UNICODE), 'dificuldade') === false, 'o plano não fala de dificuldade com uma sessão');
    // 3 respostas em 2 sessões: ainda a começar; à quarta (3 sessões) passa a fraco
    $b = $t->visitor();
    ba_es_attempt($t, $b, BA_T0, array('baES0001' => 'B', 'baES0002' => 'B'));
    ba_es_attempt($t, $b, BA_T0 + BA_PR_DAY, array('baES0011' => 'B'));
    $t->at(BA_T0 + 2 * BA_PR_DAY);
    $p = ba_pr_progress($t, $b);
    ba_eq(ba_pr_topic($p, 'a1')['state'], 'a_comecar');
    ba_eq($p['weaknesses'], array());
    ba_es_attempt($t, $b, BA_T0 + 2 * BA_PR_DAY, array('baES0024' => 'B'));
    $p = ba_pr_progress($t, $b);
    ba_eq(ba_pr_topic($p, 'a1')['state'], 'fraco');
    ba_eq($p['weaknesses'], array('a1'));
});

ba_test('80 · classificações: treino com pendentes, simulação com pontos e nota 0-20 só sem pendentes, retificação', function ($t) {
    ba_pr_setup($t);
    $v = $t->visitor();
    $a1 = ba_es_attempt($t, $v, BA_T0, array('baES0001' => 'A', 'baES0002' => 'B', 'baES0006' => 'T', 'baES0011' => null));
    $t->at(BA_T0 + BA_PR_DAY);
    $s = $t->ok($t->post('simulate', array('subject' => BA_PR_MAT), $v), 'simulate');
    ba_eq($s['mode'], 'simulacao');
    $pos = 0;
    $seq = 0;
    $bpos = null;
    foreach ($s['items'] as $it) {
        $pos++;
        if ($it['slot']['id'] === 'b1') {
            $bpos = $pos;
            $t->ok($t->save($v, $s['attempt'], $pos, array('kind' => 'text', 'text' => 'Resposta escrita.'), ++$seq), 'save texto');
        } else {
            $t->ok($t->save($v, $s['attempt'], $pos, array('kind' => 'choice', 'sel' => array('A')), ++$seq), 'save');
        }
    }
    $t->at(BA_T0 + BA_PR_DAY + 600);
    $t->ok($t->deliver($v, $s['attempt'], 'k-sim-1'), 'deliver sim');
    $p = ba_pr_progress($t, $v);
    ba_eq(count($p['scores']), 2);
    $sim = $p['scores'][0];
    ba_eq($sim['attempt'], $s['attempt']);
    ba_eq($sim['mode'], 'simulacao');
    ba_eq($sim['at'], BA_T0 + BA_PR_DAY + 600);
    ba_eq($sim['points'], array('earned' => 15, 'max' => 20, 'pendingPoints' => 5));
    ba_eq($sim['scale20'], null, 'sem nota 0-20 enquanto houver pendentes');
    ba_eq($sim['pending'], 1);
    ba_eq($sim['retified'], false);
    $tr = $p['scores'][1];
    ba_eq(array($tr['attempt'], $tr['mode'], $tr['correct'], $tr['total'], $tr['pending']), array($a1, 'treino', 1, 3, 1));
    ba_assert(!isset($tr['points']) && !isset($tr['scale20']), 'só a simulação tem pontos e nota');
    ba_eq($p['totals']['simulations'], 1);
    ba_eq($p['totals']['pending'], 2);
    ba_eq($p['totals']['autoGraded'], 5);
    ba_eq($p['totals']['answered'], 7);
    // avaliada a resposta escrita, a nota 0-20 aparece
    $t->ok($t->post('selfassess', array('attempt' => $s['attempt'], 'pos' => $bpos, 'score' => 5), $v), 'selfassess');
    $p = ba_pr_progress($t, $v);
    ba_eq($p['scores'][0]['points'], array('earned' => 20, 'max' => 20, 'pendingPoints' => 0));
    ba_assert(abs($p['scores'][0]['scale20'] - 20) < 1e-9, json_encode($p['scores'][0]));
    // retificação registada (migração 7): a tentativa aparece marcada
    ba_exec('INSERT INTO ba_regrade_attempts (run_id, attempt_id, old_result, new_result, at) VALUES (?,?,?,?,?)',
        array('run1', $a1, '{}', '{}', BA_T0 + 3 * BA_PR_DAY));
    $p = ba_pr_progress($t, $v);
    ba_eq(array($p['scores'][0]['retified'], $p['scores'][1]['retified']), array(false, true));
    ba_assert(!ba_find_leaks($p), 'fuga');
});

ba_test('80 · mais falhadas: ordem, contagem, última vez e recuperação (dois acertos independentes, um de outro item)', function ($t) {
    ba_pr_setup($t);
    $v = $t->visitor();
    ba_es_attempt($t, $v, BA_T0, array('baES0001' => 'B', 'baES0004' => 'B'));
    ba_es_attempt($t, $v, BA_T0 + BA_PR_DAY, array('baES0001' => 'B'));
    ba_es_attempt($t, $v, BA_T0 + 2 * BA_PR_DAY, array('baES0004' => 'A'));
    ba_es_attempt($t, $v, BA_T0 + 3 * BA_PR_DAY, array('baES0013' => 'A'));
    $t->at(BA_T0 + 4 * BA_PR_DAY);
    $p = ba_pr_progress($t, $v);
    ba_eq(array_column($p['mostMissed'], 'family'), array('baES0001', 'baES0004'));
    $m = $p['mostMissed'][0];
    ba_eq(array($m['itemId'], $m['v'], $m['wrong'], $m['lastWrongAt'], $m['recovered']), array('baES0001', 1, 2, BA_T0 + BA_PR_DAY, false));
    ba_eq($m['label'], 'Pergunta 1 (Tema a1)');
    ba_eq($m['paperLabel'], 'Exame 635 · 2025 · 1.ª fase');
    ba_eq($m['anchor'], '/x#p1');
    ba_eq(array($m['topic'], $m['topics']), array('a1', array('a1')), 'tema da pergunta para «Treinar outras deste tema»');
    $r = $p['mostMissed'][1];
    ba_eq(array($r['wrong'], $r['lastWrongAt'], $r['recovered']), array(1, BA_T0, true), 'recuperada: acertou noutra tentativa e num item diferente do tema');
    ba_assert(!ba_find_leaks($p), 'fuga');
});

ba_test('80 · comunidade: só com 5 famílias com o mínimo, as suspeitas ficam de fora, mais falhadas ordenadas', function ($t) {
    ba_pr_setup($t);
    $v = $t->visitor();
    // 6 famílias à primeira: certas 0001, 0011, 0024, 0032; erradas 0002, 0028
    ba_es_attempt($t, $v, BA_T0, array('baES0001' => 'A', 'baES0002' => 'B', 'baES0011' => 'A', 'baES0024' => 'A', 'baES0028' => 'B', 'baES0032' => 'A'));
    $t->at(BA_T0 + BA_PR_DAY);
    // 0032 com 59 de 60 é suspeita: fica de fora, restam exatamente 5 famílias
    ba_pr_community($t, array('baES0001' => array(60, 45), 'baES0002' => array(60, 12), 'baES0011' => array(60, 40), 'baES0024' => array(60, 54),
        'baES0028' => array(60, 6), 'baES0032' => array(60, 59)));
    $p = ba_pr_progress($t, $v);
    ba_assert($p['comparison'] !== null, 'comparação com 5 famílias: ' . json_encode($p['comparison']));
    ba_eq($p['comparison']['families'], 5);
    ba_eq($p['comparison']['mine'], array('correct' => 3, 'total' => 5));
    ba_assert(abs($p['comparison']['community']['mean'] - (0.75 + 0.2 + 40 / 60 + 0.9 + 0.1) / 5) < 0.002, json_encode($p['comparison']));
    ba_assert(!in_array('Ainda não há dados suficientes da comunidade.', $p['notes'], true), 'sem a nota quando há dados');
    ba_assert(is_array($p['communityHard']), 'communityHard com dados');
    $fams = array_column($p['communityHard'], 'family');
    ba_eq($fams, array('baES0028', 'baES0002'), 'mais difíceis primeiro; a suspeita nunca entra');
    ba_eq($p['communityHard'][0]['participants'], 60);
    ba_assert(in_array($p['communityHard'][0]['level'], array('dificil', 'muito_dificil'), true), 'nível');
    ba_assert($p['communityHard'][0]['rate'] < $p['communityHard'][1]['rate'], 'ordem por taxa');
    // 4 famílias: sem comparação e com a nota
    $t->at(BA_T0 + 2 * BA_PR_DAY);
    if (defined('BA_PR_COMM_STUB')) {
        unset($GLOBALS['ba_pr_rates']['baES0024']);
    } else {
        ba_exec('DELETE FROM ba_family_stats WHERE family = ?', array('baES0024'));
    }
    $q = ba_pr_progress($t, $v);
    ba_eq($q['comparison'], null);
    ba_assert(in_array('Ainda não há dados suficientes da comunidade.', $q['notes'], true), json_encode($q['notes']));
    // só suspeitas: nada para mostrar
    if (defined('BA_PR_COMM_STUB')) {
        $GLOBALS['ba_pr_rates'] = array('baES0032' => $GLOBALS['ba_pr_rates']['baES0032']);
    }
    ba_assert(!ba_find_leaks($p), 'fuga');
});

ba_test('80 · comunidade com dados reais da migração 7 (ba_first_answers, ba_family_stats)', function ($t) {
    if (defined('BA_PR_COMM_STUB')) {
        throw new BaTestSkip('ba_community_rates ainda não existe (C15 do agente PHP-integridade): pendente da integração');
    }
    ba_pr_setup($t);
    $v = $t->visitor();
    ba_es_attempt($t, $v, BA_T0, array('baES0001' => 'A', 'baES0002' => 'B', 'baES0011' => 'A', 'baES0024' => 'A', 'baES0028' => 'B'));
    ba_pr_community($t, array('baES0001' => array(60, 45), 'baES0002' => array(60, 12), 'baES0011' => array(60, 40), 'baES0024' => array(60, 54),
        'baES0028' => array(60, 6)));
    $t->at(BA_T0 + BA_PR_DAY);
    $p = ba_pr_progress($t, $v);
    ba_assert($p['comparison'] !== null && $p['comparison']['families'] === 5, json_encode($p['comparison']));
    ba_assert(is_array($p['communityHard']) && in_array('baES0002', array_column($p['communityHard'], 'family'), true), json_encode($p['communityHard']));
});

ba_test('80 · plano: continuar a tentativa em curso vem primeiro e recommend acompanha', function ($t) {
    ba_pr_setup($t);
    $v = $t->visitor();
    $s = $t->start($v, array(array('baES0001'), array('baES0002'), array('baES0011')), BA_PR_MAT, 'treino');
    $t->ok($t->save($v, $s['attempt'], 1, array('kind' => 'choice', 'sel' => array('A')), 1), 'save');
    $t->at(BA_T0 + 60);
    $plan = ba_pr_plan($t, $v);
    $b = $plan['blocks'][0];
    ba_eq($b['kind'], 'continuar');
    ba_eq($b['n'], 2);
    ba_eq($b['request']['attempt'], $s['attempt']);
    ba_assert(strpos($b['reason'], '1 já respondida') !== false && strpos($b['reason'], 'faltam 2') !== false, $b['reason']);
    ba_assert(in_array('cobertura', ba_pr_kinds($plan), true), 'o resto do plano continua: ' . json_encode(ba_pr_kinds($plan)));
    $rec = ba_pr_coherent($t, $v);
    ba_eq($rec['attempt'], $s['attempt']);
    // depois de entregue já não há nada para continuar
    $t->ok($t->deliver($v, $s['attempt'], 'k-cont-1'), 'deliver');
    ba_assert(!in_array('continuar', ba_pr_kinds(ba_pr_plan($t, $v)), true), 'entregue');
});

ba_test('80 · plano: no máximo 6 revisões por dia, as mais atrasadas primeiro, sem acumular a ausência', function ($t) {
    ba_pr_setup($t);
    $v = $t->visitor();
    ba_es_attempt($t, $v, BA_T0, array('baES0004' => 'B', 'baES0013' => 'B', 'baES0016' => 'B', 'baES0022' => 'B', 'baES0026' => 'B'));
    ba_es_attempt($t, $v, BA_T0 + BA_PR_DAY, array('baES0001' => 'B', 'baES0002' => 'B', 'baES0011' => 'B', 'baES0024' => 'B', 'baES0028' => 'B'));
    foreach (array(3, 20, 60) as $d) { // depois de uma ausência de 3, 20 ou 60 dias o plano é igualmente realizável
        $t->at(BA_T0 + $d * BA_PR_DAY);
        $plan = ba_pr_plan($t, $v);
        $b = ba_pr_block($plan, 'revisoes');
        ba_assert($b !== null, "revisões com ausência de $d dias");
        ba_eq($b['kind'], $plan['blocks'][0]['kind'], 'revisões primeiro');
        ba_eq($b['n'], 6);
        ba_eq($b['request']['source'], 'revisoes');
        $ids = ba_pr_ids($t, $v, $b);
        sort($ids);
        ba_eq($ids, array('baES0001', 'baES0004', 'baES0013', 'baES0016', 'baES0022', 'baES0026'), 'as 5 mais atrasadas e a mais antiga da seguinte');
        ba_assert(strpos($b['reason'], 'as outras 4 ficam para outros dias') !== false, $b['reason']);
        ba_assert($b['minutes'] <= 25, 'cabe no tempo');
    }
    $rec = ba_pr_coherent($t, $v);
    ba_eq($rec['kind'], 'revisoes');
    ba_assert($rec['composition']['revisoes'] > 0, 'recommend inclui revisões devidas');
    // com menos tempo ou com outro limite
    $p10 = ba_pr_plan($t, $v, array('minutes' => 10));
    ba_eq(ba_pr_block($p10, 'revisoes')['n'], 6);
    ba_assert(ba_pr_skipped($p10, 'recuperar') !== null, 'o resto fica para outro dia: ' . json_encode($p10['skipped']));
});

ba_test('80 · plano: o limite de revisões é configurável e os minutos são validados (10 a 120)', function ($t) {
    ba_pr_setup($t, array('plan_max_reviews' => 3));
    $v = $t->visitor();
    ba_es_attempt($t, $v, BA_T0, array('baES0004' => 'B', 'baES0013' => 'B', 'baES0016' => 'B', 'baES0022' => 'B', 'baES0026' => 'B'));
    $t->at(BA_T0 + 10 * BA_PR_DAY);
    ba_eq(ba_pr_block(ba_pr_plan($t, $v), 'revisoes')['n'], 3);
    ba_eq(ba_pr_plan($t, $v, array('minutes' => 60))['minutes'], 60);
    $t->err($t->get('plan', array('subject' => BA_PR_MAT, 'minutes' => 5), $v), 400, 'pedido_invalido');
    $t->err($t->get('plan', array('subject' => BA_PR_MAT, 'minutes' => 121), $v), 400, 'pedido_invalido');
    $t->err($t->get('plan', array('subject' => BA_PR_MAT, 'minutes' => 'x'), $v), 400, 'pedido_invalido');
});

ba_test('80 · plano: cobertura de um tema nunca estudado, com o pedido pronto para começar', function ($t) {
    ba_pr_setup($t);
    $v = $t->visitor();
    ba_es_attempt($t, $v, BA_T0, array('baES0001' => 'A', 'baES0002' => 'A', 'baES0011' => 'A'));
    $t->at(BA_T0 + BA_PR_DAY);
    $plan = ba_pr_plan($t, $v);
    $b = $plan['blocks'][0];
    ba_eq($b['kind'], 'cobertura');
    ba_eq($b['topics'], array(array('id' => 'g1', 'title' => 'Tema g1')));
    ba_eq($b['request']['topics'], array('g1'));
    ba_eq($b['request']['source'], 'novas');
    ba_eq($b['n'], 5);
    ba_assert(strpos($b['reason'], 'Ainda não treinaste «Tema g1».') === 0, $b['reason']);
    $tp = ba_es_topics_of($t);
    foreach (ba_pr_ids($t, $v, $b) as $id) {
        ba_assert(in_array('g1', $tp[$id], true), "$id não é do tema g1");
    }
    ba_eq(ba_pr_topic(ba_pr_progress($t, $v), 'g1')['state'], 'sem_dados');
    ba_eq(ba_pr_coherent($t, $v)['kind'], 'cobertura');
});

ba_test('80 · plano: recuperar temas com erros por recuperar usa perguntas novas, sem repetir famílias entre blocos nem vistas', function ($t) {
    ba_pr_setup($t);
    $v = $t->visitor();
    $seen = array('baES0001', 'baES0004', 'baES0002');
    ba_es_attempt($t, $v, BA_T0, array('baES0001' => 'B', 'baES0004' => 'A', 'baES0002' => 'A'));
    $t->at(BA_T0 + BA_PR_DAY);
    $plan = ba_pr_plan($t, $v);
    $kinds = ba_pr_kinds($plan);
    ba_eq(array_slice($kinds, 0, 2), array('revisoes', 'recuperar'));
    $rv = ba_pr_block($plan, 'revisoes');
    ba_eq(ba_pr_ids($t, $v, $rv), array('baES0001'));
    $all = array();
    foreach ($plan['blocks'] as $b) {
        if (in_array($b['kind'], array('revisoes', 'simulacao', 'continuar'), true)) {
            continue;
        }
        $ids = ba_pr_ids($t, $v, $b);
        foreach ($ids as $id) {
            ba_assert(!in_array($id, $seen, true), "$id foi visto há menos de 7 dias e não podia voltar no bloco {$b['kind']}");
            ba_assert(!isset($all[$id]), "$id repetido entre blocos");
            $all[$id] = true;
        }
    }
    $rec = ba_pr_plan($t, $v);
    $b = ba_pr_block($plan, 'recuperar');
    ba_eq($b['topics'], array(array('id' => 'a1', 'title' => 'Tema a1')));
    ba_assert(strpos($b['reason'], 'Falhaste perguntas em «Tema a1»') === 0 && strpos($b['reason'], 'por recuperar') !== false, $b['reason']);
    ba_eq(ba_pr_coherent($t, $v)['kind'], 'revisoes');
});

ba_test('80 · estudo: guardadas não repete o que viste há menos de 7 dias quando há alternativas', function ($t) {
    ba_pr_setup($t);
    $v = $t->visitor();
    ba_es_attempt($t, $v, BA_T0, array('baES0002' => 'A', 'baES0004' => 'A'));
    ba_es_attempt($t, $v, BA_T0 + 10 * BA_PR_DAY, array('baES0001' => 'A'));
    foreach (array('baES0001', 'baES0002', 'baES0004') as $id) {
        $t->ok($t->post('saved', array('itemId' => $id, 'saved' => true), $v), 'guardar');
    }
    $t->at(BA_T0 + 11 * BA_PR_DAY);
    $r = ba_es_select($t, $v, array('source' => 'guardadas', 'n' => 2, 'seed' => 3));
    $ids = ba_es_ids($r);
    sort($ids);
    ba_eq($ids, array('baES0002', 'baES0004'), 'a 0001 foi vista ontem e há alternativas');
    $r3 = ba_es_select($t, $v, array('source' => 'guardadas', 'n' => 3, 'seed' => 3));
    ba_eq(count(ba_es_ids($r3)), 3, 'sem alternativas, a recente entra');
});

ba_test('80 · estudo: o modo misto nunca acumula mais de plan_max_reviews revisões', function ($t) {
    ba_pr_setup($t, array('plan_max_reviews' => 1));
    $v = $t->visitor();
    ba_es_attempt($t, $v, BA_T0, array('baES0004' => 'B', 'baES0013' => 'B', 'baES0016' => 'B'));
    $t->at(BA_T0 + 5 * BA_PR_DAY);
    $r = ba_es_select($t, $v, array('scope' => 'livre', 'n' => 10, 'seed' => 9));
    ba_eq($r['composition']['revisoes'], 1, 'round(10 × 0,2) = 2, limitado a 1');
});

ba_test('80 · plano: simulação só se estiver disponível e a última tiver mais de 14 dias', function ($t) {
    ba_pr_setup($t);
    $v = $t->visitor();
    ba_es_attempt($t, $v, BA_T0, array('baES0001' => 'A'));
    $t->at(BA_T0 + BA_PR_DAY);
    $plan = ba_pr_plan($t, $v);
    $b = ba_pr_block($plan, 'simulacao');
    ba_assert($b !== null, 'disponível e nunca feita: ' . json_encode($plan['skipped']));
    ba_eq(end($plan['blocks'])['kind'], 'simulacao', 'sessão longa por último');
    ba_eq(array($b['minutes'], $b['n'], $b['request']), array(90, 4, array('subject' => BA_PR_MAT, 'year' => 2027)));
    ba_assert(strpos($b['reason'], 'Dura 90 minutos (mais 5 de tolerância)') !== false && strpos($b['reason'], 'Ainda não fizeste nenhuma') !== false, $b['reason']);
    ba_eq(ba_pr_skipped($plan, 'simulacao'), null);
    // o pedido do bloco cria mesmo a simulação
    $s = $t->ok($t->post('simulate', $b['request'], $v), 'simulate');
    // com uma simulação por acabar há «continuar» e a sugestão adia-se
    $t->at(BA_T0 + BA_PR_DAY + 60);
    $p2 = ba_pr_plan($t, $v);
    ba_eq($p2['blocks'][0]['kind'], 'continuar');
    ba_eq($p2['blocks'][0]['request']['mode'], 'simulacao');
    ba_eq(ba_pr_skipped($p2, 'simulacao'), 'Tens uma simulação por acabar.');
    $t->at(BA_T0 + BA_PR_DAY + 600);
    $t->ok($t->deliver($v, $s['attempt'], 'k-sim-2'), 'deliver');
    $deliv = BA_T0 + BA_PR_DAY + 600;
    $t->at($deliv + 10 * BA_PR_DAY);
    $p3 = ba_pr_plan($t, $v);
    ba_eq(ba_pr_block($p3, 'simulacao'), null);
    ba_assert(strpos(ba_pr_skipped($p3, 'simulacao'), 'há 10 dias') !== false, (string)ba_pr_skipped($p3, 'simulacao'));
    $t->at($deliv + 14 * BA_PR_DAY);
    ba_eq(ba_pr_block(ba_pr_plan($t, $v), 'simulacao'), null, 'exatamente 14 dias ainda não');
    $t->at($deliv + 14 * BA_PR_DAY + 1);
    $p4 = ba_pr_plan($t, $v);
    ba_assert(ba_pr_block($p4, 'simulacao') !== null, 'mais de 14 dias');
    ba_assert(strpos(ba_pr_block($p4, 'simulacao')['reason'], 'A última foi há 14 dias') !== false, ba_pr_block($p4, 'simulacao')['reason']);
});

ba_test('80 · plano: simulação indisponível (ensaio não autorizado, sem histórico) é explicada em skipped e nunca é bloco', function ($t) {
    ba_pr_setup($t, array('allow_synthetic_simulation' => false));
    $v = $t->visitor();
    ba_es_attempt($t, $v, BA_T0, array('baES0001' => 'A'));
    $t->at(BA_T0 + 30 * BA_PR_DAY);
    $plan = ba_pr_plan($t, $v);
    ba_eq(ba_pr_block($plan, 'simulacao'), null);
    ba_assert(strpos((string)ba_pr_skipped($plan, 'simulacao'), 'ensaio') !== false, (string)ba_pr_skipped($plan, 'simulacao'));
    // disciplina sem programa: nada a explicar sobre a simulação
    $f = $t->ok($t->get('plan', array('subject' => '12-fisica'), $v), 'plan fisica');
    ba_eq(ba_pr_skipped($f, 'simulacao'), null);
    ba_eq(array_column($f['blocks'], 'kind'), array('novas_tema'));
    ba_eq($f['blocks'][0]['request']['scope'], 'livre');
    ba_assert(!isset($f['blocks'][0]['request']['year']), 'sem ano em estudo livre');
});

ba_test('80 · o mesmo pedido no mesmo dia dá o mesmo plano; o dia seguinte muda a data', function ($t) {
    ba_pr_setup($t);
    $v = $t->visitor();
    ba_es_attempt($t, $v, BA_T0, array('baES0001' => 'B', 'baES0004' => 'A', 'baES0011' => 'A'));
    $t->at(BA_T0 + BA_PR_DAY + 100);
    $p1 = ba_pr_plan($t, $v);
    $t->at(BA_T0 + BA_PR_DAY + 20000);
    $p2 = ba_pr_plan($t, $v);
    ba_eq($p2, $p1, 'mesmo dia, mesmo plano');
    ba_eq(ba_pr_progress($t, $v), ba_pr_progress($t, $v));
    ba_eq(ba_pr_plan($t, $v, array('minutes' => 40))['minutes'], 40);
    $t->at(BA_T0 + 2 * BA_PR_DAY + 100);
    ba_eq(ba_pr_plan($t, $v)['date'], '2027-01-03');
    ba_eq($p1['date'], '2027-01-02');
    // outro dono, outro plano (semente = dono + dia)
    $w = $t->visitor();
    $q1 = ba_pr_plan($t, $w);
    $t->at(BA_T0 + 2 * BA_PR_DAY + 5000);
    ba_eq(ba_pr_plan($t, $w), $q1, 'o plano de B também é estável no dia');
});

ba_test('80 · isolamento e acesso: outro dono não vê dados alheios; sem visitante 401; só GET', function ($t) {
    ba_pr_setup($t);
    $a = $t->visitor();
    $b = $t->visitor();
    ba_es_attempt($t, $a, BA_T0, array('baES0001' => 'B', 'baES0002' => 'A', 'baES0004' => 'A'));
    $t->at(BA_T0 + 2 * BA_PR_DAY);
    $pa = ba_pr_progress($t, $a);
    $pb = ba_pr_progress($t, $b);
    ba_eq($pa['totals']['delivered'], 1);
    ba_eq($pb['totals'], array('attempts' => 0, 'delivered' => 0, 'answered' => 0, 'autoGraded' => 0, 'firstTry' => array('correct' => 0, 'total' => 0),
        'pending' => 0, 'simulations' => 0));
    ba_eq(array($pb['scores'], $pb['mostMissed'], $pb['strengths'], $pb['weaknesses']), array(array(), array(), array(), array()));
    ba_eq(array_unique(array_column($pb['coverage']['topics'], 'state')), array('sem_dados'));
    $plb = ba_pr_plan($t, $b);
    ba_eq(ba_pr_kinds($plb), array('novas_tema'));
    ba_assert(!in_array('revisoes', ba_pr_kinds($plb), true), 'B não herda revisões de A');
    $t->err($t->get('progress', array('subject' => BA_PR_MAT)), 401, 'visitante_em_falta');
    $t->err($t->get('plan', array('subject' => BA_PR_MAT)), 401, 'visitante_em_falta');
    $t->err($t->post('plan', array('subject' => BA_PR_MAT), $a), 405, 'metodo_invalido');
    $t->err($t->post('progress', array('subject' => BA_PR_MAT), $a), 405, 'metodo_invalido');
    $t->err($t->get('progress', array(), $a), 400, 'pedido_invalido');
    foreach (array($pa, $pb, $plb, ba_pr_plan($t, $a)) as $x) {
        ba_assert(!ba_find_leaks($x), 'fuga');
    }
});

ba_test('80 · conta com sessão: progress e plan funcionam como para visitantes', function ($t) {
    ba_pr_setup($t, array('cookie_secure' => false));
    list($cookie) = ba_tc_user($t);
    $g = ba_tc_get($t, 'plan', $cookie, null, array('subject' => BA_PR_MAT));
    ba_eq($g[0], 200);
    ba_eq(array_column($g[1]['blocks'], 'kind'), array('novas_tema'));
    $s = ba_tc_post($t, 'start', array('subject' => BA_PR_MAT, 'mode' => 'treino', 'items' => array(array('id' => 'baES0001', 'v' => 1), array('id' => 'baES0002', 'v' => 1))), $cookie);
    ba_eq($s[0], 200);
    ba_eq(ba_tc_post($t, 'save', array('attempt' => $s[1]['attempt'], 'pos' => 1, 'answer' => array('kind' => 'choice', 'sel' => array('B')), 'seq' => 1), $cookie)[0], 200);
    ba_eq(ba_tc_post($t, 'deliver', array('attempt' => $s[1]['attempt'], 'deliverKey' => 'k-conta-1'), $cookie)[0], 200);
    $p = ba_tc_get($t, 'progress', $cookie, null, array('subject' => BA_PR_MAT));
    ba_eq($p[0], 200);
    ba_eq($p[1]['totals']['delivered'], 1);
    ba_eq($p[1]['totals']['firstTry'], array('correct' => 0, 'total' => 1));
    ba_eq($p[1]['mostMissed'][0]['family'], 'baES0001');
    // outra conta não vê nada
    list($cookie2) = ba_tc_user($t);
    ba_eq(ba_tc_get($t, 'progress', $cookie2, null, array('subject' => BA_PR_MAT))[1]['totals']['attempts'], 0);
});

ba_test('80 · desempenho: progress e plan com 300 tentativas de 15 perguntas (catálogo de 1 526 perguntas)', function ($t) {
    ba_pr_setup($t, array(), 1500);
    $v = $t->visitor();
    $owner = ba_val('SELECT id FROM ba_owners ORDER BY created_at DESC LIMIT 1');
    $sd = ba_estudo_subject(BA_PR_MAT);
    $pool = array_keys($sd['usable']);
    $N = count($pool);
    $db = ba_db();
    $db->beginTransaction();
    $ia = $db->prepare('INSERT INTO ba_attempts (id, owner_id, subject, mode, meta, status, catalog_version, deliver_catalog_version, created_at, last_activity,
        last_seq, item_count, delivered_at, duration, deliver_key, result_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
    $ii = $db->prepare('INSERT INTO ba_attempt_items (attempt_id, pos, item_id, v, rev, file, eval, fmt, shape, points, verdict, detail, graded_rev)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)');
    for ($k = 0; $k < 300; $k++) {
        $at = BA_T0 + $k * 7200;
        $id = sprintf('perf%04d', $k);
        $cor = 0;
        $vs = array();
        for ($p = 1; $p <= 15; $p++) {
            $good = (($k * 7 + $p * 3) % 10) < 7;
            $vs[$p] = $good ? 'correct' : 'wrong';
            $cor += $good ? 1 : 0;
        }
        $res = json_encode(array('counts' => array('correct' => $cor, 'wrong' => 15 - $cor, 'blank' => 0, 'pending' => 0, 'paper' => 0)));
        $ia->execute(array($id, $owner, BA_PR_MAT, 'treino', null, 'delivered', 'es-1', 'es-1', $at, $at + 600, 15, 15, $at + 900, 900, 'k' . $id, $res));
        for ($p = 1; $p <= 15; $p++) {
            $fam = $pool[(($k * 15 + $p) * 7919) % $N];
            $ii->execute(array($id, $p, $fam, 1, 'r', 'prova-2024', 'choice', 'escolha', 'single', 1, $vs[$p], null, 'r'));
        }
    }
    $db->commit();
    $now = BA_T0 + 300 * 7200 + 3 * BA_PR_DAY;
    $t->at($now);
    $times = array('progress' => array(), 'plan' => array());
    for ($i = 0; $i < 3; $i++) {
        $s = microtime(true);
        $p = ba_pr_progress($t, $v);
        $times['progress'][] = microtime(true) - $s;
        $s = microtime(true);
        $pl = ba_pr_plan($t, $v);
        $times['plan'][] = microtime(true) - $s;
    }
    ba_eq($p['totals']['attempts'], 300);
    ba_eq($p['totals']['delivered'], 300);
    ba_eq($p['totals']['autoGraded'], 4500);
    ba_assert(count($p['scores']) === 30 && $p['coverage']['total'] === 2, 'sanidade');
    ba_assert(count($pl['blocks']) >= 1, 'plano');
    $n = count($sd['usable']);
    echo '    [medição] ' . $n . ' perguntas, 300 tentativas × 15: progress ' . round(min($times['progress']) * 1000) . ' ms (melhor de 3), plan '
        . round(min($times['plan']) * 1000) . ' ms; pior ' . round(max($times['progress']) * 1000) . ' / ' . round(max($times['plan']) * 1000) . " ms\n";
    ba_assert(max($times['progress']) < 8 && max($times['plan']) < 8, 'demasiado lento');
});

ba_test('80 · por HTTP: progress e plan respondem com o formato do contrato (catálogo de exemplo)', function ($t) {
    $v = $t->visitor();
    $p = $t->ok($t->get('progress', array('subject' => '12-matematica-a'), $v), 'progress');
    foreach (array('subject', 'scope', 'totals', 'coverage', 'strengths', 'weaknesses', 'scores', 'mostMissed', 'communityHard', 'comparison', 'notes') as $k) {
        ba_assert(array_key_exists($k, $p), "falta $k");
    }
    $pl = $t->ok($t->get('plan', array('subject' => '12-matematica-a', 'minutes' => 30), $v), 'plan');
    ba_eq($pl['minutes'], 30);
    ba_assert(is_array($pl['blocks']) && is_array($pl['skipped']) && preg_match('/^\d{4}-\d{2}-\d{2}$/', $pl['date']), json_encode($pl));
    ba_assert($pl['blocks'] && $pl['blocks'][0]['kind'] === 'novas_tema', json_encode($pl['blocks']));
    $t->err($t->get('plan', array('subject' => '12-matematica-a', 'minutes' => 5), $v), 400, 'pedido_invalido');
    ba_assert(!ba_find_leaks($p) && !ba_find_leaks($pl), 'fuga');
}, array('http' => true));

ba_test('80 · primeira visita: o botão principal (recommend) propõe 10 perguntas mesmo quando a maioria é escrita (V7 «Experimenta 10»)', function ($t) {
    // todas as perguntas passam a escrita com autoavaliação: 10 × 5 min não cabe nos 25 min do plano, mas o arranque rápido é de 10
    ba_pr_setup($t, array(), 0, function ($j) {
        foreach ($j['items'] as $i => $it) {
            if ($it['eval'] !== 'excluded') {
                $j['items'][$i]['eval'] = 'self';
                $j['items'][$i]['fmt'] = 'escrita';
            }
        }
        return $j;
    });
    $v = $t->visitor();
    $r = $t->ok($t->get('recommend', array('subject' => BA_PR_MAT), $v), 'recommend');
    ba_eq($r["request"]["n"], 10, "pedido de 10 perguntas");
    ba_eq($r["n"], 10, "10 perguntas compostas");
    // o plano continua a cortar ao tempo do dia
    $p = ba_pr_plan($t, $v);
    ba_assert($p["blocks"][0]["n"] < 10, "o bloco do plano cabe nos 25 minutos");
});

ba_test('80 · o plano e o progresso seguem o âmbito escolhido: estudo livre mesmo com programa, ano pedido, âmbito inválido recusado', function ($t) {
    ba_pr_setup($t);
    $v = $t->visitor();
    // por omissão: programa do ano do exame
    $d = ba_pr_plan($t, $v);
    ba_eq($d['blocks'][0]['request']['scope'], 'programa');
    ba_eq($d['blocks'][0]['request']['year'], 2027);
    // o aluno escolheu estudo livre: o plano e o progresso não podem voltar ao programa
    $l = ba_pr_plan($t, $v, array('scope' => 'livre'));
    foreach ($l['blocks'] as $b) {
        if (isset($b['request']['scope'])) {
            ba_eq($b['request']['scope'], 'livre');
            ba_assert(!isset($b['request']['year']), 'sem ano em estudo livre');
        }
    }
    $pl = ba_pr_progress($t, $v, array('scope' => 'livre'));
    ba_eq($pl['scope'], array('kind' => 'livre'));
    ba_eq(array_column($pl['coverage']['topics'], 'id'), array('a1', 'a2', 'g1', 'p1', 'x1'));
    // estudo livre ignora o ano
    $ly = ba_pr_progress($t, $v, array('scope' => 'livre', 'year' => 2027));
    ba_eq($ly['scope'], array('kind' => 'livre'));
    // programa com o ano pedido
    $pp = ba_pr_progress($t, $v, array('scope' => 'programa', 'year' => 2027));
    ba_eq($pp['scope'], array('kind' => 'programa', 'year' => 2027, 'rulesVersion' => 'pr635v1'));
    $t->err($t->get('plan', array('subject' => BA_PR_MAT, 'scope' => 'tudo'), $v), 400, 'pedido_invalido');
    $t->err($t->get('progress', array('subject' => BA_PR_MAT, 'scope' => array('livre')), $v), 400, 'pedido_invalido');
    // o botão principal (recommend) segue o mesmo âmbito que o plano (revisão da auditoria 3)
    $rl = $t->ok($t->get('recommend', array('subject' => BA_PR_MAT, 'scope' => 'livre'), $v), 'recommend');
    ba_eq($rl['request']['scope'], 'livre');
    ba_assert(!isset($rl['request']['year']), 'sem ano em estudo livre: ' . json_encode($rl['request']));
    ba_eq($rl['request']['scope'], $l['blocks'][0]['request']['scope']);
    $rp = $t->ok($t->get('recommend', array('subject' => BA_PR_MAT, 'scope' => 'programa', 'year' => 2027), $v), 'recommend');
    ba_eq($rp['request']['scope'], 'programa');
    ba_eq($rp['request']['year'], 2027);
    $rd = $t->ok($t->get('recommend', array('subject' => BA_PR_MAT), $v), 'recommend');
    ba_eq($rd['request']['scope'], 'programa');
    $t->err($t->get('recommend', array('subject' => BA_PR_MAT, 'scope' => 'tudo'), $v), 400, 'pedido_invalido');
});

ba_test('80 · depois do primeiro treino o botão principal continua até 10 perguntas (H9): cobertura e recuperar alargados, com o número certo no texto', function ($t) {
    ba_pr_setup($t);
    $v = $t->visitor();
    ba_es_attempt($t, $v, BA_T0, array('baES0001' => 'A', 'baES0002' => 'A', 'baES0011' => 'A'));
    $t->at(BA_T0 + BA_PR_DAY);
    $plan = ba_pr_plan($t, $v);
    ba_eq($plan['blocks'][0]['kind'], 'cobertura');
    ba_eq($plan['blocks'][0]['n'], 5);
    $rec = $t->ok($t->get('recommend', array('subject' => BA_PR_MAT), $v), 'recommend');
    ba_eq($rec['kind'], 'cobertura');
    // g1 tem 6 perguntas no programa e nenhuma vista: o botão propõe as 6 (o plano do dia fica nas 5 que cabem no tempo)
    ba_eq($rec['n'], 6);
    ba_eq($rec['request']['topics'], array('g1'));
    ba_eq($rec['request']['source'], 'novas');
    ba_assert(strpos($rec['reason'], 'Queres começar com 6 perguntas?') !== false, $rec['reason']);
    ba_assert(strpos($rec['reason'], '5 perguntas') === false, $rec['reason']);
    $ids = ba_pr_ids($t, $v, array("kind" => "recommend", "request" => $rec["request"]));
    ba_eq(count($ids), 6);
    ba_pr_coherent($t, $v);
});

ba_test('80 · botão principal a recuperar um tema: alargado até 10 com o número certo no texto (H9)', function ($t) {
    ba_pr_setup($t, array(), 24); // 6 perguntas a mais em a1 para haver inventário além do bloco
    $v = $t->visitor();
    ba_es_attempt($t, $v, BA_T0, array('baES0001' => 'B', 'baES0004' => 'A', 'baES0002' => 'A'));
    $t->at(BA_T0 + 3600); // ainda sem revisões devidas: o primeiro bloco é recuperar
    $plan = ba_pr_plan($t, $v);
    ba_eq($plan['blocks'][0]['kind'], 'recuperar', json_encode(ba_pr_kinds($plan)));
    $bn = (int)$plan['blocks'][0]['n'];
    $rec = $t->ok($t->get('recommend', array('subject' => BA_PR_MAT), $v), 'recommend');
    ba_eq($rec['kind'], 'dificuldades');
    ba_assert($rec['n'] > $bn && $rec['n'] <= 10, "bloco $bn, botão {$rec['n']}");
    ba_eq($rec['request']['n'], $rec['n']);
    ba_eq($rec['request']['topics'], $plan['blocks'][0]['request']['topics']);
    ba_assert(strpos($rec['reason'], 'Experimenta ' . $rec['n'] . ' perguntas novas sobre') !== false, $rec['reason']);
    ba_assert(strpos($rec['reason'], 'Experimenta ' . $bn . ' ') === false, $rec['reason']);
    $ids = ba_pr_ids($t, $v, array('kind' => 'recommend', 'request' => $rec['request']));
    ba_eq(count($ids), $rec['n']);
    ba_pr_coherent($t, $v);
});

ba_test('80 · a tentativa diz o âmbito de estudo (livre, programa, prova sem âmbito) para «O que treinar a seguir» continuar nele', function ($t) {
    ba_pr_setup($t);
    $v = $t->visitor();
    $begin = function ($req) use ($t, $v) {
        $sel = $t->ok($t->post('select', $req, $v), 'select');
        $items = array();
        foreach ($sel['items'] as $i) {
            $items[] = array('id' => $i['id'], 'v' => $i['v']);
        }
        $body = array('subject' => $req['subject'], 'mode' => $sel['mode'], 'items' => $items, 'meta' => $sel['meta']);
        if ($req['scope'] === 'programa') {
            $body['program'] = array('year' => $req['year']);
        }
        $s = $t->ok($t->post('start', $body, $v), 'start');
        $t->ok($t->deliver($v, $s['attempt'], 'k-' . substr(md5($s['attempt']), 0, 12)), 'deliver');
        return $s['attempt'];
    };
    // estudo livre: state, review e histórico dizem «livre»
    $a1 = $begin(array('subject' => BA_PR_MAT, 'scope' => 'livre', 'topics' => array(), 'fmt' => 'ambos', 'source' => 'misto', 'n' => 3));
    $st = $t->ok($t->get('state', array('attempt' => $a1), $v), 'state');
    ba_eq(isset($st['scope']) ? $st['scope'] : null, 'livre');
    $rv = $t->ok($t->post('review', array('attempt' => $a1), $v), 'review');
    ba_eq(isset($rv['scope']) ? $rv['scope'] : null, 'livre');
    ba_assert(!isset($rv['program']), 'estudo livre sem programa');
    // a recomendação pedida com esse âmbito fica em estudo livre
    $rec = $t->ok($t->get('recommend', array('subject' => BA_PR_MAT, 'scope' => $rv['scope']), $v), 'recommend');
    ba_assert($rec['request'] === null || $rec['request']['scope'] === 'livre', json_encode($rec['request']));
    // programa: «programa» e o ano no program
    $a2 = $begin(array('subject' => BA_PR_MAT, 'scope' => 'programa', 'year' => 2027, 'topics' => array(), 'fmt' => 'ambos', 'source' => 'misto', 'n' => 3));
    $rv2 = $t->ok($t->post('review', array('attempt' => $a2), $v), 'review');
    ba_eq($rv2['scope'], 'programa');
    ba_eq($rv2['program']['year'], 2027);
    // meta sem âmbito (cliente antigo): sem scope
    $s3 = $t->start($v, array(array('baES0001')), BA_PR_MAT);
    $st3 = $t->ok($t->get('state', array('attempt' => $s3['attempt']), $v), 'state');
    ba_assert(!isset($st3['scope']), 'sem âmbito no meta: ' . json_encode(isset($st3['scope']) ? $st3['scope'] : null));
    // prova completa: livre por natureza, não conta como escolha de estudo livre
    $s4 = $t->ok($t->post('start', array('subject' => BA_PR_MAT, 'mode' => 'treino', 'items' => array(array('id' => 'baES0002', 'v' => 1)),
        'meta' => array('scope' => 'livre', 'source' => 'prova', 'paper' => 'prova-2024')), $v), 'start');
    $st4 = $t->ok($t->get('state', array('attempt' => $s4['attempt']), $v), 'state');
    ba_assert(!isset($st4['scope']), 'prova completa sem âmbito');
    // histórico também traz o âmbito
    $h = $t->ok($t->get('history', array(), $v), 'history');
    $byId = array();
    foreach ($h['attempts'] as $e) {
        $byId[$e['attempt']] = isset($e['scope']) ? $e['scope'] : null;
    }
    ba_eq($byId[$a1], 'livre');
    ba_eq($byId[$a2], 'programa');
});
