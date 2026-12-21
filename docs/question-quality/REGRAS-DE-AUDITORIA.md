# Regras de auditoria

Fonte: `src/lib/questionQuality/rules.ts`, versão do auditor 1.0.0. Cada regra tem uma versão própria: mudar a versão invalida na cache só os resultados dessa regra.

- Tipo «confirmado»: o problema verifica-se nos dados (por exemplo, uma imagem com 90 bytes). Tipo «suspeita»: um indício que precisa de olhos humanos.
- A gravidade de uma ocorrência pode ser mais baixa do que a da regra (por exemplo, caracteres de controlo invisíveis passam a LOW).
- Não há percentagens de confiança: a precisão medida está em `RESULTADOS.md`.

## Estado de cada pergunta

Pela ordem de avaliação, contando só as ocorrências que não são curriculares, de duplicados nem INFO, e sem os falsos positivos já revistos:

| Estado | Quando |
|---|---|
| `VALIDATED` | Uma pessoa validou esta revisão do conteúdo. |
| `BLOCKED` | Alguma ocorrência CRITICAL. |
| `RECOVERABLE` | A recuperação determinística deu uma correção provada no treino. |
| `INSUFFICIENT_DATA` | Só há HIGH de critério em falta. |
| `NEEDS_REVIEW` | Outras ocorrências HIGH. |
| `SUSPECT` | Só ocorrências MEDIUM ou LOW. |
| `NO_ISSUES_DETECTED` | Nenhuma ocorrência que conte. Não quer dizer que a pergunta esteja certa. |

## Campos de cada ocorrência

`loc`, `itemId`, `jobId`, disciplina, código, ano, fase, tipo de prova, rótulo, tipo de pergunta, `rule`, `ruleVersion`, `category`, `severity`, `kind`, `title`, `evidence`, `explanation`, `proposal`, `needsHuman`, `auditedAt`, `auditorVersion`.

## Regras

