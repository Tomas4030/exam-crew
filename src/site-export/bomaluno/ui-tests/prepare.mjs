// Prepara os dados SINTÉTICOS de ensaio dos cenários 10 a 16 (nunca oficiais, nunca em data/).
// Uso: node prepare.mjs <catalogo> <pasta-dados>
//   <catalogo>     = <site>/exercicios/_app/bomaluno de uma construção sem programas (só lida)
//   <pasta-dados>  = pasta nova, passada à construção com --dados-bomaluno
// Escreve: programa/2027/715.json (simulação sintética 1+1 min), programa/2026/715.json e programa/2026/623.json (arquivo)
// e correcao-numerica.json (2 regras na prova 2026-1-fase de Física e Química A).
import fs from "node:fs";
import path from "node:path";

const [cat, out] = process.argv.slice(2);
if (!cat || !out) { console.error("uso: node prepare.mjs <catalogo> <pasta-dados>"); process.exit(2); }
if (/[\\/]data[\\/]bom-aluno/.test(path.resolve(out))) { console.error("recusado: a pasta de saída não pode ser data/bom-aluno"); process.exit(2); }
const rd = (f) => JSON.parse(fs.readFileSync(path.join(cat, f), "utf8"));
const wr = (f, v) => { const p = path.join(out, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(v, null, 2)); };
const NOW = "2026-12-18T09:00:00.000Z";
const base = (code, year, subjectId, status, eligible, excluded, simulation) => ({
  code, year, subjectId, status,
  source: { url: `https://eduqa.pt/ensaio/IP-${code}-${year}.pdf`, entity: "ENSAIO (sintético)", fetchedAt: NOW, page: null, excerpt: "dados sintéticos de ensaio", sha256: null, etag: null, lastModified: null },
  eligibleTopics: eligible, excludedTopics: excluded.map((id) => ({ id, reason: "ensaio" })),
  structure: { notes: "ensaio" }, simulation: simulation || null, duration: null, tolerance: null, materials: [],
  approvedBy: "ensaio", approvedAt: NOW, history: [],
});

const fq = rd("disciplinas/11-fisica-e-quimica-a.json");
const co = {};
for (const it of fq.items) if (it.topics.length > 1) for (const t of it.topics) co[t] = (co[t] || 0) + 1;
const real = fq.topics.map((t) => t.id).filter((t) => !/\.p2001\./.test(t));
const excluded = real.slice().sort((a, b) => (co[b] || 0) - (co[a] || 0)).slice(0, 2);
const eligible = real.filter((t) => !excluded.includes(t));
const slot = (id, points, fmt, ev) => ({ id, points, fmt, eval: ev });
const sim = {
  version: 1, synthetic: true, durationMin: 1, toleranceMin: 1, totalPoints: 100, scale: { max: 20, decimals: 1 }, materials: ["calculadora gráfica"],
  groups: [
    { id: "g1", label: "Grupo I", slots: ["a1", "a2", "a3", "a4"].map((id) => slot(id, 10, "escolha", ["choice"])) },
    { id: "g2", label: "Grupo II", choose: { answer: 2, ifMore: "first" }, slots: ["b1", "b2", "b3"].map((id) => slot(id, 10, "escrita", ["self"])) },
    { id: "g3", label: "Grupo III", slots: ["c1", "c2", "c3", "c4"].map((id) => slot(id, 20, "escolha", ["choice"])) },
  ],
  bestOf: { count: 2, from: ["c1", "c2", "c3", "c4"], note: "contam as 2 melhores" },
};
wr("programa/2027/715.json", base("715", 2027, "11-fisica-e-quimica-a", "simulacao_validada", eligible, excluded, sim));
wr("programa/2026/715.json", base("715", 2026, "11-fisica-e-quimica-a", "treino_validado", real, [], null));
const hist = rd("disciplinas/12-historia-a.json");
wr("programa/2026/623.json", base("623", 2026, "12-historia-a", "treino_validado", hist.topics.map((t) => t.id), [], null));

const pick = fq.items.filter((i) => i.file === "11-fisica-e-quimica-a-2026-1-fase" && i.eval === "self" && i.fmt === "escrita").slice(0, 2);
const ruleA = { answers: [{ value: 2.5, unit: "m/s" }], tolerance: { abs: 0.05 }, units: { required: true, accepted: { "m/s": 1, "km/h": 0.2777778 } } };
const ruleB = { answers: [{ value: 3.14 }], rounding: { mode: "decimals", digits: 2, required: true } };
const ent = (it, rule) => ({ rev: it.rev, status: "aprovada", approvedBy: "ensaio", approvedAt: NOW, rule });
wr("correcao-numerica.json", { v: 1, rules: { [`${pick[0].id}@${pick[0].v}`]: ent(pick[0], ruleA), [`${pick[1].id}@${pick[1].v}`]: ent(pick[1], ruleB) } });
console.log("programas escritos; temas excluídos em 2027:", excluded.join(", "), "· regras numéricas:", pick.map((p) => p.id).join(", "));
