# Bom Aluno: decisões pendentes

Situação a 22 de dezembro de 2026.

O Bom Aluno é a área gratuita de treino para os exames nacionais. O aluno escolhe a disciplina, responde a perguntas de exames anteriores e vê a correção no fim. Uma primeira versão já está no site desde o envio de 20 de dezembro. A versão nova está programada e testada no nosso computador, mas ainda não foi enviada. O que falta para a enviar são sobretudo as decisões abaixo.

O treino funciona sem contas, Google, email, publicidade ou ligação à Da Vinci. Na versão nova tudo isso vem desligado e pode ser ligado mais tarde. **Na versão que está no site, o formulário «Criar conta» está visível para qualquer aluno** (ver o ponto 1).

**Como responder:** basta escrever a opção à frente de cada «Decisão». Onde houver acordo com a recomendação, «sim» chega. As palavras-passe não devem ser escritas neste documento.

## Resumo

| N.º | Decisão | Recomendação | Quando é precisa |
|---|---|---|---|
| 1 | Atualizar já o site, com as contas fechadas | Sim | Com urgência |
| 2 | Quem trata do servidor e das cópias de segurança | Nomear uma pessoa | Para lançar |
| 3 | Confirmar os conteúdos já aprovados | Confirmar, depois de ver uma amostra | Para lançar |
| 4 | Estilo visual novo | Escolher antes de programar | Antes de refazer o design |
| 5 | Contas de alunos, menores e proteção de dados | Manter desligadas até haver parecer | Para ligar contas |
| 6 | Email que envia as mensagens das contas | Endereço próprio do site | Para ligar contas |
| 7 | Entrar com a conta Google | Deixar para depois | Opcional |
| 8 | Convite para as explicações Da Vinci | Ligar quando o formulário estiver pronto | Para ter inscrições |
| 9 | Contar treinos, convites e cliques | Ligar, depois do parecer do ponto 5 | Para medir resultados |
| 10 | Publicidade dentro do treino | Não ter no lançamento | Opcional |
| 11 | Acesso ao Google Search Console | Dar acesso a quem acompanha o site | Logo após o lançamento |
| 12 | Mais 979 correções de perguntas | Ver uma amostra e aprovar | Pode ser depois |
| 13 | Quem revê os casos difíceis | Nomear um professor por área | Pode ser depois |
| 14 | Quatro disciplinas sem programa de 2027 | Lançar só com estudo livre | Pode ser depois |
| 15 | Disciplinas antigas que continuam separadas | Manter separadas | Pode ser depois |
| 16 | Testes em iPhone, Mac e leitor de ecrã | Fazer antes de divulgar | Antes de divulgar |

## A. Para lançar

### 1. Atualizar já o site, com as contas fechadas?

A versão que está no site deixa qualquer aluno preencher nome, email e palavra-passe para criar conta. Se o servidor tiver a configuração de origem, o site responde que enviou uma mensagem, mas ela fica num ficheiro e nunca chega ao aluno. Os dados ficam guardados sem que o ponto 5 esteja decidido. Só quem tem acesso ao servidor pode confirmar a configuração e ver se já há registos.

- **Opção A:** enviar a versão nova, que tem o treino gratuito e as contas fechadas. O progresso do aluno fica ligado apenas ao navegador que ele usa.
- **Opção B:** deixar o site como está até haver contas, email e parecer de proteção de dados.

Recomendo a A. É preciso autorizar o envio e indicar uma data. É também preciso dizer se o envio espera pelo design novo (ponto 4) ou se sai com o atual; recomendo não esperar.

As respostas escritas pelos alunos são guardadas no servidor até 90 dias, mesmo sem conta. Isto já acontece na versão que está no site, por isso convém que quem der o parecer do ponto 5 confirme esta parte quanto antes.

**Decisão:**

**Data pretendida:**

**Espera pelo design novo?**

### 2. Quem trata do servidor e das cópias de segurança?

Precisamos de alguém com acesso ao alojamento para confirmar quatro coisas:

- a versão do PHP, que tem de ser 7.4 ou mais recente (só testámos com a 8.2);
- a base de dados a usar. Recomendo a SQLite, um ficheiro no próprio servidor, porque apaga melhor os textos antigos. A alternativa é a MySQL do alojamento;
- se dá para agendar uma tarefa diária de limpeza;
- durante quanto tempo o alojamento guarda as cópias de segurança.

O último ponto importa porque prometemos apagar as respostas escritas ao fim de 90 dias. Se o alojamento guardar cópias durante mais 30 dias, os textos existem até 120. Recomendo cópias de 7 dias e uma segunda cópia cifrada fora do servidor, com o mesmo prazo.

