"""Criteria pipeline entry point.

Usage:
    uv run python -m src.criteria.run <exam_id>
    uv run python -m src.criteria.run <exam_id> --pdf path/to/criterios.pdf
    uv run python -m src.criteria.run <exam_id> --url https://.../Criterios.pdf

Reads data/output/{exam_id}.json, fetches the official criteria PDF, extracts
and parses it, matches to the exam questions, audits, and writes
data/output/{exam_id}.criteria.json.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any

from ..config import OPENROUTER_API_KEY, UPLOADS_DIR
from ..utils.progress import report_progress
from ..utils.token_usage import get_token_usage
from . import urls
from .extractor import extract_pdf_text
from .parser import parse_criteria_text
from .matcher import match_criteria_to_questions
from .audit import audit_criteria

BASE_DIR = Path(__file__).resolve().parent.parent.parent.parent
OUTPUT_DIR = BASE_DIR / "data" / "output"
CRITERIA_UPLOAD_DIR = BASE_DIR / "data" / "uploads" / "criteria"

EXAM_CODE_PORTUGUES = "639"


def _load_exam(exam_id: str) -> dict:
    path = OUTPUT_DIR / f"{exam_id}.json"
    if not path.exists():
        raise FileNotFoundError(f"Exam output not found: {path}")
    return json.loads(path.read_text(encoding="utf-8"))


# Subjects whose criteria PDFs follow the Grupo I/II/III prose+chave layout that
# the deterministic parser understands (built on Português 639). Every other
# subject goes to the whole-document vision extractor, which is structure-agnostic.
_DETERMINISTIC_PARSER_SUBJECTS = ("portug",)


def _supports_deterministic_parser(exam: dict) -> bool:
    meta = exam.get("metadata") or {}
    subj = str(meta.get("subject") or "").lower()
    # The parser was built on Português 639; PLNM (839/739), PL2 (138) and 239 differ.
    code = str(meta.get("examCode") or "639").strip()
    return code == "639" and any(s in subj for s in _DETERMINISTIC_PARSER_SUBJECTS)


def _vision_items_to_struct(raw_items: list[dict], default_page: int) -> list[dict[str, Any]]:
    """Normalize LLM-extracted criteria items into the parser's item shape."""
    out: list[dict[str, Any]] = []
    for it in raw_items or []:
        # "grupo_ii", "GRUPO II", "II" -> "grupo_ii" (any roman numeral, not just I-III);
        # other group ids from the exam list (e.g. "parte_a") are kept as-is.
        raw_grp = str(it.get("grupo") or "").strip().lower()
        m = re.fullmatch(r"(?:grupo[\s_]*)?([ivx]+)", raw_grp)
        gid = f"grupo_{m.group(1)}" if m else re.sub(r"[^a-z0-9_]+", "_", raw_grp).strip("_")
        # Exams without group structure (Matemática, FQ, línguas) use a single
        # implicit group; keep the item rather than dropping it.
        if not gid:
            number = str(it.get("numero") or "").strip().rstrip(".")
            if not number:
                continue
            gid = ""
        ca = it.get("correctAnswer")
        correct = None
        if isinstance(ca, dict):
            correct = {k: str(v).upper() for k, v in ca.items() if v}
        elif isinstance(ca, str) and ca.strip():
            correct = {"v1": ca.strip().upper().strip("()")}
        out.append({
            "groupId": gid,
            "number": str(it.get("numero") or "").strip().rstrip("."),
            "points": it.get("points"),
            "type": it.get("type") or ("multiple_choice" if correct else "open_answer"),
            "correctAnswer": correct,
            "rawText": str(it.get("rawText") or "").strip(),
            "sourcePages": [it.get("sourcePage") or default_page],
            "contentTopics": it.get("contentTopics") or [],
            "confidence": float(it.get("confidence") or 0.6),
            "source": "vision",
        })
    return out


