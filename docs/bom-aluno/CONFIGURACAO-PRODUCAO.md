# Bom Aluno · configuração de produção

Todas as chaves que o PHP do treino lê, com o valor por omissão, o valor recomendado para produção e o que muda. Nada aqui foi aplicado em produção. Os passos de preparação, migração e reversão estão em `OPERACAO.md`; o que falta de fora está em `DEPENDENCIAS-EXTERNAS.md`.

## Onde fica

- Ficheiro: `exercicios/_dados/config.php` no servidor, criado a partir de `exercicios/_app/bomaluno/config.exemplo.php`. Devolve um `array(...)`; o que não estiver lá usa a omissão.
- Alternativa: variável de ambiente `BA_CONFIG` com o caminho de outro ficheiro.
- Credenciais (base de dados, SMTP, Google) só neste ficheiro. A exportação nunca o gera nem o envia, e `_dados/` responde 403.
- Mudanças de configuração não precisam de nova exportação.

## Exemplo mínimo para a primeira ativação

```php
<?php
return array(
    'enabled' => false,            // primeiro envio: API em 503; mudar para true depois de confirmar os 403
    'dsn' => null,                 // SQLite em _dados/ (recomendado pela retenção); ou 'mysql:host=...;dbname=...;charset=utf8mb4'
    'site_url' => 'https://<domínio do site>',
    'cookie_secure' => true,
);
```

Tudo o resto fica desligado até haver decisão: contas com Google ou email, métricas, convite de inscrição, publicidade.

Conferir em qualquer altura, também com `enabled => false`: `php exercicios/_app/bomaluno/lib/cli.php diagnostico --rede`. Mostra o que está certo, desligado ou errado; nunca mostra credenciais e não envia emails.

## Núcleo

| Chave | Omissão | Produção | Efeito |
|---|---|---|---|
| `enabled` | `true` | `false` no 1.º envio, depois `true` | `false`: API em 503, sem tocar na base |
| `test_mode` | `false` | `false` (nunca `true`) | Relógio controlado e falhas injetáveis dos testes |
| `allow_synthetic_simulation` | `false` | `false` | Aceita estruturas de simulação de ensaio |
| `dsn`, `user`, `pass` | `null` | SQLite ou credenciais do alojamento | Base de dados |
| `sqlite_wal` | `true` | omissão; `false` só se `_dados/` estiver numa pasta de rede | SQLite aguenta vários alunos a gravar ao mesmo tempo |
| `data_dir`, `catalog_dir` | `_dados/`, `_app/bomaluno/` | omissão | Pastas |
| `retention_days` | 90 | 90 (máximo 90) | Prazo do texto escrito |
| `max_text_chars`, `max_body_bytes`, `max_items_per_attempt` | 20000, 65536, 120 | omissão | Limites de pedido |
| `rate_ip_per_min`, `rate_owner_per_min` | 300, 240 | subir o primeiro para uso em escolas (uma turma partilha o IP); rever atrás de CDN | Limites de ritmo (por `REMOTE_ADDR`) |
| `opportunistic_purge`, `purge_interval`, `purge_on_open` | `true`, 86400, `true` | omissão; com cron pode ficar `opportunistic_purge => false` | Purge diário |
| `backup_keep_days` | 7 | 7 (1 a 30) | Cópias `.pre-vN.bak` antes de migrar e `.copia-*.bak` de `cli.php copia` |
| `exam_year_rollover` | `'08-01'` | omissão | Mudança do «ano do exame» (hora de Lisboa) |

## Contas (desligadas até à decisão RGPD e de menores)

| Chave | Omissão | Efeito |
|---|---|---|
| `accounts_enabled` | `null` (desligadas; ligadas só com `test_mode`) | `true` liga registo e entrada. Desligadas: as ações respondem 503 `contas_desligadas` e as ligações para a conta só aparecem a quem já tinha sessão, que pode sair, exportar e eliminar |
| `session_ttl` | 2592000 (30 dias) | Duração da sessão |
| `cookie_secure` | `true` | `false` só em http local |
| `cookie_path` | `null` (pasta-mãe de `treino/`) | Caminho do cookie |
| `site_url` | `''` | Origem das ligações nos emails |
| `verify_ttl`, `reset_ttl`, `password_min` | 172800, 3600, 8 | Prazos e mínimo de palavra-passe |
| `google_client_id` | `''` | Vazio: botão do Google escondido (503 `google_indisponivel`) |
| `google_jwks_url`, `google_jwks_file`, `google_jwks_ttl`, `google_leeway` | URL da Google, `null`, 21600, 30 | Verificação dos tokens do Google |
| `mail_adapter` | `'file'` | `file` (caixa de saída em `_dados/outbox`), `mail`, `smtp` ou `null`. Sem `smtp`/`mail` e `site_url`, o registo por email e a recuperação ficam fechados (503 `email_indisponivel`) |
| `mail_from`, `mail_smtp` | — | Remetente e servidor SMTP (`host`, `port`, `secure`, `user`, `pass`, `timeout`) |
| `auth_limits` | ver `config.exemplo.php` | Limites de entrada, registo, recuperação e Google |

## Comunidade, estatísticas e retificações

