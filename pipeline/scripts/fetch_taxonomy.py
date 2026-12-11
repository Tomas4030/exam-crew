"""Download the Aprendizagens Essenciais topics (the company site is the source of truth) into
pipeline/data/taxonomy.json: subject -> grade -> theme -> topic -> items, with stable ids.

Run: uv run python scripts/fetch_taxonomy.py
"""
from __future__ import annotations

import argparse
import json
import os
import re
import unicodedata
import urllib.request
from datetime import date
from html import unescape
from html.parser import HTMLParser
from pathlib import Path

BASE = "https://www.ginasiosdavinci.com/aprendizagens_essenciais.php"
# National exams test the whole secondary cycle (10.º-12.º), so every exam gets the three grades.
ALL_GRADES = ("10", "11", "12")


def biennial(sslug: str) -> tuple[str, dict[str, str]]:
    """11.º ano exams cover the 10.º and 11.º topics."""
    return sslug, {g: f"{sslug}-{g}-ano" for g in ("10", "11")}


# subject -> id slug (all grades 10-12, page "<slug>-<grade>-ano") or (id slug, {grade: page slug}).
SUBJECTS = {
    "Matemática A": "matematica-a",
    "História A": "historia-a",
    "Português": "portugues",
    "Desenho A": "desenho-a",
    "Biologia e Geologia": biennial("biologia-e-geologia"),
    "Física e Química A": biennial("fisica-e-quimica-a"),
    "Geografia A": biennial("geografia-a"),
    "Filosofia": biennial("filosofia"),
    "Economia A": biennial("economia-a"),
    "Matemática B": biennial("matematica-b"),
    "MACS": biennial("macs"),
    "Geometria Descritiva A": biennial("geometria-descritiva-a"),
    "História B": biennial("historia-b"),
    "História da Cultura e das Artes": biennial("historia-da-cultura-e-das-artes"),
    "Inglês": biennial("ingles"),
    "Latim A": biennial("latim-a"),
    "Literatura Portuguesa": biennial("literatura-portuguesa"),
    # Foreign languages, from the exam covers: 517 Francês and 847 Espanhol are continuação (bienal);
    # 547 Espanhol and 501 Alemão are iniciação (bienal).
    "Francês": ("frances", {"11": "frances-continuacao-11-ano"}),
    "Espanhol": ("espanhol", {"11": "espanhol-continuacao-11-ano"}),
    "Espanhol Iniciação": ("espanhol-iniciacao", {"10": "espanhol-10-ano-iniciacao", "11": "espanhol-iniciacao-11-ano"}),
    "Alemão": ("alemao", {"10": "alemao-10-ano", "11": "alemao-11-ano"}),  # Alemão Iniciação pages
    # Provas finais do 9.º ano: they test the whole 3.º ciclo (7.º-9.º).
    "Matemática 9.º ano": ("matematica-3-ciclo", {g: f"matematica-{g}-ano" for g in ("7", "8", "9")}),
    "Português 9.º ano": ("portugues-3-ciclo", {g: f"portugues-{g}-ano" for g in ("7", "8", "9")}),
}


def basic(sslug: str, grades: tuple[str, ...], *pages: str) -> tuple[str, dict[str, list[str]]]:
    """Provas de aferição and provas finais of the 1.º and 2.º ciclos test the years up to the prova:
    every grade gets the pages of each named subject ("matematica" -> "matematica-<grade>-ano")."""
    return sslug, {g: [f"{p}-{g}-ano" for p in pages] for g in grades}


