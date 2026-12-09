"""Portuguese exam normalizer.

Keep this module subject-specific. Do not put Historia rules here.
"""
from __future__ import annotations

import re
import unicodedata
from pathlib import Path
from typing import Any

from PIL import Image


def normalize_portugues(
    output: dict,
    extraction: dict | None = None,
    output_dir: Path | None = None,
) -> dict:
    """Apply deterministic repairs for Portuguese national exams.

    Args:
        output_dir: absolute path to the exam output directory
            (e.g. ``{base}/data/output/{exam_id}``).  Must be provided so that
            text-source crop files are written to the correct location and are
            included in the ZIP export.
    """
    _split_embedded_grupo_iii(output)
    _unmark_answerable_group_entries(output)
    _repair_grupo_iii_composition(output, extraction)
    _strip_embedded_group_iii_from_other_questions(output)
    _normalize_group_metadata(output)
    _remove_legacy_duplicate_questions(output)
    _collapse_multiple_grupo_iii_questions(output)
    _repair_composition_question(output)
    _strip_inline_options_from_selection_statements(output)
    _repair_multi_blank_structure(output, extraction)
    _repair_missing_choice_options(output, extraction)
    _attach_visual_assets_to_composition(output)
    _normalize_portuguese_title(output)
    _remove_cover_page_sources(output)
    _filter_instruction_questions(output)
    _repair_portuguese_text_sources(output, extraction, output_dir=output_dir)
    _convert_document_images_to_text_sources(output, extraction)
    _deduplicate_portuguese_sources(output)
    _recover_missing_questions_from_scoring(output, extraction)
    _repair_points_from_scoring_text(output, extraction)
    _fix_historical_composition_points(output)
    _repair_composition_points_remainder(output)
    _normalize_grupo_ii_to_official_total(output)
    _reconcile_legacy_grupo_i_b(output, extraction)
    _repair_legacy_portuguese_scoring_policy(output)
    _fix_legacy_mandatory_status(output)
    _repair_multi_select_max_selections(output)
    _normalize_question_ids(output)
    _repair_broken_parents(output)
    _fix_text_source_visual_dependency(output)
    _sort_questions(output)
    _refresh_stats(output)
    _update_status_for_recovered_questions(output)
    return output


def _unmark_answerable_group_entries(output: dict) -> None:
    """Fix questions wrongly flagged isGroup=true (seen in 2011-2014 Grupo III).

    A real group container has children and no points of its own. An entry with
    points, a long statement and zero children is an answerable question — the
    frontend hides isGroup entries, so the student would lose those points.
    """
    questions = output.get("questions") or []
    parent_ids = {q.get("parentQuestion") for q in questions if q.get("parentQuestion")}
    fixed = []
    for q in questions:
        if not q.get("isGroup"):
            continue
        statement = str(q.get("statement") or "")
        if (
            q.get("points")
            and len(statement) > 80
            and q.get("questionId") not in parent_ids
        ):
            q["isGroup"] = False
            if not q.get("type") or q.get("type") == "group":
                q["type"] = "essay"
            fixed.append(f"{q.get('groupId') or '—'} nº{q.get('number')}")
    if fixed:
        output.setdefault("warnings", []).append({
            "type": "portuguese_group_flag_repaired",
            "severity": "info",
            "message": (
                f"{len(fixed)} pergunta(s) estavam marcadas como grupo e foram "
                f"convertidas em perguntas respondíveis: {', '.join(fixed)}."
            ),
        })


def _split_embedded_grupo_iii(output: dict) -> None:
    questions = output.get("questions") or []
    if any(q.get("groupId") == "grupo_iii" for q in questions):
        return

    for q in list(questions):
        text = _question_all_text(q)
        match = re.search(r"\bGRUPO\s+III\b", text, re.IGNORECASE)
        if not match:
            continue

        composition = _extract_grupo_iii_statement(text[match.start():])
        if not composition:
            continue

        for key in _TEXT_KEYS:
            value = q.get(key)
            if isinstance(value, str):
                q[key] = _strip_after_grupo_iii(value)

        q.setdefault("warnings", []).append({
            "type": "portuguese_embedded_group_iii_split",
            "message": "Removed embedded Grupo III text from this question.",
        })

        new_question = {
            "questionId": "grupo_iii_q1",
            "number": "1",
            "type": "open_answer",
            "sourcePage": q.get("sourcePage"),
            "statement": composition,
            "sourceTextRaw": composition,
            "rawText": composition,
            "blanks": None,
            "options": [],
            "maxSelections": None,
            "imageRefs": [],
            "tableRefs": [],
            "assetRefs": [],
            "visualDependency": False,
            "confidence": 0.9,
            "needsHumanReview": False,
            "warnings": [],
            "parentQuestion": None,
            "subQuestions": [],
            "mathHeavy": False,
            "hasGraph": False,
            "hasDiagram": False,
            "hasTable": False,
            "calculatorAllowed": None,
            "points": None,
            "isMandatory": True,
            "region": q.get("region"),
            "groupId": "grupo_iii",
            "group": "Grupo III",
            "displayNumber": "Grupo III, item 1",
            "sourceRefs": [],
            "media": [],
            "statementPlain": composition,
            "statementLatex": composition,
            "statementRaw": composition,
            "statementFormatted": composition,
            "statementPlainFormatted": composition,
            "statementLatexFormatted": composition,
        }
        questions.append(new_question)
        output.setdefault("warnings", []).append({
            "type": "portuguese_group_iii_recovered",
            "message": "Recovered Grupo III composition prompt from embedded text.",
        })
        return


def _strip_embedded_group_iii_from_other_questions(output: dict) -> None:
    repaired = 0
    for q in output.get("questions") or []:
        if q.get("groupId") == "grupo_iii":
            continue
        changed = False
        for key in _TEXT_KEYS:
            value = q.get(key)
            if isinstance(value, str) and re.search(r"\bGRUPO\s+III\b", value, re.IGNORECASE):
                q[key] = _strip_after_grupo_iii(value)
                changed = True
        if changed:
            repaired += 1
            q.setdefault("warnings", []).append({
                "type": "portuguese_embedded_group_iii_removed",
                "message": "Removed Grupo III text embedded in another question.",
            })
    if repaired:
        output.setdefault("warnings", []).append({
            "type": "portuguese_embedded_group_iii_removed",
            "message": f"Removed embedded Grupo III text from {repaired} question(s).",
        })


def _repair_grupo_iii_composition(output: dict, extraction: dict | None) -> None:
    questions = output.get("questions") or []
    extracted = _extract_grupo_iii_from_pages(extraction)

    composition_questions = [q for q in questions if _is_composition_prompt(_question_all_text(q))]
    observation_questions = [q for q in questions if q.get("groupId") == "grupo_iii" and _is_observation_artifact(q)]

    if extracted:
        target = next((q for q in questions if q.get("groupId") == "grupo_iii" and not _is_observation_artifact(q)), None)
        if target is None:
            target = next((q for q in composition_questions if q not in observation_questions), None)
        if target is None:
            target = _new_grupo_iii_question(extracted, source_page=_find_grupo_iii_page(extraction))
            questions.append(target)

        _set_question_text(target, extracted)
        target["questionId"] = "grupo_iii_q1"
        target["number"] = "1"
        target["type"] = "open_answer"
        target["groupId"] = "grupo_iii"
        target["group"] = "Grupo III"
        target["displayNumber"] = "Grupo III, item 1"
        target["options"] = []
        target["blanks"] = None
        target["maxSelections"] = None
        target["sourceRefs"] = []
        target["media"] = []
        target["points"] = target.get("points") or None

        removed = 0
        clean = []
        for q in questions:
            if q is target:
                clean.append(q)
                continue
            if q in observation_questions or _is_composition_prompt(_question_all_text(q)):
                removed += 1
                continue
            clean.append(q)
        output["questions"] = clean
        if removed:
            output.setdefault("warnings", []).append({
                "type": "portuguese_group_iii_duplicates_removed",
                "message": f"Removed {removed} duplicate/observation Grupo III candidate(s).",
            })
        return

    if observation_questions:
        output["questions"] = [q for q in questions if q not in observation_questions]
        output.setdefault("warnings", []).append({
            "type": "portuguese_group_iii_observations_removed",
            "message": f"Removed {len(observation_questions)} Grupo III observation artifact(s).",
        })


def _new_grupo_iii_question(statement: str, source_page: int | None = None) -> dict:
    return {
        "questionId": "grupo_iii_q1",
        "number": "1",
        "type": "open_answer",
        "sourcePage": source_page,
        "statement": statement,
        "sourceTextRaw": statement,
        "rawText": statement,
        "blanks": None,
        "options": [],
        "maxSelections": None,
        "imageRefs": [],
        "tableRefs": [],
        "assetRefs": [],
        "visualDependency": False,
        "confidence": 0.9,
        "needsHumanReview": False,
        "warnings": [],
        "parentQuestion": None,
        "subQuestions": [],
        "mathHeavy": False,
        "hasGraph": False,
        "hasDiagram": False,
        "hasTable": False,
        "calculatorAllowed": None,
        "points": None,
        "isMandatory": True,
        "groupId": "grupo_iii",
        "group": "Grupo III",
        "displayNumber": "Grupo III, item 1",
        "sourceRefs": [],
        "media": [],
        "statementPlain": statement,
        "statementLatex": statement,
        "statementRaw": statement,
        "statementFormatted": statement,
        "statementPlainFormatted": statement,
        "statementLatexFormatted": statement,
    }


def _normalize_group_metadata(output: dict) -> None:
    for q in output.get("questions") or []:
        qid = str(q.get("questionId") or "")
        if qid.startswith("grupo_i_"):
            q["groupId"] = "grupo_i"
            q["group"] = "Grupo I"
        elif qid.startswith("grupo_ii_"):
            q["groupId"] = "grupo_ii"
            q["group"] = "Grupo II"
        elif qid.startswith("grupo_iii_"):
            q["groupId"] = "grupo_iii"
            q["group"] = "Grupo III"
        elif re.match(r"^q[12]_\d+$", qid):
            q["groupId"] = "grupo_ii"
            q["group"] = "Grupo II"

        if q.get("groupId") and q.get("number"):
            roman = {"grupo_i": "I", "grupo_ii": "II", "grupo_iii": "III"}.get(q["groupId"], "")
            if roman:
                q["displayNumber"] = f"Grupo {roman}, item {q['number']}"


def _remove_legacy_duplicate_questions(output: dict) -> None:
    questions = output.get("questions") or []
    policy_numbers = {
        (str(item.get("groupId") or ""), str(item.get("number") or ""))
        for item in (((output.get("metadata") or {}).get("scoringPolicy") or {}).get("items") or [])
        if isinstance(item, dict)
    }
    group_numbers: dict[str, set[str]] = {}
    for item in questions:
        group_numbers.setdefault(str(item.get("groupId") or ""), set()).add(str(item.get("number") or ""))
    clean = []
    seen = set()
    removed = 0
    for q in questions:
        group_id = str(q.get("groupId") or "")
        number = str(q.get("number") or "")
        qid = str(q.get("questionId") or "")
        text = _normalized_text(_question_prompt_text(q))
        if _is_scoring_artifact_text(text):
            removed += 1
            continue
        if _is_observation_artifact(q):
            removed += 1
            continue
        if (
            policy_numbers
            and group_id in {"grupo_i", "grupo_ii"}
            and (group_id, number) not in policy_numbers
            and (q.get("points") is None or q.get("points") == 0)
            and number.isdigit()
            and int(number) >= 10
        ):
            removed += 1
            continue
        if q.get("groupId") == "grupo_ii" and re.search(r"\b(?:responda\s+(?:aos?|de forma)|para\s+responder\s+a\s+cada\s+um\s+dos\s+itens)", text):
            removed += 1
            continue
        if (
            group_id == "grupo_ii"
            and number.isdigit()
            and any(n.startswith(f"{number}.") for n in group_numbers.get(group_id, set()))
        ):
            removed += 1
            continue
        key = (q.get("groupId"), q.get("number"), text[:180])
        if text and key in seen:
            removed += 1
            continue
        seen.add(key)
        clean.append(q)
    if removed:
        output["questions"] = clean
        output.setdefault("warnings", []).append({
            "type": "portuguese_legacy_duplicates_removed",
            "message": f"Removed {removed} duplicate/container question(s).",
        })


def _collapse_multiple_grupo_iii_questions(output: dict) -> None:
    questions = output.get("questions") or []
    grupo_iii = [q for q in questions if q.get("groupId") == "grupo_iii"]
    if len(grupo_iii) <= 1:
        return

    def score(q: dict) -> tuple[int, int]:
        text = _question_prompt_text(q)
        return (
            2 if _is_composition_prompt(text) else 0,
            len(text),
        )

    keeper = max(grupo_iii, key=score)
    removed = 0
    clean = []
    for q in questions:
        if q.get("groupId") == "grupo_iii" and q is not keeper:
            removed += 1
            continue
        clean.append(q)

    keeper["questionId"] = "grupo_iii_q1"
    keeper["number"] = "1"
    keeper["groupId"] = "grupo_iii"
    keeper["group"] = "Grupo III"
    keeper["displayNumber"] = "Grupo III, item 1"
    output["questions"] = clean
    if removed:
        output.setdefault("warnings", []).append({
            "type": "portuguese_multiple_compositions_collapsed",
            "message": f"Kept the best Grupo III composition and removed {removed} duplicate candidate(s).",
        })


def _repair_composition_question(output: dict) -> None:
    for q in output.get("questions") or []:
        text = _question_all_text(q).lower()
        if q.get("groupId") == "grupo_iii" or "texto de opinião" in text or "texto de opiniao" in text:
            q["type"] = "open_answer"
            q["options"] = []
            q["blanks"] = None
            q["maxSelections"] = None
            q.setdefault("disciplineData", {})["answerMode"] = "composition"
            q.setdefault("disciplineData", {})["minWords"] = _extract_min_words(text)


def _strip_inline_options_from_selection_statements(output: dict) -> None:
    repaired = 0
    for q in output.get("questions") or []:
        qtype = q.get("type")
        if qtype not in {"multiple_choice", "multi_select"}:
            continue
        options = q.get("options") or []
        if not options:
            continue
        text = _question_prompt_text(q)
        stripped = _strip_letter_option_lines(text)
        if stripped and stripped != text:
            _set_question_text(q, stripped)
            repaired += 1

        if qtype == "multi_select":
            wanted = _infer_max_selections(stripped, len(q.get("options") or []))
            if wanted:
                q["maxSelections"] = wanted
    if repaired:
        output.setdefault("warnings", []).append({
            "type": "portuguese_inline_options_stripped",
            "message": f"Removed duplicated inline options from {repaired} selection question(s).",
        })


def _attach_visual_assets_to_composition(output: dict) -> None:
    assets = output.get("assets") or []
    visual_assets = [asset for asset in assets if _asset_visual_path(asset)]
    if not visual_assets:
        return

    attached = 0
    for q in output.get("questions") or []:
        if q.get("groupId") != "grupo_iii":
            continue
        text = _normalized_text(_question_prompt_text(q))
        if not re.search(r"\b(cartoon|imagem|figura|ilustra[cç][aã]o|refloresta)", text):
            continue
        asset = _best_visual_asset_for_question(q, visual_assets)
        rel = _asset_visual_path(asset)
        if not rel:
            continue
        url = _asset_visual_url(asset) or f"/api/exams/{output.get('exam_id')}/assets/{rel.removeprefix('assets/')}"
        q.setdefault("assetRefs", [])
        if asset.get("id") not in q["assetRefs"]:
            q["assetRefs"].append(asset.get("id"))
        q["visualDependency"] = True
        q["media"] = [{
            "type": "image",
            "url": url,
            "relativePath": rel,
            "assetId": asset.get("id"),
            "label": asset.get("label") or "Imagem",
        }]
        attached += 1

    if attached:
        output.setdefault("warnings", []).append({
            "type": "portuguese_composition_visual_attached",
            "message": f"Attached visual asset to {attached} Portuguese composition question(s).",
        })


