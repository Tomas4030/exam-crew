"""Tag every exam question with the Aprendizagens Essenciais topics it tests.

The topic list (pipeline/data/taxonomy.json, from scripts/fetch_taxonomy.py) is the source of truth:
the model may only answer with its topic ids. One model call per exam; result is written into
data/output/<exam_id>.json as questions[].topics and metadata.topicTaxonomy.

  uv run python -m src.topics.classify <exam_id> [...]
  uv run python -m src.topics.classify --all [--estimate] [--workers 6] [--skip-done]
"""
from __future__ import annotations

import argparse
import json
import re
import unicodedata
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import httpx

from ..config import OPENROUTER_API_KEY, OPENROUTER_BASE_URL, OPENROUTER_MODEL, OPENROUTER_REASONING, OUTPUT_DIR
from ..tools.vision_tool import _parse_json, _post_with_retries

TAXONOMY_PATH = Path(__file__).resolve().parents[2] / "data" / "taxonomy.json"
MAX_TOPICS = 3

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

PROMPT = """Classificas perguntas de Exames Nacionais portugueses pelas Aprendizagens Essenciais da disciplina.

Lista FECHADA de tópicos (id: ano | tema | tópico — conteúdos):
{topics}

Para cada pergunta, escolhe de 1 a {max} ids da lista, do mais ao menos relevante: o conteúdo que a pergunta
avalia diretamente (não o que apenas aparece no contexto). Usa SÓ ids da lista, copiados exatamente.
Classifica pelo conteúdo, mesmo que a pergunta diga pertencer a um programa antigo ou a outro ano: escolhe o tópico
mais próximo. Devolve lista vazia só se o conteúdo não existir em nenhum tópico da lista.

Regras gerais:
- O primeiro id é o conteúdo que a pergunta avalia; os seguintes só se a resolução os exige mesmo. Na dúvida, menos ids.
- Lê os conteúdos completos de cada tópico e confirma que o período, a obra ou a técnica da pergunta lá cabe; o título não chega.
{rules}
Responde só com JSON: {{"<id da pergunta>": ["<id do tópico>", ...], ...}}

Perguntas:
{questions}"""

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
- Equação de plano ou perpendicularidade com vetores: produto escalar primeiro.""",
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


def exam_subject(exam: dict) -> tuple[str | None, bool]:
    md = exam.get("metadata") or {}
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


def topic_index(taxonomy: dict, subject: str) -> dict[str, dict]:
    out = {}
    for grade, g in taxonomy["subjects"][subject]["grades"].items():
        for th in g["themes"]:
            for tp in th["topics"]:
                out[tp["id"]] = {"id": tp["id"], "grade": grade, "theme": th["title"], "topic": tp["title"], "items": tp["items"]}
    return out


def _clip(s: str, n: int) -> str:
    s = " ".join(str(s or "").split())
    return s if len(s) <= n else s[:n] + "…"


def _source_text(s: dict) -> str:
    """Head and tail of a source: the author/work citation sits at the end of exam texts."""
    t = " ".join(str(s.get("text") or "").split())
    if not t:
        return _clip(s.get("description"), 300)
    return t if len(t) <= 600 else f"{t[:300]} […] {t[-300:]}"


def build_prompt(exam: dict, topics: dict[str, dict], criteria: dict | None, subject: str) -> str:
    # Full item lists: clipping them hid the items that tell periods/works apart.
    topic_lines = "\n".join(
        f"{t['id']}: {t['grade']}.º | {t['theme']} | {t['topic']} — {'; '.join(t['items'])}" for t in topics.values()
    )
    sources = {s.get("sourceId"): s for s in exam.get("sources") or []}
    crit = {it.get("questionId"): it for it in (criteria or {}).get("items") or [] if it.get("status") == "matched"}
    blocks = []
    for q in exam.get("questions") or []:
        parts = [f"### {q['questionId']} ({q.get('displayNumber') or q.get('number')}, {q.get('type')})", _clip(q.get("statement"), 1600)]
        opts = " | ".join(f"{o.get('letter')}) {_clip(o.get('text'), 120)}" for o in q.get("options") or [])
        if opts:
            parts.append("Opções: " + opts)
        for ref in q.get("sourceRefs") or []:
            s = sources.get(ref.get("sourceId"))
            if s:
                parts.append(f"Fonte {s.get('label') or ''}: {_source_text(s)}")
        if q["questionId"] in crit and crit[q["questionId"]].get("rawText"):
            parts.append("Critério: " + _clip(crit[q["questionId"]]["rawText"], 300))
        blocks.append("\n".join(parts))
    rules = SUBJECT_RULES.get(subject, "")
    return PROMPT.format(topics=topic_lines, max=MAX_TOPICS, rules=rules + "\n" if rules else "", questions="\n\n".join(blocks))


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


def apply_topics(exam: dict, answer: dict, topics: dict[str, dict]) -> list[str]:
    """Write validated topics into the exam; returns the ids of questions left without a topic."""
    untagged = []
    for q in exam.get("questions") or []:
        ids = answer.get(q["questionId"]) if isinstance(answer, dict) else None
        ids = [r for r in (resolve_id(i, topics) for i in (ids if isinstance(ids, list) else [])) if r]
        q["topics"] = [{k: topics[i][k] for k in ("id", "grade", "theme", "topic")} for i in dict.fromkeys(ids)][:MAX_TOPICS]
        if not q["topics"]:
            untagged.append(q["questionId"])
    return untagged


def classify(exam_id: str, taxonomy: dict) -> dict:
    exam, criteria = _load(exam_id)
    subject, approx = exam_subject(exam)
    if not subject or subject not in taxonomy["subjects"]:
        return {"exam": exam_id, "error": "disciplina sem tópicos no site"}
    topics = topic_index(taxonomy, subject)
    payload = {
        "model": OPENROUTER_MODEL,
        "messages": [{"role": "user", "content": build_prompt(exam, topics, criteria, subject)}],
        "max_tokens": 8000,
        "temperature": 0,
        "response_format": {"type": "json_object"},
        "reasoning": {"enabled": False} if OPENROUTER_REASONING == "off" else {"effort": OPENROUTER_REASONING},
    }
    data = _post_with_retries(payload, timeout=600)
    answer = _parse_json(((data or {}).get("choices") or [{}])[0].get("message", {}).get("content") or "") if data else None
    if not isinstance(answer, dict):
        return {"exam": exam_id, "error": "modelo não devolveu JSON"}
    # Re-read right before writing: the criteria step may have rewritten the file meanwhile.
    exam, _ = _load(exam_id)
    untagged = apply_topics(exam, answer, topics)
    exam.setdefault("metadata", {})["topicTaxonomy"] = {
        "subject": subject,
        "approximate": approx,
        "source": taxonomy["source"],
        "fetchedAt": taxonomy["fetchedAt"],
        "model": OPENROUTER_MODEL,
    }
    (OUTPUT_DIR / f"{exam_id}.json").write_text(json.dumps(exam, ensure_ascii=False, indent=2), encoding="utf-8")
    usage = (data or {}).get("usage") or {}
    return {"exam": exam_id, "subject": subject, "questions": len(exam.get("questions") or []),
            "untagged": untagged, "cost": usage.get("cost") or 0}


def estimate(exam_ids: list[str], taxonomy: dict) -> None:
    """Rough cost before a batch run: ~3.5 chars per token, ~40 output tokens per question."""
    r = httpx.get(f"{OPENROUTER_BASE_URL}/models", headers={"Authorization": f"Bearer {OPENROUTER_API_KEY}"}, timeout=60)
    price = next((m["pricing"] for m in r.json()["data"] if m["id"] == OPENROUTER_MODEL), None)
    tin = tout = 0
    for eid in exam_ids:
        exam, criteria = _load(eid)
        subject, _ = exam_subject(exam)
        if subject in taxonomy["subjects"]:
            tin += len(build_prompt(exam, topic_index(taxonomy, subject), criteria, subject)) / 3.5
            tout += 40 * len(exam.get("questions") or []) + 300  # + reasoning
    cost = tin * float(price["prompt"]) + tout * float(price["completion"]) if price else None
    print(json.dumps({"exams": len(exam_ids), "inputTokens": int(tin), "outputTokens": int(tout),
                      "model": OPENROUTER_MODEL, "estimatedUsd": round(cost, 3) if cost is not None else None}))


def main() -> None:
    ap = argparse.ArgumentParser(description="Tag exam questions with Aprendizagens Essenciais topics.")
    ap.add_argument("exam_ids", nargs="*")
    ap.add_argument("--all", action="store_true", help="every exam in data/output")
    ap.add_argument("--estimate", action="store_true", help="only print the estimated cost")
    ap.add_argument("--skip-done", action="store_true", help="skip exams that already have topics")
    ap.add_argument("--workers", type=int, default=6)
    args = ap.parse_args()

    taxonomy = load_taxonomy()
    ids = args.exam_ids
    if args.all:
        ids = sorted(p.stem for p in OUTPUT_DIR.glob("exam_*.json") if not p.stem.endswith(".criteria"))
    if args.skip_done:
        ids = [i for i in ids if "topicTaxonomy" not in (_load(i)[0].get("metadata") or {})]
    if args.estimate:
        return estimate(ids, taxonomy)

    total = 0.0
    with ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
        for res in pool.map(lambda i: classify(i, taxonomy), ids):
            total += res.get("cost") or 0
            print(json.dumps(res, ensure_ascii=False), flush=True)
    print(json.dumps({"done": len(ids), "costUsd": round(total, 4)}), flush=True)


if __name__ == "__main__":
    main()
