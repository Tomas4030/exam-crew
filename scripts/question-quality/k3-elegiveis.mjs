// Fase K.3: lista definitiva de correções elegíveis para aprovação em massa (versão 2, assinada), com os lotes A–D.
// SÓ LÊ corrections.json e as provas; escreve <dir>/k2/elegiveis-final.json (o painel recusa numa aprovação com várias
// perguntas tudo o que não esteja nesta lista exatamente como aqui ficou: mesmo id, payload, conteúdo base e risco).
//   node --import ./scripts/bom-aluno/register.mjs scripts/question-quality/k3-elegiveis.mjs [--dir <pasta>]
// Lotes: A = K.1 validadas (sem alteração posterior); B = K.2 de risco baixo; C = K.2 de risco médio, K.1 editadas pela
// coordenação e combinadas; D = só revisão individual (adiadas, risco alto, não validadas/contestadas, desatualizadas).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = process.argv.slice(2);
const val = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const dirArg = val("--dir") ? path.resolve(val("--dir")) : null;
process.chdir(repo);
const { qualityDir, writeJsonAtomic } = await import("../../src/lib/questionQuality/store.ts");
const { locOf, contentHash, readCorrections } = await import("../../src/lib/questionQuality/corrections.ts");
const { sha1 } = await import("../../src/lib/questionQuality/core.ts");
const { maxRisk, payloadHash, signEligible, eligibilityFile } = await import("../../src/lib/questionQuality/eligibility.ts");
const { loadSiteData } = await import("../../src/lib/siteExport/model.ts");
const { readValidation } = await import("../../src/lib/questionQuality/panel.ts");

const dir = dirArg || qualityDir();
const corr = Object.values(readCorrections(dir).corrections);
const k1File = path.join(dir, "k2", "reconciliacao", "elegiveis.json");
const k1 = new Set((JSON.parse(fs.readFileSync(k1File, "utf8")).elegiveis || []).map((x) => x.id || x));
const vals = readValidation(dir).byLoc;
const valOk = (loc) => { const v = vals.get(loc); return !!v && (v.resultado === "VALIDADA_TECNICAMENTE" || v.resultado === "CORRIGIDA_EM_PROPOSTA") && v.revisaoIndependente !== "contestada"; };
// o painel só vê as perguntas da última auditoria: o que lá não está só se decide uma a uma (ou depois de nova auditoria)
const latest = JSON.parse(fs.readFileSync(path.join(dir, "latest.json"), "utf8")).runId;
const naAuditoria = new Set(fs.readFileSync(path.join(dir, "runs", latest, "questions.ndjson"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).loc));
// casos que o ensaio K.3 dos lotes mostrou precisarem de olhos humanos
const REVER = new Map([
  ["exam_1797016906784_eduqa_j3ij5y#grupo_iv_q1", "variantes A/B com o mesmo rótulo: o ensaio K.3 mostrou troca de critério (rever à mão)"],
  ["exam_1797016906784_eduqa_j3ij5y#grupo_iv_q1_b", "variantes A/B com o mesmo rótulo: o ensaio K.3 mostrou troca de critério (rever à mão)"],
]);
const { papers } = await loadSiteData({ corrections: false });
const byLoc = new Map();
for (const p of papers) for (const e of p.versions) for (const q of e.questions) byLoc.set(locOf(e.jobId || e.key, e, q), { p, e, q });

const idOf = (loc, baseHash, payload) => `cor_${sha1(`${loc}|${baseHash}|${JSON.stringify(payload)}`, 12)}`;
const tipoOf = (c) => (c.payload.op === "multi" ? c.payload.steps.map((s) => s.op).join("+") : c.payload.op);
const disciplina = (c) => { const h = byLoc.get(c.loc); return h ? `${h.e.grade || h.p.grade || "?"}.º · ${h.e.subject?.name || h.p.subject?.name || "?"}` : "?"; };