| Chave | Omissão | Efeito |
|---|---|---|
| `community_min` | 50 | Participantes distintos para mostrar estatísticas de uma pergunta |
| `community_prior` | 10 | Suavização das taxas por pergunta |
| `stats_min_participants` | 50 | Participantes (por família e versão da correção) para classificar a dificuldade; não descer abaixo de 50 |
| `difficulty_thresholds` | `facil` 0,75, `intermedia` 0,50, `dificil` 0,25 | Abaixo de `dificil` é «muito difícil» |
| `difficulty_smoothing` | 10 | m da taxa suavizada para a média da disciplina; 0 usa a taxa bruta |
| `difficulty_suspect` | `low` 0,05, `high` 0,98 | Taxas brutas extremas ficam «suspeitas» e fora do filtro de difíceis (`php lib/cli.php stats-suspects`) |
| `stats_qualify` | `visitor_distinct_days` 2, `min_seconds_per_item` 3 | Quem conta como participante: conta verificada, ou visitante com atividade em 2 dias; entregas com menos de 3 s por pergunta não contam |
| `report_limits` | dono 20/h, IP 120/h | Relatos de problemas |

Depois de aplicar a migração 7 numa base existente: `php exercicios/_app/bomaluno/lib/cli.php stats-rebuild`. Depois de cada exportação com chaves de correção alteradas: `php exercicios/_app/bomaluno/lib/cli.php regrade --dry-run` e, se o relatório fizer sentido, `regrade` (ver `OPERACAO.md`).

## Progresso e plano diário

| Chave | Omissão | Efeito |
|---|---|---|
| `plan_max_reviews` | 6 | Revisões devidas por dia (as mais atrasadas primeiro) |
| `plan_repeat_days` | 7 | Não repetir perguntas vistas há menos de N dias quando há alternativas |
| `progress_min_evidence` | 4 | Respostas corrigidas (em 2 sessões) para dizer que um tema é forte ou fraco |
| `progress_min_community_families` | 5 | Famílias com estatísticas para mostrar a comparação com a comunidade |

O tempo do plano é escolhido pelo aluno (10 a 120 minutos, 25 por omissão); não é configuração.

## Inscrição Da Vinci, medição e publicidade (desligadas)

| Chave | Omissão | Efeito |
|---|---|---|
| `signup` | `enabled => false` | Convite depois do resultado. `url` (http ou https), `label`, `params` fixos da campanha (`utm_*`), `subject_param`, `origin_param`. Seguem a disciplina (`subject`) e a origem (`origem`: `historico` ao carregar em «Rever» no histórico, `resultado` nos outros casos: logo após a entrega, ao recarregar ou por ligação direta; `progresso` está aceite mas ainda não tem convite); nunca nota, respostas, tema nem identificadores |
| `metrics_enabled` | `false` | Contadores diários agregados: `treino_inicio`, `treino_entregue`, `revisao_aberta`, `inscricao_vista`, `inscricao_clique` todos com a disciplina (vista e clique 1 por sessão, disciplina e dia). Inscrições confirmadas só pela linha de comandos (`php lib/export-relatos.php --inscricao-confirmada=N --disciplina=<id>`). Quadro por disciplina: `php lib/export-relatos.php --inscricoes [--desde=] [--ate=] [--csv]` |
| `ads` | `enabled => false`, sem espaços | Espaços permitidos: `resultado`, `historico`, `progresso` (`height` de 90 a 600 px, reservada antes de carregar). Nunca na sessão nem na revisão. A página tem de definir `window.BA_AD_RENDER(el, slot)`; sem o gancho o espaço não aparece |

Exemplo, para quando houver URL e parâmetros aprovados:

```php
'signup' => array('enabled' => true, 'url' => 'https://<formulário aprovado>', 'label' => 'Conhecer as explicações',
    'params' => array('utm_source' => 'bomaluno', 'utm_medium' => 'treino', 'utm_campaign' => '<campanha>')),
'metrics_enabled' => true,
```

As páginas do treino e da conta não carregam GTM, gtag nem AdSense do site (`$baSemPublicidade`). A publicidade do treino só existe pelo gancho acima.

## Tarefas agendadas recomendadas

| Comando (a partir da raiz pública) | Frequência | Para quê |
|---|---|---|
| `php exercicios/_app/bomaluno/lib/cli.php purge` | diária | Retenção de 90 dias, cópias antigas, `OPTIMIZE` em MySQL |
| `php exercicios/_app/bomaluno/lib/cli.php stats-rebuild` | semanal, fora de horas | Estatísticas sem as tentativas já apagadas e sem participantes desqualificados |
| `php exercicios/_app/bomaluno/lib/cli.php stats-suspects` | semanal (leitura) | Lista de famílias com taxas suspeitas para rever |
| `php exercicios/_app/bomaluno/lib/cli.php regrade --dry-run` | depois de cada exportação | Ver o que uma retificação mudaria antes de aplicar |

## Do lado do ExamCrew (exportação)

| Opção | Omissão | Efeito |
|---|---|---|
| `?bomaluno=1` ou `BOM_ALUNO=1` (`?bomaluno=0` desliga) | o que o último envio confirmado tinha | Inclui `treino/`, `conta/`, `_app/bomaluno/` e as entradas nas páginas públicas |
| `?formato=estatico` | comprimido | Reversão do formato das páginas |
| Programas anuais | nenhum validado | Validados um a um em `/bom-aluno/programa` |
| Regras numéricas | nenhuma aprovada | Aprovadas uma a uma em `/bom-aluno/numerica` |
