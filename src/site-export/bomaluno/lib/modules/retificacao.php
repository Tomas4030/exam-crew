<?php
/**
 * Bom Aluno · retificações (contrato C15). PHP 7.4 a 8.3. Sem rotas públicas: corre-se com
 *   php lib/cli.php regrade [--dry-run] [--json]
 *
 * Percorre as posições entregues e corrigidas automaticamente (choice, tf, pairs, order, numeric) cuja versão da correção
 * no catálogo (kh, ou rev se o catálogo não tiver kh) difere da gravada em ba_item_keys (ou, sem linha, cujo rev difere de
 * graded_rev). Volta a corrigir com a chave atual e a resposta guardada (as respostas de escolha e numéricas não são texto
 * e não expiram). Se o veredicto ou o detalhe mudar, grava o histórico (ba_regrades, ba_regrade_attempts), atualiza a
 * posição e recalcula o resultado da tentativa (incluindo a simulação, com as regras congeladas em ba_attempt_rules).
 * Um item que passou a «excluded» fica com o veredicto «void» (anulada: sai do numerador e do denominador).
 * Autoavaliações, papel e texto nunca são tocados. Idempotente. Em --dry-run só escreve a linha de ba_regrade_runs.
 * No fim, reconstrói as estatísticas só das famílias afetadas.
 */

/** Esvazia da cache do catálogo o que é pesado: as provas e, com $indexes, também os índices das disciplinas. */
function ba_regrade_trim_cache($indexes)
{
    $c = &ba_catalog_cache();
    foreach (array_keys($c) as $k) {
        if (strpos($k, 'provas/') === 0 || ($indexes && (strpos($k, 'idx:') === 0 || ($k !== 'catalogo.json' && strpos($k, 'disciplinas/') === 0)))) {
            unset($c[$k]);
        }
    }
}

/** Resposta guardada de uma posição, no formato que ba_grade_item() espera (sem texto: só tipos corrigidos automaticamente). */
function ba_regrade_answer($attId, $pos)
{
    $r = ba_row('SELECT kind, data FROM ba_answers WHERE attempt_id = ? AND pos = ?', array($attId, $pos));
    if (!$r) {
        return null;
    }
    $a = array('kind' => $r['kind']);
    $d = json_decode($r['data'], true);
    if (is_array($d)) {
        foreach ($d as $k => $v) {
            $a[$k] = $v;
        }
    }
    return $a;
}

/**
 * Estrutura da simulação sem as posições anuladas: os pontos que deixam de poder contar saem também do total (escolha de k e
 * melhores N passam a considerar só as que restam). Devolve a cópia da linha de regras para ba_simulation_apply_result().
 */
function ba_regrade_void_rules($rules, $items)
{
    $voidPos = array();
    foreach ($items as $it) {
        if ($it['verdict'] === 'void') {
            $voidPos[(int)$it['pos']] = true;
        }
    }
    if (!$voidPos || empty($rules['rules']['structure']) || empty($rules['rules']['order'])) {
        return $rules;
    }
    $st = $rules['rules']['structure'];
    $voided = array();
    foreach ($rules['rules']['order'] as $i => $sid) {
        if (isset($voidPos[$i + 1])) {
            $voided[$sid] = true;
        }
    }
    $topSum = function ($pts, $n) {
        rsort($pts);
        return array_sum(array_slice($pts, 0, max(0, $n)));
    };
    $total = (float)$st['totalPoints'];
    foreach ($st['groups'] as $gi => $g) {
        $keep = array();
        $all = array();
        $kept = array();
        foreach ($g['slots'] as $s) {
            $all[] = (float)$s['points'];
            if (!isset($voided[$s['id']])) {
                $keep[] = $s;
                $kept[] = (float)$s['points'];
            }
        }
        if (count($keep) === count($g['slots'])) {
            continue;
        }
        if (!empty($g['choose'])) {
            $k = (int)$g['choose']['answer'];
            $k2 = min($k, count($keep));
            $total -= $topSum($all, $k) - $topSum($kept, $k2);
            $st['groups'][$gi]['choose']['answer'] = $k2;
        } else {
            foreach ($g['slots'] as $s) {
                if (isset($voided[$s['id']]) && (empty($st['bestOf']) || !in_array($s['id'], $st['bestOf']['from'], true))) {
                    $total -= (float)$s['points'];
                }
            }
        }
        $st['groups'][$gi]['slots'] = $keep;
    }
    if (!empty($st['bestOf'])) {
        $pts = array();
        $ptsKept = array();
        $from2 = array();
        foreach ($st['bestOf']['from'] as $sid) {
            $p = 0.0;
            foreach ($rules['rules']['structure']['groups'] as $g) {
                foreach ($g['slots'] as $s) {
                    if ($s['id'] === $sid) {
                        $p = (float)$s['points'];
                    }
                }
            }
            $pts[] = $p;
            if (!isset($voided[$sid])) {
                $ptsKept[] = $p;
                $from2[] = $sid;
            }
        }
        $n = (int)$st['bestOf']['count'];
        $n2 = min($n, count($from2));
        $total -= $topSum($pts, $n) - $topSum($ptsKept, $n2);
        $st['bestOf']['from'] = $from2;
        $st['bestOf']['count'] = $n2;
        if (!$from2) {
            unset($st['bestOf']);
        }
    }
    $st['totalPoints'] = max(1e-9, $total);
    $out = $rules;
    $out['rules']['structure'] = $st;
    $out['allVoid'] = count($voided) >= count($rules['rules']['order']);
    return $out;
}

