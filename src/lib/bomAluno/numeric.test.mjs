// Correção numérica (C12): regras, propostas, armazenamento e integração no catálogo.
import { test } from "node:test";
import assert from "node:assert/strict";
import zlib from "node:zlib";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { validateNumRule, parseNumeric, proposeNumericRules, mergeProposals, updateNumRule, readNumFile, approvedNumRules } from "./numeric.ts";
import { Identity } from "./identity.ts";
import { buildCatalog } from "./catalog.ts";
import { subjectByExamCode } from "../siteExport/subjects.ts";

test("validateNumRule", () => {
  assert.deepEqual(validateNumRule({ answers: [{ value: 2.5, unit: "m/s" }], tolerance: { abs: 0.05 }, rounding: { mode: "decimals", digits: 1, required: false }, units: { required: true, accepted: { "m/s": 1, "km/h": 0.2778 } } }), []);
  assert.deepEqual(validateNumRule({ answers: [{ value: "1/2" }] }), []);
  assert.ok(validateNumRule({ answers: [] }).length);
  assert.ok(validateNumRule({ answers: [{ value: "1/0" }] }).length);
  assert.ok(validateNumRule({ answers: [{ value: "abc" }] }).length);
  assert.ok(validateNumRule({ answers: [{ value: 1 }], tolerance: { abs: -1 } }).length);
  assert.ok(validateNumRule({ answers: [{ value: 1 }], rounding: { mode: "sig", digits: 0, required: true } }).length);
  assert.ok(validateNumRule({ answers: [{ value: 1 }], units: { required: true, accepted: {} } }).length, "unidade obrigatória sem nenhuma unidade");
  assert.ok(validateNumRule({ answers: [{ value: 1 }], units: { required: false, accepted: { m: 0 } } }).length);
  assert.ok(validateNumRule(null).length);
});

test("parseNumeric / proposeNumericRules: números com unidade, notação científica e frações", () => {
  const items = [
    ["a", "2,5 m/s"], ["b", "\u22123,0 \u00d7 10^-2 mol"], ["c", "1/2"], ["d", "42"], ["e", "3e-2 J"],
    ["t", "A Revolução de 1820 marcou o fim do absolutismo."], ["m", "2,5 m/s e 3 kg"], ["n", "2,5 m/s; 3 kg"], ["o", "(C)"], ["p", "1 000"], ["q", "1.000"],
  ].map(([id, answer]) => ({ id, v: "1", rev: "r1", type: "short_answer", answer }));
  const props = Object.fromEntries(proposeNumericRules(items).map((p) => [p.key, p.entry]));
  assert.deepEqual(Object.keys(props).sort(), ["a@1", "b@1", "c@1", "d@1", "e@1"]);
  for (const p of Object.values(props)) { assert.equal(p.status, "proposta"); assert.equal(p.rev, "r1"); assert.deepEqual(validateNumRule(p.rule), []); }
  assert.deepEqual(props["a@1"].rule.answers, [{ value: 2.5, unit: "m/s" }]);
  // sem pedido de aproximação no enunciado, um decimal é exato (ronda 5: meia unidade aceitava 2,54 para 2,5)
  assert.equal(props["a@1"].rule.tolerance, undefined);
  assert.deepEqual(props["a@1"].rule.units, { required: true, accepted: { "m/s": 1 } });
  assert.equal(props["b@1"].rule.answers[0].value, -0.03);
  assert.equal(props["b@1"].rule.answers[0].unit, "mol");
  assert.equal(props["b@1"].rule.tolerance, undefined);
  assert.equal(props["c@1"].rule.answers[0].value, "1/2");
  assert.equal(props["c@1"].rule.units, undefined);
  assert.equal(props["d@1"].rule.tolerance, undefined);
  assert.equal(parseNumeric("2.5").value, 2.5);
  // escolhas e tipos não numéricos nunca se propõem
  assert.deepEqual(proposeNumericRules([{ id: "x", v: "1", rev: "r", type: "multiple_choice", isChoice: true, answer: "2" }, { id: "y", v: "1", rev: "r", type: "essay", answer: "3" }]), []);
});

