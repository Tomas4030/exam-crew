<?php
/**
 * Bom Aluno · progresso por disciplina e plano diário (contrato C17). Sem IA, determinístico e explicável.
 * Compatível com PHP 7.4 a 8.3. Todas as ações têm dono (visitante ou conta).
 *
 * Ações
 *   progress GET {subject, scope?, year?}    totais, cobertura por tema, pontos fortes e fracos, classificações, mais falhadas, comunidade
 *   plan     GET {subject, minutes?, scope?, year?}  blocos do dia (continuar, revisões, recuperar, cobertura, novas, simulação)
 *
 * Decisões
 *  - Uma só passagem pelo histórico da disciplina: duas consultas (tentativas e respostas) e nada por item em ciclo. O
 *    histórico é o mesmo do estudo (ba_estudo_history_build) e as revisões vêm de ba_estudo_reviews_compute.
 *  - O âmbito é o do estudo: programa do ano do exame (ou `year`) se houver programa validado, senão estudo livre;
 *    `scope=livre` pede estudo livre mesmo havendo programa (é o que o aluno escolheu em «Mais opções»). Em
 *    programa só contam as perguntas cujos temas são TODOS elegíveis (ba_estudo_item_in_program).
 *  - Evidência de um tema = famílias distintas com resposta corrigida automaticamente à primeira vez (uma pergunta repetida
 *    quatro vezes não é evidência). Sessão = tentativa entregue. Uma só sessão nunca classifica um tema como forte ou fraco.
 *  - Semente do plano = dono + dia (Europe/Lisbon): o mesmo pedido no mesmo dia dá o mesmo plano.
 *  - `recommend` é o primeiro bloco do plano (ba_plan_recommend).
 */

ba_register_routes(array(
    'progress' => array('methods' => array('GET'), 'owner' => true, 'fn' => 'ba_act_progress'),
    'plan' => array('methods' => array('GET'), 'owner' => true, 'fn' => 'ba_act_plan'),
));

// --- contexto (uma passagem) ----------------------------------------------------------------

function ba_progress_year($in)
{
    return ba_in_int($in, 'year', 1900, 2200, false);
}

/** Âmbito pedido: 'livre', 'programa' ou null (omissão: programa do ano do exame, se houver). */
function ba_progress_scope_in($in)
{
    if (!isset($in['scope']) || $in['scope'] === '') {
        return null;
    }
    if (!is_string($in['scope']) || !in_array($in['scope'], array('livre', 'programa'), true)) {
        ba_fail('pedido_invalido', 'O âmbito é inválido.', 400);
    }
    return $in['scope'];
}

/**
 * Lê o histórico da disciplina e deriva tudo o que o progresso e o plano precisam.
 * Devolve: sd, subjectId, now, owner, st (formato do estudo), prog|null, atts, fam (âmbito: id => entrada), mixed, first
 * (família => acertou à primeira), famInfo (família => atts, last, wrong, lastWrong), topics (linhas por tema).
 */