/**
 * Bloco da simulação com as posições anuladas (void) fora da nota e do total. Se todas as posições ficarem anuladas não há
 * total nem escala: max 0, scaled null e uma explicação (nunca um total fictício).
 */
function ba_regrade_apply_sim($result, $rules, $items, $self, $auto)
{
    $adj = ba_regrade_void_rules($rules, $items);
    if (!empty($adj['allVoid'])) {
        $sc = isset($rules['rules']['structure']['scale']['max']) ? $rules['rules']['structure']['scale']['max'] : null;
        $note = 'Todas as perguntas desta simulação foram anuladas na retificação, por isso não há nota.';
        $result['simulation'] = array('earned' => 0, 'max' => 0, 'pendingPoints' => 0, 'chooseApplied' => array(), 'bestOfApplied' => null,
            'scaled' => null, 'scaleMax' => $sc, 'autoDelivered' => (bool)$auto, 'allVoid' => true, 'note' => $note);
        $result['final'] = array('score' => 0, 'max' => 0, 'scaled' => null, 'scaleMax' => $sc, 'note' => $note);
        return $result;
    }
    return ba_simulation_apply_result($result, $adj, $items, $self, $auto);
}

/** Resultado novo de uma tentativa entregue (mesma construção da entrega, com as autoavaliações já dadas na simulação). */
function ba_regrade_new_result($attId)
{
    $att = ba_row('SELECT * FROM ba_attempts WHERE id = ?', array($attId));
    $items = ba_rows('SELECT * FROM ba_attempt_items WHERE attempt_id = ? ORDER BY pos', array($attId));
    $result = ba_build_result($att, $items);
    $rules = ba_attempt_rules_row($attId);
    if ($rules && $rules['kind'] === 'simulacao' && !empty($rules['rules']['structure'])) {
        $self = array();
        foreach (ba_rows('SELECT pos, score FROM ba_selfassess WHERE attempt_id = ?', array($attId)) as $s) {
            $self[(int)$s['pos']] = $s['score'] === null ? null : (float)$s['score'];
        }
        $result = ba_regrade_apply_sim($result, $rules, $items, $self, (int)$rules['auto_delivered'] === 1);
    }
    return $result;
}

function ba_regrade_key_put($attId, $pos, $kv, $at)
{
    $u = ba_exec('UPDATE ba_item_keys SET key_version = ?, graded_at = ? WHERE attempt_id = ? AND pos = ?', array($kv, $at, $attId, $pos));
    if ($u->rowCount() < 1) {
        try {
            ba_exec('INSERT INTO ba_item_keys (attempt_id, pos, key_version, graded_at) VALUES (?,?,?,?)', array($attId, $pos, $kv, $at));
        } catch (PDOException $e) {
            ba_exec('UPDATE ba_item_keys SET key_version = ?, graded_at = ? WHERE attempt_id = ? AND pos = ?', array($kv, $at, $attId, $pos));
        }
    }
}

/**
 * Examina e (se não for ensaio) retifica uma tentativa entregue. $sum: resumo da execução, por referência.
 * Devolve array(changedPositions, keyUpdates).
 */
