# Fase K.2: resultados

Referência: branch `feature/question-quality-engine`, commit `2fcc60b`, código por enviar (sem commit, push, merge nem deploy). Nada foi aprovado, a política continua em simulação e o custo de APIs foi zero: sem IA paga, sem OpenRouter e sem Fable. Os exames originais (`data/output/<job>.json`, `data/uploads/*`) não foram alterados. Os recortes novos estão em `data/output/<job>/assets/k2/`. Retoma e cópias de segurança: `K2-PROGRESSO.md`. Formato das propostas: `K2-RECUPERACAO.md`.

## Resumo

| | Antes da K.2 | Depois (ensaio isolado) |
|---|---|---|
| Correções em `corrections.json` | 798 (770 proposta, 16 obsoleta, 12 adiada) | 2218 (2190 proposta, 16 obsoleta, 12 adiada) |
| Propostas K.2 novas ou combinadas | — | 1434 (344 risco baixo, 992 médio, 98 alto) |
| Elegíveis para aprovação humana | 754 (K.1) | **2082**: 753 K.1 validadas, 4 K.1 editadas pela coordenação e 1325 K.2 de risco baixo ou médio |
| Fora de qualquer aprovação em massa | — | 120: 12 adiadas, 98 de risco alto e 10 K.1 não validadas ou contestadas |

Lista definitiva por tipo, disciplina e risco: `data/question-quality/k2/elegiveis-final.json`, com `elegiveis` e `excluidasLista` (privado, fora do git).

## 1. Proteção dos dados

- Três cópias em `../backups-qualidade/`, todas com manifesto (sha256 por ficheiro, commit, data e contagens). Todas foram verificadas e duas foram restauradas numa pasta isolada com o hash certo:
  - `2026-12-21-17-37-55-antes-k2`: 995 ficheiros.
  - `2026-12-21-17-38-28-output-completo-antes-k2`: 23 334 ficheiros, 3,6 GB, incluindo todo o `data/output`.
  - `2026-12-21-18-25-21-depois-k2`: 1939 ficheiros, 438 MB, com as propostas K.2, os recortes `assets/k2` e o `corrections.json` final. Restauro isolado 1939/1939; o `corrections.json` restaurado é igual ao original (`cmp`).
- O `k2-aplicar --gravar` deixou também `corrections.json.k2-2026-12-21T18-24-34-051Z.bak` (o estado antes da junção).
- Nada disto vai para o GitHub: `data/` e `backups-qualidade/` estão fora do git.
- **Falta**: as cópias estão no mesmo disco que o projeto. É preciso copiar `backups-qualidade/` para um disco externo.

## 2. As 11 propostas adiadas e a FQ 2010

| Pergunta | Resultado |
|---|---|
| Mandarim 2018, 26–30 | Novas imagens A–F recortadas do PDF oficial, uma por opção. As chaves B, C, F, A, D conferem com os critérios (p. 6). A opção C mantém a legenda impressa «Fotografia de uma carteira…», que vem do PDF; está registada na nota. |
| Mandarim 2020, 26–30 | Novas imagens A–F; chaves F, C, D, B, A. |
| Matemática 5.º ano 2016, 9.1 (âncora `#pergunta-10`) | Retiradas as imagens e letras indevidas (1, 2, 3, A, B, C). A associação 1A 2C 3B 4A mantém-se. |
| FQ 2010 1.ª fase, 1.6 | Os quatro recortes da K.1 estão certos: um diagrama por opção, chave D. |

- As 11 continuam **adiadas**: a reparação foi combinada na proposta adiada, cujo histórico e estado se mantêm. A FQ está também adiada. Nenhuma entra na lista de elegíveis; a aprovação tem de ser individual no painel.
- Validação no browser, no site de ensaio (desktop e telemóvel 375 px):
  - Mandarim 2018 q26 e Mandarim 2020 q26–30: 6 imagens carregadas por pergunta; resposta errada dá «Não é esta.», a certa dá «Certo!».
  - Matemática 9.1: errada «Acertaste 0 de 4.», certa «Certo!».
  - FQ 1.6: 4 diagramas limpos; D dá «Certo!».
  - No telemóvel, sem rolagem horizontal.

## 3. Cotações

- **Perguntas** (126 apontadas): 115 propostas `points` e 10 extra encontradas no caminho. Ficam pendentes 6 (Espanhol 2019 EE q7/q8 em conflito; Francês 2007 precisa de reescala) e 5 eram falsos alarmes.
- **Critérios** (109): 67 propostas `criterionPoints` e 42 pendentes (associações erradas, itens partidos).
- Em 36 de 41 provas a soma bate com o total oficial depois da correção. As 13 propostas das 5 provas em que não bate (`n20grg`, `074sok`, `sg3t5t`, `nmm3t1`, `uzmyl1`, por exemplo Espanhol Iniciação 2007, 200 → 265) passaram a **risco alto**: é preciso rever a prova inteira à mão.
- Grupos, alíneas, opcionais e melhores N: o total de cada prova é recalculado (`recomputePointsTotal`). O peso e o `poolOk` não dependem das cotações.
- **Tentativas reais**: não foram tocadas. Uma cotação aprovada muda a revisão da pergunta, e as tentativas antigas passam pelo mecanismo de retificação que já existe. **Não fiz** uma simulação de classificações sobre tentativas reais: a verificação ficou-se pelos testes unitários e pelo ensaio do catálogo.

