<?php
// Correção numérica determinística (eval «numeric»): leitura robusta, tolerância, arredondamento, unidades, equivalências.

function ba_tn_item($rule)
{
    return array('eval' => 'numeric', 'key' => array('numeric' => $rule));
}

function ba_tn_grade($rule, $text)
{
    return ba_grade_item(ba_tn_item($rule), $text === null ? null : array('kind' => 'numeric', 'text' => $text));
}

/** Corre uma tabela de casos array(texto, veredicto, detail|null) e verifica o limite de 32 caracteres do detail. */
function ba_tn_table($name, $rule, $cases)
{
    foreach ($cases as $c) {
        $g = ba_tn_grade($rule, $c[0]);
        ba_eq($g, array($c[1], isset($c[2]) ? $c[2] : null), $name . ' «' . $c[0] . '»');
        if ($g[1] !== null) {
            ba_assert(preg_match_all('/./us', $g[1]) <= 32, 'detail demasiado longo: ' . $g[1]);
        }
    }
}

const BA_TN_UNREAD = 'não foi possível ler o número';

ba_test('numérica · equivalências 0,5 = 0.5 = 1/2 = 2/4 e brancos', function ($t) {
    $r = array('answers' => array(array('value' => 0.5)));
    ba_tn_table('meio', $r, array(
        array('0,5', 'correct'), array('0.5', 'correct'), array('1/2', 'correct'), array('2/4', 'correct'), array(' 0,50 ', 'correct'),
        array('1 / 2', 'correct'), array('= 0,5', 'correct'), array('0,6', 'wrong', 'fora da tolerância'),
        array("\u{2212}0,5", 'wrong', 'fora da tolerância'), array('', 'blank'), array('   ', 'blank'),
    ));
    $r2 = array('answers' => array(array('value' => '1/2'), array('value' => 0.5)));
    ba_tn_table('várias', $r2, array(array('0,5', 'correct'), array('1/2', 'correct'), array('0,25', 'wrong', 'fora da tolerância')));
    // sem resposta guardada ou de outro tipo
    ba_eq(ba_tn_grade($r, null), array('blank', null));
    ba_eq(ba_grade_item(ba_tn_item($r), array('kind' => 'text', 'text' => '0,5')), array('blank', null), 'texto num item numérico: em branco');
    // respostas alternativas (raízes)
    $roots = array('answers' => array(array('value' => 2), array('value' => -2)));
    ba_tn_table('raízes', $roots, array(array('2', 'correct'), array("\u{2212}2", 'correct'), array('-2,0', 'correct'), array('0', 'wrong', 'fora da tolerância')));
});

ba_test('numérica · texto ilegível ou ambíguo: errada com «não foi possível ler o número», nunca inventa', function ($t) {
    $r = array('answers' => array(array('value' => 0.5)));
    ba_tn_table('ilegível', $r, array(
        array('abc', 'wrong', BA_TN_UNREAD), array('0,5,5', 'wrong', BA_TN_UNREAD), array('1/0', 'wrong', BA_TN_UNREAD),
        array('x = 0,5', 'wrong', BA_TN_UNREAD), array('meio', 'wrong', BA_TN_UNREAD), array('2,,5', 'wrong', BA_TN_UNREAD),
        array('0,5?', 'wrong', BA_TN_UNREAD), array('1e400', 'wrong', BA_TN_UNREAD), array('3 x 10', 'wrong', BA_TN_UNREAD),
        array('3x10-2', 'wrong', BA_TN_UNREAD), array('0x10', 'wrong', BA_TN_UNREAD), array('1.000', 'wrong', BA_TN_UNREAD),
        array('0,', 'wrong', BA_TN_UNREAD), array(str_repeat('1', 70), 'wrong', BA_TN_UNREAD), array("\xff\xfe", 'wrong', BA_TN_UNREAD),
        array('NaN', 'wrong', BA_TN_UNREAD),
    ));
});

