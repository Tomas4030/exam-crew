"""Whole-exam engine: one model call sees every page (image + native text) and
returns the full exam structure; code then verifies it against the PDF, retries
once with feedback if the checks fail, crops the figures the model located and
maps everything to the ExamOutput shape the web app and criteria read.

Selected by EXAM_ENGINE (default "whole_exam"; "legacy" uses the old crew).
"""
from __future__ import annotations

import base64
import io
import json
import re
import shutil
from pathlib import Path

import fitz
from PIL import Image, ImageStat

from ..config import OPENROUTER_MODEL, OPENROUTER_REASONING
from ..tools.vision_tool import _post_with_retries, _parse_json
from ..utils.progress import report_progress
from ..utils.token_usage import record_usage
from . import cotacoes

RENDER_DPI = 150
CROP_DPI = 200

PROMPT = """És um sistema que digitaliza Exames Nacionais portugueses (IAVE) para um banco de perguntas de quiz.
Recebes TODAS as páginas do exame como imagens, e o texto nativo extraído do PDF de cada página
(o texto nativo é exato nas palavras mas pode ter fórmulas partidas; as imagens mostram o layout real).

Devolve UM objeto JSON com a estrutura completa do exame:

{
  "metadata": {"subject": "...", "examCode": "635", "year": "2023", "phase": "1.ª Fase", "version": null,
               "durationMinutes": 150, "totalPoints": 200,
               "scoringRule": "texto curto se houver itens opcionais (ex: 'dos itens X, contam os 3 com melhor pontuação')"},
  "groups": [{"id": "grupo_i", "label": "GRUPO I", "intro": "texto introdutório partilhado ou null"}],
  "sources": [{"id": "texto_a", "label": "Texto A / Documento 1 / Figura 1 / Tabela 1", "kind": "text|figure|table|graph|map|document",
               "page": 2, "bbox": [x0, y0, x1, y1], "text": "texto integral se for texto de apoio, senão null",
               "description": "descrição curta se for imagem"}],
  "questions": [
    {"id": "grupo_ii.1.2", "group": "grupo_ii", "number": "1.2", "parent": "1",
     "type": "multiple_choice|multi_select|true_false|matching|ordering|fill_blank|short_answer|open_answer|calculation|proof|essay",
     "statement": "enunciado EXATO, palavra a palavra; matemática em LaTeX entre $...$",
     "options": [{"letter": "A", "text": "...", "page": null, "bbox": null}],
     "points": 15, "mandatory": true,
     "sourceRefs": ["texto_a"],
     "page": 6}
  ]
}

Regras:
- "questions" contém APENAS itens a que o aluno responde (folhas). Um número que só agrupa alíneas
  (ex: "1." com 1.1 e 1.2) NÃO é um item: o texto comum vai para o statement de cada alínea ou para o intro do grupo.
  Alíneas a), b), c) dentro de um item numerado (ex: "6. a) ... b) ...") NÃO são itens separados: são um só item "6"
  com as alíneas no statement.
- Ids únicos. Se a numeração recomeça em cada GRUPO (exames antigos), o grupo faz parte do id.
  "group" é o id do grupo (grupo_i, grupo_ii, ...) ou null se a prova não tiver grupos.
- Se o PDF tiver uma segunda cópia da prova (versão de acessibilidade "SFI", entrelinha 1,5, versão 2),
  extrai só a primeira cópia; ignora formulários, capa, instruções e páginas em branco.
- Pontos: lê da tabela de COTAÇÕES. Se a tabela disser "1. a 8. ... (8 × 5 pontos)", cada item vale 5.
  Itens opcionais (contam só os melhores N) têm mandatory=false.
- Opções: copia todas (A, B, C, D, ... ou I, II, III ...). Em itens de associar/ordenar, põe as colunas/elementos em "options".
  Completar um texto escolhendo uma opção para cada espaço ("(a) (1) (2) (3)", "selecione a opção adequada a cada
  espaço") é type "fill_blank", não "multiple_choice": multiple_choice é só uma resposta entre as opções.
  Se uma opção for uma imagem/gráfico/esquema (sem texto), dá "page" e "bbox" dessa opção e põe em "text" uma descrição curta.
- sources: todas as figuras, gráficos, tabelas, documentos e textos de apoio que as perguntas usam. bbox em
  coordenadas normalizadas 0-1000 da imagem dessa página (x0,y0 canto superior esquerdo; x1,y1 inferior direito),
  apertado à figura/tabela incluindo a legenda. Liga cada pergunta às fontes que usa em sourceRefs.
- Não inventes nada. Não resumas enunciados. Não acrescentes notas, paráfrases ou descrições tuas ao
  "statement": instruções do PDF (ex: "Resolva os itens 2.1. e 2.2. sem recorrer à calculadora") copiam-se
  palavra a palavra. Responde só com o JSON."""

