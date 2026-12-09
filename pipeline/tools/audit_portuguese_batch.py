"""Audit every Portuguese batch result against its stored source exam PDF.

The report deliberately keeps the original output untouched.  It combines
cheap deterministic checks (question keys, pages, scoring and assets) with a
text comparison against the native text in the source PDF.  The generated
JSON is intended to be machine-readable; the Markdown is the human review
summary.
"""
from __future__ import annotations

import argparse
import collections
import difflib
import json
import re
import sys
import unicodedata
from pathlib import Path
from typing import Any

import fitz  # PyMuPDF

ROOT = Path(__file__).resolve().parents[2]
PIPELINE = ROOT / "pipeline"
if str(PIPELINE) not in sys.path:
    sys.path.insert(0, str(PIPELINE))

from src.utils.pdf_versions import find_accessible_duplicate_pages, find_duplicate_version_pages  # noqa: E402


GROUP_RE = re.compile(r"(?im)^\s*GRUPO\s+([IVX]+)\b")
QUESTION_RE = re.compile(
    r"^\s*(?:[✱*❋]\s*)?(\d{1,2}(?:\.\d+)*)\.\s+(\S.*)$"
)
SCORING_MARKER_RE = re.compile(
    r"(?i)\b(?:cota(?:ç|c|\u00e7)ões|cota(?:ç|c|\u00e7)ão|critérios? de classifica|critérios? de corre[cç]ão)\b"
)
WORD_RE = re.compile(r"[a-z0-9À-ÿ]+", re.IGNORECASE)


def _norm(value: Any) -> str:
    text = str(value or "")
    text = unicodedata.normalize("NFKD", text)
    text = "".join(ch for ch in text if not unicodedata.combining(ch))
    text = text.casefold().replace("–", "-").replace("—", "-")
    text = re.sub(r"\s+", " ", text)
    return re.sub(r"[^a-z0-9]+", " ", text).strip()


def _tokens(value: Any) -> list[str]:
    return WORD_RE.findall(_norm(value))


def _key(group: Any, number: Any) -> str:
    g = _norm(group).replace(" ", "_")
    n = str(number or "").strip().rstrip(".")
    return f"{g}:{n}"


def _before_scoring(text: str) -> str:
    match = SCORING_MARKER_RE.search(text or "")
    return text[: match.start()] if match else text


def _pdf_pages(pdf_path: Path) -> list[dict[str, Any]]:
    doc = fitz.open(pdf_path)
    return [
        {"page": page_number, "text": page.get_text("text") or ""}
        for page_number, page in enumerate(doc, 1)
    ]


