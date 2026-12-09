"""Read official item cotations from native PDF table extraction."""
from __future__ import annotations

import re
from typing import Any


_QUESTION_CELL = re.compile(r"^\s*(\d{1,2}(?:\.\d{1,2})*)\.?\s*$")
_INTEGER_CELL = re.compile(r"^\s*(\d{1,3})\s*$")
_POOL_MULTIPLIER = re.compile(r"(\d+)\s*[x×]\s*(\d+)\s*pontos?", re.IGNORECASE)


def _cell_text(value: Any) -> str:
    return re.sub(r"\s+", " ", str(value or "")).strip()


def _row_points(rows: list[list[Any]], start: int) -> int | None:
    for index, row in enumerate(rows[start + 1:], start=start + 1):
        first_cell = _cell_text(row[0] if row else "").casefold()
        if "cota" in first_cell and "ponto" in first_cell:
            return index
    return None


def _item_cells(row: list[Any]) -> list[tuple[int, str]]:
    items: list[tuple[int, str]] = []
    for column, cell in enumerate(row):
        if column == 0:
            continue
        match = _QUESTION_CELL.fullmatch(_cell_text(cell))
        if match:
            items.append((column, match.group(1)))
    return items


def _integer(value: Any) -> int | None:
    match = _INTEGER_CELL.fullmatch(_cell_text(value))
    return int(match.group(1)) if match else None


def _parse_table(rows: list[list[Any]], source_page: int | None) -> dict[str, Any] | None:
    mandatory_header = next((
        index for index, row in enumerate(rows)
        if row and "obrigatoriamente" in _cell_text(row[0]).casefold()
    ), None)
    if mandatory_header is None:
        return None

    mandatory_points_row = _row_points(rows, mandatory_header)
    if mandatory_points_row is None:
        return None

    mandatory_numbers = _item_cells(rows[mandatory_header])
    mandatory_items: list[dict[str, Any]] = []
    for column, number in mandatory_numbers:
        point = _integer(rows[mandatory_points_row][column] if column < len(rows[mandatory_points_row]) else None)
        if point is None:
            return None
        mandatory_items.append({
            "groupId": "",
            "number": number,
            "points": point,
            "isMandatory": True,
        })
    if not mandatory_items:
        return None

    optional_header = next((
        index for index, row in enumerate(rows)
        if index > mandatory_header and row
        and any(term in _cell_text(row[0]).casefold() for term in ("destes", "restantes"))
        and "contribu" in _cell_text(row[0]).casefold()
    ), None)

    optional_items: list[dict[str, Any]] = []
    optional_pool: dict[str, Any] | None = None
    if optional_header is not None:
        optional_numbers = _item_cells(rows[optional_header])
        optional_points_row = _row_points(rows, optional_header)
        if optional_numbers and optional_points_row is not None:
            points_row = rows[optional_points_row]
            multiplier = next((
                match for cell in points_row
                if (match := _POOL_MULTIPLIER.search(_cell_text(cell)))
            ), None)
            points_each = int(multiplier.group(2)) if multiplier else None
            if points_each is None:
                observed = [
                    _integer(points_row[column])
                    for column, _ in optional_numbers
                    if column < len(points_row)
                ]
                values = [value for value in observed if value is not None]
                if values and len(set(values)) == 1:
                    points_each = values[0]

            choose = int(multiplier.group(1)) if multiplier else None
            description = _cell_text(rows[optional_header][0])
            from_match = re.search(r"destes\s+(\d+)\s+itens?", description, re.IGNORECASE)
            if from_match:
                pool_size = int(from_match.group(1))
            else:
                pool_size = len(optional_numbers)
            if choose is None:
                choose_match = re.search(r"os\s+(\d+)\s+itens?\s+cuj", description, re.IGNORECASE)
                choose = int(choose_match.group(1)) if choose_match else pool_size

            if points_each is not None and choose and pool_size:
                optional_items = [{
                    "groupId": "",
                    "number": number,
                    "points": points_each,
                    "isMandatory": False,
                    "optionalPoolId": "official_optional_pool_1",
                } for _, number in optional_numbers]
                optional_pool = {
                    "id": "official_optional_pool_1",
                    "type": "best_of",
                    "choose": choose,
                    "from": pool_size,
                    "pointsEach": points_each,
                    "itemNumbers": [number for _, number in optional_numbers],
                }

    total_points = None
    for row in rows:
        if row and _cell_text(row[0]).casefold() == "total":
            numeric_cells = [_integer(cell) for cell in row[1:]]
            total_points = next((value for value in reversed(numeric_cells) if value is not None), None)
            break

    policy: dict[str, Any] = {
        "source": "native_cotacoes_table",
        "items": mandatory_items + optional_items,
    }
    if optional_pool:
        policy["optionalPool"] = optional_pool
    if total_points is not None:
        policy["totalPoints"] = total_points
    if source_page is not None:
        policy["sourcePage"] = source_page
    return policy


