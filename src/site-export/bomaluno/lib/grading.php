<?php
/**
 * Correção automática. Funções puras: comparam a resposta guardada com a `key` da versão do item.
 * Veredictos: correct | wrong | blank | pending | paper.
 * Sem pontuação parcial (não prevista): tf/pairs/order tudo-ou-nada; parts só é correta se todas as partes o forem
 * (guarda «x de y» apenas como informação). Escrita/papel nunca é «wrong»: fica pending (texto) ou paper (papel).
 */

function ba_letters($arr)
{
    $out = array();
    if (is_array($arr)) {
        foreach ($arr as $x) {
            if (is_string($x) || is_int($x)) {
                $s = strtoupper(trim((string)$x));
                if ($s !== '') {
                    $out[$s] = true;
                }
            }
        }
    }
    $k = array_keys($out);
    sort($k, SORT_STRING);
    return $k;
}

function ba_map_norm($m)
{
    $out = array();
    if (is_array($m)) {
        foreach ($m as $k => $v) {
            if ((is_string($v) || is_int($v)) && (string)$v !== '') {
                $out[(string)$k] = (string)$v;
            }
        }
    }
    return $out;
}

/**
 * Versão da correção de um item do catálogo (C14): o `kh` (impressão de {eval, key}); sem `kh` (exportação antiga), o `rev`.
 * Aceita uma entrada do índice ou um ItemFull. Nunca é enviada ao navegador antes da entrega.
 */
function ba_item_key_version($item)
{
    if (isset($item['kh']) && is_string($item['kh']) && $item['kh'] !== '') {
        return $item['kh'];
    }
    return isset($item['rev']) ? (string)$item['rev'] : '';
}

/** Tipos de pergunta corrigidos automaticamente (os únicos que a retificação e as estatísticas tocam). */
function ba_auto_evals()
{
    return array('choice', 'tf', 'pairs', 'order', 'numeric');
}

/**
 * @param array $item  ItemFull (eval, key)
 * @param array|null $ans  array('kind'=>..., 'sel'|'map'|'seq'|'text'...) ou null
 * @return array array(verdict, detail|null)
 */
function ba_grade_item($item, $ans)
{
    $eval = $item['eval'];
    $kind = $ans ? $ans['kind'] : 'blank';
    $key = isset($item['key']) ? $item['key'] : null;

    if ($eval === 'self') {
        if ($kind === 'paper') {
            return array('paper', null);
        }
        if ($kind === 'text' && isset($ans['text']) && trim($ans['text']) !== '') {
            return array('pending', null);
        }
        return array('blank', null);
    }
    if ($eval === 'excluded' || !is_array($key)) {
        // não devia chegar aqui (recusado no início); nunca marcar como errada
        return array('pending', null);
    }

    if ($eval === 'numeric') {
        if (!isset($key['numeric']) || !is_array($key['numeric'])) {
            return array('pending', null); // sem regra: nunca errada
        }
        return ba_num_grade($key['numeric'], $ans);
    }

    if ($eval === 'choice') {
        if (isset($key['parts']) && is_array($key['parts'])) {
            $sel = ($kind === 'parts' && isset($ans['sel']) && is_array($ans['sel'])) ? $ans['sel'] : array();
            $total = count($key['parts']);
            $ok = 0;
            $any = false;
            foreach ($key['parts'] as $pn => $expected) {
                $given = isset($sel[$pn]) ? ba_letters($sel[$pn]) : array();
                if ($given) {
                    $any = true;
                }
                if ($given === ba_letters($expected)) {
                    $ok++;
                }
            }
            if (!$any) {
                return array('blank', null);
            }
            return array($ok === $total ? 'correct' : 'wrong', $ok . ' de ' . $total);
        }
        $given = ($kind === 'choice' && isset($ans['sel'])) ? ba_letters($ans['sel']) : array();
        if (!$given) {
            return array('blank', null);
        }
        return array($given === ba_letters(isset($key['answer']) ? $key['answer'] : array()) ? 'correct' : 'wrong', null);
    }

    if ($eval === 'tf' || $eval === 'pairs') {
        $want = ba_map_norm(isset($key['answer']) ? $key['answer'] : array());
        $given = (($kind === 'tf' || $kind === 'pairs') && isset($ans['map'])) ? ba_map_norm($ans['map']) : array();
        if (!$given) {
            return array('blank', null);
        }
        $ok = 0;
        foreach ($want as $k => $v) {
            if (isset($given[$k]) && strtoupper($given[$k]) === strtoupper($v)) {
                $ok++;
            }
        }
        $all = ($ok === count($want)) && count($given) === count($want);
        return array($all ? 'correct' : 'wrong', $ok . ' de ' . count($want));
    }

    if ($eval === 'order') {
        $want = array();
        foreach (isset($key['answer']) ? $key['answer'] : array() as $x) {
            $want[] = strtoupper(trim((string)$x));
        }
        $given = array();
        if ($kind === 'order' && isset($ans['seq']) && is_array($ans['seq'])) {
            foreach ($ans['seq'] as $x) {
                $given[] = strtoupper(trim((string)$x));
            }
        }
        if (!$given) {
            return array('blank', null);
        }
        return array($given === $want ? 'correct' : 'wrong', null);
    }

    return array('pending', null);
}

