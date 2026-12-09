"""Download the Aprendizagens Essenciais topics (the company site is the source of truth) into
pipeline/data/taxonomy.json: subject -> grade -> theme -> topic -> items, with stable ids.

Run: uv run python scripts/fetch_taxonomy.py
"""
from __future__ import annotations

import json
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
}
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


def main() -> None:
    out = {"source": BASE, "fetchedAt": date.today().isoformat(), "subjects": {}}
    for subject, spec in SUBJECTS.items():
        sslug, pages = spec if isinstance(spec, tuple) else (spec, {g: f"{spec}-{g}-ano" for g in ALL_GRADES})
        grades = {}
        for grade, page in pages.items():
            url = f"{BASE}?slug={page}"
            html = fetch(url)
            p = Topics()
            p.feed(html)
            themes = []
            for th in (p.themes + flat_topics(html)) or module_topics(html):
                tid = f"{sslug}.{grade}.{slug(th['title'])}"
                themes.append({
                    "id": tid,
                    "title": th["title"],
                    "topics": [{"id": f"{tid}.{slug(t['title'])}", "title": t["title"], "items": t["items"]} for t in th["topics"]],
                })
            if not themes:
                print(f"AVISO: {subject} {grade}.º sem temas em {url}")
                continue
            grades[grade] = {"url": url, "themes": themes}
            n = sum(len(t["topics"]) for t in themes)
            print(f"{subject} {grade}.º: {len(themes)} temas, {n} tópicos")
        assert grades, f"no themes parsed for {subject}"
        out["subjects"][subject] = {"slug": sslug, "grades": grades}
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    print("->", OUT)


if __name__ == "__main__":
    main()
