<?php
/**
 * Bom Aluno · lote B · motor da simulação oficial (contrato C10). Compatível com PHP 7.4 a 8.3.
 *
 * O módulo não regista ações próprias: a ação `simulate` vive em estudo.php e chama ba_simulation_build().
 * Aqui ficam:
 *   - ba_simulation_validate()      repete a validação do ExamCrew (src/lib/bomAluno/simulation.ts);
 *   - ba_simulation_availability()  preenche a estrutura com itens do âmbito do programa (famílias distintas) em tempo real;
 *   - ba_simulation_build()         compõe a prova NO SERVIDOR (o cliente não envia perguntas), cria a tentativa e congela
 *                                   as regras em ba_attempt_rules (kind simulacao, ends_at, deadline_at);
 *   - ba_simulation_compute()       nota: escolha de k alternativas, melhores N, pendentes, escala 0–20;
 *   - ba_simulation_public()/slot_map()/recompute()   leitura e recálculo (autoavaliação fecha as pendentes).
 * Tempo: depois de deadline_at (= início + duração + tolerância) o servidor entrega a prova (attempts.php: ba_time_guard).
 */

// --- validação (espelho de validateSimulation) -----------------------------------------------------------------------------

function ba_sim_is_int($n)
{
    return is_int($n) || (is_float($n) && is_finite($n) && floor($n) == $n);
}

function ba_sim_is_num($n)
{
    return (is_int($n) || is_float($n)) && is_finite((float)$n);
}

/** Posições de um grupo que contam para a soma: as k de maior cotação num grupo com escolha. */
function ba_sim_counted_slots($group)
{
    if (empty($group['choose'])) {
        return $group['slots'];
    }
    $slots = $group['slots'];
    usort($slots, function ($a, $b) {
        return ($b['points'] <=> $a['points']);
    });
    return array_slice($slots, 0, (int)$group['choose']['answer']);
}

/** Soma das cotações que contam (grupos com escolha: as k maiores; melhores N: `count` dos listados). */
function ba_simulation_counted_points($sim)
{
    $counted = array();
    foreach ($sim['groups'] as $g) {
        foreach (ba_sim_counted_slots($g) as $s) {
            $counted[$s['id']] = $s;
        }
    }
    $inBest = array();
    if (!empty($sim['bestOf'])) {
        $inBest = array_flip($sim['bestOf']['from']);
    }
    $sum = 0.0;
    foreach ($counted as $id => $s) {
        if (!isset($inBest[$id])) {
            $sum += $s['points'];
        }
    }
    if (!empty($sim['bestOf'])) {
        $pts = array();
        foreach ($sim['bestOf']['from'] as $id) {
            if (isset($counted[$id])) {
                $pts[] = $counted[$id]['points'];
            }
        }
        rsort($pts);
        $sum += array_sum(array_slice($pts, 0, (int)$sim['bestOf']['count']));
    }
    return round($sum, 6);
}

/**
 * Valida uma estrutura contra os temas elegíveis do programa. Devolve a lista de problemas (vazia se for válida).
 * Nunca lança. Mesmas regras de validateSimulation (TS).
 */
