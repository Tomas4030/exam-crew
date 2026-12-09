from __future__ import annotations

import copy
import json
import tempfile
from pathlib import Path

import fitz
import pytest

from src.criteria.audit import audit_criteria
from src.criteria.extractor import extract_pdf_text
from src.criteria.matcher import match_criteria_to_questions
from src.criteria.parser import parse_criteria_text
from src.crew import ExamProcessingCrew
from src.normalizers.portugues import normalize_portugues
from src.normalizers.portugues import (
    _assign_unique_source_groups_from_scoring,
    _extract_question_block_from_pages,
    _find_question_source_page,
    _recover_missing_questions_from_scoring,
    _remove_recovered_questions_with_conflicting_source_group,
)
from src.tools.pdf_extractor import _extract_underlined_text_marks
from src.utils.portuguese_audit import _audit_underlined_prompt_format


ROOT = Path(__file__).resolve().parents[2]
PHASE1_ID = "exam_1789988887090_0_t3i3a8"
PHASE2_ID = "exam_1789988887232_1_jz2a6j"
PHASE2_2026_ID = "exam_1790011076196_1_4v341x"


def _real_run(exam_id: str, label: str) -> tuple[dict, dict, Path] | None:
    exam_pdf = ROOT / "data" / "uploads" / f"{exam_id}.pdf"
    output_path = ROOT / "data" / "output" / f"{exam_id}.json"
    criteria_dir = ROOT / "data" / "uploads" / "criteria"
    if not exam_pdf.exists() or not output_path.exists() or not criteria_dir.exists():
        return None
    criteria_pdfs = list(criteria_dir.glob(f"{exam_id}_*.pdf"))
    if not criteria_pdfs:
        return None

    source = json.loads(output_path.read_text(encoding="utf-8"))
    pdf = fitz.open(exam_pdf)
    pages = [
        {
            "page": index + 1,
            "text": page.get_text("text"),
            "formattingMarks": _extract_underlined_text_marks(page),
        }
        for index, page in enumerate(pdf)
    ]
    return source, {"pages": pages, "total_pages": len(pages)}, criteria_pdfs[0]


def _normalize_real_exam(exam_id: str, label: str) -> tuple[dict, dict] | None:
    loaded = _real_run(exam_id, label)
    if loaded is None:
        return None
    source, extraction, criteria_pdf = loaded
    with tempfile.TemporaryDirectory(prefix=f"{label}-normalizer-") as tmp:
        normalized = normalize_portugues(copy.deepcopy(source), extraction, Path(tmp))
    extracted_criteria = parse_criteria_text(extract_pdf_text(criteria_pdf))
    answerable = [
        question for question in normalized.get("questions", [])
        if not question.get("isGroup") and question.get("type") != "group"
    ]
    items, unmatched = match_criteria_to_questions(extracted_criteria["items"], answerable)
    return normalized, {
        "questions": answerable,
        "criteria": items,
        "unmatched": unmatched,
        "audit": audit_criteria(items, answerable, unmatched),
        "source": source,
    }


def _assert_complete_group_three_rubric(criteria_items: list[dict]) -> None:
    group_three = [item for item in criteria_items if item.get("groupId") == "grupo_iii"]
    assert group_three
    raw_text = "\n".join(str(item.get("rawText") or "") for item in group_three).casefold()
    assert "nível" in raw_text
    assert "descritor de desempenho" in raw_text
    assert "pontuação" in raw_text
    assert "correção linguística" in raw_text


