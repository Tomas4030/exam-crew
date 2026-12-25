<?php
// Testes da revisão BA-FIX-PHP: texto apagado fora dos bytes da base, cópias .bak, migrações por registo,
// limites de configuração e cache negativa do JWKS. (O sequestro de conta está em 20_conta.php.)

define('BA_TF_MARK', 'MARCADOR-UNICO-9f3c71ab-DELETE-ME');

/** Tentativa de Português com um texto marcado, entregue em T0. Devolve [visitante, tentativa]. */
function ba_tf_marker_attempt($t, $mark = BA_TF_MARK)
{
    $v = $t->visitor();
    $s = $t->start($v, array(array('baFX0201'), array('baFX0202')), '12-portugues');
    $t->ok($t->save($v, $s['attempt'], 1, array('kind' => 'text', 'text' => 'Resposta ' . $mark . ' fim.'), 1));
    $t->ok($t->deliver($v, $s['attempt']));
    return array($v, $s['attempt']);
}

/** Concatenação dos bytes da base SQLite e dos ficheiros auxiliares (-wal, -journal, -shm); não inclui as cópias .bak. */
function ba_tf_db_bytes($t)
{
    $all = '';
    foreach (glob($t->dir . '/_dados/bomaluno.sqlite*') ?: array() as $f) {
        if (substr($f, -4) === '.bak') {
            continue;
        }
        $all .= (string)file_get_contents($f);
    }
    return $all;
}

function ba_tf_bak_files($t)
{
    $r = array();
    foreach (glob($t->dir . '/_dados/*.bak') ?: array() as $f) {
        $r[] = basename($f);
    }
    sort($r);
    return $r;
}

ba_test('1 · purge: o texto apagado desaparece dos bytes do ficheiro SQLite (secure_delete)', function ($t) {
    list($v, $att) = ba_tf_marker_attempt($t);
    ba_assert(strpos(ba_tf_db_bytes($t), BA_TF_MARK) !== false, 'o marcador está na base antes do purge (o teste é sensível)');
    $t->at(BA_T0 + 91 * 86400);
    $r = ba_purge();
    ba_eq($r['text_rows'], 1);
    ba_eq($t->count('SELECT COUNT(*) FROM ba_answer_text'), 0);
    ba_assert(strpos(ba_tf_db_bytes($t), BA_TF_MARK) === false, 'o marcador continua nos bytes do .sqlite/-wal/-journal depois do purge');
    ba_eq(ba_val('PRAGMA secure_delete'), 1, 'secure_delete ligado na ligação');
}, array('sqlite_only' => true));

ba_test('1 · purge em modo WAL: o texto também sai do ficheiro -wal (checkpoint TRUNCATE)', function ($t) {
    $db = ba_db();
    $mode = $db->query('PRAGMA journal_mode = WAL')->fetchColumn();
    if (strtolower((string)$mode) !== 'wal') {
        throw new BaTestSkip('WAL indisponível neste sistema de ficheiros');
    }
    list($v, $att) = ba_tf_marker_attempt($t);
    ba_assert(strpos(ba_tf_db_bytes($t), BA_TF_MARK) !== false, 'marcador presente (main ou -wal) antes do purge');
    $t->at(BA_T0 + 91 * 86400);
    ba_purge();
    ba_assert(strpos(ba_tf_db_bytes($t), BA_TF_MARK) === false, 'marcador ainda no .sqlite ou no -wal depois do purge');
    $wal = $t->dir . '/_dados/bomaluno.sqlite-wal';
    ba_assert(!is_file($wal) || filesize($wal) === 0, 'o -wal ficou vazio');
}, array('sqlite_only' => true));

ba_test('1 · purge sem nada para apagar não mexe nos ficheiros de forma errada (idempotente)', function ($t) {
    list($v, $att) = ba_tf_marker_attempt($t);
    $t->at(BA_T0 + 10 * 86400);
    ba_eq(ba_purge()['text_rows'], 0);
    ba_eq(ba_t_text_of($t, $v, $att)['answer']['text'], 'Resposta ' . BA_TF_MARK . ' fim.');
}, array());

