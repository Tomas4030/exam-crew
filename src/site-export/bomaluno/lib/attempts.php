<?php
/**
 * Visitantes, tentativas e respetivas ações. Cada ba_act_* recebe $ctx = array(owner, in, query, now, token, ip).
 *
 * PONTOS DE EXTENSÃO
 *  - M4 (contas): ba_resolve_owner() consulta primeiro ba_resolve_user_owner() se existir (sessão de conta).
 *    ba_owners.user_id existe e fica nulo para visitantes; a importação consentida passa ba_attempts.owner_id para o
 *    owner do utilizador (UPDATE por tentativa; o id da tentativa não muda, logo repetir não duplica).
 *  - M3 (seleção): ba_select() em catalog.php; `start` aceita já a composição pedida.
 *  - M5 (comunidade): novas tabelas e ações em ba_routes() (api.php), usando ba_load_attempt() para controlo de dono.
 */

function ba_new_id()
{
    return bin2hex(random_bytes(16));
}

function ba_strlen($s)
{
    if (function_exists('mb_strlen')) {
        return mb_strlen($s, 'UTF-8');
    }
    return (int)preg_match_all('/./su', $s, $m);
}

// --- donos (visitantes) --------------------------------------------------------

function ba_owner_by_token($token)
{
    if (!is_string($token) || !preg_match('/^[a-f0-9]{64}$/', $token)) {
        return null;
    }
    return ba_row("SELECT * FROM ba_owners WHERE token_hash = ? AND kind = 'visitor'", array(hash('sha256', $token)));
}

function ba_resolve_owner($ctx)
{
    if (function_exists('ba_resolve_user_owner')) { // M4
        $o = ba_resolve_user_owner($ctx);
        if ($o) {
            return $o;
        }
    }
    if (!isset($ctx['token']) || $ctx['token'] === '') {
        ba_fail('visitante_em_falta', 'Falta a identificação do visitante. Recarrega a página.', 401);
    }
    $o = ba_owner_by_token($ctx['token']);
    if (!$o) {
        ba_fail('visitante_invalido', 'A identificação do visitante não é válida. Recarrega a página.', 401);
    }
    return $o;
}

function ba_act_visitor($ctx)
{
    $o = ba_owner_by_token(isset($ctx['token']) ? $ctx['token'] : '');
    if ($o) {
        ba_exec('UPDATE ba_owners SET last_seen = ? WHERE id = ?', array($ctx['now'], $o['id']));
        return array('visitor' => $ctx['token']);
    }
    $token = bin2hex(random_bytes(32));
    ba_exec('INSERT INTO ba_owners (id, kind, token_hash, user_id, created_at, last_seen) VALUES (?,?,?,?,?,?)',
        array(ba_new_id(), 'visitor', hash('sha256', $token), null, $ctx['now'], $ctx['now']));
    return array('visitor' => $token);
}

/** Limitação de ritmo simples (janela de 1 minuto) por chave (owner ou IP). */
function ba_rate_limit($key, $limit, $now)
{
    $win = (int)floor($now / 60);
    $k = substr(sha1($key . '|' . $win), 0, 40);
    $st = ba_exec('UPDATE ba_ratelimit SET hits = hits + 1 WHERE k = ?', array($k));
    if ($st->rowCount() < 1) {
        try {
            ba_exec('INSERT INTO ba_ratelimit (k, hits, win) VALUES (?,?,?)', array($k, 1, $win));
        } catch (PDOException $e) {
            ba_exec('UPDATE ba_ratelimit SET hits = hits + 1 WHERE k = ?', array($k));
        }
    }
    $hits = (int)ba_val('SELECT hits FROM ba_ratelimit WHERE k = ?', array($k));
    if ($hits > (int)$limit) {
        ba_fail('ritmo_excedido', 'Demasiados pedidos. Espera um pouco e tenta de novo.', 429, array(), array('Retry-After' => '60'));
    }
}

// --- tentativas -----------------------------------------------------------------

function ba_load_attempt($id, $owner)
{
    if (is_string($id) && preg_match('/^[a-f0-9]{32}$/', $id)) {
        $a = ba_row('SELECT * FROM ba_attempts WHERE id = ? AND owner_id = ?', array($id, $owner['id']));
        if ($a) {
            return $a;
        }
    }
    // mesma resposta para «não existe» e «é de outro dono»: sem fuga de existência
    ba_fail('tentativa_inexistente', 'Tentativa não encontrada.', 404);
}

function ba_assert_open($att, $now)
{
    $st = ba_effective_status($att, $now);
    if ($st === 'delivered') {
        ba_fail('entregue', 'Esta tentativa já foi entregue e não pode ser alterada.', 409);
    }
    if ($st === 'expired') {
        ba_fail('expirada', 'Esta tentativa expirou por inatividade.', 409);
    }
}