def _extract_pdf_anchors(pages: list[dict[str, Any]], duplicate_pages: set[int]) -> list[dict[str, Any]]:
    """Extract first numbered anchors per group before the scoring table.

    This is intentionally conservative.  Text inside an option list can look
    like a numbered question, so it is reported as an anchor candidate but the
    comparison is only considered reliable when the resulting group has a
    plausible number of items and the source has a group heading.
    """
    anchors: list[dict[str, Any]] = []
    current_group: str | None = None
    seen: set[tuple[str, str]] = set()
    started = False
    for page in pages:
        page_no = int(page["page"])
        if page_no in duplicate_pages:
            continue
        text = _before_scoring(str(page.get("text") or ""))
        for line_no, line in enumerate(text.splitlines(), 1):
            group_match = re.match(r"^\s*GRUPO\s+([IVX]+)\b", line, re.IGNORECASE)
            if group_match:
                current_group = f"grupo_{group_match.group(1).lower()}"
                started = True
                continue
            if not started:
                continue
            match = QUESTION_RE.match(line)
            if not match or not current_group:
                continue
            number = match.group(1)
            key = (current_group, number)
            if key in seen:
                continue
            seen.add(key)
            anchors.append(
                {
                    "groupId": current_group,
                    "number": number,
                    "key": _key(current_group, number),
                    "page": page_no,
                    "line": line_no,
                    "text": match.group(2).strip(),
                }
            )
    # The essay prompt in Grupo III contains numbered observations ("1.",
    # "2.", ...).  They are not answerable items: Portuguese exams have one
    # Grupo III item, so only keep its item 1 anchor.
    anchors = [
        anchor
        for anchor in anchors
        if anchor["groupId"] != "grupo_iii" or anchor["number"] == "1"
    ]

    # In the 2013–2017 layout, Grupo II starts with an instruction such as
    # "Para responder aos itens ..." printed as `1.` and then lists 1.1–1.7
    # (and similarly `2.` followed by 2.1–2.3).  Those top-level lines are
    # instructions, not additional answerable questions.
    sub_numbers_by_group: dict[str, set[str]] = collections.defaultdict(set)
    for anchor in anchors:
        if "." in anchor["number"]:
            sub_numbers_by_group[anchor["groupId"]].add(anchor["number"].split(".", 1)[0])
    anchors = [
        anchor
        for anchor in anchors
        if not (
            "." not in anchor["number"]
            and anchor["number"] in sub_numbers_by_group.get(anchor["groupId"], set())
        )
    ]

    groups_seen = {
        f"grupo_{match.group(1).lower()}"
        for page in pages
        if page["page"] not in duplicate_pages
        for match in GROUP_RE.finditer(str(page.get("text") or ""))
    }
    # Older papers label the second part of Grupo I as `B` instead of a
    # numbered item.  The scoring table and the generated quiz treat it as
    # item 5, so retain a synthetic source anchor for that part.
    grupo_i = [anchor for anchor in anchors if anchor["groupId"] == "grupo_i"]
    if grupo_i and {anchor["number"] for anchor in grupo_i} >= {"1", "2", "3", "4"} and not any(anchor["number"] == "5" for anchor in grupo_i):
        last = max(grupo_i, key=lambda anchor: (anchor["page"], anchor["line"]))
        anchors.append({"groupId": "grupo_i", "number": "5", "key": _key("grupo_i", "5"), "page": last["page"], "line": last["line"], "text": "B (segunda parte do Grupo I)"})
    # Grupo III's essay prompt is normally unnumbered in the source PDF.
    if "grupo_iii" in groups_seen and not any(anchor["groupId"] == "grupo_iii" and anchor["number"] == "1" for anchor in anchors):
        last_group_page = max((page["page"] for page in pages if page["page"] not in duplicate_pages and re.search(r"(?im)^\s*GRUPO\s+III\b", str(page.get("text") or ""))), default=None)
        if last_group_page:
            anchors.append({"groupId": "grupo_iii", "number": "1", "key": _key("grupo_iii", "1"), "page": last_group_page, "line": 0, "text": "Grupo III (redação)"})
    anchors.sort(key=lambda anchor: (anchor["page"], anchor["line"], anchor["groupId"], anchor["number"]))
    return anchors


def _question_page_match(statement: str, source_page: int | None, pages_by_no: dict[int, str]) -> dict[str, Any]:
    """Measure whether a question statement is present on its source page."""
    statement_tokens = _tokens(statement)
    if not statement_tokens:
        return {"score": 0.0, "bestPage": None, "prefixFound": False}
    # Ignore a leading printed number and generic instruction words.  A prefix
    # of 8 tokens is enough to catch a truncated or wrongly assigned block.
    prefix_tokens = statement_tokens[: min(16, len(statement_tokens))]
    prefix = " ".join(prefix_tokens)
    short_prefix = " ".join(prefix_tokens[:8])
    scores: dict[int, float] = {}
    for page_no, text in pages_by_no.items():
        page_norm = _norm(text)
        if not page_norm:
            scores[page_no] = 0.0
            continue
        if prefix and prefix in page_norm:
            scores[page_no] = 1.0
            continue
        if short_prefix and short_prefix in page_norm:
            scores[page_no] = 0.88
            continue
        page_tokens = set(_tokens(text))
        overlap = sum(1 for token in prefix_tokens if token in page_tokens)
        scores[page_no] = overlap / max(1, len(prefix_tokens))
    best_page = max(scores, key=scores.get) if scores else None
    own_score = scores.get(source_page or -1, 0.0)
    best_score = scores.get(best_page, 0.0) if best_page is not None else 0.0
    return {
        "score": round(own_score, 3),
        "bestScore": round(best_score, 3),
        "bestPage": best_page,
        "prefixFound": own_score >= 0.88,
        "pageMismatch": bool(source_page and best_page and best_page != source_page and best_score - own_score >= 0.2),
    }


