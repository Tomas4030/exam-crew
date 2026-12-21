# Fase K.3: consolidação final e preparação da aprovação

Branch `feature/question-quality-engine`, base `6fc40e7`. O trabalho não tem commit. Nenhuma proposta foi aprovada nos dados reais. Todos os ensaios correram em cópias isoladas.

## Recomendação

| Lote | Correções | O que é | Recomendação |
|---|---|---|---|
| **A** | 752 | Propostas K.1 validadas contra os PDFs e sem edição posterior | **Aprovar já** |
| **B** | 335 | Propostas K.2 de risco baixo (cotações e critérios com fonte e página) | **Aprovar já** |
| **C** | 979 | Propostas K.2 de risco médio, K.1 corrigidas pela coordenação e combinadas | Aprovar a seguir, depois de ver uma amostra por disciplina. Pode ser em sublotes (filtro «Lote de aprovação» = C mais disciplina) |
| **D** | 152 | Só por decisão individual | Ficam pendentes |

**A + B dão 1087 correções.** É o primeiro lote que referiste («1091»). A diferença de 4 explica-se assim:
- 1 K.1 foi editada depois de validada e passou do lote A para o C;
- 2 propostas K.2 subiram de risco baixo para médio, porque eram combinadas com risco subestimado (ponto 3);
- 1 proposta K.2 não está na última auditoria e passou para o lote D.

Os dois lotes passaram sem regressões no ensaio, na reversão completa e no ensaio com conta. **Não vejo razão para os reter.** Depois disso pode seguir a fase L.

**Como aprovar:**
1. Em `/qualidade` → aprovação em massa, escolhe «Lote de aprovação = A».
2. Pré-visualiza. Deve mostrar 752 e 0 recusadas.
3. Escreve `APROVAR 752`.
4. Repete com o B (335).
5. Reconstrói o site.

Se algo mudar entre a pré-visualização e a confirmação, o servidor recusa e pede uma nova pré-visualização.

## 1. Revisão independente (Opus, duas rondas)

- **1.ª ronda: REPROVADO.** Não encontrou nenhuma forma de aprovar em massa algo de risco alto. Apontou:
  - (ALTO) não havia filtro pelos lotes A–D, por isso aprovar «por disciplina» levava também o C;
  - (MÉDIO) a validação K.1 atual não era consultada nem fazia parte da impressão digital;
  - (MÉDIO) uma K.1 editada podia cair no lote A;
  - (BAIXO) a «assinatura» estava descrita como proteção contra adulteração, mas é uma soma de controlo;
  - (BAIXO) uma seleção de 1 pergunta não era revalidada dentro do trinco;
  - (BAIXO) uma correção rejeitada e reaberta voltava a ser aprovável em massa.

  Corrigi os seis.
- **2.ª ronda: APROVADO.** Confirmou os seis pontos com um ensaio de ponta a ponta numa cópia:
  - mudar o risco depois da pré-visualização invalida-a;
  - a impressão digital é verificada dentro do trinco, também com 1 pergunta;
  - 2 ids do lote D pela rota individual são recusados;
  - aprovar em massa 20 e reverter em massa essas 20 funciona;
  - uma correção revertida e depois reaberta é recusada.

  Deixou dois problemas BAIXOS, sem casos nos dados atuais, que corrigi:
  - uma K.1 ou do auditor editada sem validação ia para o C; agora exige validação K.1 atual, no gerador e no servidor;
  - uma K.2 editada ficava no B; agora vai para o C.

Proteção das propostas, idempotência do `k2-aplicar`, históricos (combinar e editar guardam o payload anterior), `k2-copia restaurar` (pasta vazia, nada fora do destino) e `recomputePointsTotal`: verificados sem problemas.

## 2. Segurança das aprovações (servidor)

`src/lib/questionQuality/eligibility.ts` (novo) e `panel.ts`:
- **Lista de elegíveis (versão 2).** Fica em `data/question-quality/k2/elegiveis-final.json` e só se gera com `scripts/question-quality/k3-elegiveis.mjs`.
  - Cada entrada tem `{id, loc, baseHash, payloadHash, risco, lote}` e uma soma de controlo.
  - Uma lista antiga, ausente ou alterada à mão invalida a aprovação de todas.
- **`bulkApprovalProblem`.** Corre na pré-visualização e também dentro do trinco quando se aprova mais de uma pergunta, ou uma pela via em massa. Recusa:
  - estado diferente de proposta (adiada, obsoleta, rejeitada, revertida);
  - correção que já foi rejeitada ou revertida antes;
  - risco alto, atual ou na lista;
  - correção fora da lista;
  - id ou payload diferentes da lista («mudou desde a validação»);
  - pergunta alterada (baseHash);
  - validação K.1 ausente, desatualizada, sem resultado bom ou contestada, em tudo o que não é K.2.