function ba_act_start($ctx)
{
    $in = $ctx['in'];
    $cfg = ba_config();
    $now = $ctx['now'];
    $subject = ba_in_subject($in);
    $modes = array('treino', 'tema', 'erros', 'novas', 'guardadas', 'prova');
    if (!isset($in['mode']) || !in_array($in['mode'], $modes, true)) {
        ba_fail('pedido_invalido', 'Modo inválido.', 400);
    }
    if (!isset($in['items']) || !is_array($in['items']) || !$in['items']) {
        ba_fail('pedido_invalido', 'Faltam as perguntas da tentativa.', 400);
    }
    if (count($in['items']) > (int)$cfg['max_items_per_attempt']) {
        ba_fail('demasiados_itens', 'A tentativa tem perguntas a mais.', 400);
    }
    $meta = null;
    if (isset($in['meta'])) {
        if (!is_array($in['meta'])) {
            ba_fail('pedido_invalido', 'Os metadados são inválidos.', 400);
        }
        $meta = ba_json_encode($in['meta']);
        if (strlen($meta) > 2000) {
            ba_fail('pedido_invalido', 'Os metadados são demasiado grandes.', 400);
        }
    }
    $sub = ba_catalog_subject_index($subject);

    $rows = array();
    $seen = array();
    $pos = 0;
    foreach (array_values($in['items']) as $it) {
        $pos++;
        if (!is_array($it) || !isset($it['id']) || !is_string($it['id']) || !preg_match('/^[A-Za-z0-9_-]{1,32}$/', $it['id'])
            || !isset($it['v']) || !is_int($it['v']) || $it['v'] < 1) {
            ba_fail('pedido_invalido', 'Pergunta inválida na posição ' . $pos . '.', 400);
        }
        $k = $it['id'] . '@' . $it['v'];
        if (isset($seen[$k])) {
            ba_fail('item_repetido', 'A mesma pergunta aparece duas vezes.', 400, array('id' => $it['id'], 'v' => $it['v']));
        }
        $seen[$k] = true;
        if (!isset($sub['byKey'][$k])) {
            ba_fail('item_inexistente', 'Uma das perguntas pedidas não existe.', 422, array('id' => $it['id'], 'v' => $it['v']));
        }
        $idx = $sub['byKey'][$k];
        if ($idx['eval'] === 'excluded' || !empty($idx['excl'])) {
            ba_fail('item_excluido', 'Uma das perguntas pedidas está excluída do treino.', 422, array('id' => $it['id'], 'v' => $it['v']));
        }
        $full = ba_catalog_item_full($idx['file'], $it['id'], $it['v']);
        $rows[] = array($pos, $idx, $full, null);
    }

    // Modo programa: o servidor recalcula a elegibilidade de cada item para (código, ano) e congela as regras.
    $rules = null;
    $progReq = ba_start_program_request($in, $now);
    if ($progReq !== null) {
        $code = isset($sub['subject']['code']) ? (string)$sub['subject']['code'] : '';
        $prog = ba_estudo_program($code, $progReq['year']);
        if (!$prog) {
            ba_estudo_program_unavailable($code, $progReq['year']);
        }
        foreach ($rows as $r) {
            if (!ba_estudo_item_in_program($r[1]['topics'], $prog)) {
                ba_fail('fora_do_programa', 'Uma das perguntas pedidas não pertence ao programa de ' . $prog['year'] . '.', 409,
                    array('id' => $r[1]['id'], 'v' => (int)$r[1]['v'], 'year' => $prog['year']));
            }
        }
        $rules = array('kind' => 'programa', 'program_code' => $code, 'program_year' => $prog['year'], 'rules_version' => $prog['rulesVersion'],
            'ends_at' => null, 'deadline_at' => null,
            'rules_json' => ba_json_encode(array('code' => $code, 'year' => $prog['year'], 'status' => $prog['status'],
                'rulesVersion' => $prog['rulesVersion'], 'fromSnapshot' => $prog['fromSnapshot'])));
    }
    return ba_attempt_create($ctx['owner'], $subject, $in['mode'], $meta, $rows, $now, $rules);
}

/** Pedido de modo programa no `start`: `program:{year?}` ou meta.scope = programa (+ meta.year). Devolve array(year) ou null. */
function ba_start_program_request($in, $now)
{
    $year = null;
    $on = false;
    if (isset($in['program'])) {
        if (!is_array($in['program'])) {
            ba_fail('pedido_invalido', 'O campo «program» é inválido.', 400);
        }
        $on = true;
        if (isset($in['program']['year'])) {
            $year = $in['program']['year'];
        }
    } elseif (isset($in['meta']) && is_array($in['meta']) && isset($in['meta']['scope']) && $in['meta']['scope'] === 'programa') {
        $on = true;
        if (isset($in['meta']['year'])) {
            $year = $in['meta']['year'];
        }
    }
    if (!$on) {
        return null;
    }
    if ($year === null) {
        $year = ba_exam_year($now);
    }
    if (is_string($year) && preg_match('/^\d{4}$/', $year)) {
        $year = (int)$year; // «2027» em texto, como no select, simulate e options
    }
    if (!is_int($year) || $year < 1900 || $year > 2200) {
        ba_fail('pedido_invalido', 'O ano do programa é inválido.', 400);
    }
    return array('year' => $year);
}

/**
 * Cria a tentativa (comum ao `start` e à simulação). $rows: array(pos, idx, full, pontos|null); $rules: linha de
 * ba_attempt_rules (sem attempt_id) ou null. Devolve o corpo da resposta do `start`.
 */
function ba_attempt_create($owner, $subject, $mode, $meta, $rows, $now, $rules)
{
    $attId = ba_new_id();
    $catVersion = ba_catalog_version();
    $db = ba_db();
    ba_begin($db);
    try {
        ba_exec('INSERT INTO ba_attempts (id, owner_id, subject, mode, meta, status, catalog_version, created_at, last_activity, last_seq, item_count)
                 VALUES (?,?,?,?,?,?,?,?,?,?,?)',
            array($attId, $owner['id'], $subject, $mode, $meta, 'in_progress', $catVersion, $now, $now, 0, count($rows)));
        foreach ($rows as $r) {
            $idx = $r[1];
            $full = $r[2];
            $pts = isset($r[3]) && $r[3] !== null ? (float)$r[3] : (float)$idx['points'];
            ba_exec('INSERT INTO ba_attempt_items (attempt_id, pos, item_id, v, rev, file, eval, fmt, shape, points) VALUES (?,?,?,?,?,?,?,?,?,?)',
                array($attId, $r[0], $idx['id'], (int)$idx['v'], (string)$idx['rev'], $idx['file'], $idx['eval'], $idx['fmt'],
                    ba_item_shape($full), $pts));
        }
        if ($rules !== null) {
            ba_exec('INSERT INTO ba_attempt_rules (attempt_id, kind, program_code, program_year, rules_version, ends_at, deadline_at, auto_delivered, rules_json)
                     VALUES (?,?,?,?,?,?,?,?,?)',
                array($attId, $rules['kind'], $rules['program_code'], $rules['program_year'], $rules['rules_version'],
                    $rules['ends_at'], $rules['deadline_at'], 0, $rules['rules_json']));
        }
        $db->commit();
    } catch (Exception $e) {
        $db->rollBack();
        throw $e;
    }
    $out = array(
        'attempt' => $attId,
        'subject' => $subject,
        'mode' => $mode,
        'createdAt' => $now,
        'catalogVersion' => $catVersion,
        'items' => ba_attempt_public_items($attId),
    );
    $att = ba_row('SELECT * FROM ba_attempts WHERE id = ?', array($attId));
    return array_merge($out, ba_attempt_extras($att, $now));
}

