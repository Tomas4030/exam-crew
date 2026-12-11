"""Tag every exam question with the Aprendizagens Essenciais topics it tests.

The topic list (pipeline/data/taxonomy.json, from scripts/fetch_taxonomy.py) is the source of truth:
the model may only answer with its topic ids. One model call per exam; result is written into
data/output/<exam_id>.json as questions[].topics and metadata.topicTaxonomy.

  uv run python -m src.topics.classify <exam_id> [...]
  uv run python -m src.topics.classify --all [--estimate] [--workers 6] [--skip-done] [--adaptive] [--no-write] [--runs 2]

--adaptive: after the call per exam, a second call only for the questions that need it (the model's doubts, empty or
invalid answers, cut context), with their full context and the first answer; metadata.topicTaxonomy.review records
which questions were flagged, why, and which ones the review changed. --no-write: compare without touching the data.
--runs 2: two independent runs (double cost); a question changes only when both agree on its topics, otherwise it keeps
what it had and is marked "unstable" for a person (a re-run of the same prompt changes ~20 % of the answers).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import threading
import time
import unicodedata
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

import httpx

from ..config import OPENROUTER_API_KEY, OPENROUTER_BASE_URL, OPENROUTER_MODEL, OPENROUTER_REASONING, OUTPUT_DIR
from ..tools.vision_tool import _parse_json, _post_with_retries

TAXONOMY_PATH = Path(__file__).resolve().parents[2] / "data" / "taxonomy.json"
MAX_TOPICS = 3
# Bump when the prompt or the rules change in a way that should allow a re-run (see --skip-done --stale).
CLASSIFIER_VERSION = "2026-12-10"
# Earlier curricula (e.g. Matemática B, programa de 2001): contents still in past exams but absent from the
# current Aprendizagens Essenciais. Hand-made from the official documents named in each file.
CURRICULA_DIR = Path(__file__).resolve().parent / "curricula"

# Exam code -> taxonomy subject. PLNM / Português Língua Segunda have no page on the site:
# they are tagged against Português (same domains) and marked approximate.
BY_CODE = {"635": "Matemática A", "623": "História A", "639": "Português", "706": "Desenho A",
           "839": "Português", "739": "Português", "239": "Português", "138": "Português",
           # 11.º ano exams (biennial subjects: the 10.º and 11.º topics)
           "702": "Biologia e Geologia", "715": "Física e Química A", "719": "Geografia A", "714": "Filosofia",
           "712": "Economia A", "735": "Matemática B", "835": "MACS", "708": "Geometria Descritiva A",
           "723": "História B", "724": "História da Cultura e das Artes", "550": "Inglês", "517": "Francês",
           "547": "Espanhol Iniciação", "847": "Espanhol", "501": "Alemão", "732": "Latim A", "734": "Literatura Portuguesa",
           "848": "Mandarim", "849": "Italiano"}
APPROX_CODES = {"839", "739", "239", "138"}
# Provas finais do 9.º ano (two-digit codes): 91 Português, 92 Matemática, 93/94 PLNM (A2/B1), 95 Português
# Língua Segunda. PLNM and PL2 are tagged against Português do 3.º ciclo and marked approximate, like the 12.º.
NINTH = {"91": ("Português 9.º ano", False), "92": ("Matemática 9.º ano", False), "93": ("Português 9.º ano", True),
         "94": ("Português 9.º ano", True), "95": ("Português 9.º ano", True)}


def ninth_grade_code(exam: dict) -> str | None:
    """Code of a prova final do 9.º ano: from the archive file name (/9ano/...), else a two-digit exam code.
    Same rule as ninthGradeCode in src/lib/siteExport/subjects.ts."""
    md = exam.get("metadata") or {}
    src = str(md.get("sourceUrl") or "")
    if "/9ano/" not in src.lower():
        # Like examCodeOf in subjects.ts: a three-digit code is a secundário exam; else a standalone 91–95.
        raw = str(md.get("examCode") or "")
        if re.search(r"\d{3}", raw):
            return None
        m = re.search(r"\b(9[1-5])\b", raw)
        return m.group(1) if m else None
    name = _plain(src.rsplit("/", 1)[-1])
    if "materna" in name:
        m = re.search(r"9[34]", name)
        return m.group() if m else "93"
    if "segunda" in name or re.search(r"(?<!\d)95(?!\d)", name):
        return "95"
    if "matem" in name:
        return "92"
    if "portug" in name:
        return "91"
    return None


PROMPT = """Classificas perguntas de Exames Nacionais portugueses pelas Aprendizagens Essenciais da disciplina.

Lista FECHADA de tópicos (id: ano | tema | tópico — conteúdos):
{topics}

Para cada pergunta, escolhe de 1 a {max} ids da lista, do mais ao menos relevante: o conteúdo que a pergunta
avalia diretamente (não o que apenas aparece no contexto). Usa SÓ ids da lista, copiados exatamente.
Classifica pelo conteúdo, mesmo que a pergunta diga pertencer a um programa antigo ou a outro ano, quando esse
conteúdo está nos conteúdos de um tópico da lista. Se o conteúdo avaliado não está em nenhum tópico da lista,
devolve lista vazia: não forces o tópico mais parecido.

Regras gerais:
- O primeiro id é o conteúdo que a pergunta avalia; os seguintes só se a resolução os exige mesmo. Na dúvida, menos ids.
- Lê os conteúdos completos de cada tópico e confirma que o período, a obra ou a técnica da pergunta lá cabe; o título não chega.
- Se o contexto que tens não chega para decidir (falta uma figura ou parte do texto) ou hesitas entre tópicos, classifica
  na mesma e junta o id da pergunta à lista "_duvidas".
{rules}
Responde só com JSON: {{"<id da pergunta>": ["<id do tópico>", ...], ..., "_duvidas": ["<id da pergunta>", ...]}}