ROMAN = {"i": 1, "ii": 2, "iii": 3, "iv": 4, "v": 5, "vi": 6, "vii": 7, "viii": 8}
VISUAL_KINDS = {"figure", "table", "graph", "map", "image", "diagram", "document"}


# ── Model call ─────────────────────────────────────────────────────────────

def _page_jpeg_b64(page: fitz.Page) -> str:
    pix = page.get_pixmap(dpi=RENDER_DPI)
    img = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=82)
    return base64.b64encode(buf.getvalue()).decode()


def _exam_content(doc: fitz.Document, source_url: str) -> list[dict]:
    content = [{"type": "text", "text": PROMPT + (f"\n\nURL de origem do PDF: {source_url}" if source_url else "")}]
    for i, page in enumerate(doc, start=1):
        content.append({"type": "text", "text": f"\n=== PÁGINA {i} — texto nativo ===\n{page.get_text()}"})
        content.append({"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{_page_jpeg_b64(page)}"}})
    return content


def _call(messages: list[dict]) -> tuple[dict | None, str | None]:
    payload = {
        "model": OPENROUTER_MODEL,
        "messages": messages,
        "max_tokens": 60000,
        "temperature": 0.05,
        "response_format": {"type": "json_object"},
        "reasoning": {"enabled": False} if OPENROUTER_REASONING == "off" else {"effort": OPENROUTER_REASONING},
    }
    data = _post_with_retries(payload, timeout=1200)
    if not data:
        return None, None
    record_usage(data, OPENROUTER_MODEL)
    choice = data["choices"][0]
    raw = choice["message"].get("content") or ""
    exam = _parse_json(raw)
    return (exam if isinstance(exam, dict) and exam.get("questions") else None), choice.get("finish_reason")


# ── Deterministic checks ───────────────────────────────────────────────────

def _words(s: str) -> list[str]:
    # Math is checked visually, not against the PDF text (PDF math is fragmented):
    # drop $$...$$ / $...$ spans and LaTeX commands, keep the prose words.
    s = re.sub(r"\$\$.*?\$\$", " ", s or "", flags=re.S)
    s = re.sub(r"\$[^$]*\$", " ", s)
    s = re.sub(r"\\[a-zA-Z]+", " ", s)
    return re.findall(r"[a-zà-ú]{4,}", s.lower())


def _statement_in_pdf(stmt: str, pdf_words: set[str]) -> float:
    """Share of the statement's prose words (4+ letters) that exist in the PDF text.
    Word-level, because inline math variables split letter runs differently in the PDF."""
    w = _words(stmt)
    return 1.0 if not w else sum(x in pdf_words for x in w) / len(w)