// --- regras congeladas (programa, simulação) ------------------------------------------

/** Linha de ba_attempt_rules (com rules decodificado em 'rules') ou null. */
function ba_attempt_rules_row($attId)
{
    $r = ba_row('SELECT * FROM ba_attempt_rules WHERE attempt_id = ?', array($attId));
    if (!$r) {
        return null;
    }
    $j = json_decode($r['rules_json'], true);
    $r['rules'] = is_array($j) ? $j : array();
    return $r;
}

/**
 * Âmbito de estudo da tentativa, para a recomendação seguinte continuar nele: «programa» com programa gravado, «livre» quando o
 * aluno escolheu estudo livre (o meta da tentativa diz scope livre). Uma prova completa não conta como escolha de estudo
 * livre: fica sem âmbito e a recomendação usa o de omissão.
 */
function ba_attempt_scope($att, $hasProgram)
{
    if ($hasProgram) {
        return 'programa';
    }
    $m = isset($att['meta']) && is_string($att['meta']) ? json_decode($att['meta'], true) : null;
    if (is_array($m) && isset($m['scope']) && $m['scope'] === 'livre' && !(isset($m['source']) && $m['source'] === 'prova')) {
        return 'livre';
    }
    return null;
}

/** Campos extra de uma tentativa: `program` (programa e simulação), `simulation` (só simulação) e `scope` (âmbito de estudo). */
function ba_attempt_extras($att, $now)
{
    $r = ba_attempt_rules_row($att['id']);
    if (!$r) {
        $sc = ba_attempt_scope($att, false);
        return $sc === null ? array() : array('scope' => $sc);
    }
    $out = array();
    $rj = $r['rules'];
    $year = $r['program_year'] !== null ? (int)$r['program_year'] : null;
    if ($year !== null) {
        $out['program'] = array('code' => (string)$r['program_code'], 'year' => $year,
            'status' => isset($rj['status']) ? $rj['status'] : null, 'rulesVersion' => (string)$r['rules_version'],
            'archive' => $year !== ba_exam_year($now), 'fromSnapshot' => !empty($rj['fromSnapshot']));
    }
    if ($r['kind'] === 'simulacao' && function_exists('ba_simulation_public')) {
        $out['simulation'] = ba_simulation_public($att, $r, $now);
    }
    $sc = ba_attempt_scope($att, $year !== null);
    if ($sc !== null) {
        $out['scope'] = $sc;
    }
    return $out;
}
function ba_attempt_public_items($attId)
{
    $out = array();
    $slots = function_exists('ba_simulation_slot_map') ? ba_simulation_slot_map($attId) : array();
    foreach (ba_rows('SELECT * FROM ba_attempt_items WHERE attempt_id = ? ORDER BY pos', array($attId)) as $it) {
        $full = ba_catalog_item_full($it['file'], $it['item_id'], $it['v']);
        $paper = ba_catalog_paper($it['file']);
        $e = ba_public_item($full, $it['pos'], isset($paper['paper']) ? $paper['paper'] : array());
        $e['points'] = ba_num($it['points']); // a cotação é a da tentativa (na simulação, a da posição)
        if (isset($slots[(int)$it['pos']])) {
            $e['slot'] = $slots[(int)$it['pos']];
        }
        $out[] = $e;
    }
    return $out;
}

// --- gravação -------------------------------------------------------------------

function ba_letter_list($v, $max = 26)
{
    if (!is_array($v) || count($v) > $max) {
        ba_fail('resposta_invalida', 'A resposta é inválida.', 400);
    }
    $out = array();
    foreach ($v as $x) {
        if (!is_string($x) || !preg_match('/^[A-Za-z0-9._-]{1,16}$/', $x)) {
            ba_fail('resposta_invalida', 'A resposta é inválida.', 400);
        }
        $out[strtoupper($x)] = true;
    }
    return array_keys($out);
}

function ba_str_map($v, $tf = false)
{
    if (!is_array($v) || count($v) > 40) {
        ba_fail('resposta_invalida', 'A resposta é inválida.', 400);
    }
    $out = array();
    foreach ($v as $k => $x) {
        if (!preg_match('/^[A-Za-z0-9._-]{1,16}$/', (string)$k) || !(is_string($x) || is_int($x)) || !preg_match('/^[A-Za-z0-9._-]{1,16}$/', (string)$x)) {
            ba_fail('resposta_invalida', 'A resposta é inválida.', 400);
        }
        $x = (string)$x;
        if ($tf) {
            $x = strtoupper($x);
            if ($x !== 'V' && $x !== 'F') {
                ba_fail('resposta_invalida', 'A resposta é inválida.', 400);
            }
        }
        $out[(string)$k] = $x;
    }
    return $out;
}

function ba_bad_answer()
{
    ba_fail('resposta_invalida', 'A resposta não corresponde ao tipo de pergunta.', 400);
}

