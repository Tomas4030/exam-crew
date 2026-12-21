"""K.2 (E2): extração local e determinística de critérios em falta a partir dos PDFs oficiais.

Sem IA paga, sem rede. Lê a camada de texto do PDF (PyMuPDF) e, nas páginas digitalizadas, o texto do OCR local gratuito do
Windows (Windows.Media.Ocr, já instalado no sistema) guardado em data/question-quality/k2/criterios/extracao/ocr/<job>.p<N>.txt.

Para cada prova com perguntas sem critério (causas pdf_nao_descarregado, descarregado_nao_extraido, extracao_vazia,
item_ausente_na_extracao de data/question-quality/k1/criterios.json):
  1. lê o texto do PDF dos critérios, página a página (retirando cabeçalhos e rodapés);
  2. reconhece os cabeçalhos de item («N. ........ P pontos», «N.», «N. texto»), os marcadores de grupo (GRUPO I, PARTE A…);
  3. alinha, por ordem, as perguntas da prova com os cabeçalhos (número + grupo + sequência);
  4. verifica a cotação (cabeçalho = cotação da pergunta), o tipo e a chave;
  5. escreve data/question-quality/k2/criterios/extracao/<job>.criteria.json (formato de data/output/<job>.criteria.json)
     e <job>.resultado.json (uma entrada por pergunta em falta: PROPOSTA ou PENDENTE + motivo).
Com --agregar junta tudo em propostas.json e resultado.json. Um job que já tem resultado não é refeito (retoma) sem --refazer.

  pipeline/.venv/Scripts/python.exe scripts/question-quality/k2-criterios-extrair.py [--job <id>] [--refazer] [--agregar]
"""
import json
import os
import re
import sys
from datetime import datetime, timezone

import fitz  # PyMuPDF

sys.stdout.reconfigure(encoding="utf-8")
REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
os.chdir(REPO)
OUT = "data/question-quality/k2/criterios/extracao"
OCRDIR = f"{OUT}/ocr"
CAUSAS = {"pdf_nao_descarregado", "descarregado_nao_extraido", "extracao_vazia", "item_ausente_na_extracao"}

# ---------------------------------------------------------------- utilitários
ROMAN = {"I": 1, "II": 2, "III": 3, "IV": 4, "V": 5, "VI": 6}
FOOTER = [
    re.compile(r"^Prova\s+\S+.*(P[áa]gina|P[áa]g\.)", re.I),
    re.compile(r"^Prova\s+\d+\s*[/•|]", re.I),
    re.compile(r"^V\.\s?S\.\s?F\.\s?F\.?$", re.I),
    re.compile(r"^\d{3}\.V\d/\d+$"),
    re.compile(r"^\d{3}/[A-Za-z0-9./]+$"),
    re.compile(r"^P[áa]gina\s+[\w/ ]+$", re.I),
    re.compile(r"^=+PAGINA"),
]
POINTS_ONLY = re.compile(r"^(?:\(?\s*)?(\d{1,3})\s*pontos?\s*\)?\.?$", re.I)
LEADER = re.compile(r"[.…·]{4,}")
RANGE = re.compile(r"^(?P<a>\d{1,2}\.\d{1,2})\.?\s*a\s*(?P<b>\d{1,2}\.\d{1,2})\.?(?P<rest>.*)$")
HEAD = re.compile(r"^(?P<num>\d{1,2}(?:\.\d{1,2}){0,3})\s*\.?(?P<rest>(?:\s.*)?)$")
GROUP = re.compile(r"^(?:GRUPO|Grupo|PARTE|Parte|Parte|ACTIVIDADE|Actividade|Atividade|ATIVIDADE)\s+(?P<tok>[IVX]+|[A-Z])\b(?P<rest>.*)$")


def norm_num(s):
    return re.sub(r"\.+$", "", str(s or "").strip())


def clean(line):
    return re.sub(r"\s+", " ", line.replace("\t", " ")).strip()


def tok_idx(t):
    if t is None:
        return None
    return ROMAN.get(t) or (ord(t) - 64 if len(t) == 1 and t.isalpha() else None)


def group_token(gid):
    if not gid:
        return None
    t = str(gid).split("_")[-1].upper()
    return t if re.fullmatch(r"[IVX]+|[A-Z]", t) else None