def verify(doc: fitz.Document, exam: dict) -> list[str]:
    """Problems found in the model's answer, phrased so they can be fed back to it."""
    # Plain tokenizing for the PDF: its text may hold literal "$" (e.g. currency), and
    # the math stripping in _words would then erase the prose between two of them.
    pdf_letters = set(re.findall(r"[a-zà-ú]{4,}", " ".join(p.get_text() for p in doc).lower()))
    qs = exam.get("questions") or []
    ids = [q.get("id") for q in qs]
    src_ids = {s.get("id") for s in exam.get("sources") or []}
    problems = []
    dup = sorted({str(i) for i in ids if ids.count(i) > 1})
    if dup:
        problems.append(f"ids repetidos: {dup}")
    nopts = [q.get("id") for q in qs if not isinstance(q.get("points"), (int, float))]
    if nopts:
        problems.append(f"itens sem pontos (ver tabela de COTAÇÕES): {nopts}")
    broken = sorted({str(r) for q in qs for r in (q.get("sourceRefs") or []) if r not in src_ids})
    if broken:
        problems.append(f"sourceRefs que não existem em sources: {broken}")
    mc = [q.get("id") for q in qs if q.get("type") in ("multiple_choice", "multi_select") and len(q.get("options") or []) < 2]
    if mc:
        problems.append(f"itens de escolha múltipla sem opções: {mc}")
    low = [q.get("id") for q in qs if _statement_in_pdf(q.get("statement", ""), pdf_letters) < 0.8]
    if low:
        problems.append(f"enunciados que não correspondem ao texto do PDF (copia palavra a palavra): {low}")
    boxes = [(s.get("id"), s.get("bbox")) for s in exam.get("sources") or []]
    boxes += [(f'{q.get("id")}:{o.get("letter")}', o.get("bbox")) for q in qs for o in q.get("options") or []]
    off = [name for name, b in boxes if isinstance(b, list) and b and not _bbox_ok(b)]
    if off:
        problems.append(f"bbox fora da escala 0-1000 (x e y são ambos 0-1000 da largura/altura da página): {off}")
    total = (exam.get("metadata") or {}).get("totalPoints")
    all_mandatory = all(q.get("mandatory", True) is not False for q in qs)
    pts = sum(q["points"] for q in qs if isinstance(q.get("points"), (int, float)))
    if all_mandatory and isinstance(total, (int, float)) and not nopts and pts != total:
        problems.append(f"a soma dos pontos ({pts:g}) não dá o total da prova ({total:g}); "
                        "confirma a tabela de COTAÇÕES, itens em falta ou itens opcionais (mandatory=false)")
    return problems


def extract(doc: fitz.Document, source_url: str) -> tuple[dict, list[str]]:
    """One call, plus one corrective call if the deterministic checks fail."""
    messages = [{"role": "user", "content": _exam_content(doc, source_url)}]
    report_progress("vision", f"Whole-exam extraction: {doc.page_count} pages in one call ({OPENROUTER_MODEL})")
    exam, finish = _call(messages)
    if not exam:
        report_progress("retry", f"No valid JSON (finish={finish}); retrying once")
        exam, finish = _call(messages)
        if not exam:
            raise RuntimeError(f"whole_exam: model returned no valid JSON (finish={finish})")
    # The COTAÇÕES table, read deterministically, overrides the model's points/optional flags.
    table = cotacoes.parse([p.get_text() for p in doc]) or cotacoes.parse_positional(doc)
    exam["_pointsFromTable"] = cotacoes.apply(exam["questions"], table)
    problems = verify(doc, exam)
    if not problems:
        return exam, []

    report_progress("retry", f"Self-check found {len(problems)} problem(s); asking for a corrected JSON")
    messages += [
        {"role": "assistant", "content": json.dumps(exam, ensure_ascii=False)},
        {"role": "user", "content": "A verificação automática encontrou estes problemas:\n- " + "\n- ".join(problems)
         + "\nRevê as páginas e devolve o JSON COMPLETO corrigido (mesmo formato, todas as perguntas)."},
    ]
    fixed, _ = _call(messages)
    if fixed:
        fixed["_pointsFromTable"] = cotacoes.apply(fixed["questions"], table)
        fixed_problems = verify(doc, fixed)
        if len(fixed_problems) <= len(problems):
            return fixed, fixed_problems
    return exam, problems


# ── Crops ──────────────────────────────────────────────────────────────────

def _snap(page: fitz.Page, clip: fitz.Rect) -> fitz.Rect:
    """Tighten/extend the model's bbox to the drawings, images and text blocks mostly inside it."""
    page_area = page.rect.width * page.rect.height
    rects = [fitz.Rect(d["rect"]) for d in page.get_drawings()]
    rects += [fitz.Rect(i["bbox"]) for i in page.get_image_info()]
    rects += [fitz.Rect(b[:4]) for b in page.get_text("blocks") if not _FOOTER.search(b[4])]
    hit = [r for r in rects if 0 < r.get_area() < 0.5 * page_area and (r & clip).get_area() >= 0.6 * r.get_area()]
    if not hit:
        return clip
    u = fitz.Rect(hit[0])
    for r in hit[1:]:
        u |= r
    return (u + (-4, -4, 4, 4)) & page.rect


