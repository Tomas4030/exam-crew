# Bom Aluno · relatório final (ronda 5, fases F a J)

Data: 18-12-2026. Branch `feature/bom-aluno-v1`, partindo de `b90279b`. Tudo local: sem commit, push, merge, deploy nem alterações em produção. O registo detalhado de cada agente e decisão está em `PROGRESSO.md`; a operação em `OPERACAO.md`; as chaves de configuração em `CONFIGURACAO-PRODUCAO.md`; o que falta de fora em `DEPENDENCIAS-EXTERNAS.md`.

## Como ler este relatório

Cada requisito pedido para as fases F a J tem uma linha na matriz abaixo, com uma de cinco categorias:

1. implementado e testado;
2. implementado sem testes;
3. dependente de configuração externa;
4. dependente de aprovação humana;
5. em falta.

A cobertura no fim é a contagem dessas linhas, sem pesos nem estimativas.

## Baterias finais (com o código final)

| Bateria | Comando | Resultado |
|---|---|---|
| Node do Bom Aluno | `node --import ./scripts/bom-aluno/register.mjs --test src/lib/bomAluno/*.test.mjs` | 45/45 |
| Regressão (exportação, EduQA, pesquisa, SEO) | `EX_PHP=… node --test src/lib/siteExport/*.test.mjs src/lib/eduqa/*.test.mjs src/site-export/search.test.js` | 108/108 |
| PHP, SQLite, com HTTP | `php tests/run.php --port=8813` | 191/191 |
| PHP, MariaDB 10.4 isolada (porta 3399, base temporária) | `BA_TEST_DSN=mysql:… php tests/run.php` | 183 passaram, 0 falharam, 8 não executados (específicos de SQLite); repetido com o servidor final |
| Navegador, Chrome headless, cenários 1 a 23 e 19b | `node ui-tests/run.mjs` | 224/224 |
| Navegador, Edge (`BA_BROWSER=msedge.exe`), cenários 1 a 23 | idem | 214/214 (interface antes das correções da revisão) |
| Firefox 162 (WebDriver BiDi, MathJax real) | `node scripts/bom-aluno/compat/firefox.mjs` | 16/16 |
| Teclado e árvore de acessibilidade | `node scripts/bom-aluno/compat/teclado.mjs` | 17/17 (quatro corridas) |
| TypeScript | `npx tsc --noEmit --incremental false` | 17 erros, todos antigos e fora do Bom Aluno (ver abaixo) |
| ESLint nos ficheiros alterados | `npx eslint <ficheiros>` | 0 erros, 30 avisos (expressões e variáveis por usar; 24 em `app.js`) |
| Revisão numérica | `node scripts/bom-aluno/numerica-revisao.mjs` | 163 revistas, coerentes, nenhuma aprovada |
| Construção local com o treino | `build-local.mjs --bomaluno` | auditoria: 0 erros, 0 avisos; 3 714 páginas, 3 711 indexáveis |
| Ficheiros protegidos (sha256, 16 primeiros) | `sha256sum data/site-export-manifest*.json data/jobs.json data/queue.json` | `7d7bfcd4a7019bdb`, `9fa7b32bce4dafb3`, `206cd9402c4ca52c`, `4f53cda18c2baa0c`: iguais |

### Os 17 erros de TypeScript

Todos vêm do commit `eb16730` da master e estão fora do Bom Aluno. Não foram corrigidos porque o pedido proíbe mexer em módulos fora do âmbito.

- 16 em `src/lib/currencyCost.ts`: o tipo `TokenUsage` de `src/lib/types.ts` não declara `costEur`, `costUsd`, `costComplete`, `usdToEurRate`, `exchangeRateDate` nem `exchangeRateSource`. O ficheiro não é importado em lado nenhum.
- 1 em `src/app/api/exams/[id]/reprocess/route.ts:68`: `reprocessedFrom` não existe em `ExamJob`.

