<?php
/**
 * Catálogo (contrato C3), produzido pelo exportador e lido só no servidor:
 *   <catalog_dir>/catalogo.json                { v, catalogVersion, subjects:[{id, grade, slug, name, code, url, indexFile}] }
 *   <catalog_dir>/disciplinas/<id>.json        { subject, topics, items:[ItemIndex] }
 *   <catalog_dir>/movidas.json                 { "<file antigo>": "<file atual>" } (opcional; provas que mudaram de disciplina)
 *   <catalog_dir>/provas/<file>.json           { paper:{key,label,url,...}, items:{ "id@v": ItemFull } }
 * Cache em memória por pedido. Falta de ficheiro => erro claro (503 catalogo_indisponivel).
 */

function &ba_catalog_cache()
{
    static $c = array();
    return $c;
}

function ba_catalog_reset()
{
    $c = &ba_catalog_cache();
    $c = array();
}

function ba_catalog_read($rel)
{
    $c = &ba_catalog_cache();
    if (isset($c[$rel])) {
        return $c[$rel];
    }
    if (!preg_match('#^[A-Za-z0-9_][A-Za-z0-9._/-]*$#', $rel) || strpos($rel, '..') !== false) {
        ba_fail('catalogo_invalido', 'Caminho de catálogo inválido.', 500);
    }
    $cfg = ba_config();
    $path = rtrim($cfg['catalog_dir'], '/\\') . '/' . $rel;
    $raw = false;
    if (substr($rel, 0, 6) === 'provas' && is_file($path . '.gz')) {
        // ficheiros por prova podem vir comprimidos (provas/<file>.json.gz); .json.gz tem prioridade
        $gz = file_get_contents($path . '.gz');
        $raw = ($gz !== false && function_exists('gzdecode')) ? @gzdecode($gz) : false;
    } elseif (is_file($path)) {
        $raw = file_get_contents($path);
    }
    if ($raw === false) {
        error_log('[bomaluno] ficheiro de catálogo em falta: ' . $rel);
        ba_fail('catalogo_indisponivel', 'O catálogo de perguntas não está disponível neste momento.', 503);
    }
    $j = json_decode($raw, true);
    if (!is_array($j)) {
        error_log('[bomaluno] ficheiro de catálogo inválido: ' . $rel);
        ba_fail('catalogo_indisponivel', 'O catálogo de perguntas não está disponível neste momento.', 503);
    }
    $c[$rel] = $j;
    return $j;
}

function ba_catalog_root()
{
    $r = ba_catalog_read('catalogo.json');
    if (!isset($r['catalogVersion']) || !isset($r['subjects']) || !is_array($r['subjects'])) {
        ba_fail('catalogo_indisponivel', 'O catálogo de perguntas não está disponível neste momento.', 503);
    }
    return $r;
}

/**
 * Programas anuais aprovados (opcional em catalogo.json), formato v2 (contrato C9):
 *   { "<code>": { "years": { "<ano>": ProgramYear } } }
 * Aceita também o formato antigo (v1) { "<code>": { year, status, eligibleTopics } }, que é lido como um só ano.
 * Devolve sempre a forma v2 normalizada (array vazio se não existir). Não valida: ver ba_estudo_program().
 */
function ba_catalog_programs()
{
    $r = ba_catalog_root();
    $raw = (isset($r['programs']) && is_array($r['programs'])) ? $r['programs'] : array();
    $out = array();
    foreach ($raw as $code => $p) {
        if (!is_array($p)) {
            continue;
        }
        $years = array();
        if (isset($p['years']) && is_array($p['years'])) {
            foreach ($p['years'] as $y => $py) {
                if (is_array($py) && preg_match('/^[0-9]{4}$/', (string)$y)) {
                    $py['year'] = (int)$y;
                    $years[(string)$y] = $py;
                }
            }
        } elseif (isset($p['year']) && is_numeric($p['year'])) {
            $p['year'] = (int)$p['year'];
            $years[(string)$p['year']] = $p;
        }
        ksort($years);
        $out[(string)$code] = array('years' => $years);
    }
    return $out;
}
function ba_catalog_version()
{
    $r = ba_catalog_root();
    return (string)$r['catalogVersion'];
}

