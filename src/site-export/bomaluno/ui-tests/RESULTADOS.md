# Resultados dos ensaios de browser (Bom Aluno, treino e conta)

Ambiente: site gerado com `scripts/bom-aluno/build-local.mjs` numa pasta temporária, servido por PHP
(`php -S 127.0.0.1:8795 -t <site> scripts/bom-aluno/php-router.php`), base de dados SQLite de teste,
`test_mode` ligado e limites de pedidos elevados. Chrome headless via DevTools Protocol, com resolução
de nomes externos bloqueada (só 127.0.0.1 responde). Sem pacotes extra (Node 24, WebSocket nativo).

Comando: `node ui-tests/run.mjs [prefixo do cenário]` (os ficheiros app.js/app.css e a lib PHP têm de estar na pasta servida).
Resultado da última execução completa (cenários 1 a 24 e 19b, Chrome headless, 18-12-2026, código da terceira auditoria): 244/244 verificações OK.
Os cenários 10 a 17 usam dados sintéticos de ensaio (programas 2026/2027 de FQ A e História A, simulação de 1 min + 1 min de tolerância, 60 famílias com estatísticas, 2 regras numéricas) numa pasta de dados temporária; variável `BA_UI_OUTBOX` aponta para a pasta `outbox` (correio em ficheiro) para o cenário 14.
Preparação desses dados: construir o site com `--bomaluno`, gerar os dados com `node ui-tests/prepare.mjs <site>/exercicios/_app/bomaluno <pasta-de-dados>`, voltar a construir com `--dados-bomaluno <pasta-de-dados>` e copiar o código com `node ui-tests/setup-site.mjs <site>`.
A execução completa demora cerca de 25 minutos (a simulação espera o prazo real e o servidor `php -S` atende um pedido de cada vez).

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
7. Telemóvel (390x844): alternar documento/pergunta sem perder o texto; aviso de documento na aba da pergunta (abre o documento e leva o foco ao separador, escondido no computador); barra fixa até 20 % do ecrã; a 320 px sem deslocamento horizontal.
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

18. Rascunhos antigos (C16): data própria do registo; sem data, `dateUnknown` com 7 dias, limitado na primeira abertura por `lastActivity + 90 dias`; nunca migrado nem prolongado outra vez; abrir, consultar e sincronizar não mudam `savedAt`/`expiresAt`, só uma alteração real. Escrito primeiro e falhou 7 de 13 com o código antigo.
19. Recuperação: falha de ligação a meio da sessão («Sem ligação: guardado neste dispositivo», resposta pendente, sincroniza ao voltar) e na entrega (resposta perdida: `state` antes de repetir, mesma `deliverKey`, mesmo resultado, uma só entrega).
19b. Entrega pendente com uma alteração por enviar quando outro separador entrega primeiro: aviso «já foi entregue… noutro separador», sem resultado, texto local mantido, uma só entrega (`ownDelivery:false` na resposta do `deliver`). Escrito antes da correção e falhou 2 de 5.
20. Inscrição Da Vinci: depois do resultado e da recomendação, mensagem adaptada (baixo, médio, bom), «Não mostrar mais» guardado no dispositivo, URL só com os parâmetros da configuração, pedido só com a origem, `inscricao_clique`.
21. Publicidade: desligada por omissão; ligada com anúncio carregado, lento e ausente; altura reservada sem deslocar o conteúdo; nunca na sessão nem na revisão; omitida sem largura ou sem gancho `window.BA_AD_RENDER`.
22. Retificações (respostas simuladas da API): aviso no resultado, na revisão (por pergunta, incluindo anulada) e no histórico, com data e mudança; `counts.void`; recomendação `continuar`.
23. Plano de hoje (API real) e progresso por disciplina (API real sem dados e com um treino; contrato C17 completo simulado); sem plano e plano vazio; plano, botão principal e progresso com o âmbito e o ano escolhidos, incluindo uma resposta atrasada de uma escolha anterior.
24. Rótulos compostos (I-A, II-B…) numa linha no treino (Matemática A, 2025, época especial) e o singular «a que está por avaliar» no resultado.

Corridas da ronda 5, por ordem:

- 212/212 (entrega dos agentes);
- 214/214 depois do convite visto, da publicidade e das 10 perguntas no cenário 1;
- 214/214 em Edge (`BA_BROWSER` com o msedge.exe), com a interface anterior às correções da revisão;
- 210/211 depois das correções da revisão: o cenário 19 encontrou um defeito real (com uma entrega pendente, uma gravação atrasada recebia 409 «entregue» e a sessão ficava bloqueada com «entregaste noutro separador»), corrigido em `app.js`;
- 209/211 na corrida seguinte: o cenário 13 assumia que a pergunta 1 é de texto, o que falha quando a seleção aleatória põe uma numérica nessa posição (daí também o 400 na consola). O teste passou a usar a primeira pergunta de texto e deu 10/10 em três corridas;
- 215/215 com as correções do cenário 19 e do cenário 13;
- a revisão seguinte encontrou outro caso: uma entrega feita noutro separador era tratada como própria. Foi corrigido com `ownDelivery` e `deliveredBy` na resposta do `deliver` e com o cenário novo 19b, que deu 3/5 contra o código anterior e 23/23 com 19, 19b e a recarga;
- 220/221: a única falha era uma verificação do 19b escrita antes de o servidor deixar de enviar o campo nas entregas próprias;
- 214/216: o cenário 2 tinha a mesma fragilidade do 13 (as posições 1 e 2 podem sair numéricas no formato «escrita»). Passou a usar as duas primeiras perguntas com caixa de texto e deu 77/77 em três corridas (inclui os cenários 20 a 23);
- corrida final: 224/224.

Terceira auditoria:

- cenário 23 com o âmbito escolhido (plano, botão principal, progresso e corrida entre escolhas), cenário 24 novo (rótulos compostos numa linha, «a que está por avaliar»), verificações novas nos cenários 2 (título com acentos ao recarregar) e 7;
- todas falham contra o `app.js`/`app.css` do `7800506`;
- corrida completa a meio: 242/243; a falha era do cenário 3 (pergunta 2 de ordenação ficava incompleta ao «alterar»). Corrigido o teste; o cenário 3 deu 7/7 em cinco corridas, uma delas com ordenação;
- continuidade do estudo livre (cenário 23): depois de entregar um treino livre, «O que treinar a seguir» pede `recommend` com `scope=livre`; falha quando se retira só a linha nova do `showNext`;
- corrida completa final: 244/244; Firefox 16/16; teclado 17/17.

Outros navegadores e ensaios (scripts em `scripts/bom-aluno/compat/`):

- Firefox 162 (`firefox.mjs`, WebDriver BiDi): 16/16 (repetido com o código final), com sessão de 10 perguntas, entrega, revisão, progresso, MathJax real com o CDN, telemóvel 390×844 sem deslocação horizontal, nomes acessíveis e consola sem erros.
- Teclado e árvore de acessibilidade (`teclado.mjs`, Chrome, teclas reais): 17/17 em quatro corridas, a última com o código final. Cobre o início com Tab e Enter, a navegação entre perguntas, a opção escolhida com Espaço, o foco visível, a entrega só com o teclado, as regiões `aria-live`, os controlos com nome, o cabeçalho do resultado e um só H1.
- CLS de laboratório (Chrome, sem publicidade, 5 páginas públicas, computador e telemóvel): entre 0 e 0,032; nenhuma imagem sem `width`/`height`.

Rede: o app só pede 127.0.0.1 (e o CDN do MathJax, bloqueado de propósito). Os pedidos a googletagmanager e
googlesyndication vêm do `head.php` do site, não da aplicação.
Consola: sem erros da aplicação; ignorados os 404 de favicon/manifest (ficheiros da raiz do site, fora da pasta de teste),
o erro do CDN e os 409/400/503 provocados de propósito.

Não testado: caminho `enough:false` (não ocorreu); recuperação de palavra-passe/
importação/exportação/apagar conta pelo browser (registo, confirmação, login e logout reais estão no cenário 14); Google Identity Services; Safari (não existe em Windows); leitor de ecrã real (NVDA, JAWS, VoiceOver), só a árvore de acessibilidade; `signup` ligado só com URL de teste (davinci.invalid); publicidade só com gancho simulado, sem colocação lateral; expiração real aos 90 dias (simulada por edição do registo local); dados de programa, regras numéricas e estatísticas são sintéticos.