Um 18.º erro, novo, apareceu nesta ronda em `src/lib/siteExport/manifest.ts` (verificação de páginas órfãs) e foi corrigido.

## Revisão independente

- Revisor Opus com contexto limpo, sobre todas as alterações da ronda.
- 1.ª volta: reprovado. Encontrou 1 defeito alto, 2 médios, 3 baixos e 1 nota:
  - a anulação numa simulação desfazia-se na autoavaliação seguinte;
  - o «Antes/Agora» da retificação nunca aparecia com o servidor real;
  - os agregados ficavam com o aluno apagado até ao `stats-rebuild`;
  - a tabela antiga `ba_item_first` nunca era limpa;
  - uma exceção era engolida a meio da importação;
  - um rascunho sem data podia durar mais 7 dias;
  - a medição não tinha consentimento no navegador.
- Correções: testes escritos antes, falharam e passaram.
- 2.ª volta: aprovado, sem problemas novos.
- Depois da aprovação, a corrida completa do navegador encontrou mais um defeito real, no cenário 19. Com uma entrega pendente, uma gravação atrasada recebia 409 «entregue» e a aplicação mostrava «entregaste noutro separador», em vez de confirmar o estado e mostrar o resultado. Foi corrigido em `app.js` e o cenário passou de 9/10 para 14/14.
- 3.ª volta da revisão, sobre essa correção: reprovado. Como o servidor devolve o mesmo resultado a qualquer chave de entrega, a correção também tratava como própria uma entrega feita noutro separador, e apagava sem aviso o texto que ainda não tinha sido enviado. Correção:
  - o `deliver` passa a responder com `ownDelivery:false` quando a entrega não foi feita com a chave enviada (sem nunca revelar a chave);
  - o cliente, nesse caso, mantém o texto local e mostra o aviso «já foi entregue… noutro separador».
  O teste PHP falhou antes da correção e passou depois. O cenário novo 19b deu 3/5 com o código anterior e passou com a correção.
- 4.ª volta: aprovado com duas ressalvas de gravidade baixa, ambas corrigidas:
  - se a página fosse recarregada a meio, perdia-se a lista das alterações por enviar. Ao abrir uma tentativa já entregue, as alterações que estavam por enviar não tinham aviso, um defeito anterior a esta ronda. Agora a lista é guardada no registo local e, ao abrir, o cliente confirma com a sua chave se a entrega foi sua. Se não foi, o resultado mostra uma nota a dizer que essas alterações não contam;
  - numa simulação entregue pelo servidor no fim do tempo, o aviso dizia «outro separador». O servidor passa a indicar `deliveredBy:"tempo"` e o aviso diz «entregue automaticamente quando o tempo terminou».
  Os testes PHP do fim do tempo foram escritos depois do código. O cenário 19b ganhou a recarga e a verificação da nota.
- 5.ª volta: aprovado, sem problemas novos. Houve uma observação menor, corrigida: o ponteiro «treino por terminar» sai quando a tentativa já está entregue. O texto do aviso de fim do tempo não foi verificado no navegador.
- Nas rondas anteriores, os agentes da integridade e da interface também tiveram revisões próprias, e o coordenador devolveu-lhes pontos.

## Matriz de requisitos (fases F a J)