def _repair_missing_choice_options(output: dict, extraction: dict | None = None) -> None:
    repaired = 0
    for q in output.get("questions") or []:
        if q.get("type") not in {"multiple_choice", "multi_select"}:
            continue
        if q.get("options"):
            continue
        text = _question_prompt_text(q)
        options = _extract_letter_options(text)
        if len(options) < 3:
            block = _extract_question_block_from_pages(q.get("number"), extraction, require_options=True)
            options = _extract_letter_options(block)
            if len(options) >= 3:
                _set_question_text(q, block)
        if len(options) >= 3:
            q["options"] = options
            repaired += 1
    if repaired:
        output.setdefault("warnings", []).append({
            "type": "portuguese_choice_options_repaired",
            "message": f"Extracted options for {repaired} choice question(s).",
        })


def _repair_multi_blank_structure(output: dict, extraction: dict | None = None) -> None:
    repaired = 0
    for q in output.get("questions") or []:
        if q.get("type") != "multi_blank_choice":
            continue

        blanks = q.get("blanks") if isinstance(q.get("blanks"), list) else []
        if _valid_multi_blank_blanks(blanks):
            q["blanks"] = _normalize_multi_blank_blanks(blanks)
            q["options"] = []
            q["maxSelections"] = len(q["blanks"])
            continue

        text = _question_prompt_text(q)
        parsed = _parse_multi_blank_options(text)
        if not _valid_multi_blank_blanks(parsed):
            block = _extract_question_block_from_pages(q.get("number"), extraction, require_options=False)
            parsed = _parse_multi_blank_options(block)
            if _valid_multi_blank_blanks(parsed):
                _set_question_text(q, _strip_multi_blank_option_table(block))

        if _valid_multi_blank_blanks(parsed):
            q["blanks"] = _normalize_multi_blank_blanks(parsed)
            q["options"] = []
            q["maxSelections"] = len(q["blanks"])
            if text:
                stripped = _strip_multi_blank_option_table(text)
                if stripped and stripped != text:
                    _set_question_text(q, stripped)
            repaired += 1

    if repaired:
        output.setdefault("warnings", []).append({
            "type": "portuguese_multiblank_repaired",
            "message": f"Rebuilt blanks/options for {repaired} multi_blank_choice question(s).",
        })


def _repair_portuguese_text_sources(
    output: dict,
    extraction: dict | None = None,
    output_dir: Path | None = None,
) -> None:
    """Create page-level text-source crops for Portuguese when source grouping missed them.

    Args:
        output_dir: absolute path to the exam output directory
            (e.g. ``{base}/data/output/{exam_id}``).  When provided the crop
            files are written there so they are included in the ZIP export.
            Falling back to a relative ``data/output/{exam_id}`` is kept for
            backward-compat but will break when the pipeline runs from a
            sub-directory such as ``pipeline/``.
    """
    if not extraction or not output.get("exam_id"):
        return

    pages = {
        int(page.get("page")): page
        for page in (extraction.get("_processed_pages") or extraction.get("pages") or [])
        if isinstance(page, dict) and page.get("page")
    }
    if not pages:
        return

    group_questions = [
        q for q in output.get("questions") or []
        if q.get("groupId") in {"grupo_i", "grupo_ii"} and q.get("sourcePage")
    ]
    if not group_questions:
        return

    questions_needing_refs = [q for q in group_questions if not q.get("sourceRefs")]
    referenced_source_ids = {
        ref.get("sourceId")
        for q in group_questions
        for ref in (q.get("sourceRefs") or [])
        if isinstance(ref, dict) and ref.get("sourceId")
    }
    sources_needing_crops = [
        s for s in (output.get("sources") or [])
        if isinstance(s, dict)
        and (
            s.get("sourceId") in referenced_source_ids
            or s.get("kind") == "text_source"
            or str(s.get("sourceId") or "").startswith(("grupo_i_texto_p", "grupo_ii_texto_p"))
        )
        and not _source_has_usable_crop(s)
    ]
    if not questions_needing_refs and not sources_needing_crops:
        return

    sources = output.setdefault("sources", [])
    existing = {s.get("sourceId") for s in sources if isinstance(s, dict)}

    # Resolve the output directory — prefer the caller-supplied absolute path so
    # the crop files land in the same tree the ZIP exporter will package.
    if output_dir is not None:
        output_base = Path(output_dir).resolve()
    else:
        # Legacy fallback: relative path.  Works only when cwd == project root.
        output_base = Path("data") / "output" / str(output.get("exam_id"))

    sources_dir = output_base / "assets" / "sources"
    sources_dir.mkdir(parents=True, exist_ok=True)

    # Pre-load PDF text blocks for text extraction into sources
    pdf_blocks = _load_pdf_text_blocks(output)

    created = 0
    candidates = _detect_portuguese_text_source_candidates(output, pages, group_questions)
    known_candidate_ids = {candidate["sourceId"] for candidate in candidates}
    for source in sources_needing_crops:
        source_id = str(source.get("sourceId") or "")
        if source_id in known_candidate_ids:
            continue
        try:
            page_num = int(source.get("pageStart") or source.get("pageEnd") or 0)
        except (TypeError, ValueError):
            page_num = 0
        group_id = str(source.get("groupId") or "")
        if page_num in pages and group_id in {"grupo_i", "grupo_ii"}:
            candidates.append({
                "sourceId": source_id,
                "groupId": group_id,
                "page": page_num,
                "topPdf": None,
                "bottomPdf": None,
            })
            known_candidate_ids.add(source_id)
    by_source_id: dict[str, dict] = {}
    for candidate in candidates:
        group_id = candidate["groupId"]
        page_num = candidate["page"]
        source_id = candidate["sourceId"]
        source = next((s for s in sources if s.get("sourceId") == source_id), None)
        if source is None or not _source_has_usable_crop(source):
            crop = _create_portuguese_text_source_crop(
                output, pages.get(page_num), source_id, sources_dir,
                top_pdf=candidate.get("topPdf"),
                bottom_pdf=candidate.get("bottomPdf"),
            )
            # Extract the text content from this page so the frontend can render
            # the source even when the crop image is unavailable.
            page_text = _extract_source_page_text(pages.get(page_num), pdf_blocks.get(page_num, []))
            # A page whose text is dominated by question statements (numbered
            # items, option lists) would render as garbage in the preview —
            # only the image is trustworthy in that case.
            if page_text and len(re.findall(r"(?m)^\s*\d{1,2}\.\s+\S", page_text)) >= 2:
                page_text = ""

            if not crop and not page_text:
                continue
            if source is not None:
                if crop:
                    source.setdefault("crops", {})["full"] = crop
                    source.setdefault("crops", {})["best"] = crop
                if page_text and not source.get("text"):
                    source["text"] = page_text
                if crop:
                    source.setdefault("preferredRender", "image")
                else:
                    source["preferredRender"] = "text"
                by_source_id[source_id] = source
                continue
            roman = {"grupo_i": "I", "grupo_ii": "II"}.get(group_id, "")
            source = {
                "sourceId": source_id,
                "groupId": group_id,
                "label": f"Texto de apoio - Grupo {roman}, pagina {page_num}",
                "kind": "text_source",
                "preferredRender": "image" if crop else "text",
                "pageStart": page_num,
                "pageEnd": page_num,
                "assetRefs": [],
                "children": [],
                "childCrops": {},
                "crops": {"full": crop, "best": crop} if crop else {},
                "text": page_text or "",
            }
            if source_id not in existing:
                sources.append(source)
                existing.add(source_id)
                created += 1
        by_source_id[source_id] = source

    linked = 0
    for q in group_questions:
        candidate = _best_portuguese_source_for_question(q, candidates)
        source = None
        if candidate:
            source = by_source_id.get(candidate["sourceId"])
        if source is None:
            refs = [r for r in (q.get("sourceRefs") or []) if isinstance(r, dict)]
            for ref in refs:
                ref_source = by_source_id.get(ref.get("sourceId"))
                if ref_source:
                    source = ref_source
                    break
        if not source:
            continue
        ref = {"sourceId": source["sourceId"], "childId": None, "mode": "full_group"}
        refs = q.setdefault("sourceRefs", [])
        if not any(r.get("sourceId") == ref["sourceId"] for r in refs if isinstance(r, dict)):
            refs.append(ref)
            linked += 1
        crop = (source.get("crops") or {}).get("best") or (source.get("crops") or {}).get("full")
        if isinstance(crop, dict) and crop.get("url"):
            media = q.setdefault("media", [])
            if not any(m.get("url") == crop["url"] for m in media if isinstance(m, dict)):
                media.append({
                    "type": "source",
                    "url": crop["url"],
                    "relativePath": crop.get("relativePath"),
                    "sourceId": source["sourceId"],
                    "label": source.get("label") or "Texto de apoio",
                })

    if created or linked:
        output.setdefault("warnings", []).append({
            "type": "portuguese_text_sources_repaired",
            "message": f"Created {created} Portuguese text source crop(s) and linked {linked} question(s).",
        })

    _remove_dead_text_sources(output)


def _remove_dead_text_sources(output: dict) -> None:
    """Drop text sources that ended up with neither a crop image nor text.

    These render as an empty box (or worse: a stale media link) in the
    frontend. Also strips sourceRefs/media pointing at the removed sources.
    """
    sources = output.get("sources") or []
    dead_ids = {
        s.get("sourceId")
        for s in sources
        if isinstance(s, dict)
        and s.get("kind") == "text_source"
        and not _source_has_usable_crop(s)
        and not str(s.get("text") or "").strip()
    }
    if not dead_ids:
        return
    output["sources"] = [s for s in sources if s.get("sourceId") not in dead_ids]
    for q in output.get("questions") or []:
        if q.get("sourceRefs"):
            q["sourceRefs"] = [
                r for r in q["sourceRefs"]
                if not (isinstance(r, dict) and r.get("sourceId") in dead_ids)
            ]
        if q.get("media"):
            q["media"] = [
                m for m in q["media"]
                if not (isinstance(m, dict) and m.get("sourceId") in dead_ids)
            ]
    output.setdefault("warnings", []).append({
        "type": "portuguese_dead_sources_removed",
        "severity": "info",
        "message": f"Removed {len(dead_ids)} texto(s) de apoio sem imagem nem texto: {sorted(dead_ids)}.",
    })


_FOOTER_RE = re.compile(
    r'Prova\s+\d{3}|[Pp][áa]gina\s+\d+\s+de\s+\d+|^\s*\d+\s*$',
)


def _extract_source_page_text(page_info: dict | None, blocks: list[dict]) -> str:
    """Return the clean text content of a source page for embedding in the JSON.

    Strategy (falls through in order):
    1. ``blocks`` – fitz block list passed by caller (requires _load_pdf_text_blocks to work)
    2. ``page_info["blocks"]`` – blocks stored inside the extraction page dict
    3. ``page_info["text"]``  – raw page text string from the extraction

    All three paths apply the same header/footer filter.
    """
    if not page_info and not blocks:
        return ""

    # If the fitz blocks were loaded (non-empty), prefer those (richest source)
    effective_blocks = blocks or []
    if not effective_blocks and page_info:
        effective_blocks = page_info.get("blocks") or []

    lines: list[str] = []
    for block in effective_blocks:
        text = str(block.get("text") or "").strip()
        if not text:
            continue
        # Skip page footers / prova identifiers
        if _FOOTER_RE.search(text):
            continue
        lines.append(text)

    if not lines and page_info:
        # Final fallback: split raw page text string
        raw = str(page_info.get("text") or "").strip()
        for line in raw.splitlines():
            line = line.strip()
            if not line:
                continue
            if _FOOTER_RE.search(line):
                continue
            lines.append(line)

    return "\n".join(lines).strip()


# Patterns that identify standalone instruction paragraphs that the LLM
# sometimes classifies as questions.
_INSTRUCTION_PATTERNS = [
    re.compile(r'^\s*leia\s*[,;]?\s*(?:atentamente\s*[,;]?\s*)?(?:o\s+)?(?:texto|poema|excerto|cantiga)', re.I),
    re.compile(r'^\s*apresente\s*[,;]?\s*de\s+forma\s+bem\s+estruturada', re.I),
    re.compile(r'^\s*para\s+responder\s+(?:ao[s]?\s+)?(?:itens|perguntas)', re.I),
    re.compile(r'^\s*observa[cç][oõ]es\s*:?\s*$', re.I),
    re.compile(r'^\s*(?:na?\s+)?(?:folha\s+de\s+resposta|espa[cç]o\s+de\s+resposta)', re.I),
    re.compile(r'^\s*(?:utilizando|usando)\s+(?:o\s+)?espa[cç]o\s+(?:destinado|reservado)', re.I),
]


def _is_instruction_text(text: str) -> bool:
    t = (text or "").strip()
    if len(t) < 10 or len(t) > 300:
        return False
    return any(p.match(t) for p in _INSTRUCTION_PATTERNS)


def _filter_instruction_questions(output: dict) -> None:
    """Remove questions whose statement is a reading instruction, not a real question.

    For example: "Leia, atentamente, o texto a seguir transcrito." or
    "Para responder aos itens seguintes, leia o texto."
    These get extracted by the LLM as question 1 on some older exams.
    """
    questions = output.get("questions") or []
    before = len(questions)
    filtered = [
        q for q in questions
        if not _is_instruction_text(q.get("statement") or q.get("statementPlain") or "")
    ]
    removed = before - len(filtered)
    if removed:
        output["questions"] = filtered
        output.setdefault("warnings", []).append({
            "type": "instruction_questions_removed",
            "message": f"Removed {removed} question(s) whose statement was a reading instruction.",
        })


def _deduplicate_portuguese_sources(output: dict) -> None:
    """Remove History-style documento_N sources superseded by texto_pN sources.

    When source_grouping (which runs for Portuguese due to has_source_grouping=True)
    creates grupo_i_documento_1 and the Portuguese repair creates grupo_i_texto_p2
    for the same page, the documento source becomes stale.  This removes the
    documento sources and any leftover sourceRefs pointing to them from questions
    that already have a texto_pN ref.
    """
    sources = output.get("sources") or []
    questions = output.get("questions") or []

    # Collect all texto_pN source IDs already present
    _texto_pat = re.compile(r'^grupo_(?:i{1,3}|ii)_texto_p\d+$')
    _doc_pat = re.compile(r'^grupo_(?:i{1,3}|ii)_documento_\d+$')

    text_source_ids: set[str] = {
        str(s.get("sourceId") or "")
        for s in sources
        if isinstance(s, dict) and _texto_pat.match(str(s.get("sourceId") or ""))
    }
    if not text_source_ids:
        return

    # For each question: if it has BOTH documento_N AND texto_pN refs, drop the documento refs.
    superseded_doc_ids: set[str] = set()
    for q in questions:
        if not isinstance(q, dict):
            continue
        refs = q.get("sourceRefs")
        if not refs:
            continue
        doc_ids = {
            r.get("sourceId")
            for r in refs
            if isinstance(r, dict) and _doc_pat.match(r.get("sourceId") or "")
        }
        txt_ids = {
            r.get("sourceId")
            for r in refs
            if isinstance(r, dict) and r.get("sourceId") in text_source_ids
        }
        if doc_ids and txt_ids:
            superseded_doc_ids.update(doc_ids)
            q["sourceRefs"] = [
                r for r in refs
                if not (isinstance(r, dict) and r.get("sourceId") in doc_ids)
            ]

    if not superseded_doc_ids:
        return

    # Also remove any media entries that point to superseded documento sources
    for q in questions:
        if not isinstance(q, dict):
            continue
        media = q.get("media")
        if media:
            q["media"] = [
                m for m in media
                if not (isinstance(m, dict) and m.get("sourceId") in superseded_doc_ids)
            ]

    # Remove documento sources that are now unreferenced
    still_referenced = {
        r.get("sourceId")
        for q in questions
        for r in (q.get("sourceRefs") or [])
        if isinstance(r, dict) and r.get("sourceId")
    }
    output["sources"] = [
        s for s in sources
        if not (
            isinstance(s, dict)
            and s.get("sourceId") in superseded_doc_ids
            and s.get("sourceId") not in still_referenced
        )
    ]


