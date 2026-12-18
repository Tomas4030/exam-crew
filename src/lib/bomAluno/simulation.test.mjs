// Estrutura oficial da simulação (C10): validação, transição, verificação de disponibilidade e regra de matéria.
import { test } from "node:test";
import assert from "node:assert/strict";
import zlib from "node:zlib";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { validateSimulation, summarizeSimulation, countedPoints } from "./simulation.ts";
import { transitionProgram, writeJsonAtomic, readProgram } from "./program.ts";
import { Identity } from "./identity.ts";
import { buildCatalog, inProgram } from "./catalog.ts";
import { catalogPrograms } from "./export.ts";
import { subjectByExamCode } from "../siteExport/subjects.ts";

const ELIG = ["t1", "t2"];
const good = () => ({
  version: 1, synthetic: true, durationMin: 120, toleranceMin: 30, totalPoints: 200, scale: { max: 20, decimals: 1 }, materials: ["calculadora"],
  groups: [
    { id: "g1", label: "Grupo I", slots: ["a1", "a2", "a3"].map((id) => ({ id, points: 20, fmt: "escolha", topics: ["t1"] })), choose: { answer: 1, ifMore: "first" } },
    { id: "g2", label: "Grupo II", slots: ["b1", "b2", "b3", "b4"].map((id) => ({ id, points: 30, topics: ["t2"] })) },
    { id: "g3", label: "Grupo III", slots: [{ id: "c1", points: 90 }] },
  ],
  bestOf: { count: 3, from: ["b1", "b2", "b3", "b4"], note: "3 das 4" },
});

test("validateSimulation aceita uma estrutura correta (200, choose 1 de 3, bestOf 3 de 4)", () => {
  const v = validateSimulation(good(), ELIG);
  assert.deepEqual(v.errors, []);
  assert.equal(v.ok, true);
  assert.equal(v.counted, 200);
  assert.equal(countedPoints(good()), 200);
  assert.ok(summarizeSimulation(good()).some((l) => /ENSAIO/.test(l)));
});

test("validateSimulation recusa soma errada, tema fora do programa, ids repetidos e duração inválida", () => {
  const wrong = good(); wrong.totalPoints = 190;
  const r1 = validateSimulation(wrong, ELIG);
  assert.equal(r1.ok, false);
  assert.match(r1.errors.join(" "), /soma das cotações/);

  const topic = good(); topic.groups[1].slots[0].topics = ["t9"];
  assert.match(validateSimulation(topic, ELIG).errors.join(" "), /«t9» não pertence/);

  const dup = good(); dup.groups[2].slots[0].id = "a1";
  assert.match(validateSimulation(dup, ELIG).errors.join(" "), /«a1» está repetido/);
  const dupGroup = good(); dupGroup.groups[2].id = "g1";
  assert.match(validateSimulation(dupGroup, ELIG).errors.join(" "), /«g1» está repetido/);

  for (const bad of [0, -5, 1.5, "120"]) {
    const d = good(); d.durationMin = bad;
    assert.match(validateSimulation(d, ELIG).errors.join(" "), /duração/);
  }
  const t = good(); t.toleranceMin = -1;
  assert.match(validateSimulation(t, ELIG).errors.join(" "), /tolerância/);
  assert.equal(validateSimulation(null, ELIG).ok, false);
  assert.equal(validateSimulation({}, ELIG).ok, false);
  const ch = good(); ch.groups[0].choose.answer = 4;
  assert.match(validateSimulation(ch, ELIG).errors.join(" "), /escolhe 4 de 3/);
  const bo = good(); bo.bestOf.from = ["b1", "zz", "b3"];
  assert.match(validateSimulation(bo, ELIG).errors.join(" "), /«zz» não existe/);
});

async function tmp() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "ba-sim-"));
  process.env.BA_DATA_DIR = dir;
  return dir;
}
const rec = (extra = {}) => ({ code: "715", year: 2030, subjectId: null, status: "treino_validado", source: { url: "u", entity: "EduQA", fetchedAt: null, page: null, excerpt: "", sha256: "a".repeat(64), etag: null, lastModified: null }, eligibleTopics: ELIG, excludedTopics: [], structure: { notes: "notas" }, duration: null, tolerance: null, materials: [], approvedBy: "r", approvedAt: "2030-01-01T00:00:00.000Z", history: [], ...extra });