def parse_scoring_policy(pages: list[dict[str, Any]]) -> dict[str, Any] | None:
    """Extract mandatory and best-of item scoring from a native cotations table."""
    for page in pages or []:
        page_text = str(page.get("text") or "").casefold()
        if "cota" not in page_text:
            continue
        for table in page.get("tables") or []:
            rows = table.get("rows") or []
            policy = _parse_table(rows, page.get("page"))
            if policy:
                return policy
    return None


def apply_scoring_policy(output: dict[str, Any], policy: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:
    """Apply official cotations to uniquely identified answerable questions.

    Group containers receive the sum of their children when every child has an
    official cotation. Unmatched policy rows are returned for the caller to
    surface as a review warning.
    """
    questions = [question for question in output.get("questions") or [] if isinstance(question, dict)]
    parent_ids = {
        str(question.get("parentQuestion"))
        for question in questions
        if question.get("parentQuestion")
    }
    leaves = [
        question for question in questions
        if not question.get("isGroup")
        and str(question.get("type") or "").lower() != "group"
        and str(question.get("questionId") or "") not in parent_ids
    ]
    by_number: dict[str, list[dict[str, Any]]] = {}
    for question in leaves:
        number = str(question.get("number") or question.get("displayNumber") or "").strip().rstrip(".")
        if number:
            by_number.setdefault(number, []).append(question)

    unmatched: list[str] = []
    optional_pool = policy.get("optionalPool") or {}
    for item in policy.get("items") or []:
        number = str(item.get("number") or "").strip().rstrip(".")
        candidates = by_number.get(number, [])
        if len(candidates) != 1:
            unmatched.append(number or "?")
            continue

        question = candidates[0]
        question["points"] = item.get("points")
        question["isMandatory"] = bool(item.get("isMandatory", True))
        discipline_data = question.setdefault("disciplineData", {})
        discipline_data["optional"] = not question["isMandatory"]
        if not question["isMandatory"]:
            discipline_data["scoringGroup"] = optional_pool
        else:
            discipline_data.pop("scoringGroup", None)

    for group in questions:
        if not group.get("isGroup") and str(group.get("type") or "").lower() != "group":
            continue
        children = [q for q in leaves if q.get("parentQuestion") == group.get("questionId")]
        if children and all(q.get("points") is not None for q in children):
            group["points"] = sum(float(q["points"]) for q in children)
            group["isMandatory"] = all(bool(q.get("isMandatory", True)) for q in children)

    output.setdefault("metadata", {})["scoringPolicy"] = policy
    if unmatched:
        output.setdefault("warnings", []).append({
            "type": "scoring_policy_items_unmatched",
            "severity": "high",
            "message": "Não foi possível associar cotação oficial aos itens: " + ", ".join(unmatched),
        })
        output["needsHumanReview"] = True
        if output.get("processingStatus") != "partial_failed":
            output["processingStatus"] = "needs_review"
    return output, unmatched
