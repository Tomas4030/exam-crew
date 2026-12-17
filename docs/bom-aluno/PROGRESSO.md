# Bom Aluno · registo de progresso

Escrito só pelo coordenador. Sem segredos nem dados pessoais. Nota: `docs/` está no `.gitignore` (padrão `*docs`), por isso este ficheiro não aparece no `git status`.

## Estado da sessão

| Campo | Valor |
|---|---|
| Modo | IMPLEMENTAR-V1 (autorizado pelo responsável a 17-12-2026) |
| Revisão de partida | master `cd48620` (2 commits por enviar: `a2d679d`, `cd48620`), origin/master `aa304a3` |
| Produção observada | assets de `f6964e2` (ex.css `f85104c44c`, ex.js `76f2344735`), 3 711 URLs no sitemap |
| Coordenador | Opus 5.5 (esta sessão) |
| Executores | Sonnet (subagentes, modelo indicado em cada cartão) |
| Revisor crítico | Opus, contexto independente (subagente `reviewer` com `model: opus`) |
| Proibido | Fable, OpenRouter, APIs pagas, créditos extra, commits, push, deploy, produção, envio real de email/formulários |

## Instrução de retoma

1. `git -C exam-crew status --porcelain -uall` e confirmar HEAD `cd48620` e os 63 ficheiros "(1)" intactos.
2. `sha256sum data/site-export-manifest.json data/site-export-manifest.pending.json` tem de dar os valores da referência abaixo.
3. Repetir os testes da referência (secção «Referência») e os testes dos módulos já fechados.
4. Continuar pelo primeiro ID em estado POR FAZER ou EM CURSO da matriz.

## Referência (antes de qualquer alteração)

| Verificação | Comando | Resultado |
|---|---|---|
| Testes Node | `EX_PHP=C:/xampp/php/php.exe node --test src/lib/siteExport/*.test.mjs src/lib/eduqa/*.test.mjs src/site-export/search.test.js` | 95/95 passam |
| TypeScript | `npx tsc --noEmit --incremental false` | 17 erros pré-existentes (16 em `src/lib/currencyCost.ts`, 1 em `api/exams/[id]/reprocess/route.ts`) |
| pytest (pipeline) | `PYTHONPATH=<site-packages do sistema> .venv/Scripts/python -m pytest tests -p no:cacheprovider` | 41 passam; 2 módulos não recolhem (`test_exam_regressions.py`, `test_criteria_integrity.py`: importam funções que já não existem). Pré-existente, fora de âmbito |
| Construção local | `node --import ./scripts/bom-aluno/register.mjs scripts/bom-aluno/build-local.mjs --out <scratch>` | 0 erros, 26 avisos; 2 773 provas, 43 457 perguntas, 3 712 páginas, 15 414 ficheiros (iguais ao manifesto pendente) |
| Ficheiros protegidos (sha256) | manifesto `7d7bfcd4…0eec`, pendente `9fa7b32b…53a4`, jobs.json `206cd940…95`, queue.json `4f53cda1…5b945` | a manter |

Ambiente local: Node 24.19, PHP 8.2.12 do XAMPP (`C:/xampp/php/php.exe`, com pdo_sqlite, pdo_mysql, zlib, openssl), MariaDB do XAMPP disponível, sem PHP no PATH.

## Decisões do coordenador

| # | Decisão | Fundamento |
|---|---|---|
| D1 | Ferramentas locais em `scripts/bom-aluno/` (carregador TS, construção isolada, router PHP). A construção local nunca chama `savePending`/`clearPending`/`pruneCache`. | Preservar a exportação pendente e o cache |
| D2 | `images.ts` ganha `cachedWebp()` (só leitura). | A construção local usa o WebP em cache sem codificar |
| D3 | Funcionalidades Bom Aluno só entram na exportação com a opção `bomAluno` (desligada por omissão). As correções SEO entram na exportação normal. | Desativar o incompleto sem afetar o site atual |
| D4 | Dados privados numa base independente (SQLite por omissão, MySQL/MariaDB por configuração via PDO), em caminho configurável fora do que a exportação gere. A exportação nunca lista nem apaga esse caminho. | V7 §6, «Não substituir a base de progresso durante a exportação» |
| D5 | Treino em `/exercicios/treino/` e conta em `/exercicios/conta/`: `noindex`, fora do sitemap. Ligações a partir das páginas públicas usam fragmento (`/exercicios/treino/#d=…&t=…`), nunca parâmetros. | SEO §3 «Filtros», sem rede de combinações |
| D6 | Sem IA, sem serviços pagos. Google, email e destino de inscrição com adaptadores locais; credenciais reais só por configuração do responsável. | Prompt §2, V7 §7 |

