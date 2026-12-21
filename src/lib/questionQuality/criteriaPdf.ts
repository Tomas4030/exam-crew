import fs from "fs";
import path from "path";

/**
 * Escolha do PDF dos critérios de uma prova (Fase K.2). Em 93 provas coexistem `<job>_criterios.pdf` (carregado ou
 * descarregado do IAVE) e `<job>_eduqa.pdf` (EduQA), e em 47 deles os ficheiros são diferentes. O metadado
 * `sourcePdf` de `data/output/<job>.criteria.json` não diz qual foi usado (é quase sempre null), por isso a regra é:
 *
 *  1. Se existe `<job>.criteria.json`: o PDF usado na extração é o último a ser escrito ANTES de a extração terminar
 *     (data de modificação do PDF <= data do .criteria.json, com 2 s de folga). Se nenhum cumpre, o mais próximo.
 *  2. Sem `.criteria.json`: ordem de preferência fixa `_criterios` > `_eduqa` > qualquer outro `<job>_*.pdf` (por nome).
 *
 * É determinística: nunca depende da ordem de `readdirSync`.
 */
export const CRITERIA_PREFERENCE = ["criterios", "eduqa"] as const;
const SLACK_MS = 2000;

export interface CriteriaPdfFile { name: string; mtimeMs: number }

const rank = (job: string, name: string) => {
  const kind = name.slice(job.length + 1).replace(/\.pdf$/i, "");
  const i = (CRITERIA_PREFERENCE as readonly string[]).indexOf(kind);
  return i < 0 ? CRITERIA_PREFERENCE.length : i;
};

/** Escolha pura: `files` são os `<job>_*.pdf` da prova; `extractedAtMs` é a data do <job>.criteria.json, se existir. */
export function pickCriteriaPdf(job: string, files: CriteriaPdfFile[], extractedAtMs?: number | null): string | null {
  const cand = files.filter((f) => f.name.startsWith(`${job}_`) && f.name.toLowerCase().endsWith(".pdf"));
  if (!cand.length) return null;
  const byPref = (a: CriteriaPdfFile, b: CriteriaPdfFile) => rank(job, a.name) - rank(job, b.name) || a.name.localeCompare(b.name);
  if (cand.length === 1) return cand[0].name;
  if (typeof extractedAtMs === "number" && Number.isFinite(extractedAtMs)) {
    const before = cand.filter((f) => f.mtimeMs <= extractedAtMs + SLACK_MS);
    if (before.length) return [...before].sort((a, b) => b.mtimeMs - a.mtimeMs || byPref(a, b))[0].name;
    return [...cand].sort((a, b) => a.mtimeMs - b.mtimeMs || byPref(a, b))[0].name;
  }
  return [...cand].sort(byPref)[0].name;
}

/** O PDF dos critérios (caminho absoluto) lido do disco, ou null. `root` = pasta do projeto. */
export function criteriaPdfPath(jobId: string, root = process.cwd()): string | null {
  if (!/^[A-Za-z0-9_-]{4,80}$/.test(jobId)) return null;
  const d = path.join(root, "data", "uploads", "criteria");
  if (!fs.existsSync(d)) return null;
  const files: CriteriaPdfFile[] = [];
  for (const name of fs.readdirSync(d)) {
    if (!name.startsWith(`${jobId}_`) || !name.toLowerCase().endsWith(".pdf")) continue;
    try { files.push({ name, mtimeMs: fs.statSync(path.join(d, name)).mtimeMs }); } catch { /* ficheiro desapareceu */ }
  }
  let extractedAt: number | null = null;
  try { extractedAt = fs.statSync(path.join(root, "data", "output", `${jobId}.criteria.json`)).mtimeMs; } catch { /* sem extração */ }
  const pick = pickCriteriaPdf(jobId, files, extractedAt);
  return pick ? path.join(d, pick) : null;
}
