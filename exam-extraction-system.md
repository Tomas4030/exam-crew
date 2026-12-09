# ExamCrew — Sistema de Extração de Exames Nacionais e Geração de Quizzes

## Documentação Técnica Completa — v1.0

**Autor:** Senior Solutions Architect  
**Audiência:** Junior Developer  
**Data:** Maio 2026  
**Stack Principal:** CrewAI + Next.js + OpenRouter  

---

# 1. Visão Geral do Projeto

## 1.1 Objetivo do Sistema

Construir uma **máquina de processamento** que recebe PDFs de Exames Nacionais portugueses, extrai todo o conteúdo (texto, imagens, fórmulas, gráficos), associa cada imagem à pergunta correta, e produz um ficheiro JSON estruturado que pode ser consumido por qualquer frontend de quiz.

O sistema é dividido em duas partes independentes:

1. **ExamCrew (este projeto):** Pipeline de extração e estruturação — recebe PDFs, processa com agentes AI, devolve JSON.
2. **Quiz App (projeto futuro):** Frontend que consome o JSON via API e apresenta os quizzes aos alunos.

Este documento foca exclusivamente no ExamCrew.

## 1.2 Problema que Resolve

Os Exames Nacionais portugueses estão disponíveis em PDF, mas:

- As perguntas estão misturadas com cabeçalhos, instruções e rodapés.
- As imagens (gráficos, figuras geométricas, tabelas) estão embutidas no PDF sem metadata que as ligue à pergunta.
- Não existe uma forma fácil de transformar estes PDFs em material de estudo interativo.
- Fazer isto manualmente para dezenas de exames é impraticável.

## 1.3 Como o Sistema Vai Funcionar

```
┌──────────────┐     ┌────────────────────────────────────┐     ┌──────────────┐
│              │     │          ExamCrew Pipeline          │     │              │
│   PDF Upload │────▶│                                    │────▶│  JSON Output  │
│   (Next.js)  │     │  ┌──────────┐  ┌───────────────┐  │     │  (structured) │
│              │     │  │ Extractor │  │  Associator   │  │     │              │
└──────────────┘     │  │  Agents   │──│    Agent      │  │     └──────┬───────┘
                     │  └──────────┘  └───────────────┘  │            │
                     │  ┌──────────┐  ┌───────────────┐  │            ▼
                     │  │  Image   │  │   Validator   │  │     ┌──────────────┐
                     │  │  Agent   │──│    Agent      │  │     │  Future API   │
                     │  └──────────┘  └───────────────┘  │     │  (Quiz App)   │
                     └────────────────────────────────────┘     └──────────────┘
```

## 1.4 Fluxo Completo (Passo a Passo)

1. O utilizador faz upload de um PDF de exame via interface Next.js.
2. O backend recebe o PDF e guarda-o num diretório local (ou S3/Cloudflare R2 em produção).
3. O backend chama o pipeline CrewAI.
4. **Agente 1 — PDF Parser:** Usa `PyMuPDF` (fitz) para extrair texto bruto página a página e extrair todas as imagens embutidas, guardando-as com metadata (página, posição x/y, dimensões).
5. **Agente 2 — Question Splitter:** Recebe o texto bruto e usa um LLM (via OpenRouter) para identificar e separar cada pergunta, incluindo sub-perguntas (a, b, c...), grupo de perguntas, e instruções.
6. **Agente 3 — Image Associator:** Usa um modelo com visão (vision model) para analisar cada imagem extraída e associá-la à pergunta correta, baseando-se na posição no PDF e no contexto textual.
7. **Agente 4 — Structurer & Validator:** Recebe todo o output, estrutura o JSON final, valida que todas as perguntas têm os campos obrigatórios, e faz um check de qualidade.
8. O JSON final é guardado e devolvido ao frontend.
9. (Futuro) O JSON é enviado para uma API que alimenta o Quiz App.

---

# 2. Arquitetura

## 2.1 Diagrama de Alto Nível

```
┌─────────────────────────────────────────────────────────────────┐
│                        FRONTEND (Next.js)                        │
│  ┌──────────┐  ┌──────────────┐  ┌───────────────────────────┐ │
│  │  Upload   │  │  Dashboard   │  │   Processing Status       │ │
│  │  Page     │  │  (histórico) │  │   (real-time via SSE)     │ │
│  └────┬─────┘  └──────────────┘  └───────────────────────────┘ │
│       │                                                          │
└───────┼──────────────────────────────────────────────────────────┘
        │ POST /api/exams/upload
        ▼
┌─────────────────────────────────────────────────────────────────┐
│                     BACKEND (Next.js API Routes)                 │
│  ┌──────────────┐  ┌──────────────┐  ┌────────────────────┐    │
│  │ /api/exams/   │  │ /api/exams/  │  │ /api/exams/        │    │
│  │ upload        │  │ [id]/status  │  │ [id]/result        │    │
│  └──────┬───────┘  └──────────────┘  └────────────────────┘    │
│         │                                                        │
└─────────┼────────────────────────────────────────────────────────┘
          │ Spawn background process
          ▼
┌─────────────────────────────────────────────────────────────────┐
│                    CREWAI PIPELINE (Python)                       │
│                                                                   │
│  ┌────────────┐  ┌────────────┐  ┌────────────┐  ┌──────────┐ │
│  │ PDF Parser │─▶│  Question  │─▶│   Image    │─▶│Structurer│ │
│  │   Agent    │  │  Splitter  │  │ Associator │  │Validator │ │
│  └────────────┘  └────────────┘  └────────────┘  └──────────┘ │
│       │                │               │               │         │
│       ▼                ▼               ▼               ▼         │
│  ┌─────────┐    ┌──────────┐   ┌──────────┐    ┌──────────┐   │
│  │Raw Text │    │Questions │   │Image-Q   │    │Final JSON│   │
│  │+ Images │    │  Array   │   │Mappings  │    │          │   │
│  └─────────┘    └──────────┘   └──────────┘    └──────────┘   │
│                                                                   │
│  LLM Provider: OpenRouter (modelos baratos/free)                 │
│  OCR: PyMuPDF + Tesseract (fallback)                             │
│  Vision: Gemma 4 / Llama 4 Maverick (free) ou Gemini Flash      │
│                                                                   │
└─────────────────────────────────────────────────────────────────┘
          │
          ▼
┌─────────────────────────────────────────────────────────────────┐
│                         STORAGE                                   │
│  ┌──────────────┐  ┌──────────────┐  ┌────────────────────┐    │
│  │ /uploads/    │  │ /extracted/  │  │ /output/           │    │
│  │ (PDFs)       │  │ (images)     │  │ (JSON files)       │    │
│  └──────────────┘  └──────────────┘  └────────────────────┘    │
│                                                                   │
│  MVP: Sistema de ficheiros local                                 │
│  Produção: Cloudflare R2 ou AWS S3                               │
│                                                                   │
└─────────────────────────────────────────────────────────────────┘
```

## 2.2 Frontend — Next.js

**Porquê Next.js?**

- Server-side API routes (não precisas de um backend separado para o MVP).
- File-based routing simplifica a estrutura.
- Server Components reduzem JavaScript no cliente.
- Podes facilmente adicionar SSE (Server-Sent Events) para mostrar progresso em tempo real.
- Quando quiseres fazer o Quiz App, já tens a stack familiar.

**O que o frontend faz no MVP:**

- Página de upload com drag & drop.
- Lista de exames processados.
- Status de processamento em tempo real.
- Botão para ver/descarregar o JSON resultante.

**O que o frontend NÃO faz no MVP:**

- Não mostra quizzes (isso é o projeto futuro).
- Não tem autenticação (adicionar depois).
- Não tem gestão de utilizadores.

## 2.3 Backend — Next.js API Routes + Python Child Process

**A decisão arquitetural mais importante deste projeto:**

O Next.js (Node.js) vai servir de "gateway" — recebe o upload, guarda o ficheiro, e chama um **processo Python separado** que corre o pipeline CrewAI.

**Porquê não correr tudo em Python (FastAPI)?**

- Poderias, e é uma alternativa válida. Mas como queres Next.js para a interface, terias dois servidores separados, CORS, deploy separado. No MVP, ter o Next.js como ponto único simplifica tudo.

**Porquê não correr o CrewAI diretamente em Node.js?**

- CrewAI é um framework Python. Não existe versão Node.js. Tens que correr Python.

**Como funciona a comunicação:**

```
Next.js API Route                     Python Script
     │                                      │
     │──── spawn("python", ["run.py"]) ────▶│
     │                                      │
     │◀─── stdout (progress updates) ──────│
     │                                      │
     │◀─── ficheiro JSON no disco ─────────│
     │                                      │
```

Para o MVP, usas `child_process.spawn` do Node.js para chamar o script Python. O script escreve progresso no `stdout` (que o Next.js pode ler e enviar via SSE para o frontend) e escreve o resultado final num ficheiro JSON.

**Alternativa para produção:** Usar uma fila de trabalho (BullMQ com Redis) para não bloquear o servidor. Mais sobre isto na secção de Escalabilidade.

## 2.4 Storage

**MVP:** Sistema de ficheiros local.

```
data/
├── uploads/          # PDFs originais
│   └── exam_abc123.pdf
├── extracted/        # Imagens extraídas dos PDFs
│   └── exam_abc123/
│       ├── page_1_img_0.png
│       ├── page_1_img_1.png
│       └── page_3_img_0.png
└── output/           # JSON final
    └── exam_abc123.json
```

**Porquê ficheiros locais no MVP:**

- Zero configuração.
- Não precisas de conta AWS/GCP.
- Funciona em qualquer máquina.
- Fácil de inspecionar e debug.

**Produção:** Cloudflare R2 (compatível com S3, mais barato que AWS S3, sem custos de egress). As imagens extraídas precisam de URL público para serem referenciadas no JSON.

## 2.5 Database

**MVP:** Não precisa de base de dados. Um ficheiro `jobs.json` na raiz do projeto guarda o estado dos processamentos.

```json
{
  "exam_abc123": {
    "id": "exam_abc123",
    "filename": "mat_2023_1fase.pdf",
    "status": "completed",
    "created_at": "2026-05-18T10:30:00Z",
    "completed_at": "2026-05-18T10:32:15Z",
    "output_path": "output/exam_abc123.json",
    "error": null
  }
}
```

**Produção:** SQLite (via Prisma ou Drizzle) ou PostgreSQL se a escala justificar. O schema está na secção 4.

## 2.6 OCR e Extração de PDF

**Ferramenta principal:** `PyMuPDF` (pacote Python `fitz`).

**Porquê PyMuPDF e não outras alternativas:**

| Ferramenta | Prós | Contras | Veredicto |
|---|---|---|---|
| PyMuPDF (fitz) | Rápido, extrai texto E imagens com posição, open-source | API verbosa | **Escolha principal** |
| pdf2image + Tesseract | Bom para PDFs scanned | Lento, impreciso com fórmulas | Fallback para scans |
| pdfplumber | Bom para tabelas | Não extrai imagens bem | Complementar |
| Adobe PDF Extract API | Excelente qualidade | Pago, $0.05/página | Demasiado caro para MVP |
| Docling (IBM) | Integração CrewAI | Pesado, complexo | Alternativa futura |
| Mistral OCR (via OpenRouter) | Excelente para scans | Pago via API | Alternativa para produção |

**O que PyMuPDF faz bem:**

- Extrai texto com posição (x, y) na página — essencial para associar imagens a perguntas.
- Extrai imagens embutidas com a bounding box (posição e tamanho).
- É rápido (processa um PDF de 20 páginas em <2 segundos).
- É gratuito e open-source.

**O que PyMuPDF NÃO faz bem:**

- Fórmulas matemáticas complexas (LaTeX) — ficam como texto ilegível ou imagem.
- PDFs scanned (imagem em vez de texto) — precisa de OCR.

**Estratégia para fórmulas:**

