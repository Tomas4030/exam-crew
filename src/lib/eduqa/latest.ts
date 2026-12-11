/**
 * Recent publications on eduqa.pt (fonte B): the exams of a sitting appear there — enunciados first, critérios
 * later — weeks or months before the archive (catalog.ts) lists them.
 *
 * How eduqa.pt publishes them (checked December 2026; the WordPress REST API answers 403, so it is not used):
 *  - sitemap_index.xml → post-sitemap*.xml, one <url> per post with its <lastmod>;
 *  - one post per sitting and document kind: exames-nacionais-{ano}-{1-a-fase|2-a-fase|epoca-especial}-
 *    {enunciados|criterios-de-classificacao|audios}, and provas-finais-do-ensino-basico-{ano}-…;
 *  - each link's text names the prova: "Matemática A – Prova 635 (Versão 1)", or, for the provas finais,
 *    "Prova Final do Ensino Básico 92 | Matemática | 1.ª Fase | 2025" (paper on testes.iave.pt, criteria in PDF);
 *  - the files live under https://eduqa.pt/wp-content/uploads/AAAA/MM/.
 *
 * Every link becomes a RawDoc, the archive's own document shape, so buildUnits groups them into provas with the
 * same rules (versions, cadernos, adapted papers, digital provas) and the same identity as the archive.
 *
 * No imports, so the tests run it with plain `node --test`.
 */
import type { EduqaUnit, RawDoc } from "./catalog";
// (type-only: erased, so this module still has no runtime imports)

export const LATEST_ORIGIN = "https://eduqa.pt";
export const LATEST_SITEMAP_INDEX = `${LATEST_ORIGIN}/sitemap_index.xml`;

export interface SitemapEntry {
  loc: string;
  lastmod?: string;
}

