// Training catalog (catalog.ts, export.ts): what goes to the PHP side and what never reaches a public file.
import { test } from "node:test";
import assert from "node:assert/strict";
import zlib from "node:zlib";
import { Identity } from "./identity.ts";
import { buildCatalog } from "./catalog.ts";
import { bomAlunoFiles } from "./export.ts";
import { subjectByExamCode } from "../siteExport/subjects.ts";

const B = "/exercicios/";
const FQ = subjectByExamCode("715");
const base = { type: "multiple_choice", points: "8", weight: 1, figures: [], topics: [{ id: "t1", grade: "10", theme: "T", topic: "x" }],
  criterion: "", criterionPoints: "", page: 1, needsContext: false, group: "Grupo I", multi: false };
const opts = (n = 4) => "ABCD".slice(0, n).split("").map((l) => ({ letter: l, text: `Opção ${l}` }));
const QS = () => [
  { ...base, id: "q1", number: "1", label: "1", statement: "Escolha simples", options: opts(), isChoice: true, answer: "(C)" },
  { ...base, id: "q2", number: "2", label: "2", statement: "Verdadeiro ou falso", type: "true_false", options: opts(3), isChoice: false, answer: "A, C VERDADEIRAS; B FALSA" },
  { ...base, id: "q3", number: "3", label: "3", statement: "Ordena", type: "ordering", options: opts(), isChoice: false, answer: "D, B, A, C" },
  { ...base, id: "q4", number: "4", label: "4", statement: "Explica", type: "open_answer", options: [], isChoice: false, answer: "", criterion: "Refere A e B. 1.º nível: 8 pontos" },
  { ...base, id: "q5", number: "5", label: "5", statement: "Sem chave", options: opts(), isChoice: true, answer: "" },
  { ...base, id: "q6", number: "6", label: "6", statement: "Precisa do texto", type: "open_answer", options: [], isChoice: false, answer: "Resposta", needsContext: true },
  { ...base, id: "q7", number: "7", label: "7", statement: "Figura perdida", options: opts(), isChoice: true, answer: "A", figures: [{ src: "fig/x.png", caption: "Figura 1" }] },
];
function paper(qs = QS()) {
  const e = { key: "kfq", subject: FQ, grade: "11", kind: "exame", year: "2026", phase: "1", version: "1", code: "715", questions: qs,
    sourceUrl: "", criteriaUrl: "", audio: [], pointsTotal: 200, assets: new Map(), createdAt: "2026-01-01", slug: "2026-1-fase" };
  return { id: "p", subject: FQ, grade: "11", kind: "exame", year: "2026", phase: "1", code: "715", slug: "2026-1-fase", versions: [e] };
}
const tax = new Map([[FQ.taxonomy, [{ id: "th", title: "T", grade: "10", topics: [{ id: "t1", title: "Energia", items: [] }] }]]]);
const read = (files, name) => {
  const f = files.find((x) => x.name === name);
  return f && JSON.parse(Buffer.isBuffer(f.content) ? zlib.gunzipSync(f.content).toString() : f.content);
};

test("catalog: every item with its stable id, how it is marked and why it is left out", () => {
  const p = paper();
  const { files, report } = buildCatalog([p], tax, new Identity(), { base: B, now: "2026-12-17T00:00:00Z" });
  const idx = read(files, `_app/bomaluno/disciplinas/11-${FQ.slug}.json`);
  const byQ = Object.fromEntries(idx.items.map((x) => [x.number, x]));
  assert.equal(byQ["1"].eval, "choice");
  assert.equal(byQ["2"].eval, "tf");
  assert.equal(byQ["3"].eval, "order");
  assert.equal(byQ["4"].eval, "self");
  assert.equal(byQ["4"].fmt, "escrita");
  assert.deepEqual(byQ["5"].excl, ["chave_em_falta"]);
  assert.deepEqual(byQ["6"].excl, ["contexto_em_falta"]);
  assert.deepEqual(byQ["7"].excl, ["figura_em_falta"]);
  for (const x of idx.items) assert.match(x.id, /^ba[a-z2-7]{8}$/);
  assert.equal(report.items, 7);
  assert.equal(report.byEval.excluded, 3);
  const full = read(files, `_app/bomaluno/provas/11-${FQ.slug}-2026-1-fase.json.gz`);
  assert.deepEqual(full.items[`${byQ["1"].id}@1`].key, { answer: ["C"] });
  assert.deepEqual(full.items[`${byQ["2"].id}@1`].key, { answer: { A: "V", B: "F", C: "V" } });
  assert.deepEqual(full.items[`${byQ["3"].id}@1`].key, { answer: ["D", "B", "A", "C"] });
  assert.match(full.items[`${byQ["4"].id}@1`].criterionHtml, /Refere A e B/);
});

test("catalog: keys, solutions and criteria only in the server-side paper files, and _app/bomaluno is closed", () => {
  const { files } = buildCatalog([paper()], tax, new Identity(), { base: B });
  const ht = files.find((f) => f.name === "_app/bomaluno/.htaccess");
  assert.match(String(ht.content), /Require all denied/);
  for (const f of files) {
    assert.ok(f.name.startsWith("_app/bomaluno/"), f.name);
    if (f.name.includes("/provas/")) continue;
    const text = String(f.content);
    assert.ok(!/"key"|solutionHtml|criterionHtml|Refere A e B/.test(text), `${f.name} sem chaves nem critérios`);
  }
});

test("catalog version changes when an item's content changes, not otherwise", () => {
  const v = (qs) => read(buildCatalog([paper(qs)], tax, new Identity(), { base: B }).files, "_app/bomaluno/catalogo.json").catalogVersion;
  const a = v(QS()), b = v(QS());
  const changed = QS();
  changed[0].answer = "(D)";
  assert.equal(a, b);
  assert.notEqual(a, v(changed));
});

test("export: catalog plus the PHP side, never a _dados/ file", () => {
  const { files } = bomAlunoFiles([paper()], tax, new Identity(), { base: B, src: new URL("./fixtures/none", import.meta.url).pathname });
  assert.ok(files.some((f) => f.name === "_app/bomaluno/catalogo.json"));
  assert.ok(!files.some((f) => /(^|\/)_dados\//.test(f.name)));
});

test("C14: kh (versão da correção) muda com a chave e não com o enunciado", () => {
  const kh = (qs) => {
    const files = buildCatalog([paper(qs)], tax, new Identity(), { base: B }).files;
    const cat = read(files, "_app/bomaluno/catalogo.json");
    const items = read(files, "_app/bomaluno/" + cat.subjects[0].indexFile).items;
    const it = items.find((x) => x.number === "1");
    assert.ok(it && /^[0-9a-f]{12}$/.test(it.kh), "kh no índice");
    return it.kh;
  };
  const a = kh(QS()), b = kh(QS());
  const key = QS(); key[0].answer = "(D)";
  const text = QS(); text[0].statement = "Escolha simples, com outra redação";
  assert.equal(a, b);
  assert.notEqual(a, kh(key));
  assert.equal(a, kh(text));
});
