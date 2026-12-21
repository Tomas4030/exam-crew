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
  - imagens ligadas em FQ 2010. **Correção (lote piloto):** esta reparação (`cor_b8e6752decf9`) está errada. Só a imagem A é um recorte certo; as imagens B, C e D são fragmentos e a C é texto do enunciado. Na segunda ronda do piloto os quatro recortes foram refeitos a partir da p. 6 do PDF oficial (`assets/options/k1/`) e a proposta foi editada e adiada com uma nota (ver «Lote piloto»).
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

## Lote piloto (antes da aprovação humana)

Oito propostas, de tipos diferentes, foram confirmadas nos PDFs oficiais, aprovadas só numa cópia isolada dos dados (fora de `data/`) e vistas no site reconstruído (`build-local.mjs --bomaluno --estatico`), servido localmente com PHP.

| id | Prova / pergunta | Alteração | Fonte oficial | Esperado | Resultado |
|---|---|---|---|---|---|
| `cor_096bee36e52e` | Economia A 2018 EE, I.18 (colunas misturadas) | as colunas passam ao enunciado; escolha de 4 opções, chave C | Enunciado p. 10; Critérios p. 4 «18. (C)» | autoavaliação → correção automática (C) | Passou: A dá «Não é esta.», C dá «Certo!» |
| `cor_690c6c25416a` | Biologia e Geologia 2016 EE, III.5 | escolha, chave D | Enunciado p. 11; Critérios p. 6 «5. … Opção (D)» (GRUPO III) | autoavaliação → automática (D) | Passou |
| `cor_489dc927415a` | História A 2021 EE, IV.4 (associação) | 1A 2B 3C 4A 5C 6C 7B | Enunciado p. 13; Critérios p. 13 «(a) → (1); (4) (b) → (2); (7) (c) → (3); (5); (6)» | autoavaliação → associação automática | Passou: chave certa dá «Certo!» |
| `cor_70e6bfffea2f` | Francês 2011 2.ª F., 2.3 (completar) | A amie, B union, C opinion, D durement, E stupéfiés, F fruit | Critérios p. 4 «Chave: a) amie; …; f) fruit» | autoavaliação → automática | Passou: com uma errada dá «Acertaste 5 de 6»; certa dá «Certo!» |
| `cor_418599a3d018` | Português 6.º ano 2015 1.ª F., II.1 (ordenação) | ordem B D F A C E | Enunciado p. 9; Critérios p. 5 «Chave: 4 1 5 2 6 3» | autoavaliação → ordenação automática | Passou: ordem trocada dá «Acertaste 4 de 6 posições»; certa dá «Certo!» |
| `cor_e4c238dc9ff5` | Inglês 2021 EE, 3.4 (reparação de imagem) | retira a imagem partida (95 bytes) da opção A | Enunciado p. 12; Critérios p. 3 (3.4: C, 8 pontos) | a opção A fica só com o texto «intensity.» | Passou |
| `cor_7d61e6c2c0b7` | Português 12.º 2023 EE, I.3 (chave contraditória) | chave C → A | Enunciado p. 3; Critérios p. 7 «3. Chave de resposta: (A)» | a correção automática passa a aceitar A | Passou: C dá «Não é esta.», A dá «Certo!» |
| `cor_b8e6752decf9` | Física e Química A 2010 1.ª F., 1.6 (ligar imagens) | liga as imagens das opções A–D | Enunciado p. 6; Critérios p. 5 «1.6. Versão 1 – (D)» | opções com as quatro figuras | **Falhou:** B, C e D mostram recortes errados |

**Comparação do ensaio** (`k1-comparar.mjs`):
- 43 457 itens antes e depois; nenhum id entra ou sai.
- Passam a correção automática 5 (2 escolha, 2 associação, 1 ordenação); nenhuma perde.
- Nenhuma passa a excluída e nenhuma âncora muda; cotações iguais.
- Páginas públicas: 0 retiradas, 18 alteradas (páginas destas provas e dos temas) e 4 imagens novas (as da FQ).
- Avisos «não aplicada»: 0. O catálogo do exame continua com `Require all denied` e nenhuma página pública o refere.

**No browser** (servidor PHP local) foram verificadas as 8 perguntas:
- tipo de interação, cotação, âncora e texto das opções;
- resposta errada e certa;
- imagens servidas;
- ligação da página da disciplina para a prova.

As páginas públicas de treino já mostravam a solução das perguntas automáticas (`data-answer` e «Ver solução»); a solução continua escondida até se pedir. Nos ficheiros do catálogo só foi verificada a regra de negação (`.htaccess`), porque o servidor PHP local não aplica `.htaccess`.

**Observação:** na ordenação do Português 2015 o enunciado diz que a primeira frase (B) já vem numerada, mas a interface não a fixa; o aluno tem de a pôr em primeiro. (Resolvido na segunda ronda.)

**Dados reais:** 11 conjuntos de hashes, antes e depois (estado de qualidade, `jobs.json`, `queue.json`, identidade e os 5856 `.json` de `data/output`), sem nenhuma diferença.

**Prontos para aprovação no painel (7):** `cor_096bee36e52e`, `cor_690c6c25416a`, `cor_489dc927415a`, `cor_70e6bfffea2f`, `cor_418599a3d018`, `cor_e4c238dc9ff5`, `cor_7d61e6c2c0b7`.
**Não aprovar:** `cor_b8e6752decf9` (rejeitar ou adiar e pedir nova extração).

### Segunda ronda do piloto