def page_lines(doc, job, ocr_pages):
    """[(página, texto, origem)] já limpas; origem 'texto' ou 'ocr'."""
    out = []
    for n, p in enumerate(doc, 1):
        t = p.get_text("text")
        origem = "texto"
        if len(t.strip()) < 40:
            f = f"{OCRDIR}/{job}.p{n}.txt"
            if os.path.exists(f):
                t = open(f, encoding="utf-8").read()
                origem = "ocr"
                ocr_pages.add(n)
        for raw in t.split("\n"):
            c = clean(raw)
            if not c or any(r.match(c) for r in FOOTER):
                continue
            out.append((n, c, origem))
    return out


def sem_acentos(t):
    import unicodedata
    return "".join(c for c in unicodedata.normalize("NFD", t) if unicodedata.category(c) != "Mn").lower()


def identidade(doc, disciplina, ano, codigo):
    """Confronta as 3 primeiras páginas do PDF com a prova (disciplina, ano, ciclo). Devolve motivo de rejeição ou None."""
    txt = " ".join(doc[n].get_text("text") for n in range(min(3, doc.page_count)))
    if len(txt.strip()) < 200:
        return None  # digitalizado: não dá para confrontar
    t = sem_acentos(txt)
    chave = sem_acentos(str(disciplina or "").split("(")[0].split()[0]) if disciplina else ""
    if chave and chave not in t and re.search(r"prova (final|escrita|de aferi|\d)|exame (final|nacional)", t):
        return f"o PDF não menciona a disciplina «{disciplina}» (é outro documento)"
    anos = set(re.findall(r"\b(19\d\d|20\d\d)\b", t))
    if ano and anos and not any(abs(int(a) - int(ano)) <= 1 for a in anos if str(ano).isdigit()):
        return f"o PDF refere os anos {sorted(anos)[:4]} e não {ano}"
    mc = re.match(r"^(\d)-", str(codigo or ""))
    if mc:
        d = int(mc.group(1))
        ciclo = "1" if d <= 4 else "2"
        outros = {"1", "2", "3"} - {ciclo}
        achados = set(re.findall(r"\b([123])\.?\s?[ºo]\s*ciclo", t))
        if achados and ciclo not in achados:
            return f"o PDF é do {sorted(achados)[0]}.º ciclo e a prova é do {ciclo}.º ciclo"
    return None


def parse_headings(lines):
    """Candidatos a cabeçalho: [{i, num, tier, pts, pts_list, rest}]."""
    hs = []
    for i, (pg, c, _o) in enumerate(lines):
        mr = RANGE.match(c)
        if mr:
            pa, pb = mr.group("a").split("."), mr.group("b").split(".")
            if pa[0] == pb[0] and int(pb[1]) > int(pa[1]):
                mp = re.search(r"\(\s*(\d+)\s*[×x]\s*(\d+)\s*pontos?", c)
                pp = int(mp.group(2)) if mp else None
                for k, n in enumerate(range(int(pa[1]), int(pb[1]) + 1)):
                    hs.append({"i": i, "k": k, "num": f"{pa[0]}.{n}", "tier": 1, "pts": pp, "pts_list": [], "rest": clean(LEADER.sub(" ", mr.group("rest"))), "page": pg, "gama": f"{mr.group('a')} a {mr.group('b')}"})
                continue
        m = HEAD.match(c)
        if not m:
            continue
        num, rest = m.group("num"), clean(m.group("rest"))
        has_leader = bool(LEADER.search(rest))
        rest_nl = clean(LEADER.sub(" ", rest))
        pts = None
        pts_list = []
        mp = re.search(r"(\d{1,3})\s*pontos?\b", rest_nl, re.I)
        if mp:
            pts = int(mp.group(1))
            rest_nl = clean(re.sub(r"\d{1,3}\s*pontos?\b", "", rest_nl, flags=re.I))
        # linhas seguintes: pontilhado isolado, «N pontos» ou, no máximo, 2 inteiros isolados (colunas de cotação)
        k = i + 1
        bare = []
        while k < len(lines) and k <= i + 5:
            t = lines[k][1]
            if LEADER.fullmatch(t):
                has_leader = has_leader or not rest_nl
                k += 1
                continue
            mp2 = POINTS_ONLY.match(t)
            if mp2:
                if pts is None:
                    pts = int(mp2.group(1))
                k += 1
                continue
            if re.fullmatch(r"\(?[A-E]\)?\.?", t) and not bare and k == i + 1 + sum(1 for x in lines[i + 1:k] if LEADER.fullmatch(x[1])):
                k += 1
                continue
            if re.fullmatch(r"\d{1,3}", t) and len(bare) < 2:
                bare.append(int(t))
                k += 1
                continue
            break
        if pts is None and bare:
            pts_list = bare
            if len(bare) == 1:
                pts = bare[0]
        if re.match(r"^(pontos?|%|\d)", rest_nl, re.I) and not has_leader:
            continue
        if has_leader:
            tier = 1
        elif not rest_nl:
            tier = 2
        elif re.match(r"^[A-ZÁÉÍÓÚÂÊÔÃÕÇ(«\"“a-z]", rest_nl) and c[len(num):len(num) + 1] in (".", " "):
            tier = 3
        else:
            continue
        hs.append({"i": i, "num": num, "tier": tier, "pts": pts, "pts_list": pts_list, "rest": rest_nl, "page": pg})
    return hs