ba_test('numérica · tolerância absoluta e relativa (fronteira incluída)', function ($t) {
    $abs = array('answers' => array(array('value' => 9.8)), 'tolerance' => array('abs' => 0.1));
    ba_tn_table('abs', $abs, array(array('9,8', 'correct'), array('9,85', 'correct'), array('9,7', 'correct'), array('9,9', 'correct'),
        array('9,95', 'wrong', 'fora da tolerância'), array('9,6', 'wrong', 'fora da tolerância')));
    $rel = array('answers' => array(array('value' => 100)), 'tolerance' => array('rel' => 0.01));
    ba_tn_table('rel', $rel, array(array('99', 'correct'), array('101', 'correct'), array('100,5', 'correct'),
        array('101,5', 'wrong', 'fora da tolerância'), array('98', 'wrong', 'fora da tolerância')));
    $both = array('answers' => array(array('value' => 0.0)), 'tolerance' => array('abs' => 0.05, 'rel' => 0.01));
    ba_tn_table('zero', $both, array(array('0', 'correct'), array('0,04', 'correct'), array('-0,04', 'correct'), array('0,06', 'wrong', 'fora da tolerância')));
    $none = array('answers' => array(array('value' => 0.1)));
    ba_tn_table('exato', $none, array(array('0,1', 'correct'), array('0,10', 'correct'), array('0,11', 'wrong', 'fora da tolerância')));
});

ba_test('numérica · arredondamento obrigatório: 2 casas decimais e 3 algarismos significativos', function ($t) {
    $dec = array('answers' => array(array('value' => 3.14159)), 'rounding' => array('mode' => 'decimals', 'digits' => 2, 'required' => true));
    $casas = 'arredondamento pedido: 2 casas';
    ba_tn_table('2 casas', $dec, array(
        array('3,14', 'correct'), array('3.14', 'correct'), array('3,1', 'wrong', $casas), array('3,140', 'wrong', $casas),
        array('3,14159', 'wrong', $casas), array('3,142', 'wrong', $casas), array('3', 'wrong', $casas), array('314/100', 'wrong', $casas),
        array('3,15', 'wrong', 'fora da tolerância'), array('4,00', 'wrong', 'fora da tolerância'),
    ));
    $sig = array('answers' => array(array('value' => 0.0123456)), 'rounding' => array('mode' => 'sig', 'digits' => 3, 'required' => true));
    $alg = 'arredondamento: 3 alg. signif.';
    ba_tn_table('3 sig', $sig, array(
        array('0,0123', 'correct'), array('1,23×10^-2', 'correct'), array('1,23e-2', 'correct'), array('0,012', 'wrong', $alg),
        array('0,01235', 'wrong', $alg), array('1,2×10^-2', 'wrong', $alg), array('0,0133', 'wrong', 'fora da tolerância'),
    ));
    $int = array('answers' => array(array('value' => 1234)), 'rounding' => array('mode' => 'sig', 'digits' => 2, 'required' => true));
    ba_tn_table('inteiro 2 sig', $int, array(array('1200', 'correct'), array('1,2×10^3', 'correct'), array('1234', 'wrong', 'arredondamento: 2 alg. signif.'),
        array('1300', 'wrong', 'fora da tolerância')));
    // não obrigatório: o valor arredondado ou o exato servem; outro arredondamento não
    $soft = array('answers' => array(array('value' => 3.14159)), 'rounding' => array('mode' => 'decimals', 'digits' => 2, 'required' => false));
    ba_tn_table('não obrigatório', $soft, array(array('3,14', 'correct'), array('3,14159', 'correct'), array('3,1', 'wrong', 'fora da tolerância')));
    $softTol = array('answers' => array(array('value' => 3.14159)), 'rounding' => array('mode' => 'decimals', 'digits' => 2, 'required' => false),
        'tolerance' => array('abs' => 0.01));
    ba_tn_table('com tolerância', $softTol, array(array('3,15', 'correct'), array('3,13', 'correct'), array('3,1', 'wrong', 'fora da tolerância')));
});