## Contratos partilhados (nenhum agente os muda sozinho)

### C1 · Identidade de itens (`src/lib/bomAluno/identity.ts`, dono: coordenador)

- `paperKey` = `${kind}|${grade}|${code}|${year}|${phaseSlug}` (ex.: `exame|12|623|2026|1-fase`).
- Chave natural de família = `paperKey + "|" + question.id` (o `question.id` do pipeline vem do grupo e do número impresso, ex. `grupo_iii_q1`; igual nas versões 1 e 2).
- `itemId` estável = `ba` + 8 caracteres base32, atribuído uma vez e guardado em `data/bom-aluno/identidade.json`. Nunca reutilizado; itens que desaparecem ficam `retired`.
- `rev` = sha1 (10 hex) do conteúdo avaliável de uma versão (enunciado, opções, chave, critério). As tentativas guardam `itemId`, `v` e `rev`.
- Chave natural ambígua (duas perguntas com o mesmo `question.id` na mesma versão) → item excluído com motivo `identidade_ambigua`, para revisão.

### C2 · Âncoras congeladas (`data/bom-aluno/ancoras.json`, dono: coordenador)

- Por página (caminho URL), `pergunta-N`/`exercicio-N` → `itemId`. Itens existentes mantêm N; itens novos recebem o próximo N livre; N retirados nunca são reutilizados.
- Semente inicial = mapeamento posicional da construção atual, conferido com a produção e com o CSV V9 antes de congelar.

### C3 · Catálogo da exportação (`src/lib/bomAluno/catalog.ts`, dono: coordenador)

Ficheiros em `<base>_app/bomaluno/` (fechado à web pelo `.htaccess` de `_app/`):

- `catalogo.json`: `{ v: 1, generatedAt, catalogVersion, subjects: [{ id, grade, slug, name, code, url, indexFile }] }`.
- `disciplinas/<grade>-<slug>.json`: `{ subject, topics: [{ id, title, theme, grade, url }], items: [ItemIndex] }`.
- `ItemIndex` = `{ id, v, rev, paper, file, year, phase, kind, group, number, topics: [ids], grade, fmt: "escolha"|"escrita", eval: "choice"|"tf"|"pairs"|"order"|"self"|"excluded", excl: [motivos], points, anchor }`.
- `provas/<paperFile>.json`: `{ paper: {...}, items: { [id]: ItemFull } }`, com `ItemFull` = ItemIndex + `html` (enunciado, figuras, opções, sem solução), `ui` (dados da interação sem chave), `key` (estrutura da chave, só servidor), `solutionHtml` e `criterionHtml` (só servidor), `source` (URL da prova + âncora).
- `programa.json`: programas anuais aprovados (C5).

### C4 · Base de dados e API (`src/site-export/bomaluno/**`, dono: agente PHP)

Definidos no cartão BA-M2 abaixo. Regra fixa: antes da entrega a API nunca envia `key`, `solutionHtml`, `criterionHtml` nem veredicto.

### C5 · Programa anual (`data/bom-aluno/programa/<ano>/<codigo>.json`, dono: agente ExamCrew)

`{ code, year, status: "documento_encontrado"|"mapeamento_em_revisao"|"treino_validado"|"simulacao_validada", source: { url, entity, fetchedAt, page, excerpt }, eligibleTopics: [topicId], excludedTopics: [{ id, reason }], structure, duration, tolerance, materials, approvedBy, approvedAt, history: [...] }`. Só `treino_validado` e `simulacao_validada` chegam a `programa.json`.

## Matriz de requisitos

Estados: POR FAZER, EM CURSO, EM REVISÃO, BLOQUEADA, VALIDADA LOCALMENTE, FECHADA, FORA DE ÂMBITO.
Classificação: C = confirmado na V7, P = proposta configurável, F = futuro, E = dependência externa.