_COVER_PAGE_SIGNALS = re.compile(
    r'exame nacional|prova\s+\d{3}|decreto.lei|duração\s+da\s+prova|'
    r'instruções\s+(?:gerais|para)|folha\s+de\s+resposta',
    re.IGNORECASE,
)


def _remove_cover_page_sources(output: dict) -> None:
    """Remove sources that originate from the cover/instructions page (page 1).

    The cover page of Portuguese exams contains the exam header, legal notices,
    and general instructions.  ``apply_source_grouping`` sometimes assigns it to
    ``grupo_i`` or ``grupo_ii`` when it encounters "Grupo I" in the instructions.
    Any source with ``pageStart == 1`` must be removed.
    """
    sources = output.get("sources") or []
    bad_ids: set[str] = set()

    for source in sources:
        if not isinstance(source, dict):
            continue
        if source.get("groupId") not in {"grupo_i", "grupo_ii", "grupo_iii"}:
            continue
        try:
            page_start = int(source.get("pageStart") or 0)
        except (TypeError, ValueError):
            continue
        if page_start == 1:
            bad_ids.add(str(source.get("sourceId") or ""))

    if not bad_ids:
        return

    output["sources"] = [
        s for s in sources
        if not (isinstance(s, dict) and s.get("sourceId") in bad_ids)
    ]
    # Remove references to dropped sources from questions
    for q in output.get("questions") or []:
        if not isinstance(q, dict):
            continue
        if q.get("sourceRefs"):
            q["sourceRefs"] = [
                r for r in q["sourceRefs"]
                if isinstance(r, dict) and r.get("sourceId") not in bad_ids
            ]
        if q.get("media"):
            q["media"] = [
                m for m in q["media"]
                if isinstance(m, dict) and m.get("sourceId") not in bad_ids
            ]


def _normalize_portuguese_title(output: dict) -> None:
    """Force the Portuguese exam title to contain the correct year.

    The LLM sometimes extracts the cover page mention of a baseline year (e.g.
    "modelo de 2012") and uses it for the title even when the actual exam year
    (detected from the URL or filename) is different.
    """
    metadata = output.get("metadata") or {}
    year = str(metadata.get("year") or "").strip()
    if not year:
        return
    title = str(metadata.get("title") or "").strip()
    # If the year already appears in the title, we're good
    if year in title:
        return
    # Build a canonical title; preserve any phase info
    phase = str(metadata.get("phase") or "").strip()
    canonical = f"Exame Nacional de Português - {year}"
    if phase:
        canonical = f"{canonical} ({phase})"
    metadata["title"] = canonical


def _convert_document_images_to_text_sources(output: dict, extraction: dict | None) -> None:
    """Convert grupo_i/grupo_ii sources with kind 'image' that are actually text

    excerpts (description starts with 'Leia o texto', 'Leia o seguinte', etc.)
    into text_source kind so the frontend renders them as text, not an image box.
    """
    _TEXT_DESC_RE = re.compile(
        r'leia\s+(?:o\s+)?(?:texto|seguinte|excerto|poema|cantiga)|'
        r'texto\s+seguinte|glossário|notas\s+ao\s+texto',
        re.IGNORECASE,
    )
    sources = output.get("sources") or []
    pages: dict[int, dict] = {}
    if extraction:
        for p in (extraction.get("_processed_pages") or extraction.get("pages") or []):
            if isinstance(p, dict):
                try:
                    pages[int(p.get("page") or 0)] = p
                except (TypeError, ValueError):
                    pass

    pdf_blocks = _load_pdf_text_blocks(output)

    for source in sources:
        if not isinstance(source, dict):
            continue
        if source.get("groupId") not in {"grupo_i", "grupo_ii"}:
            continue
        if source.get("kind") == "text_source":
            continue  # already correct

        desc = str(source.get("description") or source.get("label") or "").strip()
        if not _TEXT_DESC_RE.search(desc):
            continue

        # Convert to text_source; frontend should render the crop image when available
        source["kind"] = "text_source"
        source["preferredRender"] = "image"
        source["label"] = source.get("label") or "Texto de apoio"

        # Populate text if missing
        if not source.get("text"):
            page_num = source.get("pageStart") or source.get("pageEnd")
            if page_num:
                try:
                    page_num = int(page_num)
                except (TypeError, ValueError):
                    page_num = None
            if page_num:
                page_text = _extract_source_page_text(
                    pages.get(page_num),
                    pdf_blocks.get(page_num, []),
                )
                if page_text:
                    source["text"] = page_text


def _fix_historical_composition_points(output: dict) -> None:
    """For Portuguese exams 2008-2014, Grupo III (composition) is always 50 pts.

    The scoring tables in these older editions use a different layout and the
    parser sometimes extracts 58, 66 or 40 instead of the correct 50.  This
    function enforces the known-correct value before `_repair_composition_points_remainder`
    tries to re-distribute the difference.
    """
    metadata = output.get("metadata") or {}
    try:
        year = int(metadata.get("year") or 0)
    except (TypeError, ValueError):
        year = 0
    if not (2008 <= year <= 2014):
        return

    questions = output.get("questions") or []
    composition = next((q for q in questions if q.get("groupId") == "grupo_iii"), None)
    if not composition:
        return

    current_pts = composition.get("points")
    try:
        current_pts_i = int(current_pts)
    except (TypeError, ValueError):
        current_pts_i = 0

    if current_pts_i == 50:
        return  # already correct

    composition["points"] = 50

    # Keep scoringPolicy in sync
    policy = (output.get("metadata") or {}).get("scoringPolicy") or {}
    for item in policy.get("items") or []:
        if isinstance(item, dict) and item.get("groupId") == "grupo_iii":
            item["points"] = 50


def _normalize_question_ids(output: dict) -> None:
    """Ensure all question IDs use the full ``{groupId}_q{number}`` namespace.

    The LLM occasionally generates short IDs like ``q1_1``, ``q2_1`` or
    ``q1_1_p9`` (page-suffixed).  This function rewrites them to the canonical
    form and updates any cross-references (parentQuestion, sourceRefs, etc.)
    so the question graph remains consistent.
    """
    questions = output.get("questions") or []
    if not questions:
        return

    # Map old ID → new ID for each question that needs renaming
    renames: dict[str, str] = {}

    for q in questions:
        if not isinstance(q, dict):
            continue
        old_id = str(q.get("questionId") or "")
        gid = str(q.get("groupId") or "")
        number = str(q.get("number") or "").strip()
        if not gid or not number:
            continue

        # Preserve _recovered suffix so _update_status_for_recovered_questions can detect it
        recovered_suffix = "_recovered" if old_id.endswith("_recovered") else ""

        # Already correctly namespaced?
        expected_prefix = f"{gid}_q"
        if old_id.startswith(expected_prefix) and not re.search(r'_p\d+$', old_id):
            continue

        # Build canonical ID
        num_slug = number.replace(".", "_").lower()
        new_id = f"{gid}_q{num_slug}{recovered_suffix}"
        # Handle special "B" section of grupo_i
        if gid == "grupo_i" and number.upper() == "B":
            new_id = f"grupo_i_b{recovered_suffix}"
        if old_id != new_id:
            renames[old_id] = new_id
            q["questionId"] = new_id

    if not renames:
        return

    # Update cross-references
    for q in questions:
        if not isinstance(q, dict):
            continue
        parent = q.get("parentQuestion")
        if parent and parent in renames:
            q["parentQuestion"] = renames[parent]


def _repair_broken_parents(output: dict) -> None:
    """Fix or null-out parentQuestion references to non-existent questions.

    After ID normalisation, some parentQuestion references may still point to
    IDs that do not exist (e.g. old LLM-generated short IDs that were not
    renamed).  Broken parents confuse the frontend's question-tree builder.

    Strategy:
    - If the parent ID is not found but there IS a question with the same
      number prefix (e.g. parent "grupo_ii_q1" and we have "grupo_ii_q1_1"),
      keep the reference (the parent may simply be a container we haven't
      created yet, which is fine).
    - Otherwise, null the reference out.
    """
    questions = output.get("questions") or []
    existing_ids = {str(q.get("questionId") or "") for q in questions if isinstance(q, dict)}

    for q in questions:
        if not isinstance(q, dict):
            continue
        parent = q.get("parentQuestion")
        if not parent:
            continue
        if parent in existing_ids:
            continue  # intact
        # Check if some question starts with parent (container scenario)
        if any(eid.startswith(parent + "_") for eid in existing_ids):
            continue  # parent is a not-yet-created container — leave as-is
        # Broken reference — null out
        q["parentQuestion"] = None


def _pt_era_group_totals(year: int) -> dict | None:
    """Return the official mandatory group totals for the Português 639 exam era.

    Confirmed against the official cotações pages (examesnacionais.com.pt):
      - 2008-2017: Grupo I=100, Grupo II=50, Grupo III=50  (total 200)
      - 2018-2019: Grupo I=104, Grupo II=56, Grupo III=40  (total 200)
      - 2020+: optional-pool format (raw 226) — not a fixed mandatory split,
               so returns None (handled by the generic policy rebuild instead).
    """
    if 2008 <= year <= 2017:
        return {"grupo_i": 100, "grupo_ii": 50, "grupo_iii": 50}
    if 2018 <= year <= 2019:
        return {"grupo_i": 104, "grupo_ii": 56, "grupo_iii": 40}
    return None


def _leaf_questions(output: dict) -> list[dict]:
    """Return questions that carry points (skip container questions whose id is a
    parentQuestion of another question — their children hold the points)."""
    questions = output.get("questions") or []
    parent_refs = {
        str(q.get("parentQuestion") or "")
        for q in questions
        if isinstance(q, dict) and q.get("parentQuestion")
    }
    ids = {str(q.get("questionId") or "") for q in questions if isinstance(q, dict)}
    containers = parent_refs & ids
    return [
        q for q in questions
        if isinstance(q, dict) and str(q.get("questionId") or "") not in containers
    ]


def _normalize_grupo_ii_to_official_total(output: dict) -> None:
    """Rescale Grupo II question points to the official group total when the vision
    model mis-read the per-item cotações (a chronic problem in 2008-2010 editions).

    Only Grupo II is rescaled here:
      - Grupo I deficits are a *missing* item B (handled by _reconcile_legacy_grupo_i_b)
      - Grupo III is fixed to its known value separately.

    Points are rescaled proportionally (largest-remainder rounding) so the relative
    weighting the model captured is preserved while the group sums exactly to the
    official total.  Every item keeps at least 1 point.
    """
    metadata = output.get("metadata") or {}
    try:
        year = int(metadata.get("year") or 0)
    except (TypeError, ValueError):
        year = 0
    totals = _pt_era_group_totals(year)
    if not totals:
        return
    official = totals.get("grupo_ii")
    if not official:
        return

    gii = [q for q in _leaf_questions(output) if q.get("groupId") == "grupo_ii"]
    if not gii:
        return
    current = sum(int(q.get("points") or 0) for q in gii)
    if current == official or current <= 0:
        return
    # Only correct plausible mis-reads, not garbage extractions.
    # Upper bound is generous (5x) because the 2008-2015 dot-leader font artifact
    # inflates single-digit cotações 5-fold ("5 pontos" decoded as "25 pontos").
    if not (official * 0.4 <= current <= official * 5):
        return
    n = len(gii)
    if official < n:
        return  # cannot give every item at least 1 point

    weights = [max(0, int(q.get("points") or 0)) for q in gii]
    wsum = sum(weights) or n
    remaining = official - n  # after reserving 1 pt per item
    raw = [remaining * w / wsum for w in weights]
    floor = [int(x) for x in raw]
    rem = remaining - sum(floor)
    order = sorted(range(n), key=lambda i: raw[i] - floor[i], reverse=True)
    for k in range(rem):
        floor[order[k % n]] += 1
    for q, extra in zip(gii, floor):
        q["points"] = 1 + extra

    output.setdefault("warnings", []).append({
        "type": "grupo_ii_points_rescaled",
        "message": (
            f"Grupo II points rescaled from {current} to official total {official} "
            f"across {n} item(s) — per-item cotações were mis-read."
        ),
        "severity": "medium",
    })
    output["needsHumanReview"] = True


def _repair_legacy_portuguese_scoring_policy(output: dict) -> None:
    """Rebuild scoringPolicy from the question points whenever the parsed policy is
    incomplete or inconsistent — for ANY exam year.

    The PDF cotações tables are parsed unreliably across editions (old two-column
    layouts, grid layouts, optional-pool tables), often capturing only a handful of
    items.  The questions themselves, however, end up with correct points after the
    earlier normalisation passes.  This rebuilds the authoritative policy from the
    questions, preserving each item's mandatory/optional flag so optional-pool
    exams (2020+) keep their semantics.
    """
    metadata = output.get("metadata") or {}
    leaves = _leaf_questions(output)
    if not leaves:
        return

    new_items: list[dict] = []
    for q in leaves:
        group_id = str(q.get("groupId") or "").strip()
        number = str(q.get("number") or "").strip()
        try:
            pts = int(q.get("points") or 0)
        except (TypeError, ValueError):
            pts = 0
        if not group_id or not number or pts <= 0:
            continue
        is_mandatory = bool(q.get("isMandatory", True))
        item = {
            "groupId": group_id,
            "number": number,
            "points": pts,
            "isMandatory": is_mandatory,
        }
        if not is_mandatory:
            opid = q.get("optionalPoolId") or (q.get("disciplineData") or {}).get("optionalPoolId")
            item["optionalPoolId"] = opid or "portuguese_optional_pool_1"
        new_items.append(item)

    if not new_items:
        return

    q_total = sum(item["points"] for item in new_items)

    policy = metadata.get("scoringPolicy") or {}
    existing_items = policy.get("items") or []
    try:
        raw_subtotal = int(policy.get("rawSubtotal") or 0)
    except (TypeError, ValueError):
        raw_subtotal = 0

    # Existing policy already complete and consistent with the questions → keep it.
    if existing_items and len(existing_items) >= len(new_items) and raw_subtotal == q_total:
        return

    # Guard against rebuilding from a clearly-broken question set.
    if not (180 <= q_total <= 260):
        return

    mandatory_total = sum(i["points"] for i in new_items if i.get("isMandatory", True))
    optional_items = [i for i in new_items if not i.get("isMandatory", True)]
    optional_total = sum(i["points"] for i in optional_items)

    metadata["scoringPolicy"] = {
        "source": "rebuilt_from_questions",
        "totalPoints": policy.get("totalPoints") or 200,
        "rawSubtotal": q_total,
        "mandatorySubtotal": mandatory_total,
        "optionalPoolSubtotal": optional_total,
        "optionalPool": policy.get("optionalPool"),
        "items": new_items,
    }

    output.setdefault("warnings", []).append({
        "type": "SCORING_POLICY_REBUILT",
        "message": (
            f"scoringPolicy incompleta ({len(existing_items)} itens, "
            f"rawSubtotal={raw_subtotal}); reconstruída a partir das perguntas "
            f"({len(new_items)} itens, total={q_total})."
        ),
        "severity": "medium",
    })


def _fix_legacy_mandatory_status(output: dict) -> None:
    """Before 2020, Portuguese exams had no optional-question system.

    The modern scoringPolicy parser sometimes marks questions isMandatory=False
    for pre-2020 exams when it misinterprets "Grupo de escolha" text.  Force
    all questions to isMandatory=True and clear optionalPoolId for these years.
    """
    metadata = output.get("metadata") or {}
    try:
        year = int(metadata.get("year") or 0)
    except (TypeError, ValueError):
        year = 0
    if not year or year >= 2020:
        return  # modern optional system — leave as-is

    for q in output.get("questions") or []:
        if not isinstance(q, dict):
            continue
        q["isMandatory"] = True
        q.pop("optionalPoolId", None)
        if isinstance(q.get("disciplineData"), dict):
            q["disciplineData"].pop("optionalPoolId", None)

    # Also clear optional pool fields from scoringPolicy
    policy = metadata.get("scoringPolicy") or {}
    if isinstance(policy, dict):
        policy.pop("optionalPool", None)
        policy.pop("optionalPoolSubtotal", None)
        if policy.get("items"):
            for item in policy["items"]:
                if isinstance(item, dict):
                    item["isMandatory"] = True
                    item.pop("optionalPoolId", None)