test("gerador (ronda 5, revisão das 163): unidades, demonstração, aproximação, opções e frações com espaços", () => {
  const P = (list) => Object.fromEntries(proposeNumericRules(list.map(([id, answer, statement, extra]) => ({ id, v: "1", rev: "r", type: "short_answer", answer, statement, ...(extra || {}) }))).map((p) => [p.key.replace(/@1$/, ""), p.entry.rule]));
  const r = P([
    ["m2", "4361 M2", "Determina a área do terreno."],
    ["cm", "12 CM", "Qual é o comprimento?"],
    ["xx", "12 QZ", "Qual é o valor?"],
    ["dem", "13/20", "Qual é a probabilidade? Apresenta os cálculos que efetuares."],
    ["fix", "35 kg", "Completa: a massa é ____ kg."],
    ["fix2", "120 m", "Indica a distância (em m)."],
    ["apx", "2,25", "Apresenta o resultado arredondado às centésimas."],
    ["opt", "3", "Escolhe a palavra que completa a frase.", { hasOptions: true }],
    ["alt", "6 / 8", "Indica um valor possível."],
  ]);
  assert.deepEqual(r.m2.answers, [{ value: 4361, unit: "m²" }]);
  assert.deepEqual(r.m2.units, { required: true, accepted: { "m²": 1, m2: 1, "m^2": 1 } });
  assert.deepEqual(r.cm.answers, [{ value: 12, unit: "cm" }]);
  assert.equal(r.xx, undefined, "unidade em maiúsculas desconhecida: sem proposta");
  assert.equal(r.dem.demonstration, true);
  assert.equal(r.fix.units.required, false);
  assert.equal(r.fix2.units.required, false);
  assert.equal(r.apx.tolerance.abs, 0.005);
  assert.equal(r.opt, undefined, "número que aponta para uma opção não é resposta numérica");
  assert.equal(r.alt, undefined, "«6 / 8» com espaços são alternativas, não uma fração");
});

async function tmp() { return mkdtemp(path.join(os.tmpdir(), "ba-num-")); }