| ID | Requisito V7 | Cl. | Fase | Responsável | Depende de | Ficheiros permitidos | Teste de aceitação | Estado |
|---|---|---|---|---|---|---|---|---|
| AUD-00 | Referência de testes e construção local | C | 0 | Coordenador | — | `scripts/bom-aluno/**`, `images.ts` (+cachedWebp) | Tabela «Referência» | FECHADA |
| SEO-01…16 | Matriz de aceitação SEO | C | 0 | A (Sonnet), B (Sonnet) | AUD-00 | só leitura + scratch | Relatório por ID | VALIDADA LOCALMENTE (A e B concluídos; PASSOU 01–07, 09, 11, 13, 14; SEO-10 corrigido em FIX-SEO-D2/D3/D4; SEO-12 parcial: datas e cotações oficiais não verificadas; D1 e D5 à espera de decisão do utilizador; D6 P2 por fazer) |
| FIX-SEO-05 | Âncoras congeladas + auditoria de fragmentos por identidade | C | 1 | Coordenador | SEO-B | `pages.ts`, `manifest.ts` (fragmentErrors), `route.ts` (carrega/guarda livros) | Ensaio de mutação SEO-B repetido: 0 trocas; fragmento inexistente detetado | VALIDADA LOCALMENTE (revisão Opus: 10 achados corrigidos; 2.ª revisão aprovada com reservas, reservas corrigidas) |
| M1-ID | Identidade estável e famílias | C | 1 | Coordenador | AUD-00 | `src/lib/bomAluno/identity.ts` | identity.test.mjs 8/8; semente da produção 72 270/72 270 fragmentos mantidos | VALIDADA LOCALMENTE (identity.test 15 testes; revisões Opus) |
| M1-CAT | Catálogo validado na exportação | C | 1 | Coordenador | M1-ID | `src/lib/bomAluno/catalog.ts`, `export.ts` | catalog.test.mjs 4/4 (sem chaves fora de provas/, exclusões, .htaccess) | VALIDADA LOCALMENTE (catalog.test 4/4; catálogo real: 87 disciplinas, 43 457 itens) |
| M1-COB | Cobertura 623 e 715 | C | 1 | B (Sonnet) | M1-CAT | relatório | Contagens por formato, exclusões, séries de 10 | VALIDADA LOCALMENTE |
| M1-PROG | Descoberta anual, diferenças, aprovação humana | C | 1 | Agente ExamCrew (Sonnet) | C5 | `src/lib/bomAluno/program*.ts`, `src/app/bom-aluno/**`, `src/app/api/bom-aluno/**` | Fixture local: deteta alteração no mesmo URL; nada publica sem aprovação | VALIDADA LOCALMENTE (program.test 5 testes; descoberta real na rede não exercitada) |
| M2-API | Tentativas, entrega, bloqueio, correção (PHP) | C | 2 | Agente PHP (Sonnet) | C3, C4 | `src/site-export/bomaluno/**` | Casos obrigatórios §6 (pergunta 21→2, reenvio, outro separador) | VALIDADA LOCALMENTE (PHP 93/93 SQLite; MariaDB 84 + 8 só-SQLite; revisão Opus com bloqueantes corrigidos) |
| M2-UI | Percurso visitante: disciplina → treino → entrega → revisão → histórico | C | 2 | Agente front-end (Sonnet) | M2-API | `src/site-export/bomaluno/ui/**` | Ensaio no navegador local | VALIDADA LOCALMENTE (browser 65/65 na construção integrada; sem anúncios nem medição; Firefox/Safari/leitor de ecrã não testados) |
| M3-SEL | Seleção (âmbito, filtros, inéditas, sem repetição de família, faltas explícitas) | C | 3 | Agente PHP | M2-API | idem | 10 pedidas / 3 disponíveis → alternativas | VALIDADA LOCALMENTE (10_estudo; ensaio integrado: tema real com 1 de escolha → enough:false e 3 alternativas válidas) |
| M3-REV | Erros, recuperação 1/3/7 dias, guardadas, recomendação diária | C/P | 3 | Agente PHP | M3-SEL | idem | Recuperado só após 2 acertos em sessões distintas | VALIDADA LOCALMENTE (10_estudo com relógio controlado) |
| M3-ED | Editor de escrita com notação, papel em todas as disciplinas | C | 3 | Agente front-end | M2-UI | `ui/**` | Composição em papel entregue sem caixa; texto+fórmula sobrevive a atualização | VALIDADA LOCALMENTE (cenários 2 e 5 do browser; MathJax a compor não verificado, CDN bloqueado no ensaio) |
| M3-SIM | Simulação/resolver prova só com estrutura validada | C | 3 | Agente PHP | M1-PROG | idem | Bloqueada sem `simulacao_validada` | VALIDADA LOCALMENTE (bloqueio 409/422; estrutura validada não existe ainda: 501 no ponto de extensão) |
| M4-AUTH | Conta email+palavra-passe (verificação, recuperação), Google (sub) | C/E | 4 | Agente PHP | M2-API | idem | Adaptadores locais; credenciais reais pendentes | VALIDADA LOCALMENTE com adaptadores (verify exige a palavra-passe do registo; Google com chaves de teste) · BLOQUEADA para produção: client id Google, SMTP, RGPD/menores |
| M4-IMP | Importação consentida sem duplicados | C | 4 | Agente PHP | M4-AUTH | idem | Importar 2× não duplica | VALIDADA LOCALMENTE (20_conta; ensaio integrado: 1 movida, repetida 0, sem consentimento 400) |
| M4-RET | Expiração da escrita aos 90 dias | C | 4 | Agente PHP | M2-API | idem | Relógio controlado: antes, limite, depois; sincronização não restaura | VALIDADA LOCALMENTE (relógio; secure_delete e WAL em SQLite; .bak apagados ao fim de 7 dias; MySQL só documentado) |
| M5-REL | Comunicações públicas e caixa interna, aprovação e envio explícito | C | 5 | Agente ExamCrew + Agente PHP | M2-API | idem | Relatos repetidos sem aprovação → 0 trabalhos | VALIDADA LOCALMENTE (ponta a ponta: 20 relatos → 4 registos → importação 2× → 0 novos, 0 pedidos, jobs.json intacto) |
| M5-AGR | Estatísticas coletivas com amostra mínima | C/P | 5 | Agente PHP | M2-API | idem | <50 participantes → ranking oculto | VALIDADA LOCALMENTE (30_comunidade: escondido com 49, visível com 50, sem autoavaliação) |
| M5-INS | Destino de inscrição configurável e medição clique ≠ lead | C/E | 5 | Agente PHP + front-end | M2-UI | idem | Clique repetido conta 1 por sessão; sem dados pessoais | VALIDADA LOCALMENTE (signup sem dados pessoais, clique 1 por sessão e dia) · BLOQUEADA para produção: URL e parâmetros aprovados |
| M6-INT | Integração, regressão, documentação de operação | C | 6 | Coordenador + revisor Opus | todos | `docs/bom-aluno/OPERACAO.md` | Testes de produto, SEO e ambos os formatos | VALIDADA LOCALMENTE (construção integrada, formato comprimido e estático; OPERACAO.md fechado; relatório final na conversa) |
| FUT-* | IA no treino, fotografias, gamificação, desafios | F | — | — | — | — | — | FORA DE ÂMBITO |

