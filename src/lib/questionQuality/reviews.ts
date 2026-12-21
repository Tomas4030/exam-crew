import path from "path";
import { qualityDir, readJson, writeJsonAtomic, withLock } from "./store";

/**
 * Decisões humanas sobre o que o auditor encontrou (Fase K4/K5). Uma decisão vale para a revisão do conteúdo em que foi
 * tomada (rev): se a pergunta mudar, a decisão fica marcada como desatualizada e a ocorrência volta a contar.
 *
 * Chave: «itemId@v|regra» para uma ocorrência; «itemId@v|*» para a pergunta toda (validada, adiada…).
 */

export type ReviewStatus = "falso_positivo" | "confirmado" | "adiada" | "resolvida" | "validada" | "pendente";
export const REVIEW_LABEL: Record<ReviewStatus, string> = {
  falso_positivo: "Falso positivo",
  confirmado: "Erro confirmado",
  adiada: "Revisão adiada",
  resolvida: "Resolvido após verificação",
  validada: "Pergunta validada",
  pendente: "Pendente",
};

export interface ReviewEntry {
  status: ReviewStatus;
  rev: string;
  by: string;
  at: string;
  note?: string;
  history: { status: ReviewStatus; rev: string; by: string; at: string; note?: string }[];
}

export interface ReviewsFile { v: 1; reviews: Record<string, ReviewEntry> }
export interface ReprocessFile { v: 1; requests: { itemId: string; v: string; jobId: string; reason: string; by: string; at: string; status: "pedido" | "cancelado" }[] }

export const reviewsFile = (dir = qualityDir()) => path.join(dir, "reviews.json");
export const reprocessFile = (dir = qualityDir()) => path.join(dir, "reprocessamento.json");

export function readReviews(dir = qualityDir()): ReviewsFile {
  const f = readJson<ReviewsFile>(reviewsFile(dir), { v: 1, reviews: {} });
  return f && f.reviews ? f : { v: 1, reviews: {} };
}

export const reviewKey = (itemId: string, v: string, rule = "*") => `${itemId}@${v}|${rule}`;

/** A decisão em vigor para uma ocorrência ou pergunta, só se foi tomada sobre o conteúdo atual. */
export function currentReview(file: ReviewsFile, itemId: string, v: string, rev: string, rule = "*"): ReviewEntry | null {
  const r = file.reviews[reviewKey(itemId, v, rule)];
  return r && r.rev === rev && r.status !== "pendente" ? r : null;
}

export function setReview(file: ReviewsFile, a: { itemId: string; v: string; rev: string; rule?: string; status: ReviewStatus; by: string; note?: string }, now = new Date().toISOString()): ReviewEntry {
  const by = String(a.by || "").trim();
  if (!by) throw new Error("Indica quem decide (responsável).");
  if (!a.itemId || !a.rev) throw new Error("Falta a pergunta.");
  if (a.status === "validada" && a.rule && a.rule !== "*") throw new Error("Só uma pergunta inteira pode ser validada.");
  const key = reviewKey(a.itemId, a.v || "1", a.rule || "*");
  const prev = file.reviews[key];
  const entry: ReviewEntry = { status: a.status, rev: a.rev, by, at: now, note: a.note, history: prev ? [...prev.history] : [] };
  entry.history.push({ status: a.status, rev: a.rev, by, at: now, note: a.note });
  file.reviews[key] = entry;
  return entry;
}

export function saveReviews(file: ReviewsFile, dir = qualityDir()) {
  writeJsonAtomic(reviewsFile(dir), file);
}

export function readReprocess(dir = qualityDir()): ReprocessFile {
  const f = readJson<ReprocessFile>(reprocessFile(dir), { v: 1, requests: [] });
  return f && Array.isArray(f.requests) ? f : { v: 1, requests: [] };
}

/** Prepara um pedido de nova extração (fica registado; o ExamCrew não o executa sozinho). */
export function addReprocess(dir: string, r: { itemId: string; v: string; jobId: string; reason: string; by: string }, now = new Date().toISOString()) {
  if (!String(r.by || "").trim()) throw new Error("Indica quem pede (responsável).");
  return withLock(dir, "reprocessamento", () => {
  const f = readReprocess(dir);
  if (!f.requests.some((x) => x.itemId === r.itemId && x.v === r.v && x.status === "pedido")) f.requests.push({ ...r, at: now, status: "pedido" });
  writeJsonAtomic(reprocessFile(dir), f);
  return f;
  });
}
