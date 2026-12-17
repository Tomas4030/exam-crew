<?php
/**
 * Migração 3 · contas (M4). Sem dados de palavras-passe em claro: só hashes (password_hash) e hashes SHA-256 de tokens.
 * Identidade = (fornecedor, assunto): 'password' + email normalizado, ou 'google' + sub. Nunca se funde por email.
 * O texto temporário das respostas continua em ba_answer_text (migração 1); nada aqui o copia.
 */
return array(
    'version' => 3,
    'name' => 'conta',
    'up' => array(
        'CREATE TABLE IF NOT EXISTS ba_users (
            id VARCHAR(32) NOT NULL PRIMARY KEY,
            name VARCHAR(80) NULL,
            email VARCHAR(160) NULL,
            created_at BIGINT NOT NULL,
            last_login BIGINT NULL
        ){ENGINE}',

        'CREATE TABLE IF NOT EXISTS ba_identities (
            provider VARCHAR(8) NOT NULL,
            subject VARCHAR(160) NOT NULL,
            user_id VARCHAR(32) NOT NULL,
            email VARCHAR(160) NULL,
            email_verified INTEGER NOT NULL,
            pass_hash VARCHAR(255) NULL,
            created_at BIGINT NOT NULL,
            PRIMARY KEY (provider, subject)
        ){ENGINE}',
        'CREATE INDEX ba_identities_user ON ba_identities (user_id)',

        // Tokens de verificação (48 h) e de recuperação (1 h): só o hash; uso único (used_at).
        // pass_hash: nos tokens de verificação, o hash da palavra-passe do REGISTO que gerou a ligação (nunca em claro);
        // verificar exige essa palavra-passe, para que um registo anterior de outra pessoa não fique com a conta.
        'CREATE TABLE IF NOT EXISTS ba_tokens (
            token_hash VARCHAR(64) NOT NULL PRIMARY KEY,
            kind VARCHAR(8) NOT NULL,
            user_id VARCHAR(32) NOT NULL,
            expires_at BIGINT NOT NULL,
            used_at BIGINT NULL,
            created_at BIGINT NOT NULL,
            pass_hash VARCHAR(255) NULL
        ){ENGINE}',
        'CREATE INDEX ba_tokens_user ON ba_tokens (user_id, kind)',

        'CREATE TABLE IF NOT EXISTS ba_sessions (
            token_hash VARCHAR(64) NOT NULL PRIMARY KEY,
            user_id VARCHAR(32) NOT NULL,
            created_at BIGINT NOT NULL,
            expires_at BIGINT NOT NULL,
            last_seen BIGINT NOT NULL
        ){ENGINE}',
        'CREATE INDEX ba_sessions_user ON ba_sessions (user_id)',
        'CREATE INDEX ba_sessions_exp ON ba_sessions (expires_at)',

        // Perfil por disciplina (preferências em JSON curto; arquivar não apaga histórico).
        'CREATE TABLE IF NOT EXISTS ba_user_subjects (
            user_id VARCHAR(32) NOT NULL,
            subject VARCHAR(64) NOT NULL,
            prefs TEXT NULL,
            archived INTEGER NOT NULL,
            updated_at BIGINT NOT NULL,
            PRIMARY KEY (user_id, subject)
        ){ENGINE}',

        // Limitação de ritmo com janela configurável (login, registo, recuperação, relatos).
        'CREATE TABLE IF NOT EXISTS ba_throttle (
            k VARCHAR(40) NOT NULL PRIMARY KEY,
            hits INTEGER NOT NULL,
            exp BIGINT NOT NULL
        ){ENGINE}',
        'CREATE INDEX ba_throttle_exp ON ba_throttle (exp)',
    ),
);
