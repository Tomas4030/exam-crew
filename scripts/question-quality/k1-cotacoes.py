"""Fase K.1.5: classifica a causa de cada diferença de cotação (regra criterios.cotacao) lendo os PDFs oficiais.

Não altera cotações: só lê os PDFs e grava k1/cotacoes.json em QQ_DATA_DIR (por omissão data/question-quality).
  pipeline/.venv/Scripts/python.exe scripts/question-quality/k1-cotacoes.py <runId>
"""
import collections
import json
import os
import re
import sys

import fitz

sys.stdout.reconfigure(encoding="utf-8")
RUN = sys.argv[1]
QQ = os.environ.get("QQ_DATA_DIR") or os.path.join("data", "question-quality")
base = os.path.join(QQ, "runs", RUN)
findings = [json.loads(l) for l in open(os.path.join(base, "findings.ndjson"), encoding="utf-8") if '"criterios.cotacao"' in l]
questions = {}
for l in open(os.path.join(base, "questions.ndjson"), encoding="utf-8"):
    q = json.loads(l)
    questions[q["loc"]] = q

_txt = {}


def pdf_text(p):
    if p not in _txt:
        try:
            d = fitz.open(p)
            _txt[p] = [pg.get_text("text") for pg in d]
        except Exception:
            _txt[p] = None
    return _txt[p]


def crit_pdf(job):
    d = os.path.join("data", "uploads", "criteria")
    for f in os.listdir(d):
        if f.startswith(job + "_") and f.endswith(".pdf"):
            return os.path.join(d, f)
    return None


NUM = r"(\d+(?:,\d+)?)"


def split_label(label):
    """«GRUPO I, item 1.1» → («I», «1.1»); «Parte B – …, item 7» → («B», «7»); «3.2» → (None, «3.2»)."""
    m = re.match(r"\s*(?:GRUPO|Grupo|PARTE|Parte)\s+([IVX]+|[A-Z])\b.*?item\s+([\w.]+)\s*$", label)
    if m:
        return m.group(1), m.group(2).rstrip(".")
    m = re.search(r"item\s+([\w.]+)\s*$", label)
    return None, (m.group(1) if m else label).rstrip(".")


def group_pages(pages, grp):
    """Só o texto a partir do cabeçalho do grupo (GRUPO I / PARTE B) até ao seguinte; páginas mantêm o número."""
    if not grp:
        return pages
    head = re.compile(rf"(?m)^\s*(?:GRUPO|Grupo|PARTE|Parte)\s+{re.escape(grp)}\b")
    other = re.compile(r"(?m)^\s*(?:GRUPO|Grupo|PARTE|Parte)\s+(?:[IVX]+|[A-Z])\b")
    out, on = [], False
    for t in pages:
        cut = t
        if not on:
            m = head.search(t)
            if not m:
                out.append("")
                continue
            on, cut = True, t[m.start():]
        n = [x for x in other.finditer(cut) if not head.match(cut, x.start())]
        if n and n[0].start() > 0:
            out.append(cut[: n[0].start()])
            on = False
            out.extend([""] * (len(pages) - len(out)))
            return out
        out.append(cut)
    return out if any(out) else pages


def item_points_in_criteria(pages, label):
    """Pontos do item no PDF dos critérios: linha «label. ....... N pontos» (pode estar na linha seguinte)."""
    grp, num = split_label(label)
    pages = group_pages(pages, grp)
    lab = re.escape(num)
    pats = [
        rf"(?m)^\s*{lab}\.?[^\S\n]*(?:[^\n]{{0,90}}?)\.{{5,}}[^\n]*?{NUM}\s*pontos",
        rf"(?m)^\s*{lab}\.?[^\S\n]*(?:[^\n]{{0,90}}?)\.{{5,}}[^\n]*\n\s*{NUM}\s*pontos",
        rf"(?m)^\s*{lab}\.\s*\n?(?:[^\n]{{0,60}}\n)?\s*{NUM}\s*pontos",
    ]
    for i, t in enumerate(pages):
        for pat in pats:
            m = re.search(pat, t)
            if m:
                return float(m.group(1).replace(",", ".")), i + 1, re.sub(r"\.{5,}", " … ", m.group(0).strip().replace("\n", " "))[:160]
    return None, None, None


def grid_points(pages, label):
    """Grelhas «Itens 3.1. 3.2. … (4 × 8 pontos)» ou tabelas de chave com coluna de pontuação."""
    grp, num = split_label(label)
    pages = group_pages(pages, grp)
    lab = re.escape(num)
    for i, t in enumerate(pages):
        for m in re.finditer(r"\((\d+)\s*[x×]\s*(\d+)\s*pontos\)[^\n]*\n?[^\n]*?(\d+)\s*pontos", t):
            win = t[m.start(): m.start() + 600]
            if re.search(rf"(?m)^\s*{lab}\.?\s*$", win):
                return float(m.group(2)), float(m.group(3)), i + 1, re.sub(r"\.{5,}", " … ", m.group(0).replace("\n", " "))[:160]
    return None, None, None, None