Para exames de Matemática e Física, as fórmulas são frequentemente imagens no PDF. O Image Associator Agent vai tratar estas como imagens associadas à pergunta. Não tentas converter para LaTeX no MVP — é um problema complexo que não precisa de ser resolvido agora.

## 2.7 Modelos AI — A Decisão Mais Importante para o Teu Orçamento

### Estratégia de Modelos por Camada

O sistema não precisa do mesmo modelo para tudo. Usa modelos diferentes para tarefas diferentes:

| Tarefa | Necessidade | Modelo Recomendado (Free/Barato) | Custo Estimado |
|---|---|---|---|
| Question Splitting | Boa compreensão de texto, seguir instruções | `deepseek/deepseek-v4-flash:free` ou `google/gemma-4-26b-a4b-it:free` | $0.00 |
| Image Analysis | Vision model para descrever imagens | `meta-llama/llama-4-maverick:free` (suporta vision) ou `google/gemini-2.5-flash-lite` (~$0.02/M tokens) | $0.00 - $0.01 |
| JSON Structuring | Seguir schema, output estruturado | `deepseek/deepseek-v4-flash:free` | $0.00 |
| Validation | Verificar completude | `mistral/mistral-small-3.1:free` | $0.00 |

### Configuração OpenRouter no CrewAI

```python
# Ficheiro: src/config.py
import os

# OpenRouter é compatível com a API OpenAI
# CrewAI usa LiteLLM internamente, que suporta OpenRouter

os.environ["OPENAI_API_BASE"] = "https://openrouter.ai/api/v1"
os.environ["OPENAI_API_KEY"] = os.getenv("OPENROUTER_API_KEY")

# Modelos por tarefa
MODELS = {
    "text_extraction": "openrouter/deepseek/deepseek-v4-flash:free",
    "vision": "openrouter/meta-llama/llama-4-maverick:free",
    "structuring": "openrouter/deepseek/deepseek-v4-flash:free",
    "validation": "openrouter/mistral/mistral-small-3.1:free",
    
    # Modelos pagos baratos como fallback
    "text_extraction_paid": "openrouter/google/gemini-2.5-flash-lite",  # ~$0.02/M input
    "vision_paid": "openrouter/google/gemini-2.5-flash",  # ~$0.15/M input
}
```

### Limites dos Modelos Free

**ATENÇÃO — isto é crítico:**

- Modelos free no OpenRouter têm limite de **~20 requests/minuto** e **~200 requests/dia** por conta sem créditos.
- Se depositares $10 no OpenRouter, os limites sobem para ~1000 requests/dia.
- Para desenvolvimento e testes, os limites free são suficientes (vais processar poucos PDFs por dia).
- Para produção, **obrigatoriamente** usa modelos pagos (mas os baratos como Gemini Flash Lite custam cêntimos).

### Custo Estimado por Exame

Um exame típico tem ~20 páginas, ~30 perguntas, ~10 imagens.

| Operação | Tokens (estimativa) | Custo (free) | Custo (pago barato) |
|---|---|---|---|
| Extrair e splitar perguntas | ~8K input, ~4K output | $0.00 | ~$0.002 |
| Analisar 10 imagens | ~20K input, ~3K output | $0.00 | ~$0.005 |
| Estruturar JSON | ~6K input, ~8K output | $0.00 | ~$0.003 |
| Validação | ~10K input, ~2K output | $0.00 | ~$0.001 |
| **Total por exame** | | **$0.00** | **~$0.01** |

Processar 100 exames com modelos pagos baratos custa aproximadamente $1. Isto é extremamente barato.

## 2.8 Pipeline CrewAI — Arquitetura dos Agentes

```
┌─────────────────────────────────────────────────┐
│                  CrewAI Crew                      │
│                                                   │
│  Process: Sequential                              │
│  Manager: None (não precisa para sequential)      │
│                                                   │
│  ┌───────────────────────────────────────────┐   │
│  │ Task 1: extract_content                    │   │
│  │ Agent: pdf_parser_agent                    │   │
│  │ Tool: PyMuPDFTool (custom)                 │   │
│  │ Output: raw text + image metadata          │   │
│  └─────────────────┬─────────────────────────┘   │
│                    │                               │
│  ┌─────────────────▼─────────────────────────┐   │
│  │ Task 2: split_questions                    │   │
│  │ Agent: question_splitter_agent             │   │
│  │ LLM: deepseek-v4-flash (free)             │   │
│  │ Output: array of questions                 │   │
│  └─────────────────┬─────────────────────────┘   │
│                    │                               │
│  ┌─────────────────▼─────────────────────────┐   │
│  │ Task 3: associate_images                   │   │
│  │ Agent: image_associator_agent              │   │
│  │ LLM: llama-4-maverick (free, vision)      │   │
│  │ Tool: VisionAnalysisTool (custom)          │   │
│  │ Output: question-image mappings            │   │
│  └─────────────────┬─────────────────────────┘   │
│                    │                               │
│  ┌─────────────────▼─────────────────────────┐   │
│  │ Task 4: structure_and_validate             │   │
│  │ Agent: structurer_agent                    │   │
│  │ LLM: deepseek-v4-flash (free)             │   │
│  │ Output: validated JSON                     │   │
│  └───────────────────────────────────────────┘   │
│                                                   │
└─────────────────────────────────────────────────┘
```

**Porquê `Sequential` e não `Hierarchical`?**

- No processo sequential, cada tarefa recebe o output da anterior. É previsível e fácil de debugar.
- O processo hierarchical precisa de um "manager agent" que decide quem faz o quê — adiciona complexidade e custo de tokens sem benefício aqui, porque a ordem das tarefas é sempre a mesma.
- Em produção, se quiseres paralelizar (ex: analisar imagens em paralelo), podes usar CrewAI Flows.

## 2.9 Estrutura de Pastas do Projeto

```
exam-crew/
├── .env                          # Variáveis de ambiente (NUNCA no git)
├── .env.example                  # Template das variáveis
├── .gitignore
├── package.json                  # Dependências Next.js
├── next.config.js
├── tsconfig.json
│
├── src/                          # Código Next.js (frontend + API)
│   ├── app/
│   │   ├── layout.tsx
│   │   ├── page.tsx              # Página principal
│   │   ├── upload/
│   │   │   └── page.tsx          # Página de upload
│   │   ├── exams/
│   │   │   ├── page.tsx          # Lista de exames
│   │   │   └── [id]/
│   │   │       └── page.tsx      # Detalhe de um exame
│   │   └── api/
│   │       └── exams/
│   │           ├── upload/
│   │           │   └── route.ts  # POST — recebe PDF
│   │           ├── [id]/
│   │           │   ├── status/
│   │           │   │   └── route.ts  # GET — SSE de progresso
│   │           │   └── result/
│   │           │       └── route.ts  # GET — devolve JSON
│   │           └── route.ts      # GET — lista exames
│   ├── components/
│   │   ├── UploadDropzone.tsx
│   │   ├── ExamList.tsx
│   │   ├── ProcessingStatus.tsx
│   │   └── JsonViewer.tsx
│   └── lib/
│       ├── storage.ts            # Funções de leitura/escrita ficheiros
│       ├── process.ts            # Spawnar processo Python
│       └── types.ts              # TypeScript types partilhados
│
├── pipeline/                     # Código Python (CrewAI)
│   ├── pyproject.toml            # Dependências Python (usa uv)
│   ├── .python-version           # Ex: 3.12
│   ├── src/
│   │   ├── __init__.py
│   │   ├── config.py             # Configuração de modelos e paths
│   │   ├── main.py               # Entry point do pipeline
│   │   ├── crew.py               # Definição da Crew
│   │   ├── agents/
│   │   │   ├── __init__.py
│   │   │   ├── pdf_parser.py
│   │   │   ├── question_splitter.py
│   │   │   ├── image_associator.py
│   │   │   └── structurer.py
│   │   ├── tasks/
│   │   │   ├── __init__.py
│   │   │   ├── extract_content.py
│   │   │   ├── split_questions.py
│   │   │   ├── associate_images.py
│   │   │   └── structure_validate.py
│   │   ├── tools/
│   │   │   ├── __init__.py
│   │   │   ├── pdf_extractor.py  # PyMuPDF wrapper
│   │   │   └── vision_tool.py    # Análise de imagens
│   │   ├── schemas/
│   │   │   ├── __init__.py
│   │   │   └── exam.py           # Pydantic models
│   │   └── utils/
│   │       ├── __init__.py
│   │       ├── progress.py       # Reportar progresso via stdout
│   │       └── image_utils.py    # Redimensionar, converter imagens
│   └── config/
│       ├── agents.yaml           # Definição YAML dos agentes
│       └── tasks.yaml            # Definição YAML das tarefas
│
├── data/                         # Dados (no .gitignore)
│   ├── uploads/
│   ├── extracted/
│   └── output/
│
└── tests/
    ├── pipeline/
    │   ├── test_pdf_extractor.py
    │   ├── test_question_splitter.py
    │   └── test_crew.py
    └── sample_exams/             # PDFs de teste (no .gitignore)
        └── mat_2023_1fase.pdf
```

---

# 3. Fases de Desenvolvimento

## Fase 0 — Setup do Ambiente (Dia 1)

### Objetivo

Ter o ambiente de desenvolvimento configurado e funcional: Node.js para Next.js, Python com CrewAI, e o OpenRouter a funcionar.

### Tarefas (por ordem)

**Tarefa 0.1 — Instalar ferramentas base**

```bash
# Node.js (usa nvm para gerir versões)
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.0/install.sh | bash
nvm install 22
nvm use 22

# Python (usa pyenv + uv)
curl -LsSf https://astral.sh/uv/install.sh | sh

# Verificar
node --version   # >= 22.x
uv --version     # >= 0.6.x
```

**Tarefa 0.2 — Criar o projeto Next.js**

```bash
npx create-next-app@latest exam-crew --typescript --tailwind --eslint --app --src-dir
cd exam-crew
```

**Tarefa 0.3 — Inicializar o pipeline Python (dentro do projeto)**

```bash
mkdir pipeline
cd pipeline

# Criar projeto Python com uv
uv init --name exam-pipeline

# Instalar dependências
uv add crewai crewai-tools pymupdf pillow pydantic python-dotenv

# Verificar
uv run python -c "import crewai; print(crewai.__version__)"
```

**Tarefa 0.4 — Configurar OpenRouter**