_FOOTER = re.compile(r"Prova\s+\d{3}|P[aá]gina\s+\d+\s*/", re.I)
_CAPTION = re.compile(r"(fig(?:ura|\.)?|tabela|gr[aá]fico|mapa|quadro|esquema)\s*(\d+)", re.I)
_CELL = 3  # points per grid cell when looking for ink


def _ink_blobs(page: fitz.Page, blank: list[fitz.Rect]) -> list[fitz.Rect]:
    """Bounding boxes of connected ink on the rendered page, with the `blank` areas (prose lines,
    captions) erased. Rendering catches what get_drawings misses: shadings, bare line segments, images."""
    pix = page.get_pixmap(dpi=72, colorspace=fitz.csGRAY, alpha=False)  # 1 px = 1 pt
    for r in blank:
        pix.set_rect(r.irect & pix.irect, (255,))
    im = Image.frombytes("L", (pix.width, pix.height), pix.samples).reduce(_CELL)
    gw, gh = im.size
    px = im.load()
    ink = {(x, y) for y in range(gh) for x in range(gw) if px[x, y] < 235}
    area = page.rect.width * page.rect.height
    blobs, seen = [], set()
    for start in ink:
        if start in seen:
            continue
        seen.add(start)
        stack, (x0, y0), (x1, y1) = [start], start, start
        while stack:
            x, y = stack.pop()
            x0, y0, x1, y1 = min(x0, x), min(y0, y), max(x1, x), max(y1, y)
            for dx in (-2, -1, 0, 1, 2):  # joins strokes up to ~one empty cell apart
                for dy in (-2, -1, 0, 1, 2):
                    n = (x + dx, y + dy)
                    if n in ink and n not in seen:
                        seen.add(n)
                        stack.append(n)
        r = fitz.Rect(x0 * _CELL, y0 * _CELL, (x1 + 1) * _CELL, (y1 + 1) * _CELL)
        if r.get_area() < 0.5 * area:
            blobs.append(r)
    return blobs


def _page_lines(page: fitz.Page) -> list[tuple[fitz.Rect, str]]:
    lines = [(fitz.Rect(l["bbox"]), "".join(s["text"] for s in l["spans"]).strip())
             for b in page.get_text("dict")["blocks"] for l in b.get("lines", [])]
    return [(r, t) for r, t in lines if t]


def _not_figure(t: str) -> bool:
    """Prose, captions and option letters: erased before looking for drawings, never grown into."""
    return len(t) > 14 or bool(_CAPTION.match(t)) or bool(re.fullmatch(r"\([A-H]\)", t))


def _blank(lines: list[tuple[fitz.Rect, str]]) -> list[fitz.Rect]:
    return [r for r, t in lines if _not_figure(t)]


def _inside(b: fitz.Rect, clip: fitz.Rect) -> float:
    """Share of the blob that the model's box covers."""
    return (b & clip).get_area() / max(b.get_area(), 1e-6)


def _anchor(page: fitz.Page, clip: fitz.Rect, label) -> fitz.Rect | None:
    """The model's box is often shifted off the figure, but its caption ("Figura 3", "Fig. 3",
    "Gráfico 1") is native text: crop the drawing that touches the caption instead. When a caption
    sits between two drawings (a grid of "Gráfico 1..4" titles), the one the model's box covers wins.
    None when there is no such caption + drawing on the page."""
    m = _CAPTION.match(str(label or "").strip())
    if not m:
        return None
    word = r"fig(?:ura|\.)?" if m.group(1).lower().startswith("fig") else m.group(1)
    cap_re = re.compile(rf"\s*{word}\s*{m.group(2)}(?!\d)", re.I)
    lines = _page_lines(page)
    caps = [r for r, t in lines if cap_re.match(t) and len(t) <= 90]
    if not caps:
        return None
    blobs = _ink_blobs(page, _blank(lines))
    best = None
    for cap in caps:
        cx = (cap.x0 + cap.x1) / 2
        for b in blobs:
            if b.width < 30 or b.height < 20 or not (b.x0 - 20 <= cx <= b.x1 + 20):
                continue
            gap = max(cap.y0 - b.y1, b.y0 - cap.y1)  # caption under or over the drawing (<0: inside it)
            if gap > 45:
                continue
            hit = (b & clip).get_area() if _inside(b, clip) >= 0.1 else 0
            score = (-hit, max(gap, 0), -b.get_area())
            if best is None or score < best[0]:
                best = (score, b, cap)
    if not best:
        return None
    _, u, cap = best
    return _grow(u, lines) | cap


