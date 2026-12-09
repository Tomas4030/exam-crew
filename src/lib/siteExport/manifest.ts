import fs from "fs";
import path from "path";
import type { Paper } from "./model";
import type { SiteFile } from "./pages";

/** Last export's URL list, kept locally to report added/removed public URLs on the next export. */
const LAST_FILE = path.join(process.cwd(), "data", "site-export-manifest.json");

export interface ExportManifest {
  generatedAt: string;
  counts: { papers: number; questions: number; untagged: number; withoutCriterion: number; pages: number; indexable: number; files: number };
  urls: string[];
  changes: { previous: string | null; added: string[]; removed: string[] };
  errors: string[];
  warnings: string[];
}

const META = /<meta\s+name="robots"\s+content="noindex/i;

/**
 * Checks the generated site before it ships: duplicate paths, broken internal links, a <title> and one <h1> per
 * page, canonical = own URL, sitemap only with existing indexable pages. `errors` should stop a publish;
 * `warnings` are for a look.
 */
export function auditSite(files: SiteFile[], papers: Paper[], base: string, origin: string): ExportManifest {
  const errors: string[] = [];
  const warnings: string[] = [];
  const names = new Set<string>();
  for (const f of files) {
    if (names.has(f.name)) errors.push(`caminho repetido: ${f.name}`);
    names.add(f.name);
    if (f.file && !fs.existsSync(f.file)) errors.push(`ficheiro em falta: ${f.name} (${f.file})`);
  }

  const pages = files.filter((f) => f.content !== undefined && /(^|\/)index\.php$/.test(f.name) && !f.name.startsWith("_inc/"));
  const urlOf = (name: string) => base + name.replace(/index\.php$/, "");
  const exists = (u: string) => {
    const rel = decodeURI(u.slice(base.length)).replace(/[?#].*$/, "");
    return rel === "" || rel.endsWith("/") ? names.has(`${rel}index.php`) : names.has(rel);
  };
  const site = origin.replace(/\/$/, "");
  const titles = new Map<string, string>();
  const h1s = new Map<string, string>();
  const indexable: string[] = [];
  const broken = new Map<string, Set<string>>();

  for (const p of pages) {
    const html = p.content!;
    const url = urlOf(p.name);
    const noindex = META.test(html);
    const title = html.match(/<title>([^<]*)<\/title>/)?.[1]?.trim();
    const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/g) || [];
    const canonical = html.match(/<link rel="canonical" href="([^"]*)"/)?.[1];
    if (!title) errors.push(`sem <title>: ${url}`);
    if (h1.length !== 1) errors.push(`${h1.length} <h1>: ${url}`);
    if (!noindex) {
      indexable.push(site + url);
      if (canonical !== site + url) errors.push(`canonical ${canonical} ≠ ${site + url}`);
      const t = title || "";
      if (titles.has(t)) warnings.push(`título repetido "${t}": ${titles.get(t)} e ${url}`);
      else titles.set(t, url);
      const h = h1[0]?.replace(/<[^>]+>/g, "").trim() || "";
      if (h1s.has(h)) warnings.push(`H1 repetido "${h}": ${h1s.get(h)} e ${url}`);
      else h1s.set(h, url);
    }
    for (const m of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
      const u = m[1].replace(/&amp;/g, "&");
      if (!u.startsWith(base) || u.includes("<?")) continue;
      if (!exists(u)) {
        if (!broken.has(u)) broken.set(u, new Set());
        broken.get(u)!.add(url);
      }
    }
  }
  for (const [u, from] of broken) errors.push(`link quebrado ${u} (em ${from.size} página(s), ex.: ${[...from][0]})`);

  const sitemap = files.find((f) => f.name === "sitemap.xml")?.content || "";
  const inMap = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].replace(/&amp;/g, "&"));
  const idx = new Set(indexable);
  for (const u of inMap) if (!idx.has(u)) errors.push(`sitemap com URL que não é página indexável: ${u}`);
  const mapSet = new Set(inMap);
  for (const u of indexable) if (!mapSet.has(u)) warnings.push(`página indexável fora do sitemap: ${u}`);

  let questions = 0, untagged = 0, withoutCriterion = 0;
  for (const p of papers) {
    const e = p.versions[0];
    if (!e) continue;
    for (const q of e.questions) {
      questions++;
      if (!q.topics.length) untagged++;
      if (!q.answer && !q.criterion) withoutCriterion++;
    }
  }

  const urls = pages.map((p) => urlOf(p.name)).sort();
  const prev = readLast();
  const before = new Set(prev?.urls || []);
  const now = new Set(urls);
  const removed = prev ? prev.urls.filter((u) => !now.has(u)) : [];
  const added = prev ? urls.filter((u) => !before.has(u)) : [];
  if (removed.length) warnings.push(`${removed.length} URL(s) publicados na exportação anterior deixaram de existir (ver changes.removed)`);
  // A whole grade or subject gone (e.g. a taxonomy without that subject) is small next to 1000+ pages: block it.
  for (const u of removed) {
    if (u.slice(base.length).split("/").filter(Boolean).length <= 2) errors.push(`página de ano/disciplina desapareceu: ${u}`);
  }
  if (prev && prev.urls.length && removed.length > prev.urls.length * 0.1) {
    errors.push(`${removed.length} de ${prev.urls.length} URLs desapareceram face à exportação anterior: confirma a taxonomia e os exames antes de publicar`);
  }

  return {
    generatedAt: new Date().toISOString(),
    counts: {
      papers: papers.length, questions, untagged, withoutCriterion,
      pages: pages.length, indexable: indexable.length, files: files.length,
    },
    urls,
    changes: { previous: prev?.generatedAt || null, added, removed },
    errors,
    warnings,
  };
}

function readLast(): { generatedAt: string; urls: string[] } | null {
  try {
    const j = JSON.parse(fs.readFileSync(LAST_FILE, "utf-8"));
    return Array.isArray(j.urls) ? j : null;
  } catch {
    return null;
  }
}

/** Remember this export's URLs (only for an export without errors). */
export function saveManifest(m: ExportManifest): void {
  fs.mkdirSync(path.dirname(LAST_FILE), { recursive: true });
  const tmp = `${LAST_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ generatedAt: m.generatedAt, counts: m.counts, urls: m.urls }, null, 1));
  fs.renameSync(tmp, LAST_FILE);
}
