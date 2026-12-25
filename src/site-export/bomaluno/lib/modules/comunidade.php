<?php
/**
 * Bom Aluno · comunidade, agregados e aquisição (cartão M5, lado público). PHP 7.4 a 8.3.
 *
 * Ações: report (POST), stats (GET), signup (GET), event (POST). Nenhuma exige conta.
 *
 * Regras
 *  - Um relato nunca altera catálogo, tentativas, notas nem disponibilidade: só insere em ba_reports (e só se não for duplicado).
 *  - ba_reports_export() e lib/export-relatos.php produzem o formato FIXO {v:1, exportedAt, source, reports:[...]}.
 *  - Estatísticas: a PRIMEIRA resposta de cada aluno a cada FAMÍLIA de perguntas (família = id do item, todas as versões),
 *    só de itens de correção automática (nunca autoavaliação), gravada na entrega em ba_item_first/ba_item_stats
 *    (ba_stats_record_delivery) e só visível com >= max(community_min, stats_min_participants) participantes (omissão 50).
 *    Abaixo disso o item não aparece. Sem ranking (ordem fixa por id). Fórmula de suavização em ba_com_smooth().
 *    Dificuldade (4 níveis) em ba_difficulty_of / ba_difficulty_summary.
 *  - Aquisição: href só com parâmetros fixos da config + disciplina + origem. «Clique» não é «inscrição concluída».
 *
 * Chaves de configuração novas: metrics_enabled (false), community_min (50), community_prior (10), stats_min_participants (50),
 * difficulty_thresholds {facil 0.75, intermedia 0.50, dificil 0.25}, signup {enabled, url,
 * label, params, subject_param, origin_param}, report_limits {owner, ip} (cada um [máximo, janela em segundos]).
 */

function ba_com_defaults()
{
    return array(
        'metrics_enabled' => false,
        'community_min' => 50,
        'community_prior' => 10,
        'stats_min_participants' => 50,
        'difficulty_thresholds' => array('facil' => 0.75, 'intermedia' => 0.50, 'dificil' => 0.25),
        'difficulty_smoothing' => 10,
        'difficulty_suspect' => array('low' => 0.05, 'high' => 0.98),
        'stats_qualify' => array('visitor_distinct_days' => 2, 'min_seconds_per_item' => 3),
        'signup' => array('enabled' => false, 'url' => '', 'label' => 'Conhecer as explicações', 'params' => array(),
            'subject_param' => 'subject', 'origin_param' => 'origem'),
        // publicidade discreta preparada: só nestes espaços, nunca na sessão nem na revisão; o operador define o gancho
        // window.BA_AD_RENDER(el, slot) na página. Desligada por omissão.
        'ads' => array('enabled' => false, 'slots' => array()),
        'report_limits' => array('owner' => array(20, 3600), 'ip' => array(120, 3600)),
    );
}

function ba_com_cfg($k)
{
    $d = ba_com_defaults();
    $c = ba_config();
    if (isset($c[$k]) && is_array($d[$k]) && is_array($c[$k])) {
        return array_merge($d[$k], $c[$k]);
    }
    return isset($c[$k]) ? $c[$k] : $d[$k];
}

ba_register_routes(array(
    'report' => array('methods' => array('POST'), 'owner' => false, 'fn' => 'ba_act_com_report'),
    'stats' => array('methods' => array('GET'), 'owner' => false, 'fn' => 'ba_act_com_stats'),
    'signup' => array('methods' => array('GET'), 'owner' => false, 'fn' => 'ba_act_com_signup'),
    'event' => array('methods' => array('POST'), 'owner' => false, 'fn' => 'ba_act_com_event'),
));

const BA_COM_CATEGORIES = 'enunciado_incompleto|figura_em_falta|formatacao|tema|chave|criterios|outro';

// --- utilitários -------------------------------------------------------------------------------

/** HMAC com sal do servidor (guardado em ba_meta). Serve só para deduplicar; não é reversível sem o sal. */
function ba_com_hmac($s)
{
    $salt = ba_meta_get('com_salt');
    if ($salt === null) {
        $salt = bin2hex(random_bytes(16));
        try {
            ba_exec('INSERT INTO ba_meta (k, v) VALUES (?, ?)', array('com_salt', $salt));
        } catch (PDOException $e) {
            $salt = ba_meta_get('com_salt');
        }
    }
    return hash_hmac('sha256', $s, $salt);
}

/** Dono «anónimo» do pedido: conta, visitante válido ou, na falta, o IP. Nunca altera nada. */
function ba_com_owner_key($ctx)
{
    if (function_exists('ba_acc_session_user')) {
        $u = ba_acc_session_user($ctx);
        if ($u) {
            return ba_com_hmac('u:' . $u['id']);
        }
    }
    if (!empty($ctx['token'])) {
        $o = ba_owner_by_token($ctx['token']);
        if ($o) {
            return ba_com_hmac('v:' . $o['id']);
        }
    }
    return ba_com_hmac('ip:' . $ctx['ip']);
}

function ba_com_iso($ts)
{
    return gmdate('Y-m-d\TH:i:s\Z', (int)$ts);
}

/** Procura (id, v) no catálogo; $hint = disciplina provável. Devolve array(subjectId, ItemIndex) ou null. */
function ba_com_find_item($id, $v, $hint)
{
    $root = ba_catalog_root();
    foreach ($root['subjects'] as $s) {
        if ($hint !== null && $s['id'] !== $hint) {
            continue;
        }
        $idx = ba_catalog_subject_index($s['id']);
        $k = $id . '@' . $v;
        if (isset($idx['byKey'][$k])) {
            return array($s['id'], $idx['byKey'][$k]);
        }
    }
    return null;
}

/** Remove emails e números de telefone do comentário. */
function ba_com_redact($t)
{
    $t = preg_replace('/[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/u', '[email removido]', $t);
    $t = preg_replace_callback('/(?<![\w])\+?\d[\d \t().\-]{7,}\d(?![\w])/u', function ($m) {
        return strlen(preg_replace('/\D/', '', $m[0])) >= 9 ? '[contacto removido]' : $m[0];
    }, $t);
    $t = preg_replace('/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u', '', $t);
    return trim($t);
}

function ba_com_page($v)
{
    if ($v === null || $v === '') {
        return null;
    }
    if (!is_string($v) || strlen($v) > 600) {
        ba_fail('pedido_invalido', 'O campo «page» é inválido.', 400);
    }
    $frag = '';
    if (strpos($v, '#') !== false) {
        $parts = explode('#', $v, 2);
        $v = $parts[0];
        if (preg_match('/^[A-Za-z0-9_-]{1,40}$/', $parts[1])) {
            $frag = '#' . $parts[1];
        }
    }
    $path = parse_url($v, PHP_URL_PATH);
    if (!is_string($path)) {
        $path = '';
    }
    $path = preg_replace('/[^A-Za-z0-9._~\/%-]/', '', $path);
    $path = substr($path, 0, 150);
    return $path === '' ? null : $path . $frag;
}

