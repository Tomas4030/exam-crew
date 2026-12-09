"""Shared rules for selecting answerable exam questions."""
from __future__ import annotations

from typing import Any


def answerable_questions(questions: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Exclude non-answerable group containers and retain their leaf items.

    Exam outputs keep question nodes in a flat list and store child IDs on the
    group parent. A group parent can carry a subtotal, but it is not itself a
    question to associate with an individual criteria item.
    """
    rows = [question for question in questions or [] if isinstance(question, dict)]
    parent_ids = {
        str(question.get("parentQuestion"))
        for question in rows
        if question.get("parentQuestion")
    }

    return [
        question for question in rows
        if not question.get("isGroup")
        and str(question.get("type") or "").lower() != "group"
        and str(question.get("questionId") or "") not in parent_ids
    ]
