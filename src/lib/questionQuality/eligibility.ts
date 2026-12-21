import fs from "fs";
import path from "path";
import { sha1 } from "./core";
import type { CorrectionEntry } from "./corrections";

/**
 * Fase K.3: o que pode entrar numa aprovação em massa. A lista de elegíveis (k2/elegiveis-final.json, gerada por
 * scripts/question-quality/k3-elegiveis.mjs) guarda, para cada correção validada, o id, o conteúdo base, o hash do
 * payload e o risco. O servidor recusa numa aprovação com várias perguntas tudo o que não esteja na lista exatamente
 * como foi validado: risco alto, adiada, obsoleta, rejeitada, contestada, sem validação, desatualizada ou alterada.
 * Uma pergunta escolhida sozinha continua a poder ser aprovada (é a revisão individual).
 */

export const RISK_ORDER: Record<string, number> = { "": 0, baixo: 1, medio: 2, alto: 3 };
/** O maior de vários riscos (um risco desconhecido conta como alto: nunca baixa automaticamente). */
export function maxRisk(...rs: (string | undefined | null)[]): string {
  let best = "";
  for (const r of rs) {
    const k = String(r || "");
    if (!(k in RISK_ORDER)) return "alto";
    if (RISK_ORDER[k] > RISK_ORDER[best]) best = k;
  }
  return best;
}

export const payloadHash = (c: Pick<CorrectionEntry, "payload">) => sha1(JSON.stringify(c.payload), 16);

/** Validação K.1 atual de uma pergunta (só o que interessa à aprovação). */
export interface ValidationLike { id?: string; resultado: string; revisaoIndependente?: string }

/** Impressão digital de uma correção: muda se mudar o id, o conteúdo, a versão, o estado, o risco, a data ou a validação. */
export function fingerprint(c: CorrectionEntry | undefined, v?: ValidationLike | null): string {
  if (!c) return "ausente";
  return sha1(JSON.stringify([c.loc, c.id, c.v, c.baseHash, payloadHash(c), c.status, c.risco || "", c.updatedAt, v ? [v.resultado, v.revisaoIndependente || "", v.id || ""] : null]), 16);
}

export interface EligibleEntry { id: string; loc: string; baseHash: string; payloadHash: string; risco: string; lote: string }
export const LOTES = ["A", "B", "C"] as const;
export interface EligibilityList { versao: 2; geradoEm: string; assinatura: string; elegiveis: EligibleEntry[] }

export const eligibilityFile = (dir: string) => path.join(dir, "k2", "elegiveis-final.json");
export const signEligible = (es: EligibleEntry[]) => sha1(JSON.stringify(es.map((e) => [e.id, e.loc, e.baseHash, e.payloadHash, e.risco, e.lote])), 24);

/**
 * Lê a lista; devolve null (e o motivo) quando não existe, é de uma versão antiga ou a soma de controlo não confere.
 * A «assinatura» é uma soma de controlo sem chave: apanha edições à mão ou ficheiros corrompidos, NÃO é proteção contra
 * adulteração deliberada (quem pode escrever em data/question-quality pode recalculá-la). A segurança vem de a lista
 * só ser gerada pelo script e de o servidor revalidar estado, risco, conteúdo e validação de cada correção.
 */
export function readEligibility(dir: string): { byLoc: Map<string, EligibleEntry> | null; problem: string | null } {
  const f = eligibilityFile(dir);
  if (!fs.existsSync(f)) return { byLoc: null, problem: "não há lista de elegíveis (corre scripts/question-quality/k3-elegiveis.mjs)" };
  let j: EligibilityList;
  try { j = JSON.parse(fs.readFileSync(f, "utf8")); } catch { return { byLoc: null, problem: "a lista de elegíveis não se lê" }; }
  if (j?.versao !== 2 || !Array.isArray(j.elegiveis)) return { byLoc: null, problem: "a lista de elegíveis é de uma versão antiga: gera-a de novo" };
  if (signEligible(j.elegiveis) !== j.assinatura) return { byLoc: null, problem: "a lista de elegíveis foi alterada à mão (assinatura não confere): gera-a de novo" };
  return { byLoc: new Map(j.elegiveis.map((e) => [e.loc, e])), problem: null };
}

/** Motivo por que uma correção não pode entrar numa aprovação em massa; null se pode. */
export function bulkApprovalProblem(c: CorrectionEntry | undefined, byLoc: Map<string, EligibleEntry> | null, v?: ValidationLike | null): string | null {
  if (!c) return "não tem correção";
  if (c.status !== "proposta") return `está «${c.status}»: só por decisão individual`;
  // já foi decidida antes (rejeitada ou revertida e depois reaberta): só volta a ser aprovada uma a uma
  if (c.history?.some((h) => h.action === "rejeitada" || h.action === "revertida")) return "já foi rejeitada ou revertida antes: só por decisão individual";
  if (maxRisk(c.risco) === "alto") return "risco alto: só por decisão individual";
  if (!byLoc) return "não há lista de elegíveis válida";
  const e = byLoc.get(c.loc);
  if (!e) return "fora da lista de elegíveis (sem validação suficiente, contestada ou excluída)";
  if (e.id !== c.id || e.payloadHash !== payloadHash(c)) return "a correção mudou desde a validação: gera de novo a lista de elegíveis";
  if (e.baseHash !== c.baseHash) return "a pergunta mudou desde a validação";
  if (maxRisk(e.risco) === "alto") return "risco alto na lista de elegíveis";
  // a validação K.1 atual tem de continuar boa para tudo o que dela depende (lote A e as correções K.1 editadas/combinadas)
  if (c.origin !== "k2" || e.lote === "A") {
    if (!v) return "sem validação K.1 atual";
    if (v.resultado !== "VALIDADA_TECNICAMENTE" && v.resultado !== "CORRIGIDA_EM_PROPOSTA") return `validação K.1 atual: ${v.resultado}`;
    if (v.revisaoIndependente === "contestada") return "revisão independente contestada";
  }
  return null;
}
