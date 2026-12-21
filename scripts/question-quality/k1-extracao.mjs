// Fase K.1.6: manifesto das perguntas que precisam de nova extração (falta conteúdo que só o PDF tem).
// Cada lote junta provas inteiras; o trabalho é recuperar do PDF, sem IA paga, o que falta. Só escreve em
// data/question-quality/k1/extracao/.
//   node --import ./scripts/bom-aluno/register.mjs scripts/question-quality/k1-extracao.mjs <runId> [--tamanho 40]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
process.chdir(repo);
const { loadSiteData } = await import("../../src/lib/siteExport/model.ts");
const { locOf, contentHash } = await import("../../src/lib/questionQuality/corrections.ts");
const { analyzeRecovery } = await import("../../src/lib/questionQuality/recovery.ts");
const { qualityDir, writeJsonAtomic } = await import("../../src/lib/questionQuality/store.ts");

const run = process.argv[2];
if (!run) throw new Error("falta o runId");
const SIZE = Number(process.argv.includes("--tamanho") ? process.argv[process.argv.indexOf("--tamanho") + 1] : 40);
const dir = qualityDir();
const outDir = path.join(dir, "k1", "extracao");
fs.mkdirSync(outDir, { recursive: true });
const rows = fs.readFileSync(path.join(dir, "runs", run, "questions.ndjson"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((q) => q.recovery === "nova_extracao");
const want = new Map(rows.map((r) => [r.loc, r]));

const strip = (h) => String(h || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const { papers } = await loadSiteData({ corrections: false });
const items = [];
for (const p of papers) for (const e of p.versions) for (const q of e.questions) {
  const loc = locOf(e.jobId || e.key, e, q);
  const row = want.get(loc);
  if (!row) continue;
  const job = loc.split("#")[0];
  const raw = JSON.parse(fs.readFileSync(`data/output/${job}.json`, "utf8")).questions.find((x) => x.questionId === loc.split("#")[1]);
  const rec = analyzeRecovery(q, row.evalNow);
  items.push({
    loc, itemId: row.itemId, disciplina: row.subject, ano: row.year, fase: row.phase, versao: e.version, numero: q.label || q.number, tipo: row.qtype,
    forma: rec.form, motivo: rec.reason, evidenciaAuditor: rec.evidence, pdfEnunciado: `data/uploads/${job}.pdf`, paginaEnunciado: raw?.sourcePage ?? null,
    pdfCriterios: (fs.readdirSync("data/uploads/criteria").find((f) => f.startsWith(job + "_") && f.endsWith(".pdf")) || null),
    enunciado: strip(q.statement).slice(0, 1200), opcoesAtuais: q.options.map((o) => `${o.letter}) ${strip(o.text)}${o.image ? " [imagem]" : ""}`),
    respostaExtraida: q.answer, baseHash: contentHash(q),
  });
}
for (const it of items) if (it.pdfCriterios) it.pdfCriterios = `data/uploads/criteria/${it.pdfCriterios}`;
const jobs = new Map();
for (const it of items) { const j = it.loc.split("#")[0]; if (!jobs.has(j)) jobs.set(j, []); jobs.get(j).push(it); }
const lotes = [];
let cur = null;
for (const [job, its] of [...jobs].sort((a, b) => String(a[1][0].disciplina).localeCompare(String(b[1][0].disciplina)) || String(a[1][0].ano).localeCompare(String(b[1][0].ano)))) {
  if (!cur || cur.itens.length + its.length > SIZE) { cur = { id: `extracao-${String(lotes.length + 1).padStart(2, "0")}`, provas: [], itens: [] }; lotes.push(cur); }
  cur.provas.push(job); cur.itens.push(...its);
}
for (const l of lotes) writeJsonAtomic(path.join(outDir, `${l.id}.entrada.json`), l);
writeJsonAtomic(path.join(outDir, "manifesto.json"), { run, geradoEm: new Date().toISOString(), perguntas: items.length, esperadas: rows.length, provas: jobs.size, lotes: lotes.map((l) => ({ id: l.id, itens: l.itens.length, provas: l.provas.length })) });
console.log(`${items.length}/${rows.length} perguntas em ${lotes.length} lotes (${jobs.size} provas)`);
