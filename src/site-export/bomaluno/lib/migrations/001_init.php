<?php
/**
 * Migração 1 · esquema inicial. SQL portável SQLite/MySQL; {LONGTEXT} e {ENGINE} são substituídos por motor.
 * Instantes em segundos Unix (BIGINT). Identificadores gerados pela aplicação (hex), sem auto-incremento.
 */
return array(
    'version' => 1,
    'name' => 'init',
    'up' => array(
        // Dono de tentativas: visitante (token com hash) ou, no futuro (M4), utilizador. user_id fica nulo para visitantes.
        'CREATE TABLE IF NOT EXISTS ba_owners (
            id VARCHAR(32) NOT NULL PRIMARY KEY,
            kind VARCHAR(8) NOT NULL,
            token_hash VARCHAR(64) NULL,
            user_id VARCHAR(32) NULL,
            created_at BIGINT NOT NULL,
            last_seen BIGINT NOT NULL
        ){ENGINE}',
        'CREATE UNIQUE INDEX ba_owners_token ON ba_owners (token_hash)',
        'CREATE INDEX ba_owners_user ON ba_owners (user_id)',

        'CREATE TABLE IF NOT EXISTS ba_attempts (
            id VARCHAR(32) NOT NULL PRIMARY KEY,
            owner_id VARCHAR(32) NOT NULL,
            subject VARCHAR(64) NOT NULL,
            mode VARCHAR(12) NOT NULL,
            meta TEXT NULL,
            status VARCHAR(12) NOT NULL,
            catalog_version VARCHAR(64) NOT NULL,
            deliver_catalog_version VARCHAR(64) NULL,
            created_at BIGINT NOT NULL,
            last_activity BIGINT NOT NULL,
            last_seq BIGINT NOT NULL,
            item_count INTEGER NOT NULL,
            delivered_at BIGINT NULL,
            duration INTEGER NULL,
            deliver_key VARCHAR(64) NULL,
            result_json TEXT NULL,
            text_purged_at BIGINT NULL
        ){ENGINE}',
        'CREATE INDEX ba_attempts_owner ON ba_attempts (owner_id, created_at)',
        'CREATE INDEX ba_attempts_status ON ba_attempts (status, last_activity)',

        // Composição e ordem congeladas no início; verdict/detail/graded_rev só preenchidos na entrega.
        'CREATE TABLE IF NOT EXISTS ba_attempt_items (
            attempt_id VARCHAR(32) NOT NULL,
            pos INTEGER NOT NULL,
            item_id VARCHAR(32) NOT NULL,
            v INTEGER NOT NULL,
            rev VARCHAR(16) NOT NULL,
            file VARCHAR(160) NOT NULL,
            eval VARCHAR(12) NOT NULL,
            fmt VARCHAR(12) NOT NULL,
            shape VARCHAR(8) NOT NULL,
            points DOUBLE NOT NULL,
            verdict VARCHAR(12) NULL,
            detail VARCHAR(32) NULL,
            graded_rev VARCHAR(16) NULL,
            PRIMARY KEY (attempt_id, pos)
        ){ENGINE}',
        'CREATE INDEX ba_attempt_items_item ON ba_attempt_items (item_id, v)',

        // Última resposta de cada posição (sem texto). seq = último número aceite.
        'CREATE TABLE IF NOT EXISTS ba_answers (
            attempt_id VARCHAR(32) NOT NULL,
            pos INTEGER NOT NULL,
            kind VARCHAR(12) NOT NULL,
            data TEXT NOT NULL,
            flagged INTEGER NOT NULL,
            seq BIGINT NOT NULL,
            updated_at BIGINT NOT NULL,
            PRIMARY KEY (attempt_id, pos)
        ){ENGINE}',

        // Texto temporário, separado (retenção de 90 dias).
        'CREATE TABLE IF NOT EXISTS ba_answer_text (
            attempt_id VARCHAR(32) NOT NULL,
            pos INTEGER NOT NULL,
            body {LONGTEXT} NOT NULL,
            updated_at BIGINT NOT NULL,
            PRIMARY KEY (attempt_id, pos)
        ){ENGINE}',

        // Autoavaliação, separada da resposta entregue.
        'CREATE TABLE IF NOT EXISTS ba_selfassess (
            attempt_id VARCHAR(32) NOT NULL,
            pos INTEGER NOT NULL,
            score DOUBLE NULL,
            cant INTEGER NOT NULL,
            updated_at BIGINT NOT NULL,
            PRIMARY KEY (attempt_id, pos)
        ){ENGINE}',

        'CREATE TABLE IF NOT EXISTS ba_ratelimit (
            k VARCHAR(64) NOT NULL PRIMARY KEY,
            hits INTEGER NOT NULL,
            win BIGINT NOT NULL
        ){ENGINE}',
        'CREATE INDEX ba_ratelimit_win ON ba_ratelimit (win)',
    ),
);