# Provas do ensino básico (2.º, 4.º, 5.º, 6.º and 8.º ano). Joint provas (Matemática e Estudo do Meio, ...) get the
# topics of both subjects. Ciências Naturais starts in the 5.º ano, so the 4.º ano gives only Matemática.
SUBJECTS.update({
    "Português e Estudo do Meio 2.º ano": basic("portugues-estudo-do-meio-2-ano", ("1", "2"), "portugues", "estudo-do-meio"),
    "Matemática e Estudo do Meio 2.º ano": basic("matematica-estudo-do-meio-2-ano", ("1", "2"), "matematica", "estudo-do-meio"),
    "Português 4.º ano": basic("portugues-1-ciclo", ("1", "2", "3", "4"), "portugues"),
    "Matemática 4.º ano": basic("matematica-1-ciclo", ("1", "2", "3", "4"), "matematica"),
    "Português 5.º ano": basic("portugues-5-ano", ("4", "5"), "portugues"),
    "Matemática 5.º ano": basic("matematica-5-ano", ("4", "5"), "matematica"),
    "Matemática e Ciências Naturais 5.º ano": ("matematica-ciencias-5-ano", {
        "4": ["matematica-4-ano"], "5": ["matematica-5-ano", "ciencias-naturais-5-ano"]}),
    "História e Geografia de Portugal 5.º ano": basic("hgp-5-ano", ("5",), "historia-e-geografia-de-portugal"),
    "Inglês 5.º ano": basic("ingles-5-ano", ("5",), "ingles"),
    "Português 6.º ano": basic("portugues-2-ciclo", ("5", "6"), "portugues"),
    "Matemática 6.º ano": basic("matematica-2-ciclo", ("5", "6"), "matematica"),
    "Português 8.º ano": basic("portugues-8-ano", ("7", "8"), "portugues"),
    "Matemática 8.º ano": basic("matematica-8-ano", ("7", "8"), "matematica"),
    "Ciências Naturais e Físico-Química 8.º ano": basic("ciencias-fisico-quimica-8-ano", ("7", "8"), "ciencias-naturais", "fisico-quimica"),
    "História 8.º ano": basic("historia-8-ano", ("7", "8"), "historia"),
    "Inglês 8.º ano": basic("ingles-8-ano", ("7", "8"), "ingles"),
})
OUT = Path(__file__).resolve().parent.parent / "data" / "taxonomy.json"


def slug(text: str) -> str:
    t = unicodedata.normalize("NFD", text.lower())
    t = "".join(c for c in t if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]+", "-", t).strip("-")[:60]


class Topics(HTMLParser):
    """Reads <div class="tema-bloco"><h3>theme</h3><ul class="topicos-lista"><li><strong>topic</strong>
    <ul class="subtopicos"><li>item</li>...</ul></li>...</ul></div>."""

    def __init__(self) -> None:
        super().__init__()
        self.themes: list[dict] = []
        self.stack: list[str] = []  # open tags inside the current theme block
        self.in_block = 0
        self.buf: list[str] = []
        self.capture: str | None = None

    def handle_starttag(self, tag, attrs):
        cls = dict(attrs).get("class") or ""
        if tag == "div" and "tema-bloco" in cls:
            self.in_block = 1
            self.themes.append({"title": "", "topics": []})
            return
        if not self.in_block:
            return
        if tag == "div":
            self.in_block += 1
        self.stack.append(cls if tag == "ul" else tag)
        if tag == "h3":
            self.capture, self.buf = "theme", []
        elif tag == "strong" and self.stack[-2:-1] == ["li"] and "subtopicos" not in self.stack:
            self.capture, self.buf = "topic", []
        elif tag == "li":
            # a topic <li> sits in "topicos-lista"; an item <li> sits in "subtopicos"
            self.capture, self.buf = ("item" if self.stack[-2:-1] == ["subtopicos"] else "topic-li"), []

    def handle_endtag(self, tag):
        if not self.in_block:
            return
        if tag == "div":
            self.in_block -= 1
            return
        text = " ".join("".join(self.buf).split())
        theme = self.themes[-1]
        if tag == "h3" and self.capture == "theme":
            theme["title"] = text
            self.capture = None
        elif tag == "strong" and self.capture == "topic":
            theme["topics"].append({"title": text.rstrip(":"), "items": []})
            self.capture = None
        elif tag == "li" and self.capture == "item" and text:
            theme["topics"][-1]["items"].append(text)
            self.capture = None
        elif tag == "li" and self.capture == "topic-li" and text:
            # topic written as plain <li> without <strong>/sub-list
            theme["topics"].append({"title": text, "items": []})
            self.capture = None
        if self.stack:
            self.stack.pop()

    def handle_data(self, data):
        if self.capture:
            self.buf.append(data)


