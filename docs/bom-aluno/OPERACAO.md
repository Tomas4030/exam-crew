# Bom Aluno · operação

Como preparar, ativar, migrar, reverter e desativar. A versão de 20-12-2026 (código do commit `50031a1`) está publicada em `https://www.examesnacionais.com.pt/exercicios/treino/`, com o registo de contas aberto. O que veio depois só foi ensaiado localmente: PHP 8.2 e Apache 2.4 do XAMPP, SQLite e MariaDB 10.4 isolada. O estado de cada parte está em PROGRESSO.md.

## O que muda na exportação

Sem opção nenhuma (o botão da aplicação), a exportação mantém o que o último envio confirmado tinha: se levava o treino, volta a levar. `?bomaluno=1` ou `BOM_ALUNO=1` ligam; `?bomaluno=0` desliga.

| Parte | Com `bomAluno` desligado | Com `bomAluno` ligado |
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
- Apache verdadeiro (é o único ensaio que testa os `.htaccess`): `node scripts/bom-aluno/ensaio-servidor.mjs --site <pasta> --tmp <pasta temporária> [--mysql] --verificar --treino` ou `--carga 60`. Opções no início do ficheiro.
- Para o treino: criar `<pasta>/exercicios/_dados/config.php` a partir de `config.exemplo.php` (SQLite numa pasta de ensaio, `cookie_secure => false` em http local).
- Testes: `node --import ./scripts/bom-aluno/register.mjs --test src/lib/bomAluno/*.test.mjs`; PHP `C:/xampp/php/php.exe src/site-export/bomaluno/tests/run.php` (MySQL/MariaDB com `BA_TEST_DSN`); browser `node src/site-export/bomaluno/ui-tests/run.mjs` (servidor em 127.0.0.1:8795).

## Atualizar o site publicado

Ensaiado por inteiro em Apache, da versão de 20-12 para a atual, em SQLite e em MariaDB: treinos antigos, treino a meio e histórico mantêm-se, e nenhuma página ficou incompleta durante o envio.

1. No servidor, `php exercicios/_app/bomaluno/lib/cli.php copia` ainda não existe na versão de 20-12: com o SQLite, pôr `enabled => false`, copiar `_dados/bomaluno.sqlite` (e `-wal`, se existir) para fora da pasta pública e voltar a `true`. Com MySQL, `mysqldump`.
2. Exportar alterações na aplicação e enviar o ZIP como dizem as suas instruções.
3. Abrir o `_aplicar.php` uma vez. Tem de responder «Com problemas: 0» e «bloqueado» para `_app/`, `_app/bomaluno/` e `_dados/`. Pode levar alguns minutos.
4. De qualquer computador: `node scripts/bom-aluno/verificar-servidor.mjs --site https://www.examesnacionais.com.pt/exercicios/`. Só lê. Com `--treino` faz também um treino de ensaio, que fica na base.
5. No servidor: `php exercicios/_app/bomaluno/lib/cli.php diagnostico --rede`. Mostra também, só em número, as contas criadas enquanto o registo esteve aberto e os emails que ficaram em `_dados/outbox` sem sair. Decidir o que fazer com eles antes de apagar: com as contas fechadas, quem não tem sessão aberta não consegue entrar, exportar nem apagar os dados.
6. Só depois, «Confirmar envio do site» na aplicação.
7. `php exercicios/_app/bomaluno/lib/cli.php regrade --dry-run` e, se fizer sentido, `regrade` (ver «Retificações»).

## Preparar um servidor novo

1. Confirmar PHP 7.4 ou mais recente com PDO e `pdo_sqlite` (ou `pdo_mysql`), `openssl` e `zlib`. A compatibilidade com 7.4 não foi verificada (só 8.2).
2. Criar `exercicios/_dados/config.php` a partir de `_app/bomaluno/config.exemplo.php`. Credenciais (base de dados, Google, email) só neste ficheiro, nunca na exportação.
3. Primeiro envio com `enabled => false` em config.php: a API responde 503 e o resto do site não depende dela. O `.htaccess` de `_dados/` é criado pelo `_aplicar.php` ou no primeiro pedido à API, mesmo desligada.
4. `verificar-servidor.mjs --site … --desligado` sem erros. Se disser «ABERTAS À WEB», o alojamento ignora os `.htaccess`: não avançar, porque as respostas certas e os dados dos alunos ficam públicos.
5. Cron diário recomendado: `php exercicios/_app/bomaluno/lib/cli.php purge` (apaga o texto escrito com mais de 90 dias, os `.bak` antigos e, em MySQL, corre `OPTIMIZE TABLE`). Sem cron, o purge corre no primeiro pedido de cada dia.
6. `php exercicios/_app/bomaluno/lib/cli.php diagnostico --rede` sem erros.
7. Ativar com `enabled => true` e repetir o verificador sem `--desligado`.

