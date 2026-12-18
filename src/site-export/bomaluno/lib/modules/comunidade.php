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
        'signup' => array('enabled' => false, 'url' => '', 'label' => 'Conhecer as explicações', 'params' => array(),
            'subject_param' => 'subject', 'origin_param' => 'origem'),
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
        $hint = ba_in_token($in, 'subject');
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

// --- dificuldade e estatísticas por família (C11) ---------------------------------------------------------------

/** Mínimo de participantes para classificar/mostrar uma família. */
function ba_stats_min()
{
    $c = ba_config();
    $m = isset($c['stats_min_participants']) ? (int)$c['stats_min_participants'] : (int)ba_com_defaults()['stats_min_participants'];
    return max(1, $m);
}

/** Limiares {facil, intermedia, dificil} (fração de acertos à primeira), validados e ordenados; cai nos valores por omissão. */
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

/**
 * Aplica as respostas de UMA tentativa entregue: a primeira resposta corrigida automaticamente (correct/wrong) de cada dono a
 * cada família conta; as seguintes não. Idempotente (a chave primária de ba_item_first impede repetir). Usa a transação em
 * curso (a entrega) ou abre uma. $items: linhas com item_id (ou itemId), verdict e eval; se for null lê ba_attempt_items.
 * Devolve quantas famílias novas foram registadas.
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
        $items = ba_rows('SELECT item_id, verdict, eval, pos FROM ba_attempt_items WHERE attempt_id = ? ORDER BY pos', array($att['id']));
    }
    $db = ba_db();
    $own = !$db->inTransaction();
    if ($own) {
        $db->beginTransaction();
    }
    $n = 0;
    try {
        $done = array();
        foreach ($items as $it) {
            $fam = isset($it['item_id']) ? $it['item_id'] : (isset($it['itemId']) ? $it['itemId'] : null);
            $verdict = isset($it['verdict']) ? $it['verdict'] : null;
            $eval = isset($it['eval']) ? $it['eval'] : '';
            if (!is_string($fam) || $fam === '' || isset($done[$fam]) || ($verdict !== 'correct' && $verdict !== 'wrong')
                || $eval === 'self' || $eval === 'excluded') {
                continue;
            }
            $done[$fam] = true;
            if ((int)ba_val('SELECT COUNT(*) FROM ba_item_first WHERE owner_id = ? AND family = ?', array($owner, $fam)) > 0) {
                continue; // já tinha primeira resposta (esta entrega ou outra)
            }
            $c = $verdict === 'correct' ? 1 : 0;
            try {
                ba_exec('INSERT INTO ba_item_first (owner_id, family, correct, at) VALUES (?,?,?,?)', array($owner, $fam, $c, $at));
            } catch (PDOException $e) {
                continue; // pedido simultâneo ganhou a corrida
            }
            $st = ba_exec('UPDATE ba_item_stats SET participants = participants + 1, correct = correct + ?, updated_at = ? WHERE family = ?',
                array($c, $at, $fam));
            if ($st->rowCount() < 1) {
                try {
                    ba_exec('INSERT INTO ba_item_stats (family, subject, participants, correct, updated_at) VALUES (?,?,?,?,?)',
                        array($fam, $subject, 1, $c, $at));
                } catch (PDOException $e) {
                    ba_exec('UPDATE ba_item_stats SET participants = participants + 1, correct = correct + ?, updated_at = ? WHERE family = ?',
                        array($c, $at, $fam));
                }
            }
            $n++;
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
    return $n;
}

/**
 * Reconstrói ba_item_first e ba_item_stats a partir das tentativas entregues, por ordem de delivered_at (e id). Tudo numa
 * transação; lê as tentativas por páginas (memória constante). Devolve array(attempts, families, participants, correct).
 */
function ba_stats_rebuild()
{
    $db = ba_db();
    $db->beginTransaction();
    $attempts = 0;
    try {
        ba_exec('DELETE FROM ba_item_first');
        ba_exec('DELETE FROM ba_item_stats');
        $lastAt = -1;
        $lastId = '';
        while (true) {
            $page = ba_rows("SELECT id, owner_id, subject, delivered_at FROM ba_attempts WHERE status = 'delivered' AND delivered_at IS NOT NULL
                AND (delivered_at > ? OR (delivered_at = ? AND id > ?)) ORDER BY delivered_at, id LIMIT 200", array($lastAt, $lastAt, $lastId));
            if (!$page) {
                break;
            }
            foreach ($page as $a) {
                ba_stats_record_delivery($a, null);
                $attempts++;
                $lastAt = (int)$a['delivered_at'];
                $lastId = $a['id'];
            }
        }
        $db->commit();
    } catch (Exception $e) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $e;
    }
    return array('attempts' => $attempts, 'families' => (int)ba_val('SELECT COUNT(*) FROM ba_item_stats'),
        'participants' => (int)ba_val('SELECT COALESCE(SUM(participants), 0) FROM ba_item_stats'),
        'correct' => (int)ba_val('SELECT COALESCE(SUM(correct), 0) FROM ba_item_stats'));
}

/**
 * Famílias classificadas (participants >= mínimo): família => array(level, participants, rate). As restantes ficam de fora.
 * @param string[] $families
 */
