import fs from "fs";
import path from "path";
import { loadSiteData, type Paper, type TaxTheme } from "../siteExport/model";
import { itemRev, loadIdentity } from "../bomAluno/identity";
import { renderItem } from "../bomAluno/catalog";
import {
  AUDITOR_VERSION, contentOf, sha1, worstOf, CATEGORIES, SEVERITIES, STATES,
  type Finding, type Hit, type QRecord, type QualityState, type QuestionSummary, type RuleContext, type Severity,
} from "./core";
import { RULES, fileInfoReader, imageSignature } from "./rules";
import { analyzeRecovery, type RecoveryVerdict } from "./recovery";
import { provenRecovery } from "./proof";
import { findDuplicates, type DupFamily } from "./duplicates";
import { contentHash, locOf, mergeProposals, readCorrections, saveCorrections, type NewProposal } from "./corrections";
import { currentReview, readReviews } from "./reviews";
import { readPolicy, simulate, type PolicyImpact } from "./policy";
import { dirSize, qualityDir, readJson, writeJsonAtomic, withLock } from "./store";

/**
 * Motor de auditoria (Fases K3, K4 e K7). Lê as provas como a exportação as lê (sem as correções aprovadas, para
 * auditar a extração tal como está), corre as regras pergunta a pergunta com cache incremental por prova e escreve
 * os resultados de cada execução em data/question-quality/runs/<id>/. Só lê os dados originais.
 *
 * Incremental: a cache de cada prova guarda, por pergunta, a assinatura do conteúdo e o resultado de cada regra com a
 * versão da regra. Uma pergunta igual não volta a ser analisada; uma regra nova ou com versão nova só corre essa regra.
 * Interrompível: a cache é gravada prova a prova; voltar a correr retoma onde ficou.
 */

export interface AuditScope {
  /** slug, código ou nome da disciplina */
  disciplina?: string;
  /** job id ou chave da prova */
  prova?: string;
  /** id estável do Bom Aluno (ba…) */
  pergunta?: string;
  /** só as perguntas cujo conteúdo mudou desde a cache */
  alteradas?: boolean;
  /** só as perguntas com ocorrências na última auditoria completa */
  comErros?: boolean;
}

export interface AuditOptions {
  scope?: AuditScope;
  dir?: string;
  now?: string;
  onProgress?: (p: { done: number; total: number; exam: string }) => void;
  /** para os testes: usa estes dados em vez de ler as provas */
  data?: { papers: Paper[]; taxonomy: Map<string, TaxTheme[]> };
  /** para os testes: identidade (por omissão lê data/bom-aluno, só em leitura) */
  identityDir?: string;
  /** não gravar propostas de correção (por omissão são juntadas, nunca aprovadas) */
  noProposals?: boolean;
  /** interrompe depois de N provas (testes de retoma) */
  stopAfterExams?: number;
}

export interface RunSummary {
  runId: string;
  auditorVersion: string;
  scope: AuditScope;
  full: boolean;
  status: "concluida" | "interrompida";
  startedAt: string;
  finishedAt: string;
  exams: number;
  examsWithIssues: number;
  questions: number;
  byState: Record<QualityState, number>;
  /** perguntas únicas por gravidade da pior ocorrência */
  byWorst: Record<Severity | "nenhuma", number>;
  occurrences: number;
  /** por regra: ocorrências e perguntas únicas */
  byRule: Record<string, { title: string; category: string; severity: string; kind: string; occurrences: number; questions: number }>;
  byCategory: Record<string, { occurrences: number; questions: number }>;
  bySubject: Record<string, { questions: number; withIssues: number; blocked: number; recoverable: number; needsReview: number; suspect: number }>;
  byGrade: Record<string, { questions: number; withIssues: number }>;
  byYear: Record<string, { questions: number; withIssues: number }>;
  confirmedQuestions: number;
  suspectOnlyQuestions: number;
  falsePositivesExcluded: number;
  recovery: Record<RecoveryVerdict, number> & { candidates: number };
  duplicates: { families: number; questions: number; byRelation: Record<string, number>; byScope: Record<string, number>; candidatesCompared: number };
  proposals: { added: number; replaced: number; kept: number; obsolete: number; retired: number } | null;
  policy: PolicyImpact;
  cache: { rulesComputed: number; rulesReused: number; questionsChanged: number; questionsUnchanged: number };
  perf: { loadMs: number; auditMs: number; totalMs: number; cpuUserMs: number; cpuSystemMs: number; peakRssMb: number; diskBytes: number };
}