- **Rota individual (`/api/qualidade/acao`) com vários ids:** aplica as mesmas regras. Com um só id continua a decisão individual.
- **Pré-visualização.**
  - Guarda a impressão digital de cada correção: loc, id, versão, baseHash, payload, estado, risco, data e validação K.1.
  - O código de confirmação cobre as impressões digitais.
  - `bulkApply` recalcula-as e o `act` volta a compará-las dentro do trinco. Se alguma mudou, nada é gravado.
  - Continua a exigir o texto `APROVAR N` e recusa N = 0 ou N > 2000.
- **Painel.** Há um filtro novo, «Lote de aprovação» (A, B, C, D). A pré-visualização mostra a contagem por lote e quantas ficam de fora, com o motivo.

## 3. Risco das propostas combinadas

- `k2-aplicar.mjs` passa a usar `maxRisk(risco anterior, risco novo)`. Um risco desconhecido conta como alto, e uma correção de partida sem risco (auditor, K.1, adiada) conta como médio.
- **Verificação retroativa** (`scripts/question-quality/k3-risco.mjs`): das 16 combinadas, 8 tinham o risco abaixo do devido, todas baixo→médio. São 2 propostas e 6 adiadas: as 5 do Mandarim 2020 (`vmpnl6` q26–30) e `pndg8d#q9_1`.
  - O risco foi corrigido com uma entrada de histórico (`k3-risco`/`risco`) e ficou um `.bak`.
  - Uma nova verificação deu 0 erradas.
- A lista de elegíveis foi gerada de novo depois disto.

## 4. Reconciliação

- **2218 correções** = 2190 propostas + 16 obsoletas + 12 adiadas.
- **Lista antiga da K.2 (2082):** 753 K.1 validadas + 4 K.1 corrigidas pela coordenação + 1325 K.2 que não são de risco alto (338 baixo, 987 médio).
  - Não contava 136 correções: 98 de risco alto, 12 adiadas, 10 K.1 não validadas ou contestadas e as 16 obsoletas. As 16 obsoletas faltavam na contagem «120» da K.2.
- **Lista final da K.3 (2066):**

  | Lote | Contas | Total |
  |---|---|---|
  | A | 753 − 1 K.1 editada depois de validada | 752 |
  | B | 338 − 2 risco subido − 1 fora da auditoria | 335 |
  | C | 987 + 2 + 4 + 1 − 3 combinadas sobre proposta não validada − 10 fora da auditoria − 2 para rever | 979 |
  | **Total** | | **2066** |

- **Lote D (152):**

  | Motivo | Casos |
  |---|---|
  | Risco alto | 98 |
  | Obsoletas | 16 |
  | Adiadas | 12 |
  | K.1 não validadas ou contestadas | 10 |
  | Fora da última auditoria (alíneas `_b` e `q4_2_1`, que o painel não mostra) | 11 |
  | Combinadas sobre propostas do auditor nunca validadas | 3 |
  | Filosofia 2007 2.ª fase, GRUPO IV item 1, variantes A/B (no ensaio o critério trocou de item) | 2 |

- **Por tipo:** criterion 1071, choice 519, points 173, pairs 166, content+pairs 59, parts 39, order 29, fix 4, e 6 combinações raras. Há 59 disciplinas. A distribuição completa está em `porTipo`, `porLoteETipo` e `porDisciplina` da lista.
- **1963 vs 1973 perguntas sem critério:**
  - A K.1 conta os achados `criterios.em_falta` da auditoria. O build conta, na 1.ª versão de cada prova, as perguntas sem resposta e sem critério (`manifest.ts`).
  - Comparei os dois conjuntos: as 1963 estão todas nas 1973. As 10 a mais são todas perguntas-mãe com alíneas e sem critério próprio, que a auditoria não marca porque o critério está nas alíneas:
    - 5 da FQ A 2006 2.ª fase (`fmsqy9`);
    - 4 da Biologia 1997 2.ª fase (`0zlkcl`);
    - 1 da Biologia 1998 (`3t1yal`).
  - Não há correções em falta.

## 5. Ensaio com conta sintética

49/49 verificações de UI OK, num site construído com as elegíveis aprovadas numa cópia e servido em SQLite. O script é `src/site-export/bomaluno/ui-tests/k3-conta.mjs`.

| Ponto | Resultado |
|---|---|
| Conta | Criada pelo registo do harness, domínio de teste, e iniciada |
| Exames | 5 provas feitas: Português 2023 ee e 2022 ee, FQ A 2024 1.ª fase, Alemão 1997 e 2000 |
| Correção automática | Escolha, associação e ordenação |
| Autoavaliação | OK |
| Histórico, plano diário e progresso | OK |
| Retificação | `regrade` com 51 posições verificadas e 2 alteradas (uma errada→certa com aviso, uma certa→errada); repetido dá 0, logo é idempotente; nenhuma retificação indevida |
| Perguntas recuperadas | Alemão 2000 A passou a associação e Alemão 1997 A a ordenação, com correção automática; as tentativas antigas mantêm a autoavaliação |
| Imagens | Carregam |
| Cotações alteradas | FQ A 2024 (12→10, 10→12): as tentativas antigas mantêm a cotação congelada, as novas usam a nova |
| Continuidade | Depois da mudança as 5 tentativas antigas estão iguais |
| Catálogo | 0 páginas removidas, 26 imagens novas |

