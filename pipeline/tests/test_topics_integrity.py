"""Topic classification must never lose a valid earlier classification (no model call, no files)."""
from __future__ import annotations

from src.topics.classify import apply_topics, is_complete, is_done, resolve_id

TOPICS = {
    "mat.11.trig.razoes": {"id": "mat.11.trig.razoes", "grade": "11", "theme": "Trigonometria", "topic": "Razões", "items": []},
    "mat.12.cplx.numeros": {"id": "mat.12.cplx.numeros", "grade": "12", "theme": "Complexos", "topic": "Números complexos", "items": []},
    "mat.12.calc.derivadas": {"id": "mat.12.calc.derivadas", "grade": "12", "theme": "Cálculo", "topic": "Derivadas", "items": []},
}
OLD = [{"id": "mat.11.trig.razoes", "grade": "11", "theme": "Trigonometria", "topic": "Razões"}]


def _exam(meta: dict | None = None) -> dict:
    qs = [{"questionId": f"q{i}", "topics": [dict(t) for t in OLD]} for i in range(1, 5)]
    return {"questions": qs, "metadata": {"topicTaxonomy": meta} if meta is not None else {}}


def test_omitted_question_keeps_previous_topics() -> None:
    ex = _exam()
    rep = apply_topics(ex, {"q1": ["mat.12.cplx.numeros"]}, TOPICS)
    assert rep["status"]["q2"] == "omitted"
    assert ex["questions"][1]["topics"] == OLD
    assert ex["questions"][0]["topics"][0]["id"] == "mat.12.cplx.numeros"


def test_only_invalid_ids_keep_previous_topics_and_are_logged() -> None:
    ex = _exam()
    rep = apply_topics(ex, {"q1": ["inventado.99"], "q2": "not a list"}, TOPICS)
    assert rep["status"]["q1"] == "invalid" and rep["status"]["q2"] == "invalid"
    assert ex["questions"][0]["topics"] == OLD and ex["questions"][1]["topics"] == OLD
    assert rep["rejected"]["q1"] == ["inventado.99"]


def test_partly_invalid_answer_keeps_valid_ids_and_logs_rest() -> None:
    ex = _exam()
    rep = apply_topics(ex, {"q1": ["xx", "mat.12.calc.derivadas"]}, TOPICS)
    assert rep["status"]["q1"] == "classified"
    assert [t["id"] for t in ex["questions"][0]["topics"]] == ["mat.12.calc.derivadas"]
    assert rep["rejected"]["q1"] == ["xx"]


def test_empty_list_is_an_explicit_no_match() -> None:
    ex = _exam()
    rep = apply_topics(ex, {"q1": []}, TOPICS)
    assert rep["status"]["q1"] == "no_match" and ex["questions"][0]["topics"] == []


def test_duplicates_are_removed_and_capped() -> None:
    ex = _exam()
    ids = ["mat.12.calc.derivadas", "mat.12.calc.derivadas", "mat.11.trig.razoes", "mat.12.cplx.numeros", "mat.11.trig.razoes"]
    apply_topics(ex, {"q1": ids}, TOPICS)
    assert [t["id"] for t in ex["questions"][0]["topics"]] == ["mat.12.calc.derivadas", "mat.11.trig.razoes", "mat.12.cplx.numeros"]


def test_locked_question_is_never_rewritten() -> None:
    ex = _exam({"locked": ["q1"]})
    rep = apply_topics(ex, {"q1": ["mat.12.cplx.numeros"]}, TOPICS)
    assert rep["status"]["q1"] == "locked" and ex["questions"][0]["topics"] == OLD


def test_ambiguous_short_id_is_not_resolved() -> None:
    topics = {"a.12.x.t": {}, "a.12.y.t": {}, "a.12.z.u": {}}
    assert resolve_id("a.12.t", topics) is None
    assert resolve_id("a.12.u", topics) == "a.12.z.u"
    assert resolve_id(7, topics) is None


