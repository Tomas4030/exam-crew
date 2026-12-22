# Bom Aluno · dependências externas

Tudo o que o código não resolve sozinho: credenciais, decisões, aprovações e documentos que têm de vir de fora. O treino gratuito funciona sem nenhuma delas (visitante, correção por regras, revisão, progresso e plano no mesmo navegador). Cada linha diz o que fica indisponível enquanto faltar e onde se configura.

Estado a 18-12-2026, ronda 5. Configuração em `<base>/_dados/config.php` (modelo em `_app/bomaluno/config.exemplo.php`); ver `CONFIGURACAO-PRODUCAO.md`.

## Credenciais e serviços

| Dependência | Quem fornece | Sem ela | Onde se configura |
|---|---|---|---|
| Base de dados MySQL/MariaDB no alojamento (motor, versão, quota, ligações simultâneas) | Responsável pelo alojamento | Funciona com SQLite em `_dados/`; sem ensaio de concorrência no servidor da empresa | `dsn`, `user`, `pass` |
| Versão de PHP do alojamento (o código exige 7.4 ou mais, com pdo_sqlite ou pdo_mysql, openssl, zlib) | Alojamento | Não arranca | painel do alojamento |
| Client id do Google (início de sessão com Google) | Responsável (consola Google) | Só conta com email e palavra-passe; botão Google escondido | `google_client_id` |
| Envio de email (SMTP) para verificação e recuperação de palavra-passe | Responsável | Registo por email e recuperação fechados (503); não se promete uma mensagem que não chega | `mail_adapter`, `mail_from`, `mail_smtp` |
| Endereço definitivo do formulário Da Vinci e parâmetros de campanha acordados | Outra equipa | Convite de inscrição desligado (`signup.enabled = false`) | `signup` |
| Totais de formulários enviados e contactos qualificados por campanha | Outra equipa | Só se medem convite visto e clique (o resto não é visível a partir de /exercicios/) | relatório da outra equipa |
| Fornecedor de anúncios para os espaços do treino (resultado, histórico, progresso) | Responsável | Espaços desligados; nada reservado | `ads` e o gancho `window.BA_AD_RENDER` |
| Search Console e dados de campo (Core Web Vitals) | Responsável | Requisitos SEO-14 a SEO-16 sem medição real | fora do código |
| Política de cópias de segurança do alojamento (prazo, cifragem, restauro) | Alojamento e responsável | Não se garante que o texto escrito desaparece das cópias aos 90 dias | `OPERACAO.md`, secção da retenção |
| Tarefas agendadas (cron) no alojamento | Alojamento | `purge` corre no primeiro pedido de cada dia; `regrade` e `stats-rebuild` só à mão | ver `CONFIGURACAO-PRODUCAO.md` |

## Decisões e aprovações humanas

| Decisão | De quem | Estado | Efeito enquanto falta |
|---|---|---|---|
| Aprovar os programas de 2027 por prova (temas elegíveis e excluídos) | Responsável pedagógico | 25 propostas com evidência em `docs/bom-aluno/oficial/2027/`; 21 aprovadas para treino em 2026-12-22 | Só 138, 839, 848 e 849 ficam sem o modo «Programa do exame de 2027»; estudo livre disponível |
| Confirmar as exclusões por omissão (623: três temas fora da tabela; 735: «Matemática e Arte»; 639: Oralidade) e os tópicos «sem decisão» | Responsável pedagógico | Assinaladas nos ficheiros | Idem |
| Taxonomia para os temas opcionais da 635 (inferência estatística, primitivas e integrais, matrizes) e para 138, 839, 848, 849 | Equipa de conteúdos | Não existe no catálogo | Não se pode verificar a cobertura das alternativas da 635 nem ligar perguntas |
| Regras de correção numérica (163 revistas: 63 validadas tecnicamente, 72 incorretas, 24 para revisão humana, 4 ambíguas) | Responsável, uma a uma em `/bom-aluno/numerica` | 51 aprovadas em 2026-12-22 | As restantes continuam em autoavaliação |
| Proteção de menores, fundamento legal, transparência e prazos (RGPD) antes de ativar contas, medição ou publicidade personalizada | Responsável e encarregado de proteção de dados | Por decidir | Contas desligadas por omissão (`accounts_enabled`), tal como a medição (`metrics_enabled`) |
| D5: o que era o «título histórico das provas unificadas» | Responsável | Não identificado no código | Títulos atuais mantêm-se (nome unificado, 301 do endereço antigo) |
| H1 das disciplinas: manter o complemento só para leitores de ecrã ou torná-lo visível | Responsável | Complemento invisível com o ano | Nenhum (avisos resolvidos) |
| Ligação «Calendário» do topo do site aponta para a página de 2026 | Outra equipa | Fora de /exercicios/ | Nenhum no treino |

