<?php
/**
 * Gera o catálogo de exemplo (formato C3) em tests/fixtures/catalogo/. Dados inventados.
 * Uso: php tests/fixtures/build_fixture.php
 * Provas: 635 1.ª fase (v1), 635 2.ª fase, 635 1.ª fase v2 (mesma família do item 1), 639 1.ª fase.
 */
$out = __DIR__ . '/catalogo';
@mkdir($out . '/disciplinas', 0777, true);
@mkdir($out . '/provas', 0777, true);

function opts($letters, $prefix)
{
    $r = array();
    foreach ($letters as $l) {
        $r[] = array('l' => $l, 'html' => '<p>' . $prefix . ' ' . $l . '</p>');
    }
    return $r;
}

function mk($id, $v, $paperFile, $paperKey, $year, $phase, $group, $number, $eval, $points, $ui, $key, $anchorBase, $fmt = 'escolha', $excl = array())
{
    $anchor = $anchorBase . '#pergunta-' . $number;
    $html = '<p>Enunciado ' . $id . ' v' . $v . ' (pergunta ' . $number . ').</p>';
    $index = array(
        'id' => $id, 'v' => $v, 'paper' => $paperKey, 'file' => $paperFile, 'year' => $year, 'phase' => $phase,
        'kind' => 'exame', 'group' => $group, 'number' => $number, 'topics' => array('t1'), 'grade' => 12,
        'fmt' => $fmt, 'eval' => $eval, 'excl' => $excl, 'points' => $points, 'anchor' => $anchor,
    );
    $index['rev'] = substr(sha1(json_encode(array($html, $ui, $key, $v))), 0, 10);
    $full = $index;
    $full['html'] = $html;
    $full['ui'] = $ui;
    $full['key'] = $key;
    $full['solutionHtml'] = '<p>SOLUCAO-SECRETA-' . $id . '-v' . $v . '</p>';
    $full['criterionHtml'] = '<p>CRITERIO-SECRETO-' . $id . '-v' . $v . '</p>';
    $full['source'] = array('url' => $anchor, 'label' => 'Prova ' . $year . ', pergunta ' . $number);
    return array($index, $full);
}

$papers = array();   // file => array(header, items)
$index = array();    // subject => items

function put(&$papers, &$index, $subject, $file, $header, $pair)
{
    if (!isset($papers[$file])) {
        $papers[$file] = array('paper' => $header, 'items' => array());
    }
    $papers[$file]['items'][$pair[0]['id'] . '@' . $pair[0]['v']] = $pair[1];
    $index[$subject][] = $pair[0];
}

// --- Matemática A 635 · 1.ª fase (v1)
$S = '12-matematica-a';
$f1 = 'exame-635-2026-1-fase';
$k1 = 'exame|12|635|2026|1-fase';
$h1 = array('key' => $k1, 'label' => 'Exame 635 · 2026 · 1.ª fase', 'url' => '/exercicios/12-ano/matematica-a/2026-1-fase/', 'year' => 2026, 'phase' => '1-fase', 'code' => '635');
$base1 = $h1['url'];
$args = function ($id, $v, $num, $eval, $pts, $ui, $key, $fmt = 'escolha', $excl = array()) use ($f1, $k1, $base1) {
    return mk($id, $v, $f1, $k1, 2026, '1-fase', 'grupo_i', $num, $eval, $pts, $ui, $key, $base1, $fmt, $excl);
};
$abcd = array('A', 'B', 'C', 'D');
put($papers, $index, $S, $f1, $h1, $args('baFX0001', 1, 1, 'choice', 8, array('options' => opts($abcd, 'Opção'), 'multi' => false, 'parts' => null), array('answer' => array('B'))));
put($papers, $index, $S, $f1, $h1, $args('baFX0002', 1, 2, 'choice', 8, array('options' => opts($abcd, 'Opção'), 'multi' => true, 'parts' => null), array('answer' => array('A', 'C'))));
put($papers, $index, $S, $f1, $h1, $args('baFX0003', 1, 3, 'choice', 10, array('options' => array(), 'multi' => false, 'parts' => array(
    array('n' => '2.1', 'options' => opts($abcd, 'Parte 2.1'), 'multi' => false),
    array('n' => '2.2', 'options' => opts($abcd, 'Parte 2.2'), 'multi' => false),
)), array('parts' => array('2.1' => array('B'), '2.2' => array('C')))));
put($papers, $index, $S, $f1, $h1, $args('baFX0004', 1, 4, 'tf', 6, array('statements' => array(
    array('l' => 'A', 'html' => '<p>Afirmação A</p>'), array('l' => 'B', 'html' => '<p>Afirmação B</p>'), array('l' => 'C', 'html' => '<p>Afirmação C</p>'))),
    array('answer' => array('A' => 'V', 'B' => 'F', 'C' => 'V'))));