def _update_status_for_recovered_questions(output: dict) -> None:
    """Lower processingStatus when recovered questions are present.

    A recovered question is one that the LLM missed and we rebuilt from the PDF
    text layer.  Their quality is lower, so the exam should not be a clean
    `completed`.

    The Portuguese audit gate is the single authority for the ``needs_review``
    decision (it blocks on real scoring/structure errors).  Here we only
    DOWNGRADE a would-be `completed` to `completed_with_warnings` and set the
    human-review flag — we never force `needs_review`, otherwise we would block
    exams whose scoring is provably correct (total == 200) just because a
    recovered question lacks page metadata.
    """
    questions = output.get("questions") or []
    recovered = [
        q for q in questions
        if isinstance(q, dict) and "_recovered" in str(q.get("questionId") or "")
    ]
    if not recovered:
        return

    current_status = output.get("processingStatus") or "completed"
    recovered_without_page = [q for q in recovered if not q.get("sourcePage")]

    if recovered_without_page:
        if current_status == "completed":
            output["processingStatus"] = "completed_with_warnings"
        output["needsHumanReview"] = True
        output.setdefault("warnings", []).append({
            "type": "recovered_questions_without_source_page",
            "message": (
                f"{len(recovered_without_page)} recovered question(s) lack sourcePage. "
                "Manual review recommended."
            ),
        })
    elif recovered:
        # Has sourcePage: only bump completed → completed_with_warnings
        if current_status == "completed":
            output["processingStatus"] = "completed_with_warnings"
        output.setdefault("warnings", []).append({
            "type": "recovered_questions_present",
            "message": f"{len(recovered)} question(s) were recovered from PDF text (LLM missed them).",
        })


def _repair_multi_select_max_selections(output: dict) -> None:
    """Ensure every multi_select question has a valid maxSelections value.

    The LLM sometimes produces ``type: "multi_select"`` without ``maxSelections``
    (or with ``maxSelections: null``).  This function attempts to infer the count
    from the question statement.  If inference fails the question is left as-is so
    the audit check ``PORTUGUESE_MULTI_SELECT_INVALID_MAX`` can block the exam for
    human review.
    """
    repaired = 0
    for q in output.get("questions") or []:
        if not isinstance(q, dict) or q.get("type") != "multi_select":
            continue
        if q.get("maxSelections"):
            continue  # already set
        statement = str(q.get("statement") or "")
        options_count = len(q.get("options") or [])
        inferred = _infer_max_selections(statement, options_count)
        if inferred:
            q["maxSelections"] = inferred
            repaired += 1
    if repaired:
        output.setdefault("warnings", []).append({
            "type": "multi_select_max_inferred",
            "message": f"Inferred maxSelections for {repaired} multi_select question(s) from statement text.",
            "severity": "low",
        })


def _fix_text_source_visual_dependency(output: dict) -> None:
    """Correct visualDependency for questions that reference a text source.

    Questions in Grupo I/II typically depend on literary text, not an image.
    If the question has sourceRefs but no assetRefs/imageRefs, the visual
    dependency flag should be False.
    """
    for q in output.get("questions") or []:
        if (
            q.get("sourceRefs")
            and not q.get("assetRefs")
            and not q.get("imageRefs")
            and q.get("groupId") in {"grupo_i", "grupo_ii"}
        ):
            q["visualDependency"] = False
            q.setdefault("textDependency", True)


def _detect_portuguese_text_source_candidates(output: dict, pages: dict[int, dict], questions: list[dict]) -> list[dict[str, Any]]:
    pdf_blocks = _load_pdf_text_blocks(output)
    first_q_by_page = _first_question_y_by_page(questions)
    candidates: list[dict[str, Any]] = []

    # Build the set of pages that contain at least one question — source pages won't be in this set.
    pages_with_questions: set[int] = set()
    for q in questions:
        try:
            pages_with_questions.add(int(q["sourcePage"]))
        except (KeyError, TypeError, ValueError):
            pass

    for page_num, page_info in sorted(pages.items()):
        # Page 1 is always the cover page in Portuguese national exams.
        # It frequently mentions "Grupo II" in the instructions ("respostas aos itens do Grupo II"),
        # which would otherwise be mis-detected as a text source — causing the cover image to appear
        # as the "source" image for Grupo II questions.
        if page_num == 1:
            continue

        if _page_is_mostly_scoring(page_info):
            continue

        blocks = _page_blocks(page_info, pdf_blocks.get(page_num, []))
        text = _normalized_text(" ".join(block.get("text", "") for block in blocks))
        if not text:
            continue

        group_id = _infer_portuguese_source_group(page_info, blocks, questions, page_num)
        if group_id not in {"grupo_i", "grupo_ii"}:
            continue

        first_q_y = first_q_by_page.get(page_num)
        after_question_source_y = _find_after_question_source_y(blocks, first_q_y)
        if after_question_source_y is not None:
            top_pdf = max(0.0, after_question_source_y - 8.0)
            bottom_pdf = _after_question_source_bottom_y(blocks, after_question_source_y) or _page_footer_y(blocks)
        elif _looks_like_text_source_page(text):
            top_pdf = 28.0
            bottom_pdf = (first_q_y - 10.0) if first_q_y else _page_footer_y(blocks)
        elif page_num not in pages_with_questions and not _has_question_items(text) and len(text) > 150:
            # Fallback: page is in a group range, has no detected question items, and has
            # substantial text. Many source pages don't include "Leia atentamente…" keywords
            # but are still clearly text/poem pages that precede the questions.
            top_pdf = 28.0
            bottom_pdf = (first_q_y - 10.0) if first_q_y else _page_footer_y(blocks)
        else:
            continue

        if bottom_pdf <= top_pdf + 40:
            continue
        candidates.append({
            "sourceId": f"{group_id}_texto_p{page_num}",
            "groupId": group_id,
            "page": page_num,
            "topPdf": top_pdf,
            "bottomPdf": bottom_pdf,
        })

    return candidates


def _best_portuguese_source_for_question(q: dict, candidates: list[dict[str, Any]]) -> dict[str, Any] | None:
    group_id = str(q.get("groupId") or "")
    try:
        q_page = int(q.get("sourcePage"))
    except (TypeError, ValueError):
        return None
    q_y = _question_region_top(q)
    eligible = []
    for candidate in candidates:
        if candidate.get("groupId") != group_id:
            continue
        page = int(candidate.get("page") or 0)
        if page > q_page:
            continue
        if page == q_page and q_y is not None and q_y < float(candidate.get("topPdf") or 0) - 12:
            continue
        eligible.append(candidate)
    if not eligible:
        return None
    return max(eligible, key=lambda item: int(item.get("page") or 0))


def _source_has_usable_crop(source: dict) -> bool:
    crops = source.get("crops") if isinstance(source.get("crops"), dict) else {}
    for key in ("best", "full"):
        crop = crops.get(key)
        if isinstance(crop, dict) and (crop.get("url") or crop.get("relativePath")):
            return True
    return False


def _create_portuguese_text_source_crop(
    output: dict,
    page_info: dict | None,
    source_id: str,
    sources_dir: Path,
    top_pdf: float | None = None,
    bottom_pdf: float | None = None,
) -> dict | None:
    page_image_path = (page_info or {}).get("page_image_path")
    if not page_image_path or not Path(page_image_path).exists():
        return None
    try:
        img = Image.open(page_image_path)
    except Exception:
        return None

    crop_box = _portuguese_text_crop_box(img.size, page_info or {}, top_pdf=top_pdf, bottom_pdf=bottom_pdf)
    cropped = img.crop(crop_box) if crop_box is not None else None
    if cropped is None or cropped.width < 120 or cropped.height < 120:
        # Fallback: ship the whole page (minus margins) — but only when the page
        # is genuinely a support-text page. A page dominated by question
        # statements would show the questions themselves as "texto de apoio".
        page_text = str((page_info or {}).get("text") or "")
        question_markers = re.findall(r"(?m)^\s*\d{1,2}\.\s+\S", page_text)
        if len(question_markers) >= 2:
            return None
        w, h = img.size
        cropped = img.crop((int(w * 0.03), int(h * 0.03), int(w * 0.97), int(h * 0.97)))
        if cropped.width < 120 or cropped.height < 120:
            return None

    filename = f"{source_id}_full.png"
    path = sources_dir / filename
    cropped.save(path)
    rel = f"assets/sources/{filename}"
    return {
        "status": "success",
        "method": "portuguese_page_text_source",
        "relativePath": rel,
        "url": f"/api/exams/{output.get('exam_id')}/assets/sources/{filename}",
        "width": cropped.width,
        "height": cropped.height,
    }


def _portuguese_text_crop_box(
    size: tuple[int, int],
    page_info: dict,
    top_pdf: float | None = None,
    bottom_pdf: float | None = None,
) -> tuple[int, int, int, int] | None:
    w, h = size
    top = int(top_pdf * (200 / 72)) if top_pdf is not None else int(h * 0.04)
    bottom = int(bottom_pdf * (200 / 72)) if bottom_pdf is not None else int(h * 0.92)
    # Keep the page content. If the first question marker is detected far below the
    # source text, trim before it; otherwise keep the whole page to avoid losing poems.
    for block in page_info.get("blocks") or []:
        text = str(block.get("text") or "").strip()
        if not re.match(r"^(?:[1-7]|Grupo\s+[IVX]+)[.\s]", text, re.IGNORECASE):
            continue
        bbox = block.get("bbox") or []
        if len(bbox) != 4:
            continue
        try:
            y_px = float(bbox[1]) * (200 / 72)
        except (TypeError, ValueError):
            continue
        if h * 0.28 < y_px < h * 0.9:
            bottom = max(int(h * 0.25), int(y_px - h * 0.015))
            break
    left = int(w * 0.03)
    right = int(w * 0.97)
    top = max(0, min(h, top))
    bottom = max(0, min(h, bottom))
    if right <= left or bottom <= top:
        return None
    return (left, top, right, bottom)


def _page_is_mostly_scoring(page_info: dict | None) -> bool:
    text = _normalized_text(str((page_info or {}).get("text") or ""))
    return "cotacoes" in text or "cotacao" in text or "cotações" in text or "cotação" in text


def _load_pdf_text_blocks(output: dict) -> dict[int, list[dict[str, Any]]]:
    exam_id = str(output.get("exam_id") or "")
    candidates = []
    raw_pdf = output.get("_pdf_path")
    if raw_pdf:
        candidates.append(Path(str(raw_pdf)))
    if exam_id:
        candidates.append(Path("data") / "uploads" / f"{exam_id}.pdf")

    pdf_path = next((path for path in candidates if path.exists()), None)
    if not pdf_path:
        return {}
    try:
        import fitz
        doc = fitz.open(pdf_path)
        out: dict[int, list[dict[str, Any]]] = {}
        for idx in range(doc.page_count):
            blocks = []
            for block in doc[idx].get_text("blocks"):
                x0, y0, x1, y1, text, *_ = block
                clean = " ".join(str(text or "").split())
                if clean:
                    blocks.append({"bbox": [x0, y0, x1, y1], "text": clean})
            out[idx + 1] = blocks
        doc.close()
        return out
    except Exception:
        return {}


def _page_blocks(page_info: dict, fallback: list[dict[str, Any]]) -> list[dict[str, Any]]:
    blocks = page_info.get("blocks") or []
    clean = []
    for block in blocks:
        if not isinstance(block, dict):
            continue
        text = " ".join(str(block.get("text") or "").split())
        bbox = block.get("bbox") or []
        if text and len(bbox) == 4:
            clean.append({"text": text, "bbox": bbox})
    return clean or fallback


def _first_question_y_by_page(questions: list[dict]) -> dict[int, float]:
    out: dict[int, float] = {}
    for q in questions:
        try:
            page = int(q.get("sourcePage"))
        except (TypeError, ValueError):
            continue
        y = _question_region_top(q)
        if y is None:
            continue
        out[page] = min(out.get(page, y), y)
    return out


def _question_region_top(q: dict) -> float | None:
    bbox = ((q.get("region") or {}).get("bbox") or [])
    if len(bbox) != 4:
        return None
    try:
        return float(bbox[1])
    except (TypeError, ValueError):
        return None


def _infer_portuguese_source_group(page_info: dict, blocks: list[dict[str, Any]], questions: list[dict], page_num: int) -> str:
    # First pass: look for standalone section-header blocks (short blocks whose entire
    # content is the group label, possibly with a sub-label like "(10 pontos)").
    # This avoids matching "Grupo II" that appears in the middle of a long instruction
    # sentence on the cover page or elsewhere.
    for block in blocks:
        bt = _normalized_text(block.get("text", ""))
        # A header block contains *only* "Grupo II" (optionally followed by "(…)" or "—…")
        if re.match(r'^grupo\s+ii\b[\s\-—–(]?[^.]{0,40}$', bt) and len(bt) < 60:
            return "grupo_ii"
        if re.match(r'^grupo\s+i\b[\s\-—–(]?[^.]{0,40}$', bt) and len(bt) < 60:
            return "grupo_i"

    # Second pass: full-page text for Parte A/B/C markers (always Grupo I in PT exams)
    text = _normalized_text(" ".join(block.get("text", "") for block in blocks))
    if "parte a" in text or "parte b" in text or "parte c" in text:
        return "grupo_i"

    # Third pass: inherit from questions on this page
    groups = {
        str(q.get("groupId") or "")
        for q in questions
        if q.get("sourcePage") == page_num and q.get("groupId") in {"grupo_i", "grupo_ii"}
    }
    if len(groups) == 1:
        return next(iter(groups))
    return ""


def _looks_like_text_source_page(text: str) -> bool:
    # NOTE: do NOT include bare "grupo ii" here — that phrase also appears in cover-page
    # instructions ("respostas aos itens do Grupo II") and causes false positives.
    # Group detection is handled by _infer_portuguese_source_group via block-level matching.
    return bool(re.search(
        r"\b(leia[\s,]+(?:atentamente[\s,]+)?(?:o\s+)?(?:texto|poema|nota|cantiga|excerto)|"
        r"leia\s+os\s+seguintes\s+textos?|"
        r"leia\s+o\s+seguinte\s+(?:texto|poema|excerto)|"
        r"texto\s+a\s+seguir\s+transcrito|"
        r"parte\s+[abc])\b",
        text,
        re.IGNORECASE,
    ))


def _has_question_items(text: str) -> bool:
    """Return True if the page text contains numbered question items (e.g. "1." or "1.1")."""
    return bool(re.search(r'^\s*\d{1,2}\.(?:\d+\.?)?\s+\S', text, re.MULTILINE))


def _find_after_question_source_y(blocks: list[dict[str, Any]], first_q_y: float | None) -> float | None:
    if first_q_y is None:
        return None
    for block in blocks:
        text = str(block.get("text") or "")
        bbox = block.get("bbox") or []
        if len(bbox) != 4:
            continue
        try:
            y0 = float(bbox[1])
        except (TypeError, ValueError):
            continue
        if y0 <= first_q_y + 20:
            continue
        if re.search(r"\b(PARTE\s+C|Leia[\s,]+(?:atentamente[\s,]+)?(?:a\s+)?(?:cantiga|o\s+poema|o\s+texto|o\s+excerto|texto))\b", text, re.IGNORECASE):
            return y0
    return None


def _after_question_source_bottom_y(blocks: list[dict[str, Any]], source_y: float) -> float | None:
    for block in blocks:
        text = str(block.get("text") or "")
        bbox = block.get("bbox") or []
        if len(bbox) != 4:
            continue
        try:
            y0 = float(bbox[1])
        except (TypeError, ValueError):
            continue
        if y0 <= source_y + 30:
            continue
        if re.search(r"\b(Escreva|Redija|Elabore|A\s+sua\s+exposi[cç][aã]o|No\s+seu\s+texto)\b", text, re.IGNORECASE):
            return max(source_y + 40.0, y0 - 8.0)
    return None