## 4. As 67 recuperações

- 67 propostas: 21 de risco baixo, 44 médio e 2 alto.
  - 61 juntam a coluna de opções em falta e a chave `pairs`.
  - 2 são `order`: Alemão 1997 com 10 elementos, e o caso 13 com C fixa, conferido no PDF («Buchstabe (C) ist 1.»).
  - 2 são `choice`.
- Ficam sem chave estruturada 2 casos:
  - caso 2: a chave revelaria os dois distratores;
  - caso 26: tem duas respostas válidas, «3 (OU 7)».
  - Os dois ficam com o `content` e passam para autoavaliação.
- No browser:
  - Alemão 2000 A (associação Mary/Robert, 9 elementos): errada «Acertaste 0 de 9.», certa «Certo!». No telemóvel não há rolagem horizontal.
  - Alemão 1997 A (ordenação de 10): invertida «Acertaste 0 de 10 posições.», certa «Certo!».
  - A solução fica escondida atrás de «Ver solução» até à resposta.
- Não verifiquei com sessão iniciada na app Bom Aluno (área reservada). A validação foi feita nas páginas públicas e na interação de treino do site de ensaio.

## 5. Os 1963 critérios em falta

| Causa (K.1) | Casos | Propostas | Pendentes e motivo principal |
|---|---|---|---|
| Associação já confirmada, variantes e números repetidos | 37 + extras | 45 (44 de confiança alta), amostra de 21 conferida nos PDFs sem erros | — |
| Critérios partilhados («obra à escolha», `_b`) | 374 | 360 (52 alternativas reais, 8 critérios específicos) | 14 rejeitadas: apontavam à variante errada, ou o texto OCR diverge |
| Ligações erradas a desfazer (`criterion clear`) | — | 11 | — |
| Extração local (texto do PDF) | 1139 | 248, amostra de 48 sem erros | 891 que passaram às frentes seguintes |
| Itens ausentes da extração (leitura de imagem) | 367 | 286 | 81: PDF de outra prova (Geologia `36v6l5`), PDF truncado (História da Arte), Biologia sem chave por item, perguntas-mãe |
| PDFs digitalizados (leitura de imagem) | ≈320 | 216 | 51: Matemática 2003 Grupo II por transcrever (11), PDFs de outra fase em PLNM B1 2014 e PLNM A2 2023 (29), Sistemas Digitais 1998 sem enunciado (10) |
| Provas sem PDF publicado | 263 | 0 | 219: o arquivo oficial não publica esses critérios (HTTP 403, 13 provas anteriores a 2008) |

- Downloads gratuitos: 3 PDFs oficiais em `data/uploads/criteria/` (AI B 2009, 1.ª e 2.ª fases; Inglês 2019 EE), com URL e sha256 em `k2/criterios/extracao/downloads.json`.
- O PDF de critérios de Matemática 4.º ano 2015 no arquivo é na verdade o de Português (erro do arquivo): 38 casos ficam pendentes.
- No catálogo de ensaio, as perguntas sem critério descem de **1973 para 912** (−1061).
- Ninguém associou critérios só pelo número da pergunta. Os casos ambíguos ficaram pendentes.
- Passaram a **risco alto**:
  - 35 transcrições de 2000–2002 em que «examinando» foi trocado por «aluno» (não literais; é preciso corrigir o texto antes de aprovar);
  - 48 propostas de PLNM cujo PDF pode ser de outra fase ou chamada.
- Achados para decisão humana:
  - Filosofia 2018 2.ª fase `grupo_i_q10_b` tem a chave do Percurso A;
  - Filosofia 2007 `j3ij5y` `grupo_iv_q1` tem a pergunta 30 ligada ao critério 25;
  - História B 2025 IV.4: o `criterionPoints` certo é 26, e não 22 (ainda sem proposta).

## 6. Reconciliação 777 ↔ 798 ↔ 2218

- 798 = 777 dos lotes da K.1 (766 proposta e 11 adiada) + 5 reparações da K.1.2 + 16 obsoletas.
- Dos 777, a K.1 validou 752, 19 precisam de nova extração, 4 foram corrigidos (as 4 edições da coordenação K.2 já estão em `corrections.json`) e 2 vão para revisão humana.
- 2218 = 798 + 1420 propostas K.2 novas. Outras 16 propostas K.2 foram combinadas num `multi` em correções que já existiam: 11 adiadas de imagens, 3 de cotações, 1 associação e 1 desassociação.
- Nenhuma adiada está na lista de elegíveis (verificado em `elegiveis-final.json`: `excluidasPorMotivo` tem as 12).

## 7. Limitações da K.1 corrigidas

