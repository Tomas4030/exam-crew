// Fase K9: amostra aleatória (semente fixa) da última auditoria para medir a precisão à mão.
// Escreve uma linha compacta por caso; a revisão (certo/errado) é feita por quem lê e registada em RESULTADOS.md.
//   node --import ./scripts/bom-aluno/register.mjs scripts/question-quality/amostra.mjs [--semente 7] [--por-regra 10] [--propostas 40] > amostra.txt
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
process.chdir(repo);
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? Number(args[i + 1]) : d; };
let seed = opt("semente", 7);
const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296);
const pick = (arr, k) => { const a = [...arr], out = []; while (a.length && out.length < k) out.push(a.splice(Math.floor(rnd() * a.length), 1)[0]); return out; };

const { loadSiteData } = await import("../../src/lib/siteExport/model.ts");
const { locOf, readCorrections } = await import("../../src/lib/questionQuality/corrections.ts");
const dir = process.env.QQ_DATA_DIR || path.join("data", "question-quality");
const runId = JSON.parse(fs.readFileSync(path.join(dir, "latest.json"), "utf8")).runId;
const findings = fs.readFileSync(path.join(dir, "runs", runId, "findings.ndjson"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const corrections = Object.values(readCorrections(dir).corrections).filter((c) => c.status === "proposta");
const { papers } = await loadSiteData({ corrections: false });
const byLoc = new Map();
for (const p of papers) for (const e of p.versions) for (const q of e.questions) byLoc.set(locOf(e.jobId, e, q), { p, q });
const cut = (s, n) => String(s || "").replace(/\s+/g, " ").slice(0, n);

console.log(`# Amostra da auditoria ${runId} (semente ${opt("semente", 7)})`);
console.log(`\n## Propostas de correção (${corrections.length} por decidir)`);
for (const [i, c] of pick(corrections, opt("propostas", 40)).entries()) {
  const h = byLoc.get(c.loc);
  console.log(`\nP${i + 1} ${c.itemId} ${h?.p.subject.name} ${h?.p.year} ${h?.q.label} [${c.form}]`);
  console.log(`  opções: ${h?.q.options.map((o) => `${o.letter}=${cut(o.text, 18)}`).join(" | ")}`);
  console.log(`  resposta: ${cut(h?.q.answer, 120)}`);
  console.log(`  critério: ${cut(h?.q.criterion, 220)}`);
  console.log(`  proposta: ${cut(JSON.stringify(c.payload), 200)}`);
}
const rules = [...new Set(findings.map((f) => f.rule))].filter((r) => !r.startsWith("duplicados.") && !r.startsWith("curricular."));
for (const rule of rules.sort()) {
  const list = findings.filter((f) => f.rule === rule);
  console.log(`\n## ${rule} (${list.length} ocorrências)`);
  for (const [i, f] of pick(list, opt("por-regra", 10)).entries()) {
    const h = byLoc.get(f.loc);
    console.log(`\n${rule.split(".")[1]}${i + 1} ${f.itemId || f.loc} ${f.subject} ${f.year} ${f.label}`);
    console.log(`  evidência: ${cut(f.evidence, 220)}`);
    if (h) console.log(`  enunciado: ${cut(h.q.statement, 200)}${h.q.statement.length > 200 ? "…" : ""} | fim: «${cut(h.q.statement.slice(-60), 60)}»`);
  }
}
