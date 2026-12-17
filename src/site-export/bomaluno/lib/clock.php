<?php
/**
 * Relógio. ba_now() devolve o instante atual (segundos Unix).
 * Só com test_mode => true é que BA_TEST_NOW (ambiente; inteiro ou data ISO) ou ba_clock_set() são aceites.
 * Em produção (test_mode false) ignoram-se e usa-se sempre time().
 */
class BaClock
{
    public static $override = null;
}

function ba_clock_set($ts)
{
    $c = ba_config();
    if (empty($c['test_mode'])) {
        throw new RuntimeException('O relógio só pode ser controlado em test_mode.');
    }
    BaClock::$override = $ts === null ? null : (int)$ts;
}

function ba_now()
{
    $c = ba_config();
    if (!empty($c['test_mode'])) {
        if (BaClock::$override !== null) {
            return BaClock::$override;
        }
        $e = getenv('BA_TEST_NOW');
        if ($e !== false && $e !== '') {
            $t = is_numeric($e) ? (int)$e : strtotime($e);
            if ($t !== false && $t > 0) {
                return $t;
            }
        }
    }
    return time();
}
