<?php
/**
 * Utilitário de linha de comandos (só CLI):
 *   php lib/export-relatos.php                      relatos públicos em JSON (formato fixo v:1) para o ExamCrew
 *   php lib/export-relatos.php --desde=<unix|ISO>   só relatos a partir dessa data
 *   php lib/export-relatos.php --contadores         contadores diários agregados (sem dados pessoais)
 *   php lib/export-relatos.php --inscricao-confirmada=N [--disciplina=ID] [--dia=AAAA-MM-DD]
 *                                                   regista inscrições confirmadas (ação manual do responsável)
 *   php lib/export-relatos.php --inscricoes [--desde=AAAA-MM-DD] [--ate=AAAA-MM-DD] [--csv|--json]
 *                                                   treinos, convites vistos, cliques e inscrições por disciplina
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
/** Dia real em AAAA-MM-DD (recusa 2027-02-31). */
function ba_cli_day($v)
{
    return is_string($v) && preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $v, $m) && checkdate((int)$m[2], (int)$m[3], (int)$m[1]);
}
ba_db();
if (isset($opt['inscricoes'])) {
    $from = isset($opt['desde']) ? $opt['desde'] : null;
    $to = isset($opt['ate']) ? $opt['ate'] : null;
    if (($from !== null && !ba_cli_day($from)) || ($to !== null && !ba_cli_day($to))) {
        fwrite(STDERR, "As datas têm de estar na forma AAAA-MM-DD.\n");
        exit(1);
    }
    $r = ba_com_signup_report($from, $to);
    if (isset($opt['json'])) {
        echo ba_json_encode($r) . "\n";
        exit(0);
    }
    $csv = isset($opt['csv']);
    $line = function ($cells) use ($csv) {
        if ($csv) {
            echo implode(';', array_map(function ($c) {
                return preg_match('/[;"\r\n]/', (string)$c) ? '"' . str_replace('"', '""', $c) . '"' : $c;
            }, $cells)) . "\r\n";
            return;
        }
        echo implode('  ', array_map(function ($c, $i) {
            $w = $i === 0 ? 40 : 11;
            $n = preg_match_all('/./us', (string)$c, $m);
            return $i === 0 ? $c . str_repeat(' ', max(0, $w - $n)) : str_repeat(' ', max(0, $w - $n)) . $c;
        }, $cells, array_keys($cells))) . "\n";
    };
    if ($csv) {
        echo "\xEF\xBB\xBF"; // o Excel só reconhece os acentos com a marca UTF-8
    }
    $line(array('Disciplina', 'Treinos', 'Convites', 'Cliques', 'Inscrições'));
    foreach ($r['subjects'] as $s) {
        $line(array($s['name'] . ($s['subject'] !== '' ? ' (' . $s['subject'] . ')' : ''), $s['delivered'], $s['seen'], $s['clicks'], $s['confirmed']));
    }
    $line(array('Total', $r['total']['delivered'], $r['total']['seen'], $r['total']['clicks'], $r['total']['confirmed']));
    exit(0);
}
if (isset($opt['inscricao-confirmada'])) {
    $n = (int)$opt['inscricao-confirmada'];
    $subject = isset($opt['disciplina']) ? (string)$opt['disciplina'] : '';
    $day = isset($opt['dia']) ? (string)$opt['dia'] : gmdate('Y-m-d', ba_now());
    if ($n < 1 || $n > 100000 || !preg_match('/^[A-Za-z0-9._-]{0,64}$/', $subject) || !ba_cli_day($day)) {
        fwrite(STDERR, "Argumentos inválidos.\n");
        exit(1);
    }
    if ($subject !== '') {
        $subject = ba_subject_current($subject);
        if (!in_array($subject, array_column(ba_catalog_root()['subjects'], 'id'), true)) {
            fwrite(STDERR, "A disciplina não existe no catálogo; nada foi registado.\n"); // um erro de escrita perdia o total
            exit(1);
        }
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