{intro}
{questions}"""

FIRST_INTRO = "Perguntas:"
REVIEW_INTRO = """Perguntas a rever. Já foram classificadas uma vez (classificação provisória e motivo da revisão indicados);
agora tens o contexto completo. Devolve a classificação final de cada uma, mesmo que fique igual à provisória:"""
DOUBTS_KEY = "_duvidas"

# How much of each piece of context goes into a prompt. The first pass sends every question of the exam in one
# call; the review pass (--adaptive) sends only the flagged questions, so it can afford the full context.
LIMITS = {
    "first": {"statement": 4000, "option": 300, "source": 600, "criterion": 400, "asset": 250, "answer": 120},
    "review": {"statement": 8000, "option": 600, "source": 3000, "criterion": 3000, "asset": 800, "answer": 400},
}

# Fixes for the error patterns an independent review found (data/topics_review/RELATORIO.md).
SUBJECT_RULES = {
    "Português": """- Itens de áudio ("vai ouvir", "ouviu", gravação, telefonema, programa de rádio, entrevista): Oralidade/Compreensão,
  nunca Leitura. 12.º compreensão só para debate; 11.º para exposição ou discurso político; resto 10.º compreensão oral.
- Texto literário: Educação Literária do ano onde a obra/autor está, nunca Leitura. 10.º: trovadores, Fernão Lopes,
  Gil Vicente, Camões (lírica e Os Lusíadas). 11.º (séc. XVII–XIX): Padre António Vieira, Garrett (Frei Luís de Sousa),
  Camilo, Eça de Queirós, Antero, Cesário Verde. 12.º (séc. XX): Pessoa e heterónimos, Sttau Monteiro (Felizmente Há
  Luar!), Saramago, contos e poetas do séc. XX/XXI (ex.: Sophia, Miguel Torga, Manuel Alegre).
- Leitura de textos argumentativos só para artigo de opinião, apreciação crítica ou discurso político.
- Gramática: formas verbais, conjugação, modo conjuntivo, preposições e colocação do pronome = 10.º morfologia e
  semântica ou sintaxe (não valores aspetuais nem modalidade, salvo se a pergunta pede o valor aspetual/modal).
  Funções sintáticas e orações = sintaxe. Deíticos, anáfora e conectores = coesão/textualidade. 12.º lexicologia só
  para processos irregulares de formação de palavras, não para o significado de uma palavra.
- Exposição escrita sobre uma obra literária: tópico de Educação Literária da obra primeiro, Escrita depois.
- O autor e a obra vêm normalmente na citação no fim da fonte: usa-os para escolher o ano. Se a fonte não for
  literária (notícia, artigo, folheto, biografia ou texto informativo, mesmo sobre um escritor), é Leitura.
- Preposições, locuções prepositivas e conjunções/conectores numa frase = 10.º sintaxe; conectores entre frases ou
  parágrafos = coesão (11.º coesão textual). Morfologia e semântica é para formação de palavras e flexão.
- Deíticos e discurso direto/indireto (reprodução do discurso) = 11.º coesão textual e discurso.""",
    "Matemática A": """- Derivadas só se a resolução exige derivar. Equações na calculadora, calcular valores ou álgebra não são derivadas.
- Limites com e^x ou ln (ex.: (e^x−1)/x) incluem exponenciais e logaritmos; com sen(x)/x incluem 12.º trigonometria.
- Probabilidade calculada com combinatória: probabilidades primeiro, cálculo combinatório depois.
- Composição de funções: 12.º derivadas (é onde a lista a tem), não 10.º/11.º.
- Trigonometria básica (círculo trigonométrico, razões, funções e modelos periódicos): 11.º. 12.º trigonometria só para
  fórmulas da soma/duplicação, limite sen(x)/x ou derivadas trigonométricas.
- Equação de plano ou perpendicularidade com vetores: produto escalar primeiro.
- Itens em alternativa ("integra-se nos Programas… homologados em 2001 e 2002" / "nas Aprendizagens Essenciais"):
  classifica cada um pelo conteúdo que avalia; a referência ao programa não é razão para lista vazia.""",
    "História A": """- Arranque industrial em Inglaterra (séc. XVIII) é 11.º Triunfo dos Estados; industrialização do séc. XIX é transformações económicas.
- Fim da Monarquia Constitucional e projeto republicano antes de 1910: Portugal, uma sociedade capitalista periférica.
- 1.ª República, sua queda e golpe de 1926: Portugal no primeiro pós-guerra. Estado Novo até 1945: Portugal: o Estado Novo.
  Do pós-II Guerra a 1974 e democratização: Portugal, do autoritarismo à democracia.
- Neoliberalismo, Thatcher e globalização: A viragem para uma outra era; fim da Guerra Fria e bloco soviético: o tópico da Guerra Fria.
- União Europeia em geral (Maastricht, instituições, cidadania europeia, projeto europeu): o tópico do fim da Guerra
  Fria (inclui o aprofundamento da UE). "Portugal no novo quadro internacional" só quando o foco é Portugal.
