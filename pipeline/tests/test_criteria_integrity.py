from __future__ import annotations

from src.criteria.audit import audit_criteria
from src.criteria.matcher import match_criteria_to_questions
from src.criteria.parser import _extract_content_topics
from src.criteria.run import _merge_process_continuations, _vision_items_to_struct
from src.utils.generic_audit import apply_generic_audit_gate
from src.utils.pdf_versions import find_accessible_duplicate_pages, find_duplicate_version_pages
from src.utils.scoring_policy import apply_scoring_policy, parse_scoring_policy
from src.utils.portuguese_audit import _audit_underlined_prompt_format
from src.normalizers.portugues import _attach_underlined_prompt_spans
from src.utils.text_question_fallback import extract_questions_from_text_pages


def _question(number: str, *, group: str = "grupo_i", qid: str | None = None, points: int = 5) -> dict:
    return {
        "questionId": qid or f"{group}_q{number.replace('.', '_')}",
        "groupId": group,
        "number": number,
        "points": points,
        "type": "multiple_choice",
    }


def _criterion(number: str, *, group: str = "grupo_i", points: int = 5) -> dict:
    return {
        "groupId": group,
        "number": number,
        "points": points,
        "type": "multiple_choice",
        "correctAnswer": {"v1": "A"},
    }


def test_duplicate_criteria_key_does_not_reuse_question() -> None:
    criteria = [_criterion("1"), _criterion("1")]
    questions = [_question("1")]

    matched, unmatched = match_criteria_to_questions(criteria, questions)

    assert unmatched == ["grupo_i_q1"]
    assert all(item["status"] == "ambiguous" for item in matched)
    assert all(item["questionId"] is None for item in matched)
    assert audit_criteria(matched, questions, unmatched)["verdict"] == "FAIL"


def test_duplicate_question_key_is_not_arbitrarily_selected() -> None:
    criteria = [_criterion("1")]
    questions = [_question("1", qid="q1a"), _question("1", qid="q1b")]

    matched, unmatched = match_criteria_to_questions(criteria, questions)

    assert matched[0]["status"] == "ambiguous"
    assert set(unmatched) == {"q1a", "q1b"}
    audit = audit_criteria(matched, questions, unmatched)
    assert audit["verdict"] == "FAIL"
    assert any(issue["code"] == "CRITERIA_DUPLICATE_QUESTION" for issue in audit["issues"])


def test_flat_number_fallback_is_not_used_for_ambiguous_exam() -> None:
    criteria = [_criterion("1"), _criterion("2")]
    questions = [_question("1"), _question("2")]

    matched, unmatched = match_criteria_to_questions(criteria, questions)

    assert not unmatched
    assert all(item["status"] == "matched" and item["match"] == "exact" for item in matched)

    criteria = [_criterion("1"), _criterion("2")]
    questions = [_question("1", group="", qid="q1"), _question("2", group="", qid="q2")]
    # Flat/flat items match exactly in ungrouped exams. The test below makes the
    # number mismatch explicit so a positional guess cannot silently fill it.
    criteria[0]["number"] = "7"
    criteria[1]["number"] = "8"
    matched, unmatched = match_criteria_to_questions(criteria, questions)
    assert set(unmatched) == {"q1", "q2"}
    assert all(item["status"] == "unmatched" for item in matched)
    assert audit_criteria(matched, questions, unmatched)["verdict"] == "FAIL"


def test_known_legacy_decimal_numbering_maps_deterministically() -> None:
    criteria = [_criterion("1"), _criterion("2")]
    questions = [
        _question("1.1", qid="legacy_1", points=5),
        _question("1.2", qid="legacy_2", points=5),
    ]

    matched, unmatched = match_criteria_to_questions(criteria, questions)

    assert not unmatched
    assert [item["match"] for item in matched] == ["legacy_positional", "legacy_positional"]
    assert not any(item["needsHumanReview"] for item in matched)
    assert audit_criteria(matched, questions, unmatched)["verdict"] == "PASS"


