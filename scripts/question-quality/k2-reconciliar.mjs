// Fase K.2: reconcilia as 777 propostas validadas na K.1 com as 798 correções de corrections.json e lista as propostas
// tecnicamente seguras para aprovação humana. SÓ LÊ os dados reais; escreve apenas em <QQ_DATA_DIR>/k2/reconciliacao/.
//   node --import ./scripts/bom-aluno/register.mjs scripts/question-quality/k2-reconciliar.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
process.chdir(repo);
const { loadSiteData } = await import("../../src/lib/siteExport/model.ts");
const { locOf, contentHash, readCorrections } = await import("../../src/lib/questionQuality/corrections.ts");
const { applyCorrection } = await import("../../src/lib/questionQuality/recovery.ts");
const { readValidation } = await import("../../src/lib/questionQuality/panel.ts");
const { qualityDir, writeJsonAtomic } = await import("../../src/lib/questionQuality/store.ts");

const dir = qualityDir();
const outDir = path.join(dir, "k2", "reconciliacao");
fs.mkdirSync(outDir, { recursive: true });
const cnt = (a, f) => { const m = {}; for (const x of a) { const k = f(x); m[k] = (m[k] || 0) + 1; } return m; };

const corr = Object.values(readCorrections(dir).corrections);
const val = readValidation(dir).byLoc;
const { papers } = await loadSiteData({ corrections: false });
const byLoc = new Map();
for (const p of papers) for (const e of p.versions) for (const q of e.questions) byLoc.set(locOf(e.jobId || e.key, e, q), { p, e, q });

// provas com pelo menos uma correção adiada: nada nelas entra com risco baixo
const adiadasPorProva = new Set(corr.filter((c) => c.status === "adiada").map((c) => c.loc.split("#")[0]));

// dependência de figuras/documentos declarada na validação (texto livre de verificado.imagens)
function imagens(v) {
  const t = String(v?.verificado?.imagens ?? "");
  if (!t) return "desconhecida";
  if (/^falha/i.test(t)) return "falha";
  if (/n[ãa]o precisa|n[ãa]o depende|sem figura|apenas texto|só texto|em texto/i.test(t)) return "sem";
  if (/existe nos dados|associad[ao]s? (ao )?item|confirmada/i.test(t) && !/n[ãa]o (est[áa]|inclu[íi]d|confirm)|confirmar/i.test(t)) return "confirmada";
  if (/digitalizad/i.test(t)) return "digitalizada";
  return "por_confirmar";
}

/** Risco: critério explícito, devolve também as razões. */
function risco(c, v, img, avisoProva) {
  const f = v?.verificado || {};
  const alto = [], medio = [];
  for (const k of ["texto", "alternativas", "resposta", "resultadoBomAluno"]) if (f[k] === false) alto.push(`verificado.${k} = falso`);
  if (img === "falha") alto.push("imagens com falha");
  if (c.payload?.op !== "choice") medio.push(`operação ${c.payload?.op} (mais complexa que a chave de escolha simples)`);
  if (f.associacao === false) medio.push("associação não verificada");
  if (/≠/.test(String(f.cotacao || ""))) medio.push(`divergência de cotação (${f.cotacao})`);
  if (img === "por_confirmar") medio.push("depende de figura/documento cuja presença na app não está confirmada");
  if (img === "digitalizada") medio.push("PDF digitalizado, lido só à vista");
  if (avisoProva) medio.push("a prova tem outra correção adiada");
  if (v?.revisaoIndependente === "contestada") alto.push("revisão independente contestada");
  const nivel = alto.length ? "alto" : medio.length ? "medio" : "baixo";
  return { risco: nivel, razoes: [...alto, ...medio] };
}

const disc = (loc) => { const h = byLoc.get(loc); return h ? { disciplina: h.e.subject?.name || String(h.e.subject), ano: h.e.year, fase: h.e.phase, versao: h.e.version } : { disciplina: "desconhecida", ano: null, fase: null, versao: null }; };

