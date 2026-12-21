import fs from "fs";
import path from "path";
import { loadSiteData, type Exam, type Paper, type Question } from "../siteExport/model";
import { renderItem } from "../bomAluno/catalog";
import { sha1, SEVERITIES, type Finding, type QuestionSummary } from "./core";
import { applyCorrection } from "./recovery";
import { checkCorrection, contentHash, locOf, readCorrections, saveCorrections, updateCorrection, type CorrectionAction, type CorrectionEntry } from "./corrections";
import { addReprocess, currentReview, readReprocess, readReviews, saveReviews, setReview, type ReviewStatus } from "./reviews";
import { readPolicy, savePolicy, type Policy } from "./policy";
import { qualityDir, readJson, withLock } from "./store";
import { criteriaPdfPath } from "./criteriaPdf";
import { bulkApprovalProblem, fingerprint, readEligibility } from "./eligibility";
import { RULE_BY_ID } from "./rules";
import type { RunSummary } from "./engine";

/**
 * Leitura e ações do painel «Qualidade das perguntas» (Fase K5). Lê a última auditoria completa; os pormenores de uma
 * pergunta vêm das provas (carregadas uma vez por processo). Nada aqui altera as provas: as decisões ficam em
 * data/question-quality/ (reviews.json, corrections.json, reprocessamento.json, politica.json).
 */

interface RunCache { runId: string; summary: RunSummary; questions: QuestionSummary[]; findings: Finding[]; byLoc: Map<string, Finding[]> }
let runCache: RunCache | null = null;
let siteCache: Promise<Map<string, { p: Paper; e: Exam; q: Question }>> | null = null;
let siteCacheAt = 0;

export function latestRunId(dir = qualityDir()): string {
  return readJson<{ runId?: string }>(path.join(dir, "latest.json"), {}).runId || "";
}

function readLines<T>(file: string): T[] {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf-8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l) as T);
}

export function loadRun(dir = qualityDir()): RunCache | null {
  const runId = latestRunId(dir);
  if (!runId) return null;
  if (runCache?.runId === runId) return runCache;
  const runDir = path.join(dir, "runs", runId);
  const summary = readJson<RunSummary | null>(path.join(runDir, "summary.json"), null);
  if (!summary) return null;
  const questions = readLines<QuestionSummary>(path.join(runDir, "questions.ndjson"));
  const findings = readLines<Finding>(path.join(runDir, "findings.ndjson"));
  const byLoc = new Map<string, Finding[]>();
  for (const f of findings) (byLoc.get(f.loc) || byLoc.set(f.loc, []).get(f.loc)!).push(f);
  runCache = { runId, summary, questions, findings, byLoc };
  return runCache;
}

function site() {
  if (siteCache && Date.now() - siteCacheAt > 60000) siteCache = null;
  if (!siteCache) siteCacheAt = Date.now();
  siteCache ||= loadSiteData({ corrections: false }).then(({ papers }) => {
    const m = new Map<string, { p: Paper; e: Exam; q: Question }>();
    for (const p of papers) for (const e of p.versions) for (const q of e.questions) m.set(locOf(e.jobId || e.key, e, q), { p, e, q });
    return m;
  });
  return siteCache;
}

export interface Filters {
  state?: string; severity?: string; category?: string; rule?: string; subject?: string; year?: string; grade?: string;
  recovery?: string; kind?: string; review?: string; correction?: string; q?: string; family?: string;
  /** Fase K.1: resultado da validação técnica contra os PDFs, revisão independente e lote de validação. */
  validacao?: string; independente?: string; lote?: string;
  /** Fase K.3: lote de aprovação (A, B, C da lista de elegíveis; D = tudo o resto com correção por decidir). */
  aprovacao?: string;
}

export interface Row extends QuestionSummary {
  findings: number; review: string; correction: string; kinds: string[]; categories: string[]; severities: string[];
  validacao: string; independente: string; lote: string;
  aprovacao: string;
}

/** Resultado da validação de uma proposta contra os PDFs oficiais (fase K.1; data/question-quality/k1/). */
export interface Validation {
  /** id da proposta validada; se a proposta atual tiver outro id, a validação fica DESATUALIZADA. */
  id?: string; resultadoOriginal?: string;
  loc: string; lote: string; resultado: string; justificacao?: string; fonteOficial?: string; paginaEnunciado?: number | null; paginaCriterios?: number | null;
  evidencia?: string; alteracaoProposta?: unknown; revisaoIndependente?: string; notaRevisao?: string;
}

