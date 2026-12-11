"""Provas do ensino básico (2.º, 4.º, 5.º, 6.º and 8.º ano) go to the topics of their own years (no model call)."""
from __future__ import annotations

import json
from pathlib import Path

from src.criteria.urls import candidate_urls
from src.topics.classify import BASIC, basic_grade_code, exam_subject, load_taxonomy, topic_index

CASES = json.loads((Path(__file__).parent / "fixtures" / "basic_grade_codes.json").read_text(encoding="utf-8"))["cases"]
A = "https://www.examesnacionais.com.pt/exames-nacionais/"


def _exam(src: str, code: str = "") -> dict:
    return {"metadata": {"sourceUrl": src, "examCode": code}}


def test_code_of_every_archive_file() -> None:
    for url, code in CASES.items():
        assert (basic_grade_code(_exam(url)) or "") == code, url


def test_subjects_have_topics() -> None:
    tax = load_taxonomy()
    for code, (subject, _) in BASIC.items():
        assert topic_index(tax, subject), (code, subject)
    assert exam_subject(_exam(A + "2ano/2024-1fase/2ano_Portugues-Estudo-Meio.pdf")) == ("Português e Estudo do Meio 2.º ano", False)
    assert exam_subject(_exam(A + "8ano/2024-1fase/8ano_Port_Segunda.pdf")) == ("Português 8.º ano", True)
    # A cover code does not override the archive folder (the 8.º ano Português is "Prova 85").
    assert exam_subject(_exam(A + "8ano/2022-1fase/8ano_Portugues85.pdf", "85")) == ("Português 8.º ano", False)


def test_other_exams_unchanged() -> None:
    assert exam_subject(_exam(A + "12ano/2024-1fase/Matematica-A.pdf", "635")) == ("Matemática A", False)
    assert exam_subject(_exam(A + "9ano/2024-1fase/Matematica.pdf", "92")) == ("Matemática 9.º ano", False)


def test_criteria_for_folders_without_phase() -> None:
    urls = candidate_urls({"sourceUrl": A + "4ano/2008/4ano_Matematica.pdf"})
    assert urls[0] == A + "4ano/2008/4ano_Matematica_Criterios.pdf"
    assert A + "5ano/2019-1fase/5ano_Historia_Criteiros.pdf" in candidate_urls({"sourceUrl": A + "5ano/2019-1fase/5ano_Historia.pdf"})
    assert candidate_urls({"sourceUrl": ""}) == []
