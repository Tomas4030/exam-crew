# Fase K.1: resultados

Os números vêm dos ficheiros de `data/question-quality/k1/` e do ensaio numa cópia isolada, feito a 2026-12-21. Não são extrapolações de amostras: cada número conta itens tratados um a um, e a amostra da revisão independente é apresentada como amostra.

**Custo de APIs: zero.** Não se usou OpenRouter, nenhuma API paga, nem Fable. Os agentes correram na subscrição: Sonnet na execução e Opus na coordenação e na revisão.

**O que ficou igual**
- Nenhuma correção aprovada, nenhuma cotação alterada, nenhum exame original modificado.
- Os hashes de `jobs.json` e `queue.json` são os mesmos do início: `206cd940…` e `4f53cda1…`.
- Nenhum ficheiro de `data/output/` é mais recente do que o início da fase.

## As 777 propostas do auditor (K.1.4)

| Resultado | Propostas |
|---|---|
| Verificadas nos PDFs (enunciado e critérios) | **777** |
| VALIDADA_TECNICAMENTE (confirmadas) | **752** |
| CORRIGIDA_EM_PROPOSTA (estavam erradas e foram melhoradas) | **4** |
| NECESSITA_NOVA_EXTRACAO | **19** |
| NECESSITA_REVISAO_HUMANA | **2** |
| INCORRETA / AMBIGUA / FONTE_INDISPONIVEL | 0 |

Ainda exigem intervenção **21** propostas: 19 de nova extração e 2 de revisão humana. As 756 restantes (752 validadas e 4 corrigidas) ficam prontas para aprovação humana, que não foi feita.

**As 4 melhoradas**
- Duas correspondências de Alemão (`cor_653c5c654cf9` e `cor_55c4546ca366`): a chave vinha em letras locais por frase e passou às letras globais que o aluno vê. A regra do auditor foi corrigida e ficou com teste.
- Espanhol 547/2007, item 3.6 (`cor_2b639eee246d`): a chave extraída era B, mas o critério diz «3.6. a.», o que dá A.
- PLNM B1 2019, II.5 (`cor_37d8268e2f8a`): a ordenação foi corrigida segundo a chave oficial.

**As 19 de nova extração**
- 10 de Mandarim (848/2018 e 848/2020) com imagens das opções mal recortadas. Confirmei uma: `grupo_b_q26_option_f.png` é um fragmento quase em branco.
- 9 com enunciado, opções ou figura em falta ou mal separados (Geografia, Inglês, Latim, Economia, Biologia, MACS).

**As 2 de revisão humana:** a chave está certa, mas a cotação dos dados difere da oficial (Biologia e Geologia 2024 I.16, 9 em vez de 8; FQ 2007 1.2, 10 em vez de 8).

**Revisão independente (Opus, à mão nos PDFs)**
- 20 decisões revistas, das quais 19 confirmadas e 1 contestada.
- A contestada é `cor_67638238ef5b`. O agente julgou o enunciado cortado, mas o corte vinha do manifesto. Os dados têm o texto completo e a chave (D) confere.
- As 20 decisões dividem-se assim:
  - uma amostra fixa de 16 propostas validadas (6 prioritárias e 10 ao acaso pela ordem do hash), todas confirmadas;
  - quatro decisões críticas: a correção do Espanhol, a correspondência de Alemão, as imagens de Mandarim e o caso contestado.
- As restantes 757 ficam com revisão independente «pendente».

**Ressalvas registadas pelos agentes** (não mudam a chave)
- Itens que dependem de figuras, textos de apoio ou áudio: não se confirmou se o Bom Aluno os mostra.
- Critérios marcados «VERSÃO DE TRABALHO».
- Cotações por níveis em itens de correspondência.

## As sete perguntas críticas (K.1.2)

- **5 com proposta `fix`** confirmada no PDF:
  - duas chaves contraditórias de Português corrigidas (C passa a A, A passa a D);
  - imagens partidas retiradas de Inglês 2021 e de Português 2015;
  - imagens ligadas em FQ 2010.
- **2 de nova extração** (FQ 2016 V.2.1 e Química 2002 I.2), com exclusão temporária recomendada e recortes guardados em `k1/recuperadas/`.

## Cotações (K.1.5)

Foram classificadas as 425 ocorrências de `criterios.cotacao`, 402 das quais no treino: 141 pela camada de texto e 284 pela leitura das páginas em imagem.

| Causa | Total | No treino |
|---|---|---|
| erro_extracao_pergunta (a cotação da pergunta está errada) | 132 | 126 |
| erro_extracao_criterio (a cotação do critério extraído está errada) | 113 | 109 |
| cotacao_de_alinea (o PDF só cota o item-pai) | 62 | 62 |
| colunas_de_provas («a / b pontos») | 57 | 52 |
| versoes | 33 | 26 |
| cotacao_de_grupo | 27 | 27 |
| niveis | 1 | 0 |

**Das 402 do treino, 235 são diferenças reais de dados**: 126 na cotação da pergunta e 109 no critério extraído. As outras 167 explicam-se pela estrutura da prova (alíneas, colunas por prova, versões, grupos).

