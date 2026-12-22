<?php
/**
 * Utilitário de linha de comandos:  php lib/cli.php purge | migrate | status | stats-rebuild | stats-suspects [--json] | regrade [--dry-run] [--json]
 *   php lib/cli.php diagnostico [--rede] [--json]   confere a configuração sem mostrar credenciais (também com enabled => false)
 *   php lib/cli.php email-teste --para=ENDEREÇO     envia UMA mensagem de teste pelo adaptador configurado
 *   php lib/cli.php copia                           cópia de segurança da base SQLite em _dados/
 * Não imprime conteúdo de respostas.
 */
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
require_once __DIR__ . '/bootstrap.php';
$cmd = isset($argv[1]) ? $argv[1] : '';
require_once __DIR__ . '/diagnostico.php';
if ($cmd === 'diagnostico') {
    $list = ba_diag(in_array('--rede', $argv, true));
    $bad = count(array_filter($list, function ($x) {
        return $x['level'] === 'erro';
    }));
    if (in_array('--json', $argv, true)) {
        echo json_encode(array('errors' => $bad, 'checks' => $list), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT) . "\n";
    } else {
        $mark = array('ok' => 'OK       ', 'desligado' => 'DESLIGADO', 'aviso' => 'AVISO    ', 'erro' => 'ERRO     ');
        foreach ($list as $x) {
            echo $mark[$x['level']] . '  ' . $x['area'] . ': ' . $x['text'] . "\n";
        }
        echo $bad === 0 ? "Sem erros.\n" : 'Erros a corrigir: ' . $bad . "\n";
    }
    exit($bad === 0 ? 0 : 3);
}
if ($cmd === 'copia') { // antes do «enabled»: com o site parado também se copia; e sem ba_db(), que migrava
    try {
        $r = ba_backup_copy(ba_now());
    } catch (Throwable $e) {
        fwrite(STDERR, 'A cópia falhou: ' . ($e instanceof PDOException ? 'a base não a deixou fazer (SQLite 3.27 ou mais, espaço e permissões)' : $e->getMessage()) . "\n");
        exit(1);
    }
    $keep = (int)ba_config()['backup_keep_days'];
    echo 'cópia verificada: ' . basename($r['file']) . ' (' . $r['bytes'] . " bytes)\n";
    echo 'respostas escritas deixadas de fora, por fazerem ' . (int)ba_config()['retention_days'] . ' dias dentro do prazo da cópia: ' . $r['text_left_out'] . "\n";
    echo empty(ba_config()['enabled'])
        ? 'ATENÇÃO: com enabled => false o purge não corre. Se o site ficar parado, apague esta cópia à mão ao fim de ' . $keep . " dias.\n"
        : 'O purge apaga-a ao fim de ' . $keep . " dias.\n";
    echo 'Guarde outra fora do servidor e apague-a também ao fim de ' . $keep . " dias.\n";
    exit(0);
}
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
    case 'email-teste':
        $to = null;
        foreach (array_slice($argv, 2) as $a) {
            if (strpos($a, '--para=') === 0) {
                $to = ba_acc_norm_email(substr($a, 7));
            }
        }
        $ad = (string)ba_acc_cfg('mail_adapter');
        if ($to === null) {
            fwrite(STDERR, "Uso: php lib/cli.php email-teste --para=ENDEREÇO\n");
            exit(1);
        }
        if ($ad !== 'smtp' && $ad !== 'mail') {
            fwrite(STDERR, "Não há envio configurado (mail_adapter): nada foi enviado.\n");
            exit(1);
        }
        $ok = ba_acc_mail($to, 'Teste de email do Bom Aluno', "Olá,\n\nSe recebeste esta mensagem, o envio de emails do Bom Aluno está a funcionar.\n", ba_now());
        echo $ok ? "Aceite pelo servidor. Confirme que chegou e que não foi para o spam.\n" : "O envio falhou. Corra «php lib/cli.php diagnostico --rede» para ver a etapa.\n";
        exit($ok ? 0 : 1);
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
        fwrite(STDERR, "Uso: php lib/cli.php purge|migrate|status|diagnostico [--rede] [--json]|email-teste --para=ENDEREÇO|copia|stats-rebuild|stats-suspects [--json]|regrade [--dry-run] [--json]\n");
        exit(1);
}
