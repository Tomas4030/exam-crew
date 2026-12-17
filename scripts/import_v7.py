"""Import the «exames-davinci-v7» design (the ZIP's dist/ folder) into src/site-export/v7/:
- v7.css: font.css, style.css, arquivo.css, hero.css and rodape.css, every rule scoped under .v7 (main -> .v7-main), so the
  design styles the new pages, the header and the footer without touching the exam pages' own styles (ex.css);
- fonts (Plus Jakarta Sans, Roboto Slab) and the logo;
- scenes.json: per subject page (path under the site base, e.g. "12-ano/matematica-a/"), the hero illustration with its
  training card, and the small subject icon of the archive lists; "": the home page illustration.
Usage (from exam-crew): python -I -X utf8 scripts/import_v7.py <dist folder of the prototype>"""
import json, os, re, shutil, sys

DIST = sys.argv[1]
OUT = "src/site-export/v7"
os.makedirs(f"{OUT}/fonts", exist_ok=True)
read = lambda f: open(os.path.join(DIST, f), encoding="utf-8").read()


def scope_selector(sel: str) -> str:
    out = []
    for part in sel.split(","):
        p = part.strip()
        if not p:
            continue
        p = re.sub(r"(?<![\w.#-])main(?![\w-])", ".v7-main", p)
        if p == "*":
            out += [".v7", ".v7 *"]
            continue
        m = re.match(r"^(html|body|:root)(?![\w-])", p)
        if m:
            rest = p[m.end():]
            out.append(".v7" + rest)
            continue
        # main is the .v7 element itself (main.v7.v7-main), so its rules take no .v7 ancestor
        out.append(p if p.startswith(".v7-main") else ".v7 " + p)
    return ",".join(out)


def scope(css: str) -> str:
    css = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
    res, i, n = [], 0, len(css)
    while i < n:
        j = css.find("{", i)
        if j < 0:
            break
        head = css[i:j].strip()
        # find the matching closing brace
        depth, k = 1, j + 1
        while k < n and depth:
            if css[k] == "{": depth += 1
            elif css[k] == "}": depth -= 1
            k += 1
        body = css[j + 1:k - 1]
        if head.startswith("@media") or head.startswith("@supports") or head.startswith("@container"):
            res.append(f"{head}{{{scope(body)}}}")
        elif head.startswith("@"):  # @keyframes, @font-face
            res.append(f"{head}{{{body}}}")
        else:
            res.append(f"{scope_selector(head)}{{{body.strip()}}}")
        i = k
    return "\n".join(res)


fonts = read("font.css")
for k in range(8):
    shutil.copy2(os.path.join(DIST, f"{k}.ttf"), f"{OUT}/fonts/{k}.ttf")
fonts = re.sub(r"url\((\d)\.ttf\)", r"url(v7/\1.ttf)", fonts)  # v7.css is served from assets/, the fonts from assets/v7/
css = fonts + "\n" + "\n".join(scope(read(f)) for f in ("style.css", "arquivo.css", "hero.css", "rodape.css"))
open(f"{OUT}/v7.css", "w", encoding="utf-8", newline="\n").write(css + "\n")
shutil.copy2(os.path.join(DIST, "logo.svg"), f"{OUT}/logo.svg")

scenes = {}
home = read("index.html")
files = {}  # page file -> path under the site base
for f in os.listdir(DIST):
    if f.endswith(".html"):
        u = re.search(r'<main data-url="/exercicios/([^"]*)"', read(f))
        if u: files[f] = u.group(1)
for g in range(1, 13):
    files[f"ano-{g}.html"] = f"{g}-ano/"
files["index.html"] = ""


def intro(h: str) -> str:
    """The hero text column, with the prototype's links turned into site paths ({{B}} = site base) and the search
    form into {{FORM:placeholder}}."""
    m = re.search(r'<div class="intro">(.*?)</div><div class="scene', h, re.S)
    x = m.group(1)
    x = re.sub(r'<form role="search">.*?placeholder="([^"]*)".*?</form>\s*', lambda f: "{{FORM:" + f.group(1) + "}}", x, flags=re.S)
    x = re.sub(r'href="([\w.-]+\.html)(#[\w-]+)?"', lambda a: f'href="{{{{B}}}}{files[a.group(1)]}{a.group(2) or ""}"', x)
    x = x.replace('href="https://www.examesnacionais.com.pt/', 'href="/')
    return x


m = re.search(r'<div class="scene">(.*?)</div></div></section>', home, re.S)
scenes[""] = {"intro": intro(home), "scene": m.group(1)}
icons = {}
for a in re.finditer(r'<a class="record" href="([^"]+\.html)">(<svg.*?</svg>)', home, re.S):
    icons[a.group(1)] = a.group(2)
for f, path in sorted(files.items()):
    if not path or f.startswith("ano-"):
        continue
    h = read(f)
    t = re.search(r'(<div class="scene trainer".*?</div></div>)</div></section>', h, re.S)
    sc = t.group(1).replace("https://www.examesnacionais.com.pt/exercicios/", "{{B}}")
    scenes[path] = {"intro": intro(h), "scene": sc, "icon": icons.get(f, "")}
# the subject icons of build.py, for a subject page that is not in the prototype
src = open(os.path.join(DIST, "..", "src", "build.py"), encoding="utf-8").read()
block = src[src.index("icons={"):src.index("def school_index")]
ns = {}
exec(block, ns)  # a dict literal of SVG strings (the prototype's own build script)
scenes["_icons"] = ns["icons"]
json.dump(scenes, open(f"{OUT}/scenes.json", "w", encoding="utf-8", newline="\n"), ensure_ascii=False, indent=0)
print("css", len(css), "| disciplinas", len(scenes) - 2, "| sem ícone", [k for k, v in scenes.items() if k and k != "_icons" and not v["icon"]])
print(scenes["12-ano/matematica-a/"]["intro"][:900])
print(scenes[""]["intro"])
