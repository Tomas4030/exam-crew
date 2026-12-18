# Resultados dos ensaios de browser (Bom Aluno, treino e conta)

Ambiente: site gerado com `scripts/bom-aluno/build-local.mjs` numa pasta temporária, servido por PHP
(`php -S 127.0.0.1:8795 -t <site> scripts/bom-aluno/php-router.php`), base de dados SQLite de teste,
`test_mode` ligado e limites de pedidos elevados. Chrome headless via DevTools Protocol, com resolução
de nomes externos bloqueada (só 127.0.0.1 responde). Sem pacotes extra (Node 24, WebSocket nativo).

Comando: `node ui-tests/run.mjs [prefixo do cenário]` (os ficheiros app.js/app.css e a lib PHP têm de estar na pasta servida).
Resultado da última execução completa (cenários 1 a 17): 136/136 verificações OK (65 dos cenários 1 a 9, as restantes dos 10 a 17, mais rede e consola).
Os cenários 10 a 17 usam dados sintéticos de ensaio (programas 2026/2027 de FQ A e História A, simulação de 1 min + 1 min de tolerância, 60 famílias com estatísticas, 2 regras numéricas) numa pasta de dados temporária; variável `BA_UI_OUTBOX` aponta para a pasta `outbox` (correio em ficheiro) para o cenário 14.
A execução completa demora cerca de 8 minutos (a simulação espera o prazo real).

Cenários
1. História A (623): início em 2 cliques, resposta, marcar para rever, em branco, painel «Falta 1 resposta», voltar, entregar,
   «Acertaste X de Y», 409 a gravar depois de entregar, revisão (mesma numeração, solução, «Só erros», escolha do aluno e
   correta em simultâneo, origem com ligação), comunicar problema, histórico, eventos de métricas.
2. Física e Química A (715): barra de ferramentas própria, notação científica com □ selecionado, fração/fórmula, desfazer
   do browser, pré-visualização, recarregar a meio (texto e fórmula intactos, igual no servidor), texto para papel
   (pergunta qual fica), entrega, resultado sem nota final, autoavaliação.
3. Treino de 25 perguntas: pergunta 21, voltar à 2, alterar, terminar; revisão abre a 21.
4. Segundo separador (mesma tentativa) grava depois da entrega: bloqueado com aviso e controlos desativados.
5. Português, composição no papel, entregue sem texto; «Não consigo avaliar».
6. Falha de rede na entrega: fica pendente, repete com a MESMA deliverKey depois de consultar `state`.
7. Telemóvel (390x844): alternar documento/pergunta sem perder o texto.
8. Fragmentos `&p=` e `&t=`; `enough:false` com alternativas (neste ambiente havia perguntas suficientes, ver abaixo).
9. Conta: ecrã de entrada/registo; sem script do Google quando o servidor devolve 503 `google_indisponivel`.

10. Programa do exame: «Programa do exame de 2027» e «Programa de 2026 (arquivo)» no âmbito, nota dos itens mistos, ano enviado em `program.year`, visível na sessão, no resultado e no histórico; disciplina sem programa do ano (estudo livre por omissão, nota com o ano).
11. Simulação (1 + 1 min): botão só quando disponível, ecrã prévio (duração, tolerância, materiais, cotação), contagem decrescente, estrutura da prova (grupos, escolha, melhores 2), aviso ao entrar na tolerância, entrega automática no prazo, resultado com pontos, pendentes, escolha e melhores N aplicados e sem classificação 0–20 enquanto há pendentes; prova sem pendentes mostra a classificação; 409 `tempo_esgotado` e entrega pelo servidor (prova aberta só por API).
12. Simulação sem ligação no prazo: mensagem de entrega pendente e entrega ao voltar a ligação.
13. Texto local: chaves `ba1:v<visitante>:att:…`, `savedAt`/`expiresAt` a 90 dias, restauro de texto válido, registo expirado nunca restaurado e apagado, migração das chaves antigas.
14. Contas: texto local sob `ba1:u<id>:…`, «Terminar sessão» apaga-o, segundo aluno no mesmo browser não vê o rascunho nem a tentativa do primeiro.
15. Dificuldade: quatro níveis com contagens, «Difíceis para a comunidade», pedido com os níveis, «X % acertaram à primeira (N alunos)» na revisão; sem dados: nota «mínimo 50 alunos», níveis desativados e 409 `dificuldade_indisponivel`.
16. Resposta numérica: campo com `inputmode=decimal`, unidades, ajuda de formato, «2,5 m/s» correta, «unidade em falta», «arredondamento pedido: 2 casas», resposta aceite na revisão.
17. Página pública: `reviews` e contadores iguais antes e depois de a consultar e nenhum pedido à API do treino (anúncios bloqueados no teste).

Rede: o app só pede 127.0.0.1 (e o CDN do MathJax, bloqueado de propósito). Os pedidos a googletagmanager e
googlesyndication vêm do `head.php` do site, não da aplicação.
Consola: sem erros da aplicação; ignorados os 404 de favicon/manifest (ficheiros da raiz do site, fora da pasta de teste),
o erro do CDN e os 409/400/503 provocados de propósito.

Não testado: composição de fórmulas com MathJax (CDN bloqueado); caminho `enough:false` (não ocorreu); recuperação de palavra-passe/
importação/exportação/apagar conta pelo browser (registo, confirmação, login e logout reais estão no cenário 14); Google Identity Services; Safari/Firefox; leitor de ecrã; `signup` ligado; expiração real aos 90 dias (simulada por edição do registo local); dados de programa, regras numéricas e estatísticas são sintéticos.