function ba_simulation_validate($sim, $eligibleTopics)
{
    $err = array();
    if (!is_array($sim) || ($sim && array_keys($sim) === range(0, count($sim) - 1))) {
        return array('A estrutura não é um objeto.');
    }
    if (!isset($sim['version']) || $sim['version'] !== 1) {
        $err[] = 'version tem de ser 1.';
    }
    if (isset($sim['synthetic']) && !is_bool($sim['synthetic'])) {
        $err[] = 'synthetic tem de ser verdadeiro ou falso.';
    }
    if (!isset($sim['durationMin']) || !ba_sim_is_int($sim['durationMin']) || $sim['durationMin'] <= 0) {
        $err[] = 'A duração (durationMin) tem de ser um número inteiro de minutos maior que zero.';
    }
    if (!isset($sim['toleranceMin']) || !ba_sim_is_int($sim['toleranceMin']) || $sim['toleranceMin'] < 0) {
        $err[] = 'A tolerância (toleranceMin) tem de ser um número inteiro de minutos, zero ou mais.';
    }
    if (!isset($sim['totalPoints']) || !ba_sim_is_num($sim['totalPoints']) || $sim['totalPoints'] <= 0) {
        $err[] = 'A cotação total (totalPoints) tem de ser maior que zero.';
    }
    if (!isset($sim['scale']) || !is_array($sim['scale']) || !isset($sim['scale']['max']) || !ba_sim_is_num($sim['scale']['max']) || $sim['scale']['max'] <= 0) {
        $err[] = 'A escala (scale.max) tem de ser maior que zero.';
    } elseif (!isset($sim['scale']['decimals']) || !ba_sim_is_int($sim['scale']['decimals']) || $sim['scale']['decimals'] < 0 || $sim['scale']['decimals'] > 2) {
        $err[] = 'scale.decimals tem de ser um inteiro entre 0 e 2.';
    }
    if (!isset($sim['materials']) || !is_array($sim['materials'])) {
        $err[] = 'materials tem de ser uma lista de textos.';
    } else {
        foreach ($sim['materials'] as $m) {
            if (!is_string($m)) {
                $err[] = 'materials tem de ser uma lista de textos.';
                break;
            }
        }
    }
    if (!isset($sim['groups']) || !is_array($sim['groups']) || !$sim['groups']) {
        $err[] = 'A estrutura precisa de pelo menos um grupo.';
        return $err;
    }
    $eligible = array_flip(array_map('strval', (array)$eligibleTopics));
    $ids = array();
    $allSlots = array();
    $inChoose = array();
    $claim = function ($id, $what) use (&$ids, &$err) {
        if (!is_string($id) || trim($id) === '') {
            $err[] = $what . ': falta o id.';
            return false;
        }
        if (isset($ids[$id])) {
            $err[] = $what . ': o id «' . $id . '» está repetido.';
            return false;
        }
        $ids[$id] = true;
        return true;
    };
    $fmts = array('escolha', 'escrita');
    $evals = array('choice', 'tf', 'pairs', 'order', 'self', 'numeric');
    foreach (array_values($sim['groups']) as $gi => $g) {
        $gw = 'Grupo ' . ($gi + 1) . (is_array($g) && isset($g['id']) && is_string($g['id']) ? ' («' . $g['id'] . '»)' : '');
        if (!is_array($g)) {
            $err[] = $gw . ': inválido.';
            continue;
        }
        $claim(isset($g['id']) ? $g['id'] : null, $gw);
        if (!isset($g['label']) || !is_string($g['label']) || trim($g['label']) === '') {
            $err[] = $gw . ': falta a designação (label).';
        }
        if (!isset($g['slots']) || !is_array($g['slots']) || !$g['slots']) {
            $err[] = $gw . ': precisa de pelo menos uma posição.';
            continue;
        }
        if (isset($g['choose'])) {
            $c = $g['choose'];
            if (!is_array($c) || !isset($c['answer']) || !ba_sim_is_int($c['answer']) || $c['answer'] < 1) {
                $err[] = $gw . ': choose.answer tem de ser um inteiro maior que zero.';
            } elseif ($c['answer'] > count($g['slots'])) {
                $err[] = $gw . ': escolhe ' . $c['answer'] . ' de ' . count($g['slots']) . ' posições.';
            }
            if (!is_array($c) || !isset($c['ifMore']) || $c['ifMore'] !== 'first') {
                $err[] = $gw . ': choose.ifMore tem de ser «first».';
            }
        }
        foreach (array_values($g['slots']) as $si => $sl) {
            $sw = $gw . ', posição ' . ($si + 1) . (is_array($sl) && isset($sl['id']) && is_string($sl['id']) ? ' («' . $sl['id'] . '»)' : '');
            if (!is_array($sl)) {
                $err[] = $sw . ': inválida.';
                continue;
            }
            $claim(isset($sl['id']) ? $sl['id'] : null, $sw);
            if (!isset($sl['points']) || !ba_sim_is_num($sl['points']) || $sl['points'] <= 0) {
                $err[] = $sw . ': a cotação tem de ser maior que zero.';
            }
            if (isset($sl['fmt']) && !in_array($sl['fmt'], $fmts, true)) {
                $err[] = $sw . ': fmt tem de ser «escolha» ou «escrita».';
            }
            if (isset($sl['eval'])) {
                $bad = !is_array($sl['eval']);
                if (!$bad) {
                    foreach ($sl['eval'] as $e) {
                        if (!in_array($e, $evals, true)) {
                            $bad = true;
                        }
                    }
                }
                if ($bad) {
                    $err[] = $sw . ': eval só aceita ' . implode(', ', $evals) . '.';
                }
            }
            if (isset($sl['topics'])) {
                if (!is_array($sl['topics']) || !$sl['topics']) {
                    $err[] = $sw . ': topics, se existir, não pode ser vazio.';
                } else {
                    foreach ($sl['topics'] as $t) {
                        if (!is_string($t) || !isset($eligible[$t])) {
                            $err[] = $sw . ': o tema «' . (is_string($t) ? $t : '?') . '» não pertence aos temas elegíveis do programa.';
                        }
                    }
                }
            }
            if (isset($sl['id']) && is_string($sl['id'])) {
                $allSlots[$sl['id']] = $sl;
                if (isset($g['choose'])) {
                    $inChoose[$sl['id']] = true;
                }
            }
        }
    }
    if (isset($sim['bestOf'])) {
        $b = $sim['bestOf'];
        if (!is_array($b) || !isset($b['count']) || !ba_sim_is_int($b['count']) || $b['count'] < 1) {
            $err[] = 'bestOf.count tem de ser um inteiro maior que zero.';
        } elseif (!isset($b['from']) || !is_array($b['from']) || count($b['from']) < $b['count']) {
            $err[] = 'bestOf.from tem de listar pelo menos tantas posições como bestOf.count.';
        } else {
            $seen = array();
            foreach ($b['from'] as $id) {
                if (!is_string($id) || !isset($allSlots[$id])) {
                    $err[] = 'bestOf: a posição «' . (is_string($id) ? $id : '?') . '» não existe.';
                } elseif (isset($inChoose[$id])) {
                    $err[] = 'bestOf: a posição «' . $id . '» está num grupo com escolha (combinação ambígua).';
                }
                if (is_string($id) && isset($seen[$id])) {
                    $err[] = 'bestOf: a posição «' . $id . '» está repetida.';
                }
                if (is_string($id)) {
                    $seen[$id] = true;
                }
            }
        }
    }
    if ($err) {
        return $err;
    }
    $counted = ba_simulation_counted_points($sim);
    if (abs($counted - (float)$sim['totalPoints']) > 1e-6) {
        $err[] = 'A soma das cotações que contam é ' . ba_num($counted) . ', mas totalPoints é ' . ba_num($sim['totalPoints']) . '.';
    }
    return $err;
}

