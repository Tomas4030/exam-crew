import { test } from "node:test";
import assert from "node:assert/strict";
import { archiveUrl, buildUnits, isLinkOnlyPdf, parseArchiveIndex, phaseOf, secondaryGrade, splitProvaName } from "./catalog.ts";
import { existingIdentity, normalizeVersion } from "./identity.ts";
import { validateExam } from "./validate.ts";
import { basicGradeCode, examKindOf, ninthGradeCode } from "../siteExport/subjects.ts";

const doc = (o) => ({ n: "Secundário", c: "", g: "", a: "2024", p: "Matemática A – 635", f: "1.ª fase", o: 1, x: "Prova", q: 1, d: "", k: "", t: 1, ...o });

test("the archive page's catalogue is read from var D", () => {
  const html = `<script>\nvar D = [${JSON.stringify(doc({ k: "a/b.pdf" }))}];\n\nvar TITULO = 1;</script>`;
  assert.equal(parseArchiveIndex(html).length, 1);
  assert.throws(() => parseArchiveIndex("<html></html>"));
});

test("names, phases, grades and URLs", () => {
  assert.deepEqual(splitProvaName("Matemática A – 635"), { name: "Matemática A", code: "635", note: "" });
  assert.deepEqual(splitProvaName("Português e Estudo do Meio – 25 (prova de aferição amostral)"), { name: "Português e Estudo do Meio", code: "25", note: "prova de aferição amostral" });
  assert.equal(splitProvaName("Português - Língua Não Materna – 839 - B1").code, "839");
  assert.equal(splitProvaName("Matemática").code, "");
  assert.equal(phaseOf("1.ª fase"), "1");
  assert.equal(phaseOf("2.ª fase"), "2");
  assert.equal(phaseOf("Fase especial"), "ee");
  assert.equal(phaseOf("1.ª fase – 1.ª chamada"), "1");
  assert.equal(phaseOf("1.ª fase – 2.ª chamada"), "1c2");
  assert.equal(secondaryGrade("635", 2024), "12");
  assert.equal(secondaryGrade("706", 2024), "12");
  assert.equal(secondaryGrade("702", 2024), "11");
  assert.equal(secondaryGrade("102", 1999), "12");
  assert.equal(archiveUrl("Aferição/2023/Português - 55/x.pdf"), "https://arquivo-provas.s3.eu-west-1.amazonaws.com/Aferi%C3%A7%C3%A3o/2023/Portugu%C3%AAs%20-%2055/x.pdf");
});

test("one unit per prova and phase: version 1 is processed, version 2 is the same questions", () => {
  const units = buildUnits([
    doc({ x: "Prova – Versão 1", k: "s/v1.pdf" }),
    doc({ x: "Prova – Versão 2", k: "s/v2.pdf" }),
    doc({ x: "Critérios de Classificação", k: "s/cc.pdf" }),
    doc({ x: "Critérios de Classificação Definitivos", k: "s/ccd.pdf" }),
    doc({ x: "Critérios de Classificação Adaptados", k: "s/cca.pdf" }),
    doc({ x: "Prova Adaptada", k: "s/adp.pdf" }),
    doc({ f: "2.ª fase", x: "Prova", k: "s/f2.pdf" }),
  ]);
  assert.equal(units.length, 2);
  const f1 = units.find((u) => u.phase === "1");
  assert.equal(f1.id, "exame|12|2024|635|1|");
  assert.deepEqual(f1.papers.map((p) => p.key), ["s/v1.pdf"]);
  assert.deepEqual(f1.otherVersions.map((p) => p.key), ["s/v2.pdf"]);
  assert.equal(f1.criteria.key, "s/ccd.pdf", "definitive criteria win");
  const f2 = units.find((u) => u.phase === "2");
  assert.equal(f2.criteria, undefined);
  assert.ok(units[0].priority <= units[1].priority);
});