def _page_footer_y(blocks: list[dict[str, Any]]) -> float:
    footer_candidates = []
    for block in blocks:
        text = str(block.get("text") or "")
        bbox = block.get("bbox") or []
        if len(bbox) != 4:
            continue
        if re.search(r"Prova\s+639|P[aá]gina\s+\d+", text, re.IGNORECASE):
            try:
                footer_candidates.append(float(bbox[1]) - 8.0)
            except (TypeError, ValueError):
                pass
    return min(footer_candidates) if footer_candidates else 760.0


def _recover_missing_questions_from_scoring(output: dict, extraction: dict | None) -> None:
    if not extraction:
        return
    entries = [e for e in _parse_portuguese_scoring(extraction) if "_choose_hint" not in e]
    metadata_entries = _metadata_scoring_entries(output)
    if metadata_entries:
        by_key = {(entry.get("group"), str(entry.get("number"))): entry for entry in entries}
        for entry in metadata_entries:
            by_key.setdefault((entry.get("group"), str(entry.get("number"))), entry)
        entries = list(by_key.values())
    if not entries:
        return

    questions = output.setdefault("questions", [])
    existing = {(q.get("groupId") or "", str(q.get("number") or "")) for q in questions}
    recovered = 0

    # Orphan leaves (no groupId) extracted from question pages: prefer adopting
    # them into the group that misses their number over fabricating a recovered
    # question (seen in 2025-1F: real GII nº7 sat orphaned on page 8 while the
    # recovery cloned GI nº7 into the gap).
    orphans = [
        q for q in questions
        if not q.get("isGroup") and not q.get("groupId") and q.get("number")
    ]

    for entry in entries:
        gid = entry["group"]
        number = str(entry["number"])
        if (gid, number) in existing:
            continue

        orphan = next((o for o in orphans if str(o.get("number")) == number), None)
        if orphan is not None and (orphan.get("statement") or "").strip():
            roman = {"grupo_i": "I", "grupo_ii": "II", "grupo_iii": "III"}.get(gid, "")
            orphan["groupId"] = gid
            orphan["group"] = f"Grupo {roman}"
            orphan["questionId"] = f"{gid}_q{number.replace('.', '_')}"
            orphan["displayNumber"] = f"Grupo {roman}, item {number}"
            if not orphan.get("points"):
                orphan["points"] = entry["points"]
            stmt = str(orphan.get("statement") or "").lstrip()
            if stmt.startswith(f"{number}."):
                stmt = stmt[len(number) + 1:].strip()
                orphan["statement"] = stmt
                orphan["statementPlain"] = stmt
            orphans.remove(orphan)
            existing.add((gid, number))
            output.setdefault("warnings", []).append({
                "type": "portuguese_orphan_adopted",
                "severity": "info",
                "message": f"Pergunta órfã nº{number} adotada como {gid} item {number}.",
            })
            continue

        block = ""
        source_page: int | None = None
        if gid == "grupo_i" and number == "5":
            block = _extract_group_i_b_block(extraction)
        if not block:
            block = _extract_question_block_from_pages(number, extraction, require_options=False)
        if not block or len(block) < 20:
            continue
        # Reject cotação-table artifacts: lines like "11. .......... 3 pontos" have
        # no real prose. Strip digits/dots/"pontos" and require actual words left.
        prose = re.sub(r"\bpontos?\b", "", block, flags=re.IGNORECASE)
        prose = re.sub(r"[^A-Za-zÀ-ÿ]", "", prose)
        if len(prose) < 15:
            continue

        # Populate sourcePage so the frontend can order and display the question correctly
        source_page = _find_question_source_page(number, extraction)

        options = _extract_letter_options(block)
        qtype = "multiple_choice" if len(options) >= 3 else "open_answer"
        roman = {"grupo_i": "I", "grupo_ii": "II", "grupo_iii": "III"}.get(gid, "")
        question = {
            "questionId": f"{gid}_q{number.replace('.', '_')}_recovered",
            "number": number,
            "type": qtype,
            "sourcePage": source_page,
            "statement": block,
            "statementPlain": block,
            "statementLatex": block,
            "statementRaw": block,
            "statementFormatted": block,
            "statementPlainFormatted": block,
            "statementLatexFormatted": block,
            "sourceTextRaw": block,
            "rawText": block,
            "options": options,
            "blanks": None,
            "maxSelections": None,
            "imageRefs": [],
            "tableRefs": [],
            "assetRefs": [],
            "sourceRefs": [],
            "media": [],
            "visualDependency": False,
            "confidence": 0.78 if source_page else 0.6,
            "needsHumanReview": source_page is None,
            "warnings": [{"type": "portuguese_recovered_from_pdf_text", "message": "Recovered missing question from extracted PDF text." + ("" if source_page else " sourcePage unknown.")}],
            "points": entry["points"],
            "isMandatory": True,
            "groupId": gid,
            "group": f"Grupo {roman}",
            "displayNumber": f"Grupo {roman}, item {number}",
        }
        questions.append(question)
        existing.add((gid, number))
        recovered += 1

    if recovered:
        output.setdefault("warnings", []).append({
            "type": "portuguese_missing_questions_recovered",
            "message": f"Recovered {recovered} missing question(s) from scoring/text.",
        })


def _reconcile_legacy_grupo_i_b(output: dict, extraction: dict | None) -> None:
    """Inject the missing Grupo I 'B' item (30 pts) for 2008-2017 legacy exams.

    Confirmed structure of Exame Nacional de Português 639 (2008-2017), verified
    against the official cotações pages:

        Grupo I  = 100 pts   (items 1-4 sum to 70  +  item B = 30)
        Grupo II = 50 pts
        Grupo III = 50 pts   (composition)
        Total = 200

    When the vision model and the scoring-table parser miss the Grupo I 'B'
    mini-composition, the exam total comes out at 170.  Because the deficit is
    provably the B item (200 - 170 == 30) and every other group is already
    correct, we deterministically reconstruct B with 30 pts, recovering its
    statement from the PDF text layer when available.
    """
    metadata = output.get("metadata") or {}
    try:
        year = int(metadata.get("year") or 0)
    except (TypeError, ValueError):
        year = 0
    if not (2008 <= year <= 2017):
        return

    questions = output.get("questions") or []
    grupo_i = [q for q in questions if isinstance(q, dict) and q.get("groupId") == "grupo_i"]
    if not grupo_i:
        return

    def _is_b(q: dict) -> bool:
        num = str(q.get("number") or "").strip().upper()
        return num in {"B", "5"}

    if any(_is_b(q) for q in grupo_i):
        return  # B already present

    total = sum(int(q.get("points") or 0) for q in questions if isinstance(q, dict))
    grupo_i_sum = sum(int(q.get("points") or 0) for q in grupo_i)

    # Only inject when the deficit is *exactly* the missing B item.  B is always
    # 30 pts in the 2008-2017 editions, and the rest of the exam must already be
    # correct (so that adding B yields exactly 200).
    if total != 170 or grupo_i_sum != 70:
        return

    block = _extract_group_i_b_block(extraction)
    source_page = (
        _find_question_source_page("B", extraction)
        or _find_question_source_page("5", extraction)
    )
    statement = block or "Grupo I — B (item de resposta extensa; texto não extraído do PDF)."

    b_question = {
        "questionId": "grupo_i_q5_recovered",
        "number": "5",
        "type": "open_answer",
        "sourcePage": source_page,
        "statement": statement,
        "statementPlain": statement,
        "statementLatex": statement,
        "statementRaw": statement,
        "statementFormatted": statement,
        "statementPlainFormatted": statement,
        "statementLatexFormatted": statement,
        "sourceTextRaw": statement,
        "rawText": statement,
        "options": [],
        "blanks": None,
        "maxSelections": None,
        "imageRefs": [],
        "tableRefs": [],
        "assetRefs": [],
        "sourceRefs": [],
        "media": [],
        "visualDependency": False,
        "confidence": 0.7 if block else 0.5,
        "needsHumanReview": not block,
        "warnings": [{
            "type": "portuguese_grupo_i_b_reconstructed",
            "message": (
                "Grupo I item B (30 pts) reconstructed deterministically from the "
                "100-pt group total."
                + ("" if block else " Statement text not found in PDF — review required.")
            ),
        }],
        "points": 30,
        "isMandatory": True,
        "groupId": "grupo_i",
        "group": "Grupo I",
        "displayNumber": "Grupo I, B",
    }
    questions.append(b_question)
    output.setdefault("warnings", []).append({
        "type": "portuguese_grupo_i_b_reconstructed",
        "message": f"year {year}: reconstructed missing Grupo I B item (30 pts); total 170 → 200.",
        "severity": "medium",
    })


def _metadata_scoring_entries(output: dict) -> list[dict[str, Any]]:
    items = ((output.get("metadata") or {}).get("scoringPolicy") or {}).get("items") or []
    entries: list[dict[str, Any]] = []
    for item in items:
        if not isinstance(item, dict):
            continue
        group = item.get("groupId")
        number = item.get("number")
        points = item.get("points")
        if not group or number is None or points is None:
            continue
        try:
            points_i = int(points)
        except (TypeError, ValueError):
            continue
        entries.append({
            "group": str(group),
            "number": str(number),
            "points": points_i,
            "isMandatory": bool(item.get("isMandatory", True)),
            "optionalPoolId": item.get("optionalPoolId"),
        })
    return entries


def _repair_points_from_scoring_text(output: dict, extraction: dict | None) -> None:
    entries = _parse_portuguese_scoring(extraction)
    if not entries:
        return

    _store_portuguese_scoring_policy(output, entries)
    # Strip metadata markers (e.g. _choose_hint) — only real scoring entries from here on
    entries = [e for e in entries if "_choose_hint" not in e]
    if not entries:
        return
    by_key = {(entry["group"], str(entry["number"])): entry["points"] for entry in entries}
    applied = 0
    for q in output.get("questions") or []:
        key = (q.get("groupId") or "", str(q.get("number") or ""))
        entry = next((item for item in entries if (item["group"], str(item["number"])) == key), None)
        points = by_key.get(key)
        if points is None:
            continue
        if q.get("points") != points:
            q["points"] = points
            applied += 1
        if entry:
            q["isMandatory"] = bool(entry.get("isMandatory", True))
            pool_id = entry.get("optionalPoolId")
            if not q.get("isMandatory") and not pool_id:
                pool_id = "portuguese_optional_pool_1"
            if pool_id:
                # Store both at top level and in disciplineData for compatibility
                q["optionalPoolId"] = pool_id
                q.setdefault("disciplineData", {})["optionalPoolId"] = pool_id

    applied += _repair_composition_points_remainder(output)

    if applied:
        output.setdefault("warnings", []).append({
            "type": "portuguese_points_repaired",
            "message": f"Applied Portuguese scoring table to {applied} question(s).",
        })


def _repair_composition_points_remainder(output: dict) -> int:
    metadata = output.get("metadata") or {}
    try:
        year = int(metadata.get("year") or 0)
    except (TypeError, ValueError):
        year = 0

    # For 2008-2014, Grupo III is always exactly 50 pts (enforced by
    # _fix_historical_composition_points).  Never inflate it here to compensate
    # for a deficit in Grupo I/II — that would mask the real data problem.
    if 2008 <= year <= 2014:
        return 0

    questions = output.get("questions") or []
    composition = next((q for q in questions if q.get("groupId") == "grupo_iii"), None)
    if not composition:
        return 0
    total = sum(int(q.get("points") or 0) for q in questions)
    if total >= 200:
        return 0
    remainder = 200 - (total - int(composition.get("points") or 0))
    if remainder <= int(composition.get("points") or 0) or remainder > 100:
        return 0
    composition["points"] = remainder
    policy = (output.get("metadata") or {}).get("scoringPolicy") or {}
    for item in policy.get("items") or []:
        if item.get("groupId") == "grupo_iii" and str(item.get("number") or "") == "1":
            item["points"] = remainder
    if isinstance(policy, dict) and policy.get("items"):
        mandatory = sum(int(item.get("points") or 0) for item in policy["items"] if item.get("isMandatory", True))
        optional = sum(int(item.get("points") or 0) for item in policy["items"] if not item.get("isMandatory", True))
        policy["mandatorySubtotal"] = mandatory
        policy["optionalPoolSubtotal"] = optional
        policy["rawSubtotal"] = mandatory + optional
    return 1


def _store_portuguese_scoring_policy(output: dict, entries: list[dict[str, Any]]) -> None:
    if not entries:
        return

    # Extract any explicit choose hint injected by parsers
    explicit_choose: int | None = next(
        (int(e["_choose_hint"]) for e in entries if "_choose_hint" in e), None
    )

    items = []
    for entry in entries:
        if "_choose_hint" in entry:
            continue
        group = str(entry.get("group") or "")
        number = str(entry.get("number") or "")
        points = entry.get("points")
        if not group or not number or points is None:
            continue
        item = {
            "groupId": group,
            "number": number,
            "points": points,
            "isMandatory": bool(entry.get("isMandatory", True)),
        }
        if entry.get("optionalPoolId"):
            item["optionalPoolId"] = entry["optionalPoolId"]
        items.append(item)

    if not items:
        return

    mandatory_points = sum(int(item["points"]) for item in items if item.get("isMandatory"))
    optional_items = [item for item in items if not item.get("isMandatory")]
    optional_points = sum(int(item["points"]) for item in optional_items)
    optional_each = _common_point_value(optional_items)
    # Prefer explicit choose from the table formula ("N × M pontos") over inference
    choose = explicit_choose if explicit_choose is not None else _infer_optional_choose(optional_items, mandatory_points)
    output.setdefault("metadata", {})["scoringPolicy"] = {
        "source": "cotacoes",
        "totalPoints": 200,
        "rawSubtotal": mandatory_points + optional_points,
        "mandatorySubtotal": mandatory_points,
        "optionalPoolSubtotal": optional_points,
        "optionalPool": {
            "choose": choose,
            "from": len(optional_items),
            "pointsEach": optional_each,
        } if optional_items else None,
        "items": items,
    }


def _common_point_value(items: list[dict[str, Any]]) -> int | None:
    values = []
    for item in items:
        try:
            values.append(int(item.get("points")))
        except (TypeError, ValueError):
            return None
    if not values:
        return None
    first = values[0]
    return first if all(value == first for value in values) else None


def _infer_optional_choose(optional_items: list[dict[str, Any]], mandatory_points: int) -> int | None:
    points_each = _common_point_value(optional_items)
    if not optional_items or not points_each:
        return None
    remaining = 200 - mandatory_points
    if remaining <= 0 or remaining % points_each:
        return None
    choose = remaining // points_each
    if 0 < choose <= len(optional_items):
        return choose
    return None


def _parse_portuguese_scoring(extraction: dict | None) -> list[dict[str, Any]]:
    if not extraction:
        return []
    pages = extraction.get("_processed_pages") or extraction.get("pages") or []
    scoring_pages: list[str] = []
    for page in pages:
        if not isinstance(page, dict):
            continue
        page_text = str(page.get("text") or "")
        if _has_scoring_heading(page_text) and "TOTAL" in page_text.upper():
            scoring_pages.append(page_text)
    if not scoring_pages:
        # Secondary fallback: last 4 pages, but BOTH heading and content checks must pass.
        for page in pages[-4:]:
            if not isinstance(page, dict):
                continue
            pt = str(page.get("text") or "")
            if _has_scoring_heading(pt) and _looks_like_scoring_text(pt) and "TOTAL" in pt.upper():
                scoring_pages.append(pt)

    # An exam can contain more than one "COTAÇÕES" page (e.g. a per-item table early on
    # AND the authoritative grid with the optional pool on the last page). Parse every
    # candidate and keep the most complete result instead of blindly taking the first.
    best: list[dict[str, Any]] | None = None
    best_score = (-1, -1, 10 ** 9)  # (groups_covered, has_optional_pool, |effective-200|)
    for scoring_text in scoring_pages:
        text = re.sub(r"[ \t]+", " ", scoring_text.replace("\x07", " "))
        if not _looks_like_scoring_text(text):
            continue
        candidate = _parse_scoring_text(text, extraction)
        real = [e for e in candidate if "_choose_hint" not in e]
        if not real:
            continue
        groups_covered = len({e["group"] for e in real})
        has_pool = 1 if (any("_choose_hint" in e for e in candidate)
                         or any(not e.get("isMandatory", True) for e in real)) else 0
        mandatory = sum(int(e["points"]) for e in real if e.get("isMandatory", True))
        effective = mandatory + _effective_optional_points(candidate, real)
        score = (groups_covered, has_pool, -abs(effective - 200))
        # Compare: more groups, then optional-pool present, then closest to 200.
        cmp = (groups_covered, has_pool, abs(effective - 200))
        if best is None or cmp[:2] > best_score[:2] or (
            cmp[:2] == best_score[:2] and cmp[2] < best_score[2]
        ):
            best = candidate
            best_score = cmp

    return best or []


