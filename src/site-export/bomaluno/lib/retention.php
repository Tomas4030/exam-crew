<?php
/**
 * Retenção do texto das respostas.
 * - Texto de tentativas entregues expira 90 dias após delivered_at. Rascunhos (não entregues) expiram 90 dias após a
 *   última atividade (last_activity, que só avança com gravações; consultas, importações e autoavaliações não a mexem).
 * - REGRA DO LIMITE: 90 dias exatos JÁ expiram (expirado quando agora >= instante_base + 90*86400). Escolha conservadora.
 * - A leitura aplica a expiração; purge() apaga fisicamente. Resultados, pontos e veredictos nunca se apagam.
 * - retention_days nunca passa de 90 (limitado em ba_config()).
 * - SQLite: secure_delete (db.php) zera as páginas libertadas e, em modo WAL, o purge faz wal_checkpoint(TRUNCATE).
 *   O purge também apaga as cópias *.pre-vN.bak de _dados com mais de backup_keep_days.
 * - MySQL/MariaDB: o InnoDB pode manter páginas libertadas até serem reutilizadas (ver config.exemplo.php).
 */

const BA_MSG_TEXT_EXPIRED = 'O texto desta resposta foi eliminado ao fim de 90 dias. O teu progresso continua disponível.';

function ba_retention_seconds()
{
    $c = ba_config();
    return (int)$c['retention_days'] * 86400;
}

/** Instante a partir do qual o texto da tentativa já não existe. */
function ba_text_expires_at($att)
{
    $base = ($att['status'] === 'delivered' && $att['delivered_at'] !== null) ? (int)$att['delivered_at'] : (int)$att['last_activity'];
    return $base + ba_retention_seconds();
}

function ba_text_expired($att, $now)
{
    return $now >= ba_text_expires_at($att);
}

/** Estado efetivo: um rascunho cujo prazo passou é «expired», mesmo antes de o purge correr. */
function ba_effective_status($att, $now)
{
    if ($att['status'] === 'in_progress' && ba_text_expired($att, $now)) {
        return 'expired';
    }
    return $att['status'];
}

/** Apaga fisicamente o texto expirado. Não regista conteúdo. Devolve contagens. */
function ba_purge($now = null)
{
    if ($now === null) {
        $now = ba_now();
    }
    $cut = $now - ba_retention_seconds();
    $db = ba_db();
    $n1 = ba_val("SELECT COUNT(*) FROM ba_answer_text WHERE attempt_id IN (SELECT id FROM ba_attempts WHERE
        (status = 'delivered' AND delivered_at <= ?) OR (status IN ('in_progress','expired') AND last_activity <= ?))", array($cut, $cut));
    ba_begin($db);
    try {
        ba_exec("UPDATE ba_attempts SET text_purged_at = ? WHERE text_purged_at IS NULL AND id IN (SELECT DISTINCT attempt_id FROM ba_answer_text) AND
            ((status = 'delivered' AND delivered_at <= ?) OR (status IN ('in_progress','expired') AND last_activity <= ?))", array($now, $cut, $cut));
        ba_exec("DELETE FROM ba_answer_text WHERE attempt_id IN (SELECT id FROM ba_attempts WHERE
            (status = 'delivered' AND delivered_at <= ?) OR (status IN ('in_progress','expired') AND last_activity <= ?))", array($cut, $cut));
        $st = ba_exec("UPDATE ba_attempts SET status = 'expired' WHERE status = 'in_progress' AND last_activity <= ?", array($cut));
        $drafts = $st->rowCount();
        ba_exec('DELETE FROM ba_ratelimit WHERE win < ?', array((int)floor($now / 60) - 120));
        $db->commit();
    } catch (Exception $e) {
        $db->rollBack();
        throw $e;
    }
    $bak = ba_purge_backups($now);
    ba_meta_set('last_purge', $now);
    if ((int)$n1 > 0) {
        ba_purge_checkpoint($db); // por último: deixa o -wal vazio
    }
    return array('text_rows' => (int)$n1, 'drafts_expired' => (int)$drafts, 'backups_deleted' => $bak);
}

/** SQLite em WAL: o texto apagado ainda pode estar no ficheiro -wal; força-se o checkpoint e o ficheiro volta a zero. */
function ba_purge_checkpoint($db)
{
    if (ba_driver($db) !== 'sqlite') {
        return;
    }
    $mode = strtolower((string)$db->query('PRAGMA journal_mode')->fetchColumn());
    if ($mode === 'wal') {
        $db->query('PRAGMA wal_checkpoint(TRUNCATE)')->fetchAll();
    }
}

/** Apaga as cópias *.pre-vN.bak (antes de migrar) e *.copia-*.bak (cli.php copia) com mais de backup_keep_days. Devolve quantas apagou. */
function ba_purge_backups($now)
{
    $c = ba_config();
    $dir = rtrim($c['data_dir'], '/\\\\');
    $limit = (int)$c['backup_keep_days'] * 86400;
    $n = 0;
    foreach (array_merge(glob($dir . '/*.pre-v*.bak') ?: array(), glob($dir . '/*.copia-*.bak') ?: array()) as $f) {
        $m = @filemtime($f);
        if (is_file($f) && $m !== false && $now - $m >= $limit && @unlink($f)) {
            $n++;
        }
    }
    return $n + ba_purge_partial_backups($now);
}

/** Restos de uma cópia interrompida (cli.php copia ou a de antes de migrar, mortos a meio): podem ter texto fora do prazo. Uma hora chega para não apanhar uma a decorrer. */
function ba_purge_partial_backups($now)
{
    $n = 0;
    foreach (glob(rtrim(ba_config()['data_dir'], '/\\\\') . '/*.parte*') ?: array() as $f) {
        $m = @filemtime($f);
        if (is_file($f) && $m !== false && $now - $m >= 3600 && @unlink($f)) {
            $n++;
        }
    }
    return $n;
}

/** Chamada de forma oportunista no fim de um pedido: no máximo 1x por purge_interval. */
function ba_maybe_purge($now)
{
    $c = ba_config();
    // purge_on_open: rede de segurança (por exemplo, base reposta de uma cópia antiga) mesmo sem purge oportunista
    if (empty($c['opportunistic_purge']) && empty($c['purge_on_open'])) {
        return null;
    }
    $last = ba_meta_get('last_purge');
    if ($last !== null && $now - (int)$last < (int)$c['purge_interval']) {
        return null;
    }
    // reivindicar a execução (evita pedidos simultâneos a repetir o trabalho)
    if ($last === null) {
        try {
            ba_exec('INSERT INTO ba_meta (k, v) VALUES (?, ?)', array('last_purge', (string)$now));
        } catch (PDOException $e) {
            return null;
        }
    } else {
        $st = ba_exec('UPDATE ba_meta SET v = ? WHERE k = ? AND v = ?', array((string)$now, 'last_purge', (string)$last));
        if ($st->rowCount() < 1) {
            return null;
        }
    }
    return ba_purge($now);
}