test("cadernos are both processed, components become their own provas", () => {
  const [cad] = buildUnits([
    doc({ n: "Básico", c: "3.º ciclo", g: "Provas Finais do Ensino Básico", p: "Matemática – 92", x: "Prova – Caderno 2", k: "b/c2.pdf" }),
    doc({ n: "Básico", c: "3.º ciclo", g: "Provas Finais do Ensino Básico", p: "Matemática – 92", x: "Prova – Caderno 1", k: "b/c1.pdf" }),
  ]);
  assert.equal(cad.id, "final|9|2024|92|1|");
  assert.deepEqual(cad.papers.map((p) => p.key), ["b/c1.pdf", "b/c2.pdf"]);

  const comp = buildUnits([
    doc({ n: "Básico", c: "2.º ciclo", g: "Provas de Aferição", f: "Documentos", p: "Matemática e Ciências Naturais – 58", x: "Prova – componente de Matemática", k: "m.pdf" }),
    doc({ n: "Básico", c: "2.º ciclo", g: "Provas de Aferição", f: "Documentos", p: "Matemática e Ciências Naturais – 58", x: "Prova – componente de Ciências Naturais", k: "c.pdf" }),
    doc({ n: "Básico", c: "2.º ciclo", g: "Provas de Aferição", f: "Documentos", p: "Matemática e Ciências Naturais – 58", x: "Critérios de Classificação – componente de Matemática", k: "mcc.pdf" }),
    doc({ n: "Básico", c: "2.º ciclo", g: "Provas de Aferição", f: "Documentos", p: "Matemática e Ciências Naturais – 58", x: "Critérios de Classificação – componente de Ciências Naturais", k: "ccc.pdf" }),
  ]);
  assert.deepEqual(comp.map((u) => [u.id, u.papers[0].key, u.criteria.key]).sort(), [
    ["afericao|5|2024|5-mcn||cn", "c.pdf", "ccc.pdf"],
    ["afericao|5|2024|5-mcn||mat", "m.pdf", "mcc.pdf"],
  ]);
});

test("ensino básico: codes, old aferições, practical and digital provas", () => {
  const units = buildUnits([
    doc({ n: "Básico", c: "1.º ciclo", g: "Provas de Aferição", a: "2008", f: "Documentos", p: "Matemática", x: "Prova", k: "a.pdf" }),
    doc({ n: "Básico", c: "2.º ciclo", g: "Provas de Aferição", a: "2008", f: "Documentos", p: "Língua Portuguesa", x: "Prova", k: "b.pdf" }),
    doc({ n: "Básico", c: "1.º ciclo", g: "Provas de Aferição", a: "2019", f: "Documentos", p: "Educação Física – 28", x: "Guião", k: "c.pdf" }),
    doc({ n: "Básico", c: "3.º ciclo", g: "Provas Finais do Ensino Básico", a: "2010", p: "Matemática – 23", x: "Prova", k: "d.pdf" }),
    doc({ n: "Básico", c: "3.º ciclo", g: "Provas Finais do Ensino Básico", a: "2025", p: "Português – 91", x: "Prova", k: "", u: "https://testes.iave.pt/publication/x" }),
  ]);
  const by = Object.fromEntries(units.map((u) => [u.id, u]));
  assert.ok(by["afericao|4|2008|4-mat||"]);
  assert.ok(by["afericao|6|2008|6-por||"]);
  assert.match(by["afericao|2|2019|educacao-fisica||"]?.skip || units.find((u) => /f[ií]sica/i.test(u.subject)).skip, /prática/);
  assert.ok(by["final|9|2010|92|1|"], "old code 23 is the 9.º ano Matemática (92)");
  assert.equal(by["final|9|2025|91|1|"].digitalUrl, "https://testes.iave.pt/publication/x");
});

test("a link-only PDF (digital prova) is recognised", () => {
  const page = "%PDF-1.7\n1 0 obj<</Type /Page /Annots[<</URI(https://testes.iave.pt/publication/abc)>>]>>endobj\n%%EOF";
  assert.equal(isLinkOnlyPdf(Buffer.from(page)), true);
  assert.equal(isLinkOnlyPdf(Buffer.from("%PDF-1.7\n1 0 obj<</Type /Page>>endobj\n%%EOF")), false);
});

const rules = { basicGradeCode, ninthGradeCode, examKindOf };

