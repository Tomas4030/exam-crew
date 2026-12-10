"""Provas finais do 9.º ano go to the 3.º ciclo topics, never to the secundário ones (no model call, no files)."""
from __future__ import annotations

from src.topics.classify import exam_subject, ninth_grade_code

BASE = "https://www.examesnacionais.com.pt/exames-nacionais/9ano/"


def _exam(src: str = "", code: str = "") -> dict:
    return {"metadata": {"sourceUrl": src, "examCode": code}}


def test_code_from_archive_file_name() -> None:
    cases = {
        "2024-1fase/Portugues.pdf": "91", "2013-2fase/9ano_Portugues.pdf": "91", "2018-1fase/Portugues-91.pdf": "91",
        "2024-1fase/Matematica.pdf": "92", "2017-1fase/9ano_Matematica.pdf": "92",
        "2024-1fase/Portugues-Lingua-Nao-Materna-93.pdf": "93", "2018-1fase/Portugues-Lingua-Nao-Materna_94.pdf": "94",
        "2014-1fase/Portugues-Lingua-Nao-Materna_64_94_839.pdf": "94", "2014-1fase/Portugues-Lingua-Nao-Materna_63_93_739.pdf": "93",
        "2024-1fase/Portugues-Lingua-Segunda.pdf": "95", "2018-1fase/Portugues-95.pdf": "95",
    }
    for f, code in cases.items():
        assert ninth_grade_code(_exam(BASE + f)) == code, f


def test_ninth_grade_subjects() -> None:
    assert exam_subject(_exam(BASE + "2024-1fase/Matematica.pdf", "Prova 92")) == ("Matemática 9.º ano", False)
    assert exam_subject(_exam(BASE + "2024-1fase/Portugues.pdf", "639")) == ("Português 9.º ano", False)
    assert exam_subject(_exam(BASE + "2024-1fase/Portugues-Lingua-Segunda.pdf")) == ("Português 9.º ano", True)
    # Outside the 9ano folder only a two-digit code counts (catalog imports keep the iave.pt URL).
    assert exam_subject(_exam("https://iave.pt/x/PF92.pdf", "92")) == ("Matemática 9.º ano", False)
    assert ninth_grade_code(_exam("https://iave.pt/x/a.pdf", "Prova 92 / 1.ª Fase")) == "92"
    assert ninth_grade_code(_exam("https://iave.pt/x/a.pdf", "Prova 920")) is None
    assert ninth_grade_code(_exam("https://iave.pt/x/a.pdf", "Prova 92X")) is None
    assert ninth_grade_code(_exam(BASE + "2018-1fase/Portugues_95.pdf")) == "95"


def test_secundario_unchanged() -> None:
    src = "https://www.examesnacionais.com.pt/exames-nacionais/12ano/2024-1fase/Matematica-A.pdf"
    assert ninth_grade_code(_exam(src, "635")) is None
    assert exam_subject(_exam(src, "635")) == ("Matemática A", False)
    assert exam_subject(_exam(src.replace("Matematica-A", "Portugues_639"), "639")) == ("Português", False)
