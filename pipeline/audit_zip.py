"""One-off audit: compare exported exam ZIP against the official exam PDFs.

For each exam folder in the ZIP:
  - parse the official PDF (native text) for question numbers + scoring table
  - check extracted questions: missing/extra/duplicate numbers, points vs the
    official cotações table, statement text present in the PDF, image refs
    that resolve to assets actually present in the ZIP
Outputs a JSON report (audit_zip_report.json) consumed manually.
"""
from __future__ import annotations

import json
import re
import sys
import unicodedata
import zipfile
from collections import defaultdict
from pathlib import Path

import fitz  # PyMuPDF

ZIP_PATH = Path(r"C:\Users\tigas\Downloads\SelectedExams_20260612_36.zip")
UPLOADS = Path(__file__).resolve().parent.parent / "data" / "uploads"
OUT_PATH = Path(__file__).resolve().parent / "audit_zip_report.json"

sys.stdout.reconfigure(encoding="utf-8", errors="replace")


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", s or "")
    s = "".join(c for c in s if not unicodedata.combining(c))
    s = s.lower()
    s = re.sub(r"[^a-z0-9]+", "", s)
    return s


def pdf_text(pdf_path: Path) -> tuple[str, list[str], bool]:
    """Return (full_text, per_page_texts, native_text_ok)."""
    doc = fitz.open(pdf_path)
    pages = [doc[i].get_text() for i in range(doc.page_count)]
    full = "\n".join(pages)
    # Heuristic: corrupted cmaps yield few real words.
    letters = sum(1 for c in full if c.isalpha())
    ok = letters > 800 and "que" in full.lower()
    return full, pages, ok


_COTACOES_ITEM = re.compile(r"(?m)^\s*(\d{1,2})\.?\s*[. \t]*\.{0,80}\s*(\d{1,3})\s*(?:pontos)?\s*$")


def parse_official_scoring(pages: list[str]) -> dict[str, dict[str, int]]:
    """Best-effort parse of the COTAÇÕES table: group -> {item: points}."""
    # find pages mentioning COTAÇÕES (usually the last)
    idxs = [i for i, p in enumerate(pages) if "COTAÇÕES" in p.upper() or "COTACOES" in norm(p).upper()]
    result: dict[str, dict[str, int]] = {}
    if not idxs:
        return result
    text = "\n".join(pages[i] for i in idxs)
    group = ""
    for line in text.splitlines():
        u = line.strip()
        gm = re.match(r"^GRUPO\s+(I{1,3})\b", u, re.IGNORECASE)
        if gm:
            group = {"I": "grupo_i", "II": "grupo_ii", "III": "grupo_iii"}[gm.group(1).upper()]
            result.setdefault(group, {})
            continue
        m = re.match(r"^(\d{1,2})\.?\s*[.… \t]*?(\d{1,3})\s*(?:pontos)?\s*$", u)
        if m and group:
            item, pts = m.group(1), int(m.group(2))
            if 1 <= int(item) <= 20 and 1 <= pts <= 200:
                result[group][item] = pts
    return result