test("existing exams are placed with the same identity as the archive's provas", () => {
  const base = "https://www.examesnacionais.com.pt/exames-nacionais";
  const id = (src, md = {}, job = {}) => existingIdentity({ id: "x", status: "completed", sourceUrl: src, ...job }, md, rules)?.unitId;
  assert.equal(id(`${base}/12ano/2024-1fase/Matematica-A.pdf`, { examCode: "Prova 635" }), "exame|12|2024|635|1|");
  assert.equal(id(`${base}/11ano/2019-2fase/Biologia-Geologia.pdf`, { examCode: "702" }), "exame|11|2019|702|2|");
  assert.equal(id(`${base}/12ano/2008-1fase/Portugues-Lingua-Nao-Materna.pdf`, { examCode: "94/839" }), "exame|12|2008|839|1|");
  assert.equal(id(`${base}/9ano/2016-2fase/Matematica.pdf`), "final|9|2016|92|2|");
  assert.equal(id(`${base}/4ano/2008/4ano_Matematica.pdf`), "afericao|4|2008|4-mat||");
  assert.equal(id(`${base}/2ano/2019-1fase/Matematica-Estudo-Meio.pdf`), "afericao|2|2019|2-mem||");
  assert.equal(id("", {}, { eduqa: { unit: "exame|11|2001|102|1c2|" } }), "exame|11|2001|102|1c2|");
  const learnt = new Map([["desenho-a", "706"]]);
  assert.equal(existingIdentity({ id: "x", status: "completed", sourceUrl: `${base}/12ano/2015-1fase/Desenho-A.pdf` }, {}, rules, learnt).unitId, "exame|12|2015|706|1|");
  assert.equal(normalizeVersion("Versão 1"), "1");
  assert.equal(normalizeVersion("V2"), "2");
  assert.equal(normalizeVersion("Caderno 1"), "");
  assert.equal(existingIdentity({ id: "x", status: "completed", sourceUrl: `${base}/9ano/2016-1fase/Matematica.pdf` }, { version: "Caderno 1" }, rules).partialCaderno, true);
  assert.equal(existingIdentity({ id: "x", status: "completed", sourceUrl: `${base}/9ano/2016-1fase/Matematica.pdf` }, { version: "Caderno 1 + Caderno 2" }, rules).partialCaderno, false);
});

test("validation: a prova is only done when questions, numbering, images and criteria hold", () => {
  const q = (n, extra = {}) => ({ questionId: `q${n}`, number: String(n), groupId: "", type: "open", statement: "x", points: 10, ...extra });
  const exam = { metadata: { year: "2024", totalPoints: 30 }, questions: [q(1), q(2), q(3, { type: "multiple_choice", options: [{ letter: "A", text: "a" }, { letter: "B", text: "b" }] })], assets: [] };
  const criteria = { metadata: { audit: { verdict: "PASS" } }, items: [1, 2, 3].map((n) => ({ questionId: `q${n}`, status: "matched", answer: n === 3 ? "A" : "" })) };
  assert.deepEqual(validateExam(exam, criteria, () => true), { ok: true, questions: 3, issues: [] });

  const issues = (e, c, f = () => true) => validateExam(e, c, f).issues.join(" | ");
  assert.match(issues({ ...exam, questions: [] }, criteria), /Nenhum exercício/);
  assert.match(issues(exam, null), /Sem critérios/);
  assert.match(issues(exam, { ...criteria, metadata: { audit: { verdict: "FAIL", issues: [{ message: "falta q2" }] } } }), /não batem.*falta q2/);
  assert.match(issues(exam, { ...criteria, items: criteria.items.map((i) => ({ ...i, answer: "" })) }), /sem resposta nos critérios/);
  assert.match(issues({ ...exam, questions: [q(1), q(3), q(3, { questionId: "q3b" })] }, criteria), /saltos.*2.*\| .*repetida|repetida.*saltos/s);
  assert.match(issues({ ...exam, questions: [q(1), q(1)] }, criteria), /duplicados/);
  assert.match(issues({ ...exam, metadata: { year: "2024", totalPoints: 200 } }, criteria), /Cotações somam 30, mas a prova vale 200/);
  assert.match(issues({ ...exam, questions: [q(1, { imageRefs: ["fig1"] }), q(2), exam.questions[2]], assets: [{ id: "fig1", relativePath: "assets/f.png" }] }, criteria, () => false), /imagem/);
  assert.match(issues({ ...exam, questions: [q(1, { statement: "seja $x+1 = 2" }), q(2), exam.questions[2]] }, criteria), /fórmulas/);
});

test("áudio: só MP3, sem a Versão 2 quando há a 1, por faixa", async () => {
  const { audioDocs } = await import("./catalog.ts");
  const d = (x, k) => ({ n: "Inglês – 550", c: "Exames", g: "", a: "2024", p: "1.ª Fase", f: "Áudio", x, k, t: 1 });
  const out = audioDocs([
    d("Áudio – Faixa 2 – Versão 1", "a/f2v1.mp3"), d("Áudio – Faixa 2 – Versão 2", "a/f2v2.mp3"),
    d("Áudio – Faixa 1 – Versão 1", "a/f1v1.mp3"), d("Áudio", "a/tudo.zip"), d("Prova", "a/p.pdf"),
  ]);
  assert.deepEqual(out.map((u) => u.label), ["Áudio – Faixa 1 – Versão 1", "Áudio – Faixa 2 – Versão 1"]);
});
