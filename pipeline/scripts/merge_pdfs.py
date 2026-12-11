"""Join PDFs into one, in order (a prova published as Caderno 1 + Caderno 2 is one exam for the pipeline).

    uv run python -X utf8 scripts/merge_pdfs.py <out.pdf> <in1.pdf> <in2.pdf> [...]
"""

import sys

import fitz


def main() -> None:
    if len(sys.argv) < 4:
        raise SystemExit("uso: merge_pdfs.py <saida.pdf> <entrada1.pdf> <entrada2.pdf> [...]")
    out, inputs = sys.argv[1], sys.argv[2:]
    merged = fitz.open()
    for path in inputs:
        with fitz.open(path) as doc:
            merged.insert_pdf(doc)
    merged.save(out, garbage=3, deflate=True)
    print(merged.page_count)


if __name__ == "__main__":
    main()
