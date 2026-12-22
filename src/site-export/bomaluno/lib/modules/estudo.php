<?php
/**
 * Bom Aluno · M3 · estudo: opções, seleção, revisão de erros, guardadas, recomendação e bloqueio da simulação.
 * Compatível com PHP 7.4 a 8.3. Todas as ações têm dono (X-BA-Visitor ou conta).
 *
 * Ações
 *   options   GET  {subject}
 *   select    POST {subject, scope, topics, fmt, source, paper?, n, years?, seed?}
 *   reviews   GET  {subject}
 *   recommend GET  {subject}
 *   saved     POST {itemId, saved, subject?}
 *   simulate  POST {subject, ...}   (só bloqueio + ponto de extensão ba_simulation_build())
 *
 * Decisões
 *  - O motor de revisão calcula-se das tentativas ENTREGUES do dono (ba_attempts/ba_attempt_items). Sem gancho no núcleo.
 *  - «Visto» = o dono tem a família (item id) em qualquer tentativa (em curso, expirada ou entregue).
 *  - Um item entra em revisão quando o veredicto é `wrong` (eval `self`/papel/pendente nunca conta). O ciclo conta a partir
 *    do ÚLTIMO erro. Prazos exatos em segundos: erro + review_days[k] dias (config `review_days`, omissão [1,3,7]).
 *  - Recuperado: dois acertos independentes (tentativas distintas e dias distintos, ambos depois do erro e fora da
 *    tentativa do erro). Os acertos podem ser do próprio item ou de OUTRO item do mesmo tema. Se existir outro item
 *    utilizável no tema, pelo menos um dos dois acertos tem de ser de outro item; se não existir, recupera com
 *    onlyRepeated = true («só repetido»). Dia = dia civil no fuso `review_tz` (omissão Europe/Lisbon).
 *  - Seleção determinística para uma seed (ordenação por md5(seed|id); sem mt_rand). A seed vai em `meta` do `start`.
 *  - Modo do `start`: o núcleo só aceita treino|tema|erros|novas|guardadas|prova; a resposta traz `mode` já mapeado
 *    (misto => treino, revisoes => erros).
 */

ba_register_routes(array(
    'options' => array('methods' => array('GET'), 'owner' => true, 'fn' => 'ba_act_estudo_options'),
    'select' => array('methods' => array('POST'), 'owner' => true, 'fn' => 'ba_act_estudo_select'),
    'reviews' => array('methods' => array('GET'), 'owner' => true, 'fn' => 'ba_act_estudo_reviews'),
    'recommend' => array('methods' => array('GET'), 'owner' => true, 'fn' => 'ba_act_estudo_recommend'),
    'saved' => array('methods' => array('POST'), 'owner' => true, 'fn' => 'ba_act_estudo_saved'),
    'simulate' => array('methods' => array('POST'), 'owner' => true, 'fn' => 'ba_act_estudo_simulate'),
));

// --- utilitários ------------------------------------------------------------------------

function ba_estudo_pl($n, $um, $varios)
{
    return $n . ' ' . ((int)$n === 1 ? $um : $varios);
}

function ba_estudo_tz()
{
    $c = ba_config();
    $n = (isset($c['review_tz']) && is_string($c['review_tz']) && $c['review_tz'] !== '') ? $c['review_tz'] : 'Europe/Lisbon';
    try {
        return new DateTimeZone($n);
    } catch (Exception $e) {
        return new DateTimeZone('UTC');
    }
}

function ba_estudo_day($ts, $fmt = 'Y-m-d')
{
    $d = new DateTime('@' . (int)$ts);
    $d->setTimezone(ba_estudo_tz());
    return $d->format($fmt);
}

/** Calendário de revisão em dias (config review_days, omissão [1,3,7]). */
function ba_estudo_review_days()
{
    $c = ba_config();
    $out = array();
    if (isset($c['review_days']) && is_array($c['review_days'])) {
        foreach ($c['review_days'] as $d) {
            if ((is_int($d) || (is_string($d) && preg_match('/^[0-9]{1,3}$/', $d))) && (int)$d >= 0 && (int)$d <= 365) {
                $out[] = (int)$d;
            }
        }
    }
    return $out ? $out : array(1, 3, 7);
}

function ba_estudo_hkey($seed, $salt, $id)
{
    return md5($seed . '|' . $salt . '|' . $id);
}

/** Ordena entradas (arrays com 'id') por chave determinística da seed. */
function ba_estudo_shuffle($entries, $seed, $salt)
{
    $keyed = array();
    foreach ($entries as $e) {
        $keyed[] = array(ba_estudo_hkey($seed, $salt, $e['id']), $e);
    }
    usort($keyed, function ($a, $b) {
        return strcmp($a[0], $b[0]);
    });
    $out = array();
    foreach ($keyed as $k) {
        $out[] = $k[1];
    }
    return $out;
}

function ba_estudo_phase_label($phase)
{
    if (preg_match('/^([0-9])-fase$/', (string)$phase, $m)) {
        return $m[1] . '.ª fase';
    }
    return str_replace('-', ' ', (string)$phase);
}

// --- catálogo: dados da disciplina ----------------------------------------------------

/**
 * Dados derivados do índice da disciplina (cache por pedido, junto da cache do catálogo):
 *   subject, code, topics[id=>{id,title,theme,grade}], usable[id=>entry] (família: maior v não excluída, por ordem do catálogo),
 *   fileItems[file=>[entry...]] (não excluídas, ordem original), fileExcluded[file=>n], papers[file=>meta].
 */
function ba_estudo_subject($subjectId)
{
    $c = &ba_catalog_cache();
    $ck = 'estudo:' . $subjectId;
    if (isset($c[$ck])) {
        return $c[$ck];
    }
    $idx = ba_catalog_subject_index($subjectId);
    $s = $idx['subject'];
    $j = ba_catalog_read($s['indexFile']);
    $topics = array();
    if (isset($j['topics']) && is_array($j['topics'])) {
        foreach ($j['topics'] as $t) {
            if (is_array($t) && isset($t['id'])) {
                $topics[(string)$t['id']] = array(
                    'id' => (string)$t['id'],
                    'title' => isset($t['title']) ? (string)$t['title'] : (string)$t['id'],
                    'theme' => isset($t['theme']) ? (string)$t['theme'] : '',
                    'grade' => isset($t['grade']) ? $t['grade'] : null,
                );
            }
        }
    }
    $best = array();
    $fileItems = array();
    $fileExcluded = array();
    $papers = array();
    $pos = 0;
    foreach ($j['items'] as $it) {
        $pos++;
        $file = isset($it['file']) ? (string)$it['file'] : '';
        $excluded = (isset($it['eval']) && $it['eval'] === 'excluded') || !empty($it['excl']);
        $tp = array();
        if (isset($it['topics']) && is_array($it['topics'])) {
            foreach ($it['topics'] as $x) {
                $tp[] = (string)$x;
            }
        }
        $e = array(
            'id' => (string)$it['id'],
            'v' => (int)$it['v'],
            'file' => $file,
            'topics' => $tp,
            'year' => isset($it['year']) ? (int)$it['year'] : null,
            'phase' => isset($it['phase']) ? (string)$it['phase'] : '',
            'kind' => isset($it['kind']) ? (string)$it['kind'] : '',
            'number' => isset($it['number']) ? $it['number'] : null,
            'fmt' => isset($it['fmt']) ? (string)$it['fmt'] : 'escolha',
            'eval' => isset($it['eval']) ? (string)$it['eval'] : '',
            'group' => isset($it['group']) ? (string)$it['group'] : '',
            'grade' => isset($it['grade']) ? $it['grade'] : null,
            'anchor' => isset($it['anchor']) ? (string)$it['anchor'] : '',
            'pos' => $pos,
        );
        if (!isset($papers[$file])) {
            $label = ($e['kind'] !== '' ? ucfirst($e['kind']) : 'Prova');
            // o número da própria prova: na mesma disciplina há códigos de épocas diferentes (123 e 623 em História A)
            $code = isset($it['code']) && $it['code'] !== '' ? $it['code'] : (isset($s['code']) ? $s['code'] : '');
            if ($code !== '') {
                $label .= ' ' . $code;
            }
            if ($e['year'] !== null) {
                $label .= ' · ' . $e['year'];
            }
            if ($e['phase'] !== '') {
                $label .= ' · ' . ba_estudo_phase_label($e['phase']);
            }
            $papers[$file] = array('file' => $file, 'label' => $label, 'year' => $e['year'], 'phase' => $e['phase']);
        }
        if ($excluded) {
            $fileExcluded[$file] = (isset($fileExcluded[$file]) ? $fileExcluded[$file] : 0) + 1;
            continue;
        }
        $fileItems[$file][] = $e;
        if (!isset($best[$e['id']]) || $e['v'] > $best[$e['id']]['v']) {
            $best[$e['id']] = $e;
        }
    }
    uasort($best, function ($a, $b) {
        return $a['pos'] - $b['pos'];
    });
    $c[$ck] = array(
        'subject' => $s,
        'code' => isset($s['code']) ? (string)$s['code'] : '',
        'topics' => $topics,
        'usable' => $best,
        'fileItems' => $fileItems,
        'fileExcluded' => $fileExcluded,
        'papers' => $papers,
    );
    return $c[$ck];
}