put($papers, $index, $S, $f1, $h1, $args('baFX0005', 1, 5, 'pairs', 6, array(
    'slots' => array(array('id' => 'A', 'html' => '<p>Linha A</p>'), array('id' => 'B', 'html' => '<p>Linha B</p>'), array('id' => 'C', 'html' => '<p>Linha C</p>')),
    'values' => array(array('l' => '1', 'html' => '<p>Valor 1</p>'), array('l' => '2', 'html' => '<p>Valor 2</p>'), array('l' => '3', 'html' => '<p>Valor 3</p>'))),
    array('answer' => array('A' => '2', 'B' => '3', 'C' => '1'))));
put($papers, $index, $S, $f1, $h1, $args('baFX0006', 1, 6, 'order', 8, array('items' => opts($abcd, 'Passo')), array('answer' => array('C', 'A', 'B', 'D'))));
put($papers, $index, $S, $f1, $h1, $args('baFX0007', 1, 7, 'excluded', 5, array('options' => array(), 'multi' => false, 'parts' => null), null, 'escolha', array('figura_em_falta')));
put($papers, $index, $S, $f1, $h1, $args('baFX0008', 1, 8, 'self', 15, array('lines' => 12, 'paper' => true), null, 'escrita'));

// --- Matemática A 635 · 2.ª fase: 14 itens de escolha simples (chave A)
$f2 = 'exame-635-2026-2-fase';
$k2 = 'exame|12|635|2026|2-fase';
$h2 = array('key' => $k2, 'label' => 'Exame 635 · 2026 · 2.ª fase', 'url' => '/exercicios/12-ano/matematica-a/2026-2-fase/', 'year' => 2026, 'phase' => '2-fase', 'code' => '635');
for ($i = 1; $i <= 14; $i++) {
    $id = sprintf('baFX01%02d', $i);
    put($papers, $index, $S, $f2, $h2, mk($id, 1, $f2, $k2, 2026, '2-fase', 'grupo_i', $i, 'choice', 5,
        array('options' => opts($abcd, 'Opção'), 'multi' => false, 'parts' => null), array('answer' => array('A')), $h2['url']));
}

// --- Matemática A 635 · 1.ª fase, versão 2 (mesma família do item baFX0001, chave diferente)
$f3 = 'exame-635-2026-1-fase-v2';
$h3 = array('key' => $k1, 'label' => 'Exame 635 · 2026 · 1.ª fase (versão 2)', 'url' => '/exercicios/12-ano/matematica-a/2026-1-fase-v2/', 'year' => 2026, 'phase' => '1-fase', 'code' => '635');
put($papers, $index, $S, $f3, $h3, mk('baFX0001', 2, $f3, $k1, 2026, '1-fase', 'grupo_i', 1, 'choice', 8,
    array('options' => opts($abcd, 'Opção'), 'multi' => false, 'parts' => null), array('answer' => array('C')), $h3['url']));

// --- Português 639 · 1.ª fase: composição (papel) e uma escolha
$S2 = '12-portugues';
$f4 = 'exame-639-2026-1-fase';
$k4 = 'exame|12|639|2026|1-fase';
$h4 = array('key' => $k4, 'label' => 'Exame 639 · 2026 · 1.ª fase', 'url' => '/exercicios/12-ano/portugues/2026-1-fase/', 'year' => 2026, 'phase' => '1-fase', 'code' => '639');
put($papers, $index, $S2, $f4, $h4, mk('baFX0201', 1, $f4, $k4, 2026, '1-fase', 'grupo_iii', 1, 'self', 40,
    array('lines' => 30, 'paper' => true), null, $h4['url'], 'escrita'));
put($papers, $index, $S2, $f4, $h4, mk('baFX0202', 1, $f4, $k4, 2026, '1-fase', 'grupo_i', 2, 'choice', 5,
    array('options' => opts($abcd, 'Opção'), 'multi' => false, 'parts' => null), array('answer' => array('D')), $h4['url']));