def test_unmatched_orphan_in_grouped_exam_cannot_pass() -> None:
    questions = [_question("1"), {**_question("7", group="", qid="orphan"), "statement": "A distinct real prompt."}]
    criteria = [_criterion("1")]

    matched, unmatched = match_criteria_to_questions(criteria, questions)
    audit = audit_criteria(matched, questions, unmatched)

    assert audit["verdict"] == "FAIL"
    assert any(issue["code"] == "CRITERIA_QUESTION_NOT_GROUPED" for issue in audit["issues"])


def test_same_question_cannot_be_associated_to_two_criteria() -> None:
    questions = [_question("1")]
    criteria = [_criterion("1"), _criterion("2")]
    # Simulate a corrupted criteria document that assigns both entries to one ID.
    criteria[0].update(status="matched", questionId="grupo_i_q1", match="exact")
    criteria[1].update(status="matched", questionId="grupo_i_q1", match="points")

    audit = audit_criteria(criteria, questions, [])

    assert audit["verdict"] == "FAIL"
    assert any(issue["code"] == "CRITERIA_QUESTION_MATCH_REUSED" for issue in audit["issues"])


def test_complete_unique_exact_mapping_passes() -> None:
    criteria = [_criterion("1"), _criterion("2", points=10)]
    questions = [_question("1"), _question("2", points=10)]

    matched, unmatched = match_criteria_to_questions(criteria, questions)
    audit = audit_criteria(matched, questions, unmatched)

    assert audit["verdict"] == "PASS"
    assert all(item["match"] == "exact" for item in matched)


def test_criteria_content_topics_skip_instruction_and_rubric() -> None:
    raw_lines = [
        "7. 13 pontos",
        "Devem ser abordados dois dos tópicos seguintes, ou outros igualmente relevantes, um relativo ao discurso",
        "épico e outro relativo ao discurso lírico.",
        "−O discurso épico predomina no texto da Parte A, cujos traços distintivos são:",
        "•\u2007\x07tom narrativo, patente no uso da terceira pessoa, por exemplo.",
        "−O discurso lírico predomina no texto da Parte B, cujos traços distintivos são:",
        "•\u2007\x07carácter subjetivo do discurso, redigido na primeira pessoa.",
        "1 \x07Vide Tipologia de erros no âmbito da correção linguística.",
        "•\u2007 Aspetos de conteúdo (C)",
        "Nível",
        "Explicita adequadamente dois aspetos.",
    ]

    topics, incomplete = _extract_content_topics(raw_lines)

    assert not incomplete
    assert len(topics) == 4
    assert all("\x07" not in topic for topic in topics)
    assert all("Devem ser abordados" not in topic for topic in topics)
    assert all("Aspetos de conteúdo" not in topic and "Vide Tipologia" not in topic for topic in topics)


def test_underlined_words_use_pdf_context_to_resolve_repeated_occurrence() -> None:
    statement = (
        "As palavras sublinhadas nas sequências «tal como o encontrou» (linha 3) e "
        "«uma qualquer grandeza, e essa grandeza» (linha 12) são mecanismos de coesão."
    )
    output = {"questions": [{
        "questionId": "grupo_ii_q4",
        "groupId": "grupo_ii",
        "number": "4",
        "sourcePage": 7,
        "statementPlainFormatted": statement,
        "statementRaw": statement,
    }]}
    extraction = {"pages": [{
        "page": 7,
        "formattingMarks": [
            {"style": "underline", "text": "o", "leftContext": "sequências tal como", "rightContext": "encontrou linha 3"},
            {"style": "underline", "text": "grandeza»", "leftContext": "grandeza, e essa", "rightContext": "linha 12 são"},
        ],
    }]}

    _attach_underlined_prompt_spans(output, extraction)
    question = output["questions"][0]
    spans = question["formattingSpans"]

    assert [span["text"] for span in spans] == ["o", "grandeza"]
    assert spans[1]["start"] == statement.rfind("grandeza")
    issues: list[dict] = []
    _audit_underlined_prompt_format("exam", output["questions"], issues)
    assert not issues


