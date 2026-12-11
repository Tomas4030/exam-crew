import { test } from "node:test";
import assert from "node:assert/strict";
import { areaOf, examCodeOf, ninthGradeCode, subjectByExamCode } from "./subjects.ts";

const B = "https://www.examesnacionais.com.pt/exames-nacionais/9ano/";

test("prova final do 9.º ano: code from the archive file name", () => {
  assert.equal(ninthGradeCode(B + "2024-1fase/Portugues.pdf"), "91");
  assert.equal(ninthGradeCode(B + "2017-2fase/9ano_Matematica.pdf"), "92");
  assert.equal(ninthGradeCode(B + "2014-1fase/Portugues-Lingua-Nao-Materna_63_93_739.pdf"), "93");
  assert.equal(ninthGradeCode(B + "2018-1fase/Portugues-Lingua-Nao-Materna_94.pdf"), "94");
  assert.equal(ninthGradeCode(B + "2018-1fase/Portugues-95.pdf"), "95");
  assert.equal(ninthGradeCode(B + "2024-1fase/Portugues-Lingua-Segunda.pdf"), "95");
  assert.equal(ninthGradeCode("https://www.examesnacionais.com.pt/exames-nacionais/12ano/2024-1fase/Matematica-A.pdf"), "");
});

test("9.º ano subjects use the 3.º ciclo topics and have an area", () => {
  for (const c of ["91", "92", "93", "94", "95"]) {
    const s = subjectByExamCode(c);
    assert.ok(s && s.taxonomy?.endsWith("9.º ano"), c);
    assert.ok(areaOf(s), c);
  }
  assert.equal(examCodeOf("Prova 92"), "92");
  assert.equal(examCodeOf("Prova 635"), "635");
  assert.equal(examCodeOf("Prova 92 / 1.ª Fase"), "92");
  assert.equal(examCodeOf("Prova 920"), "920");
  assert.equal(examCodeOf("Prova 92X"), "");
  assert.equal(ninthGradeCode(B + "2018-1fase/Portugues_95.pdf"), "95");
});