/** Valida/normaliza a resposta contra o tipo do item. Devolve array(kind, data, text|null). */
function ba_normalize_answer($a, $item, $cfg)
{
    if (!is_array($a) || !isset($a['kind']) || !is_string($a['kind'])) {
        ba_fail('resposta_invalida', 'A resposta é inválida.', 400);
    }
    $kind = $a['kind'];
    $eval = $item['eval'];
    if ($kind === 'blank') {
        return array('blank', array(), null);
    }
    if ($kind === 'choice' && $eval === 'choice' && $item['shape'] !== 'parts') {
        $sel = ba_letter_list(isset($a['sel']) ? $a['sel'] : null);
        if ($item['shape'] === 'single' && count($sel) > 1) {
            ba_bad_answer();
        }
        return $sel ? array('choice', array('sel' => $sel), null) : array('blank', array(), null);
    }
    if ($kind === 'parts' && $eval === 'choice' && $item['shape'] === 'parts') {
        if (!isset($a['sel']) || !is_array($a['sel']) || count($a['sel']) > 40) {
            ba_bad_answer();
        }
        $sel = array();
        foreach ($a['sel'] as $pn => $letters) {
            if (!preg_match('/^[A-Za-z0-9._-]{1,16}$/', (string)$pn)) {
                ba_bad_answer();
            }
            $l = ba_letter_list($letters);
            if ($l) {
                $sel[(string)$pn] = $l;
            }
        }
        return $sel ? array('parts', array('sel' => $sel), null) : array('blank', array(), null);
    }
    if ($kind === 'tf' && $eval === 'tf') {
        $m = ba_str_map(isset($a['map']) ? $a['map'] : null, true);
        return $m ? array('tf', array('map' => $m), null) : array('blank', array(), null);
    }
    if ($kind === 'pairs' && $eval === 'pairs') {
        $m = ba_str_map(isset($a['map']) ? $a['map'] : null);
        return $m ? array('pairs', array('map' => $m), null) : array('blank', array(), null);
    }
    if ($kind === 'order' && $eval === 'order') {
        $s = isset($a['seq']) ? $a['seq'] : null;
        if (!is_array($s) || count($s) > 40) {
            ba_bad_answer();
        }
        $out = array();
        foreach ($s as $x) {
            if (!is_string($x) || !preg_match('/^[A-Za-z0-9._-]{1,16}$/', $x) || in_array(strtoupper($x), $out, true)) {
                ba_bad_answer();
            }
            $out[] = strtoupper($x);
        }
        return $out ? array('order', array('seq' => $out), null) : array('blank', array(), null);
    }
    if ($kind === 'numeric' && $eval === 'numeric') {
        $t = isset($a['text']) ? $a['text'] : null;
        if (!is_string($t)) {
            ba_bad_answer();
        }
        if (!preg_match('//u', $t)) {
            ba_fail('resposta_invalida', 'O texto tem caracteres inválidos.', 400);
        }
        if (ba_strlen($t) > 64) {
            ba_fail('texto_demasiado_longo', 'A resposta numérica excede o limite de 64 caracteres.', 400);
        }
        // não é texto escrito: fica em ba_answers.data (sem a retenção de 90 dias do texto livre)
        return trim($t) === '' ? array('blank', array(), null) : array('numeric', array('text' => $t), null);
    }
    if ($kind === 'paper' && $eval === 'self') {
        return array('paper', array(), null);
    }
    if ($kind === 'text' && $eval === 'self') {
        $t = isset($a['text']) ? $a['text'] : null;
        if (!is_string($t)) {
            ba_bad_answer();
        }
        if (!preg_match('//u', $t)) {
            ba_fail('resposta_invalida', 'O texto tem caracteres inválidos.', 400);
        }
        if (ba_strlen($t) > (int)$cfg['max_text_chars']) {
            ba_fail('texto_demasiado_longo', 'O texto excede o limite de ' . (int)$cfg['max_text_chars'] . ' caracteres.', 400);
        }
        return $t === '' ? array('blank', array(), null) : array('text', array(), $t);
    }
    ba_bad_answer();
}

function ba_act_save($ctx)
{
    $in = $ctx['in'];
    $now = $ctx['now'];
    $cfg = ba_config();
    $att = ba_load_attempt(isset($in['attempt']) ? $in['attempt'] : null, $ctx['owner']);
    $pos = ba_in_int($in, 'pos', 1, 100000);
    $seq = ba_in_int($in, 'seq', 1, 2000000000);
    ba_time_guard($att, $now, true);
    ba_assert_open($att, $now);
    $item = ba_row('SELECT * FROM ba_attempt_items WHERE attempt_id = ? AND pos = ?', array($att['id'], $pos));
    if (!$item) {
        ba_fail('posicao_invalida', 'Posição inexistente na tentativa.', 404);
    }
    $hasAnswer = array_key_exists('answer', $in);
    $norm = $hasAnswer ? ba_normalize_answer($in['answer'], $item, $cfg) : null;
    $flagged = null;
    if (array_key_exists('flagged', $in)) {
        if (!is_bool($in['flagged'])) {
            ba_fail('pedido_invalido', 'O campo «flagged» é inválido.', 400);
        }
        $flagged = $in['flagged'] ? 1 : 0;
    }
    if (!$hasAnswer && $flagged === null) {
        ba_fail('pedido_invalido', 'Nada para gravar.', 400);
    }

    $db = ba_db();
    ba_begin($db);
    try {
        // Bloqueia a linha da tentativa e confirma que continua aberta (serializa com a entrega).
        $st = ba_exec("UPDATE ba_attempts SET last_activity = ?, last_seq = CASE WHEN last_seq < ? THEN ? ELSE last_seq END
                       WHERE id = ? AND status = 'in_progress' AND last_activity > ?",
            array($now, $seq, $seq, $att['id'], $now - ba_retention_seconds()));
        if ($st->rowCount() < 1) {
            $db->rollBack();
            $fresh = ba_row('SELECT * FROM ba_attempts WHERE id = ?', array($att['id']));
            ba_assert_open($fresh, $now);
            ba_fail('conflito', 'Não foi possível gravar. Tenta de novo.', 409);
        }
        $cur = ba_row('SELECT seq FROM ba_answers WHERE attempt_id = ? AND pos = ?', array($att['id'], $pos));
        $accepted = $seq;
        $ignored = false;
        if ($cur && (int)$cur['seq'] >= $seq) {
            $ignored = true;
            $accepted = (int)$cur['seq'];
        } else {
            if ($cur) {
                $set = array('seq = ?', 'updated_at = ?');
                $par = array($seq, $now);
                if ($norm) {
                    $set[] = 'kind = ?';
                    $par[] = $norm[0];
                    $set[] = 'data = ?';
                    $par[] = ba_json_encode((object)$norm[1]);
                }
                if ($flagged !== null) {
                    $set[] = 'flagged = ?';
                    $par[] = $flagged;
                }
                $par[] = $att['id'];
                $par[] = $pos;
                ba_exec('UPDATE ba_answers SET ' . implode(', ', $set) . ' WHERE attempt_id = ? AND pos = ?', $par);
            } else {
                ba_exec('INSERT INTO ba_answers (attempt_id, pos, kind, data, flagged, seq, updated_at) VALUES (?,?,?,?,?,?,?)',
                    array($att['id'], $pos, $norm ? $norm[0] : 'blank', ba_json_encode((object)($norm ? $norm[1] : array())),
                        $flagged === null ? 0 : $flagged, $seq, $now));
            }
            if ($norm) {
                if ($norm[0] === 'text') {
                    $u = ba_exec('UPDATE ba_answer_text SET body = ?, updated_at = ? WHERE attempt_id = ? AND pos = ?', array($norm[2], $now, $att['id'], $pos));
                    if ($u->rowCount() < 1) {
                        ba_exec('INSERT INTO ba_answer_text (attempt_id, pos, body, updated_at) VALUES (?,?,?,?)', array($att['id'], $pos, $norm[2], $now));
                    }
                } else {
                    ba_exec('DELETE FROM ba_answer_text WHERE attempt_id = ? AND pos = ?', array($att['id'], $pos));
                }
            }
        }
        $db->commit();
    } catch (Exception $e) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $e;
    }
    return array('pos' => $pos, 'seq' => $accepted, 'ignored' => $ignored, 'savedAt' => $now);
}