1. Vai a [openrouter.ai](https://openrouter.ai) e cria uma conta.
2. Vai a "Keys" e cria uma API key.
3. Cria o ficheiro `.env` na raiz do projeto:

```env
# .env
OPENROUTER_API_KEY=sk-or-v1-xxxxxxxxxxxxxxxxxxxxxxxx

# Não precisa de OPENAI_API_KEY se usares OpenRouter
# CrewAI usa LiteLLM que suporta OpenRouter nativamente
```

4. Cria `.env.example` (este vai para o git):

```env
# .env.example
OPENROUTER_API_KEY=sk-or-v1-your-key-here
```

5. Adiciona ao `.gitignore`:

```
.env
data/
*.pdf
```

**Tarefa 0.5 — Testar a comunicação com OpenRouter**

```python
# pipeline/test_openrouter.py
import os
from dotenv import load_dotenv
import httpx

load_dotenv()

response = httpx.post(
    "https://openrouter.ai/api/v1/chat/completions",
    headers={
        "Authorization": f"Bearer {os.getenv('OPENROUTER_API_KEY')}",
        "Content-Type": "application/json",
    },
    json={
        "model": "deepseek/deepseek-v4-flash:free",
        "messages": [{"role": "user", "content": "Diz 'olá' em português."}],
    },
    timeout=30.0,
)

print(response.json()["choices"][0]["message"]["content"])
```

```bash
cd pipeline
uv run python test_openrouter.py
```

Se vires uma resposta em português, o OpenRouter está a funcionar.

**Tarefa 0.6 — Testar o CrewAI com OpenRouter**

```python
# pipeline/test_crewai.py
import os
from dotenv import load_dotenv

load_dotenv()

os.environ["OPENAI_API_BASE"] = "https://openrouter.ai/api/v1"
os.environ["OPENAI_API_KEY"] = os.getenv("OPENROUTER_API_KEY")

from crewai import Agent, Task, Crew

agent = Agent(
    role="Assistente de Teste",
    goal="Responder a perguntas simples",
    backstory="Tu és um assistente de teste para verificar que o sistema funciona.",
    llm="openrouter/deepseek/deepseek-v4-flash:free",
    verbose=True,
)

task = Task(
    description="Diz 'O CrewAI está a funcionar!' e nada mais.",
    expected_output="Uma frase simples confirmando que funciona.",
    agent=agent,
)

crew = Crew(agents=[agent], tasks=[task], verbose=True)
result = crew.kickoff()
print(f"\nResultado: {result}")
```

### O que pode correr mal

| Problema | Causa provável | Solução |
|---|---|---|
| `ModuleNotFoundError: crewai` | Não instalaste no ambiente certo | Usa `uv run python` em vez de `python` |
| `401 Unauthorized` do OpenRouter | API key errada ou não definida | Verifica `.env` e que estás a carregar com `load_dotenv()` |
| `429 Rate Limit` | Demasiados requests | Espera 1 minuto ou deposita $10 no OpenRouter |
| `Connection refused` | Firewall ou proxy | Testa com `curl https://openrouter.ai/api/v1/models` |
| CrewAI não encontra modelo | Prefixo errado | Usa `openrouter/` antes do modelo, ex: `openrouter/deepseek/deepseek-v4-flash:free` |

### Como validar

- [ ] `node --version` devolve >= 22
- [ ] `uv run python -c "import crewai"` não dá erro
- [ ] `test_openrouter.py` imprime resposta em português
- [ ] `test_crewai.py` imprime "O CrewAI está a funcionar!"
- [ ] Pasta `data/` com subpastas `uploads/`, `extracted/`, `output/` criadas
- [ ] `.env` existe e não está no git

---

## Fase 1 — Extração de PDF (Dias 2-4)

### Objetivo

Criar a ferramenta (tool) custom que extrai texto e imagens de PDFs com posição, e o primeiro agente CrewAI que a usa.

### Porquê começar aqui

Tudo depende de conseguir extrair conteúdo do PDF. Se esta parte não funcionar, nada mais funciona. Começar aqui permite validar a qualidade da extração antes de construir os agentes AI mais complexos.

### Tarefa 1.1 — Criar o PDF Extractor Tool

```python
# pipeline/src/tools/pdf_extractor.py
"""
Tool custom para extrair texto e imagens de PDFs usando PyMuPDF.

NOTA IMPORTANTE: Esta tool NÃO é um agente AI. É uma ferramenta Python pura
que o agente AI vai usar. A tool faz o trabalho "mecânico" de extrair dados.
O agente AI depois interpreta esses dados.
"""

import fitz  # PyMuPDF
import os
import json
from pathlib import Path
from typing import Any
from crewai.tools import BaseTool
from pydantic import BaseModel, Field


class PDFExtractorInput(BaseModel):
    """Input schema para o PDF Extractor."""
    pdf_path: str = Field(description="Caminho absoluto para o ficheiro PDF")
    output_dir: str = Field(description="Diretório onde guardar as imagens extraídas")


class PDFExtractorTool(BaseTool):
    name: str = "pdf_extractor"
    description: str = (
        "Extrai texto e imagens de um ficheiro PDF. "
        "Devolve o texto com posição por página e metadata das imagens extraídas. "
        "As imagens são guardadas no output_dir."
    )
    args_schema: type[BaseModel] = PDFExtractorInput

    def _run(self, pdf_path: str, output_dir: str) -> str:
        """
        Extrai conteúdo do PDF.
        
        Returns:
            JSON string com a estrutura:
            {
                "pages": [
                    {
                        "page_number": 1,
                        "text": "texto da página...",
                        "text_blocks": [
                            {
                                "text": "bloco de texto",
                                "bbox": [x0, y0, x1, y1],
                                "block_type": "text"
                            }
                        ],
                        "images": [
                            {
                                "image_id": "page_1_img_0",
                                "filename": "page_1_img_0.png",
                                "path": "/full/path/page_1_img_0.png",
                                "bbox": [x0, y0, x1, y1],
                                "width": 400,
                                "height": 300
                            }
                        ]
                    }
                ],
                "total_pages": 20,
                "total_images": 10
            }
        """
        os.makedirs(output_dir, exist_ok=True)
        
        doc = fitz.open(pdf_path)
        result = {"pages": [], "total_pages": len(doc), "total_images": 0}
        
        for page_num in range(len(doc)):
            page = doc[page_num]
            page_data = {
                "page_number": page_num + 1,
                "text": page.get_text("text"),
                "text_blocks": [],
                "images": [],
            }
            
            # Extrair blocos de texto com posição
            blocks = page.get_text("dict")["blocks"]
            for block in blocks:
                if block["type"] == 0:  # Texto
                    block_text = ""
                    for line in block["lines"]:
                        for span in line["spans"]:
                            block_text += span["text"]
                        block_text += "\n"
                    
                    page_data["text_blocks"].append({
                        "text": block_text.strip(),
                        "bbox": list(block["bbox"]),
                        "block_type": "text",
                    })
                    
                elif block["type"] == 1:  # Imagem
                    img_index = len(page_data["images"])
                    img_id = f"page_{page_num + 1}_img_{img_index}"
                    img_filename = f"{img_id}.png"
                    img_path = os.path.join(output_dir, img_filename)
                    
                    # Extrair imagem
                    try:
                        # Método 1: Extrair do bloco
                        xref = block.get("image", None)
                        if xref:
                            img_data = doc.extract_image(xref)
                            if img_data:
                                with open(img_path, "wb") as f:
                                    f.write(img_data["image"])
                        else:
                            # Método 2: Render da área como imagem
                            clip = fitz.Rect(block["bbox"])
                            mat = fitz.Matrix(2, 2)  # 2x zoom para qualidade
                            pix = page.get_pixmap(matrix=mat, clip=clip)
                            pix.save(img_path)
                        
                        page_data["images"].append({
                            "image_id": img_id,
                            "filename": img_filename,
                            "path": os.path.abspath(img_path),
                            "bbox": list(block["bbox"]),
                            "width": int(block["bbox"][2] - block["bbox"][0]),
                            "height": int(block["bbox"][3] - block["bbox"][1]),
                            "page": page_num + 1,
                        })
                        result["total_images"] += 1
                        
                    except Exception as e:
                        # Se falhar a extração, tenta render da área
                        try:
                            clip = fitz.Rect(block["bbox"])
                            mat = fitz.Matrix(2, 2)
                            pix = page.get_pixmap(matrix=mat, clip=clip)
                            pix.save(img_path)
                            
                            page_data["images"].append({
                                "image_id": img_id,
                                "filename": img_filename,
                                "path": os.path.abspath(img_path),
                                "bbox": list(block["bbox"]),
                                "width": pix.width,
                                "height": pix.height,
                                "page": page_num + 1,
                                "note": "extracted_via_render",
                            })
                            result["total_images"] += 1
                        except Exception as e2:
                            page_data["images"].append({
                                "image_id": img_id,
                                "filename": None,
                                "error": str(e2),
                                "bbox": list(block["bbox"]),
                                "page": page_num + 1,
                            })
            
            result["pages"].append(page_data)
        
        doc.close()
        return json.dumps(result, ensure_ascii=False)
```

**Porquê esta estrutura:**

- Cada imagem tem `bbox` (bounding box) — as coordenadas [x0, y0, x1, y1] na página. Isto é **essencial** para depois associar a imagem à pergunta correta: se a imagem está entre a pergunta 3 e a pergunta 4, pertence à pergunta 3.
- O `page_number` permite correlacionar com o texto.
- O fallback de render garante que mesmo imagens problemáticas são capturadas.

### Tarefa 1.2 — Testar a extração com um PDF real

```python
# pipeline/test_extraction.py
import json
from src.tools.pdf_extractor import PDFExtractorTool

tool = PDFExtractorTool()

# Testa com um exame real
result_json = tool._run(
    pdf_path="../data/uploads/mat_2023_1fase.pdf",
    output_dir="../data/extracted/test_extraction/"
)

result = json.loads(result_json)
print(f"Total de páginas: {result['total_pages']}")
print(f"Total de imagens: {result['total_images']}")

# Ver o texto da primeira página
print("\n--- Página 1 ---")
print(result["pages"][0]["text"][:500])

# Ver imagens extraídas
for page in result["pages"]:
    for img in page["images"]:
        print(f"  Imagem: {img['image_id']} | Página: {img.get('page')} | BBox: {img['bbox']}")
```

**O que verificar:**

- O texto é legível e está na ordem correta?
- As imagens foram extraídas (verifica a pasta `extracted/`)?
- Os bounding boxes fazem sentido (x0 < x1, y0 < y1)?
- Imagens de gráficos e figuras geométricas estão nítidas?

### Tarefa 1.3 — Criar o PDF Parser Agent

```python
# pipeline/src/agents/pdf_parser.py
from crewai import Agent
from src.tools.pdf_extractor import PDFExtractorTool
from src.config import MODELS


def create_pdf_parser_agent() -> Agent:
    return Agent(
        role="Especialista em Extração de PDFs",
        goal=(
            "Extrair todo o conteúdo de um PDF de exame nacional, "
            "incluindo texto completo e todas as imagens, "
            "preservando a ordem e posição de cada elemento."
        ),
        backstory=(
            "Tu és um especialista em processamento de documentos PDF. "
            "Tens anos de experiência a extrair conteúdo de exames nacionais "
            "portugueses. Sabes que os PDFs de exames contêm texto, imagens "
            "(gráficos, figuras geométricas, tabelas), fórmulas, e instruções. "
            "O teu trabalho é garantir que NADA é perdido na extração."
        ),
        tools=[PDFExtractorTool()],
        llm=MODELS["text_extraction"],
        verbose=True,
        allow_delegation=False,  # Este agente trabalha sozinho
    )
```

```yaml
# pipeline/config/agents.yaml (alternativa YAML — podes usar qualquer um)
pdf_parser_agent:
  role: "Especialista em Extração de PDFs"
  goal: >
    Extrair todo o conteúdo de um PDF de exame nacional, incluindo texto
    completo e todas as imagens, preservando a ordem e posição de cada elemento.
  backstory: >
    Tu és um especialista em processamento de documentos PDF. Tens anos de
    experiência a extrair conteúdo de exames nacionais portugueses. Sabes que
    os PDFs de exames contêm texto, imagens (gráficos, figuras geométricas,
    tabelas), fórmulas, e instruções. O teu trabalho é garantir que NADA é
    perdido na extração.
  allow_delegation: false
```

### Tarefa 1.4 — Criar a Task de extração

```python
# pipeline/src/tasks/extract_content.py
from crewai import Task
from src.agents.pdf_parser import create_pdf_parser_agent


def create_extraction_task(pdf_path: str, output_dir: str) -> Task:
    return Task(
        description=(
            f"Extrai TODO o conteúdo do PDF localizado em '{pdf_path}'. "
            f"Usa a ferramenta pdf_extractor com os seguintes parâmetros:\n"
            f"- pdf_path: {pdf_path}\n"
            f"- output_dir: {output_dir}\n\n"
            f"Após a extração, analisa o resultado e reporta:\n"
            f"1. Quantas páginas tem o exame\n"
            f"2. Quantas imagens foram extraídas\n"
            f"3. Se o texto parece completo e legível\n"
            f"4. Se há páginas que parecem ser scans (sem texto extraível)"
        ),
        expected_output=(
            "O JSON completo retornado pela ferramenta pdf_extractor, "
            "seguido de um breve resumo da qualidade da extração."
        ),
        agent=create_pdf_parser_agent(),
    )
```

### O que pode correr mal

| Problema | Causa | Solução |
|---|---|---|
| Imagens não extraídas | PDF usa formato de imagem inline (não embutida) | Usar `page.get_images()` em vez de apenas blocos tipo 1 |
| Texto vem desordenado | PDF tem layout em colunas | Usar `page.get_text("blocks")` e ordenar por posição y |
| Texto vem com caracteres estranhos | Font encoding issue | Testar com `page.get_text("rawdict")` para ver os fonts |
| Imagens duplicadas | Mesmo xref referenciado múltiplas vezes | Manter set de xrefs já processados |
| Erro "image too small" | Imagens decorativas (linhas, bullets) | Filtrar imagens < 50x50 pixels |

### Como validar

- [ ] A extração de texto cobre todas as páginas
- [ ] Todas as imagens relevantes estão na pasta `extracted/`
- [ ] As bounding boxes são coerentes
- [ ] O JSON de output é válido (parseia sem erros)
- [ ] O agente CrewAI consegue chamar a tool e receber o resultado

### Checklist final da Fase 1

- [ ] `PDFExtractorTool` extrai texto e imagens corretamente
- [ ] Testado com pelo menos 3 PDFs diferentes (Matemática, Português, FQ)
- [ ] Edge cases tratados (PDFs scanned, PDFs com tabelas)
- [ ] Agente `pdf_parser_agent` criado e funcional
- [ ] Task `extract_content` criada e testada isoladamente

---

## Fase 2 — Separação de Perguntas (Dias 5-8)

### Objetivo

Criar o agente que recebe o texto bruto extraído e usa AI (LLM) para identificar e separar cada pergunta individual, incluindo sub-perguntas, grupo, tipo (escolha múltipla vs. desenvolvimento), e cotação.

### Porquê esta é a fase mais crítica

Se as perguntas não forem bem separadas, o quiz não funciona. Esta é a parte onde o LLM tem o trabalho mais importante: entender a estrutura do exame.

### Tarefa 2.1 — Estudar a estrutura dos exames

Antes de escrever código, analisa manualmente 3-5 exames. Os exames nacionais portugueses seguem padrões:

**Estrutura típica de um exame:**

```
CABEÇALHO (nome do exame, data, duração, instruções)

GRUPO I (normalmente escolha múltipla)
  1. [pergunta]
     (A) opção
     (B) opção
     (C) opção
     (D) opção
  
  2. [pergunta com referência a imagem]
     Observa o gráfico seguinte.
     [IMAGEM]
     (A) opção
     ...

GRUPO II (normalmente desenvolvimento)
  1. [enunciado longo com contexto]
     1.1. [sub-pergunta]
     1.2. [sub-pergunta]
     1.3. [sub-pergunta com referência a imagem]
     
  2. [outro enunciado]
     [IMAGEM]
     2.1. ...

COTAÇÕES (tabela no final com pontos por pergunta)
FORMULÁRIO (fórmulas fornecidas — comum em Matemática e FQ)
```

**Padrões a reconhecer:**

- Numeração: `1.`, `2.`, `1.1.`, `1.2.`, `a)`, `b)`, `(A)`, `(B)`
- Grupos: `GRUPO I`, `Grupo II`, etc.
- Instruções: "Selecione a opção correta", "Apresente todos os cálculos"
- Referências a imagens: "Observa a figura", "Analisa o gráfico", "Na tabela seguinte"
- Cotações: geralmente no final ou entre parênteses

### Tarefa 2.2 — Definir o schema de output

```python
# pipeline/src/schemas/exam.py
from pydantic import BaseModel, Field
from typing import Optional
from enum import Enum


class QuestionType(str, Enum):
    MULTIPLE_CHOICE = "multiple_choice"
    OPEN_ANSWER = "open_answer"
    TRUE_FALSE = "true_false"
    MATCHING = "matching"
    FILL_BLANK = "fill_blank"


class Option(BaseModel):
    """Uma opção de escolha múltipla."""
    label: str = Field(description="Ex: 'A', 'B', 'C', 'D'")
    text: str = Field(description="Texto da opção")


class ImageReference(BaseModel):
    """Referência a uma imagem associada à pergunta."""
    image_id: str = Field(description="ID da imagem (ex: page_1_img_0)")
    filename: str = Field(description="Nome do ficheiro da imagem")
    description: Optional[str] = Field(
        default=None,
        description="Descrição do que a imagem mostra (gerada por AI)"
    )
    context: Optional[str] = Field(
        default=None,
        description="Como a imagem é referenciada na pergunta"
    )


class Question(BaseModel):
    """Uma pergunta individual do exame."""
    id: str = Field(description="ID único (ex: 'g1_q1', 'g2_q3_1')")
    group: str = Field(description="Grupo do exame (ex: 'Grupo I')")
    number: str = Field(description="Número da pergunta (ex: '1', '3.2')")
    question_type: QuestionType
    statement: str = Field(description="Enunciado completo da pergunta")
    context: Optional[str] = Field(
        default=None,
        description="Contexto partilhado (texto que precede sub-perguntas)"
    )
    options: Optional[list[Option]] = Field(
        default=None,
        description="Opções de escolha múltipla (se aplicável)"
    )
    correct_answer: Optional[str] = Field(
        default=None,
        description="Resposta correta (se disponível nas soluções)"
    )
    points: Optional[float] = Field(
        default=None,
        description="Cotação da pergunta"
    )
    images: list[ImageReference] = Field(
        default_factory=list,
        description="Imagens associadas a esta pergunta"
    )
    page_numbers: list[int] = Field(
        default_factory=list,
        description="Páginas do PDF onde esta pergunta aparece"
    )
    parent_question_id: Optional[str] = Field(
        default=None,
        description="ID da pergunta-mãe (para sub-perguntas)"
    )


class ExamMetadata(BaseModel):
    """Metadata do exame."""
    subject: str = Field(description="Disciplina (ex: 'Matemática A')")
    year: int = Field(description="Ano do exame")
    phase: str = Field(description="Fase (ex: '1ª Fase', '2ª Fase')")
    exam_code: Optional[str] = Field(
        default=None,
        description="Código do exame (ex: '635')"
    )
    duration_minutes: Optional[int] = Field(default=None)
    total_points: Optional[float] = Field(default=None)


class ExamOutput(BaseModel):
    """Output final completo do processamento de um exame."""
    metadata: ExamMetadata
    questions: list[Question]
    formulary: Optional[str] = Field(
        default=None,
        description="Formulário fornecido no exame (se existir)"
    )
    total_questions: int
    total_images: int
    processing_notes: list[str] = Field(
        default_factory=list,
        description="Notas sobre o processamento (avisos, problemas)"
    )
```

### Tarefa 2.3 — Criar o Question Splitter Agent

```python
# pipeline/src/agents/question_splitter.py
from crewai import Agent
from src.config import MODELS


def create_question_splitter_agent() -> Agent:
    return Agent(
        role="Especialista em Análise de Exames Nacionais Portugueses",
        goal=(
            "Analisar o texto bruto extraído de um exame nacional e separar "
            "cada pergunta individual, identificando grupo, número, tipo, "
            "enunciado, opções, e referências a imagens."
        ),
        backstory=(
            "Tu és um professor com 20 anos de experiência em exames nacionais "
            "portugueses. Conheces perfeitamente a estrutura: Grupos (I, II, III), "
            "perguntas numeradas (1., 2., etc.), sub-perguntas (1.1., 1.2.), "
            "opções de escolha múltipla ((A), (B), (C), (D)), e referências a "
            "imagens ('Observa o gráfico', 'Na figura seguinte'). "
            "Sabes distinguir instruções gerais do enunciado de cada pergunta. "
            "Sabes que as cotações normalmente estão no final do exame."
        ),
        llm=MODELS["text_extraction"],
        verbose=True,
        allow_delegation=False,
    )
```

### Tarefa 2.4 — Criar a Task de separação

```python
# pipeline/src/tasks/split_questions.py
from crewai import Task
from src.agents.question_splitter import create_question_splitter_agent


def create_split_task(extracted_content: str) -> Task:
    return Task(
        description=f"""
Analisa o seguinte texto extraído de um exame nacional e separa cada pergunta.

REGRAS OBRIGATÓRIAS:
1. Identifica TODOS os grupos do exame (Grupo I, II, III, etc.)
2. Para cada grupo, identifica TODAS as perguntas
3. Para perguntas com sub-perguntas (1.1, 1.2, etc.), trata cada sub-pergunta como uma pergunta separada, mas indica o parent_question_id
4. Identifica o tipo: multiple_choice se tem opções (A)(B)(C)(D), open_answer se pede desenvolvimento
5. Se a pergunta refere uma imagem ("Observa o gráfico", "Na figura", "Analisa a tabela"), indica no campo images_referenced: ["descrição da referência"]
6. Extrai as cotações se estiverem disponíveis
7. IGNORA: cabeçalhos, instruções gerais, rodapés, "Bom Trabalho", "FIM", etc.
8. Se existir um formulário no final, extrai-o separadamente

TEXTO EXTRAÍDO:
{extracted_content}

OUTPUT OBRIGATÓRIO:
Devolve um JSON válido com a estrutura exacta especificada. Cada pergunta deve ter:
- id: formato "g[grupo]_q[numero]" (ex: "g1_q1", "g2_q3_2" para sub-pergunta)
- group: nome do grupo
- number: número da pergunta
- question_type: "multiple_choice" ou "open_answer"
- statement: enunciado completo
- options: array de opções (se multiple_choice)
- points: cotação (se disponível)
- images_referenced: lista de referências textuais a imagens
- page_numbers: páginas onde aparece
- parent_question_id: id da pergunta-mãe (se sub-pergunta)
""",
        expected_output=(
            "Um JSON válido contendo um array de perguntas separadas, "
            "cada uma com todos os campos obrigatórios preenchidos."
        ),
        agent=create_question_splitter_agent(),
        output_json=True,  # Força output em JSON
    )
```

### Edge Cases Importantes

**1. Perguntas que se estendem por múltiplas páginas:**

O texto bruto pode ter uma pergunta que começa na página 3 e continua na página 4. O LLM precisa de entender que é a mesma pergunta. A prompt inclui instruções para não partir perguntas no meio.

**2. Contexto partilhado entre sub-perguntas:**

```
2. Considere a função f definida por f(x) = 2x³ - 3x + 1.
   2.1. Determine f'(x).
   2.2. Determine os zeros de f'.
   2.3. Estude f quanto à monotonia.
```

Aqui, "Considere a função f..." é contexto partilhado. As sub-perguntas 2.1, 2.2 e 2.3 precisam desse contexto. O schema tem o campo `context` para isto.

**3. Tabelas de cotações:**

Geralmente na última página. Exemplo: "Grupo I: 1-50pts, 2-50pts...". O agente precisa de parsear isto e associar a cada pergunta.

**4. Formulários:**

Em Matemática e FQ, o exame inclui um formulário. Isto NÃO é uma pergunta — deve ser extraído separadamente.

### Como validar

Cria um script de validação:

```python
# pipeline/test_splitter.py
import json

def validate_questions(questions_json: str) -> list[str]:
    """Valida o output do question splitter. Retorna lista de erros."""
    errors = []
    
    try:
        data = json.loads(questions_json)
    except json.JSONDecodeError as e:
        return [f"JSON inválido: {e}"]
    
    if not isinstance(data, list):
        return ["Output deve ser um array de perguntas"]
    
    seen_ids = set()
    for i, q in enumerate(data):
        # ID único
        if q.get("id") in seen_ids:
            errors.append(f"Pergunta {i}: ID duplicado '{q.get('id')}'")
        seen_ids.add(q.get("id"))
        
        # Campos obrigatórios
        for field in ["id", "group", "number", "question_type", "statement"]:
            if not q.get(field):
                errors.append(f"Pergunta {i}: campo '{field}' vazio ou ausente")
        
        # Tipo válido
        if q.get("question_type") not in ["multiple_choice", "open_answer", "true_false"]:
            errors.append(f"Pergunta {i}: tipo inválido '{q.get('question_type')}'")
        
        # Escolha múltipla deve ter opções
        if q.get("question_type") == "multiple_choice":
            if not q.get("options") or len(q["options"]) < 2:
                errors.append(f"Pergunta {i}: múltipla escolha sem opções suficientes")
        
        # Statement não deve ser demasiado curto
        if len(q.get("statement", "")) < 10:
            errors.append(f"Pergunta {i}: enunciado suspeitamente curto")
    
    return errors
```

### Checklist final da Fase 2

- [ ] Schema Pydantic definido e validado
- [ ] Question Splitter Agent criado
- [ ] Testado com 3 exames de disciplinas diferentes
- [ ] Validador automático criado e a funcionar
- [ ] Edge cases documentados e tratados
- [ ] Output JSON parseia sem erros
- [ ] Todas as perguntas são capturadas (comparar manualmente com PDF)

---

## Fase 3 — Associação de Imagens (Dias 9-12)

### Objetivo

Criar o agente que usa um modelo com visão para analisar cada imagem extraída e associá-la à pergunta correta.

### Como funciona a associação

A associação usa duas estratégias combinadas:

**Estratégia 1 — Proximidade posicional (primária, sem AI):**

Se uma imagem está na página 5 e a pergunta 3.2 está na mesma página com bbox acima da imagem, a imagem provavelmente pertence à pergunta 3.2. Esta heurística resolve ~70% dos casos.

```python
# pipeline/src/utils/position_matcher.py

def match_images_by_position(
    questions: list[dict],     # Com page_numbers e bbox estimado
    images: list[dict],        # Com page e bbox
) -> dict[str, list[str]]:
    """
    Associa imagens a perguntas pela posição na página.
    
    Lógica:
    1. Para cada imagem, encontra todas as perguntas na mesma página.
    2. A imagem pertence à pergunta cujo texto aparece imediatamente
       ANTES da imagem (y_pergunta < y_imagem).
    3. Se a imagem está entre duas perguntas, pertence à de cima.
    
    Returns:
        Dict de question_id -> list de image_ids
    """
    mappings = {}
    
    for image in images:
        img_page = image["page"]
        img_y = image["bbox"][1]  # y0 (topo da imagem)
        
        # Encontra perguntas na mesma página
        candidates = [
            q for q in questions
            if img_page in q.get("page_numbers", [])
        ]
        
        if not candidates:
            # Imagem sem pergunta na mesma página — pode ser decorativa
            continue
        
        # Ordena por posição y (de cima para baixo)
        # A pergunta imediatamente acima da imagem é a dona
        best_match = None
        best_distance = float("inf")
        
        for q in candidates:
            q_y = q.get("estimated_y", 0)  # Posição estimada da pergunta
            if q_y <= img_y:  # Pergunta está acima da imagem
                distance = img_y - q_y
                if distance < best_distance:
                    best_distance = distance
                    best_match = q["id"]
        
        if best_match:
            if best_match not in mappings:
                mappings[best_match] = []
            mappings[best_match].append(image["image_id"])
    
    return mappings
```

**Estratégia 2 — Análise por AI (secundária, para casos ambíguos):**

Para imagens que a heurística posicional não consegue associar com confiança, o agente usa um vision model para:

1. Descrever o que a imagem mostra.
2. Comparar com o texto das perguntas candidatas.
3. Decidir a qual pergunta pertence.

```python
# pipeline/src/tools/vision_tool.py
"""
Tool para analisar imagens usando um modelo com visão via OpenRouter.
"""

import base64
import os
import httpx
from crewai.tools import BaseTool
from pydantic import BaseModel, Field


class VisionAnalysisInput(BaseModel):
    image_path: str = Field(description="Caminho para o ficheiro de imagem")
    question_context: str = Field(
        description="Texto das perguntas candidatas para associação"
    )


class VisionAnalysisTool(BaseTool):
    name: str = "vision_analysis"
    description: str = (
        "Analisa uma imagem e compara com o contexto das perguntas "
        "para determinar a que pergunta a imagem pertence."
    )
    args_schema: type[BaseModel] = VisionAnalysisInput

    def _run(self, image_path: str, question_context: str) -> str:
        # Ler e codificar imagem em base64
        with open(image_path, "rb") as f:
            image_data = base64.b64encode(f.read()).decode("utf-8")
        
        # Determinar MIME type
        ext = os.path.splitext(image_path)[1].lower()
        mime_map = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg"}
        mime_type = mime_map.get(ext, "image/png")
        
        response = httpx.post(
            "https://openrouter.ai/api/v1/chat/completions",
            headers={
                "Authorization": f"Bearer {os.getenv('OPENROUTER_API_KEY')}",
                "Content-Type": "application/json",
            },
            json={
                "model": "meta-llama/llama-4-maverick:free",
                "messages": [
                    {
                        "role": "user",
                        "content": [
                            {
                                "type": "text",
                                "text": (
                                    "Analisa esta imagem de um exame nacional português.\n\n"
                                    "1. Descreve brevemente o que a imagem mostra "
                                    "(gráfico, figura geométrica, tabela, etc.)\n"
                                    "2. Indica conceitos matemáticos/científicos visíveis\n"
                                    "3. Compara com as perguntas abaixo e indica "
                                    "a que pergunta esta imagem pertence.\n\n"
                                    f"PERGUNTAS CANDIDATAS:\n{question_context}\n\n"
                                    "Responde em JSON: "
                                    '{"description": "...", "concepts": [...], '
                                    '"best_match_question_id": "...", "confidence": 0.0-1.0}'
                                ),
                            },
                            {
                                "type": "image_url",
                                "image_url": {
                                    "url": f"data:{mime_type};base64,{image_data}",
                                },
                            },
                        ],
                    }
                ],
            },
            timeout=60.0,
        )
        
        return response.json()["choices"][0]["message"]["content"]
```

### Tarefa 3.1 — Criar o Image Associator Agent

```python
# pipeline/src/agents/image_associator.py
from crewai import Agent
from src.tools.vision_tool import VisionAnalysisTool
from src.config import MODELS


def create_image_associator_agent() -> Agent:
    return Agent(
        role="Especialista em Associação de Imagens a Perguntas de Exames",
        goal=(
            "Associar cada imagem extraída do exame à pergunta correta, "
            "usando tanto a posição no PDF como análise visual do conteúdo."
        ),
        backstory=(
            "Tu és um especialista em análise de documentos educativos. "
            "Sabes que em exames nacionais, imagens como gráficos, figuras "
            "geométricas e tabelas são sempre referenciadas no enunciado da "
            "pergunta ('Observa o gráfico', 'Na figura seguinte'). "
            "Usas a posição da imagem no PDF e o seu conteúdo visual para "
            "fazer associações precisas. Se não tens certeza, usas a ferramenta "
            "de análise visual para confirmar."
        ),
        tools=[VisionAnalysisTool()],
        llm=MODELS["vision"],
        verbose=True,
        allow_delegation=False,
    )
```

### O que pode correr mal

| Problema | Causa | Solução |
|---|---|---|
| Imagem associada à pergunta errada | Posição ambígua (imagem entre perguntas) | Usar VisionAnalysisTool como tiebreaker |
| Vision model não entende a imagem | Imagem com baixa resolução | Extrair com zoom 2x ou 3x no PyMuPDF |
| Imagens decorativas (logos, linhas) | PDFs têm elementos visuais não-relevantes | Filtrar por tamanho mínimo (>100x100 px) |
| Rate limit no vision model free | Demasiadas imagens a analisar | Usar heurística posicional primeiro, AI só para ambíguos |
| Imagem de fórmula tratada como "imagem normal" | Fórmulas inline são extraídas como imagens | Adicionar flag `is_formula: true` se imagem é pequena e inline |

### Checklist final da Fase 3

- [ ] Position matcher funciona para casos simples
- [ ] Vision tool funciona com OpenRouter
- [ ] Testado com exames que têm muitas imagens (Matemática)
- [ ] Imagens decorativas são filtradas
- [ ] Associação correta em >80% dos casos
- [ ] Fallback para AI quando posição é ambígua

---

## Fase 4 — Estruturação e Validação (Dias 13-15)

### Objetivo

Criar o agente final que junta tudo (perguntas + imagens associadas), estrutura o JSON final segundo o schema, e valida a completude.

### Tarefa 4.1 — Criar o Structurer Agent

```python
# pipeline/src/agents/structurer.py
from crewai import Agent
from src.config import MODELS


def create_structurer_agent() -> Agent:
    return Agent(
        role="Especialista em Estruturação de Dados de Exames",
        goal=(
            "Receber as perguntas separadas e as associações de imagens, "
            "e produzir um JSON final válido e completo que siga "
            "exactamente o schema ExamOutput."
        ),
        backstory=(
            "Tu és um engenheiro de dados meticuloso. O teu trabalho é "
            "garantir que o JSON final está perfeito: sem campos vazios "
            "onde não deviam estar, sem perguntas duplicadas, sem imagens "
            "perdidas, e com toda a metadata correta. Se encontrares "
            "inconsistências, corriges e documentas no campo processing_notes."
        ),
        llm=MODELS["structuring"],
        verbose=True,
        allow_delegation=False,
    )
```

### Tarefa 4.2 — JSON Output Final (exemplo)

Este é o aspeto que o JSON final deve ter:

```json
{
  "metadata": {
    "subject": "Matemática A",
    "year": 2023,
    "phase": "1ª Fase",
    "exam_code": "635",
    "duration_minutes": 150,
    "total_points": 200
  },
  "questions": [
    {
      "id": "g1_q1",
      "group": "Grupo I",
      "number": "1",
      "question_type": "multiple_choice",
      "statement": "Seja f a função, de domínio ℝ, definida por f(x) = 2sin(x) + 1. O conjunto-solução da condição f(x) ≥ 1 é:",
      "context": null,
      "options": [
        {"label": "A", "text": "[0, π]"},
        {"label": "B", "text": "[0, 2π]"},
        {"label": "C", "text": "ℝ"},
        {"label": "D", "text": "{x ∈ ℝ : sin(x) ≥ 0}"}
      ],
      "correct_answer": "D",
      "points": 15,
      "images": [],
      "page_numbers": [2],
      "parent_question_id": null
    },
    {
      "id": "g1_q3",
      "group": "Grupo I",
      "number": "3",
      "question_type": "multiple_choice",
      "statement": "Na figura seguinte, está representado, num referencial o.n., o gráfico de uma função g. Qual das seguintes condições pode definir g?",
      "context": null,
      "options": [
        {"label": "A", "text": "y = |x - 1| + 2"},
        {"label": "B", "text": "y = |x + 1| + 2"},
        {"label": "C", "text": "y = |x - 1| - 2"},
        {"label": "D", "text": "y = |x + 1| - 2"}
      ],
      "correct_answer": "B",
      "points": 15,
      "images": [
        {
          "image_id": "page_3_img_0",
          "filename": "page_3_img_0.png",
          "description": "Gráfico de uma função módulo com vértice no ponto (-1, 2), abrindo para cima, num referencial ortogonal.",
          "context": "Na figura seguinte, está representado o gráfico..."
        }
      ],
      "page_numbers": [3],
      "parent_question_id": null
    },
    {
      "id": "g2_q1",
      "group": "Grupo II",
      "number": "1",
      "question_type": "open_answer",
      "statement": "Considere, num referencial o.n. Oxyz, a superfície esférica de equação x² + y² + z² - 4x + 2y - 6z + 5 = 0.",
      "context": "Considere, num referencial o.n. Oxyz, a superfície esférica de equação x² + y² + z² - 4x + 2y - 6z + 5 = 0.",
      "options": null,
      "correct_answer": null,
      "points": null,
      "images": [],
      "page_numbers": [6],
      "parent_question_id": null
    },
    {
      "id": "g2_q1_1",
      "group": "Grupo II",
      "number": "1.1",
      "question_type": "open_answer",
      "statement": "Determine as coordenadas do centro e o raio da superfície esférica.",
      "context": "Considere, num referencial o.n. Oxyz, a superfície esférica de equação x² + y² + z² - 4x + 2y - 6z + 5 = 0.",
      "options": null,
      "correct_answer": null,
      "points": 15,
      "images": [],
      "page_numbers": [6],
      "parent_question_id": "g2_q1"
    }
  ],
  "formulary": "Progressões aritméticas: u_n = u_1 + (n-1)r ...",
  "total_questions": 24,
  "total_images": 8,
  "processing_notes": [
    "Página 1 ignorada (instruções gerais)",
    "Imagem page_12_img_0 filtrada (< 50x50 pixels, provavelmente decorativa)",
    "Cotações extraídas da última página"
  ]
}
```

### Tarefa 4.3 — Validação automática

```python
# pipeline/src/utils/validator.py
import json
from src.schemas.exam import ExamOutput


def validate_exam_output(json_str: str) -> tuple[bool, list[str]]:
    """
    Valida o JSON final contra o schema.
    
    Returns:
        (is_valid, list_of_errors)
    """
    errors = []
    
    # 1. É JSON válido?
    try:
        data = json.loads(json_str)
    except json.JSONDecodeError as e:
        return False, [f"JSON inválido: {e}"]
    
    # 2. Valida contra Pydantic schema
    try:
        exam = ExamOutput(**data)
    except Exception as e:
        return False, [f"Schema inválido: {e}"]
    
    # 3. Verificações de qualidade
    
    # 3a. Pelo menos 5 perguntas (exames têm sempre mais)
    if exam.total_questions < 5:
        errors.append(f"Apenas {exam.total_questions} perguntas — suspeitamente poucas")
    
    # 3b. Todas as perguntas MC têm opções
    for q in exam.questions:
        if q.question_type == "multiple_choice" and (not q.options or len(q.options) < 2):
            errors.append(f"Pergunta {q.id}: múltipla escolha sem opções suficientes")
    
    # 3c. IDs únicos
    ids = [q.id for q in exam.questions]
    if len(ids) != len(set(ids)):
        errors.append("IDs de perguntas duplicados")
    
    # 3d. Sub-perguntas referenciam parent válido
    for q in exam.questions:
        if q.parent_question_id and q.parent_question_id not in ids:
            errors.append(f"Pergunta {q.id}: parent_question_id '{q.parent_question_id}' não existe")
    
    # 3e. Imagens referenciadas existem
    for q in exam.questions:
        for img in q.images:
            if not img.filename:
                errors.append(f"Pergunta {q.id}: imagem sem filename")
    
    # 3f. Metadata completa
    if not exam.metadata.subject:
        errors.append("Metadata: disciplina em falta")
    if not exam.metadata.year:
        errors.append("Metadata: ano em falta")
    
    return len(errors) == 0, errors
```

### Checklist final da Fase 4

- [ ] JSON final segue o schema ExamOutput
- [ ] Validador automático corre sem erros
- [ ] Todas as perguntas presentes (comparar com PDF manualmente)
- [ ] Todas as imagens associadas corretamente
- [ ] Metadata preenchida
- [ ] Processing notes documentam decisões tomadas

---

## Fase 5 — Crew Completa e Integração (Dias 16-20)

### Objetivo

Juntar todos os agentes numa Crew funcional, criar o entry point Python, e ligar ao Next.js.

### Tarefa 5.1 — Montar a Crew

```python
# pipeline/src/crew.py
import os
import json
from crewai import Crew, Process
from src.agents.pdf_parser import create_pdf_parser_agent
from src.agents.question_splitter import create_question_splitter_agent
from src.agents.image_associator import create_image_associator_agent
from src.agents.structurer import create_structurer_agent
from src.tasks.extract_content import create_extraction_task
from src.tasks.split_questions import create_split_task
from src.tasks.associate_images import create_association_task
from src.tasks.structure_validate import create_structure_task
from src.utils.progress import report_progress


class ExamProcessingCrew:
    """
    Crew que processa um PDF de exame nacional e produz JSON estruturado.
    """
    
    def __init__(self, pdf_path: str, exam_id: str, base_dir: str = "data"):
        self.pdf_path = pdf_path
        self.exam_id = exam_id
        self.extracted_dir = os.path.join(base_dir, "extracted", exam_id)
        self.output_dir = os.path.join(base_dir, "output")
        self.output_path = os.path.join(self.output_dir, f"{exam_id}.json")
        
        os.makedirs(self.extracted_dir, exist_ok=True)
        os.makedirs(self.output_dir, exist_ok=True)
    
    def run(self) -> str:
        """
        Executa o pipeline completo.
        
        Returns:
            Caminho para o ficheiro JSON resultante.
        """
        report_progress("starting", "A iniciar processamento...")
        
        # Criar agentes
        pdf_agent = create_pdf_parser_agent()
        splitter_agent = create_question_splitter_agent()
        associator_agent = create_image_associator_agent()
        structurer_agent = create_structurer_agent()
        
        # Criar tasks
        extract_task = create_extraction_task(self.pdf_path, self.extracted_dir)
        split_task = create_split_task("{output da task anterior}")
        associate_task = create_association_task("{output da task anterior}")
        structure_task = create_structure_task("{output das tasks anteriores}")
        
        # Montar a Crew
        crew = Crew(
            agents=[pdf_agent, splitter_agent, associator_agent, structurer_agent],
            tasks=[extract_task, split_task, associate_task, structure_task],
            process=Process.sequential,
            verbose=True,
        )
        
        report_progress("processing", "Pipeline em execução...")
        
        # Executar
        result = crew.kickoff()
        
        # Guardar resultado
        with open(self.output_path, "w", encoding="utf-8") as f:
            # O result pode ser string JSON ou objeto
            if isinstance(result, str):
                # Tentar parsear para validar
                try:
                    parsed = json.loads(result)
                    json.dump(parsed, f, ensure_ascii=False, indent=2)
                except json.JSONDecodeError:
                    f.write(str(result))
            else:
                json.dump(result, f, ensure_ascii=False, indent=2, default=str)
        
        report_progress("completed", f"Concluído! Output: {self.output_path}")
        
        return self.output_path
```

### Tarefa 5.2 — Entry point Python

```python
# pipeline/src/main.py
"""
Entry point do pipeline. Chamado pelo Next.js via child_process.
"""

import sys
import os
import json
from dotenv import load_dotenv

# Carregar variáveis de ambiente
load_dotenv()

# Configurar OpenRouter
os.environ["OPENAI_API_BASE"] = "https://openrouter.ai/api/v1"
os.environ["OPENAI_API_KEY"] = os.getenv("OPENROUTER_API_KEY", "")

from src.crew import ExamProcessingCrew
from src.utils.progress import report_progress


def main():
    if len(sys.argv) < 3:
        print(json.dumps({
            "status": "error",
            "message": "Uso: python main.py <pdf_path> <exam_id>"
        }))
        sys.exit(1)
    
    pdf_path = sys.argv[1]
    exam_id = sys.argv[2]
    
    if not os.path.exists(pdf_path):
        print(json.dumps({
            "status": "error",
            "message": f"Ficheiro não encontrado: {pdf_path}"
        }))
        sys.exit(1)
    
    try:
        crew = ExamProcessingCrew(pdf_path=pdf_path, exam_id=exam_id)
        output_path = crew.run()
        
        print(json.dumps({
            "status": "completed",
            "output_path": output_path,
        }))
        
    except Exception as e:
        report_progress("error", str(e))
        print(json.dumps({
            "status": "error",
            "message": str(e),
        }))
        sys.exit(1)


if __name__ == "__main__":
    main()
```

### Tarefa 5.3 — Ligar ao Next.js

```typescript
// src/lib/process.ts
import { spawn } from "child_process";
import path from "path";

interface ProcessResult {
  status: "completed" | "error";
  output_path?: string;
  message?: string;
}

export async function runPipeline(
  pdfPath: string,
  examId: string
): Promise<ProcessResult> {
  return new Promise((resolve, reject) => {
    const pipelineDir = path.join(process.cwd(), "pipeline");

    // Usa uv para correr no ambiente Python correto
    const child = spawn(
      "uv",
      ["run", "python", "-m", "src.main", pdfPath, examId],
      {
        cwd: pipelineDir,
        env: { ...process.env },
      }
    );

    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (data: Buffer) => {
      const line = data.toString().trim();
      stdout += line + "\n";

      // Reportar progresso (cada linha de stdout é uma atualização)
      // Podes usar isto para SSE
      console.log(`[Pipeline ${examId}] ${line}`);
    });

    child.stderr.on("data", (data: Buffer) => {
      stderr += data.toString();
    });

    child.on("close", (code: number) => {
      if (code !== 0) {
        reject(
          new Error(
            `Pipeline falhou com código ${code}: ${stderr || stdout}`
          )
        );
        return;
      }

      // O último JSON no stdout é o resultado final
      const lines = stdout.trim().split("\n");
      const lastLine = lines[lines.length - 1];

      try {
        const result: ProcessResult = JSON.parse(lastLine);
        resolve(result);
      } catch {
        reject(new Error(`Output inválido do pipeline: ${lastLine}`));
      }
    });
  });
}
```

```typescript
// src/app/api/exams/upload/route.ts
import { NextRequest, NextResponse } from "next/server";
import { writeFile, mkdir } from "fs/promises";
import path from "path";
import { randomUUID } from "crypto";
import { runPipeline } from "@/lib/process";

export async function POST(request: NextRequest) {
  const formData = await request.formData();
  const file = formData.get("file") as File;

  if (!file || !file.name.endsWith(".pdf")) {
    return NextResponse.json(
      { error: "Ficheiro PDF obrigatório" },
      { status: 400 }
    );
  }

  const examId = `exam_${randomUUID().slice(0, 8)}`;
  const uploadDir = path.join(process.cwd(), "data", "uploads");
  await mkdir(uploadDir, { recursive: true });

  const filePath = path.join(uploadDir, `${examId}.pdf`);
  const buffer = Buffer.from(await file.arrayBuffer());
  await writeFile(filePath, buffer);

  // Lançar processamento em background
  // Para o MVP, não espera pela conclusão (seria muito lento)
  runPipeline(filePath, examId)
    .then((result) => {
      console.log(`Exame ${examId} processado:`, result);
      // TODO: atualizar estado no jobs.json
    })
    .catch((error) => {
      console.error(`Erro no exame ${examId}:`, error);
      // TODO: atualizar estado no jobs.json
    });

  return NextResponse.json({
    exam_id: examId,
    status: "processing",
    message: "Upload recebido. Processamento iniciado.",
  });
}
```

### Tarefa 5.4 — Progresso via SSE (Server-Sent Events)

```python
# pipeline/src/utils/progress.py
import json
import sys


def report_progress(stage: str, message: str, details: dict | None = None):
    """
    Reporta progresso via stdout em formato JSON.
    O Next.js lê estas linhas e reencaminha via SSE para o frontend.
    """
    payload = {
        "type": "progress",
        "stage": stage,
        "message": message,
    }
    if details:
        payload["details"] = details
    
    # Flush imediato para que o Next.js receba em tempo real
    print(json.dumps(payload), flush=True)
```

```typescript
// src/app/api/exams/[id]/status/route.ts
import { NextRequest } from "next/server";

export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const examId = params.id;

  // SSE — envia atualizações ao frontend em tempo real
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    start(controller) {
      // TODO: Ler estado real do processamento
      // No MVP, pode-se polling do jobs.json
      
      const sendEvent = (data: Record<string, unknown>) => {
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify(data)}\n\n`)
        );
      };

      // Exemplo simplificado
      sendEvent({ stage: "processing", message: "Em processamento..." });

      // Fechar quando concluído
      // controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}