// --- Química 142 (lotes A/B): temas qa/qb elegíveis, qc fora do programa 2027; itens mistos; simulação sintética de 2027
$S3 = '12-quimica';
$f5 = 'exame-142-2026-1-fase';
$k5 = 'exame|12|142|2026|1-fase';
$h5 = array('key' => $k5, 'label' => 'Exame 142 · 2026 · 1.ª fase', 'url' => '/exercicios/12-ano/quimica/2026-1-fase/', 'year' => 2026, 'phase' => '1-fase', 'code' => '142');
$mkq = function ($id, $num, $eval, $pts, $topics, $ui, $key, $fmt) use ($f5, $k5, $h5) {
    $p = mk($id, 1, $f5, $k5, 2026, '1-fase', 'grupo_i', $num, $eval, $pts, $ui, $key, $h5['url'], $fmt);
    $p[0]['topics'] = $topics;
    $p[1]['topics'] = $topics;
    return $p;
};
$tq = array(array('qa'), array('qb'));
for ($i = 1; $i <= 8; $i++) {
    put($papers, $index, $S3, $f5, $h5, $mkq(sprintf('baFX03%02d', $i), $i, 'choice', 8, $tq[$i % 2], array('options' => opts($abcd, 'Opção'), 'multi' => false, 'parts' => null), array('answer' => array('A')), 'escolha'));
}
put($papers, $index, $S3, $f5, $h5, $mkq('baFX0309', 9, 'choice', 8, array('qa', 'qc'), array('options' => opts($abcd, 'Opção'), 'multi' => false, 'parts' => null), array('answer' => array('A')), 'escolha'));
put($papers, $index, $S3, $f5, $h5, $mkq('baFX0310', 10, 'choice', 8, array('qc'), array('options' => opts($abcd, 'Opção'), 'multi' => false, 'parts' => null), array('answer' => array('A')), 'escolha'));
for ($i = 11; $i <= 14; $i++) {
    put($papers, $index, $S3, $f5, $h5, $mkq(sprintf('baFX03%02d', $i), $i, 'self', 20, $tq[$i % 2], array('lines' => 12, 'paper' => true), null, 'escrita'));
}
put($papers, $index, $S3, $f5, $h5, $mkq('baFX0315', 15, 'numeric', 12, array('qa'), array('numeric' => true, 'units' => null),
    array('numeric' => array('answers' => array(array('value' => 2.5)), 'tolerance' => array('abs' => 0.01))), 'escrita'));

$simQuimica = array('version' => 1, 'synthetic' => true, 'durationMin' => 90, 'toleranceMin' => 5, 'totalPoints' => 100,
    'scale' => array('max' => 20, 'decimals' => 1), 'materials' => array('Calculadora (ensaio)'),
    'groups' => array(
        array('id' => 'g1', 'label' => 'Grupo I', 'slots' => array(
            array('id' => 'a1', 'points' => 8, 'fmt' => 'escolha', 'eval' => array('choice'), 'topics' => array('qa', 'qb')),
            array('id' => 'a2', 'points' => 8, 'fmt' => 'escolha', 'eval' => array('choice'), 'topics' => array('qa', 'qb')),
            array('id' => 'a3', 'points' => 8, 'fmt' => 'escolha', 'eval' => array('choice'), 'topics' => array('qa', 'qb')),
            array('id' => 'a4', 'points' => 8, 'fmt' => 'escolha', 'eval' => array('choice'), 'topics' => array('qa', 'qb')))),
        array('id' => 'g2', 'label' => 'Grupo II', 'choose' => array('answer' => 2, 'ifMore' => 'first'), 'slots' => array(
            array('id' => 'b1', 'points' => 20, 'fmt' => 'escrita', 'eval' => array('self')),
            array('id' => 'b2', 'points' => 20, 'fmt' => 'escrita', 'eval' => array('self')),
            array('id' => 'b3', 'points' => 20, 'fmt' => 'escrita', 'eval' => array('self')))),
        array('id' => 'g3', 'label' => 'Grupo III', 'slots' => array(
            array('id' => 'c1', 'points' => 12, 'fmt' => 'escrita', 'eval' => array('numeric')),
            array('id' => 'c2', 'points' => 8, 'fmt' => 'escolha', 'eval' => array('choice')),
            array('id' => 'c3', 'points' => 8, 'fmt' => 'escolha', 'eval' => array('choice')),
            array('id' => 'c4', 'points' => 8, 'fmt' => 'escolha', 'eval' => array('choice')))),
    ),
    'bestOf' => array('count' => 2, 'from' => array('c2', 'c3', 'c4')));