/** Lê os resultados da validação K.1 (lotes e críticas). Ficheiros em falta ou ilegíveis são ignorados. */
export function readValidation(dir = qualityDir()): { byLoc: Map<string, Validation>; lotes: { id: string; itens: number; feitos: number }[] } {
  const byLoc = new Map<string, Validation>();
  const lotes: { id: string; itens: number; feitos: number }[] = [];
  const vdir = path.join(dir, "k1", "validacao");
  const files = fs.existsSync(vdir) ? fs.readdirSync(vdir) : [];
  for (const fe of files.filter((x) => /^lote-\d+\.entrada\.json$/.test(x)).sort()) {
    const id = fe.replace(".entrada.json", "");
    const entrada = readJson<{ itens?: unknown[] }>(path.join(vdir, fe), {});
    const res = readJson<{ itens?: Validation[] }>(path.join(vdir, `${id}.resultado.json`), {});
    const itens = Array.isArray(res.itens) ? res.itens.filter((x) => x && typeof x.loc === "string" && typeof x.resultado === "string") : [];
    for (const v of itens) byLoc.set(v.loc, { ...v, lote: id });
    lotes.push({ id, itens: Array.isArray(entrada.itens) ? entrada.itens.length : 0, feitos: itens.length });
  }
  const crit = readJson<{ casos?: (Validation & { fonte?: string })[] }>(path.join(dir, "k1", "criticas-resultado.json"), {});
  for (const c of crit.casos || []) if (c && typeof c.loc === "string" && !byLoc.has(c.loc)) byLoc.set(c.loc, { ...c, lote: "criticas", fonteOficial: c.fonteOficial || c.fonte });
  // Uma validação vale só para a proposta que foi validada: se o auditor (ou alguém) a substituiu depois, deixa de contar.
  const cur = readCorrections(dir).corrections;
  for (const [loc, v] of byLoc) {
    const c = cur[loc];
    const stale = v.lote === "criticas" ? !!c && v.resultado === "CORRIGIDA_EM_PROPOSTA" && c.origin !== "k1" : !!c && !!v.id && v.id !== c.id;
    if (stale) byLoc.set(loc, { ...v, resultadoOriginal: v.resultado, resultado: "DESATUALIZADA" });
  }
  return { byLoc, lotes };
}

/** Perguntas da última auditoria que passam nos filtros, com o estado das decisões humanas. */
export function filterRows(f: Filters, dir = qualityDir()): Row[] {
  const run = loadRun(dir);
  if (!run) return [];
  const reviews = readReviews(dir);
  const corrections = readCorrections(dir).corrections;
  const needle = (f.q || "").trim().toLowerCase();
  const val = readValidation(dir).byLoc;
  const elig = readEligibility(dir).byLoc;
  const out: Row[] = [];
  for (const s of run.questions) {
    const fs2 = run.byLoc.get(s.loc) || [];
    const rev = currentReview(reviews, s.itemId, s.v, s.rev);
    const cor = corrections[s.loc];
    const row: Row = {
      ...s, findings: fs2.length, review: rev?.status || "", correction: cor?.status || "",
      kinds: [...new Set(fs2.map((x) => x.kind))], categories: [...new Set(fs2.map((x) => x.category))], severities: [...new Set(fs2.map((x) => x.severity))],
      validacao: val.get(s.loc)?.resultado || "", independente: val.get(s.loc)?.revisaoIndependente || "", lote: val.get(s.loc)?.lote || "",
      aprovacao: elig?.get(s.loc)?.lote || (cor && (cor.status === "proposta" || cor.status === "adiada") ? "D" : ""),
    };
    if (f.state && row.state !== f.state) continue;
    if (f.severity && !row.severities.includes(f.severity)) continue;
    if (f.category && !row.categories.includes(f.category)) continue;
    if (f.rule && !row.rules.includes(f.rule)) continue;
    if (f.subject && row.subject !== f.subject) continue;
    if (f.year && row.year !== f.year) continue;
    if (f.grade && row.grade !== f.grade) continue;
    if (f.recovery && row.recovery !== f.recovery) continue;
    if (f.kind && !row.kinds.includes(f.kind)) continue;
    if (f.review && (f.review === "sem" ? row.review : row.review !== f.review)) continue;
    if (f.correction && (f.correction === "sem" ? row.correction : row.correction !== f.correction)) continue;
    if (f.family && row.family !== f.family) continue;
    if (f.validacao && (f.validacao === "sem" ? row.validacao : row.validacao !== f.validacao)) continue;
    if (f.independente && (f.independente === "sem" ? row.independente && row.independente !== "pendente" : row.independente !== f.independente)) continue;
    if (f.lote && row.lote !== f.lote) continue;
    if (f.aprovacao && row.aprovacao !== f.aprovacao) continue;
    if (needle && ![row.itemId, row.loc, row.subject, row.label, row.code, row.year].some((x) => String(x).toLowerCase().includes(needle))) continue;
    out.push(row);
  }
  return out;
}

