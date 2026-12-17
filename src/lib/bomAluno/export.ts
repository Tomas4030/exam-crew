import fs from "fs";
import path from "path";
import type { Paper, TaxTheme } from "../siteExport/model";
import type { SiteFile } from "../siteExport/pages";
import { buildCatalog, type CatalogReport, type ProgramEntry } from "./catalog";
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
  opt: { base: string; programs?: Record<string, ProgramEntry>; subjects?: string[]; src?: string }): { files: SiteFile[]; report: CatalogReport } {
  const src = opt.src || SRC;
  const { files, report } = buildCatalog(papers, taxonomy, idn, { base: opt.base, programs: opt.programs, subjects: opt.subjects });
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

/** The approved yearly programs as the catalog carries them (program.ts keeps the full records). */
export async function catalogPrograms(dir: string): Promise<Record<string, ProgramEntry>> {
  const { approvedPrograms } = await import("./program");
  const out: Record<string, ProgramEntry> = {};
  for (const [code, r] of Object.entries(await approvedPrograms(dir))) {
    if (r.status === "treino_validado" || r.status === "simulacao_validada") out[code] = { year: String(r.year), status: r.status, eligibleTopics: r.eligibleTopics || [] };
  }
  return out;
}