def test_completeness_requires_a_final_outcome_for_every_question() -> None:
    assert not is_complete(_exam())  # never classified
    assert is_complete(_exam({"fetchedAt": "x"}))  # legacy run: all questions have topics
    states = {"q1": "classified", "q2": "omitted", "q3": "no_match", "q4": "classified"}
    assert not is_complete(_exam({"questions": states}))
    assert is_complete(_exam({"questions": {**states, "q2": "classified"}}))
    assert is_complete(_exam({"questions": states, "locked": ["q2"]}))


def test_stale_detects_new_taxonomy() -> None:
    ex = _exam({"fetchedAt": "old", "classifierVersion": "v0"})
    assert is_done(ex, {"fetchedAt": "new"})
    assert not is_done(ex, {"fetchedAt": "new"}, stale=True)


def test_mass_empty_answer_keeps_topics() -> None:
    ex = _exam()
    rep = apply_topics(ex, {f"q{i}": [] for i in range(1, 5)}, TOPICS)
    assert rep["suspectEmpty"] and all(q["topics"] == OLD for q in ex["questions"])
    assert set(rep["status"].values()) == {"suspect_empty"}


def test_inherited_topic_missing_from_list_is_dropped() -> None:
    ex = _exam()
    ex["questions"][0]["topics"] = [{"id": "gone.10.x", "grade": "10", "theme": "x", "topic": "x"}] + OLD
    apply_topics(ex, {}, TOPICS)
    assert ex["questions"][0]["topics"] == OLD


def test_earlier_curriculum_topics_are_added_after_current_and_marked() -> None:
    from src.topics.classify import build_prompt, legacy_curricula

    tax = {"subjects": {"Matemática B": {"grades": {"11": {"themes": [
        {"title": "Probabilidade", "topics": [{"id": "matematica-b.11.p.laplace", "title": "Laplace", "items": ["regra"]}]}]}}}}}
    from src.topics.classify import topic_index
    idx = topic_index(tax, "Matemática B")
    ids = list(idx)
    assert ids[0] == "matematica-b.11.p.laplace" and not idx[ids[0]].get("curriculum")
    legacy = [i for i in ids if idx[i].get("curriculum") == "programa-2001"]
    assert "matematica-b.p2001.otimizacao.programacao-linear" in legacy
    assert legacy_curricula("Matemática A") == []
    p = build_prompt({"questions": []}, idx, None, "Matemática B")
    assert "[programa anterior]" in p and "Usa-os só quando nenhum tópico atual" in p


def test_classified_legacy_topic_keeps_its_curriculum() -> None:
    topics = {**TOPICS, "x.p2001.a.b": {"id": "x.p2001.a.b", "grade": "11", "theme": "T (programa de 2001)",
                                        "topic": "Programação linear", "items": [], "curriculum": "programa-2001"}}
    ex = _exam()
    apply_topics(ex, {"q1": ["x.p2001.a.b"]}, topics)
    assert ex["questions"][0]["topics"][0]["curriculum"] == "programa-2001"
    apply_topics(ex, {"q2": ["mat.11.trig.razoes"]}, topics)
    assert "curriculum" not in ex["questions"][1]["topics"][0]


def test_stale_detects_changed_earlier_curriculum() -> None:
    from src.topics.classify import CLASSIFIER_VERSION, curricula_hash

    meta = {"subject": "Matemática B", "fetchedAt": "f", "classifierVersion": CLASSIFIER_VERSION, "curriculaHash": "outro"}
    assert not is_done(_exam(meta), {"fetchedAt": "f"}, stale=True)
    assert is_done(_exam({**meta, "curriculaHash": curricula_hash("Matemática B")}), {"fetchedAt": "f"}, stale=True)
    # subjects without an earlier curriculum: an exam classified before the field existed is not stale
    assert is_done(_exam({"subject": "Matemática A", "fetchedAt": "f", "classifierVersion": CLASSIFIER_VERSION}), {"fetchedAt": "f"}, stale=True)