def flat_topics(html: str) -> list[dict]:
    """Other page layout: one <ul class="topicos"> where "Tema — Tópico: 1st item" opens a topic
    and the following plain <li> are its items."""
    m = re.search(r'<ul class="topicos">(.*?)</ul>', html, re.S)
    if not m:
        return []
    themes: list[dict] = []
    for li in re.findall(r"<li>(.*?)</li>", m.group(1), re.S):
        text = " ".join(unescape(re.sub(r"<[^>]+>", " ", li)).split())
        head = re.match(r"^(.+?) — (.+?): (.+)$", text)
        if head:
            theme, topic, first = head.groups()
            if not themes or themes[-1]["title"] != theme:
                themes.append({"title": theme, "topics": []})
            themes[-1]["topics"].append({"title": topic, "items": [first]})
        elif themes:
            themes[-1]["topics"][-1]["items"].append(text)
        else:
            themes.append({"title": "Conteúdos", "topics": [{"title": text, "items": []}]})
    return themes


def module_topics(html: str) -> list[dict]:
    """Third layout (e.g. História da Cultura e das Artes): <ul class="topicos-lista"><li><div>Módulo</div>
    <div><strong>Topicos</strong><ul><li><strong>topic</strong><ul class="subtopicos"><li>item</li>...</ul></li>...</ul></div></li>."""
    start = html.find('<ul class="topicos-lista">')
    if start < 0:
        return []
    clean = lambda h: " ".join(unescape(re.sub(r"<[^>]+>", " ", h)).split())
    themes: list[dict] = []
    for seg in html[start:].split("<li><div>")[1:]:
        title, _, rest = seg.partition("</div>")
        topics = [{"title": clean(t), "items": [clean(i) for i in re.findall(r"<li>(.*?)</li>", sub, re.S)]}
                  for t, sub in re.findall(r'<li><strong>(.*?)</strong><ul class="subtopicos">(.*?)</ul>', rest, re.S)]
        if topics:
            themes.append({"title": clean(title), "topics": topics})
    return themes


def fetch(url: str) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (exam-crew taxonomy)"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read().decode("utf-8")


def topic_ids(tax: dict) -> dict[str, tuple[str, str]]:
    """topic id -> (subject, grade) for every topic of a taxonomy."""
    return {tp["id"]: (s, g) for s, sd in tax.get("subjects", {}).items() for g, gd in sd["grades"].items()
            for th in gd["themes"] for tp in th["topics"]}


def check(new: dict, prev: dict | None, max_loss: float = 0.2) -> list[str]:
    """Problems that must stop a fetch from replacing a good taxonomy: duplicate ids (slug collisions),
    and against the previous file, lost subjects or grades, or a subject/grade losing over max_loss of its topics."""
    problems = []
    seen: dict[str, int] = {}
    for sd in new.get("subjects", {}).values():
        for gd in sd["grades"].values():
            for th in gd["themes"]:
                seen[th["id"]] = seen.get(th["id"], 0) + 1
                for tp in th["topics"]:
                    seen[tp["id"]] = seen.get(tp["id"], 0) + 1
    problems += [f"id repetido: {i} ({n}x)" for i, n in seen.items() if n > 1]
    if not prev:
        return problems
    for subj, sd in prev.get("subjects", {}).items():
        nd = new.get("subjects", {}).get(subj)
        if not nd:
            problems.append(f"disciplina desapareceu: {subj}")
            continue
        for g, gd in sd["grades"].items():
            ng = nd["grades"].get(g)
            if not ng:
                problems.append(f"ano desapareceu: {subj} {g}.º")
                continue
            before = {tp["id"] for t in gd["themes"] for tp in t["topics"]}
            after = {tp["id"] for t in ng["themes"] for tp in t["topics"]}
            if before and len(after) < len(before) * (1 - max_loss):
                problems.append(f"{subj} {g}.º: {len(before)} -> {len(after)} tópicos")
            # Same count but renamed titles change the slugs: classified questions would point to ids that are gone.
            elif before and len(before - after) > len(before) * max_loss:
                problems.append(f"{subj} {g}.º: {len(before - after)} de {len(before)} ids de tópicos mudaram")
    return problems


