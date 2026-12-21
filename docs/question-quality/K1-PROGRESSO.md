# Fase K.1: progresso e retoma

Estado em 2026-12-21. Nada aprovado, nada enviado: sem commit, push, merge ou deploy. A política está em simulação. Custo de APIs: zero.

## Estado por etapa

| Etapa | Estado | Onde |
|---|---|---|
| K.1.1 Proteção | Concluída | `data/question-quality/backups/20261221-143116-inicio-k1/`, `k1/hashes-inicio.json`, `scripts/question-quality/decisoes.mjs` |
| K.1.2 Sete críticas | Concluída: 5 propostas `fix` e 2 de nova extração com exclusão recomendada | `k1/criticas-resultado.json`, `k1/recuperadas/` |
| K.1.3 Política | Concluída, desligada por omissão | `policy.ts`, `catalog.ts` (`withQualityDecision`) |
| K.1.4 777 propostas | 777/777 validadas pelos agentes; revisão independente de 20 decisões | `k1/validacao/lote-01…19.resultado.json` |
| K.1.5 Cotações | 425 classificadas (texto e imagem); regra v2 | `k1/cotacoes.json`, `k1/cotacoes-visual/` |
| K.1.6 155 de nova extração | 155/155 | `k1/extracao/extracao-01…04.resultado.json` |
| K.1.7 1963 critérios | Classificados; 45 associações confirmadas nos PDFs | `k1/criterios.json`, `k1/criterios-assoc/` |
| K.1.8 Painel | Concluída e vista no browser | `/qualidade` |
| K.1.9 Ensaio isolado e relatórios | Concluída | `K1-RESULTADOS.md` |

## Como retomar

Os lotes são idempotentes:
- cada agente lê o ficheiro `…resultado.json` do seu lote e salta os `loc` ou `id` já tratados;
- o lote fica concluído quando o resultado tem tantos itens como a entrada.

**Contar o progresso da validação**
- No painel: «Verificadas nos PDFs (K.1)» e «lotes concluídos».
- Na linha de comandos: comparar `lote-NN.entrada.json` com `lote-NN.resultado.json`.

**Voltar a lançar um lote**
- Validação: usar o mesmo prompt, com o nome do lote, apontando para `k1/validacao/INSTRUCOES.md`.
- Extração: `k1/extracao/INSTRUCOES.md`.
- Cotações: `k1/cotacoes-visual/INSTRUCOES.md`.

**Revisão independente**
- Acrescentar entradas a `scripts/question-quality/k1-revisao.mjs` e correr com `--gravar`.

**Refazer o ensaio isolado**
1. `node --import ./scripts/bom-aluno/register.mjs scripts/question-quality/k1-simulacao.mjs --para <pasta fora de data/>`
2. `QQ_DATA_DIR=<pasta> node --import ./scripts/bom-aluno/register.mjs scripts/bom-aluno/build-local.mjs --out <depois> --estatico --bomaluno`, mais uma construção de base sem `QQ_DATA_DIR`.
3. `node scripts/question-quality/k1-comparar.mjs <antes> <depois>`

## Pendente (exige pessoas ou autorização)

- **Lote piloto (2 rondas):** há 8 propostas prontas para aprovação manual. A FQ 2010 1.6 tem recortes refeitos, passou e está adiada no painel com uma nota. Há 11 propostas com imagens erradas nas opções (Mandarim 2018 e 2020, Matemática 5.º 2016) que não devem ser aprovadas sem as reparar; estão adiadas no painel, com nota. Ver `K1-RESULTADOS.md`.

- **Aprovação humana:** as correções validadas tecnicamente continuam «proposta». Aprova-se no painel, individualmente ou por lote, com confirmação escrita.
- **Nova extração:** 19 propostas e 2 críticas não se resolvem sem reprocessar. Os pedidos ficam preparados no painel e nada é executado.
- **Cotações:** os erros reais encontrados não foram corrigidos, porque a regra é não alterar cotações sem confirmação oficial. A lista está em `k1/cotacoes-visual/` e em `k1/cotacoes.json`.
- **Critérios:**
  - 263 critérios de 15 provas sem PDF descarregado. Descarregar exige autorização.
  - 6 associações erradas e 2 com vários candidatos.
- **Revisão independente:** 20 decisões revistas. As restantes ficam «pendente» e podem ser revistas por amostragem no painel (filtro «Revisão independente»).
- **Tentativas antigas:** perguntas que deixem de ser automáticas não são retificadas pelo PHP; mantém-se e está documentado.

## Importação concorrente de decisões (corrigida)

**O problema:** `importDecisions` lia e fundia os ficheiros fora dos trincos e só depois os gravava, cada um com o seu trinco. A cópia de segurança também era feita antes dos trincos. Uma decisão gravada pelo painel entre a leitura e a gravação era substituída pela versão fundida antiga e perdia-se, sem aviso. A reposição de cópias tinha o mesmo defeito, e `savePolicy` gravava `politica.json` sem trinco.

