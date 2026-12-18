# Bom Aluno · operação

Como preparar, ativar, migrar, reverter e desativar. Nada disto foi feito em produção: tudo foi ensaiado localmente (PHP 8.2 do XAMPP, SQLite; a bateria PHP também correu numa MariaDB 10.4 local isolada). O estado de cada parte está em PROGRESSO.md.

## O que muda na exportação

| Parte | Com `bomAluno` desligado (omissão) | Com `bomAluno` ligado (`?bomaluno=1` ou `BOM_ALUNO=1`) |
|---|---|---|
| Âncoras `#pergunta-N` / `#exercicio-N` | Congeladas pelos livros de `data/bom-aluno/` (sempre) | Igual |
| Auditoria | Destino e identidade de cada fragmento; trocas de conteúdo face ao livro anterior são erro; fragmentos publicados que deixam de abrir uma pergunta e páginas do livro por migrar são aviso (sempre) | Igual |
| Páginas públicas | Iguais às de antes, exceto as 214 páginas das correções SEO (só title, description e H1) | + link «Treinar …» na disciplina, botão «Resolver em modo treino» na prova e «Treinar este tema» no tema (fragmento, sem parâmetros) |
| `/exercicios/treino/`, `/exercicios/conta/` | Não existem | Páginas `noindex`, fora do sitemap, sem publicidade nem medição, estáticas (não comprimidas) |
| `_inc/head.php`, `topo.php`, `rodape.php` | Imprimem o mesmo que antes | Nas páginas da app (`$baSemPublicidade`) não carregam GTM, gtag, AdSense nem os `preconnect` à Google |
| `_app/bomaluno/` | Não existe | Catálogo (chaves e critérios só aqui), código PHP, `.htaccess` a negar acesso |
| `_dados/` | Nunca exportado | Nunca exportado; o PHP cria-o no servidor com `.htaccess` a negar acesso |

## Livros de identidade (`data/bom-aluno/`)

- `identidade.json`: um ID por item (`ba` + 8 caracteres), atribuído uma vez.
- `ancoras.json`: número de cada item em cada página, por chave estável (`prova|…`, `tema|…`). A semente veio por caminho de URL; cada página passa à chave estável na primeira construção.
- `semente-2026-12-17.json`: relatório da semente feita a partir do site publicado (72 270 fragmentos, todos mantidos).
- A exportação real guarda os livros quando o ZIP fica escrito (também com `force=1`); as 10 gerações anteriores ficam em `historico/`.
- Se um livro estiver corrompido, se faltar um dos dois, ou se desaparecerem de uma pasta que já os teve, a exportação para (não renumera às cegas). Repor a partir de `historico/`.
- Fazer a primeira exportação real com os livros antes de mudar o slug de qualquer disciplina ou prova (até lá as páginas da semente estão por caminho).
- Nunca apagar estes ficheiros nem o `historico/`.

## Ensaio local

```
node --import ./scripts/bom-aluno/register.mjs scripts/bom-aluno/build-local.mjs --out <pasta fora de data/ e src/> [--estatico] [--bomaluno]
C:/xampp/php/php.exe -S 127.0.0.1:8795 -t <pasta> scripts/bom-aluno/php-router.php
```

- A construção local só lê `data/`. Os livros que essa construção guardaria ficam em `<pasta>/_build/`.
- Para o treino: criar `<pasta>/exercicios/_dados/config.php` a partir de `config.exemplo.php` (SQLite numa pasta de ensaio, `cookie_secure => false` em http local).
- Testes: `node --import ./scripts/bom-aluno/register.mjs --test src/lib/bomAluno/*.test.mjs`; PHP `C:/xampp/php/php.exe src/site-export/bomaluno/tests/run.php` (MySQL/MariaDB com `BA_TEST_DSN`); browser `node src/site-export/bomaluno/ui-tests/run.mjs` (servidor em 127.0.0.1:8795).