def _effective_optional_points(candidate: list[dict[str, Any]], real: list[dict[str, Any]]) -> int:
    """Points the optional pool actually contributes to the 200-pt total: choose × pointsEach
    (best-N-of-M), not the raw sum of all optional items."""
    optional = [e for e in real if not e.get("isMandatory", True)]
    if not optional:
        return 0
    choose = next((int(e["_choose_hint"]) for e in candidate if "_choose_hint" in e), None)
    points_each = optional[0]["points"]
    if choose is not None and all(o["points"] == points_each for o in optional):
        return choose * points_each
    return sum(int(o["points"]) for o in optional)


def _parse_scoring_text(text: str, extraction: dict | None) -> list[dict[str, Any]]:
    """Parse a single cotações page's text into scoring entries (with optional
    `_choose_hint` marker). Tries each known table format in priority order."""
    modern = _parse_modern_portuguese_scoring(text)
    if modern:
        return modern

    textual_modern = _parse_textual_modern_portuguese_scoring(text)
    if textual_modern:
        return textual_modern

    grid = _parse_grid_portuguese_scoring(text)
    if grid:
        return grid

    legacy = _parse_legacy_portuguese_scoring(text)
    entries: list[dict[str, Any]] = []

    if not legacy:
        group_aliases = (
            ("grupo_i", r"Grupo\s+I"),
            ("grupo_ii", r"Grupo\s+II"),
            ("grupo_iii", r"Grupo\s+III"),
        )
        for idx, (gid, pattern) in enumerate(group_aliases):
            start = re.search(pattern, text, re.IGNORECASE)
            if not start:
                continue
            next_start = None
            for _, next_pattern in group_aliases[idx + 1:]:
                m = re.search(next_pattern, text[start.end():], re.IGNORECASE)
                if m:
                    next_start = start.end() + m.start()
                    break
            block = text[start.end():next_start]
            entries.extend(_parse_group_scoring_block(gid, block))
    else:
        entries = list(legacy)

    # Fill in any groups missing from text parsing using vision-extracted scoring.
    # This handles old PDFs where font encoding artifacts corrupt text values for
    # specific groups (e.g. "5 pontos" rendered as "25 pontos" in the text layer).
    vision_scoring = extraction.get("_vision_scoring") if extraction else None
    if vision_scoring and entries:
        present_groups = {e["group"] for e in entries}
        for raw in vision_scoring:
            grp = str(raw.get("group") or "").strip().lower().replace(" ", "_")
            if not grp or grp in present_groups:
                continue
            q_num = str(raw.get("question") or raw.get("number") or "").strip().rstrip(".")
            try:
                pts = int(raw.get("points") or 0)
            except (TypeError, ValueError):
                pts = 0
            if q_num and pts > 0:
                entries.append({
                    "group": grp,
                    "number": q_num,
                    "points": pts,
                    "isMandatory": True,
                })

    return entries


def _parse_modern_portuguese_scoring(text: str) -> list[dict[str, Any]]:
    low = text.lower()
    if "contribu" not in low or "classifica" not in low or "final" not in low:
        return []

    scoring_text = text
    heading_index = _find_scoring_heading_index(text)
    if heading_index >= 0:
        scoring_text = text[heading_index:]

    # "Destes N itens..." or "Dos restantes N itens..." both introduce the optional section
    split = re.split(r"(?im)^\s*(?:Destes|Dos\s+restantes)\b", scoring_text, maxsplit=1)
    before_optional = split[0]
    optional_block = split[1] if len(split) > 1 else ""
    entries = _parse_modern_mandatory_scoring(before_optional)
    opt_entries, explicit_choose = _parse_modern_optional_scoring(optional_block)
    entries.extend(opt_entries)
    if explicit_choose is not None:
        entries.append({"_choose_hint": explicit_choose})
    return _dedupe_entries(entries)


def _parse_grid_portuguese_scoring(text: str) -> list[dict[str, Any]]:
    lines = _scoring_lines(text)
    if "Item" not in lines or not any("Cotação" in line or "Cotacao" in line for line in lines):
        return []

    # Split into mandatory and optional sections if the divider keyword is present
    opt_split_idx = next(
        (i for i, ln in enumerate(lines) if re.match(r"^(?:Destes|Dos\s+restantes)\b", ln, re.IGNORECASE)),
        None,
    )
    mandatory_lines = lines[:opt_split_idx] if opt_split_idx is not None else lines
    optional_lines = lines[opt_split_idx + 1:] if opt_split_idx is not None else []

    def _extract_group_entries(group_lines: list[str], is_mandatory: bool, optional_pts: int = 0) -> list[dict]:
        result: list[dict] = []
        roman_indexes = [(idx, ln) for idx, ln in enumerate(group_lines) if ln in {"I", "II", "III"}]
        if len(roman_indexes) < 2:
            return result

        for pos, (idx, roman) in enumerate(roman_indexes):
            next_idx = roman_indexes[pos + 1][0] if pos + 1 < len(roman_indexes) else len(group_lines)
            block = group_lines[idx + 1:next_idx]
            gid = _roman_to_group(roman)
            if gid == "grupo_iii":
                point = _last_points_before_total(block)
                if point:
                    result.append({"group": gid, "number": "1", "points": point, "isMandatory": is_mandatory})
                continue

            range_match = re.search(r"(?is)(\d{1,2})\.\s*a\s*(\d{1,2})\..*?(\d+)\s*[x×]\s*(\d+)\s*pontos", "\n".join(block))
            if range_match:
                start = int(range_match.group(1))
                end = int(range_match.group(2))
                pts = int(range_match.group(4))
                if 0 < pts <= 100 and start <= end:
                    for number in range(start, end + 1):
                        entry: dict = {"group": gid, "number": str(number), "points": pts, "isMandatory": is_mandatory}
                        if not is_mandatory:
                            entry["optionalPoolId"] = "portuguese_optional_pool_1"
                        result.append(entry)
                    continue

            item_numbers: list[str] = []
            point_values: list[int] = []
            seen_points = False
            for line in block:
                if re.match(r"^\d{1,3}$", line):
                    seen_points = True
                    value = int(line)
                    if 0 < value <= 100:
                        point_values.append(value)
                    continue
                if not seen_points and (m := re.match(r"^(\d{1,2})\.$", line)):
                    item_numbers.append(m.group(1))

            if item_numbers:
                pts_to_use = optional_pts if not is_mandatory and optional_pts else None
                for number in item_numbers:
                    pt = pts_to_use if pts_to_use else (point_values.pop(0) if point_values else 0)
                    if pt > 0:
                        entry = {"group": gid, "number": number, "points": pt, "isMandatory": is_mandatory}
                        if not is_mandatory:
                            entry["optionalPoolId"] = "portuguese_optional_pool_1"
                        result.append(entry)

        return result

    entries = _extract_group_entries(mandatory_lines, is_mandatory=True)

    if optional_lines:
        opt_formula = re.search(r"(\d+)\s*[x×]\s*(\d+)\s*pontos", "\n".join(optional_lines), re.IGNORECASE)
        opt_pts = int(opt_formula.group(2)) if opt_formula else 0
        entries.extend(_extract_group_entries(optional_lines, is_mandatory=False, optional_pts=opt_pts))

    return _dedupe_entries(entries)


def _parse_legacy_portuguese_scoring(text: str) -> list[dict[str, Any]]:
    if not re.search(r"GRUPO\s+I", text, re.IGNORECASE):
        return []

    entries: list[dict[str, Any]] = []
    group_blocks = {
        "grupo_i": _extract_scoring_group_block(text, "I"),
        "grupo_ii": _extract_scoring_group_block(text, "II"),
        "grupo_iii": _extract_scoring_group_block(text, "III"),
    }

    # One pattern for all three layouts the cotações tables use:
    #   "1. ......... 20 pontos"   (same line)
    #   "1.\n20 pontos"            (split, no leader)
    #   "1. .........\n20 pontos"  (leader dots, then points on next line — 2015+)
    # [.\s] spans leader dots + the line break; non-greedy stops at the first
    # "N pontos" so sub-scores like "Conteúdo (12 pontos)" are never captured first.
    _item_re = re.compile(
        r"^[ \t]*(\d{1,2})\.[.\s]{0,120}?(\d{1,3})\s*pontos?\b",
        re.MULTILINE | re.IGNORECASE,
    )

    for match in _item_re.finditer(group_blocks["grupo_i"]):
        num = match.group(1)
        point = int(match.group(2))
        if 0 < point <= 100:
            entries.append({"group": "grupo_i", "number": num, "points": point, "isMandatory": True})

    # Grupo I sub-section "B": this is EITHER a standalone composition item (2008-2014,
    # worth ~30) OR a subsection header grouping items 4-5 (2015+, worth ~40).
    # It is only a real item when NO numbered items appear after it in the block —
    # otherwise "B ... 40 pontos" is the subsection total and the numbered items
    # (already captured above) hold the real points.
    b_match = re.search(
        r"^[ \t]*B[\.\s][.\s]{0,120}?(\d{1,3})\s*pontos?\b",
        group_blocks["grupo_i"],
        re.MULTILINE | re.IGNORECASE,
    )
    if b_match:
        tail = group_blocks["grupo_i"][b_match.end():]
        has_numbered_after_b = bool(re.search(r"^[ \t]*\d{1,2}\.", tail, re.MULTILINE))
        point = int(b_match.group(1))
        existing_gi = {e["number"] for e in entries if e["group"] == "grupo_i"}
        if not has_numbered_after_b and 0 < point <= 100 and "5" not in existing_gi:
            entries.append({"group": "grupo_i", "number": "5", "points": point, "isMandatory": True})

    # Grupo II: try sub-items (1.1, 1.2 — modern) then simple items (1., 2. — legacy)
    _subitem_re = re.compile(
        r"^\s*(\d)\.(\d)\.\s*[^\n\d]*?(\d{1,3})\s*pontos?\b"
        r"|"
        r"^\s*(\d)\.(\d)\.\s*\n\s*(\d{1,3})\s*pontos?\b",
        re.MULTILINE | re.IGNORECASE,
    )
    for match in _subitem_re.finditer(group_blocks["grupo_ii"]):
        if match.group(1):
            point = int(match.group(3))
            num = f"{match.group(1)}.{match.group(2)}"
        else:
            point = int(match.group(6))
            num = f"{match.group(4)}.{match.group(5)}"
        if 0 < point <= 100:
            entries.append({"group": "grupo_ii", "number": num, "points": point, "isMandatory": True})

    if not any(e["group"] == "grupo_ii" for e in entries):
        # Legacy simple numbered items: "1. 5 pontos" or "7. 20 pontos"
        g2_candidates: list[dict] = []
        for match in _item_re.finditer(group_blocks["grupo_ii"]):
            num = match.group(1)
            point = int(match.group(2))
            if 0 < point <= 100:
                g2_candidates.append({"group": "grupo_ii", "number": num, "points": point, "isMandatory": True})
        # Validate Grupo II per-item sum against the group header total.
        # Old PDFs (2008-2015) have a custom font where dot-leaders are decoded as a
        # leading "2", so "5 pontos" reads as "25 pontos" — inflating the group total.
        # When the per-item sum doesn't match the header total, the text layer is
        # unreliable: drop these candidates so the vision-extracted scoring fills the gap.
        g2_expected = _group_header_total(text, "II")
        g2_sum = sum(c["points"] for c in g2_candidates)
        if g2_candidates and g2_expected and abs(g2_sum - g2_expected) <= 5:
            entries.extend(g2_candidates)
        elif g2_candidates and not g2_expected and g2_sum <= 60:
            # No header total to validate against, but the sum is in the plausible
            # Grupo II range (≈50) — accept it.
            entries.extend(g2_candidates)
        # else: text extraction is unreliable for this group (font encoding issue) →
        # leave Grupo II empty so vision scoring (read from the page image) fills it.

    # Grupo III: prefer the group-level total from the header line ("GRUPO III ... 50 pontos")
    # over sub-scores (e.g. "Conteúdo 30 pontos", "Linguística 20 pontos") which are partial.
    g3_point = _group_header_total(text, "III")
    if not g3_point or not (10 <= g3_point <= 100):
        g3_point = _last_points_before_total(_scoring_lines(group_blocks["grupo_iii"]))
    if g3_point:
        entries.append({"group": "grupo_iii", "number": "1", "points": g3_point, "isMandatory": True})

    return _dedupe_entries(entries)


def _group_header_total(text: str, roman: str) -> int | None:
    """Extract the official group total from a cotações header line such as
    "GRUPO II ......... 50 pontos" — including the common layout where the total
    spills onto the next line ("GRUPO II ......\n50 pontos").

    `roman` is "I", "II" or "III".  A negative lookahead stops "II" from matching
    inside "III".
    """
    not_more_i = r"(?!I)" if roman != "III" else ""
    pattern = rf"GRUPO\s+{roman}{not_more_i}[.\s]{{0,250}}?(\d{{1,3}})\s*pontos?\b"
    match = re.search(pattern, text, re.IGNORECASE)
    if not match:
        return None
    try:
        value = int(match.group(1))
    except (TypeError, ValueError):
        return None
    return value if 0 < value <= 200 else None


def _parse_modern_mandatory_scoring(block: str) -> list[dict[str, Any]]:
    lines = _scoring_lines(block)
    group_tokens = [line.lower() for line in lines if line in {"I", "II", "III"}]
    if not group_tokens:
        return []

    item_numbers = [int(m.group(1)) for line in lines if (m := re.match(r"^(\d{1,2})\.$", line))]
    points = [int(line) for line in lines if re.match(r"^\d{1,3}$", line)]
    points = _drop_subtotal(points)

    if not item_numbers or not points:
        return []

    runs = _split_item_runs(item_numbers)
    entries: list[dict[str, Any]] = []
    group_ids = [_roman_to_group(token) for token in group_tokens]

    point_index = 0
    for gid, run in zip(group_ids, runs):
        for item in run:
            if point_index >= len(points):
                break
            entries.append({"group": gid, "number": str(item), "points": points[point_index], "isMandatory": True})
            point_index += 1

    # Modern Portuguese tables often omit item "1." under Grupo III because it is
    # the single composition item; the remaining point value belongs to it.
    if "grupo_iii" in group_ids and not any(e["group"] == "grupo_iii" for e in entries):
        if point_index < len(points):
            entries.append({"group": "grupo_iii", "number": "1", "points": points[point_index], "isMandatory": True})

    return entries


def _parse_modern_optional_scoring(block: str) -> tuple[list[dict[str, Any]], int | None]:
    """Parse optional-pool section.  Returns (entries, explicit_choose) where
    explicit_choose is the N from "N × M pontos" (or from "os N itens…"), or None."""
    if not block:
        return [], None

    # "N × M pontos" — N = how many optional questions count, M = points each
    formula_match = re.search(r"(\d+)\s*[x×]\s*(\d+)\s*pontos", block, re.IGNORECASE)
    if not formula_match:
        return [], None
    explicit_choose = int(formula_match.group(1))
    points_each = int(formula_match.group(2))

    # "os N itens cujas respostas…" — double-check or override choose from header text
    text_choose_m = re.search(r"\bos\s+(\d+)\s+iten[s]?\s+cuj", block, re.IGNORECASE)
    if text_choose_m:
        explicit_choose = int(text_choose_m.group(1))

    lines = _scoring_lines(block)
    group_tokens = [line.lower() for line in lines if line in {"I", "II", "III"}]
    item_numbers = [int(m.group(1)) for line in lines if (m := re.match(r"^(\d{1,2})\.$", line))]
    runs = _split_item_runs(item_numbers)
    entries: list[dict[str, Any]] = []
    for gid, run in zip([_roman_to_group(token) for token in group_tokens], runs):
        for item in run:
            entries.append({
                "group": gid,
                "number": str(item),
                "points": points_each,
                "isMandatory": False,
                "optionalPoolId": "portuguese_optional_pool_1",
            })
    return entries, explicit_choose


