"""Tag every exam question with the Aprendizagens Essenciais topics it tests.

The topic list (pipeline/data/taxonomy.json, from scripts/fetch_taxonomy.py) is the source of truth:
the model may only answer with its topic ids. One model call per exam; result is written into
data/output/<exam_id>.json as questions[].topics and metadata.topicTaxonomy.

  uv run python -m src.topics.classify <exam_id> [...]
  uv run python -m src.topics.classify --all [--estimate] [--workers 6] [--skip-done]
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
CLASSIFIER_VERSION = "2026-12-09b"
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


def _source_text(s: dict) -> str:
    """Head and tail of a source: the author/work citation sits at the end of exam texts."""
    t = " ".join(str(s.get("text") or "").split())
    if not t:
        return _clip(s.get("description"), 300)
    return t if len(t) <= 600 else f"{t[:300]} […] {t[-300:]}"


def build_prompt(exam: dict, topics: dict[str, dict], criteria: dict | None, subject: str) -> str:
    # Full item lists: clipping them hid the items that tell periods/works apart.
    topic_lines = "\n".join(
        f"{t['id']}: {'[programa anterior] ' if t.get('curriculum') else ''}{t['grade']}.º | {t['theme']} | {t['topic']} — {'; '.join(t['items'])}"
        for t in topics.values()
    )
    legacy_rule = ("- Tópicos marcados [programa anterior]: conteúdos de um programa antigo que já não estão nas Aprendizagens "
                   "Essenciais. Usa-os só quando nenhum tópico atual da lista avalia esse conteúdo.\n"
                   if any(t.get("curriculum") for t in topics.values()) else "")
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
    rules = legacy_rule + (SUBJECT_RULES[subject] + "\n" if SUBJECT_RULES.get(subject) else "")
    return PROMPT.format(topics=topic_lines, max=MAX_TOPICS, rules=rules, questions="\n\n".join(blocks))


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
FINAL_STATUSES = {"classified", "no_match", "locked"}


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
    return all(q["questionId"] in locked or states.get(q["questionId"]) in FINAL_STATUSES for q in questions)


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
        record_failure(exam_id, "modelo não devolveu JSON")
        return {"exam": exam_id, "error": "modelo não devolveu JSON"}
    # Re-read right before writing: the criteria step may have rewritten the file meanwhile.
    exam, _ = _load(exam_id)
    report = apply_topics(exam, answer, topics)
    known = {q["questionId"] for q in exam.get("questions") or []}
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
    exam.setdefault("metadata", {})["topicTaxonomy"] = meta
    meta["complete"] = is_complete(exam)
    write_exam(exam_id, exam)
    usage = (data or {}).get("usage") or {}
    pending = sorted(q for q, s in meta["questions"].items() if s not in FINAL_STATUSES)
    return {"exam": exam_id, "subject": subject, "questions": len(known), "untagged": report["untagged"],
            "pending": pending, "complete": meta["complete"], "cost": usage.get("cost") or 0}


def safe_classify(exam_id: str, taxonomy: dict) -> dict:
    """classify(), with any failure (network, API) recorded in the exam JSON instead of stopping a batch."""
    try:
        return classify(exam_id, taxonomy)
    except Exception as e:  # noqa: BLE001
        try:
            record_failure(exam_id, f"{type(e).__name__}: {e}")
        except Exception:  # noqa: BLE001  (the JSON itself cannot be written: the error is still returned)
            pass
        return {"exam": exam_id, "error": f"{type(e).__name__}: {e}"}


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
    ap.add_argument("--skip-done", action="store_true",
                    help="skip exams whose every question already has a final outcome (classified, no_match or locked)")
    ap.add_argument("--stale", action="store_true",
                    help="with --skip-done, also redo exams classified with another taxonomy fetch or classifier version")
    ap.add_argument("--dry-run", action="store_true", help="only list the exams that would be classified")
    ap.add_argument("--subject", help='only exams of this taxonomy subject, e.g. "Matemática B"')
    ap.add_argument("--workers", type=int, default=6)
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
        return estimate(ids, taxonomy)

    total = 0.0
    with ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
        for res in pool.map(lambda i: safe_classify(i, taxonomy), ids):
            total += res.get("cost") or 0
            print(json.dumps(res, ensure_ascii=False), flush=True)
    print(json.dumps({"done": len(ids), "costUsd": round(total, 4)}), flush=True)


if __name__ == "__main__":
    main()