## Carga

Medido no XAMPP, num portátil, com `ensaio-servidor.mjs --carga` (o alojamento terá outros valores):

- 60 alunos em simultâneo e sem pausas entre pedidos: SQLite 77 pedidos/s e MariaDB 87 pedidos/s, sem erros. A SQLite teve gravações de 5 s no pior caso, perto do limite de espera; acima disto convém MariaDB.
- Antes de a SQLite passar a WAL, o mesmo ensaio só acabava 26 dos 60 treinos. A versão publicada em 20-12 ainda tem esse limite.
- `rate_ip_per_min` (300) conta todos os alunos da mesma rede. Uma turma de 28 já o atinge: a aplicação volta a gravar ao fim de um minuto e nada se perde, mas começar um treino pode dar erro. Para uso em escolas, subir em config.php (por exemplo 1500); o limite por aluno (`rate_owner_per_min`) mantém-se.
- SQLite usa WAL: ao lado de `bomaluno.sqlite` aparecem `-wal` e `-shm`. Nunca copiar só o `.sqlite` com o site ligado; usar `cli.php copia`. Se `_dados/` estiver numa pasta de rede, `sqlite_wal => false`.

## Cópias de segurança

- SQLite: `php exercicios/_app/bomaluno/lib/cli.php copia` faz uma cópia de um só instante, com o site a funcionar ou parado (`enabled => false`), e confirma-a. Não migra nem altera a base. Fica em `_dados/` (fechada à web) e o purge apaga-a ao fim de `backup_keep_days`; com `enabled => false` o purge não corre e tem de ser apagada à mão. Se for interrompida, o resto (`.parte`) não serve para repor e sai na cópia ou no purge seguintes, passada uma hora; com o site parado, apagá-lo também à mão. Precisa de SQLite 3.27 ou mais.
- As respostas escritas que fariam 90 dias dentro do prazo da cópia não seguem nela (com 7 dias, as que já têm 83 ou mais); tudo o resto segue. Repor uma cópia perde só esse texto, que estava a dias de ser apagado.
- Uma cópia no mesmo servidor não protege da perda do servidor: guardar outra fora, cifrada, e apagá-la ao fim dos mesmos `backup_keep_days`. Guardada mais tempo, volta a ter texto com mais de 90 dias.
- MySQL/MariaDB: `mysqldump` ou as cópias do alojamento. Levam todo o texto: guardadas N dias, contêm texto até 90 + N dias.
- Repor: `enabled => false`, apagar `bomaluno.sqlite-journal`, `bomaluno.sqlite-wal` e `bomaluno.sqlite-shm` se existirem (se ficarem, o SQLite aplica-os à cópia e pode corrompê-la), pôr a cópia no lugar de `bomaluno.sqlite`, `enabled => true`.

## Retenção do texto escrito (90 dias)

- `retention_days` nunca passa de 90. As leituras escondem o texto expirado logo no prazo; o apagamento físico corre no purge.
- SQLite: `secure_delete` ligado e o WAL esvaziado depois do purge (o texto apagado não fica nos bytes do ficheiro).
- MySQL/MariaDB: o InnoDB pode manter páginas libertadas até serem reutilizadas; o purge corre `OPTIMIZE TABLE ba_answer_text`. Preferir SQLite se for possível.
- As cópias `*.pre-vN.bak` feitas antes de migrar são apagadas ao fim de `backup_keep_days` (omissão 7, máximo 30). Levam todo o texto da base, por isso podem conter texto com até 90 dias mais esse prazo; depois de confirmar a migração, apagá-las à mão. As de `cli.php copia` não têm este efeito (ver «Cópias de segurança»). Cópias feitas à mão (FTP, cópias do alojamento) ficam fora deste controlo e têm de respeitar o mesmo prazo.

## Migrações

- Uma por ficheiro em `lib/migrations/` (001 núcleo, 002 estudo, 003 conta, 004 comunidade, 005 regras congeladas e prazos das tentativas, 006 primeira tentativa por família e estatísticas agregadas, 007 versões da correção, retificações e estatísticas por versão). Cada uma aplicada fica registada em `ba_meta` (`migration:<n>`); o PHP aplica todas as que faltam, por ordem, no primeiro pedido. Aplicar duas vezes não muda nada.
- Antes de uma exportação com migrações novas: `php lib/cli.php copia` (ou `mysqldump`) e levar a cópia para fora da pasta pública. O PHP também deixa uma cópia `.pre-vN.bak` (ver retenção).
- A versão publicada em 20-12 já tem as sete. A partir daqui nenhuma se altera no lugar: mudanças são migrações novas. Bases de ensaio criadas antes de 17-12 têm de ser recriadas.
- Depois da 007 numa base com dados: `php lib/cli.php stats-rebuild` (as estatísticas passam para `ba_first_answers`, `ba_family_stats` e `ba_owner_quality`; `ba_item_first` e `ba_item_stats` deixam de ser lidas e o `stats-rebuild` completo esvazia-as).