| ID | Requisito | Cat. | Evidência ou motivo |
|---|---|---|---|
| F1 | Rascunhos antigos nunca renovam os 90 dias | 1 | Cenário 18 escrito antes (7/13 falhas, depois 13/13); cenário 13 |
| F2 | Preservar a data original quando existe | 1 | Cenário 18 |
| F3 | Data desconhecida: tratamento conservador | 1 | 7 dias, cortados pela última atividade do servidor ao abrir (cenário 18). Risco residual aceite no contrato C16 |
| F4 | Identificar tentativas afetadas por uma chave nova | 1 | Versão da correção (`kh`) por pergunta; `regrade --dry-run`; PHP 73 |
| F5 | Recalcular quando possível | 1 | PHP 73 (escolha, ordenação, simulação com escolha de k, melhores N, anulação, tudo anulado) |
| F6 | Informar os alunos | 1 | `review.retification`, `history.retified` (PHP 73); aviso no resultado, revisão e histórico (cenário 22, com a forma real da API) |
| F7 | Preservar o histórico | 1 | `ba_regrades`, `ba_regrade_attempts`, `ba_regrade_runs` com antes e depois (PHP 73) |
| F8 | Correções antigas não contaminam as estatísticas | 1 | Estatísticas por (família, versão); reconstrução das famílias afetadas (PHP 73 e 74) |
| F9 | Separar versões de correção | 1 | PHP 74 |
| F10 | Reduzir manipulação por visitantes artificiais | 1 | Qualificação por conta ou 2 dias, tempo mínimo de 3 s por pergunta, suavização, suspeitos (PHP 74) |
| F11 | Manter o mínimo de 50 participantes | 1 | PHP 30, 71 e 74 |
| F12 | Validar os quatro níveis | 1 | PHP 71 e 74 |
| F13 | Dados por pessoa apagados com a conta; importação sem contar duas vezes | 1 | PHP 73 (achado da revisão corrigido) |
| G1 | Consultar o IP-Geral 2027 e os documentos associados | 1 | 19 PDFs oficiais: URL, sha256, cabeçalhos, página e excerto guardados nos ficheiros `oficial/2027` (os PDFs não ficam no repositório; o sha256 permite confirmar que não mudaram) |
| G2 | Descoberta anual | 1 | `programDiscovery.ts` corrigido (3 bugs) com testes; corrida real: 19 PDFs, 25 registos, 2.ª corrida 304 |
| G3 | Programas e temas elegíveis por disciplina (623, 715 e restantes) | 4 | 25 propostas com página e excerto; nenhuma aprovada (`/bom-aluno/programa`) |
| G4 | Correspondência com o catálogo | 4 | Proposta por tema; lacunas: tópicos da 635 e taxonomia de 138, 839, 848 e 849; exclusões por omissão em 623, 735 e 639 por confirmar |
| G5 | Duração e tolerância | 4 | Extraídas dos PDFs (623 e 715: 120 + 30 min; 635: 150 + 30 min), por aprovar |
| G6 | Grupos, cotações e regras das provas | 3 | Não publicados («a divulgar oportunamente»): simulação de 2027 indisponível, com o motivo no ecrã |
| G7 | Materiais | 3 | Lista de 2027 não publicada; os materiais incluídos nas provas estão registados quando o PDF os diz |
| G8 | Versionamento e retificações dos documentos | 1 | sha256, ETag e Last-Modified por fonte; alteração no mesmo URL detetada (testes do programa) |
| G9 | Anos futuros sem alterar código | 1 | `exam_year_rollover` e programas por ano (PHP 60, cenário 10) |
| G10 | Não ativar regras que exijam aprovação humana | 1 | `oficial-importar.mjs` só grava «em revisão»; nenhuma regra numérica aprovada; `correcao-numerica.json` inexistente |
| G11 | Classificar as 163 propostas numéricas | 1 | 67 validadas tecnicamente, 72 incorretas, 20 para revisão humana, 4 ambíguas; 133 confrontadas com o PDF |
| G12 | Ativar as regras numéricas | 4 | Aprovação uma a uma em `/bom-aluno/numerica` |
| G13 | Gerador de propostas sem os erros encontrados | 1 | Teste escrito antes; sobre os dados reais: 11 incorretas deixam de ser propostas, 39 passam a autoavaliação, 18 mudam de regra |
| H1 | Plano diário | 1 | PHP 80; cenário 23 (com o âmbito e o ano escolhidos desde a terceira auditoria) |
| H2 | Evolução por disciplina e tema | 1 | PHP 80; cenário 23 |
| H3 | Cobertura com denominadores reais | 1 | PHP 80 (programa, estudo livre, itens mistos fora) |
| H4 | Pontos fortes e fracos (com evidência mínima) | 1 | PHP 80 |
| H5 | Histórico de classificações | 1 | PHP 80 (pontos e escala só em simulações sem pendentes) |
| H6 | Perguntas mais falhadas pelo aluno | 1 | PHP 80; cenário 23 |
| H7 | Perguntas mais falhadas pela comunidade | 1 | PHP 80 com dados reais da migração 7; interface só com respostas simuladas (sem dados suficientes no ensaio) |
| H8 | Revisão espaçada | 1 | PHP 10 e 80 (1/3/7 dias, máximo diário) |
| H9 | Recomendação do próximo treino | 1 | PHP 80 (coerente com o 1.º bloco do plano; 10 perguntas no botão principal, também em recuperação e cobertura desde a terceira auditoria; segue o âmbito escolhido) |
| H10 | Priorizar conteúdos não estudados | 1 | PHP 80 (bloco de cobertura) |
| H11 | Evitar repetições | 1 | PHP 80 (`plan_repeat_days` 7) |
| H12 | Comparação com a comunidade só com dados | 1 | PHP 80 (null sem dados, com nota) |
| H13 | Determinístico, explicável e económico | 1 | Semente dono + dia; «porquê» com números; 300 tentativas: `progress` 0,21 s e `plan` 0,22 s |
| H14 | Registo opcional, visitantes a funcionar | 1 | Todos os cenários correm como visitante |
| H15 | Começar um exame em 3 ou 4 cliques | 1 | 2 cliques (disciplina, «Começar treino de 10 perguntas»); cenário 1 e Firefox |
| H16 | Preservar o design | 1 | Sem CSS global novo; componentes existentes; capturas em `ui-tests/capturas` |
| I1 | 26 avisos de H1 | 1 | 26 → 0 (`seo.test.mjs`; auditoria da construção 0 avisos) |
| I2 | Títulos antigos | 1 | 2 títulos cortados corrigidos |
| I3 | Título histórico das provas unificadas (D5) | 4 | Não identificado no código; pergunta ao responsável |
| I4 | Descriptions e canonical | 1 | 6 pares repetidos corrigidos; canonical verificado pela auditoria |
| I5 | Sitemap e ligações | 1 | Auditoria: 0 ligações quebradas, verificação nova de páginas órfãs |
| I6 | Dimensões das imagens e CLS | 1 | 32 406 imagens com `width`/`height`; CLS de laboratório entre 0 e 0,032 em 5 páginas, computador e telemóvel |
| I7 | CLS e desempenho de campo | 3 | Search Console e dados de campo (SEO-14 a 16) |
| I8 | Preservar URLs e âncoras | 1 | Construção antes/depois: 0 ficheiros removidos; âncoras congeladas pela auditoria |
| I9 | Indexar o público, não indexar resultados privados | 1 | `treino/` e `conta/` com `noindex`, fora do sitemap |
| I10 | Evitar duplicados e combinações infinitas de filtros | 1 | Filtros do treino só no fragmento `#`; sitemap com 3 711 endereços, nenhum com parâmetros nem do treino, conta ou pesquisa; títulos e descrições únicos |
| I11 | Matriz SEO de 16 requisitos | 1 | PASSOU 01–05, 07, 09, 10, 13 (ronda 5); 06, 11 e 14 passaram na ronda 1 e o conteúdo não mudou; 12 parcial; 08 não aplicável; 15 e 16 externos (I7, L6) |
| L1 | Integração configurável com o formulário Da Vinci | 1 | `signup` (PHP 30; cenário 20) |
| L2 | Recomendações contextualizadas e adaptadas ao desempenho | 1 | Três mensagens por desempenho, depois da recomendação (cenário 20) |
| L3 | Medir cliques e convites vistos quando autorizado | 1 | `metrics_enabled` no servidor, 1 por sessão e dia; nada com Global Privacy Control ou «Do Not Track» (PHP 30; cenário 20) |
| L4 | Não bloquear resultados nem exigir registo | 1 | Cenário 20 |
| L5 | Sem respostas nem dados escolares no URL | 1 | PHP 30 (parâmetros proibidos ignorados); cenário 20 |
| L6 | URL real e conversões confirmadas | 3 | URL aprovado e dados da outra equipa |
| L7 | Publicidade discreta preparada | 1 | `ads` desligado por omissão; carregada, lenta e ausente (cenário 21; PHP 30) |
| C1 | Chrome | 1 | Cenários 1–23 |
| C2 | Firefox | 1 | 16/16, incluindo telemóvel e MathJax |
| C3 | Safari | 3 | Não existe em Windows |
| C4 | Dispositivos móveis | 1 | Cenário 7; Firefox 390×844 sem deslocação horizontal |
| C5 | MathJax | 1 | Fórmulas compostas no Firefox com o CDN real |
| C6 | Teclado | 1 | Ensaio de teclado com teclas reais |
| C7 | Leitores de ecrã | 3 | Árvore de acessibilidade verificada; leitor real (NVDA, JAWS, VoiceOver) não disponível |
| C8 | Falhas de ligação e recuperação de sessões | 1 | Cenários 6, 12 e 19 (defeito encontrado e corrigido no 19) |
| C9 | Desempenho e memória | 1 | `stats-rebuild` 6,4 s e 10 MB com 200 000 posições; `regrade` offline com memória constante; progresso e plano cerca de 0,2 s |
| J1 | Baterias Node, PHP SQLite e MariaDB, API, navegador, regressão | 1 | Tabela acima |
| J2 | Exportação ligada e desligada comparada | 1 | Ver «Exportação» |
| J3 | Ficheiros protegidos intactos | 1 | Hashes iguais |
| J4 | Investigar os 17 erros de TypeScript | 1 | Documentados; nenhum no Bom Aluno |
| J5 | Compatibilidade com PHP 7.4 | 2 | Sem PHP 7.4 disponível; verificação estática sem sintaxe nem funções de PHP 8 e `php -l` em todos os ficheiros |
| J6 | Documentação (PROGRESSO, OPERACAO e três documentos novos) | 1 | Feita |

