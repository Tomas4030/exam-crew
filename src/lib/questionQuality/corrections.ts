import fs from "fs";
import path from "path";
import type { Exam, Question } from "../siteExport/model";
import { contentOf, sha1 } from "./core";
import { applyCorrection, imagePathsOf, type CorrectionPayload, type RecoveryVerdict } from "./recovery";
import { recomputePointsTotal } from "../siteExport/stats";
import { qualityDir, readJson, writeJsonAtomic } from "./store";

/**
 * Propostas de correção (Fase K2/K8). Os dados originais nunca mudam: uma correção vive aqui e só entra no modelo das
 * provas (loadSiteData) quando está aprovada e a pergunta continua exatamente como estava quando foi proposta
 * (baseHash). Cada passo fica no histórico e uma correção aprovada pode ser revertida.
 */

export type CorrectionStatus = "proposta" | "aprovada" | "rejeitada" | "revertida" | "obsoleta" | "adiada";
export type CorrectionAction = "approve" | "reject" | "edit" | "revert" | "defer" | "reopen";

export interface CorrectionEntry {
  id: string;
  loc: string;
  itemId: string;
  v: string;
  /** Conteúdo da pergunta (antes de qualquer correção) quando a proposta foi feita. */
  baseHash: string;
  payload: CorrectionPayload;
  verdict: RecoveryVerdict;
  form: string;
  reason: string;
  evidence: string[];
  status: CorrectionStatus;
  createdAt: string;
  updatedAt: string;
  history: { at: string; by: string; action: string; note?: string; payload?: CorrectionPayload; baseHash?: string }[];
  /** Quem fez a proposta: o auditor (omissão) ou a validação contra as fontes oficiais (fase K.1). O auditor só retira as suas. */
  origin?: "auditor" | "k1" | "k2";
  /** Fase K.2: onde se confirmou a correção, o risco estimado e uma nota (vêm do ficheiro de propostas da frente). */
  fonte?: string;
  risco?: string;
  nota?: string;
}

export interface CorrectionsFile { v: 1; corrections: Record<string, CorrectionEntry> }

export const correctionsFile = (dir = qualityDir()) => path.join(dir, "corrections.json");

export function readCorrections(dir = qualityDir()): CorrectionsFile {
  const f = readJson<CorrectionsFile>(correctionsFile(dir), { v: 1, corrections: {} });
  return f && f.corrections ? f : { v: 1, corrections: {} };
}

/** Assinatura do conteúdo de uma pergunta (tudo o que uma correção lê). */
export function contentHash(q: Question): string {
  return sha1(JSON.stringify(contentOf(q)), 16);
}

/** Localizador de uma pergunta numa prova: job + id da extração (+ ordem quando o id se repete). */
export function locOf(jobId: string, e: Exam, q: Question): string {
  const same = e.questions.filter((x) => x.id === q.id);
  const nth = same.indexOf(q);
  return `${jobId}#${q.id}${nth > 0 ? `#${nth + 1}` : ""}`;
}

export interface NewProposal {
  loc: string; itemId: string; v: string; baseHash: string; payload: CorrectionPayload; verdict: RecoveryVerdict;
  form: string; reason: string; evidence: string[];
}

/**
 * Junta propostas novas: uma proposta igual fica; uma proposta para uma pergunta que mudou substitui a antiga (que
 * fica no histórico); uma correção já decidida (aprovada, rejeitada…) nunca é substituída, mas se a pergunta mudou
 * passa a «obsoleta» e precisa de nova validação.
 */
export function mergeProposals(file: CorrectionsFile, proposals: NewProposal[], now = new Date().toISOString(), opts: { retireMissing?: boolean } = {}) {
  let added = 0, replaced = 0, kept = 0, obsolete = 0, retired = 0;
  const seen = new Set(proposals.map((p) => p.loc));
  if (opts.retireMissing) {
    // auditoria completa: uma proposta por decidir que o auditor deixou de fazer sai da fila (fica no histórico)
    for (const cur of Object.values(file.corrections)) {
      if (seen.has(cur.loc) || cur.origin === "k1" || cur.origin === "k2" || (cur.status !== "proposta" && cur.status !== "adiada")) continue;
      cur.history.push({ at: now, by: "auditor", action: "obsoleta", note: "o auditor deixou de propor esta correção" });
      cur.status = "obsoleta";
      cur.updatedAt = now;
      retired++;
    }
  }
  for (const p of proposals) {
    const id = `cor_${sha1(`${p.loc}|${p.baseHash}|${JSON.stringify(p.payload)}`, 12)}`;
    const cur = file.corrections[p.loc];
    if (!cur) {
      file.corrections[p.loc] = { id, ...p, status: "proposta", createdAt: now, updatedAt: now, history: [{ at: now, by: "auditor", action: "proposta" }] };
      added++;
      continue;
    }
    if (cur.id === id && cur.status !== "obsoleta") { kept++; continue; }
    // uma reparação K.1/K.2 confirmada à mão nos PDFs não é trocada pela proposta automática: fica para decisão humana
    if ((cur.origin === "k1" || cur.origin === "k2") && (cur.status === "proposta" || cur.status === "adiada")) { kept++; continue; }
    if (cur.status === "proposta" || cur.status === "adiada" || cur.status === "obsoleta") {
      cur.history.push({ at: now, by: "auditor", action: "substituida", note: cur.baseHash === p.baseHash ? "nova versão da proposta" : "a pergunta mudou", payload: cur.payload, baseHash: cur.baseHash });
      Object.assign(cur, { id, ...p, status: "proposta", updatedAt: now });
      replaced++;
    } else if (cur.status === "aprovada" && cur.baseHash !== p.baseHash) {
      cur.history.push({ at: now, by: "auditor", action: "obsoleta", note: "a pergunta mudou depois da aprovação: deixa de ser aplicada até nova validação" });
      cur.status = "obsoleta";
      cur.updatedAt = now;
      obsolete++;
    } else kept++;
  }
  return { added, replaced, kept, obsolete, retired };
}

