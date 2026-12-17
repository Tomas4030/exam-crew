<?php
/**
 * Migração 4 · comunidade (M5). Relatos públicos, contadores diários e controlo de duplicados.
 * Nenhuma tabela guarda respostas do aluno, contactos ou identificadores de tentativas.
 */
return array(
    'version' => 4,
    'name' => 'comunidade',
    'up' => array(
        // owner_key = HMAC(sal do servidor, dono): só serve para deduplicar em 24 h e limitar o ritmo; nunca é exportado.
        'CREATE TABLE IF NOT EXISTS ba_reports (
            id VARCHAR(32) NOT NULL PRIMARY KEY,
            item_id VARCHAR(32) NOT NULL,
            v INTEGER NOT NULL,
            rev VARCHAR(16) NOT NULL,
            catalog_version VARCHAR(64) NOT NULL,
            subject VARCHAR(64) NULL,
            category VARCHAR(24) NOT NULL,
            comment TEXT NULL,
            page VARCHAR(200) NULL,
            owner_key VARCHAR(64) NOT NULL,
            created_at BIGINT NOT NULL
        ){ENGINE}',
        'CREATE INDEX ba_reports_dedupe ON ba_reports (owner_key, item_id, category, created_at)',
        'CREATE INDEX ba_reports_created ON ba_reports (created_at)',

        // Contadores diários agregados (dia UTC). Sem dono, sem sessão, sem texto.
        'CREATE TABLE IF NOT EXISTS ba_event_daily (
            day VARCHAR(10) NOT NULL,
            name VARCHAR(24) NOT NULL,
            subject VARCHAR(64) NOT NULL,
            hits BIGINT NOT NULL,
            PRIMARY KEY (day, name, subject)
        ){ENGINE}',

        // «Visto hoje» do clique de inscrição (1 por sessão e dia). Chave = HMAC; apagada ao fim de 2 dias.
        'CREATE TABLE IF NOT EXISTS ba_event_seen (
            k VARCHAR(40) NOT NULL PRIMARY KEY,
            day VARCHAR(10) NOT NULL
        ){ENGINE}',
        'CREATE INDEX ba_event_seen_day ON ba_event_seen (day)',
    ),
);
