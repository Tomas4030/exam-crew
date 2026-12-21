# Relatório final da fase K

Branch `feature/question-quality-engine`, criada a partir da master `300782f`. Não há commit, push, merge nem deploy. Os dados de produção, `jobs.json`, `queue.json` e o manifesto protegido não foram alterados. Nenhuma correção foi aprovada.

Os números são da auditoria completa de 21-12-2026, repetida depois das correções da revisão com os mesmos resultados. As perguntas contam-se uma vez cada; as ocorrências contam-se à parte. O pormenor está em `RESULTADOS.md`.

1. **Exames analisados:** 2773 provas (todas as versões de todas as provas publicáveis). 1247 têm pelo menos um problema que conta.
2. **Perguntas analisadas:** 43 457.
3. **Perguntas sem problemas detetados:** 38 434. Isto quer dizer que nenhuma regra disparou, não que a pergunta esteja certa. Nenhuma foi validada por uma pessoa.
4. **Perguntas com problemas confirmados:** 2313 com pelo menos um erro confirmado nos dados.
5. **Perguntas suspeitas:** 2710, só com indícios por confirmar. Pelo estado, 2106 são SUSPECT e 177 são NEEDS_REVIEW; as outras estão contadas como recuperáveis ou sem critério.
6. **Recuperáveis sem IA:** 777. A correção está provada no treino, numa cópia, e fica por aprovar.
7. **Exigem revisão humana:** 1362 assinaladas na recuperação. O total de 1508 inclui 146 perguntas sem ocorrência, que a regra considera respostas escritas legítimas. Além disso, todas as ocorrências marcadas «revisão humana» em `REGRAS-DE-AUDITORIA.md` pedem que uma pessoa confirme.
8. **Exigem nova extração:** 155. Os pedidos não foram preparados em massa e nenhum reprocessamento foi executado.
9. **As 107 perguntas iniciais:** 64 recuperáveis, 30 de revisão humana, 3 de nova extração, 10 falsos positivos. A lista individual está em `AS-107-PERGUNTAS.md` e `.csv`.
10. **Por disciplina:** 59 disciplinas com perguntas afetadas. As que têm mais são Inglês (763), Português (506), Filosofia (448), Alemão (422) e Francês (312). A tabela está em `RESULTADOS.md`.
11. **Por tipo de erro:**
    - escolha mostrada como resposta escrita: 2379;
    - critério em falta: 1963;
    - cotação diferente: 425;
    - caracteres corrompidos: 324 perguntas;
    - referência a uma pergunta anterior: 81;
    - os restantes tipos têm menos de 60 casos cada.
12. **Possíveis duplicados:** 1436 famílias com 3462 perguntas: 836 idênticas, 588 quase iguais e 12 com opções reordenadas. Nada foi apagado.
13. **Impacto previsto na disponibilidade:** com a política ativa, 3 perguntas sairiam do treino e 2 perderiam a correção automática; esta segunda decisão ainda não é aplicada na exportação. Em simulação, que é o modo atual, não muda nada. Se as 777 propostas fossem aprovadas, essas perguntas deixariam de ser autoavaliação; algumas continuam fora do treino por outro motivo (contexto, figura), como fica registado na evidência.
14. **Tempo de processamento:** a auditoria completa demora 32 a 34 s, a frio ou com cache, com 26 a 30 s de CPU.
15. **Memória máxima:** entre 750 e 890 MB (RSS).
16. **Espaço adicional:** cerca de 75 MB por estado (63 MB de cache e 12 MB por execução). Hoje `data/question-quality/` tem cerca de 290 MB, porque guarda as execuções desta sessão; `--apagar-antigas` reduz isso.
17. **Testes executados:**
    - motor: 21/21;
    - Bom Aluno: 45/45;
    - regressão: 108/108;
    - PHP SQLite: 195/195;
    - TypeScript e ESLint: sem erros;
    - `next build`: concluído;
    - navegador: 152/176, com as mesmas falhas da master, que não são regressão;
    - exportação sem correções aprovadas: igual à da master;
    - painel: verificado no navegador;
    - hashes protegidos: iguais;
    - PHP com MariaDB: não corrido.
18. **Limitações:**
    - a precisão foi medida numa amostra pequena revista por mim;
    - 3 regras não foram verificadas, porque precisam do PDF ou da imagem;
    - a cobertura de `contexto_em_falta` depois da afinação não foi medida;
    - «sem correção automática» ainda não é aplicada;
    - o MariaDB não foi testado;
    - o bloco 10 dos ensaios falha também na master;
    - o build mostra avisos do Turbopack que já existiam.

    Está tudo em `RESULTADOS.md`.
19. **Custo de APIs externas:** 0 €. Não houve IA, OpenRouter nem serviços pagos. Num arranque do painel com a configuração errada, o sincronizador gratuito do EduQA atualizou `data/eduqa/catalog.json` e `latest.json`.

## Cruzamentos pedidos depois do relatório

Os pormenores estão em `RESULTADOS.md`, na secção «Cruzamentos».

- **Confirmados por tipo:**
  - 1963 com o critério em falta (HIGH);
  - 324 com caracteres de controlo (LOW ou MEDIUM);
  - 21 com letras de opção repetidas (HIGH);
  - 3 com imagens corrompidas;
  - 2 com uma opção vazia;
  - 4 com problemas de LaTeX.
- **Porque só 3 saem do treino:** as 1963 com o critério em falta já estão excluídas pelo catálogo. Os caracteres de controlo não mudam a resposta. As letras repetidas estão em autoavaliação. Só as 3 imagens corrompidas impedem responder numa pergunta corrigida automaticamente. Proponho excluir também as 2 com uma opção vazia.
- **Sobreposições:** cada pergunta tem um único veredicto de recuperação. Algumas sobrepõem-se a outras categorias: 8 recuperáveis, 22 de revisão e 1 de nova extração têm também um erro confirmado, e 229 estão em famílias de duplicados.
- **Risco de resposta ou classificação errada:**
  - 7 perguntas em correção automática, com chave contraditória, opção vazia ou imagem corrompida;
  - até 402 com uma cotação possivelmente diferente, que não foi verificada;
  - 21 em autoavaliação com letras repetidas.

  É um limite inferior.
- **Por disciplina:** os erros confirmados concentram-se em Inglês (456), Filosofia (429) e Português (335).

## Reconstrução

O motor não guarda nada que não se possa refazer. Numa pasta vazia (`QQ_DATA_DIR`), uma auditoria completa volta a gerar a cache, as execuções e as propostas a partir de `data/output`, dos critérios e da identidade, com os mesmos números. As decisões humanas (`corrections.json`, `reviews.json`, `politica.json`) não se podem reconstruir e não entram no Git.

## Revisão

A primeira revisão independente reprovou a versão inicial por causa de 10 problemas: 1 de gravidade alta, 3 médios e 6 baixos. Foram todos corrigidos e testados. Uma segunda revisão aprovou as correções e deixou 3 reparos menores. Dois foram corrigidos: `--apagar-antigas` sem número e a corrida ao retirar um trinco abandonado. O terceiro, o limite de tamanho de notas e motivos, já é aplicado na rota (2000 caracteres).