## Documentos oficiais ainda não publicados (consulta de 18-12-2026)

| Documento | Necessário para |
|---|---|
| Número de respostas que contam («melhores N») por prova: o IP-Geral diz que será «a divulgar oportunamente» | Estrutura oficial de qualquer simulação |
| Grupos, número de itens e cotações por item de cada prova de 2027 (normalmente nos critérios e nas provas) | Idem |
| Critérios gerais de classificação e lista de material autorizado de 2027 | Simulação e indicação de materiais |
| Despacho do calendário de 2027 (Diário da República) | Datas no plano de estudo (não usadas na V1) |

Sem estes documentos a simulação de 2027 fica indisponível, com a explicação no ecrã. A descoberta anual (`/bom-aluno/programa` no ExamCrew) deteta-os quando forem publicados, incluindo alterações no mesmo endereço e retificações.

## Inscrições Da Vinci: como acompanhar as concluídas

O Bom Aluno só vê o que acontece em /exercicios/: o convite mostrado e o clique. Um clique não prova que o formulário foi enviado, por isso a aplicação nunca conta inscrições sozinha. O circuito proposto, por decidir com a equipa da Da Vinci:

1. O convite abre o formulário com os parâmetros fixos da campanha (`utm_source=bomaluno`, `utm_medium=treino`, `utm_campaign=<campanha>`), a disciplina (`subject`) e a origem (`origem`: `historico` ao carregar em «Rever» no histórico, `resultado` nos outros casos). Não leva nota, respostas, tema, identificador do aluno nem da tentativa.
2. O formulário da Da Vinci guarda esses parâmetros junto de cada envio. É a única alteração pedida do lado deles.
3. A Da Vinci envia um total por dia e por disciplina (só números, sem nomes nem contactos), por exemplo uma vez por semana.
4. O responsável regista cada total com `php lib/export-relatos.php --inscricao-confirmada=N --disciplina=<id> --dia=AAAA-MM-DD`. O total fica no contador `inscricao_confirmada`, ao lado de `inscricao_vista` e `inscricao_clique`. Uma disciplina que não existe é recusada, para um erro de escrita não perder o total. O quadro com treinos, convites, cliques e inscrições por disciplina sai com `php lib/export-relatos.php --inscricoes` (`--csv` para abrir no Excel).

Falta decidir: o nome da campanha, se a Da Vinci aceita guardar os parâmetros, a periodicidade do total e quem o envia. Sem isso, a medição fica no clique. As métricas só funcionam com `metrics_enabled = true`, que depende da decisão sobre proteção de dados (ver «Decisões e aprovações humanas»).

## Não testável neste ambiente

| Verificação | Motivo |
|---|---|
| Safari (macOS e iOS) | Não existe em Windows |
| Leitor de ecrã real (NVDA, JAWS, VoiceOver) | Não instalado; só a árvore de acessibilidade do navegador |
| Concorrência no servidor MySQL da empresa | Sem acesso; ensaio em MariaDB local |
| Expiração real aos 90 dias | Só com relógio controlado nos testes |