- Anos 30 (crise de 1929, fascismos, estalinismo): O agudizar das tensões a partir dos anos 30, não o pós-guerra.
- Vanguardas artísticas europeias (fauvismo, cubismo, abstracionismo): As transformações das primeiras décadas do séc. XX.""",
}


def load_taxonomy() -> dict:
    return json.loads(TAXONOMY_PATH.read_text(encoding="utf-8"))


# Provas do ensino básico (2.º, 4.º, 5.º, 6.º and 8.º ano): site code (see basic_grade_code) -> taxonomy subject,
# approximate. Codes are "<grade>-<subject>": the archive gives no reliable official code for these provas.
BASIC = {
    "2-pem": ("Português e Estudo do Meio 2.º ano", False), "2-mem": ("Matemática e Estudo do Meio 2.º ano", False),
    "4-por": ("Português 4.º ano", False), "4-mat": ("Matemática 4.º ano", False),
    "4-plnm-a2": ("Português 4.º ano", True), "4-plnm-b1": ("Português 4.º ano", True),
    "5-por": ("Português 5.º ano", False), "5-mat": ("Matemática 5.º ano", False),
    "5-mcn": ("Matemática e Ciências Naturais 5.º ano", False), "5-hgp": ("História e Geografia de Portugal 5.º ano", False),
    "5-ing": ("Inglês 5.º ano", False), "5-pl2": ("Português 5.º ano", True),
    "6-por": ("Português 6.º ano", False), "6-mat": ("Matemática 6.º ano", False),
    "6-plnm-a2": ("Português 6.º ano", True), "6-plnm-b1": ("Português 6.º ano", True),
    "8-por": ("Português 8.º ano", False), "8-mat": ("Matemática 8.º ano", False),
    "8-cnfq": ("Ciências Naturais e Físico-Química 8.º ano", False), "8-his": ("História 8.º ano", False),
    "8-ing": ("Inglês 8.º ano", False), "8-pl2": ("Português 8.º ano", True),
}


def basic_grade_code(exam: dict) -> str | None:
    """Site code of a prova of the 2.º, 4.º, 5.º, 6.º or 8.º ano, from the archive path
    (/<grade>ano/<year>[-<phase>fase]/<file>.pdf). None for any other exam and for the practical provas
    (Educação Física, artes, TIC), which have no written questions. Same rule as basicGradeCode in
    src/lib/siteExport/subjects.ts; both are tested with tests/fixtures/basic_grade_codes.json."""
    src = str((exam.get("metadata") or {}).get("sourceUrl") or exam.get("sourceUrl") or "")
    m = re.search(r"/([24568])ano/(\d{4})", src, re.I)
    if not m:
        return None
    grade, year = m.group(1), int(m.group(2))
    name = _plain(src.rsplit("/", 1)[-1])
    if grade == "2":
        short = "pem" if "portug" in name else "mem" if "matem" in name else None
    elif "materna" in name:
        lvl = re.search(rf"(?<!\d){grade}([34])(?!\d)", name)
        # The 6.º ano 2012 files carry no level; from 2013 a plain file sits next to the "-64" one, so it is A2.
        short = (f"plnm-{'a2' if lvl.group(1) == '3' else 'b1'}" if lvl
                 else "plnm-a2" if grade == "6" and year >= 2013 else None)
    elif "segunda" in name:
        short = "pl2"
    elif grade in "58" and "ciencias" in name:
        short = "mcn" if grade == "5" else "cnfq"
    elif "matem" in name or re.search(r"(^|[^a-z])mat([^a-z]|$)", name):
        short = "mat"
    elif "histor" in name and grade in "58":
        short = "hgp" if grade == "5" else "his"
    elif "ingles" in name and grade in "58":
        short = "ing"
    elif "port" in name:
        short = "por"
    else:
        short = None
    return f"{grade}-{short}" if short else None


def exam_subject(exam: dict) -> tuple[str | None, bool]:
    md = exam.get("metadata") or {}
    # Exams from the EduQA archive carry the site's code in their metadata (src/lib/eduqa).
    site = str(md.get("siteCode") or "")
    if site in BASIC:
        return BASIC[site]
    if site in NINTH:
        return NINTH[site]
    if site in BY_CODE:
        return BY_CODE[site], site in APPROX_CODES
    basic = basic_grade_code(exam)
    if basic:
        return BASIC[basic]
    ninth = ninth_grade_code(exam)
    if ninth:
        return NINTH[ninth]
    code = (re.findall(r"\d{3}", str(md.get("examCode") or "")) or [""])[-1]
    if code in BY_CODE:
        return BY_CODE[code], code in APPROX_CODES
    t = _plain(md.get("subject"))
    if "materna" in t or "segunda" in t:
        return "Português", True
    # Only a full subject name counts: "matem"/"hist" alone sent Matemática B, MACS, História B and HCA to the
    # Matemática A / História A topics. Longest name first, so "matematica a" never matches inside another name.
    for name in sorted(set(BY_CODE.values()), key=len, reverse=True):
        if re.search(rf"\b{re.escape(_plain(name))}\b", t):
            return name, False
    return None, False


def _plain(text) -> str:
    t = unicodedata.normalize("NFD", str(text or "").lower())
    return " ".join("".join(c for c in t if not unicodedata.combining(c)).split())


def legacy_curricula(subject: str) -> list[dict]:
    """Earlier-curriculum files for a subject (see CURRICULA_DIR)."""
    out = []
    for p in sorted(CURRICULA_DIR.glob("*.json")):
        c = json.loads(p.read_text(encoding="utf-8"))
        if c.get("subject") != subject:
            continue
        for th in c.get("themes") or []:
            if not (th.get("id") and th.get("title") and th.get("grade") and th.get("topics")):
                raise ValueError(f"{p.name}: tema incompleto (id, title, grade e topics são obrigatórios): {th.get('id')}")
        out.append(c)
    return out


def curricula_hash(subject: str | None) -> str:
    """Fingerprint of the earlier-curriculum files of a subject: editing one makes --stale redo its exams."""
    data = json.dumps(legacy_curricula(subject) if subject else [], ensure_ascii=False, sort_keys=True)
    return hashlib.sha256(data.encode("utf-8")).hexdigest()[:12]


def topic_index(taxonomy: dict, subject: str) -> dict[str, dict]:
    """Current topics first, then the earlier-curriculum topics (marked with "curriculum")."""
    out = {}
    for grade, g in taxonomy["subjects"][subject]["grades"].items():
        for th in g["themes"]:
            for tp in th["topics"]:
                out[tp["id"]] = {"id": tp["id"], "grade": grade, "theme": th["title"], "topic": tp["title"], "items": tp["items"]}
    for c in legacy_curricula(subject):
        for th in c["themes"]:
            for tp in th["topics"]:
                if tp["id"] in out:
                    raise ValueError(f"id do currículo anterior repetido: {tp['id']}")
                out[tp["id"]] = {"id": tp["id"], "grade": th["grade"], "theme": th["title"], "topic": tp["title"],
                                 "items": tp["items"], "curriculum": c["curriculum"]}
    return out


def _clip(s: str, n: int) -> str:
    s = " ".join(str(s or "").split())
    return s if len(s) <= n else s[:n] + "…"


def _source_text(s: dict, n: int = 600) -> str:
    """Head and tail of a source: the author/work citation sits at the end of exam texts."""
    t = " ".join(str(s.get("text") or "").split())
    if not t:
        return _clip(s.get("description"), n // 2)
    return t if len(t) <= n else f"{t[:n // 2]} […] {t[-(n // 2):]}"


# Where the content of a criterion starts (after the scoring levels that come first in many of them).
_CRIT_START = re.compile(r"t[óo]picos de resposta|etapas de resolu|processo de resolu|cen[áa]rios de resposta"
                         r"|a resposta (?:deve )?(?:integrar|abordar|contemplar|integra)|aspec?tos? seguintes", re.I)
_CRIT_NEGATION = re.compile(r"\bn[ãa]o\b[^.;:]{0,40}$", re.I)
_CRIT_POINTS = re.compile(r"\(?\b\d{1,3}\s*pontos?\b\)?|\.{3,}", re.I)
# "os 2 pontos de interseção", "28 pontos percentuais": a quantity, not a score.
_NOT_SCORE_BEFORE = re.compile(r"\b(?:os|dos|nos|aos|entre|com|sem|são|há|tem|têm)\s*\(?$", re.I)
# Lower case only: "8 pontos Na resposta…" is a score followed by a new sentence.
_NOT_SCORE_AFTER = re.compile(r"^\s*(?:percentua|de\s|do\s|da\s|dos\s|das\s|em\s|no\s|na\s|que\s|distintos|médios)")


def criterion_text(raw, n: int) -> str:
    """The part of an official criterion that says what is assessed, without the scoring points."""
    t = " ".join(str(raw or "").split())
    # "não são apresentados tópicos de resposta" is not where the content starts.
    m = next((m for m in _CRIT_START.finditer(t) if not _CRIT_NEGATION.search(t[max(0, m.start() - 60):m.start()])), None)
    if m and m.start() > 0:
        t = t[m.start():]

    def drop(m: re.Match) -> str:
        if m.group(0).startswith(".") or not (_NOT_SCORE_BEFORE.search(t[max(0, m.start() - 12):m.start()])
                                              or _NOT_SCORE_AFTER.match(t[m.end():m.end() + 14])):
            return " "
        return m.group(0)
    return _clip(_CRIT_POINTS.sub(drop, t), n)


def _ref_id(r) -> str:
    return str(r if isinstance(r, str) else (r or {}).get("assetId") or (r or {}).get("id") or "")


def _option(o: dict, n: int) -> str:
    """Option text; an option drawn as an image goes by its description."""
    t = _clip(o.get("text"), n)
    if not t and o.get("imageAlt"):
        t = "[imagem] " + _clip(o.get("imageAlt"), n)
    return f"{o.get('letter')}) {t}"


def asset_text(a: dict, n: int) -> str:
    """What a figure or table shows: its description, or a table's own cells when the description is generic."""
    d = " ".join(str(a.get("description") or "").split())
    rows = a.get("rows") if isinstance(a.get("rows"), list) else []
    if rows and (not d or len(d) < 60):
        cells = [" / ".join(str(v) for v in (r.values() if isinstance(r, dict) else r)) for r in rows]
        d = (d + ": " if d else "") + " | ".join(cells)
    if not d:
        return ""
    return ("(descrição automática, pode ter erros) " if a.get("hallucination_risk") else "") + _clip(d, n)