**Quem escreve estes ficheiros:**

| Ficheiro | Escritores | Trinco |
|---|---|---|
| `corrections.json` | auditoria (`engine.ts`), painel (`panel.ts` `act`), `k1-criticas.mjs`, importação, reposição | `corrections` |
| `reviews.json` | painel (`act`), importação, reposição | `reviews` |
| `reprocessamento.json` | `addReprocess` (painel), importação, reposição | `reprocessamento` |
| `politica.json` | `savePolicy` (painel), importação (só quando não existe), reposição | `politica` (novo em `savePolicy`) |

**A correção** (`src/lib/questionQuality/decisions.ts`, `policy.ts`):
- Com `--aplicar`, a importação toma os quatro trincos sempre pela mesma ordem e só então lê o estado atual, funde, faz a cópia «antes-de-importar» e grava.
- Os outros escritores seguram um trinco de cada vez, por isso não há bloqueio em ciclo. Se o painel estiver a gravar, a importação espera; se a importação estiver a correr, o painel espera até 15 s e depois grava sobre o estado já fundido (se esperar mais, dá erro sem gravar nada e pede para tentar de novo).
- A simulação, sem `--aplicar`, continua a só ler e não toma trincos.
- A reposição segue a mesma regra. Só aceita no manifesto os quatro ficheiros de decisões e confirma os nomes antes de ler qualquer ficheiro da cópia.

**Prova:**
- O teste novo (em `quality.test.mjs`) segura o trinco das correções, como o painel a meio de uma gravação, e arranca a importação num processo à parte. Só avança quando o processo sinaliza que está a tentar o trinco: o sinal é síncrono e não depende de tempos. Grava então uma aprovação e uma rejeição humanas e liberta o trinco.
- Com a correção, a aprovação mantém-se, a rejeição fica (com o conflito relatado), a entrada nova entra, a cópia de segurança contém o estado exatamente anterior e os trincos são libertados.
- O mesmo teste contra o código anterior falha: a aprovação voltava a «proposta».
- Nos dados reais, exportar e importar sem aplicar deu 798 iguais e 0 conflitos, sem alterar `corrections.json` (hash `90f7f34b`).

**Limitações que continuam:**
- O trinco é um ficheiro com espera ativa: um processo que morra a segurá-lo bloqueia os outros até 60 s.
- Um escritor que grave estes ficheiros sem passar por `withLock` (por exemplo, uma edição à mão) continua desprotegido.
- Um trinco com mais de 60 s é dado como abandonado (`store.ts`, código anterior). Uma importação que segurasse os quatro trincos durante mais tempo podia ser ultrapassada; com o tamanho atual dos dados demora menos de um segundo.
- A espera ativa no trinco (até 15 s) bloqueia o processo do painel enquanto espera.
- A revisão independente pelo `reviewer` aprovou a correção. As duas fragilidades que apontou no teste e na reposição foram corrigidas; ficam as três limitações acima.

## Revisão de código independente

O subagente `reviewer` reviu as alterações sem contexto prévio e reprovou-as. Estes problemas foram corrigidos e têm teste de regressão:

1. **Propostas de origem k1 substituídas.** O auditor podia trocar a proposta k1 de uma pergunta por outra sua. Agora fica a proposta k1 (`corrections.ts`).
2. **Caminho das imagens ligadas.** Um caminho com `\` (Windows) podia sair da pasta da prova. Agora é recusado e confirma-se que o caminho resolvido fica dentro de `data/output/<prova>` (`recovery.ts`, `corrections.ts`).
3. **Confirmação escrita contornável.** A rota `/api/qualidade/acao` aprovava ou revertia até 50 perguntas sem a confirmação escrita. Agora exige «APROVAR N» ou «REVERTER N» para mais de uma pergunta. O painel só lhe envia uma de cada vez.
4. **Validação de outra proposta.** Uma validação feita sobre uma proposta entretanto substituída contava para a nova. Agora fica «DESATUALIZADA», pelo `id` da proposta validada, e deixa de contar para o painel e para a simulação. Nos dados atuais não há nenhuma nesse estado.
5. **`k1-criticas.mjs`.** Já não substitui uma proposta que alguém editou e passou a ser idempotente.
6. **Nomes do manifesto na reposição de cópias.** São validados antes de qualquer escrita (`decisions.ts`).

Ficaram por corrigir, com risco baixo:
- **PDF dos critérios:** quando a prova tem `_criterios.pdf` e `_eduqa.pdf` (93 provas), o painel abre o primeiro que encontra.
- **Simulação:** não copia `decisoes.json` nem `reprocessamento.json`. Não muda nada enquanto a política estiver em simulação.
- **`k1-lotes.mjs`:** corrido de novo, reparte os lotes de outra forma.
- **Caminho fixo:** `k1-criterios.mjs` e `k1-cotacoes.py` escrevem em `data/question-quality/k1` e ignoram `QQ_DATA_DIR`.
