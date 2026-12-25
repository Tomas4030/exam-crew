<?php
/**
 * Bom Aluno · configuração de exemplo (sem segredos).
 * Copiar para <base>_dados/config.php (fora da exportação) ou apontar a variável de ambiente BA_CONFIG para um ficheiro assim.
 * Todos os campos são opcionais; os valores abaixo são os valores por omissão.
 */
return array(
    // false => a API responde 503 e não toca na base de dados (o resto do site não depende disto).
    'enabled' => true,

    // Só em testes automáticos: aceita o relógio controlado (BA_TEST_NOW). NUNCA ativar em produção.
    'test_mode' => false,

    // Base de dados. null => SQLite em <data_dir>/bomaluno.sqlite.
    // MySQL/MariaDB: 'mysql:host=localhost;dbname=NOME;charset=utf8mb4' + user + pass.
    'dsn' => null,
    // SQLite em modo WAL: aguenta vários alunos a gravar ao mesmo tempo. Pôr false só se _dados estiver numa pasta de rede.
    // Copiar a base sempre com «php lib/cli.php copia»: copiar só o .sqlite pode deixar de fora o que está no -wal.
    'sqlite_wal' => true,
    'user' => null,
    'pass' => null,

    // Pasta de dados (fechada à web; criada com .htaccess se não existir). Omissão: <base>/_dados
    // 'data_dir' => '/caminho/para/_dados',

    // Pasta do catálogo exportado (catalogo.json, disciplinas/, provas/). Omissão: <base>/_app/bomaluno
    // 'catalog_dir' => '/caminho/para/_app/bomaluno',

    // Expiração do texto das respostas, em dias. NUNCA passa de 90: valores maiores são limitados a 90 (mínimo 1).
    'retention_days' => 90,
    'max_text_chars' => 20000,       // limite do texto de uma resposta
    'max_body_bytes' => 65536,       // limite do corpo de um pedido
    'max_items_per_attempt' => 120,
    'rate_ip_per_min' => 300,        // pedidos por minuto e por IP
    'rate_owner_per_min' => 240,     // pedidos por minuto e por visitante
    'opportunistic_purge' => true,   // purge() no máximo 1x por purge_interval, dentro de um pedido
    'purge_interval' => 86400,
    // Rede de segurança: mesmo com opportunistic_purge => false, o 1.º pedido a seguir a abrir uma base cujo último purge
    // registado seja mais antigo que purge_interval (por exemplo depois de repor uma cópia antiga) apaga já o texto expirado.
    'purge_on_open' => true,
    // Dias que as cópias <base>.sqlite.pre-vN.bak (feitas antes de migrar) e .copia-*.bak (php lib/cli.php copia) ficam em _dados. Guardam texto de respostas:
    // o purge apaga as mais antigas. Omissão 7; máximo 30 (valores maiores são limitados a 30; mínimo 1).
    'backup_keep_days' => 7,

    // --- PURGA FÍSICA DO TEXTO (leia) ---
    // O texto expirado é escondido nas leituras logo ao fim do prazo, mas só é APAGADO quando o purge corre. O purge corre
    //   (a) dentro de um pedido, no máximo 1x por purge_interval (opportunistic_purge/purge_on_open): precisa de tráfego diário;
    //   (b) por cron, que é o RECOMENDADO e não depende de tráfego:   0 4 * * *  php /caminho/_app/bomaluno/lib/cli.php purge
    // SQLite: cada ligação usa PRAGMA secure_delete = ON (as páginas libertadas ficam a zeros) e, em modo WAL, o purge faz
    // wal_checkpoint(TRUNCATE); o texto apagado não fica nos bytes do .sqlite nem no -wal.
    // MySQL/MariaDB: NÃO é possível garantir o mesmo. O InnoDB pode manter páginas libertadas (e o redo/undo log) até serem
    // reutilizadas. Recomendação: usar SQLite ou correr periodicamente OPTIMIZE TABLE ba_answer_text (o comando
    // "php lib/cli.php purge" já o faz depois de apagar linhas em MySQL/MariaDB).
    // --- M4 · conta (lib/modules/conta.php). Valores por omissão entre parênteses. ---
    // Interruptor das contas: só true liga registo e entrada. Por omissão estão desligadas (e as ligações para a conta escondidas) até
    // haver decisão sobre menores e proteção de dados. O treino sem conta não depende disto.
    // 'accounts_enabled' => true,
    // Conferir tudo sem mostrar credenciais: php lib/cli.php diagnostico --rede
    // 'session_ttl' => 2592000,              // duração da sessão em segundos (30 dias)
    // 'cookie_secure' => true,               // false SÓ para http local
    // 'cookie_path' => null,                 // null: pasta-mãe de treino/ (ex.: /exercicios/)
    // 'site_url' => '',                      // origem usada nas ligações dos emails, ex.: 'https://exemplo.pt'
    // 'verify_ttl' => 172800, 'reset_ttl' => 3600, 'password_min' => 8,
    // Google: sem google_client_id a ação google responde 503 google_indisponivel.
    // 'google_client_id' => '',              // client id público (credencial do responsável)
    // 'google_jwks_file' => null,            // JWKS local (testes); senão usa google_jwks_url com cache em _dados
    // 'google_jwks_url' => 'https://www.googleapis.com/oauth2/v3/certs', 'google_jwks_ttl' => 21600, 'google_leeway' => 30,
    // Email: 'file' (omissão) escreve _dados/outbox/*.eml e NUNCA envia; 'mail' (função mail()), 'smtp' ou 'null' só por configuração.
    // Sem 'smtp' ou 'mail' (e site_url) o registo por email e a recuperação ficam fechados: não se promete uma mensagem que não chega.
    // 'mail_adapter' => 'file', 'mail_from' => 'Bom Aluno <nao-responder@exemplo.pt>',
    // secure: 'tls' (STARTTLS, porta 587) ou 'ssl' (porta 465); o certificado do servidor é sempre verificado.
    // 'mail_smtp' => array('host' => '', 'port' => 587, 'secure' => 'tls', 'user' => '', 'pass' => '', 'timeout' => 10),
    // Limites [máximo, janela em segundos]:
    // 'auth_limits' => array('login_ip' => array(100, 900), 'login_email' => array(8, 900), 'register_ip' => array(60, 3600),
    //     'register_email' => array(5, 3600), 'forgot_ip' => array(60, 3600), 'forgot_email' => array(3, 3600),
    //     'token_ip' => array(60, 3600), 'google_ip' => array(100, 900)),
    // NOTA (aceite): o limite login_email conta tentativas por email, existam ou não; quem enviar tentativas falhadas para o
    // email de outra pessoa consegue bloquear temporariamente o login dessa conta (até ao fim da janela, 15 min por omissão).
    // O JWKS do Google só é pedido à URL configurada em google_jwks_url (https://); um «kid» desconhecido só provoca nova
    // ida à rede de 10 em 10 minutos (cache negativa). A ligação de verificação do email exige a palavra-passe do registo
    // que a gerou ({token, password}); cada conta por verificar tem no máximo 5 ligações pendentes (aceite: quem fizer vários registos
    // com o email de outra pessoa pode empurrar as ligações antigas dela para fora e gastar o limite register_email; só atrasa a
    // verificação, não dá acesso à conta).

    // --- Programa anual e simulação (lotes A e B) ---
    // 'exam_year_rollover' => '08-01',       // MM-DD, fuso Europe/Lisbon. Antes desta data o ano do exame é o ano civil; a partir dela, o seguinte.
    //                                        // O ano muda sozinho (2028, 2029...): só é preciso o catálogo trazer o programa desse ano.
    // 'allow_synthetic_simulation' => false, // NUNCA em produção: aceita estruturas de simulação com synthetic:true (ensaios de teste)

    // --- M5 · comunidade (lib/modules/comunidade.php) ---
    // 'metrics_enabled' => false,            // contadores diários agregados (ação event); desligado não guarda nada
    // 'community_min' => 50,                 // participantes distintos mínimos para mostrar estatísticas de um item
    // 'community_prior' => 10,               // força da suavização para a média da área
    // Dificuldade por família de perguntas (primeira tentativa de cada aluno; só correção automática):
    // 'stats_min_participants' => 50,        // participantes mínimos para classificar/mostrar a dificuldade de uma família
    // 'difficulty_thresholds' => array('facil' => 0.75, 'intermedia' => 0.50, 'dificil' => 0.25), // fração de acertos à primeira; abaixo de 'dificil' = muito_dificil
    // Reconstruir os agregados a partir das tentativas entregues: php lib/cli.php stats-rebuild
    // Estatísticas por versão da correção e contra visitantes artificiais (C15):
    // 'difficulty_smoothing' => 10,          // m da taxa suavizada (média da disciplina); 0 = taxa bruta
    // 'difficulty_suspect' => array('low' => 0.05, 'high' => 0.98), // taxa bruta extrema = suspeita (php lib/cli.php stats-suspects)
    // 'stats_qualify' => array('visitor_distinct_days' => 2, 'min_seconds_per_item' => 3), // quem conta como participante
    // Retificar tentativas quando a correção muda no catálogo: php lib/cli.php regrade [--dry-run] [--json]
    // Publicidade discreta (desligada por omissão): só no resultado, no histórico e no progresso, nunca na sessão nem na revisão.
    // A página tem de definir window.BA_AD_RENDER(el, slot); a altura (90–600 px) fica reservada antes de carregar.
    // 'ads' => array('enabled' => false, 'slots' => array('resultado' => array('height' => 250), 'historico' => array('height' => 250),
    //     'progresso' => array('height' => 250))),
    // 'report_limits' => array('owner' => array(20, 3600), 'ip' => array(120, 3600)),
    // ATENÇÃO: os comentários dos relatos (ba_reports.comment e a exportação) são TEXTO EM BRUTO, não HTML. Quem os mostrar
    // (painel, email, ExamCrew) tem de os escapar (htmlspecialchars ou equivalente); nunca os inserir como HTML.
    // Destino de inscrição (desligado). href = url + params + subject (disciplina) + origem (resultado | historico | progresso); nunca notas, respostas, emails ou ids.
    // 'signup' => array('enabled' => false, 'url' => '', 'label' => 'Conhecer as explicações',
    //     'params' => array('utm_source' => 'bomaluno', 'utm_medium' => 'treino', 'utm_campaign' => 'CAMPANHA'), 'subject_param' => 'subject', 'origin_param' => 'origem'),
);