// --- leitura de respostas -----------------------------------------------------------

/** Respostas gravadas por posição (texto só se não tiver expirado). */
function ba_answers_by_pos($att, $now)
{
    $expired = ba_text_expired($att, $now);
    $texts = array();
    if (!$expired) {
        foreach (ba_rows('SELECT pos, body FROM ba_answer_text WHERE attempt_id = ?', array($att['id'])) as $t) {
            $texts[(int)$t['pos']] = $t['body'];
        }
    }
    $out = array();
    foreach (ba_rows('SELECT * FROM ba_answers WHERE attempt_id = ? ORDER BY pos', array($att['id'])) as $r) {
        $d = json_decode($r['data'], true);
        $a = array('kind' => $r['kind']);
        if (is_array($d)) {
            foreach ($d as $k => $v) {
                $a[$k] = $v;
            }
        }
        $entry = array('pos' => (int)$r['pos'], 'answer' => $a, 'flagged' => (int)$r['flagged'] === 1,
            'seq' => (int)$r['seq'], 'updatedAt' => (int)$r['updated_at']);
        if ($r['kind'] === 'text') {
            if (isset($texts[(int)$r['pos']])) {
                $entry['answer']['text'] = $texts[(int)$r['pos']];
            } else {
                $entry['textExpired'] = true;
                $entry['message'] = BA_MSG_TEXT_EXPIRED;
            }
        }
        $out[(int)$r['pos']] = $entry;
    }
    return $out;
}

function ba_act_state($ctx)
{
    $att = ba_load_attempt(isset($ctx['in']['attempt']) ? $ctx['in']['attempt'] : null, $ctx['owner']);
    $now = $ctx['now'];
    $att = ba_time_guard($att, $now, false);
    $status = ba_effective_status($att, $now);
    $out = array(
        'attempt' => $att['id'],
        'status' => $status,
        'subject' => ba_subject_current($att['subject']),
        'mode' => $att['mode'],
        'createdAt' => (int)$att['created_at'],
        'lastSeq' => (int)$att['last_seq'],
        'lastActivity' => (int)$att['last_activity'], // última atividade conhecida no servidor (a interface limita os rascunhos locais com ela)
        'items' => ba_attempt_public_items($att['id']),
        'answers' => array_values(ba_answers_by_pos($att, $now)),
    );
    if ($status === 'delivered') {
        $out['deliveredAt'] = (int)$att['delivered_at'];
    }
    $out = array_merge($out, ba_attempt_extras($att, $now));
    if ($status !== 'expired' && ba_text_expires_at($att) > $now) {
        $out['textExpiresAt'] = ba_text_expires_at($att);
    }
    return $out;
}

// --- entrega --------------------------------------------------------------------------