interface CacheEntry { h: string; r: Record<string, [string, Hit[]]> }
interface ExamCache { auditor: string; q: Record<string, CacheEntry>; criteria?: { mtime: number; hits: Hit[] } }

const EXAM_RULE = {
  id: "criterios.sem_pergunta", version: "1", category: "criterios" as const, severity: "MEDIUM" as Severity, kind: "suspeita" as const,
  title: "Critério sem pergunta associada", needsHuman: true,
};

function examCriteriaHits(jobId: string, cache: ExamCache): Hit[] {
  const file = path.join(process.cwd(), "data", "output", `${jobId}.criteria.json`);
  let mtime = 0;
  try { mtime = fs.statSync(file).mtimeMs; } catch { return []; }
  if (cache.criteria && cache.criteria.mtime === mtime) return cache.criteria.hits;
  let hits: Hit[] = [];
  try {
    const j = JSON.parse(fs.readFileSync(file, "utf-8"));
    const un = (j.items || []).filter((i: { status?: string; rawText?: string; number?: string }) => i.status === "unmatched"
      // um cabeçalho de grupo («1. 1.1. 5 pontos 1.2. 5 pontos») não é uma pergunta perdida
      && !/^\s*\d+\.\s*(\n\s*\d+\.\d+\.\s*\n\s*\d+\s*pontos\s*)+$/i.test(String(i.rawText || "")));
    if (un.length) hits = [{ evidence: `${un.length} item(ns) do critério sem pergunta: ${un.slice(0, 6).map((i: { number?: string }) => i.number || "?").join(", ")}`, explanation: "Itens dos critérios que a extração não ligou a nenhuma pergunta: a chave dessas perguntas pode estar em falta ou trocada." }];
  } catch { hits = []; }
  cache.criteria = { mtime, hits };
  return hits;
}

const matches = (needle: string | undefined, ...hay: string[]) => !needle || hay.some((h) => h && h.toLowerCase() === needle.toLowerCase());

export function newRunId(now = new Date()): string {
  // segundos para a ordem; milissegundos e 3 caracteres ao acaso para duas auditorias no mesmo segundo
  const t = now.toISOString().replace(/[-:]/g, "");
  return `${t.slice(0, 8)}-${t.slice(9, 15)}-${t.slice(16, 19)}${Math.random().toString(36).slice(2, 5)}`;
}