| Regra | Versão | Gravidade | Tipo | Revisão humana | O que deteta |
|---|---|---|---|---|---|
| `enunciado.vazio` | 1 | CRITICAL | confirmado | sim | Enunciado vazio |
| `enunciado.truncado` | 4 | MEDIUM | suspeita | sim | Enunciado possivelmente truncado |
| `enunciado.caracteres` | 2 | MEDIUM | confirmado | não | Caracteres corrompidos ou de controlo |
| `enunciado.ocr` | 2 | LOW | suspeita | sim | Possível erro de OCR |
| `enunciado.cabecalho_rodape` | 1 | LOW | suspeita | não | Restos de cabeçalho ou rodapé |
| `enunciado.numeracao` | 3 | LOW | suspeita | sim | Numeração do enunciado diferente da pergunta |
| `enunciado.contexto_em_falta` | 4 | MEDIUM | suspeita | sim | Refere texto, figura ou documento que não está ligado |
| `enunciado.referencia_anterior` | 1 | INFO | suspeita | não | Depende de uma pergunta anterior |
| `opcoes.vazia` | 1 | HIGH | confirmado | sim | Opção sem texto nem imagem |
| `opcoes.letra_repetida` | 1 | HIGH | confirmado | sim | Identificadores de opção repetidos |
| `opcoes.texto_repetido` | 3 | MEDIUM | confirmado | sim | Alternativas de escolha simples com o mesmo texto |
| `opcoes.sequencia` | 1 | MEDIUM | suspeita | sim | Alternativas em falta ou fora de ordem |
| `opcoes.no_enunciado` | 1 | MEDIUM | suspeita | sim | Alternativas incorporadas no enunciado |
| `opcoes.escolha_como_escrita` | 7 | HIGH | suspeita | sim | Pergunta de escolha mostrada como resposta escrita (usa a recuperação) |
| `opcoes.escrita_como_escolha` | 1 | MEDIUM | suspeita | sim | Resposta escrita classificada como escolha |
| `criterios.em_falta` | 1 | HIGH | confirmado | sim | Sem chave nem critério |
| `criterios.chave_fora_das_opcoes` | 1 | CRITICAL | confirmado | sim | A resposta correta não existe nas opções |
| `criterios.chave_contraditoria` | 2 | HIGH | suspeita | sim | Resposta extraída e critério com letras diferentes |
| `criterios.cotacao` | 1 | MEDIUM | suspeita | sim | Cotação da pergunta e do critério diferentes |
| `criterios.outra_versao` | 1 | LOW | suspeita | sim | O critério ainda menciona a outra versão |
| `criterios.demonstracao_automatica` | 1 | HIGH | suspeita | sim | Pede justificação mas é corrigida automaticamente |
| `criterios.sem_pergunta` | 1 | MEDIUM | suspeita | sim | Itens do critério sem pergunta (ao nível da prova) |
| `imagens.ficheiro_em_falta` | 2 | CRITICAL | confirmado | sim | Imagem referida que não existe |
| `imagens.corrompida` | 2 | HIGH | confirmado | sim | Imagem vazia ou corrompida |
| `imagens.possivelmente_cortada` | 2 | LOW | suspeita | sim | Imagem muito pequena ou desproporcionada |
| `imagens.figura_referida_sem_figura` | 1 | MEDIUM | suspeita | sim | Menciona uma figura numerada sem figura |
| `imagens.tabela_irregular` | 1 | MEDIUM | confirmado | sim | Tabela com número de colunas irregular |
| `matematica.delimitadores` | 1 | MEDIUM | confirmado | sim | `$` ou `\(` sem par |
| `matematica.chavetas` | 1 | MEDIUM | confirmado | sim | Chavetas, `\left`/`\right` ou ambientes desequilibrados |
| `matematica.fracao_incompleta` | 1 | MEDIUM | confirmado | sim | `\frac` ou `\sqrt` incompletos |
| `matematica.latex_em_bruto` | 1 | LOW | confirmado | não | Fórmula fora de delimitadores |
| `matematica.formula_larga` | 1 | INFO | suspeita | não | Fórmula longa para a largura do telemóvel |
| `curricular.sem_tema` | 1 | INFO | confirmado | não | Sem tema associado |
| `curricular.tema_desconhecido` | 1 | LOW | confirmado | sim | Tema fora da taxonomia |
| `curricular.ano_incompativel` | 1 | INFO | suspeita | não | Tema de um ano posterior ao da prova |
| `curricular.muitos_temas` | 1 | INFO | suspeita | não | Associada a muitos temas |
| `duplicados.identica`, `duplicados.opcoes_reordenadas`, `duplicados.quase_igual` | 1 | LOW/INFO | confirmado/suspeita | não | Famílias de duplicados (`duplicates.ts`) |

## Afinações feitas a partir da amostra revista (21-12)

- `criterios.chave_contraditoria` 2: numa chave de vários itens («3.1. (B); 3.2. (B); 3.5. (C)») usa só a letra do item da pergunta. Antes, três das cinco ocorrências eram falsas.
- `enunciado.contexto_em_falta` 2 a 4: exige uma referência explícita a material da prova («o texto seguinte», «Figura 2», «Quadro A», «Leia o poema», «el texto que acaba de escuchar»), ignora o texto que o próprio aluno escreve e não conta quando o material vem a seguir no enunciado. Passou de 1753 para 16 ocorrências.
- `enunciado.truncado` 3 e 4: ignora exercícios de transformar ou continuar frases, letras soltas e listas de formas numeradas.
- `enunciado.ocr` 2: ignora compostos suspensos («kinder- und») e prefixos citados («ri- come»).
- `enunciado.numeracao` 3: ignora enunciados que são listas numeradas.
- `opcoes.texto_repetido` 3: só alternativas de escolha simples (A a J). Em correspondências e textos a completar, repetir uma opção é normal.
- `opcoes.escolha_como_escrita` 5 a 7: lê chaves com parêntese de fecho e ponto final, aceita correções que ficam excluídas por outro motivo (registado na evidência) e recusa correspondências em que só se perguntaria pelos elementos usados, o que revelaria os distratores.
