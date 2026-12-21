# Resultados

Execução de referência: `20261221-132038` (auditoria completa, auditor 1.0.0, 21-12-2026). Repetida a frio numa pasta temporária, sem cache, com resultados iguais.

Os números de perguntas são perguntas únicas. As ocorrências contam-se à parte: uma pergunta pode ter várias.

## Totais

| | |
|---|---:|
| Provas analisadas | 2773 (1247 com algum problema que conta) |
| Perguntas analisadas | 43 457 |
| Ocorrências | 9434 |
| Perguntas com pelo menos um erro confirmado | 2313 |
| Perguntas só com suspeitas | 2710 |

## Estado das perguntas

| Estado | Perguntas |
|---|---:|
| BLOCKED | 0 |
| NEEDS_REVIEW | 177 |
| RECOVERABLE | 777 |
| SUSPECT | 2106 |
| INSUFFICIENT_DATA | 1963 |
| NO_ISSUES_DETECTED | 38 434 |
| VALIDATED | 0 |

NO_ISSUES_DETECTED quer dizer que nenhuma regra disparou, não que a pergunta esteja certa. Nenhuma pergunta foi validada por uma pessoa.

## Recuperação (2641 candidatas)

| Veredicto | Perguntas |
|---|---:|
| Recuperável deterministicamente | 777 |
| Necessita de revisão humana | 1508 (1362 assinaladas por uma regra; ver abaixo) |
| Necessita de nova extração | 155 |
| Informação insuficiente | 103 |
| Falso positivo | 98 (11 com outras ocorrências) |
| Correta no estado atual | 0 |

As 777 recuperáveis estão em `corrections.json` como propostas: 532 de escolha simples, 161 de correspondência, 40 de escolha por espaço, 29 de ordenação, 10 de completar e 5 de colunas misturadas. Nenhuma foi aprovada.

Estes totais contam todas as perguntas candidatas: as de autoavaliação com pelo menos duas opções com rótulo. 233 delas não têm nenhuma ocorrência. São 146 de «revisão humana» em que não se encontrou chave, mas que a regra `opcoes.escolha_como_escrita` considera respostas escritas legítimas (tipo de resposta escrita, sem pares nem chave), e 87 falsos positivos. Ficam em NO_ISSUES_DETECTED e não aparecem no painel. Contando só as assinaladas, a revisão humana dá **1362**.

## Cruzamentos

Todos os números são perguntas únicas da auditoria `20261221-135315-7838xv`.

### Erros confirmados por tipo e gravidade (2313 perguntas)

| Regra | Gravidade | Perguntas | No treino hoje | Já fora do treino |
|---|---|---:|---:|---:|
| `criterios.em_falta` | HIGH | 1963 | 0 | 1963 |
| `enunciado.caracteres` | LOW | 322 | 280 | 42 |
| `enunciado.caracteres` | MEDIUM | 2 | 2 | 0 |
| `opcoes.letra_repetida` | HIGH | 21 | 21 (autoavaliação) | 0 |
| `imagens.corrompida` | HIGH | 3 | 3 (correção automática) | 0 |
| `opcoes.vazia` | HIGH | 2 | 2 (correção automática) | 0 |
| `matematica.chavetas` | MEDIUM | 2 | 2 | 0 |
| `matematica.delimitadores` | MEDIUM | 2 | 2 | 0 |

Pela pior gravidade confirmada: 1989 HIGH, 6 MEDIUM e 318 LOW. Há 4 perguntas com dois tipos de erro confirmados; as outras 2309 têm um só.

### Porque só 3 sairiam do treino