// --- correção numérica determinística (eval «numeric») -----------------------------------------------------------------------
// Sem IA nem heurísticas que inventem: lê o número com regras fixas, compara com a NumRule e, na dúvida, dá «errada» com
// «não foi possível ler o número». Os `detail` cabem em 32 caracteres (coluna ba_attempt_items.detail).
//
// NumRule = { answers:[{value:number|"p/q", unit?}], tolerance?:{abs?, rel?}, rounding?:{mode:"decimals"|"sig", digits, required},
//             units?:{required, accepted:{unidade: fator para a unidade canónica}}, demonstration? }
//  - rel é uma FRAÇÃO do valor esperado (0,01 = 1 %). abs e rel somam-se por máximo. Sempre se aceita um erro relativo de 1e-9
//    (representação de vírgula flutuante).
//  - Sem tolerância, o valor tem de coincidir com a resposta esperada (ou com ela arredondada, se houver `rounding`).
//  - rounding.required = true: o aluno tem de ESCREVER o número com as casas decimais / algarismos significativos pedidos
//    (3,10 e não 3,1). Com required = false, o arredondamento só define o valor de referência alternativo.
//  - Unidade: só se aceita a unidade canónica da resposta ou as listadas em units.accepted (comparação exata depois de
//    normalizar espaços, sinais e sobrescritos: «m s-1» só equivale a «m/s» se constar de accepted).
//  - Com conversão de unidade (fator != 1) o arredondamento escrito não é verificado (só o valor, com a tolerância).

const BA_NUM_DETAIL_UNREADABLE = 'não foi possível ler o número';

function ba_num_superscripts($s)
{
    $map = array("\u{2070}" => '0', "\u{00B9}" => '1', "\u{00B2}" => '2', "\u{00B3}" => '3', "\u{2074}" => '4', "\u{2075}" => '5',
        "\u{2076}" => '6', "\u{2077}" => '7', "\u{2078}" => '8', "\u{2079}" => '9', "\u{207A}" => '+', "\u{207B}" => '-');
    return preg_replace_callback('/[\x{207A}\x{207B}]?[\x{2070}\x{00B9}\x{00B2}\x{00B3}\x{2074}-\x{2079}]+/u', function ($m) use ($map) {
        return '^' . strtr($m[0], $map);
    }, $s);
}

/** Normaliza espaços, sinais, barra de fração e sobrescritos. Devolve null se o texto não for UTF-8 válido. */
function ba_num_norm_text($s)
{
    if (!is_string($s) || !preg_match('//u', $s)) {
        return null;
    }
    $s = preg_replace('/[\x{00A0}\x{1680}\x{2000}-\x{200B}\x{202F}\x{205F}\x{3000}\x{FEFF}\t\r\n]/u', ' ', $s);
    $s = preg_replace('/[\x{2212}\x{2013}\x{2014}\x{2012}\x{2010}\x{2011}\x{FE63}\x{FF0D}]/u', '-', $s);
    $s = str_replace(array("\u{FF0B}", "\u{2044}", "\u{2215}"), array('+', '/', '/'), $s);
    $s = ba_num_superscripts($s);
    return trim($s);
}

/** Normaliza uma unidade para comparação exata (maiúsculas contam). */
function ba_num_unit_norm($u)
{
    $u = ba_num_norm_text((string)$u);
    if ($u === null) {
        return '';
    }
    $u = preg_replace('/[\x{22C5}\x{00B7}\x{2219}\*]/u', "\u{00B7}", $u);
    $u = str_replace(array("\u{03BC}", "\u{2126}"), array("\u{00B5}", "\u{03A9}"), $u);
    $u = preg_replace('/\s*([\/\x{00B7}\^])\s*/u', '$1', $u);
    $u = preg_replace('/\s+/u', ' ', $u);
    return trim($u);
}

