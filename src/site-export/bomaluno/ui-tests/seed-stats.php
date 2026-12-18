<?php
// Estatísticas SINTÉTICAS de ensaio para o cenário 15 (dificuldade). Só corre em linha de comandos, com BA_CONFIG a apontar
// para a configuração do site de ensaio. Uso:  BA_CONFIG=<config.php> php seed-stats.php <pasta lib> <catalogo>
// Semeia 60 famílias de Física e Química A (15 por nível, 60 participantes qualificados cada) no esquema da ronda 5
// (ba_first_answers + ba_family_stats, com a versão da correção kh do catálogo) e, se existirem, nas tabelas antigas.
if (PHP_SAPI !== 'cli') { exit(1); }
$lib = $argv[1]; $cat = $argv[2];
require_once $lib . '/bootstrap.php';
if (empty(ba_config()['test_mode'])) { fwrite(STDERR, "recusado: só em test_mode\n"); exit(2); }
ba_db();
$idx = json_decode(file_get_contents($cat . '/disciplinas/11-fisica-e-quimica-a.json'), true);
$fam = array();
foreach ($idx['items'] as $it) {
    if ($it['eval'] === 'choice' && empty($it['excl']) && !isset($fam[$it['id']])) { $fam[$it['id']] = $it; }
    if (count($fam) >= 60) { break; }
}
$rates = array(0.9, 0.62, 0.38, 0.12); // fácil, intermédia, difícil, muito difícil (estáveis com a suavização da ronda 5)
$n = 60; $i = 0; $now = time();
$has = function ($t) { try { ba_val('SELECT COUNT(*) FROM ' . $t); return true; } catch (Exception $e) { return false; } };
$newT = $has('ba_first_answers') && $has('ba_family_stats'); $oldT = $has('ba_item_first') && $has('ba_item_stats');
foreach ($fam as $id => $it) {
    $rate = $rates[$i % 4]; $i++;
    $right = (int)round($n * $rate);
    for ($k = 0; $k < $n; $k++) {
        $o = 'seed' . substr(md5($id . $k), 0, 12);
        if ($newT) {
            ba_exec('INSERT INTO ba_first_answers (owner_id, family, subject, key_version, correct, attempt_id, pos, at, qualified, reason) VALUES (?,?,?,?,?,?,?,?,?,?)',
                array($o, $id, '11-fisica-e-quimica-a', $it['kh'], $k < $right ? 1 : 0, 'seedatt' . $k, 1, $now - 86400 * 3, 1, null));
        }
        if ($oldT) { ba_exec('INSERT INTO ba_item_first (owner_id, family, correct, at) VALUES (?,?,?,?)', array($o, $id, $k < $right ? 1 : 0, $now - 86400 * 3)); }
    }
    if ($newT) { ba_exec('INSERT INTO ba_family_stats (family, key_version, subject, participants, correct, updated_at) VALUES (?,?,?,?,?,?)', array($id, $it['kh'], '11-fisica-e-quimica-a', $n, $right, $now)); }
    if ($oldT) { ba_exec('INSERT INTO ba_item_stats (family, subject, participants, correct, updated_at) VALUES (?,?,?,?,?)', array($id, '11-fisica-e-quimica-a', $n, $right, $now)); }
}
echo 'famílias semeadas: ' . count($fam) . ' (esquema novo: ' . ($newT ? 'sim' : 'não') . ', antigo: ' . ($oldT ? 'sim' : 'não') . ")\n";
