<?php
/**
 * Bom Aluno · comunidade, agregados e aquisição (cartão M5, lado público). PHP 7.4 a 8.3.
 *
 * Ações: report (POST), stats (GET), signup (GET), event (POST). Nenhuma exige conta.
 *
 * Regras
 *  - Um relato nunca altera catálogo, tentativas, notas nem disponibilidade: só insere em ba_reports (e só se não for duplicado).
 *  - ba_reports_export() e lib/export-relatos.php produzem o formato FIXO {v:1, exportedAt, source, reports:[...]}.
 *  - Estatísticas: só primeiras respostas de itens de correção automática (nunca autoavaliação), por item e por rev,
 *    e só com >= community_min participantes distintos (omissão 50). Abaixo disso o item não aparece. Sem ranking
 *    (ordem fixa por id). Fórmula de suavização em ba_com_smooth().
 *  - Aquisição: href só com parâmetros fixos da config + disciplina + origem. «Clique» não é «inscrição concluída».
 *
 * Chaves de configuração novas: metrics_enabled (false), community_min (50), community_prior (10), signup {enabled, url,
 * label, params, subject_param, origin_param}, report_limits {owner, ip} (cada um [máximo, janela em segundos]).
 */

function ba_com_defaults()
{
    return array(
        'metrics_enabled' => false,
        'community_min' => 50,
        'community_prior' => 10,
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

// --- agregados -------------------------------------------------------------------------------------------

/**
 * Suavização (média bayesiana com a média da área): taxa = (acertos + k*m) / (n + k), em que n = primeiras respostas do
 * item (nesta rev), acertos = as corretas, m = taxa média da disciplina (todas as primeiras respostas automáticas) e
 * k = community_prior (omissão 10). Com n grande, a taxa aproxima-se da observada; com n pequeno, da média da área.
 */
function ba_com_smooth($correct, $n, $areaRate, $k)
{
    return ($correct + $k * $areaRate) / ($n + $k);
}

function ba_act_com_stats($ctx)
{
    $subject = ba_in_token($ctx['in'], 'subject');
    ba_catalog_subject_index($subject); // 404 se não existir
    $min = max(1, (int)ba_com_cfg('community_min'));
    $k = max(0, (float)ba_com_cfg('community_prior'));
    // Primeira resposta de cada dono a cada família (item_id), só correção automática e só respostas dadas (certas/erradas).
    $st = ba_exec("SELECT i.item_id AS item_id, i.graded_rev AS rev, i.verdict AS verdict, a.owner_id AS owner_id
                   FROM ba_attempt_items i JOIN ba_attempts a ON a.id = i.attempt_id
                   WHERE a.subject = ? AND a.status = 'delivered' AND i.eval <> 'self' AND i.eval <> 'excluded'
                   AND i.verdict IN ('correct','wrong') ORDER BY a.delivered_at, a.id, i.pos", array($subject));
    $seen = array();
    $groups = array(); // item => rev => array(n, c)
    $areaN = 0;
    $areaC = 0;
    $areaOwners = array();
    while (($r = $st->fetch(PDO::FETCH_ASSOC)) !== false) {
        $sk = $r['owner_id'] . '|' . $r['item_id'];
        if (isset($seen[$sk])) {
            continue;
        }
        $seen[$sk] = true;
        $rev = (string)$r['rev'];
        if (!isset($groups[$r['item_id']][$rev])) {
            $groups[$r['item_id']][$rev] = array(0, 0);
        }
        $groups[$r['item_id']][$rev][0]++;
        $isC = $r['verdict'] === 'correct' ? 1 : 0;
        $groups[$r['item_id']][$rev][1] += $isC;
        $areaN++;
        $areaC += $isC;
        $areaOwners[$r['owner_id']] = true;
    }
    $areaRate = $areaN > 0 ? $areaC / $areaN : 0.0;
    ksort($groups);
    $items = array();
    foreach ($groups as $id => $revs) {
        ksort($revs);
        $list = array();
        foreach ($revs as $rev => $g) {
            if ($g[0] < $min) { // cada rev tem de ter amostra própria
                continue;
            }
            $list[] = array('rev' => (string)$rev, 'participants' => $g[0],
                'rate' => round(ba_com_smooth($g[1], $g[0], $areaRate, $k), 3));
        }
        if ($list) {
            $items[] = array('id' => $id, 'revs' => $list);
        }
    }
    $out = array('subject' => $subject, 'min' => $min, 'items' => $items);
    if (count($areaOwners) >= $min) {
        $out['area'] = array('participants' => count($areaOwners), 'rate' => round($areaRate, 3));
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
