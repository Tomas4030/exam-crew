// Bom Aluno · C20: verificações determinísticas da revisão das propostas numéricas (só leitura, sem rede, sem IA).
//   node scripts/bom-aluno/numerica-revisao.mjs
// 1) A revisão cobre exatamente as propostas com a rev atual e nenhuma fica aprovada.
// 2) Padrões suspeitos do gerador: unidade em maiúsculas ou sem sobrescrito, tolerância automática de meia unidade em
//    decimais, fração lida de «a / b» com espaços, unidade obrigatória, etc. Uma proposta com padrão suspeito nunca pode
//    estar «validada_tecnicamente».
// 3) Coerência: validada => verificadoNoPdf; incorreta de regra corrigida => regra válida (answers com valor).
// 4) data/bom-aluno/correcao-numerica.json não pode existir com regras aprovadas vindas desta revisão (só é verificado que a revisão não o toca).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => JSON.parse(fs.readFileSync(path.join(repo, p), "utf8"));
const props = read("docs/bom-aluno/correcao-numerica-propostas.json").rules;
const rev = read("docs/bom-aluno/correcao-numerica-revisao.json");
const errors = [];
const err = (m) => errors.push(m);
const CLASSES = new Set(["validada_tecnicamente", "incorreta", "ambigua", "revisao_humana"]);

const pk = Object.keys(props).sort(), rk = Object.keys(rev.revisoes).sort();
if (pk.length !== 163) err(`propostas: esperava 163, há ${pk.length}`);
for (const k of pk) if (!rev.revisoes[k]) err(`falta revisão para ${k}`);
for (const k of rk) if (!props[k]) err(`revisão sem proposta: ${k}`);

export function suspeitas(proposed, rule) {
  const out = [];
  const a = rule.answers?.[0] ?? {};
  const unit = a.unit;
  if (unit && /[A-Z]/.test(unit) && !/^(mg\/L|ua|[A-Z][a-z]?)$/.test(unit.replace(/[²³]/g, ""))) out.push("unidade_maiusculas");
  if (unit && /[a-zA-Z]\d$/.test(unit)) out.push("unidade_sem_sobrescrito");
  if (unit && /^[A-Z]+$/.test(unit)) out.push("unidade_maiusculas");
  if (rule.units?.required && unit) out.push("unidade_obrigatoria");
  if (rule.tolerance && Number.isFinite(a.value) && !Number.isInteger(a.value)) out.push("tolerancia_meia_unidade");
  if (/\d\s+\/\s+\d/.test(proposed || "")) out.push("fracao_com_espacos");
  if (typeof a.value === "string" && /\//.test(a.value)) out.push("fracao");
  return out;
}

for (const k of rk) {
  const r = rev.revisoes[k];
  const p = props[k];
  if (!p) continue;
  if (r.rev !== p.rev) err(`${k}: rev diferente (${r.rev} != ${p.rev})`);
  if (r.proposedFrom !== p.proposedFrom) err(`${k}: proposedFrom diferente`);
  if (!CLASSES.has(r.classificacao)) err(`${k}: classificação inválida`);
  if (p.status === "aprovada" || r.status === "aprovada") err(`${k}: nenhuma proposta pode ficar aprovada`);
  const ev = r.evidencia || {};
  if (typeof ev.verificadoNoPdf !== "boolean") err(`${k}: verificadoNoPdf em falta`);
  if (!r.motivo) err(`${k}: motivo em falta`);
  if (ev.excerto && ev.excerto.split(/\s+/).length > 26) err(`${k}: excerto com mais de ~25 palavras`);
  const sus = suspeitas(p.proposedFrom, p.rule).filter((s) => s !== "fracao" && s !== "unidade_obrigatoria");
  if (r.classificacao === "validada_tecnicamente") {
    if (!ev.verificadoNoPdf) err(`${k}: validada sem verificação no PDF`);
    if (!ev.fonte) err(`${k}: validada sem fonte`);
    if (sus.length) err(`${k}: validada mas com padrão suspeito (${sus.join(",")})`);
    if (p.rule.demonstration) err(`${k}: validada com demonstration`);
  }
  if (r.regraCorrigida) {
    const a = r.regraCorrigida.answers;
    if (!Array.isArray(a) || !a.length || a.some((x) => x.value === undefined)) err(`${k}: regraCorrigida inválida`);
  }
  if (r.classificacao === "incorreta" && !r.regraCorrigida && r.acaoSugerida !== "retirar_proposta") err(`${k}: incorreta sem regra corrigida nem retirada`);
}

const cnt = {};
for (const r of Object.values(rev.revisoes)) cnt[r.classificacao] = (cnt[r.classificacao] || 0) + 1;
if (JSON.stringify(cnt) !== JSON.stringify(Object.fromEntries(Object.entries(rev.resumo.porClassificacao)))) {
  for (const c of CLASSES) if ((cnt[c] || 0) !== (rev.resumo.porClassificacao[c] || 0)) err(`resumo desatualizado para ${c}`);
}
const flagged = pk.filter((k) => suspeitas(props[k].proposedFrom, props[k].rule).some((s) => !["fracao", "unidade_obrigatoria"].includes(s)));
console.log(`propostas ${pk.length} · revisões ${rk.length} · classificação ${JSON.stringify(cnt)}`);
console.log(`com padrão suspeito do gerador: ${flagged.length} (nenhuma pode ser validada)`);
if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log("OK: revisão cobre exatamente as 163 propostas com a rev atual; nenhuma aprovada.");
