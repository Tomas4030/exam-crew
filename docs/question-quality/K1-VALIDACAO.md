# Fase K.1: método de validação

A fase K.1 confronta com os PDFs oficiais (enunciado e critérios de classificação) o que o motor de qualidade da fase K propôs. Corre só com ferramentas locais e gratuitas:
- PyMuPDF (`pipeline/.venv`), através de `scripts/question-quality/pdf_pagina.py`, que extrai texto, procura, renderiza e recorta páginas, e lista imagens e blocos;
- leitura das páginas digitalizadas em imagem.

Não houve OpenRouter, APIs pagas nem Fable.
- Agentes Sonnet: execução por lotes.
- Opus: coordenação e revisão independente.

Nada foi aprovado. Os exames originais (`data/output/`), `jobs.json` e `queue.json` não mudaram: os hashes foram conferidos no início e no fim. A política continua em simulação.

## Proteção dos dados (K.1.1)

**Cópia de segurança datada**
- Pasta: `data/question-quality/backups/20261221-143116-inicio-k1/`.
- Conteúdo: corrections, reviews, politica e reprocessamento, com manifesto sha256.
- Hashes protegidos: `data/question-quality/k1/hashes-inicio.json`.

**Mecanismo permanente** (`src/lib/questionQuality/decisions.ts`)
- Comandos: `scripts/question-quality/decisoes.mjs copia | copias | exportar | importar [--aplicar] | repor`.
- A exportação gera um pacote com versão e hashes.
- A importação valida a versão e o hash de cada ficheiro e funde pelo histórico. Por omissão só simula. Uma decisão humana mais recente nunca é substituída por uma mais antiga, e os conflitos são listados em vez de resolvidos às cegas.
- Com `--aplicar`, a leitura do estado atual, a fusão, a cópia de segurança e a gravação correm com os trincos dos quatro ficheiros (`corrections`, `reviews`, `reprocessamento`, `politica`, sempre por esta ordem). A reposição de uma cópia segue a mesma regra, e a gravação da política passou a usar o trinco `politica`.
- A reposição faz antes uma cópia do estado atual.

**O que não se faz**
- O EduQA não escreve no estado de qualidade.
- Nenhuma auditoria foi apagada.

## As sete perguntas críticas (K.1.2)

Script: `scripts/question-quality/k1-criticas.mjs`. Resultado: `data/question-quality/k1/criticas-resultado.json`.

Cada caso foi lido no PDF.
- Cinco ficaram com uma proposta `fix`, uma nova operação de reparação confirmada nas fontes. Essa operação:
  - só define a chave oficial, que tem de ser uma das opções;
  - retira imagens partidas de opções que têm texto;
  - liga imagens que já existem na pasta da prova. A existência do ficheiro não garante o recorte certo: no lote piloto, a reparação da FQ 2010 1.6 ligava recortes errados. Antes de aprovar uma ligação de imagens é preciso vê-las.
- As outras duas precisam de nova extração e ficam com recomendação de exclusão temporária. Os recortes das opções e da figura estão em `k1/recuperadas/`.

`opcoes.vazia` passou a constar das exclusões da política, em simulação.

## Política (K.1.3)

Decisões possíveis: `disponivel`, `disponivel_com_registo`, `autoavaliacao`, `sem_correcao_automatica` e `exclusao_temporaria`.
- Implementação: `src/lib/questionQuality/policy.ts`, com a aplicação no catálogo em `withQualityDecision` (`src/lib/bomAluno/catalog.ts`).
- Uma chave contraditória nunca é corrigida automaticamente.
- A autoavaliação só se aplica com critério e paper fiáveis; sem critério, a pergunta é excluída.
- A política fica desligada por omissão. Para a ativar é preciso escrever «ATIVAR».
- Os testes cobrem o caminho completo.

## Validação das 777 propostas (K.1.4)

**Lotes**
- Manifesto: `scripts/question-quality/k1-lotes.mjs`, com 19 lotes agrupados por prova, disciplina e ano.
- Prioridade: as 64 das 107 assinaladas, das quais 28 são de escolha por espaço.
- Cada entrada traz a proposta, os PDFs, as páginas, a cotação, as opções atuais e o antes/depois do Bom Aluno.

**O que cada agente verifica**
- Seguem `data/question-quality/k1/validacao/INSTRUCOES.md`: abrir os dois PDFs e confirmar versão, número, texto, alternativas e ordem, associação, chave, cotação, demonstração, imagens, resultado no Bom Aluno e risco de revelar a resposta.
- Gravam `lote-NN.resultado.json` depois de cada prova, o que permite retomar.