### Cobertura pela matriz

| Categoria | Linhas |
|---|---|
| 1 · implementado e testado | 63 |
| 2 · implementado sem testes | 1 |
| 3 · dependente de configuração externa | 6 |
| 4 · dependente de aprovação humana | 5 |
| 5 · em falta | 0 |
| Total | 75 |

## Navegadores

- Chrome headless, cenários 1 a 23 e 19b: 224/224 na corrida final. Pelo caminho, apareceram:
  - dois defeitos reais na recuperação da entrega (cenários 19 e 19b), descritos em «Revisão independente»;
  - dois testes frágeis, nos cenários 13 e 2, que assumiam perguntas de texto em posições fixas, o que nem sempre acontece com a seleção aleatória (o formato «escrita» inclui perguntas numéricas). Os testes foram corrigidos e passaram em três corridas cada um.
- Edge: 214/214 com a interface anterior às correções da revisão; não foi repetido. As correções seguintes só tocam no aviso de retificação, na medição e na recuperação da entrega.
- Firefox 162: 16/16 com o código final, com:
  - sessão de 10 perguntas, entrega, revisão e progresso;
  - MathJax real a compor fórmulas;
  - telemóvel a 390×844 sem deslocação horizontal;
  - controlos com nome acessível;
  - consola sem erros.