def _own_assets(q: dict, sources: dict, assets: dict) -> list[dict]:
    """Figures and tables the question points to directly, not already sent with one of its sources."""
    covered = {_ref_id(r) for ref in q.get("sourceRefs") or [] for r in (sources.get(ref.get("sourceId")) or {}).get("assetRefs") or []}
    ids = dict.fromkeys(_ref_id(r) for k in ("assetRefs", "imageRefs", "tableRefs") for r in q.get(k) or [])
    return [assets.get(i) or {"id": i} for i in ids if i and i not in covered]


def review_reasons(q: dict, answer: dict, doubts: set, topics: dict, lim: dict) -> list[str]:
    """Why a question should get the review pass (empty: the first answer stands)."""
    qid = q["questionId"]
    raw = answer.get(qid)
    out = []
    if qid in doubts:
        out.append("o classificador teve dúvidas")
    if raw == []:
        out.append("ficou sem tópico")
    elif not isinstance(raw, list) or not any(resolve_id(i, topics) for i in raw):
        out.append("resposta em falta ou inválida")
    if len(" ".join(str(q.get("statement") or "").split())) > lim["statement"] or any(
            len(" ".join(str(o.get("text") or "").split())) > lim["option"] for o in q.get("options") or []):
        out.append("enunciado ou opções cortados")
    return out


def build_prompt(exam: dict, topics: dict[str, dict], criteria: dict | None, subject: str,
                 review: dict[str, dict] | None = None) -> str:
    """The first pass (every question), or with `review` ({qid: {"ids", "reasons"}}) the review pass: only those
    questions, with their full context and provisional answer."""
    lim = LIMITS["review" if review is not None else "first"]
    # Full item lists: clipping them hid the items that tell periods/works apart.
    topic_lines = "\n".join(
        f"{t['id']}: {'[programa anterior] ' if t.get('curriculum') else ''}{t['grade']}.º | {t['theme']} | {t['topic']} — {'; '.join(t['items'])}"
        for t in topics.values()
    )
    legacy_rule = ("- Tópicos marcados [programa anterior]: conteúdos de um programa antigo que já não estão nas Aprendizagens "
                   "Essenciais. Usa-os só quando nenhum tópico atual da lista avalia esse conteúdo.\n"
                   if any(t.get("curriculum") for t in topics.values()) else "")
    sources = {s.get("sourceId"): s for s in exam.get("sources") or []}
    assets = {a.get("id"): a for a in exam.get("assets") or [] if isinstance(a, dict) and a.get("id")}
    crit = {it.get("questionId"): it for it in (criteria or {}).get("items") or [] if it.get("status") == "matched"}
    blocks = []
    for q in exam.get("questions") or []:
        qid = q["questionId"]
        if review is not None and qid not in review:
            continue
        parts = [f"### {qid} ({q.get('displayNumber') or q.get('number')}, {q.get('type')})", _clip(q.get("statement"), lim["statement"])]
        opts = " | ".join(_option(o, lim["option"]) for o in q.get("options") or [])
        if opts:
            parts.append("Opções: " + opts)
        for ref in q.get("sourceRefs") or []:
            s = sources.get(ref.get("sourceId"))
            if s:
                parts.append(f"Fonte {s.get('label') or ''}: {_source_text(s, lim['source'])}")
                # The review also gets what the source's own figures and tables show (the first pass sends only its text).
                if review is not None and s.get("text"):
                    for r in s.get("assetRefs") or []:
                        text = asset_text(assets.get(_ref_id(r)) or {}, lim["asset"])
                        if text and text not in parts[-1]:
                            parts.append(f"  {(assets.get(_ref_id(r)) or {}).get('label') or 'Figura'}: {text}")
        for a in _own_assets(q, sources, assets):
            text = asset_text(a, lim["asset"])
            if text:
                parts.append(f"{a.get('label') or a.get('type') or 'Figura'}: {text}")
        item = crit.get(qid) or {}
        if item.get("answer"):
            parts.append("Resposta oficial: " + _clip(item["answer"], lim["answer"]))
        if item.get("rawText"):
            parts.append("Critério: " + criterion_text(item["rawText"], lim["criterion"]))
        if review is not None:
            r = review[qid]
            ids = [i for i in r.get("ids") or [] if isinstance(i, str)]
            parts.append(f"Classificação provisória: {json.dumps(ids, ensure_ascii=False)} — rever porque: {'; '.join(r.get('reasons') or [])}")
        blocks.append("\n".join(parts))
    rules = legacy_rule + (SUBJECT_RULES[subject] + "\n" if SUBJECT_RULES.get(subject) else "")
    return PROMPT.format(topics=topic_lines, max=MAX_TOPICS, rules=rules, questions="\n\n".join(blocks),
                         intro=REVIEW_INTRO if review is not None else FIRST_INTRO)