test("transitionProgram recusa simulacao_validada sem estrutura válida e aceita com ela", async () => {
  const dir = await tmp();
  try {
    await writeJsonAtomic(path.join(dir, "programa", "2030", "715.json"), rec());
    await assert.rejects(() => transitionProgram(dir, 2030, "715", { to: "simulacao_validada", by: "r" }), /estrutura oficial não é válida/);
    const bad = good(); bad.totalPoints = 100;
    await assert.rejects(() => transitionProgram(dir, 2030, "715", { to: "simulacao_validada", by: "r", simulation: bad }), /soma das cotações/);
    assert.equal((await readProgram(dir, 2030, "715")).status, "treino_validado");
    const ok = await transitionProgram(dir, 2030, "715", { to: "simulacao_validada", by: "r", simulation: good() });
    assert.equal(ok.status, "simulacao_validada");
    assert.equal(ok.simulation.durationMin, 120);
    assert.equal(ok.duration, 120);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

/* ---------- disponibilidade: preencher a estrutura com itens do catálogo ---------- */
const FQ = subjectByExamCode("715");
const base = { type: "multiple_choice", points: "8", weight: 1, figures: [], criterion: "", criterionPoints: "", page: 1, needsContext: false, group: "Grupo I", multi: false };
const opts = ["A", "B", "C", "D"].map((l) => ({ letter: l, text: `Opção ${l}` }));
const tp = (...ids) => ids.map((id) => ({ id, grade: "10", theme: "T", topic: id }));
const mkQ = (n, topics) => ({ ...base, id: `q${n}`, number: String(n), label: String(n), statement: `Pergunta ${n}`, options: opts, isChoice: true, answer: "A", topics: tp(...topics) });
function paper(qs) {
  const e = { key: "k", subject: FQ, grade: "11", kind: "exame", year: "2026", phase: "1", version: "1", code: "715", questions: qs,
    sourceUrl: "", criteriaUrl: "", audio: [], pointsTotal: 200, assets: new Map(), createdAt: "2026-01-01", slug: "2026-1-fase" };
  return { id: "p", subject: FQ, grade: "11", kind: "exame", year: "2026", phase: "1", code: "715", slug: "2026-1-fase", versions: [e] };
}
const tax = new Map([[FQ.taxonomy, [{ id: "th", title: "T", grade: "10", topics: ["t1", "t2", "t9"].map((id) => ({ id, title: id, items: [] })) }]]]);
const read = (files, name) => { const f = files.find((x) => x.name === name); return f && JSON.parse(Buffer.isBuffer(f.content) ? zlib.gunzipSync(f.content).toString() : f.content); };
const prog = (simulation, eligibleTopics = ELIG) => ({ "715": { years: { "2030": { year: 2030, status: "simulacao_validada", approvedAt: null, fromSnapshot: false, rulesVersion: "x", eligibleTopics, excludedTopics: [], simulation } } } });
const catalogOf = (qs, programs) => read(buildCatalog([paper(qs)], tax, new Identity(), { base: "/exercicios/", programs }).files, "_app/bomaluno/catalogo.json");

test("simulationCheck: ok com itens suficientes; insuficiente quando faltam famílias distintas", () => {
  // 8 posições; 10 itens utilizáveis do âmbito (t1 e t2)
  const qs = Array.from({ length: 10 }, (_, i) => mkQ(i + 1, [i % 2 ? "t2" : "t1"]));
  const ok = catalogOf(qs, prog(good())).programs["715"].years["2030"];
  assert.equal(ok.simulationCheck.ok, true, JSON.stringify(ok.simulationCheck));
  assert.equal(ok.simulationCheck.possible, 8);
  assert.deepEqual(ok.simulationCheck.problems, []);
  // só 5 itens: faltam famílias distintas
  const few = catalogOf(qs.slice(0, 5), prog(good())).programs["715"].years["2030"];
  assert.equal(few.simulationCheck.ok, false);
  assert.equal(few.simulationCheck.possible, 5);
  assert.equal(few.simulationCheck.problems.length, 3);
  // sem estrutura: null
  assert.equal(catalogOf(qs, prog(null)).programs["715"].years["2030"].simulationCheck, null);
  // estrutura inválida: nunca ok
  const bad = good(); bad.totalPoints = 1;
  assert.equal(catalogOf(qs, prog(bad)).programs["715"].years["2030"].simulationCheck.ok, false);
});

test("regra «todos os temas elegíveis»: o item misto não conta para a simulação nem para o âmbito", () => {
  assert.equal(inProgram(["t1", "t2"], ELIG, []), true);
  assert.equal(inProgram(["t1", "t9"], ELIG, []), false);
  assert.equal(inProgram([], ELIG, []), false);
  assert.equal(inProgram(["t1"], ELIG, ["t1"]), false);
  // 8 posições, 7 itens puros + 1 misto: o misto não pode ser o 8.º
  const qs = [...Array.from({ length: 7 }, (_, i) => mkQ(i + 1, [i % 2 ? "t2" : "t1"])), mkQ(8, ["t1", "t9"])];
  const chk = catalogOf(qs, prog(good())).programs["715"].years["2030"].simulationCheck;
  assert.equal(chk.ok, false);
  assert.equal(chk.possible, 7);
});

test("catalogPrograms leva a estrutura e o catálogo preserva-a; fmt/tema do slot restringem os candidatos", () => {
  const sim = { version: 1, durationMin: 60, toleranceMin: 0, totalPoints: 20, scale: { max: 20, decimals: 0 }, materials: [],
    groups: [{ id: "g", label: "G", slots: [{ id: "s1", points: 20, fmt: "escrita", topics: ["t2"] }] }] };
  const qs = [mkQ(1, ["t1"]), mkQ(2, ["t2"])]; // escolha apenas: nenhum é «escrita»
  const chk = catalogOf(qs, prog(sim)).programs["715"].years["2030"];
  assert.equal(chk.simulation.groups[0].slots[0].id, "s1");
  assert.equal(chk.simulationCheck.ok, false);
  assert.equal(typeof catalogPrograms, "function");
});

test("slot.grade is the curricular year of the item's topics (not the page grade nor the group)", async () => {
  const { slotAccepts } = await import("./simulation.ts");
  const it = { id: "x", fmt: "escrita", eval: "self", topics: ["t1"], grade: "11", grades: ["10"] };
  assert.equal(slotAccepts({ id: "s", points: 10, grade: "10" }, it), true);
  assert.equal(slotAccepts({ id: "s", points: 10, grade: "11" }, it), false, "page grade 11 must not match");
  assert.equal(slotAccepts({ id: "s", points: 10, grade: "10" }, { ...it, grades: undefined }), false, "unknown year never matches");
});