export function overview(dir = qualityDir()) {
  const run = loadRun(dir);
  if (!run) return null;
  const corrections = Object.values(readCorrections(dir).corrections);
  const reviews = Object.values(readReviews(dir).reviews);
  const count = <T extends string>(xs: T[]) => xs.reduce<Record<string, number>>((m, x) => ((m[x] = (m[x] || 0) + 1), m), {});
  const subjects = [...new Set(run.questions.map((q) => q.subject))].sort((a, b) => a.localeCompare(b, "pt"));
  const years = [...new Set(run.questions.map((q) => q.year))].sort();
  const val = readValidation(dir);
  const pending = corrections.filter((c) => c.status === "proposta");
  const vals = pending.map((c) => val.byLoc.get(c.loc)).filter((v): v is Validation => !!v);
  return {
    summary: run.summary,
    validation: {
      pendentes: pending.length, verificadas: vals.length,
      porResultado: count(vals.map((v) => v.resultado)), porRevisao: count(vals.map((v) => v.revisaoIndependente || "pendente")),
      lotes: val.lotes, lotesFeitos: val.lotes.filter((l) => l.itens && l.feitos >= l.itens).length,
    },
    corrections: count(corrections.map((c) => c.status)),
    reviews: count(reviews.map((r) => r.status)),
    reprocess: readReprocess(dir).requests.filter((r) => r.status === "pedido").length,
    policy: readPolicy(dir),
    options: { subjects, years, rules: Object.keys(run.summary.byRule).sort(), lotes: val.lotes.map((l) => l.id) },
  };
}