**Pessoa responsável:**

**Base de dados:**

**Prazo das cópias:**

### 3. Confirmar os conteúdos que já foram aprovados

Durante o desenvolvimento foram aprovados os conteúdos seguintes. Como têm efeito no que os alunos veem, devem ter a confirmação do responsável:

- 1087 correções a perguntas, critérios e cotações, conferidas com os documentos oficiais;
- os programas de 2027 de 21 disciplinas, que definem a matéria que sai no exame;
- 51 regras para corrigir automaticamente respostas numéricas;
- a junção de disciplinas que mudaram de código. Por exemplo, os exames antigos de História (123) aparecem com os atuais (623).

Nos programas, três disciplinas têm temas que ficaram de fora e merecem atenção de um professor: História A (623), com três temas que não constam da tabela oficial; Matemática B (735), com «Matemática e Arte»; e Português (639), com a Oralidade.

Tudo isto pode ser revertido.

**Decisão:**

**Quem confirma os três casos:**

## B. Design

### 4. Aprovar o estilo visual novo?

Há 111 desenhos de ecrãs, para computador e telemóvel, em [Bom Aluno no Claude Design](https://claude.ai/artifact/3nNL95mvQPAESH87Y62VNw). O acesso é privado e tem de ser partilhado primeiro. Os resultados e nomes que lá aparecem são exemplos.

| Pergunta | Recomendação | Decisão |
|---|---|---|
| a) Usar o estilo «Caderno de exame», com fundo menta nas aberturas, marcador amarelo nos títulos e rosa só no botão principal? | Ver primeiro a página 1 dos desenhos | |
| b) Usar as bolhas A, B, C, D como uma folha de respostas, para navegar e para mostrar a correção? | Sim | |
| c) Esconder o menu do site durante o treino, deixando só uma seta para sair? | Sim, distrai menos | |
| d) Ter os separadores Treinar, Histórico, Progresso e Conta? | Sim, sem «Conta» enquanto estiver desligada | |
| e) Mostrar listas mais curtas de disciplinas, temas e provas, com um botão para ver o resto? | Sim, mantendo tudo na página por causa do Google | |

Há ainda um acerto pequeno no site atual: os rótulos como «II-B» partem-se em duas linhas nas páginas públicas. A correção é simples, mas mexe no estilo geral do site.

**Corrigir os rótulos já, sem esperar pelo design novo?** (recomendo que sim)

## C. Contas de alunos

### 5. Contas, menores e proteção de dados

A conta serve para o aluno continuar o treino noutro dispositivo. Muitos utilizadores serão menores, por isso esta decisão precisa do encarregado de proteção de dados ou de um jurista.

O que tem de ficar decidido:

- **Idade mínima.** Em Portugal, a lei permite que um menor consinta sozinho a partir dos 13 anos (a confirmar no parecer). Hoje o registo não pergunta a idade. Se for preciso perguntar, ou pedir autorização dos pais, ainda há trabalho de programação.
- **Fundamento legal** para guardar email, respostas e progresso.
- **Texto de privacidade** que o aluno lê antes de criar conta e quem o escreve.
- **Prazos.** As respostas escritas são apagadas aos 90 dias. Falta definir ao fim de quanto tempo sem uso se apaga uma conta.
- **Contacto** para pedidos de acesso ou eliminação. O aluno já pode exportar os dados e apagar a conta sozinho.

Recomendo manter as contas desligadas até haver parecer escrito.

**Decisão:**

**Quem dá o parecer e até quando:**

**Idade mínima:**

### 6. Que email envia as mensagens?

O email só serve para confirmar contas e recuperar palavras-passe. Sem ele não há registo por email. É preciso escolher:

- o endereço que o aluno vê como remetente, por exemplo `nao-responder@` seguido do domínio do site;
- o serviço que envia: o email do próprio alojamento ou um serviço especializado. O do alojamento costuma chegar para começar. O serviço especializado tende a falhar menos na entrega, mas pode ter custo;
- quem preenche os dados de acesso, diretamente no servidor.

Recomendo um endereço próprio do site e não o email pessoal de alguém.

**Endereço:**

**Serviço:**

**Quem configura:**

### 7. Permitir entrar com a conta Google?

Evita mais uma palavra-passe, mas envolve o Google no início de sessão e tem de constar do parecer do ponto 5. A configuração faz-se na conta Google da empresa.

Recomendo lançar as contas só com email e juntar o Google depois, se fizer falta.

**Decisão:**

## D. Inscrições, medição e publicidade

### 8. Convite para as explicações Da Vinci