const elegiveis = [], excluidas = [];
for (const c of corr) {
  const base = { id: c.id, loc: c.loc, origem: c.origin || "auditor", tipo: tipoOf(c), risco: c.risco || "", disciplina: disciplina(c) };
  const fora = (motivo) => excluidas.push({ ...base, lote: c.status === "proposta" || c.status === "adiada" ? "D" : "-", motivo });
  if (c.status !== "proposta") { fora(`estado «${c.status}»`); continue; }
  const hit = byLoc.get(c.loc);
  if (!hit) { fora("a pergunta já não existe nas provas"); continue; }
  if (contentHash(hit.q) !== c.baseHash) { fora("desatualizada: a pergunta mudou desde a proposta"); continue; }
  if (!naAuditoria.has(c.loc)) { fora("fora da última auditoria: só por decisão individual"); continue; }
  if (REVER.has(c.loc)) { fora(REVER.get(c.loc)); continue; }
  const combinada = c.history?.some((h) => h.action === "combinada");
  const editadaK2 = c.history?.some((h) => h.action === "editada"); // qualquer edição depois da proposta tira-a do lote A
  let lote = null, risco = c.risco || "";
  if (c.origin === "k2" && !combinada) {
    risco = maxRisk(c.risco || "medio");
    // uma K.2 editada depois de gerada já não é «risco baixo tal como proposta»: vai para o C
    lote = risco === "baixo" && !editadaK2 ? "B" : risco === "baixo" || risco === "medio" ? "C" : null;
  } else if (!combinada && !editadaK2 && k1.has(c.id)) {
    risco = maxRisk(c.risco || "", "medio") === "alto" ? "alto" : c.risco || "";
    lote = risco === "alto" ? null : "A";
  } else if (editadaK2 && !combinada && valOk(c.loc)) {
    // K.1 validada e depois editada (a edição mantém o id): vai para o C; o servidor exige que a validação continue boa
    risco = maxRisk(c.risco || "medio");
    lote = risco === "alto" ? null : "C";
  } else if (combinada) {
    // combinada: elegível só se a correção de partida já era validada (K.1) ou vinha da K.2, e o risco total não é alto
    const first = c.history.find((h) => h.action === "combinada");
    const partida = first?.payload ? idOf(c.loc, first.baseHash || c.baseHash, first.payload) : null;
    const partidaOk = c.history[0]?.by === "k2-aplicar" || (partida && k1.has(partida));
    risco = maxRisk(c.risco || "medio");
    lote = partidaOk && risco !== "alto" ? "C" : null;
    if (!partidaOk) { fora("combinada sobre uma proposta que não foi validada"); continue; }
  } else { fora("proposta K.1 não validada ou contestada"); continue; }
  if (!lote) { fora("risco alto: só revisão individual"); continue; }
  elegiveis.push({ id: c.id, loc: c.loc, baseHash: c.baseHash, payloadHash: payloadHash(c), risco, lote, _info: { ...base, risco } });
}

const cnt = (a, f) => a.reduce((o, x) => { const k = f(x); o[k] = (o[k] || 0) + 1; return o; }, {});
const lista = elegiveis.map(({ _info, ...e }) => e).sort((a, b) => a.loc.localeCompare(b.loc));
const out = {
  versao: 2,
  geradoEm: new Date().toISOString(),
  assinatura: signEligible(lista),
  regra: "elegível = proposta não desatualizada e: K.1 validada sem alteração (A), K.2 de risco baixo (B), K.2 de risco médio, K.1 editada pela coordenação ou combinada sobre uma proposta validada (C). Tudo o resto (adiadas, risco alto, não validadas, contestadas, desatualizadas) é D: só revisão individual.",
  total: lista.length,
  porLote: cnt(lista, (x) => x.lote),
  porRisco: cnt(elegiveis, (x) => x._info.risco || "(K.1)"),
  porTipo: cnt(elegiveis, (x) => x._info.tipo),
  porLoteETipo: cnt(elegiveis, (x) => `${x.lote} · ${x._info.tipo}`),
  porDisciplina: cnt(elegiveis, (x) => x._info.disciplina),
  excluidas: excluidas.length,
  excluidasPorMotivo: cnt(excluidas, (x) => x.motivo),
  elegiveis: lista,
  detalhe: elegiveis.map((x) => x._info),
  excluidasLista: excluidas,
};
fs.mkdirSync(path.dirname(eligibilityFile(dir)), { recursive: true });
writeJsonAtomic(eligibilityFile(dir), out);
const { elegiveis: _a, detalhe: _b, excluidasLista: _c, porDisciplina, porLoteETipo, ...resumo } = out;
console.log(JSON.stringify(resumo, null, 1));
console.log("disciplinas:", Object.keys(porDisciplina).length);