// --- disponibilidade e composição -------------------------------------------------------------------------------------------

/** Um item (entrada de ba_estudo_subject) serve a posição? fmt, eval (lista), temas (qualquer um) e grupo/ano escolar. */
function ba_simulation_slot_accepts($slot, $e, $topicGrades = array())
{
    if (!empty($slot['fmt']) && $slot['fmt'] !== $e['fmt']) {
        return false;
    }
    if (!empty($slot['eval']) && !in_array($e['eval'], $slot['eval'], true)) {
        return false;
    }
    if (!empty($slot['grade'])) {
        // ano curricular (10, 11, 12…): casa se algum tema do item for desse ano (taxonomia da disciplina)
        $g = (string)$slot['grade'];
        $ok = false;
        foreach ($e['topics'] as $t) {
            if (isset($topicGrades[$t]) && (string)$topicGrades[$t] === $g) {
                $ok = true;
                break;
            }
        }
        if (!$ok) {
            return false;
        }
    }
    if (!empty($slot['topics'])) {
        $any = false;
        foreach ($e['topics'] as $t) {
            if (in_array($t, $slot['topics'], true)) {
                $any = true;
                break;
            }
        }
        if (!$any) {
            return false;
        }
    }
    return true;
}

/** Lista plana das posições, pela ordem da prova: array(array(group, slot)). */
/** Estrutura oficial para o ecrã prévio: grupos, número de questões, cotações, escolha e melhores N (sem perguntas). */
function ba_simulation_public_structure($sim)
{
    $groups = array();
    foreach ($sim['groups'] as $g) {
        $pts = 0.0;
        foreach ($g['slots'] as $s) {
            $pts += (float)$s['points'];
        }
        $row = array('id' => (string)$g['id'], 'label' => (string)$g['label'], 'questions' => count($g['slots']), 'points' => ba_num($pts));
        if (!empty($g['choose']) && is_array($g['choose'])) {
            $row['choose'] = array('answer' => (int)$g['choose']['answer'], 'of' => count($g['slots']));
        }
        $groups[] = $row;
    }
    $out = array('groups' => $groups, 'scale' => array('max' => ba_num($sim['scale']['max']), 'decimals' => (int)$sim['scale']['decimals']));
    if (!empty($sim['bestOf']) && is_array($sim['bestOf'])) {
        $out['bestOf'] = array('count' => (int)$sim['bestOf']['count'], 'from' => count($sim['bestOf']['from']),
            'note' => isset($sim['bestOf']['note']) ? (string)$sim['bestOf']['note'] : '');
    }
    return $out;
}