const decode = (s: string) =>
  s.replace(/&amp;/g, "&").replace(/&#0?38;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#0?39;|&#8217;/g, "'").replace(/&#8211;|&ndash;/g, "–")
    .replace(/&#124;/g, "|").replace(/&nbsp;|&#160;/g, " ");

/** <sitemap> or <url> entries of a sitemap (index) document. */
export function parseSitemap(xml: string): SitemapEntry[] {
  const out: SitemapEntry[] = [];
  for (const m of xml.matchAll(/<(?:url|sitemap)>([\s\S]*?)<\/(?:url|sitemap)>/g)) {
    const loc = m[1].match(/<loc>\s*([^<\s]+)\s*<\/loc>/)?.[1];
    if (!loc) continue;
    const lastmod = m[1].match(/<lastmod>\s*([^<\s]+)\s*<\/lastmod>/)?.[1];
    out.push({ loc: decode(loc), lastmod });
  }
  return out;
}

/** The post sitemaps of the index (WordPress splits them: post-sitemap.xml, post-sitemap2.xml …). */
export function postSitemaps(index: SitemapEntry[]): SitemapEntry[] {
  return index.filter((e) => /\/post-sitemap\d*\.xml$/i.test(e.loc));
}

export type PostKind = "enunciados" | "criterios" | "audios" | "divulgacao" | "provas-finais";

export interface PostContext {
  kind: PostKind;
  /** Year from the slug (the provas finais posts give theirs in each link). */
  year: string;
  /** "1.ª fase" | "2.ª fase" | "Fase especial" | "" — the archive's phase labels. */
  phase: string;
}

/**
 * The posts that publish papers or criteria, with the sitting their slug names; null for anything else
 * (results, calendars, reports, oral components — whose links do not name the prova).
 */
export function examPost(url: string): PostContext | null {
  const slug = (url.match(/^https:\/\/eduqa\.pt\/([^/?#]+)\/?$/)?.[1] || "").toLowerCase();
  if (!slug || /resultado|relatorio|calendario|inquerito|orais|esclarecimento|parecer|informacao|remarcacao|dossie|guiao/.test(slug)) return null;
  const year = slug.match(/(?:^|-)((?:19|20)\d{2})(?:-|$)/)?.[1] || "";
  const phase = /epoca-especial/.test(slug) ? "Fase especial" : /(?:^|-)2-a-fase(?:-|$)/.test(slug) ? "2.ª fase" : /(?:^|-)1-a-fase(?:-|$)/.test(slug) ? "1.ª fase" : "";

  if (/^provas-finais-do-ensino-basico-/.test(slug) && /enunciados|criterios/.test(slug)) return { kind: "provas-finais", year, phase };
  if (!/^exames-nacionais-/.test(slug) || !year || !phase) return null;
  // First: the hub posts' slugs also say "criterios" ("…-divulgacao-de-enunciados-e-criterios-de-classificacao").
  if (/divulgacao/.test(slug)) return { kind: "divulgacao", year, phase };
  if (/-enunciados$/.test(slug)) return { kind: "enunciados", year, phase };
  if (/-criterios-de-classificacao$/.test(slug)) return { kind: "criterios", year, phase };
  if (/-audios$/.test(slug)) return { kind: "audios", year, phase };
  return null;
}

export interface PostLink {
  href: string;
  text: string;
}

/** Links to documents (PDF, MP3) or to the digital platform in a post's HTML, with their text. */
export function extractLinks(html: string): PostLink[] {
  const out: PostLink[] = [];
  const seen = new Set<string>();
  for (const m of html.matchAll(/<a\b[^>]*?href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = decode(m[1].trim());
    if (!/^https:\/\//i.test(href)) continue;
    if (!/\.(pdf|mp3)(?:[?#]|$)/i.test(href) && !/^https:\/\/testes\.iave\.pt\/publication\//i.test(href)) continue;
    const text = decode(m[2].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
    const key = `${href}#${text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ href, text });
  }
  return out;
}

const plain = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ª/g, "a").replace(/º/g, "o").toLowerCase();

function cycleOf(code: string): string {
  if (/^[12]\d$/.test(code) || /^4\d$/.test(code)) return "1.º ciclo";
  if (/^[56]\d$/.test(code)) return "2.º ciclo";
  return "3.º ciclo";
}

function phaseLabel(text: string): string {
  const t = plain(text);
  if (t.includes("especial")) return "Fase especial";
  if (/2\.?\s*a?\s*fase/.test(t)) return "2.ª fase";
  if (/1\.?\s*a?\s*fase/.test(t)) return "1.ª fase";
  return "";
}

/** "Comum às Versões 1 e 2" / "Prova adaptada" / "" → is it the criteria of the ordinary paper? */
function criteriaForOrdinaryPaper(qualifier: string): boolean {
  const q = plain(qualifier);
  if (!q) return true;
  if (/vers(ao|oes)\s*1|a prova e|comum a prova/.test(q)) return true;
  return !/adaptad|braille/.test(q);
}

function isCriteriaLink(link: PostLink, ctx: PostContext): boolean {
  const file = (link.href.split("/").pop() || "").toLowerCase();
  if (ctx.kind === "criterios") return true;
  return /crit[eé]rios/i.test(link.text) || /(^|[_-])cc([_.-]|$)/.test(file) || /criterios/.test(file);
}

/**
 * One link as an archive document, or null when it cannot be placed (no code in its text, or not a paper,
 * criteria or audio). The S3 key field carries the absolute eduqa.pt URL (archiveUrl passes it through).
 */
export function linkToDoc(link: PostLink, ctx: PostContext): RawDoc | null {
  const digital = /^https:\/\/testes\.iave\.pt\//i.test(link.href);
  const audio = /\.mp3(?:[?#]|$)/i.test(link.href) || ctx.kind === "audios";

  // Provas finais do ensino básico: "Prova Final do Ensino Básico 91 | Português | 1.ª Fase | 2025".
  const pf = link.text.match(/^Prova Final do Ensino B[aá]sico\s+(\d{2})\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*((?:19|20)\d{2})\s*$/i);
  if (pf) {
    const [, code, subject, phaseText, year] = pf;
    const f = phaseLabel(phaseText);
    if (!f) return null;
    const criteria = !digital && isCriteriaLink(link, { ...ctx, kind: "provas-finais" });
    return {
      n: "Básico", c: cycleOf(code), g: "Provas Finais do Ensino Básico", a: year, p: `${subject} – ${code}`, f,
      x: digital ? "Prova" : criteria ? "Critérios de Classificação" : "Prova",
      k: digital ? "" : link.href, u: digital ? link.href : undefined, t: 0,
    };
  }

  // Exames nacionais: "Matemática A – Prova 635 (Prova adaptada)", or "Espanhol (547)".
  const ex = link.text.match(/^(.+?)\s+[–-]\s+Prova\s+(\d{3})\s*(?:\(([^)]*)\))?\s*$/i)
    || link.text.match(/^(.+?)\s*\((\d{3})\)\s*(?:\(([^)]*)\))?\s*$/);
  if (!ex || !ctx.year || !ctx.phase || ctx.kind === "provas-finais") return null;
  const [, subject, code, qualifier = ""] = ex;
  const q = plain(qualifier);
  let x: string;
  if (audio) x = "Áudio";
  else if (isCriteriaLink(link, ctx)) x = criteriaForOrdinaryPaper(qualifier) ? "Critérios de Classificação" : `Critérios de Classificação – ${qualifier}`;
  else if (/braille/.test(q)) x = "Prova – Braille";
  else if (/adaptad/.test(q)) x = "Prova – adaptada";
  else if (/vers[aã]o\s*2/.test(q)) x = "Prova – Versão 2";
  else if (/vers[aã]o\s*1/.test(q)) x = "Prova – Versão 1";
  else if (/caderno\s*([12])/.test(q)) x = `Prova – Caderno ${q.match(/caderno\s*([12])/)![1]}`;
  else if (!q) x = "Prova";
  else return null;
  if (digital && !/^Prova/.test(x)) return null;
  return {
    n: "Secundário", c: "", g: "", a: ctx.year, p: `${subject} – ${code}`, f: ctx.phase, x,
    k: digital ? "" : link.href, u: digital ? link.href : undefined, t: 0,
  };
}

/**
 * The recorded eduqa.pt documents to build provas from (latestStore.readLatestUnits → buildUnits).
 *  - The enunciados and the criteria posts may word a subject differently; buildUnits groups by name, so every
 *    document of the same code and sitting takes the name of the first one.
 *  - A document no longer linked (`gone`) stays in the record and still counts, unless its prova has a current
 *    document with the same role (label): a replaced paper or criteria must not win over the new one.
 */
export function latestDocsForUnits(all: { doc: RawDoc; gone?: boolean }[]): RawDoc[] {
  const provaOf = (doc: RawDoc) => {
    const code = doc.p.match(/[–-]\s*(\d{2,3})\s*$/)?.[1] || doc.p;
    return [doc.n, doc.c, doc.g, doc.a, code, doc.f].join("|");
  };
  const live = new Set(all.filter((d) => !d.gone).map((d) => `${provaOf(d.doc)}#${d.doc.x}`));
  const nameOf = new Map<string, string>();
  return all.filter((d) => !d.gone || !live.has(`${provaOf(d.doc)}#${d.doc.x}`)).map(({ doc }) => {
    const k = provaOf(doc);
    if (!nameOf.has(k)) nameOf.set(k, doc.p);
    return { ...doc, p: nameOf.get(k)! };
  });
}

/**
 * The archive's provas plus what eduqa.pt published since: a prova the archive does not have yet is added
 * (source "latest"); one it has keeps the archive's documents and only gains what it lacks (paper, criteria).
 */
export function mergeLatest(archive: EduqaUnit[], latest: EduqaUnit[]): EduqaUnit[] {
  const byId = new Map(archive.map((u) => [u.id, { ...u, source: u.source || ("archive" as const) }]));
  for (const l of latest) {
    const cur = byId.get(l.id);
    if (!cur) {
      byId.set(l.id, { ...l, source: "latest" });
      continue;
    }
    if (!cur.criteria && l.criteria) {
      cur.criteria = l.criteria;
      if (!cur.criteriaV2 && l.criteriaV2) cur.criteriaV2 = l.criteriaV2;
    }
    if (!cur.papers.length && l.papers.length) {
      cur.papers = l.papers;
      cur.otherVersions = l.otherVersions;
      cur.digitalUrl = undefined;
      if (cur.skip === "O arquivo não tem o enunciado desta prova.") cur.skip = undefined;
    }
    if (!cur.papers.length && !cur.digitalUrl && l.digitalUrl) cur.digitalUrl = l.digitalUrl;
  }
  return [...byId.values()].sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
}

// ───────────────────────── cadence ─────────────────────────

export interface Cadence {
  /** Exam seasons as "MM-DD:MM-DD" ranges (Europe/Lisbon dates). */
  seasons: string[];
  seasonMinutes: number;
  offSeasonMinutes: number;
}

export const DEFAULT_CADENCE: Cadence = { seasons: ["06-01:09-30"], seasonMinutes: 5, offSeasonMinutes: 360 };

/** "06-01:09-30,11-01:11-30" → ranges; invalid parts are dropped. */
export function parseSeasons(spec: string | undefined): string[] {
  return String(spec || "").split(",").map((s) => s.trim()).filter((s) => /^\d{2}-\d{2}:\d{2}-\d{2}$/.test(s));
}

/** "MM-DD" of a moment in Lisbon. */
export function lisbonMonthDay(at: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Lisbon", month: "2-digit", day: "2-digit" }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || "";
  return `${get("month")}-${get("day")}`;
}

export function inSeason(at: Date, seasons: string[]): boolean {
  const md = lisbonMonthDay(at);
  return seasons.some((s) => {
    const [from, to] = s.split(":");
    return from <= to ? md >= from && md <= to : md >= from || md <= to;
  });
}

/** Minutes between two checks of eduqa.pt at this moment. */
export function intervalMinutes(at: Date, cadence: Cadence = DEFAULT_CADENCE): number {
  return inSeason(at, cadence.seasons) ? cadence.seasonMinutes : cadence.offSeasonMinutes;
}