function ba_build_result($att, $items)
{
    $counts = array('correct' => 0, 'wrong' => 0, 'blank' => 0, 'pending' => 0, 'paper' => 0);
    $voided = 0; // «void» (anulada por retificação): sai do numerador e do denominador; só aparece em counts se existir
    $auto = 0.0;
    $autoMax = 0.0;
    $pendMax = 0.0;
    $blankMax = 0.0;
    $list = array();
    foreach ($items as $it) {
        $v = $it['verdict'];
        $p = (float)$it['points'];
        if ($v === 'void') {
            $voided++;
            $e = array('pos' => (int)$it['pos'], 'verdict' => $v);
            if ($it['detail'] !== null && $it['detail'] !== '') {
                $e['detail'] = $it['detail'];
            }
            $list[] = $e;
            continue;
        }
        $counts[$v]++;
        if ($it['eval'] === 'self') {
            if ($v === 'pending' || $v === 'paper') {
                $pendMax += $p;
            } else {
                $blankMax += $p;
            }
        } else {
            $autoMax += $p;
            if ($v === 'correct') {
                $auto += $p;
            }
        }
        $e = array('pos' => (int)$it['pos'], 'verdict' => $v);
        if ($it['detail'] !== null && $it['detail'] !== '') {
            $e['detail'] = $it['detail'];
        }
        $list[] = $e;
    }
    $complete = ($counts['pending'] + $counts['paper']) === 0;
    if ($voided > 0) {
        $counts['void'] = $voided;
    }
    return array(
        'attempt' => $att['id'],
        'status' => 'delivered',
        'deliveredAt' => (int)$att['delivered_at'],
        'duration' => (int)$att['duration'],
        'catalogVersion' => $att['catalog_version'],
        'counts' => $counts,
        'points' => array(
            'auto_scored' => ba_num($auto),
            'auto_max' => ba_num($autoMax),
            'pending_max' => ba_num($pendMax),
            'unanswered_max' => ba_num($blankMax),
        ),
        // Sem nota final enquanto houver respostas por avaliar (escrita/papel).
        'final' => $complete ? array('score' => ba_num($auto), 'max' => ba_num($autoMax + $blankMax)) : null,
        'items' => $list,
    );
}

/**
 * Tempo da simulação: depois de deadline_at (fim + tolerância) a tentativa é entregue pelo servidor com as últimas
 * respostas guardadas. $forSave => responde 409 tempo_esgotado. Devolve a tentativa (recarregada se foi entregue).
 */
function ba_time_guard($att, $now, $forSave)
{
    if ($att['status'] !== 'in_progress') {
        return $att;
    }
    $r = ba_attempt_rules_row($att['id']);
    if (!$r || $r['kind'] !== 'simulacao' || $r['deadline_at'] === null || $now <= (int)$r['deadline_at']) {
        return $att;
    }
    ba_deliver_attempt($att, 'auto-' . substr($att['id'], 0, 16), (int)$r['deadline_at'], true);
    if ($forSave) {
        ba_fail('tempo_esgotado', 'O tempo da simulação terminou. A prova foi entregue automaticamente com as respostas guardadas.', 409,
            array('delivered' => true, 'attempt' => $att['id']));
    }
    return ba_row('SELECT * FROM ba_attempts WHERE id = ?', array($att['id']));
}

function ba_act_deliver($ctx)
{
    $in = $ctx['in'];
    $now = $ctx['now'];
    $att = ba_load_attempt(isset($in['attempt']) ? $in['attempt'] : null, $ctx['owner']);
    $key = ba_in_token($in, 'deliverKey');
    if ($att['status'] === 'delivered') {
        return ba_deliver_ownership(json_decode($att['result_json'], true), $att['id'], $key); // idempotente: mesmo resultado, sem recalcular
    }
    $att = ba_time_guard($att, $now, false);
    if ($att['status'] === 'delivered') {
        return ba_deliver_ownership(json_decode($att['result_json'], true), $att['id'], $key); // entregue automaticamente ao fim do tempo
    }
    ba_assert_open($att, $now);
    // entrega automática pedida pelo cliente no fim do tempo: só conta como automática se o relógio do servidor já passou ends_at
    $auto = false;
    if (isset($in['auto']) && $in['auto'] === true) {
        $r = ba_attempt_rules_row($att['id']);
        $auto = $r && $r['kind'] === 'simulacao' && $r['ends_at'] !== null && $now >= (int)$r['ends_at'];
    }
    return ba_deliver_ownership(ba_deliver_attempt($att, $key, $now, $auto), $att['id'], $key);
}

/**
 * Acrescenta ownDelivery: false quando a tentativa foi entregue com outra deliverKey (outro separador) ou pelo servidor no fim
 * do tempo. Uma entrega com esta chave (ou a sua repetição) fica com a resposta de sempre, sem o campo. Nunca devolve a chave.
 * O cliente usa-o para não confundir a entrega de outro separador com a sua quando tinha alterações por enviar.
 */
function ba_deliver_ownership($result, $attemptId, $key)
{
    if (!is_array($result)) {
        return $result;
    }
    $r = ba_row('SELECT deliver_key FROM ba_attempts WHERE id = ?', array($attemptId));
    $dk = $r ? $r['deliver_key'] : null;
    if (!($dk !== null && $dk !== '' && hash_equals((string)$dk, (string)$key))) {
        $result['ownDelivery'] = false;
        if (strpos((string)$dk, 'auto-') === 0) {
            $result['deliveredBy'] = 'tempo'; // entregue pelo servidor no fim do tempo (ba_time_guard), não por outro separador
        }
    }
    return $result;
}