/** Valida e decompõe um símbolo numérico simples (sem sinal, expoente nem unidade). Devolve null se ambíguo ou inválido. */
function ba_num_token($tok)
{
    $tok = str_replace(' ', '', $tok);
    if (!preg_match('/^[\d.,]+$/', $tok)) {
        return null;
    }
    $int = $tok;
    $dec = '';
    $hasDec = false;
    $seps = array();
    preg_match_all('/[.,]/', $tok, $mm);
    $seps = $mm[0];
    if (count($seps) === 0) {
        $int = $tok;
    } elseif (count($seps) === 1) {
        $pos = strcspn($tok, '.,');
        $left = substr($tok, 0, $pos);
        $right = substr($tok, $pos + 1);
        if ($right === '') {
            return null;
        }
        if ($seps[0] === '.' && preg_match('/^[1-9]\d{0,2}$/', $left) && strlen($right) === 3) {
            return null; // «1.000»: milhar ou decimal? Ambíguo: não se adivinha.
        }
        $int = $left;
        $dec = $right;
        $hasDec = true;
    } else {
        $last = $seps[count($seps) - 1];
        $first = $seps[0];
        $allSame = count(array_unique($seps)) === 1;
        if ($allSame) {
            // «1.000.000»: só pode ser agrupamento de milhares
            if (!preg_match('/^\d{1,3}(?:[.,]\d{3})+$/', $tok)) {
                return null;
            }
            $int = preg_replace('/[.,]/', '', $tok);
        } else {
            // «1.234,56» / «1,234.56»: o último é o decimal; os anteriores, todos iguais, agrupam milhares
            $g = $first;
            $d = $last;
            if ($g === $d || !preg_match('/^\d{1,3}(?:' . preg_quote($g, '/') . '\d{3})+' . preg_quote($d, '/') . '\d+$/', $tok)) {
                return null;
            }
            $parts = explode($d, $tok);
            $int = str_replace($g, '', $parts[0]);
            $dec = $parts[1];
            $hasDec = true;
        }
    }
    if ($int === '' ) {
        $int = '0';
    }
    $digits = ltrim($int . $dec, '0');
    $sigMax = $digits === '' ? 1 : strlen($digits);
    $sigMin = $hasDec ? $sigMax : ($digits === '' ? 1 : max(1, strlen(rtrim($digits, '0'))));
    return array('int' => $int, 'dec' => $dec, 'decimals' => strlen($dec), 'sigMin' => $sigMin, 'sigMax' => $sigMax);
}

/**
 * Lê a resposta do aluno. Devolve array('blank'=>true) (vazia), null (não legível/ambíguo) ou
 * array(value, decimals, sigMin, sigMax, fraction, unit|null).
 */
function ba_num_parse($text)
{
    $s = ba_num_norm_text($text);
    if ($s === null) {
        return null;
    }
    if ($s === '') {
        return array('blank' => true);
    }
    if (ba_strlen($s) > 64) {
        return null;
    }
    $s = preg_replace('/^[=\x{2248}]\s*/u', '', $s);
    $sign = 1;
    if (preg_match('/^([+-])\s*/', $s, $m)) {
        $sign = $m[1] === '-' ? -1 : 1;
        $s = substr($s, strlen($m[0]));
    }
    $res = array('fraction' => false, 'decimals' => 0, 'sigMin' => 1, 'sigMax' => 1);
    $rest = null;
    if (preg_match('/^(\d+)\s*\/\s*(\d+)(?![\d.,\^])(.*)$/su', $s, $m)) {
        if ((float)$m[2] == 0.0 || strlen($m[1]) > 15 || strlen($m[2]) > 15) {
            return null;
        }
        $res['value'] = $sign * ((float)$m[1] / (float)$m[2]);
        $res['fraction'] = true;
        $rest = $m[3];
    } else {
        $exp = 0;
        $mant = null;
        if (preg_match('/^10\s*\^/', $s)) {
            $mant = array('int' => '1', 'dec' => '', 'decimals' => 0, 'sigMin' => 1, 'sigMax' => 1);
            $rest = $s;
            $pow10only = true;
        } else {
            if (!preg_match('/^(\d{1,3}(?: \d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)*|[.,]\d+)(.*)$/su', $s, $m)) {
                return null;
            }
            $mant = ba_num_token($m[1]);
            if ($mant === null) {
                return null;
            }
            $rest = $m[2];
            $pow10only = false;
        }
        $expRe = '\s*(?:\^|\*\*)\s*\{?\(?\s*([+-]?)\s*(\d{1,3})\s*\)?\}?';
        if ($pow10only) {
            if (!preg_match('/^10' . $expRe . '(.*)$/su', $rest, $e)) {
                return null;
            }
            $exp = (int)$e[2] * ($e[1] === '-' ? -1 : 1);
            $rest = $e[3];
        } elseif (preg_match('/^\s*[xX\x{00D7}\x{22C5}\x{00B7}\x{2219}\*]\s*10(.*)$/su', $rest, $e0)) {
            if (!preg_match('/^' . $expRe . '(.*)$/su', $e0[1], $e)) {
                return null; // «3 x 10» ou «3x10-2»: não se interpreta
            }
            $exp = (int)$e[2] * ($e[1] === '-' ? -1 : 1);
            $rest = $e[3];
        } elseif (preg_match('/^[eE]([+-]?\d{1,3})(?!\d)(.*)$/su', $rest, $e)) {
            $exp = (int)$e[1];
            $rest = $e[2];
        }
        if (abs($exp) > 300) {
            return null;
        }
        $res['value'] = $sign * (float)($mant['int'] . '.' . ($mant['dec'] === '' ? '0' : $mant['dec']) . 'e' . $exp);
        $res['decimals'] = max(0, $mant['decimals'] - $exp);
        $res['sigMin'] = $mant['sigMin'];
        $res['sigMax'] = $mant['sigMax'];
    }
    $unit = trim($rest);
    if (substr($unit, -1) === '.') {
        $unit = rtrim(substr($unit, 0, -1));
    }
    if ($unit === '') {
        $res['unit'] = null;
    } else {
        if (!preg_match('/^[\p{L}\x{00B0}%\x{00B5}\x{03BC}\x{03A9}\x{2126}][\p{L}\p{N}\x{00B0}%\x{00B5}\x{03BC}\x{03A9}\x{2126}\/\^\.\x{00B7}\x{22C5}\*\-+() ]*$/u', $unit)) {
            return null;
        }
        $res['unit'] = ba_num_unit_norm($unit);
    }
    if (!is_finite($res['value'])) {
        return null;
    }
    return $res;
}