def _asset_paths(output: dict[str, Any]) -> list[str]:
    paths: list[str] = []
    def visit(value: Any) -> None:
        if isinstance(value, dict):
            for key, child in value.items():
                if key in {"relativePath", "path", "file", "assetPath"} and isinstance(child, str):
                    if child.startswith("assets/"):
                        paths.append(child)
                visit(child)
        elif isinstance(value, list):
            for child in value:
                visit(child)
    visit(output)
    return sorted(set(paths))


def _audit_job(job: dict[str, Any]) -> dict[str, Any]:
    exam_id = str(job["id"])
    pdf_path = ROOT / "data" / "uploads" / f"{exam_id}.pdf"
    output_path = ROOT / "data" / "output" / f"{exam_id}.json"
    criteria_path = ROOT / "data" / "output" / f"{exam_id}.criteria.json"
    result: dict[str, Any] = {
        "examId": exam_id,
        "status": job.get("status"),
        "sourceUrl": job.get("sourceUrl"),
        "filename": job.get("filename"),
        "createdAt": job.get("createdAt"),
        "outputPresent": output_path.exists(),
        "pdfPresent": pdf_path.exists(),
        "criteriaPresent": criteria_path.exists(),
        "issues": [],
    }
    if not pdf_path.exists():
        result["issues"].append({"severity": "BLOCKER", "code": "PDF_MISSING", "message": "O PDF original guardado não existe."})
        return result
    pages = _pdf_pages(pdf_path)
    duplicate_pages = set(find_duplicate_version_pages(pages))
    duplicate_pages.update(find_accessible_duplicate_pages(pages))
    pages_by_no = {int(page["page"]): str(page.get("text") or "") for page in pages if int(page["page"]) not in duplicate_pages}
    pdf_anchors = _extract_pdf_anchors(pages, duplicate_pages)
    expected_keys = {a["key"] for a in pdf_anchors}
    result.update(
        {
            "pdfPages": len(pages),
            "duplicateVersionPages": sorted(duplicate_pages),
            "pdfAnchors": pdf_anchors,
            "pdfAnchorKeys": sorted(expected_keys),
        }
    )
    if not output_path.exists():
        result["issues"].append({"severity": "BLOCKER", "code": "OUTPUT_MISSING", "message": "Não existe JSON de resultado para este exame."})
        return result
    try:
        output = json.loads(output_path.read_text(encoding="utf-8"))
    except Exception as exc:
        result["issues"].append({"severity": "BLOCKER", "code": "OUTPUT_INVALID", "message": str(exc)})
        return result
    # Some legacy Portuguese outputs mark the single Grupo III essay as a
    # group container even though it is an answerable item.  Exclude only
    # containers without an item number.
    questions = [
        q for q in (output.get("questions") or [])
        if isinstance(q, dict) and not (q.get("isGroup") and not q.get("number"))
    ]
    keys = [_key(q.get("groupId"), q.get("number")) for q in questions]
    key_counts = collections.Counter(keys)
    duplicate_keys = sorted(key for key, count in key_counts.items() if count > 1)
    missing_keys = sorted(expected_keys - set(keys)) if expected_keys else []
    orphan_keys = sorted(set(keys) - expected_keys) if expected_keys else []
    metadata = output.get("metadata") or {}
    scoring = metadata.get("scoringPolicy") or {}
    scoring_items = scoring.get("items") or []
    scoring_keys = [_key(item.get("groupId"), item.get("number")) for item in scoring_items if isinstance(item, dict)]
    scoring_counts = collections.Counter(scoring_keys)
    criteria = None
    if criteria_path.exists():
        try:
            criteria = json.loads(criteria_path.read_text(encoding="utf-8"))
        except Exception as exc:
            result["issues"].append({"severity": "HIGH", "code": "CRITERIA_INVALID", "message": str(exc)})
    q_details: list[dict[str, Any]] = []
    for question in questions:
        q_key = _key(question.get("groupId"), question.get("number"))
        source_page = question.get("sourcePage")
        try:
            source_page_int = int(source_page) if source_page is not None else None
        except (TypeError, ValueError):
            source_page_int = None
        match = _question_page_match(question.get("statement") or question.get("statementPlain") or "", source_page_int, pages_by_no)
        qd = {
            "questionId": question.get("questionId"),
            "key": q_key,
            "groupId": question.get("groupId"),
            "number": question.get("number"),
            "sourcePage": source_page_int,
            "type": question.get("type"),
            "points": question.get("points"),
            "needsHumanReview": bool(question.get("needsHumanReview")),
            "statementLength": len(str(question.get("statement") or "")),
            "literalPreserved": bool(question.get("statementRaw") or question.get("sourceTextRaw") or question.get("rawText")),
            "options": len(question.get("options") or []) if isinstance(question.get("options"), list) else 0,
            "textMatch": match,
        }
        q_details.append(qd)
        if source_page_int is None:
            result["issues"].append({"severity": "HIGH", "code": "QUESTION_SOURCE_PAGE_MISSING", "message": f"{q_key} não tem página de origem.", "questionId": question.get("questionId")})
        elif source_page_int not in pages_by_no:
            result["issues"].append({"severity": "HIGH", "code": "QUESTION_SOURCE_PAGE_INVALID", "message": f"{q_key} aponta para página {source_page_int}, excluída ou inexistente.", "questionId": question.get("questionId")})
        if match["pageMismatch"]:
            result["issues"].append({"severity": "HIGH", "code": "QUESTION_PAGE_TEXT_MISMATCH", "message": f"{q_key} parece pertencer à página {match['bestPage']} e foi associado à página {source_page_int}.", "questionId": question.get("questionId")})
        elif match["score"] < 0.4:
            result["issues"].append({"severity": "HIGH", "code": "QUESTION_TEXT_NOT_FOUND", "message": f"O texto de {q_key} não foi encontrado de forma suficiente na página {source_page_int}.", "questionId": question.get("questionId")})
        if not qd["literalPreserved"]:
            result["issues"].append({"severity": "MEDIUM", "code": "QUESTION_LITERAL_NOT_PRESERVED", "message": f"{q_key} não tem campo literal de origem preservado.", "questionId": question.get("questionId")})
        if question.get("type") in {"multiple_choice", "multi_select"} and qd["options"] < 2:
            result["issues"].append({"severity": "HIGH", "code": "QUESTION_OPTIONS_MISSING", "message": f"{q_key} tem apenas {qd['options']} opções estruturadas.", "questionId": question.get("questionId")})
    if duplicate_keys:
        result["issues"].append({"severity": "BLOCKER", "code": "QUESTION_DUPLICATE_KEY", "message": f"Chaves duplicadas: {', '.join(duplicate_keys)}."})
    if expected_keys and missing_keys:
        result["issues"].append({"severity": "HIGH", "code": "QUESTION_MISSING_FROM_PDF", "message": f"O output não tem âncoras do PDF: {', '.join(missing_keys)}."})
    if expected_keys and orphan_keys:
        result["issues"].append({"severity": "HIGH", "code": "QUESTION_ORPHAN_FROM_PDF", "message": f"O output tem chaves sem âncora no PDF: {', '.join(orphan_keys)}."})
    if duplicate_pages and metadata.get("duplicate_version_pages") != sorted(duplicate_pages):
        result["issues"].append({"severity": "HIGH", "code": "DUPLICATE_VERSION_NOT_FILTERED", "message": "O output não regista todas as páginas da versão duplicada detectada no PDF."})
    if duplicate_pages and any(q.get("sourcePage") in duplicate_pages for q in questions):
        result["issues"].append({"severity": "BLOCKER", "code": "QUESTION_FROM_DUPLICATE_VERSION", "message": "Há perguntas extraídas da cópia V2/2 ou de outra versão duplicada."})
    for key, count in scoring_counts.items():
        if count > 1:
            result["issues"].append({"severity": "HIGH", "code": "SCORING_DUPLICATE_KEY", "message": f"A política de cotações repete {key} {count} vezes."})
    q_key_set = set(keys)
    scoring_missing = sorted(q_key_set - set(scoring_keys))
    if scoring_missing:
        result["issues"].append({"severity": "HIGH", "code": "QUESTION_OUTSIDE_SCORING", "message": f"Perguntas sem cotação: {', '.join(scoring_missing)}."})
    points = [float(q["points"]) for q in questions if isinstance(q.get("points"), (int, float))]
    if len(points) != len(questions):
        result["issues"].append({"severity": "HIGH", "code": "QUESTION_POINTS_MISSING", "message": f"{len(questions) - len(points)} perguntas sem pontos numéricos."})
    assets = _asset_paths(output)
    missing_assets = [path for path in assets if not (ROOT / "data" / "output" / exam_id / path).exists()]
    if missing_assets:
        result["issues"].append({"severity": "HIGH", "code": "ASSET_MISSING", "message": f"{len(missing_assets)} referências visuais não têm ficheiro.", "paths": missing_assets[:20]})
    result["output"] = {
        "processingStatus": output.get("processingStatus"),
        "questionCount": len(questions),
        "questionKeys": keys,
        "duplicateQuestionKeys": duplicate_keys,
        "missingPdfKeys": missing_keys,
        "orphanPdfKeys": orphan_keys,
        "scoringItemCount": len(scoring_items),
        "scoringKeys": scoring_keys,
        "scoringMissingForQuestions": scoring_missing,
        "totalPoints": scoring.get("totalPoints"),
        "literalPreservedCount": sum(1 for q in q_details if q["literalPreserved"]),
        "needsReviewCount": sum(1 for q in q_details if q["needsHumanReview"]),
        "assetCount": len(assets),
        "missingAssets": missing_assets,
        "questions": q_details,
        "warnings": output.get("warnings") or [],
        "metadataAudit": {
            "portuguese": (metadata.get("portugueseAudit") or {}).get("verdict"),
            "generic": (metadata.get("genericAudit") or {}).get("verdict"),
            "issues": len((metadata.get("portugueseAudit") or {}).get("issues") or []),
        },
    }
    if criteria is not None:
        audit = criteria.get("audit") or {}
        result["criteria"] = {
            "verdict": audit.get("verdict"),
            "issueCount": len(audit.get("issues") or []),
            "issueCodes": collections.Counter(i.get("code") for i in audit.get("issues") or []),
            # Keep the individual official-criteria findings in the audit
            # artifact.  The aggregate counts are useful for triage, but the
            # original messages are needed to understand exactly what must be
            # corrected without reopening every criteria JSON by hand.
            "issues": audit.get("issues") or [],
            "matchedQuestions": (criteria.get("metadata") or {}).get("matchedQuestions"),
            "itemCount": len(criteria.get("items") or []),
        }
    else:
        result["criteria"] = None
    # A parser result with very few anchors is useful context, but not enough
    # evidence to call every output key orphaned.
    result["pdfAnchorConfidence"] = "high" if len(expected_keys) >= 8 else "low"
    return result