/** Entrega (normal ou automática) à hora $at. Idempotente sob concorrência. */
function ba_deliver_attempt($att, $key, $at, $auto)
{
    $db = ba_db();
    $rules = ba_attempt_rules_row($att['id']);
    $sim = ($rules && $rules['kind'] === 'simulacao');
    ba_begin($db);
    try {
        $st = ba_exec("UPDATE ba_attempts SET status = 'delivered', delivered_at = ?, deliver_key = ?, last_activity = ?, duration = ?,
                       deliver_catalog_version = ? WHERE id = ? AND status = 'in_progress' AND last_activity > ?",
            array($at, $key, $at, max(0, $at - (int)$att['created_at']), ba_catalog_version(), $att['id'], $at - ba_retention_seconds()));
        if ($st->rowCount() < 1) {
            $db->rollBack();
            $fresh = ba_row('SELECT * FROM ba_attempts WHERE id = ?', array($att['id']));
            if ($fresh['status'] === 'delivered') {
                return json_decode($fresh['result_json'], true);
            }
            ba_assert_open($fresh, $at);
            ba_fail('conflito', 'Não foi possível entregar. Tenta de novo.', 409);
        }
        $answers = ba_answers_by_pos(array_merge($att, array('status' => 'in_progress', 'last_activity' => $at)), $at);
        $items = ba_rows('SELECT * FROM ba_attempt_items WHERE attempt_id = ? ORDER BY pos', array($att['id']));
        foreach ($items as $i => $it) {
            $full = ba_catalog_item_full($it['file'], $it['item_id'], $it['v']);
            $ans = isset($answers[(int)$it['pos']]) ? $answers[(int)$it['pos']]['answer'] : null;
            $g = ba_grade_item($full, $ans);
            $items[$i]['verdict'] = $g[0];
            $items[$i]['detail'] = $g[1];
            ba_exec('UPDATE ba_attempt_items SET verdict = ?, detail = ?, graded_rev = ? WHERE attempt_id = ? AND pos = ?',
                array($g[0], $g[1], isset($full['rev']) ? (string)$full['rev'] : $it['rev'], $att['id'], $it['pos']));
            // versão da correção (C14): serve às retificações e às estatísticas por versão; nunca vai ao navegador
            $kv = ba_item_key_version($full);
            $items[$i]['key_version'] = $kv;
            ba_exec('INSERT INTO ba_item_keys (attempt_id, pos, key_version, graded_at) VALUES (?,?,?,?)', array($att['id'], $it['pos'], $kv, $at));
        }
        $delivered = array_merge($att, array('status' => 'delivered', 'delivered_at' => $at,
            'duration' => max(0, $at - (int)$att['created_at'])));
        $result = ba_build_result($delivered, $items);
        if ($sim) {
            $result = ba_simulation_apply_result($result, $rules, $items, array(), $auto);
            ba_exec('UPDATE ba_attempt_rules SET auto_delivered = ? WHERE attempt_id = ?', array($auto ? 1 : 0, $att['id']));
        }
        ba_exec('UPDATE ba_attempts SET result_json = ? WHERE id = ?', array(ba_json_encode($result), $att['id']));
        $db->commit();
    } catch (Exception $e) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $e;
    }
    // Estatísticas coletivas (C11): a falha nunca impede a entrega.
    if (function_exists('ba_stats_record_delivery')) {
        try {
            ba_retry_conflict(function () use ($delivered, $items) {
                return ba_stats_record_delivery($delivered, $items);
            });
        } catch (Throwable $e) {
            error_log('[bomaluno] falha nas estatísticas: ' . get_class($e));
        }
    }
    return json_decode(ba_json_encode($result), true);
}
// --- revisão e autoavaliação -----------------------------------------------------------

function ba_act_review($ctx)
{
    $att = ba_load_attempt(isset($ctx['in']['attempt']) ? $ctx['in']['attempt'] : null, $ctx['owner']);
    $now = $ctx['now'];
    $att = ba_time_guard($att, $now, false);
    if ($att['status'] !== 'delivered') {
        ba_fail('nao_entregue', 'A revisão só fica disponível depois de entregares.', 409);
    }
    $answers = ba_answers_by_pos($att, $now);
    $slots = function_exists('ba_simulation_slot_map') ? ba_simulation_slot_map($att['id']) : array();
    $rowsIt = ba_rows('SELECT * FROM ba_attempt_items WHERE attempt_id = ? ORDER BY pos', array($att['id']));
    $fam = array();
    foreach ($rowsIt as $r0) {
        $fam[$r0['item_id']] = true;
    }
    $diff = function_exists('ba_difficulty_of') ? ba_difficulty_of(array_keys($fam)) : array();
    $retif = function_exists('ba_retification_detail') ? ba_retification_detail($att) : null;
    $self = array();
    foreach (ba_rows('SELECT * FROM ba_selfassess WHERE attempt_id = ?', array($att['id'])) as $s) {
        $self[(int)$s['pos']] = array('score' => $s['score'] === null ? null : ba_num($s['score']), 'cant' => (int)$s['cant'] === 1,
            'updatedAt' => (int)$s['updated_at']);
    }
    $items = array();
    $selfSum = 0.0;
    foreach ($rowsIt as $it) {
        $full = ba_catalog_item_full($it['file'], $it['item_id'], $it['v']);
        $paper = ba_catalog_paper($it['file']);
        $e = ba_public_item($full, $it['pos'], isset($paper['paper']) ? $paper['paper'] : array());
        $pos = (int)$it['pos'];
        $e['points'] = ba_num($it['points']);
        if (isset($slots[$pos])) {
            $e['slot'] = $slots[$pos];
        }
        if (isset($diff[$it['item_id']])) {
            $d = $diff[$it['item_id']];
            $e['difficulty'] = array('level' => $d['level'], 'participants' => (int)$d['participants'], 'rate' => $d['rate'],
                'text' => ba_num(round(100 * (float)$d['rate'])) . ' % acertaram à primeira (' . (int)$d['participants'] . ' alunos)');
        }
        $e['verdict'] = $it['verdict'];
        $e['detail'] = $it['detail'];
        $e['key'] = isset($full['key']) ? $full['key'] : null;
        $e['solutionHtml'] = isset($full['solutionHtml']) ? $full['solutionHtml'] : '';
        $e['criterionHtml'] = isset($full['criterionHtml']) ? $full['criterionHtml'] : '';
        $e['source'] = isset($full['source']) ? $full['source'] : null;
        $e['revChanged'] = isset($full['rev']) && (string)$full['rev'] !== (string)$it['graded_rev'];
        if ($retif && isset($retif['byPos'][$pos])) {
            $e['retified'] = $retif['byPos'][$pos]; // {at, from, to}
        }
        $a = isset($answers[$pos]) ? $answers[$pos] : array('answer' => array('kind' => 'blank'), 'flagged' => false);
        $e['answer'] = $a['answer'];
        $e['flagged'] = $a['flagged'];
        if (!empty($a['textExpired'])) {
            $e['textExpired'] = true;
            $e['message'] = $a['message'];
        }
        $e['selfassess'] = isset($self[$pos]) ? $self[$pos] : null;
        if (isset($self[$pos]) && $self[$pos]['score'] !== null) {
            $selfSum += (float)$self[$pos]['score'];
        }
        $items[] = $e;
    }
    $out = array_merge(array(
        'attempt' => $att['id'],
        'result' => json_decode($att['result_json'], true),
        'items' => $items,
        // estimativa da autoavaliação, sempre separada da pontuação automática
        'selfEstimate' => ba_num($selfSum),
    ), ba_attempt_extras($att, $now));
    if ($retif) {
        $out['retification'] = $retif['retification']; // {at, items:[{pos,from,to}], before, after} (C15)
    }
    return $out;
}