```

### Checklist final da Fase 5

- [ ] Crew completa executa de ponta a ponta
- [ ] Entry point Python funciona via CLI
- [ ] Next.js chama pipeline via child_process
- [ ] Upload de PDF funciona
- [ ] Status de processamento reportado
- [ ] JSON final acessível via API
- [ ] Testado end-to-end com 1 exame real

---

## Fase 6 — Frontend Mínimo (Dias 21-25)

### Objetivo

Criar a interface básica para upload, monitorização e visualização de resultados.

### Componentes a criar

1. **UploadDropzone** — Drag & drop de PDFs.
2. **ExamList** — Lista de exames processados com estado.
3. **ProcessingStatus** — Barra de progresso com atualizações SSE.
4. **JsonViewer** — Visualização do JSON resultante (colapsável).

Esta fase é de frontend puro. Usa Tailwind CSS e componentes simples. Não precisa de UI library como shadcn no MVP — adiciona complexidade desnecessária.

### Checklist final da Fase 6

- [ ] Página de upload funcional
- [ ] Lista de exames mostra estado correto
- [ ] JSON pode ser visto e descarregado
- [ ] UI funciona em mobile (responsive)
- [ ] Feedback de erro visível

---

# 4. Implementação Técnica — Detalhes Adicionais

## 4.1 Configuração Completa do CrewAI com OpenRouter

```python
# pipeline/src/config.py
import os
from dotenv import load_dotenv

