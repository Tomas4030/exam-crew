"""Anti-hallucination gate: every extracted statement must exist in the PDF.

The vision model occasionally invents a plausible-looking question (observed
in 2010-2F GI nº2, 2020-1F GI nº2, 2021-1F GI nº6 for Português). This guard
runs after normalization:

    1. Normalize the statement to letters-only and search it (sliding
       windows) in the PDF's native text. Found → trusted.
    2. Not found → try a deterministic repair: locate the question's own
       numbered block in the native text and rebuild statement (and MC
       options) from the PDF itself.
    3. Repair impossible → flag the question with a HIGH warning and mark
       the exam for human review. An invented question must never ship
       silently.

Scanned/corrupt PDFs (no usable native text) skip the gate entirely.
"""
from __future__ import annotations

import re
import unicodedata
from pathlib import Path
from typing import Any

_MIN_PDF_LETTERS = 800          # below this the native text is unusable
_MIN_STATEMENT_LEN = 30         # don't judge tiny statements
_WINDOW = 40                    # letters-only window size
_OFFSETS = (0, 15, 30, 60)      # window start offsets inside the statement


def _norm_letters(s: str) -> str:
    s = unicodedata.normalize("NFKD", s or "")
    s = "".join(c for c in s if not unicodedata.combining(c)).lower()
    return re.sub(r"[^a-z]+", "", s)


def _statement_in_text(stmt_norm: str, full_norm: str) -> bool:
    if len(stmt_norm) < _WINDOW:
        return stmt_norm in full_norm if stmt_norm else True
    return any(
        stmt_norm[o:o + _WINDOW] in full_norm
        for o in _OFFSETS
        if len(stmt_norm) >= o + _WINDOW
    )


def _load_pdf_pages(output: dict, pdf_path: str | None) -> list[str]:
    import fitz

    candidates = []
    if pdf_path:
        candidates.append(Path(pdf_path))
    raw = output.get("_pdf_path")
    if raw:
        candidates.append(Path(str(raw)))
    exam_id = str(output.get("exam_id") or "")
    if exam_id:
        candidates.append(Path("data") / "uploads" / f"{exam_id}.pdf")
        candidates.append(Path("..") / "data" / "uploads" / f"{exam_id}.pdf")

    for path in candidates:
        try:
            if path.exists():
                doc = fitz.open(path)
                return [doc[i].get_text() for i in range(doc.page_count)]
        except Exception:
            continue
    return []


def _leaf_questions(output: dict) -> list[dict]:
    questions = [q for q in output.get("questions") or [] if isinstance(q, dict)]
    parents = {q.get("parentQuestion") for q in questions if q.get("parentQuestion")}
    return [q for q in questions if not q.get("isGroup") and q.get("questionId") not in parents]


def _question_blocks(page_text: str, number: str) -> list[str]:
    """All blocks in page_text starting with '<number>.' up to the next item."""
    num = re.escape(number.rstrip("."))
    pattern = re.compile(
        rf"(?ms)^\s*{num}\.\s+(.+?)(?=^\s*\d{{1,2}}\.\s+[A-ZÀ-Ú«\"]|\Z)"
    )
    return [m.group(1).strip() for m in pattern.finditer(page_text)]


_OPTION_RE = re.compile(r"\(([A-D])\)\s*(.+?)(?=\([A-D]\)|\Z)", re.S)

# Scoring-table / boilerplate fragments that must never become a statement.
_TABLE_MARKERS = (
    "cotação", "cotacao", "cotações", "cotacoes", "subtotal",
    "classificação final da prova", "classificacao final da prova",
)


def _looks_like_scoring_table(text: str) -> bool:
    low = text.lower()
    if any(m in low for m in _TABLE_MARKERS):
        return True
    # Tables are digit-dense; prose is not.
    stripped = re.sub(r"\s+", "", text)
    if stripped and sum(c.isdigit() for c in stripped) / len(stripped) > 0.25:
        return True
    return False


def _rebuild_from_block(block: str, q: dict) -> bool:
    """Rebuild statement (and MC options) from the PDF block. True on success."""
    if len(_norm_letters(block)) < 25:
        return False
    if _looks_like_scoring_table(block):
        return False

    options = _OPTION_RE.findall(block)
    stmt = block
    if options:
        stmt = block[: block.find(f"({options[0][0]})")].strip()

    stmt = re.sub(r"[ \t]+", " ", stmt)
    stmt = re.sub(r"\n{2,}", "\n", stmt).strip()
    if len(stmt) < 15:
        return False

    q["statement"] = stmt
    q.pop("statementLatex", None)
    q["statementPlain"] = stmt
    if options and q.get("type") in ("multiple_choice", "multi_select", None, ""):
        q["type"] = q.get("type") or "multiple_choice"
        q["options"] = [
            {"letter": letter, "text": re.sub(r"\s+", " ", text).strip().rstrip(".") + "."}
            for letter, text in options
        ]
    elif not options and q.get("options"):
        # The PDF block has no (A)-(D) options, so the extracted ones were
        # invented along with the statement. Drop them — a human must decide
        # the real interaction type (often multi_blank in modern exams).
        q["options"] = []
        if q.get("type") in ("multiple_choice", "multi_select"):
            q["type"] = "open_answer"
        q["needsReview"] = True
    return True


