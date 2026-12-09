"""Deterministic reader for the COTAÇÕES table in the exam PDF's native text.

The model misreads this table's columns now and then (e.g. shifts 40/30 one
column to the left), so its per-item points are checked against what the
table says whenever the table parses cleanly. Two layouts are understood:

* 2017+ grid: item labels ("1.", "6.2."), optionally a group row ("II", "III")
  or interleaved "Grupo I" headers, then "Cotação (em pontos)" and the values,
  ending with the block subtotal — or "N × M pontos" for an optional pool
  (a block introduced by "Destes N itens ...").

A grid block is only trusted when its values add up to its subtotal.
"""
from __future__ import annotations

import re

LABEL = re.compile(r"^(\d+(?:\.\d+)*)\.$")
ROMAN = re.compile(r"^(?:grupo\s+)?([IVX]+)$", re.I)
PART = re.compile(r"^parte\s+([A-D])$", re.I)
MULT = re.compile(r"^(\d+)\s*[x×]\s*(\d+)\s*pontos$", re.I)


def _cotacoes_text(pages: list[str]) -> str:
    # The table sits on the last page(s) that mention COTAÇÕES with a TOTAL.
    hits = [t for t in pages if "COTAÇÕES" in t.upper() and "TOTAL" in t.upper()]
    return hits[-1][hits[-1].upper().find("COTAÇÕES"):] if hits else ""


def _grid_blocks(lines: list[str]) -> list[dict]:
    blocks, start = [], 0
    for i, line in enumerate(lines):
        if not line.lower().startswith("cotação (em pontos)"):
            continue
        head = lines[start:i]
        values, j = [], i + 1
        while j < len(lines):
            v = lines[j]
            if re.fullmatch(r"\d+", v) or MULT.match(v):
                values.append(v)
                j += 1
            else:
                break
        optional = any(l.lower().startswith("destes") for l in head)
        labels, groups, cur, row = [], [], None, []
        for t in head:
            if LABEL.match(t):
                labels.append(LABEL.match(t).group(1))
                groups.append(cur)
            elif ROMAN.match(t) and t.lower().startswith("grupo"):
                cur = ROMAN.match(t).group(1).lower()        # interleaved "Grupo I" header
            elif ROMAN.match(t):
                row.append(ROMAN.match(t).group(1).lower())  # parallel group row
        if row and len(row) == len(labels):
            groups = row
        pts: list[int] | None = None
        mults = [MULT.match(v) for v in values if MULT.match(v)]
        if len(values) == 2 and mults and int(mults[0].group(1)) < len(labels):
            # Optional pool: "4 × 8 pontos" over more labels than counted — each label is worth 8.
            pts = [int(mults[0].group(2))] * len(labels)
        else:
            # "10 × 8 pontos" stands for ten columns of 8, mixed with plain values:
            # per-label points, then unnumbered columns (e.g. oral part), then the subtotal.
            nums = []
            for v in values:
                m = MULT.match(v)
                nums += [int(m.group(2))] * int(m.group(1)) if m else [int(v)]
            if len(nums) >= len(labels) + 1 and sum(nums[:-1]) == nums[-1]:
                pts = nums[:len(labels)]
        if pts is not None:
            blocks.append({"optional": optional, "items": [
                {"group": g, "number": n, "points": p} for g, n, p in zip(groups, labels, pts)]})
        start = j
    return blocks


def parse(pages: list[str]) -> list[dict]:
    """Blocks of {"optional": bool, "items": [{"group", "number", "points"}]}."""
    text = _cotacoes_text(pages)
    lines = [l.strip() for l in text.splitlines() if l.strip()]
    return _grid_blocks(lines)


def parse_positional(doc) -> list[dict]:
    """Fallback for grids whose text order the line parser can't follow (e.g. 2019+
    Matemática: header above the labels, merged cells for alternative items).
    Uses word positions: each label takes the value cell nearest to it horizontally
    in the row right below, so a merged cell is shared by the labels it spans.
    A block is kept only when its distinct cells add up to the row's subtotal;
    labels sharing a cell are alternatives (only one counts), so they go in an
    optional block."""
    blocks = []
    for page in doc:
        if "COTAÇÕES" not in page.get_text().upper():
            continue
        words = page.get_text("words")
        labels = [w for w in words if LABEL.match(w[4])]
        # Only flat tables: with groups/parts the numbers repeat and need the group
        # row, which this reader doesn't follow (it broke Hist/PLNM 2016-2019 grids).
        if len({w[4] for w in labels}) != len(labels) or re.search(r"\b(GRUPO|PARTE)\b", page.get_text().upper()):
            continue
        rows: dict[int, list] = {}
        for w in labels:
            rows.setdefault(round(w[1]), []).append(w)
        for y, row in sorted(rows.items()):
            row.sort(key=lambda w: w[0])
            below = [w for w in words if re.fullmatch(r"\d+", w[4]) and y + 2 < w[1] < y + 40]
            if not below:
                continue
            top = min(w[1] for w in below)
            vals = sorted((w for w in below if abs(w[1] - top) < 3), key=lambda w: w[0])
            right = max(w[2] for w in row)
            cells = [w for w in vals if w[0] < right]
            subtotal = [w for w in vals if w[0] >= right]
            if not cells or len(subtotal) != 1:
                continue
            cx = lambda w: (w[0] + w[2]) / 2
            owner = [min(cells, key=lambda v: abs(cx(v) - cx(l))) for l in row]
            if sum(int(v[4]) for v in cells) != int(subtotal[0][4]) or any(v not in owner for v in cells):
                continue
            solo, shared = [], []
            for l, v in zip(row, owner):
                item = {"group": None, "number": LABEL.match(l[4]).group(1), "points": int(v[4])}
                (shared if owner.count(v) > 1 else solo).append(item)
            blocks += [{"optional": None, "items": solo}] + ([{"optional": True, "items": shared}] if shared else [])
    return blocks