## Registo de rondas

- 17-12 · Ronda 0: processo Python órfão (PID 45536, aberto por engano na análise) terminado. Documentação V7 lida na íntegra; o ZIP coincide com o Markdown. Referência medida. Construção local reproduz o manifesto pendente.
- 17-12 · Ronda 1: mapa publicado recolhido (3 615 páginas de prova e tema, 72 270 âncoras, só GET). SEO-B: hoje produção = local = CSV V9 (685/685), mas inserir, remover ou reordenar troca âncoras em silêncio e a auditoria era cega a fragmentos (defeito demonstrado por mutação). Corrigido com identity.ts (livros em data/bom-aluno/: identidade.json, ancoras.json, semente-2026-12-17.json, criados de novo, nada substituído) e fragmentErrors no manifest.ts. Repetição do ensaio: inserção 0 trocas, reordenação 0, prova 2027 nos temas 0 de 846, remoção só retira o fragmento do item removido; #pergunta-99 passa a erro.
- Achados SEO-B não corrigidos (fora do âmbito ou mudança de conteúdo): LaTeX cru sem JavaScript (P2, depende do MathJax); needsContext incoerente no pipeline (HA 2026 grupo_ii_q1 tem a nota sem precisar, FQ 2006 q1_2 precisa e não tem); associação com chave «A1 B3 C2 D3» sem correção automática (interact.ts pairsKey exige separador; proposta P2).