def test_underlined_prompt_without_all_marks_requires_review() -> None:
    output = {"questions": [{
        "questionId": "grupo_ii_q4",
        "groupId": "grupo_ii",
        "number": "4",
        "statement": "As palavras sublinhadas nas sequências «tal como o encontrou» e «essa grandeza».",
        "formattingSpans": [{"start": 49, "end": 50, "text": "o", "style": "underline"}],
    }]}
    issues: list[dict] = []

    _audit_underlined_prompt_format("exam", output["questions"], issues)

    assert len(issues) == 1
    assert issues[0].code == "PORTUGUESE_UNDERLINED_PROMPT_INCOMPLETE"


def test_ungrouped_other_subject_uses_shared_audit_without_portuguese_group_rules() -> None:
    questions = [
        {"questionId": "q1", "number": "1", "points": 100, "type": "open_answer", "statement": "Resolve o exercício um."},
        {"questionId": "q2", "number": "2", "points": 100, "type": "open_answer", "statement": "Resolve o exercício dois."},
    ]
    criteria = [
        {"groupId": "", "number": "1", "points": 100, "type": "open_answer"},
        {"groupId": "", "number": "2", "points": 100, "type": "open_answer"},
    ]
    matched, unmatched = match_criteria_to_questions(criteria, questions)
    criteria_audit = audit_criteria(matched, questions, unmatched)
    output, _, generic_audit = apply_generic_audit_gate({
        "exam_id": "math-test",
        "processingStatus": "completed",
        "metadata": {"subject": "Matemática A"},
        "questions": questions,
    })

    assert criteria_audit["verdict"] == "PASS"
    assert generic_audit["verdict"] == "PASS"
    assert output["processingStatus"] == "completed"
    assert generic_audit["integrityVersion"] == 1
    assert output["metadata"]["genericAudit"]["integrityVersion"] == 1


def test_vision_topic_summaries_are_marked_incomplete() -> None:
    items = _vision_items_to_struct([{
        "grupo": "GRUPO I",
        "numero": "1",
        "contentTopics": ["Tópico recuperado por visão."],
        "rawText": "Texto literal do critério.",
    }], default_page=2)

    assert items[0]["contentTopicsIncomplete"] is True
    assert items[0]["rawText"] == "Texto literal do critério."


def test_matched_criteria_cannot_point_to_a_missing_question() -> None:
    item = _criterion("1")
    item.update(status="matched", match="exact", questionId="does-not-exist")

    audit = audit_criteria([item], [_question("1")], [])

    assert audit["verdict"] == "FAIL"
    assert any(issue["code"] == "CRITERIA_MATCHED_QUESTION_MISSING" for issue in audit["issues"])


def test_incomplete_criteria_topics_cannot_silently_pass() -> None:
    question = _question("1", points=5)
    item = _criterion("1", points=5)
    item["contentTopicsIncomplete"] = True
    matched, unmatched = match_criteria_to_questions([item], [question])

    audit = audit_criteria(matched, [question], unmatched)

    assert audit["verdict"] == "REVIEW"
    assert any(issue["code"] == "CRITERIA_CONTENT_TOPICS_INCOMPLETE" for issue in audit["issues"])


def test_shared_gate_marks_duplicate_question_numbers_for_review() -> None:
    questions = [
        {"questionId": "q1", "number": "1", "points": 100, "type": "open_answer", "statement": "Primeiro exercício."},
        {"questionId": "q1-copy", "number": "1", "points": 100, "type": "open_answer", "statement": "Cópia do exercício."},
    ]
    output, issues, summary = apply_generic_audit_gate({
        "exam_id": "duplicate-test",
        "processingStatus": "completed",
        "questions": questions,
    })

    assert summary["verdict"] == "FAIL"
    assert any(issue.code == "GENERIC_DUPLICATE_NUMBER" for issue in issues)
    assert output["processingStatus"] == "needs_review"
    assert output["needsHumanReview"] is True