ba_test('numérica · unidades: obrigatória, em falta, não reconhecida e conversão km/h → m/s', function ($t) {
    $r = array('answers' => array(array('value' => 10, 'unit' => 'm/s')),
        'units' => array('required' => true, 'accepted' => array('m/s' => 1, 'm s-1' => 1, 'km/h' => 0.2777777777777778)));
    ba_tn_table('obrigatória', $r, array(
        array('10 m/s', 'correct'), array('10m/s', 'correct'), array('10 m / s', 'correct'), array('10  m/s', 'correct'), array('10 m s-1', 'correct'),
        array('36 km/h', 'correct'), array("36\u{00A0}km/h", 'correct'), array('10', 'wrong', 'unidade em falta'),
        array('36 m/s', 'wrong', 'fora da tolerância'), array('10 m·s^-1', 'wrong', 'unidade não reconhecida'),
        array('10 kg', 'wrong', 'unidade não reconhecida'), array('10 M/S', 'wrong', 'unidade não reconhecida'),
        array('37 km/h', 'wrong', 'fora da tolerância'), array('', 'blank'),
    ));
    $opt = array('answers' => array(array('value' => 5, 'unit' => 'N')), 'units' => array('required' => false, 'accepted' => array('N' => 1, 'kN' => 1000)));
    ba_tn_table('opcional', $opt, array(array('5', 'correct'), array('5 N', 'correct'), array('0,005 kN', 'correct'), array('5 g', 'wrong', 'unidade não reconhecida'),
        array('6 N', 'wrong', 'fora da tolerância')));
    // unidade canónica da resposta aceita-se mesmo sem `units`; unidade inesperada não
    $plain = array('answers' => array(array('value' => 2.5, 'unit' => 'cm')));
    ba_tn_table('só unit', $plain, array(array('2,5 cm', 'correct'), array('2,5', 'correct'), array('2,5 m', 'wrong', 'unidade não reconhecida')));
    $nounit = array('answers' => array(array('value' => 2.5)));
    ba_tn_table('sem unidades', $nounit, array(array('2,5 m', 'correct'), array('2,5', 'correct')));
    // sobrescritos e minúsculas/maiúsculas na unidade
    $sq = array('answers' => array(array('value' => 4, 'unit' => 'm²')), 'units' => array('required' => true, 'accepted' => array('m^2' => 1, 'cm^2' => 0.0001)));
    ba_tn_table('m²', $sq, array(array("4 m\u{00B2}", 'correct'), array('4 m^2', 'correct'), array('40000 cm²', 'correct'), array('4 m', 'wrong', 'unidade não reconhecida')));
});

ba_test('numérica · notação científica nas várias grafias e negativos com sinal unicode', function ($t) {
    $big = array('answers' => array(array('value' => 300000000)), 'tolerance' => array('rel' => 0.01));
    ba_tn_table('grande', $big, array(
        array('3×10^8', 'correct'), array('3x10^8', 'correct'), array('3 × 10^8', 'correct'), array("3\u{00B7}10^8", 'correct'), array('3e8', 'correct'),
        array('3E8', 'correct'), array('3*10^8', 'correct'), array("3\u{00D7}10\u{2078}", 'correct'), array('3,0×10^8', 'correct'), array('3 x 10^{8}', 'correct'),
        array('3×10^(8)', 'correct'), array('300000000', 'correct'), array('300 000 000', 'correct'), array('3×10^-8', 'wrong', 'fora da tolerância'),
        array('3,1×10^8', 'wrong', 'fora da tolerância'),
    ));
    $small = array('answers' => array(array('value' => 0.0025)));
    ba_tn_table('pequeno', $small, array(
        array('2,5×10^-3', 'correct'), array('2.5e-3', 'correct'), array('0,0025', 'correct'), array("2,5 \u{00D7} 10\u{207B}\u{00B3}", 'correct'),
        array("2,5\u{00D7}10^\u{2212}3", 'correct'), array('25×10^-4', 'correct'), array('2,5x10-3', 'wrong', BA_TN_UNREAD), array('2,5e3', 'wrong', 'fora da tolerância'),
    ));
    $neg = array('answers' => array(array('value' => -0.03)));
    ba_tn_table('negativo', $neg, array(
        array("\u{2212}3,0 \u{00D7} 10^-2", 'correct'), array('-0,03', 'correct'), array("\u{2212}0,03", 'correct'), array("\u{2013}0,03", 'correct'),
        array('-3,0×10^(-2)', 'correct'), array("\u{2212}3,0 \u{00D7}10^{-2}", 'correct'), array("\u{FF0D}0,03", 'correct'), array("\u{2212}\u{2009}0,03", 'correct'),
        array('0,03', 'wrong', 'fora da tolerância'), array('+0,03', 'wrong', 'fora da tolerância'), array('-3', 'wrong', 'fora da tolerância'),
    ));
    $pl = array('answers' => array(array('value' => 6.626e-34)), 'tolerance' => array('rel' => 0.01));
    ba_tn_table('Planck', $pl, array(array("6,63\u{00D7}10\u{207B}\u{00B3}\u{2074}", 'correct'), array('6,63e-34', 'correct'), array('10^-34', 'wrong', 'fora da tolerância')));
    $p10 = array('answers' => array(array('value' => 0.001)));
    ba_tn_table('10^n', $p10, array(array('10^-3', 'correct'), array("10\u{207B}\u{00B3}", 'correct'), array('10^3', 'wrong', 'fora da tolerância')));
});