def _blob_snap(page: fitz.Page, clip: fitz.Rect) -> fitz.Rect | None:
    """No caption: crop the whole drawing or picture the model's box mostly lands on (its box is often
    shifted or cut short, and on a page with several option graphs it overlaps the neighbours too)."""
    lines = _page_lines(page)
    blobs = _ink_blobs(page, _blank(lines))
    # Pictures count as one piece each: ink of two posters side by side would merge into one blob.
    imgs = [fitz.Rect(i["bbox"]) & page.rect for i in page.get_image_info()]
    big = [b for b in blobs + imgs if b.width >= 30 and b.height >= 20]
    if not big:
        return None
    # the piece the box covers most, weighted by how much of it the box holds (a table fully inside
    # beats a map whose top edge the box clips)
    best = max(big, key=lambda b: (b & clip).get_area() * _inside(b, clip))
    if _inside(best, clip) < 0.25:
        return None
    if best not in imgs and any((best & im).get_area() > 0.5 * im.get_area() for im in imgs if im.width >= 30):
        best = max((im for im in imgs if (best & im).get_area() > 0.5 * im.get_area()),
                   key=lambda im: (im & clip).get_area())  # a blob that swallowed pictures: take the picture
    u = fitz.Rect(best)
    for b in blobs + imgs:  # loose pieces of the same drawing, not a neighbour's caption that the box also covers
        if _inside(b, clip) >= 0.6 and (best + (-8, -8, 8, 8)).intersects(b) and not _cuts(b, best, imgs):
            u |= b
    # Keep what the box itself holds next to it (titles, sources, legends) unless that cuts into a neighbour.
    s = _snap(page, clip)
    if (s != clip and (u + (-15, -15, 15, 15)).intersects(s)
            and not any(not u.contains(b) and (b & s).get_area() > 0 and _inside(b, s) < 0.9 for b in big)):
        u |= s
    for _ in range(2):  # else at least the title/source/footnote lines stacked against it inside the box
        near = [r for r, t in lines if len(t) > 14 and not _FOOTER.search(t) and (r & clip).get_area() >= 0.3 * max(r.get_area(), 1e-6)
                and (u + (-20, -20, 20, 20)).intersects(r) and not u.contains(r)]
        if not near:
            break
        for r in near:
            u |= r
    return _grow(u, lines)


def _cuts(b: fitz.Rect, best: fitz.Rect, imgs: list[fitz.Rect]) -> bool:
    """b holds a picture other than the chosen one (two posters joined by their frames)."""
    return any(im != best and im.width >= 30 and (b & im).get_area() > 0.5 * im.get_area() for im in imgs)


def _grow(u: fitz.Rect, lines: list[tuple[fitz.Rect, str]]) -> fitz.Rect:
    u = fitz.Rect(u)
    # text inside (table cells, formulas), then short labels (axes, ticks, vertex names) right next to it
    for _ in range(3):
        grown = fitz.Rect(u)
        for r, t in lines:
            if _not_figure(t) and len(t) <= 14:  # a neighbour's caption or option letter
                continue
            near = (u + (-12, -12, 12, 12)).intersects(r)
            inside = (r & u).get_area() >= 0.6 * max(r.get_area(), 1e-6)
            if inside or (near and len(t) <= 14):
                grown |= r
        if grown == u:
            break
        u = grown
    return u


def _bbox_ok(bbox) -> bool:
    return (isinstance(bbox, list) and len(bbox) == 4 and all(isinstance(v, (int, float)) for v in bbox)
            and all(0 <= v <= 1000 for v in bbox))