/**
 * Disciplinas que passaram a fazer parte de outra (catalogo.json «moved»: História → História A). O que está guardado com o
 * id antigo (tentativas, guardadas, preferências) continua a valer: não se reescreve, lê-se com estas funções.
 */
function ba_catalog_moved()
{
    $r = ba_catalog_root();
    return (isset($r['moved']) && is_array($r['moved'])) ? $r['moved'] : array();
}

/** Id atual de uma disciplina (o mesmo, se não mudou). */
function ba_subject_current($id)
{
    $m = ba_catalog_moved();
    return isset($m[$id]) ? (string)$m[$id] : $id;
}

/** Disciplinas para onde foram provas de $id (vazio se nenhuma mudou). */
function ba_subject_targets($id)
{
    $r = ba_catalog_root();
    return isset($r['movedTo'][$id]) && is_array($r['movedTo'][$id]) ? $r['movedTo'][$id] : array();
}

/** Para «subject IN (…)»: array(marcadores, ids), com o id atual e o das disciplinas de onde vieram provas suas. */
function ba_subject_in($id)
{
    $id = ba_subject_current($id);
    $ids = array($id);
    $r = ba_catalog_root();
    foreach (isset($r['movedTo']) && is_array($r['movedTo']) ? $r['movedTo'] : array() as $old => $to) {
        if ((string)$old !== $id && in_array($id, $to, true)) {
            $ids[] = (string)$old;
        }
    }
    return array(implode(',', array_fill(0, count($ids), '?')), $ids);
}

/**
 * De linhas com item_id lidas com ba_subject_in(): só as de perguntas que são hoje da disciplina. Só filtra quando provas
 * dela, ou de uma disciplina de onde recebeu provas, se dividiram por mais do que uma.
 */
function ba_subject_rows($id, $rows)
{
    $id = ba_subject_current($id);
    $split = count(ba_subject_targets($id)) > 0;
    foreach (ba_subject_in($id)[1] as $old) {
        $split = $split || ($old !== $id && ba_subject_targets($old) !== array($id)) || ($old !== $id && ba_subject_current($old) === $old);
    }
    if (!$split) {
        return $rows;
    }
    $own = array();
    foreach (ba_catalog_subject_index($id)['byKey'] as $it) {
        $own[(string)$it['id']] = true;
    }
    return array_values(array_filter($rows, function ($r) use ($own) {
        return isset($own[(string)$r['item_id']]);
    }));
}

/** Campo «subject» de um pedido, já com o id atual. */
function ba_in_subject($in)
{
    return ba_subject_current(ba_in_token($in, 'subject'));
}

/** Nomes antigos de ficheiros de prova => atuais. */
function ba_catalog_moved_papers()
{
    $cfg = ba_config();
    return is_file(rtrim($cfg['catalog_dir'], '/\\') . '/movidas.json') ? ba_catalog_read('movidas.json') : array();
}

/** Índice de uma disciplina: ['subject'=>..., 'byKey'=>["id@v"=>ItemIndex]]. 404 se a disciplina não existir. */
function ba_catalog_subject_index($subjectId)
{
    $root = ba_catalog_root();
    $subjectId = ba_subject_current($subjectId);
    foreach ($root['subjects'] as $s) {
        if (isset($s['id']) && $s['id'] === $subjectId) {
            $c = &ba_catalog_cache();
            $ck = 'idx:' . $subjectId;
            if (!isset($c[$ck])) {
                $j = ba_catalog_read($s['indexFile']);
                $by = array();
                foreach ($j['items'] as $it) {
                    $by[$it['id'] . '@' . $it['v']] = $it;
                }
                $c[$ck] = array('subject' => $s, 'byKey' => $by);
            }
            return $c[$ck];
        }
    }
    ba_fail('disciplina_inexistente', 'Disciplina não encontrada.', 404);
}