ba_test('2 · purge apaga as cópias .pre-vN.bak com mais de backup_keep_days (omissão 7)', function ($t) {
    $dir = $t->dir . '/_dados';
    ba_db();
    foreach (array('bomaluno.sqlite.pre-v1.bak' => 8, 'bomaluno.sqlite.pre-v2.bak' => 7, 'bomaluno.sqlite.pre-v3.bak' => 6, 'bomaluno.sqlite.pre-v4.bak' => 1) as $n => $dias) {
        file_put_contents($dir . '/' . $n, 'copia com ' . BA_TF_MARK);
        touch($dir . '/' . $n, BA_T0 - $dias * 86400);
    }
    file_put_contents($dir . '/nao-e-copia.txt', 'x');
    touch($dir . '/nao-e-copia.txt', BA_T0 - 400 * 86400);
    $r = ba_purge();
    ba_eq($r['backups_deleted'], 2, 'as de 8 e de 7 dias (limite exato apaga) caem');
    ba_eq(ba_tf_bak_files($t), array('bomaluno.sqlite.pre-v3.bak', 'bomaluno.sqlite.pre-v4.bak'));
    ba_assert(is_file($dir . '/nao-e-copia.txt'), 'só os .pre-v*.bak são tocados');
    $t->at(BA_T0 + 3 * 86400); // as de 6 e 1 dia passam a 9 e 4
    ba_purge();
    ba_eq(ba_tf_bak_files($t), array('bomaluno.sqlite.pre-v4.bak'));
}, array('sqlite_only' => true));

ba_test('2 · a cópia feita ao migrar é criada com o relógio do serviço e desaparece ao fim de 7 dias', function ($t) {
    ba_db();
    ba_exec("DELETE FROM ba_meta WHERE k = 'migration:2'");
    ba_exec('DROP TABLE ba_saved');
    $hold = new PDO('sqlite:' . $t->dir . '/_dados/bomaluno.sqlite'); // outro pedido a decorrer: o -wal não se esvazia sozinho
    $hold->query('SELECT COUNT(*) FROM ba_meta')->fetchAll();
    ba_meta_set('teste:wal', '1');
    ba_db_reset();
    ba_db(); // migra de novo: faz a cópia antes
    $hold = null;
    $baks = ba_tf_bak_files($t);
    ba_eq(count($baks), 1);
    ba_assert(preg_match('/\.pre-v' . ba_t_latest_schema() . '\.bak$/', $baks[0]) === 1, 'nome .pre-v<n>.bak (n = schema atual): ' . $baks[0]);
    ba_eq(filemtime($t->dir . '/_dados/' . $baks[0]), BA_T0, 'data da cópia = relógio do serviço');
    $c = new PDO('sqlite:' . $t->dir . '/_dados/' . $baks[0]);
    ba_eq($c->query("SELECT v FROM ba_meta WHERE k = 'teste:wal'")->fetchColumn(), '1', 'leva o que ainda só estava no -wal');
    ba_eq($c->query("SELECT COUNT(*) FROM sqlite_master WHERE name = 'ba_saved'")->fetchColumn(), 0, 'é a base de antes da migração');
    $c = null;
    $t->at(BA_T0 + 7 * 86400 - 1);
    ba_purge();
    ba_eq(count(ba_tf_bak_files($t)), 1, 'aos 7 dias menos 1 s ainda existe');
    $t->at(BA_T0 + 8 * 86400);
    ba_purge();
    ba_eq(ba_tf_bak_files($t), array(), 'aos 8 dias desapareceu');
}, array('sqlite_only' => true));

ba_test('2 · backup_keep_days: máximo 30 (e mínimo 1)', function ($t) {
    ba_eq(ba_config()['backup_keep_days'], 30, '365 → 30');
    $dir = $t->dir . '/_dados';
    ba_db();
    foreach (array('bomaluno.sqlite.pre-v1.bak' => 31, 'bomaluno.sqlite.pre-v2.bak' => 29) as $n => $dias) {
        file_put_contents($dir . '/' . $n, 'x');
        touch($dir . '/' . $n, BA_T0 - $dias * 86400);
    }
    ba_purge();
    ba_eq(ba_tf_bak_files($t), array('bomaluno.sqlite.pre-v2.bak'));
    $t->setup(array('backup_keep_days' => 0));
    ba_eq(ba_config()['backup_keep_days'], 1, '0 → 1');
}, array('config' => array('backup_keep_days' => 365), 'sqlite_only' => true));