function ba_act_selfassess($ctx)
{
    $in = $ctx['in'];
    $now = $ctx['now'];
    $att = ba_load_attempt(isset($in['attempt']) ? $in['attempt'] : null, $ctx['owner']);
    $pos = ba_in_int($in, 'pos', 1, 100000);
    if ($att['status'] !== 'delivered') {
        ba_fail('nao_entregue', 'A autoavaliação só fica disponível depois de entregares.', 409);
    }
    $item = ba_row('SELECT * FROM ba_attempt_items WHERE attempt_id = ? AND pos = ?', array($att['id'], $pos));
    if (!$item) {
        ba_fail('posicao_invalida', 'Posição inexistente na tentativa.', 404);
    }
    if ($item['eval'] !== 'self') {
        ba_fail('nao_autoavaliavel', 'Esta pergunta é corrigida automaticamente.', 422);
    }
    $cant = isset($in['cant']) ? $in['cant'] : false;
    if (!is_bool($cant)) {
        ba_fail('pedido_invalido', 'O campo «cant» é inválido.', 400);
    }
    $score = isset($in['score']) ? $in['score'] : null;
    if ($cant) {
        $score = null;
    } elseif ($score !== null) {
        if (!(is_int($score) || is_float($score)) || $score < 0 || $score > (float)$item['points']) {
            ba_fail('pontuacao_invalida', 'A pontuação está fora do intervalo da pergunta.', 400);
        }
    }
    $sc = $score === null ? null : (float)$score;
    $c = $cant ? 1 : 0;
    $u = ba_exec('UPDATE ba_selfassess SET score = ?, cant = ?, updated_at = ? WHERE attempt_id = ? AND pos = ?', array($sc, $c, $now, $att['id'], $pos));
    if ($u->rowCount() < 1) {
        try {
            ba_exec('INSERT INTO ba_selfassess (attempt_id, pos, score, cant, updated_at) VALUES (?,?,?,?,?)', array($att['id'], $pos, $sc, $c, $now));
        } catch (PDOException $e) {
            ba_exec('UPDATE ba_selfassess SET score = ?, cant = ?, updated_at = ? WHERE attempt_id = ? AND pos = ?', array($sc, $c, $now, $att['id'], $pos));
        }
    }
    // Não toca em ba_answers/ba_answer_text nem no veredicto: a resposta entregue e o estado «por avaliar» mantêm-se.
    $out = array('pos' => $pos, 'score' => $sc === null ? null : ba_num($sc), 'cant' => $cant, 'assessed' => $sc !== null);
    // Simulação: a autoavaliação fecha as posições pendentes e recalcula a nota.
    $rr = ba_attempt_rules_row($att['id']);
    if ($rr && $rr['kind'] === 'simulacao' && function_exists('ba_simulation_recompute')) {
        $res = ba_simulation_recompute($att, $rr);
        if ($res !== null) {
            $out['simulation'] = $res['simulation'];
            $out['final'] = $res['final'];
        }
    }
    return $out;
}

function ba_act_history($ctx)
{
    $now = $ctx['now'];
    foreach (ba_rows("SELECT a.* FROM ba_attempts a JOIN ba_attempt_rules r ON r.attempt_id = a.id
                      WHERE a.owner_id = ? AND a.status = 'in_progress' AND r.kind = 'simulacao' AND r.deadline_at < ?", array($ctx['owner']['id'], $now)) as $late) {
        ba_time_guard($late, $now, false); // entrega automática das simulações cujo tempo terminou
    }
    $rows = ba_rows('SELECT * FROM ba_attempts WHERE owner_id = ? ORDER BY created_at DESC, id DESC', array($ctx['owner']['id']));
    $rows = array_slice($rows, 0, 100);
    $retif = array();
    if (function_exists('ba_retification_summaries')) {
        $ids = array();
        foreach ($rows as $a) {
            if ($a['status'] === 'delivered') {
                $ids[] = $a['id'];
            }
        }
        $retif = ba_retification_summaries($ids);
    }
    $out = array();
    foreach ($rows as $a) {
        $status = ba_effective_status($a, $now);
        $e = array(
            'attempt' => $a['id'], 'subject' => ba_subject_current($a['subject']), 'mode' => $a['mode'], 'status' => $status,
            'createdAt' => (int)$a['created_at'], 'items' => (int)$a['item_count'],
        );
        if ($a['status'] === 'delivered') {
            $res = json_decode($a['result_json'], true);
            $e['deliveredAt'] = (int)$a['delivered_at'];
            $e['counts'] = $res['counts'];
            $e['points'] = $res['points'];
            $e['final'] = $res['final'];
            if (isset($retif[$a['id']])) {
                $e['retified'] = $retif[$a['id']]; // {at, changes}: a correção de perguntas desta tentativa foi retificada (C15)
            }
        }
        $e = array_merge($e, ba_attempt_extras($a, $now));
        $hasText = (int)ba_val("SELECT COUNT(*) FROM ba_answers WHERE attempt_id = ? AND kind = 'text'", array($a['id']));
        if ($hasText > 0) {
            if (ba_text_expired($a, $now)) {
                $e['textExpired'] = true;
                $e['message'] = BA_MSG_TEXT_EXPIRED;
            } else {
                $e['textExpiresAt'] = ba_text_expires_at($a);
            }
        }
        $out[] = $e;
    }
    return array('attempts' => $out);
}