## Preparar o servidor (quando houver autorização)

1. Confirmar PHP 7.4 ou mais recente com PDO e `pdo_sqlite` (ou `pdo_mysql`), `openssl` e `zlib`. A compatibilidade com 7.4 não foi verificada (só 8.2).
2. Criar `exercicios/_dados/config.php` a partir de `_app/bomaluno/config.exemplo.php`. Credenciais (base de dados, Google, email) só neste ficheiro, nunca na exportação.
3. Confirmar no servidor que `/exercicios/_app/bomaluno/catalogo.json` e `/exercicios/_dados/` respondem 403.
4. Primeiro envio com `enabled => false` em config.php: a API responde 503 e o resto do site não depende dela.
5. Cron diário recomendado: `php exercicios/_app/bomaluno/lib/cli.php purge` (apaga o texto escrito com mais de 90 dias, os `.bak` antigos e, em MySQL, corre `OPTIMIZE TABLE`). Sem cron, o purge corre no primeiro pedido de cada dia.
6. Ativar com `enabled => true`.

## Retenção do texto escrito (90 dias)

- `retention_days` nunca passa de 90. As leituras escondem o texto expirado logo no prazo; o apagamento físico corre no purge.
- SQLite: `secure_delete` ligado e o WAL esvaziado depois do purge (o texto apagado não fica nos bytes do ficheiro).
- MySQL/MariaDB: o InnoDB pode manter páginas libertadas até serem reutilizadas; o purge corre `OPTIMIZE TABLE ba_answer_text`. Preferir SQLite se for possível.
- As cópias `*.pre-vN.bak` feitas antes de migrar são apagadas ao fim de `backup_keep_days` (omissão 7, máximo 30). Cópias feitas à mão (FTP, cópias do alojamento) ficam fora deste controlo e têm de respeitar o mesmo prazo.

## Migrações

- Uma por ficheiro em `lib/migrations/` (001 núcleo, 002 estudo, 003 conta, 004 comunidade, 005 regras congeladas e prazos das tentativas, 006 primeira tentativa por família e estatísticas agregadas). Cada uma aplicada fica registada em `ba_meta` (`migration:<n>`); o PHP aplica todas as que faltam, por ordem, no primeiro pedido. Aplicar duas vezes não muda nada.
- Antes de uma exportação com migrações novas: copiar `_dados/bomaluno.sqlite` (ou `mysqldump`) para fora da pasta pública. O PHP também deixa uma cópia `.pre-vN.bak` (ver retenção).
- Nada foi publicado: a 003 foi alterada no lugar durante a V1. Bases de ensaio criadas antes de 17-12 têm de ser recriadas.

## Reverter

- Código: exportar com a opção desligada (as páginas públicas voltam a não ter as entradas) ou repor a exportação anterior. Os dados de `_dados/` ficam intactos.
- Formato das páginas: `?formato=estatico` mantém-se como reversão do formato comprimido.
- Base de dados: repor a cópia feita antes da migração. No primeiro pedido o purge corre logo se o último purge for antigo (`purge_on_open`), por isso o texto expirado da cópia não volta.
- Livros de identidade: repor a geração pretendida de `historico/`.

## Desativar

- Rápido: `enabled => false` em `_dados/config.php` (503 na API; as páginas de treino mostram aviso).
- Completo: exportar com a opção desligada e apagar `treino/`, `conta/` e `_app/bomaluno/` pelo `_aplicar.php` da exportação. `_dados/` só se apaga à mão, depois de copiar.

## Contas e comunidade

