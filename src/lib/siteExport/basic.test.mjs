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