ba_test('2 · base reposta de uma cópia antiga: o texto expirado não é devolvido e o 1.º pedido apaga-o', function ($t) {
    list($v, $att) = ba_tf_marker_attempt($t);
    ba_purge(); // último purge registado: T0
    $snap = $t->dir . '/snapshot.sqlite';
    $live = $t->dir . '/_dados/bomaluno.sqlite';
    ba_db_reset(); // fecha a ligação
    copy($live, $snap);
    $t->at(BA_T0 + 100 * 86400);
    // alguém repõe a cópia (texto entregue em T0, hoje com 100 dias)
    ba_db_reset();
    foreach (glob($live . '*') as $f) {
        @unlink($f);
    }
    copy($snap, $live);
    ba_assert(strpos(ba_tf_db_bytes($t), BA_TF_MARK) !== false, 'a base reposta traz o texto expirado');
    $h = $t->ok($t->get('history', array(), $v)); // 1.º pedido: escondido na leitura e apagado no fim
    ba_eq($h['attempts'][0]['textExpired'], true, 'não é devolvido');
    ba_assert(strpos(json_encode($h), BA_TF_MARK) === false);
    ba_eq($t->count('SELECT COUNT(*) FROM ba_answer_text'), 0, 'apagado fisicamente no primeiro pedido');
    ba_eq((int)ba_meta_get('last_purge'), BA_T0 + 100 * 86400);
    ba_assert(strpos(ba_tf_db_bytes($t), BA_TF_MARK) === false, 'e já não está nos bytes');
}, array('sqlite_only' => true, 'config' => array('purge_on_open' => true, 'opportunistic_purge' => false)));

ba_test('2 · purge_on_open=false e opportunistic_purge=false: nenhum purge dentro do pedido', function ($t) {
    list($v, $att) = ba_tf_marker_attempt($t);
    $t->at(BA_T0 + 100 * 86400);
    $t->ok($t->get('history', array(), $v));
    ba_eq($t->count('SELECT COUNT(*) FROM ba_answer_text'), 1, 'sem purge automático (cron obrigatório)');
}, array('config' => array('purge_on_open' => false, 'opportunistic_purge' => false)));

// --- 4 · migrações por registo ---------------------------------------------------------------------------------

function ba_tf_meta_snapshot()
{
    return ba_rows('SELECT k, v FROM ba_meta ORDER BY k');
}

ba_test('4 · migração em falta com número mais baixo (002) é aplicada; repetir não muda nada', function ($t) {
    ba_db();
    $latest = ba_t_latest_schema();
    foreach (array(1, 2, 3, 4) as $n) {
        ba_eq($t->count('SELECT COUNT(*) FROM ba_meta WHERE k = ?', array('migration:' . $n)), 1, 'registo da migração ' . $n);
    }
    $v = $t->visitor();
    $t->start($v, array(array('baFX0001')));
    // simula: 001, 003 e 004 aplicadas; a 002 foi publicada depois e ainda não correu
    ba_exec("DELETE FROM ba_meta WHERE k = 'migration:2'");
    ba_exec('DROP TABLE ba_saved');
    ba_eq(ba_meta_get('schema_version'), $latest, 'schema_version é a maior aplicada');
    ba_db_reset();
    ba_db();
    ba_eq($t->count('SELECT COUNT(*) FROM ba_saved'), 0, 'ba_saved recriada pela 002');
    ba_eq($t->count('SELECT COUNT(*) FROM ba_meta WHERE k = ?', array('migration:2')), 1);
    ba_eq(ba_meta_get('schema_version'), $latest);
    ba_eq($t->count('SELECT COUNT(*) FROM ba_attempts'), 1, 'dados preservados');
    // repetir (nova ligação e chamada direta) não altera nada
    $antes = ba_tf_meta_snapshot();
    ba_db_reset();
    ba_db();
    ba_migrate(ba_db());
    ba_eq(ba_tf_meta_snapshot(), $antes, 'segunda aplicação não muda ba_meta');
    ba_eq($t->count('SELECT COUNT(*) FROM ba_attempts'), 1);
});

ba_test('4 · base anterior ao registo: aplicadas = as <= schema_version; as seguintes correm', function ($t) {
    ba_db();
    $latest = (int)ba_t_latest_schema();
    ba_exec("DELETE FROM ba_meta WHERE k LIKE 'migration:%'");
    ba_exec("UPDATE ba_meta SET v = '3' WHERE k = 'schema_version'");
    ba_exec('DROP TABLE ba_reports');
    ba_exec('DROP TABLE ba_event_daily');
    ba_exec('DROP TABLE ba_event_seen');
    ba_db_reset();
    ba_db();
    ba_eq($t->count('SELECT COUNT(*) FROM ba_reports'), 0, '004 aplicada');
    for ($n = 1; $n <= $latest; $n++) {
        ba_eq($t->count('SELECT COUNT(*) FROM ba_meta WHERE k = ?', array('migration:' . $n)), 1, 'registo ' . $n);
    }
    ba_eq(ba_meta_get('schema_version'), (string)$latest);
});