def group_markers(lines):
    ms = []
    for i, (pg, c, _o) in enumerate(lines):
        m = GROUP.match(c)
        if m and (LEADER.search(c) or len(c) < 60):
            mp = re.search(r"(\d{1,3})\s*pontos?\b", c) or (re.fullmatch(r"(\d{1,3})\s*pontos?", lines[i + 1][1]) if i + 1 < len(lines) else None)
            ms.append({"i": i, "tok": m.group("tok").upper(), "pts": int(mp.group(1)) if mp else None, "txt": clean(LEADER.sub(" ", c))})
    return ms


SECAO = re.compile(r"^(crit[ée]rios\s+(de\s+classifica[çc][ãa]o\s+)?espec[íi]ficos|espec[íi]ficos\s+de\s+classifica)", re.I)


def inicio_especificos(lines):
    """Linha onde começam os critérios específicos (evita cotações, enunciado e critérios gerais)."""
    for i, (_pg, c, _o) in enumerate(lines):
        if SECAO.match(c) and len(c) < 80:
            return i
    return 0


def body_lines(lines, a, b):
    out = []
    for k in range(a, b):
        out.append(lines[k][1])
    return out


def meaningful(body):
    """Corpo com conteúdo (a tabela de cotações só tem «N pontos»)."""
    keep = [x for x in body if not POINTS_ONLY.match(x) and not re.match(r"^(TOTAL|Total)\b", x) and not LEADER.fullmatch(x)]
    return sum(len(x) for x in keep) >= 3


def align(questions, lines, hs, markers, use_groups):
    """Alinha perguntas (por ordem) com cabeçalhos. Devolve {índice da pergunta: cabeçalho} e razões de falha."""
    res, why = {}, {}
    ptr = (0, 0)
    marker_at = lambda idx: ([m for m in markers if m["i"] < idx] or [None])[-1]
    for qi, q in enumerate(questions):
        num = norm_num(q.get("number"))
        tok = group_token(q.get("groupId")) if use_groups else None
        cands = []
        for h in hs:
            if (h["i"], h.get("k", 0)) < ptr or h["num"] != num:
                continue
            if tok:
                mk = marker_at(h["i"])
                if not mk or tok_idx(mk["tok"]) != tok_idx(tok):
                    continue
            nxt = next((x["i"] for x in hs if x["i"] > h["i"]), len(lines))
            if len(h["rest"]) < 3 and not meaningful(body_lines(lines, h["i"] + 1, nxt)):
                continue
            cands.append(h)
        # o cabeçalho mais forte (pontilhado + cotação) dentro do mesmo grupo; em empate, o primeiro
        found = min(cands, key=lambda h: (h["tier"], h["i"])) if cands else None
        if (not found or found.get("pts") is None) and tok and q.get("points") is not None:
            # item único do grupo: o critério é o do próprio grupo (cabeçalho «GRUPO III ..... 42 pontos»)
            irmaos = [x for x in questions if x.get("groupId") == q.get("groupId")]
            if len(irmaos) == 1:
                mk = [m for m in markers if tok_idx(m["tok"]) == tok_idx(tok) and m["i"] >= ptr[0] and m.get("pts") == int(q["points"])]
                if mk:
                    found = {"i": mk[0]["i"], "num": num, "tier": 1, "pts": mk[0]["pts"], "pts_list": [], "rest": mk[0]["txt"], "page": lines[mk[0]["i"]][0], "grupo": True}
        if found:
            res[qi] = found
            ptr = (found["i"], found.get("k", 0) + 1)
        else:
            why[qi] = "cabeçalho do item não encontrado no PDF (número/grupo/sequência)"
    return res, why