// --- report ----------------------------------------------------------------------------------------

function ba_act_com_report($ctx)
{
    $in = $ctx['in'];
    $now = $ctx['now'];
    $itemId = ba_in_token($in, 'itemId', 32);
    $v = ba_in_int($in, 'v', 1, 100000);
    $cat = isset($in['category']) ? $in['category'] : null;
    if (!is_string($cat) || !in_array($cat, explode('|', BA_COM_CATEGORIES), true)) {
        ba_fail('categoria_invalida', 'A categoria do relato é inválida.', 400);
    }
    $comment = null;
    if (isset($in['comment']) && $in['comment'] !== '') {
        if (!is_string($in['comment']) || !preg_match('//u', $in['comment'])) {
            ba_fail('comentario_invalido', 'O comentário é inválido.', 400);
        }
        if (ba_strlen($in['comment']) > 1000) {
            ba_fail('comentario_demasiado_longo', 'O comentário excede 1000 caracteres.', 400);
        }
        $comment = ba_com_redact($in['comment']);
        if ($comment === '') {
            $comment = null;
        }
    }
    $page = ba_com_page(isset($in['page']) ? $in['page'] : null);
    $hint = null;
    if (isset($in['subject'])) {
        $hint = ba_in_subject($in);
    }
    $found = ba_com_find_item($itemId, $v, $hint);
    if (!$found) {
        ba_fail('item_inexistente', 'Não encontrámos essa pergunta.', 404);
    }
    $ok = array('received' => true, 'message' => 'Obrigado pelo aviso. Vamos analisá-lo, mas não podemos garantir que a pergunta seja alterada.');

    $key = ba_com_owner_key($ctx);
    // Duplicado do mesmo dono, item e categoria nas últimas 24 h conta uma vez (não gasta ritmo).
    $dup = ba_val('SELECT COUNT(*) FROM ba_reports WHERE owner_key = ? AND item_id = ? AND category = ? AND created_at > ?',
        array($key, $itemId, $cat, $now - 86400));
    if ((int)$dup > 0) {
        return $ok;
    }
    $lim = ba_com_cfg('report_limits');
    ba_acc_throttle_safe('report_owner', $key, $now, $lim['owner']);
    ba_acc_throttle_safe('report_ip', $ctx['ip'], $now, $lim['ip']);
    ba_exec('INSERT INTO ba_reports (id, item_id, v, rev, catalog_version, subject, category, comment, page, owner_key, created_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        array(ba_new_id(), $itemId, $v, (string)$found[1]['rev'], ba_catalog_version(), $found[0], $cat, $comment, $page, $key, $now));
    return $ok;
}

function ba_acc_throttle_safe($bucket, $key, $now, $limit)
{
    ba_acc_throttle($bucket, $key, $now, $limit);
}

/** Formato FIXO para o ExamCrew: {v:1, exportedAt, source, reports:[{id,itemId,v,rev,category,comment,page,createdAt}]}. */
function ba_reports_export($since = 0)
{
    $now = ba_now();
    $out = array();
    foreach (ba_rows('SELECT * FROM ba_reports WHERE created_at >= ? ORDER BY created_at, id', array((int)$since)) as $r) {
        $out[] = array('id' => $r['id'], 'itemId' => $r['item_id'], 'v' => (int)$r['v'], 'rev' => $r['rev'],
            'category' => $r['category'], 'comment' => $r['comment'], 'page' => $r['page'], 'createdAt' => ba_com_iso($r['created_at']));
    }
    return array('v' => 1, 'exportedAt' => ba_com_iso($now), 'source' => 'bomaluno-php', 'reports' => $out);
}

// --- dificuldade e estatísticas por família (C11, C15) ---------------------------------------------------------------
//
// Uma «resposta» conta para a dificuldade de uma família na versão da correção com que foi corrigida (ba_first_answers,
// key_version = kh do catálogo, C14). Só conta (qualified = 1) se o dono for uma conta com identidade verificada ou um
// visitante com entregas em pelo menos `stats_qualify.visitor_distinct_days` dias distintos (Europe/Lisbon), e se a
// tentativa tiver pelo menos `stats_qualify.min_seconds_per_item` segundos por pergunta corrigida automaticamente (senão
// reason = 'rapida', para sempre). ba_family_stats agrega as respostas qualificadas por (família, versão).

/** Mínimo de participantes para classificar/mostrar uma família. */
function ba_stats_min()
{
    $c = ba_config();
    $m = isset($c['stats_min_participants']) ? (int)$c['stats_min_participants'] : (int)ba_com_defaults()['stats_min_participants'];
    return max(1, $m);
}

/** Limiares {facil, intermedia, dificil} (taxa suavizada), validados e ordenados; cai nos valores por omissão. */
function ba_difficulty_thresholds()
{
    $d = ba_com_defaults();
    $t = ba_com_cfg('difficulty_thresholds');
    $out = array();
    foreach (array('facil', 'intermedia', 'dificil') as $k) {
        $v = isset($t[$k]) && is_numeric($t[$k]) ? (float)$t[$k] : (float)$d['difficulty_thresholds'][$k];
        $out[$k] = max(0.0, min(1.0, $v));
    }
    if (!($out['facil'] >= $out['intermedia'] && $out['intermedia'] >= $out['dificil'])) {
        return $d['difficulty_thresholds'];
    }
    return $out;
}

function ba_difficulty_level($rate)
{
    $t = ba_difficulty_thresholds();
    $e = 1e-9;
    if ($rate + $e >= $t['facil']) {
        return 'facil';
    }
    if ($rate + $e >= $t['intermedia']) {
        return 'intermedia';
    }
    if ($rate + $e >= $t['dificil']) {
        return 'dificil';
    }
    return 'muito_dificil';
}

function ba_difficulty_levels()
{
    return array('facil', 'intermedia', 'dificil', 'muito_dificil');
}

/** Força da suavização m (omissão 10): taxa = (acertos + m·média da disciplina) / (participantes + m). */
function ba_stats_smoothing()
{
    $m = ba_com_cfg('difficulty_smoothing');
    return is_numeric($m) ? max(0.0, (float)$m) : 10.0;
}

/** array(days, seconds): dias distintos de um visitante e segundos mínimos por pergunta automática. */
function ba_stats_qualify_cfg()
{
    $q = ba_com_cfg('stats_qualify');
    return array(
        'days' => max(1, isset($q['visitor_distinct_days']) && is_numeric($q['visitor_distinct_days']) ? (int)$q['visitor_distinct_days'] : 2),
        'seconds' => max(0.0, isset($q['min_seconds_per_item']) && is_numeric($q['min_seconds_per_item']) ? (float)$q['min_seconds_per_item'] : 3.0),
    );
}

/** array(low, high): taxa bruta a partir da qual (≤ low ou ≥ high) um valor com amostra suficiente é suspeito. */
function ba_stats_suspect_limits()
{
    $s = ba_com_cfg('difficulty_suspect');
    $lo = isset($s['low']) && is_numeric($s['low']) ? (float)$s['low'] : 0.05;
    $hi = isset($s['high']) && is_numeric($s['high']) ? (float)$s['high'] : 0.98;
    return array(max(0.0, min(1.0, $lo)), max(0.0, min(1.0, $hi)));
}

/** Cache por pedido (médias por disciplina); limpa-se a cada escrita. */
function &ba_stats_memo()
{
    static $m = array();
    return $m;
}

function ba_stats_memo_clear()
{
    $m = &ba_stats_memo();
    $m = array();
}

/** Dia civil (AAAA-MM-DD) de um instante em Europe/Lisbon. */
function ba_stats_day($ts)
{
    static $tz = null;
    if ($tz === null) {
        $tz = new DateTimeZone('Europe/Lisbon');
    }
    $d = new DateTime('@' . (int)$ts);
    $d->setTimezone($tz);
    return $d->format('Y-m-d');
}

// --- catálogo: versões atuais por família -----------------------------------------------------------------------------

/**
 * Mapa compacto do catálogo de uma disciplina: 'cur' = família => {kh: true} (itens não excluídos) e
 * 'rv' = "id@v" => array(rev, kh). Não deixa o índice completo em memória se não estava lá antes (o regrade e o
 * stats-rebuild percorrem muitas disciplinas).
 */
function ba_stats_catalog_map($subject)
{
    $c = &ba_catalog_cache();
    $ck = 'kvmap:' . $subject;
    if (isset($c[$ck])) {
        return $c[$ck];
    }
    $map = array('cur' => array(), 'rv' => array());
    $hadIdx = isset($c['idx:' . $subject]);
    $file = null;
    try {
        $idx = ba_catalog_subject_index($subject);
        $file = isset($idx['subject']['indexFile']) ? $idx['subject']['indexFile'] : null;
        foreach ($idx['byKey'] as $k => $it) {
            $kv = ba_item_key_version($it);
            $map['rv'][$k] = array(isset($it['rev']) ? (string)$it['rev'] : '', $kv);
            if ((isset($it['eval']) && $it['eval'] === 'excluded') || !empty($it['excl'])) {
                continue;
            }
            $map['cur'][$it['id']][$kv] = true;
        }
        if (!$hadIdx) {
            unset($c['idx:' . $subject]);
            if ($file !== null) {
                unset($c[$file]);
            }
        }
    } catch (BaError $e) {
        // disciplina ou catálogo indisponível: sem versões atuais (nada se classifica)
    }
    $c[$ck] = $map;
    return $map;
}

/** Versão da correção de uma posição: a gravada em ba_item_keys; sem linha, a do catálogo se o rev corrigido ainda é o atual. */
function ba_stats_resolve_kv($subject, $itemId, $v, $keyRow, $gradedRev, $rev)
{
    if ($keyRow !== null && $keyRow !== '') {
        return (string)$keyRow;
    }
    $g = ($gradedRev !== null && $gradedRev !== '') ? (string)$gradedRev : (string)$rev;
    $m = ba_stats_catalog_map($subject);
    $k = $itemId . '@' . $v;
    if (isset($m['rv'][$k]) && $m['rv'][$k][0] === $g) {
        return $m['rv'][$k][1];
    }
    return $g;
}

// --- qualificação dos donos ---------------------------------------------------------------------------------------------

/** Estado de um dono: array(qualified, reason 'conta'|'dias'|'dono', days). $extraAt: entrega ainda fora da base. */
function ba_stats_owner_status($ownerId, $extraAt = null)
{
    $q = ba_stats_qualify_cfg();
    $o = ba_row('SELECT user_id FROM ba_owners WHERE id = ?', array($ownerId));
    if ($o && $o['user_id'] !== null
        && (int)ba_val('SELECT COUNT(*) FROM ba_identities WHERE user_id = ? AND email_verified = 1', array($o['user_id'])) > 0) {
        return array('qualified' => true, 'reason' => 'conta', 'days' => 0);
    }
    $days = array();
    if ($extraAt !== null) {
        $days[ba_stats_day($extraAt)] = true;
    }
    foreach (ba_rows("SELECT delivered_at FROM ba_attempts WHERE owner_id = ? AND status = 'delivered' AND delivered_at IS NOT NULL", array($ownerId)) as $r) {
        $days[ba_stats_day($r['delivered_at'])] = true;
    }
    $n = count($days);
    return array('qualified' => $n >= $q['days'], 'reason' => $n >= $q['days'] ? 'dias' : 'dono', 'days' => $n);
}

function ba_stats_quality_put($ownerId, $st, $now)
{
    $q = $st['qualified'] ? 1 : 0;
    $u = ba_exec('UPDATE ba_owner_quality SET qualified = ?, reason = ?, days = ?, updated_at = ? WHERE owner_id = ?',
        array($q, $st['reason'], (int)$st['days'], $now, $ownerId));
    if ($u->rowCount() < 1) {
        try {
            ba_exec('INSERT INTO ba_owner_quality (owner_id, qualified, reason, days, updated_at) VALUES (?,?,?,?,?)',
                array($ownerId, $q, $st['reason'], (int)$st['days'], $now));
        } catch (PDOException $e) {
            ba_exec('UPDATE ba_owner_quality SET qualified = ?, reason = ?, days = ?, updated_at = ? WHERE owner_id = ?',
                array($q, $st['reason'], (int)$st['days'], $now, $ownerId));
        }
    }
}

function ba_stats_bump($family, $kv, $subject, $participants, $correct, $at)
{
    $u = ba_exec('UPDATE ba_family_stats SET participants = participants + ?, correct = correct + ?, updated_at = ? WHERE family = ? AND key_version = ?',
        array($participants, $correct, $at, $family, $kv));
    if ($u->rowCount() < 1) {
        try {
            ba_exec('INSERT INTO ba_family_stats (family, key_version, subject, participants, correct, updated_at) VALUES (?,?,?,?,?,?)',
                array($family, $kv, $subject, $participants, $correct, $at));
        } catch (PDOException $e) {
            ba_exec('UPDATE ba_family_stats SET participants = participants + ?, correct = correct + ?, updated_at = ? WHERE family = ? AND key_version = ?',
                array($participants, $correct, $at, $family, $kv));
        }
    }
}

// --- primeiras respostas ---------------------------------------------------------------------------------------------

/** Posições de uma tentativa com a versão da correção (ba_item_keys; senão ver ba_stats_resolve_kv). */
function ba_stats_items_of_attempt($attId, $subject)
{
    $out = array();
    foreach (ba_rows('SELECT i.item_id, i.v, i.pos, i.eval, i.verdict, i.rev, i.graded_rev, k.key_version AS kv
                      FROM ba_attempt_items i LEFT JOIN ba_item_keys k ON k.attempt_id = i.attempt_id AND k.pos = i.pos
                      WHERE i.attempt_id = ? ORDER BY i.pos', array($attId)) as $r) {
        $out[] = array('item_id' => $r['item_id'], 'v' => (int)$r['v'], 'pos' => (int)$r['pos'], 'eval' => $r['eval'], 'verdict' => $r['verdict'],
            'key_version' => ba_stats_resolve_kv($subject, $r['item_id'], (int)$r['v'], $r['kv'], $r['graded_rev'], $r['rev']));
    }
    return $out;
}

/** Primeira resposta corrigida automaticamente de cada família numa tentativa: lista de array(family, key_version, correct, pos). */
function ba_stats_candidates($items, $subject)
{
    $out = array();
    $done = array();
    $auto = ba_auto_evals();
    foreach ($items as $i => $it) {
        $fam = isset($it['item_id']) ? $it['item_id'] : (isset($it['itemId']) ? $it['itemId'] : null);
        $verdict = isset($it['verdict']) ? $it['verdict'] : null;
        $eval = isset($it['eval']) ? $it['eval'] : '';
        if (!is_string($fam) || $fam === '' || isset($done[$fam]) || ($verdict !== 'correct' && $verdict !== 'wrong') || !in_array($eval, $auto, true)) {
            continue;
        }
        $done[$fam] = true;
        if (isset($it['key_version']) && $it['key_version'] !== null) {
            $kv = (string)$it['key_version'];
        } elseif (isset($it['v'])) {
            $m = ba_stats_catalog_map($subject); // sem versão gravada: a atual do catálogo para esse item
            $kv = isset($m['rv'][$fam . '@' . (int)$it['v']]) ? $m['rv'][$fam . '@' . (int)$it['v']][1] : '';
        } else {
            $kv = '';
        }
        $out[] = array('family' => $fam, 'key_version' => $kv, 'correct' => $verdict === 'correct' ? 1 : 0, 'pos' => isset($it['pos']) ? (int)$it['pos'] : $i + 1);
    }
    return $out;
}

/** Tentativa rápida demais: duração < min_seconds_per_item × perguntas corrigidas automaticamente. */
function ba_stats_is_rapida($att, $items, $at)
{
    $q = ba_stats_qualify_cfg();
    if ($q['seconds'] <= 0) {
        return false;
    }
    $n = 0;
    $auto = ba_auto_evals();
    foreach ($items as $it) {
        if (isset($it['eval']) && in_array($it['eval'], $auto, true)) {
            $n++;
        }
    }
    if ($n < 1) {
        return false;
    }
    if (isset($att['duration']) && $att['duration'] !== null) {
        $dur = (int)$att['duration'];
    } elseif (isset($att['created_at']) && $att['created_at'] !== null) {
        $dur = max(0, (int)$at - (int)$att['created_at']);
    } else {
        $d = ba_val('SELECT duration FROM ba_attempts WHERE id = ?', array($att['id']));
        if ($d === null) {
            return false;
        }
        $dur = (int)$d;
    }
    return $dur < $q['seconds'] * $n;
}

/**
 * Aplica as respostas de UMA tentativa entregue: a primeira resposta corrigida automaticamente (correct/wrong) de cada dono
 * a cada família fica em ba_first_answers (com a versão da correção); conta para ba_family_stats só se qualificada.
 * Idempotente (chave primária dono+família). Usa a transação em curso (a entrega) ou abre uma. $items: linhas com item_id,
 * verdict, eval (e key_version, v, pos); se for null lê ba_attempt_items. Devolve quantas primeiras respostas novas ficaram.
 */
function ba_stats_record_delivery($att, $items = null)
{
    $owner = isset($att['owner_id']) ? (string)$att['owner_id'] : (isset($att['owner']) ? (string)$att['owner'] : '');
    $subject = isset($att['subject']) ? (string)$att['subject'] : '';
    if ($owner === '' || $subject === '' || !isset($att['id'])) {
        return 0;
    }
    $at = isset($att['delivered_at']) && $att['delivered_at'] !== null ? (int)$att['delivered_at'] : ba_now();
    if (!is_array($items)) {
        $items = ba_stats_items_of_attempt($att['id'], $subject);
    }
    $cands = ba_stats_candidates($items, $subject);
    $rapida = ba_stats_is_rapida($att, $items, $at);
    $db = ba_db();
    $own = !$db->inTransaction();
    if ($own) {
        ba_begin($db);
    }
    $n = 0;
    try {
        $row = ba_row('SELECT qualified FROM ba_owner_quality WHERE owner_id = ?', array($owner));
        $was = $row && (int)$row['qualified'] === 1;
        $qualifiedNow = $was;
        if (!$was) {
            $st = ba_stats_owner_status($owner, $at);
            ba_stats_quality_put($owner, $st, $at);
            $qualifiedNow = $st['qualified'];
        }
        if ($cands) {
            $fams = array();
            foreach ($cands as $c) {
                $fams[] = $c['family'];
            }
            $have = array();
            $ph = implode(',', array_fill(0, count($fams), '?'));
            foreach (ba_rows('SELECT family FROM ba_first_answers WHERE owner_id = ? AND family IN (' . $ph . ')', array_merge(array($owner), $fams)) as $r) {
                $have[$r['family']] = true;
            }
            foreach ($cands as $c) {
                if (isset($have[$c['family']])) {
                    continue; // já tinha primeira resposta (esta entrega ou outra)
                }
                $ok = !$rapida && $qualifiedNow;
                $reason = $rapida ? 'rapida' : ($qualifiedNow ? null : 'dono');
                try {
                    ba_exec('INSERT INTO ba_first_answers (owner_id, family, subject, key_version, correct, attempt_id, pos, at, qualified, reason) VALUES (?,?,?,?,?,?,?,?,?,?)',
                        array($owner, $c['family'], $subject, $c['key_version'], $c['correct'], (string)$att['id'], $c['pos'], $at, $ok ? 1 : 0, $reason));
                } catch (PDOException $e) {
                    if (strpos((string)$e->getCode(), '23') !== 0) {
                        throw $e; // conflito ou base ocupada: não é a linha repetida
                    }
                    continue; // pedido simultâneo ganhou a corrida
                }
                if ($ok) {
                    ba_stats_bump($c['family'], $c['key_version'], $subject, 1, $c['correct'], $at);
                }
                $n++;
            }
        }
        if (!$was && $qualifiedNow) {
            // o dono acabou de qualificar: as primeiras respostas anteriores (que só esperavam por isso) passam a contar
            foreach (ba_rows("SELECT family, key_version, subject, correct FROM ba_first_answers WHERE owner_id = ? AND qualified = 0 AND reason = 'dono'", array($owner)) as $r) {
                ba_stats_bump($r['family'], $r['key_version'], $r['subject'], 1, (int)$r['correct'], $at);
            }
            ba_exec("UPDATE ba_first_answers SET qualified = 1, reason = NULL WHERE owner_id = ? AND qualified = 0 AND reason = 'dono'", array($owner));
        }
        if ($own) {
            $db->commit();
        }
    } catch (Exception $e) {
        if ($own && $db->inTransaction()) {
            $db->rollBack();
        }
        throw $e;
    }
    ba_stats_memo_clear();
    return $n;
}

/** Estado de todos os donos com entregas (dias distintos, conta verificada), em memória constante por dono. */
function ba_stats_prime_owners()
{
    $need = ba_stats_qualify_cfg();
    $need = $need['days'];
    $days = array();
    $last = '';
    while (true) {
        $page = ba_rows("SELECT id, owner_id, delivered_at FROM ba_attempts WHERE status = 'delivered' AND delivered_at IS NOT NULL AND id > ? ORDER BY id LIMIT 2000", array($last));
        if (!$page) {
            break;
        }
        foreach ($page as $a) {
            $last = $a['id'];
            $o = $a['owner_id'];
            if (!isset($days[$o])) {
                $days[$o] = array();
            }
            if (count($days[$o]) < $need) {
                $days[$o][ba_stats_day($a['delivered_at'])] = true;
            }
        }
    }
    $verified = array();
    foreach (ba_rows('SELECT DISTINCT o.id AS id FROM ba_owners o JOIN ba_identities i ON i.user_id = o.user_id WHERE i.email_verified = 1') as $r) {
        $verified[$r['id']] = true;
    }
    $oq = array();
    foreach ($days as $o => $d) {
        if (isset($verified[$o])) {
            $oq[$o] = array('qualified' => true, 'reason' => 'conta', 'days' => 0);
        } else {
            $n = count($d);
            $oq[$o] = array('qualified' => $n >= $need, 'reason' => $n >= $need ? 'dias' : 'dono', 'days' => $n);
        }
    }
    foreach ($verified as $o => $x) {
        if (!isset($oq[$o])) {
            $oq[$o] = array('qualified' => true, 'reason' => 'conta', 'days' => 0);
        }
    }
    return $oq;
}

/** Uma passagem por tentativas entregues (por delivered_at, id) a registar as primeiras respostas. $fams: filtro de famílias ou null. */
function ba_stats_rebuild_pass($fams, &$oq, &$attempts)
{
    $db = ba_db();
    $ins = $db->prepare('INSERT INTO ba_first_answers (owner_id, family, subject, key_version, correct, attempt_id, pos, at, qualified, reason) VALUES (?,?,?,?,?,?,?,?,?,?)');
    $famSet = $fams === null ? null : array_flip($fams);
    $lastAt = -1;
    $lastId = '';
    while (true) {
        if ($fams === null) {
            $page = ba_rows("SELECT id, owner_id, subject, created_at, delivered_at, duration FROM ba_attempts WHERE status = 'delivered' AND delivered_at IS NOT NULL
                AND (delivered_at > ? OR (delivered_at = ? AND id > ?)) ORDER BY delivered_at, id LIMIT 200", array($lastAt, $lastAt, $lastId));
        } else {
            $ph = implode(',', array_fill(0, count($fams), '?'));
            $page = ba_rows("SELECT DISTINCT a.id, a.owner_id, a.subject, a.created_at, a.delivered_at, a.duration FROM ba_attempts a
                JOIN ba_attempt_items i ON i.attempt_id = a.id WHERE a.status = 'delivered' AND a.delivered_at IS NOT NULL AND i.item_id IN (" . $ph . ")
                AND (a.delivered_at > ? OR (a.delivered_at = ? AND a.id > ?)) ORDER BY a.delivered_at, a.id LIMIT 200",
                array_merge($fams, array($lastAt, $lastAt, $lastId)));
        }
        if (!$page) {
            break;
        }
        $ids = array();
        foreach ($page as $a) {
            $ids[] = $a['id'];
        }
        $by = array();
        $ph2 = implode(',', array_fill(0, count($ids), '?'));
        foreach (ba_rows('SELECT i.attempt_id, i.item_id, i.v, i.pos, i.eval, i.verdict, i.rev, i.graded_rev, k.key_version AS kv
                          FROM ba_attempt_items i LEFT JOIN ba_item_keys k ON k.attempt_id = i.attempt_id AND k.pos = i.pos
                          WHERE i.attempt_id IN (' . $ph2 . ') ORDER BY i.attempt_id, i.pos', $ids) as $r) {
            $by[$r['attempt_id']][] = $r;
        }
        foreach ($page as $a) {
            $attempts++;
            $lastAt = (int)$a['delivered_at'];
            $lastId = $a['id'];
            $items = array();
            foreach (isset($by[$a['id']]) ? $by[$a['id']] : array() as $r) {
                $items[] = array('item_id' => $r['item_id'], 'v' => (int)$r['v'], 'pos' => (int)$r['pos'], 'eval' => $r['eval'], 'verdict' => $r['verdict'],
                    'key_version' => ba_stats_resolve_kv($a['subject'], $r['item_id'], (int)$r['v'], $r['kv'], $r['graded_rev'], $r['rev']));
            }
            $cands = ba_stats_candidates($items, $a['subject']);
            if ($famSet !== null) {
                $keep = array();
                foreach ($cands as $c) {
                    if (isset($famSet[$c['family']])) {
                        $keep[] = $c;
                    }
                }
                $cands = $keep;
            }
            if (!$cands) {
                continue;
            }
            $at = (int)$a['delivered_at'];
            $rapida = ba_stats_is_rapida($a, $items, $at);
            $o = $a['owner_id'];
            if (!isset($oq[$o])) {
                $oq[$o] = ba_stats_owner_status($o);
            }
            $qual = $oq[$o]['qualified'];
            $fl = array();
            foreach ($cands as $c) {
                $fl[] = $c['family'];
            }
            $have = array();
            foreach (ba_rows('SELECT family FROM ba_first_answers WHERE owner_id = ? AND family IN (' . implode(',', array_fill(0, count($fl), '?')) . ')',
                array_merge(array($o), $fl)) as $r) {
                $have[$r['family']] = true;
            }
            foreach ($cands as $c) {
                if (isset($have[$c['family']])) {
                    continue;
                }
                $ok = !$rapida && $qual;
                $ins->execute(array($o, $c['family'], $a['subject'], $c['key_version'], $c['correct'], (string)$a['id'], $c['pos'], $at,
                    $ok ? 1 : 0, $rapida ? 'rapida' : ($qual ? null : 'dono')));
            }
        }
    }
}

/**
 * Reconstrói ba_first_answers, ba_family_stats (e, na reconstrução total, ba_owner_quality) a partir das tentativas
 * entregues, por ordem de delivered_at (e id). $families = lista de famílias para reconstruir só essas (usado pela
 * retificação); null = tudo. Numa transação; lê as tentativas por páginas (memória constante por tentativa).
 * Devolve array(attempts, families, participants, correct).
 */
function ba_stats_rebuild($families = null)
{
    $partial = is_array($families);
    $fam = array();
    if ($partial) {
        $fam = array_values(array_unique(array_filter($families, 'is_string')));
        if (!$fam) {
            return array('attempts' => 0, 'families' => 0, 'participants' => 0, 'correct' => 0);
        }
    }
    $db = ba_db();
    $own = !$db->inTransaction();
    if ($own) {
        ba_begin($db);
    }
    $attempts = 0;
    try {
        $now = ba_now();
        if (!$partial) {
            // tabelas da migração 6, substituídas pela 7 e já não lidas: guardam dados por dono, por isso esvaziam-se aqui
            foreach (array('ba_item_first', 'ba_item_stats') as $old) {
                try {
                    ba_exec('DELETE FROM ' . $old);
                } catch (PDOException $e) {
                    // sem a tabela
                }
            }
            ba_exec('DELETE FROM ba_first_answers');
            ba_exec('DELETE FROM ba_family_stats');
            ba_exec('DELETE FROM ba_owner_quality');
            $oq = ba_stats_prime_owners();
            ba_stats_rebuild_pass(null, $oq, $attempts);
            $q = $db->prepare('INSERT INTO ba_owner_quality (owner_id, qualified, reason, days, updated_at) VALUES (?,?,?,?,?)');
            foreach ($oq as $o => $st) {
                $q->execute(array($o, $st['qualified'] ? 1 : 0, $st['reason'], (int)$st['days'], $now));
            }
            ba_exec('INSERT INTO ba_family_stats (family, key_version, subject, participants, correct, updated_at)
                     SELECT family, key_version, MIN(subject), COUNT(*), SUM(correct), ' . (int)$now . ' FROM ba_first_answers WHERE qualified = 1 GROUP BY family, key_version');
        } else {
            $oq = array();
            foreach (array_chunk($fam, 400) as $chunk) {
                $ph = implode(',', array_fill(0, count($chunk), '?'));
                ba_exec('DELETE FROM ba_first_answers WHERE family IN (' . $ph . ')', $chunk);
                ba_exec('DELETE FROM ba_family_stats WHERE family IN (' . $ph . ')', $chunk);
                ba_stats_rebuild_pass($chunk, $oq, $attempts);
                ba_exec('INSERT INTO ba_family_stats (family, key_version, subject, participants, correct, updated_at)
                         SELECT family, key_version, MIN(subject), COUNT(*), SUM(correct), ' . (int)$now . ' FROM ba_first_answers
                         WHERE qualified = 1 AND family IN (' . $ph . ') GROUP BY family, key_version', $chunk);
            }
        }
        if ($own) {
            $db->commit();
        }
    } catch (Exception $e) {
        if ($own && $db->inTransaction()) {
            $db->rollBack();
        }
        throw $e;
    }
    ba_stats_memo_clear();
    return array('attempts' => $attempts, 'families' => (int)ba_val('SELECT COUNT(DISTINCT family) FROM ba_family_stats'),
        'participants' => (int)ba_val('SELECT COALESCE(SUM(participants), 0) FROM ba_family_stats'),
        'correct' => (int)ba_val('SELECT COALESCE(SUM(correct), 0) FROM ba_family_stats'));
}

// --- leitura: taxas, níveis, suspeitos --------------------------------------------------------------------------------

/**
 * Das linhas (família, versão) de uma família, a da versão atual do catálogo com mais participantes (empate: a menor
 * versão). Versões diferentes nunca se somam. null se nenhuma das versões gravadas é a atual.
 */
function ba_stats_pick($rows, $cur)
{
    $best = null;
    foreach ($rows as $r) {
        if (!isset($cur[$r['key_version']])) {
            continue;
        }
        if ($best === null || (int)$r['participants'] > (int)$best['participants']
            || ((int)$r['participants'] === (int)$best['participants'] && strcmp($r['key_version'], $best['key_version']) < 0)) {
            $best = $r;
        }
    }
    return $best;
}

/** Taxa média da disciplina na versão atual (acertos / participantes qualificados de todas as famílias). 0 se não há dados. */
function ba_stats_subject_mean($subject)
{
    $m = &ba_stats_memo();
    if (isset($m['mean'][$subject])) {
        return $m['mean'][$subject];
    }
    $map = ba_stats_catalog_map($subject);
    $by = array();
    list($in, $ids) = ba_subject_in($subject);
    foreach (ba_rows('SELECT family, key_version, participants, correct FROM ba_family_stats WHERE subject IN (' . $in . ')', $ids) as $r) {
        $by[$r['family']][] = $r;
    }
    $p = 0;
    $c = 0;
    foreach ($by as $fam => $rows) {
        if (!isset($map['cur'][$fam])) {
            continue;
        }
        $b = ba_stats_pick($rows, $map['cur'][$fam]);
        if ($b) {
            $p += (int)$b['participants'];
            $c += (int)$b['correct'];
        }
    }
    $m['mean'][$subject] = $p > 0 ? $c / $p : 0.0;
    return $m['mean'][$subject];
}

/**
 * Avalia famílias: array('rates' => family => {rate, raw, participants, level, suspect, keyVersion}, 'reasons' => family => motivo
 * para as que não têm taxa: 'sem_dados' | 'chave_alterada' | 'poucos_dados').
 */
function ba_stats_evaluate(array $families)
{
    $min = ba_stats_min();
    $m = ba_stats_smoothing();
    $lim = ba_stats_suspect_limits();
    $fams = array_values(array_unique(array_filter($families, 'is_string')));
    $by = array();
    foreach (array_chunk($fams, 400) as $chunk) {
        $ph = implode(',', array_fill(0, count($chunk), '?'));
        foreach (ba_rows('SELECT family, key_version, subject, participants, correct FROM ba_family_stats WHERE family IN (' . $ph . ')', $chunk) as $r) {
            $by[$r['family']][] = $r;
        }
    }
    $rates = array();
    $reasons = array();
    foreach ($fams as $f) {
        if (!isset($by[$f])) {
            $reasons[$f] = 'sem_dados';
            continue;
        }
        $rows = $by[$f];
        $subject = $rows[0]['subject'];
        $map = ba_stats_catalog_map($subject);
        foreach (ba_subject_targets($subject) as $s) { // a prova pode ter ido para outra disciplina
            if (isset($map['cur'][$f])) {
                break;
            }
            $subject = $s;
            $map = ba_stats_catalog_map($s);
        }
        $b = isset($map['cur'][$f]) ? ba_stats_pick($rows, $map['cur'][$f]) : null;
        if (!$b) {
            $reasons[$f] = 'chave_alterada';
            continue;
        }
        $p = (int)$b['participants'];
        if ($p < $min) {
            $reasons[$f] = 'poucos_dados';
            continue;
        }
        $raw = (int)$b['correct'] / $p;
        $smooth = ((int)$b['correct'] + $m * ba_stats_subject_mean($subject)) / ($p + $m);
        $rates[$f] = array('rate' => round($smooth, 4), 'raw' => round($raw, 4), 'participants' => $p, 'level' => ba_difficulty_level($smooth),
            'suspect' => ($raw <= $lim[0] + 1e-9 || $raw >= $lim[1] - 1e-9), 'keyVersion' => (string)$b['key_version']);
    }
    return array('rates' => $rates, 'reasons' => $reasons);
}

/**
 * C15 · taxas da comunidade por família: só famílias com o mínimo de participantes qualificados na versão atual da correção.
 * rate = taxa suavizada com a média da disciplina; raw = taxa bruta; level = nível sobre a taxa suavizada; suspect = taxa
 * bruta extrema (a rever; fora de «difíceis para a comunidade»).
 * @param string[] $families
 * @return array family => array(rate, raw, participants, level, suspect, keyVersion)
 */
function ba_community_rates(array $families)
{
    $e = ba_stats_evaluate($families);
    return $e['rates'];
}

/**
 * Famílias classificadas: family => array(level, participants, rate = taxa bruta mostrada ao aluno, smoothed). As famílias
 * suspeitas ficam sem classificação (ver ba_community_rates para as ver).
 * @param string[] $families
 */
function ba_difficulty_of(array $families)
{
    $out = array();
    foreach (ba_community_rates($families) as $f => $r) {
        if ($r['suspect']) {
            continue;
        }
        $out[$f] = array('level' => $r['level'], 'participants' => $r['participants'], 'rate' => $r['raw'], 'smoothed' => $r['rate']);
    }
    return $out;
}

/** @return array array(available, min, levels{nível=>n}, unclassified, suspect, reasons{motivo=>n}) */
function ba_difficulty_summary(array $families)
{
    $families = array_values(array_unique(array_filter($families, 'is_string')));
    $e = ba_stats_evaluate($families);
    $levels = array();
    foreach (ba_difficulty_levels() as $l) {
        $levels[$l] = 0;
    }
    $classified = 0;
    $suspect = 0;
    foreach ($e['rates'] as $r) {
        if ($r['suspect']) {
            $suspect++;
            continue;
        }
        $levels[$r['level']]++;
        $classified++;
    }
    $reasons = array();
    foreach ($e['reasons'] as $why) {
        $reasons[$why] = (isset($reasons[$why]) ? $reasons[$why] : 0) + 1;
    }
    if ($suspect > 0) {
        $reasons['suspeita'] = $suspect;
    }
    return array('available' => $classified > 0, 'min' => ba_stats_min(), 'levels' => $levels,
        'unclassified' => count($families) - $classified, 'suspect' => $suspect, 'reasons' => $reasons);
}

/** Famílias com taxa bruta extrema (para rever a chave): lista de array(family, subject, keyVersion, participants, correct, raw, rate, level). */
function ba_stats_suspects()
{
    $out = array();
    foreach (ba_rows('SELECT DISTINCT subject FROM ba_family_stats ORDER BY subject') as $s) {
        $fams = array();
        foreach (ba_rows('SELECT DISTINCT family FROM ba_family_stats WHERE subject = ? ORDER BY family', array($s['subject'])) as $r) {
            $fams[] = $r['family'];
        }
        foreach (ba_community_rates($fams) as $f => $r) {
            if ($r['suspect']) {
                $out[] = array('family' => $f, 'subject' => $s['subject'], 'keyVersion' => $r['keyVersion'], 'participants' => $r['participants'],
                    'correct' => (int)round($r['raw'] * $r['participants']), 'raw' => $r['raw'], 'rate' => $r['rate'], 'level' => $r['level']);
            }
        }
    }
    return $out;
}

// --- agregados -------------------------------------------------------------------------------------------

/**
 * Suavização (média bayesiana com a média da área): taxa = (acertos + k*m) / (n + k). Mantida por compatibilidade;
 * a dificuldade usa ba_stats_evaluate (m = difficulty_smoothing).
 */
function ba_com_smooth($correct, $n, $areaRate, $k)
{
    return ($correct + $k * $areaRate) / ($n + $k);
}

function ba_act_com_stats($ctx)
{
    $subject = ba_in_subject($ctx['in']);
    ba_catalog_subject_index($subject); // 404 se não existir
    $min = max(1, (int)ba_com_cfg('community_min'), ba_stats_min());
    $fams = array();
    list($in, $ids) = ba_subject_in($subject);
    foreach (ba_rows('SELECT DISTINCT family FROM ba_family_stats WHERE subject IN (' . $in . ') ORDER BY family', $ids) as $r) {
        $fams[] = $r['family'];
    }
    $items = array();
    $rates = ba_community_rates($fams);
    $cur = ba_stats_catalog_map($subject)['cur'];
    foreach ($fams as $f) {
        if (!isset($rates[$f]) || !isset($cur[$f]) || $rates[$f]['participants'] < $min) {
            continue;
        }
        $e = array('id' => $f, 'participants' => $rates[$f]['participants'], 'level' => $rates[$f]['level'], 'rate' => round($rates[$f]['rate'], 3));
        if ($rates[$f]['suspect']) {
            $e['suspect'] = true; // valor extremo: a chave pode estar errada (ver stats-suspects)
        }
        $items[] = $e;
    }
    $out = array('subject' => $subject, 'min' => $min, 'items' => $items);
    $own = array();
    foreach (ba_rows('SELECT DISTINCT owner_id, family FROM ba_first_answers WHERE subject IN (' . $in . ') AND qualified = 1', $ids) as $r) {
        if (count($ids) === 1 || isset($cur[$r['family']])) { // de outra disciplina só contam as perguntas que são hoje desta
            $own[$r['owner_id']] = true;
        }
    }
    $owners = count($own);
    if ($owners >= $min) {
        $out['area'] = array('participants' => $owners, 'rate' => round(ba_stats_subject_mean($subject), 3));
    }
    return $out;
}

// --- aquisição (destino configurável) ------------------------------------------------------------------------------

/** Configuração pública da publicidade: só os espaços permitidos, altura entre 90 e 600 px. Nada do aluno. */
function ba_com_ads_public()
{
    $c = ba_com_cfg('ads');
    if (empty($c['enabled'])) {
        return array('enabled' => false, 'slots' => array());
    }
    $slots = array();
    $raw = isset($c['slots']) && is_array($c['slots']) ? $c['slots'] : array();
    foreach (array('resultado', 'historico', 'progresso') as $k) {
        if (isset($raw[$k]) && is_array($raw[$k])) {
            $h = isset($raw[$k]['height']) ? (int)$raw[$k]['height'] : 250;
            $slots[$k] = array('height' => max(90, min(600, $h)));
        }
    }
    return array('enabled' => (bool)$slots, 'slots' => $slots);
}

function ba_act_com_signup($ctx)
{
    $c = ba_com_cfg('signup');
    $ads = ba_com_ads_public();
    $url = isset($c['url']) && is_string($c['url']) ? trim($c['url']) : '';
    if (empty($c['enabled']) || !preg_match('#^https?://[^\s]+$#i', $url)) {
        return array('enabled' => false, 'label' => null, 'href' => null, 'ads' => $ads, 'accounts' => ba_acc_visible($ctx));
    }
    $origin = isset($ctx['in']['origin']) ? $ctx['in']['origin'] : null;
    if (!is_string($origin) || !in_array($origin, array('resultado', 'historico', 'progresso', 'revisao'), true)) {
        ba_fail('origem_invalida', 'A origem é inválida.', 400);
    }
    $params = array();
    if (isset($c['params']) && is_array($c['params'])) {
        foreach ($c['params'] as $k => $v) {
            if (is_string($k) && (is_string($v) || is_int($v))) {
                $params[$k] = (string)$v;
            }
        }
    }
    $sp = isset($c['subject_param']) ? $c['subject_param'] : 'subject';
    $op = isset($c['origin_param']) ? $c['origin_param'] : 'origem';
    if (isset($ctx['in']['subject'])) {
        $params[$sp] = ba_in_subject($ctx['in']);
    }
    $params[$op] = $origin;
    $frag = '';
    if (strpos($url, '#') !== false) {
        $p = explode('#', $url, 2);
        $url = $p[0];
        $frag = '#' . $p[1];
    }
    $href = $url . (strpos($url, '?') === false ? '?' : '&') . http_build_query($params, '', '&', PHP_QUERY_RFC3986) . $frag;
    return array('enabled' => true, 'label' => (string)$c['label'], 'href' => $href, 'ads' => $ads, 'accounts' => ba_acc_visible($ctx));
}

// --- eventos agregados -----------------------------------------------------------------------------------------------

function ba_com_event_names()
{
    return array('treino_inicio', 'treino_entregue', 'revisao_aberta', 'inscricao_vista', 'inscricao_clique');
}

function ba_com_bump($day, $name, $subject, $n)
{
    $st = ba_exec('UPDATE ba_event_daily SET hits = hits + ? WHERE day = ? AND name = ? AND subject = ?', array($n, $day, $name, $subject));
    if ($st->rowCount() < 1) {
        try {
            ba_exec('INSERT INTO ba_event_daily (day, name, subject, hits) VALUES (?,?,?,?)', array($day, $name, $subject, $n));
        } catch (PDOException $e) {
            ba_exec('UPDATE ba_event_daily SET hits = hits + ? WHERE day = ? AND name = ? AND subject = ?', array($n, $day, $name, $subject));
        }
    }
}

function ba_act_com_event($ctx)
{
    $in = $ctx['in'];
    $name = isset($in['name']) ? $in['name'] : null;
    if (!is_string($name) || !in_array($name, ba_com_event_names(), true)) {
        ba_fail('evento_invalido', 'O evento é inválido.', 400);
    }
    $subject = '';
    if (isset($in['subject'])) {
        $subject = ba_in_subject($in);
        ba_catalog_subject_index($subject); // só disciplinas reais (evita explosão de linhas)
    }
    if (!ba_com_cfg('metrics_enabled')) {
        return array('counted' => false);
    }
    $now = $ctx['now'];
    $day = gmdate('Y-m-d', $now);
    if ($name === 'inscricao_clique' || $name === 'inscricao_vista') {
        // 1 por sessão, disciplina, dia e evento (chave HMAC, apagada ao fim de 2 dias; sem relação com contas).
        $k = substr(ba_com_hmac(($name === 'inscricao_clique' ? 'ev|' : 'vi|') . $day . '|' . $subject . '|' . ba_com_owner_key($ctx)), 0, 40);
        ba_exec('DELETE FROM ba_event_seen WHERE day < ?', array(gmdate('Y-m-d', $now - 86400)));
        try {
            ba_exec('INSERT INTO ba_event_seen (k, day) VALUES (?,?)', array($k, $day));
        } catch (PDOException $e) {
            return array('counted' => false);
        }
    }
    ba_com_bump($day, $name, $subject, 1);
    return array('counted' => true);
}

/**
 * «Inscrição confirmada» NÃO tem rota pública: um clique não prova formulário enviado. Só o responsável a regista, depois de
 * confirmar com a outra equipa, por `php lib/export-relatos.php --inscricao-confirmada=N [--disciplina=ID] [--dia=AAAA-MM-DD]`.
 */
function ba_com_confirm_signups($n, $subject, $day)
{
    ba_com_bump($day, 'inscricao_confirmada', $subject, (int)$n);
}

/**
 * Inscrições por disciplina entre dois dias (AAAA-MM-DD, inclusive; null = sem limite): treinos entregues, convites vistos,
 * cliques e inscrições confirmadas. As disciplinas que mudaram de nome somam na atual; '' = sem disciplina. Só totais.
 */
function ba_com_signup_report($from = null, $to = null)
{
    $names = array();
    foreach (ba_catalog_root()['subjects'] as $s) {
        $names[$s['id']] = $s['name'];
    }
    $cols = array('treino_entregue' => 'delivered', 'inscricao_vista' => 'seen', 'inscricao_clique' => 'clicks', 'inscricao_confirmada' => 'confirmed');
    $zero = array_fill_keys(array_values($cols), 0);
    $by = array();
    $total = $zero;
    foreach (ba_rows('SELECT name, subject, SUM(hits) AS n FROM ba_event_daily WHERE day >= ? AND day <= ? GROUP BY name, subject',
        array($from === null ? '0000-00-00' : $from, $to === null ? '9999-12-31' : $to)) as $r) {
        if (!isset($cols[$r['name']])) {
            continue;
        }
        $sid = $r['subject'] === '' ? '' : ba_subject_current($r['subject']);
        if (!isset($by[$sid])) {
            $by[$sid] = array('subject' => $sid, 'name' => $sid === '' ? 'Sem disciplina' : (isset($names[$sid]) ? $names[$sid] : $sid)) + $zero;
        }
        $by[$sid][$cols[$r['name']]] += (int)$r['n'];
        $total[$cols[$r['name']]] += (int)$r['n'];
    }
    $rows = array_values($by);
    usort($rows, function ($a, $b) {
        foreach (array('confirmed', 'clicks', 'seen', 'delivered') as $k) {
            if ($a[$k] !== $b[$k]) {
                return $b[$k] - $a[$k];
            }
        }
        return strcmp($a['subject'], $b['subject']);
    });
    return array('v' => 1, 'from' => $from, 'to' => $to, 'total' => $total, 'subjects' => $rows);
}

function ba_com_counters()
{
    $out = array();
    foreach (ba_rows('SELECT * FROM ba_event_daily ORDER BY day, name, subject') as $r) {
        $out[] = array('day' => $r['day'], 'name' => $r['name'], 'subject' => $r['subject'], 'hits' => (int)$r['hits']);
    }
    return array('v' => 1, 'counters' => $out);
}
