<?php
/**
 * Utilitário de linha de comandos (só CLI):
 *   php lib/export-relatos.php                      relatos públicos em JSON (formato fixo v:1) para o ExamCrew
 *   php lib/export-relatos.php --desde=<unix|ISO>   só relatos a partir dessa data
 *   php lib/export-relatos.php --contadores         contadores diários agregados (sem dados pessoais)
 *   php lib/export-relatos.php --inscricao-confirmada=N [--disciplina=ID] [--dia=AAAA-MM-DD]
 *                                                   regista inscrições confirmadas (ação manual do responsável)
 * Não imprime respostas de alunos. Os relatos nunca incluem o identificador interno do dono.
 */
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
require_once __DIR__ . '/bootstrap.php';
if (empty(ba_config()['enabled'])) {
    fwrite(STDERR, "Funcionalidade desativada (enabled => false).\n");
    exit(2);
}
$opt = array();
foreach (array_slice($argv, 1) as $a) {
    if (preg_match('/^--([a-z-]+)(?:=(.*))?$/', $a, $m)) {
        $opt[$m[1]] = isset($m[2]) ? $m[2] : true;
    }
}
ba_db();
if (isset($opt['inscricao-confirmada'])) {
    $n = (int)$opt['inscricao-confirmada'];
    $subject = isset($opt['disciplina']) ? (string)$opt['disciplina'] : '';
    $day = isset($opt['dia']) ? (string)$opt['dia'] : gmdate('Y-m-d', ba_now());
    if ($n < 1 || $n > 100000 || !preg_match('/^[A-Za-z0-9._-]{0,64}$/', $subject) || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $day)) {
        fwrite(STDERR, "Argumentos inválidos.\n");
        exit(1);
    }
    ba_com_confirm_signups($n, $subject, $day);
    echo "registado\n";
    exit(0);
}
if (isset($opt['contadores'])) {
    echo ba_json_encode(ba_com_counters()) . "\n";
    exit(0);
}
$since = 0;
if (isset($opt['desde']) && is_string($opt['desde'])) {
    $since = is_numeric($opt['desde']) ? (int)$opt['desde'] : (int)strtotime($opt['desde']);
}
echo ba_json_encode(ba_reports_export($since)) . "\n";