function ba_regrade_attempt($att, $dry, $runId, $now, &$sum)
{
    $rows = ba_rows('SELECT i.*, k.key_version AS kv FROM ba_attempt_items i
                     LEFT JOIN ba_item_keys k ON k.attempt_id = i.attempt_id AND k.pos = i.pos
                     WHERE i.attempt_id = ? ORDER BY i.pos', array($att['id']));
    $auto = ba_auto_evals();
    try {
        $idx = ba_catalog_subject_index($att['subject']);
    } catch (BaError $e) {
        // disciplina que desapareceu do catálogo: nada se pode corrigir; conta-se e reporta-se (não é silencioso)
        $n = 0;
        foreach ($rows as $r) {
            if (in_array($r['eval'], $auto, true)) {
                $n++;
            }
        }
        if ($n > 0) {
            $sum['missing'] += $n;
            $sum['missingSubjects'][$att['subject']] = (isset($sum['missingSubjects'][$att['subject']]) ? $sum['missingSubjects'][$att['subject']] : 0) + $n;
        }
        return;
    }
    $changes = array();
    $keyUps = array();
    foreach ($rows as $r) {
        if (!in_array($r['eval'], $auto, true)) {
            continue; // autoavaliação, papel e texto nunca são tocados
        }
        $sum['checked']++;
        $e = isset($idx['byKey'][$r['item_id'] . '@' . $r['v']]) ? $idx['byKey'][$r['item_id'] . '@' . $r['v']] : null;
        if ($e === null && isset(ba_catalog_moved_papers()[$r['file']])) {
            // a prova mudou de disciplina e a disciplina da tentativa continua a existir (138: Português A)
            try {
                $e = ba_catalog_item_full($r['file'], $r['item_id'], (int)$r['v']);
            } catch (BaError $ex) {
                $e = null;
            }
        }
        if ($e === null) {
            $sum['missing']++;
            continue;
        }
        $curKv = ba_item_key_version($e);
        $oldKv = $r['kv'];
        $stale = $oldKv !== null ? ((string)$oldKv !== $curKv) : ((string)$r['graded_rev'] !== (string)$e['rev']);
        $excluded = (isset($e['eval']) && $e['eval'] === 'excluded') || !empty($e['excl']);
        $new = null;
        if ($excluded) {
            if ($r['verdict'] === 'void') {
                continue;
            }
            $new = array('void', null);
        } elseif ($stale || $r['verdict'] === 'void') {
            try {
                $full = ba_catalog_item_full($e['file'], $r['item_id'], (int)$r['v']);
            } catch (BaError $ex) {
                $sum['missing']++;
                continue;
            }
            if (!in_array($full['eval'], $auto, true)) {
                continue; // deixou de ser corrigível automaticamente: não se mexe
            }
            $new = ba_grade_item($full, ba_regrade_answer($att['id'], (int)$r['pos']));
        } else {
            continue;
        }
        $verdictChanged = ((string)$new[0] !== (string)$r['verdict']) || ((string)$new[1] !== (string)$r['detail']);
        $rec = array('pos' => (int)$r['pos'], 'item' => $r['item_id'], 'v' => (int)$r['v'], 'oldRev' => $r['graded_rev'], 'newRev' => (string)$e['rev'],
            'oldKey' => $oldKv, 'newKey' => $curKv, 'oldVerdict' => $r['verdict'], 'newVerdict' => $new[0], 'oldDetail' => $r['detail'], 'newDetail' => $new[1]);
        $keyUps[] = $rec;
        if ($verdictChanged) {
            $changes[] = $rec;
        }
        $k = $r['item_id'] . '@' . $r['v'];
        if (!isset($sum['items'][$k])) {
            $sum['items'][$k] = array('itemId' => $r['item_id'], 'v' => (int)$r['v'], 'newKey' => $curKv, 'attemptsTotal' => 0, 'attempts' => array(),
                'positions' => 0, 'changed' => 0, 'unchanged' => 0, 'transitions' => array());
        }
        $it = &$sum['items'][$k];
        $it['positions']++;
        if ($verdictChanged) {
            $it['changed']++;
            $t = (string)$r['verdict'] . '>' . (string)$new[0];
            $it['transitions'][$t] = (isset($it['transitions'][$t]) ? $it['transitions'][$t] : 0) + 1;
            if ($new[0] === 'void') {
                $sum['voided']++;
            }
        } else {
            $it['unchanged']++;
        }
        if (!in_array($att['id'], $it['attempts'], true)) {
            $it['attemptsTotal']++;
            if (count($it['attempts']) < 200) {
                $it['attempts'][] = $att['id'];
            }
        }
        unset($it);
        $sum['families'][$r['item_id']] = true;
    }
    if (!$keyUps) {
        return;
    }
    $sum['keyUpdates'] += count($keyUps);
    $sum['changed'] += count($changes);
    if ($changes) {
        $sum['attemptsChanged']++;
    }
    if ($dry) {
        return;
    }
    $db = ba_db();
    $db->beginTransaction();
    try {
        foreach ($keyUps as $c) {
            ba_exec('UPDATE ba_attempt_items SET verdict = ?, detail = ?, graded_rev = ? WHERE attempt_id = ? AND pos = ?',
                array($c['newVerdict'], $c['newDetail'], $c['newRev'], $att['id'], $c['pos']));
            ba_regrade_key_put($att['id'], $c['pos'], $c['newKey'], $now);
        }
        foreach ($changes as $c) {
            ba_exec('INSERT INTO ba_regrades (run_id, attempt_id, pos, item_id, v, old_rev, new_rev, old_key, new_key, old_verdict, new_verdict, old_detail, new_detail, at)
                     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
                array($runId, $att['id'], $c['pos'], $c['item'], $c['v'], $c['oldRev'], $c['newRev'], $c['oldKey'], $c['newKey'],
                    $c['oldVerdict'], $c['newVerdict'], $c['oldDetail'], $c['newDetail'], $now));
        }
        if ($changes) {
            $old = ba_val('SELECT result_json FROM ba_attempts WHERE id = ?', array($att['id']));
            $new = ba_json_encode(ba_regrade_new_result($att['id']));
            ba_exec('UPDATE ba_attempts SET result_json = ? WHERE id = ?', array($new, $att['id']));
            ba_exec('INSERT INTO ba_regrade_attempts (run_id, attempt_id, old_result, new_result, at) VALUES (?,?,?,?,?)',
                array($runId, $att['id'], $old, $new, $now));
        }
        $db->commit();
    } catch (Exception $e) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $e;
    }
}