def exam_table(pages):
    """Tabela COTAÇÕES do enunciado (página cujo título é «COTAÇÕES»): {(grupo, item): pontos}.
    Aceita «1. ..... 15 pontos» numa linha ou «1.» / «.....» / «15 pontos» em linhas seguidas."""
    out = {}
    for t in pages or []:
        lines = [l.strip() for l in t.split("\n")]
        if not any(re.fullmatch(r"COTA[ÇC][ÕO]ES", l) for l in lines[:6]):
            continue
        grp, pend = None, None
        for l in lines:
            g = re.match(r"^(?:GRUPO|Grupo|PARTE|Parte)\s+([IVX]+|[A-Z])\b", l)
            if g:
                grp, pend = g.group(1), None
                continue
            m = re.match(r"^(\d+(?:\.\d+)*)\.(?:\s*\.{3,}\s*(\d+(?:,\d+)?)\s*pontos)?\s*$", l)
            if m:
                if m.group(2):
                    out.setdefault((grp, m.group(1)), float(m.group(2).replace(",", ".")))
                    pend = None
                else:
                    pend = m.group(1)
                continue
            p = re.match(r"^(?:\.{3,}\s*)?(\d+(?:,\d+)?)\s*pontos$", l)
            if p and pend:
                out.setdefault((grp, pend), float(p.group(1).replace(",", ".")))
                pend = None
            elif not re.fullmatch(r"\.{3,}", l):
                pend = None
    return out


def exam_flags(pages):
    t = "\n".join(pages or [])
    best = re.search(r"[Dd]estes\s+(\d+)\s+itens,?\s+contribuem", t)
    return {"melhoresN": bool(best), "temVersao2": bool(re.search(r"VERS[ÃA]O\s*2", t))}


