<?php
/**
 * Bom Aluno · despachante JSON. Ponto de entrada: <base>treino/api.php faz require deste ficheiro.
 *   POST  Content-Type: application/json + X-Requested-With: bomaluno  (escritas)
 *   GET   só leituras (state, review, history)
 * Resposta: sempre JSON com `ok`; em erro, `error` (código estável) e `message` (PT-PT).
 * Os testes definem BA_NO_RUN e chamam ba_handle() diretamente.
 */
require_once __DIR__ . '/bootstrap.php';

/** Tabela de ações. `owner` => exige X-BA-Visitor. Novos módulos (M3-M5) acrescentam linhas aqui. */
function ba_routes()
{
    $core = array(
        'visitor' => array('methods' => array('POST'), 'owner' => false, 'fn' => 'ba_act_visitor'),
        'start' => array('methods' => array('POST'), 'owner' => true, 'retry' => true, 'fn' => 'ba_act_start'),
        'save' => array('methods' => array('POST'), 'owner' => true, 'retry' => true, 'fn' => 'ba_act_save'),
        'deliver' => array('methods' => array('POST'), 'owner' => true, 'retry' => true, 'fn' => 'ba_act_deliver'),
        'selfassess' => array('methods' => array('POST'), 'owner' => true, 'fn' => 'ba_act_selfassess'),
        'state' => array('methods' => array('GET', 'POST'), 'owner' => true, 'fn' => 'ba_act_state'),
        'review' => array('methods' => array('GET', 'POST'), 'owner' => true, 'fn' => 'ba_act_review'),
        'history' => array('methods' => array('GET', 'POST'), 'owner' => true, 'fn' => 'ba_act_history'),
    );
    foreach ($GLOBALS['ba_module_routes'] as $name => $def) {
        if (isset($core[$name])) {
            throw new RuntimeException('ação repetida: ' . $name);
        }
        $core[$name] = $def;
    }
    return $core;
}

/**
 * @param array $req method, query, headers (chaves em minúsculas), body (string), ip
 * @return array array(status, corpo, cabeçalhos)
 */
function ba_handle($req)
{
    try {
        $cfg = ba_config();
        if (empty($cfg['enabled'])) {
            // Desativado: não abre a base de dados nem cria pastas. Só fecha à web a que já existir (tem o config.php).
            ba_close_data_dir($cfg['data_dir']);
            return array(503, ba_error_body('desativado', 'O treino está temporariamente indisponível. Tenta mais tarde.'), array('Retry-After' => '3600'));
        }
        $method = strtoupper(isset($req['method']) ? $req['method'] : 'GET');
        $query = (isset($req['query']) && is_array($req['query'])) ? $req['query'] : array();
        $hdr = isset($req['headers']) ? $req['headers'] : array();
        $ip = isset($req['ip']) ? $req['ip'] : '0.0.0.0';
        $action = (isset($query['a']) && is_string($query['a'])) ? $query['a'] : '';
        $routes = ba_routes();
        if (!isset($routes[$action])) {
            ba_fail('acao_desconhecida', 'Ação desconhecida.', 404);
        }
        $route = $routes[$action];
        if (!in_array($method, $route['methods'], true)) {
            ba_fail('metodo_invalido', 'Método não permitido.', 405, array(), array('Allow' => implode(', ', $route['methods'])));
        }
        $input = $query;
        if ($method === 'POST') {
            $ct = isset($hdr['content-type']) ? strtolower($hdr['content-type']) : '';
            if (strpos($ct, 'application/json') !== 0) {
                ba_fail('tipo_invalido', 'O pedido tem de ser JSON.', 415);
            }
            if (!isset($hdr['x-requested-with']) || $hdr['x-requested-with'] !== 'bomaluno') {
                ba_fail('cabecalho_em_falta', 'Pedido não autorizado.', 400);
            }
            $body = isset($req['body']) ? (string)$req['body'] : '';
            if (strlen($body) > (int)$cfg['max_body_bytes']
                || (isset($hdr['content-length']) && (int)$hdr['content-length'] > (int)$cfg['max_body_bytes'])) {
                ba_fail('corpo_demasiado_grande', 'O pedido é demasiado grande.', 413);
            }
            $input = array();
            if (trim($body) !== '') {
                $input = json_decode($body, true);
                if (!is_array($input)) {
                    ba_fail('json_invalido', 'O pedido não é JSON válido.', 400);
                }
            }
        }
        $now = ba_now();
        ba_db();
        ba_rate_limit('ip:' . $ip, $cfg['rate_ip_per_min'], $now);
        $ctx = array('owner' => null, 'in' => $input, 'query' => $query, 'now' => $now, 'ip' => $ip,
            'token' => isset($hdr['x-ba-visitor']) ? (string)$hdr['x-ba-visitor'] : '');
        if ($route['owner']) {
            $ctx['owner'] = ba_resolve_owner($ctx);
            ba_rate_limit('owner:' . $ctx['owner']['id'], $cfg['rate_owner_per_min'], $now);
            ba_exec('UPDATE ba_owners SET last_seen = ? WHERE id = ?', array($now, $ctx['owner']['id']));
        }
        $run = function () use ($route, $ctx) {
            return call_user_func($route['fn'], $ctx);
        };
        $res = empty($route['retry']) ? $run() : ba_retry_conflict($run);
        $out = array_merge(array('ok' => true), $res);
        try {
            ba_maybe_purge($now);
        } catch (Exception $e) {
            error_log('[bomaluno] falha na limpeza: ' . get_class($e));
        }
        return array(200, $out, array());
    } catch (BaError $e) {
        return array($e->status, ba_error_body($e->errCode, $e->getMessage(), $e->extra), $e->headers);
    } catch (Throwable $e) {
        // Sem stack trace nem conteúdo do aluno na resposta nem no registo.
        error_log('[bomaluno] erro interno: ' . get_class($e) . ' ' . (int)$e->getCode());
        return array(500, ba_error_body('erro_interno', 'Ocorreu um erro interno. Tenta de novo daqui a pouco.'), array());
    }
}

function ba_run_http()
{
    @ini_set('display_errors', '0');
    try {
        $req = ba_request_from_globals();
    } catch (Throwable $e) {
        ba_send(500, ba_error_body('erro_interno', 'Ocorreu um erro interno.'));
        return;
    }
    $r = ba_handle($req);
    ba_send($r[0], $r[1], $r[2]);
}

if (!defined('BA_NO_RUN')) {
    ba_run_http();
}