ba_test('4 · todas as migrações são idempotentes (reaplicar tudo sem registo nem schema_version não falha nem apaga dados)', function ($t) {
    ba_db();
    $v = $t->visitor();
    $t->start($v, array(array('baFX0001')));
    ba_exec("DELETE FROM ba_meta WHERE k LIKE 'migration:%' OR k = 'schema_version'");
    ba_db_reset();
    ba_db();
    ba_eq(ba_meta_get('schema_version'), ba_t_latest_schema());
    ba_eq($t->count('SELECT COUNT(*) FROM ba_attempts'), 1, 'dados preservados');
});

// --- 7 · retention_days nunca passa de 90 --------------------------------------------------------------------------

ba_test('7 · retention_days acima de 90 é limitado a 90 (também no prazo de expiração)', function ($t) {
    ba_eq(ba_config()['retention_days'], 90);
    list($v, $att) = ba_tf_marker_attempt($t);
    $t->at(BA_T0 + 90 * 86400 - 1);
    ba_eq(ba_t_text_of($t, $v, $att)['answer']['text'], 'Resposta ' . BA_TF_MARK . ' fim.');
    $t->at(BA_T0 + 90 * 86400);
    ba_eq(ba_t_text_of($t, $v, $att)['textExpired'], true, 'com retention_days=365 expira na mesma aos 90');
    ba_eq(ba_purge()['text_rows'], 1);
    $t->setup(array('retention_days' => 30));
    ba_eq(ba_config()['retention_days'], 30, 'valores menores mantêm-se');
    $t->setup(array('retention_days' => -5));
    ba_eq(ba_config()['retention_days'], 1, 'mínimo 1');
}, array('config' => array('retention_days' => 365)));

// --- 6 · JWKS: cache negativa e fetch só por URL configurada ---------------------------------------------------------

ba_test('6 · JWKS: «kid» desconhecido não volta à rede durante 10 min; só vai à URL configurada', function ($t) {
    $fetches = 0;
    $GLOBALS['ba_test_jwks_fetch'] = function ($url) use (&$fetches) {
        $fetches++;
        return file_get_contents(ba_tc_fx('jwks-teste.json'));
    };
    $unknown = function ($kid) use ($t) {
        return ba_tc_post($t, 'google', array('credential' => ba_tc_jwt(ba_tc_claims(), 'chave-teste.pem', $kid)));
    };
    try {
        $t->err($unknown('kid-inventado-1'), 401, 'google_invalido');
        ba_eq($fetches, 1, 'primeira ida à rede (sem cache)');
        $t->err($unknown('kid-inventado-1'), 401, 'google_invalido');
        $t->err($unknown('kid-inventado-2'), 401, 'google_invalido');
        $t->err($unknown('kid-inventado-3'), 401, 'google_invalido');
        ba_eq($fetches, 1, 'kid desconhecido (mesmo variando o kid) não volta à rede');
        $t->at(BA_T0 + 599);
        $t->err($unknown('kid-inventado-4'), 401, 'google_invalido');
        ba_eq($fetches, 1, 'aos 599 s ainda não');
        $t->at(BA_T0 + 600);
        $t->err($unknown('kid-inventado-5'), 401, 'google_invalido');
        ba_eq($fetches, 2, 'aos 600 s volta a tentar (rotação de chaves)');
        // um kid válido usa a cache, sem rede
        $ok = ba_tc_post($t, 'google', array('credential' => ba_tc_jwt(ba_tc_claims())));
        ba_eq($ok[0], 200, json_encode($ok[1]));
        ba_eq($fetches, 2);
        // sem URL configurada, ou URL não https: nunca vai à rede
        foreach (glob($t->dir . '/_dados/google_jwks.*') as $old) {
            unlink($old); // sem cache anterior
        }
        foreach (array('', 'http://jwks.exemplo.invalid/certs') as $url) {
            $t->setup(array('google_client_id' => BA_TC_CLIENT, 'google_jwks_url' => $url, 'cookie_secure' => false));
            $before = $fetches;
            $r = ba_tc_post($t, 'google', array('credential' => ba_tc_jwt(ba_tc_claims())));
            $t->err(array($r[0], $r[1]), 503, 'google_indisponivel', 'url «' . $url . '»');
            ba_eq($fetches, $before, 'sem fetch para «' . $url . '»');
        }
    } finally {
        unset($GLOBALS['ba_test_jwks_fetch']);
    }
}, array('config' => array('cookie_secure' => false, 'google_client_id' => BA_TC_CLIENT, 'google_jwks_url' => 'https://jwks.exemplo.invalid/certs', 'google_leeway' => 0)));