export async function detail(loc: string, dir = qualityDir()) {
  const run = loadRun(dir);
  const summary = run?.questions.find((q) => q.loc === loc) || null;
  const findings = run?.byLoc.get(loc) || [];
  const m = await site();
  const hit = m.get(loc);
  if (!hit) return { loc, summary, findings, missing: true };
  const { p, e, q } = hit;
  const jobId = e.jobId || e.key;
  // original: o registo tal como está em data/output (só leitura)
  let original: unknown = null;
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(process.cwd(), "data", "output", `${jobId}.json`), "utf-8"));
    const all: { questionId?: string }[] = Array.isArray(raw?.questions) ? raw.questions : [];
    original = all.find((x) => String(x?.questionId) === q.id) ?? null;
    const crit = JSON.parse(fs.readFileSync(path.join(process.cwd(), "data", "output", `${jobId}.criteria.json`), "utf-8"));
    const ci = (crit?.items || []).find((x: { questionId?: string }) => String(x?.questionId) === q.id);
    if (original && ci) original = { ...original, _criterioOriginal: ci };
  } catch { original = null; }
  const cur = renderItem(q, e, "/exercicios/", null);
  const cor = readCorrections(dir).corrections[loc] || null;
  let proposal: { html: string; eval: string; excl: string[]; key: unknown; error?: string } | null = null;
  if (cor) {
    try {
      const r = renderItem(applyCorrection(q, cor.payload), e, "/exercicios/", null);
      proposal = { html: r.html, eval: r.eval, excl: r.excl, key: r.key };
    } catch (err) {
      proposal = { html: "", eval: "", excl: [], key: null, error: err instanceof Error ? err.message : String(err) };
    }
  }
  const reviews = readReviews(dir);
  const history = [
    ...Object.entries(reviews.reviews).filter(([k]) => k.startsWith(`${summary?.itemId || "?"}@${summary?.v || e.version || "1"}|`))
      .flatMap(([k, r]) => r.history.map((h) => ({ at: h.at, by: h.by, what: `${k.split("|")[1] === "*" ? "pergunta" : k.split("|")[1]}: ${h.status}`, note: h.note || "" }))),
    ...(cor?.history || []).map((h) => ({ at: h.at, by: h.by, what: `correção: ${h.action}`, note: h.note || "" })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  const validation = readValidation(dir).byLoc.get(loc) || null;
  const images = [...q.figures.filter((f) => f.src).map((f) => f.src!), ...q.options.filter((o) => o.image).map((o) => o.image!)];
  return {
    loc, summary, findings, missing: false,
    meta: { subject: p.subject.name, code: p.code, year: p.year, phase: p.phase, kind: p.kind, grade: p.grade, version: e.version || "1", jobId, label: q.label || q.number },
    original,
    extracted: { statement: q.statement, options: q.options, answer: q.answer, criterion: q.criterion, type: q.type, isChoice: q.isChoice, parts: q.parts || null, points: q.points, topics: q.topics },
    bomAluno: { html: cur.html, eval: cur.eval, excl: cur.excl, key: cur.key },
    correction: cor, proposal, history,
    images: images.map((src) => ({ src, url: `/api/exams/${encodeURIComponent(jobId)}/${src.split("/").map(encodeURIComponent).join("/")}` })),
    pdf: fs.existsSync(path.join(process.cwd(), "data", "uploads", `${jobId}.pdf`)) ? `/api/qualidade/pdf?job=${encodeURIComponent(jobId)}${pageOf(validation?.paginaEnunciado ?? sourcePageOf(original))}` : "",
    pdfCriterios: criteriaPdf(jobId) ? `/api/qualidade/pdf?job=${encodeURIComponent(jobId)}&tipo=criterios${pageOf(validation?.paginaCriterios)}` : "",
    validation,
    contentHash: contentHash(q),
  };
}

const pageOf = (n: unknown) => (Number.isInteger(n) && (n as number) > 0 ? `#page=${n}` : "");
const sourcePageOf = (o: unknown) => (o && typeof o === "object" ? (o as { sourcePage?: unknown }).sourcePage : undefined);

/** O PDF dos critérios de uma prova (data/uploads/criteria/<job>_*.pdf), se existir; escolha determinística em criteriaPdf.ts. */
export function criteriaPdf(jobId: string): string | null {
  return criteriaPdfPath(jobId);
}

export type PanelAction =
  | { kind: "review"; status: ReviewStatus; rule?: string; note?: string }
  | { kind: "correction"; action: CorrectionAction; note?: string; payload?: CorrectionEntry["payload"] }
  | { kind: "reprocess"; reason: string };

function rowsOrThrow(locs: string[], dir: string) {
  const run = loadRun(dir);
  if (!run) throw new Error("Ainda não há auditoria completa: corre primeiro a auditoria.");
  const by = new Map(run.questions.map((q) => [q.loc, q]));
  return locs.map((l) => { const s = by.get(l); if (!s) throw new Error(`Pergunta desconhecida: ${l}`); return s; });
}

/** Aplica uma ação a várias perguntas e grava cada ficheiro uma vez. */
export async function act(locs: string[], a: PanelAction, by: string, dir = qualityDir(), opts: { expected?: Record<string, string> } = {}) {
  by = String(by || "").trim().slice(0, 80);
  if (!by) throw new Error("Indica o responsável.");
  const rows = rowsOrThrow(locs, dir);
  const done: string[] = [], failed: { loc: string; error: string }[] = [];
  if (a.kind === "review") {
    withLock(dir, "reviews", () => {
      const f = readReviews(dir);
      for (const s of rows) {
        try { setReview(f, { itemId: s.itemId, v: s.v, rev: s.rev, rule: a.rule, status: a.status, by, note: a.note }); done.push(s.loc); }
        catch (err) { failed.push({ loc: s.loc, error: err instanceof Error ? err.message : String(err) }); }
      }
      saveReviews(f, dir);
    });
  } else if (a.kind === "correction") {
    if (a.action === "edit" && a.payload && JSON.stringify(a.payload).length > 20000) throw new Error("Correção editada demasiado grande.");
    // primeiro as provas (pode demorar), só depois ler-alterar-gravar as correções, dentro do trinco
    const m = a.action === "approve" || a.action === "edit" ? await site() : null;
    withLock(dir, "corrections", () => {
    const f = readCorrections(dir);
    // revalidar dentro do trinco: se alguma correção mudou desde a pré-visualização, nada se aplica
    if (opts.expected) {
      const vnow = readValidation(dir).byLoc;
      const changed = rows.filter((s) => opts.expected![s.loc] !== fingerprint(f.corrections[s.loc], vnow.get(s.loc)));
      if (changed.length) throw new Error(`${changed.length} correção(ões) mudaram desde a pré-visualização (ex.: ${changed[0].loc}): volta a pré-visualizar.`);
    }
    // várias perguntas de uma vez (massa ou vários ids na ação individual): só as elegíveis, exatamente como validadas
    const multiApprove = a.action === "approve" && (rows.length > 1 || !!opts.expected);
    const elig = multiApprove ? readEligibility(dir) : null;
    const vals = multiApprove ? readValidation(dir).byLoc : null;
    for (const s of rows) {
      try {
        const hit = m?.get(s.loc);
        if (m && !hit) throw new Error("a pergunta já não existe nas provas");
        const cur = f.corrections[s.loc];
        if (multiApprove) { const why = bulkApprovalProblem(cur, elig!.byLoc, vals!.get(s.loc)); if (why) throw new Error(`recusada na aprovação em massa: ${why}${elig!.problem ? ` (${elig!.problem})` : ""}`); }
        if (hit && cur && a.action === "approve" && cur.baseHash !== contentHash(hit.q)) throw new Error("a pergunta mudou desde a proposta: corre a auditoria de novo");
        if (hit && a.action === "edit") {
          if (!a.payload) throw new Error("falta a correção editada");
          const err = checkCorrection(hit.q, a.payload, { jobId: s.loc.split("#")[0] });
          if (err) throw new Error(`a correção editada não encaixa: ${err}`);
        }
        if (hit && cur && a.action === "approve") { const err = checkCorrection(hit.q, cur.payload, { jobId: s.loc.split("#")[0] }); if (err) throw new Error(`a correção não encaixa: ${err}`); }
        updateCorrection(f, s.loc, { action: a.action, by, note: a.note, payload: a.payload, baseHash: hit && a.action === "edit" ? contentHash(hit.q) : undefined });
        done.push(s.loc);
      }
      catch (err) { failed.push({ loc: s.loc, error: err instanceof Error ? err.message : String(err) }); }
    }
    saveCorrections(f, dir);
    });
  } else {
    for (const s of rows) {
      try { addReprocess(dir, { itemId: s.itemId, v: s.v, jobId: s.jobId, reason: a.reason, by }); done.push(s.loc); }
      catch (err) { failed.push({ loc: s.loc, error: err instanceof Error ? err.message : String(err) }); }
    }
  }
  return { done: done.length, failed };
}

/** Pré-visualização de uma ação em massa: quantas e quais, e um código que a confirmação tem de repetir. */
export function bulkPreview(f: Filters, a: PanelAction, dir = qualityDir()) {
  const all = filterRows(f, dir);
  const cors = a.kind === "correction" ? readCorrections(dir).corrections : {};
  const vals = readValidation(dir).byLoc;
  // uma aprovação em massa só leva as elegíveis; as outras ficam de fora e são mostradas com o motivo
  const refused: { loc: string; motivo: string }[] = [];
  let rows = all;
  if (a.kind === "correction" && a.action === "approve") {
    const elig = readEligibility(dir);
    rows = all.filter((r) => { const why = bulkApprovalProblem(cors[r.loc], elig.byLoc, vals.get(r.loc)); if (why) refused.push({ loc: r.loc, motivo: why + (elig.problem ? ` (${elig.problem})` : "") }); return !why; });
  }
  const prints = Object.fromEntries(rows.map((r) => [r.loc, a.kind === "correction" ? fingerprint(cors[r.loc], vals.get(r.loc)) : r.loc]));
  // o código liga a confirmação ao id, conteúdo, versão, estado, risco e validação de cada correção
  const token = sha1(JSON.stringify([latestRunId(dir), prints, a]), 12);
  const porMotivo: Record<string, number> = {};
  const porLote: Record<string, number> = {};
  for (const r of rows) porLote[r.aprovacao || "-"] = (porLote[r.aprovacao || "-"] || 0) + 1;
  for (const x of refused) porMotivo[x.motivo] = (porMotivo[x.motivo] || 0) + 1;
  return {
    count: rows.length, token, confirmText: bulkConfirmText(a, rows.length), refused: refused.length, refusedByReason: porMotivo, byLote: porLote, refusedSample: refused.slice(0, 20),
    sample: rows.slice(0, 20).map((r) => ({ loc: r.loc, subject: r.subject, year: r.year, label: r.label, state: r.state, correction: r.correction, review: r.review })),
    _prints: prints,
  };
}

/** Texto que a confirmação de uma aprovação ou reversão em massa tem de repetir (ex.: «APROVAR 12»); null se não precisar. */
export function bulkConfirmText(a: PanelAction, count: number): string | null {
  if (a.kind !== "correction") return null;
  if (a.action === "approve") return `APROVAR ${count}`;
  if (a.action === "revert") return `REVERTER ${count}`;
  return null;
}

export async function bulkApply(f: Filters, a: PanelAction, by: string, token: string, dir = qualityDir(), confirm = "") {
  const prev = bulkPreview(f, a, dir);
  if (!token || token !== prev.token) throw new Error("A seleção mudou desde a pré-visualização (ou falta a confirmação): volta a pré-visualizar.");
  const need = bulkConfirmText(a, prev.count);
  if (need && String(confirm).trim() !== need) throw new Error(`Para confirmar escreve exatamente «${need}».`);
  if (prev.count > 2000) throw new Error("Seleção demasiado grande para uma só ação (máx. 2000): restringe os filtros.");
  if (!prev.count) throw new Error("Nada a aplicar: nenhuma pergunta elegível na seleção.");
  return { ...(await act(Object.keys(prev._prints), a, by, dir, a.kind === "correction" ? { expected: prev._prints } : {})), count: prev.count, refused: prev.refused };
}

export function updatePolicy(p: Partial<Policy>, by: string, confirmAtivo: string, dir = qualityDir()) {
  const cur = readPolicy(dir);
  const list = (x: unknown, ok: (s: string) => boolean, k: string) => {
    if (x === undefined) return undefined;
    if (!Array.isArray(x) || x.length > 100 || !x.every((s) => typeof s === "string" && ok(s))) throw new Error(`Lista inválida: ${k}.`);
    return [...new Set(x as string[])];
  };
  const isRule = (s: string) => RULE_BY_ID.has(s) || s === "criterios.sem_pergunta";
  const isSev = (s: string) => (SEVERITIES as readonly string[]).includes(s);
  const next: Policy = {
    modo: p.modo === "ativo" ? "ativo" : "simulacao",
    excluir: list(p.excluir, isRule, "excluir") || cur.excluir,
    semCorrecaoAutomatica: list(p.semCorrecaoAutomatica, isRule, "semCorrecaoAutomatica") || cur.semCorrecaoAutomatica,
    registar: (list(p.registar, isSev, "registar") as Policy["registar"] | undefined) || cur.registar,
  };
  by = String(by || "").trim().slice(0, 80);
  if (next.modo === "ativo" && cur.modo !== "ativo" && confirmAtivo !== "ATIVAR") throw new Error("Para ativar a política escreve ATIVAR na confirmação. Por omissão fica em simulação.");
  for (const k of ["excluir", "semCorrecaoAutomatica", "registar"] as const) if (!Array.isArray(next[k])) throw new Error(`Lista inválida: ${k}.`);
  savePolicy(next, by, dir);
  return readPolicy(dir);
}

const CSV_COLS: (keyof Finding)[] = ["id", "loc", "itemId", "v", "subject", "grade", "code", "year", "phase", "examKind", "label", "qtype", "rule", "ruleVersion", "category", "severity", "kind", "title", "evidence", "explanation", "proposal", "needsHuman", "auditedAt", "auditorVersion"];
export function exportFindings(f: Filters, format: "csv" | "json", dir = qualityDir()): string {
  const run = loadRun(dir);
  if (!run) return format === "json" ? "[]" : "";
  const locs = new Set(filterRows(f, dir).map((r) => r.loc));
  const reviews = readReviews(dir);
  const list = run.findings.filter((x) => locs.has(x.loc) && (!f.rule || x.rule === f.rule) && (!f.category || x.category === f.category) && (!f.severity || x.severity === f.severity))
    .map((x) => ({ ...x, revisao: currentReview(reviews, x.itemId, x.v, x.rev, x.rule)?.status || "" }));
  if (format === "json") return JSON.stringify(list, null, 1);
  const esc = (s: unknown) => { const t = String(s ?? ""); return /[;"\n\r]/.test(t) ? `"${t.replace(/"/g, '""').replace(/\r?\n/g, " ")}"` : t; };
  return "\uFEFF" + [[...CSV_COLS, "revisao"].join(";"), ...list.map((x) => [...CSV_COLS.map((k) => esc(x[k])), esc(x.revisao)].join(";"))].join("\r\n") + "\r\n";
}