- **PDF certo quando há `_criterios.pdf` e `_eduqa.pdf`** (`criteriaPdf.ts`):
  - usa o PDF escrito até ±2 s antes do `.criteria.json`;
  - sem esse PDF, segue a ordem `_criterios` > `_eduqa`;
  - usado no painel e no `k1-lotes`.
- **Cópia integral das decisões na simulação**: `k1-simulacao` copia todos os ficheiros de decisão, mais `decisoes.json` e `history.json`.
- **Lotes estáveis**: `batches.ts`, com a mesma entrada a dar os mesmos lotes.
- **QQ_DATA_DIR** é respeitado em todos os scripts K.1 e K.2. No `k2-aplicar`, as propostas são lidas de `<dir>/k2`, com `--propostas <pasta>` como alternativa.

## 8. Ensaio final isolado

- Cópia de `data/question-quality` com todas as propostas elegíveis **aprovadas só na cópia** (2082). Ficaram de fora as de risco alto, as adiadas e as não validadas.
- Builds: `antes` sem QQ_DATA_DIR e `depois` com QQ_DATA_DIR apontado para a cópia, ambos `--estatico --bomaluno`, ≈75 s cada.

| Medida | Antes | Depois | Diferença |
|---|---|---|---|
| Perguntas no catálogo | 43 457 | 43 457 | 0 (nenhum id novo ou perdido) |
| Disponíveis (não excluídas) | 39 242 | 40 260 | +1018 |
| Com correção automática (escolha, ordenação, associação, V/F) | 13 935 | 14 841 | +906 |
| Autoavaliação | 25 307 | 25 419 | +112 |
| Excluídas | 4215 | 3197 | −1018 (1028 saem, 10 entram) |
| Sem critério (auditoria) | 1973 | 912 | −1061 |
| Exclusão «critério em falta» / «chave em falta» | 1665 / 848 | 734 / 737 | |
| Perguntas com conteúdo alterado | — | 1547 | aviso esperado da auditoria |
| Chave alterada | — | 937 | |
| Provas com cotação total alterada | — | 31 | |

- **Entram nas excluídas 10 perguntas**, e é intencional: são as variantes `_b` e os percursos a que se retirou o critério de outra variante (`criterion clear`). Antes mostravam a chave errada.
- **Páginas públicas**: 15 419 → 15 445 ficheiros. Os 26 novos são todos imagens `.webp` dos recortes. Nenhuma página ou URL foi retirada, nenhuma âncora mudou (`mudaAncora: 0`) e 740 páginas mudaram de conteúdo. As páginas indexáveis mantêm-se (3711).
- **SEO**: sem URLs removidos nem redirecionamentos. A app continua negada ao público (`appNegadoAoPublico: true`).
- **Desempenho e armazenamento**:
  - site estático de 631 MB para 643 MB (+12 MB, sobretudo o texto dos critérios de ensaio);
  - catálogo da app `_app/bomaluno/provas` de 24,4 MB para 24,5 MB;
  - tempo de build sem alteração (≈73–80 s).
- **Auditoria do build**: 0 erros; 1 aviso esperado («1547 item(ns) mudaram de conteúdo»).

## 9. Testes e revisão

- Node: 183/183. `npx tsc --noEmit -p .`: sem erros. PHP: 195/195.
- Revisão independente (subagente `reviewer`, contexto limpo): **reprovou** a primeira versão. Todos os problemas foram corrigidos:
  1. `mergeProposals` substituía propostas K.2 por decidir. Agora protege as de origem k1 e k2 (`corrections.ts`), com teste.
  2. `k2-aplicar` não era idempotente com propostas `multi`. Corrigido, com teste; a 2.ª execução real deu «já presentes» em todas as frentes.
  3. `k2-aplicar` lia as propostas sempre da pasta real. Passou a ler de `<dir>/k2`, com `--propostas`.
  4. O restauro do `k2-copia` não confinava os caminhos. Agora recusa caminhos fora da cópia e do destino (testado com um manifesto adulterado: 0 escritos fora).
  5. O `k2-copia` fora da raiz criava uma cópia vazia. Agora recusa correr.
  6. Imagens procuradas por `loc`: a falha é segura (recusa a aprovação) e não foi alterada.
- Depois das correções: Node 183/183 e tsc limpo.
- A segunda revisão independente, depois das correções, **não foi feita**.

## O que fica pendente (para decisão humana)

- **Aprovar no painel** as 2082 elegíveis, por lotes de tipo e risco (sugestão: começar pelas K.1 validadas e pelas K.2 de risco baixo).
- **Rever uma a uma** as 98 de risco alto, as 12 adiadas (incluindo as 11 de imagens já reparadas e a FQ) e as 10 K.1 não validadas.
- Pendentes sem proposta:
  - 219 critérios não publicados;
  - ≈1000 casos de critérios entre OCR ilegível, PDFs errados ou truncados e perguntas-mãe (detalhe em cada `k2/criterios/*/resultado.json`);
  - 6 + 42 cotações;
  - Matemática 2003 Grupo II, que é o melhor candidato para continuar.
- Não feito:
  - simulação de classificações com tentativas reais;
  - validação com sessão iniciada na app Bom Aluno;
  - segunda revisão independente.