def test_2025_phase_one_has_15_canonical_items_and_unique_item_seven() -> None:
    result = _normalize_real_exam(PHASE1_ID, "phase1")
    if result is None:
        pytest.skip("Local 2025 phase-one exam/criteria files are unavailable.")
    normalized, analysis = result
    questions = analysis["questions"]
    q7 = [question for question in questions if str(question.get("number")) == "7"]

    assert len(questions) == 15
    assert [(question.get("groupId"), question.get("number")) for question in q7] == [
        ("grupo_i", "7"),
        ("grupo_ii", "7"),
    ]
    assert all(question.get("groupId") for question in questions)
    assert any("guia náutico perpétuo" in str(question.get("statement") or "").casefold() for question in q7)
    assert analysis["unmatched"] == []
    assert analysis["audit"]["verdict"] == "PASS"

    item_seven = next(
        item for item in analysis["criteria"]
        if item.get("groupId") == "grupo_i" and str(item.get("number")) == "7"
    )
    assert item_seven.get("contentTopics")
    assert not item_seven.get("contentTopicsIncomplete")
    assert all("Devem ser abordados" not in topic for topic in item_seven["contentTopics"])
    _assert_complete_group_three_rubric(analysis["criteria"])

    policy = normalized["metadata"]["scoringPolicy"]
    assert policy["optionalPool"]["choose"] == 3
    assert policy["optionalPool"]["from"] == 5

    cover_metadata = ExamProcessingCrew._extract_metadata(None, [], {
        "total_pages": len(_real_run(PHASE1_ID, "phase1")[1]["pages"]),
        "pages": _real_run(PHASE1_ID, "phase1")[1]["pages"],
    })
    assert cover_metadata["duration_minutes"] == 120
    assert cover_metadata["extra_time_minutes"] == 30
    assert "caneta" in cover_metadata["examInstructions"].casefold()


def test_2025_phase_two_preserves_text_and_underlines_both_cited_words() -> None:
    result = _normalize_real_exam(PHASE2_ID, "phase2")
    if result is None:
        pytest.skip("Local 2025 phase-two exam/criteria files are unavailable.")
    normalized, analysis = result
    questions = analysis["questions"]
    assert len(questions) == 15
    assert analysis["unmatched"] == []
    assert analysis["audit"]["verdict"] == "PASS"
    _assert_complete_group_three_rubric(analysis["criteria"])

    question = next(
        question for question in questions
        if question.get("groupId") == "grupo_ii" and str(question.get("number")) == "4"
    )
    original = next(
        question for question in analysis["source"]["questions"]
        if question.get("groupId") == "grupo_ii" and str(question.get("number")) == "4"
    )
    prompt = question.get("statementPlainFormatted") or question.get("statement") or ""
    spans = question.get("formattingSpans") or []
    assert [span.get("text") for span in spans] == ["o", "grandeza"]
    assert spans[1]["start"] == prompt.rfind("grandeza")
    assert question.get("sourceTextRaw") == original.get("sourceTextRaw")

    audit_issues: list = []
    _audit_underlined_prompt_format("phase2", questions, audit_issues)
    assert not any(issue.code == "PORTUGUESE_UNDERLINED_PROMPT_INCOMPLETE" for issue in audit_issues)


def test_recovery_uses_group_and_source_context_when_question_numbers_repeat() -> None:
    extraction = {
        "pages": [
            {
                "page": 1,
                "text": (
                    "GRUPO I\n"
                    "6. Identifique uma afirmação sobre a obra estudada.\n"
                    "7. Explique a perspetiva do sujeito poético.\n"
                ),
            },
            {"page": 2, "text": "GRUPO II\n1. Primeira questão do texto.\n"},
            {
                "page": 3,
                "text": (
                    "6. As expressões «tem de estar» e «pode implicar» exprimem\n"
                    "(A) obrigação e probabilidade.\n"
                    "7. A oração «mobilizar as crianças» desempenha uma função sintática.\n"
                    "GRUPO III\nComposição.\n"
                ),
            },
        ],
        "total_pages": 3,
    }
    output = {
        "metadata": {
            "scoringPolicy": {
                "items": [
                    {"groupId": "grupo_i", "number": "6", "points": 13},
                    {"groupId": "grupo_i", "number": "7", "points": 13},
                    {"groupId": "grupo_ii", "number": "6", "points": 13},
                    {"groupId": "grupo_ii", "number": "7", "points": 13},
                ],
            },
        },
        "questions": [
            {
                "questionId": "grupo_i_q6",
                "groupId": "grupo_i",
                "number": "6",
                "sourcePage": 1,
                "statement": "Identifique uma afirmação sobre a obra estudada.",
            },
            {
                "questionId": "grupo_i_q7",
                "groupId": "grupo_i",
                "number": "7",
                "sourcePage": 1,
                "statement": "Explique a perspetiva do sujeito poético.",
            },
            {
                "questionId": "grupo_ii_q6_false_recovery",
                "groupId": "grupo_ii",
                "number": "6",
                "sourcePage": 1,
                "statement": "Identifique uma afirmação sobre a obra estudada.",
                "warnings": [{"type": "portuguese_recovered_from_pdf_text"}],
            },
            {
                "questionId": "grupo_ii_q7_false_recovery",
                "groupId": "grupo_ii",
                "number": "7",
                "sourcePage": 1,
                "statement": "Explique a perspetiva do sujeito poético.",
                "warnings": [{"type": "portuguese_recovered_from_pdf_text"}],
            },
            {
                "questionId": "q6_page3",
                "number": "6",
                "sourcePage": 3,
                "statement": "As expressões «tem de estar» e «pode implicar» exprimem",
            },
        ],
    }

    _remove_recovered_questions_with_conflicting_source_group(output, extraction)
    _assign_unique_source_groups_from_scoring(output, extraction)
    _recover_missing_questions_from_scoring(output, extraction)

    group_two_6 = [
        q for q in output["questions"]
        if q.get("groupId") == "grupo_ii" and str(q.get("number")) == "6"
    ]
    group_two_7 = [
        q for q in output["questions"]
        if q.get("groupId") == "grupo_ii" and str(q.get("number")) == "7"
    ]
    assert [q["questionId"] for q in group_two_6] == ["q6_page3"]
    assert len(group_two_7) == 1
    assert group_two_7[0]["sourcePage"] == 3
    assert "mobilizar as crianças" in group_two_7[0]["statement"]
    assert "sujeito poético" not in group_two_7[0]["statement"]