/**
 * Executa uma retificação. $dry: ensaio (nada é alterado, só fica o registo da execução).
 * Devolve {run, dryRun, catalogVersion, checked, changed, voided, keyUpdates, attemptsChanged, missing, items:[...], families:n, stats}.
 */
function ba_regrade_run($dry = false)
{
    $now = ba_now();
    $runId = ba_new_id();
    $cat = ba_catalog_version();
    // execuções reais anteriores que não chegaram ao fim (por exemplo, a reconstrução das estatísticas falhou depois do commit)
    $unfinished = array();
    foreach (ba_rows('SELECT id FROM ba_regrade_runs WHERE dry_run = 0 AND finished_at IS NULL') as $u) {
        $unfinished[] = $u['id'];
    }
    ba_exec('INSERT INTO ba_regrade_runs (id, started_at, finished_at, catalog_version, dry_run, checked, changed, attempts_changed) VALUES (?,?,?,?,?,0,0,0)',
        array($runId, $now, null, $cat, $dry ? 1 : 0));
    $sum = array('run' => $runId, 'dryRun' => (bool)$dry, 'catalogVersion' => $cat, 'checked' => 0, 'changed' => 0, 'voided' => 0,
        'keyUpdates' => 0, 'attemptsChanged' => 0, 'missing' => 0, 'missingSubjects' => array(), 'items' => array(), 'families' => array(),
        'recoveredRuns' => 0, 'pendingRecoveryRuns' => 0, 'statsFullRebuild' => false);
    $lastSubject = '';
    $lastId = '';
    $curSubject = null;
    while (true) {
        $page = ba_rows("SELECT * FROM ba_attempts WHERE status = 'delivered' AND (subject > ? OR (subject = ? AND id > ?)) ORDER BY subject, id LIMIT 100",
            array($lastSubject, $lastSubject, $lastId));
        if (!$page) {
            break;
        }
        foreach ($page as $a) {
            if ($a['subject'] !== $curSubject) {
                ba_regrade_trim_cache(true); // uma disciplina de cada vez: memória constante
                $curSubject = $a['subject'];
            }
            ba_regrade_attempt($a, $dry, $runId, $now, $sum);
            $lastSubject = $a['subject'];
            $lastId = $a['id'];
        }
        ba_regrade_trim_cache(false);
    }
    ba_regrade_trim_cache(true);
    $fams = array_keys($sum['families']);
    sort($fams);
    $sum['families'] = count($fams);
    $sum['stats'] = null;
    if ($dry) {
        $sum['pendingRecoveryRuns'] = count($unfinished);
    } elseif ($unfinished || $fams) {
        if (!empty($GLOBALS['ba_test_fail_regrade_stats']) && !empty(ba_config()['test_mode'])) {
            throw new RuntimeException('falha injetada (só em test_mode)');
        }
        if ($unfinished) {
            $sum['stats'] = ba_stats_rebuild(); // recuperação: as famílias da execução interrompida já não se conhecem
            $sum['statsFullRebuild'] = true;
            $sum['recoveredRuns'] = count($unfinished);
            ba_exec('UPDATE ba_regrade_runs SET finished_at = ? WHERE id IN (' . implode(',', array_fill(0, count($unfinished), '?')) . ')',
                array_merge(array(ba_now()), $unfinished));
        } else {
            $sum['stats'] = ba_stats_rebuild($fams);
        }
    }
    $sum['items'] = array_values($sum['items']);
    ba_exec('UPDATE ba_regrade_runs SET finished_at = ?, checked = ?, changed = ?, attempts_changed = ? WHERE id = ?',
        array(ba_now(), $sum['checked'], $sum['changed'], $sum['attemptsChanged'], $runId));
    return $sum;
}