function ba_simulation_slots($sim)
{
    $out = array();
    foreach ($sim['groups'] as $g) {
        foreach ($g['slots'] as $s) {
            $out[] = array('group' => $g, 'slot' => $s);
        }
    }
    return $out;
}

/**
 * Preenche a estrutura com itens utilizáveis do âmbito do programa (um item por posição; famílias distintas: ba_estudo_subject
 * só guarda a melhor versão de cada família). $seen: famílias já vistas pelo dono (preferência por não vistas); $seed: desempate.
 * Devolve array(ok, possible, problems[], assign: slotId => entrada).
 */
function ba_simulation_availability($sim, $sd, $prog, $seen = array(), $seed = 0)
{
    $slots = ba_simulation_slots($sim);
    $items = array();
    foreach ($sd['usable'] as $e) {
        if ($e['eval'] !== 'excluded' && ba_estudo_item_in_program($e['topics'], $prog)) {
            $items[] = $e;
        }
    }
    $topicGrades = array();
    foreach (isset($sd['topics']) && is_array($sd['topics']) ? $sd['topics'] : array() as $tid => $t) {
        if (is_array($t) && isset($t['grade']) && $t['grade'] !== null) {
            $topicGrades[(string)$tid] = (string)$t['grade'];
        }
    }
    $cand = array();
    $candUn = array();
    foreach ($slots as $i => $sx) {
        $un = array();
        $sn = array();
        foreach ($items as $k => $e) {
            if (ba_simulation_slot_accepts($sx['slot'], $e, $topicGrades)) {
                $key = md5($seed . '|' . $sx['slot']['id'] . '|' . $e['id']);
                if (isset($seen[$e['id']])) {
                    $sn[] = array($key, $k);
                } else {
                    $un[] = array($key, $k);
                }
            }
        }
        $cmp = function ($a, $b) {
            return strcmp($a[0], $b[0]);
        };
        usort($un, $cmp);
        usort($sn, $cmp);
        $cand[$i] = array();
        $candUn[$i] = array();
        foreach (array_merge($un, $sn) as $x) {
            $cand[$i][] = $x[1];
        }
        foreach ($un as $x) {
            $candUn[$i][] = $x[1];
        }
    }
    $owner = array(); // item => posição
    $try = function ($si, &$vis, $cl) use (&$try, &$owner) {
        foreach ($cl[$si] as $ii) {
            if (isset($vis[$ii])) {
                continue;
            }
            $vis[$ii] = true;
            if (!isset($owner[$ii]) || $try($owner[$ii], $vis, $cl)) {
                $owner[$ii] = $si;
                return true;
            }
        }
        return false;
    };
    $order = array_keys($slots);
    usort($order, function ($a, $b) use ($cand) {
        $d = count($cand[$a]) - count($cand[$b]);
        return $d !== 0 ? $d : $a - $b;
    });
    // 1.ª fase: emparelhamento máximo só com perguntas não vistas; 2.ª: completar com as vistas. Um caminho aumentante nunca
    // tira um item do emparelhamento, por isso o número de não vistas da 1.ª fase mantém-se (é o máximo possível).
    foreach ($order as $si) {
        $vis = array();
        $try($si, $vis, $candUn);
    }
    $matched = array_flip(array_values($owner));
    foreach ($order as $si) {
        if (!isset($matched[$si])) {
            $vis = array();
            $try($si, $vis, $cand);
            $matched = array_flip(array_values($owner));
        }
    }
    $assign = array();
    foreach ($owner as $ii => $si) {
        $assign[$slots[$si]['slot']['id']] = $items[$ii];
    }
    $problems = array();
    foreach ($slots as $i => $sx) {
        if (!isset($assign[$sx['slot']['id']])) {
            $problems[] = $sx['group']['label'] . ', posição «' . $sx['slot']['id'] . '»: sem perguntas suficientes (' . count($cand[$i]) . ' compatíveis, nenhuma livre).';
        }
    }
    return array('ok' => !$problems, 'possible' => count($assign), 'problems' => $problems, 'assign' => $assign);
}

