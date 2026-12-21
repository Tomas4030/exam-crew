# Operação

Todos os comandos correm na pasta `exam-crew`. Nenhum faz pedidos a serviços externos.

## Auditoria

```
node --import ./scripts/bom-aluno/register.mjs scripts/question-quality/auditar.mjs [opções]
```

| Opção | Efeito |
|---|---|
| (nenhuma) | Auditoria completa. Atualiza `latest.json`, `history.json`, `decisoes.json` e junta as propostas. |
| `--disciplina <slug ou código>` | Só uma disciplina (ex.: `matematica-a`, `635`). |
| `--prova <job id ou chave>` | Só uma prova. |
| `--pergunta <id ba…>` | Só uma pergunta. |
| `--alteradas` | Só as perguntas que mudaram desde a última análise. |
| `--com-erros` | Só as perguntas com problemas na última auditoria completa. |
| `--sem-propostas` | Não junta propostas a `corrections.json`. |
| `--parar-apos <n>` | Para depois de n provas; a execução seguinte retoma. |
| `--json` | Resumo em JSON no fim. |
| `--apagar-antigas <n>` | Apaga execuções antigas em `runs/`, mantendo as n últimas e a referida por `latest.json`. Apaga dados gerados: usar só de propósito. |

Para ensaios sem tocar nos dados do motor: `QQ_DATA_DIR=<pasta temporária>`.

A cache fica em `data/question-quality/cache/`, por prova. Uma prova cujos dados não mudaram reaproveita o resultado de cada regra cuja versão não mudou. Interromper a meio deixa `progress.json`; a execução seguinte com o mesmo âmbito retoma.

## Painel

1. Arrancar o ExamCrew com a configuração `exam-crew-exportar` do `.claude/launch.json` da pasta acima (porta 3000, `EDUQA_SYNC=off`, `EDUQA_AUTO_IMPORT=0`). A configuração `exam-crew` simples liga o sincronizador do EduQA no arranque.
2. Abrir `http://localhost:3000/qualidade`.
3. Filtrar por estado, gravidade, categoria, regra, disciplina, ano, recuperação, tipo, revisão, correção, texto ou família.
4. No detalhe: original (data/output), extraída, Bom Aluno de hoje, com a correção proposta, critério, imagens e PDF.
5. Ações: aprovar, rejeitar, editar (JSON), falso positivo, adiar, resolvido, pedido de reprocessamento, reverter. Todas pedem o responsável.
6. Ações em massa: pré-visualizar, confirmar com o código da pré-visualização.
7. Exportar CSV ou JSON da seleção.

## Política de elegibilidade

- `data/question-quality/politica.json`, em simulação por omissão. Em simulação a exportação não muda.
- Ativar no painel exige escrever «ATIVAR». Só então `activeExclusions()` devolve exclusões, e cada uma só vale para a revisão da pergunta em que foi decidida.
- Decisões: disponível, disponível com registo, autoavaliação, sem correção automática, exclusão temporária. As perguntas não são apagadas e as páginas públicas mantêm-se.

## Relatórios

```
node --import ./scripts/bom-aluno/register.mjs scripts/question-quality/relatorio-107.mjs
node --import ./scripts/bom-aluno/register.mjs scripts/question-quality/amostra.mjs --semente 7 --propostas 40 --por-regra 8
```

## Testes

```
node --import ./scripts/bom-aluno/register.mjs --test src/lib/questionQuality/*.test.mjs
```

Ver `RESULTADOS.md` para a lista completa de verificações.
