import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { areaOf, basicGradeCode, examKindOf, shownCode, subjectByExamCode } from "./subjects.ts";

const { cases } = JSON.parse(fs.readFileSync(new URL("../../../pipeline/tests/fixtures/basic_grade_codes.json", import.meta.url), "utf-8"));

test("provas do ensino básico: same codes as the classifier", () => {
  for (const [url, code] of Object.entries(cases)) assert.equal(basicGradeCode(url), code, url);
});

test("every code has a subject with topics and an area, and is never shown as an exam number", () => {
  for (const code of new Set(Object.values(cases).filter(Boolean))) {
    const s = subjectByExamCode(code);
    assert.ok(s?.taxonomy, code);
    assert.ok(areaOf(s), code);
    assert.equal(shownCode(code), "");
  }
  assert.equal(shownCode("635"), "635");
});

test("kind of paper by grade and year", () => {
  assert.equal(examKindOf("2", "2024"), "afericao");
  assert.equal(examKindOf("8", "2016"), "afericao");
  assert.equal(examKindOf("4", "2012"), "afericao");
  assert.equal(examKindOf("4", "2013"), "final");
  assert.equal(examKindOf("6", "2011"), "afericao");
  assert.equal(examKindOf("6", "2012"), "final");
  assert.equal(examKindOf("9", "2024"), "final");
  assert.equal(examKindOf("12", "2024"), "exame");
});

test("número da disciplina: oficial, da tabela quando é o da maioria, ou dos exames", async () => {
  const { paperCode, subjectCode, subjectByExamCode: byCode } = await import("./subjects.ts");
  const pem = byCode("2-pem");
  assert.equal(subjectCode(pem, []), "25");
  assert.equal(paperCode({ code: "2-pem", subject: pem, grade: "2" }), "25");
  const ing = { code: "550", name: "Inglês", slug: "ingles" };
  assert.equal(subjectCode(ing, [{ code: "550" }, { code: "550" }, { code: "850" }]), "550");
  assert.equal(subjectCode(ing, [{ code: "550" }, { code: "450" }, { code: "650" }, { code: "826" }]), "Várias");
  const old = { code: "", name: "Biologia", slug: "biologia" };
  assert.equal(subjectCode(old, [{ code: "102" }, { code: "602" }, { code: "102" }]), "102/602");
  assert.equal(subjectCode(old, []), "");
});

test("disciplinas antigas sem código ficam numa área", () => {
  for (const [name, area] of [["Alemão", "linguas"], ["Biologia", "ciencias"], ["Psicossociologia", "humanidades"], ["Teoria do Design", "artes"]])
    assert.equal(areaOf({ code: "", name, slug: "x" }), area, name);
  assert.equal(areaOf({ code: "999", name: "Alemão", slug: "x" }), undefined);
});