load_dotenv()

# ============================================================
# OPENROUTER CONFIG
# ============================================================
# CrewAI usa LiteLLM internamente. Para OpenRouter, precisas de:
# 1. Prefixar o modelo com "openrouter/"
# 2. Definir a API key como OPENAI_API_KEY (LiteLLM convention)
# 3. Definir a base URL como OPENAI_API_BASE
# ============================================================

os.environ["OPENAI_API_BASE"] = "https://openrouter.ai/api/v1"
os.environ["OPENAI_API_KEY"] = os.getenv("OPENROUTER_API_KEY", "")

# ============================================================
# MODELOS POR TAREFA
# ============================================================
# Estratégia: usar modelos free para desenvolvimento e testes.
# Em produção, trocar para modelos pagos baratos para fiabilidade.
#
# COMO TROCAR MODELOS:
# 1. Vai a openrouter.ai/models
# 2. Filtra por "Free" ou pelo preço
# 3. Verifica se suporta a capability que precisas (vision, tools, etc.)
# 4. Copia o model ID e adiciona prefixo "openrouter/"
# ============================================================

# Ambiente: "development" ou "production"
ENV = os.getenv("ENVIRONMENT", "development")

if ENV == "development":
    MODELS = {
        # Modelos FREE para desenvolvimento (0 custo)
        "text_extraction": "openrouter/deepseek/deepseek-v4-flash:free",
        "vision": "openrouter/meta-llama/llama-4-maverick:free",
        "structuring": "openrouter/deepseek/deepseek-v4-flash:free",
        "validation": "openrouter/deepseek/deepseek-v4-flash:free",
    }
