# Fase K.2: recuperação de conteúdos (formato e regras)

Estado: em curso (2026-12-21). Este documento fixa o formato comum das propostas da K.2 e as regras de recuperação. Os resultados ficam em `K2-RESULTADOS.md`; o progresso e a retoma em `K2-PROGRESSO.md`.

## Onde ficam os dados

Tudo o que é privado fica fora do git, em `data/question-quality/k2/`, uma pasta por frente de trabalho:

| Pasta | Frente |
|---|---|
| `k2/imagens/` | as 11 propostas adiadas com imagens erradas, mais a revisão da FQ 2010 1.6 |
| `k2/cotacoes/` | as 235 divergências reais de cotação (126 na pergunta, 109 no critério) |
| `k2/recuperacao/` | as 67 perguntas recuperáveis da K.1.6 |
| `k2/criterios/` | os 1963 critérios em falta |
| `k2/reconciliacao/` | reconciliação 777 ↔ 798 e lista de propostas elegíveis |

Recortes novos de imagens: `data/output/<job>/assets/k2/…` (ficheiros novos; nada é sobrescrito nem apagado).

Cada frente grava, por lote, `<lote>.entrada.json` e `<lote>.resultado.json`, para se poder retomar: um item já presente no resultado não se volta a tratar.

## Formato das propostas

Cada frente escreve `k2/<frente>/propostas.json`:

```json
{ "frente": "cotacoes", "geradoEm": "…", "propostas": [
  { "loc": "<jobId>#<questionId>", "payload": { "op": "…" }, "fonte": "Critérios 635, 1.ª F. 2019, p. 5: «3.2. … 12 pontos»",
    "risco": "baixo|medio|alto", "nota": "…" } ] }
```

Estas propostas **não** entram sozinhas em `corrections.json`. Só a coordenação as junta, com `scripts/question-quality/k2-aplicar.mjs`, como «proposta» (nunca «aprovada»).

Uma pergunta tem uma só correção. Quando já existe uma proposta ou uma correção adiada para o mesmo `loc`, a nova junta-se num `multi` com a anterior (primeiro a anterior). Uma correção aprovada nunca é mexida.

### Operações novas (além de `parts`, `pairs`, `order`, `choice` e `fix`)

| op | Campos | Efeito |
|---|---|---|
| `points` | `source`, `points?`, `criterionPoints?` | corrige a cotação da pergunta e/ou a do critério |
| `criterion` | `source`, `text`, `points?`, `answer?` | associa o critério oficial (texto tal como está no PDF), a cotação e, se houver, a chave |
| `content` | `source`, `statement?`, `appendStatement?`, `options?`, `figures?` | repõe conteúdo em falta transcrito do PDF oficial (enunciado, opções, figuras) |
| `images` | `source`, `link?`, `drop?` | liga a cada opção (letra) uma imagem dentro de `data/output/<job>/`, ou retira a imagem de uma opção |
| `multi` | `steps` | aplica várias operações pela ordem dada |

`options` em `content`: `[{ "letter": "A", "text": "…", "image": "assets/k2/…png" }]`. `figures`: `[{ "src": "assets/k2/…png", "caption": "…" }]`. Todos os caminhos são relativos a `data/output/<job>/` e têm de existir lá dentro.

## Regras

- Só fontes oficiais (enunciado e critérios do IAVE/EduQA). Cada proposta diz a página e cita a evidência.
- Nunca inventar respostas, opções, critérios ou cotações. Transcrever, não reescrever.
- Nunca associar um critério só porque o número coincide: grupo, alínea, versão, disciplina, ano, fase, texto e contexto têm de bater. Na dúvida, o caso fica pendente.
- Respeitar grupos, alíneas, versões, itens opcionais e «as N melhores».
- Sem IA paga, sem OpenRouter. Só ferramentas locais (camada de texto, render das páginas, OCR gratuito, coordenadas).
- Não alterar `data/output/*.json`, `jobs.json`, `queue.json`, tentativas nem a política (fica em simulação).

## Aplicar as propostas

```
node --import ./scripts/bom-aluno/register.mjs scripts/question-quality/k2-aplicar.mjs [--ficheiro <propostas.json> ...] [--dir <pasta-qualidade>] [--propostas <pasta>] [--gravar]
```

- Sem `--gravar` só simula. Com `--gravar`, faz um `.bak` e usa o trinco.
- As propostas lidas são as de `<dir>/k2/**/propostas.json`. `<dir>` é `QQ_DATA_DIR` ou `data/question-quality`; `--propostas` escolhe outra pasta.
- Correções «aprovada», «rejeitada», «revertida» e «obsoleta» nunca são tocadas.
- Uma proposta para uma correção «proposta» ou «adiada» é combinada num `multi` (a anterior vem primeiro) e mantém o estado.
- O script é idempotente.
- As propostas de origem K.1 e K.2 por decidir não são substituídas por uma auditoria posterior.
- `risco: "alto"` exclui a proposta de `k2/elegiveis-final.json` (aprovação só individual).