def _load(exam_id: str) -> tuple[dict, dict | None]:
    exam = json.loads((OUTPUT_DIR / f"{exam_id}.json").read_text(encoding="utf-8"))
    cp = OUTPUT_DIR / f"{exam_id}.criteria.json"
    criteria = json.loads(cp.read_text(encoding="utf-8")) if cp.exists() else None
    return exam, criteria


def resolve_id(raw, topics: dict[str, dict]) -> str | None:
    """Exact id, or the model's shortened form '<subject>.<grade>.<topic>' (theme segment dropped) if it names one topic."""
    if not isinstance(raw, str):
        return None
    if raw in topics:
        return raw
    parts = raw.split(".")
    if len(parts) < 3:
        return None
    hits = [i for i in topics if i.startswith(f"{parts[0]}.{parts[1]}.") and i.endswith("." + parts[-1])]
    return hits[0] if len(hits) == 1 else None


# Per-question outcome of a run, kept in metadata.topicTaxonomy.questions:
#   classified  topics written from the model's answer
#   no_match    the model returned an empty list: no topic of the list covers the question (a decision)
#   omitted     the question was missing from the answer: previous topics kept, to classify again
#   invalid     the answer had only ids outside the list: previous topics kept, to classify again
#   locked      listed in metadata.topicTaxonomy.locked (checked by hand): never rewritten
#   unstable    --runs 2: both runs answered but disagreed (or both found no topic for a question that has topics):
#               it keeps its topics and is left for a person (metadata.topicTaxonomy.consensus says why). Only a
#               question that still has topics gets it; one without topics stays pending (omitted) for a re-run.
FINAL_STATUSES = {"classified", "no_match", "locked", "unstable"}


def apply_topics(exam: dict, answer: dict, topics: dict[str, dict]) -> dict:
    """Write validated topics into the exam without losing earlier ones. Returns the run report:
    {"status": {qid: status}, "rejected": {qid: [raw ids]}, "untagged": [qid without topics]}."""
    meta = (exam.get("metadata") or {}).get("topicTaxonomy") or {}
    locked = set(meta.get("locked") or [])
    answer = answer if isinstance(answer, dict) else {}
    status: dict[str, str] = {}
    rejected: dict[str, list] = {}
    had = {q["questionId"] for q in exam.get("questions") or [] if q.get("topics")}
    for q in exam.get("questions") or []:
        qid = q["questionId"]
        if qid in locked:
            status[qid] = "locked"
            continue
        # Topics kept from an earlier run must still be in the list (a new taxonomy may have dropped them).
        q["topics"] = [t for t in q.get("topics") or [] if isinstance(t, dict) and t.get("id") in topics]
        if qid not in answer:
            status[qid] = "omitted"
            continue
        raw = answer[qid]
        if not isinstance(raw, list):
            status[qid] = "invalid"
            rejected[qid] = [raw]
            continue
        ids = [resolve_id(i, topics) for i in raw]
        bad = [r for r, i in zip(raw, ids) if not i]
        if bad:
            rejected[qid] = bad
        ids = list(dict.fromkeys(i for i in ids if i))[:MAX_TOPICS]
        if not raw:
            status[qid] = "no_match"  # applied below, unless the whole answer looks lazy
        elif not ids:
            status[qid] = "invalid"  # only unknown ids: keep what the question had
        else:
            q["topics"] = [{k: topics[i][k] for k in ("id", "grade", "theme", "topic", "curriculum") if k in topics[i]} for i in ids]
            status[qid] = "classified"
    # An answer that empties most questions that had topics is not trusted: those keep their topics and stay pending.
    dropped = [qid for qid, s in status.items() if s == "no_match" and qid in had]
    suspect = len(dropped) >= 3 and len(dropped) > len(had) / 2
    for q in exam.get("questions") or []:
        if status.get(q["questionId"]) == "no_match":
            if suspect and q["questionId"] in had:
                status[q["questionId"]] = "suspect_empty"
            else:
                q["topics"] = []
    untagged = [q["questionId"] for q in exam.get("questions") or [] if not q.get("topics")]
    return {"status": status, "rejected": rejected, "untagged": untagged, "suspectEmpty": suspect}


def is_complete(exam: dict) -> bool:
    """Every question of the exam has a final classification outcome from a run (see FINAL_STATUSES).
    Exams classified before outcomes were recorded count as complete when every question has topics."""
    meta = (exam.get("metadata") or {}).get("topicTaxonomy")
    questions = exam.get("questions") or []
    if not meta:
        return False
    states = meta.get("questions")
    if states is None:
        return all(q.get("topics") for q in questions)
    locked = set(meta.get("locked") or [])
    # An unstable question is settled only while it keeps topics; without them it must be classified again.
    return all(q["questionId"] in locked or (states.get(q["questionId"]) in FINAL_STATUSES
                                             and (states.get(q["questionId"]) != "unstable" or bool(q.get("topics"))))
               for q in questions)


def is_done(exam: dict, taxonomy: dict, stale: bool = False) -> bool:
    """Nothing to do for --skip-done: complete, and (with stale) on the current taxonomy and classifier."""
    if not is_complete(exam):
        return False
    if not stale:
        return True
    meta = exam["metadata"]["topicTaxonomy"]
    return (meta.get("fetchedAt") == taxonomy.get("fetchedAt") and meta.get("classifierVersion") == CLASSIFIER_VERSION
            and meta.get("curriculaHash", curricula_hash(None)) == curricula_hash(meta.get("subject")))


