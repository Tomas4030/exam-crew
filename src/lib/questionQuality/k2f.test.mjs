// Fase K.2 (agente F): escolha do PDF dos critérios, lotes estáveis, simulação e QQ_DATA_DIR.
//   node --import ./scripts/bom-aluno/register.mjs --test src/lib/questionQuality/k2f.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pickCriteriaPdf, criteriaPdfPath } from "./criteriaPdf.ts";
import { assignBatches } from "./batches.ts";
import { DECISION_FILES } from "./decisions.ts";

const J = "exam_1_a_abcd";
const f = (kind, mtimeMs) => ({ name: `${J}_${kind}.pdf`, mtimeMs });

test("PDF dos critérios: sem extração prefere _criterios e não depende da ordem", () => {
  assert.equal(pickCriteriaPdf(J, [f("eduqa", 5), f("criterios", 9)]), `${J}_criterios.pdf`);
  assert.equal(pickCriteriaPdf(J, [f("criterios", 9), f("eduqa", 5)]), `${J}_criterios.pdf`);
  assert.equal(pickCriteriaPdf(J, [f("zzz", 1), f("eduqa", 5)]), `${J}_eduqa.pdf`);
  assert.equal(pickCriteriaPdf(J, [f("eduqa", 5)]), `${J}_eduqa.pdf`);
  assert.equal(pickCriteriaPdf(J, []), null);
  assert.equal(pickCriteriaPdf(J, [{ name: "outra_criterios.pdf", mtimeMs: 1 }]), null);
});

test("PDF dos critérios: com extração escolhe o último PDF escrito antes dela", () => {
  // _criterios a 4/dez, _eduqa a 11/dez 16:12, extração a 16:13 -> o da EduQA
  assert.equal(pickCriteriaPdf(J, [f("criterios", 1000), f("eduqa", 5000)], 5600), `${J}_eduqa.pdf`);
  // extração anterior ao PDF da EduQA -> o _criterios
  assert.equal(pickCriteriaPdf(J, [f("criterios", 1000), f("eduqa", 9000)], 1500), `${J}_criterios.pdf`);
  // folga de 2 s: o PDF acabado de escrever no mesmo instante conta
  assert.equal(pickCriteriaPdf(J, [f("criterios", 1000), f("eduqa", 10500)], 9000), `${J}_eduqa.pdf`);
  assert.equal(pickCriteriaPdf(J, [f("criterios", 1000), f("eduqa", 11500)], 9000), `${J}_criterios.pdf`);
  // nenhum anterior à extração: o mais antigo (o mais próximo)
  assert.equal(pickCriteriaPdf(J, [f("criterios", 50000), f("eduqa", 60000)], 100), `${J}_criterios.pdf`);
});