export async function runAudit(o: AuditOptions = {}): Promise<RunSummary> {
  const dir = o.dir || qualityDir();
  const scope = o.scope || {};
  const full = !scope.disciplina && !scope.prova && !scope.pergunta && !scope.alteradas && !scope.comErros;
  const startedAt = o.now || new Date().toISOString();
  const runId = newRunId(new Date(startedAt));
  const runDir = path.join(dir, "runs", runId);
  fs.mkdirSync(runDir, { recursive: true });
  const t0 = Date.now();
  const cpu0 = process.cpuUsage();
  let peak = process.memoryUsage().rss;
  const sample = () => { peak = Math.max(peak, process.memoryUsage().rss); };
  const progress = (extra: Record<string, unknown>) => writeJsonAtomic(path.join(runDir, "progress.json"), { runId, scope, startedAt, pid: process.pid, ...extra });
  progress({ status: "a_carregar", done: 0, total: 0 });

  const data = o.data || await loadSiteData({ corrections: false });
  const { papers, taxonomy } = data;
  const loadMs = Date.now() - t0;
  sample();
  const idn = loadIdentity(o.identityDir);
  const topicGrade = new Map<string, string>();
  for (const themes of taxonomy.values()) for (const th of themes) for (const t of th.topics) topicGrade.set(t.id, String(th.grade || ""));
  const ctx: RuleContext = { topicGrade, taxonomies: new Set(taxonomy.keys()), fileInfo: fileInfoReader() };
  // as regras curriculares dependem da taxonomia: muda a taxonomia, muda a chave da cache
  const taxonomySig = sha1(JSON.stringify([...topicGrade].sort()), 12);

  // registos por prova (job), pela mesma ordem que o catálogo do treino usa para dar identificadores
  const byJob = new Map<string, QRecord[]>();
  for (const p of papers) for (const e of p.versions) {
    const jobId = e.jobId || e.key;
    for (const q of e.questions) {
      const itemId = idn.itemOf(p, e, q);
      let evalNow = "excluded", exclNow: string[] = [];
      try {
        const r = renderItem(q, e, "/exercicios/", null);
        evalNow = r.eval;
        exclNow = r.excl;
      } catch { /* uma pergunta que o treino não consegue desenhar fica como excluída */ }
      const rec: QRecord = { loc: locOf(jobId, e, q), jobId, qid: q.id, itemId, v: e.version || "1", rev: itemRev(q), q, exam: e, paper: p, evalNow, exclNow };
      (byJob.get(jobId) || byJob.set(jobId, []).get(jobId)!).push(rec);
    }
  }
  sample();

  const latest = readJson<{ runId?: string }>(path.join(dir, "latest.json"), {});
  const prevWithIssues = new Set<string>();
  if (scope.comErros && latest.runId) {
    for (const line of fs.readFileSync(path.join(dir, "runs", latest.runId, "questions.ndjson"), "utf-8").split("\n")) {
      if (!line.trim()) continue;
      const q = JSON.parse(line) as QuestionSummary;
      if (q.state !== "NO_ISSUES_DETECTED" && q.state !== "VALIDATED") prevWithIssues.add(q.loc);
    }
  }

  const jobs = [...byJob.keys()].filter((jobId) => {
    const r0 = byJob.get(jobId)![0];
    const s = r0.paper.subject;
    return matches(scope.disciplina, s.slug, s.code, s.name, `${r0.paper.grade}-${s.slug}`) && matches(scope.prova, jobId, r0.exam.key);
  });
  const reviews = readReviews(dir);
  const findingsOut: Finding[] = [];
  const summaries: (QuestionSummary & { usable: boolean })[] = [];
  const recoveryCount = { correta: 0, falso_positivo: 0, recuperavel: 0, revisao_humana: 0, nova_extracao: 0, informacao_insuficiente: 0, candidates: 0 };
  const proposals: NewProposal[] = [];
  const cacheStats = { rulesComputed: 0, rulesReused: 0, questionsChanged: 0, questionsUnchanged: 0 };
  const auditedAt = startedAt;
  let falsePositives = 0;
  let done = 0;
  const examIssues = new Set<string>();
  const recoveryByLoc = new Map<string, RecoveryVerdict>();
  const tAudit = Date.now();

  for (const jobId of jobs) {
    if (o.stopAfterExams !== undefined && done >= o.stopAfterExams) break;
    const cacheFile = path.join(dir, "cache", `${jobId}.json`);
    const cache = readJson<ExamCache>(cacheFile, { auditor: AUDITOR_VERSION, q: {} });
    if (cache.auditor !== AUDITOR_VERSION) { cache.q = {}; cache.auditor = AUDITOR_VERSION; delete cache.criteria; }
    const recs = byJob.get(jobId)!;
    const nextCache: ExamCache = { auditor: AUDITOR_VERSION, q: {} , criteria: cache.criteria };
    const examFindings: Finding[] = [];
    for (const r of recs) {
      const h = sha1(JSON.stringify([contentOf(r.q), imageSignature(r, ctx), r.evalNow, r.exclNow, r.paper.subject.taxonomy || "", taxonomySig]), 16);
      const prev = cache.q[r.loc];
      const changed = !prev || prev.h !== h;
      if (changed) cacheStats.questionsChanged++; else cacheStats.questionsUnchanged++;
      const entry: CacheEntry = { h, r: {} };
      for (const rule of RULES) {
        const c = !changed ? prev!.r[rule.id] : undefined;
        if (c && c[0] === rule.version) { entry.r[rule.id] = c; cacheStats.rulesReused++; continue; }
        let hits: Hit[] = [];
        try { hits = rule.check(r, ctx); } catch (err) { hits = [{ evidence: `a regra falhou: ${err instanceof Error ? err.message : String(err)}`, severity: "INFO" }]; }
        entry.r[rule.id] = [rule.version, hits];
        cacheStats.rulesComputed++;
      }
      nextCache.q[r.loc] = entry;
      const inScope = matches(scope.pergunta, r.itemId) && (!scope.alteradas || changed) && (!scope.comErros || prevWithIssues.has(r.loc));
      if (!inScope) continue;

      // recuperação (para o estado e para as propostas)
      let recovery: RecoveryVerdict | "" = "";
      if (r.evalNow === "self" && r.q.options.filter((x) => x.letter).length >= 2) {
        const rec = provenRecovery(r, analyzeRecovery(r.q, r.evalNow));
        recovery = rec.verdict;
        recoveryCount[rec.verdict]++;
        recoveryCount.candidates++;
        recoveryByLoc.set(r.loc, rec.verdict);
        if (rec.verdict === "recuperavel" && rec.correction) {
          proposals.push({ loc: r.loc, itemId: r.itemId, v: r.v, baseHash: contentHash(r.q), payload: rec.correction, verdict: rec.verdict, form: rec.form, reason: rec.reason, evidence: rec.evidence });
        }
      }

      const qFindings: Finding[] = [];
      for (const rule of RULES) {
        for (const [i, hHit] of entry.r[rule.id][1].entries()) {
          const fp = currentReview(reviews, r.itemId, r.v, r.rev, rule.id);
          if (fp?.status === "falso_positivo") { falsePositives++; continue; }
          qFindings.push({
            id: sha1(`${r.loc}|${rule.id}|${i}`, 12), loc: r.loc, itemId: r.itemId, v: r.v, rev: r.rev, jobId,
            subject: r.paper.subject.name, subjectSlug: `${r.paper.grade}-${r.paper.subject.slug}`, code: r.paper.code, grade: r.paper.grade,
            year: r.paper.year, phase: r.paper.phase, examKind: r.paper.kind, label: r.q.label || r.q.number, qtype: r.q.type,
            rule: rule.id, ruleVersion: rule.version, category: rule.category, severity: hHit.severity || rule.severity, kind: rule.kind,
            title: rule.title, evidence: hHit.evidence, explanation: hHit.explanation || "", proposal: hHit.proposal || "",
            needsHuman: rule.needsHuman, auditedAt, auditorVersion: AUDITOR_VERSION,
          });
        }
      }
      examFindings.push(...qFindings);
      const counting = qFindings.filter((f) => f.category !== "curricular" && f.category !== "duplicados" && f.severity !== "INFO");
      const validated = currentReview(reviews, r.itemId, r.v, r.rev)?.status === "validada";
      let state: QualityState;
      if (validated) state = "VALIDATED";
      else if (counting.some((f) => f.severity === "CRITICAL")) state = "BLOCKED";
      else if (recovery === "recuperavel") state = "RECOVERABLE";
      else if (counting.some((f) => f.severity === "HIGH")) state = counting.every((f) => f.rule === "criterios.em_falta" || f.severity !== "HIGH") ? "INSUFFICIENT_DATA" : "NEEDS_REVIEW";
      else if (counting.length) state = "SUSPECT";
      else state = "NO_ISSUES_DETECTED";
      if (counting.length) examIssues.add(jobId);
      summaries.push({
        loc: r.loc, itemId: r.itemId, v: r.v, rev: r.rev, jobId, subject: r.paper.subject.name, subjectSlug: `${r.paper.grade}-${r.paper.subject.slug}`,
        code: r.paper.code, grade: r.paper.grade, year: r.paper.year, phase: r.paper.phase, examKind: r.paper.kind, label: r.q.label || r.q.number,
        qtype: r.q.type, evalNow: r.evalNow, state, worst: worstOf(counting.map((f) => f.severity)), rules: [...new Set(qFindings.map((f) => f.rule))],
        recovery, family: "", usable: !r.exclNow.length && r.evalNow !== "excluded",
      });
    }
    // ocorrência ao nível da prova: itens do critério sem pergunta
    if (full || scope.prova || scope.disciplina) {
      const r0 = recs[0];
      for (const [i, hHit] of examCriteriaHits(jobId, nextCache).entries()) {
        examFindings.push({
          id: sha1(`${jobId}|${EXAM_RULE.id}|${i}`, 12), loc: `${jobId}#prova`, itemId: "", v: r0.v, rev: "", jobId, subject: r0.paper.subject.name,
          subjectSlug: `${r0.paper.grade}-${r0.paper.subject.slug}`, code: r0.paper.code, grade: r0.paper.grade, year: r0.paper.year, phase: r0.paper.phase,
          examKind: r0.paper.kind, label: "(prova)", qtype: "", rule: EXAM_RULE.id, ruleVersion: EXAM_RULE.version, category: EXAM_RULE.category,
          severity: EXAM_RULE.severity, kind: EXAM_RULE.kind, title: EXAM_RULE.title, evidence: hHit.evidence, explanation: hHit.explanation || "", proposal: "",
          needsHuman: true, auditedAt, auditorVersion: AUDITOR_VERSION,
        });
      }
    }
    findingsOut.push(...examFindings);
    writeJsonAtomic(cacheFile, nextCache, false);
    done++;
    sample();
    if (done % 50 === 0 || done === jobs.length) progress({ status: "em_curso", done, total: jobs.length });
    o.onProgress?.({ done, total: jobs.length, exam: jobId });
  }
  const interrupted = o.stopAfterExams !== undefined && done < jobs.length;

  // duplicados (sobre todas as perguntas carregadas, para não perder pares fora do âmbito)
  const dupInput = [...byJob.values()].flat().map((r) => ({
    loc: r.loc, statement: r.q.statement, options: r.q.options.map((x) => x.text), paperKey: `${r.paper.code}|${r.paper.year}|${r.paper.phase}`,
    year: r.paper.year, phase: r.paper.phase, v: r.v, subject: `${r.paper.grade}-${r.paper.subject.slug}`,
  }));
  const dup = findDuplicates(dupInput);
  sample();
  const famOf = new Map<string, DupFamily>();
  for (const f of dup.families) for (const m of f.members) famOf.set(m, f);
  const summaryByLoc = new Map(summaries.map((s) => [s.loc, s]));
  for (const s of summaries) {
    const f = famOf.get(s.loc);
    if (!f) continue;
    s.family = f.id;
    const sev: Severity = f.scope === "versoes_da_mesma_prova" ? "INFO" : f.relation === "identica" ? "LOW" : "INFO";
    const others = f.members.filter((m) => m !== s.loc);
    findingsOut.push({
      id: sha1(`${s.loc}|duplicados|${f.id}`, 12), loc: s.loc, itemId: s.itemId, v: s.v, rev: s.rev, jobId: s.jobId, subject: s.subject, subjectSlug: s.subjectSlug,
      code: s.code, grade: s.grade, year: s.year, phase: s.phase, examKind: s.examKind, label: s.label, qtype: s.qtype,
      rule: `duplicados.${f.relation}`, ruleVersion: "1", category: "duplicados", severity: sev, kind: f.relation === "quase_igual" ? "suspeita" : "confirmado",
      title: f.relation === "identica" ? "Pergunta igual a outra" : f.relation === "opcoes_reordenadas" ? "Mesma pergunta com opções reordenadas" : "Pergunta quase igual a outra",
      evidence: `família ${f.id} (${f.members.length} perguntas, ${f.scope.replace(/_/g, " ")}, semelhança ${f.similarity}); outras: ${others.slice(0, 3).map((m) => { const o2 = summaryByLoc.get(m); return o2 ? `${o2.subject} ${o2.year} ${o2.label}` : m; }).join("; ")}`,
      explanation: "Não é um erro: serve para não repetir a mesma pergunta no mesmo treino. Nada é apagado e cada pergunta mantém o seu identificador.",
      proposal: "", needsHuman: false, auditedAt, auditorVersion: AUDITOR_VERSION,
    });
    if (!s.rules.includes(`duplicados.${f.relation}`)) s.rules.push(`duplicados.${f.relation}`);
  }

  // propostas de correção (nunca aprovadas aqui)
  let proposalStats: RunSummary["proposals"] = null;
  if (!o.noProposals && (proposals.length || (full && !interrupted))) {
    proposalStats = withLock(dir, "corrections", () => {
      const cf = readCorrections(dir);
      const st = mergeProposals(cf, proposals, startedAt, { retireMissing: full && !interrupted });
      saveCorrections(cf, dir);
      return st;
    });
  }

  // política (simulação)
  const policy = readPolicy(dir);
  const findingsByLoc = new Map<string, Finding[]>();
  for (const f of findingsOut) if (f.category !== "duplicados" && f.category !== "curricular") (findingsByLoc.get(f.loc) || findingsByLoc.set(f.loc, []).get(f.loc)!).push(f);
  const sim = simulate(summaries.map((q) => ({ q, findings: findingsByLoc.get(q.loc) || [] })), policy);
  if (full && !interrupted) {
    // só as decisões que não são «disponível», com a revisão auditada (uma pergunta que mude depois deixa de contar)
    const decisions: Record<string, { d: string; rev: string }> = {};
    for (const s of summaries) { const d = sim.decisions.get(`${s.itemId}@${s.v}`); if (d && d !== "disponivel" && d !== "autoavaliacao") decisions[`${s.itemId}@${s.v}`] = { d, rev: s.rev }; }
    writeJsonAtomic(path.join(dir, "decisoes.json"), { runId, modo: policy.modo, decisions }, false);
  }

  // contagens
  const byState = Object.fromEntries(STATES.map((s) => [s, 0])) as Record<QualityState, number>;
  const byWorst = Object.fromEntries([...SEVERITIES, "nenhuma"].map((s) => [s, 0])) as Record<Severity | "nenhuma", number>;
  const byRule: RunSummary["byRule"] = {};
  const byCategory: RunSummary["byCategory"] = Object.fromEntries(CATEGORIES.map((c) => [c, { occurrences: 0, questions: 0 }]));
  const bySubject: RunSummary["bySubject"] = {};
  const byGrade: RunSummary["byGrade"] = {};
  const byYear: RunSummary["byYear"] = {};
  const qPerRule = new Map<string, Set<string>>(), qPerCat = new Map<string, Set<string>>();
  for (const f of findingsOut) {
    const meta = RULES.find((x) => x.id === f.rule);
    const br = byRule[f.rule] ||= { title: f.title, category: f.category, severity: meta?.severity || f.severity, kind: f.kind, occurrences: 0, questions: 0 };
    br.occurrences++;
    (qPerRule.get(f.rule) || qPerRule.set(f.rule, new Set()).get(f.rule)!).add(f.loc);
    byCategory[f.category] ||= { occurrences: 0, questions: 0 };
    byCategory[f.category].occurrences++;
    (qPerCat.get(f.category) || qPerCat.set(f.category, new Set()).get(f.category)!).add(f.loc);
  }
  for (const [k, s] of qPerRule) byRule[k].questions = s.size;
  for (const [k, s] of qPerCat) byCategory[k].questions = s.size;
  let confirmedQuestions = 0, suspectOnlyQuestions = 0;
  for (const s of summaries) {
    byState[s.state]++;
    byWorst[s.worst || "nenhuma"]++;
    const issue = s.state !== "NO_ISSUES_DETECTED" && s.state !== "VALIDATED";
    const fs2 = (findingsByLoc.get(s.loc) || []).filter((f) => f.severity !== "INFO");
    if (fs2.some((f) => f.kind === "confirmado")) confirmedQuestions++;
    else if (fs2.length) suspectOnlyQuestions++;
    const bs = bySubject[s.subject] ||= { questions: 0, withIssues: 0, blocked: 0, recoverable: 0, needsReview: 0, suspect: 0 };
    bs.questions++;
    if (issue) bs.withIssues++;
    if (s.state === "BLOCKED") bs.blocked++;
    if (s.state === "RECOVERABLE") bs.recoverable++;
    if (s.state === "NEEDS_REVIEW") bs.needsReview++;
    if (s.state === "SUSPECT") bs.suspect++;
    const bg = byGrade[s.grade] ||= { questions: 0, withIssues: 0 };
    bg.questions++; if (issue) bg.withIssues++;
    const by = byYear[s.year] ||= { questions: 0, withIssues: 0 };
    by.questions++; if (issue) by.withIssues++;
  }
  const dupQuestions = dup.families.reduce((n, f) => n + f.members.length, 0);
  const byRelation: Record<string, number> = {}, byScope: Record<string, number> = {};
  for (const f of dup.families) { byRelation[f.relation] = (byRelation[f.relation] || 0) + 1; byScope[f.scope] = (byScope[f.scope] || 0) + 1; }

  // ficheiros da execução
  const fd = fs.openSync(path.join(runDir, "findings.ndjson"), "w");
  for (const f of findingsOut) fs.writeSync(fd, JSON.stringify(f) + "\n");
  fs.closeSync(fd);
  const fq = fs.openSync(path.join(runDir, "questions.ndjson"), "w");
  // só as perguntas com alguma ocorrência (as restantes contam no resumo): poupa ~90% do espaço
  for (const s of summaries) if (s.state !== "NO_ISSUES_DETECTED" || s.rules.length) fs.writeSync(fq, JSON.stringify(s) + "\n");
  fs.closeSync(fq);
  writeJsonAtomic(path.join(runDir, "families.json"), dup.families, false);

  sample();
  const cpu = process.cpuUsage(cpu0);
  const finishedAt = new Date().toISOString();
  const summary: RunSummary = {
    runId, auditorVersion: AUDITOR_VERSION, scope, full, status: interrupted ? "interrompida" : "concluida", startedAt, finishedAt,
    exams: done, examsWithIssues: examIssues.size, questions: summaries.length, byState, byWorst, occurrences: findingsOut.length, byRule, byCategory,
    bySubject, byGrade, byYear, confirmedQuestions, suspectOnlyQuestions, falsePositivesExcluded: falsePositives,
    recovery: recoveryCount, duplicates: { families: dup.families.length, questions: dupQuestions, byRelation, byScope, candidatesCompared: dup.compared },
    proposals: proposalStats, policy: sim.impact, cache: cacheStats,
    perf: { loadMs, auditMs: Date.now() - tAudit, totalMs: Date.now() - t0, cpuUserMs: Math.round(cpu.user / 1000), cpuSystemMs: Math.round(cpu.system / 1000), peakRssMb: Math.round(peak / 1048576), diskBytes: 0 },
  };
  summary.perf.diskBytes = dirSize(dir);
  writeJsonAtomic(path.join(runDir, "summary.json"), summary);
  progress({ status: summary.status, done, total: jobs.length, finishedAt });
  if (full && !interrupted) {
    writeJsonAtomic(path.join(dir, "latest.json"), { runId, finishedAt });
    const hist = readJson<{ runs: unknown[] }>(path.join(dir, "history.json"), { runs: [] });
    hist.runs.push({ runId, finishedAt, questions: summary.questions, byState, occurrences: summary.occurrences, confirmedQuestions, suspectOnlyQuestions, recoverable: recoveryCount.recuperavel, duplicates: dup.families.length });
    writeJsonAtomic(path.join(dir, "history.json"), hist);
  }
  return summary;
}

/** Apaga execuções antigas (só pastas runs/<id> geradas por este motor), mantendo a mais recente completa e as últimas `keep`. Só corre a pedido. */
export function pruneRuns(keep: number, dir = qualityDir()): string[] {
  if (!Number.isInteger(keep) || keep < 1) throw new Error("--apagar-antigas precisa de um número inteiro de execuções a manter (1 ou mais).");
  const runs = path.join(dir, "runs");
  if (!fs.existsSync(runs)) return [];
  const latest = readJson<{ runId?: string }>(path.join(dir, "latest.json"), {}).runId;
  const ids = fs.readdirSync(runs).filter((d) => /^\d{8}-\d{6}(?:-[0-9a-z]{3,6})?$/.test(d)).sort().reverse();
  const gone = ids.slice(Math.max(0, keep)).filter((id) => id !== latest);
  for (const id of gone) fs.rmSync(path.join(runs, id), { recursive: true, force: true });
  return gone;
}