/**
 * Ano do exame (contrato C9): o ano civil, se a data (Europe/Lisbon) for anterior a `exam_year_rollover` (MM-DD, omissão
 * 08-01); a partir dela, o ano seguinte. Passa de 2027 para 2028, 2029... sem mexer no código.
 */
function ba_exam_year($now)
{
    $c = ba_config();
    $r = '08-01';
    if (isset($c['exam_year_rollover']) && is_string($c['exam_year_rollover'])
        && preg_match('/^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/', $c['exam_year_rollover'])) {
        $r = $c['exam_year_rollover'];
    }
    $d = new DateTime('@' . (int)$now);
    $d->setTimezone(new DateTimeZone('Europe/Lisbon'));
    $y = (int)$d->format('Y');
    return $d->format('m-d') < $r ? $y : $y + 1;
}

/** Programa validado de (código, ano) ou null (ano null = ano do exame). Só treino_validado e simulacao_validada contam. */
function ba_estudo_program($code, $year = null)
{
    $all = ba_catalog_programs();
    if ($code === '' || !isset($all[$code])) {
        return null;
    }
    $year = $year === null ? ba_exam_year(ba_now()) : (int)$year;
    if (!isset($all[$code]['years'][(string)$year])) {
        return null;
    }
    $p = $all[$code]['years'][(string)$year];
    $st = isset($p['status']) ? (string)$p['status'] : '';
    if (!in_array($st, array('treino_validado', 'simulacao_validada'), true)) {
        return null;
    }
    $el = array();
    if (isset($p['eligibleTopics']) && is_array($p['eligibleTopics'])) {
        foreach ($p['eligibleTopics'] as $t) {
            $el[(string)$t] = true;
        }
    }
    if (!$el) {
        return null;
    }
    $ex = array();
    if (isset($p['excludedTopics']) && is_array($p['excludedTopics'])) {
        foreach ($p['excludedTopics'] as $t) {
            $ex[(string)$t] = true;
        }
    }
    foreach ($ex as $t => $_) {
        unset($el[$t]); // um tema excluído nunca é elegível
    }
    if (!$el) {
        return null;
    }
    $sim = (isset($p['simulation']) && is_array($p['simulation'])) ? $p['simulation'] : null;
    $rv = isset($p['rulesVersion']) && is_string($p['rulesVersion']) && $p['rulesVersion'] !== ''
        ? $p['rulesVersion']
        : substr(sha1(ba_json_encode(array(array_keys($el), array_keys($ex), $sim))), 0, 12);
    return array('code' => (string)$code, 'year' => (int)$year, 'status' => $st, 'rulesVersion' => $rv,
        'approvedAt' => isset($p['approvedAt']) ? $p['approvedAt'] : null, 'fromSnapshot' => !empty($p['fromSnapshot']),
        'eligibleTopics' => array_keys($el), 'excludedTopics' => array_keys($ex), 'simulation' => $sim,
        'simulationCheck' => isset($p['simulationCheck']) ? $p['simulationCheck'] : null);
}

/** Todos os anos com programa validado da disciplina: year => programa (do mais recente para o mais antigo). */
function ba_estudo_program_years($code)
{
    $all = ba_catalog_programs();
    $out = array();
    if (isset($all[$code])) {
        foreach (array_keys($all[$code]['years']) as $y) {
            $p = ba_estudo_program($code, (int)$y);
            if ($p) {
                $out[(int)$y] = $p;
            }
        }
    }
    krsort($out);
    return $out;
}

/** 409 programa_indisponivel com o ano efetivo e a lista de anos de arquivo. */
function ba_estudo_program_unavailable($code, $year)
{
    $arch = array_keys(ba_estudo_program_years($code));
    $msg = 'Ainda não há um programa anual validado para ' . $year . '.';
    if ($arch) {
        $msg .= ' Há programas de arquivo: ' . implode(', ', $arch) . '.';
    }
    ba_fail('programa_indisponivel', $msg . ' Podes usar o estudo livre.', 409, array('year' => (int)$year, 'archive' => $arch));
}

/** Regra de matéria (C9): todos os temas do item são elegíveis e nenhum é excluído; sem temas fica de fora. */
function ba_estudo_item_in_program($topics, $prog)
{
    if (!$topics) {
        return false;
    }
    $el = array_flip($prog['eligibleTopics']);
    $ex = array_flip($prog['excludedTopics']);
    foreach ($topics as $t) {
        if (!isset($el[(string)$t]) || isset($ex[(string)$t])) {
            return false;
        }
    }
    return true;
}

/** Item misto: tem pelo menos um tema elegível e não cumpre a regra (fica de fora, contado em mixedPending). */
function ba_estudo_item_mixed($topics, $prog)
{
    if (ba_estudo_item_in_program($topics, $prog)) {
        return false;
    }
    $el = array_flip($prog['eligibleTopics']);
    foreach ($topics as $t) {
        if (isset($el[(string)$t])) {
            return true;
        }
    }
    return false;
}

function ba_estudo_program_public($prog, $examYear)
{
    return array('code' => $prog['code'], 'year' => $prog['year'], 'status' => $prog['status'], 'rulesVersion' => $prog['rulesVersion'],
        'approvedAt' => $prog['approvedAt'], 'fromSnapshot' => $prog['fromSnapshot'], 'archive' => $prog['year'] !== (int)$examYear,
        'eligibleTopics' => $prog['eligibleTopics'], 'excludedTopics' => $prog['excludedTopics'],
        'hasSimulation' => $prog['simulation'] !== null);
}
// --- histórico do dono e motor de revisão ---------------------------------------------