def apply(questions: list[dict], blocks: list[dict]) -> list[str]:
    """Correct the model's points/mandatory flags from the parsed table.
    Matches by (group, number) when the table names the group, else in order
    (the table lists items in exam order, so numbering restarts mean a new part).
    Returns human-readable notes of what changed."""
    def gid(q):
        m = re.search(r"grupo[\s_]*([ivx]+)", str(q.get("group") or ""), re.I)
        return m.group(1).lower() if m else None

    def num(q):
        return str(q.get("number") or "").strip().rstrip(".")

    notes = []
    for block in blocks:
        ptr = 0
        for it in block["items"]:
            q = None
            if it["group"]:
                q = next((x for x in questions if gid(x) == it["group"] and num(x) == it["number"]), None)
            else:
                k = next((k for k in range(ptr, len(questions)) if num(questions[k]) == it["number"]), None)
                if k is not None:
                    q, ptr = questions[k], k + 1
            if q is None:
                continue
            if q.get("points") != it["points"]:
                notes.append(f"{q.get('id')}: {q.get('points')} -> {it['points']} pts")
                q["points"] = it["points"]
            if block["optional"] is None:
                continue  # the table says nothing about optional pools here
            mandatory = not block["optional"]
            if (q.get("mandatory", True) is not False) != mandatory:
                notes.append(f"{q.get('id')}: {'obrigatório' if mandatory else 'opcional'}")
                q["mandatory"] = mandatory
    return notes


if __name__ == "__main__":
    # Self-check on the layouts seen in real exams.
    mat = ["COTAÇÕES", "1.", "3.", "8.2.", "Subtotal", "Cotação (em pontos)", "12", "12", "14", "38",
           "Destes 6 itens, contribuem", "2.", "5.", "Subtotal", "Cotação (em pontos)", "3 × 14 pontos", "42", "TOTAL", "200"]
    b = _grid_blocks(mat)
    assert [i["points"] for i in b[0]["items"]] == [12, 12, 14] and b[1]["optional"] and b[1]["items"][1]["points"] == 14
    plnm = ["Parte A", "Parte C", "Subtotal", "1.1.", "10.", "1.", "2.", "Produção", "Cotação (em pontos)",
            "8", "10", "10", "40", "30", "98"]
    assert [i["points"] for i in _grid_blocks(plnm)[0]["items"]] == [8, 10, 10, 40]
    mixed = ["1.", "2.1.", "1.", "2.", "Orais", "Cotação (em pontos)", "2 × 8 pontos", "8", "40", "40", "104"]
    assert [i["points"] for i in _grid_blocks(mixed)[0]["items"]] == [8, 8, 8, 40]
    hist = ["Grupo", "Subtotal", "II", "III", "2.", "4.", "Cotação (em pontos)", "13", "15", "28",
            "Destes 4 itens", "Grupo I", "Subtotal", "1.", "Grupo III", "3.", "Cotação (em pontos)", "2 x 13 pontos", "26"]
    b = _grid_blocks(hist)
    assert [(i["group"], i["number"], i["points"]) for i in b[0]["items"]] == [("ii", "2", 13), ("iii", "4", 15)]
    assert [(i["group"], i["number"]) for i in b[1]["items"]] == [("i", "1"), ("iii", "3")]
    qs = [{"id": "a", "group": "parte_a", "number": "1.1", "points": 5}, {"id": "b", "group": "parte_c", "number": "1", "points": 40},
          {"id": "c", "group": "parte_c", "number": "2", "points": 30}]
    apply(qs, [{"optional": False, "items": [{"group": None, "number": "1.1", "points": 8}, {"group": None, "number": "1", "points": 10},
                                              {"group": None, "number": "2", "points": 40}]}])
    assert [q["points"] for q in qs] == [8, 10, 40]
    print("cotacoes self-check ok")