def test_group_container_is_not_counted_as_a_criteria_question() -> None:
    questions = [
        {
            "questionId": "q2",
            "number": "2",
            "points": 40,
            "type": "group",
            "isGroup": True,
            "subQuestions": ["q2_1"],
        },
        {
            "questionId": "q2_1",
            "number": "2.1",
            "points": 14,
            "type": "open_answer",
            "parentQuestion": "q2",
        },
    ]
    criteria = [_criterion("2.1", group="", points=14)]

    matched, unmatched = match_criteria_to_questions(criteria, questions)
    audit = audit_criteria(matched, questions, unmatched)

    assert unmatched == []
    assert matched[0]["questionId"] == "q2_1"
    assert audit["verdict"] == "PASS"


def test_appended_braille_copy_is_filtered_only_when_standard_copy_exists() -> None:
    pages = [
        {"page": 3, "text": "Prova 635/2.ª F. • Página 3/8\n1. Questão normal"},
        {"page": 11, "text": "Prova 635/2.ª F./Br • Página 3/10\nQuestão adaptada"},
        {"page": 12, "text": "Prova 635/2.ª F./Br • Página 4/10\nOutra questão adaptada"},
    ]

    assert find_accessible_duplicate_pages(pages) == [11, 12]
    assert find_accessible_duplicate_pages(pages[1:]) == []
    assert find_accessible_duplicate_pages([
        {"page": 1, "text": "Prova 635/2.ª F. • Capa do exame"},
        {"page": 2, "text": "Prova 635/2.ª F./Br • Página 1/10\n1. Pergunta adaptada"},
    ]) == []


def test_second_printed_exam_version_is_filtered_but_a_single_version_is_kept() -> None:
    pages = [
        {"page": 1, "text": "Indique de forma legível a versão da prova."},
        {"page": 2, "text": "Prova 639.V1/2.ª F. • Página 2/8\n1. Questão da versão 1."},
        {"page": 3, "text": "Prova 639.V1/2.ª F. • Página 3/8\n2. Outra questão da versão 1."},
        {"page": 4, "text": "Indique de forma legível a versão da prova."},
        {"page": 5, "text": "Prova 639.V2/2.ª F. • Página 2/8\n1. Questão da versão 2."},
        {"page": 6, "text": "Prova 639.V2/2.ª F. • Página 3/8\n2. Outra questão da versão 2."},
    ]

    assert find_duplicate_version_pages(pages) == [4, 5, 6]
    assert find_duplicate_version_pages(pages[3:]) == []


def test_2024_phase_two_archive_pdf_excludes_its_v2_copy() -> None:
    import fitz
    from pathlib import Path

    root = Path(__file__).resolve().parents[2]
    pdf_path = root / "data" / "uploads" / "exam_1790011082721_50abc25d.pdf"
    if not pdf_path.exists():
        import pytest
        pytest.skip("Local 2024 phase-two PDF is unavailable.")

    pdf = fitz.open(pdf_path)
    pages = [
        {"page": index + 1, "text": page.get_text("text")}
        for index, page in enumerate(pdf)
    ]
    pdf.close()

    duplicates = set(find_duplicate_version_pages(pages))
    v1_pages = {page["page"] for page in pages if "V1/2" in page["text"]}
    v2_pages = {page["page"] for page in pages if "V2/2" in page["text"]}
    assert v1_pages and v2_pages
    assert v2_pages.issubset(duplicates)
    assert not v1_pages.intersection(duplicates)


def test_text_fallback_uses_the_same_filtered_pages_as_vision() -> None:
    standard = {
        "page": 3,
        "text": "1. Esta pergunta normal contém texto suficiente para passar a validação do fallback.",
    }
    accessible_copy = {
        "page": 11,
        "text": "1. Esta pergunta acessível contém texto suficiente para passar a validação do fallback.",
    }

    questions = extract_questions_from_text_pages({
        "pages": [standard, accessible_copy],
        "_processed_pages": [standard],
    })

    assert len(questions) == 1
    assert questions[0]["questionId"] == "q1_p3"


def test_text_fallback_recognizes_mandatory_item_markers() -> None:
    questions = extract_questions_from_text_pages({"pages": [{
        "page": 8,
        "text": "* 14. Esta pergunta obrigatória está identificada com asterisco e tem enunciado suficiente.",
    }]})

    assert len(questions) == 1
    assert questions[0]["number"] == "14"