def _extract_via_vision(pdf_path: str, extracted, questions: list[dict], meta: dict) -> dict[str, Any]:
    """Whole-document vision extraction: every page (native text + image) in one call,
    keyed to the exam's own group/number so matching is exact."""
    import base64
    import io
    import fitz
    from PIL import Image
    from ..config import OPENROUTER_MODEL, OPENROUTER_REASONING
    from ..tools.vision_tool import _post_with_retries, _parse_json
    from ..utils.token_usage import record_usage
    from .prompts import criteria_document_prompt

    exam_qs = [q for q in questions if not q.get("isGroup") and q.get("type") != "group"]
    exam_items = [f"- grupo: {q.get('groupId') or ''} | numero: {q.get('number')}" for q in exam_qs]
    label = f"{meta.get('subject') or ''} (código {meta.get('examCode') or '?'}), total {meta.get('totalPoints') or '?'} pontos"
    content: list[dict] = [{"type": "text", "text": criteria_document_prompt(exam_items, label)}]
    native = extracted.text_quality == "native"
    for page in fitz.open(pdf_path):
        text = page.get_text() if native else "(texto nativo corrompido; usa a imagem)"
        pix = page.get_pixmap(dpi=120)
        buf = io.BytesIO()
        Image.frombytes("RGB", (pix.width, pix.height), pix.samples).save(buf, format="JPEG", quality=80)
        content.append({"type": "text", "text": f"\n=== PÁGINA {page.number + 1} ===\n{text}"})
        content.append({"type": "image_url", "image_url": {"url": "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()}})
    def call(messages: list[dict]) -> tuple[list[dict], str]:
        data = _post_with_retries({
            "model": OPENROUTER_MODEL,
            "messages": messages,
            "max_tokens": 60000,
            "temperature": 0.05,
            "response_format": {"type": "json_object"},
            "reasoning": {"enabled": False} if OPENROUTER_REASONING == "off" else {"effort": OPENROUTER_REASONING},
        }, timeout=1200)
        record_usage(data, OPENROUTER_MODEL)
        raw = (data or {}).get("choices", [{}])[0].get("message", {}).get("content") or "" if data else ""
        return _vision_items_to_struct((_parse_json(raw) or {}).get("criteriaItems") or [], 1), raw

    messages = [{"role": "user", "content": content}]
    all_items, raw = call(messages)
    # One follow-up call for exam items the model skipped (it sometimes drops one or two).
    found = {(it["groupId"], it["number"]) for it in all_items}
    missing = [line for q, line in zip(exam_qs, exam_items)
               if ((q.get("groupId") or "").lower(), str(q.get("number") or "").strip().rstrip(".")) not in found]
    if missing and all_items:
        report_progress("criteria_retry", f"{len(missing)} item(s) without criteria; asking again for those")
        more, _ = call(messages + [
            {"role": "assistant", "content": raw},
            {"role": "user", "content": "Faltam os critérios destes itens do exame (procura-os no documento; omite os que "
                                        "não existirem mesmo):\n" + "\n".join(missing)
                                        + '\nResponde só com {"criteriaItems": [...]} para estes itens.'},
        ])
        all_items += more

    # Merge duplicate items (same group+number) keeping the most complete.
    merged: dict[tuple[str, str], dict] = {}
    for it in all_items:
        key = (it["groupId"], it["number"])
        if key not in merged:
            merged[key] = it
            continue
        prev = merged[key]
        # Prefer the one with an answer or higher confidence / longer rawText.
        if (it.get("correctAnswer") and not prev.get("correctAnswer")) or            len(it.get("rawText", "")) > len(prev.get("rawText", "")):
            merged[key] = it

    items = list(merged.values())
    return {"items": items, "answerKeys": _answer_keys(items), "crossCheck": {}}


def _answer_keys(items: list[dict]) -> list[dict]:
    versions: dict[str, list[dict[str, str]]] = {"1": [], "2": []}
    for it in items:
        ca = it.get("correctAnswer") or {}
        if ca.get("v1"):
            versions["1"].append({"groupId": it["groupId"], "number": it["number"], "correctAnswer": ca["v1"]})
        if ca.get("v2"):
            versions["2"].append({"groupId": it["groupId"], "number": it["number"], "correctAnswer": ca["v2"]})
    answer_keys = []
    if versions["1"]:
        answer_keys.append({"version": "1", "default": True, "items": versions["1"]})
    if versions["2"]:
        answer_keys.append({"version": "2", "default": False, "items": versions["2"]})
    return answer_keys


def exam_version(exam_id: str, metadata: dict) -> str:
    """Version ("1"/"2") of the digitized exam PDF: metadata.version if it names one, else the PDF's cover, else "1"."""
    declared = set(re.findall(r"[12]", str(metadata.get("version") or "")))
    cover: set[str] = set()
    pdf = UPLOADS_DIR / f"{exam_id}.pdf"
    if pdf.exists():
        import fitz
        with fitz.open(pdf) as doc:
            text = " ".join(doc[i].get_text() for i in range(min(3, len(doc))))
        cover = set(re.findall(r"Vers[ãa]o\s*([12])", text, re.I))
    if len(declared) == 1:
        version = declared.pop()
        if len(cover) == 1 and version not in cover:
            # A V2 PDF put in the V1 slot (or the reverse) would silently get the other version's key.
            report_progress("criteria_version_mismatch",
                            f"Versão declarada {version}, mas a capa do PDF diz Versão {next(iter(cover))}; "
                            f"confirma que o PDF está na caixa certa.")
        return version
    if len(cover) == 1:
        return cover.pop()
    return "1"


def apply_exam_version(criteria_doc: dict, version: str) -> None:
    """V1 and V2 have the same items with the options in a different order, so only the key of the digitized
    version matches the exam's options. Each item gets `answer` = that key (None if the criteria lack it)."""
    multi = any((it.get("correctAnswer") or {}).get("v2") for it in criteria_doc.get("items") or [])
    for it in criteria_doc.get("items") or []:
        ca = it.get("correctAnswer") or {}
        it["answer"] = ca.get(f"v{version}") or (None if multi else ca.get("v1"))
    for ak in criteria_doc.get("answerKeys") or []:
        ak["default"] = ak.get("version") == version
    criteria_doc.setdefault("metadata", {})["examVersion"] = version


def _answers_to_letters(items: list[dict], questions: list[dict]) -> None:
    """Keys given as option text ("Assinala apenas: <texto>") become the option's letter."""
    def norm(t: str) -> str:
        return re.sub(r"[^a-z0-9à-ú]", "", str(t).lower())
    def words(t: str) -> set[str]:
        return set(re.findall(r"[a-zà-ú]{3,}", str(t).lower())) - {"assinala", "apenas"}

    by_id = {q.get("questionId"): q for q in questions}
    for it in items:
        ca = it.get("correctAnswer")
        # The model sometimes nests the versions as a JSON string: {"v1": '{"V1": "D", "V2": "C"}'}.
        if isinstance(ca, dict) and len(ca) == 1 and str(next(iter(ca.values()))).strip().startswith("{"):
            try:
                inner = json.loads(next(iter(ca.values())))
                it["correctAnswer"] = ca = {str(k).lower(): v for k, v in inner.items()}
            except (ValueError, AttributeError):
                pass
        q = by_id.get(it.get("questionId")) or {}
        opts = [(o.get("letter"), norm(o.get("text") or "")) for o in q.get("options") or [] if o.get("letter")]
        raw_opts = [(o.get("letter"), words(o.get("text") or "")) for o in q.get("options") or [] if o.get("letter")]
        for ver, val in list((ca or {}).items()):
            # Selection items list several option texts separated by ";".
            letters = []
            for part in str(val).split(";"):
                v = re.sub(r"^assinalaapenas", "", norm(part))
                hits = [letter for letter, t in opts if t and t == v]
                if not hits:
                    hits = [letter for letter, t in opts if len(t) > 10 and t in v]
                if not hits:
                    # Wording drift between exam and criteria ("sítio" vs "site"): the option
                    # sharing clearly the most words with the answer, if it shares most of them.
                    pw = words(part)
                    scored = sorted(((len(pw & ow) / max(1, len(ow | pw)), letter) for letter, ow in raw_opts), reverse=True)
                    if scored and scored[0][0] >= 0.6 and (len(scored) < 2 or scored[0][0] - scored[1][0] >= 0.25):
                        hits = [scored[0][1]]
                if not v or len(hits) != 1:
                    letters = []
                    break
                letters.append(hits[0].upper())
            if letters:
                it["correctAnswer"][ver] = ", ".join(letters)


def _keys_from_text(items: list[dict], questions: list[dict], full_text: str) -> None:
    """Multiple-choice keys the model left out, read from the criteria text itself:
    the item label, then only leader dots / "N pontos", then "(X)" with X one of the
    item's option letters. The item's own rawText is tried first; the whole document
    only when the label occurs once (numbers repeat across groups)."""
    by_id = {q.get("questionId"): q for q in questions}
    for it in items:
        q = by_id.get(it.get("questionId")) or {}
        if q.get("type") != "multiple_choice" or it.get("correctAnswer"):
            continue
        letters = {str(o.get("letter") or "").strip("() ").upper() for o in q.get("options") or []}
        num = str(q.get("number") or "").strip().rstrip(".")
        if not num or not letters:
            continue
        pat = re.compile(rf"(?:^|\n)\s*{re.escape(num)}\.?[\s.…\u2002\u2007\u2013\u2014-]*(?:\d+\s*pontos\.?)?\s*\(([A-Z])\)")
        found = [m.group(1) for m in pat.finditer(it.get("rawText") or "")] or [m.group(1) for m in pat.finditer(full_text)]
        if len(found) == 1 and found[0] in letters:
            it["correctAnswer"] = {"v1": found[0]}


def _points_from_criteria(items: list[dict], questions: list[dict], metadata: dict) -> list[str]:
    """The criteria print each item's points next to it, which is more reliable than the
    exam's COTAÇÕES table in old layouts the table parser can't read. When every exam
    item has criteria points and they add up to the exam's total (or to the exam's own
    sum, for optional pools), they replace the exam's points. Returns notes of changes."""
    total = metadata.get("totalPoints")
    for it in items:
        # A misread like "260" for "60" on old scans: no item is worth more than the exam.
        if isinstance(it.get("points"), int) and total and it["points"] > total:
            it["points"] = None
    by_q = {it.get("questionId"): it.get("points") for it in items if it.get("questionId")}
    crit = [by_q.get(q.get("questionId")) for q in questions]
    if not questions or any(not isinstance(p, int) or p <= 0 for p in crit):
        return []
    targets = {sum(int(q.get("points") or 0) for q in questions), metadata.get("totalPoints")}
    if sum(crit) not in targets:
        return []
    notes = []
    for q, p in zip(questions, crit):
        if q.get("points") != p:
            notes.append(f"{q['questionId']}: {q.get('points')} -> {p}")
            q["points"] = p
    return notes


def build_criteria(
    exam_id: str,
    *,
    pdf_path: str | None = None,
    url: str | None = None,
) -> dict[str, Any]:
    exam = _load_exam(exam_id)
    metadata = exam.get("metadata") or {}
    questions = exam.get("questions") or []

    year, phase = urls.parse_year_phase(metadata)
    report_progress("criteria_resolve", f"Resolving criteria PDF for {year} fase {phase}")

    tried: list[str] = []
    if pdf_path is None:
        if url is None:
            url, tried = urls.resolve_criteria_url(metadata)
            if not url:
                raise RuntimeError(
                    f"Could not resolve criteria PDF URL for {year}-{phase}fase. Tried: {tried}"
                )
        CRITERIA_UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
        pdf_path = str(CRITERIA_UPLOAD_DIR / f"{exam_id}_criterios.pdf")
        report_progress("criteria_download", f"Downloading {url}")
        size = urls.download_criteria(url, pdf_path)
        report_progress("criteria_download_done", f"Downloaded {size} bytes")

    report_progress("criteria_extract", "Extracting criteria text")
    extracted = extract_pdf_text(pdf_path)

    # The site has served one phase's criteria under the other phase's URL
    # (2015-2fase/Historia-A_Criterios.pdf is the 1.ª fase). Criteria for another
    # paper would silently wreck keys and points, so check the cover first.
    cover = extracted.pages[0].text if extracted.pages else ""
    cover_phases = set(re.findall(r"([12])\.\s*ª\s*(?:Fase|F\.)", cover))
    cover_years = set(re.findall(r"\b(20\d{2})\b", cover))
    # Another subject's criteria in the same folder (2022-1fase PLNM got Portugues_639):
    # compare the "Prova NNN" codes on both covers.
    exam_pdf = BASE_DIR / "data" / "uploads" / f"{exam_id}.pdf"
    exam_codes: set[str] = set()
    if exam_pdf.exists():
        import fitz
        with fitz.open(exam_pdf) as d:
            exam_codes = set(re.findall(r"Prova\s+(\d{3})", d[0].get_text()))
    crit_codes = set(re.findall(r"Prova\s+(\d{3})", cover))
    wrong_code = bool(exam_codes and crit_codes and not exam_codes & crit_codes)
    wrong_paper = wrong_code or (phase and len(cover_phases) == 1 and str(phase) not in cover_phases) or (
        year and cover_years and year not in cover_years)
    if wrong_paper:
        (OUTPUT_DIR / f"{exam_id}.criteria.json").unlink(missing_ok=True)  # an older build from the same wrong file
    if wrong_code:
        raise RuntimeError(
            f"Os critérios descarregados ({url or pdf_path}) são da Prova {'/'.join(sorted(crit_codes))}, "
            f"mas o exame é a Prova {'/'.join(sorted(exam_codes))}: critérios de outra disciplina."
        )
    if phase and len(cover_phases) == 1 and str(phase) not in cover_phases:
        raise RuntimeError(
            f"Os critérios descarregados ({url or pdf_path}) são da {next(iter(cover_phases))}.ª fase, "
            f"mas o exame é da {phase}.ª fase: link errado no site. Carrega os critérios certos à mão."
        )
    if year and cover_years and year not in cover_years:
        raise RuntimeError(
            f"Os critérios descarregados ({url or pdf_path}) são de {sorted(cover_years)}, mas o exame é de {year}."
        )

    use_deterministic = _supports_deterministic_parser(exam)
    if extracted.text_quality == "native" and use_deterministic:
        report_progress("criteria_parse", "Parsing native-text criteria")
        parsed = parse_criteria_text(extracted)
        extraction_mode = "native_text"
        # If the Grupo-structured parser found nothing usable (layout drift or a
        # subject misclassification), fall back to vision OCR rather than failing.
        if not parsed.get("items"):
            if not OPENROUTER_API_KEY:
                raise RuntimeError("Deterministic criteria parse found 0 items and OPENROUTER_API_KEY is not set for vision fallback.")
            report_progress("criteria_vision", "Deterministic parse empty — running vision OCR fallback")
            parsed = _extract_via_vision(pdf_path, extracted, questions, metadata)
            extraction_mode = "vision_ocr"
    else:
        if not OPENROUTER_API_KEY:
            raise RuntimeError("Criteria PDF needs vision OCR, but OPENROUTER_API_KEY is not set.")
        reason = "Scanned PDF" if extracted.text_quality != "native" else "Subject without deterministic parser"
        report_progress("criteria_vision", f"{reason} — running vision OCR")
        parsed = _extract_via_vision(pdf_path, extracted, questions, metadata)
        extraction_mode = "vision_ocr"

    items = parsed["items"]
    report_progress("criteria_match", f"Matching {len(items)} criteria items to {len(questions)} questions")
    items, unmatched = match_criteria_to_questions(items, questions)
    _answers_to_letters(items, questions)
    _keys_from_text(items, questions, extracted.full_text)
    if extraction_mode == "vision_ocr":
        parsed["answerKeys"] = _answer_keys(items)  # keys converted to letters above

    # Inject stable criteriaId and singular sourcePage for schema compatibility.
    for item in items:
        gid_short = item.get("groupId", "").replace("grupo_", "g")
        num = str(item.get("number", "")).replace(".", "_")
        item.setdefault("criteriaId", f"{exam_id}_{gid_short}_{num}")
        pages = item.get("sourcePages") or []
        item.setdefault("sourcePage", pages[0] if pages else None)

    fixes = _points_from_criteria(items, questions, metadata)
    if fixes:
        metadata["pointsCorrectedFromCriteria"] = fixes
        (OUTPUT_DIR / f"{exam_id}.json").write_text(json.dumps(exam, ensure_ascii=False, indent=2), encoding="utf-8")
        report_progress("criteria_points", f"Exam points corrected from criteria: {fixes}")

    report_progress("criteria_audit", "Auditing criteria")
    audit = audit_criteria(items, questions, unmatched)

    matched = sum(1 for it in items if it.get("status") == "matched")
    status = "processed" if audit["verdict"] == "PASS" else "needs_review"

    criteria_doc = {
        "examId": exam_id,
        "status": status,
        "metadata": {
            "subject": metadata.get("subject"),
            "year": year,
            "phase": metadata.get("phase"),
            "examCode": EXAM_CODE_PORTUGUES,
            "documentType": "criteria",
            "sourcePdf": url,
            "sourcePdfTried": tried or None,
            "pages": extracted.total_pages,
            "extractionMode": extraction_mode,
            "textQuality": extracted.text_quality,
            "matchedQuestions": matched,
            "unmatchedQuestions": unmatched,
            "crossCheck": parsed.get("crossCheck") or {},
            "tokenUsage": get_token_usage(),
        },
        "answerKeys": parsed["answerKeys"],
        "items": items,
        "audit": audit,
    }
    apply_exam_version(criteria_doc, exam_version(exam_id, metadata))

    out_path = OUTPUT_DIR / f"{exam_id}.criteria.json"
    out_path.write_text(json.dumps(criteria_doc, ensure_ascii=False, indent=2), encoding="utf-8")
    report_progress(
        "criteria_done",
        f"Saved {out_path.name}: {matched}/{len(questions)} matched, "
        f"verdict={audit['verdict']} ({audit['high']} high, {audit['blocker']} blocker)",
    )
    return criteria_doc


def main() -> None:
    parser = argparse.ArgumentParser(description="Build official criteria.json for an exam.")
    parser.add_argument("exam_id")
    parser.add_argument("--pdf", help="Use a local criteria PDF instead of downloading.")
    parser.add_argument("--url", help="Override the criteria PDF URL.")
    args = parser.parse_args()

    try:
        build_criteria(args.exam_id, pdf_path=args.pdf, url=args.url)
    except Exception as e:  # noqa: BLE001
        report_progress("error", str(e))
        print(f"ERROR: {e}", file=sys.stderr)
        sys.exit(1)

    # Topic tagging uses the criteria text, so it runs here; a failure never fails the criteria step.
    try:
        from ..topics.classify import load_taxonomy, safe_classify
        res = safe_classify(args.exam_id, load_taxonomy())
        if res.get("error"):
            report_progress("topics", f"Tópicos falharam: {res['error']}")
        else:
            pending = len(res.get("pending") or [])
            report_progress("topics", f"Tópicos: {res.get('questions', 0) - len(res.get('untagged') or [])} perguntas classificadas"
                            + (f"; {pending} por classificar (repete com --skip-done)" if pending else ""))
    except Exception as e:  # noqa: BLE001  (e.g. taxonomy.json missing)
        report_progress("topics", f"Tópicos falharam: {e}")


if __name__ == "__main__":
    main()
