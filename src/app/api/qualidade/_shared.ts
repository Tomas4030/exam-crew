import { NextResponse } from "next/server";
import type { Filters, PanelAction } from "@/lib/questionQuality/panel";

export const FILTER_KEYS = ["state", "severity", "category", "rule", "subject", "year", "grade", "recovery", "kind", "review", "correction", "q", "family", "validacao", "independente", "lote", "aprovacao"] as const;

export function filtersFrom(src: URLSearchParams | Record<string, unknown>): Filters {
  const f: Filters = {};
  for (const k of FILTER_KEYS) {
    const v = src instanceof URLSearchParams ? src.get(k) : src?.[k];
    if (typeof v === "string" && v.trim()) f[k] = v.trim().slice(0, 200);
  }
  return f;
}

const REVIEW = ["falso_positivo", "confirmado", "adiada", "resolvida", "validada", "pendente"];
const CORR = ["approve", "reject", "edit", "revert", "defer", "reopen"];

/** Valida a ação vinda do painel; devolve null se for inválida. */
export function actionFrom(a: unknown): PanelAction | null {
  if (!a || typeof a !== "object") return null;
  const x = a as Record<string, unknown>;
  const note = typeof x.note === "string" ? x.note.slice(0, 2000) : undefined;
  if (x.kind === "review" && REVIEW.includes(String(x.status))) return { kind: "review", status: x.status as never, rule: typeof x.rule === "string" && x.rule ? x.rule : undefined, note };
  if (x.kind === "correction" && CORR.includes(String(x.action))) return { kind: "correction", action: x.action as never, note, payload: x.payload && typeof x.payload === "object" ? (x.payload as never) : undefined };
  if (x.kind === "reprocess" && typeof x.reason === "string" && x.reason.trim()) return { kind: "reprocess", reason: x.reason.slice(0, 2000) };
  return null;
}

export const fail = (error: unknown, status = 400) => NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status });