function ba_catalog_paper($file)
{
    if (!is_string($file) || !preg_match('/^[A-Za-z0-9_][A-Za-z0-9._-]*$/', $file)) {
        ba_fail('catalogo_invalido', 'Referência de prova inválida.', 500);
    }
    $moved = ba_catalog_moved_papers();
    return ba_catalog_read('provas/' . (isset($moved[$file]) ? $moved[$file] : $file) . '.json');
}

/** ItemFull de (file, id, v) ou 503 se faltar. */
function ba_catalog_item_full($file, $id, $v)
{
    $p = ba_catalog_paper($file);
    $k = $id . '@' . $v;
    if (!isset($p['items'][$k])) {
        error_log('[bomaluno] item em falta no catálogo: ' . $k . ' em ' . $file);
        ba_fail('catalogo_indisponivel', 'O catálogo de perguntas não está disponível neste momento.', 503);
    }
    return $p['items'][$k];
}

/** Forma de resposta de um item de escolha: 'parts', 'multi' ou 'single' (os restantes tipos: 'plain'). */
function ba_item_shape($full)
{
    if ($full['eval'] !== 'choice') {
        return 'plain';
    }
    $ui = isset($full['ui']) ? $full['ui'] : array();
    if (!empty($ui['parts'])) {
        return 'parts';
    }
    return !empty($ui['multi']) ? 'multi' : 'single';
}

/** Remove recursivamente qualquer campo que revele a solução (defesa em profundidade). */
function ba_strip_secrets($v)
{
    if (!is_array($v)) {
        return $v;
    }
    $out = array();
    foreach ($v as $k => $x) {
        if (is_string($k) && in_array($k, array('key', 'solutionHtml', 'criterionHtml', 'verdict', 'source'), true)) {
            continue;
        }
        $out[$k] = ba_strip_secrets($x);
    }
    return $out;
}

/** Item como é enviado ao navegador durante a tentativa: sem key, solutionHtml, criterionHtml nem veredicto. */
function ba_public_item($full, $pos, $paperHeader)
{
    return array(
        'pos' => (int)$pos,
        'id' => $full['id'],
        'v' => (int)$full['v'],
        'fmt' => $full['fmt'],
        'eval' => $full['eval'],
        'points' => ba_num($full['points']),
        'html' => isset($full['html']) ? $full['html'] : '',
        'ui' => isset($full['ui']) ? ba_strip_secrets($full['ui']) : null,
        'paper' => array(
            'label' => isset($paperHeader['label']) ? $paperHeader['label'] : '',
            'url' => isset($paperHeader['url']) ? $paperHeader['url'] : '',
        ),
        'topics' => isset($full['topics']) ? $full['topics'] : array(),
    );
}

function ba_num($x)
{
    $f = (float)$x;
    return floor($f) == $f ? (int)$f : $f;
}

/**
 * PONTO DE EXTENSÃO (cartão M3 · seleção). Escolhe automaticamente itens para uma tentativa.
 * Aqui a composição vem do pedido `start`; esta função fica vazia de propósito.
 * Contrato previsto: ba_select($owner, $subjectId, $mode, $criteria) devolve
 *   array('items' => array(array('id'=>..., 'v'=>...), ...), 'shortfall' => array(...alternativas...)).
 * Deve aplicar âmbito anual e integridade, depois escolhas do aluno, depois equilibrar cobertura/novidade/revisões,
 * evitar repetir famílias (mesmo id com v diferente) e nunca preencher com itens excluídos.
 */
function ba_select($owner, $subjectId, $mode, $criteria)
{
    return ba_estudo_select($owner, $subjectId, $mode, $criteria); // lib/modules/estudo.php
}