function ba_difficulty_of(array $families)
{
    $min = ba_stats_min();
    $out = array();
    $families = array_values(array_unique(array_filter($families, 'is_string')));
    foreach (array_chunk($families, 400) as $chunk) {
        $ph = implode(',', array_fill(0, count($chunk), '?'));
        foreach (ba_rows('SELECT family, participants, correct FROM ba_item_stats WHERE participants >= ? AND family IN (' . $ph . ')',
            array_merge(array($min), $chunk)) as $r) {
            $p = (int)$r['participants'];
            $rate = $p > 0 ? (int)$r['correct'] / $p : 0.0;
            $out[$r['family']] = array('level' => ba_difficulty_level($rate), 'participants' => $p, 'rate' => round($rate, 4));
        }
    }
    return $out;
}

/** @return array array(available, min, levels{nível=>n}, unclassified) */
function ba_difficulty_summary(array $families)
{
    $families = array_values(array_unique(array_filter($families, 'is_string')));
    $of = ba_difficulty_of($families);
    $levels = array();
    foreach (ba_difficulty_levels() as $l) {
        $levels[$l] = 0;
    }
    foreach ($of as $d) {
        $levels[$d['level']]++;
    }
    return array('available' => count($of) > 0, 'min' => ba_stats_min(), 'levels' => $levels, 'unclassified' => count($families) - count($of));
}

// --- agregados -------------------------------------------------------------------------------------------

/**
 * Suavização (média bayesiana com a média da área): taxa = (acertos + k*m) / (n + k), em que n = participantes da família
 * (primeira resposta de cada aluno), acertos = os que acertaram, m = taxa média da disciplina (todas as primeiras respostas
 * automáticas) e k = community_prior (omissão 10). Com n grande, a taxa aproxima-se da observada; com n pequeno, da média da área.
 */
function ba_com_smooth($correct, $n, $areaRate, $k)
{
    return ($correct + $k * $areaRate) / ($n + $k);
}

function ba_act_com_stats($ctx)
{
    $subject = ba_in_token($ctx['in'], 'subject');
    ba_catalog_subject_index($subject); // 404 se não existir
    $min = max(1, (int)ba_com_cfg('community_min'), ba_stats_min());
    $k = max(0, (float)ba_com_cfg('community_prior'));
    // Agregados incrementais (ba_item_stats): nada de carregar respostas em memória.
    $tot = ba_row('SELECT COALESCE(SUM(participants), 0) AS n, COALESCE(SUM(correct), 0) AS c FROM ba_item_stats WHERE subject = ?', array($subject));
    $areaN = (int)$tot['n'];
    $areaRate = $areaN > 0 ? (int)$tot['c'] / $areaN : 0.0;
    $items = array();
    foreach (ba_rows('SELECT family, participants, correct FROM ba_item_stats WHERE subject = ? AND participants >= ? ORDER BY family',
        array($subject, $min)) as $r) {
        $n = (int)$r['participants'];
        $c = (int)$r['correct'];
        $items[] = array('id' => $r['family'], 'participants' => $n, 'level' => ba_difficulty_level($c / $n),
            'rate' => round(ba_com_smooth($c, $n, $areaRate, $k), 3));
    }
    $out = array('subject' => $subject, 'min' => $min, 'items' => $items);
    $owners = (int)ba_val('SELECT COUNT(DISTINCT f.owner_id) FROM ba_item_first f JOIN ba_item_stats s ON s.family = f.family WHERE s.subject = ?', array($subject));
    if ($owners >= $min) {
        $out['area'] = array('participants' => $owners, 'rate' => round($areaRate, 3));
    }
    return $out;
}

// --- aquisição (destino configurável) ------------------------------------------------------------------------------

function ba_act_com_signup($ctx)
{
    $c = ba_com_cfg('signup');
    $url = isset($c['url']) && is_string($c['url']) ? trim($c['url']) : '';
    if (empty($c['enabled']) || !preg_match('#^https?://[^\s]+$#i', $url)) {
        return array('enabled' => false, 'label' => null, 'href' => null);
    }
    $origin = isset($ctx['in']['origin']) ? $ctx['in']['origin'] : null;
    if (!is_string($origin) || !in_array($origin, array('resultado', 'revisao'), true)) {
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
        $params[$sp] = ba_in_token($ctx['in'], 'subject');
    }
    $params[$op] = $origin;
    $frag = '';
    if (strpos($url, '#') !== false) {
        $p = explode('#', $url, 2);
        $url = $p[0];
        $frag = '#' . $p[1];
    }
    $href = $url . (strpos($url, '?') === false ? '?' : '&') . http_build_query($params, '', '&', PHP_QUERY_RFC3986) . $frag;
    return array('enabled' => true, 'label' => (string)$c['label'], 'href' => $href);
}

// --- eventos agregados -----------------------------------------------------------------------------------------------

function ba_com_event_names()
{
    return array('treino_inicio', 'treino_entregue', 'revisao_aberta', 'inscricao_clique');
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
        $subject = ba_in_token($in, 'subject');
        ba_catalog_subject_index($subject); // só disciplinas reais (evita explosão de linhas)
    }
    if (!ba_com_cfg('metrics_enabled')) {
        return array('counted' => false);
    }
    $now = $ctx['now'];
    $day = gmdate('Y-m-d', $now);
    if ($name === 'inscricao_clique') {
        // 1 clique por sessão e dia (chave HMAC, apagada ao fim de 2 dias; sem relação com contas).
        $k = substr(ba_com_hmac('ev|' . $day . '|' . $subject . '|' . ba_com_owner_key($ctx)), 0, 40);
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

function ba_com_counters()
{
    $out = array();
    foreach (ba_rows('SELECT * FROM ba_event_daily ORDER BY day, name, subject') as $r) {
        $out[] = array('day' => $r['day'], 'name' => $r['name'], 'subject' => $r['subject'], 'hits' => (int)$r['hits']);
    }
    return array('v' => 1, 'counters' => $out);
}