function ba_estudo_history($ownerId, $subjectId)
{
    list($in, $ids) = ba_subject_in($subjectId);
    $params = array_merge(array($ownerId), $ids);
    $atts = array();
    foreach (ba_rows('SELECT id, status, created_at, delivered_at FROM ba_attempts WHERE owner_id = ? AND subject IN (' . $in . ')',
        $params) as $a) {
        $atts[(string)$a['id']] = $a;
    }
    $rows = ba_rows('SELECT i.attempt_id AS attempt_id, i.item_id AS item_id, i.verdict AS verdict, i.eval AS ev
                     FROM ba_attempt_items i JOIN ba_attempts a ON a.id = i.attempt_id
                     WHERE a.owner_id = ? AND a.subject IN (' . $in . ')
                     ORDER BY a.delivered_at ASC, a.id ASC, i.pos ASC', $params);
    list($atts, $rows) = ba_estudo_own_rows($subjectId, $atts, $rows);
    return ba_estudo_history_build($atts, $rows);
}

/** Tentativas e linhas que são desta disciplina, quando as provas de uma antiga se dividiram (ba_subject_rows). */
function ba_estudo_own_rows($subjectId, $atts, $rows)
{
    $own = ba_subject_rows($subjectId, $rows);
    if (count($own) !== count($rows)) {
        $atts = array_intersect_key($atts, array_flip(array_column($own, 'attempt_id')));
    }
    return array($atts, $own);
}

/**
 * Constrói o histórico a partir de linhas já lidas (uma só passagem). $atts: id => {status, created_at, delivered_at};
 * $rows: attempt_id, item_id, verdict, ev, por ordem de entrega. Devolve seen (qualquer tentativa), recent (família =>
 * instante da última tentativa em que apareceu), events (só entregues e corrigidas) e delivered.
 */
function ba_estudo_history_build($atts, $rows)
{
    $seen = array();
    $recent = array();
    $events = array();
    $seq = 0;
    $delivered = 0;
    foreach ($atts as $a) {
        if ($a['status'] === 'delivered') {
            $delivered++;
        }
    }
    foreach ($rows as $r) {
        $id = (string)$r['item_id'];
        $aid = (string)$r['attempt_id'];
        $seen[$id] = true;
        if (!isset($atts[$aid])) {
            continue;
        }
        $a = $atts[$aid];
        $isDel = $a['status'] === 'delivered';
        $ts = ($isDel && $a['delivered_at'] !== null) ? (int)$a['delivered_at'] : (int)$a['created_at'];
        if (!isset($recent[$id]) || $ts > $recent[$id]) {
            $recent[$id] = $ts;
        }
        if ($isDel && $r['verdict'] !== null) {
            $seq++;
            $events[] = array('seq' => $seq, 'id' => $id, 'att' => $aid, 'ts' => (int)$a['delivered_at'],
                'day' => ba_estudo_day((int)$a['delivered_at']), 'res' => (string)$r['verdict'], 'ev' => (string)$r['ev']);
        }
    }
    return array('seen' => $seen, 'events' => $events, 'delivered' => $delivered, 'recent' => $recent);
}

/** Inteiro de configuração limitado a [min, max]. */
function ba_estudo_cfg_int($key, $def, $min, $max)
{
    $c = ba_config();
    $v = $def;
    if (isset($c[$key]) && (is_int($c[$key]) || (is_string($c[$key]) && preg_match('/^[0-9]{1,6}$/', $c[$key])))) {
        $v = (int)$c[$key];
    }
    return max($min, min($max, $v));
}

/** Máximo de revisões devidas por dia (plan_max_reviews, omissão 6): dias de ausência não acumulam revisões. */
function ba_estudo_max_reviews()
{
    return ba_estudo_cfg_int('plan_max_reviews', 6, 1, 30);
}

/** Dias em que uma família vista não volta a ser proposta fora das revisões (plan_repeat_days, omissão 7). */
function ba_estudo_repeat_days()
{
    return ba_estudo_cfg_int('plan_repeat_days', 7, 0, 60);
}

/** Divide as entradas em array(não vistas há mais de plan_repeat_days, vistas há menos). A ordem de cada parte mantém-se. */
function ba_estudo_split_recent($st, $entries)
{
    $cut = $st['now'] - ba_estudo_repeat_days() * 86400;
    $old = array();
    $rec = array();
    foreach ($entries as $e) {
        $ts = isset($st['hist']['recent'][$e['id']]) ? $st['hist']['recent'][$e['id']] : null;
        if ($ts !== null && $ts > $cut) {
            $rec[] = $e;
        } else {
            $old[] = $e;
        }
    }
    return array($old, $rec);
}

/** Minutos estimados de uma lista de entradas: 1,5 por escolha, 5 por resposta escrita (arredondado para cima). */
function ba_estudo_minutes_for($entries)
{
    $m = 0.0;
    foreach ($entries as $e) {
        $m += (isset($e['fmt']) && $e['fmt'] === 'escrita') ? 5.0 : 1.5;
    }
    return (int)ceil($m);
}
/**
 * Estado da revisão. Devolve due[], upcoming[], recovered[] (entradas públicas) e mapas por id.
 * Itens que já não existem ou estão excluídos no catálogo ficam de fora (integridade).
 */
function ba_estudo_reviews_compute($sd, $hist, $now)
{
    $days = ba_estudo_review_days();
    $byFam = array();
    $okFam = array(); // acertos por família e por tema (só famílias utilizáveis): evita percorrer todo o histórico por cada erro
    $okTopic = array();
    foreach ($hist['events'] as $e) {
        $byFam[$e['id']][] = $e;
        if ($e['res'] === 'correct') {
            $okFam[$e['id']][] = $e;
            if (isset($sd['usable'][$e['id']])) {
                foreach (array_unique($sd['usable'][$e['id']]['topics']) as $t) {
                    $okTopic[$t][] = $e;
                }
            }
        }
    }
    $topicFams = array(); // temas => nº de famílias utilizáveis
    foreach ($sd['usable'] as $u) {
        foreach (array_unique($u['topics']) as $t) {
            $topicFams[$t] = (isset($topicFams[$t]) ? $topicFams[$t] : 0) + 1;
        }
    }
    $due = array();
    $upcoming = array();
    $recovered = array();
    foreach ($byFam as $fid => $evs) {
        if (!isset($sd['usable'][$fid])) {
            continue;
        }
        $w = null;
        foreach ($evs as $e) {
            if ($e['res'] === 'wrong' && $e['ev'] !== 'self') {
                $w = $e;
            }
        }
        if ($w === null) {
            continue;
        }
        $entry = $sd['usable'][$fid];
        $myTopics = array_flip($entry['topics']);
        $needDiff = false; // existe outra pergunta utilizável num dos temas desta?
        foreach ($myTopics as $t => $_) {
            if (isset($topicFams[$t]) && $topicFams[$t] > 1) {
                $needDiff = true;
                break;
            }
        }
        // acertos possíveis depois do erro, fora da tentativa do erro (por ordem do histórico)
        $pool = array();
        if (isset($okFam[$fid])) {
            foreach ($okFam[$fid] as $e) {
                $pool[$e['seq']] = $e;
            }
        }
        foreach ($myTopics as $t => $_) {
            if (isset($okTopic[$t])) {
                foreach ($okTopic[$t] as $e) {
                    $pool[$e['seq']] = $e;
                }
            }
        }
        ksort($pool);
        $cands = array();
        $own = array();
        foreach ($pool as $e) {
            if ($e['seq'] <= $w['seq'] || $e['att'] === $w['att']) {
                continue;
            }
            if ($e['id'] === $fid) {
                $cands[] = array('seq' => $e['seq'], 'att' => $e['att'], 'day' => $e['day'], 'ts' => $e['ts'], 'diff' => false);
                $own[$e['att']] = $e['ts'];
            } else {
                $cands[] = array('seq' => $e['seq'], 'att' => $e['att'], 'day' => $e['day'], 'ts' => $e['ts'], 'diff' => true);
            }
        }
        $recAt = null;
        $anyDiff = false;
        for ($j = 0; $j < count($cands) && $recAt === null; $j++) {
            if ($cands[$j]['diff']) {
                $anyDiff = true;
            }
            for ($i = 0; $i < $j; $i++) {
                if ($cands[$i]['att'] !== $cands[$j]['att'] && $cands[$i]['day'] !== $cands[$j]['day']
                    && (!$needDiff || $cands[$i]['diff'] || $cands[$j]['diff'])) {
                    $recAt = $cands[$j]['ts'];
                    break;
                }
            }
        }
        $base = ba_estudo_review_public($entry, $sd);
        $base['wrongAt'] = $w['ts'];
        $ownDone = count($own);
        if ($recAt !== null) {
            $base['recoveredAt'] = $recAt;
            $base['onlyRepeated'] = !$needDiff;
            $recovered[] = $base;
            continue;
        }
        if ($ownDone < count($days)) {
            $dueAt = $w['ts'] + $days[$ownDone] * 86400;
        } else {
            $dueAt = max($own) + $days[count($days) - 1] * 86400;
        }
        $base['dueAt'] = $dueAt;
        $base['step'] = min($ownDone + 1, count($days));
        $base['successes'] = $ownDone;
        $base['needsOtherItem'] = $needDiff && !$anyDiff && $ownDone >= 2;
        if ($dueAt <= $now) {
            $due[] = $base;
        } else {
            $upcoming[] = $base;
        }
    }
    $cmp = function ($a, $b) {
        return ($a['dueAt'] !== $b['dueAt']) ? ($a['dueAt'] - $b['dueAt']) : strcmp($a['itemId'], $b['itemId']);
    };
    usort($due, $cmp);
    usort($upcoming, $cmp);
    usort($recovered, function ($a, $b) {
        return ($a['recoveredAt'] !== $b['recoveredAt']) ? ($b['recoveredAt'] - $a['recoveredAt']) : strcmp($a['itemId'], $b['itemId']);
    });
    $dueMap = array();
    $pendMap = array();
    foreach ($due as $d) {
        $dueMap[$d['itemId']] = $d;
        $pendMap[$d['itemId']] = $d;
    }
    foreach ($upcoming as $d) {
        $pendMap[$d['itemId']] = $d;
    }
    return array('due' => $due, 'upcoming' => $upcoming, 'recovered' => $recovered, 'dueMap' => $dueMap, 'pendMap' => $pendMap);
}

/** Campos públicos de um item em revisão (nunca chave, solução nem critério). */
function ba_estudo_review_public($entry, $sd)
{
    $p = isset($sd['papers'][$entry['file']]) ? $sd['papers'][$entry['file']] : array('label' => '', 'year' => null);
    $topics = array();
    foreach ($entry['topics'] as $t) {
        $topics[] = array('id' => $t, 'title' => isset($sd['topics'][$t]) ? $sd['topics'][$t]['title'] : $t);
    }
    return array('itemId' => $entry['id'], 'v' => $entry['v'], 'fmt' => $entry['fmt'], 'topics' => $topics,
        'paper' => array('file' => $entry['file'], 'label' => $p['label'], 'year' => $p['year']), 'number' => $entry['number']);
}

function ba_estudo_state($owner, $subjectId, $now)
{
    $sd = ba_estudo_subject($subjectId);
    $hist = ba_estudo_history($owner['id'], $subjectId);
    $rev = ba_estudo_reviews_compute($sd, $hist, $now);
    $saved = array();
    list($in, $ids) = ba_subject_in($subjectId);
    $rows = ba_rows('SELECT item_id FROM ba_saved WHERE owner_id = ? AND subject IN (' . $in . ')', array_merge(array($owner['id']), $ids));
    foreach (ba_subject_rows($subjectId, $rows) as $r) {
        $saved[(string)$r['item_id']] = true;
    }
    return array('sd' => $sd, 'hist' => $hist, 'rev' => $rev, 'saved' => $saved, 'now' => $now, 'owner' => $owner);
}

// --- pedido de seleção ----------------------------------------------------------------

function ba_estudo_parse($in, $sd)
{
    $scope = isset($in['scope']) ? $in['scope'] : 'livre';
    if (isset($in['source']) && $in['source'] === 'prova') {
        // resolver uma prova anterior é estudo livre: a prova tem as suas próprias regras, não as do programa anual
        $scope = 'livre';
    }
    if (!is_string($scope) || !in_array($scope, array('livre', 'programa'), true)) {
        ba_fail('pedido_invalido', 'O âmbito é inválido.', 400);
    }
    $fmt = isset($in['fmt']) ? $in['fmt'] : 'ambos';
    if (!is_string($fmt) || !in_array($fmt, array('escolha', 'escrita', 'ambos'), true)) {
        ba_fail('pedido_invalido', 'O tipo de resposta é inválido.', 400);
    }
    $source = isset($in['source']) ? $in['source'] : 'misto';
    if (!is_string($source) || !in_array($source, array('misto', 'novas', 'erros', 'guardadas', 'revisoes', 'prova', 'dificeis'), true)) {
        ba_fail('pedido_invalido', 'A origem das perguntas é inválida.', 400);
    }
    $levels = null;
    if (isset($in['difficulty']) && $in['difficulty'] !== null && $in['difficulty'] !== '' && $in['difficulty'] !== array()
        && $in['difficulty'] !== 'todas') {
        $dl = is_array($in['difficulty']) ? array_values($in['difficulty']) : array($in['difficulty']);
        $levels = array();
        foreach ($dl as $l) {
            if (!is_string($l) || !in_array($l, array('facil', 'intermedia', 'dificil', 'muito_dificil'), true)) {
                ba_fail('pedido_invalido', 'O nível de dificuldade é inválido.', 400);
            }
            $levels[$l] = true;
        }
        $levels = array_keys($levels);
    }
    if ($source === 'dificeis') { // «difíceis» = dificil + muito_dificil (interseção com o filtro, se existir)
        $hard = array('dificil', 'muito_dificil');
        $levels = $levels === null ? $hard : array_values(array_intersect($levels, $hard));
        if (!$levels) {
            ba_fail('pedido_invalido', 'O filtro de dificuldade não é compatível com as perguntas difíceis.', 400);
        }
    }
    $year = null;
    if (isset($in['year']) && $in['year'] !== null && $in['year'] !== '') {
        $year = $in['year'];
        if (is_string($year) && preg_match('/^[0-9]{4}$/', $year)) {
            $year = (int)$year;
        }
        if (!is_int($year) || $year < 1900 || $year > 2200) {
            ba_fail('pedido_invalido', 'O ano do programa é inválido.', 400);
        }
    }
    $topics = array();
    if (isset($in['topics']) && $in['topics'] !== null) {
        if (!is_array($in['topics']) || count($in['topics']) > 200) {
            ba_fail('pedido_invalido', 'Os temas são inválidos.', 400);
        }
        foreach ($in['topics'] as $t) {
            if (!is_string($t) || !preg_match('/^[A-Za-z0-9._-]{1,200}$/', $t)) {
                ba_fail('pedido_invalido', 'Os temas são inválidos.', 400);
            }
            if (!isset($sd['topics'][$t])) {
                ba_fail('tema_inexistente', 'Um dos temas pedidos não existe nesta disciplina.', 422);
            }
            $topics[$t] = true;
        }
    }
    $years = null;
    if (isset($in['years']) && $in['years'] !== null && $in['years'] !== array()) {
        $y = $in['years'];
        if (!is_array($y) || count($y) !== 2) {
            ba_fail('pedido_invalido', 'O intervalo de anos é inválido.', 400);
        }
        $y = array_values($y);
        foreach ($y as $i => $v) {
            if (is_string($v) && preg_match('/^[0-9]{4}$/', $v)) {
                $v = (int)$v;
            }
            if (!is_int($v) || $v < 1900 || $v > 2200) {
                ba_fail('pedido_invalido', 'O intervalo de anos é inválido.', 400);
            }
            $y[$i] = $v;
        }
        if ($y[0] > $y[1]) {
            ba_fail('pedido_invalido', 'O intervalo de anos é inválido.', 400);
        }
        $years = array($y[0], $y[1]);
    }
    $n = ba_in_int($in, 'n', 1, 60, $source !== 'prova');
    $paper = null;
    if ($source === 'prova') {
        if (!isset($in['paper']) || !is_string($in['paper']) || !preg_match('/^[A-Za-z0-9_][A-Za-z0-9._-]{0,159}$/', $in['paper'])) {
            ba_fail('pedido_invalido', 'Falta indicar a prova.', 400);
        }
        $paper = $in['paper'];
        if (!isset($sd['papers'][$paper])) {
            ba_fail('prova_inexistente', 'Prova não encontrada nesta disciplina.', 404);
        }
    }
    $seed = ba_in_int($in, 'seed', 0, 2147483647, false);
    return array('subject' => $sd['subject']['id'], 'scope' => $scope, 'topics' => array_keys($topics), 'fmt' => $fmt,
        'source' => $source, 'paper' => $paper, 'n' => $n, 'years' => $years, 'seed' => $seed,
        'year' => $year, 'difficulty' => $levels);
}

function ba_estudo_mode_for($source)
{
    $m = array('misto' => 'treino', 'novas' => 'novas', 'erros' => 'erros', 'revisoes' => 'erros', 'guardadas' => 'guardadas', 'prova' => 'prova', 'dificeis' => 'treino');
    return $m[$source];
}

function ba_estudo_has_topic($e, $set)
{
    foreach ($e['topics'] as $t) {
        if (isset($set[$t])) {
            return true;
        }
    }
    return false;
}

/**
 * Âmbito (programa/livre), temas e anos. Devolve array(entries, topicSet|null, mixedPending, program|null).
 * Modo programa: o ano pedido (ou o ano do exame); regra «todos os temas elegíveis e nenhum excluído».
 */
function ba_estudo_scoped($st, $req)
{
    $sd = $st['sd'];
    $prog = null;
    if ($req['scope'] === 'programa') {
        $year = (isset($req['year']) && $req['year'] !== null) ? (int)$req['year'] : ba_exam_year($st['now']);
        $prog = ba_estudo_program($sd['code'], $year);
        if (!$prog) {
            ba_estudo_program_unavailable($sd['code'], $year);
        }
    }
    $sel = $req['topics'] ? array_flip($req['topics']) : null;
    $eff = null;
    if ($prog !== null) {
        $allowed = array_flip($prog['eligibleTopics']);
        $eff = $sel !== null ? array_intersect_key($allowed, $sel) : $allowed;
    } elseif ($sel !== null) {
        $eff = $sel;
    }
    $mixed = 0;
    $out = array();
    foreach ($sd['usable'] as $e) {
        if ($prog !== null) {
            if (!ba_estudo_item_in_program($e['topics'], $prog)) {
                if (ba_estudo_item_mixed($e['topics'], $prog)) {
                    $mixed++;
                }
                continue;
            }
            if ($sel !== null && !ba_estudo_has_topic($e, $sel)) {
                continue;
            }
        } elseif ($eff !== null && !ba_estudo_has_topic($e, $eff)) {
            continue;
        }
        if ($req['years'] !== null && ($e['year'] === null || $e['year'] < $req['years'][0] || $e['year'] > $req['years'][1])) {
            continue;
        }
        $out[] = $e;
    }
    return array($out, $eff, $mixed, $prog);
}

/** Filtra por níveis de dificuldade (C11). 409 dificuldade_indisponivel se não houver itens classificados no âmbito. */
function ba_estudo_difficulty_filter($entries, $levels)
{
    $fams = array();
    foreach ($entries as $e) {
        $fams[] = $e['id'];
    }
    $sum = function_exists('ba_difficulty_summary') ? ba_difficulty_summary($fams) : array('available' => false, 'min' => 50);
    if (empty($sum['available']) || !function_exists('ba_difficulty_of')) {
        ba_fail('dificuldade_indisponivel', 'Ainda não há perguntas classificadas por dificuldade neste âmbito: cada pergunta precisa de pelo menos '
            . (int)$sum['min'] . ' alunos que a tenham respondido à primeira.', 409, array('min' => (int)$sum['min']));
    }
    $d = ba_difficulty_of($fams);
    $want = array_flip($levels);
    $out = array();
    foreach ($entries as $e) {
        if (isset($d[$e['id']]) && isset($want[$d[$e['id']]['level']])) {
            $out[] = $e;
        }
    }
    return $out;
}
function ba_estudo_source_pool($st, $req, $entries)
{
    $seen = $st['hist']['seen'];
    $out = array();
    foreach ($entries as $e) {
        $id = $e['id'];
        switch ($req['source']) {
            case 'novas':
                $ok = !isset($seen[$id]);
                break;
            case 'misto':
                $ok = !isset($seen[$id]) || isset($st['rev']['dueMap'][$id]);
                break;
            case 'erros':
                $ok = isset($st['rev']['pendMap'][$id]);
                break;
            case 'revisoes':
                $ok = isset($st['rev']['dueMap'][$id]);
                break;
            case 'guardadas':
                $ok = isset($st['saved'][$id]);
                break;
            case 'dificeis':
                $ok = true; // já filtrado por nível em ba_estudo_pool_info
                break;
            default:
                $ok = false;
        }
        if ($ok) {
            $out[] = $e;
        }
    }
    return $out;
}

function ba_estudo_fmt_filter($entries, $fmt)
{
    if ($fmt === 'ambos') {
        return $entries;
    }
    $out = array();
    foreach ($entries as $e) {
        if ($e['fmt'] === $fmt) {
            $out[] = $e;
        }
    }
    return $out;
}

function ba_estudo_counts($entries)
{
    $c = array('escolha' => 0, 'escrita' => 0, 'total' => count($entries));
    foreach ($entries as $e) {
        if ($e['fmt'] === 'escolha') {
            $c['escolha']++;
        } elseif ($e['fmt'] === 'escrita') {
            $c['escrita']++;
        }
    }
    return $c;
}

/** Itens candidatos (sem filtro de formato) e respetivas contagens para um pedido. */
function ba_estudo_pool_info($st, $req)
{
    if ($req['source'] === 'prova') {
        $pool = isset($st['sd']['fileItems'][$req['paper']]) ? $st['sd']['fileItems'][$req['paper']] : array();
        return array('pool' => $pool, 'fmtPool' => $pool, 'counts' => ba_estudo_counts($pool), 'eff' => null, 'mixedPending' => 0);
    }
    $sc = ba_estudo_scoped($st, $req);
    $scoped = $sc[0];
    if (isset($req['difficulty']) && $req['difficulty'] !== null) {
        $scoped = ba_estudo_difficulty_filter($scoped, $req['difficulty']);
    }
    $pool = ba_estudo_source_pool($st, $req, $scoped);
    $fmtPool = ba_estudo_fmt_filter($pool, $req['fmt']);
    return array('pool' => $pool, 'fmtPool' => $fmtPool, 'counts' => ba_estudo_counts($pool), 'eff' => $sc[1], 'mixedPending' => $sc[2]);
}

// --- escolha equilibrada --------------------------------------------------------------

function ba_estudo_primary_topic($e, $eff)
{
    foreach ($e['topics'] as $t) {
        if ($eff === null || isset($eff[$t])) {
            return $t;
        }
    }
    return $e['topics'] ? $e['topics'][0] : '_';
}

/** Variedade: roda por áreas (theme) e, dentro de cada área, por temas. Determinístico para a seed. */
function ba_estudo_variety($st, $entries, $n, $seed, $eff)
{
    $groups = array();
    foreach (ba_estudo_shuffle($entries, $seed, 'v') as $e) {
        $tk = ba_estudo_primary_topic($e, $eff);
        $th = isset($st['sd']['topics'][$tk]) ? $st['sd']['topics'][$tk]['theme'] : '_';
        $groups[$th][$tk][] = $e;
    }
    $themes = array();
    foreach (array_keys($groups) as $th) {
        $themes[] = array(ba_estudo_hkey($seed, 'th', $th), $th);
        $tk = array();
        foreach (array_keys($groups[$th]) as $t) {
            $tk[] = array(ba_estudo_hkey($seed, 'tp', $t), $t);
        }
        usort($tk, function ($a, $b) {
            return strcmp($a[0], $b[0]);
        });
        $re = array();
        foreach ($tk as $x) {
            $re[$x[1]] = $groups[$th][$x[1]];
        }
        $groups[$th] = $re;
    }
    usort($themes, function ($a, $b) {
        return strcmp($a[0], $b[0]);
    });
    $ptr = array();
    $out = array();
    while (count($out) < $n) {
        $moved = false;
        foreach ($themes as $thx) {
            $th = $thx[1];
            if (empty($groups[$th])) {
                continue;
            }
            $tks = array_keys($groups[$th]);
            $p = isset($ptr[$th]) ? $ptr[$th] % count($tks) : 0;
            $tk = $tks[$p];
            $out[] = array_shift($groups[$th][$tk]);
            $moved = true;
            if (empty($groups[$th][$tk])) {
                unset($groups[$th][$tk]);
                $ptr[$th] = $p;
            } else {
                $ptr[$th] = $p + 1;
            }
            if (count($out) >= $n) {
                break;
            }
        }
        if (!$moved) {
            break;
        }
    }
    return $out;
}

/** Temas com erros pendentes, por número de erros (desc) e id. */
function ba_estudo_weak_topics($st)
{
    $cnt = array();
    foreach ($st['rev']['pendMap'] as $id => $d) {
        foreach ($d['topics'] as $t) {
            $cnt[$t['id']] = (isset($cnt[$t['id']]) ? $cnt[$t['id']] : 0) + 1;
        }
    }
    $rows = array();
    foreach ($cnt as $t => $n) {
        $rows[] = array($t, $n);
    }
    usort($rows, function ($a, $b) {
        return ($a[1] !== $b[1]) ? ($b[1] - $a[1]) : strcmp($a[0], $b[0]);
    });
    $out = array();
    foreach ($rows as $r) {
        $out[] = $r[0];
    }
    return $out;
}

function ba_estudo_pick_difficulty($st, $entries, $n, $seed)
{
    $weak = ba_estudo_weak_topics($st);
    if (!$weak || $n < 1) {
        return array();
    }
    $lists = array();
    foreach ($weak as $t) {
        $l = array();
        foreach (ba_estudo_shuffle($entries, $seed, 'd') as $e) {
            if (in_array($t, $e['topics'], true)) {
                $l[] = $e;
            }
        }
        $lists[$t] = $l;
    }
    $out = array();
    $used = array();
    while (count($out) < $n) {
        $moved = false;
        foreach ($weak as $t) {
            while (!empty($lists[$t]) && isset($used[$lists[$t][0]['id']])) {
                array_shift($lists[$t]);
            }
            if (empty($lists[$t])) {
                continue;
            }
            $e = array_shift($lists[$t]);
            $used[$e['id']] = true;
            $out[] = $e;
            $moved = true;
            if (count($out) >= $n) {
                break;
            }
        }
        if (!$moved) {
            break;
        }
    }
    return $out;
}

function ba_estudo_due_sorted($st, $entries)
{
    $rows = array();
    foreach ($entries as $e) {
        if (isset($st['rev']['dueMap'][$e['id']])) {
            $rows[] = array($st['rev']['dueMap'][$e['id']]['dueAt'], $e);
        }
    }
    usort($rows, function ($a, $b) {
        return ($a[0] !== $b[0]) ? ($a[0] - $b[0]) : strcmp($a[1]['id'], $b[1]['id']);
    });
    $out = array();
    foreach ($rows as $r) {
        $out[] = $r[1];
    }
    return $out;
}

/**
 * Executa a seleção. Devolve:
 *   enough, items (entradas), composition, explain, counts (sem filtro de formato), cur (com filtro de formato), excluded
 */
function ba_estudo_run($st, $req, $seed)
{
    $info = ba_estudo_pool_info($st, $req);
    $counts = $info['counts'];
    $avail = $info['fmtPool'];
    $cur = count($avail);
    $res = array('enough' => false, 'items' => array(), 'composition' => null, 'explain' => '', 'counts' => $counts, 'cur' => $cur,
        'excluded' => 0, 'request' => $req, 'mixedPending' => $info['mixedPending']);
    $seen = $st['hist']['seen'];
    $picked = array(); // [entry, kind]

    if ($req['source'] === 'prova') {
        $cfg = ba_config();
        $res['excluded'] = isset($st['sd']['fileExcluded'][$req['paper']]) ? $st['sd']['fileExcluded'][$req['paper']] : 0;
        if ($cur < 1) {
            return $res;
        }
        if ($cur > (int)$cfg['max_items_per_attempt']) {
            ba_fail('prova_demasiado_grande', 'Esta prova tem perguntas a mais para uma só tentativa.', 422);
        }
        $req['n'] = $cur;
        $res['request'] = $req;
        foreach ($avail as $e) {
            $picked[] = array($e, 'auto');
        }
        $res['enough'] = true;
        $res['items'] = $avail; // ordem original do catálogo
        $res['composition'] = ba_estudo_composition($st, $picked);
        $label = isset($st['sd']['papers'][$req['paper']]) ? $st['sd']['papers'][$req['paper']]['label'] : 'Prova';
        $res['explain'] = $label . ': prova completa, ' . ba_estudo_pl($cur, 'pergunta', 'perguntas') . ' pela ordem original'
            . ($res['excluded'] > 0 ? '; ' . ba_estudo_pl($res['excluded'], 'pergunta ficou de fora por estar incompleta', 'perguntas ficaram de fora por estarem incompletas') : '') . '.';
        return $res;
    }

    $n = (int)$req['n'];
    if ($cur < $n) {
        return $res;
    }
    $eff = $info['eff'];
    $source = $req['source'];
    if ($source === 'novas') {
        foreach (ba_estudo_variety($st, $avail, $n, $seed, $eff) as $e) {
            $picked[] = array($e, 'novas');
        }
    } elseif ($source === 'dificeis') {
        $un = array();
        $sn = array();
        foreach ($avail as $e) {
            if (isset($seen[$e['id']])) {
                $sn[] = $e;
            } else {
                $un[] = $e;
            }
        }
        $first = ba_estudo_variety($st, $un, $n, $seed, $eff);
        foreach ($first as $e) {
            $picked[] = array($e, 'auto');
        }
        if (count($picked) < $n) { // já vistas: primeiro as vistas há mais de plan_repeat_days; as recentes só se faltar
            $sp = ba_estudo_split_recent($st, $sn);
            foreach ($sp as $part) {
                if (count($picked) >= $n) {
                    break;
                }
                foreach (ba_estudo_variety($st, $part, $n - count($picked), $seed, $eff) as $e) {
                    $picked[] = array($e, 'auto');
                }
            }
        }
    } elseif ($source === 'erros') {
        $rows = array();
        foreach ($avail as $e) {
            $rows[] = array($st['rev']['pendMap'][$e['id']]['dueAt'], $e);
        }
        usort($rows, function ($a, $b) {
            return ($a[0] !== $b[0]) ? ($a[0] - $b[0]) : strcmp($a[1]['id'], $b[1]['id']);
        });
        foreach (array_slice($rows, 0, $n) as $r) {
            $picked[] = array($r[1], 'revisoes');
        }
    } elseif ($source === 'revisoes') {
        foreach (array_slice(ba_estudo_due_sorted($st, $avail), 0, $n) as $e) {
            $picked[] = array($e, 'revisoes');
        }
    } elseif ($source === 'guardadas') {
        $sp = ba_estudo_split_recent($st, $avail); // sem repetir o que viste há menos de plan_repeat_days, se houver alternativas
        $ordered = array_merge(ba_estudo_shuffle($sp[0], $seed, 'g'), ba_estudo_shuffle($sp[1], $seed, 'g'));
        foreach (array_slice($ordered, 0, $n) as $e) {
            $picked[] = array($e, 'auto');
        }
    } else { // misto
        $nRev = min((int)round($n * 0.2), ba_estudo_max_reviews()); // dias de ausência não acumulam revisões
        $nDif = (int)round($n * 0.3);
        $used = array();
        $dueAll = ba_estudo_due_sorted($st, $avail);
        foreach (array_slice($dueAll, 0, $nRev) as $e) {
            $picked[] = array($e, 'revisoes');
            $used[$e['id']] = true;
        }
        $unseen = array();
        foreach ($avail as $e) {
            if (!isset($seen[$e['id']])) {
                $unseen[] = $e;
            }
        }
        $free = array();
        foreach ($unseen as $e) {
            if (!isset($used[$e['id']])) {
                $free[] = $e;
            }
        }
        foreach (ba_estudo_pick_difficulty($st, $free, $nDif, $seed) as $e) {
            $picked[] = array($e, 'dificuldades');
            $used[$e['id']] = true;
        }
        $free = array();
        foreach ($unseen as $e) {
            if (!isset($used[$e['id']])) {
                $free[] = $e;
            }
        }
        foreach (ba_estudo_variety($st, $free, $n - count($picked), $seed, $eff) as $e) {
            $picked[] = array($e, 'novas');
            $used[$e['id']] = true;
        }
        if (count($picked) < $n) { // faltam novas: completa com mais revisões já devidas
            foreach ($dueAll as $e) {
                if (count($picked) >= $n) {
                    break;
                }
                if (!isset($used[$e['id']])) {
                    $picked[] = array($e, 'revisoes');
                    $used[$e['id']] = true;
                }
            }
        }
    }
    if (count($picked) < $n) {
        return $res;
    }
    $res['enough'] = true;
    $byId = array();
    foreach ($picked as $p) {
        $byId[$p[0]['id']] = $p[0];
    }
    $res['items'] = ba_estudo_shuffle(array_values($byId), $seed, 'o');
    $res['composition'] = ba_estudo_composition($st, $picked);
    $res['explain'] = ba_estudo_explain($st, $req, $res['composition'], $n);
    return $res;
}

function ba_estudo_composition($st, $picked)
{
    $c = array('novas' => 0, 'dificuldades' => 0, 'revisoes' => 0);
    $other = 0;
    foreach ($picked as $p) {
        $kind = $p[1];
        if ($kind === 'auto') {
            if (isset($st['rev']['dueMap'][$p[0]['id']])) {
                $kind = 'revisoes';
            } elseif (!isset($st['hist']['seen'][$p[0]['id']])) {
                $kind = 'novas';
            } else {
                $kind = 'outras';
            }
        }
        if ($kind === 'outras') {
            $other++;
        } else {
            $c[$kind]++;
        }
    }
    if ($other > 0) {
        $c['outras'] = $other;
    }
    return $c;
}

function ba_estudo_explain($st, $req, $comp, $n)
{
    $source = $req['source'];
    if ($source === 'novas') {
        return ba_estudo_pl($n, 'pergunta inédita', 'perguntas inéditas') . ', que ainda não viste, distribuídas pelos temas escolhidos.';
    }
    if ($source === 'erros') {
        return ba_estudo_pl($n, 'pergunta', 'perguntas') . ' que erraste e ainda não recuperaste.';
    }
    if ($source === 'revisoes') {
        return ba_estudo_pl($n, 'revisão já devida', 'revisões já devidas') . ' de perguntas que erraste.';
    }
    if ($source === 'guardadas') {
        return ba_estudo_pl($n, 'pergunta guardada', 'perguntas guardadas') . ' por ti.';
    }
    if ($source === 'dificeis') {
        return ba_estudo_pl($n, 'pergunta difícil', 'perguntas difíceis') . ': a maioria dos outros alunos errou à primeira tentativa; as que ainda não viste vêm primeiro.';
    }
    if (!$st['hist']['seen']) {
        return 'Primeiro treino: ' . ba_estudo_pl($n, 'pergunta nova', 'perguntas novas') . ' distribuídas por vários temas e áreas.';
    }
    $parts = array();
    if ($comp['novas'] > 0) {
        $parts[] = ba_estudo_pl($comp['novas'], 'nova variada', 'novas variadas');
    }
    if ($comp['dificuldades'] > 0) {
        $parts[] = ba_estudo_pl($comp['dificuldades'], 'nova sobre um tema em que erraste', 'novas sobre temas em que erraste');
    }
    if ($comp['revisoes'] > 0) {
        $parts[] = ba_estudo_pl($comp['revisoes'], 'revisão já devida', 'revisões já devidas');
    }
    $txt = 'Proposta de ' . $n . ': ';
    if (count($parts) > 1) {
        $last = array_pop($parts);
        $txt .= implode(', ', $parts) . ' e ' . $last;
    } else {
        $txt .= implode('', $parts);
    }
    return $txt . '.';
}

// --- falta de perguntas: mensagem e alternativas -------------------------------------

function ba_estudo_alt_request($req, $over)
{
    $r = array_merge($req, $over);
    $out = array('subject' => $r['subject'], 'scope' => $r['scope'], 'topics' => $r['topics'], 'fmt' => $r['fmt'],
        'source' => $r['source'], 'n' => $r['n']);
    if ($r['paper'] !== null) {
        $out['paper'] = $r['paper'];
    }
    if ($r['years'] !== null) {
        $out['years'] = $r['years'];
    }
    if ($r['seed'] !== null) {
        $out['seed'] = $r['seed'];
    }
    if (isset($r['year']) && $r['year'] !== null) {
        $out['year'] = $r['year'];
    }
    if (isset($r['difficulty']) && $r['difficulty'] !== null && $r['source'] !== 'dificeis') {
        $out['difficulty'] = $r['difficulty'];
    }
    return $out;
}

function ba_estudo_alternatives($st, $req, $run)
{
    $n = (int)$req['n'];
    $cur = $run['cur'];
    $counts = $run['counts'];
    $alts = array();
    $try = function ($kind, $label, $over) use ($st, $req, $n, &$alts) {
        $r2 = array_merge($req, $over);
        $info = ba_estudo_pool_info($st, $r2);
        $c = count($info['fmtPool']);
        $curCount = isset($over['__cur']) ? $over['__cur'] : null;
        $alts[] = array('kind' => $kind, 'label' => $label, 'count' => $c, 'n' => min($n, $c), 'over' => $over);
    };
    if ($cur > 0) {
        $alts[] = array('kind' => 'fazer', 'label' => ($cur === 1 ? 'Fazer só essa' : 'Fazer as ' . $cur), 'count' => $cur, 'n' => $cur, 'over' => array());
    }
    if ($req['fmt'] === 'escolha' && $counts['escrita'] > 0) {
        $try('escrita', 'Incluir escrita', array('fmt' => 'ambos'));
    } elseif ($req['fmt'] === 'escrita' && $counts['escolha'] > 0) {
        $try('escolha', 'Incluir escolha múltipla', array('fmt' => 'ambos'));
    }
    if ($req['topics']) {
        $try('temas', 'Alargar a todos os temas', array('topics' => array()));
    }
    if ($req['years'] !== null) {
        $try('anos', 'Tirar o filtro de anos', array('years' => null));
    }
    if ($req['scope'] === 'programa') {
        $try('livre', 'Estudo livre (fora do programa)', array('scope' => 'livre'));
    }
    $out = array();
    foreach ($alts as $a) {
        $isFazer = $a['kind'] === 'fazer';
        if (!$isFazer && $a['count'] <= $cur) {
            continue; // não melhora
        }
        if ($a['n'] < 1) {
            continue;
        }
        $over = $a['over'];
        $over['n'] = $a['n'];
        $out[] = array('kind' => $a['kind'], 'label' => $a['label'], 'count' => $a['count'],
            'request' => ba_estudo_alt_request($req, $over));
    }
    return $out;
}

function ba_estudo_shortfall_message($run, $alts)
{
    $c = $run['counts'];
    if ($c['total'] < 1) {
        $head = 'Não há perguntas disponíveis com estes filtros.';
    } else {
        $head = 'Há ' . $c['escolha'] . ' de escolha e ' . $c['escrita'] . ' de resposta escrita.';
    }
    $phr = array();
    foreach ($alts as $a) {
        $m = array('fazer' => ($a['count'] === 1 ? 'fazer só essa' : 'fazer as ' . $a['count']), 'escrita' => 'incluir escrita', 'escolha' => 'incluir escolha múltipla',
            'temas' => 'alargar os temas', 'anos' => 'tirar o filtro de anos', 'livre' => 'estudar fora do programa');
        $phr[] = $m[$a['kind']];
    }
    if (!$phr) {
        return $head . ' Não há alternativas com estes filtros.';
    }
    if (count($phr) === 1) {
        return $head . ' Queres ' . $phr[0] . '?';
    }
    $last = array_pop($phr);
    return $head . ' Queres ' . implode(', ', $phr) . ' ou ' . $last . '?';
}

function ba_estudo_derive_seed($owner, $now)
{
    return (int)(crc32($owner['id'] . '|' . (int)$now) & 0x7fffffff);
}

/** Corpo da resposta de `select` (também usado por ba_select). */
function ba_estudo_select_response($st, $req, $seed)
{
    $run = ba_estudo_run($st, $req, $seed);
    $req['seed'] = $seed;
    if ($run['enough']) {
        $items = array();
        foreach ($run['items'] as $e) {
            $items[] = array('id' => $e['id'], 'v' => $e['v']);
        }
        $r = $run['request'];
        $meta = array('seed' => $seed, 'source' => $r['source'], 'scope' => $r['scope'], 'topics' => $r['topics'], 'fmt' => $r['fmt'],
            'n' => count($items), 'comp' => $run['composition']);
        if ($r['paper'] !== null) {
            $meta['paper'] = $r['paper'];
        }
        if ($r['years'] !== null) {
            $meta['years'] = $r['years'];
        }
        if ($r['scope'] === 'programa') {
            $meta['year'] = (isset($r['year']) && $r['year'] !== null) ? (int)$r['year'] : ba_exam_year($st['now']);
        }
        if (isset($r['difficulty']) && $r['difficulty'] !== null) {
            $meta['difficulty'] = $r['difficulty'];
        }
        if (strlen(ba_json_encode($meta)) > 1800) {
            $meta['topics'] = count($r['topics']);
        }
        $out = array('enough' => true, 'items' => $items, 'composition' => $run['composition'], 'explain' => $run['explain'],
            'mode' => ba_estudo_mode_for($req['source']), 'seed' => $seed, 'meta' => $meta);
        if ($req['source'] === 'prova') {
            $out['excluded'] = $run['excluded'];
            $out['paper'] = $req['paper'];
        }
        return $out;
    }
    $alts = ba_estudo_alternatives($st, $req, $run);
    return array('enough' => false,
        'available' => array('escolha' => $run['counts']['escolha'], 'escrita' => $run['counts']['escrita'], 'total' => $run['counts']['total']),
        'message' => ba_estudo_shortfall_message($run, $alts), 'alternatives' => $alts, 'seed' => $seed,
        'mode' => ba_estudo_mode_for($req['source']), 'mixedPending' => $run['mixedPending']);
}

/** Gancho do núcleo (catalog.php): ba_select($owner, $subjectId, $mode, $criteria). */
function ba_estudo_select($owner, $subjectId, $mode, $criteria)
{
    $in = is_array($criteria) ? $criteria : array();
    $in['subject'] = $subjectId;
    if (!isset($in['source']) && is_string($mode)) {
        $in['source'] = ($mode === 'treino' || $mode === 'tema') ? 'misto' : $mode;
    }
    $now = ba_now();
    $sd = ba_estudo_subject($subjectId);
    $req = ba_estudo_parse($in, $sd);
    $seed = $req['seed'] !== null ? $req['seed'] : ba_estudo_derive_seed($owner, $now);
    $st = ba_estudo_state($owner, $subjectId, $now);
    $r = ba_estudo_select_response($st, $req, $seed);
    if (!empty($r['enough'])) {
        return array('items' => $r['items'], 'shortfall' => array());
    }
    return array('items' => array(), 'shortfall' => $r['alternatives']);
}

// --- ações ----------------------------------------------------------------------------

function ba_act_estudo_select($ctx)
{
    $in = $ctx['in'];
    $subjectId = ba_in_subject($in);
    $sd = ba_estudo_subject($subjectId);
    $req = ba_estudo_parse($in, $sd);
    $seed = $req['seed'] !== null ? $req['seed'] : ba_estudo_derive_seed($ctx['owner'], $ctx['now']);
    $st = ba_estudo_state($ctx['owner'], $subjectId, $ctx['now']);
    return ba_estudo_select_response($st, $req, $seed);
}

function ba_act_estudo_options($ctx)
{
    // Sem disciplina: a lista das disciplinas do catálogo (página inicial do treino, sem fragmento #d=).
    if (!isset($ctx['in']['subject']) || $ctx['in']['subject'] === '') {
        $list = array();
        foreach (ba_catalog_root()['subjects'] as $s) {
            $list[] = array('id' => $s['id'], 'name' => $s['name'], 'grade' => $s['grade'], 'url' => isset($s['url']) ? $s['url'] : null);
        }
        return array('subjects' => $list, 'accounts' => ba_acc_visible($ctx));
    }
    $subjectId = ba_in_subject($ctx['in']);
    $st = ba_estudo_state($ctx['owner'], $subjectId, $ctx['now']);
    $sd = $st['sd'];
    $s = $sd['subject'];
    $examYear = ba_exam_year($ctx['now']);
    $wantYear = $examYear;
    if (isset($ctx['in']['year']) && $ctx['in']['year'] !== '') {
        if (!preg_match('/^[0-9]{4}$/', (string)$ctx['in']['year'])) {
            ba_fail('pedido_invalido', 'O ano do programa é inválido.', 400);
        }
        $wantYear = (int)$ctx['in']['year'];
    }
    $prog = ba_estudo_program($sd['code'], $wantYear);
    $allYears = ba_estudo_program_years($sd['code']);
    $archive = array();
    foreach ($allYears as $y => $p) {
        if ($y !== $wantYear) {
            $archive[] = ba_estudo_program_public($p, $examYear);
        }
    }
    $mixed = 0;
    $progScope = null;
    if ($prog) {
        $fam = array();
        foreach ($sd['usable'] as $e) {
            if (ba_estudo_item_in_program($e['topics'], $prog)) {
                $fam[] = $e['id'];
            } elseif (ba_estudo_item_mixed($e['topics'], $prog)) {
                $mixed++;
            }
        }
        $progScope = $fam;
    }
    $elig = $prog ? array_flip($prog['eligibleTopics']) : array();
    $topics = array();
    foreach ($sd['topics'] as $t) {
        $topics[$t['id']] = array('id' => $t['id'], 'title' => $t['title'], 'theme' => $t['theme'], 'grade' => $t['grade'],
            'counts' => array('escolha' => 0, 'escrita' => 0, 'usable' => 0));
        if ($prog) {
            $topics[$t['id']]['eligible'] = isset($elig[$t['id']]);
        }
    }
    foreach ($sd['usable'] as $e) {
        foreach ($e['topics'] as $t) {
            if (!isset($topics[$t])) {
                continue;
            }
            $topics[$t]['counts']['usable']++;
            if ($e['fmt'] === 'escolha') {
                $topics[$t]['counts']['escolha']++;
            } elseif ($e['fmt'] === 'escrita') {
                $topics[$t]['counts']['escrita']++;
            }
        }
    }
    $papers = array();
    foreach ($sd['papers'] as $file => $p) {
        $papers[] = array('file' => $file, 'label' => $p['label'], 'year' => $p['year'], 'phase' => $p['phase'],
            'count' => isset($sd['fileItems'][$file]) ? count($sd['fileItems'][$file]) : 0,
            'excluded' => isset($sd['fileExcluded'][$file]) ? $sd['fileExcluded'][$file] : 0);
    }
    usort($papers, function ($a, $b) {
        if ($a['year'] !== $b['year']) {
            return (int)$b['year'] - (int)$a['year'];
        }
        return strcmp((string)$a['phase'], (string)$b['phase']) ?: strcmp($a['file'], $b['file']);
    });
    $savedIds = array();
    foreach ($st['saved'] as $id => $_) {
        if (isset($sd['usable'][$id])) {
            $savedIds[] = $id;
        }
    }
    sort($savedIds);
    $sim = ba_estudo_simulation_status($prog, $sd);
    $allFam = array_keys($sd['usable']);
    $dsum = ba_estudo_difficulty_info($allFam);
    $dsum['program'] = $progScope !== null ? ba_estudo_difficulty_info($progScope) : null;
    $moved = null;
    $asked = $ctx['in']['subject'];
    $targets = ba_subject_targets($asked);
    if ($asked !== $subjectId || $targets) { // ligação antiga: o navegador passa para a disciplina onde está hoje a prova pedida
        $moved = array('to' => $subjectId, 'papers' => array());
        usort($targets, function ($a, $b) {
            return strlen($b) - strlen($a); // «12-portugues-b» antes de «12-portugues»
        });
        foreach (ba_catalog_moved_papers() as $old => $new) {
            if (!preg_match('/^' . preg_quote($asked, '/') . '-((?:[0-9]{4}|sem-ano).*)$/', $old, $m)) {
                continue;
            }
            foreach ($targets as $sid) {
                if (strpos($new, $sid . '-') === 0) {
                    $moved['papers'][$m[1]] = array('to' => $sid, 'file' => $new);
                    break;
                }
            }
        }
        $moved['papers'] = $moved['papers'] ?: new stdClass();
    }
    return array(
        'moved' => $moved,
        'accounts' => ba_acc_visible($ctx),
        'subject' => array('id' => $s['id'], 'name' => $s['name'], 'grade' => $s['grade'], 'url' => $s['url']),
        'topics' => array_values($topics),
        'papers' => $papers,
        'program' => array('examYear' => $examYear, 'current' => $prog ? ba_estudo_program_public($prog, $examYear) : null,
            'archive' => $archive, 'mixedPending' => $mixed),
        'mine' => array(
            'seen' => count($st['hist']['seen']),
            'pendingErrors' => count($st['rev']['pendMap']),
            'dueReviews' => count($st['rev']['dueMap']),
            'saved' => count($savedIds),
            'savedIds' => $savedIds,
        ),
        'simulation' => $sim,
        'difficulty' => $dsum,
    );
}

/** Resumo de dificuldade de um conjunto de famílias (C11), com razão quando ainda não há dados. */
function ba_estudo_difficulty_info($families)
{
    if (!function_exists('ba_difficulty_summary')) {
        return array('available' => false, 'min' => 50, 'levels' => array('facil' => 0, 'intermedia' => 0, 'dificil' => 0, 'muito_dificil' => 0),
            'unclassified' => count($families),
            'reason' => 'Ainda não há dados suficientes de outros alunos para indicar a dificuldade das perguntas.');
    }
    $d = ba_difficulty_summary($families);
    if (empty($d['available'])) {
        $d['reason'] = 'Ainda não há dados suficientes de outros alunos para indicar a dificuldade das perguntas (mínimo de '
            . (int)$d['min'] . ' por pergunta).';
    }
    return $d;
}

function ba_act_estudo_reviews($ctx)
{
    $subjectId = ba_in_subject($ctx['in']);
    $st = ba_estudo_state($ctx['owner'], $subjectId, $ctx['now']);
    $r = $st['rev'];
    return array('due' => $r['due'], 'upcoming' => $r['upcoming'], 'recovered' => $r['recovered'],
        'calendar' => ba_estudo_review_days());
}

function ba_act_estudo_saved($ctx)
{
    $in = $ctx['in'];
    if (!isset($in['itemId']) || !is_string($in['itemId']) || !preg_match('/^[A-Za-z0-9_-]{1,32}$/', $in['itemId'])) {
        ba_fail('pedido_invalido', 'O campo «itemId» é inválido.', 400);
    }
    if (!isset($in['saved']) || !is_bool($in['saved'])) {
        ba_fail('pedido_invalido', 'O campo «saved» é inválido.', 400);
    }
    $id = $in['itemId'];
    $oid = $ctx['owner']['id'];
    if (!$in['saved']) {
        ba_exec('DELETE FROM ba_saved WHERE owner_id = ? AND item_id = ?', array($oid, $id));
        return array('itemId' => $id, 'saved' => false);
    }
    $subject = null;
    if (isset($in['subject'])) {
        $asked = ba_in_subject($in);
        ba_catalog_subject_index($asked); // 404 se não existir
        foreach (array_merge(array($asked), ba_subject_targets($in['subject'])) as $s) {
            $sd = ba_estudo_subject($s);
            if (isset($sd['usable'][$id])) {
                $subject = $s;
                break;
            }
        }
    } else {
        $root = ba_catalog_root();
        foreach ($root['subjects'] as $s) {
            $sd = ba_estudo_subject($s['id']);
            if (isset($sd['usable'][$id])) {
                $subject = $s['id'];
                break;
            }
        }
    }
    if ($subject === null) {
        ba_fail('item_inexistente', 'Esta pergunta não existe ou não está disponível para treino.', 404);
    }
    $u = ba_exec('UPDATE ba_saved SET subject = ?, saved_at = ? WHERE owner_id = ? AND item_id = ?', array($subject, $ctx['now'], $oid, $id));
    if ($u->rowCount() < 1) {
        try {
            ba_exec('INSERT INTO ba_saved (owner_id, item_id, subject, saved_at) VALUES (?,?,?,?)', array($oid, $id, $subject, $ctx['now']));
        } catch (PDOException $e) {
            ba_exec('UPDATE ba_saved SET subject = ?, saved_at = ? WHERE owner_id = ? AND item_id = ?', array($subject, $ctx['now'], $oid, $id));
        }
    }
    return array('itemId' => $id, 'saved' => true, 'subject' => $subject);
}

// --- recomendação diária --------------------------------------------------------------

/** Ajusta n ao que existe; devolve array(request, run) ou null se não há nada a propor. */
function ba_estudo_fit($st, $req, $seed)
{
    $run = ba_estudo_run($st, $req, $seed);
    if ($run['enough']) {
        return array($req, $run);
    }
    if ($run['cur'] > 0) {
        $req['n'] = min($run['cur'], 60);
        $run = ba_estudo_run($st, $req, $seed);
        if ($run['enough']) {
            return array($req, $run);
        }
    }
    return null;
}

function ba_estudo_req($subject, $scope, $source, $n, $topics = array())
{
    return array('subject' => $subject, 'scope' => $scope, 'topics' => $topics, 'fmt' => 'ambos', 'source' => $source, 'paper' => null,
        'n' => $n, 'years' => null, 'seed' => null);
}

/**
 * Recomendação diária. Coerente com o plano (lib/modules/progresso.php): é o primeiro bloco de `plan`, no formato antigo
 * (kind, label, request, reason, composition, n). Sem blocos: kind «nenhuma». Aceita scope e year como o plano.
 */
function ba_act_estudo_recommend($ctx)
{
    $subjectId = ba_in_subject($ctx['in']);
    return ba_plan_recommend($ctx['owner'], $subjectId, $ctx['now'], ba_progress_year($ctx['in']), ba_progress_scope_in($ctx['in']));
}
// --- simulação -------------------------------------------------------------------------

/**
 * Estado da simulação de um programa (C10). Só `available` com: simulacao_validada + estrutura válida (ba_simulation_validate)
 * + (synthetic => allow_synthetic_simulation) + perguntas suficientes agora (ba_simulation_availability). $sd: dados da disciplina.
 */
function ba_estudo_simulation_status($prog, $sd = null)
{
    if (!$prog) {
        return array('available' => false, 'reason' => 'Não há um programa anual validado para esta disciplina.');
    }
    if ($prog['status'] !== 'simulacao_validada') {
        return array('available' => false, 'year' => $prog['year'],
            'reason' => 'A estrutura da prova (duração, materiais e cotações) ainda não está validada. Podes treinar ou resolver uma prova anterior.');
    }
    if (!function_exists('ba_simulation_validate') || empty($prog['simulation'])) {
        return array('available' => false, 'year' => $prog['year'], 'reason' => 'A estrutura oficial da prova ainda não está carregada.');
    }
    $sim = $prog['simulation'];
    $problems = ba_simulation_validate($sim, $prog['eligibleTopics']);
    if ($problems) {
        return array('available' => false, 'year' => $prog['year'], 'reason' => 'A estrutura da prova não é válida: ' . $problems[0]);
    }
    $cfg = ba_config();
    $synthetic = !empty($sim['synthetic']);
    if ($synthetic && empty($cfg['allow_synthetic_simulation'])) {
        return array('available' => false, 'year' => $prog['year'], 'synthetic' => true,
            'reason' => 'Esta estrutura é um ensaio com dados sintéticos e não está disponível.');
    }
    $info = array('year' => $prog['year'], 'durationMin' => (int)$sim['durationMin'], 'toleranceMin' => (int)$sim['toleranceMin'],
        'totalPoints' => ba_num($sim['totalPoints']), 'materials' => array_values($sim['materials']), 'synthetic' => $synthetic,
        'label' => $synthetic ? 'Ensaio (estrutura sintética)' : 'Simulação oficial', 'structure' => ba_simulation_public_structure($sim));
    if ($sd !== null) {
        $av = ba_simulation_availability($sim, $sd, $prog);
        if (!$av['ok']) {
            return array_merge(array('available' => false, 'reason' => 'Não há perguntas suficientes para compor a simulação: ' . $av['problems'][0]), $info);
        }
    }
    return array_merge(array('available' => true, 'reason' => 'Estrutura da prova validada.'), $info);
}

/**
 * Cria uma simulação: o servidor compõe a prova (ba_simulation_build em lib/modules/simulacao.php). O cliente não envia
 * perguntas. Uma série de escolhas múltiplas nunca é apresentada como simulação.
 */
function ba_act_estudo_simulate($ctx)
{
    $in = $ctx['in'];
    $subjectId = ba_in_subject($in);
    $sd = ba_estudo_subject($subjectId);
    $year = ba_exam_year($ctx['now']);
    if (isset($in['year']) && $in['year'] !== null && $in['year'] !== '') {
        $y = $in['year'];
        if (is_string($y) && preg_match('/^[0-9]{4}$/', $y)) {
            $y = (int)$y;
        }
        if (!is_int($y) || $y < 1900 || $y > 2200) {
            ba_fail('pedido_invalido', 'O ano do programa é inválido.', 400);
        }
        $year = $y;
    }
    $prog = ba_estudo_program($sd['code'], $year);
    if ((isset($in['fmt']) && $in['fmt'] === 'escolha') || (isset($in['series']) && $in['series'] === 'escolha')) {
        ba_fail('simulacao_nao_aplicavel', 'Uma série de escolhas múltiplas não é uma simulação. Usa o treino por perguntas.', 422);
    }
    $sim = ba_estudo_simulation_status($prog, $sd);
    if (!$sim['available']) {
        ba_fail('simulacao_indisponivel', 'A simulação ainda não está disponível para esta disciplina: ' . $sim['reason'], 409);
    }
    return ba_simulation_build($ctx['owner'], $subjectId, $prog, $in);
}