def opts_ok(q, letter):
    opts = {str(o.get("letter", "")).upper() for o in (q.get("options") or [])}
    return (letter.upper() in opts) if opts else None


def answer_tabela(body, num):
    """Tabela «Itens … Chave …» (um item por coluna): devolve a chave do item `num`."""
    try:
        i0 = next(k for k, x in enumerate(body) if re.fullmatch(r"Itens?", x, re.I))
        ik = next(k for k, x in enumerate(body) if k > i0 and re.fullmatch(r"Chaves?", x, re.I))
    except StopIteration:
        return None
    itens = [norm_num(x) for x in body[i0 + 1:ik] if re.fullmatch(r"\d{1,2}\.\d{1,2}\.?", x)]
    chaves = [x for x in body[ik + 1:ik + 1 + len(itens)] if re.fullmatch(r"\(?[A-E]\)?", x)]
    if itens and len(chaves) == len(itens) and num in itens:
        return chaves[itens.index(num)].strip("()")
    return None


def answer_from(body, q, version):
    opts = {str(o.get("letter", "")).upper() for o in (q.get("options") or [])}
    txt = " ".join(body[:6])
    mv = re.findall(r"vers[ãa]o\s*(\d)\s*[:\-–]?\s*\(?([A-E])\)?", txt, re.I)
    if mv:
        if not version:
            return None, "chaves por versão e a versão da prova não consta"
        sel = {l.upper() for v, l in mv if v == str(version)}
        if len(sel) == 1:
            return sel.pop(), None
        return None, "chave da versão da prova não identificada"
    if re.search(r"vers[ãa]o", txt, re.I):
        return None, "versões referidas sem chave por versão"
    letters = set()
    for x in body[:4]:
        m = re.fullmatch(r"\(?\s*([A-E])\s*\)?\.?", x)
        if m:
            letters.add(m.group(1).upper())
        m = re.search(r"(?:Resposta|Op[çc][ãa]o|Chave)[^:(]*[:\-]?\s*\(?\s*([A-E])\s*\)?\b", x, re.I)
        if m:
            letters.add(m.group(1).upper())
    if not letters and opts and q.get("type") == "multiple_choice":
        mt = re.search(r"(?:Assinala apenas|Chave)\s*:\s*[–-]?\s*(.+)", " ".join(body[:3]), re.I)
        if mt:
            alvo = re.sub(r"[^\w]+", " ", sem_acentos(mt.group(1))).strip()
            hit = [str(o.get("letter", "")).upper() for o in q.get("options") or [] if alvo and re.sub(r"[^\w]+", " ", sem_acentos(o.get("text", ""))).strip().startswith(alvo[:40]) and len(alvo) >= 6]
            if len(hit) == 1:
                return hit[0], None
    if len(letters) == 1:
        l = letters.pop()
        if not opts or l in opts:
            return l, None
        return None, "letra fora das opções da pergunta"
    return None, None