const lista = [];
const elegiveis = [];
const excluidas = [];
for (const c of corr) {
  const v = val.get(c.loc);
  const k1 = v ? { lote: v.lote, resultado: v.resultado, resultadoOriginal: v.resultadoOriginal ?? null, revisaoIndependente: v.revisaoIndependente ?? null, notaRevisao: v.notaRevisao ?? null, temAlteracao: !!(v.alteracaoProposta && typeof v.alteracaoProposta === "object") } : null;
  const base = { id: c.id, loc: c.loc, estado: c.status, origem: c.origin || "auditor", criadaEm: c.createdAt, atualizadaEm: c.updatedAt, historico: (c.history || []).map((h) => `${h.by}:${h.action}`), operacao: c.payload?.op ?? null, ...disc(c.loc), k1 };
  lista.push(base);
  const razoesFora = [];
  if (c.status !== "proposta") razoesFora.push(`estado «${c.status}»`);
  if (!v) razoesFora.push("sem validação K.1");
  else {
    const crit = v.lote === "criticas";
    if (v.resultado === "DESATUALIZADA") razoesFora.push("validação desatualizada (a proposta mudou depois de validada)");
    else if (crit ? !(v.resultado === "CORRIGIDA_EM_PROPOSTA" && c.origin === "k1") : v.resultado !== "VALIDADA_TECNICAMENTE") razoesFora.push(`resultado K.1 ${v.resultado}${v.alteracaoProposta ? " (precisa de substituir a proposta pela alteração indicada)" : ""}`);
    if (v.revisaoIndependente === "contestada") razoesFora.push("revisão independente contestada");
  }
  const hit = byLoc.get(c.loc);
  if (c.status === "proposta" && !razoesFora.length) {
    if (!hit) razoesFora.push("a pergunta já não está no catálogo");
    else {
      if (contentHash(hit.q) !== c.baseHash) razoesFora.push("a pergunta mudou desde a proposta (baseHash)");
      try { applyCorrection(hit.q, c.payload); } catch (e) { razoesFora.push(`a proposta já não se aplica: ${e.message}`); }
    }
  }
  if (razoesFora.length) { if (c.status === "proposta") excluidas.push({ id: c.id, loc: c.loc, origem: base.origem, resultadoK1: v?.resultado ?? null, razoes: razoesFora }); continue; }
  const img = imagens(v);
  const r = risco(c, v, img, adiadasPorProva.has(c.loc.split("#")[0]));
  elegiveis.push({ id: c.id, loc: c.loc, origem: base.origem, tipo: c.payload.op, disciplina: base.disciplina, ano: base.ano, fase: base.fase, versao: base.versao, risco: r.risco, razoesRisco: r.razoes, imagens: img, resultadoK1: v.resultado, lote: v.lote, revisaoIndependente: v.revisaoIndependente ?? null, fonteOficial: v.fonteOficial ?? null, paginaCriterios: v.paginaCriterios ?? null });
}

// segurança: nenhuma adiada, obsoleta ou fora de «proposta»
const st = new Map(corr.map((c) => [c.id, c.status]));
for (const e of elegiveis) if (st.get(e.id) !== "proposta") throw new Error(`elegível com estado ${st.get(e.id)}: ${e.id}`);

const grupo = (f) => { const m = {}; for (const e of elegiveis) { const k = f(e); (m[k] ??= []).push(e.id); } return m; };
const porRisco = grupo((e) => e.risco), porTipo = grupo((e) => e.tipo), porDisciplina = grupo((e) => e.disciplina);
const matriz = {};
for (const e of elegiveis) { const k = `${e.tipo} | ${e.risco}`; matriz[k] = (matriz[k] || 0) + 1; }
const matrizDisc = {};
for (const e of elegiveis) { const m = (matrizDisc[e.disciplina] ??= { baixo: 0, medio: 0, alto: 0, total: 0 }); m[e.risco]++; m.total++; }

