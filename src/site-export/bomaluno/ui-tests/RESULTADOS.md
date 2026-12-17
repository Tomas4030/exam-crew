# Resultados dos ensaios de browser (Bom Aluno, treino e conta)

Ambiente: site gerado com `scripts/bom-aluno/build-local.mjs` numa pasta temporária, servido por PHP
(`php -S 127.0.0.1:8795 -t <site> scripts/bom-aluno/php-router.php`), base de dados SQLite de teste,
`test_mode` ligado e limites de pedidos elevados. Chrome headless via DevTools Protocol, com resolução
de nomes externos bloqueada (só 127.0.0.1 responde). Sem pacotes extra (Node 24, WebSocket nativo).

Comando: `node ui-tests/run.mjs [prefixo do cenário]` (os ficheiros app.js/app.css e a lib PHP têm de estar na pasta servida).
Resultado da última execução completa: 65/65 verificações OK.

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

Rede: o app só pede 127.0.0.1 (e o CDN do MathJax, bloqueado de propósito). Os pedidos a googletagmanager e
googlesyndication vêm do `head.php` do site, não da aplicação.
Consola: sem erros da aplicação; ignorados os 404 de favicon/manifest (ficheiros da raiz do site, fora da pasta de teste),
o erro do CDN e os 409/400/503 provocados de propósito.

Não testado: composição de fórmulas com MathJax (CDN bloqueado); caminho `enough:false` (não ocorreu); login/registo/recuperação/
importação/exportação/apagar conta contra a API real; Google Identity Services; Safari/Firefox; leitor de ecrã; retenção de 90 dias
na interface; `signup` ligado.