def _parse_textual_modern_portuguese_scoring(text: str) -> list[dict[str, Any]]:
    if not re.search(r"Grupo\s+I", text, re.IGNORECASE) or "Item" not in text:
        return []

    heading_index = _find_scoring_heading_index(text)
    scoring_text = text[heading_index:] if heading_index >= 0 else text
    split = re.split(r"(?is)\b(?:Dos\s+restantes|Destes)\b", scoring_text, maxsplit=1)
    mandatory = split[0]
    optional = split[1] if len(split) > 1 else ""

    entries: list[dict[str, Any]] = []
    for gid, roman in (("grupo_i", "I"), ("grupo_ii", "II")):
        block = _extract_scoring_group_block(mandatory, roman)
        for match in re.finditer(r"(?is)Item\s+(\d{1,2})\.?.*?(\d{1,3})\s+pontos?\b", block):
            point = int(match.group(2))
            if 0 < point <= 100:
                entries.append({"group": gid, "number": match.group(1), "points": point, "isMandatory": True})

    group_iii = _extract_scoring_group_block(mandatory, "III")
    item_unique = re.search(r"(?is)Item\s+(?:único|unico).*?(\d{1,3})\s+pontos?\b", group_iii)
    if item_unique:
        point = int(item_unique.group(1))
        if 0 < point <= 100:
            entries.append({"group": "grupo_iii", "number": "1", "points": point, "isMandatory": True})

    opt_match = re.search(r"(\d+)\s*[x×]\s*(\d+)\s*pontos", optional, re.IGNORECASE)
    if opt_match:
        explicit_choose = int(opt_match.group(1))
        # "os N itens cujas respostas…" overrides the formula choose count if present
        text_choose_m = re.search(r"\bos\s+(\d+)\s+iten[s]?\s+cuj", optional, re.IGNORECASE)
        if text_choose_m:
            explicit_choose = int(text_choose_m.group(1))
        entries.append({"_choose_hint": explicit_choose})

        points_each = int(opt_match.group(2))
        for gid, roman in (("grupo_i", "I"), ("grupo_ii", "II")):
            block_match = re.search(rf"(?is)Grupo\s+{roman}\s+Itens?\s+(.+?)(?=Grupo\s+(?:I|II|III)|SUBTOTAL|TOTAL|$)", optional)
            if not block_match:
                continue
            for raw in re.findall(r"\b(\d{1,2})\.", block_match.group(1)):
                entries.append({
                    "group": gid,
                    "number": raw,
                    "points": points_each,
                    "isMandatory": False,
                    "optionalPoolId": "portuguese_optional_pool_1",
                })

    return _dedupe_entries(entries)


def _scoring_lines(text: str) -> list[str]:
    return [
        re.sub(r"\s+", " ", line).strip().rstrip()
        for line in (text or "").splitlines()
        if re.sub(r"\s+", " ", line).strip()
    ]


def _split_item_runs(items: list[int]) -> list[list[int]]:
    runs: list[list[int]] = []
    current: list[int] = []
    previous = 0
    for item in items:
        if current and item <= previous:
            runs.append(current)
            current = []
        current.append(item)
        previous = item
    if current:
        runs.append(current)
    return runs


def _drop_subtotal(points: list[int]) -> list[int]:
    clean = list(points)
    while len(clean) > 1 and clean[-1] == sum(clean[:-1]):
        clean.pop()
    return clean


def _extract_scoring_group_block(text: str, roman: str) -> str:
    pattern = rf"GRUPO\s+{roman}\b"
    start = re.search(pattern, text, re.IGNORECASE)
    if not start:
        return ""
    next_match = re.search(r"\bGRUPO\s+(?:I|II|III)\b", text[start.end():], re.IGNORECASE)
    end = start.end() + next_match.start() if next_match else len(text)
    return text[start.end():end]


def _last_points_before_total(lines: list[str]) -> int | None:
    usable: list[int] = []
    for line in lines:
        if re.search(r"\bTOTAL\b", line, re.IGNORECASE):
            break
        for raw in re.findall(r"\b(\d{1,3})\s+pontos?\b", line, re.IGNORECASE):
            value = int(raw)
            if 0 < value <= 100:
                usable.append(value)
        if re.match(r"^\d{1,3}$", line):
            value = int(line)
            if 0 < value <= 100:
                usable.append(value)
    return usable[-1] if usable else None


def _roman_to_group(token: str) -> str:
    return {"i": "grupo_i", "ii": "grupo_ii", "iii": "grupo_iii"}.get(token.lower(), "")


def _parse_group_scoring_block(group_id: str, block: str) -> list[dict[str, Any]]:
    entries: list[dict[str, Any]] = []

    if group_id == "grupo_iii":
        item_unique = re.search(r"(?is)item\s+(?:Ãºnico|unico).*?(\d{1,3})\s*pontos?\b", block)
        if item_unique:
            point = int(item_unique.group(1))
            if 0 < point <= 100:
                return [{"group": group_id, "number": "1", "points": point, "isMandatory": True}]

    # Common line format: "1. 13 pontos" / "1 13" / "Item 1 13 pontos".
    for match in re.finditer(
        r"(?im)(?:^|\n)\s*(?:item\s*)?(\d{1,2})[.\s]+(?:[^\n]*?\s)?(\d{1,3})\s*pontos?\b",
        block,
    ):
        item = match.group(1)
        points = int(match.group(2))
        if 0 < points <= 100:
            entries.append({"group": group_id, "number": item, "points": points, "isMandatory": True})

    if entries:
        return _dedupe_entries(entries)

    # Fallback for compact tables where item numbers and points appear as columns.
    numbers = [int(n) for n in re.findall(r"\b(?:item\s*)?(\d{1,2})\b", block, re.IGNORECASE)]
    block_without_total = re.split(r"\bTOTAL\b", block, maxsplit=1, flags=re.IGNORECASE)[0]
    points = [int(p) for p in re.findall(r"\b(\d{1,3})\s*pontos?\b", block_without_total, re.IGNORECASE)]
    if group_id == "grupo_iii" and not points:
        points = [int(p) for p in re.findall(r"\b(\d{2,3})\b", block_without_total)]

    if group_id == "grupo_iii" and points:
        usable = [point for point in points if 0 < point <= 100]
        if usable:
            return [{"group": group_id, "number": "1", "points": usable[-1], "isMandatory": True}]

    usable_items = [n for n in numbers if 1 <= n <= 20]
    for item, point in zip(usable_items, points):
        if 0 < point <= 100:
            entries.append({"group": group_id, "number": str(item), "points": point, "isMandatory": True})
    return _dedupe_entries(entries)


def _dedupe_entries(entries: list[dict[str, Any]]) -> list[dict[str, Any]]:
    seen = set()
    clean = []
    for entry in entries:
        # Preserve metadata markers (no "group"/"number" keys) as-is
        if "_choose_hint" in entry:
            clean.append(entry)
            continue
        key = (entry["group"], entry["number"])
        if key in seen:
            continue
        seen.add(key)
        clean.append(entry)
    return clean


def _sort_questions(output: dict) -> None:
    order = {"grupo_i": 1, "grupo_ii": 2, "grupo_iii": 3}
    output["questions"] = sorted(
        output.get("questions") or [],
        key=lambda q: (
            order.get(q.get("groupId") or "", 99),
            int(str(q.get("number") or "999").split(".", 1)[0]) if str(q.get("number") or "").split(".", 1)[0].isdigit() else 999,
            q.get("sourcePage") or 999,
        ),
    )


def _refresh_stats(output: dict) -> None:
    questions = output.get("questions") or []
    stats = output.setdefault("metadata", {}).setdefault("stats", {})
    if isinstance(stats, dict):
        stats["mainQuestions"] = len(questions)
        stats["answerableItems"] = len(questions)
        stats["jsonNodes"] = len(questions)


def _extract_grupo_iii_statement(text: str) -> str:
    text = re.sub(r"(?is)^.*?\bGRUPO\s+III\b", "", text, count=1).strip()
    text = re.sub(r"(?is)\bFIM\b.*$", "", text).strip()
    text = re.sub(r"(?is)\bCOTAÇÕES\b.*$", "", text).strip()
    # Drop the trailing "Observações" notes block (word-count / length-penalty rules).
    # The colon is optional — many editions print "Observações\n1. Para efeitos…".
    text = re.sub(r"(?is)\bObserva[cç][oõ]es\b\s*:?.*$", "", text).strip()
    text = re.sub(r"\s+", " ", text).strip()
    return text


def _extract_grupo_iii_from_pages(extraction: dict | None) -> str:
    if not extraction:
        return ""
    pages = extraction.get("_processed_pages") or extraction.get("pages") or []
    pdf_page_text = _load_extraction_pdf_page_text(extraction)

    # Build an ordered map of page_num -> text from the processed pages, then fill in
    # ANY pages the PDF has but processing skipped. The Grupo III composition often
    # sits on a page that vision/processing dropped (e.g. a dense text page), so we
    # must scan the full PDF text layer, not just the processed subset.
    page_texts: dict[int, str] = {}
    for page in pages:
        if not isinstance(page, dict):
            continue
        try:
            page_num = int(page.get("page") or 0)
        except (TypeError, ValueError):
            page_num = 0
        page_texts[page_num] = str(page.get("text") or "") or pdf_page_text.get(page_num, "")
    for page_num, text in pdf_page_text.items():
        page_texts.setdefault(page_num, text)

    for page_num in sorted(page_texts):
        text = page_texts[page_num]
        if re.search(r"\bGRUPO\s+III\b", text, re.IGNORECASE):
            statement = _extract_grupo_iii_statement(text)  # also strips Observações
            if _is_composition_prompt(statement):
                return statement
    return ""


def _load_extraction_pdf_page_text(extraction: dict | None) -> dict[int, str]:
    if not extraction:
        return {}
    pdf_path = extraction.get("_pdf_path")
    if not pdf_path or not Path(str(pdf_path)).exists():
        return {}
    try:
        import fitz
        doc = fitz.open(str(pdf_path))
        out = {idx + 1: doc[idx].get_text("text") for idx in range(doc.page_count)}
        doc.close()
        return out
    except Exception:
        return {}


def _find_grupo_iii_page(extraction: dict | None) -> int | None:
    if not extraction:
        return None
    pages = extraction.get("_processed_pages") or extraction.get("pages") or []
    pdf_page_text = _load_extraction_pdf_page_text(extraction)
    for page in pages:
        if not isinstance(page, dict):
            continue
        try:
            page_num = int(page.get("page") or 0)
        except (TypeError, ValueError):
            page_num = 0
        text = str(page.get("text") or "") or pdf_page_text.get(page_num, "")
        if re.search(r"\bGRUPO\s+III\b", text, re.IGNORECASE):
            try:
                return int(page.get("page") or 0) or None
            except (TypeError, ValueError):
                return None
    return None


def _strip_after_grupo_iii(text: str) -> str:
    return re.sub(r"(?is)\bGRUPO\s+III\b.*$", "", text).strip()


def _question_all_text(q: dict) -> str:
    return "\n".join(str(q.get(key) or "") for key in _TEXT_KEYS).replace("\x07", " ")


def _question_prompt_text(q: dict) -> str:
    keys = (
        "statement",
        "statementPlain",
        "statementLatex",
        "statementRaw",
        "statementFormatted",
        "statementPlainFormatted",
        "statementLatexFormatted",
        "rawText",
    )
    return "\n".join(str(q.get(key) or "") for key in keys).replace("\x07", " ")


def _normalized_text(text: str) -> str:
    return re.sub(r"\s+", " ", (text or "").lower()).strip()


def _extract_letter_options(text: str) -> list[dict[str, str]]:
    matches = list(re.finditer(r"(?s)(?:^|\s)\(([A-Da-d])\)\s*", text or ""))
    if len(matches) < 3:
        return []

    options: list[dict[str, str]] = []
    for idx, match in enumerate(matches):
        letter = match.group(1).upper()
        start = match.end()
        end = matches[idx + 1].start() if idx + 1 < len(matches) else len(text)
        value = re.sub(r"\s+", " ", text[start:end]).strip()
        value = re.sub(r"\s*(?:GRUPO\s+[IVX]+|COTAÇÕES|FIM)\b.*$", "", value, flags=re.IGNORECASE).strip()
        if value:
            options.append({"letter": letter, "text": value})
    return options


def _strip_letter_option_lines(text: str) -> str:
    if not text:
        return ""
    pattern = re.compile(r"(?s)(?:^|\s)(?:[A-Ea-e]\.|\([A-Ea-e]\))\s+")
    matches = list(pattern.finditer(text))
    if len(matches) < 2:
        return text

    first = matches[0]
    last = matches[-1]
    tail_start = len(text)
    tail_patterns = (
        r"\bIdentifique\b",
        r"\bSelecione\b",
        r"\bEscreva\b",
        r"\bIndique\b",
    )
    for marker in tail_patterns:
        marker_match = re.search(marker, text[last.end():], re.IGNORECASE)
        if marker_match:
            tail_start = last.end() + marker_match.start()
            break

    prefix = text[:first.start()].strip()
    suffix = text[tail_start:].strip() if tail_start < len(text) else ""
    cleaned = "\n".join(part for part in (prefix, suffix) if part)
    return re.sub(r"[ \t]+\n", "\n", cleaned).strip()


def _parse_multi_blank_options(text: str) -> list[dict[str, Any]]:
    if not text:
        return []

    clean = text.replace("\x07", " ")
    blanks = _blank_ids_from_text(clean)
    if len(blanks) < 2:
        return []

    column_options = _parse_multi_blank_columns(clean, blanks)
    if _valid_multi_blank_blanks(column_options):
        return column_options

    section_options = _parse_multi_blank_sections(clean, blanks)
    if _valid_multi_blank_blanks(section_options):
        return section_options

    return []


def _blank_ids_from_text(text: str) -> list[str]:
    found: list[str] = []
    for match in re.finditer(r"(?<!\w)([a-z])\)", text or "", re.IGNORECASE):
        blank = match.group(1).lower()
        if blank not in found:
            found.append(blank)
    return found[:4]


def _parse_multi_blank_columns(text: str, blanks: list[str]) -> list[dict[str, Any]]:
    groups: dict[str, list[dict[str, str]]] = {blank: [] for blank in blanks[:3]}
    lines = [line.rstrip() for line in (text or "").splitlines()]

    for line in lines:
        matches = list(re.finditer(r"(?<!\d)([1-5])[.)]\s+(.+?)(?=(?:\s{2,}|\t+)[1-5][.)]\s+|$)", line))
        if len(matches) < 2:
            continue
        for index, match in enumerate(matches[:len(groups)]):
            blank = blanks[index]
            value = _clean_multi_blank_option_text(match.group(2))
            if value:
                groups[blank].append({"letter": match.group(1), "text": value})

    return [
        {"number": f"{blank})", "options": _dedupe_options(options)}
        for blank, options in groups.items()
    ]


def _parse_multi_blank_sections(text: str, blanks: list[str]) -> list[dict[str, Any]]:
    groups: dict[str, list[dict[str, str]]] = {blank: [] for blank in blanks}
    header_matches = list(re.finditer(r"(?im)^\s*([a-z])\)\s*$", text or ""))
    if len(header_matches) < 2:
        return []

    for index, match in enumerate(header_matches):
        blank = match.group(1).lower()
        if blank not in groups:
            continue
        start = match.end()
        end = header_matches[index + 1].start() if index + 1 < len(header_matches) else len(text)
        section = text[start:end]
        for option_match in re.finditer(r"(?im)^\s*([1-5])[.)]\s+(.+?)\s*$", section):
            value = _clean_multi_blank_option_text(option_match.group(2))
            if value:
                groups[blank].append({"letter": option_match.group(1), "text": value})

    return [
        {"number": f"{blank})", "options": _dedupe_options(options)}
        for blank, options in groups.items()
    ]


