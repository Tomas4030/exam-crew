"""Validate every processed exam against its own PDF and write evidence per exam.

Each check compares the pipeline output with something the model did not produce
(the PDF text, the COTAÇÕES table, the criteria document, the files on disk), and
every failure carries the evidence needed to confirm it by hand (page, expected,
found). No model calls.

Usage: python scripts/validate_outputs.py [--jobs data/jobs.json] [--out validation.json]
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from collections import Counter
from pathlib import Path

import fitz
from PIL import Image, ImageStat

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from src.engine import cotacoes  # noqa: E402

DATA = Path(__file__).resolve().parent.parent.parent / "data"
WORD = re.compile(r"[a-zà-ú]{4,}")
FIG_REF = re.compile(r"\b(figura|documento|doc\.|gráfico|tabela|mapa|imagem)\s*(\d+)?", re.I)

# Category weights in the 0-100 score.
WEIGHTS = {"itens": 25, "pontos": 15, "enunciados": 20, "opcoes": 15, "imagens": 10, "criterios": 15}


def prose_words(s: str) -> list[str]:
    s = re.sub(r"\$\$.*?\$\$", " ", s or "", flags=re.S)
    s = re.sub(r"\$[^$]*\$", " ", s)
    s = re.sub(r"\\[a-zA-Z]+", " ", s)
    return WORD.findall(s.lower())


def base_number(n: str) -> str:
    m = re.match(r"\s*(\d+(?:\.\d+)*)", str(n or ""))
    return m.group(1) if m else ""


def roman(gid: str) -> str | None:
    m = re.search(r"grupo[\s_]*([ivx]+)", str(gid or ""), re.I)
    return m.group(1).lower() if m else None


def blank_image(path: Path) -> bool:
    with Image.open(path) as im:
        return ImageStat.Stat(im.convert("L")).stddev[0] < 4


def check_exam(job: dict) -> dict:
    eid = job["id"]
    out = DATA / "output" / f"{eid}.json"
    res = {"id": eid, "sourceUrl": job.get("sourceUrl"), "status": job.get("status"),
           "jobError": job.get("error"), "criteriaError": job.get("criteriaError"),
           "failures": [], "scores": {}}
    if not out.exists():
        res["failures"].append({"cat": "itens", "code": "SEM_OUTPUT", "evidence": job.get("error") or "sem ficheiro de output"})
        res["score"] = 0
        return res

    exam = json.loads(out.read_text(encoding="utf-8"))
    md, qs = exam["metadata"], exam["questions"]
    res.update(subject=md.get("subject"), year=md.get("year"), phase=md.get("phase"), nItems=len(qs))
    doc = fitz.open(DATA / "uploads" / f"{eid}.pdf")
    pages = [p.get_text() for p in doc]
    pdf_text = " ".join(pages)
    pdf_words = set(WORD.findall(pdf_text.lower()))
    crit_path = DATA / "output" / f"{eid}.criteria.json"
    crit = json.loads(crit_path.read_text(encoding="utf-8")) if crit_path.exists() else None
    fails = res["failures"]
    checks = Counter()  # checks run per category, to turn failures into a ratio

    def fail(cat, code, evidence, qid=None):
        fails.append({"cat": cat, "code": code, "item": qid, "evidence": evidence})

    # 1. Items: the COTAÇÕES table (deterministic) and the criteria (separate document)
    #    list the items; every one must exist in the output, and every output item must
    #    exist as a numbered label in the PDF text.
    have = {(roman(q.get("groupId")), base_number(q.get("number"))) for q in qs}
    have_num = {n for _, n in have}
    blocks = cotacoes.parse(pages) or cotacoes.parse_positional(doc)
    table = [it for b in blocks for it in b["items"]]
    for it in table:
        checks["itens"] += 1
        key_ok = (it["group"], it["number"]) in have if it["group"] else it["number"] in have_num
        if not key_ok:
            fail("itens", "ITEM_NA_TABELA_FALTA", f"tabela de cotações lista {('grupo ' + it['group'].upper() + ' ') if it['group'] else ''}{it['number']} ({it['points']} pts); não existe no output")
    if crit:
        for it in crit["items"]:
            # Lines like "D. João de Portugal, ..." read as an item "D": not a real item.
            if it.get("status") != "matched" and re.search(r"\d", str(it.get("number") or "")):
                checks["itens"] += 1
                fail("itens", "ITEM_NOS_CRITERIOS_FALTA", f"critérios têm {it.get('groupId') or ''} {it.get('number')} sem pergunta correspondente no exame")
    for q in qs:
        if not str(q.get("number") or "").strip():
            continue  # unnumbered item (e.g. the only item of a group)
        checks["itens"] += 1
        n = base_number(q.get("number"))
        # Lettered parts ("B" in old Português papers) stand alone on a line.
        pat = rf"(?<![\d.,]){re.escape(n)}\.?(?!\d)" if n else rf"(?m)^\s*{re.escape(str(q.get('number') or '').strip())}\s*$"
        if not str(q.get("number") or "").strip() or not re.search(pat, pdf_text):
            fail("itens", "NUMERO_NAO_ESTA_NO_PDF", f"item '{q.get('number')}' não aparece no PDF", q["questionId"])

    # 2. Points: total consistency, plus agreement with the table and the criteria.
    total = md.get("totalPoints")
    pts = [q.get("points") for q in qs]
    checks["pontos"] += 1
    if any(not isinstance(p, int) or p <= 0 for p in pts):
        fail("pontos", "PONTOS_EM_FALTA", f"{sum(1 for p in pts if not isinstance(p, int) or p <= 0)} itens sem pontos")
    elif all(q.get("isMandatory", True) is not False for q in qs) and total and sum(pts) != total:
        fail("pontos", "SOMA_DIFERENTE_DO_TOTAL", f"soma dos itens = {sum(pts)}, total da prova = {total}")
    # Same item matching as the engine (cotacoes.apply), on a throwaway copy.
    shim = [{"id": q["questionId"], "group": q.get("groupId"), "number": base_number(q.get("number")),
             "points": q.get("points"), "mandatory": q.get("isMandatory", True)} for q in qs]
    checks["pontos"] += len(table)
    for note in cotacoes.apply(shim, blocks):
        if note.endswith(" pts"):
            qid, change = note.split(": ", 1)
            was, want = change[:-4].split(" -> ")
            fail("pontos", "PONTOS_DIFEREM_DA_TABELA", f"tabela: {want} pts; output: {was} pts", qid)
    if crit:
        qmap = {q["questionId"]: q for q in qs}
        for it in crit["items"]:
            q = qmap.get(it.get("questionId"))
            if q and isinstance(it.get("points"), int):
                checks["pontos"] += 1
                if it["points"] != q.get("points"):
                    fail("pontos", "PONTOS_DIFEREM_DOS_CRITERIOS", f"critérios: {it['points']} pts; output: {q.get('points')} pts", q["questionId"])

    # 3. Statements must be copied from the PDF: prose words of each statement found in the PDF text.
    for q in qs:
        w = prose_words(q.get("statement"))
        if len(w) < 3:
            checks["enunciados"] += 1
            if not (q.get("statement") or "").strip():
                fail("enunciados", "ENUNCIADO_VAZIO", "enunciado vazio", q["questionId"])
            continue
        checks["enunciados"] += 1
        missing = [x for x in w if x not in pdf_words]
        share = 1 - len(missing) / len(w)
        if share < 0.9:
            fail("enunciados", "ENUNCIADO_NAO_BATE_COM_PDF",
                 f"{share:.0%} das palavras estão no PDF; não estão: {sorted(set(missing))[:12]}", q["questionId"])

    # 4. Options: MC items need >= 3 options; text options must come from the PDF,
    #    image options need their file; the criteria key must be one of the letters.
    keys = {}
    if crit:
        for it in crit["items"]:
            ca = it.get("correctAnswer")
            if it.get("questionId") and ca:
                keys[it["questionId"]] = ca
    for q in qs:
        letters_all = [str(o.get("letter") or "").strip() for o in q.get("options") or []]
        if letters_all:
            checks["opcoes"] += 1
            if not all(letters_all) or len(set(letters_all)) != len(letters_all):
                # The app drops letterless options and can't tell duplicates apart.
                fail("opcoes", "LETRAS_DE_OPCAO_INVALIDAS", f"letras {letters_all}", q["questionId"])
        if q.get("type") != "multiple_choice":
            continue
        opts = q.get("options") or []
        checks["opcoes"] += 1
        if len(opts) < 3:
            fail("opcoes", "POUCAS_OPCOES", f"{len(opts)} opções", q["questionId"])
            continue
        for o in opts:
            rel = o.get("imageRelativePath")
            if rel:
                checks["opcoes"] += 1
                f = DATA / "output" / eid / rel
                if not f.exists():
                    fail("opcoes", "IMAGEM_DA_OPCAO_FALTA", f"opção {o.get('letter')}: {rel} não existe", q["questionId"])
                elif blank_image(f):
                    fail("opcoes", "IMAGEM_DA_OPCAO_EM_BRANCO", f"opção {o.get('letter')}: {rel} está em branco", q["questionId"])
            # Text is checked on image options too: an invented description there leaks the answer.
            w = prose_words(o.get("text"))
            if len(w) >= 2:
                checks["opcoes"] += 1
                miss = [x for x in w if x not in pdf_words]
                if len(miss) / len(w) > 0.2:
                    fail("opcoes", "OPCAO_NAO_BATE_COM_PDF", f"opção {o.get('letter')}: não estão no PDF {sorted(set(miss))[:8]}", q["questionId"])
        if crit is not None:
            checks["opcoes"] += 1
            ca = keys.get(q["questionId"])
            letters = {str(o.get("letter") or "").strip("() ").upper() for o in opts}
            vals = list(ca.values()) if isinstance(ca, dict) else [ca]
            if not ca:
                fail("opcoes", "SEM_CHAVE", "critérios não dão a chave desta escolha múltipla", q["questionId"])
            elif not any(str(v).strip("() ").upper() in letters for v in vals):
                fail("opcoes", "CHAVE_NAO_E_OPCAO", f"chave {ca} não é uma das opções {sorted(letters)}", q["questionId"])

    # 5. Images: every crop file exists and is not blank; an item that cites
    #    "Figura 2"/"Documento 1" must be linked to that source.
    sources = {s["sourceId"]: s for s in exam.get("sources") or []}
    for a in exam.get("assets") or []:
        checks["imagens"] += 1
        f = DATA / "output" / eid / a["relativePath"]
        if not f.exists():
            fail("imagens", "IMAGEM_FALTA", f"{a['relativePath']} não existe")
        elif blank_image(f):
            fail("imagens", "IMAGEM_EM_BRANCO", f"{a['relativePath']} ({a.get('label')}) está em branco")
    for q in qs:
        cited = {f"{m.group(1).lower()} {m.group(2)}" for m in FIG_REF.finditer(q.get("statement") or "") if m.group(2)}
        if not cited:
            continue
        checks["imagens"] += 1
        linked = {str(sources.get(r.get("sourceId"), {}).get("label") or "").lower() for r in q.get("sourceRefs") or []}
        linked |= {str(sources.get(r, {}).get("label") or "").lower() for r in (q.get("imageRefs") or []) + (q.get("assetRefs") or [])}
        known = {str(s.get("label") or "").lower() for s in sources.values()}
        lost = sorted(c for c in cited if c in known and not any(c == l or l.startswith(c) for l in linked))
        if lost:
            fail("imagens", "FONTE_CITADA_NAO_LIGADA", f"enunciado cita {lost} mas a pergunta não está ligada a essa fonte", q["questionId"])

    # Boxes the model gave outside the 0-1000 scale: their crops are missing or wrong.
    mf = DATA / "output" / eid / "whole_exam_model.json"
    if mf.exists():
        m = json.loads(mf.read_text(encoding="utf-8"))
        boxes = [(s.get("id"), s.get("bbox")) for s in m.get("sources") or []]
        boxes += [(f'{q.get("id")}:{o.get("letter")}', o.get("bbox")) for q in m["questions"] for o in q.get("options") or []]
        for name, b in boxes:
            if isinstance(b, list) and b:
                checks["imagens"] += 1
                if len(b) != 4 or any(not isinstance(v, (int, float)) or v < 0 or v > 1000 for v in b):
                    fail("imagens", "BBOX_FORA_DE_ESCALA", f"{name}: bbox {b} fora de 0-1000, recorte em falta ou errado")

    # 6. Criteria: present, PASS, and every open item has criteria text.
    checks["criterios"] += 1
    if not crit:
        fail("criterios", "CRITERIOS_NAO_GERADOS", job.get("criteriaError") or "sem ficheiro de critérios")
    else:
        if crit["audit"]["verdict"] != "PASS":
            fail("criterios", "AUDITORIA_FAIL", "; ".join(i["message"] for i in crit["audit"]["issues"][:4]))
        for it in crit["items"]:
            checks["criterios"] += 1
            if it.get("status") == "matched" and len((it.get("rawText") or "").strip()) < 3:
                fail("criterios", "CRITERIO_VAZIO", f"{it.get('groupId')} {it.get('number')} sem texto de critério", it.get("questionId"))

    lost = Counter(f["cat"] for f in fails)
    res["scores"] = {c: round(100 * max(0.0, 1 - lost[c] / checks[c])) if checks[c] else 100 for c in WEIGHTS}
    res["score"] = round(sum(res["scores"][c] * w for c, w in WEIGHTS.items()) / sum(WEIGHTS.values()))
    res["checks"] = dict(checks)
    return res


def main() -> None:
    global DATA
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default=None, help="data dir (output/, uploads/, jobs.json)")
    ap.add_argument("--out", default=None)
    args = ap.parse_args()
    DATA = Path(args.data) if args.data else DATA
    args.jobs, args.out = DATA / "jobs.json", args.out or str(DATA / "validation.json")
    jobs = json.loads(Path(args.jobs).read_text(encoding="utf-8"))
    results = [check_exam(j) for j in jobs]
    Path(args.out).write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"{len(results)} exams, mean score {sum(r['score'] for r in results) / max(1, len(results)):.1f} -> {args.out}")


if __name__ == "__main__":
    main()
