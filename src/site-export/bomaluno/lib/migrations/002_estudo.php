<?php
/**
 * Migração 2 · estudo (M3). Perguntas guardadas por dono. O motor de revisão não tem tabelas próprias:
 * calcula-se a partir de ba_attempts/ba_attempt_items (tentativas entregues).
 */
return array(
    'version' => 2,
    'name' => 'estudo',
    'up' => array(
        'CREATE TABLE IF NOT EXISTS ba_saved (
            owner_id VARCHAR(32) NOT NULL,
            item_id VARCHAR(32) NOT NULL,
            subject VARCHAR(64) NOT NULL,
            saved_at BIGINT NOT NULL,
            PRIMARY KEY (owner_id, item_id)
        ){ENGINE}',
        'CREATE INDEX ba_saved_subject ON ba_saved (owner_id, subject)',
    ),
);