const entradas = [];
for (const f of fs.readdirSync(path.join(dir, "k1", "validacao")).filter((n) => /^lote-\d+\.entrada\.json$/.test(n)).sort()) {
  const j = JSON.parse(fs.readFileSync(path.join(dir, "k1", "validacao", f), "utf8")); entradas.push(...(j.itens || []).map((x) => x.id));
}
const crit = fs.existsSync(path.join(dir, "k1", "criticas-resultado.json")) ? JSON.parse(fs.readFileSync(path.join(dir, "k1", "criticas-resultado.json"), "utf8")).casos || [] : [];
const nosLotes = new Set(entradas);
const resumo = {
  total: corr.length,
  porEstado: cnt(corr, (c) => c.status),
  porOrigem: cnt(corr, (c) => c.origin || "auditor"),
  explicacao777vs798: {
    nosLotesDaK1: nosLotes.size,
    nosLotesPorEstadoAtual: cnt(corr.filter((c) => nosLotes.has(c.id)), (c) => c.status),
    reparacoesK1_2_origemK1: { total: corr.filter((c) => c.origin === "k1").length, porEstado: cnt(corr.filter((c) => c.origin === "k1"), (c) => c.status), casosEmCriticasResultado: crit.length, criticasPorResultado: cnt(crit, (x) => x.resultado) },
    obsoletasForaDosLotes: corr.filter((c) => c.status === "obsoleta" && !nosLotes.has(c.id)).length,
    soma: `${nosLotes.size} (lotes) + ${corr.filter((c) => c.origin === "k1").length} (origem k1) + ${corr.filter((c) => c.status === "obsoleta" && !nosLotes.has(c.id)).length} (obsoletas) = ${nosLotes.size + corr.filter((c) => c.origin === "k1").length + corr.filter((c) => c.status === "obsoleta" && !nosLotes.has(c.id)).length}`,
  },
  resultadosK1: cnt(lista.filter((x) => x.k1), (x) => x.k1.resultado),
  revisaoIndependente: cnt(lista.filter((x) => x.k1), (x) => x.k1.revisaoIndependente || "n/d"),
  semValidacaoK1: cnt(lista.filter((x) => !x.k1), (x) => x.estado),
  elegiveis: elegiveis.length,
  elegiveisPorRisco: Object.fromEntries(Object.entries(porRisco).map(([k, v]) => [k, v.length])),
  elegiveisPorTipo: Object.fromEntries(Object.entries(porTipo).map(([k, v]) => [k, v.length])),
  elegiveisPorTipoERisco: matriz,
  proposicoesNaoElegiveis: excluidas.length,
};
const geradoEm = new Date().toISOString();
writeJsonAtomic(path.join(outDir, "reconciliacao.json"), { geradoEm, resumo, correcoes: lista });
writeJsonAtomic(path.join(outDir, "elegiveis.json"), {
  geradoEm,
  aviso: "Lista técnica para aprovação HUMANA. Nada foi aprovado. Nenhuma correção adiada, obsoleta, desatualizada, com nova extração ou revisão humana pendente entra aqui.",
  criterioRisco: {
    alto: "verificado.texto/alternativas/resposta/resultadoBomAluno = falso, imagens com falha, ou revisão independente contestada",
    medio: "operação diferente de «choice» (parts, pairs, order, fix), associação não verificada, divergência de cotação, figura/documento por confirmar na app, PDF digitalizado, ou a prova tem outra correção adiada",
    baixo: "escolha simples (choice) com texto, alternativas, resposta e Bom Aluno verificados, sem dependência de figuras por confirmar e sem adiadas na prova",
  },
  total: elegiveis.length,
  resumo: { porRisco: resumo.elegiveisPorRisco, porTipo: resumo.elegiveisPorTipo, porTipoERisco: matriz, porDisciplina: matrizDisc },
  grupos: { porRisco, porTipo, porDisciplina },
  elegiveis,
  excluidasMasEmProposta: excluidas,
});
console.log(JSON.stringify({ total: resumo.total, porEstado: resumo.porEstado, elegiveis: elegiveis.length, porRisco: resumo.elegiveisPorRisco, porTipo: resumo.elegiveisPorTipo, naoElegiveisEmProposta: excluidas.length, explicacao: resumo.explicacao777vs798.soma }, null, 1));
