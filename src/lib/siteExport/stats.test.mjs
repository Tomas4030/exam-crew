// Run: node --test src/lib/siteExport/stats.test.mjs  (Node 22.18+/23.6+ reads the .ts directly)
import test from "node:test";
import assert from "node:assert/strict";
import { checkedTotal, percent, topicStats } from "./stats.ts";

const q = (topics, points, type = "open_answer", weight = 1) => ({ topics, points, weight, type });
// 200-point exams; "a" is in 2026-1, 2025-2 and 2016-1; 2019 doubles an alternative item (total not checked).
const P = (id, year, phase, questions, total = 200) => ({ id, year, phase, total, questions });
const papers = [
  P("26-1", 2026, "1", [q(["a"], 20, "multiple_choice"), q(["b"], 180)]),
  P("26-2", 2026, "2", [q(["b"], 200)]),
  P("25-1", 2025, "1", [q(["b"], 200)]),
  P("25-2", 2025, "2", [q(["a", "b"], 40), q(["b"], 160)]),
  P("19-1", 2019, "1", [q(["a"], 100), q(["b"], 136)], 0),
  P("16-1", 2016, "1", [q(["a"], 10), q(["b"], 190)]),
  P("10-1", 2010, "1", [q(["a"], 200)]),
];

test("frequência nos últimos 3, 5 e 10 anos, a contar do último ano da disciplina", () => {
  const s = topicStats("a", papers);
  assert.equal(s.latest, 2026);
  assert.deepEqual(s.windows.map((w) => [w.years, w.from, w.exams, w.of]), [[3, 2024, 2, 4], [5, 2022, 2, 4], [10, 2017, 3, 5]]);
});

test("por fase e por ano (só os anos com exames, nos últimos 10)", () => {
  const s = topicStats("a", papers);
  // 2016 e 2010 ficam fora dos 10 anos.
  assert.deepEqual(s.phases, [{ phase: "1", exams: 2, of: 3 }, { phase: "2", exams: 1, of: 2 }]);
  assert.deepEqual(s.byYear.map((y) => [y.year, y.questions]), [[2019, 1], [2025, 1], [2026, 1]]);
});

test("tipos de pergunta", () => {
  const s = topicStats("a", papers);
  assert.deepEqual(s.types, [{ type: "open_answer", n: 2 }, { type: "multiple_choice", n: 1 }]);
});

test("peso: só exames com cotações verificadas, pontos divididos pelos temas da pergunta", () => {
  const s = topicStats("a", papers);
  // Exames verificados nos últimos 10 anos: 26-1 (20/200), 26-2 (0), 25-1 (0), 25-2 (40/2=20 → 20/200). 19-1 fica de fora.
  assert.equal(s.weight.exams, 4);
  assert.equal(s.weight.share, (0.1 + 0 + 0 + 0.1) / 4);
  assert.deepEqual([s.weight.from, s.weight.to], [2025, 2026]);
  // A soma dos pesos de todos os temas de um exame nunca passa de 100 %.
  const both = topicStats("a", papers).weight.share + topicStats("b", papers).weight.share;
  assert.ok(Math.abs(both - 1) < 1e-9);
});

test("sem exames verificados suficientes não há peso", () => {
  assert.equal(topicStats("a", papers.slice(0, 2)).weight, null);
});

test("sem peso quando as cotações verificadas são só antigas ou menos de metade da década", () => {
  const old = [
    P("26-1", 2026, "1", [q(["a"], 200)], 0), P("25-1", 2025, "1", [q(["a"], 200)], 0), P("24-1", 2024, "1", [q(["a"], 200)], 0),
    P("19-1", 2019, "1", [q(["a"], 200)]), P("18-1", 2018, "1", [q(["a"], 200)]), P("17-1", 2017, "1", [q(["a"], 200)]),
  ];
  assert.equal(topicStats("a", old).weight, null);
  const few = [...papers.slice(0, 4), ...Array.from({ length: 6 }, (_, i) => P(`x${i}`, 2020, "1", [q(["b"], 200)], 0))];
  assert.equal(topicStats("a", few).weight, null);
});

test("total verificado: itens opcionais contam pela parte que entra na nota", () => {
  assert.equal(checkedTotal([{ points: 100, weight: 1 }, { points: 100, weight: 1 }], 200), 200);
  // 4 itens opcionais de 20, contam 2: 160 + 4 × 20 × 1/2 = 200
  assert.equal(checkedTotal([{ points: 160, weight: 1 }, ...Array(4).fill({ points: 20, weight: 0.5 })], 200), 200);
  assert.equal(checkedTotal([{ points: 100, weight: 1 }, { points: 136, weight: 1 }], 200), 0);
  assert.equal(checkedTotal([{ points: 200, weight: 1 }, { points: 0, weight: 1 }], 200), 0);
  assert.equal(checkedTotal([], 200), 0);
});

test("percentagens sempre como estimativa", () => {
  assert.equal(percent(0.1), "≈ 10 %");
  assert.equal(percent(0.004), "< 1 %");
  assert.equal(percent(0), "0 %");
});