else:
    MODELS = {
        # Modelos BARATOS para produção (cêntimos por exame)
        "text_extraction": "openrouter/google/gemini-2.5-flash-lite",
        "vision": "openrouter/google/gemini-2.5-flash",
        "structuring": "openrouter/google/gemini-2.5-flash-lite",
        "validation": "openrouter/google/gemini-2.5-flash-lite",
    }

# ============================================================
# PATHS
# ============================================================
BASE_DIR = os.getenv("DATA_DIR", os.path.join(os.path.dirname(__file__), "..", "..", "data"))
UPLOADS_DIR = os.path.join(BASE_DIR, "uploads")
EXTRACTED_DIR = os.path.join(BASE_DIR, "extracted")
OUTPUT_DIR = os.path.join(BASE_DIR, "output")

# ============================================================
# LIMITES
# ============================================================
MAX_PDF_SIZE_MB = 50
MAX_PAGES = 50
MIN_IMAGE_SIZE_PX = 50  # Ignorar imagens menores que 50x50 (decorativas)
```

## 4.2 Database Schema (para quando migrares de ficheiros para DB)

```sql
-- schema.sql (SQLite ou PostgreSQL)

CREATE TABLE exams (
    id TEXT PRIMARY KEY,                  -- ex: "exam_abc123"
    filename TEXT NOT NULL,               -- ex: "mat_2023_1fase.pdf"
    subject TEXT,                         -- ex: "Matemática A"
    year INTEGER,
    phase TEXT,                           -- ex: "1ª Fase"
    
    status TEXT NOT NULL DEFAULT 'pending',  -- pending, processing, completed, error
    error_message TEXT,
    
    pdf_path TEXT NOT NULL,
    output_path TEXT,
    
    total_questions INTEGER,
    total_images INTEGER,
    
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    started_at TIMESTAMP,
    completed_at TIMESTAMP,
    processing_time_seconds REAL
);

