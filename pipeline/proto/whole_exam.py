"""Prototype: extract a whole exam in ONE model call, then verify deterministically.

Runs outside the main pipeline. The model sees every page image plus the PDF's
native text and returns the full structure; code only checks it against the PDF
and crops the figures the model located.

Usage (from pipeline/):
    python -m proto.whole_exam <pdf> <out_name> [--source-url URL]
Output: ../data/output/proto/<out_name>.json and <out_name>/figures/*.png
"""
from __future__ import annotations

import argparse
import base64
import io
import json
import re
import sys
import time
from pathlib import Path

import fitz
from PIL import Image

from src.config import OPENROUTER_MODEL, OPENROUTER_REASONING
from src.tools.vision_tool import _post_with_retries, _parse_json

OUT_DIR = Path(__file__).resolve().parents[2] / "data" / "output" / "proto"
RENDER_DPI = 150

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
     "options": [{"letter": "A", "text": "..."}],
     "points": 15, "mandatory": true,
     "sourceRefs": ["texto_a"],
     "page": 6}
  ]
}

Regras:
- "questions" contém APENAS itens a que o aluno responde (folhas). Um número que só agrupa alíneas
  (ex: "1." com 1.1 e 1.2) NÃO é um item: o texto comum vai para o statement de cada alínea ou para o intro do grupo.
- Ids únicos. Se a numeração recomeça em cada GRUPO (exames antigos), o grupo faz parte do id.
- Se o PDF tiver uma segunda cópia da prova (versão de acessibilidade "SFI", entrelinha 1,5, versão 2),
  extrai só a primeira cópia; ignora formulários, capa, instruções e páginas em branco.
- Pontos: lê da tabela de COTAÇÕES. Se a tabela disser "1. a 8. ... (8 × 5 pontos)", cada item vale 5.
  Itens opcionais (contam só os melhores N) têm mandatory=false.
- Opções: copia todas (A, B, C, D, ... ou I, II, III ...). Em itens de associar/ordenar, põe as colunas/elementos em "options".
- sources: todas as figuras, gráficos, tabelas, documentos e textos de apoio que as perguntas usam. bbox em
  coordenadas normalizadas 0-1000 da imagem dessa página (x0,y0 canto superior esquerdo; x1,y1 inferior direito),
  apertado à figura/tabela incluindo a legenda. Liga cada pergunta às fontes que usa em sourceRefs.