/** Valor esperado: número, ou «p/q», ou decimal em texto. null se inválido. */
function ba_num_expected($v)
{
    if (is_int($v) || is_float($v)) {
        return is_finite((float)$v) ? (float)$v : null;
    }
    if (!is_string($v)) {
        return null;
    }
    $v = trim($v);
    if (preg_match('/^([+-]?\d+)\s*\/\s*(\d+)$/', $v, $m) && (float)$m[2] != 0.0) {
        return (float)$m[1] / (float)$m[2];
    }
    if (preg_match('/^[+-]?(\d+(\.\d+)?|\.\d+)([eE][+-]?\d+)?$/', $v)) {
        return (float)$v;
    }
    return null;
}

function ba_num_round($x, $mode, $digits)
{
    if ($mode === 'sig') {
        if ($x == 0.0) {
            return 0.0;
        }
        $m = (int)floor(log10(abs($x)));
        return round($x, (int)$digits - 1 - $m);
    }
    return round($x, (int)$digits);
}

function ba_num_unit_scale($x, $mode, $digits)
{
    if ($mode === 'sig') {
        return $x == 0.0 ? 0.0 : pow(10, floor(log10(abs($x))) - (int)$digits + 1);
    }
    return pow(10, -(int)$digits);
}

function ba_num_detail_rounding($mode, $digits)
{
    $d = (int)$digits;
    if ($mode === 'sig') {
        return 'arredondamento: ' . $d . ' alg. signif.';
    }
    return 'arredondamento pedido: ' . $d . ($d === 1 ? ' casa' : ' casas');
}

/** Margem de comparação em torno do valor esperado $a. */
function ba_num_margin($a, $tol)
{
    $abs = isset($tol['abs']) && is_numeric($tol['abs']) ? max(0.0, (float)$tol['abs']) : 0.0;
    $rel = isset($tol['rel']) && is_numeric($tol['rel']) ? max(0.0, (float)$tol['rel']) : 0.0;
    $m = max($abs, $rel * abs($a), 1e-9 * abs($a));
    return $a == 0.0 ? max($m, 1e-12) : $m * (1 + 1e-9); // folga de vírgula flutuante
}

