<?php
/**
 * Migração 5 · regras congeladas por tentativa (programa anual e simulação). Sem ALTER TABLE: tabela própria,
 * para a migração ser idempotente. Uma linha só existe para tentativas do modo programa ou de simulação.
 * kind: 'programa' | 'simulacao'. rules_json: programa {code, year, status, rulesVersion} e, na simulação, a
 * estrutura validada usada (grupos, cotações, escolha, melhores N, duração, tolerância). deadline_at: só na
 * simulação (início + duração + tolerância). auto_delivered: 1 se a entrega foi feita pelo servidor ao fim do tempo.
 */
return array(
    'version' => 5,
    'name' => 'regras',
    'up' => array(
        'CREATE TABLE IF NOT EXISTS ba_attempt_rules (
            attempt_id VARCHAR(32) NOT NULL PRIMARY KEY,
            kind VARCHAR(12) NOT NULL,
            program_code VARCHAR(16) NULL,
            program_year INTEGER NULL,
            rules_version VARCHAR(40) NULL,
            ends_at BIGINT NULL,
            deadline_at BIGINT NULL,
            auto_delivered INTEGER NOT NULL DEFAULT 0,
            rules_json TEXT NOT NULL
        ){ENGINE}',
        'CREATE INDEX ba_attempt_rules_deadline ON ba_attempt_rules (deadline_at)',
    ),
);
