<?php
/**
 * Bom Aluno · arranque. Carrega as bibliotecas. Não toca na base de dados.
 * Compatível com PHP 7.4 a 8.3 (sem match, enums, readonly, argumentos nomeados, nullsafe).
 *
 * Módulos (lib/modules/*.php, por ordem do nome): cada um acrescenta as suas ações com ba_register_routes(),
 * sem alterar api.php. As migrações de cada módulo ficam em lib/migrations/NNN_*.php (números reservados no
 * docs/bom-aluno/PROGRESSO.md).
 */
$GLOBALS['ba_module_routes'] = array();

/** @param array $routes ação => array('methods' => [...], 'owner' => bool, 'fn' => nome da função) */
function ba_register_routes($routes)
{
    foreach ($routes as $name => $def) {
        if (isset($GLOBALS['ba_module_routes'][$name])) {
            throw new RuntimeException('ação repetida: ' . $name);
        }
        $GLOBALS['ba_module_routes'][$name] = $def;
    }
}

foreach (array('config', 'clock', 'http', 'db', 'catalog', 'grading', 'retention', 'attempts') as $ba_f) {
    require_once __DIR__ . '/' . $ba_f . '.php';
}
$ba_modules = glob(__DIR__ . '/modules/*.php');
if ($ba_modules) {
    sort($ba_modules);
    foreach ($ba_modules as $ba_f) {
        require_once $ba_f;
    }
}
unset($ba_f, $ba_modules);