def test_group_scoped_recovery_does_not_restore_excluded_pdf_pages(monkeypatch) -> None:
    kept_page = {
        "page": 1,
        "text": "GRUPO I\n6. Questão seis da primeira versão.\n",
    }
    excluded_page = {
        "page": 2,
        "text": "GRUPO II\n6. Questão seis da versão repetida.\n",
    }
    extraction = {
        "pages": [kept_page, excluded_page],
        "_processed_pages": [kept_page],
        "total_pages": 2,
        "_pdf_path": "unused-test-path.pdf",
    }
    monkeypatch.setattr(
        "src.normalizers.portugues._load_extraction_pdf_page_text",
        lambda _extraction: {1: kept_page["text"], 2: excluded_page["text"]},
    )

    assert _find_question_source_page("6", extraction, group_id="grupo_ii") is None
    assert _extract_question_block_from_pages("6", extraction, group_id="grupo_ii") == ""


def test_2026_phase_two_group_two_recovery_uses_the_original_question_page() -> None:
    exam_pdf = ROOT / "data" / "uploads" / f"{PHASE2_2026_ID}.pdf"
    output_path = ROOT / "data" / "output" / f"{PHASE2_2026_ID}.json"
    if not exam_pdf.exists() or not output_path.exists():
        pytest.skip("Local 2026 phase-two source files are unavailable.")

    output = json.loads(output_path.read_text(encoding="utf-8"))
    pdf = fitz.open(exam_pdf)
    extraction = {
        "pages": [
            {"page": index + 1, "text": page.get_text("text")}
            for index, page in enumerate(pdf)
        ],
        "total_pages": pdf.page_count,
        "_pdf_path": str(exam_pdf),
    }
    pdf.close()

    _remove_recovered_questions_with_conflicting_source_group(output, extraction)
    _assign_unique_source_groups_from_scoring(output, extraction)
    _recover_missing_questions_from_scoring(output, extraction)

    group_two_6 = [
        q for q in output.get("questions", [])
        if q.get("groupId") == "grupo_ii" and str(q.get("number")) == "6"
    ]
    group_two_7 = [
        q for q in output.get("questions", [])
        if q.get("groupId") == "grupo_ii" and str(q.get("number")) == "7"
    ]
    assert [q["questionId"] for q in group_two_6] == ["q6_p8"]
    assert len(group_two_7) == 1
    assert group_two_7[0]["sourcePage"] == 8
    assert "mobilizar as crianças" in group_two_7[0]["statement"].casefold()
    assert "lírica de camões" not in group_two_7[0]["statement"].casefold()