Alterações:
1. **FQ 2010 1.6 (`cor_b8e6752decf9`).** Os quatro diagramas foram recortados de novo da p. 6 do enunciado oficial e guardados como ficheiros novos em `data/output/exam_1796659194960_7_dibcsp/assets/options/k1/`; os ficheiros antigos ficam como estavam. A proposta foi editada para os usar e depois **adiada**, com a nota «NÃO APROVAR sem ver as quatro imagens». No painel aparece como «Adiada» e sai da fila das propostas.
2. **Ordenação com frase já colocada.** A operação `order` aceita `fixed`: as primeiras opções da ordem que o enunciado já dá colocadas. A página pública e a app Bom Aluno mostram-nas numeradas, a tracejado e sem as deixar mover; «Recomeçar» mantém-nas. A correção continua a comparar a sequência completa, por isso `grading.php` não mudou. A proposta `cor_418599a3d018` foi editada com `fixed: ["B"]` e continua em «Proposta».
3. **Reparações de imagens da K.1 (3), vistas imagem a imagem.**
   - `cor_b8e6752decf9`: recortes novos; as figuras A–D correspondem às da p. 6.
   - `cor_e4c238dc9ff5` (Inglês 2021 EE, 3.4): a imagem retirada da opção A está em branco (95 bytes).
   - `cor_9703bacc3141` (Português 639 2015 2.ª F., II.7): a imagem A repete o texto «(A) permissão.» e as B e C estão em branco; as opções ficam só com o texto. A chave nos dados é B, igual à dos critérios (p. 10, versão 1: «7. (B)», 5 pontos).

Verificação (cópia isolada com estas 9 aprovadas, site reconstruído com o código novo):
- comparação: 43 457 itens; nenhum id entra ou sai; 5 passam a correção automática e nenhuma a perde; nenhuma âncora muda; 0 avisos «não aplicada»;
- **Apache 2.4.58** do XAMPP, com uma configuração própria na porta 8772 e `AllowOverride All`: `_app/bomaluno/`, `provas/*.json.gz`, `catalogo.json`, `config.exemplo.php`, `lib/`, `disciplinas/`, o próprio `.htaccess` e `_inc/` dão **403** por causa do `.htaccess`; as páginas públicas dão 200;
- no browser, nas 9 perguntas: imagens carregadas, cotação, resposta errada e certa, e a solução escondida até se pedir;
- FQ 1.6: as quatro figuras certas; B dá «Não é esta.» e D dá «Certo!»;
- Português 2015, página pública: B começa colocada e um clique não a move; a ordem errada dá «Acertaste 4 de 6 posições», a certa dá «Certo!»; «Recomeçar» mantém B;
- Português 2015 na app Bom Aluno (servidor PHP com o router do projeto e base SQLite de ensaio no build isolado): B colocada e desativada; ordem certa entregue e corrigida no servidor como «1 certa», 3 pontos. No Apache a API deu PDOException com a SQLite de ensaio, por isso a app foi testada com o servidor PHP;
- testes: `node --test` 169/169, `tsc --noEmit` sem erros e suite PHP do Bom Aluno 195/195.
- revisão independente (subagente `reviewer`): aprovada, com 3 problemas menores na app, todos corrigidos:
  - uma tentativa antiga guardada sem a frase fixa (ex.: `["D","A"]`) passa a recomeçar em `B → D → A`; testado com essa resposta gravada pela API na base de ensaio;
  - as letras são comparadas em maiúsculas;
  - o botão fixo continua desativado depois de uma entrega cancelada.
  Depois das correções: testes 169/169, PHP 195/195 e hashes dos dados reais sem diferenças.

**Dados reais:**
- alterados de propósito: `corrections.json` (duas edições e um adiamento, com histórico) e 4 PNG novos na pasta `k1/` da FQ;
- durante as construções e os testes: 12 conjuntos de hashes (incluindo todos os ficheiros de `data/output`) sem nenhuma diferença.

**Varredura extra:** das propostas pendentes, 19 têm imagens nas opções sem serem reparações de imagens. Foram vistas todas:
- 11 mostram imagens que não são opções: Mandarim 2018 1.ª F., perguntas 26–30 (5; um fragmento de fotografia), Mandarim 2020 1.ª F., perguntas 26–30 (5; caixas de resposta, uma tira de imagens D–F e texto) e Matemática 5.º 2016, pergunta 10 (1; linha «Resposta:» e células de tabela). **Não aprovar sem reparar as imagens.** A pedido, as 11 foram **adiadas** no painel (por «piloto-k1 (validação)»), cada uma com uma nota que diz que imagens estão erradas e que reparação é precisa. Só mudou o estado e o histórico ganhou uma entrada; o conteúdo das propostas, o histórico anterior, as outras 787 correções, `jobs.json`, `queue.json` e `data/output` ficaram iguais (verificado por comparação e hashes). A política continua em simulação.
- as restantes 8 estão bem; a imagem C da HCA 2022 EE inclui o rodapé «Identificação das fontes».

**Prontos para aprovação manual (8):** `cor_096bee36e52e`, `cor_690c6c25416a`, `cor_489dc927415a`, `cor_70e6bfffea2f`, `cor_418599a3d018` (agora com B fixa; o código novo tem de ir junto com a aprovação), `cor_e4c238dc9ff5`, `cor_7d61e6c2c0b7` e `cor_9703bacc3141`.
**FQ `cor_b8e6752decf9`:** passou nesta ronda, mas está adiada; aprova-se só no detalhe, depois de ver as quatro imagens.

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