# ---------------------------------------------------------------- prova
def processar(job, itens, jobs_by_id):
    exam = json.load(open(f"data/output/{job}.json", encoding="utf-8"))
    qs = exam["questions"]
    meta = exam.get("metadata", {})
    jb = jobs_by_id.get(job, {})
    version = jb.get("examVersion") or meta.get("examVersion")
    pdf = itens[0].get("pdfCriterios")
    cands = [pdf] if pdf else []
    for suf in ("_eduqa.pdf", "_eduqa_cc.pdf", "_criterios.pdf"):
        c = f"data/uploads/criteria/{job}{suf}"
        if os.path.exists(c) and c not in cands:
            cands.append(c)
    cands = [c for c in cands if c and os.path.exists(c)]
    base = {"job": job, "disciplina": itens[0]["disciplina"], "ano": itens[0]["ano"], "fase": itens[0]["fase"], "codigo": itens[0]["codigo"],
            "versao": version, "casos": []}
    em_falta = {i["loc"].split("#")[1]: i for i in itens}
    if not cands:
        base["pdf"] = None
        for qid, it in em_falta.items():
            base["casos"].append({"loc": it["loc"], "causa": it["causa"], "veredicto": "PENDENTE",
                                  "motivo": "o arquivo oficial (IAVE/EduQA) não publica os critérios desta prova: sondagem do ficheiro irmão devolveu 403 (ver downloads.json)"})
        return base, None
    # a pergunta pode ter mais de um PDF candidato (critérios + CC escrita); usa-se o que alinha mais perguntas
    melhor = None
    rejeitados = []
    for pdf in cands:
        doc = fitz.open(pdf)
        rej = identidade(doc, base["disciplina"], base["ano"], base["codigo"])
        if rej:
            rejeitados.append((pdf, rej))
            continue
        ocr_pages = set()
        lines = page_lines(doc, job, ocr_pages)
        ini = inicio_especificos(lines)
        hs_all = [h for h in parse_headings(lines) if h["i"] >= ini]
        markers = [x for x in group_markers(lines) if x["i"] >= max(0, ini - 3)]
        use_groups = any(group_token(q.get("groupId")) for q in qs) and bool(markers)
        best = None
        for maxtier in (1, 2, 3):
            hs = [h for h in hs_all if h["tier"] <= maxtier]
            al, why = align(qs, lines, hs, markers, use_groups)
            alvo = sum(1 for qi, q in enumerate(qs) if q["questionId"] in em_falta and qi in al)
            tot = len(al)
            if best is None or (alvo, tot) > (best[0], best[1]):
                best = (alvo, tot, maxtier, al, why, hs)
        cand = {"pdf": pdf, "doc": doc, "lines": lines, "ocr_pages": ocr_pages, "use_groups": use_groups, "markers": markers, "best": best, "paginas": doc.page_count}
        if melhor is None or (best[0], best[1]) > (melhor["best"][0], melhor["best"][1]):
            melhor = cand
    if melhor is None:
        base["pdf"] = cands[0]
        base["pdfRejeitado"] = rejeitados[0][1]
        for qid, it in em_falta.items():
            extra = ""
            if re.search(r"_0_(s50rg7|cqo70i)$", job):
                extra = " — o ficheiro do arquivo oficial (mat_42_1C_nF_2015_cc.pdf) é mesmo o do Português 41 (tamanho remoto igual ao local), erro do próprio arquivo"
            base["casos"].append({"loc": it["loc"], "causa": it["causa"], "veredicto": "PENDENTE", "motivo": "PDF dos critérios não corresponde à prova: " + rejeitados[0][1] + extra})
        return base, None
    m = melhor
    alvo, tot, maxtier, al, why, hs = m["best"]
    lines, doc = m["lines"], m["doc"]
    base.update({"pdf": m["pdf"], "paginas": m["paginas"], "paginasOcr": sorted(m["ocr_pages"]), "tier": maxtier, "alinhadas": tot, "perguntas": len(qs),
                 "usaGrupos": m["use_groups"]})
    heads_sorted = sorted(al.items(), key=lambda kv: (kv[1]["i"], kv[1].get("k", 0)))
    nxt_of = {}
    for k, (qi, h) in enumerate(heads_sorted):
        fim = next((x[1]["i"] for x in heads_sorted[k + 1:] if x[1]["i"] > h["i"]), len(lines))
        # termina também no próximo marcador de grupo
        mk = [x["i"] for x in m["markers"] if x["i"] > h["i"]]
        if mk and mk[0] < fim:
            fim = mk[0]
        fimtab = next((k2 for k2 in range(h["i"] + 1, fim) if re.match(r"^(COTA[ÇC][ÕO]ES|TOTAL)\b", lines[k2][1])), None)
        if fimtab is not None:
            fim = fimtab
        nxt_of[qi] = fim
    items_out = []
    for qi, q in enumerate(qs):
        qid = q["questionId"]
        alvo_q = em_falta.get(qid)
        h = al.get(qi)
        if h is None:
            if alvo_q:
                filhos = [x["questionId"] for x in qs if norm_num(x.get("number")).startswith(norm_num(q.get("number")) + ".") and x.get("groupId") == q.get("groupId")]
                motivo_h = why.get(qi, "sem cabeçalho")
                if re.match(r"^Section\b", str(q.get("number") or ""), re.I):
                    motivo_h = "item de ensaio «Section N»: o critério é a grelha geral da parte B (capacidades/competências), sem entrada própria por item"
                elif m["ocr_pages"]:
                    motivo_h = "PDF digitalizado (OCR local, baixa fiabilidade): cabeçalho do item não reconhecido com segurança; só com leitura de imagem"
                if filhos:
                    motivo_h = f"pergunta-mãe (enunciado comum de {', '.join(filhos[:4])}): o critério está nas alíneas, não há critério próprio"
                base["casos"].append({"loc": alvo_q["loc"], "causa": alvo_q["causa"], "veredicto": "PENDENTE", "motivo": motivo_h})
            continue
        a, b = h["i"], nxt_of[qi]
        corpo = [lines[k][1] for k in range(a + 1, b) if not LEADER.fullmatch(lines[k][1])]
        # remove a linha de cotação isolada logo a seguir ao cabeçalho do texto do critério
        if h.get("gama"):
            head_txt = clean(f"{h['gama']}. {h['rest']}")
        elif h.get("grupo"):
            head_txt = clean(h["rest"])
        else:
            head_txt = clean(" ".join(filter(None, [f"{h['num']}.", h["rest"], f"{h['pts']} pontos" if h["pts"] is not None else ""])))
        texto = "\n".join([head_txt] + [x for x in corpo if not (POINTS_ONLY.match(x) and corpo.index(x) < 2)])
        texto = texto[:6000]
        paginas = sorted({lines[k][0] for k in range(a, max(a + 1, b))})
        ocr = any(lines[k][2] == "ocr" for k in range(a, max(a + 1, b)))
        pts_q = q.get("points")
        motivo = None
        conf = "alta"
        if h["pts"] is None and h.get("pts_list") and pts_q is not None and int(pts_q) in h["pts_list"]:
            h = dict(h, pts=int(pts_q))
            conf = "media"
        if h["pts"] is None:
            motivo = "o cabeçalho do critério não traz cotação para confrontar com a pergunta"
        elif pts_q is None:
            conf = "media"
        elif int(pts_q) != h["pts"]:
            motivo = f"cotação diverge: pergunta {pts_q}, critério {h['pts']}"
        if not motivo and m["use_groups"] is False and any(group_token(x.get("groupId")) for x in qs):
            conf = "media"
        if not motivo and h["tier"] == 3:
            conf = "media"
        ans, ansmsg = (None, None)
        if q.get("type") in ("multiple_choice", "true_false", "multi_select") or q.get("options"):
            ans, ansmsg = answer_from(([h['rest']] if h['rest'] else []) + [x for x in corpo[:8] if not re.fullmatch(r'\d{1,3}', x)], q, version)
            if not ans and h.get("gama"):
                ans = answer_tabela(corpo, norm_num(q.get("number")))
                if ans and opts_ok(q, ans) is False:
                    ans = None
        item = {"groupId": q.get("groupId") or "", "number": norm_num(q.get("number")), "points": h["pts"], "type": q.get("type"),
                "rawText": texto, "sourcePages": paginas, "confidence": 0.95 if conf == "alta" else 0.8, "source": "k2_ocr_windows" if ocr else "k2_text_layer",
                "questionId": qid, "match": "k2_alinhamento", "status": "matched", "criteriaId": f"{job}__k2__{qid}", "sourcePage": paginas[0] if paginas else None}
        if ans:
            item["answer"] = ans
            item["correctAnswer"] = {"v" + str(version or 1): ans}
        items_out.append(item)
        if alvo_q:
            cid = f"{(base['codigo'] or '').strip()}"
            caso = {"loc": alvo_q["loc"], "causa": alvo_q["causa"], "numero": norm_num(q.get("number")), "grupo": q.get("groupId"), "paginaCriterios": paginas[0] if paginas else None,
                    "cabecalho": head_txt[:120], "cotacaoCriterio": h["pts"], "cotacaoPergunta": pts_q, "confianca": conf, "origem": "OCR local (Windows.Media.Ocr)" if ocr else "camada de texto do PDF"}
            if motivo:
                caso.update({"veredicto": "PENDENTE", "motivo": motivo})
            elif ocr:
                caso.update({"veredicto": "PENDENTE", "motivo": "texto vindo de OCR automático: só entra como proposta depois de confirmado na imagem da página (ver K2-criterios-ocr)"})
            else:
                caso["veredicto"] = "PROPOSTA"
                if ansmsg:
                    caso["notaChave"] = ansmsg
                elif ans and re.search(r"vers[ãa]o\s*\d", texto, re.I):
                    caso["notaChave"] = f"chave da versão {version} da prova (versão registada em jobs.json); o critério traz as chaves de todas as versões"
                caso["payload"] = {"op": "criterion", "text": texto, "points": h["pts"]}
                if ans:
                    caso["payload"]["answer"] = ans
                fase = str(base["fase"] or "")
                caso["payload"]["source"] = f"Critérios {base['codigo']}, {fase + '.ª F. ' if fase.isdigit() else (fase + ' ' if fase else '')}{base['ano']}, p. {paginas[0]}: «{head_txt[:90]}»"
            base["casos"].append(caso)
    # perguntas em falta sem cabeçalho alinhado já registadas acima
    crit = {"examId": job, "status": "k2_extracao_local", "metadata": {"subject": base["disciplina"], "year": base["ano"], "phase": base["fase"], "examCode": base["codigo"],
            "documentType": "criteria", "sourcePdf": m["pdf"], "pages": m["paginas"], "extractionMode": "k2_text_layer" + ("+ocr_windows" if m["ocr_pages"] else ""),
            "geradoEm": datetime.now(timezone.utc).isoformat(), "examVersion": version}, "answerKeys": [], "items": items_out,
            "audit": {"verdict": "k2", "alinhadas": tot, "perguntas": len(qs)}}
    return base, crit


