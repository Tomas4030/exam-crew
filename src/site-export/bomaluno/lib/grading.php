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
