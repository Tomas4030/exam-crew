/**
 * Bom Aluno · correção numérica (C12): armazenamento. As regras aprovadas vivem em
 * `<dataDir>/correcao-numerica.json` = { v:1, rules:{ "<itemId>@<v>": entrada } } (formato e propostas: numericCore.ts).
 */
import path from "node:path";
import { readJson, withLock, writeJsonAtomic } from "./program";
import type { NumAction, NumFile, NumRule, NumRuleEntry } from "./numericCore";
import { validateNumRule } from "./numericCore";

export * from "./numericCore";

export const numericFile = (dataDir: string) => path.join(dataDir, "correcao-numerica.json");
const lockKey = (dataDir: string) => `numerica:${path.resolve(dataDir)}`;

/* ------------------------------------------------------------------ storage */

export async function readNumFile(dataDir: string): Promise<NumFile> {
  const f = await readJson<NumFile>(numericFile(dataDir), { v: 1, rules: {} });
  if (!f || f.v !== 1 || typeof f.rules !== "object") throw new Error("correcao-numerica.json com formato desconhecido.");
  return f;
}

/** Só as regras aprovadas (a verificação da `rev` é feita pelo catálogo, que conhece a revisão atual). */
export async function approvedNumRules(dataDir: string): Promise<Record<string, NumRuleEntry>> {
  const f = await readNumFile(dataDir);
  return Object.fromEntries(Object.entries(f.rules).filter(([, e]) => e.status === "aprovada"));
}

/** Junta propostas novas: não mexe em entradas com a mesma revisão (inclui rejeitadas); substitui as de revisão antiga. */
export function mergeProposals(dataDir: string, proposals: { key: string; entry: NumRuleEntry }[]): Promise<{ added: number; replaced: number; kept: number }> {
  return withLock(lockKey(dataDir), async () => {
    const f = await readNumFile(dataDir);
    let added = 0, replaced = 0, kept = 0;
    for (const p of proposals) {
      const cur = f.rules[p.key];
      if (cur && cur.rev === p.entry.rev) { kept++; continue; }
      if (cur) replaced++; else added++;
      f.rules[p.key] = p.entry;
    }
    if (added || replaced) await writeJsonAtomic(numericFile(dataDir), f);
    return { added, replaced, kept };
  });
}


/** Edição humana: guardar (volta a «proposta»), aprovar (exige regra válida e quem aprova) ou rejeitar. */
export function updateNumRule(
  dataDir: string,
  key: string,
  input: { action: NumAction; by: string; rule?: NumRule },
  now: () => Date = () => new Date(),
): Promise<NumRuleEntry> {
  return withLock(lockKey(dataDir), async () => {
    const f = await readNumFile(dataDir);
    const cur = f.rules[key];
    if (!cur) throw new Error("Regra não encontrada.");
    const by = String(input.by || "").trim();
    if (!by) throw new Error("Indica quem decide.");
    const rule = input.rule ?? cur.rule;
    const next: NumRuleEntry = { ...cur, rule };
    if (input.action === "save" || input.action === "approve") {
      const errors = validateNumRule(rule);
      if (errors.length) throw new Error(errors.join(" "));
    }
    if (input.action === "approve") {
      next.status = "aprovada";
      next.approvedBy = by;
      next.approvedAt = now().toISOString();
    } else {
      next.status = input.action === "reject" ? "rejeitada" : "proposta";
      delete next.approvedBy;
      delete next.approvedAt;
    }
    f.rules[key] = next;
    await writeJsonAtomic(numericFile(dataDir), f);
    return next;
  });
}