def _crop(doc: fitz.Document, page_no, bbox, dest: Path, label=None) -> bool:
    # Out-of-scale boxes (the model sometimes measures y against the width, up to ~1400)
    # would be clipped to the page and crop the wrong thing, e.g. the footer.
    if not (_bbox_ok(bbox) and isinstance(page_no, int) and 1 <= page_no <= doc.page_count):
        return False
    page = doc[page_no - 1]
    w, h = page.rect.width, page.rect.height
    try:
        x0, y0, x1, y1 = [float(v) / 1000 for v in bbox]
    except (TypeError, ValueError):
        return False
    clip = fitz.Rect(x0 * w, y0 * h, x1 * w, y1 * h) & page.rect
    if clip.is_empty or clip.width < 20 or clip.height < 20:
        return False
    found = _anchor(page, clip, label) or _blob_snap(page, clip)
    clip = (found + (-4, -4, 4, 4)) & page.rect if found else _snap(page, clip)
    pix = page.get_pixmap(dpi=CROP_DPI, clip=clip)
    # A bbox that missed its target renders as blank paper: keep no image rather than an empty one.
    if ImageStat.Stat(Image.frombytes("RGB", (pix.width, pix.height), pix.samples).convert("L")).stddev[0] < 4:
        return False
    dest.parent.mkdir(parents=True, exist_ok=True)
    pix.save(dest)
    return True


# ── Adapter to ExamOutput ──────────────────────────────────────────────────

def _group_id(raw) -> str | None:
    m = re.search(r"grupo[\s_]*([ivx]+)\b", str(raw or ""), re.I)
    return f"grupo_{m.group(1).lower()}" if m else None


def _num(v):
    return int(v) if isinstance(v, float) and v.is_integer() else v


def _year_phase(source_url: str, meta: dict) -> tuple[str | None, str | None]:
    m = re.search(r"/(20\d{2})-([12])fase/", source_url or "")
    if m:
        return m.group(1), f"{m.group(2)}ª Fase"
    ph = re.search(r"([12])", str(meta.get("phase") or ""))
    return (str(meta["year"]) if meta.get("year") else None), (f"{ph.group(1)}ª Fase" if ph else None)


_CYR = str.maketrans("аеорсухіјѕАВЕКМНОРСТХІЈЅ", "aeopcyxijsABEKMHOPCTXIJS")
_CYR_IN_WORD = re.compile(r"[\wЀ-ӿ]*[Ѐ-ӿ][\wЀ-ӿ]*")


def _latinize(value):
    """The model sometimes emits a Cyrillic look-alike inside a Portuguese word
    ("Explicitе" with U+0435), which breaks search and text comparison. Words that
    mix Latin and Cyrillic letters are mapped back to Latin; pure Cyrillic is kept."""
    if isinstance(value, str):
        return _CYR_IN_WORD.sub(lambda m: m.group().translate(_CYR) if re.search(r"[a-zA-Zà-úÀ-Ú]", m.group()) else m.group(), value)
    if isinstance(value, list):
        return [_latinize(v) for v in value]
    if isinstance(value, dict):
        return {k: _latinize(v) for k, v in value.items()}
    return value