- Email + palavra-passe: a ligação de verificação só confirma a conta com a palavra-passe escolhida nesse registo (evita o sequestro por pré-registo). Até 5 ligações pendentes por email.
- O limite de tentativas por email (`login_email`) permite a alguém atrasar o login de outro email durante 15 minutos (aceite).
- Limites por IP usam `REMOTE_ADDR`; atrás de proxy ou CDN é preciso decidir `X-Forwarded-For`.
- Relatos: os comentários ficam em texto bruto (emails e telefones removidos). Quem os mostrar tem de escapar o texto. A exportação é `php lib/export-relatos.php`; a importação no ExamCrew é idempotente e não cria trabalhos sem aprovação.
- Estatísticas coletivas e dificuldade: contam só a primeira resposta corrigida automaticamente de cada dono a cada família de perguntas (todas as versões), nunca a autoavaliação. Só aparecem com 50 ou mais participantes; níveis por taxa de acerto à primeira: ≥ 0,75 fácil, ≥ 0,50 intermédia, ≥ 0,25 difícil, abaixo muito difícil (configuráveis em `difficulty_thresholds`). As tabelas `ba_item_first` e `ba_item_stats` não guardam texto e não são apagadas pela retenção.
- `php lib/cli.php stats-rebuild` reconstrói as estatísticas a partir das tentativas que ainda existem (as já apagadas pela retenção deixam de contar). Em MySQL/MariaDB corre numa transação longa: fazer fora de horas.
- Com muitos visitantes falsos é possível mexer nos rótulos de dificuldade ou deduzir o resultado de um aluno anónimo; o impacto é baixo e os limites de ritmo por IP travam o volume.

## Programa anual, simulação e correção numérica

- Ano do exame: `exam_year_rollover` (omissão `"08-01"`, hora de Lisboa). Até essa data o ano do exame é o ano civil; a partir dela é o seguinte. Funciona para qualquer ano sem mudar código.
- Programas: aprovados no ExamCrew (`/bom-aluno/programa`) por ano e código de prova. Só `treino_validado` e `simulacao_validada` entram na exportação; um ano sem programa validado oferece estudo livre e os anos anteriores aparecem como arquivo. O ano e os temas ficam congelados no início de cada tentativa (`ba_attempt_rules`).
- Simulação: a estrutura oficial (grupos, posições, cotações, escolha de k em n, melhores N, duração, tolerância, materiais, escala) é guardada no programa do ano e só fica disponível com estado `simulacao_validada`, estrutura válida e perguntas suficientes. A composição, o tempo e a entrega automática são do servidor. Estruturas marcadas `synthetic` (ensaio) só aparecem com `allow_synthetic_simulation => true`; em produção deixar `false`. Nenhuma estrutura oficial real foi validada até agora.
- Correção numérica: regras em `data/bom-aluno/correcao-numerica.json`, propostas em `/bom-aluno/numerica` e aprovadas uma a uma pelo responsável. Sem regra aprovada, a pergunta fica em autoavaliação. A resposta numérica (até 64 caracteres) não é texto livre e não entra na retenção de 90 dias.
- `docs/bom-aluno/correcao-numerica-propostas.json`: as 163 propostas geradas a partir das provas locais (17/18-12), guardadas só para revisão. Nenhuma está aprovada e a exportação não lê este ficheiro. Para ativar uma regra, revê-la e aprová-la em `/bom-aluno/numerica`.

## Serviços externos (bloqueados por dados do responsável)

| Serviço | Estado local | Para ligar |
|---|---|---|
| Google (entrar com Google) | Verificação RS256 testada com chaves de teste; sem client id o botão não aparece | `google_client_id` e JWKS (URL ou cópia em `google_jwks_file`) em config.php |
| Email (verificação, recuperação) | Caixa de saída em ficheiro (`_dados/outbox/`), nunca envia | SMTP ou serviço do responsável e `site_url` em config.php |
| Destino de inscrição (explicador) | Desligado | URL e parâmetros aprovados em config.php (`signup`) |
| Métricas agregadas | Desligadas (`metrics_enabled => false`) | Ligar em config.php |
| Contas em produção | — | Validação RGPD e de menores, e política de cópias de segurança compatível com os 90 dias |
