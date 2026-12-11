"""Context sent to the topic classifier and the adaptive review pass (no model call, no files)."""
from __future__ import annotations

from src.topics.classify import (DOUBTS_KEY, apply_topics, consensus, LIMITS, asset_text, build_prompt, criterion_text, merge_review, pop_doubts,
                                 review_targets)

TOPICS = {
    "bg.10.obt.nutricao": {"id": "bg.10.obt.nutricao", "grade": "10", "theme": "Obtenção de Matéria", "topic": "Nutrição", "items": ["fotossíntese"]},
    "bg.10.aet.exp": {"id": "bg.10.aet.exp", "grade": "10", "theme": "AET", "topic": "Competências experimentais", "items": []},
}


def _exam(locked: list[str] | None = None) -> dict:
    return {
        "metadata": {"topicTaxonomy": {"locked": locked or []}},
        "sources": [{"sourceId": "s1", "label": "Texto 1", "text": "Algas e acidificação.", "assetRefs": ["graf1"]}],
        "assets": [{"id": "graf1", "type": "graph", "label": "Gráfico 1", "description": "Taxa fotossintética por pCO2."},
                   {"id": "tab2", "type": "table", "label": "Tabela 2", "description": "Valores de pH ao longo do tempo."}],
        "questions": [
            {"questionId": "q1", "number": "1", "type": "multiple_choice", "statement": "Analise os resultados.",
             "sourceRefs": [{"sourceId": "s1"}], "assetRefs": ["graf1", "tab2"],
             "options": [{"letter": "A", "text": "", "imageRelativePath": "a.png", "imageAlt": "Curva crescente"},
                         {"letter": "B", "text": "Diminui."}]},
            {"questionId": "q2", "number": "2", "type": "open_answer", "statement": "Explique."},
            {"questionId": "q3", "number": "3", "type": "open_answer", "statement": "x" * (LIMITS["first"]["statement"] + 1)},
        ],
    }


CRIT = {"items": [{"questionId": "q1", "status": "matched", "answer": "(A)",
                   "rawText": "Níveis 4 ... 12 pontos Descritores. Tópicos de resposta: • a fotossíntese diminui (8 pontos)"}]}


def test_criterion_starts_at_its_content_and_drops_points() -> None:
    t = criterion_text(CRIT["items"][0]["rawText"], 400)
    assert t.startswith("Tópicos de resposta") and "pontos" not in t and "fotossíntese diminui" in t
    assert criterion_text("Etapa única 10 pontos", 400) == "Etapa única"


def test_first_pass_sends_image_options_own_assets_answer_and_doubts_rule() -> None:
    p = build_prompt(_exam(), TOPICS, CRIT, "Biologia e Geologia")
    assert "A) [imagem] Curva crescente" in p
    assert "Tabela 2: Valores de pH" in p           # own asset, not in its source
    assert p.count("Taxa fotossintética por pCO2") == 0  # the source's own asset is not repeated as a figure line
    assert "Resposta oficial: (A)" in p and "_duvidas" in p
    assert "### q2" in p and "Classificação provisória" not in p


def test_review_targets_doubts_empty_invalid_and_cut_but_never_locked() -> None:
    ans = {"q1": ["bg.10.obt.nutricao"], "q2": [], "q3": ["bg.10.aet.exp"]}
    t = review_targets(_exam(), ans, {"q1"}, TOPICS)
    assert t == {"q1": ["o classificador teve dúvidas"], "q2": ["ficou sem tópico"], "q3": ["enunciado ou opções cortados"]}
    assert "q2" not in review_targets(_exam(locked=["q2"]), ans, set(), TOPICS)
    assert review_targets(_exam(), {"q1": ["inventado"], "q2": ["bg.10.aet.exp"]}, set(), TOPICS)["q1"] == ["resposta em falta ou inválida"]


def test_review_prompt_has_only_flagged_questions_with_provisional_answer() -> None:
    review = {"q2": {"ids": [], "reasons": ["ficou sem tópico"]}}
    p = build_prompt(_exam(), TOPICS, CRIT, "Biologia e Geologia", review=review)
    assert "### q2" in p and "### q1" not in p and "### q3" not in p
    assert 'Classificação provisória: [] — rever porque: ficou sem tópico' in p and "Perguntas a rever" in p


def test_merge_review_never_loses_a_valid_first_answer() -> None:
    first = {"q1": ["bg.10.aet.exp"], "q2": [], "q3": ["bg.10.aet.exp"], "q4": ["bg.10.aet.exp"], "q5": ["inventado"]}
    targets = {q: [] for q in ("q1", "q2", "q3", "q4", "q5")}
    changed = merge_review(first, {"q1": ["bg.10.obt.nutricao"], "q2": "x", "q3": ["inventado"], "q4": [], "q5": [],
                                   DOUBTS_KEY: []}, targets, TOPICS)
    assert changed == ["q1", "q5"]
    # valid replaces; non-list keeps; unknown ids keep; [] never empties a valid first answer; [] replaces an invalid one
    assert first == {"q1": ["bg.10.obt.nutricao"], "q2": [], "q3": ["bg.10.aet.exp"], "q4": ["bg.10.aet.exp"], "q5": []}
    assert merge_review(first, None, {"q1": []}, TOPICS) == [] and first["q1"] == ["bg.10.obt.nutricao"]
    # [] from the review never empties a question already classified in the file, even if the first answer was invalid
    first = {"q6": ["inventado"]}
    assert merge_review(first, {"q6": []}, {"q6": []}, TOPICS, had={"q6"}) == [] and first == {"q6": ["inventado"]}