def _strip_multi_blank_option_table(text: str) -> str:
    if not text:
        return ""
    lines = text.replace("\x07", " ").splitlines()
    cut_index = None
    for index, line in enumerate(lines):
        header_count = len(re.findall(r"(?<!\w)[a-z]\)", line, re.IGNORECASE))
        numbered_count = len(re.findall(r"(?<!\d)[1-5][.)]\s+", line))
        if numbered_count >= 2:
            cut_index = index
            break
        if header_count >= 2:
            rest = "\n".join(lines[index + 1:index + 6])
            if (
                re.fullmatch(r"\s*(?:[a-z]\)\s*){2,}", line, re.IGNORECASE)
                or len(re.findall(r"(?m)^\s*[1-5][.)]\s+", rest)) >= 2
                or len(re.findall(r"(?<!\d)[1-5][.)]\s+", rest)) >= 2
            ):
                cut_index = index
                break
        if re.match(r"^\s*[a-z]\)\s*$", line, re.IGNORECASE):
            rest = "\n".join(lines[index + 1:index + 5])
            if len(re.findall(r"(?m)^\s*[1-5][.)]\s+", rest)) >= 2:
                cut_index = index
                break
    if cut_index is None:
        return text.strip()
    return "\n".join(lines[:cut_index]).strip()


def _clean_multi_blank_option_text(text: str) -> str:
    value = re.sub(r"\s+", " ", text or "").strip()
    value = re.sub(r"\s*(?:GRUPO\s+[IVX]+|COTA\w+|FIM)\b.*$", "", value, flags=re.IGNORECASE).strip()
    return value.rstrip(" .")


def _valid_multi_blank_blanks(blanks: Any) -> bool:
    if not isinstance(blanks, list) or len(blanks) < 2:
        return False
    for blank in blanks:
        if not isinstance(blank, dict):
            return False
        options = blank.get("options")
        if not isinstance(options, list) or len(options) < 2:
            return False
    return True


def _normalize_multi_blank_blanks(blanks: list[dict]) -> list[dict[str, Any]]:
    normalized: list[dict[str, Any]] = []
    for index, blank in enumerate(blanks):
        raw_number = str(blank.get("number") or blank.get("id") or blank.get("label") or "").strip()
        if not raw_number:
            raw_number = f"{chr(ord('a') + index)})"
        raw_number = raw_number.rstrip(".")
        if re.fullmatch(r"[a-zA-Z]", raw_number):
            raw_number = f"{raw_number.lower()})"
        options = []
        for option in blank.get("options") or []:
            if not isinstance(option, dict):
                continue
            letter = str(option.get("letter") or option.get("value") or "").strip()
            text = _clean_multi_blank_option_text(str(option.get("text") or option.get("label") or ""))
            if letter and text:
                options.append({"letter": letter, "text": text})
        normalized.append({"number": raw_number, "options": _dedupe_options(options)})
    return normalized


def _dedupe_options(options: list[dict[str, str]]) -> list[dict[str, str]]:
    clean: list[dict[str, str]] = []
    seen = set()
    for option in options:
        key = (str(option.get("letter") or ""), _normalized_text(str(option.get("text") or "")))
        if not key[0] or not key[1] or key in seen:
            continue
        seen.add(key)
        clean.append({"letter": key[0], "text": str(option.get("text") or "").strip()})
    return clean


def _infer_max_selections(text: str, options_count: int = 0) -> int | None:
    low = (text or "").lower()
    words = {
        "duas": 2,
        "dois": 2,
        "três": 3,
        "tres": 3,
        "quatro": 4,
    }
    for word, value in words.items():
        if re.search(rf"\b{word}\b", low):
            return value
    match = re.search(r"\b([2-4])\s+(?:afirmações|opções|letras)", low)
    if match:
        return int(match.group(1))
    # V/F classification question ("verdadeiras ou falsas") — students classify all options
    if re.search(r"\bv(erdadeiras?)?\b.*\bf(alsas?)?\b|\bverdadeir", low):
        if options_count >= 4:
            return max(2, options_count // 2)
    return None


def _asset_visual_path(asset: dict) -> str:
    if asset.get("type") == "embedded_image":
        rel = asset.get("relativePath")
        if isinstance(rel, str) and rel.startswith("assets/"):
            return rel
    crops = asset.get("crops") or {}
    for key in ("best", "visual", "context"):
        crop = crops.get(key) or {}
        rel = crop.get("relativePath")
        if isinstance(rel, str) and rel.startswith("assets/"):
            return rel
    crop = asset.get("crop") or {}
    rel = crop.get("relativePath") if isinstance(crop, dict) else None
    if isinstance(rel, str) and rel.startswith("assets/"):
        return rel
    rel = asset.get("relativePath")
    return rel if isinstance(rel, str) and rel.startswith("assets/") else ""


def _asset_visual_url(asset: dict) -> str:
    if asset.get("type") == "embedded_image":
        url = asset.get("url")
        if isinstance(url, str):
            return url
    crops = asset.get("crops") or {}
    for key in ("best", "visual", "context"):
        crop = crops.get(key) or {}
        url = crop.get("url")
        if isinstance(url, str):
            return url
    crop = asset.get("crop") or {}
    url = crop.get("url") if isinstance(crop, dict) else None
    if isinstance(url, str):
        return url
    url = asset.get("url")
    return url if isinstance(url, str) else ""


def _best_visual_asset_for_question(q: dict, assets: list[dict]) -> dict:
    page = q.get("sourcePage")
    same_page = [asset for asset in assets if asset.get("page") == page]
    candidates = same_page or assets
    text = _normalized_text(_question_prompt_text(q))
    if "cartoon" in text:
        embedded = [asset for asset in candidates if asset.get("type") == "embedded_image"]
        if embedded:
            return embedded[0]
        cartoon = [asset for asset in candidates if "cartoon" in _normalized_text(str(asset.get("description") or asset.get("label") or ""))]
        if cartoon:
            return cartoon[0]
    return candidates[0]


def _find_question_source_page(number: Any, extraction: dict | None) -> int | None:
    """Return the PDF page number where question *number* first appears.

    Uses the same page-scan logic as ``_extract_question_block_from_pages`` but
    returns only the page number so callers can populate ``sourcePage`` on
    recovered questions.
    """
    if number is None or not extraction:
        return None
    raw_number = str(number).strip()
    if not raw_number:
        return None
    pages = extraction.get("_processed_pages") or extraction.get("pages") or []
    pdf_page_text = _load_extraction_pdf_page_text(extraction)
    escaped = re.escape(raw_number)
    first_part = raw_number.split(".", 1)[0]
    start_pattern = rf"(?m)^\s*{escaped}\.\s+"
    if raw_number.endswith(".0"):
        start_pattern = rf"(?m)^\s*{re.escape(first_part)}\.\s+"
    for page in pages:
        if not isinstance(page, dict):
            continue
        try:
            page_num = int(page.get("page") or 0)
        except (TypeError, ValueError):
            page_num = 0
        text = (str(page.get("text") or "") or pdf_page_text.get(page_num, "")).replace("\x07", " ")
        if re.search(start_pattern, text):
            return page_num or None
    return None


def _extract_question_block_from_pages(number: Any, extraction: dict | None, require_options: bool = False) -> str:
    if number is None or not extraction:
        return ""
    raw_number = str(number).strip()
    if not raw_number:
        return ""
    pages = extraction.get("_processed_pages") or extraction.get("pages") or []
    pdf_page_text = _load_extraction_pdf_page_text(extraction)
    escaped = re.escape(raw_number)
    first_part = raw_number.split(".", 1)[0]
    try:
        next_number = str(int(first_part) + 1)
    except ValueError:
        next_number = ""

    start_pattern = rf"(?m)^\s*{escaped}\.\s+"
    if raw_number.endswith(".0"):
        start_pattern = rf"(?m)^\s*{re.escape(first_part)}\.\s+"

    for page in pages:
        if not isinstance(page, dict):
            continue
        try:
            page_num = int(page.get("page") or 0)
        except (TypeError, ValueError):
            page_num = 0
        text = (str(page.get("text") or "") or pdf_page_text.get(page_num, "")).replace("\x07", " ")
        start = re.search(start_pattern, text)
        if not start:
            continue
        tail = text[start.start():]
        end_match = re.search(
            rf"(?m)^\s*(?:{re.escape(next_number)}\.|GRUPO\s+[IVX]+\b|COTA\w+|FIM\b)",
            tail[start.end() - start.start():],
            re.IGNORECASE,
        )
        end = (start.end() - start.start()) + end_match.start() if end_match else len(tail)
        block = tail[:end].strip()
        if not require_options or _extract_letter_options(block):
            return block
    return ""


def _extract_group_i_b_block(extraction: dict | None) -> str:
    if not extraction:
        return ""
    pages = extraction.get("_processed_pages") or extraction.get("pages") or []
    for page in pages:
        if not isinstance(page, dict):
            continue
        text = str(page.get("text") or "").replace("\x07", " ")
        if not re.search(r"\bGRUPO\s+I\b", text, re.IGNORECASE) and "\nB\n" not in text:
            continue
        match = re.search(r"(?ims)^\s*B\s*$\s*(.+?)(?=^\s*(?:Observa\w*|GRUPO\s+II|COTA\w*|FIM)\b)", text)
        if match:
            return re.sub(r"\s+", " ", match.group(1)).strip()
    return ""


def _set_question_text(q: dict, text: str) -> None:
    for key in (
        "statement",
        "statementPlain",
        "statementLatex",
        "statementRaw",
        "statementFormatted",
        "statementPlainFormatted",
        "statementLatexFormatted",
        "rawText",
    ):
        q[key] = text
    q["sourceTextRaw"] = text


def _is_composition_prompt_legacy(text: str) -> bool:
    low = (text or "").lower()
    if _looks_like_composition_instructions_only(low):
        return False
    if (
        ("num texto" in low or "texto bem estruturado" in low)
        and ("duzent" in low or "200" in low or "cento e cinquenta" in low or "150" in low)
        and any(marker in low for marker in (
            "apresente uma reflexão",
            "desenvolva uma reflexão",
            "apreciação crítica",
            "texto de opinião",
            "fundamente o seu ponto de vista",
            "defenda um ponto de vista",
        ))
    ):
        return True
    return (
        ("num texto" in low or "texto bem estruturado" in low or "elabore uma reflex" in low)
        and ("duzent" in low or "200" in low or "cento e cinquenta" in low or "150" in low)
        and (
            "defenda uma perspetiva" in low
            or "defenda uma perspectiva" in low
            or "elabore uma reflex" in low
            or "fundamente o seu ponto de vista" in low
            or "apresente uma reflexão" in low
            or "apresente uma reflexao" in low
            or "desenvolva uma reflexão" in low
            or "desenvolva uma reflexao" in low
            or "apreciação crítica" in low
            or "apreciacao critica" in low
            or "texto de opinião" in low
            or "texto de opiniao" in low
        )
    )


def _looks_like_composition_instructions_only_legacy(text: str) -> bool:
    low = (text or "").lower().strip()
    if low.startswith("1. para efeitos de contagem") or low.startswith("para efeitos de contagem"):
        return True
    return (
        "para efeitos de contagem" in low
        and ("desvio dos limites" in low or "extens" in low)
        and not any(marker in low for marker in (
            "elabore uma reflex",
            "defenda uma perspetiva",
            "defenda uma perspectiva",
            "texto de opinião",
            "texto de opiniao",
            "fundamente o seu ponto de vista",
        ))
    )


def _plain_match_text(text: str) -> str:
    plain = unicodedata.normalize("NFKD", text or "")
    plain = "".join(ch for ch in plain if not unicodedata.combining(ch))
    plain = (
        plain.replace("Ã£", "a")
        .replace("Ã§", "c")
        .replace("Ã­", "i")
        .replace("Ãµ", "o")
        .replace("Ã©", "e")
        .replace("Ãª", "e")
        .replace("Ã¡", "a")
        .replace("Ã³", "o")
    )
    return plain.lower()


def _is_composition_prompt(text: str) -> bool:
    low = _plain_match_text(text)
    if _looks_like_composition_instructions_only(text):
        return False
    # Condition 1: the prompt asks the student to WRITE a text/reflection. The exact
    # wording varies by year ("Num texto…", "Escreva um texto…", "Redija…",
    # "apresente uma reflexão…"), so accept any of the common openers.
    writes_text = any(opener in low for opener in (
        "num texto",
        "texto bem estruturado",
        "escreva um texto",
        "redija um texto",
        "elabore um texto",
        "elabore uma reflex",
        "apresente uma reflex",
        "desenvolva uma reflex",
        "produza um texto",
    ))
    # Condition 2: an explicit length requirement (word count).
    has_length = any(marker in low for marker in (
        "duzent", "200", "cento e cinquenta", "150", "trezent", "300",
    ))
    # Condition 3: an argumentation / opinion marker.
    has_marker = any(marker in low for marker in (
        "defenda uma perspetiva",
        "defenda uma perspectiva",
        "defenda um ponto de vista",
        "elabore uma reflex",
        "fundamente o seu ponto de vista",
        "apresente uma reflexao",
        "desenvolva uma reflexao",
        "reflexao sobre",
        "apreciacao critica",
        "texto de opiniao",
        "ponto de vista",
    ))
    return writes_text and has_length and has_marker


def _looks_like_composition_instructions_only(text: str) -> bool:
    low = _plain_match_text(text).strip()
    if low.startswith("1. para efeitos de contagem") or low.startswith("para efeitos de contagem"):
        return True
    return (
        "para efeitos de contagem" in low
        and ("desvio dos limites" in low or "extens" in low)
        and not any(marker in low for marker in (
            "elabore uma reflex",
            "defenda uma perspetiva",
            "defenda uma perspectiva",
            "texto de opiniao",
            "fundamente o seu ponto de vista",
            "apresente uma reflexao",
            "desenvolva uma reflexao",
        ))
    )


def _is_observation_artifact(q: dict) -> bool:
    text = _question_prompt_text(q).lower().strip()
    return (
        _looks_like_composition_instructions_only(text)
        or text.startswith("1. para efeitos de contagem")
        or text.startswith("2. relativamente ao desvio")
        or ("extensão inferior a oitenta palavras" in text and "num texto" not in text)
        or ("extensao inferior a oitenta palavras" in text and "num texto" not in text)
    )


def _looks_like_scoring_text(text: str) -> bool:
    low = (text or "").lower()
    return ("cotação" in low or "cotacoes" in low or "cotações" in low or "pontos" in low) and "grupo" in low


def _has_scoring_heading(text: str) -> bool:
    return any(line.strip().upper().startswith("COTA") for line in (text or "").splitlines())


def _find_scoring_heading_index(text: str) -> int:
    offset = 0
    for line in (text or "").splitlines(keepends=True):
        clean = line.strip().upper()
        if clean.startswith("COTA") and "PONTOS" not in clean and len(clean) <= 20:
            return offset + line.index(line.lstrip())
        offset += len(line)
    return -1


def _is_scoring_artifact_text(text: str) -> bool:
    if not text:
        return False
    return bool(re.fullmatch(r"(?:\d{1,2}\.?\s*\.{5,}\s*\d{1,3}\s+pontos?\s*)+", text))


def _extract_min_words(text: str) -> int | None:
    match = re.search(r"mínimo\s+de\s+(\w+|\d+)", text, re.IGNORECASE)
    if not match:
        return None
    raw = match.group(1)
    if raw.isdigit():
        return int(raw)
    words = {"cem": 100, "cento": 100, "duzentas": 200, "duzentos": 200, "trezentas": 300, "trezentos": 300}
    return words.get(raw.lower())


_TEXT_KEYS = (
    "statement",
    "statementPlain",
    "statementLatex",
    "statementRaw",
    "statementFormatted",
    "statementPlainFormatted",
    "statementLatexFormatted",
    "rawText",
    "sourceTextRaw",
)