A regra `criterios.cotacao` v2 deixa de assinalar critérios com «a / b pontos». Medido nos dados reais, retira 36 dos 47 casos de `colunas_de_provas` identificados na camada de texto.

Nenhuma cotação foi alterada.

**Ressalva:** a classificação visual dos 284 casos foi feita por agentes, numa só passagem, e não teve revisão independente. Os casos em que o agente fez uma escolha estão descritos na justificação de cada item.

## As 155 de nova extração (K.1.6)

| Resultado | Itens |
|---|---|
| RECUPERAVEL_SEM_CUSTO | **67** |
| FALSO_POSITIVO (nada falta) | **88** |
| RECUPERAVEL_PARCIAL | 0 |
| NAO_RECUPERAVEL_LOCAL | 0 |

Meio de recuperação:

| Meio | Itens |
|---|---|
| Camada de texto | 114 |
| Recorte do PDF | 37 |
| Critérios | 3 |
| Coordenadas | 1 |

**As 155 resolvem-se sem custo**: 67 recuperando o que falta e 88 porque nada faltava. A recuperação ficou registada (transcrição, página, coordenadas e recortes), mas não foi aplicada aos dados.

## Os 1963 critérios em falta (K.1.7)

| Causa | Itens |
|---|---|
| numero_repetido_noutro_grupo | 626 |
| extracao_vazia | 415 |
| item_ausente_na_extracao | 367 |
| pdf_nao_descarregado (15 provas) | 263 |
| associado_a_variante_da_mesma_pergunta | 153 |
| descarregado_nao_extraido | 94 |
| extraido_nao_associado | 45 |

- Nenhum dos 1963 está hoje no treino.
- Dos 45 candidatos a associação, todos confirmados nos PDFs:
  - **37 com associação confirmada, que recuperam critério**;
  - 6 associações erradas;
  - 2 com vários candidatos possíveis.
- As associações não foram aplicadas, por isso o efeito no treino não foi medido.
- Os 263 casos de PDF não descarregado precisam de autorização para descarregar.

## Ensaio na cópia isolada (K.1.9)

Foram marcadas como aprovadas, só na cópia, 761 correções: 752 validadas, 4 corrigidas e as 5 reparações críticas. As 21 que exigem intervenção ficaram de fora. O site foi construído antes e depois com `build-local.mjs --bomaluno` e comparado com `k1-comparar.mjs`.

| Medida | Antes | Depois |
|---|---|---|
| Itens no catálogo | 43 457 | 43 457 |
| Correção automática (choice + pairs + order + tf) | 13 935 | **14 672** |
| Autoavaliação (self) | 25 307 | 24 570 |
| Excluídos do treino | 4 215 | 4 215 |
| Disponíveis para treino (não excluídos) | 39 242 | 39 242 |

**Efeito no treino**
- Passam a ter correção automática: **737**.
- Perdem a correção automática: **0**.
- Passam a excluídas: **0**.
- Deixam de ser excluídas: 0.

**Identidade e versões**
- Nenhum id entra ou sai, e nenhuma âncora muda.
- A chave muda em 758 itens. A revisão (`rev`) muda em 291, que a auditoria assinala como «mudaram de conteúdo». Esses itens passam pelo mecanismo de retificação já existente.
- O livro de identidade real não foi escrito (`build-local` só o lê).

**Sem resposta exposta durante o exame**
- O catálogo continua em `_app/bomaluno/`, com `.htaccess` «Require all denied».
- As baterias de testes do catálogo e do PHP passam (abaixo).

**Páginas públicas e SEO**
- 0 páginas retiradas e 0 URLs mudados.
- 478 páginas de prova mudam porque as perguntas passam a interativas («Correção automática» em vez de «Resposta escrita»).
- Muda também 1 LEIA-ME.
- Há 4 imagens novas, das opções ligadas.
- 0 erros de auditoria.

**Diferença face às 761:** 24 aprovações não mudam a forma de correção. São reparações que mudam só a chave ou as imagens de itens já automáticos, ou que ficam em autoavaliação por outra razão.

## Testes

| Verificação | Resultado |
|---|---|
| Todas as baterias (`node --test src/lib/*/*.test.mjs`, com PHP), depois da correção da importação concorrente | 168/168 |
| Teste da importação concorrente contra o código anterior (cópia temporária, já apagada) | falha: a aprovação gravada durante a importação perdia-se |
| Motor de qualidade, com regressões novas (fix, proteção k1, caminhos de imagens, regra «a / b pontos», letras locais, validação desatualizada, confirmação escrita e importação concorrente) | 27/27 |
| `tsc --noEmit` | exit 0 |
| ESLint nos ficheiros alterados | 0 erros (os 5 erros do projeto estão em ficheiros não tocados) |
| Construções locais antes e depois | 0 erros de auditoria |

O painel foi verificado no browser:
- os filtros novos (8 propostas «Corrigida em proposta»);
- o bloco de validação no detalhe;
- as ligações aos PDFs com página.

A chamada real à API de massa foi bloqueada pelo modo automático. A confirmação escrita está coberta pelo teste unitário e pela verificação no servidor, antes de qualquer escrita.