def audit_exam(zf: zipfile.ZipFile, folder: str, pdf_path: Path) -> dict:
    issues: list[str] = []
    data = json.loads(zf.read(f"{folder}/exam.json").decode("utf-8"))
    # paths relative to the exam folder, e.g. "assets/sources/x.png"
    zip_assets = {n.split("/", 1)[1] for n in zf.namelist() if n.startswith(f"{folder}/assets/")}

    questions = [q for q in data.get("questions") or [] if isinstance(q, dict)]
    parents = {q.get("parentQuestion") for q in questions if q.get("parentQuestion")}
    leaves = [q for q in questions if not q.get("isGroup") and q.get("questionId") not in parents]

    full, pages, native_ok = pdf_text(pdf_path)
    nfull = norm(full)

    # ---- duplicates --------------------------------------------------------
    seen: dict[tuple[str, str], list[str]] = defaultdict(list)
    for q in leaves:
        seen[(str(q.get("groupId") or ""), str(q.get("number") or ""))].append(q.get("questionId"))
    for (g, n), qids in seen.items():
        if len(qids) > 1:
            issues.append(f"DUPLICADO: grupo={g or '—'} nº{n} aparece {len(qids)}x ({', '.join(qids)})")

    # duplicate statement content
    stmts: dict[str, list[str]] = defaultdict(list)
    for q in leaves:
        key = norm(str(q.get("statement") or ""))[:120]
        if len(key) > 40:
            stmts[key].append(q.get("questionId"))
    for key, qids in stmts.items():
        if len(qids) > 1:
            issues.append(f"CONTEUDO DUPLICADO: {len(qids)} perguntas com o mesmo enunciado ({', '.join(qids)})")

    # ---- points ------------------------------------------------------------
    missing_pts = [str(q.get("number")) for q in leaves if not q.get("points")]
    if missing_pts:
        issues.append(f"SEM PONTOS: perguntas {missing_pts}")
    total = sum(int(q.get("points") or 0) for q in leaves)

    official = parse_official_scoring(pages) if native_ok else {}
    pts_mismatch = []
    for q in leaves:
        g = str(q.get("groupId") or "")
        n = str(q.get("number") or "").rstrip(".")
        if g in official and n in official[g]:
            if int(q.get("points") or 0) != official[g][n]:
                pts_mismatch.append(f"{g} nº{n}: zip={q.get('points')} vs oficial={official[g][n]}")
    if pts_mismatch:
        issues.append("PONTOS DIFERENTES DA TABELA OFICIAL: " + "; ".join(pts_mismatch))

    # official items missing from extraction
    extracted_nums = {(str(q.get("groupId") or ""), str(q.get("number") or "").rstrip(".")) for q in leaves}
    missing_items = []
    for g, items in official.items():
        for n in items:
            # sub-numbered child questions cover parent items like "7" via "7.1"
            if (g, n) not in extracted_nums and not any(
                gg == g and nn.startswith(f"{n}.") for gg, nn in extracted_nums
            ):
                missing_items.append(f"{g} nº{n} ({items[n]} pts)")
    if missing_items:
        issues.append("ITENS OFICIAIS EM FALTA NO ZIP: " + "; ".join(missing_items))

    # ---- statements present in PDF (hallucination check) -------------------
    not_in_pdf = []
    if native_ok:
        for q in leaves:
            stmt = norm(str(q.get("statement") or ""))
            if len(stmt) < 30:
                continue
            probe = stmt[:48]
            if probe not in nfull and stmt[10:58] not in nfull:
                not_in_pdf.append(str(q.get("number")))
    if not_in_pdf:
        issues.append(f"ENUNCIADO NAO ENCONTRADO NO PDF (possivel reescrita/alucinacao): nº {not_in_pdf}")

    # ---- image integrity ----------------------------------------------------
    bad_media = []
    for q in leaves:
        for m in q.get("media") or []:
            rel = (m.get("relativePath") or "").replace("\\", "/")
            url = m.get("url") or ""
            ref = rel or ("assets/" + url.split("/assets/")[-1] if "/assets/" in url else "")
            if not ref.startswith("assets/"):
                ref = f"assets/{ref}" if ref else ""
            if ref and ref not in zip_assets:
                bad_media.append(f"nº{q.get('number')}: {ref}")
    if bad_media:
        issues.append("MEDIA REFERENCIADA MAS AUSENTE DO ZIP: " + "; ".join(bad_media))

    # text sources without image (the 'sempre img' requirement)
    srcs_no_img = []
    for s in data.get("sources") or []:
        crops = s.get("crops") or {}
        has_img = any((crops.get(k) or {}).get("relativePath") or (crops.get(k) or {}).get("url") for k in crops)
        if not has_img:
            srcs_no_img.append(s.get("sourceId"))
    if srcs_no_img:
        issues.append(f"TEXTO DE APOIO SEM IMAGEM (cai para texto): {srcs_no_img}")

    # source crop files actually in zip
    missing_src_files = []
    for s in data.get("sources") or []:
        for k, c in (s.get("crops") or {}).items():
            rel = ((c or {}).get("relativePath") or "").replace("\\", "/")
            if rel and not rel.startswith("assets/"):
                rel = f"assets/{rel}"
            if rel and rel not in zip_assets:
                missing_src_files.append(f"{s.get('sourceId')}:{k}:{rel}")
    if missing_src_files:
        issues.append("FICHEIRO DE CROP EM FALTA NO ZIP: " + "; ".join(missing_src_files))

    # questions that reference a source that doesn't exist
    src_ids = {s.get("sourceId") for s in data.get("sources") or []}
    bad_refs = [
        f"nº{q.get('number')}→{r.get('sourceId')}"
        for q in leaves for r in (q.get("sourceRefs") or [])
        if r.get("sourceId") and r.get("sourceId") not in src_ids
    ]
    if bad_refs:
        issues.append("REFERENCIA A FONTE INEXISTENTE: " + "; ".join(bad_refs))

    # ---- MC structure -------------------------------------------------------
    bad_mc = []
    for q in leaves:
        if q.get("type") in ("multiple_choice", "multi_select"):
            opts = [o for o in q.get("options") or [] if (o.get("text") or o.get("imageUrl"))]
            if len(opts) < 3:
                bad_mc.append(f"nº{q.get('number')} ({len(opts)} opções)")
    if bad_mc:
        issues.append("ESCOLHA MULTIPLA COM OPCOES INSUFICIENTES: " + "; ".join(bad_mc))

    audit_meta = ((data.get("metadata") or {}).get("portugueseAudit") or {})
    return {
        "folder": folder,
        "pdf": pdf_path.name,
        "nativeTextOk": native_ok,
        "leafQuestions": len(leaves),
        "totalPoints": total,
        "officialItems": sum(len(v) for v in official.values()),
        "pipelineAuditVerdict": audit_meta.get("verdict"),
        "processingStatus": data.get("processingStatus"),
        "issues": issues,
    }


def main() -> None:
    zf = zipfile.ZipFile(ZIP_PATH)
    folders = sorted({n.split("/")[0] for n in zf.namelist()})
    uploads = {p.name: p for p in UPLOADS.glob("exam_*.pdf")}
    report = []
    for folder in folders:
        suffix = folder.rsplit("_", 1)[1]
        pdf = next((p for name, p in uploads.items() if name.endswith(f"_{suffix}.pdf")), None)
        if pdf is None:
            report.append({"folder": folder, "issues": ["PDF oficial não encontrado em uploads"]})
            continue
        try:
            entry = audit_exam(zf, folder, pdf)
        except Exception as exc:
            entry = {"folder": folder, "issues": [f"ERRO DE AUDITORIA: {type(exc).__name__}: {exc}"]}
        report.append(entry)
        flag = "⚠" if entry.get("issues") else "✓"
        print(f"{flag} {folder}: {len(entry.get('issues') or [])} issue(s)")

    OUT_PATH.write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
    n_issues = sum(len(e.get("issues") or []) for e in report)
    print(f"\n{len(report)} exames auditados, {n_issues} issues -> {OUT_PATH.name}")


if __name__ == "__main__":
    main()