def write_exam(exam_id: str, exam: dict) -> None:
    """Write through a temp file and rename, so an interrupted run never leaves a half-written JSON."""
    path = OUTPUT_DIR / f"{exam_id}.json"
    tmp = path.with_name(f".{path.name}.{os.getpid()}.{threading.get_ident()}.tmp")
    tmp.write_text(json.dumps(exam, ensure_ascii=False, indent=2), encoding="utf-8")
    try:
        for attempt in range(5):  # Windows: the file may be open in another process (antivirus, indexer, reader)
            try:
                os.replace(tmp, path)
                return
            except PermissionError:
                if attempt == 4:
                    raise
                time.sleep(0.5 * (attempt + 1))
    finally:
        tmp.unlink(missing_ok=True)


def record_failure(exam_id: str, error: str) -> None:
    """Keep a failed run visible in the exam JSON (topics untouched), so it can be retried on its own."""
    try:
        exam, _ = _load(exam_id)
    except (OSError, ValueError):
        return
    meta = exam.setdefault("metadata", {}).setdefault("topicTaxonomy", {})
    meta["lastError"] = {"message": str(error)[:500], "at": _now()}
    write_exam(exam_id, exam)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _ask(prompt: str) -> tuple[dict | None, float]:
    """One model call: (parsed JSON answer or None, cost)."""
    payload = {
        "model": OPENROUTER_MODEL,
        "messages": [{"role": "user", "content": prompt}],
        "max_tokens": 8000,
        "temperature": 0,
        "response_format": {"type": "json_object"},
        "reasoning": {"enabled": False} if OPENROUTER_REASONING == "off" else {"effort": OPENROUTER_REASONING},
    }
    data = _post_with_retries(payload, timeout=600)
    answer = _parse_json(((data or {}).get("choices") or [{}])[0].get("message", {}).get("content") or "") if data else None
    return (answer if isinstance(answer, dict) else None), float(((data or {}).get("usage") or {}).get("cost") or 0)


def review_targets(exam: dict, answer: dict, doubts: set, topics: dict) -> dict[str, list[str]]:
    """{qid: reasons} of the questions that get the review pass; locked questions never do."""
    locked = set(((exam.get("metadata") or {}).get("topicTaxonomy") or {}).get("locked") or [])
    out = {}
    for q in exam.get("questions") or []:
        if q["questionId"] not in locked:
            reasons = review_reasons(q, answer, doubts, topics, LIMITS["first"])
            if reasons:
                out[q["questionId"]] = reasons
    return out


def merge_review(answer: dict, review_answer: dict | None, targets: dict, topics: dict,
                 had: set[str] | frozenset = frozenset()) -> list[str]:
    """Take the review pass's answer for the reviewed questions, never losing a valid classification:
    - a review answer with at least one known id replaces the first;
    - an empty review answer ("no topic") stands only if neither the first answer nor the saved topics (`had`:
      questions that already have topics in the file) are valid: a lone review cannot empty a classified question;
    - anything else (missing, not a list, only unknown ids) keeps the first.
    Returns the questions whose answer changed."""
    def valid(v) -> bool:
        return isinstance(v, list) and any(resolve_id(i, topics) for i in v)
    changed = []
    for qid in targets:
        new = (review_answer or {}).get(qid)
        if valid(new) or (new == [] and not valid(answer.get(qid)) and qid not in had):
            if new != answer.get(qid):
                changed.append(qid)
            answer[qid] = new
    return changed


def pop_doubts(answer: dict) -> set[str]:
    """Remove the doubts list from an answer (also misspelt: "_dúvidas", "duvidas") and return its question ids."""
    out: set[str] = set()
    for k in [k for k in answer if isinstance(k, str) and _plain(k).strip("_ ") in ("duvidas", "duvida")]:
        v = answer.pop(k)
        if isinstance(v, list):
            out |= {str(x) for x in v}
    return out


def _norm_answer(raw, topics: dict) -> list[str] | None:
    """A question's answer as known ids (deduplicated, capped), or None when it is unusable (missing, not a list,
    or only unknown ids). [] is an explicit "no topic"."""
    if not isinstance(raw, list):
        return None
    ids = list(dict.fromkeys(i for i in (resolve_id(r, topics) for r in raw) if i))[:MAX_TOPICS]
    return None if raw and not ids else ids


def consensus(a: dict, b: dict, topics: dict, had: set[str] | frozenset = frozenset()) -> tuple[dict, dict[str, str]]:
    """Two independent answers -> (agreed answer, {qid: why it is unstable}).
    A question is agreed when both runs give the same main topic and the same set of topics. Both finding no topic
    is agreed only for a question that has no topics yet (`had`): a classified question is never emptied this way.
    A question one run missed or answered only with unknown ids is neither: it is left out (pending, to retry)."""
    out, unstable = {}, {}
    for qid in dict.fromkeys([*a, *b]):
        x, y = _norm_answer(a.get(qid), topics), _norm_answer(b.get(qid), topics)
        if x is None or y is None:
            continue
        elif x[:1] != y[:1] or set(x) != set(y):
            unstable[qid] = "as corridas discordam"
        elif not x and qid in had:
            unstable[qid] = "as duas corridas não encontram tópico, mas a pergunta tem tópicos: rever à mão"
        else:
            out[qid] = x
    return out, unstable


def _one_run(exam: dict, topics: dict, criteria: dict | None, subject: str, adaptive: bool) -> tuple[dict | None, float, dict]:
    """First pass and, with adaptive, the review pass: (answer or None, cost, review record)."""
    answer, cost = _ask(build_prompt(exam, topics, criteria, subject))
    if answer is None:
        return None, cost, {}
    doubts = pop_doubts(answer)
    # Adaptive: a second call only for the questions that need it, with their full context.
    targets = review_targets(exam, answer, doubts, topics)
    review = {"mode": "adaptive" if adaptive else "off", "flagged": targets}
    if adaptive and targets:
        provisional = {qid: {"ids": answer.get(qid) if isinstance(answer.get(qid), list) else [], "reasons": r} for qid, r in targets.items()}
        review_answer, cost2 = _ask(build_prompt(exam, topics, criteria, subject, review=provisional))
        cost += cost2
        if review_answer is None:
            review["error"] = "a revisão não devolveu JSON: fica a primeira classificação"
        else:
            pop_doubts(review_answer)
            had = {q["questionId"] for q in exam.get("questions") or [] if any(isinstance(t, dict) and t.get("id") in topics for t in q.get("topics") or [])}
            review["changed"] = merge_review(answer, review_answer, targets, topics, had)
    return answer, cost, review