/**
 * Compõe e cria a simulação (chamada por ba_act_estudo_simulate depois de validar o estado). $program: ba_estudo_program().
 * Devolve o corpo do `start` (attempt, items, program, simulation).
 */
function ba_simulation_build($owner, $subjectId, $program, $in)
{
    $now = ba_now();
    $sim = $program['simulation'];
    $sd = ba_estudo_subject($subjectId);
    $problems = ba_simulation_validate($sim, $program['eligibleTopics']);
    if ($problems) {
        ba_fail('simulacao_indisponivel', 'A estrutura da prova não é válida: ' . $problems[0], 409);
    }
    $cfg = ba_config();
    if (!empty($sim['synthetic']) && empty($cfg['allow_synthetic_simulation'])) {
        ba_fail('simulacao_indisponivel', 'Esta estrutura é um ensaio com dados sintéticos e não está disponível.', 409);
    }
    // a composição é do servidor: a semente nunca vem do cliente (não se pode «rodar» até sair uma prova conhecida)
    $seed = ba_estudo_derive_seed($owner, $now);
    $hist = ba_estudo_history($owner['id'], $subjectId);
    $av = ba_simulation_availability($sim, $sd, $program, $hist['seen'], $seed);
    if (!$av['ok']) {
        ba_fail('simulacao_indisponivel', 'Não há perguntas suficientes para compor a simulação: ' . $av['problems'][0], 409,
            array('problems' => $av['problems']));
    }
    $idx = ba_catalog_subject_index($subjectId);
    $rows = array();
    $order = array();
    $pos = 0;
    foreach (ba_simulation_slots($sim) as $sx) {
        $pos++;
        $e = $av['assign'][$sx['slot']['id']];
        $k = $e['id'] . '@' . $e['v'];
        if (!isset($idx['byKey'][$k])) {
            ba_fail('simulacao_indisponivel', 'Uma das perguntas escolhidas deixou de existir no catálogo.', 409);
        }
        $ix = $idx['byKey'][$k];
        $rows[] = array($pos, $ix, ba_catalog_item_full($ix['file'], $ix['id'], $ix['v']), (float)$sx['slot']['points']);
        $order[] = $sx['slot']['id'];
    }
    $endsAt = $now + (int)$sim['durationMin'] * 60;
    $deadline = $endsAt + (int)$sim['toleranceMin'] * 60;
    $meta = array('kind' => 'simulacao', 'seed' => $seed, 'year' => $program['year'], 'code' => $program['code']);
    if (!empty($sim['synthetic'])) {
        $meta['synthetic'] = true;
    }
    $rules = array('kind' => 'simulacao', 'program_code' => $program['code'], 'program_year' => $program['year'],
        'rules_version' => $program['rulesVersion'], 'ends_at' => $endsAt, 'deadline_at' => $deadline,
        'rules_json' => ba_json_encode(array('code' => $program['code'], 'year' => $program['year'], 'status' => $program['status'],
            'rulesVersion' => $program['rulesVersion'], 'fromSnapshot' => $program['fromSnapshot'], 'structure' => $sim, 'order' => $order)));
    return ba_attempt_create($owner, $subjectId, 'simulacao', ba_json_encode($meta), $rows, $now, $rules);
}

// --- leitura ---------------------------------------------------------------------------------------------------------------

/** pos => array(id, group, groupLabel, points) das posições de uma simulação (vazio se a tentativa não for simulação). */
function ba_simulation_slot_map($attId)
{
    $r = ba_attempt_rules_row($attId);
    if (!$r || $r['kind'] !== 'simulacao' || empty($r['rules']['structure']) || empty($r['rules']['order'])) {
        return array();
    }
    $by = array();
    foreach ($r['rules']['structure']['groups'] as $g) {
        foreach ($g['slots'] as $s) {
            $by[$s['id']] = array('id' => $s['id'], 'group' => $g['id'], 'groupLabel' => $g['label'], 'points' => ba_num($s['points']));
        }
    }
    $out = array();
    foreach ($r['rules']['order'] as $i => $sid) {
        if (isset($by[$sid])) {
            $out[$i + 1] = $by[$sid];
        }
    }
    return $out;
}