Depois do resultado, o aluno pode ver um convite discreto que abre o formulário da Da Vinci. Nunca aparece durante o treino. Leva apenas a disciplina e a origem do clique, sem nota, respostas ou identificação do aluno.

Precisamos de:

- o endereço definitivo do formulário;
- o nome da campanha, por exemplo `exames-2027`;
- o texto do botão (neste momento é «Conhecer as explicações»);
- a confirmação de que a Da Vinci guarda a disciplina e a origem em cada inscrição. Sem isso não se sabe quantas inscrições vieram do Bom Aluno;
- quem envia o total de inscrições por disciplina, e com que frequência. Recomendo uma vez por semana, só com números.

**Endereço do formulário:**

**Nome da campanha:**

**Texto do botão:**

**Contacto na Da Vinci e frequência dos totais:**

### 9. Contar treinos, convites e cliques?

São totais por dia e por disciplina, sem identificar alunos. Permitem saber que disciplinas têm mais procura e se o convite funciona. Enquanto estiver desligado, não fica nenhum registo destes números.

Recomendo ligar, depois de o parecer do ponto 5 confirmar que não há problema.

**Decisão:**

### 10. Publicidade dentro do treino?

Há três sítios possíveis: resultado, histórico e progresso. Durante as perguntas nunca há anúncios. Se a resposta for sim, é preciso indicar o fornecedor (por exemplo, o AdSense) e excluir anúncios personalizados para menores, conforme o parecer do ponto 5.

Recomendo lançar sem publicidade no treino, para não competir com o convite da Da Vinci.

**Decisão:**

### 11. Quem acompanha o site no Google Search Console?

É a ferramenta gratuita que mostra como as páginas aparecem na pesquisa e avisa de erros. O dono do site tem de dar acesso a quem vai acompanhar.

**Pessoa com acesso:**

## E. Conteúdos

### 12. Aprovar mais 979 correções?

Já foram preparadas com base nos documentos oficiais e têm risco médio. No ensaio recuperaram cerca de 800 perguntas que hoje ficam fora do treino. O único erro encontrado foi retirado do conjunto.

- **Opção A:** um professor vê uma amostra por disciplina e aprova-se o resto.
- **Opção B:** alguém revê as 979, uma a uma.
- **Opção C:** ficam para depois do lançamento.

Recomendo a A. Não impede o lançamento.

**Decisão:**

**Quem vê a amostra:**

### 13. Quem revê os casos difíceis?

Estes casos não devem ser aprovados em conjunto:

- 124 propostas de correção que exigem decisão individual, 98 delas de risco alto;
- 12 correções adiadas, 11 das quais com imagens já reparadas;
- 112 regras de resposta numérica por ativar. Destas, 66 estão erradas e têm de ser refeitas ou abandonadas;
- 107 perguntas de escolha que aparecem como resposta escrita.

Enquanto ninguém os revê, essas perguntas ficam como estão. Nas regras numéricas, é o aluno que se avalia com o critério à frente.

**Quem revê, por área:**

### 14. Quatro disciplinas sem programa de 2027

As provas 138, 839, 848 e 849 não têm os temas organizados. Os alunos podem treinar em estudo livre, mas não escolher «Programa do exame de 2027». Em Matemática A (635) falta também organizar os temas opcionais.

- **Opção A:** lançar assim e organizar os temas depois.
- **Opção B:** organizar os temas antes de lançar, o que exige um professor por disciplina.

Recomendo a A.

**Decisão:**

### 15. Disciplinas antigas que continuam separadas

Juntámos as disciplinas que só mudaram de código. Deixámos separadas aquelas em que o exame antigo não corresponde a uma única disciplina atual: Biologia e Geologia, Física e Química, Desenho e Geometria Descritiva, História da Arte e Introdução à Economia.

Recomendo mantê-las separadas, para não misturar matérias diferentes no treino.

**Decisão:**

## F. Qualidade

### 16. Testar em iPhone, Mac e com leitor de ecrã

Testámos no Chrome em Windows e, numa versão anterior, no Firefox. Não temos forma de testar no Safari, e muitos alunos usam iPhone. Também falta o teste com um leitor de ecrã, usado por pessoas cegas.

Recomendo que alguém com iPhone faça um treino completo antes de divulgarmos o site.

**Quem testa:**

## Não é preciso decidir agora

A simulação do exame de 2027, com tempo e nota, está programada mas indisponível. Na última consulta, a 18 de dezembro, ainda faltavam documentos oficiais: a estrutura e as cotações das provas, o número de respostas que contam, os critérios gerais e o material autorizado. Quando saírem, terá de haver aprovação disciplina a disciplina.