- **Critério em falta (1963).** São 85% dos confirmados e já estão fora do treino: o catálogo do Bom Aluno exclui hoje qualquer pergunta sem chave nem critério. A política não tem nada a tirar.
- **Caracteres de controlo (324).** Quase todos são um U+0007 invisível no texto do critério. Não mudam a pergunta nem a resposta, por isso ficam disponíveis e só se registam.
- **Letras de opção repetidas (21).** São autoavaliação: o aluno vê as opções, mas é ele que se corrige com o critério, e a pergunta não dá uma resposta errada. Ficam registadas.
- **Imagem corrompida (3).** Estão em correção automática e o aluno não consegue ver a imagem. São as únicas que a política por omissão manda excluir (`excluir`: enunciado vazio, ficheiro em falta, imagem corrompida, chave fora das opções).
- **Opção vazia (2).** Estão em correção automática e a política por omissão não as exclui. Proponho juntar `opcoes.vazia` à lista `excluir`. Não alterei a política, porque essa decisão é tua.
- **Fórmulas com chavetas ou `# Resultados

Execução de referência: `20261221-132038` (auditoria completa, auditor 1.0.0, 21-12-2026). Repetida a frio numa pasta temporária, sem cache, com resultados iguais.

Os números de perguntas são perguntas únicas. As ocorrências contam-se à parte: uma pergunta pode ter várias.

## Totais

| | |
|---|---:|
| Provas analisadas | 2773 (1247 com algum problema que conta) |
| Perguntas analisadas | 43 457 |
| Ocorrências | 9434 |
| Perguntas com pelo menos um erro confirmado | 2313 |
| Perguntas só com suspeitas | 2710 |

## Estado das perguntas

| Estado | Perguntas |
|---|---:|
| BLOCKED | 0 |
| NEEDS_REVIEW | 177 |
| RECOVERABLE | 777 |
| SUSPECT | 2106 |
| INSUFFICIENT_DATA | 1963 |
| NO_ISSUES_DETECTED | 38 434 |
| VALIDATED | 0 |

NO_ISSUES_DETECTED quer dizer que nenhuma regra disparou, não que a pergunta esteja certa. Nenhuma pergunta foi validada por uma pessoa.

## Recuperação (2641 candidatas)

| Veredicto | Perguntas |
|---|---:|
| Recuperável deterministicamente | 777 |
| Necessita de revisão humana | 1508 (1362 assinaladas por uma regra; ver abaixo) |
| Necessita de nova extração | 155 |
| Informação insuficiente | 103 |
| Falso positivo | 98 (11 com outras ocorrências) |
| Correta no estado atual | 0 |

As 777 recuperáveis estão em `corrections.json` como propostas: 532 de escolha simples, 161 de correspondência, 40 de escolha por espaço, 29 de ordenação, 10 de completar e 5 de colunas misturadas. Nenhuma foi aprovada.
 sem par (4).** Afetam a apresentação e ficam registadas.

Ou seja, a política só retira do treino o que impede responder. O que já está fora conta em «já excluídas» (4215 perguntas, por todos os motivos do catálogo).

### Recuperação contra as outras categorias

Cada pergunta candidata tem um único veredicto, por isso recuperáveis, revisão humana e nova extração não se sobrepõem entre si. Sobrepõem-se a outras categorias:

| Veredicto | Perguntas | Também com erro confirmado | Também noutras regras | Também numa família de duplicados |
|---|---:|---:|---:|---:|
| Recuperável | 777 | 8 | 18 | 18 |
| Revisão humana (assinaladas) | 1362 | 22 | 55 | 208 |
| Nova extração | 155 | 1 | 2 | 3 |
| Informação insuficiente | 103 | 103 (critério em falta) | 103 | 15 |
| Falso positivo (assinaladas) | 11 | 0 | 5 | 5 |

As 8 recuperáveis com erro confirmado têm um problema que a correção não resolve, como caracteres de controlo. Antes de aprovar, convém vê-las à parte.

### Perguntas que podem dar ao aluno uma resposta ou classificação errada

Contam-se só as perguntas que estão no treino hoje (não excluídas) e que têm uma regra que mexe na chave, nas opções, na imagem ou na cotação.

| Risco | Correção automática | Autoavaliação |
|---|---:|---:|
| Chave da resposta e do critério com letras diferentes (`chave_contraditoria`; as 2 confirmadas na amostra) | 2 | |
| Opção sem texto (`opcoes.vazia`) | 2 | |
| Imagem corrompida | 3 | |
| Cotação diferente entre a pergunta e o critério (`criterios.cotacao`, por confirmar no PDF) | 103 | 299 |
| Letras de opção repetidas | | 21 |
| Enunciado possivelmente cortado | | 1 |
| **Perguntas únicas** | **110** | **321** |

- Risco alto de corrigir mal: **7 perguntas**, todas em correção automática.
- Pontuação talvez errada: até **402 perguntas**, por causa da cotação, mas a regra não foi verificada.
- As 777 recuperáveis não dão uma resposta errada: hoje são autoavaliação e só ficam menos úteis.
- Este número é um limite inferior. Uma pergunta em NO_ISSUES_DETECTED pode ter um erro que nenhuma regra apanha.

### Erros confirmados por disciplina (perguntas únicas)

| Disciplina | Com erro confirmado |
|---|---:|
| Inglês | 456 |
| Filosofia | 429 |
| Português | 335 |
| Alemão | 162 |
| Matemática | 135 |
| Geologia | 108 |
| Francês | 90 |
| Português Língua Não Materna (B1) | 77 |
| Psicologia | 54 |
| Biologia | 54 |
| Espanhol | 49 |
| Física e Química A | 47 |
| Aplicações Informáticas B | 44 |
| Português Língua Segunda | 36 |
| Sociologia | 26 |
| Ciências do Ambiente | 22 |
| Estrutura, Organização e Tratamento de Dados | 22 |
| Latim A | 21 |
| Português Língua Não Materna (A2) | 17 |
| Matemática B | 14 |
| Outras (24 disciplinas) | 115 |

Quase todos são critérios em falta. A tabela de todas as perguntas afetadas, incluindo as suspeitas, está acima, em «Por disciplina».

## As 107 perguntas iniciais

64 recuperáveis, 30 de revisão humana, 3 de nova extração, 10 falsos positivos. Das 29 de escolha por espaço, 28 são recuperáveis e 1 fica para revisão humana (História 2022, 2.1: a chave não corresponde às alternativas de todos os espaços). Pormenor em `AS-107-PERGUNTAS.md`.

## Por tipo de erro

| Regra | Gravidade | Tipo | Ocorrências | Perguntas |
|---|---|---|---:|---:|
| `opcoes.escolha_como_escrita` | HIGH/MEDIUM | suspeita | 2379 | 2379 |
| `criterios.em_falta` | HIGH | confirmado | 1963 | 1963 |
| `duplicados.identica` | LOW | confirmado | 1851 | 1851 |
| `duplicados.quase_igual` | INFO | suspeita | 1587 | 1587 |
| `curricular.sem_tema` | INFO | confirmado | 629 | 629 |
| `criterios.cotacao` | MEDIUM | suspeita | 425 | 425 |
| `enunciado.caracteres` | LOW | confirmado | 325 | 324 |
| `enunciado.referencia_anterior` | INFO | suspeita | 81 | 81 |
| `criterios.sem_pergunta` | MEDIUM | suspeita | 51 | 51 (provas) |
| `imagens.possivelmente_cortada` | LOW | suspeita | 49 | 49 |
| `duplicados.opcoes_reordenadas` | INFO | confirmado | 24 | 24 |
| `opcoes.letra_repetida` | HIGH | confirmado | 21 | 21 |
| `enunciado.contexto_em_falta` | MEDIUM | suspeita | 16 | 16 |
| `opcoes.escrita_como_escolha` | MEDIUM | suspeita | 10 | 10 |
| `matematica.formula_larga` | INFO | suspeita | 7 | 7 |
| `imagens.corrompida` | HIGH | confirmado | 3 | 3 |
| `matematica.chavetas` | MEDIUM | confirmado | 3 | 2 |
| `matematica.delimitadores` | MEDIUM | confirmado | 3 | 2 |
| `criterios.chave_contraditoria` | HIGH | suspeita | 2 | 2 |
| `opcoes.vazia` | HIGH | confirmado | 2 | 2 |
| `enunciado.cabecalho_rodape` | LOW | suspeita | 1 | 1 |
| `enunciado.truncado` | MEDIUM | suspeita | 1 | 1 |
| `enunciado.ocr` | LOW | suspeita | 1 | 1 |

As outras regras não dispararam nesta execução.

## Por disciplina (as 25 com mais perguntas afetadas; sem duplicados, curricular e INFO)

| Disciplina | Perguntas afetadas | Com erro confirmado | Ocorrências |
|---|---:|---:|---:|
| Inglês | 763 | 456 | 797 |
| Português | 506 | 335 | 525 |
| Filosofia | 448 | 429 | 449 |
| Alemão | 422 | 162 | 457 |
| Francês | 312 | 90 | 328 |
| Português Língua Não Materna (B1) | 273 | 77 | 293 |
| Biologia | 247 | 54 | 251 |
| Biologia e Geologia | 214 | 2 | 215 |
| Português Língua Não Materna (A2) | 178 | 17 | 190 |
| Geologia | 176 | 108 | 180 |
| Matemática | 171 | 135 | 175 |
| Física e Química A | 166 | 47 | 168 |
| Espanhol | 121 | 49 | 122 |
| Espanhol (iniciação) | 103 | 1 | 103 |
| Mandarim | 79 | 1 | 79 |
| Português Língua Segunda | 70 | 36 | 72 |
| Geografia A | 60 | 1 | 61 |
| Psicologia | 54 | 54 | 54 |
| Aplicações Informáticas B | 52 | 44 | 60 |
| História da Cultura e das Artes | 50 | 0 | 50 |
| Latim A | 47 | 21 | 48 |
| Economia A | 46 | 6 | 52 |
| MACS | 45 | 0 | 45 |
| Ciências do Ambiente | 37 | 22 | 38 |
| Matemática B | 32 | 14 | 32 |

59 disciplinas têm pelo menos uma pergunta afetada. A lista completa está em `summary.json` (`bySubject`).

## Duplicados

1436 famílias com 3462 perguntas: 836 idênticas, 588 quase iguais, 12 com opções reordenadas. Por âmbito: 667 entre disciplinas, 466 entre fases, 159 versões da mesma prova, 144 entre anos. 20 862 pares candidatos comparados (LSH, sem comparação de todos com todos). Nada foi apagado nem escondido.

## Impacto previsto (política em simulação)

| Decisão | Perguntas |
|---|---:|
| Disponível | 14 562 |
| Disponível com registo | 5100 |
| Autoavaliação | 23 790 |
| Sem correção automática | 2 |
| Exclusão temporária | 3 |

Se a política fosse ativada, 3 perguntas sairiam do treino (imagem corrompida) e 2 perderiam a correção automática (chave contraditória). 4215 já estão hoje excluídas pelo próprio catálogo. Em simulação a exportação não muda.

## Desempenho

| | A frio (sem cache) | Com cache |
|---|---:|---:|
| Carregar dados | 4,5 s | 3,8 s |
| Regras | 15,0 s | 17,2 s |
| Total | 34,3 s | 34,3 s |
| CPU | 30,1 s | 38,9 s (utilizador + sistema) |
| Memória máxima (RSS) | 770 MB | 889 MB |
| Regras calculadas / reaproveitadas | 1 520 995 / 0 | 43 457 / 1 477 538 |

A cache poupa o cálculo das regras, mas o total é dominado pelo carregamento, pelos duplicados e pela escrita, por isso o tempo quase não muda. Um estado novo ocupa cerca de 75 MB (63 MB de cache, 12 MB por execução). Hoje `data/question-quality/` tem 277 MB, porque guarda 11 execuções desta sessão; `--apagar-antigas` reduz isso.

## Precisão medida numa amostra revista

Revisão manual feita por mim (Claude), com `scripts/question-quality/amostra.mjs`, sementes 7, 11, 23 e 31. A amostra é pequena e não estratificada por disciplina; serve para encontrar regras fracas, não para dar uma taxa com intervalo apertado. Onde a decisão exigia o PDF ou ver a imagem, a ocorrência ficou «não verificável» e não conta.

| O quê | Revistas | Certas | Notas |
|---|---:|---:|---|
| Propostas de correção | 60 | 58 | 1 só com a chave da resposta extraída (o critério não a tem, não confirmável); 1 revelava os distratores (Alemão 2024, item 8), corrigido: 15 propostas desse tipo retiradas |
| `criterios.chave_contraditoria` v1 | 5 | 2 | 3 falsas em chaves de vários itens |
| `criterios.chave_contraditoria` v2 | 2 | 2 | |
| `enunciado.contexto_em_falta` v1 | 8 | 1 | o «texto» era o do aluno, ou o material estava no enunciado |
| `enunciado.contexto_em_falta` v2 | 10 | 2 | |
| `enunciado.contexto_em_falta` v4 | 15 | 15 | a cobertura caiu (1753 para 16); a cobertura não foi medida |
| `enunciado.truncado` v2 | 6 | 1 | exercícios de completar ou transformar |
| `enunciado.ocr` v1 | 5 | 1 | compostos e prefixos citados |
| `opcoes.texto_repetido` v1 e v2 | 18 | 1 | repetição normal em correspondências; v3 só escolha simples, 0 ocorrências |
| `enunciado.numeracao` v2 | 1 | 0 | lista numerada; v3 já não dispara |
| `criterios.em_falta` | 8 | 8 | verdade nos dados |
| `enunciado.caracteres` | 8 | 8 | U+0007 real no critério |
| `enunciado.referencia_anterior` | 8 | 8 | |
| `imagens.corrompida` | 3 | 3 | 90 a 99 bytes |
| `matematica.delimitadores` | 3 | 3 | |
| `matematica.chavetas` | 3 | 2 | 1 não confirmada (excerto cortado) |
| `opcoes.escolha_como_escrita` | 8 | 8 | deteção; o veredicto é medido nas propostas |
| `opcoes.letra_repetida` | 8 | 8 | rótulos de duas colunas na mesma lista |
| `opcoes.escrita_como_escolha` | 8 | 5 | 3 duvidosas (justificação, seleção a partir de um quadro) |
| `enunciado.cabecalho_rodape` | 1 | 1 | |
| `criterios.cotacao` | 18 | não verificável | precisa do PDF |
| `criterios.sem_pergunta` | 8 | não verificável | coerente com os dados, não confirmado no PDF |
| `imagens.possivelmente_cortada` | 8 | não verificável | precisa de ver a imagem |
| `matematica.formula_larga` | 7 | não verificável | um caso revelou outro problema: escudos «50$00» lidos como fórmula |

## Verificações

| Verificação | Resultado |
|---|---|
| Testes do motor (`src/lib/questionQuality/*.test.mjs`) | 21/21 (4 acrescentados depois da revisão independente) |
| Testes Node do Bom Aluno | 45/45 |
| Regressão (siteExport, eduqa, `src/site-export/search.test.js`) | 108/108 |
| PHP SQLite | 195/195 |
| PHP MariaDB | não corrido (sem `BA_TEST_DSN` local) |
| TypeScript (`tsc --noEmit`) | sem erros |
| ESLint (código novo) | sem erros |
| `next build` | concluído; dois avisos do Turbopack sobre caminhos dinâmicos (`data/output/<job>.json`, `data/uploads/<job>.pdf`), o mesmo padrão que já existia nas rotas do EduQA e dos critérios |
| Ensaios de navegador | 152/176 com o código desta fase e com o da master: as mesmas 24 falhas, todas no bloco 10 (programa do exame de 2027), que depende de um programa validado que os dados locais de hoje não têm. Não é regressão desta fase |
| Exportação igual sem correções aprovadas | construído com a master (worktree temporária) e com o código atual: catálogo, âncoras, identidade (mesmas revs), auditoria e páginas iguais; diferem só datas de geração, o parâmetro de cache do CSS (conteúdo igual, fins de linha da worktree) e a recodificação WebP (a worktree não tinha cache de imagens) |
| Painel no navegador | resumo, filtros, detalhe com original, extraída, Bom Aluno e proposta, imagem 200, PDF 200, CSV e JSON 200, pré-visualização em massa, POST de outra origem 403, código errado 400 |
| Hashes protegidos | `jobs.json` 206cd9402c4ca52c, `queue.json` 4f53cda18c2baa0c, `site-export-manifest.json` 8afc40f1400bc720: iguais ao início |
| Custo de APIs externas | 0 € |

## Revisão independente

Uma revisão feita por um subagente com contexto limpo reprovou a primeira versão. O ponto grave era este: uma correção editada à mão com uma forma inválida passava a validação e, depois de aprovada, fazia falhar a exportação do site. Ficou corrigido assim:

- `assertCorrectionShape` valida a forma antes de aplicar.
- Na exportação, uma correção que falhe por qualquer motivo deixa a pergunta original e regista um aviso.
- Há um trinco entre processos à volta de cada ler-alterar-gravar de `corrections.json`, `reviews.json` e `reprocessamento.json`. No painel, as provas são carregadas antes de abrir o trinco.
- `sem_correcao_automatica` deixou de ser uma exclusão.
- `decisoes.json` só é gravado numa auditoria completa não interrompida.
- A chave da cache inclui a taxonomia e os primeiros bytes de cada imagem.
- As provas em memória no painel são relidas ao fim de 60 s.
- Editar uma correção obsoleta passa a usar o conteúdo atual.
- `--apagar-antigas` exige um inteiro igual ou superior a 1.
- O identificador da execução tem milissegundos e um sufixo.
- A política só aceita regras e gravidades conhecidas.

Os números da auditoria ficaram iguais depois das correções.

## Limitações

- A decisão «sem correção automática» é calculada e mostrada, mas ainda não muda nada na exportação, mesmo com a política ativa. Para isso, o treino teria de passar essas perguntas a autoavaliação, e isso ainda não está feito.
- A precisão foi medida numa amostra pequena revista por mim, não por um professor. A cobertura de `contexto_em_falta` depois da afinação não foi medida.
- `criterios.cotacao`, `imagens.possivelmente_cortada` e `matematica.formula_larga` não foram verificadas, porque isso exige o PDF ou a imagem renderizada.
- O PHP com MariaDB não foi testado, porque não há uma base local configurada para testes.
- Os ensaios de navegador do bloco 10 (programa de 2027) falham com e sem esta fase, por falta de dados locais.
- O build do Next mostra avisos do Turbopack sobre caminhos dinâmicos, iguais aos que o código anterior já tinha.
- O trinco é um ficheiro `.lock`. Se o processo morrer, o trinco fica lá até passar 60 s.