/** Bloco `simulation` público: estrutura (sem perguntas), relógio do servidor e, se entregue, o resultado. */
function ba_simulation_public($att, $r, $now)
{
    $st = $r['rules']['structure'];
    $groups = array();
    foreach ($st['groups'] as $g) {
        $gg = array('id' => $g['id'], 'label' => $g['label'], 'slots' => array());
        if (!empty($g['choose'])) {
            $gg['choose'] = array('answer' => (int)$g['choose']['answer']);
        }
        foreach ($g['slots'] as $s) {
            $gg['slots'][] = array('id' => $s['id'], 'points' => ba_num($s['points']));
        }
        $groups[] = $gg;
    }
    $synthetic = !empty($st['synthetic']);
    $out = array(
        'label' => $synthetic ? 'Ensaio (estrutura sintética)' : 'Simulação oficial',
        'synthetic' => $synthetic,
        'durationMin' => (int)$st['durationMin'],
        'toleranceMin' => (int)$st['toleranceMin'],
        'totalPoints' => ba_num($st['totalPoints']),
        'scale' => $st['scale'],
        'materials' => $st['materials'],
        'groups' => $groups,
        'startedAt' => (int)$att['created_at'],
        'endsAt' => (int)$r['ends_at'],
        'deadlineAt' => (int)$r['deadline_at'],
        'serverNow' => (int)$now,
        'remainingSec' => max(0, (int)$r['ends_at'] - (int)$now),
        'autoDelivered' => (int)$r['auto_delivered'] === 1,
    );
    if (!empty($st['bestOf'])) {
        $out['bestOf'] = array('count' => (int)$st['bestOf']['count'], 'from' => $st['bestOf']['from']);
    }
    if ($att['status'] === 'delivered' && !empty($att['result_json'])) {
        $res = json_decode($att['result_json'], true);
        if (is_array($res) && isset($res['simulation']) && is_array($res['simulation'])) {
            $out = array_merge($out, array('result' => $res['simulation']));
        }
    }
    return $out;
}

// --- nota -------------------------------------------------------------------------------------------------------------------

/**
 * Nota da simulação (função pura).
 * @param array $structure SimStructure
 * @param array $order     ids das posições por ordem (pos = índice + 1)
 * @param array $items     linhas com pos, verdict, points
 * @param array $self      pos => nota da autoavaliação (ou null)
 */
