# Fase K.2: progresso e retoma

Referência: branch `feature/question-quality-engine`, commit `2fcc60b`. Nada aprovado, nada enviado (sem commit, push, merge ou deploy). Política em simulação. Custo de APIs: zero.

## Estado por etapa

| Etapa | Estado | Onde |
|---|---|---|
| K.2.1 Cópia de segurança | Concluída, verificada e restaurada numa pasta isolada | `../backups-qualidade/` (ver abaixo) |
| K.2.2 Novas operações de correção e `k2-aplicar` | Concluída, revista e corrigida | `recovery.ts`, `corrections.ts`, `model.ts`, `stats.ts`, `scripts/question-quality/k2-aplicar.mjs` |
| K.2.3 Limitações da K.1 e reconciliação 777 ↔ 798 | Concluída | `criteriaPdf.ts`, `batches.ts`, `k2/reconciliacao/` |
| K.2.4 Imagens das 11 adiadas e FQ 2010 1.6 | Concluída; continuam adiadas | `k2/imagens/`, `data/output/<job>/assets/k2/` |
| K.2.5 Cotações (126 + 109) | 182 propostas, 48 pendentes | `k2/cotacoes/pergunta/`, `k2/cotacoes/criterio/` |
| K.2.6 As 67 recuperações | 67 propostas (65 com chave estruturada) | `k2/recuperacao/` |
| K.2.7 Critérios por associação | 45 + 360 + 11 desassociações | `k2/criterios/assoc/`, `assoc-partilhadas/`, `desassociar/` |
| K.2.8 Critérios por extração local e leitura de imagem | 248 + 286 + 216 | `k2/criterios/extracao/`, `ausentes/`, `digitalizados/` |
| K.2.9 Junção das propostas, ensaio isolado, validação no browser | Concluída: 1420 novas gravadas como «proposta» | `corrections.json`, `k2/elegiveis-final.json` |
| K.2.10 Relatórios e revisão independente | Concluída (a 1.ª revisão reprovou; problemas corrigidos) | `K2-RESULTADOS.md` |

`k2/` = `data/question-quality/k2/` (privado, fora do git).

## Cópias de segurança

Ferramenta: `scripts/question-quality/k2-copia.mjs` (`criar`, `verificar`, `restaurar`). Copia, nunca move nem apaga; escreve `manifesto.json` com tamanho, data e sha256 de cada ficheiro, o commit e as contagens das correções.

| Cópia | Conteúdo | Ficheiros | Verificação |
|---|---|---|---|
| `2026-12-21-17-37-55-antes-k2` | `data/question-quality` (sem `cache/`), `jobs.json`, `queue.json`, `data/bom-aluno`, manifesto do site, recortes `assets/options/k*`, e as provas do piloto que estavam na pasta temporária (incluindo o `corrections.json` de antes do adiamento das 11) | 995 (403 MB) | 995/995; restauro isolado 995/995 com o hash certo |
| `2026-12-21-17-38-28-output-completo-antes-k2` | o mesmo, mais todo o `data/output` | 23 334 (3,6 GB) | 23 334/23 334 |
| `2026-12-21-18-25-21-depois-k2` | o mesmo que a primeira, mais as propostas `k2/`, os recortes `assets/k2/` e o `corrections.json` com as propostas K.2 | 1939 (438 MB) | 1939/1939; restauro isolado 1939/1939, `corrections.json` igual |

Estado das correções na cópia: 798 (770 proposta, 16 obsoleta, 12 adiada). `reviews.json` e `politica.json` não existem: a política usa o valor por omissão (simulação).

As duas cópias estão no mesmo disco que o projeto. Contra uma avaria do disco é preciso copiar `backups-qualidade/` para um disco externo ou outro local; isso fica para o utilizador.

```
node scripts/question-quality/k2-copia.mjs verificar ../backups-qualidade/<cópia>
node scripts/question-quality/k2-copia.mjs restaurar ../backups-qualidade/<cópia> <pasta-vazia>
```

## Como retomar

Cada frente grava lotes (`lote-NN.entrada.json` / `.resultado.json`, ou um resultado por prova) em `k2/<frente>/`. Um item já presente no resultado não se volta a tratar. As propostas só entram em `corrections.json` com `k2-aplicar.mjs --gravar`, como «proposta».

## Estado final (21/12/2026, 18:25)

Correções: 2218 (2190 proposta, 16 obsoleta, 12 adiada). Elegíveis: 2082; fora de aprovação em massa: 120. Antes de juntar as propostas K.2: `data/question-quality/corrections.json.k2-2026-12-21T18-24-34-051Z.bak`. Voltar a correr `k2-aplicar.mjs --gravar` não muda nada: todas as frentes dão «já presentes».