- **MariaDB:** não havia servidor. Levantei uma instância 10.4 isolada (base `k3_teste_1`) e corri a suite PHP: 187 passaram, 0 falharam, 8 não se aplicam a MySQL. Depois apaguei a base e parei a instância.
- **Não verificado:**
  - o site completo em MariaDB (a UI só correu em SQLite);
  - simulação oficial 2027;
  - perguntas anuladas;
  - os 24 cenários antigos do `run.mjs` (não repetidos).

## 6. Ensaio dos lotes (cópias isoladas, código real do painel)

O ensaio correu com a lista intermédia (A 753, B 336, C 990). A lista final é um subconjunto, com 1 K.1 a passar do A para o C e 13 a passar para o D.

| | A | B | C |
|---|---|---|---|
| Aprovadas / recusadas | 753 / 0 | 335 / 0 | 980 / 0 |
| Perguntas recuperadas | 0 | 223 | 804 |
| Novas correções automáticas | 730 | 98 | 77 |
| Cotações alteradas (itens / provas) | 0 / 0 | 69 / 18 | 40 / 10 |
| Sem critério (1973 →) | 1973 | 1728 | 1147 |
| Regressões | 0 | 0 | 1 (agora no D) |
| Reversão completa | OK | OK | OK |
| Catálogo após reversão igual ao inicial | sim | sim | sim |

- **Estatísticas:**
  - A: autoavaliação de 25307 para 24577, e escolha, associação e ordenação +730;
  - B: excluídas de 4215 para 3992;
  - C: excluídas para 3411.
- Não houve ids perdidos, âncoras mudadas, páginas retiradas nem erros da auditoria do build.
- **Caminho em massa:**
  - a pré-visualização recusa todo o lote D com o motivo;
  - mudar uma correção depois da pré-visualização faz recusar sem gravar (ficheiro igual byte a byte);
  - mais de 2000 é recusado, por isso se aprova por lote.
- **Restauro da cópia `depois-k2`:** 1939/1939 ficheiros, 0 erros. Difere do estado atual só nas 8 correções de risco e na lista de elegíveis.

## 7. Cópias de segurança

- **Nova cópia:** `C:\Users\miguell\Downloads\motor_ai_exames\backups-qualidade\2026-12-21-19-04-16-depois-k3-final`.
  - 1940 ficheiros, 442,9 MB.
  - `verificar`: 0 erros.
  - Restauro em pasta isolada: 1940/1940 com o hash certo; `corrections.json` e a lista de elegíveis iguais aos atuais.
- **Cópias anteriores, intactas:** `…-antes-k2`, `…-output-completo-antes-k2`, `…-depois-k2` e `…-depois-k3` (esta é intermédia, de antes da última geração da lista).
- **Copiar para um disco externo** (exemplo com a letra `E:`; nada sai do computador):
  ```powershell
  robocopy "C:\Users\miguell\Downloads\motor_ai_exames\backups-qualidade" "E:\backups-qualidade" /E /COPY:DAT /R:1 /W:1
  ```
  ```powershell
  cd C:\Users\miguell\Downloads\motor_ai_exames\exam-crew; node scripts/question-quality/k2-copia.mjs verificar "E:\backups-qualidade\2026-12-21-19-04-16-depois-k3-final"
  ```
  O `robocopy` sem `/MIR` nunca apaga nada no destino. A verificação recalcula o sha256 de cada ficheiro contra o `manifesto.json`.
- **Restaurar** (só para uma pasta vazia): `node scripts/question-quality/k2-copia.mjs restaurar <cópia> <pasta-vazia>`.

## Verificação

| Verificação | Resultado |
|---|---|
| `EX_PHP=C:/xampp/php/php.exe node --import ./scripts/bom-aluno/register.mjs --test src/lib/*/*.test.mjs` | 184/184 |
| `npx tsc --noEmit -p .` | sem erros |
| `php src/site-export/bomaluno/tests/run.php` | 195/195 |
| Painel (dados reais, só leitura) | pré-visualização dos lotes A 752 / B 335 / C 979, 0 recusadas; D 0 aprováveis, 125 recusadas |

## Ficheiros (sem commit)

- **Novos:**
  - `src/lib/questionQuality/eligibility.ts`;
  - `scripts/question-quality/k3-risco.mjs` e `k3-elegiveis.mjs`;
  - `src/site-export/bomaluno/ui-tests/k3-conta.mjs`;
  - este relatório.
- **Alterados:**
  - `src/lib/questionQuality/panel.ts`;
  - `src/app/api/qualidade/_shared.ts` e `massa/route.ts`;
  - `src/app/qualidade/QualidadeClient.tsx`;
  - `scripts/question-quality/k2-aplicar.mjs`;
  - `src/lib/questionQuality/quality.test.mjs`.
- **Dados locais** (em `.gitignore`):
  - `data/question-quality/corrections.json` (8 riscos corrigidos com histórico);
  - `data/question-quality/k2/elegiveis-final.json` (versão 2).