/** Avalia uma resposta esperada. Devolve array(ok, stage, detail, dist). stage: 1 unidade, 2 valor, 3 arredondamento. */
function ba_num_check_answer($rule, $ans, $p)
{
    $a = ba_num_expected(isset($ans['value']) ? $ans['value'] : null);
    if ($a === null) {
        return null;
    }
    $au = (isset($ans['unit']) && is_string($ans['unit']) && trim($ans['unit']) !== '') ? ba_num_unit_norm($ans['unit']) : null;
    $units = isset($rule['units']) && is_array($rule['units']) ? $rule['units'] : null;
    $accepted = array();
    if ($units && isset($units['accepted']) && is_array($units['accepted'])) {
        foreach ($units['accepted'] as $k => $f) {
            $nf = ba_num_expected($f);
            if ($nf !== null && $nf > 0) {
                $accepted[ba_num_unit_norm($k)] = $nf;
            }
        }
    }
    $required = $units && !empty($units['required']);
    $su = $p['unit'];
    $factor = 1.0;
    if ($su === null) {
        if ($required) {
            return array(false, 1, 'unidade em falta', INF);
        }
    } elseif ($au !== null && $su === $au) {
        $factor = 1.0;
    } elseif (isset($accepted[$su])) {
        $factor = $accepted[$su];
    } elseif ($au === null && !$units) {
        // a regra não define unidades (grandeza sem unidade na resposta oficial): a unidade escrita não conta
        $factor = 1.0;
    } else {
        return array(false, 1, 'unidade não reconhecida', INF);
    }
    $x = $p['value'] * $factor;
    $tol = isset($rule['tolerance']) && is_array($rule['tolerance']) ? $rule['tolerance'] : array();
    $hasTol = isset($tol['abs']) || isset($tol['rel']);
    $rnd = isset($rule['rounding']) && is_array($rule['rounding']) && isset($rule['rounding']['digits']) ? $rule['rounding'] : null;
    $mode = $rnd && isset($rnd['mode']) && $rnd['mode'] === 'sig' ? 'sig' : 'decimals';
    $digits = $rnd ? (int)$rnd['digits'] : 0;
    $rReq = $rnd && !empty($rnd['required']) && abs($factor - 1.0) < 1e-12;
    $dist = abs($x - $a);
    $R = $rnd ? ba_num_round($a, $mode, $digits) : $a;
    $mA = ba_num_margin($a, $tol);
    $mR = ba_num_margin($R, $tol);
    if ($hasTol) {
        $near = $dist <= $mA || abs($x - $R) <= $mR;
    } elseif ($rnd && !$rReq) {
        $near = abs($x - $R) <= $mR || $dist <= $mA;
    } elseif ($rnd) {
        $near = abs($x - $R) <= $mR;
    } else {
        $near = $dist <= $mA;
    }
    if ($rReq) {
        // precisão escrita: só se verifica se o valor é, no fundo, a resposta (ou um arredondamento dela à precisão escrita)
        $close = abs($x - $R) <= $mR || $dist <= $mA;
        if (!$close && !$p['fraction']) {
            $w = $mode === 'decimals' ? $p['decimals'] : $p['sigMax'];
            $close = abs($x - ba_num_round($a, $mode, $w)) <= ba_num_margin($x, array());
        }
        if ($close) {
            if ($p['fraction']) {
                return array(false, 3, ba_num_detail_rounding($mode, $digits), $dist);
            }
            if ($mode === 'decimals') {
                $okp = $p['decimals'] === $digits;
            } else {
                $okp = $digits >= $p['sigMin'] && $digits <= $p['sigMax'];
            }
            if (!$okp) {
                return array(false, 3, ba_num_detail_rounding($mode, $digits), $dist);
            }
        }
    }
    if (!$near) {
        return array(false, 2, 'fora da tolerância', $dist);
    }
    return array(true, 4, null, $dist);
}

/** @return array array(verdict, detail|null) */
function ba_num_grade($rule, $ans)
{
    $text = ($ans && isset($ans['kind']) && $ans['kind'] === 'numeric' && isset($ans['text']) && is_string($ans['text'])) ? $ans['text'] : '';
    $p = ba_num_parse($text);
    if (is_array($p) && !empty($p['blank'])) {
        return array('blank', null);
    }
    if ($p === null) {
        return array('wrong', BA_NUM_DETAIL_UNREADABLE);
    }
    $answers = isset($rule['answers']) && is_array($rule['answers']) ? $rule['answers'] : array();
    $best = null;
    $valid = 0;
    foreach ($answers as $a) {
        if (!is_array($a)) {
            continue;
        }
        $r = ba_num_check_answer($rule, $a, $p);
        if ($r === null) {
            continue;
        }
        $valid++;
        if ($r[0]) {
            return array('correct', null);
        }
        if ($best === null || $r[1] > $best[1] || ($r[1] === $best[1] && $r[3] < $best[3])) {
            $best = $r;
        }
    }
    if ($best === null) {
        return array('pending', null); // regra inválida: nunca se marca como errada
    }
    return array('wrong', $best[2]);
}
