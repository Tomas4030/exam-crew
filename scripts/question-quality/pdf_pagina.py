"""Ferramenta local (gratuita) para consultar os PDFs oficiais: texto, procura e imagem de páginas.

Corre com o Python da pipeline (tem PyMuPDF):
  pipeline/.venv/Scripts/python.exe scripts/question-quality/pdf_pagina.py texto  <pdf> <página>
  pipeline/.venv/Scripts/python.exe scripts/question-quality/pdf_pagina.py procurar <pdf> "<texto>"
  pipeline/.venv/Scripts/python.exe scripts/question-quality/pdf_pagina.py png    <pdf> <página> <saída.png> [zoom]
  pipeline/.venv/Scripts/python.exe scripts/question-quality/pdf_pagina.py recorte <pdf> <página> <x0,y0,x1,y1> <saída.png> [zoom]
  pipeline/.venv/Scripts/python.exe scripts/question-quality/pdf_pagina.py imagens <pdf> <página> <pasta>
  pipeline/.venv/Scripts/python.exe scripts/question-quality/pdf_pagina.py blocos <pdf> <página>

Páginas contam a partir de 1. Nunca escreve no PDF. Não faz pedidos de rede.
"""
import json
import os
import sys

import fitz  # PyMuPDF

sys.stdout.reconfigure(encoding="utf-8")


def page_of(doc, n):
    n = int(n)
    if n < 1 or n > doc.page_count:
        raise SystemExit(f"página {n} fora do PDF (1 a {doc.page_count})")
    return doc[n - 1]


def main(argv):
    if len(argv) < 3:
        raise SystemExit(__doc__)
    cmd, pdf = argv[1], argv[2]
    doc = fitz.open(pdf)
    if cmd == "texto":
        print(page_of(doc, argv[3]).get_text("text"))
    elif cmd == "procurar":
        needle = argv[3].lower()
        hits = [i + 1 for i in range(doc.page_count) if needle in doc[i].get_text("text").lower()]
        print(json.dumps({"paginas": doc.page_count, "encontrado_em": hits}))
    elif cmd == "png":
        zoom = float(argv[5]) if len(argv) > 5 else 1.6
        pix = page_of(doc, argv[3]).get_pixmap(matrix=fitz.Matrix(zoom, zoom))
        os.makedirs(os.path.dirname(os.path.abspath(argv[4])), exist_ok=True)
        pix.save(argv[4])
        print(argv[4])
    elif cmd == "recorte":
        x0, y0, x1, y1 = (float(v) for v in argv[4].split(","))
        zoom = float(argv[6]) if len(argv) > 6 else 3
        pix = page_of(doc, argv[3]).get_pixmap(matrix=fitz.Matrix(zoom, zoom), clip=fitz.Rect(x0, y0, x1, y1))
        os.makedirs(os.path.dirname(os.path.abspath(argv[5])), exist_ok=True)
        pix.save(argv[5])
        print(argv[5])
    elif cmd == "imagens":
        page = page_of(doc, argv[3])
        os.makedirs(argv[4], exist_ok=True)
        out = []
        for i, img in enumerate(page.get_images(full=True)):
            xref = img[0]
            info = doc.extract_image(xref)
            rects = [list(map(round, r)) for r in page.get_image_rects(xref)]
            name = os.path.join(argv[4], f"p{argv[3]}_img{i + 1}.{info['ext']}")
            with open(name, "wb") as f:
                f.write(info["image"])
            out.append({"ficheiro": name, "bytes": len(info["image"]), "largura": info["width"], "altura": info["height"], "posicao": rects})
        print(json.dumps(out, ensure_ascii=False, indent=1))
    elif cmd == "blocos":
        page = page_of(doc, argv[3])
        for b in page.get_text("blocks"):
            print(f"[{b[0]:.0f},{b[1]:.0f},{b[2]:.0f},{b[3]:.0f}] {b[4].strip()[:160]!r}")
    else:
        raise SystemExit(__doc__)


if __name__ == "__main__":
    main(sys.argv)
