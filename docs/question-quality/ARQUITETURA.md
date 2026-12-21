# Motor de qualidade das perguntas: arquitetura

Fase K. Tudo corre localmente, sem IA e sem APIs externas. O motor só lê os dados das provas; o que escreve fica separado em `data/question-quality/` (ou na pasta indicada por `QQ_DATA_DIR`).

## Fluxo

```
data/output/<job>.json (+ .criteria.json, uploads/<job>.pdf, assets)
  -> loadSiteData({ corrections: false })      modelo do site, sem correções
  -> engine.runAudit()                          regras por pergunta, por prova e duplicados
       -> rules.ts      ocorrências (confirmado ou suspeita, gravidade)
       -> recovery.ts   análise de recuperação determinística
       -> proof.ts      prova da correção numa cópia, com o renderItem do treino
       -> duplicates.ts famílias de duplicados (hash + MinHash/LSH)
       -> policy.ts     decisão de elegibilidade (simulação)
  -> data/question-quality/runs/<runId>/        resultado da execução
  -> corrections.json                           propostas (por aprovar)
  -> painel /qualidade                          revisão humana
  -> correções aprovadas -> loadSiteData() -> exportação
```

## Módulos (`src/lib/questionQuality/`)

| Ficheiro | Papel |
|---|---|
| `core.ts` | Tipos, estados, gravidades, categorias, `AUDITOR_VERSION`. |
| `rules.ts` | 35 regras com id, versão, gravidade, tipo (confirmado ou suspeita) e se exigem revisão humana. `RULES` e `RULE_BY_ID` (um `Map`). |
| `recovery.ts` | `analyzeRecovery` lê chaves da resposta extraída e do critério e decide a forma (escolha simples, escolha por espaço, correspondência, ordenação, completar, colunas misturadas). `applyCorrection` aplica uma correção numa cópia e recusa (`CorrectionMismatch`) se ela não encaixar. |
| `proof.ts` | `provenRecovery`: aplica a correção numa cópia e corre o `renderItem` do treino. Se a pergunta continuar sem correção automática, desce para revisão humana sem proposta. |
| `duplicates.ts` | Hash exato, hash das opções reordenadas e MinHash (64 hashes, 16 bandas) com Jaccard de pelo menos 0,8 sobre shingles de 3 palavras. Ignora baldes com mais de 200 membros e textos com menos de 10 palavras. Nada é apagado. |
| `corrections.ts` | Ciclo de vida das propostas e aplicação das aprovadas. Cada proposta guarda o `baseHash` do conteúdo em que foi feita. |
| `reviews.ts` | Revisões humanas por pergunta e por revisão do conteúdo; pedidos de reprocessamento só preparados. |
| `policy.ts` | Política de elegibilidade, simulação e exclusões ativas (só com `modo: "ativo"`). |
| `engine.ts` | Execução, âmbitos, cache incremental, progresso, retoma e medição. |
| `panel.ts` | Leitura das execuções, filtros, detalhe, ações, ações em massa e exportação para o painel. |
| `store.ts` | Pasta de dados, leitura e escrita atómica de JSON (ficheiro temporário e `rename`). |

## Integração com o resto

- `siteExport/model.ts`: `loadSiteData({ corrections })` aplica as correções aprovadas cujo `baseHash` ainda bate com o conteúdo. Com `corrections: false` dá o modelo original, que é o que o auditor lê.
- `siteExport/interact.ts`: quando uma pergunta traz `quality.pairs` (correspondência aprovada), o treino usa esses pares.
- `bomAluno/catalog.ts` e `export.ts`: nova exclusão `"qualidade"`, só quando a política está ativa e a revisão da pergunta é a mesma em que a decisão foi tomada.
- `app/api/exams/export-site/route.ts` e `scripts/bom-aluno/build-local.mjs`: passam `activeExclusions()`, que é `null` em simulação.
- `components/AppShell.tsx`: ligação «Qualidade» no menu do ExamCrew.

## Painel

- Página `src/app/qualidade/` e rotas `src/app/api/qualidade/{resumo,lista,detalhe,acao,massa,exportar,politica,pdf}`, todas `runtime = "nodejs"` e `dynamic = "force-dynamic"`.
- Os POST exigem a mesma origem (`sameOrigin`), validam a entrada e limitam o tamanho (50 ações por pedido, 2000 em massa).
- As ações em massa têm pré-visualização com um código sha1 da seleção; aplicar exige esse código, e um código errado dá 400.
- Ativar a política exige escrever «ATIVAR».

## Dados escritos

Em `data/question-quality/` (ignorado pelo git):

| Ficheiro | Conteúdo |
|---|---|
| `runs/<runId>/findings.ndjson` | Uma ocorrência por linha, com todos os campos. |
| `runs/<runId>/questions.ndjson` | Resumo das perguntas com ocorrências. |
| `runs/<runId>/families.json` | Famílias de duplicados. |
| `runs/<runId>/summary.json`, `progress.json` | Resumo, desempenho, progresso para retoma. |
| `latest.json`, `history.json` | Última execução completa e histórico. |
| `cache/` | Resultado por prova, com a assinatura dos dados e a versão de cada regra. |
| `corrections.json` | Propostas, aprovações, rejeições, histórico. |
| `reviews.json`, `reprocessamento.json` | Revisões humanas e pedidos de reprocessamento preparados. |
| `politica.json`, `decisoes.json` | Política e decisões com a revisão de cada pergunta. |

O motor nunca escreve em `data/output/`, `data/jobs.json`, `data/queue.json`, `data/site-export-manifest*.json` nem em `data/bom-aluno/`.
