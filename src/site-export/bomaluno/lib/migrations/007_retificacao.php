<?php
/**
 * Migração 7 · retificações e estatísticas por versão da correção (ronda 5, contratos C14 e C15).
 * Sem ALTER TABLE (como a 005 e a 006): só tabelas novas, para a migração ser idempotente.
 *
 * ba_item_keys: versão da correção (kh do catálogo, C14) com que cada posição de uma tentativa foi corrigida, na
 *   entrega ou numa retificação. Tentativas anteriores à migração não têm linha (usa-se graded_rev).
 * ba_regrade_runs: uma linha por execução de `php lib/cli.php regrade` (também em ensaio, dry_run = 1).
 * ba_regrades: histórico de cada posição cuja correção mudou (veredicto, detalhe, revisão e versão antigos e novos).
 *   Nunca se apaga: é o registo das retificações.
 * ba_regrade_attempts: resultado antigo e novo de cada tentativa retificada; serve também para avisar o aluno.
 * ba_first_answers: substitui ba_item_first. Primeira resposta corrigida automaticamente de cada dono a cada família,
 *   com a versão da correção, a posição de origem e se conta para as estatísticas (qualified) e porquê não (reason).
 * ba_family_stats: substitui ba_item_stats. Agregado por (família, versão da correção): versões diferentes nunca se
 *   misturam. Só conta respostas com qualified = 1.
 * ba_owner_quality: estado de cada dono para as estatísticas (conta verificada, dias distintos com entregas).
 * As tabelas ba_item_first e ba_item_stats da migração 6 deixam de ser usadas; ficam no lugar (dados derivados).
 * Depois de aplicar: `php lib/cli.php stats-rebuild` (preenche ba_first_answers e ba_family_stats).
 */
return array(
    'version' => 7,
    'name' => 'retificacao',
    'up' => array(
        'CREATE TABLE IF NOT EXISTS ba_item_keys (
            attempt_id VARCHAR(32) NOT NULL,
            pos INTEGER NOT NULL,
            key_version VARCHAR(16) NOT NULL,
            graded_at BIGINT NOT NULL,
            PRIMARY KEY (attempt_id, pos)
        ){ENGINE}',
        'CREATE TABLE IF NOT EXISTS ba_regrade_runs (
            id VARCHAR(32) NOT NULL PRIMARY KEY,
            started_at BIGINT NOT NULL,
            finished_at BIGINT NULL,
            catalog_version VARCHAR(64) NOT NULL,
            dry_run INTEGER NOT NULL,
            checked INTEGER NOT NULL DEFAULT 0,
            changed INTEGER NOT NULL DEFAULT 0,
            attempts_changed INTEGER NOT NULL DEFAULT 0
        ){ENGINE}',
        'CREATE TABLE IF NOT EXISTS ba_regrades (
            run_id VARCHAR(32) NOT NULL,
            attempt_id VARCHAR(32) NOT NULL,
            pos INTEGER NOT NULL,
            item_id VARCHAR(32) NOT NULL,
            v INTEGER NOT NULL,
            old_rev VARCHAR(16) NULL,
            new_rev VARCHAR(16) NOT NULL,
            old_key VARCHAR(16) NULL,
            new_key VARCHAR(16) NULL,
            old_verdict VARCHAR(12) NULL,
            new_verdict VARCHAR(12) NULL,
            old_detail VARCHAR(32) NULL,
            new_detail VARCHAR(32) NULL,
            at BIGINT NOT NULL,
            PRIMARY KEY (run_id, attempt_id, pos)
        ){ENGINE}',
        'CREATE INDEX ba_regrades_attempt ON ba_regrades (attempt_id)',
        'CREATE INDEX ba_regrades_item ON ba_regrades (item_id)',
        'CREATE TABLE IF NOT EXISTS ba_regrade_attempts (
            run_id VARCHAR(32) NOT NULL,
            attempt_id VARCHAR(32) NOT NULL,
            old_result TEXT NULL,
            new_result TEXT NULL,
            at BIGINT NOT NULL,
            PRIMARY KEY (run_id, attempt_id)
        ){ENGINE}',
        'CREATE INDEX ba_regrade_attempts_attempt ON ba_regrade_attempts (attempt_id)',
        'CREATE TABLE IF NOT EXISTS ba_first_answers (
            owner_id VARCHAR(32) NOT NULL,
            family VARCHAR(32) NOT NULL,
            subject VARCHAR(64) NOT NULL,
            key_version VARCHAR(16) NOT NULL,
            correct INTEGER NOT NULL,
            attempt_id VARCHAR(32) NOT NULL,
            pos INTEGER NOT NULL,
            at BIGINT NOT NULL,
            qualified INTEGER NOT NULL,
            reason VARCHAR(16) NULL,
            PRIMARY KEY (owner_id, family)
        ){ENGINE}',
        'CREATE INDEX ba_first_answers_family ON ba_first_answers (family, key_version)',
        'CREATE TABLE IF NOT EXISTS ba_family_stats (
            family VARCHAR(32) NOT NULL,
            key_version VARCHAR(16) NOT NULL,
            subject VARCHAR(64) NOT NULL,
            participants INTEGER NOT NULL,
            correct INTEGER NOT NULL,
            updated_at BIGINT NOT NULL,
            PRIMARY KEY (family, key_version)
        ){ENGINE}',
        'CREATE INDEX ba_family_stats_subject ON ba_family_stats (subject)',
        'CREATE TABLE IF NOT EXISTS ba_owner_quality (
            owner_id VARCHAR(32) NOT NULL PRIMARY KEY,
            qualified INTEGER NOT NULL,
            reason VARCHAR(16) NULL,
            days INTEGER NOT NULL,
            updated_at BIGINT NOT NULL
        ){ENGINE}',
    ),
);