test("criteriaPdfPath lê as datas do disco", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "k2f-pdf-"));
  try {
    const d = path.join(root, "data", "uploads", "criteria"), o = path.join(root, "data", "output");
    fs.mkdirSync(d, { recursive: true }); fs.mkdirSync(o, { recursive: true });
    fs.writeFileSync(path.join(d, `${J}_criterios.pdf`), "a"); fs.writeFileSync(path.join(d, `${J}_eduqa.pdf`), "b");
    const t0 = new Date("2026-12-04T18:00:00Z"), t1 = new Date("2026-12-11T16:00:00Z"), t2 = new Date("2026-12-11T16:05:00Z");
    fs.utimesSync(path.join(d, `${J}_criterios.pdf`), t0, t0); fs.utimesSync(path.join(d, `${J}_eduqa.pdf`), t1, t1);
    assert.equal(path.basename(criteriaPdfPath(J, root)), `${J}_criterios.pdf`); // sem .criteria.json
    fs.writeFileSync(path.join(o, `${J}.criteria.json`), "{}"); fs.utimesSync(path.join(o, `${J}.criteria.json`), t2, t2);
    assert.equal(path.basename(criteriaPdfPath(J, root)), `${J}_eduqa.pdf`);
    assert.equal(criteriaPdfPath("../x", root), null);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("lotes estáveis: provas já atribuídas ficam no lote, as novas vão a seguir, ordem determinística", () => {
  const meta = (size, prioridade = 0, disciplina = "Física", ano = "2010") => ({ size, prioridade, disciplina, ano });
  const jobs = new Map([["a", meta(10)], ["b", meta(10)], ["c", meta(10)], ["d", meta(10, 2)], ["e", meta(10, 0, "Biologia")]]);
  const previous = { "lote-01": ["b", "a"], "lote-02": ["c"] };
  const p1 = assignBatches(jobs, previous, 25);
  const by = (plan, id) => plan.find((x) => x.id === id).provas;
  assert.deepEqual(by(p1, "lote-01"), ["b", "a"]);
  assert.deepEqual(by(p1, "lote-02").slice(0, 1), ["c"]);
  // novas (d com prioridade, depois e): d e e vão para o lote-02 até 25 e o resto para lote novo; nada se mexe nas existentes
  assert.deepEqual(p1.flatMap((x) => x.provas).sort(), ["a", "b", "c", "d", "e"]);
  // determinístico e idempotente, mesmo com outra ordem de entrada
  const jobs2 = new Map([...jobs.entries()].reverse());
  assert.deepEqual(assignBatches(jobs2, previous, 25), p1);
  // correr de novo com o resultado como «anterior» não muda nada
  const prev2 = Object.fromEntries(p1.map((x) => [x.id, x.provas]));
  assert.deepEqual(assignBatches(jobs, prev2, 25), p1);
  // provas que deixaram de existir saem, mas o lote continua
  const p3 = assignBatches(new Map([["c", meta(10)]]), previous, 25);
  assert.deepEqual(p3, [{ id: "lote-01", provas: [] }, { id: "lote-02", provas: ["c"] }]);
  // sem lotes anteriores: reparte por tamanho
  const p4 = assignBatches(jobs, {}, 25);
  assert.deepEqual(p4.map((x) => x.provas.length), [2, 2, 1]);
});

function runScript(script, args, env) {
  return spawnSync(process.execPath, ["--import", "./scripts/bom-aluno/register.mjs", script, ...args], { cwd: process.cwd(), env: { ...process.env, ...env }, encoding: "utf8" });
}

test("simulação copia todos os ficheiros de decisões e respeita QQ_DATA_DIR", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "k2f-sim-"));
  try {
    const real = path.join(tmp, "real"), out = path.join(tmp, "out");
    fs.mkdirSync(real);
    const files = { "corrections.json": { corrections: {} }, "reviews.json": { r: 1 }, "reprocessamento.json": { p: 1 }, "politica.json": { q: 1 }, "decisoes.json": { d: 1 }, "history.json": { h: 1 } };
    for (const [n, v] of Object.entries(files)) fs.writeFileSync(path.join(real, n), JSON.stringify(v));
    for (const n of DECISION_FILES) assert.ok(n in files, `DECISION_FILES inclui ${n}`);
    const r = runScript("scripts/question-quality/k1-simulacao.mjs", ["--para", out], { QQ_DATA_DIR: real });
    assert.equal(r.status, 0, r.stderr);
    for (const n of Object.keys(files)) assert.ok(fs.existsSync(path.join(out, n)), `copiou ${n}`);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, "decisoes.json"), "utf8")), { d: 1 });
    assert.ok(fs.existsSync(path.join(out, "simulacao.json")));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test("k1-criterios e k1-cotacoes escrevem em QQ_DATA_DIR e não no estado real", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "k2f-qq-"));
  try {
    const run = path.join(tmp, "runs", "r1");
    fs.mkdirSync(run, { recursive: true });
    fs.writeFileSync(path.join(run, "findings.ndjson"), JSON.stringify({ rule: "outra", loc: "x#1", jobId: "x" }) + "\n");
    fs.writeFileSync(path.join(run, "questions.ndjson"), JSON.stringify({ loc: "x#1", jobId: "x" }) + "\n");
    const realK1 = path.join(process.cwd(), "data", "question-quality", "k1");
    const mtime = (p) => (fs.existsSync(p) ? fs.statSync(p).mtimeMs : 0);
    const antes = [mtime(path.join(realK1, "criterios.json")), mtime(path.join(realK1, "cotacoes.json"))];
    const a = spawnSync(process.execPath, ["scripts/question-quality/k1-criterios.mjs", "r1"], { cwd: process.cwd(), env: { ...process.env, QQ_DATA_DIR: tmp }, encoding: "utf8" });
    assert.equal(a.status, 0, a.stderr);
    assert.ok(fs.existsSync(path.join(tmp, "k1", "criterios.json")));
    const py = path.join(process.cwd(), "pipeline", ".venv", "Scripts", "python.exe");
    if (fs.existsSync(py)) {
      const b = spawnSync(py, ["scripts/question-quality/k1-cotacoes.py", "r1"], { cwd: process.cwd(), env: { ...process.env, QQ_DATA_DIR: tmp }, encoding: "utf8" });
      assert.equal(b.status, 0, b.stderr);
      assert.ok(fs.existsSync(path.join(tmp, "k1", "cotacoes.json")));
    }
    assert.deepEqual([mtime(path.join(realK1, "criterios.json")), mtime(path.join(realK1, "cotacoes.json"))], antes, "o estado real não foi tocado");
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