## Reverter

- Código: repor `_app/bomaluno/`, `treino/` e `conta/` da exportação anterior. Ensaiado: a versão de 20-12 abre a base já usada pela atual e os treinos continuam lá. Atenção: repor a de 20-12 volta a abrir o registo de contas. Os dados de `_dados/` ficam intactos.
- Formato das páginas: `?formato=estatico` mantém-se como reversão do formato comprimido.
- Base de dados: repor a cópia feita antes da migração. No primeiro pedido o purge corre logo se o último purge for antigo (`purge_on_open`), por isso o texto expirado da cópia não volta.
- Livros de identidade: repor a geração pretendida de `historico/`.

## Desativar

- Rápido: `enabled => false` em `_dados/config.php` (503 na API; as páginas de treino mostram aviso).
- Completo: exportar com `?bomaluno=0`. A auditoria trava, porque `treino/` e `conta/` desaparecem do site; é de propósito e exige uma decisão expressa. O `_aplicar.php` apaga `treino/`, `conta/` e `_app/bomaluno/`. `_dados/` só se apaga à mão, depois de copiar.

## Contas e comunidade

- Email + palavra-passe: a ligação de verificação só confirma a conta com a palavra-passe escolhida nesse registo (evita o sequestro por pré-registo). Até 5 ligações pendentes por email.
- O limite de tentativas por email (`login_email`) permite a alguém atrasar o login de outro email durante 15 minutos (aceite).
- Limites por IP usam `REMOTE_ADDR`; atrás de proxy ou CDN é preciso decidir `X-Forwarded-For`.
- Relatos: os comentários ficam em texto bruto (emails e telefones removidos). Quem os mostrar tem de escapar o texto. A exportação é `php lib/export-relatos.php`; a importação no ExamCrew é idempotente e não cria trabalhos sem aprovação.
- Estatísticas coletivas e dificuldade (ronda 5): contam só a primeira resposta corrigida automaticamente de cada participante qualificado a cada família de perguntas, separadas por versão da correção (`kh`), nunca a autoavaliação. Participante qualificado: conta verificada ou visitante com atividade em 2 dias distintos; entregas com menos de 3 s por pergunta não contam (`stats_qualify`). Só aparecem com 50 ou mais participantes por família e versão; o nível usa a taxa suavizada para a média da disciplina (`difficulty_smoothing`, m = 10) e os limites de `difficulty_thresholds` (≥ 0,75 fácil, ≥ 0,50 intermédia, ≥ 0,25 difícil, abaixo muito difícil). Uma família com várias versões atuais usa a de mais participantes, sem somar. Taxas brutas extremas ficam «suspeitas» (`difficulty_suspect`), fora do filtro de difíceis: `php lib/cli.php stats-suspects [--json]` lista-as. As tabelas agregadas não guardam texto e não são apagadas pela retenção; ao eliminar uma conta saem as linhas por pessoa (`ba_first_answers`, `ba_owner_quality`) e as do regrade dessas tentativas, e as famílias que a pessoa respondeu são reconstruídas logo a seguir (se a reconstrução falhar, a eliminação mantém-se e fica um aviso no registo do PHP; o `stats-rebuild` seguinte corrige).
- `php lib/cli.php stats-rebuild` reconstrói as estatísticas a partir das tentativas que ainda existem (as já apagadas pela retenção deixam de contar). Em MySQL/MariaDB corre numa transação longa: fazer fora de horas.
- Com muitos visitantes falsos ainda é possível mexer nos rótulos de dificuldade: a qualificação por dias distintos, o tempo mínimo, a suavização e os suspeitos tornam-no caro, e os limites de ritmo por IP travam o volume.

## Retificações das correções

- Cada pergunta corrigida guarda a versão da correção usada (`ba_item_keys`; a versão `kh` vem do catálogo e nunca vai para o navegador antes da entrega).
- Depois de uma exportação com chaves ou critérios alterados: `php lib/cli.php regrade --dry-run [--json]` mostra quantas posições, perguntas e tentativas mudariam, sem escrever. `php lib/cli.php regrade` aplica: recalcula as perguntas corrigidas automaticamente com a chave nova, guarda o antes e o depois (`ba_regrades`, `ba_regrade_attempts`, `ba_regrade_runs`), atualiza o resultado e reconstrói as estatísticas das famílias afetadas. Perguntas que passaram a excluídas ficam anuladas (`void`): saem do numerador e do denominador; em simulação o total baixa e a escolha de k e os melhores N ajustam-se.
- O aluno vê o aviso no resultado, na revisão e no histórico, com a data e a mudança. A autoavaliação nunca é recalculada.
- Repetir `regrade` não muda nada. Se a reconstrução das estatísticas falhar a meio, a execução seguinte deteta-o e faz a reconstrução completa.
- Disciplinas que deixaram de existir no catálogo contam em `missing` e não são verificadas.
- Medido em SQLite com 200 000 posições: `stats-rebuild` 6,4 s; `regrade` sem mudanças 11 s; com 5 famílias alteradas 464 s (uma transação por tentativa). Correr fora de horas.