ba_test('numérica · separadores de milhar: aceites só quando inequívocos', function ($t) {
    $r = array('answers' => array(array('value' => 1500)));
    ba_tn_table('1500', $r, array(array('1 500', 'correct'), array('1500', 'correct'), array("1\u{00A0}500", 'correct'), array('1.500', 'wrong', BA_TN_UNREAD),
        array('1,5', 'wrong', 'fora da tolerância'), array('1,500', 'wrong', 'fora da tolerância')));
    $m = array('answers' => array(array('value' => 1500000)));
    ba_tn_table('milhões', $m, array(array('1.500.000', 'correct'), array('1 500 000', 'correct'), array('1,500,000', 'correct'), array('1.50.000', 'wrong', BA_TN_UNREAD)));
    $d = array('answers' => array(array('value' => 1234.5)));
    ba_tn_table('misto', $d, array(array('1.234,5', 'correct'), array('1,234.5', 'correct'), array('1234,5', 'correct'), array('1 234,5', 'correct'),
        array('1.23,5', 'wrong', BA_TN_UNREAD)));
    $e = array('answers' => array(array('value' => 1.414)));
    ba_tn_table('1,414', $e, array(array('1,414', 'correct'), array('1.4142', 'wrong', 'fora da tolerância')));
});

ba_test('numérica · frações e equivalências com tolerância', function ($t) {
    $r = array('answers' => array(array('value' => '3/4')));
    ba_tn_table('3/4', $r, array(array('3/4', 'correct'), array('6/8', 'correct'), array('0,75', 'correct'), array('3 /4', 'correct'), array('-3/4', 'wrong', 'fora da tolerância'),
        array('0,7', 'wrong', 'fora da tolerância')));
    $third = array('answers' => array(array('value' => '1/3')), 'tolerance' => array('abs' => 0.005));
    ba_tn_table('1/3', $third, array(array('1/3', 'correct'), array('0,33', 'correct'), array('0,3333', 'correct'), array('0,3', 'wrong', 'fora da tolerância')));
    ba_tn_table('1/3 sem tol', array('answers' => array(array('value' => '1/3'))), array(array('0,33', 'wrong', 'fora da tolerância'), array('1/3', 'correct')));
});

ba_test('numérica · regra inválida ou ausente nunca marca errada; autoavaliação intacta', function ($t) {
    ba_eq(ba_grade_item(array('eval' => 'numeric', 'key' => array()), array('kind' => 'numeric', 'text' => '1')), array('pending', null));
    ba_eq(ba_grade_item(array('eval' => 'numeric', 'key' => array('numeric' => array('answers' => array(array('value' => 'x'))))),
        array('kind' => 'numeric', 'text' => '1')), array('pending', null));
    ba_eq(ba_grade_item(array('eval' => 'numeric', 'key' => array('numeric' => array('answers' => array()))), array('kind' => 'numeric', 'text' => '1')), array('pending', null));
    // item com demonstração fica eval «self»: o texto numérico não é corrigido
    ba_eq(ba_grade_item(array('eval' => 'self', 'key' => array('numeric' => array('answers' => array(array('value' => 1)), 'demonstration' => true))),
        array('kind' => 'numeric', 'text' => '1')), array('blank', null));
    // os outros tipos de item não mudaram
    ba_eq(ba_grade_item(array('eval' => 'choice', 'key' => array('answer' => array('B'))), array('kind' => 'choice', 'sel' => array('B'))), array('correct', null));
});

ba_test('70 · revisão: regra sem unidades aceita o valor certo mesmo que o aluno escreva uma unidade', function ($t) {
    $item = array('eval' => 'numeric', 'key' => array('numeric' => array('answers' => array(array('value' => 2.5)))));
    ba_eq(ba_grade_item($item, array('kind' => 'numeric', 'text' => '2,5 m'))[0], 'correct');
    ba_eq(ba_grade_item($item, array('kind' => 'numeric', 'text' => '2,6 m'))[0], 'wrong');
    $half = array('eval' => 'numeric', 'key' => array('numeric' => array('answers' => array(array('value' => 0.5)))));
    ba_eq(ba_grade_item($half, array('kind' => 'numeric', 'text' => '1/2 kg'))[0], 'correct');
    // com unidades definidas continua a exigir uma unidade aceite
    $u = array('eval' => 'numeric', 'key' => array('numeric' => array('answers' => array(array('value' => 2.5, 'unit' => 'm'))), 'units' => array('required' => true, 'accepted' => array('m' => 1))));
    ba_eq(ba_grade_item($u, array('kind' => 'numeric', 'text' => '2,5 kg'))[0], 'wrong');
});