def main(argv):
    d = json.load(open("data/question-quality/k1/criterios.json", encoding="utf-8"))
    por_job = {}
    for i in d["itens"]:
        if i["causa"] in CAUSAS:
            por_job.setdefault(i["loc"].split("#")[0], []).append(i)
    jobs = {j["id"]: j for j in json.load(open("data/jobs.json", encoding="utf-8"))}
    only = argv[argv.index("--job") + 1] if "--job" in argv else None
    refazer = "--refazer" in argv
    os.makedirs(OUT, exist_ok=True)
    if "--agregar" not in argv:
        for job, itens in por_job.items():
            if only and not job.endswith(only):
                continue
            rf = f"{OUT}/{job}.resultado.json"
            if os.path.exists(rf) and not refazer:
                continue
            try:
                res, crit = processar(job, itens, jobs)
            except Exception as e:  # noqa: BLE001
                res, crit = {"job": job, "erro": repr(e), "casos": [{"loc": i["loc"], "causa": i["causa"], "veredicto": "PENDENTE", "motivo": f"erro no extrator: {e!r}"} for i in itens]}, None
            json.dump(res, open(rf, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
            if crit:
                json.dump(crit, open(f"{OUT}/{job}.criteria.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
            n = res["casos"]
            print(job[-8:], res.get("disciplina"), res.get("ano"), res.get("fase"), "| alinhadas", res.get("alinhadas"), "/", res.get("perguntas"), "| PROPOSTA",
                  sum(1 for c in n if c["veredicto"] == "PROPOSTA"), "PENDENTE", sum(1 for c in n if c["veredicto"] == "PENDENTE"))
    if "--agregar" in argv or not only:
        agregar(por_job)


def agregar(por_job):
    props, casos = [], []
    for job in por_job:
        rf = f"{OUT}/{job}.resultado.json"
        if not os.path.exists(rf):
            continue
        r = json.load(open(rf, encoding="utf-8"))
        for c in r["casos"]:
            casos.append({"job": job, "disciplina": r.get("disciplina"), "ano": r.get("ano"), "fase": r.get("fase"), **{k: v for k, v in c.items() if k != "payload"}})
            if c["veredicto"] == "PROPOSTA":
                props.append({"loc": c["loc"], "payload": c["payload"], "fonte": c["payload"]["source"],
                              "risco": "baixo" if c.get("confianca") == "alta" else "medio", "nota": c.get("notaChave", "")})
    agora = datetime.now(timezone.utc).isoformat()
    json.dump({"frente": "criterios-extracao", "geradoEm": agora, "propostas": props}, open(f"{OUT}/propostas.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    por_causa = {}
    for c in casos:
        k = por_causa.setdefault(c["causa"], {"PROPOSTA": 0, "PENDENTE": 0})
        k[c["veredicto"]] += 1
    json.dump({"geradoEm": agora, "total": len(casos), "porCausa": por_causa, "casos": casos}, open(f"{OUT}/resultado.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(json.dumps({"total": len(casos), "porCausa": por_causa, "propostas": len(props)}, ensure_ascii=False))


if __name__ == "__main__":
    main(sys.argv)