## Programa anual, simulação e correção numérica

- Ano do exame: `exam_year_rollover` (omissão `"08-01"`, hora de Lisboa). Até essa data o ano do exame é o ano civil; a partir dela é o seguinte. Funciona para qualquer ano sem mudar código.
- Programas: aprovados no ExamCrew (`/bom-aluno/programa`) por ano e código de prova. Só `treino_validado` e `simulacao_validada` entram na exportação; um ano sem programa validado oferece estudo livre e os anos anteriores aparecem como arquivo. O ano e os temas ficam congelados no início de cada tentativa (`ba_attempt_rules`).
- Simulação: a estrutura oficial (grupos, posições, cotações, escolha de k em n, melhores N, duração, tolerância, materiais, escala) é guardada no programa do ano e só fica disponível com estado `simulacao_validada`, estrutura válida e perguntas suficientes. A composição, o tempo e a entrega automática são do servidor. Estruturas marcadas `synthetic` (ensaio) só aparecem com `allow_synthetic_simulation => true`; em produção deixar `false`. Nenhuma estrutura oficial real foi validada até agora.
- Conteúdos oficiais de 2027: `docs/bom-aluno/oficial/2027/` tem 25 propostas com evidência (fonte, sha256, página, excerto); 21 foram aprovadas para treino em 2026-12-22 (faltam 138, 839, 848 e 849, sem temas). `node --import ./scripts/bom-aluno/register.mjs scripts/bom-aluno/oficial-importar.mjs --data <pasta> [--ano 2027] [--codigo 623,715] [--dry-run]` importa-as como «em revisão»; nunca valida. A estrutura da simulação não é importada porque os documentos oficiais ainda não a trazem.
- Correção numérica: regras em `data/bom-aluno/correcao-numerica.json`, propostas em `/bom-aluno/numerica` e aprovadas uma a uma pelo responsável. Sem regra aprovada, a pergunta fica em autoavaliação. A resposta numérica (até 64 caracteres) não é texto livre e não entra na retenção de 90 dias.
- `docs/bom-aluno/correcao-numerica-propostas.json`: as 163 propostas geradas a partir das provas locais (17/18-12), guardadas só para revisão. 51 foram aprovadas pelo responsável em 2026-12-22 (em `data/bom-aluno/correcao-numerica.json`); a exportação não lê este ficheiro. Para ativar uma regra, revê-la e aprová-la em `/bom-aluno/numerica`.
- `docs/bom-aluno/correcao-numerica-revisao.json`: revisão técnica das 163 (63 validadas tecnicamente, 72 incorretas, 24 para revisão humana, 4 ambíguas), com a evidência de cada uma. `node scripts/bom-aluno/numerica-revisao.mjs` confere a coerência. «Validada tecnicamente» não é aprovação.

## Serviços externos (bloqueados por dados do responsável)

| Serviço | Estado local | Para ligar |
|---|---|---|
| Contas | Desligadas por omissão; registo, entrada e ligações para a conta fechados | `accounts_enabled => true`, só depois da decisão RGPD e de menores |
| Google (entrar com Google) | Verificação RS256 testada com chaves de teste; sem client id o botão não aparece | `google_client_id` e JWKS (URL ou cópia em `google_jwks_file`) em config.php |
| Email (verificação, recuperação) | Envio SMTP testado com um servidor falso local (STARTTLS, certificado verificado, entrada); nunca com um servidor real | `mail_adapter => 'smtp'`, `mail_smtp`, `mail_from` e `site_url` em config.php; `diagnostico --rede` e depois `cli.php email-teste --para=<o seu endereço>` |
| Destino de inscrição (explicador) | Desligado | URL e parâmetros aprovados em config.php (`signup`) |
| Publicidade no treino | Desligada | `ads` em config.php e o gancho `window.BA_AD_RENDER` na página |
| Métricas agregadas | Desligadas (`metrics_enabled => false`) | Ligar em config.php; quadro por disciplina: `php lib/export-relatos.php --inscricoes` |
| Contas em produção | — | Validação RGPD e de menores, e política de cópias de segurança compatível com os 90 dias |