CREATE TABLE questions (
    id TEXT PRIMARY KEY,                  -- ex: "g1_q1"
    exam_id TEXT NOT NULL REFERENCES exams(id),
    
    group_name TEXT NOT NULL,
    question_number TEXT NOT NULL,
    question_type TEXT NOT NULL,           -- multiple_choice, open_answer, etc.
    
    statement TEXT NOT NULL,
    context TEXT,
    options_json TEXT,                     -- JSON array de opções
    correct_answer TEXT,
    points REAL,
    
    page_numbers TEXT,                    -- JSON array de números de página
    parent_question_id TEXT REFERENCES questions(id),
    
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE images (
    id TEXT PRIMARY KEY,                  -- ex: "page_3_img_0"
    exam_id TEXT NOT NULL REFERENCES exams(id),
    question_id TEXT REFERENCES questions(id),
    
    filename TEXT NOT NULL,
    file_path TEXT NOT NULL,
    url TEXT,                              -- URL público (produção)
    
    description TEXT,                     -- Descrição gerada por AI
    page_number INTEGER,
    bbox_json TEXT,                        -- JSON [x0, y0, x1, y1]
    width INTEGER,
    height INTEGER,
    
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Índices para queries comuns
CREATE INDEX idx_questions_exam ON questions(exam_id);
CREATE INDEX idx_images_exam ON images(exam_id);
CREATE INDEX idx_images_question ON images(question_id);
CREATE INDEX idx_exams_status ON exams(status);
```

## 4.3 API Endpoints Completos

| Método | Endpoint | Descrição | Input | Output |
|---|---|---|---|---|
| POST | `/api/exams/upload` | Upload de PDF | FormData com ficheiro | `{ exam_id, status }` |
| GET | `/api/exams` | Lista todos os exames | Query params: `?status=completed` | `{ exams: [...] }` |
| GET | `/api/exams/[id]` | Detalhes de um exame | - | `{ exam, questions_count }` |
| GET | `/api/exams/[id]/status` | SSE de progresso | - | Stream de eventos |
| GET | `/api/exams/[id]/result` | JSON completo | - | ExamOutput JSON |
| GET | `/api/exams/[id]/images/[imageId]` | Servir imagem | - | Image file |
| DELETE | `/api/exams/[id]` | Apagar exame | - | `{ success }` |

## 4.4 Retry Logic para API OpenRouter

```python
# pipeline/src/utils/retry.py
import time
import httpx
import json
from functools import wraps


def retry_on_rate_limit(max_retries: int = 3, base_delay: float = 2.0):
    """
    Decorator que faz retry automático quando o OpenRouter devolve 429 (rate limit).
    
    Usa exponential backoff: 2s, 4s, 8s.
    """
    def decorator(func):
        @wraps(func)
        def wrapper(*args, **kwargs):
            for attempt in range(max_retries + 1):
                try:
                    return func(*args, **kwargs)
                except httpx.HTTPStatusError as e:
                    if e.response.status_code == 429 and attempt < max_retries:
                        delay = base_delay * (2 ** attempt)
                        print(json.dumps({
                            "type": "warning",
                            "message": f"Rate limit atingido. Retry em {delay}s... "
                                       f"(tentativa {attempt + 1}/{max_retries})"
                        }), flush=True)
                        time.sleep(delay)
                    else:
                        raise
                except Exception:
                    if attempt < max_retries:
                        delay = base_delay * (2 ** attempt)
                        time.sleep(delay)
                    else:
                        raise
            return func(*args, **kwargs)
        return wrapper
    return decorator
```

---

# 5. Escalabilidade

## 5.1 Como Melhorar no Futuro

### De ficheiros para object storage

Quando o sistema processar muitos exames, migra de ficheiros locais para Cloudflare R2:

- **R2** é compatível com a API S3 mas sem custos de egress (download).
- As imagens ficam com URL público que pode ser referenciado no JSON.
- Usa o SDK `boto3` com endpoint R2 em vez de S3.

**Custo:** R2 tem free tier generoso (10 GB storage, 10M requests/mês gratuitos).

### De child_process para filas

```
MVP:                              Produção:
                                  
Next.js ──spawn──▶ Python         Next.js ──push──▶ Redis/BullMQ
         (bloqueante)                                    │
                                                         ▼
                                                  Worker Python
                                                  (pode escalar)
```

Para produção, usa **BullMQ** (Node.js) com Redis para gerir a fila de processamento. Benefícios: retries automáticos, concorrência controlada, prioridades, dead letter queue.

### De Next.js API Routes para microserviço

Se a carga crescer muito, separa o pipeline Python num serviço próprio com FastAPI:

```
Next.js (frontend + API gateway)
    ↓
FastAPI (pipeline microservice)
    ↓
Redis (fila de trabalho)
```

## 5.2 Como Reduzir Custos

1. **Caching de resultados:** Se o mesmo PDF for submetido duas vezes, devolve o resultado cacheado (hash do PDF como chave).
2. **Modelos por camada:** Usa modelos free/baratos para extração e modelos melhores apenas para validação.
3. **Batch processing:** Processa múltiplos exames em batch durante horas de menor uso.
4. **Heurísticas antes de AI:** A associação posicional de imagens não usa tokens. Só chama a AI quando a heurística falha.

## 5.3 Como Trocar Modelos AI

O ficheiro `config.py` centraliza todos os modelos. Para trocar:

1. Vai a `openrouter.ai/models`.
2. Encontra o novo modelo.
3. Copia o model ID.
4. Atualiza `MODELS` no `config.py`.
5. Testa com 1 exame.

**Modelos a observar (Maio 2026):**

- **Gemini 3 Flash** — quando sair do preview, provavelmente será o melhor custo-benefício.
- **Qwen 3.6 Plus** — excelente e atualmente grátis em preview, mas pode mudar.
- **DeepSeek V4** — bom para texto, barato.
- **Llama 4 Maverick** — free com vision, ideal para analisar imagens.

## 5.4 Como Lidar com Filas e Processamento

**Problema:** Processar um exame demora 1-3 minutos. Se 10 pessoas fizerem upload ao mesmo tempo, a máquina pode ficar sobrecarregada.

**Solução progressiva:**

1. **MVP:** Limite de 1 processamento simultâneo (semáforo simples).
2. **Beta:** BullMQ com concurrency de 3 workers.
3. **Produção:** Workers separados em containers (Docker), auto-scaling.

## 5.5 Como Otimizar Performance

1. **PDF parsing é I/O-bound:** PyMuPDF é rápido, não é bottleneck.
2. **LLM calls são o bottleneck:** Reduz o número de calls (batch perguntas, cache).
3. **Imagens grandes:** Redimensiona antes de enviar para vision models (max 1024px).
4. **Paralelizar análise de imagens:** Usa CrewAI Flows para analisar múltiplas imagens em paralelo em vez de sequencial.

---

# 6. Roadmap

## MVP (Semanas 1-4)

- [ ] Pipeline funcional end-to-end
- [ ] Suporta PDFs de Matemática, Português e FQ
- [ ] Interface de upload e visualização de resultados
- [ ] JSON output com perguntas, opções e imagens
- [ ] Modelos free do OpenRouter
- [ ] Tudo local (ficheiros, sem DB)

## Beta (Semanas 5-8)

- [ ] Base de dados SQLite
- [ ] Cloudflare R2 para imagens
- [ ] Retry logic robusto
- [ ] Suporte para mais disciplinas
- [ ] Validação de qualidade melhorada
- [ ] UI polida com feedback de erros
- [ ] Rate limiting no upload

## Produção (Semanas 9-12)

- [ ] Fila de trabalho com BullMQ + Redis
- [ ] Autenticação básica (API keys)
- [ ] API pública para o Quiz App consumir
- [ ] Monitoring (logs centralizados)
- [ ] Docker para deploy
- [ ] Testes automatizados (>80% coverage)

## Features Futuras

- [ ] Extrair respostas corretas dos critérios de correção (PDF separado)
- [ ] Gerar explicações automáticas para cada resposta
- [ ] Detetar fórmulas e converter para LaTeX
- [ ] Suportar exames scanned (OCR completo)
- [ ] API de geração de quizzes (randomizar perguntas, gerar variantes)
- [ ] Dashboard de analytics (disciplinas mais processadas, erros comuns)
- [ ] Plugin para importar diretamente do site do IAVE

---

# 7. Boas Práticas

## 7.1 Clean Architecture

- **Separação de concerns:** O pipeline Python não sabe nada do Next.js. O Next.js não sabe nada do CrewAI. Comunicam via stdin/stdout (ou API em produção).
- **Config centralizada:** Todos os modelos, paths e limites em `config.py`.
- **Schemas como contrato:** O `ExamOutput` Pydantic model é o contrato entre o pipeline e o frontend. Se mudar, ambos os lados sabem.

## 7.2 Logging

```python
# pipeline/src/utils/logger.py
import logging
import json
import sys

def setup_logger(name: str, level: str = "INFO") -> logging.Logger:
    logger = logging.getLogger(name)
    logger.setLevel(getattr(logging, level))
    
    # JSON formatter para logs estruturados
    handler = logging.StreamHandler(sys.stderr)  # stderr para logs, stdout para progresso
    
    class JSONFormatter(logging.Formatter):
        def format(self, record):
            return json.dumps({
                "timestamp": self.formatTime(record),
                "level": record.levelname,
                "logger": record.name,
                "message": record.getMessage(),
                "module": record.module,
            })
    
    handler.setFormatter(JSONFormatter())
    logger.addHandler(handler)
    return logger

# Usar:
# logger = setup_logger("exam_pipeline")
# logger.info("A processar exame", extra={"exam_id": "abc123"})
```

**Regra:** `stdout` é para comunicação com o Next.js (progresso, resultado final). `stderr` é para logs internos. Nunca mistures.

## 7.3 Error Handling

**Princípio:** Falhar graciosamente. Se um agente falhar, o pipeline não deve crashar — deve registar o erro e continuar com o que tem.

```python
# Exemplo de error handling no pipeline
try:
    result = crew.kickoff()
except Exception as e:
    # Se a crew inteira falhar, tenta com menos agentes
    logger.error(f"Crew falhou: {e}. A tentar modo simplificado...")
    
    # Modo simplificado: só extração + estruturação, sem associação de imagens
    simplified_result = run_simplified_pipeline(pdf_path)
    
    # Marcar no output que a associação de imagens foi pulada
    simplified_result["processing_notes"].append(
        "AVISO: Associação de imagens falhou. Imagens não associadas a perguntas."
    )
```

## 7.4 Retry Logic

Já coberta na secção 4.4 (`retry_on_rate_limit`). Regras:

- **Retries:** Máximo 3 tentativas com exponential backoff.
- **Rate limits:** Esperar o tempo indicado pelo header `Retry-After` (se presente).
- **Erros de rede:** Retry automático.
- **Erros de conteúdo:** Não fazer retry (ex: JSON inválido no output do LLM — reformular o prompt).

## 7.5 Validation

- **Input:** Validar que o ficheiro é PDF, tamanho razoável (<50MB), e não está corrompido.
- **Pipeline:** Cada agente valida o output do anterior antes de processar.
- **Output:** Validar JSON contra schema Pydantic antes de guardar.

```python
# Validação de input
def validate_pdf(file_path: str) -> tuple[bool, str]:
    import fitz
    
    try:
        doc = fitz.open(file_path)
    except Exception as e:
        return False, f"Não é um PDF válido: {e}"
    
    if doc.page_count == 0:
        return False, "PDF sem páginas"
    
    if doc.page_count > 50:
        return False, f"PDF demasiado grande ({doc.page_count} páginas, máximo 50)"
    
    # Verificar se tem texto extraível
    first_page_text = doc[0].get_text("text")
    if len(first_page_text.strip()) < 50:
        return False, "Primeira página sem texto suficiente — pode ser scan"
    
    doc.close()
    return True, "OK"
```

## 7.6 Segurança

- **Nunca** guardar a API key no código. Sempre em `.env`.
- **Nunca** confiar no nome do ficheiro do upload — gera um ID aleatório.
- **Sanitizar** caminhos de ficheiro para evitar path traversal.
- **Limitar** tamanho de upload (50MB é razoável).
- **Rate limiting** no endpoint de upload (máximo 10 uploads/hora no MVP).

## 7.7 Custos — Como Monitorizar

```python
# Adicionar ao config.py
COST_TRACKING = {
    "enabled": True,
    "log_file": "data/costs.jsonl",
}

def log_api_call(model: str, input_tokens: int, output_tokens: int, cost: float):
    """Registar cada chamada API para tracking de custos."""
    import json
    from datetime import datetime
    
    entry = {
        "timestamp": datetime.utcnow().isoformat(),
        "model": model,
        "input_tokens": input_tokens,
        "output_tokens": output_tokens,
        "estimated_cost_usd": cost,
    }
    
    with open(COST_TRACKING["log_file"], "a") as f:
        f.write(json.dumps(entry) + "\n")
```

O OpenRouter fornece usage info no response header. Usa isto para tracking real.

## 7.8 Monitoring

**MVP:** Logs em ficheiro + console.

**Produção:** Considera:
- **Sentry** para error tracking (free tier generoso).
- **OpenRouter Dashboard** para monitorizar uso de modelos.
- **Health check endpoint** (`/api/health`) que verifica se o Python está acessível.

---

# 8. Debugging — Guia de Problemas Comuns

## 8.1 O CrewAI não encontra o modelo

```
Error: Model "deepseek/deepseek-v4-flash:free" not found
```

**Causa:** O prefixo `openrouter/` está em falta.

**Solução:** Usa sempre `openrouter/deepseek/deepseek-v4-flash:free`.

## 8.2 O agente fica em loop infinito

```
Agent is repeating the same action...
```

**Causa:** O prompt é ambíguo e o agente não sabe quando parar.

**Solução:** Adiciona `max_iter=5` ao agente para limitar iterações. Torna o `expected_output` da task mais específico.

## 8.3 O JSON output do LLM é inválido

**Causa:** O modelo adicionou markdown (```json ... ```) ou texto extra antes/depois do JSON.

**Solução:**

```python
import re
import json

def clean_llm_json(text: str) -> dict:
    """Limpa e parseia JSON que vem de um LLM."""
    # Remover markdown code blocks
    text = re.sub(r'```json\s*', '', text)
    text = re.sub(r'```\s*', '', text)
    
    # Encontrar o JSON (primeiro { até último })
    match = re.search(r'\{[\s\S]*\}', text)
    if match:
        return json.loads(match.group())
    
    # Tentar array
    match = re.search(r'\[[\s\S]*\]', text)
    if match:
        return json.loads(match.group())
    
    raise ValueError(f"Não encontrei JSON válido no output: {text[:200]}")
```

## 8.4 As imagens extraídas estão em branco ou corrompidas

**Causa:** O método de extração de imagens do PyMuPDF falhou para aquele tipo de imagem embutida.

**Solução:** Usar o método de render (pixmap) como fallback, já implementado na tool.

## 8.5 O processamento demora demasiado

**Causa provável:** Demasiadas chamadas ao LLM ou rate limits no free tier.

**Diagnóstico:**

```bash
# Corre com verbose para ver cada chamada
uv run python -m src.main data/uploads/test.pdf test_001 2>&1 | grep "progress"
```

**Soluções:**
- Reduzir o número de chamadas (batch mais texto por chamada).
- Usar modelos mais rápidos (Gemini Flash Lite é muito rápido).
- Depositar $10 no OpenRouter para aumentar rate limits.

## 8.6 O Next.js não consegue chamar o Python

```
Error: spawn uv ENOENT
```

**Causa:** `uv` não está no PATH do processo Node.js.

**Solução:** Usa o caminho absoluto para `uv`:

```typescript
// Encontrar o caminho do uv
const uvPath = execSync("which uv").toString().trim();
const child = spawn(uvPath, ["run", "python", "-m", "src.main", ...]);
```

---

# 9. Tradeoffs Técnicos e Alternativas

## 9.1 CrewAI vs. Script Python Simples

| | CrewAI | Script Python |
|---|---|---|
| **Complexidade** | Maior (framework, agentes, tasks) | Menor (funções sequenciais) |
| **Flexibilidade** | Alta (trocar agentes, reordenar) | Baixa (hardcoded) |
| **Debugging** | Mais difícil (agentes são caixas negras) | Mais fácil (stack trace direto) |
| **Escalabilidade** | Nativa (paralelismo, flows) | Manual |
| **Overhead de tokens** | Maior (backstory, role, etc.) | Menor |

**Recomendação:** O CrewAI vale a pena se planeias iterar muito na lógica dos agentes e eventualmente adicionar mais agentes. Se queres ir mais rápido no MVP, podes começar com funções Python simples e migrar para CrewAI depois.

## 9.2 Next.js API Routes vs. FastAPI Separado

| | Next.js API Routes | FastAPI |
|---|---|---|
| **Setup** | Zero (já está no projeto) | Precisa de servidor separado |
| **Deploy** | Um deploy, uma app | Dois deploys, CORS |
| **Performance** | Node.js, suficiente | Python nativo, mais rápido para AI tasks |
| **Tipagem** | TypeScript | Python + Pydantic |

**Recomendação:** Next.js API Routes para o MVP. Se a carga crescer ou precisares de websockets mais avançados, migra para FastAPI.

## 9.3 Modelos Free vs. Pagos Baratos

| | Free | Pagos (baratos) |
|---|---|---|
| **Custo** | $0 | ~$0.01/exame |
| **Rate limits** | 200 req/dia | 10K+ req/dia |
| **Fiabilidade** | Variável | Consistente |
| **Velocidade** | Pode variar | Garantida |
| **Risco** | Modelo pode ser removido | Estável |

**Recomendação:** Free para desenvolvimento e testes. Pagos baratos (Gemini Flash Lite, $0.02/M tokens) para qualquer coisa que vá para utilizadores reais. $10 no OpenRouter duram meses com estes preços.

---

# 10. Glossário

| Termo | Significado |
|---|---|
| **CrewAI** | Framework Python para orquestrar agentes AI que colaboram |
| **Agent** | Entidade AI com role, goal e backstory que executa tasks |
| **Task** | Trabalho específico atribuído a um agente |
| **Crew** | Equipa de agentes que trabalham juntos |
| **Tool** | Função que um agente pode chamar (ex: extrair PDF) |
| **OpenRouter** | Gateway de API que dá acesso a múltiplos modelos AI |
| **LiteLLM** | Biblioteca usada internamente pelo CrewAI para chamar LLMs |
| **Vision model** | Modelo AI que entende imagens além de texto |
| **PyMuPDF (fitz)** | Biblioteca Python para processar PDFs |
| **BBox** | Bounding box — coordenadas [x0, y0, x1, y1] de um elemento |
| **SSE** | Server-Sent Events — protocolo para streaming de atualizações |
| **BullMQ** | Sistema de filas de trabalho para Node.js (usa Redis) |
| **R2** | Cloudflare R2, object storage compatível com S3 |
| **Pydantic** | Biblioteca Python para validação de dados com schemas |

---

**Fim do documento. Boa sorte com o projeto!**

Se ficares preso em alguma fase, relê esta secção e verifica o checklist. Cada fase foi desenhada para ser independente — se algo falhar na Fase 3, a Fase 1 e 2 continuam a funcionar.