### Cobertura medida (SEO-B, HEAD cd48620)

| | História A 623 | Física e Química A 715 |
|---|---|---|
| Provas | 56 | 58 |
| Itens (famílias) | 685 | 1 513 |
| Correção automática possível | 283 | 757 |
| Autoavaliação | 402 | 756 |
| Sem resposta nem critério | 0 | 48 (2006) |
| needsContext | 22 | 76 |
| question.id repetido na mesma prova | 0 | 0 |
| Séries de 10 só automáticas / só escrita / mistas | 28 / 40 / 68 | 75 / 75 / 151 |
| Sem tema | 0 | 6 |
- 17-12 · Ronda 2: M1-PROG e caixa de relatos (agente Sonnet) entregues e verificados pelo coordenador: `node --import ./scripts/bom-aluno/register.mjs --test src/lib/bomAluno/*.test.mjs` 22/22; tsc 17 erros (iguais à referência); AppShell.tsx só +1 linha. Decisão aceite: ETag/Last-Modified sozinhos registam nota sem reverter; só o conteúdo (sha256) devolve a revisão.
- 17-12 · Não regressão: construção com bomAluno desligado depois das alterações (âncoras congeladas, auditoria nova, entradas condicionais) é idêntica byte a byte à referência anterior: `diff -rq build-ref/exercicios build-now/exercicios` sem diferenças em 19 129 ficheiros. Hashes protegidos iguais. HEAD cd48620, sem commits.
- 17-12 · Ronda 3: núcleo PHP M2-API entregue (Sonnet) e verificado pelo coordenador: `php -l` limpo, `tests/run.php` 32/32 em SQLite (o agente reporta também 30/30 + 2 n/a em MariaDB 10.4 local). Coordenador acrescentou registo de módulos (lib/bootstrap.php `ba_register_routes`, lib/modules/*.php) para trabalho paralelo sem tocar em api.php; 32/32 depois da alteração. Exportação real (route.ts) ganhou `?bomaluno=1` / `BOM_ALUNO=1` (desligado por omissão) com catálogo, programas aprovados e código PHP.
- Ronda 3 em curso: M3 estudo (Sonnet: lib/modules/estudo.php, migração 002, tests/cases/10_*), M4/M5 conta e comunidade (Sonnet: lib/modules/conta.php, comunidade.php, export-relatos.php, migrações 003/004, tests/cases/20_*, 30_*), M2-UI (Sonnet: public/treino/app.js, app.css, ui-tests/**). Revisão Opus de identidade/âncoras em curso. SEO-A em curso.

### Contratos da ronda 3 (fixos)

- C6 estudo: `options` (GET) · `select` (POST: subject, scope livre|programa, topics, fmt escolha|escrita|ambos, source misto|novas|erros|guardadas|revisoes|prova, paper, n, years) → {enough:true, items, explain} | {enough:false, available, message, alternatives} · `reviews` · `recommend` · `saved` · `simulate` (409 sem simulacao_validada).
- C7 conta: `register` `verify` `login` `logout` `forgot` `reset` `google` (RS256, sub) `me` `profile` `import` {consent} `account_export` `account_delete`. Sessão por cookie `ba_s` (HttpOnly, SameSite=Lax). Email por caixa de saída em ficheiro.
- C8 comunidade: `report` (público) · lib/export-relatos.php → {v:1, exportedAt, source, reports:[{id,itemId,v,rev,category,comment,page,createdAt}]} (formato importado por src/lib/bomAluno/reports.ts) · `stats` (≥50 participantes, só correção automática) · `signup` (href sem dados pessoais) · `event` (agregado, desligado por omissão).
- Migrações reservadas: 001 núcleo, 002 estudo, 003 conta, 004 comunidade.
- 17-12 · Revisão Opus de identidade/âncoras: REPROVADO com 10 achados. Corrigidos pelo coordenador:
  1. troca silenciosa face ao livro anterior: `Identity` compara o `rev` com o livro lido; conteúdo que era de outro item da prova → erro «troca de conteúdo» na auditoria (rota e build-local); edição → aviso.
  2. 301 por mudança de slug renumerava: o livro de âncoras passa a usar chaves estáveis (`prova|<paperKey>`, `tema|<ano>|<código>|<tema>`), com migração automática das chaves por caminho da semente.
  3. linhas só com espaços com a opção desligada: blocos reescritos; confirmação byte a byte em curso.
  4. livros perdidos: `loadIdentity` pára se faltar um dos dois livros ou se houver `historico/`/semente sem livros.
  5. só uma geração anterior: `historico/<data>/` com as 10 últimas.
  6. segunda construção com a mesma `Identity` renumerava: `beginBuild()` no início de `buildSite`.
  7. `decodeURIComponent`/`decodeURI` a rebentar a auditoria: tratado (fragmento mal codificado = erro; caminho mal codificado = inexistente).
  8. bloco da pergunta cortado no primeiro `</details>`: o bloco vai até à pergunta seguinte.
  9. gémeos: o primeiro mantém o item que tinha.
  10. build-local: guarda de caminho sem distinção de maiúsculas (também `src/`), cópias em vez de hard links.
  Testes novos em identity.test.mjs (troca, renomeação, construção dupla, auditoria com details aninhado e %E0, livros em falta). Node Bom Aluno 26/26; referência 95/95; tsc 17 (= referência).
- 17-12 · M3 estudo (Sonnet) entregue: lib/modules/estudo.php, migração 002 (ba_saved), tests/cases/10_estudo.php. Coordenador acertou 03_ops.php para esperar a última migração. PHP 45/45 (SQLite). Por rever: revisão Opus conjunta com conta/comunidade. Nota: `select` mapeia misto→treino e revisoes→erros no `mode` do `start`.
- 17-12 · Confirmação byte a byte depois das correções da revisão (opção desligada, antes das correções SEO): `diff -rq` vazio contra build-ref em 19 129 ficheiros; auditoria 0 erros / 26 avisos; hashes protegidos iguais.
- 17-12 · SEO-A (Sonnet) entregue. PASSOU: SEO-01, 02, 03, 04, 07, 09 (3711/3711 páginas iguais entre comprimido e estático), 13, 14 (laboratório). FALHOU: SEO-10 (D1–D4). PARCIAL: SEO-12 (datas e cotações oficiais não verificadas contra PDFs). Evidência em scratchpad/seo-a/.
  - FIX-SEO-D2 (contração «de O espaço» → «do espaço» no H1 e na description dos temas), FIX-SEO-D3 (título de prova longo corta a disciplina e mantém ano, fase e chamada), FIX-SEO-D4 (título de tema cortado mantém o ano; descriptions de prova com alternativas mais curtas): aplicados em pages.ts (só texto, sem design). Medição em curso.
  - D1 (H1 das disciplinas e anos sem ano/«exames nacionais», 26 avisos «H1 repetido»): mexe no cabeçalho v7 → DECISÃO DO UTILIZADOR.
  - D5 (título histórico das provas unificadas): decisão editorial → DECISÃO DO UTILIZADOR.
  - D6 (img sem width/height; tema de Francês com 2,29 MB): P2, por fazer.
  - Fora do gerador (anfitrião): `Sitemap:` no robots.txt global (proibido mexer aqui), `Cache-Control: no-store` na produção.
- 17-12 · M4/M5 conta e comunidade (Sonnet) entregue: lib/modules/conta.php, comunidade.php, lib/export-relatos.php, migrações 003/004, tests/cases/20_conta.php e 30_comunidade.php, fixtures de teste (chaves só de teste, em tests/, não exportadas). Coordenador: `php -l` limpo em todo o PHP; `tests/run.php` 75/75 (SQLite). CLI com guarda PHP_SAPI. Não corrido: MySQL/MariaDB e PHP 7.4 para os módulos novos.
  Riscos residuais declarados pelo agente (para a revisão Opus): pré-registo de email alheio verificado pela vítima; `forgot` síncrono com SMTP; tokens substituídos por pedidos repetidos; IP só por REMOTE_ADDR; `stats` sem cache; aviso no formulário de relato.
  Bloqueado por dependências externas: google_client_id/JWKS, SMTP e site_url, URL e parâmetros de inscrição, totais de inscrições confirmadas, política de cópias de segurança e validação RGPD/menores.
- 17-12 · Revisão Opus dos módulos PHP (isolamento, sessões, JWT, migrações, retenção) em curso.
- 17-12 · M2-UI (Sonnet) entregue: public/treino/app.js e app.css, ui-tests/ (cliente CDP, 9 cenários, RESULTADOS.md, capturas). Chrome headless contra a API PHP real: 65/65 (o reviewer do agente reprovou uma versão por `#verificar=` não chamar verify; corrigido; depois só os cenários 2 e 9 foram repetidos).
  Pedidos do agente tratados pelo coordenador:
  - sem publicidade nem medição no treino e na conta: `_inc/rodape.php` e `_inc/topo.php` só carregam GTM/gtag/AdSense quando `$baSemPublicidade` não está definido; `page({semPublicidade:true})` nas páginas da app (ficam estáticas, não comprimidas). Verificado: a saída das includes para as outras páginas é igual byte a byte à anterior; com a variável não há «google» nem loadAds.
  - `options` sem disciplina devolve `{subjects:[{id,name,grade,url}]}`; `me` devolve `google:{clientId}|null`. Testes novos; PHP 77/77.
  - lib/modules já são exportados (export.ts percorre lib/ recursivamente); o ensaio do agente foi anterior aos módulos.
  Por verificar no ensaio integrado: enough:false na UI, login/registo/importação contra a API real, MathJax a compor, Firefox/Safari/leitor de ecrã.
- 17-12 · Medição FIX-SEO (build-seo vs build-ref, scratchpad/tools/seo-measure.mjs → seo-measure.json): 214 páginas mudam, só em title/description/H1 (0 mudanças fora disso); D2 0 «de O/A/Os/As» (antes 68 H1 e 44 descriptions); D3 27 títulos de prova com «…» mas 0 sem ano/fase (o corte passa para o nome da disciplina); D4 títulos de tema sem ano 144 → 9, descriptions terminadas em «…» 8 → 1; títulos únicos e ≤ 65. Auditoria 0 erros. Estas 214 páginas mudam em produção no próximo envio (a aprovar pelo utilizador).
- 17-12 · Revisão Opus dos módulos PHP: REPROVADO. Bloqueantes: (1) texto purgado continua nos bytes do .sqlite (sem secure_delete); (2) cópias .pre-vN.bak guardam texto para sempre; (3) sequestro de conta por pré-registo (verify mantinha a palavra-passe do primeiro registo). Importantes: (4) migração de número mais baixo publicada depois nunca corre; (5) suite em MySQL/MariaDB partida (60/75). Menores: stats forjáveis com visitantes falsos (impacto baixo), JWKS sem cache negativa, bloqueio de login por limite por email, comentários em bruto, purge físico depende de tráfego. Confirmado pela revisão: isolamento entre donos, sessão prevalece sobre X-BA-Visitor forjado, JWT só RS256 com kid, nada de chaves antes da entrega, motor sem repetidos/excluídos.
  → Cartão BA-FIX-PHP (Sonnet) em curso com 1–8.
- 17-12 · Ensaio integrado (build --bomaluno, formato comprimido, PHP local :8795, SQLite limpa) com scratchpad/ba-int/api-int.mjs: encontrou e corrigiu (coordenador) ids de tema reais até 156 caracteres rejeitados pelo select (limite 64 → 200, teste novo) e singular «fazer as 1» → «fazer só essa». Depois: 25/25 (enough:false com dados reais e alternativas válidas; prova 2026 1.ª fase com 12 itens e 2 excluídos; state sem chaves; isolamento entre visitantes; registo → caixa de saída local → verify → login com cookie HttpOnly/SameSite=Lax → importação 1 → repetida 0 → sem consentimento 400; logout; CSRF).
- 17-12 · Sem publicidade na app (complemento): também os `preconnect` a googlesyndication e googletagmanager do head.php ficam sob `$baSemPublicidade`, agora definido na 1.ª linha da página da app. Saída das três includes para as outras páginas igual byte a byte à anterior.
- 17-12 · Ensaio integrado no browser (build --bomaluno, formato comprimido, servido por PHP com SQLite limpa; ui-tests/run.mjs): 65/65. A rede da app só vai a 127.0.0.1 e ao CDN do MathJax (antes passava também googletagmanager vindo do rodapé). Páginas treino/ e conta/ renderizadas com 0 referências a googletagmanager/googlesyndication/loadAds; prova pública mantém as suas.
- 17-12 · Relatos de ponta a ponta (scratchpad/ba-int/relatos-e2e.mjs): 4 visitantes × 5 relatos iguais → 4 registos (duplicado por dono+item+categoria em 24 h); export-relatos.php no formato fixo; comentário com email/telefone removidos; importReports duas vezes → 2.ª importação 0 novos; 0 pedidos de correção; data/jobs.json inalterado.
- 17-12 · ATENÇÃO (não causado pelos agentes, a confirmar pelo utilizador): `git status` mostra `relatorio_exam_crew.txt` apagado; também faltam `a fazer.txt`, `batch_ids*.txt`. Estão na Reciclagem do Windows (origem exam-crew, apagados 17-12 18:18). Os registos das sessões e dos agentes não têm nenhum comando sobre estes nomes, e rm/Remove-Item não usam a Reciclagem → muito provavelmente apagados à mão. Nada foi restaurado.
- 17-12 · Revisão independente (Opus) das alterações do coordenador em curso.
- 17-12 · Revisão independente (Opus) das alterações do coordenador: APROVADO com reservas no modo desligado (95/95, 26/26, tsc = referência; construção desligada vs build-ref: só 214 páginas mudam e só em title/description/H1/JSON-LD; todos os id e href com fragmento iguais; includes PHP iguais byte a byte; 0 referências a Google com $baSemPublicidade; livros migrados para chaves estáveis sem colisões; data/ não escrito). Modo ligado inconclusivo pelo revisor (coberto pelo ensaio integrado do coordenador: 65/65 browser, 25/25 HTTP).
  Corrigido depois: avisos de auditoria para fragmentos publicados que deixam de abrir uma pergunta (item retirado da página) e para páginas do livro ainda por caminho sem correspondência (renomeação antes da migração). Teste novo; Node Bom Aluno 27/27; tsc = referência.
  Aceite e documentado: gémeas partilham data-qid (0 hoje, marcadas ambíguas); saveIdentity grava ao escrever o ZIP, também com force=1 (só reserva números; histórico de 10 gerações).
- 17-12 · BA-FIX-PHP (Sonnet) entregue: secure_delete + checkpoint do WAL; .bak apagados ao fim de backup_keep_days (7) e purge na abertura; verify exige a palavra-passe do registo (003 alterada no lugar; app.js pede-a); migrações registadas uma a uma; suite portável para MariaDB; cache negativa do JWKS; retention_days ≤ 90; documentação em config.exemplo.php. Coordenador: o seu teste «ids longos» passou a esperar 422 tema_inexistente (comportamento correto). PHP 93/93 (SQLite), `php -l` limpo; agente: MariaDB 84 passam + 8 só-SQLite. Ensaio integrado repetido: HTTP 29/29 (verify com palavra-passe errada 400 sem gastar a ligação), browser 65/65, confirmação de email no browser OK sem erros de consola.
- 17-12 · Fecho da ronda: hashes protegidos iguais; HEAD cd48620 (2 commits locais preservados); referência 95/95; Bom Aluno 27/27; tsc = referência (17); nenhum servidor local a correr. OPERACAO.md fechado. Sem commits.
- 17-12 · Preparação da branch feature/bom-aluno-v1 (autorizada pelo responsável): chaves e tokens de teste da conta deixam de ser versionados (`tests/fixtures/conta/.gitignore`); `tests/run.php` gera-os com `gerar.php` se faltarem (provado numa cópia sem eles: 84 passam, 9 HTTP não executados só por a cópia não ter o router ao lado; no repositório 93/93). `ui-tests/run.mjs` usa a pasta temporária do sistema (ou `BA_UI_TMP`) em vez de um caminho local; Chrome arranca com esse perfil. Fora do commit: `doc.md`, `.claude/`, a remoção de `relatorio_exam_crew.txt`, os 63 ficheiros "(1)", `data/` (livros reais) e qualquer construção.
