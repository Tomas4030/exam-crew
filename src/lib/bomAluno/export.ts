import fs from "fs";
import path from "path";
import type { Paper, TaxTheme } from "../siteExport/model";
import type { SiteFile } from "../siteExport/pages";
import { buildCatalog, type CatalogReport, type ProgramsInput } from "./catalog";
import type { NumRuleEntry } from "./numeric";
import type { Identity } from "./identity";

/**
 * What the Bom Aluno adds to the exported site, only when it is switched on (SiteOptions/export flag bomAluno):
 * the catalog (catalog.ts) and the PHP side from src/site-export/bomaluno/:
 *   lib/**            → <base>_app/bomaluno/lib/**   (closed to the web: _app/bomaluno/.htaccess)
 *   public/**         → <base>**                      (treino/api.php, treino/index.php, conta/…)
 *   config.exemplo.php → <base>_app/bomaluno/config.exemplo.php
 * Tests, fixtures and anything else in that folder are not shipped. The data folder (<base>_dados/) is never part of
 * an export: the PHP creates it on the server, and an export neither lists nor deletes it.
 */
const SRC = path.join(process.cwd(), "src", "site-export", "bomaluno");

function walk(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name);
    return d.isDirectory() ? walk(p) : [p];
  });
}

export function bomAlunoFiles(papers: Paper[], taxonomy: Map<string, TaxTheme[]>, idn: Identity,
  opt: { base: string; programs?: ProgramsInput; numericRules?: Record<string, NumRuleEntry>; subjects?: string[]; src?: string; qualityExclusions?: Map<string, { d: string; rev: string }> | null }): { files: SiteFile[]; report: CatalogReport } {
  const src = opt.src || SRC;
  const { files, report } = buildCatalog(papers, taxonomy, idn, { base: opt.base, programs: opt.programs, numericRules: opt.numericRules, subjects: opt.subjects, qualityExclusions: opt.qualityExclusions });
  const rel = (f: string, from: string) => path.relative(from, f).split(path.sep).join("/");
  for (const f of walk(path.join(src, "lib"))) files.push({ name: `_app/bomaluno/lib/${rel(f, path.join(src, "lib"))}`, content: fs.readFileSync(f, "utf-8") });
  for (const f of walk(path.join(src, "public"))) {
    const name = rel(f, path.join(src, "public"));
    files.push(/\.(php|js|css|json|html|txt|svg)$/.test(name) ? { name, content: fs.readFileSync(f, "utf-8") } : { name, file: f });
  }
  const example = path.join(src, "config.exemplo.php");
  if (fs.existsSync(example)) files.push({ name: "_app/bomaluno/config.exemplo.php", content: fs.readFileSync(example, "utf-8") });
  for (const f of files) {
    if (f.name.startsWith("_dados/") || f.name.includes("/_dados/")) throw new Error(`a exportação nunca leva _dados/: ${f.name}`);
  }
  return { files, report };
}

/**
 * The approved yearly programs as the catalog carries them (C9): programs.<code>.years.<year>, every year with an
 * approved version (the current record, or its last approved snapshot with fromSnapshot). program.ts keeps the full records.
 */
export async function catalogPrograms(dir: string): Promise<ProgramsInput> {
  const { approvedPrograms, rulesVersionOf } = await import("./program");
  const out: ProgramsInput = {};
  for (const [code, years] of Object.entries(await approvedPrograms(dir))) {
    for (const [y, r] of Object.entries(years)) {
      if (r.status !== "treino_validado" && r.status !== "simulacao_validada") continue;
      const simulation = r.simulation ?? null;
      (out[code] ||= { years: {} }).years[y] = {
        year: r.year, status: r.status, approvedAt: r.approvedAt, fromSnapshot: r.fromSnapshot,
        rulesVersion: rulesVersionOf(r), eligibleTopics: r.eligibleTopics || [], excludedTopics: (r.excludedTopics || []).map((t) => t.id),
        simulation,
      };
    }
  }
  return out;
}

/** Approved numeric rules for the catalog (empty when there is no file). */
export async function catalogNumericRules(dir: string): Promise<Record<string, NumRuleEntry>> {
  const { approvedNumRules } = await import("./numeric");
  return approvedNumRules(dir);
}