def to_output(doc: fitz.Document, exam: dict, problems: list[str], *, exam_id: str, out_dir: Path,
              subject_key: str, source_url: str, original_filename: str) -> dict:
    exam = _latinize(exam)
    pdf_words = set(re.findall(r"[a-zà-ú]{4,}", " ".join(p.get_text() for p in doc).lower()))
    asset_root = out_dir / exam_id / "assets"
    shutil.rmtree(asset_root, ignore_errors=True)  # stale crops from a previous run
    url_base = f"/api/exams/{exam_id}/assets"
    meta = exam.get("metadata") or {}
    groups = {g.get("id"): g for g in exam.get("groups") or []}

    def crop_ref(sub: str, name: str, page, bbox, label=None) -> dict | None:
        rel = f"{sub}/{name}.png"
        if not _crop(doc, page, bbox, asset_root / rel, label):
            return None
        return {"status": "success", "method": "whole_exam_bbox", "relativePath": f"assets/{rel}", "url": f"{url_base}/{rel}"}

    # Sources: every source is listed (sourceRefs show its crop in the preview);
    # visual ones are also assets so imageRefs/tables keep working.
    sources, assets, visual_ids = [], [], set()
    for s in exam.get("sources") or []:
        sid = re.sub(r"[^a-z0-9_]+", "_", str(s.get("id") or "").lower()).strip("_")
        if not sid:
            continue
        s["_sid"] = sid
        kind = str(s.get("kind") or "figure").lower()
        crop = crop_ref("visual", sid, s.get("page"), s.get("bbox"), s.get("label")) if kind in VISUAL_KINDS else None
        src = {"sourceId": sid, "label": s.get("label"), "kind": "text_source" if kind == "text" else kind,
               "pageStart": s.get("page"), "pageEnd": s.get("page"), "text": s.get("text"),
               "description": s.get("description"), "children": [], "assetRefs": [], "crops": {}}
        if crop:
            src["crops"] = {"best": crop, "full": crop}
            src["assetRefs"] = [sid]
            assets.append({"id": sid, "type": "table" if kind == "table" else kind, "page": s.get("page"),
                           "label": s.get("label"), "description": s.get("description"),
                           "relativePath": crop["relativePath"], "url": crop["url"],
                           "crops": {"visual": crop, "context": crop, "best": crop}, "crop": crop})
            visual_ids.add(sid)
        sources.append(src)
    sid_by_model_id = {s.get("id"): s["_sid"] for s in exam.get("sources") or [] if s.get("_sid")}

    grouped = any(_group_id(g.get("label") or gid) for gid, g in groups.items())
    # No GRUPO headers but numbering restarts per part (e.g. Inglês "Parte A/B"):
    # the model's own group id must disambiguate, or ids/criteria collide.
    nums = [str(q.get("number")) for q in exam.get("questions") or []]
    by_part = not grouped and len(nums) != len(set(nums))
    questions, seen = [], set()
    for q in exam.get("questions") or []:
        number = str(q.get("number") or "").strip().rstrip(".")
        # "A 1" / "A.1" (part letter before the item number, older Português) -> "1".
        number = re.sub(r"^[A-Z][\s.]+(?=\d)", "", number)
        gid = _group_id(q.get("group")) if grouped else (
            re.sub(r"[^a-z0-9_]+", "_", str(q.get("group") or "").lower()).strip("_") or None if by_part else None)
        qid = (f"{gid}_" if gid else "") + "q" + re.sub(r"[^0-9a-zA-Z]+", "_", number or str(len(questions) + 1)).strip("_")
        while qid in seen:
            qid += "_b"
        seen.add(qid)
        refs = [sid_by_model_id[r] for r in q.get("sourceRefs") or [] if r in sid_by_model_id]
        options = []
        raw_opts = q.get("options") or []
        # Ordering/matching columns with blank answer slots ("____", the example pre-filled
        # as "1" or "(a)") come back mostly letterless, and the app drops letterless options:
        # number them by position and keep the slot's letter at the start of the text, as in the PDF.
        raw_letters = [str(o.get("letter") or "").strip() for o in raw_opts]
        positional = not all(raw_letters) or len(set(raw_letters)) != len(raw_letters)
        for k, o in enumerate(raw_opts):
            letter = str(o.get("letter") or "").strip()
            opt = {"letter": letter, "text": o.get("text") or ""}
            if positional:
                if letter:
                    opt["text"] = f"({letter.strip('()')}) {opt['text']}".strip()
                letter = opt["letter"] = str(k + 1)
            if o.get("bbox"):
                safe = re.sub(r"[^a-z0-9_]+", "_", letter.lower()).strip("_") or str(len(options))  # model text -> filename
                c = crop_ref("options", f"{qid}_option_{safe}", o.get("page"), o.get("bbox"))
                if c:
                    opt["imageUrl"] = c["url"]
                    opt["imageRelativePath"] = c["relativePath"]
                    # The model describes image options ("parábola de concavidade para cima"),
                    # which hands the student the answer: keep it only as alt text.
                    if opt["text"] and _statement_in_pdf(opt["text"], pdf_words) < 1.0:
                        opt["imageAlt"], opt["text"] = opt["text"], ""
            options.append(opt)
        group_label = (groups.get(q.get("group")) or {}).get("label") or (gid or "").replace("grupo_", "Grupo ").upper().replace("GRUPO", "Grupo")
        mandatory = q.get("mandatory", True) is not False
        stmt = q.get("statement") or ""
        questions.append({
            "questionId": qid,
            "number": number,
            "displayNumber": f"{group_label}, item {number}" if gid else number,
            "type": q.get("type") or "open_answer",
            "sourcePage": q.get("page"),
            "statement": stmt,
            "statementPlain": stmt,
            "rawText": stmt,
            "options": options,
            "points": _num(q.get("points")),
            "isMandatory": mandatory,
            "optional": not mandatory,
            "groupId": gid,
            "group": group_label if gid else None,
            "parentQuestion": None,
            "imageRefs": [r for r in refs if r in visual_ids],
            "assetRefs": [r for r in refs if r in visual_ids],
            "tableRefs": [r for r in refs if r in visual_ids and any(a["id"] == r and a["type"] == "table" for a in assets)],
            "sourceRefs": [{"sourceId": r, "childId": None} for r in refs],
            "warnings": [],
        })

    year, phase = _year_phase(source_url, meta)
    # The site sometimes serves another phase's paper under a URL (2014-2fase PLNM is
    # the 1.ª fase file). The cover is what the PDF really is: trust it and say so.
    cover = " ".join(doc[k].get_text() for k in range(min(2, doc.page_count)))
    cover_phases = set(re.findall(r"([12])\.\s*ª\s*(?:Fase|F\.)", cover))
    if phase and len(cover_phases) == 1 and phase[0] not in cover_phases:
        problems = problems + [f"o PDF é da {next(iter(cover_phases))}.ª fase (capa), mas o URL diz {phase}: link errado no site?"]
        phase = f"{next(iter(cover_phases))}ª Fase"
    subject = " ".join(w.capitalize() for w in subject_key.split("_")) if subject_key != "unknown" else meta.get("subject")
    # Keyword detection maps PLNM (839/739), PL2 (138) and 239 to "portugues" (639);
    # when the cover's exam code says otherwise, keep the model's own subject name.
    from ..utils.subjects import SUBJECT_PROFILES
    codes = SUBJECT_PROFILES.get(subject_key, {}).get("examCodes") or []
    if codes and meta.get("examCode") and str(meta["examCode"]).strip() not in codes:
        subject = meta.get("subject") or subject
    warnings = [{"type": "whole_exam_check", "severity": "medium", "message": p} for p in problems]
    return {
        "exam_id": exam_id,
        "processingStatus": "completed_with_warnings" if problems else "completed",
        "needsHumanReview": bool(problems),
        "metadata": {
            "title": f"Exame Nacional de {subject} - {year}" if subject and year else None,
            "subject": subject,
            "examCode": meta.get("examCode"),
            "year": year,
            "phase": phase,
            "version": meta.get("version"),
            "durationMinutes": meta.get("durationMinutes"),
            "totalPoints": meta.get("totalPoints"),
            "scoringRule": meta.get("scoringRule"),
            "groups": list(groups.values()),
            "total_pages": doc.page_count,
            "stats": {"answerableItems": len(questions), "groups": len(groups),
                      "pointsSum": sum(q["points"] for q in questions if isinstance(q["points"], (int, float)))},
            "sourceUrl": source_url or None,
            "originalFilename": original_filename,
            "engine": "whole_exam",
            "pointsCorrectedFromTable": exam.get("_pointsFromTable") or [],
            "model": OPENROUTER_MODEL,
        },
        "assets": assets,
        "questions": questions,
        "sources": sources,
        "warnings": warnings,
    }


def run(pdf_path: str, *, exam_id: str, out_dir: Path, subject_key: str, source_url: str, original_filename: str) -> dict:
    doc = fitz.open(pdf_path)
    exam, problems = extract(doc, source_url)
    (out_dir / exam_id).mkdir(parents=True, exist_ok=True)
    (out_dir / exam_id / "whole_exam_model.json").write_text(json.dumps(exam, ensure_ascii=False, indent=1), encoding="utf-8")
    report_progress("assemble", f"Model returned {len(exam.get('questions') or [])} items; cropping figures")
    return to_output(doc, exam, problems, exam_id=exam_id, out_dir=out_dir, subject_key=subject_key,
                     source_url=source_url, original_filename=original_filename)