def test_review_prompt_adds_the_sources_own_figures() -> None:
    p = build_prompt(_exam(), TOPICS, CRIT, "Biologia e Geologia", review={"q1": {"ids": [], "reasons": ["x"]}})
    assert "Gráfico 1: Taxa fotossintética por pCO2." in p


def test_doubts_key_is_removed_even_misspelt() -> None:
    a = {"q1": [], "_dúvidas": ["q1"], "Duvidas": ["q2"], "_duvidas": "x", "_duvida": ["q3"]}
    assert pop_doubts(a) == {"q1", "q2", "q3"} and a == {"q1": []}


def test_criterion_skips_negations_old_spelling_and_keeps_quantities() -> None:
    t = criterion_text("Não são apresentados tópicos de resposta. Nível 3: compara os dois textos. Aspectos seguintes: ritmo", 400)
    assert t.startswith("Aspectos seguintes")
    t = criterion_text("Nível 2: identifica os 2 pontos de interseção e o aumento de 28 pontos percentuais 10 pontos", 400)
    assert "os 2 pontos de interseção" in t and "28 pontos percentuais" in t and not t.endswith("pontos")
    assert criterion_text("4. 8 pontos Na resposta, devem ser referidos", 400) == "4. Na resposta, devem ser referidos"


def test_table_cells_when_the_description_is_generic_and_uncertain_marked() -> None:
    tab = {"description": "Tabela referenciada no enunciado", "rows": [{"a)": "1. hipérbole", "b)": "1. ritmo"}]}
    assert asset_text(tab, 250) == "Tabela referenciada no enunciado: 1. hipérbole / 1. ritmo"
    assert asset_text({"description": "Mapa de Portugal com rios", "hallucination_risk": True}, 250).startswith("(descrição automática")
    assert asset_text({"id": "x"}, 250) == ""


def test_consensus_takes_only_what_both_runs_agree_on() -> None:
    a = {"q1": ["bg.10.obt.nutricao", "bg.10.aet.exp"], "q2": ["bg.10.obt.nutricao"], "q3": [], "q4": [], "q5": ["inventado"],
         "q6": ["bg.10.aet.exp"]}
    b = {"q1": ["bg.10.obt.nutricao", "bg.10.aet.exp", "bg.10.aet.exp"], "q2": ["bg.10.aet.exp"], "q3": [], "q4": [],
         "q5": ["bg.10.aet.exp"]}
    out, unstable = consensus(a, b, TOPICS, had={"q4"})
    assert out == {"q1": ["bg.10.obt.nutricao", "bg.10.aet.exp"], "q3": []}
    # q5 (only unknown ids in one run) and q6 (missing in one run) are not disagreements: left out, to retry
    assert set(unstable) == {"q2", "q4"}
    assert "rever à mão" in unstable["q4"] and unstable["q2"] == "as corridas discordam"
    # same set, different main topic: not agreed
    assert consensus({"q1": ["bg.10.obt.nutricao", "bg.10.aet.exp"]}, {"q1": ["bg.10.aet.exp", "bg.10.obt.nutricao"]}, TOPICS)[0] == {}


def test_unstable_questions_keep_their_topics() -> None:
    ex = _exam()
    old = [{"id": "bg.10.aet.exp", "grade": "10", "theme": "AET", "topic": "Competências experimentais"}]
    ex["questions"][1]["topics"] = list(old)
    out, unstable = consensus({"q2": ["bg.10.obt.nutricao"]}, {"q2": []}, TOPICS, had={"q2"})
    rep = apply_topics(ex, out, TOPICS)
    assert "q2" in unstable and rep["status"]["q2"] == "omitted" and ex["questions"][1]["topics"] == old


def test_classify_two_runs_keeps_unstable_with_topics_and_retries_the_rest() -> None:
    import copy
    from src.topics import classify as C
    old = [{"id": "bg.10.aet.exp", "grade": "10", "theme": "AET", "topic": "Competências experimentais"}]
    exam = _exam()
    exam["metadata"]["topicTaxonomy"] = {"subject": "Biologia e Geologia"}
    exam["questions"][0]["topics"] = list(old)          # q1: classified, runs disagree -> unstable, kept
    # q2: no topics, runs disagree -> stays pending; q3: no topics, one run misses it -> pending
    answers = iter([{"q1": ["bg.10.obt.nutricao"], "q2": ["bg.10.obt.nutricao"], "q3": ["bg.10.aet.exp"]},
                    {"q1": ["bg.10.aet.exp"], "q2": ["bg.10.aet.exp"]}])
    written = {}
    saved = (C._ask, C._load, C.write_exam, C.exam_subject, C.topic_index)
    C._ask = lambda prompt: (next(answers), 0.0)
    C._load = lambda eid: (copy.deepcopy(exam), None)
    C.write_exam = lambda eid, ex: written.setdefault("exam", ex)
    C.exam_subject = lambda ex: ("Biologia e Geologia", False)
    C.topic_index = lambda tax, subj: TOPICS
    try:
        res = C.classify("x", {"subjects": {"Biologia e Geologia": {}}, "source": "", "fetchedAt": ""}, runs=2)
    finally:
        C._ask, C._load, C.write_exam, C.exam_subject, C.topic_index = saved
    ex = written["exam"]; meta = ex["metadata"]["topicTaxonomy"]
    assert ex["questions"][0]["topics"] == old and meta["questions"]["q1"] == "unstable"
    assert "q1" in meta["consensus"]["unstable"] and res["unstable"] == 1
    assert meta["questions"]["q2"] == "omitted" and meta["questions"]["q3"] == "omitted"
    assert not meta["complete"] and set(res["pending"]) == {"q2", "q3"}
    # unstable without topics is never complete
    ex["questions"][0]["topics"] = []
    assert not C.is_complete(ex)