**Regra das correspondências** (ponto 9b das instruções)
- As letras da chave têm de apontar para as opções que o aluno vê, e não para as letras locais a), b), c) do critério.
- Esta regra foi acrescentada durante a fase, depois de se detetarem dois casos de Alemão.
- O auditor passou a mandar estes casos para revisão humana (`recovery.ts`, com teste).

**Revisão independente (Opus)**
- Abrange 20 decisões, todas lidas à mão no PDF:
  - uma amostra fixa de 16 itens, ordenada pelo hash do id: 6 prioritários de completar ou colunas misturadas e 10 validados;
  - quatro decisões críticas.
- O registo fica em `scripts/question-quality/k1-revisao.mjs`, que é idempotente.
- Quando a revisão contesta um resultado, o do agente fica em `resultadoAgente`.
- Uma verificação mecânica da chave pela camada de texto foi testada e posta de parte. Dava falsas discordâncias com:
  - provas na versão 2 (o agente tinha escolhido bem a coluna);
  - numeração repetida entre grupos;
  - critérios em tabela.

**Limitação conhecida**
- O manifesto cortou o campo `enunciado` aos 600 caracteres.
- Três agentes leram esse corte como defeito. Num caso o resultado foi revisto; os outros foram confirmados nos dados completos.
- O corte só existe na entrada dos lotes, não nos dados.

## Cotações (K.1.5)

`scripts/question-quality/k1-cotacoes.py` classifica as 425 ocorrências de `criterios.cotacao` a partir da camada de texto:
- linha do item nos critérios;
- tabela COTAÇÕES do enunciado;
- grelhas e colunas de provas.

As 284 que vêm de PDFs digitalizados ou ficaram por determinar foram lidas em imagem por agentes. Os resultados estão em `k1/cotacoes-visual/cv-0N.resultado.json`.

Regra melhorada: `criterios.cotacao`, versão 2, deixa de assinalar critérios com «a / b pontos» (cotação por prova). Medido em dados reais, saem 36 dos 47 casos de `colunas_de_provas`.

Nenhuma cotação foi alterada.

## Nova extração (K.1.6)

Manifesto: `scripts/question-quality/k1-extracao.mjs`, com 4 lotes e 155 itens.

Cada item foi tentado com, por esta ordem:
1. camada de texto;
2. coordenadas;
3. tabelas;
4. recorte do PDF;
5. critérios.

Classificações possíveis: `RECUPERAVEL_SEM_CUSTO`, `RECUPERAVEL_PARCIAL`, `NAO_RECUPERAVEL_LOCAL` ou `FALSO_POSITIVO`. Os recortes ficam em `k1/extracao/img/`.

## Critérios em falta (K.1.7)

`scripts/question-quality/k1-criterios.mjs` classifica os 1963 casos pelo estado do PDF oficial e pela causa. Os resultados estão em `k1/criterios.json`.

Os 45 candidatos a associação foram confirmados nos PDFs por um agente (`k1/criterios-assoc/assoc.resultado.json`). Não houve downloads.

## Painel (K.1.8)

Alargou-se o painel `/qualidade`, sem criar outro:
- filtros por validação técnica, revisão independente e lote;
- estatística de progresso;
- coluna de validação na tabela;
- bloco «Validação contra os PDFs oficiais (K.1)» no detalhe;
- ligações ao PDF do enunciado e ao dos critérios na página exata (`#page=`);
- reversão em massa das correções aprovadas;
- confirmação escrita para aprovar ou reverter em massa («APROVAR N» ou «REVERTER N»), verificada no servidor antes de qualquer escrita.

## Ensaio numa cópia isolada (K.1.9)

1. `scripts/question-quality/k1-simulacao.mjs --para <pasta>` copia o estado de qualidade e marca como «aprovada», só na cópia, as propostas VALIDADA_TECNICAMENTE, as CORRIGIDA_EM_PROPOSTA (com a alteração validada) e as cinco reparações críticas.
2. `scripts/bom-aluno/build-local.mjs --bomaluno --estatico` constrói o site duas vezes: a de base e a de `QQ_DATA_DIR=<cópia>`. Os livros de identidade reais só são lidos.
3. `scripts/question-quality/k1-comparar.mjs <antes> <depois>` compara as duas construções:
   - item a item no catálogo (forma de correção, exclusões, chave, revisão, âncora);
   - ficheiro a ficheiro nas páginas públicas;
   - a negação do catálogo ao público.