- Não inventes nada. Não resumas enunciados. Responde só com o JSON."""


def _page_jpeg_b64(page: fitz.Page) -> str:
    pix = page.get_pixmap(dpi=RENDER_DPI)
    img = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=82)
    return base64.b64encode(buf.getvalue()).decode()


def call_model(doc: fitz.Document, source_url: str) -> tuple[dict | None, dict]:
    content = [{"type": "text", "text": PROMPT + (f"\n\nURL de origem do PDF: {source_url}" if source_url else "")}]
    for i, page in enumerate(doc, start=1):
        content.append({"type": "text", "text": f"\n=== PÁGINA {i} — texto nativo ===\n{page.get_text()}"})
        content.append({"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{_page_jpeg_b64(page)}"}})
    payload = {
        "model": OPENROUTER_MODEL,
        "messages": [{"role": "user", "content": content}],
        "max_tokens": 60000,
        "temperature": 0.05,
        "response_format": {"type": "json_object"},
        "reasoning": {"enabled": False} if OPENROUTER_REASONING == "off" else {"effort": OPENROUTER_REASONING},
    }
    data = _post_with_retries(payload, timeout=1200)
    if not data:
        return None, {}
    usage = data.get("usage") or {}
    raw = data["choices"][0]["message"].get("content") or ""
    return _parse_json(raw), {"usage": usage, "finish": data["choices"][0].get("finish_reason"), "rawLen": len(raw), "raw": raw}


# ── Deterministic checks ───────────────────────────────────────────────────

def _letters(s: str) -> str:
    # Math is checked visually, not against the PDF text (PDF math is fragmented):
    # drop $...$ spans and LaTeX commands, keep the prose.
    s = re.sub(r"\$[^$]*\$", " ", s or "")
    s = re.sub(r"\\[a-zA-Z]+", " ", s)
    return re.sub(r"[^a-zà-ú]", "", s.lower())


def statement_in_pdf(stmt: str, pdf_letters: str) -> float:
    """Share of 30-letter windows of the statement found verbatim in the PDF text."""
    l = _letters(stmt)
    if len(l) < 30:
        return 1.0 if l and l in pdf_letters else 0.0
    wins = [l[i:i + 30] for i in range(0, len(l) - 29, 30)]
    return sum(w in pdf_letters for w in wins) / len(wins)


def crop_sources(doc: fitz.Document, exam: dict, out: Path) -> int:
    (out / "figures").mkdir(parents=True, exist_ok=True)
    n = 0
    for s in exam.get("sources") or []:
        bbox, page = s.get("bbox"), s.get("page")
        if not (isinstance(bbox, list) and len(bbox) == 4 and isinstance(page, int) and 1 <= page <= doc.page_count):
            continue
        if s.get("kind") == "text":
            continue
        rect = doc[page - 1].rect
        x0, y0, x1, y1 = [float(v) / 1000 for v in bbox]
        clip = fitz.Rect(x0 * rect.width, y0 * rect.height, x1 * rect.width, y1 * rect.height) & rect
        if clip.is_empty or clip.width < 20 or clip.height < 20:
            continue
        doc[page - 1].get_pixmap(dpi=200, clip=clip).save(out / "figures" / f"{s.get('id')}.png")
        s["crop"] = f"figures/{s.get('id')}.png"
        n += 1
    return n


def verify(doc: fitz.Document, exam: dict) -> dict:
    pdf_letters = _letters("".join(p.get_text() for p in doc))
    qs = exam.get("questions") or []
    ids = [q.get("id") for q in qs]
    src_ids = {s.get("id") for s in exam.get("sources") or []}
    ratios = {q.get("id"): round(statement_in_pdf(q.get("statement", ""), pdf_letters), 2) for q in qs}
    pts = [q.get("points") for q in qs]
    mand = sum(p for q, p in zip(qs, pts) if isinstance(p, (int, float)) and q.get("mandatory", True) is not False)
    return {
        "items": len(qs),
        "duplicateIds": sorted({i for i in ids if ids.count(i) > 1}),
        "missingPoints": [q.get("id") for q, p in zip(qs, pts) if not isinstance(p, (int, float))],
        "pointsSum": sum(p for p in pts if isinstance(p, (int, float))),
        "mandatoryPointsSum": mand,
        "declaredTotal": (exam.get("metadata") or {}).get("totalPoints"),
        "statementsInPdf": sum(r >= 0.8 for r in ratios.values()),
        "lowStatements": {k: v for k, v in ratios.items() if v < 0.8},
        "brokenSourceRefs": sorted({r for q in qs for r in (q.get("sourceRefs") or []) if r not in src_ids}),
        "mcWithoutOptions": [q.get("id") for q in qs if q.get("type") in ("multiple_choice", "multi_select") and len(q.get("options") or []) < 2],
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("pdf")
    ap.add_argument("name")
    ap.add_argument("--source-url", default="")
    a = ap.parse_args()

    doc = fitz.open(a.pdf)
    out = OUT_DIR / a.name
    out.mkdir(parents=True, exist_ok=True)
    t = time.time()
    exam, info = call_model(doc, a.source_url)
    elapsed = round(time.time() - t)
    (out / "raw_response.txt").write_text(info.get("raw", ""), encoding="utf-8")
    if not exam:
        print(json.dumps({"name": a.name, "error": "no/invalid JSON", "finish": info.get("finish"), "seconds": elapsed}))
        sys.exit(1)
    crops = crop_sources(doc, exam, out)
    exam["_verification"] = verify(doc, exam)
    usage = info.get("usage", {})
    exam["_run"] = {"model": OPENROUTER_MODEL, "reasoning": OPENROUTER_REASONING, "seconds": elapsed,
                    "promptTokens": usage.get("prompt_tokens"), "completionTokens": usage.get("completion_tokens"),
                    "reasoningTokens": (usage.get("completion_tokens_details") or {}).get("reasoning_tokens"),
                    "costUsd": usage.get("cost"), "finish": info.get("finish"), "crops": crops}
    (OUT_DIR / f"{a.name}.json").write_text(json.dumps(exam, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({"name": a.name, **exam["_run"], **{k: v for k, v in exam["_verification"].items() if k != "lowStatements"}}, ensure_ascii=False))


if __name__ == "__main__":
    main()