function ba_progress_ctx($owner, $subjectId, $now, $year = null, $scope = null)
{
    $sd = ba_estudo_subject($subjectId);
    list($in, $ids) = ba_subject_in($subjectId);
    $params = array_merge(array($owner['id']), $ids);
    $atts = array();
    foreach (ba_rows('SELECT a.id AS id, a.mode AS mode, a.status AS status, a.created_at AS created_at, a.last_activity AS last_activity,
                             a.delivered_at AS delivered_at, a.item_count AS item_count, a.result_json AS result_json,
                             r.deadline_at AS deadline_at,
                             (SELECT COUNT(*) FROM ba_regrade_attempts g WHERE g.attempt_id = a.id) AS retified
                      FROM ba_attempts a LEFT JOIN ba_attempt_rules r ON r.attempt_id = a.id
                      WHERE a.owner_id = ? AND a.subject IN (' . $in . ')', $params) as $a) {
        $atts[(string)$a['id']] = $a;
    }
    $rows = ba_rows('SELECT i.attempt_id AS attempt_id, i.item_id AS item_id, i.verdict AS verdict, i.eval AS ev
                     FROM ba_attempt_items i JOIN ba_attempts a ON a.id = i.attempt_id
                     WHERE a.owner_id = ? AND a.subject IN (' . $in . ')
                     ORDER BY a.delivered_at ASC, a.id ASC, i.pos ASC', $params);
    list($atts, $rows) = ba_estudo_own_rows($subjectId, $atts, $rows);
    $hist = ba_estudo_history_build($atts, $rows);
    $rev = ba_estudo_reviews_compute($sd, $hist, $now);
    $st = array('sd' => $sd, 'hist' => $hist, 'rev' => $rev, 'saved' => array(), 'now' => $now, 'owner' => $owner);

    $examYear = ba_exam_year($now);
    $prog = $scope === 'livre' ? null : ba_estudo_program($sd['code'], $year === null ? $examYear : (int)$year);

    $fam = array();
    $mixed = 0;
    foreach ($sd['usable'] as $id => $e) {
        if ($prog !== null) {
            if (!ba_estudo_item_in_program($e['topics'], $prog)) {
                if (ba_estudo_item_mixed($e['topics'], $prog)) {
                    $mixed++;
                }
                continue;
            }
        }
        $fam[$id] = $e;
    }

    // primeira resposta corrigida automaticamente de cada família, sessões e último erro
    $first = array();
    $info = array();
    $itemsOf = array();
    foreach ($hist['events'] as $ev) {
        if (($ev['res'] !== 'correct' && $ev['res'] !== 'wrong') || $ev['ev'] === 'self') {
            continue;
        }
        $id = $ev['id'];
        if (!isset($first[$id])) {
            $first[$id] = $ev['res'] === 'correct';
        }
        if (!isset($info[$id])) {
            $info[$id] = array('atts' => array(), 'last' => 0, 'wrong' => 0, 'lastWrong' => null);
        }
        $info[$id]['atts'][$ev['att']] = true;
        if ($ev['ts'] > $info[$id]['last']) {
            $info[$id]['last'] = $ev['ts'];
        }
        if ($ev['res'] === 'wrong') {
            $info[$id]['wrong']++;
            if ($info[$id]['lastWrong'] === null || $ev['ts'] > $info[$id]['lastWrong']) {
                $info[$id]['lastWrong'] = $ev['ts'];
            }
        }
    }
    foreach ($rows as $r) { // itens das tentativas em curso (para estimar o tempo que falta)
        $aid = (string)$r['attempt_id'];
        if (isset($atts[$aid]) && $atts[$aid]['status'] === 'in_progress') {
            $itemsOf[$aid][] = (string)$r['item_id'];
        }
    }
    $ctx = array('sd' => $sd, 'subjectId' => $subjectId, 'now' => $now, 'owner' => $owner, 'st' => $st, 'prog' => $prog,
        'examYear' => $examYear, 'atts' => $atts, 'fam' => $fam, 'mixed' => $mixed, 'first' => $first, 'info' => $info,
        'itemsOf' => $itemsOf);
    $ctx['topics'] = ba_progress_topic_rows($ctx);
    return $ctx;
}

function ba_progress_scope($ctx)
{
    if ($ctx['prog'] !== null) {
        return array('kind' => 'programa', 'year' => (int)$ctx['prog']['year'], 'rulesVersion' => $ctx['prog']['rulesVersion']);
    }
    return array('kind' => 'livre');
}

function ba_progress_pct($rate)
{
    return (int)round($rate * 100);
}

/** Linhas por tema do âmbito, com denominadores reais e estado explicado. */
function ba_progress_topic_rows($ctx)
{
    $sd = $ctx['sd'];
    $prog = $ctx['prog'];
    $minEv = ba_estudo_cfg_int('progress_min_evidence', 4, 1, 50);
    $ids = array();
    if ($prog !== null) {
        $el = array_flip($prog['eligibleTopics']);
        foreach ($sd['topics'] as $id => $t) {
            if (isset($el[$id])) {
                $ids[] = $id;
            }
        }
    } else {
        $ids = array_keys($sd['topics']);
    }
    $rows = array();
    foreach ($ids as $id) {
        $t = $sd['topics'][$id];
        $rows[$id] = array('id' => $id, 'title' => $t['title'], 'theme' => $t['theme'], 'grade' => $t['grade'], 'available' => 0,
            'seen' => 0, 'ft' => array(0, 0), 'sessions' => array(), 'lastAt' => null);
    }
    $seen = $ctx['st']['hist']['seen'];
    foreach ($ctx['fam'] as $fid => $e) {
        $isSeen = isset($seen[$fid]);
        $first = isset($ctx['first'][$fid]) ? $ctx['first'][$fid] : null;
        foreach (array_unique($e['topics']) as $tid) {
            if (!isset($rows[$tid])) {
                continue;
            }
            $rows[$tid]['available']++;
            if ($isSeen) {
                $rows[$tid]['seen']++;
            }
            if ($first !== null) {
                $rows[$tid]['ft'][1]++;
                if ($first) {
                    $rows[$tid]['ft'][0]++;
                }
                $in = $ctx['info'][$fid];
                foreach ($in['atts'] as $aid => $_) {
                    $rows[$tid]['sessions'][$aid] = true;
                }
                if ($rows[$tid]['lastAt'] === null || $in['last'] > $rows[$tid]['lastAt']) {
                    $rows[$tid]['lastAt'] = $in['last'];
                }
            }
        }
    }
    foreach ($rows as $id => $r) {
        $s = ba_progress_topic_state($r, $minEv);
        $rows[$id]['state'] = $s[0];
        $rows[$id]['why'] = $s[1];
        $rows[$id]['rate'] = $r['ft'][1] > 0 ? $r['ft'][0] / $r['ft'][1] : null;
    }
    return $rows;
}

/** Estado de um tema e o porquê, em português com números. */
function ba_progress_topic_state($r, $minEv)
{
    $avail = $r['available'];
    if ($r['seen'] === 0) {
        if ($avail < 1) {
            return array('sem_dados', 'Este tema ainda não tem perguntas disponíveis.');
        }
        return array('sem_dados', $avail === 1 ? 'Ainda não viste a única pergunta deste tema.'
            : 'Ainda não viste nenhuma das ' . $avail . ' perguntas deste tema.');
    }
    $cor = $r['ft'][0];
    $tot = $r['ft'][1];
    $ses = count($r['sessions']);
    if ($tot === 0) {
        return array('a_comecar', 'Viste ' . ba_estudo_pl($r['seen'], 'pergunta', 'perguntas')
            . ', mas ainda sem respostas corrigidas automaticamente para avaliar o tema.');
    }
    $base = $cor . ' de ' . $tot . ' ' . ((int)$cor === 1 ? 'certa' : 'certas') . ' à primeira, em ' . ba_estudo_pl($ses, 'sessão', 'sessões');
    if ($tot < $minEv || $ses < 2) {
        return array('a_comecar', $base . '; ainda é pouco para avaliar (são precisas pelo menos ' . $minEv
            . ' respostas em 2 sessões).');
    }
    $rate = $cor / $tot;
    $txt = $base . ' (' . ba_progress_pct($rate) . ' %).';
    if ($rate >= 0.75) {
        return array('forte', $txt);
    }
    if ($rate < 0.5) {
        return array('fraco', $txt);
    }
    return array('em_curso', $txt);
}

function ba_progress_label($e, $sd)
{
    $t = '';
    foreach ($e['topics'] as $tid) {
        if (isset($sd['topics'][$tid])) {
            $t = $sd['topics'][$tid]['title'];
            break;
        }
    }
    $l = $e['number'] !== null && $e['number'] !== '' ? 'Pergunta ' . $e['number'] : 'Pergunta';
    return $t !== '' ? $l . ' (' . $t . ')' : $l;
}

// --- comunidade ---------------------------------------------------------------------------------

/** Taxas da comunidade (C15) das famílias do âmbito; array() se a função não existir ou falhar. */
function ba_progress_community_rates($ctx)
{
    if (!function_exists('ba_community_rates') || !$ctx['fam']) {
        return array();
    }
    try {
        $r = ba_community_rates(array_keys($ctx['fam']));
    } catch (Throwable $e) {
        error_log('[bomaluno] falha nas taxas da comunidade: ' . get_class($e));
        return array();
    }
    $out = array();
    if (is_array($r)) {
        foreach ($r as $f => $x) {
            if (is_array($x) && isset($x['rate']) && isset($ctx['fam'][(string)$f])) {
                $out[(string)$f] = $x;
            }
        }
    }
    return $out;
}

// --- ação progress ------------------------------------------------------------------------------

function ba_act_progress($ctx)
{
    $subjectId = ba_in_subject($ctx['in']);
    $pc = ba_progress_ctx($ctx['owner'], $subjectId, $ctx['now'], ba_progress_year($ctx['in']), ba_progress_scope_in($ctx['in']));
    return ba_progress_build($pc);
}

function ba_progress_build($pc)
{
    $sd = $pc['sd'];
    $hist = $pc['st']['hist'];
    $now = $pc['now'];
    $notes = array();

    // totais
    $delivered = 0;
    $sims = 0;
    foreach ($pc['atts'] as $a) {
        if ($a['status'] === 'delivered') {
            $delivered++;
            if ($a['mode'] === 'simulacao') {
                $sims++;
            }
        }
    }
    $answered = 0;
    $auto = 0;
    $pending = 0;
    foreach ($hist['events'] as $ev) {
        if ($ev['res'] === 'correct' || $ev['res'] === 'wrong') {
            $answered++;
            if ($ev['ev'] !== 'self') {
                $auto++;
            }
        } elseif ($ev['res'] === 'pending') {
            $answered++;
            $pending++;
        } elseif ($ev['res'] === 'paper') {
            $pending++;
        }
    }
    $ftC = 0;
    foreach ($pc['first'] as $ok) {
        if ($ok) {
            $ftC++;
        }
    }
    $totals = array('attempts' => count($pc['atts']), 'delivered' => $delivered, 'answered' => $answered, 'autoGraded' => $auto,
        'firstTry' => array('correct' => $ftC, 'total' => count($pc['first'])), 'pending' => $pending, 'simulations' => $sims);

    // cobertura
    $topics = array();
    $covered = 0;
    $strong = array();
    $weak = array();
    foreach ($pc['topics'] as $r) {
        if ($r['available'] < 1 && $r['seen'] < 1) {
            continue; // tema sem perguntas utilizáveis no âmbito: não há denominador
        }
        if ($r['seen'] > 0) {
            $covered++;
        }
        $topics[] = array('id' => $r['id'], 'title' => $r['title'], 'theme' => $r['theme'], 'grade' => $r['grade'],
            'available' => $r['available'], 'seen' => $r['seen'], 'firstTry' => array('correct' => $r['ft'][0], 'total' => $r['ft'][1]),
            'lastAt' => $r['lastAt'], 'state' => $r['state'], 'why' => $r['why']);
        if ($r['state'] === 'forte') {
            $strong[] = $r;
        } elseif ($r['state'] === 'fraco') {
            $weak[] = $r;
        }
    }
    usort($strong, function ($a, $b) {
        return $a['rate'] < $b['rate'] ? 1 : ($a['rate'] > $b['rate'] ? -1 : strcmp($a['id'], $b['id']));
    });
    usort($weak, function ($a, $b) {
        return $a['rate'] < $b['rate'] ? -1 : ($a['rate'] > $b['rate'] ? 1 : strcmp($a['id'], $b['id']));
    });

    // classificações (mais recentes primeiro)
    $del = array();
    foreach ($pc['atts'] as $a) {
        if ($a['status'] === 'delivered' && $a['delivered_at'] !== null) {
            $del[] = $a;
        }
    }
    usort($del, function ($a, $b) {
        return ((int)$a['delivered_at'] !== (int)$b['delivered_at']) ? (int)$b['delivered_at'] - (int)$a['delivered_at'] : strcmp($b['id'], $a['id']);
    });
    $scores = array();
    foreach (array_slice($del, 0, 30) as $a) {
        $res = $a['result_json'] !== null ? json_decode($a['result_json'], true) : null;
        if (!is_array($res) || !isset($res['counts'])) {
            continue;
        }
        $c = $res['counts'];
        $cor = (int)(isset($c['correct']) ? $c['correct'] : 0);
        $wr = (int)(isset($c['wrong']) ? $c['wrong'] : 0);
        $bl = (int)(isset($c['blank']) ? $c['blank'] : 0);
        $pe = (int)(isset($c['pending']) ? $c['pending'] : 0) + (int)(isset($c['paper']) ? $c['paper'] : 0);
        $e = array('attempt' => (string)$a['id'], 'at' => (int)$a['delivered_at'], 'mode' => (string)$a['mode'], 'correct' => $cor,
            'total' => $cor + $wr + $bl, 'pending' => $pe);
        if ($a['mode'] === 'simulacao' && isset($res['simulation']) && is_array($res['simulation'])) {
            $s = $res['simulation'];
            $e['points'] = array('earned' => $s['earned'], 'max' => $s['max'], 'pendingPoints' => $s['pendingPoints']);
            $e['scale20'] = isset($s['scaled']) ? $s['scaled'] : null;
        }
        $e['retified'] = (int)$a['retified'] > 0;
        $scores[] = $e;
    }

    // mais falhadas por mim
    $recovered = array();
    foreach ($pc['st']['rev']['recovered'] as $r) {
        $recovered[$r['itemId']] = true;
    }
    $missed = array();
    foreach ($pc['info'] as $fid => $in) {
        if ($in['wrong'] < 1 || !isset($sd['usable'][$fid])) {
            continue;
        }
        $e = $sd['usable'][$fid];
        $p = isset($sd['papers'][$e['file']]) ? $sd['papers'][$e['file']]['label'] : '';
        $missed[] = array('family' => $fid, 'itemId' => $fid, 'v' => $e['v'], 'label' => ba_progress_label($e, $sd), 'paperLabel' => $p,
            'wrong' => $in['wrong'], 'lastWrongAt' => $in['lastWrong'], 'recovered' => isset($recovered[$fid]), 'anchor' => $e['anchor'],
            'topics' => array_values($e['topics']), 'topic' => $e['topics'] ? (string)reset($e['topics']) : null);
    }
    usort($missed, function ($a, $b) {
        if ($a['recovered'] !== $b['recovered']) {
            return $a['recovered'] ? 1 : -1;
        }
        if ($a['wrong'] !== $b['wrong']) {
            return $b['wrong'] - $a['wrong'];
        }
        if ($a['lastWrongAt'] !== $b['lastWrongAt']) {
            return $b['lastWrongAt'] - $a['lastWrongAt'];
        }
        return strcmp($a['family'], $b['family']);
    });
    $missed = array_slice($missed, 0, 10);

    // comunidade
    $rates = ba_progress_community_rates($pc);
    $minFam = ba_estudo_cfg_int('progress_min_community_families', 5, 1, 100);
    $hard = array();
    $cmpFam = 0;
    $cmpC = 0;
    $cmpSum = 0.0;
    foreach ($rates as $f => $x) {
        if (!empty($x['suspect'])) {
            continue;
        }
        $lvl = isset($x['level']) ? (string)$x['level'] : '';
        if ($lvl === 'dificil' || $lvl === 'muito_dificil') {
            $e = $pc['fam'][$f];
            $hard[] = array('family' => $f, 'label' => ba_progress_label($e, $sd), 'rate' => round((float)$x['rate'], 3),
                'participants' => (int)(isset($x['participants']) ? $x['participants'] : 0), 'level' => $lvl);
        }
        if (isset($pc['first'][$f])) {
            $cmpFam++;
            if ($pc['first'][$f]) {
                $cmpC++;
            }
            $cmpSum += (float)(isset($x['raw']) ? $x['raw'] : $x['rate']);
        }
    }
    usort($hard, function ($a, $b) {
        if ($a['rate'] != $b['rate']) {
            return $a['rate'] < $b['rate'] ? -1 : 1;
        }
        return ($a['participants'] !== $b['participants']) ? $b['participants'] - $a['participants'] : strcmp($a['family'], $b['family']);
    });
    $hard = array_slice($hard, 0, 10);
    $comparison = null;
    if ($cmpFam >= $minFam) {
        $comparison = array('families' => $cmpFam, 'mine' => array('correct' => $cmpC, 'total' => $cmpFam),
            'community' => array('mean' => round($cmpSum / $cmpFam, 3)));
    } else {
        $notes[] = 'Ainda não há dados suficientes da comunidade.';
    }

    if ($delivered === 0) {
        $notes[] = 'Ainda não entregaste nenhuma tentativa nesta disciplina.';
    } elseif ($delivered === 1) {
        $notes[] = 'Só tens uma sessão nesta disciplina; ainda é cedo para falar de pontos fortes ou fracos.';
    }
    if ($pending > 0) {
        $notes[] = 'Tens ' . ba_estudo_pl($pending, 'resposta por avaliar', 'respostas por avaliar')
            . ' (escrita ou em papel); não entram nas contas de acerto.';
    }
    if ($pc['prog'] !== null && $pc['mixed'] > 0) {
        $notes[] = ba_estudo_pl($pc['mixed'], 'pergunta mistura', 'perguntas misturam') . ' temas dentro e fora do programa de '
            . $pc['prog']['year'] . ' e ficam de fora da cobertura.';
    }

    return array('subject' => $sd['subject']['id'], 'scope' => ba_progress_scope($pc), 'totals' => $totals,
        'coverage' => array('topics' => $topics, 'covered' => $covered, 'total' => count($topics)),
        'strengths' => array_column($strong, 'id'), 'weaknesses' => array_column($weak, 'id'), 'scores' => $scores,
        'mostMissed' => $missed, 'communityHard' => $hard ? $hard : null, 'comparison' => $comparison, 'notes' => $notes);
}

// --- plano --------------------------------------------------------------------------------------

function ba_act_plan($ctx)
{
    $subjectId = ba_in_subject($ctx['in']);
    $minutes = ba_in_int($ctx['in'], 'minutes', 10, 120, false);
    $pc = ba_progress_ctx($ctx['owner'], $subjectId, $ctx['now'], ba_progress_year($ctx['in']), ba_progress_scope_in($ctx['in']));
    $plan = ba_plan_compute($pc, $minutes === null ? 25 : $minutes);
    foreach ($plan['blocks'] as $i => $b) {
        unset($plan['blocks'][$i]['composition']);
    }
    return $plan;
}

function ba_plan_seed($ctx)
{
    return (int)(crc32($ctx['owner']['id'] . '|plano|' . ba_estudo_day($ctx['now'])) & 0x7fffffff);
}

function ba_plan_req($ctx, $source, $n, $topics = array())
{
    $r = ba_estudo_req($ctx['subjectId'], $ctx['prog'] !== null ? 'programa' : 'livre', $source, $n, $topics);
    if ($ctx['prog'] !== null) {
        $r['year'] = (int)$ctx['prog']['year'];
    }
    return $r;
}

/**
 * Tenta compor um bloco com no máximo $maxN perguntas que caibam em $maxMin minutos (reduz n até caber).
 * Devolve array(req, run, minutos) ou null. $force aceita o bloco mesmo que ultrapasse o tempo (primeiro bloco do dia).
 */
function ba_plan_try($ctx, $stw, $source, $maxN, $maxMin, $seed, $topics, $force)
{
    $n = $maxN;
    while ($n >= 1) {
        $req = ba_plan_req($ctx, $source, $n, $topics);
        $run = ba_estudo_run($stw, $req, $seed);
        if (!$run['enough']) {
            if ($run['cur'] < 1) {
                return null;
            }
            $n = min($n - 1, $run['cur']);
            continue;
        }
        $min = ba_estudo_minutes_for($run['items']);
        if ($min <= $maxMin || $n === 1) {
            if ($min > $maxMin && !$force) {
                return null;
            }
            return array($req, $run, $min);
        }
        $n--;
    }
    return null;
}

function ba_plan_topic_refs($ctx, $ids)
{
    $out = array();
    foreach ($ids as $id) {
        $out[] = array('id' => $id, 'title' => isset($ctx['sd']['topics'][$id]) ? $ctx['sd']['topics'][$id]['title'] : $id);
    }
    return $out;
}

function ba_plan_names($ctx, $ids)
{
    $n = array();
    foreach ($ids as $id) {
        $n[] = '«' . (isset($ctx['sd']['topics'][$id]) ? $ctx['sd']['topics'][$id]['title'] : $id) . '»';
    }
    if (count($n) < 2) {
        return implode('', $n);
    }
    $last = array_pop($n);
    return implode(', ', $n) . ' e ' . $last;
}

/** Nº de erros por recuperar (pendentes, devidos ou não) por tema. */
function ba_plan_error_counts($st)
{
    $c = array();
    foreach ($st['rev']['pendMap'] as $d) {
        foreach ($d['topics'] as $t) {
            $c[$t['id']] = (isset($c[$t['id']]) ? $c[$t['id']] : 0) + 1;
        }
    }
    return $c;
}

/**
 * Plano do dia. Ordem: continuar, revisões devidas (no máximo plan_max_reviews), recuperar temas fracos ou com erros,
 * cobertura de um tema nunca estudado, perguntas novas e, à parte do tempo, simulação. Cada bloco guarda `composition`
 * (retirada na ação `plan`).
 */
function ba_plan_compute($ctx, $minutes)
{
    $seed = ba_plan_seed($ctx);
    $st = $ctx['st'];
    $stw = $st; // as perguntas já escolhidas para um bloco não entram noutro
    $now = $ctx['now'];
    $hist = $st['hist'];
    $blocks = array();
    $skipped = array();
    $remaining = $minutes;
    $noHistory = !$hist['seen'] && $hist['delivered'] === 0;
    $take = function ($fit) use (&$stw) {
        foreach ($fit[1]['items'] as $e) {
            $stw['hist']['seen'][$e['id']] = true;
        }
    };
    $full = function ($kind) use (&$skipped, $minutes) {
        $skipped[] = array('kind' => $kind, 'why' => 'Fica para outro dia: o plano de hoje, de ' . $minutes . ' minutos, já está cheio.');
    };
    $push = function ($kind, $label, $reason, $fit, $topics) use (&$blocks, &$remaining, $seed, $take) {
        $b = array('kind' => $kind, 'label' => $label, 'reason' => $reason,
            'request' => ba_estudo_alt_request($fit[0], array('seed' => $seed)), 'n' => count($fit[1]['items']), 'minutes' => $fit[2]);
        if ($topics) {
            $b['topics'] = $topics;
        }
        $b['composition'] = $fit[1]['composition'];
        $blocks[] = $b;
        $remaining = max(0, $remaining - $fit[2]);
        $take($fit);
    };

    // 1. continuar a tentativa em curso
    $cont = null;
    foreach ($ctx['atts'] as $a) {
        if ($a['status'] !== 'in_progress' || ba_effective_status($a, $now) !== 'in_progress') {
            continue;
        }
        if ($a['deadline_at'] !== null && (int)$a['deadline_at'] < $now) {
            continue; // simulação cujo tempo terminou: o servidor entrega-a no próximo pedido
        }
        if ($cont === null || (int)$a['last_activity'] > (int)$cont['last_activity']) {
            $cont = $a;
        }
    }
    if ($cont !== null) {
        $total = max(1, (int)$cont['item_count']);
        $done = (int)ba_val('SELECT COUNT(*) FROM ba_answers WHERE attempt_id = ?', array($cont['id']));
        $left = max(1, $total - $done);
        $ents = array();
        foreach (isset($ctx['itemsOf'][$cont['id']]) ? $ctx['itemsOf'][$cont['id']] : array() as $id) {
            if (isset($ctx['sd']['usable'][$id])) {
                $ents[] = $ctx['sd']['usable'][$id];
            }
        }
        $min = $ents ? max(1, (int)ceil(ba_estudo_minutes_for($ents) * $left / $total)) : max(1, (int)ceil($left * 1.5));
        $isSim = $cont['mode'] === 'simulacao';
        $blocks[] = array('kind' => 'continuar', 'label' => $isSim ? 'Continuar a simulação' : 'Continuar o treino',
            'reason' => 'Tens uma tentativa por acabar com ' . ba_estudo_pl($total, 'pergunta', 'perguntas') . ': '
                . ba_estudo_pl($done, 'já respondida', 'já respondidas') . ', faltam ' . $left . ' (cerca de '
                . ba_estudo_pl($min, 'minuto', 'minutos') . '). As respostas já estão guardadas.',
            'request' => array('attempt' => (string)$cont['id'], 'mode' => (string)$cont['mode']), 'n' => $left, 'minutes' => $min);
        $remaining = max(0, $remaining - $min);
    }

    // 2. revisões devidas, no máximo plan_max_reviews por dia (as mais atrasadas primeiro)
    $dueRows = ba_estudo_pool_info($stw, ba_plan_req($ctx, 'revisoes', 1));
    $dueN = count($dueRows['pool']);
    if ($dueN > 0) {
        $cap = ba_estudo_max_reviews();
        $fit = ba_plan_try($ctx, $stw, 'revisoes', min($dueN, $cap), $remaining, $seed, array(), !$blocks);
        if ($fit === null) {
            $full('revisoes');
        } else {
            $n = count($fit[1]['items']);
            $oldest = null;
            $tc = array();
            foreach ($dueRows['pool'] as $e) {
                $d = $stw['rev']['dueMap'][$e['id']];
                if ($oldest === null || $d['wrongAt'] < $oldest) {
                    $oldest = $d['wrongAt'];
                }
            }
            $reason = 'Tens ' . ba_estudo_pl($dueN, 'pergunta', 'perguntas') . ' para rever';
            if ($oldest !== null && $now - $oldest >= 86400) {
                $reason .= ', a mais antiga errada há ' . ba_estudo_pl((int)floor(($now - $oldest) / 86400), 'dia', 'dias');
            }
            if ($dueN > $n) {
                $reason .= '. Hoje fazes as ' . $n . ' mais atrasadas; as outras ' . ($dueN - $n)
                    . ' ficam para outros dias, sem se acumularem numa lista de tarefas.';
            } else {
                $reason .= '. Fazes todas hoje.';
            }
            $topicIds = array();
            foreach ($fit[1]['items'] as $e) {
                foreach ($e['topics'] as $t) {
                    $topicIds[$t] = true;
                }
            }
            $push('revisoes', 'Rever o que erraste', $reason, $fit, ba_plan_topic_refs($ctx, array_slice(array_keys($topicIds), 0, 3)));
        }
    }

    // 3. recuperar: temas fracos (com evidência) ou com erros por recuperar, com perguntas novas do mesmo tema
    $errCount = ba_plan_error_counts($stw);
    $cand = array();
    $weakRows = array();
    foreach ($ctx['topics'] as $r) {
        if ($r['state'] === 'fraco') {
            $weakRows[] = $r;
        }
    }
    usort($weakRows, function ($a, $b) {
        return $a['rate'] < $b['rate'] ? -1 : ($a['rate'] > $b['rate'] ? 1 : strcmp($a['id'], $b['id']));
    });
    foreach ($weakRows as $r) {
        $cand[$r['id']] = true;
    }
    $byErr = array();
    foreach ($errCount as $tid => $c) {
        if (isset($ctx['topics'][$tid]) && !isset($cand[$tid])) {
            $byErr[] = array($tid, $c);
        }
    }
    usort($byErr, function ($a, $b) {
        return ($a[1] !== $b[1]) ? $b[1] - $a[1] : strcmp($a[0], $b[0]);
    });
    foreach ($byErr as $x) {
        $cand[$x[0]] = true;
    }
    $cand = array_slice(array_keys($cand), 0, 3);
    if ($cand) {
        $fit = ba_plan_try($ctx, $stw, 'novas', 5, $remaining, $seed, $cand, !$blocks);
        if ($fit === null) {
            if (ba_plan_has_new($ctx, $stw, $cand)) {
                $full('recuperar');
            } else {
                $skipped[] = array('kind' => 'recuperar', 'why' => 'Não há perguntas novas nos temas em que falhaste (' . ba_plan_names($ctx, $cand) . ').');
            }
        } else {
            $bits = array();
            foreach (array_slice($cand, 0, 2) as $tid) {
                $r = $ctx['topics'][$tid];
                if ($r['state'] === 'fraco') {
                    $bits[] = '«' . $r['title'] . '» (' . $r['ft'][0] . ' de ' . $r['ft'][1] . ' certas à primeira)';
                } else {
                    $bits[] = '«' . $r['title'] . '» (' . ba_estudo_pl(isset($errCount[$tid]) ? $errCount[$tid] : 0, 'pergunta errada', 'perguntas erradas')
                        . ' por recuperar)';
                }
            }
            $n = count($fit[1]['items']);
            $reason = 'Falhaste perguntas em ' . implode(' e ', $bits) . '. Experimenta '
                . ba_estudo_pl($n, 'pergunta nova', 'perguntas novas') . ' sobre ' . (count($cand) > 1 ? 'os mesmos temas' : 'o mesmo tema') . '.';
            $push('recuperar', 'Treinar onde erraste', $reason, $fit, ba_plan_topic_refs($ctx, $cand));
        }
    }

    // 4. cobertura: temas do âmbito que nunca estudaste
    $never = array();
    foreach ($ctx['topics'] as $r) {
        if ($r['seen'] === 0 && $r['available'] > 0) {
            $never[] = array(ba_estudo_hkey($seed, 'cob', $r['id']), $r['id']);
        }
    }
    usort($never, function ($a, $b) {
        return strcmp($a[0], $b[0]);
    });
    $coverBlock = false;
    if (!$noHistory && $never) {
        $budgetHit = false;
        foreach (array_slice($never, 0, 3) as $x) {
            $fit = ba_plan_try($ctx, $stw, 'novas', 5, $remaining, $seed, array($x[1]), !$blocks);
            if ($fit === null) {
                $budgetHit = $budgetHit || ba_plan_has_new($ctx, $stw, array($x[1]));
                continue;
            }
            $r = $ctx['topics'][$x[1]];
            $n = count($fit[1]['items']);
            $reason = 'Ainda não treinaste «' . $r['title'] . '». Queres começar com ' . ba_estudo_pl($n, 'pergunta', 'perguntas') . '?'
                . ' Já treinaste ' . (count($ctx['topics']) - count($never)) . ' de ' . count($ctx['topics']) . ' temas.';
            $push('cobertura', 'Alargar cobertura', $reason, $fit, ba_plan_topic_refs($ctx, array($x[1])));
            $coverBlock = true;
            break;
        }
        if (!$coverBlock && $budgetHit) {
            $full('cobertura');
        }
    }

    // 5. perguntas novas: primeiro treino, ou o resto do tempo se sobrar (a área menos explorada)
    if ($noHistory || !$blocks || $remaining >= 8) {
        $themeTopics = array();
        $themeName = '';
        $themeSeen = 0;
        $themeAvail = 0;
        if (!$noHistory) {
            $th = array();
            foreach ($ctx['fam'] as $fid => $e) {
                $tk = ba_estudo_primary_topic($e, null);
                $name = isset($ctx['sd']['topics'][$tk]) ? $ctx['sd']['topics'][$tk]['theme'] : '';
                if (!isset($th[$name])) {
                    $th[$name] = array(0, 0);
                }
                $th[$name][1]++;
                if (isset($stw['hist']['seen'][$fid])) {
                    $th[$name][0]++;
                }
            }
            $order = array();
            foreach ($th as $name => $c) {
                if ($c[0] < $c[1] && $name !== '') {
                    $order[] = array($c[0] / $c[1], ba_estudo_hkey($seed, 'area', $name), $name, $c);
                }
            }
            usort($order, function ($a, $b) {
                return $a[0] < $b[0] ? -1 : ($a[0] > $b[0] ? 1 : strcmp($a[1], $b[1]));
            });
            if ($order) {
                $themeName = $order[0][2];
                $themeSeen = $order[0][3][0];
                $themeAvail = $order[0][3][1];
                foreach ($ctx['topics'] as $r) {
                    if ($r['theme'] === $themeName) {
                        $themeTopics[] = $r['id'];
                    }
                }
            }
        }
        $fit = null;
        $maxMin = $noHistory || !$blocks ? max($remaining, 25) : $remaining;
        if ($themeTopics) {
            $fit = ba_plan_try($ctx, $stw, 'novas', 10, $maxMin, $seed, $themeTopics, false);
        }
        $usedTheme = $fit !== null;
        if ($fit === null) {
            $fit = ba_plan_try($ctx, $stw, 'novas', 10, $maxMin, $seed, array(), !$blocks);
        }
        if ($fit !== null) {
            $n = count($fit[1]['items']);
            if ($noHistory) {
                $reason = 'Perguntas novas: ainda não treinaste esta disciplina, por isso começas com perguntas variadas de vários temas.';
            } elseif ($usedTheme) {
                $reason = 'Perguntas novas: ' . $n . ' de «' . $themeName . '», a área que menos exploraste (viste ' . $themeSeen . ' de '
                    . $themeAvail . ' perguntas).';
            } else {
                $reason = 'Perguntas novas: ' . ba_estudo_pl($n, 'pergunta variada', 'perguntas variadas') . ' de vários temas.';
            }
            $push('novas_tema', 'Perguntas novas', $reason, $fit, $usedTheme ? ba_plan_topic_refs($ctx, $themeTopics) : array());
        } elseif (!$blocks) {
            $skipped[] = array('kind' => 'novas_tema', 'why' => $hist['seen']
                ? 'Já viste todas as perguntas disponíveis neste âmbito.' : 'Ainda não há perguntas disponíveis para esta disciplina.');
        }
    }

    // 6. simulação (sessão longa, à parte do tempo de hoje): só se estiver disponível e a última tiver mais de 14 dias
    if ($ctx['prog'] !== null) {
        $sim = ba_estudo_simulation_status($ctx['prog'], $ctx['sd']);
        if (!$sim['available']) {
            $skipped[] = array('kind' => 'simulacao', 'why' => $sim['reason']);
        } else {
            $last = null;
            $running = false;
            foreach ($ctx['atts'] as $a) {
                if ($a['mode'] !== 'simulacao') {
                    continue;
                }
                if ($a['status'] === 'delivered' && $a['delivered_at'] !== null) {
                    $last = $last === null ? (int)$a['delivered_at'] : max($last, (int)$a['delivered_at']);
                } elseif ($a['status'] === 'in_progress') {
                    $running = true;
                }
            }
            if ($running) {
                $skipped[] = array('kind' => 'simulacao', 'why' => 'Tens uma simulação por acabar.');
            } elseif ($hist['delivered'] < 1) {
                $skipped[] = array('kind' => 'simulacao', 'why' => 'A simulação é sugerida depois de fazeres algum treino.');
            } elseif ($last !== null && $now - $last <= 14 * 86400) {
                $d = (int)floor(($now - $last) / 86400);
                $skipped[] = array('kind' => 'simulacao', 'why' => 'A última simulação foi há ' . ba_estudo_pl($d, 'dia', 'dias')
                    . '; só voltamos a sugerir uma passados 14 dias.');
            } else {
                $nq = function_exists('ba_simulation_slots') ? count(ba_simulation_slots($ctx['prog']['simulation'])) : 0;
                $reason = 'Tens tempo para uma prova completa? Dura ' . $sim['durationMin'] . ' minutos (mais ' . $sim['toleranceMin']
                    . ' de tolerância) e tem ' . ba_estudo_pl($nq, 'pergunta', 'perguntas') . '; conta à parte do tempo de hoje. '
                    . ($last === null ? 'Ainda não fizeste nenhuma.' : 'A última foi há ' . ba_estudo_pl((int)floor(($now - $last) / 86400), 'dia', 'dias') . '.');
                $blocks[] = array('kind' => 'simulacao', 'label' => 'Fazer uma simulação de prova', 'reason' => $reason,
                    'request' => array('subject' => $ctx['subjectId'], 'year' => (int)$ctx['prog']['year']), 'n' => $nq,
                    'minutes' => (int)$sim['durationMin']);
            }
        }
    }

    return array('date' => ba_estudo_day($now), 'minutes' => $minutes, 'blocks' => $blocks, 'skipped' => $skipped);
}

/** Há perguntas novas (ainda não vistas nem já escolhidas) nestes temas, no âmbito? Distingue «falta de tempo» de «sem inventário». */
function ba_plan_has_new($ctx, $stw, $topics)
{
    $tp = array_flip($topics);
    foreach ($ctx['fam'] as $fid => $e) {
        if (!isset($stw['hist']['seen'][$fid]) && ba_estudo_has_topic($e, $tp)) {
            return true;
        }
    }
    return false;
}

// --- recomendação (primeiro bloco do plano, no formato antigo) ------------------------------------

function ba_plan_recommend($owner, $subjectId, $now, $year = null, $scope = null)
{
    $pc = ba_progress_ctx($owner, $subjectId, $now, $year, $scope);
    $plan = ba_plan_compute($pc, 25);
    $b = $plan['blocks'] ? $plan['blocks'][0] : null;
    if ($b === null) {
        $reason = $pc['st']['hist']['seen'] ? 'Já viste todas as perguntas disponíveis neste âmbito. Podes resolver uma prova anterior ou rever as guardadas.'
            : 'Ainda não há perguntas disponíveis para esta disciplina.';
        return array('kind' => 'nenhuma', 'label' => '', 'request' => null, 'reason' => $reason);
    }
    $comp = isset($b['composition']) ? $b['composition'] : null;
    $out = array('kind' => 'novas', 'label' => $b['label'], 'request' => $b['request'], 'reason' => $b['reason'], 'composition' => $comp,
        'n' => $b['n']);
    switch ($b['kind']) {
        case 'continuar':
            return array('kind' => 'continuar', 'label' => $b['label'], 'request' => null, 'attempt' => $b['request']['attempt'],
                'reason' => $b['reason'], 'composition' => null, 'n' => $b['n']);
        case 'simulacao':
            return array('kind' => 'simulacao', 'label' => $b['label'], 'request' => null, 'reason' => $b['reason'],
                'composition' => null, 'n' => $b['n']);
        case 'revisoes':
            // formato antigo: sessão mista de 10 que inclui as revisões devidas (as mais atrasadas primeiro)
            $out['kind'] = 'revisoes';
            $out['label'] = 'Recuperar erros';
            $seed = ba_plan_seed($pc);
            $fit = ba_estudo_fit($pc['st'], ba_plan_req($pc, 'misto', 10), $seed);
            if ($fit && $fit[1]['composition']['revisoes'] > 0) {
                $rv = $fit[1]['composition']['revisoes'];
                $oldest = null;
                $tc = array();
                foreach ($pc['st']['rev']['due'] as $d) {
                    if ($oldest === null || $d['wrongAt'] < $oldest) {
                        $oldest = $d['wrongAt'];
                    }
                    foreach ($d['topics'] as $t) {
                        $tc[$t['title']] = true;
                    }
                }
                $reason = 'Tens ' . ba_estudo_pl($rv, 'pergunta', 'perguntas') . ' para rever';
                if ($tc) {
                    $reason .= ' (' . implode(', ', array_slice(array_keys($tc), 0, 2)) . ')';
                }
                if ($oldest !== null && $now - $oldest >= 86400) {
                    $reason .= ', erradas há ' . ba_estudo_pl((int)floor(($now - $oldest) / 86400), 'dia', 'dias');
                }
                $out['request'] = ba_estudo_alt_request($fit[0], array('seed' => $seed));
                $out['reason'] = $reason . '. ' . $fit[1]['explain'];
                $out['composition'] = $fit[1]['composition'];
                $out['n'] = count($fit[1]['items']);
            }
            return $out;
        case 'recuperar':
            $out['kind'] = 'dificuldades';
            return ba_plan_rec_widen($pc, $out, 'recuperar');
        case 'cobertura':
            $out['kind'] = 'cobertura';
            return ba_plan_rec_widen($pc, $out, 'cobertura');
        default:
            $out['kind'] = 'novas';
            return ba_plan_quick10($pc, $out);
    }
}

/**
 * Botão principal (H9): a mesma intenção do primeiro bloco (temas e origem), alargada até 10 perguntas. O bloco do plano
 * fica cortado ao tempo do dia; o botão não. O número no texto acompanha o novo total.
 */
function ba_plan_rec_widen($pc, $out, $kind)
{
    $before = (int)$out['n'];
    $out = ba_plan_quick10($pc, $out);
    $n = (int)$out['n'];
    if ($n === $before) {
        return $out;
    }
    if ($kind === 'recuperar') {
        $out['reason'] = preg_replace('/Experimenta \d+ perguntas? novas? sobre/u', 'Experimenta ' . ba_estudo_pl($n, 'pergunta nova', 'perguntas novas') . ' sobre', $out['reason'], 1);
    } else {
        $out['reason'] = preg_replace('/Queres começar com \d+ perguntas?\?/u', 'Queres começar com ' . ba_estudo_pl($n, 'pergunta', 'perguntas') . '?', $out['reason'], 1);
    }
    return $out;
}

/**
 * Alarga o pedido do primeiro bloco até 10 perguntas, com a mesma origem e os mesmos temas, se houver inventário; senão fica
 * com o que o bloco já tinha. Usado pelo botão principal para perguntas novas, recuperação e cobertura (auditoria 3).
 */
function ba_plan_quick10($pc, $out)
{
    $req = $out['request'];
    if (!is_array($req) || !isset($req['n']) || (int)$req['n'] >= 10) {
        return $out;
    }
    $seed = ba_plan_seed($pc);
    $fit = ba_estudo_fit($pc['st'], ba_plan_req($pc, (string)$req['source'], 10, isset($req['topics']) ? $req['topics'] : array()), $seed);
    if ($fit && count($fit[1]['items']) > (int)$out['n']) {
        $out['request'] = ba_estudo_alt_request($fit[0], array('seed' => $seed));
        $out['composition'] = $fit[1]['composition'];
        $out['n'] = count($fit[1]['items']);
    }
    return $out;
}