$programs = array(
    '635' => array('years' => array(
        '2026' => array('year' => 2026, 'status' => 'treino_validado', 'approvedAt' => '2026-05-01T00:00:00Z', 'fromSnapshot' => false, 'rulesVersion' => 'fx0000000026',
            'eligibleTopics' => array('t1'), 'excludedTopics' => array(), 'simulation' => null, 'simulationCheck' => null),
        '2027' => array('year' => 2027, 'status' => 'treino_validado', 'approvedAt' => '2026-12-01T00:00:00Z', 'fromSnapshot' => false, 'rulesVersion' => 'fx0000000027',
            'eligibleTopics' => array('t1'), 'excludedTopics' => array(), 'simulation' => null, 'simulationCheck' => null),
    )),
    '142' => array('years' => array(
        '2025' => array('year' => 2025, 'status' => 'treino_validado', 'approvedAt' => '2025-06-01T00:00:00Z', 'fromSnapshot' => true, 'rulesVersion' => 'fx1420000025',
            'eligibleTopics' => array('qa'), 'excludedTopics' => array(), 'simulation' => null, 'simulationCheck' => null),
        '2026' => array('year' => 2026, 'status' => 'treino_validado', 'approvedAt' => '2026-05-01T00:00:00Z', 'fromSnapshot' => false, 'rulesVersion' => 'fx1420000026',
            'eligibleTopics' => array('qa', 'qb', 'qc'), 'excludedTopics' => array(), 'simulation' => null, 'simulationCheck' => null),
        '2027' => array('year' => 2027, 'status' => 'simulacao_validada', 'approvedAt' => '2026-12-01T00:00:00Z', 'fromSnapshot' => false, 'rulesVersion' => 'fx1420000027',
            'eligibleTopics' => array('qa', 'qb'), 'excludedTopics' => array('qc'), 'simulation' => $simQuimica,
            'simulationCheck' => array('ok' => true, 'possible' => 11, 'problems' => array())),
    )),
);

// --- escrita
$flags = JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT;
foreach ($papers as $file => $p) {
    file_put_contents($out . '/provas/' . $file . '.json', json_encode($p, $flags));
}
$subjects = array(
    array('id' => $S, 'grade' => 12, 'slug' => 'matematica-a', 'name' => 'Matemática A', 'code' => '635', 'url' => '/exercicios/12-ano/matematica-a/', 'indexFile' => 'disciplinas/' . $S . '.json'),
    array('id' => $S2, 'grade' => 12, 'slug' => 'portugues', 'name' => 'Português', 'code' => '639', 'url' => '/exercicios/12-ano/portugues/', 'indexFile' => 'disciplinas/' . $S2 . '.json'),
    array('id' => $S3, 'grade' => 12, 'slug' => 'quimica', 'name' => 'Química', 'code' => '142', 'url' => '/exercicios/12-ano/quimica/', 'indexFile' => 'disciplinas/' . $S3 . '.json'),
);
file_put_contents($out . '/catalogo.json', json_encode(array(
    'v' => 1, 'generatedAt' => '2026-12-17T00:00:00Z', 'catalogVersion' => 'fx-2026-12-17', 'subjects' => $subjects,
    'programs' => $programs,
), $flags));
foreach ($index as $sid => $items) {
    $sub = null;
    foreach ($subjects as $s) {
        if ($s['id'] === $sid) {
            $sub = $s;
        }
    }
    file_put_contents($out . '/disciplinas/' . $sid . '.json', json_encode(array(
        'subject' => $sub,
        'topics' => $sid === $S3
            ? array(array('id' => 'qa', 'title' => 'Tema QA', 'theme' => 'Química', 'grade' => 12, 'url' => $sub['url'] . 'qa/'),
                array('id' => 'qb', 'title' => 'Tema QB', 'theme' => 'Química', 'grade' => 12, 'url' => $sub['url'] . 'qb/'),
                array('id' => 'qc', 'title' => 'Tema QC', 'theme' => 'Química', 'grade' => 12, 'url' => $sub['url'] . 'qc/'))
            : array(array('id' => 't1', 'title' => 'Tema 1', 'theme' => 'Tema', 'grade' => 12, 'url' => $sub['url'] . 'tema-1/')),
        'items' => $items,
    ), $flags));
}
echo "Fixture gerado em $out\n";