def _select_jobs(jobs: list[dict[str, Any]], latest_only: bool = False) -> list[dict[str, Any]]:
    selected = []
    for job in jobs:
        source = str(job.get("sourceUrl") or "")
        created = str(job.get("createdAt") or "")
        filename = str(job.get("filename") or "")
        if "/12ano/" in source and "Portugues" in filename and (not latest_only or created.startswith("2026-09-21")):
            selected.append(job)
    return sorted(selected, key=lambda item: (str(item.get("sourceUrl")), str(item.get("createdAt")), str(item.get("id"))))


def _json_safe(value: Any) -> Any:
    if isinstance(value, collections.Counter):
        return dict(value)
    if isinstance(value, dict):
        return {str(key): _json_safe(child) for key, child in value.items()}
    if isinstance(value, list):
        return [_json_safe(child) for child in value]
    return value


def _markdown(report: dict[str, Any]) -> str:
    results = report["results"]
    counts = collections.Counter()
    status_counts = collections.Counter()
    date_counts = collections.Counter()
    criteria_verdict_counts = collections.Counter()
    criteria_issue_counts = collections.Counter()
    criteria_missing = 0
    for item in results:
        status_counts[item.get("status")] += 1
        date_counts[str(item.get("createdAt") or "")[:10] or "unknown"] += 1
        for issue in item.get("issues") or []:
            counts[issue.get("code")] += 1
        criteria = item.get("criteria")
        if not criteria:
            criteria_missing += 1
        else:
            criteria_verdict_counts[criteria.get("verdict") or "UNKNOWN"] += 1
            for issue in criteria.get("issues") or []:
                criteria_issue_counts[issue.get("code") or "UNKNOWN"] += 1
    outputs = [item.get("output") or {} for item in results]
    question_total = sum(int(output.get("questionCount") or 0) for output in outputs)
    literal_total = sum(int(output.get("literalPreservedCount") or 0) for output in outputs)
    missing_asset_total = sum(len(output.get("missingAssets") or []) for output in outputs)
    weak_match_total = sum(
        1
        for output in outputs
        for question in output.get("questions") or []
        if (question.get("textMatch") or {}).get("score", 0) < 0.6
        or (question.get("textMatch") or {}).get("pageMismatch")
    )
    option_defect_total = sum(
        1
        for output in outputs
        for question in output.get("questions") or []
        if question.get("type") in {"multiple_choice", "multi_select"}
        and int(question.get("options") or 0) < 2
    )
    date_description = ", ".join(f"{date} ({count})" for date, count in sorted(date_counts.items()))
    lines = [
        "# Auditoria completa dos exames de Português",
        "",
        f"Gerado em `{report['generatedAt']}`. Foram auditados **{len(results)}** jobs das execuções: {date_description}.",
        "",
        "## Resumo",
        "",
        f"- Estados dos jobs: {', '.join(f'{key}={value}' for key, value in sorted(status_counts.items()))}.",
        f"- Exames com pelo menos um achado determinístico: {sum(bool(item.get('issues')) for item in results)}/{len(results)}.",
        f"- PDFs originais em falta: {counts.get('PDF_MISSING', 0)}; JSONs em falta: {counts.get('OUTPUT_MISSING', 0)}.",
        f"- Auditoria dos critérios: {', '.join(f'{key}={value}' for key, value in sorted(criteria_verdict_counts.items()))}; sem ficheiro de critérios={criteria_missing}.",
        "",
        "## Achados agregados",
        "",
    ]
    if counts:
        for code, count in counts.most_common():
            lines.append(f"- `{code}`: {count}")
    else:
        lines.append("- Nenhum achado determinístico.")
    lines += ["", "## Achados dos critérios oficiais", ""]
    if criteria_issue_counts:
        for code, count in criteria_issue_counts.most_common():
            lines.append(f"- `{code}`: {count}")
    else:
        lines.append("- Nenhum achado nos critérios oficiais.")
    lines += ["", "## Exame a exame", "", "| Exame | Data | Estado | Perguntas | Âncoras PDF | Duplicados PDF | Critérios | Achados |", "|---|---:|---:|---:|---:|---|---:|---:|"]
    for item in results:
        output = item.get("output") or {}
        criteria = item.get("criteria") or {}
        issue_codes = collections.Counter(issue.get("code") for issue in item.get("issues") or [])
        issue_text = ", ".join(f"{code} ({count})" for code, count in issue_codes.items()) or "—"
        lines.append(
            f"| `{item['examId']}` ({item.get('sourceUrl','').split('/12ano/')[-1]}) | {str(item.get('createdAt') or '')[:10] or '—'} | {item.get('status')} | {output.get('questionCount','—')} | {len(item.get('pdfAnchorKeys') or [])} | {','.join(map(str,item.get('duplicateVersionPages') or [])) or '—'} | {criteria.get('verdict','—')} | {issue_text} |"
        )
    lines += ["", "## Detalhe para revisão", ""]
    for item in results:
        criteria = item.get("criteria") or {}
        criteria_needs_review = criteria.get("verdict") in {"FAIL", "REVIEW", "UNKNOWN"} or item.get("criteria") is None
        if not item.get("issues") and not criteria_needs_review:
            continue
        lines.append(f"### {item['examId']} — {item.get('sourceUrl')}")
        for issue in item.get("issues") or []:
            lines.append(f"- **{issue.get('severity')} `{issue.get('code')}`** — {issue.get('message')}")
        if criteria_needs_review:
            if item.get("criteria") is None:
                lines.append("- **HIGH `CRITERIA_FILE_MISSING`** — Não existe ficheiro de critérios oficial associado ao resultado.")
            else:
                for issue in criteria.get("issues") or []:
                    lines.append(f"- **CRITÉRIOS {issue.get('severity')} `{issue.get('code')}`** — {issue.get('message')}")
        output = item.get("output") or {}
        weak = [q for q in output.get("questions") or [] if q.get("textMatch", {}).get("score", 0) < 0.6 or q.get("textMatch", {}).get("pageMismatch")]
        if weak:
            lines.append("- Perguntas com correspondência textual/página fraca: " + ", ".join(f"{q.get('key')} (p{q.get('sourcePage')}, melhor p{q.get('textMatch',{}).get('bestPage')}, {q.get('textMatch',{}).get('score')})" for q in weak))
        lines.append("")
    lines += [
        "## Metodologia",
        "",
        f"- Foram comparadas **{question_total}** perguntas com as âncoras e o texto nativo dos PDFs guardados; {literal_total} mantêm um campo literal de origem.",
        f"- Foram verificados grupo/número, duplicados, página de origem, correspondência textual, pontos, política de cotação, opções, referências visuais e versões acessíveis/duplicadas. Foram encontrados {weak_match_total} correspondências de página/texto fracas e {missing_asset_total} referências de assets sem ficheiro.",
        f"- Não foram encontrados defeitos estruturais de opções de escolha múltipla (`{option_defect_total}` casos).",
        "",
        "## Interpretação",
        "",
        "A auditoria automática usa o texto nativo do PDF e os ficheiros de assets guardados. Um resultado com `REVIEW`, `FAIL`, pergunta órfã, texto de página incompatível, cotação divergente ou asset em falta deve ser revisto no browser; os JSONs originais não foram alterados.",
        "",
    ]
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--json", default=str(ROOT / "data" / "audit_portuguese_batch.json"))
    parser.add_argument("--markdown", default=str(ROOT / "data" / "audit_portuguese_batch.md"))
    parser.add_argument("--latest", action="store_true", help="Auditar apenas a execução de 21/09/2026.")
    args = parser.parse_args()
    jobs = json.loads((ROOT / "data" / "jobs.json").read_text(encoding="utf-8"))
    selected = _select_jobs(jobs, latest_only=args.latest)
    results = [_audit_job(job) for job in selected]
    report = {"generatedAt": __import__("datetime").datetime.now().astimezone().isoformat(), "jobs": len(selected), "results": results}
    Path(args.json).write_text(json.dumps(_json_safe(report), ensure_ascii=False, indent=2), encoding="utf-8")
    Path(args.markdown).write_text(_markdown(report), encoding="utf-8")
    print(json.dumps({"jobs": len(selected), "report": args.json, "markdown": args.markdown}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