- Teclado e acessibilidade: 17/17 em quatro corridas, a última com o código final, com teclas reais (Tab, Shift+Tab, Enter e Espaço). Cobre:
  - começar, navegar entre perguntas, escolher uma opção e entregar só com o teclado;
  - o foco visível;
  - as regiões `aria-live`;
  - os controlos com nome na árvore de acessibilidade;
  - o cabeçalho do resultado e um só H1.
  A primeira versão do ensaio tinha dois erros próprios: procurava a navegação pelo texto, quando o nome acessível é «Pergunta N, …», e assumia uma pergunta de escolha na posição 1. Foram corrigidos no script; a aplicação não mudou.
- CLS de laboratório (Chrome, sem publicidade, servidor local): entre 0 e 0,032 em 5 páginas públicas (início, disciplina, prova, tema e prova de História), no computador e no telemóvel. Nenhuma imagem sem dimensões. O LCP medido com o `php -S` local não representa a produção e não é usado como evidência.

## Exportação

Três construções locais com os mesmos dados (`data/` só lido):

- `b90279b` desligado;
- código atual desligado;
- código atual ligado (`--bomaluno`).

A comparação foi feita ficheiro a ficheiro, por sha256, e depois página a página, depois de descomprimir.

Atual desligado contra `b90279b` desligado:

- 19 133 ficheiros dos dois lados, nenhum novo e nenhum removido, nada em `/exercicios-exames/`.
- Mudam 2 759 páginas, todas explicadas pelas alterações de SEO: 2 660 só nas dimensões das imagens, 87 páginas de disciplina com o complemento do H1, e 12 com títulos ou descrições (algumas também com dimensões). Não ficou nenhuma diferença por explicar. A auditoria passa de 26 avisos (H1) na base a 0.
- O `v7.css` e o `logo.svg` só diferem nos fins de linha da extração do commit (sem espaços, os sha256 são iguais). O `head.php` só muda no parâmetro de versão do CSS.
- As 11 644 imagens diferem porque a cache de WebP depende do caminho do ficheiro, e a extração da base está noutra pasta: o código das imagens não mudou.

Atual ligado contra atual desligado:

- 22 026 ficheiros contra 19 133: mais 2 888 em `_app/bomaluno/`, 4 em `treino/` e 1 em `conta/`.
- 3 702 páginas ganham o botão do treino (`/exercicios/treino/#d=…`). Nenhuma perde conteúdo.
- Auditoria das duas: 0 erros e 0 avisos; 3 711 páginas indexáveis nas duas.

## O que fica para o responsável

Está tudo em `DEPENDENCIAS-EXTERNAS.md`. Em resumo:

- aprovar os 25 programas de 2027 e as exclusões por omissão;
- rever e aprovar as regras numéricas uma a uma;
- decidir D5 e se o complemento do H1 deve ficar visível;
- credenciais do Google e do SMTP;
- URL do formulário Da Vinci e parâmetros da campanha;
- fornecedor de anúncios;
- decisão RGPD e de menores antes de ativar contas e medição;
- política de cópias de segurança;
- tarefas agendadas no alojamento;
- documentos oficiais por publicar (estrutura das provas, critérios gerais e materiais).

## Terceira auditoria

Alterações feitas depois do commit `7800506`, a pedido da terceira auditoria, para a branch `feature/bom-aluno-v1`. Sem merge nem deploy.

O que foi corrigido:

- O plano diário seguia sempre o âmbito por omissão. Agora `plan`, `progress` e `recommend` aceitam `scope` (`livre` ou `programa`) e `year`. A página da disciplina envia o âmbito e o ano escolhidos, e o botão principal e a ligação ao progresso acompanham-nos. Se a escolha muda antes de chegar a resposta anterior, essa resposta é ignorada e os blocos antigos ficam desativados.
- Depois do primeiro treino, o botão principal encolhia para o tamanho do primeiro bloco do plano (às vezes 1 pergunta), contra o H9. Agora sobe até 10 também quando o bloco é de recuperação ou de cobertura, e o número no texto acompanha o total.
- No telemóvel, uma pergunta com figura ou tabela abria na aba «Pergunta e resposta» sem dizer que havia documento. Passa a ter um aviso que abre o documento e leva o foco para o separador.
- Os rótulos compostos (I-A, II-B…) partiam-se em duas linhas no treino. Foi corrigido só no CSS do treino; na página pública o problema continua (ver abaixo).
- Corrigido o texto «as 1 por avaliar».
- Depois de um treino em estudo livre, «O que treinar a seguir» voltava ao âmbito por omissão. A tentativa passa a devolver `scope` (`livre` ou `programa`) em `state`, `review` e no histórico, e a recomendação seguinte pede esse âmbito. Uma prova completa não conta como escolha de estudo livre e fica no âmbito por omissão.
- A barra fixa da sessão ocupava cerca de 20 % do ecrã do telemóvel. Agora ocupa até 17 % a 375 px e, a 320 px, não cria deslocamento horizontal.
- Ao abrir uma tentativa diretamente, o título mostrava o nome da disciplina sem acentos.
- Dois testes de navegador eram frágeis por causa da seleção aleatória (pergunta de escrita ou de ordenação numa posição fixa) e foram corrigidos.

Verificações com o código final:

| Bateria | Resultado |
|---|---|
| PHP, SQLite, com HTTP | 195/195 (os três testes novos falham com o servidor do `7800506`) |
| Node do Bom Aluno | 45/45 |
| Regressão (exportação, EduQA, pesquisa) | 108/108 |
| Chrome headless, cenários 1 a 24 e 19b | 244/244 |
| Firefox | 16/16 |
| Teclado e árvore de acessibilidade | 17/17 |
| ESLint em `app.js` e `run.mjs` | 0 erros, 27 avisos (os mesmos de antes) |

As verificações novas dos cenários 2, 7, 23 e 24 falham com o `app.js` e o `app.css` do `7800506`. A da corrida entre escolhas também falha quando se retira só a proteção nova, e a da continuidade do estudo livre falha quando se retira só a linha nova do `showNext`.

O que não foi verificado: MariaDB, PHP 7.4 e Edge com estas alterações.

Fica para decisão:

- Rótulos compostos na página pública. A correção é uma linha no `ex.css` global (`.ex-colb .ex-l { width:auto; min-width:32px; padding:0 8px; }`), que não foi aplicada porque altera o design global.
- 107 perguntas com opções de numeração romana e letras ficaram como resposta escrita com autoavaliação. A primeira versão deste relatório chamava-lhes «rótulos compostos», o que só vale para 29; as outras são correspondências (50), listas numeradas sem as alternativas (21), opções de várias alíneas juntas (5) e listas de palavras (2). A lista, com disciplina, ano, fase, pergunta e motivo, está em `PERGUNTAS-ESCOLHA-COMO-ESCRITA.md` e `.csv`, gerada sem reprocessar exames por `scripts/bom-aluno/escolha-como-escrita.mjs`. Em 78 a chave está no texto do critério; em 11 o critério é de resposta escrita e a classificação pode estar certa. A correção fica para o motor de extração.
- As disciplinas 138, 839, 848 e 849 não têm temas na taxonomia. Funcionam em estudo livre e o programa sem temas é recusado de propósito.
- Sem os programas de 2027 aprovados, a Matemática A mistura temas de programas antigos, e o plano e o progresso perdem sentido. É o ponto que mais pesa na experiência do aluno.

## Registos das corridas

Os registos completos das corridas e as construções de comparação ficaram numa pasta temporária da sessão, que foi apagada no fim. Os números acima foram copiados desses registos. Para os reproduzir, os comandos estão na tabela «Baterias finais», em `ui-tests/RESULTADOS.md` e em `OPERACAO.md`. As capturas do Chrome estão em `ui-tests/capturas/` e os resultados por verificação em `ui-tests/resultados.json`.