def _dedupe_statement(stmt: str) -> str | None:
    """Collapse self-duplicated statements: 'X 7. X' or 'X X' -> 'X'.

    Returns the deduped statement, or None when no duplication is present.
    """
    s = re.sub(r"\s+", " ", stmt or "").strip()
    m = re.fullmatch(r"(?s)(.{20,}?)[\s:]*(?:\d{1,2}\.\s*)?\1[\s.]*", s)
    return m.group(1).strip() if m else None


def verify_and_repair_statements(
    output: dict[str, Any],
    pdf_path: str | None = None,
) -> dict[str, Any]:
    # Self-duplicated statements first — they match the PDF (the duplicated
    # text is legitimate) so the existence check below would miss them.
    deduped = []
    for q in _leaf_questions(output):
        fixed = _dedupe_statement(str(q.get("statement") or ""))
        if fixed:
            q["statement"] = fixed
            q["statementPlain"] = fixed
            deduped.append(f"{q.get('groupId') or '—'} nº{q.get('number')}")
    if deduped:
        output.setdefault("warnings", []).append({
            "type": "statement_self_duplication_removed",
            "severity": "info",
            "message": f"Enunciado auto-duplicado corrigido em: {', '.join(deduped)}.",
        })

    pages = _load_pdf_pages(output, pdf_path)
    full = "\n".join(pages)
    if sum(1 for c in full if c.isalpha()) < _MIN_PDF_LETTERS:
        return output  # scanned/corrupt native text — gate not applicable

    full_norm = _norm_letters(full)
    leaves = _leaf_questions(output)

    # statements already verified, used to disambiguate same-numbered blocks
    verified_norms: list[str] = []
    suspects: list[dict] = []
    for q in leaves:
        stmt = str(q.get("statement") or "")
        stmt_norm = _norm_letters(stmt)
        if len(stmt_norm) < _MIN_STATEMENT_LEN:
            continue
        # A statement that reads like the scoring table is broken even when it
        # technically appears in the PDF (it came from the wrong block).
        if _statement_in_text(stmt_norm, full_norm) and not _looks_like_scoring_table(stmt):
            verified_norms.append(stmt_norm)
        else:
            suspects.append(q)

    if not suspects:
        return output

    repaired, unrepaired = [], []
    for q in suspects:
        number = str(q.get("number") or "").strip().rstrip(".")
        if not number:
            unrepaired.append(q)
            continue

        # Prefer the question's own page; fall back to the whole document.
        page_idx = None
        try:
            page_idx = int(q.get("sourcePage")) - 1
        except (TypeError, ValueError):
            pass
        search_texts = []
        if page_idx is not None and 0 <= page_idx < len(pages):
            search_texts.append(pages[page_idx])
        search_texts.append(full)

        done = False
        for text in search_texts:
            for block in _question_blocks(text, number):
                block_norm = _norm_letters(block)
                # skip blocks that belong to other (already verified) questions
                if any(v[:_WINDOW] and v[:_WINDOW] in block_norm for v in verified_norms):
                    continue
                if _rebuild_from_block(block, q):
                    verified_norms.append(_norm_letters(q["statement"]))
                    repaired.append(q)
                    done = True
                    break
            if done:
                break
        if not done:
            unrepaired.append(q)

    warnings = output.setdefault("warnings", [])
    if repaired:
        nums = [f"{q.get('groupId') or '—'} nº{q.get('number')}" for q in repaired]
        warnings.append({
            "type": "statement_repaired_from_pdf",
            "severity": "info",
            "message": (
                f"{len(repaired)} enunciado(s) não correspondiam ao PDF e foram "
                f"reconstruídos a partir do texto nativo: {', '.join(nums)}."
            ),
        })
    for q in unrepaired:
        q["needsReview"] = True
        warnings.append({
            "type": "statement_not_in_pdf",
            "severity": "high",
            "questionId": q.get("questionId"),
            "message": (
                f"Enunciado de {q.get('groupId') or '—'} nº{q.get('number')} não existe no PDF "
                f"oficial (possível alucinação do modelo) e não foi possível reconstruir."
            ),
        })
    if unrepaired:
        output["needsHumanReview"] = True

    return output
