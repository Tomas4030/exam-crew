<?php
/**
 * Migração 6 · dificuldade coletiva por família de perguntas (decisão do responsável: primeira tentativa por família,
 * mínimo de 50 participantes). family = item_id do catálogo (todas as versões do mesmo item).
 * ba_item_first: a primeira resposta corrigida automaticamente de cada dono a cada família (correta ou errada; em
 *   branco, papel e autoavaliação não contam). Nunca guarda o texto nem a resposta.
 * ba_item_stats: agregado incremental (participantes distintos e acertos à primeira), atualizado na entrega e
 *   reconstruível com `php lib/cli.php stats-rebuild`.
 */
return array(
    'version' => 6,
    'name' => 'dificuldade',
    'up' => array(
        'CREATE TABLE IF NOT EXISTS ba_item_first (
            owner_id VARCHAR(32) NOT NULL,
            family VARCHAR(32) NOT NULL,
            correct INTEGER NOT NULL,
            at BIGINT NOT NULL,
            PRIMARY KEY (owner_id, family)
        ){ENGINE}',
        'CREATE TABLE IF NOT EXISTS ba_item_stats (
            family VARCHAR(32) NOT NULL PRIMARY KEY,
            subject VARCHAR(64) NOT NULL,
            participants INTEGER NOT NULL,
            correct INTEGER NOT NULL,
            updated_at BIGINT NOT NULL
        ){ENGINE}',
        'CREATE INDEX ba_item_stats_subject ON ba_item_stats (subject)',
    ),
);
