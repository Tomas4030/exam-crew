"""Detect repeated standard and accessible exam copies in one PDF."""
from __future__ import annotations

import re
import unicodedata
from typing import Any


_EXAM_HEADER = re.compile(r"^\s*Prova\s+([^\n|•]+)", re.IGNORECASE | re.MULTILINE)
_EXAM_VERSION = re.compile(r"\bV\s*(\d+)\s*/\s*(\d+)\b", re.IGNORECASE)
_ALTERNATE_SUFFIX = re.compile(
    # IAVE sometimes labels the accessible copy as ``/El15-SFI`` (rather
    # than the shorter ``/SFI``).  Treat every slash suffix ending in SFI as
    # an alternate copy so its questions and scoring table are not appended to
    # the standard exam.
    r"/(?:adp[- ]?br|br|braille|sfi|sem[- ]?figuras|[a-z0-9]+[- ]?sfi)\b",
    re.IGNORECASE,
)
_QUESTION_START = re.compile(r"(?m)^\s*(?:[✱*❋]\s*)?\d{1,2}\.\s+\S")


def _header_version(page: dict[str, Any]) -> tuple[str, bool] | None:
    details = _header_details(page)
    if not details:
        return None
    identity, is_alternate, _version = details
    return identity, is_alternate


def _header_details(page: dict[str, Any]) -> tuple[str, bool, str | None] | None:
    """Return the shared exam identity, accessibility marker, and printed version."""
    text = str(page.get("text") or "")
    headers = list(_EXAM_HEADER.finditer(text))
    if not headers:
        return None
    match = next((
        candidate for candidate in headers
        if _EXAM_VERSION.search(candidate.group(1))
        or _ALTERNATE_SUFFIX.search(candidate.group(1))
    ), headers[0])

    label = match.group(1).strip()
    is_alternate = bool(_ALTERNATE_SUFFIX.search(label))
    version_match = _EXAM_VERSION.search(label)
    version = f"V{version_match.group(1)}/{version_match.group(2)}" if version_match else None
    base_label = _ALTERNATE_SUFFIX.sub("", label)
    base_label = _EXAM_VERSION.sub("", base_label)
    folded = unicodedata.normalize("NFKD", base_label.casefold())
    ascii_label = "".join(char for char in folded if not unicodedata.combining(char))
    identity = re.sub(r"[^a-z0-9]+", "", ascii_label)
    return identity, is_alternate, version


def find_duplicate_version_pages(pages: list[dict[str, Any]]) -> list[int]:
    """Keep one standard version when a PDF contains multiple copies of an exam.

    Portuguese exam PDFs sometimes append a complete V2/2 copy after V1/2.
    Both copies carry the same exam code and phase, so number-only extraction
    creates duplicate questions and cotations. Prefer the lowest numbered
    printed version, normally V1/2, but keep a lone V2/2 exam intact.
    """
    all_pages: dict[tuple[str, str], list[int]] = {}
    question_pages: dict[tuple[str, str], list[int]] = {}

    for page in pages:
        page_number = page.get("page")
        if not isinstance(page_number, int):
            continue
        details = _header_details(page)
        if not details:
            continue
        identity, is_alternate, version = details
        if is_alternate or not identity or not version:
            continue
        key = (identity, version)
        all_pages.setdefault(key, []).append(page_number)
        if _QUESTION_START.search(str(page.get("text") or "")):
            question_pages.setdefault(key, []).append(page_number)

    versions_by_identity: dict[str, list[str]] = {}
    for identity, version in question_pages:
        versions_by_identity.setdefault(identity, []).append(version)

    duplicates: set[int] = set()
    for identity, versions in versions_by_identity.items():
        versions = list(dict.fromkeys(versions))
        if len(versions) < 2:
            continue

        def keep_order(version: str) -> tuple[int, int]:
            match = _EXAM_VERSION.fullmatch(version)
            number = int(match.group(1)) if match else 999
            first_question_page = min(question_pages.get((identity, version)) or [10**9])
            return number, first_question_page

        kept_version = min(versions, key=keep_order)
        for version in versions:
            if version == kept_version:
                continue
            duplicates.update(all_pages.get((identity, version), []))
            first_version_page = min(all_pages.get((identity, version), []) or [0])
            preceding_page = first_version_page - 1
            preceding = next((page for page in pages if page.get("page") == preceding_page), None)
            if preceding:
                preceding_text = str(preceding.get("text") or "")
                if (
                    "versão da prova" in preceding_text.casefold()
                    and not _EXAM_HEADER.search(preceding_text)
                    and not _QUESTION_START.search(preceding_text)
                ):
                    duplicates.add(preceding_page)

    return sorted(duplicates)


def find_accessible_duplicate_pages(pages: list[dict[str, Any]]) -> list[int]:
    """Return pages belonging to an appended alternate copy when a normal copy
    of the same exam is also present.

    The exam code/phase printed in the footer is identical between copies; the
    accessible edition adds a suffix such as ``/Br`` or ``/Adp-Br``. A PDF that
    contains only the accessible edition is kept intact.
    """
    regular_question_pages: dict[str, list[int]] = {}
    alternate_pages: dict[str, list[int]] = {}

    for page in pages:
        page_number = page.get("page")
        if not isinstance(page_number, int):
            continue
        text = str(page.get("text") or "")
        version = _header_version(page)
        if not version:
            continue
        identity, is_alternate = version
        if not identity:
            continue
        if is_alternate:
            alternate_pages.setdefault(identity, []).append(page_number)
        elif _QUESTION_START.search(text):
            regular_question_pages.setdefault(identity, []).append(page_number)

    duplicates: set[int] = set()
    for identity, alt_page_numbers in alternate_pages.items():
        # A matching cover/header alone is not proof that the regular exam is
        # present. Require at least one actual numbered-question page first.
        normal_page_numbers = regular_question_pages.get(identity) or []
        if not normal_page_numbers:
            continue
        first_normal = min(normal_page_numbers)
        duplicates.update(page for page in alt_page_numbers if page > first_normal)

    return sorted(duplicates)
