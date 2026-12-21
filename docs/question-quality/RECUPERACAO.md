# Recuperação determinística

`src/lib/questionQuality/recovery.ts` e `proof.ts`. Sem IA: só se lê a chave que já está nos dados (resposta extraída e texto do critério) e se reorganizam as opções que já existem. Nunca se cria uma opção, uma chave ou um critério.

## Veredictos

| Veredicto | Categoria (K1) |
|---|---|
| `correta` | Correta no estado atual |
| `recuperavel` | Recuperável deterministicamente |
| `revisao_humana` | Necessita de revisão humana |
| `nova_extracao` | Necessita de nova extração |
| `informacao_insuficiente` | Informação insuficiente |
| `falso_positivo` | Falso positivo |

## Formas reconhecidas, pela ordem em que são tentadas

1. Escolha por espaço: rótulos compostos «I-A», «II C». A chave tem de dar um valor a cada espaço e esse valor tem de existir nas opções desse espaço.
2. Opções de várias alíneas juntas com as colunas («I – e; II – a; III – c»).
3. Resposta escrita legítima: critério com tópicos, níveis de desempenho, composição e sem pares. Dá falso positivo e nunca vira escolha.
4. Ordenação: «Numera as frases de 1 a 5», chave «4; 5; 1; 2; 3».
5. Completar com palavras de um quadro: «Chave: a) recorda; b) muda».
6. Correspondência: pares na resposta e no critério.
7. Escolha simples: alternativas com rótulo e chave de um só rótulo numa pergunta marcada como resposta escrita.

## Quando não se recupera

- A chave da resposta e a do critério não coincidem: revisão humana.
- Uma letra ligada a mais do que um elemento sem leitura única: revisão humana.
- Valores de tipos misturados, ou espaços e valores com o mesmo tipo de rótulo: revisão humana.
- Valores da chave que não estão nas opções extraídas: nova extração (se faltam opções) ou revisão humana.
- Elementos a associar sem texto nem imagem: nova extração.
- Elementos do lado das perguntas que ficam fora da chave (distratores): revisão humana, porque perguntar só pelos usados revelaria a resposta.
- Sem chave utilizável: revisão humana ou informação insuficiente.

## Prova no treino

`provenRecovery` aplica a correção numa cópia (`applyCorrection`) e corre o `renderItem` do Bom Aluno. Se a pergunta continuar em autoavaliação, desce para revisão humana sem proposta. Se passar a ter correção automática, a evidência regista a forma final («no treino, depois da correção: choice») e, quando continua excluída por outro motivo (contexto, figura), também isso.

## Propostas e aprovação

- Cada proposta guarda `loc`, `itemId`, a revisão do conteúdo, o `baseHash` do conteúdo em que foi feita, o `payload` e o histórico. O id é o hash de loc, baseHash e payload.
- Estados: proposta, adiada, aprovada, rejeitada, revertida, obsoleta.
- Transições: aprovar e rejeitar a partir de proposta ou adiada; adiar a partir de proposta; reverter uma aprovada ou obsoleta; reabrir uma rejeitada ou revertida. Todas exigem responsável e ficam no histórico.
- Aprovar verifica que o `baseHash` bate com o conteúdo atual e volta a aplicar a correção numa cópia. Editar valida a correção editada da mesma forma.
- Se a pergunta mudar depois de aprovada, a correção passa a obsoleta e deixa de se aplicar na exportação.
- Uma auditoria completa retira para obsoleta as propostas que deixou de fazer, sem tocar nas já decididas.
- Nenhuma correção é aprovada automaticamente. Na exportação só entram as aprovadas cujo `baseHash` ainda bate.

## As 107 perguntas iniciais

Relatório individual em `AS-107-PERGUNTAS.md` e `.csv` (gerado por `scripts/question-quality/relatorio-107.mjs`).
