<?php
/**
 * Configuração. Ordem de leitura (o primeiro ficheiro que existir é usado e sobrepõe-se aos valores por omissão):
 *   1. variável de ambiente BA_CONFIG (caminho de um ficheiro PHP que devolve um array);
 *   2. <base>/_dados/config.php (fora da exportação);
 *   3. valores por omissão.
 * <base> = pasta que contém _app/ (deriva de __DIR__: <base>/_app/bomaluno/lib).
 */

function ba_base_dir()
{
    return dirname(__DIR__, 3);
}

function ba_config_defaults()
{
    $base = ba_base_dir();
    return array(
        'enabled' => true,             // false => a API responde 503 e não toca na base
        'test_mode' => false,          // só em testes: permite relógio controlado. NUNCA em produção
        'dsn' => null,                 // null => SQLite em <data_dir>/bomaluno.sqlite
        'sqlite_wal' => true,          // SQLite: modo WAL (vários alunos ao mesmo tempo). false só se _dados estiver numa pasta de rede
        'user' => null,
        'pass' => null,
        'data_dir' => $base . '/_dados',
        'catalog_dir' => dirname(__DIR__), // <base>/_app/bomaluno
        'retention_days' => 90,
        'max_text_chars' => 20000,
        'max_body_bytes' => 65536,
        'max_items_per_attempt' => 120,
        'rate_ip_per_min' => 300,
        'rate_owner_per_min' => 240,
        'opportunistic_purge' => true, // purge() no máximo 1x por purge_interval, dentro de um pedido
        'purge_interval' => 86400,
        'purge_on_open' => true,       // rede de segurança: mesmo com opportunistic_purge=false, purga no pedido se o último purge for mais antigo que purge_interval
        'backup_keep_days' => 7,       // dias que as cópias *.pre-vN.bak ficam em _dados (1 a 30)
        'exam_year_rollover' => '08-01', // MM-DD (Europe/Lisbon): a partir desta data o «ano do exame» passa a ser o ano civil seguinte
        'allow_synthetic_simulation' => false, // só testes: aceita estruturas de simulação marcadas synthetic:true
        'plan_max_reviews' => 6,       // revisões devidas por dia no plano (as mais atrasadas primeiro; as outras ficam para outro dia)
        'plan_repeat_days' => 7,       // não repetir famílias vistas há menos de N dias (exceto revisões devidas)
        'progress_min_evidence' => 4,  // respostas corrigidas automaticamente (famílias distintas) para classificar um tema, em 2 sessões
        'progress_min_community_families' => 5, // famílias com o mínimo de participantes para mostrar a comparação com a comunidade
    );
}

function ba_config_include($file)
{
    $r = include $file;
    if (!is_array($r)) {
        throw new RuntimeException('O ficheiro de configuração tem de devolver um array.');
    }
    return $r;
}

function &ba_config_holder()
{
    static $h = array('cfg' => null);
    return $h;
}

/** Devolve a configuração (em cache por pedido). ba_config_reset() limpa a cache (testes). */
function ba_config()
{
    $h = &ba_config_holder();
    if ($h['cfg'] !== null) {
        return $h['cfg'];
    }
    $cfg = ba_config_defaults();
    $file = null;
    $env = getenv('BA_CONFIG');
    if ($env !== false && $env !== '') {
        if (!is_file($env)) {
            throw new RuntimeException('BA_CONFIG aponta para um ficheiro inexistente.');
        }
        $file = $env;
    } elseif (is_file(ba_base_dir() . '/_dados/config.php')) {
        $file = ba_base_dir() . '/_dados/config.php';
    }
    if ($file !== null) {
        $cfg = array_merge($cfg, ba_config_include($file));
    }
    // Limites de segurança (a política de privacidade promete no máximo 90 dias): nunca se ultrapassam.
    $cfg['retention_days'] = max(1, min(90, (int)$cfg['retention_days']));
    $cfg['backup_keep_days'] = max(1, min(30, (int)$cfg['backup_keep_days']));
    $h['cfg'] = $cfg;
    return $cfg;
}

function ba_config_reset()
{
    $h = &ba_config_holder();
    $h['cfg'] = null;
}
