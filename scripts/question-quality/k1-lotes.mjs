// Fase K.1.4: manifesto de lotes para validar as propostas por decidir contra os PDFs oficiais.
// Agrupa por prova (cada PDF é aberto num só lote), ordena por disciplina e ano, e põe à frente as provas
// com perguntas das 107 (as de escolha por espaço primeiro). Não altera nada fora de data/question-quality/k1/.
//   node --import ./scripts/bom-aluno/register.mjs scripts/question-quality/k1-lotes.mjs [--tamanho 45]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
process.chdir(repo);
const { loadSiteData } = await import("../../src/lib/siteExport/model.ts");
const { locOf, contentHash, readCorrections } = await import("../../src/lib/questionQuality/corrections.ts");
const { applyCorrection } = await import("../../src/lib/questionQuality/recovery.ts");
const { renderItem } = await import("../../src/lib/bomAluno/catalog.ts");
const { qualityDir, writeJsonAtomic } = await import("../../src/lib/questionQuality/store.ts");
const { criteriaPdfPath } = await import("../../src/lib/questionQuality/criteriaPdf.ts");
const { assignBatches } = await import("../../src/lib/questionQuality/batches.ts");

const arg = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };
const SIZE = Number(arg("--tamanho", "45"));
const dir = qualityDir();
const outDir = path.join(dir, "k1", "validacao");
fs.mkdirSync(outDir, { recursive: true });

const pending = Object.values(readCorrections(dir).corrections).filter((c) => c.status === "proposta" && c.origin !== "k1");
const prio = new Map();
const csv = fs.readFileSync("docs/question-quality/AS-107-PERGUNTAS.csv", "utf8").replace(/^\uFEFF/, "").split(/\r?\n/).slice(1);
for (const l of csv) { const [id, , , , , , , , forma] = l.split(";"); if (id) prio.set(id, forma === "escolha_por_espaco" ? 2 : 1); }

const { papers } = await loadSiteData({ corrections: false });
const byLoc = new Map();
for (const p of papers) for (const e of p.versions) for (const q of e.questions) byLoc.set(locOf(e.jobId || e.key, e, q), { p, e, q });

const strip = (h) => String(h || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 600);
const show = (r) => ({ avaliacao: r.eval, chave: r.key, exclusoes: r.excl, opcoes: (r.ui?.options || []).map((o) => strip(o.html)).slice(0, 12) });
const items = [];
for (const c of pending) {
  const hit = byLoc.get(c.loc);
  const job = c.loc.split("#")[0];
  const crit = criteriaPdfPath(job);
  const raw = JSON.parse(fs.readFileSync(`data/output/${job}.json`, "utf8")).questions.find((x) => x.questionId === c.loc.split("#")[1]);
  const it = {
    id: c.id, loc: c.loc, itemId: c.itemId, prioridade: prio.get(c.itemId) || 0, forma: c.form, proposta: c.payload, motivo: c.reason, evidenciaAuditor: c.evidence,
    pdfEnunciado: fs.existsSync(`data/uploads/${job}.pdf`) ? `data/uploads/${job}.pdf` : null, pdfCriterios: crit ? path.relative(process.cwd(), crit).split(path.sep).join("/") : null,
    paginaEnunciado: raw?.sourcePage ?? null,
  };
  if (!hit) { items.push({ ...it, erro: "pergunta não está no catálogo atual" }); continue; }
  const { e, q } = hit;
  Object.assign(it, {
    disciplina: e.subject?.name || String(e.subject), ano: e.year, fase: e.phase, versao: e.version, codigo: e.code, numero: q.label || q.number,
    cotacao: q.points, enunciado: strip(q.statement), opcoesAtuais: q.options.map((o) => `${o.letter}) ${strip(o.text)}${o.image ? " [imagem]" : ""}`),
    respostaExtraida: q.answer, baseHash: contentHash(q),
  });
  try {
    it.antes = show(renderItem(q, e, "/exercicios/"));
    it.depois = show(renderItem(applyCorrection(q, c.payload), e, "/exercicios/"));
  } catch (err) { it.erro = `a proposta já não se aplica: ${err.message}`; }
  items.push(it);
}

// lotes: provas inteiras, prioridade primeiro, depois disciplina e ano. A repartição é estável entre execuções:
// uma prova já atribuída a um lote existente (k1/validacao/lote-*.entrada.json) fica nesse lote; só as provas novas
// são repartidas, pela ordem determinística (prioridade, disciplina, ano, id da prova), a seguir às existentes.
const jobs = new Map();
for (const it of items) { const j = it.loc.split("#")[0]; if (!jobs.has(j)) jobs.set(j, []); jobs.get(j).push(it); }
const previous = {};
for (const f of fs.readdirSync(outDir).filter((n) => /^lote-\d+\.entrada\.json$/.test(n)).sort()) {
  const l = JSON.parse(fs.readFileSync(path.join(outDir, f), "utf8"));
  previous[l.id] = [...new Set((l.itens || []).map((x) => String(x.loc).split("#")[0]).concat(l.provas || []))];
}
const meta = new Map([...jobs.entries()].map(([job, its]) => [job, {
  size: its.length, prioridade: Math.max(...its.map((x) => x.prioridade)), disciplina: String(its[0].disciplina ?? ""), ano: String(its[0].ano ?? ""),
}]));
const plan = assignBatches(meta, previous, SIZE);
const lotes = plan.map((p) => ({ id: p.id, provas: p.provas, itens: p.provas.flatMap((j) => jobs.get(j) || []) }));
for (const l of lotes) writeJsonAtomic(path.join(outDir, `${l.id}.entrada.json`), l);
writeJsonAtomic(path.join(outDir, "manifesto.json"), {
  geradoEm: new Date().toISOString(), propostas: items.length, provas: jobs.size,
  lotes: lotes.map((l) => ({ id: l.id, provas: l.provas.length, itens: l.itens.length, prioridade: l.itens.filter((x) => x.prioridade).length })),
});
console.log(`${items.length} propostas em ${lotes.length} lotes (${jobs.size} provas); com erro: ${items.filter((x) => x.erro).length}; das 107: ${items.filter((x) => x.prioridade).length} (escolha por espaço: ${items.filter((x) => x.prioridade === 2).length})`);