def classify(exam_id: str, taxonomy: dict, adaptive: bool = False, write: bool = True, runs: int = 1) -> dict:
    """Tag one exam. write=False: nothing is written; returns the questions whose topics would change.
    runs=2: two independent runs; only the questions both agree on are written (see consensus)."""
    exam, criteria = _load(exam_id)
    subject, approx = exam_subject(exam)
    if not subject or subject not in taxonomy["subjects"]:
        return {"exam": exam_id, "error": "disciplina sem tópicos no site"}
    topics = topic_index(taxonomy, subject)
    answer, cost, review = _one_run(exam, topics, criteria, subject, adaptive)
    unstable: dict[str, str] = {}
    if answer is not None and runs >= 2:
        second, cost2, review2 = _one_run(exam, topics, criteria, subject, adaptive)
        cost += cost2
        if second is None:
            answer = None
        else:
            had = {q["questionId"] for q in exam.get("questions") or [] if any(isinstance(t, dict) and t.get("id") in topics for t in q.get("topics") or [])}
            answer, unstable = consensus(answer, second, topics, had)
            # Agreeing with what is stored (same main topic, same set) changes nothing, not even the order.
            current = {q["questionId"]: [t.get("id") for t in q.get("topics") or [] if isinstance(t, dict)] for q in exam.get("questions") or []}
            for qid, ids in answer.items():
                cur = current.get(qid) or []
                if ids and ids[:1] == cur[:1] and set(ids) == set(cur):
                    answer[qid] = cur
            review = {**review, "flagged": {**review.get("flagged", {}), **review2.get("flagged", {})},
                      "changed": sorted(set(review.get("changed") or []) | set(review2.get("changed") or []))}
    if answer is None:
        if write:
            record_failure(exam_id, "modelo não devolveu JSON")
        return {"exam": exam_id, "error": "modelo não devolveu JSON", "cost": cost}
    # Re-read right before writing: the criteria step may have rewritten the file meanwhile.
    exam, _ = _load(exam_id)
    before = {q["questionId"]: [t.get("id") for t in q.get("topics") or []] for q in exam.get("questions") or []}
    report = apply_topics(exam, answer, topics)
    known = {q["questionId"] for q in exam.get("questions") or []}
    locked_now = set(((exam.get("metadata") or {}).get("topicTaxonomy") or {}).get("locked") or [])
    unstable = {q: why for q, why in unstable.items() if q in known and q not in locked_now}
    # Left out of the answer, so apply_topics kept their topics; "unstable" (final) only if they still have some.
    with_topics = {q["questionId"] for q in exam.get("questions") or [] if q.get("topics")}
    unstable = {q: why for q, why in unstable.items() if q in with_topics}
    for qid in unstable:
        report["status"][qid] = "unstable"
    unknown = sorted(k for k in answer if k not in known)
    prev = (exam.get("metadata") or {}).get("topicTaxonomy") or {}
    # Outcomes accumulate: a question omitted now keeps the outcome of an earlier run that classified it.
    old = {q: s for q, s in (prev.get("questions") or {}).items() if s != "locked" or q in set(prev.get("locked") or [])}
    states = {**old, **{q: s for q, s in report["status"].items()
                                                    if s in FINAL_STATUSES or old.get(q) not in FINAL_STATUSES}}
    meta = {
        "subject": subject,
        "approximate": approx,
        "source": taxonomy["source"],
        "fetchedAt": taxonomy["fetchedAt"],
        "model": OPENROUTER_MODEL,
        "classifierVersion": CLASSIFIER_VERSION,
        "curriculaHash": curricula_hash(subject),
        "updatedAt": _now(),
        "questions": {q: states[q] for q in sorted(known) if q in states},
    }
    if prev.get("locked"):
        meta["locked"] = prev["locked"]
    if report["suspectEmpty"]:
        meta["suspectEmpty"] = True  # the model emptied most classified questions: kept as they were, to re-run
    if report["rejected"] or unknown:
        meta["rejected"] = {**report["rejected"], **({"_unknownQuestions": unknown} if unknown else {})}
    # Why each question is unstable survives later runs while it stays unstable.
    reasons = {q: why for q, why in ((prev.get("consensus") or {}).get("unstable") or {}).items()
               if meta["questions"].get(q) == "unstable"}
    reasons.update(unstable)
    if reasons:
        meta["consensus"] = {"runs": max(runs, int((prev.get("consensus") or {}).get("runs") or 0)), "unstable": reasons}
    if review.get("flagged"):
        meta["review"] = review  # flagged questions and why; with --adaptive, which ones the review changed
    exam.setdefault("metadata", {})["topicTaxonomy"] = meta
    meta["complete"] = is_complete(exam)
    if not write:
        diff = {q["questionId"]: {"before": before.get(q["questionId"]), "after": [t["id"] for t in q.get("topics") or []],
                                  **({"review": review["flagged"][q["questionId"]]} if q["questionId"] in review["flagged"] else {})}
                for q in exam.get("questions") or [] if before.get(q["questionId"]) != [t["id"] for t in q.get("topics") or []]}
        return {"exam": exam_id, "subject": subject, "questions": len(known), "flagged": len(review.get("flagged") or {}),
                "changedByReview": review.get("changed") or [], "reviewError": review.get("error"), "unstable": unstable,
                "diff": diff, "cost": cost}
    write_exam(exam_id, exam)
    no_topics = {q["questionId"] for q in exam.get("questions") or [] if not q.get("topics")}
    pending = sorted(q for q, s in meta["questions"].items() if s not in FINAL_STATUSES or (s == "unstable" and q in no_topics))
    return {"exam": exam_id, "subject": subject, "questions": len(known), "untagged": report["untagged"],
            "pending": pending, "complete": meta["complete"], "flagged": len(review.get("flagged") or {}),
            "changed": len(review.get("changed") or []), "unstable": len(unstable), "cost": cost}


def safe_classify(exam_id: str, taxonomy: dict, adaptive: bool = False, write: bool = True, runs: int = 1) -> dict:
    """classify(), with any failure (network, API) recorded in the exam JSON instead of stopping a batch."""
    try:
        return classify(exam_id, taxonomy, adaptive, write, runs)
    except Exception as e:  # noqa: BLE001
        if not write:
            return {"exam": exam_id, "error": f"{type(e).__name__}: {e}"}
        try:
            record_failure(exam_id, f"{type(e).__name__}: {e}")
        except Exception:  # noqa: BLE001  (the JSON itself cannot be written: the error is still returned)
            pass
        return {"exam": exam_id, "error": f"{type(e).__name__}: {e}"}


