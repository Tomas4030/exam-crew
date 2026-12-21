// Fase K.1.7: porque falta o critério a cada pergunta (regra criterios.em_falta) e que associações se podem propor.
// Só lê dados locais (data/output, data/uploads/criteria, data/iave_arquivo); não descarrega nada, não altera exames.
// Grava data/question-quality/k1/criterios.json.
//   node scripts/question-quality/k1-criterios.mjs <runId>
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
process.chdir(repo);
const QQ = process.env.QQ_DATA_DIR || path.join("data", "question-quality");
const run = process.argv[2];
if (!run) throw new Error("falta o runId");
const F = fs.readFileSync(path.join(QQ, "runs", run, "findings.ndjson"), "utf8").trim().split("\n")
  .map((l) => JSON.parse(l)).filter((x) => x.rule === "criterios.em_falta");
const Q = new Map(fs.readFileSync(path.join(QQ, "runs", run, "questions.ndjson"), "utf8").trim().split("\n")
  .map((l) => { const x = JSON.parse(l); return [x.loc, x]; }));

const critFiles = fs.readdirSync("data/uploads/criteria");
const arch = fs.existsSync("data/iave_arquivo/manifest.json") ? JSON.parse(fs.readFileSync("data/iave_arquivo/manifest.json", "utf8")) : [];
const archIds = new Set(arch.map((a) => a.id));
const PH = { "1": "f1", "2": "f2", ee: "ee", "3": "ee" };
const cache = new Map();
const load = (p) => { if (!cache.has(p)) cache.set(p, fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : null); return cache.get(p); };
const norm = (n) => String(n ?? "").trim().replace(/\.$/, "");

const out = [];
for (const f of F) {
  const job = f.jobId, qid = f.loc.split("#")[1];
  const exam = load(`data/output/${job}.json`);
  const q = exam?.questions?.find((x) => x.questionId === qid) || {};
  const crit = load(`data/output/${job}.criteria.json`);
  const pdf = critFiles.find((x) => x.startsWith(job + "_") && x.endsWith(".pdf"));
  const archId = `${f.code}-${f.year}-${PH[String(f.phase)] || f.phase}`;
  const rec = { loc: f.loc, itemId: f.itemId, disciplina: f.subject, codigo: f.code, ano: f.year, fase: f.phase, numero: norm(q.number), grupo: q.groupId || null,
    noTreino: Q.get(f.loc)?.usable ?? null, pdfCriterios: pdf ? `data/uploads/criteria/${pdf}` : null };
  if (!pdf) {
    if (archIds.has(archId) && fs.existsSync(`data/iave_arquivo/${archId}/criterios.pdf`)) rec.causa = "no_arquivo_local_nao_usado", rec.fonte = `data/iave_arquivo/${archId}/criterios.pdf`;
    else rec.causa = "pdf_nao_descarregado";
  } else if (!crit) rec.causa = "descarregado_nao_extraido";
  else {
    const items = crit.items || [];
    const same = items.filter((i) => norm(i.number) === rec.numero);
    const free = same.filter((i) => !i.questionId || i.status === "unmatched");
    const exact = free.filter((i) => (i.groupId || null) === rec.grupo);
    const hasAnswer = (i) => !!(i.answer || (i.correctAnswer && Object.values(i.correctAnswer).some(Boolean)) || String(i.rawText || "").trim().length > 20);
    if (exact.length === 1 && hasAnswer(exact[0])) {
      rec.causa = "extraido_nao_associado";
      rec.proposta = { tipo: "associacao_inequivoca", criteriaId: exact[0].criteriaId, evidencia: String(exact[0].rawText || "").slice(0, 200), paginaCriterios: exact[0].sourcePage ?? null };
    } else if (free.length >= 1) {
      rec.causa = "extraido_nao_associado";
      rec.proposta = { tipo: free.length === 1 ? "associacao_a_confirmar" : "varios_candidatos", candidatos: free.map((i) => ({ criteriaId: i.criteriaId, grupo: i.groupId || null, evidencia: String(i.rawText || "").slice(0, 160), pagina: i.sourcePage ?? null })) };
    } else if (same.length) {
      // o item do critério com este número já está associado a outra pergunta: uma variante da mesma (q1 e q1_b, o
      // mesmo item extraído duas vezes) ou uma pergunta de outro grupo com o mesmo número (o critério extraído não
      // tem o item deste grupo)
      const sib = same.find((i) => i.questionId && i.questionId !== qid && i.questionId.replace(/_[a-z]$/, "") === qid.replace(/_[a-z]$/, ""));
      rec.causa = sib ? "associado_a_variante_da_mesma_pergunta" : "numero_repetido_noutro_grupo";
      rec.detalhe = same.map((i) => i.questionId).join(", ");
    }
    else rec.causa = items.length ? "item_ausente_na_extracao" : "extracao_vazia";
  }
  out.push(rec);
}
const count = (arr, k) => arr.reduce((m, x) => ((m[x[k]] = (m[x[k]] || 0) + 1), m), {});
const by = (k) => Object.entries(out.reduce((m, x) => { const key = x[k]; (m[key] ||= {}); m[key][x.causa] = (m[key][x.causa] || 0) + 1; return m; }, {}));
const res = {
  run, total: out.length, porCausa: count(out, "causa"),
  propostas: count(out.filter((x) => x.proposta), "proposta") && out.filter((x) => x.proposta).reduce((m, x) => ((m[x.proposta.tipo] = (m[x.proposta.tipo] || 0) + 1), m), {}),
  porDisciplina: Object.fromEntries(by("disciplina")), porAno: Object.fromEntries(by("ano")), porFase: Object.fromEntries(by("fase")),
  provas: new Set(out.map((x) => x.loc.split("#")[0])).size, itens: out,
};
fs.mkdirSync(path.join(QQ, "k1"), { recursive: true });
fs.writeFileSync(path.join(QQ, "k1", "criterios.json"), JSON.stringify(res, null, 1));
console.log(JSON.stringify({ total: res.total, provas: res.provas, porCausa: res.porCausa, propostas: res.propostas }, null, 1));
