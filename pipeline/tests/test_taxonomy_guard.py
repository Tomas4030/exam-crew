"""A taxonomy fetch must not silently replace a good taxonomy.json (scripts/fetch_taxonomy.check)."""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from fetch_taxonomy import check, diff  # noqa: E402


def _tax(grades: dict[str, int], subject: str = "Matemática A") -> dict:
    return {"subjects": {subject: {"slug": "m", "grades": {
        g: {"themes": [{"id": f"m.{g}.t", "title": "T", "topics": [
            {"id": f"m.{g}.t.p{i}", "title": f"p{i}", "items": []} for i in range(n)]}]} for g, n in grades.items()}}}}


def test_identical_taxonomy_passes() -> None:
    t = _tax({"10": 5, "11": 5})
    assert check(t, t) == []


def test_lost_grade_is_refused() -> None:
    assert any("ano desapareceu" in p for p in check(_tax({"10": 5}), _tax({"10": 5, "11": 5})))


def test_lost_subject_is_refused() -> None:
    assert any("disciplina desapareceu" in p for p in check(_tax({"10": 5}, "Outra"), _tax({"10": 5})))


def test_large_topic_loss_is_refused_small_is_not() -> None:
    assert check(_tax({"10": 10}), _tax({"10": 9})) == []
    assert check(_tax({"10": 5}), _tax({"10": 10}))


def test_duplicate_ids_are_refused() -> None:
    t = _tax({"10": 2})
    t["subjects"]["Matemática A"]["grades"]["10"]["themes"][0]["topics"][1]["id"] = "m.10.t.p0"
    assert any("id repetido" in p for p in check(t, None))


def test_diff_lists_removed_topics() -> None:
    assert diff(_tax({"10": 2}), _tax({"10": 3}))["removed"] == ["m.10.t.p2"]


def test_renamed_ids_with_same_count_are_refused() -> None:
    new = _tax({"10": 5})
    for tp in new["subjects"]["Matemática A"]["grades"]["10"]["themes"][0]["topics"]:
        tp["id"] += "-novo"
    assert any("ids de tópicos mudaram" in p for p in check(new, _tax({"10": 5})))