def test_vision_criteria_recovers_multi_blank_answer_mapping() -> None:
    items = _vision_items_to_struct([{
        "numero": "6",
        "points": 12,
        "type": "multiple_choice",
        "rawText": "I → b)   II → c)   III → b)   IV → a)",
    }], default_page=8)

    assert items[0]["type"] == "multi_blank_choice"
    assert items[0]["correctAnswer"] == {
        "v1": "I → b; II → c; III → b; IV → a"
    }


def test_ocr_process_continuation_merges_into_the_previous_item() -> None:
    items = _merge_process_continuations([
        {
            "groupId": "",
            "number": "12",
            "points": 14,
            "rawText": "Este item pode ser resolvido por dois processos.\n1.º Processo\nProcesso um.",
            "sourcePages": [10],
        },
        {
            "groupId": "",
            "number": "2",
            "points": 13,
            "rawText": "2.º Processo\nProcesso dois.",
            "sourcePages": [11],
        },
        {
            "groupId": "",
            "number": "13",
            "points": 14,
            "rawText": "Critério do item 13.",
            "sourcePages": [11],
        },
    ])

    assert [item["number"] for item in items] == ["12", "13"]
    assert items[0]["points"] == 14
    assert "2.º Processo" in items[0]["rawText"]
    assert items[0]["sourcePages"] == [10, 11]


def test_native_cotacoes_table_builds_mandatory_and_best_of_policy() -> None:
    rows = [
        [
            "As pontuações obtidas nas respostas a estes 12 itens contribuem obrigatoriamente",
            "1.1.", "1.2.", "4.", "6.1.", "6.2.", "7.1.", "7.2.",
            "9.", "10.", "11.1.", "12.", "14.", "Subtotal",
        ],
        ["Cotação (em pontos)", "12", "14", "12", "12", "14", "12", "14", "14", "14", "14", "12", "14", "158"],
        [
            "Destes 6 itens, contribuem para a classificação final os 3 itens cujas respostas obtenham melhor pontuação",
            "2.", None, "3.", None, "5.", None, "8.", None, "11.2.", None, "13.", None, "Subtotal",
        ],
        ["Cotação (em pontos)", "3 × 14 pontos", None, None, None, None, None, None, None, None, None, None, None, "42"],
        ["TOTAL", None, None, None, None, None, None, None, None, None, None, None, None, "200"],
    ]

    policy = parse_scoring_policy([{
        "page": 8,
        "text": "COTAÇÕES",
        "tables": [{"rows": rows}],
    }])

    assert policy is not None
    assert len(policy["items"]) == 18
    assert len([item for item in policy["items"] if item["isMandatory"]]) == 12
    assert policy["optionalPool"]["choose"] == 3
    assert policy["optionalPool"]["from"] == 6
    assert policy["optionalPool"]["pointsEach"] == 14
    assert policy["totalPoints"] == 200


def test_official_scoring_policy_fills_leaf_points_and_group_subtotal() -> None:
    output = {
        "exam_id": "scoring-test",
        "processingStatus": "completed",
        "metadata": {},
        "questions": [
            {"questionId": "q2", "number": "2", "points": 20, "type": "group", "isGroup": True},
            {"questionId": "q2_1", "number": "2.1", "points": None, "parentQuestion": "q2", "type": "open_answer"},
            {"questionId": "q2_2", "number": "2.2", "points": None, "parentQuestion": "q2", "type": "open_answer"},
        ],
    }
    policy = {
        "items": [
            {"groupId": "", "number": "2.1", "points": 14, "isMandatory": True},
            {"groupId": "", "number": "2.2", "points": 12, "isMandatory": False},
        ],
        "optionalPool": {"type": "best_of", "choose": 1, "from": 1, "pointsEach": 12},
    }

    updated, unmatched = apply_scoring_policy(output, policy)

    assert unmatched == []
    assert updated["questions"][0]["points"] == 26
    assert updated["questions"][1]["points"] == 14
    assert updated["questions"][1]["isMandatory"] is True
    assert updated["questions"][2]["points"] == 12
    assert updated["questions"][2]["isMandatory"] is False