def diff(new: dict, prev: dict | None) -> dict:
    a, b = set(topic_ids(prev or {})), set(topic_ids(new))
    return {"added": sorted(b - a), "removed": sorted(a - b)}


def save(out: dict, force: bool = False) -> bool:
    """Replace taxonomy.json only when check() passes (or force); the previous file is kept as a snapshot
    in data/taxonomy_history/, and a rejected fetch goes to taxonomy.candidate.json for inspection."""
    prev = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() else None
    problems = check(out, prev)
    changes = diff(out, prev)
    print(json.dumps({"added": len(changes["added"]), "removed": changes["removed"][:50],
                      "removedCount": len(changes["removed"])}, ensure_ascii=False))
    OUT.parent.mkdir(parents=True, exist_ok=True)
    if problems and not force:
        cand = OUT.with_name("taxonomy.candidate.json")
        cand.write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
        print("RECUSADO (taxonomy.json não foi alterado):")
        for p in problems:
            print("  " + p)
        print(f"  candidato -> {cand}")
        print("  Revê e corre de novo com --force se a mudança for real.")
        return False
    if prev:
        hist = OUT.parent / "taxonomy_history"
        hist.mkdir(exist_ok=True)
        snap = hist / f"taxonomy-{prev.get('fetchedAt', 'unknown')}.json"
        n = 1
        while snap.exists() and snap.read_text(encoding="utf-8") != json.dumps(prev, ensure_ascii=False, indent=1):
            n += 1
            snap = hist / f"taxonomy-{prev.get('fetchedAt', 'unknown')}-{n}.json"
        if not snap.exists():
            snap.write_text(json.dumps(prev, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp = OUT.with_name(f".{OUT.name}.tmp")
    tmp.write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    os.replace(tmp, OUT)
    return True


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--force", action="store_true", help="replace taxonomy.json even if the checks fail")
    args = ap.parse_args()
    out = {"source": BASE, "fetchedAt": date.today().isoformat(), "subjects": {}}
    for subject, spec in SUBJECTS.items():
        sslug, pages = spec if isinstance(spec, tuple) else (spec, {g: f"{spec}-{g}-ano" for g in ALL_GRADES})
        grades = {}
        for grade, page in pages.items():
            themes, urls = [], []
            for pg in ([page] if isinstance(page, str) else page):
                url = f"{BASE}?slug={pg}"
                html = fetch(url)
                p = Topics()
                p.feed(html)
                found = (p.themes + flat_topics(html)) or module_topics(html)
                if not found:
                    print(f"AVISO: {subject} {grade}.º sem temas em {url}")
                urls.append(url)
                for th in found:
                    tid = f"{sslug}.{grade}.{slug(th['title'])}"
                    themes.append({
                        "id": tid,
                        "title": th["title"],
                        "topics": [{"id": f"{tid}.{slug(t['title'])}", "title": t["title"], "items": t["items"]} for t in th["topics"]],
                    })
            if not themes:
                continue
            grades[grade] = {"url": urls[0], **({"urls": urls} if len(urls) > 1 else {}), "themes": themes}
            n = sum(len(t["topics"]) for t in themes)
            print(f"{subject} {grade}.º: {len(themes)} temas, {n} tópicos")
        assert grades, f"no themes parsed for {subject}"
        out["subjects"][subject] = {"slug": sslug, "grades": grades}
    if save(out, force=args.force):
        print("->", OUT)
    else:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
