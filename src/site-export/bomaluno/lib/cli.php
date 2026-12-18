<?php
/**
 * Utilitário de linha de comandos:  php lib/cli.php purge | migrate | status | stats-rebuild | stats-suspects [--json] | regrade [--dry-run] [--json]
 * Não imprime conteúdo de respostas.
 */
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
require_once __DIR__ . '/bootstrap.php';
$cmd = isset($argv[1]) ? $argv[1] : '';
if (empty(ba_config()['enabled'])) {
    fwrite(STDERR, "Funcionalidade desativada (enabled => false).\n");
    exit(2);
}
switch ($cmd) {
    case 'purge':
        $r = ba_purge();
        echo 'texto eliminado (linhas): ' . $r['text_rows'] . "\nrascunhos expirados: " . $r['drafts_expired'] . "\ncópias .bak apagadas: " . $r['backups_deleted'] . "\n";
        // MySQL/MariaDB: o InnoDB mantém páginas libertadas até serem reutilizadas; reconstruir a tabela do texto liberta-as.
        if ($r['text_rows'] > 0 && ba_driver() === 'mysql') {
            try {
                ba_db()->query('OPTIMIZE TABLE ba_answer_text')->fetchAll();
                echo "OPTIMIZE TABLE ba_answer_text: feito\n";
            } catch (Exception $e) {
                fwrite(STDERR, "OPTIMIZE TABLE ba_answer_text falhou (" . get_class($e) . "); corra-o à mão.\n");
            }
        }
        break;
    case 'migrate':
        ba_db();
        echo 'schema_version: ' . ba_meta_get('schema_version') . "\n";
        break;
    case 'status':
        ba_db();
        echo 'schema_version: ' . ba_meta_get('schema_version') . "\nlast_purge: " . ba_meta_get('last_purge') . "\n";
        break;
    case 'stats-rebuild':
        // Reconstrói ba_first_answers/ba_family_stats/ba_owner_quality (dificuldade) a partir das tentativas entregues. Só imprime totais.
        ba_db();
        $r = ba_stats_rebuild();
        echo 'tentativas entregues lidas: ' . $r['attempts'] . "\nfamílias: " . $r['families'] . "\nparticipações (primeiras respostas): " . $r['participants'] . "\nacertos à primeira: " . $r['correct'] . "\n";
        break;
    case 'regrade':
        // Retificações (C15): volta a corrigir as posições cuja versão da correção mudou no catálogo. Só imprime totais e ids.
        $flags = array_slice($argv, 2);
        $dry = in_array('--dry-run', $flags, true);
        ba_db();
        $r = ba_regrade_run($dry);
        if (in_array('--json', $flags, true)) {
            echo json_encode($r, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT) . "\n";
            break;
        }
        echo ($dry ? "ENSAIO (nada foi alterado)\n" : '') . 'posições verificadas: ' . $r['checked'] . "\nposições com correção alterada: " . $r['changed']
            . "\nanuladas (void): " . $r['voided'] . "\ntentativas retificadas: " . $r['attemptsChanged'] . "\nversões da correção atualizadas: " . $r['keyUpdates']
            . "\nfamílias afetadas: " . $r['families'] . "\n";
        if ($r['missing'] > 0) {
            echo 'posições sem catálogo (não verificadas): ' . $r['missing'] . ' (disciplinas: ' . implode(', ', array_keys($r['missingSubjects'])) . ")\n";
        }
        if ($r['pendingRecoveryRuns'] > 0) {
            echo 'execuções anteriores por concluir: ' . $r['pendingRecoveryRuns'] . " (uma execução real reconstrói as estatísticas)\n";
        }
        if ($r['recoveredRuns'] > 0) {
            echo 'recuperação: ' . $r['recoveredRuns'] . " execução(ões) anterior(es) por concluir; estatísticas reconstruídas por completo\n";
        }
        foreach ($r['items'] as $it) {
            echo '  ' . $it['itemId'] . '@' . $it['v'] . ': ' . $it['positions'] . ' posições em ' . $it['attemptsTotal'] . ' tentativas, ' . $it['changed'] . " com veredicto novo\n";
        }
        break;
    case 'stats-suspects':
        // Famílias com taxa bruta extrema (≤ 0,05 ou ≥ 0,98 com o mínimo atingido): rever a chave.
        ba_db();
        $list = ba_stats_suspects();
        if (in_array('--json', array_slice($argv, 2), true)) {
            echo json_encode(array('min' => ba_stats_min(), 'suspects' => $list), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT) . "\n";
            break;
        }
        echo 'famílias suspeitas: ' . count($list) . "\n";
        foreach ($list as $x) {
            echo '  ' . $x['subject'] . ' ' . $x['family'] . ' versão ' . $x['keyVersion'] . ': ' . $x['correct'] . ' de ' . $x['participants'] . " acertaram à primeira\n";
        }
        break;
    default:
        fwrite(STDERR, "Uso: php lib/cli.php purge|migrate|status|stats-rebuild|stats-suspects [--json]|regrade [--dry-run] [--json]\n");
        exit(1);
}
