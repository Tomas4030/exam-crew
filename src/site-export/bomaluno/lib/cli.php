<?php
/**
 * Utilitário de linha de comandos:  php lib/cli.php purge | migrate | status | stats-rebuild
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
        // Reconstrói ba_item_first/ba_item_stats (dificuldade) a partir das tentativas entregues. Só imprime totais.
        ba_db();
        $r = ba_stats_rebuild();
        echo 'tentativas entregues lidas: ' . $r['attempts'] . "\nfamílias: " . $r['families'] . "\nparticipações (primeiras respostas): " . $r['participants'] . "\nacertos à primeira: " . $r['correct'] . "\n";
        break;
    default:
        fwrite(STDERR, "Uso: php lib/cli.php purge|migrate|status|stats-rebuild\n");
        exit(1);
}