// --- aviso ao aluno (history e review) -------------------------------------------------------------------------------

/** Resumo de um resultado para o aviso: contagens, nota final e, na simulação, pontos e classificação. */
function ba_retification_brief($json)
{
    $r = is_string($json) ? json_decode($json, true) : $json;
    if (!is_array($r)) {
        return null;
    }
    $o = array('counts' => isset($r['counts']) ? $r['counts'] : null, 'final' => isset($r['final']) ? $r['final'] : null);
    if (isset($r['simulation']) && is_array($r['simulation'])) {
        $o['simulation'] = array('earned' => $r['simulation']['earned'], 'max' => $r['simulation']['max'], 'scaled' => $r['simulation']['scaled']);
    }
    return $o;
}

/**
 * history: para cada tentativa retificada, {at (última retificação), changes (posições alteradas)}.
 * @param string[] $ids
 * @return array attemptId => array(at, changes)
 */
function ba_retification_summaries(array $ids)
{
    $out = array();
    foreach (array_chunk($ids, 200) as $chunk) {
        if (!$chunk) {
            continue;
        }
        $ph = implode(',', array_fill(0, count($chunk), '?'));
        foreach (ba_rows('SELECT attempt_id, MAX(at) AS at FROM ba_regrade_attempts WHERE attempt_id IN (' . $ph . ') GROUP BY attempt_id', $chunk) as $r) {
            $out[$r['attempt_id']] = array('at' => (int)$r['at'], 'changes' => 0);
        }
        if ($out) {
            foreach (ba_rows('SELECT attempt_id, COUNT(DISTINCT pos) AS n FROM ba_regrades WHERE attempt_id IN (' . $ph . ') GROUP BY attempt_id', $chunk) as $r) {
                if (isset($out[$r['attempt_id']])) {
                    $out[$r['attempt_id']]['changes'] = (int)$r['n'];
                }
            }
        }
    }
    return $out;
}

/**
 * review: null se a tentativa nunca foi retificada; senão array(retification => {at, items:[{pos,from,to}], before, after},
 * byPos => pos => {at, from, to}). from = veredicto da primeira correção, to = o atual.
 */
function ba_retification_detail($att)
{
    $ra = ba_rows('SELECT old_result, new_result, at FROM ba_regrade_attempts WHERE attempt_id = ? ORDER BY at, run_id', array($att['id']));
    if (!$ra) {
        return null;
    }
    $byPos = array();
    foreach (ba_rows('SELECT pos, old_verdict, new_verdict, old_detail, new_detail, at FROM ba_regrades WHERE attempt_id = ? ORDER BY at, run_id, pos', array($att['id'])) as $r) {
        $p = (int)$r['pos'];
        if (!isset($byPos[$p])) {
            $byPos[$p] = array('at' => (int)$r['at'], 'from' => $r['old_verdict'], 'to' => $r['new_verdict']);
        } else {
            $byPos[$p]['at'] = (int)$r['at'];
            $byPos[$p]['to'] = $r['new_verdict'];
        }
    }
    ksort($byPos);
    $items = array();
    foreach ($byPos as $p => $x) {
        $items[] = array('pos' => $p, 'from' => $x['from'], 'to' => $x['to']);
    }
    $last = $ra[count($ra) - 1];
    return array(
        'retification' => array('at' => (int)$last['at'], 'items' => $items, 'before' => ba_retification_brief($ra[0]['old_result']),
            'after' => ba_retification_brief($att['result_json'])),
        'byPos' => $byPos,
    );
}
