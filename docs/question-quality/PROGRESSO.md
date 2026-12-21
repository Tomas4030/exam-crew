# Progresso da fase K

Branch `feature/question-quality-engine`, criada da master `300782f`. Sem commit nem push até haver autorização.

| Tarefa | Estado | Notas |
|---|---|---|
| Análise inicial (fontes de verdade, hashes, contagens) | feito | 2773 provas, 43 457 perguntas; hashes protegidos registados em `RESULTADOS.md` |
| K1, as 107 perguntas | feito | `AS-107-PERGUNTAS.md` e `.csv`; 107 encontradas |
| K2, recuperação determinística | feito | `recovery.ts`, `proof.ts`; prova no treino numa cópia |
| K3, auditoria global e duplicados | feito | 35 regras, duplicados por LSH |
| K4, estados, gravidades, propostas, revisões | feito | `corrections.ts`, `reviews.ts` |
| K5, painel `/qualidade` | feito | verificado no navegador; sem decisões gravadas nos dados reais |
| K6, política de elegibilidade | feito, em simulação | ativação só com «ATIVAR» |
| K7, âmbitos, cache, retoma, medições | feito | ver `OPERACAO.md` |
| K8, dry-run e segurança | feito | nenhuma correção aprovada; hashes protegidos iguais |
| K9, testes, amostra de precisão | feito | amostra revista e afinação de 7 regras |
| Revisão independente (subagente `reviewer`) | feito | 1.ª reprovou (10 problemas, corrigidos); 2.ª aprovou, com 3 reparos menores: 2 corrigidos, o 3.º já estava coberto na rota |
| Documentação | feito | esta pasta |

## Para retomar

1. `node --import ./scripts/bom-aluno/register.mjs --test src/lib/questionQuality/*.test.mjs`
2. `node --import ./scripts/bom-aluno/register.mjs scripts/question-quality/auditar.mjs`
3. Painel: configuração `exam-crew-exportar`, `http://localhost:3000/qualidade`.

## Por decidir pelo utilizador

- Commit e push desta branch (inclui `docs/question-quality/`, que precisa de `git add -f` porque `docs/` está ignorado).
- Apagar as execuções antigas em `data/question-quality/runs/` (`--apagar-antigas 3`).
- Começar a rever e aprovar as 777 propostas no painel.
- Ativar a política (hoje tiraria 3 perguntas do treino).
