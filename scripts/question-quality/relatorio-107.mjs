// Fase K1: classificação individual das 107 perguntas de escolha que ficaram como resposta escrita
// (lista de docs/bom-aluno/PERGUNTAS-ESCOLHA-COMO-ESCRITA.csv). Só lê os dados; escreve
// docs/question-quality/AS-107-PERGUNTAS.md e .csv. Para cada «recuperável» aplica a correção numa cópia e confirma
// que o treino passa a corrigir automaticamente com a mesma chave; senão a pergunta desce para revisão humana.
//
//   node --import ./scripts/bom-aluno/register.mjs scripts/question-quality/relatorio-107.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
process.chdir(repo);
const { loadSiteData } = await import("../../src/lib/siteExport/model.ts");
const { loadIdentity } = await import("../../src/lib/bomAluno/identity.ts");
const { renderItem } = await import("../../src/lib/bomAluno/catalog.ts");
const { analyzeRecovery, applyCorrection } = await import("../../src/lib/questionQuality/recovery.ts");

const csv = fs.readFileSync("docs/bom-aluno/PERGUNTAS-ESCOLHA-COMO-ESCRITA.csv", "utf8").replace(/^\uFEFF/, "").split(/\r?\n/).filter(Boolean);
const split = (l) => { const out = []; let cur = "", q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === ";" && !q) { out.push(cur); cur = ""; } else cur += ch; } out.push(cur); return out; };
const cols = split(csv[0]);
const rows = csv.slice(1).map((l) => { const c = split(l); return Object.fromEntries(cols.map((k, i) => [k, c[i] ?? ""])); });
const want = new Map(rows.map((r) => [r.id, r]));

const { papers } = await loadSiteData({ corrections: false });
const idn = loadIdentity();
const CAT = {
  correta: "Correta no estado atual",
  recuperavel: "Recuperável deterministicamente",
  revisao_humana: "Necessita de revisão humana",
  nova_extracao: "Necessita de nova extração",
  informacao_insuficiente: "Informação insuficiente",
  falso_positivo: "Falso positivo",
};
const out = [];
for (const p of papers) for (const e of p.versions) for (const q of e.questions) {
  const id = idn.itemOf(p, e, q);
  const row = want.get(id);
  if (!row) continue;
  const now = renderItem(q, e, "/exercicios/", null);
  let rec;
  if (now.eval !== "self") rec = { verdict: "correta", form: "", reason: `O treino já corrige automaticamente (${now.eval}).`, evidence: [] };
  else rec = analyzeRecovery(q, now.eval);
  let after = "";
  if (rec.verdict === "recuperavel" && rec.correction) {
    try {
      const q2 = applyCorrection(q, rec.correction);
      const r2 = renderItem(q2, e, "/exercicios/", null);
      after = r2.eval;
      if (r2.excl.length) after += ` (continua excluída: ${r2.excl.join(", ")})`;
      if (r2.eval === "self" || r2.eval === "excluded") {
        rec = { ...rec, verdict: "revisao_humana", reason: `${rec.reason} Aplicada numa cópia, a pergunta continua sem correção automática (${r2.eval}).` };
      }
    } catch (err) {
      rec = { ...rec, verdict: "revisao_humana", reason: `${rec.reason} A correção não se aplica: ${err.message}` };
    }
  }
  out.push({
    id, disciplina: p.subject.name, ano: p.year, fase: p.phase, pergunta: q.label || q.number, tipoOriginal: row.tipo, indicio: row.indicio,
    categoria: CAT[rec.verdict], verdict: rec.verdict, forma: rec.form, fonteChave: rec.keySource || "", motivo: rec.reason,
    evidencia: rec.evidence.join(" | "), treinoDepois: after, endereco: row.endereco,
  });
}
const missing = rows.filter((r) => !out.some((o) => o.id === r.id)).map((r) => r.id);
out.sort((a, b) => (a.tipoOriginal.startsWith("Escolha por espaço") ? 0 : 1) - (b.tipoOriginal.startsWith("Escolha por espaço") ? 0 : 1) || a.disciplina.localeCompare(b.disciplina) || a.ano.localeCompare(b.ano));

const dir = path.join("docs", "question-quality");
fs.mkdirSync(dir, { recursive: true });
const esc = (s) => /[;"\n]/.test(String(s)) ? `"${String(s).replace(/"/g, '""').replace(/\n/g, " ")}"` : String(s);
const head = ["id", "disciplina", "ano", "fase", "pergunta", "tipoOriginal", "indicio", "categoria", "forma", "fonteChave", "treinoDepois", "motivo", "evidencia", "endereco"];
fs.writeFileSync(path.join(dir, "AS-107-PERGUNTAS.csv"), "\uFEFF" + [head.join(";"), ...out.map((o) => head.map((k) => esc(o[k])).join(";"))].join("\r\n") + "\r\n");

const count = (f) => out.reduce((m, o) => ((m[f(o)] = (m[f(o)] || 0) + 1), m), {});
const byCat = count((o) => o.categoria);
const byType = {};
for (const o of out) (byType[o.tipoOriginal] ||= {})[o.categoria] = (byType[o.tipoOriginal][o.categoria] || 0) + 1;
const md = [];
md.push("# As 107 perguntas de escolha que ficaram como resposta escrita", "");
md.push(`Gerado por \`scripts/question-quality/relatorio-107.mjs\` a ${new Date().toISOString().slice(0, 10)}, a partir de \`docs/bom-aluno/PERGUNTAS-ESCOLHA-COMO-ESCRITA.csv\`. Encontradas ${out.length} de ${rows.length}${missing.length ? ` (em falta: ${missing.join(", ")})` : ""}.`, "");
md.push("Nenhuma pergunta foi alterada. As «recuperáveis» ficam como propostas em `data/question-quality/corrections.json`, por aprovar. Cada uma foi aplicada numa cópia e o treino passou a corrigi-la automaticamente com a chave indicada (coluna «depois»).", "");
md.push("## Resumo", "", "| Categoria | Perguntas |", "|---|---:|");
for (const c of Object.values(CAT)) md.push(`| ${c} | ${byCat[c] || 0} |`);
md.push("", "## Por tipo de origem", "", "| Tipo | " + Object.values(CAT).join(" | ") + " |", "|---|" + Object.values(CAT).map(() => "---:").join("|") + "|");
for (const [t, m] of Object.entries(byType)) md.push(`| ${t} | ${Object.values(CAT).map((c) => m[c] || 0).join(" | ")} |`);
md.push("", "## Pergunta a pergunta", "", "Primeiro as de escolha por espaço, depois as restantes por disciplina e ano.", "");
md.push("| Id | Disciplina | Ano | Fase | Pergunta | Tipo | Categoria | Chave de | Depois | Motivo |", "|---|---|---|---|---|---|---|---|---|---|");
const cell = (s) => String(s || "").replace(/\|/g, "\\|").replace(/\n/g, " ");
for (const o of out) md.push(`| ${o.id} | ${cell(o.disciplina)} | ${o.ano} | ${o.fase} | ${cell(o.pergunta)} | ${cell(o.tipoOriginal)} | ${o.categoria} | ${o.fonteChave} | ${o.treinoDepois} | ${cell(o.motivo)} |`);
fs.writeFileSync(path.join(dir, "AS-107-PERGUNTAS.md"), md.join("\n") + "\n");
console.log(JSON.stringify({ encontradas: out.length, lista: rows.length, missing, byCat, byType }, null, 1));