test("armazenamento: propostas, edição, aprovação e rejeição (nada se aprova sozinho)", async () => {
  const dir = await tmp();
  try {
    const props = proposeNumericRules([{ id: "i1", v: "1", rev: "r1", type: "short_answer", answer: "2,5 m/s" }]);
    assert.deepEqual(await mergeProposals(dir, props), { added: 1, replaced: 0, kept: 0 });
    assert.deepEqual(await mergeProposals(dir, props), { added: 0, replaced: 0, kept: 1 });
    assert.deepEqual(await approvedNumRules(dir), {});
    await assert.rejects(() => updateNumRule(dir, "i1@1", { action: "approve", by: "" }), /quem decide/);
    await assert.rejects(() => updateNumRule(dir, "i1@1", { action: "approve", by: "r", rule: { answers: [] } }), /resposta/);
    const ap = await updateNumRule(dir, "i1@1", { action: "approve", by: "responsavel" });
    assert.equal(ap.status, "aprovada");
    assert.equal(ap.approvedBy, "responsavel");
    assert.equal(Object.keys(await approvedNumRules(dir)).length, 1);
    const raw = JSON.parse(await readFile(path.join(dir, "correcao-numerica.json"), "utf8"));
    assert.equal(raw.v, 1);
    // editar volta a proposta
    assert.equal((await updateNumRule(dir, "i1@1", { action: "save", by: "r" })).status, "proposta");
    assert.equal((await updateNumRule(dir, "i1@1", { action: "reject", by: "r" })).status, "rejeitada");
    // nova revisão substitui
    const res = await mergeProposals(dir, proposeNumericRules([{ id: "i1", v: "1", rev: "r2", type: "short_answer", answer: "2,5 m/s" }]));
    assert.equal(res.replaced, 1);
    assert.equal((await readNumFile(dir)).rules["i1@1"].status, "proposta");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

/* ---------- catálogo ---------- */
const FQ = subjectByExamCode("715");
const base = { type: "short_answer", points: "8", weight: 1, figures: [], topics: [{ id: "t1", grade: "10", theme: "T", topic: "x" }], criterion: "", criterionPoints: "", page: 1, needsContext: false, group: "Grupo I", multi: false, options: [], isChoice: false };
const QS = () => [
  { ...base, id: "q1", number: "1", label: "1", statement: "Velocidade?", answer: "2,5 m/s" },
  { ...base, id: "q2", number: "2", label: "2", statement: "Demonstra", type: "proof", answer: "3" },
];
function paper() {
  const e = { key: "k", subject: FQ, grade: "11", kind: "exame", year: "2026", phase: "1", version: "1", code: "715", questions: QS(),
    sourceUrl: "", criteriaUrl: "", audio: [], pointsTotal: 200, assets: new Map(), createdAt: "2026-01-01", slug: "2026-1-fase" };
  return { id: "p", subject: FQ, grade: "11", kind: "exame", year: "2026", phase: "1", code: "715", slug: "2026-1-fase", versions: [e] };
}
const tax = new Map([[FQ.taxonomy, [{ id: "th", title: "T", grade: "10", topics: [{ id: "t1", title: "E", items: [] }] }]]]);
const read = (files, name) => { const f = files.find((x) => x.name === name); return f && JSON.parse(Buffer.isBuffer(f.content) ? zlib.gunzipSync(f.content).toString() : f.content); };
const build = (numericRules) => {
  const r = buildCatalog([paper()], tax, new Identity(), { base: "/exercicios/", numericRules });
  const idx = read(r.files, `_app/bomaluno/disciplinas/11-${FQ.slug}.json`);
  const full = read(r.files, `_app/bomaluno/provas/11-${FQ.slug}-2026-1-fase.json.gz`);
  return { r, idx, full, ver: read(r.files, "_app/bomaluno/catalogo.json").catalogVersion };
};

test("catálogo: regra aprovada → numeric; rev mudada → self + aviso; demonstration → self com key.numeric", () => {
  const first = build();
  const it = Object.fromEntries(first.idx.items.map((x) => [x.number, x]));
  assert.equal(it["1"].eval, "self");
  const { id, rev } = it["1"];
  const rule = { answers: [{ value: 2.5, unit: "m/s" }], tolerance: { abs: 0.05 }, units: { required: true, accepted: { "m/s": 1, "km/h": 0.2778 } } };

  const ok = build({ [`${id}@1`]: { rev, status: "aprovada", rule } });
  const a = ok.idx.items.find((x) => x.number === "1");
  assert.equal(a.eval, "numeric");
  assert.equal(a.fmt, "escrita"); // resposta escrita corrigida automaticamente (decisão do coordenador)
  const fa = ok.full.items[`${id}@1`];
  assert.deepEqual(fa.key, { numeric: rule });
  assert.equal(fa.ui.numeric, true);
  assert.deepEqual(fa.ui.units.sort(), ["km/h", "m/s"]);
  assert.notEqual(ok.ver, first.ver, "a versão do catálogo muda com a regra");
  assert.deepEqual(ok.r.report.warnings, []);

  // proposta/rejeitada nunca corrigem
  assert.equal(build({ [`${id}@1`]: { rev, status: "proposta", rule } }).idx.items[0].eval, "self");

  const stale = build({ [`${id}@1`]: { rev: "outra", status: "aprovada", rule } });
  assert.equal(stale.idx.items.find((x) => x.number === "1").eval, "self");
  assert.equal(stale.r.report.warnings.length, 1);
  assert.match(stale.r.report.warnings[0], /ignorada/);

  const demo = build({ [`${id}@1`]: { rev, status: "aprovada", rule: { ...rule, demonstration: true } } });
  assert.equal(demo.idx.items.find((x) => x.number === "1").eval, "self");
  assert.deepEqual(demo.full.items[`${id}@1`].key, { numeric: { ...rule, demonstration: true } });
  assert.equal(demo.full.items[`${id}@1`].ui.numeric, undefined);
});