function ba_simulation_compute($structure, $order, $items, $self)
{
    $pos = array();
    foreach ($order as $i => $sid) {
        $pos[$sid] = $i + 1;
    }
    $byPos = array();
    foreach ($items as $it) {
        $byPos[(int)$it['pos']] = $it;
    }
    $info = array();
    foreach ($structure['groups'] as $g) {
        foreach ($g['slots'] as $s) {
            $p = isset($pos[$s['id']]) ? $pos[$s['id']] : 0;
            $it = isset($byPos[$p]) ? $byPos[$p] : null;
            $v = $it ? (string)$it['verdict'] : 'blank';
            $points = (float)$s['points'];
            $known = true;
            $score = 0.0;
            if ($v === 'correct') {
                $score = $points;
            } elseif ($v === 'pending' || $v === 'paper') {
                if (isset($self[$p]) && $self[$p] !== null) {
                    $score = min($points, max(0.0, (float)$self[$p]));
                } else {
                    $known = false;
                }
            }
            $info[$s['id']] = array('id' => $s['id'], 'pos' => $p, 'points' => $points, 'known' => $known, 'score' => $score, 'answered' => $v !== 'blank');
        }
    }
    $inBest = !empty($structure['bestOf']) ? array_flip($structure['bestOf']['from']) : array();
    $counted = array();
    $chooseApplied = array();
    foreach ($structure['groups'] as $g) {
        $ids = array();
        foreach ($g['slots'] as $s) {
            $ids[] = $s['id'];
        }
        if (!empty($g['choose'])) {
            $k = (int)$g['choose']['answer'];
            $answered = array();
            foreach ($ids as $id) {
                if ($info[$id]['answered']) {
                    $answered[] = $id;
                }
            }
            usort($answered, function ($a, $b) use ($info) {
                return $info[$a]['pos'] - $info[$b]['pos'];
            });
            $take = array_slice($answered, 0, $k);
            $drop = array_slice($answered, $k);
            foreach ($take as $id) {
                $counted[] = $id;
            }
            $chooseApplied[] = array('group' => $g['id'], 'choose' => $k, 'counted' => $take, 'ignored' => $drop);
        } else {
            foreach ($ids as $id) {
                if (!isset($inBest[$id])) {
                    $counted[] = $id;
                }
            }
        }
    }
    $bestApplied = null;
    if (!empty($structure['bestOf'])) {
        $from = $structure['bestOf']['from'];
        $keyed = array();
        foreach ($from as $id) {
            $keyed[] = array($info[$id]['known'] ? $info[$id]['score'] : $info[$id]['points'], $info[$id]['pos'], $id);
        }
        usort($keyed, function ($a, $b) {
            if ($a[0] != $b[0]) {
                return $a[0] < $b[0] ? 1 : -1;
            }
            return $a[1] - $b[1];
        });
        $n = (int)$structure['bestOf']['count'];
        $take = array();
        $drop = array();
        foreach ($keyed as $i => $k) {
            if ($i < $n) {
                $take[] = $k[2];
                $counted[] = $k[2];
            } else {
                $drop[] = $k[2];
            }
        }
        $bestApplied = array('count' => $n, 'counted' => $take, 'ignored' => $drop);
    }
    $earned = 0.0;
    $pending = 0.0;
    foreach ($counted as $id) {
        if ($info[$id]['known']) {
            $earned += $info[$id]['score'];
        } else {
            $pending += $info[$id]['points'];
        }
    }
    $earned = round($earned, 6);
    $pending = round($pending, 6);
    $total = (float)$structure['totalPoints'];
    $scaleMax = $structure['scale']['max'];
    $dec = (int)$structure['scale']['decimals'];
    $scaled = null;
    if ($pending <= 1e-9) {
        $scaled = round($earned / $total * (float)$scaleMax, $dec);
        $scaled = ($dec === 0) ? (int)$scaled : (float)$scaled;
    }
    return array('earned' => ba_num($earned), 'max' => ba_num($total), 'pendingPoints' => ba_num($pending),
        'chooseApplied' => $chooseApplied, 'bestOfApplied' => $bestApplied, 'scaled' => $scaled, 'scaleMax' => ba_num($scaleMax));
}

/** Junta o bloco `simulation` e a nota final ao resultado da entrega. */
function ba_simulation_apply_result($result, $rulesRow, $items, $self, $auto)
{
    $rj = $rulesRow['rules'];
    $c = ba_simulation_compute($rj['structure'], $rj['order'], $items, $self);
    $c['autoDelivered'] = (bool)$auto;
    $result['simulation'] = $c;
    $result['final'] = ($c['pendingPoints'] == 0)
        ? array('score' => $c['earned'], 'max' => $c['max'], 'scaled' => $c['scaled'], 'scaleMax' => $c['scaleMax'])
        : null;
    return $result;
}

/** Recalcula a nota depois de uma autoavaliação (as pendentes fecham). Devolve array(simulation, final) ou null. */
function ba_simulation_recompute($att, $rulesRow)
{
    $cur = ba_row('SELECT * FROM ba_attempts WHERE id = ?', array($att['id']));
    if (!$cur || $cur['status'] !== 'delivered' || empty($cur['result_json'])) {
        return null;
    }
    $result = json_decode($cur['result_json'], true);
    if (!is_array($result)) {
        return null;
    }
    $items = ba_rows('SELECT * FROM ba_attempt_items WHERE attempt_id = ? ORDER BY pos', array($att['id']));
    $self = array();
    foreach (ba_rows('SELECT * FROM ba_selfassess WHERE attempt_id = ?', array($att['id'])) as $s) {
        $self[(int)$s['pos']] = $s['score'] === null ? null : (float)$s['score'];
    }
    // posições anuladas por uma retificação (veredicto void) continuam fora da nota e do total
    $result = function_exists('ba_regrade_apply_sim')
        ? ba_regrade_apply_sim($result, $rulesRow, $items, $self, (int)$rulesRow['auto_delivered'] === 1)
        : ba_simulation_apply_result($result, $rulesRow, $items, $self, (int)$rulesRow['auto_delivered'] === 1);
    ba_exec('UPDATE ba_attempts SET result_json = ? WHERE id = ?', array(ba_json_encode($result), $att['id']));
    return array('simulation' => $result['simulation'], 'final' => $result['final']);
}
