<?php
/**
 * Catálogo de teste do módulo de estudo (formato C3), gerado em $dir. Dados inventados.
 *  12-matematica-a (635): programa treino_validado, temas elegíveis a1 e g1; 26 itens utilizáveis + 1 excluído.
 *  12-fisica (615): sem programa; 3 de escolha, 4 de escrita e 1 excluído (tema f1).
 *  12-portugues (639): programa simulacao_validada.
 * Chave certa dos itens de escolha: A.
 */
function ba_es_write($path, $data)
{
    if (!is_dir(dirname($path))) {
        mkdir(dirname($path), 0777, true);
    }
    file_put_contents($path, json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
}

function ba_es_make_catalog($dir)
{
    $subjects = array(
        array('id' => '12-matematica-a', 'grade' => 12, 'slug' => 'matematica-a', 'name' => 'Matemática A', 'code' => '635', 'url' => '/exercicios/12-ano/matematica-a/', 'indexFile' => 'disciplinas/12-matematica-a.json'),
        array('id' => '12-fisica', 'grade' => 12, 'slug' => 'fisica', 'name' => 'Física', 'code' => '615', 'url' => '/exercicios/12-ano/fisica/', 'indexFile' => 'disciplinas/12-fisica.json'),
        array('id' => '12-portugues', 'grade' => 12, 'slug' => 'portugues', 'name' => 'Português', 'code' => '639', 'url' => '/exercicios/12-ano/portugues/', 'indexFile' => 'disciplinas/12-portugues.json'),
    );
    $tp = function ($id, $theme) {
        return array('id' => $id, 'title' => 'Tema ' . $id, 'theme' => $theme, 'grade' => 12, 'url' => '/t/' . $id . '/');
    };
    // [id, [temas], fmt, ficheiro, ano, excluído]
    $mat = array(
        array('baES0001', array('a1'), 'escolha', 'prova-2025', 2025, false),
        array('baES0002', array('a1'), 'escolha', 'prova-2025', 2025, false),
        array('baES0003', array('a2'), 'escolha', 'prova-2025', 2025, false),
        array('baES0004', array('g1'), 'escolha', 'prova-2025', 2025, false),
        array('baES0005', array('p1'), 'escolha', 'prova-2025', 2025, false),
        array('baES0006', array('a1'), 'escrita', 'prova-2025', 2025, false),
        array('baES0007', array('a2'), 'escrita', 'prova-2025', 2025, false),
        array('baES0008', array('a1'), 'escolha', 'prova-2025', 2025, true),
        array('baES0011', array('a1'), 'escolha', 'prova-2026', 2026, false),
        array('baES0012', array('a2'), 'escolha', 'prova-2026', 2026, false),
        array('baES0013', array('g1'), 'escolha', 'prova-2026', 2026, false),
        array('baES0014', array('p1'), 'escolha', 'prova-2026', 2026, false),
        array('baES0015', array('a1'), 'escolha', 'prova-2026', 2026, false),
        array('baES0016', array('g1'), 'escolha', 'prova-2026', 2026, false),
        array('baES0020', array('x1'), 'escolha', 'prova-2026', 2026, false),
    );
    $cyc = array('a1', 'a2', 'g1', 'p1');
    for ($i = 21; $i <= 32; $i++) {
        $mat[] = array('baES00' . $i, array($cyc[$i % 4]), 'escolha', 'prova-2024', 2024, false);
    }
    $fis = array();
    for ($i = 1; $i <= 3; $i++) {
        $fis[] = array('baFI000' . $i, array('f1'), 'escolha', 'fis-2026', 2026, false);
    }
    for ($i = 4; $i <= 7; $i++) {
        $fis[] = array('baFI000' . $i, array('f1'), 'escrita', 'fis-2026', 2026, false);
    }
    $fis[] = array('baFI0008', array('f1'), 'escolha', 'fis-2026', 2026, true);
    $por = array(
        array('baPO0001', array('l1'), 'escolha', 'por-2026', 2026, false),
        array('baPO0002', array('l1'), 'escolha', 'por-2026', 2026, false),
    );
    $data = array(
        '12-matematica-a' => array($mat, array($tp('a1', 'Álgebra'), $tp('a2', 'Álgebra'), $tp('g1', 'Geometria'), $tp('p1', 'Probabilidades'), $tp('x1', 'Outros'))),
        '12-fisica' => array($fis, array($tp('f1', 'Mecânica'))),
        '12-portugues' => array($por, array($tp('l1', 'Leitura'))),
    );
    $codes = array('12-matematica-a' => '635', '12-fisica' => '615', '12-portugues' => '639');
    $papers = array();
    foreach ($data as $sid => $d) {
        $index = array();
        $n = 0;
        foreach ($d[0] as $r) {
            $n++;
            $ev = $r[5] ? 'excluded' : ($r[2] === 'escrita' ? 'self' : 'choice');
            $ix = array('id' => $r[0], 'v' => 1, 'paper' => 'exame|12|' . $codes[$sid] . '|' . $r[4] . '|1-fase', 'file' => $r[3], 'year' => $r[4],
                'phase' => '1-fase', 'kind' => 'exame', 'group' => 'grupo_i', 'number' => $n, 'topics' => $r[1], 'grade' => 12,
                'fmt' => $r[2], 'eval' => $ev, 'excl' => $r[5] ? array('incompleto') : array(), 'points' => 5, 'anchor' => '/x#p' . $n, 'rev' => 'r' . $n);
            $full = $ix;
            $full['html'] = '<p>Enunciado ' . $r[0] . '</p>';
            $full['ui'] = $ev === 'self' ? array('lines' => 10, 'paper' => true)
                : array('options' => array(array('l' => 'A', 'html' => 'a'), array('l' => 'B', 'html' => 'b'), array('l' => 'C', 'html' => 'c')), 'multi' => false, 'parts' => null);
            $full['key'] = $ev === 'choice' ? array('answer' => array('A')) : null;
            $full['solutionHtml'] = '<p>SOLUCAO-SECRETA-' . $r[0] . '</p>';
            $full['criterionHtml'] = '<p>CRITERIO-SECRETO-' . $r[0] . '</p>';
            $full['source'] = array('url' => '/x', 'label' => 'x');
            $index[] = $ix;
            if (!isset($papers[$r[3]])) {
                $papers[$r[3]] = array('paper' => array('key' => $ix['paper'], 'label' => 'Prova ' . $r[4], 'url' => '/p/', 'year' => $r[4]), 'items' => array());
            }
            $papers[$r[3]]['items'][$r[0] . '@1'] = $full;
        }
        $sub = null;
        foreach ($subjects as $s) {
            if ($s['id'] === $sid) {
                $sub = $s;
            }
        }
        ba_es_write($dir . '/disciplinas/' . $sid . '.json', array('subject' => $sub, 'topics' => $d[1], 'items' => $index));
    }
    foreach ($papers as $file => $p) {
        ba_es_write($dir . '/provas/' . $file . '.json', $p);
    }
    ba_es_write($dir . '/catalogo.json', array('v' => 1, 'catalogVersion' => 'es-1', 'subjects' => $subjects, 'programs' => array(
        '635' => array('year' => 2027, 'status' => 'treino_validado', 'eligibleTopics' => array('a1', 'g1')),
        '639' => array('year' => 2027, 'status' => 'simulacao_validada', 'eligibleTopics' => array('l1')),
    )));
}