def prompt_sizes(exam: dict, criteria: dict | None, taxonomy: dict) -> dict | None:
    """Characters of the first-pass prompt and of the review prompt for the questions flagged before any answer
    (cut statements or options); the model's doubts and empty answers only show up in a run."""
    subject, _ = exam_subject(exam)
    if subject not in taxonomy["subjects"]:
        return None
    topics = topic_index(taxonomy, subject)
    any_id = next(iter(topics))
    known = {q["questionId"]: [any_id] for q in exam.get("questions") or []}
    targets = review_targets(exam, known, set(), topics)
    review = {q: {"ids": [], "reasons": r} for q, r in targets.items()}
    # Rough ceiling: every question reviewed, with a full provisional answer and every reason.
    worst = [i for i in list(topics)[:MAX_TOPICS]]
    every = {q: {"ids": worst, "reasons": ["o classificador teve dúvidas", "resposta em falta ou inválida", "enunciado ou opções cortados"]}
             for q in known}
    return {"first": len(build_prompt(exam, topics, criteria, subject)), "questions": len(known), "flagged": len(targets),
            "review": len(build_prompt(exam, topics, criteria, subject, review=review)) if targets else 0,
            "reviewAll": len(build_prompt(exam, topics, criteria, subject, review=every)) if every else 0}


def estimate(exam_ids: list[str], taxonomy: dict, adaptive: bool = False, runs: int = 1) -> None:
    """Rough cost before a batch run: ~3.5 chars per token, ~40 output tokens per question. With --adaptive, adds
    the review calls for the questions known to need one before the run (doubts of the model come on top)."""
    r = httpx.get(f"{OPENROUTER_BASE_URL}/models", headers={"Authorization": f"Bearer {OPENROUTER_API_KEY}"}, timeout=60)
    price = next((m["pricing"] for m in r.json()["data"] if m["id"] == OPENROUTER_MODEL), None)
    tin = tout = 0.0
    flagged = 0
    first_in = first_out = max_in = max_out = 0.0  # upper bound: every exam gets a review of every question
    for eid in exam_ids:
        sizes = prompt_sizes(*_load(eid), taxonomy)
        if not sizes:
            continue
        tin += sizes["first"] / 3.5
        tout += 40 * sizes["questions"] + 300  # + reasoning
        first_in, first_out = first_in + sizes["first"] / 3.5, first_out + 40 * sizes["questions"] + 300
        max_in += sizes["reviewAll"] / 3.5
        max_out += 40 * sizes["questions"] + 300
        if adaptive and sizes["flagged"]:
            flagged += sizes["flagged"]
            tin += sizes["review"] / 3.5
            tout += 40 * sizes["flagged"] + 300
    def usd(i: float, o: float) -> float | None:
        return round(i * float(price["prompt"]) + o * float(price["completion"]), 3) if price else None
    # --runs 2: every call is made twice.
    tin, tout, first_in, first_out, max_in, max_out = (v * runs for v in (tin, tout, first_in, first_out, max_in, max_out))
    out = {"exams": len(exam_ids), "runs": runs, "inputTokens": int(tin), "outputTokens": int(tout), "model": OPENROUTER_MODEL,
           "estimatedUsd": usd(tin, tout)}
    if adaptive:
        out.update({"flaggedBeforeRun": flagged, "approxMaxUsd": usd(first_in + max_in, first_out + max_out),
                    "note": "estimatedUsd só conta as revisões já previsíveis; as dúvidas do modelo e as respostas vazias "
                            "só se conhecem na corrida. approxMaxUsd: aproximação do pior caso, uma revisão de todas as perguntas em "
                            "todos os exames (~3,5 caracteres por token, sem tokens de raciocínio do modelo)."})
    print(json.dumps(out, ensure_ascii=False))


def main() -> None:
    ap = argparse.ArgumentParser(description="Tag exam questions with Aprendizagens Essenciais topics.")
    ap.add_argument("exam_ids", nargs="*")
    ap.add_argument("--all", action="store_true", help="every exam in data/output")
    ap.add_argument("--estimate", action="store_true", help="only print the estimated cost")
    ap.add_argument("--skip-done", action="store_true",
                    help="skip exams whose every question already has a final outcome (classified, no_match, locked, or "
                         "unstable while it keeps topics)")
    ap.add_argument("--stale", action="store_true",
                    help="with --skip-done, also redo exams classified with another taxonomy fetch or classifier version")
    ap.add_argument("--dry-run", action="store_true", help="only list the exams that would be classified")
    ap.add_argument("--subject", help='only exams of this taxonomy subject, e.g. "Matemática B"')
    ap.add_argument("--workers", type=int, default=6)
    ap.add_argument("--no-write", action="store_true",
                    help="classify (paid) but write nothing: print, per exam, the questions whose topics would change")
    ap.add_argument("--runs", type=int, choices=(1, 2), default=1,
                    help="2: two independent runs per exam (double cost); a question changes only when both agree")
    ap.add_argument("--adaptive", action="store_true",
                    help="second call per exam, only for the questions flagged for review, with their full context")
    args = ap.parse_args()

    taxonomy = load_taxonomy()
    ids = args.exam_ids
    if args.all:
        ids = sorted(p.stem for p in OUTPUT_DIR.glob("exam_*.json") if not p.stem.endswith(".criteria"))
    if args.subject:
        ids = [i for i in ids if exam_subject(_load(i)[0])[0] == args.subject]
    if args.skip_done:
        def todo(i: str) -> bool:
            exam = _load(i)[0]
            # A subject without a topic list cannot be classified: nothing to redo.
            return exam_subject(exam)[0] in taxonomy["subjects"] and not is_done(exam, taxonomy, args.stale)
        ids = [i for i in ids if todo(i)]
    if args.dry_run:
        print(json.dumps({"exams": len(ids), "ids": ids}, ensure_ascii=False))
        return None
    if args.estimate:
        return estimate(ids, taxonomy, args.adaptive, args.runs)

    total = 0.0
    with ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
        for res in pool.map(lambda i: safe_classify(i, taxonomy, args.adaptive, not args.no_write, args.runs), ids):
            total += res.get("cost") or 0
            print(json.dumps(res, ensure_ascii=False), flush=True)
    print(json.dumps({"done": len(ids), "costUsd": round(total, 4)}), flush=True)


if __name__ == "__main__":
    main()