out = []
for f in findings:
    m = re.search(r"pergunta ([\d.]+) pontos, critério ([\d.]+) pontos", f["evidence"])
    a, b = float(m.group(1)), float(m.group(2))
    q = questions.get(f["loc"], {})
    job, label = f["jobId"], str(f["label"]).strip()
    rec = {"loc": f["loc"], "itemId": f["itemId"], "disciplina": f["subject"], "ano": f["year"], "fase": f["phase"], "numero": label,
           "pontosPergunta": a, "pontosCriterio": b, "avaliacao": q.get("evalNow"), "noTreino": q.get("usable")}
    cp = crit_pdf(job)
    pages = pdf_text(cp) if cp else None
    expages = pdf_text(os.path.join("data", "uploads", job + ".pdf"))
    flags = exam_flags(expages) if expages else {}
    if pages and sum(len(t.strip()) for t in pages) < 50 * len(pages):
        rec.update(causa="pdf_sem_texto", explicacao="o PDF dos critérios é digitalizado (sem camada de texto); exige leitura da imagem")
        out.append(rec)
        continue
    if not pages:
        rec.update(causa="fonte_indisponivel", explicacao="sem PDF de critérios legível")
        out.append(rec)
        continue
    pts, pg, line = item_points_in_criteria(pages, label)
    per, tot, gpg, gline = grid_points(pages, label)
    rec.update(paginaCriterios=pg or gpg, evidencia=line or gline, pontosPdf=pts if pts is not None else per)
    two = re.search(rf"{NUM}\s*/\s*{NUM}\s*pontos", line or "")
    if two:
        c1, c2 = (float(x.replace(",", ".")) for x in two.groups())
        rec["pontosPdf"] = [c1, c2]
        pts = None
        rec.update(causa="colunas_de_provas" if {c1, c2} >= {a, b} else "nao_determinada",
                   explicacao=f"o critério dá «{c1:g} / {c2:g} pontos» (duas provas no mesmo critério); a pergunta tem {a:g} e o critério extraído {b:g}")
    elif pts is not None:
        if abs(pts - a) < 1e-6:
            rec.update(causa="erro_extracao_criterio", explicacao=f"o PDF dos critérios dá {pts:g} pontos ao item, como a pergunta; a cotação do critério extraído ({b:g}) está errada")
        elif abs(pts - b) < 1e-6:
            rec.update(causa="erro_extracao_pergunta", explicacao=f"o PDF dos critérios dá {pts:g} pontos ao item; a cotação extraída da pergunta ({a:g}) está errada")
        else:
            rec.update(causa="nao_determinada", explicacao=f"o PDF dá {pts:g}, a pergunta {a:g} e o critério {b:g}")
    elif per is not None:
        if abs(per - a) < 1e-6 and abs(tot - b) < 1e-6:
            rec.update(causa="cotacao_de_grupo", explicacao=f"grelha de itens com {per:g} pontos cada ({tot:g} no total): o critério extraído ficou com o total do grupo")
        elif abs(per - a) < 1e-6:
            rec.update(causa="erro_extracao_criterio", explicacao=f"grelha dá {per:g} pontos ao item")
        elif abs(per - b) < 1e-6:
            rec.update(causa="erro_extracao_pergunta", explicacao=f"grelha dá {per:g} pontos ao item")
        else:
            rec.update(causa="nao_determinada", explicacao=f"grelha {per:g}/{tot:g}, pergunta {a:g}, critério {b:g}")
    elif "causa" not in rec:
        rec.update(causa="nao_determinada", explicacao="item não encontrado no texto do PDF dos critérios")
    if rec.get("causa") == "nao_determinada" or "causa" not in rec:
        rec.setdefault("causa", "nao_determinada")
        # critério partilhado por duas provas (ex.: PLNM 63/93 e 739): «1.1. ..... 2 4» — uma coluna por código
        grp, num = split_label(label)
        for i, t in enumerate(group_pages(pages, grp)):
            m = re.search(rf"(?m)^\s*{re.escape(num)}\.\s*\n\s*\.{{5,}}\s*\n\s*{NUM}\s*\n\s*{NUM}\s*$", t)
            if m:
                c1, c2 = float(m.group(1).replace(",", ".")), float(m.group(2).replace(",", "."))
                if {c1, c2} == {a, b}:
                    rec.update(causa="colunas_de_provas", paginaCriterios=i + 1, evidencia=m.group(0).strip().replace("\n", " ")[:120],
                               explicacao=f"o critério serve duas provas com cotações {c1:g} e {c2:g}; a pergunta e o critério extraído ficaram com colunas diferentes (falta confirmar qual é a desta prova)")
                break
    if rec["causa"] == "nao_determinada" and expages:
        tab = exam_table(expages)
        grp, num = split_label(label)
        def look(n):
            if n is None:
                return None
            if (grp, n) in tab:
                return tab[(grp, n)]
            hits = [v for (g, k), v in tab.items() if k == n]
            return hits[0] if len(hits) == 1 else None  # número único na prova: o grupo não importa
        own = look(num)
        parent = num.split(".")[0] if "." in num else None
        ptab = look(parent)
        if own is not None:
            rec["pontosEnunciado"] = own
            if abs(own - a) < 1e-6:
                rec.update(causa="erro_extracao_criterio", explicacao=f"a tabela de cotações do enunciado dá {own:g} pontos ao item, como a pergunta; o critério extraído ({b:g}) está errado")
            elif abs(own - b) < 1e-6:
                rec.update(causa="erro_extracao_pergunta", explicacao=f"a tabela de cotações do enunciado dá {own:g} pontos ao item; a pergunta ({a:g}) está errada")
        elif ptab is not None:
            rec["pontosEnunciado"] = ptab
            if abs(ptab - b) < 1e-6 and a < b:
                rec.update(causa="cotacao_de_alinea", explicacao=f"o enunciado só cota o item {parent} ({ptab:g} pontos, que o critério repete); os {a:g} da alínea {num} são uma repartição feita na extração, não uma cotação oficial")
            elif abs(ptab - a) < 1e-6:
                rec.update(causa="erro_extracao_pergunta", explicacao=f"a pergunta ficou com a cotação do item {parent} inteiro ({ptab:g})")
        elif tab and abs(sum(v for (g, _), v in tab.items() if g == grp) - b) < 1e-6 and grp:
            rec.update(causa="cotacao_de_grupo", explicacao=f"o critério extraído tem o total do grupo {grp} ({b:g})")
    if rec["causa"] == "nao_determinada" and flags.get("melhoresN"):
        rec.update(causa="melhores_n", explicacao=rec["explicacao"] + "; a prova conta só os melhores N itens")
    out.append(rec)

cnt = collections.Counter(r["causa"] for r in out)
real = [r for r in out if r["noTreino"]]
cnt_real = collections.Counter(r["causa"] for r in real)
os.makedirs(os.path.join(QQ, "k1"), exist_ok=True)
json.dump({"run": RUN, "total": len(out), "porCausa": cnt, "noTreino": len(real), "noTreinoPorCausa": cnt_real, "itens": out},
          open(os.path.join(QQ, "k1", "cotacoes.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print(json.dumps({"total": len(out), "porCausa": cnt, "noTreino": len(real), "noTreinoPorCausa": cnt_real}, ensure_ascii=False, indent=1))
