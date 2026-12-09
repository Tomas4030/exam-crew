"""Bring existing *.criteria.json in line with the version of their digitized exam PDF (no model calls).

  .venv/Scripts/python.exe -m scripts.apply_exam_version
"""
import collections
import json

from src.config import OUTPUT_DIR
from src.criteria.run import apply_exam_version, exam_version

stats = collections.Counter()
for cp in sorted(OUTPUT_DIR.glob("exam_*.criteria.json")):
    exam_id = cp.name[: -len(".criteria.json")]
    exam = json.loads((OUTPUT_DIR / f"{exam_id}.json").read_text(encoding="utf-8"))
    doc = json.loads(cp.read_text(encoding="utf-8"))
    v = exam_version(exam_id, exam.get("metadata") or {})
    apply_exam_version(doc, v)
    cp.write_text(json.dumps(doc, ensure_ascii=False, indent=2), encoding="utf-8")
    multi = any((it.get("correctAnswer") or {}).get("v2") for it in doc.get("items") or [])
    stats[f"versão {v}" + (" (critérios com V1 e V2)" if multi else "")] += 1
print(dict(stats))