/** Muda o estado de uma correção. Aprovar exige o nome de quem aprova. */
export function updateCorrection(file: CorrectionsFile, loc: string, a: { action: CorrectionAction; by: string; note?: string; payload?: CorrectionPayload; baseHash?: string }, now = new Date().toISOString()): CorrectionEntry {
  const c = file.corrections[loc];
  if (!c) throw new Error("Correção desconhecida.");
  const by = String(a.by || "").trim();
  if (!by) throw new Error("Indica quem decide (responsável).");
  const allowed: Record<CorrectionAction, CorrectionStatus[]> = {
    approve: ["proposta", "adiada"],
    reject: ["proposta", "adiada"],
    edit: ["proposta", "adiada", "obsoleta"],
    defer: ["proposta"],
    revert: ["aprovada", "obsoleta"],
    reopen: ["rejeitada", "revertida"],
  };
  if (!allowed[a.action]?.includes(c.status)) throw new Error(`Não é possível «${a.action}» uma correção ${c.status}.`);
  const next: Record<CorrectionAction, CorrectionStatus> = { approve: "aprovada", reject: "rejeitada", edit: "proposta", defer: "adiada", revert: "revertida", reopen: "proposta" };
  if (a.action === "edit") {
    if (!a.payload) throw new Error("Falta a correção editada.");
    c.history.push({ at: now, by, action: "editada", note: a.note, payload: c.payload });
    c.payload = a.payload;
    // a edição foi validada contra o conteúdo atual: passa a ser esse o conteúdo base (uma obsoleta volta a ser aprovável)
    if (a.baseHash) c.baseHash = a.baseHash;
  } else c.history.push({ at: now, by, action: next[a.action], note: a.note });
  c.status = next[a.action];
  c.updatedAt = now;
  return c;
}

/** Pasta das provas extraídas (data/output), onde ficam as imagens a que uma correção se refere. */
export const outputDir = () => path.resolve(process.cwd(), "data", "output");

/**
 * Confirma que os caminhos de imagem de uma correção são relativos, ficam dentro de <output>/<job>/ e existem.
 * Devolve [caminho relativo, caminho absoluto]; lança Error com «caminho de imagem inválido» quando não.
 */
export function resolveImagePaths(jobId: string, c: CorrectionPayload, output = outputDir()): [string, string][] {
  const out: [string, string][] = [];
  const base = path.resolve(output, jobId);
  for (const rel of imagePathsOf(c)) {
    const abs = path.resolve(base, rel);
    if (/[\\:]/.test(rel) || !abs.startsWith(base + path.sep)) throw new Error(`caminho de imagem inválido: ${rel}`);
    if (!fs.existsSync(abs)) throw new Error(`imagem ${rel} não existe na pasta da prova`);
    out.push([rel, abs]);
  }
  return out;
}

/**
 * Valida uma correção contra a pergunta atual (sem a aplicar): devolve o erro ou "" quando encaixa. Com `ctx.jobId`
 * verifica também que as imagens referidas existem na pasta da prova (`ctx.output`: pasta das provas, para testes).
 */
export function checkCorrection(q: Question, c: CorrectionPayload, ctx: { jobId?: string; output?: string } = {}): string {
  try {
    applyCorrection(q, c);
    if (ctx.jobId) resolveImagePaths(ctx.jobId, c, ctx.output);
    return "";
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

/**
 * Aplica às perguntas de uma prova as correções aprovadas cujo conteúdo base ainda coincide. Devolve avisos para as
 * que não puderam ser aplicadas (pergunta mudou ou correção já não encaixa): nesses casos a pergunta fica original.
 */
export function applyApprovedCorrections(jobId: string, e: Exam, file: CorrectionsFile, output = outputDir()): { applied: number; warnings: string[] } {
  const warnings: string[] = [];
  let applied = 0;
  if (!Object.keys(file.corrections).length) return { applied, warnings };
  e.questions = e.questions.map((q) => {
    const c = file.corrections[locOf(jobId, e, q)];
    if (!c || c.status !== "aprovada") return q;
    if (c.baseHash !== contentHash(q)) {
      warnings.push(`correção ${c.id} (${c.itemId}) não aplicada: a pergunta mudou desde a aprovação`);
      return q;
    }
    try {
      const linked = resolveImagePaths(jobId, c.payload, output);
      const out = applyCorrection(q, c.payload);
      for (const [rel, abs] of linked) e.assets.set(rel, abs);
      applied++;
      return { ...out, quality: { ...(out.quality || {}), correction: c.id } };
    } catch (err) {
      // uma correção que não encaixa nunca deita abaixo a exportação: a pergunta fica original e fica o aviso
      warnings.push(`correção ${c.id} (${c.itemId}) não aplicada: ${err instanceof Error ? err.message : String(err)}`);
      return q;
    }
  });
  // uma cotação corrigida muda o total da prova (e uma pergunta que ganha cotação pode fazê-lo voltar a somar 200)
  if (applied) recomputePointsTotal(e);
  return { applied, warnings };
}

export function saveCorrections(file: CorrectionsFile, dir = qualityDir()) {
  writeJsonAtomic(correctionsFile(dir), file);
}
