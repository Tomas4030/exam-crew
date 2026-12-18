/**
 * Bom Aluno · descoberta de Informação-Prova (programa anual).
 *
 * Funções puras sobre HTML/XML/texto (testadas com fixtures sintéticas) e uma função de orquestração
 * `runDiscovery` com o transporte injetável. O transporte por omissão é `safeFetch` (lista de hosts permitidos,
 * anti-SSRF); só é usado quando o responsável carrega no botão da UI, nunca automaticamente nem nos testes.
 * O ano e o código vêm do texto do documento quando este os indica; o URL é só um recurso (não dependemos do
 * mês nem do nome do ficheiro).
 */
import { createHash } from "node:crypto";
import { inflateSync } from "node:zlib";
import { assertAllowed, safeFetch } from "../eduqa/http";
import { observeSource, readProgram, type Clock, type ObserveOutcome } from "./program";

export const DEFAULT_SOURCES = ["https://eduqa.pt/", "https://eduqa.pt/sitemap_index.xml"];

export interface Candidate {
  url: string;
  title: string;
  page: string;
  entity: string;
  isRetification: boolean;
  /** Código/ano deduzidos só do URL (recurso). */
  urlCode: string | null;
  urlYear: number | null;
  context: string;
}

export interface Identified {
  code: string | null;
  /** Só quando o documento serve várias provas («Códigos das provas 501; 547; …»): todos os códigos listados. */
  codes?: string[];
  year: number | null;
  by: "texto" | "url" | "nenhum";
  conflict: boolean;
}

const decodeEntities = (s: string) =>
  s.replace(/&amp;/g, "&").replace(/&#038;/g, "&").replace(/&quot;/g, '"').replace(/&#8211;/g, "–").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
const stripTags = (s: string) => decodeEntities(s.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();

export function entityOf(url: string): string {
  const h = new URL(url).hostname.toLowerCase();
  if (h.endsWith("iave.pt")) return "IAVE";
  if (h.endsWith("eduqa.pt")) return "EduQA";
  return h;
}

const URL_RE = /IP-?EX-?([A-Za-z]*?)(\d{3})-(20\d{2})/i;
const RETIF_RE = /retifica|retific|rectifica/i;

export function codeYearFromUrl(url: string): { code: string | null; year: number | null } {
  const m = URL_RE.exec(decodeURIComponent(url));
  return m ? { code: m[2], year: Number(m[3]) } : { code: null, year: null };
}

/** Ligações a PDFs de Informação-Prova (padrão de URL, título «Informação-Prova» ou retificação) numa página HTML. */
export function extractCandidatesFromHtml(html: string, pageUrl: string): Candidate[] {
  const out: Candidate[] = [];
  const seen = new Set<string>();
  const re = /<a\b[^>]*?href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    let abs: string;
    try {
      abs = new URL(decodeEntities(m[1]), pageUrl).toString();
    } catch {
      continue;
    }
    if (!/\.pdf(?:$|[?#])/i.test(abs) || seen.has(abs)) continue;
    const title = stripTags(m[2]);
    const around = stripTags(html.slice(Math.max(0, m.index - 200), m.index + m[0].length + 200));
    const byUrl = URL_RE.test(decodeURIComponent(abs));
    const byTitle = /informa[cç][ãa]o[\s-]*prova/i.test(title);
    const retif = RETIF_RE.test(abs) || RETIF_RE.test(title);
    if (!byUrl && !byTitle && !retif) continue;
    seen.add(abs);
    const { code, year } = codeYearFromUrl(abs);
    let entity = "";
    try {
      entity = entityOf(abs);
    } catch {
      entity = "";
    }
    out.push({ url: abs, title, page: pageUrl, entity, isRetification: retif, urlCode: code, urlYear: year, context: around.slice(0, 400) });
  }
  return out;
}

/** Texto de uma cadeia literal de PDF: remove escapes simples (\\( \\) \\\\ e octais). */
function pdfLiteral(raw: string): string {
  return raw.replace(/\\([0-7]{1,3}|[\s\S])/g, (_m, c: string) => (/^[0-7]+$/.test(c) ? String.fromCharCode(parseInt(c, 8)) : c === "n" ? "\n" : c === "r" ? "\r" : c === "t" ? "\t" : c));
}

/**
 * Ligações de um PDF (anotações de hiperligação `/URI`), incluindo as guardadas em fluxos comprimidos. A Informação-Prova
 * Geral aponta assim para os documentos de cada prova, sem que a página da EduQA os liste. Só PDFs de Informação-Prova
 * (URL com «IP-EX-» ou com o padrão código/ano); os hosts não permitidos são recusados mais tarde, como no HTML.
 */
export function extractCandidatesFromPdf(buf: Buffer, pageUrl: string): Candidate[] {
  const chunks: string[] = [buf.toString("latin1")];
  const raw = chunks[0];
  const re = /stream\r?\n/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) {
    const start = m.index + m[0].length;
    const end = raw.indexOf("endstream", start);
    if (end < 0) break;
    try {
      chunks.push(inflateSync(buf.subarray(start, end)).toString("latin1"));
    } catch {
      /* não comprimido ou sem ligações */
    }
  }
  const urls = new Set<string>();
  for (const c of chunks) {
    for (const u of c.matchAll(/\/URI\s*\(((?:\\.|[^)\\])*)\)/g)) urls.add(pdfLiteral(u[1]).trim());
    for (const u of c.matchAll(/\/URI\s*<([0-9A-Fa-f\s]+)>/g)) urls.add(Buffer.from(u[1].replace(/\s+/g, ""), "hex").toString("latin1").trim());
  }
  const out: Candidate[] = [];
  for (const u of urls) {
    let abs: string;
    try {
      abs = new URL(u, pageUrl).toString();
    } catch {
      continue;
    }
    if (!/\.pdf(?:$|[?#])/i.test(abs)) continue;
    let decoded = abs;
    try {
      decoded = decodeURIComponent(abs);
    } catch {
      /* mantém */
    }
    const retif = RETIF_RE.test(abs);
    if (!URL_RE.test(decoded) && !/IP-EX-/i.test(decoded) && !retif) continue;
    const { code, year } = codeYearFromUrl(abs);
    out.push({ url: abs, title: "", page: pageUrl, entity: entityOf(abs), isRetification: retif, urlCode: code, urlYear: year, context: "" });
  }
  return out;
}

export function parseSitemapLocs(xml: string): { index: boolean; locs: string[] } {
  const locs = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => decodeEntities(m[1]));
  return { index: /<sitemapindex/i.test(xml), locs };
}

/** Candidatos vindos de um sitemap: URLs que são PDFs de IP (o título só existe no HTML). */
export function extractCandidatesFromSitemap(xml: string, pageUrl: string): Candidate[] {
  const { index, locs } = parseSitemapLocs(xml);
  if (index) return [];
  return locs
    .filter((u) => /\.pdf(?:$|[?#])/i.test(u) && (URL_RE.test(decodeURIComponent(u)) || RETIF_RE.test(u)))
    .map((u) => {
      const { code, year } = codeYearFromUrl(u);
      return { url: u, title: "", page: pageUrl, entity: entityOf(u), isRetification: RETIF_RE.test(u), urlCode: code, urlYear: year, context: "" };
    });
}

/** Código e ano de uma prova a partir do texto do documento (tem prioridade sobre o URL). */
export function identifyDocument(text: string, urlCode: string | null, urlYear: number | null): Identified {
  const head = text.slice(0, 4000);
  const codeM =
    /Prova(?:\s+Escrita)?(?:\s+de\s+[^\n\d]{2,60}?)?\s*(?:n\.?\s*[ºo°]\s*)?(\d{3})\b/i.exec(head) ||
    /C[óo]digo\s+da\s+prova\s*:?\s*(\d{3})\b/i.exec(head) ||
    /\bProva\s*(\d{3})\b/i.exec(head);
  // O ano da prova: só frases que o dizem (nunca a data de publicação «Novembro de 2026» nem anos citados, como
  // «homologado em 2011»). Sem nenhuma, vale o URL.
  const yearM =
    /\ba\s+realizar\s+em\s+(20\d{2})\b/i.exec(head) ||
    /\b20\d{2}\s*[/-]\s*(20\d{2})\b/.exec(head) || // ano letivo 2026/2027 → exame de 2027
    /Informa[cç][ãa]o[\s-]*Prova[^\n\d]{0,40}(20\d{2})\b/i.exec(head) ||
    /(?:Ano\s+Letivo|Exames?\s+Nacionais?|[ÉE]poca)[^\n\d]{0,40}(20\d{2})\b/i.exec(head) ||
    /\bProva\s*\d{3}\s*[|:–-]?\s*(20\d{2})\b/i.exec(head);
  // Documento de várias provas (ex.: línguas estrangeiras): nunca se atribui à primeira «prova de X (NNN)» mencionada.
  const listM = /C[óo]digos?\s+das\s+provas[\s|]*(?:\d{1,2}\.\s*[ºo°][\s|]*)?((?:\d{3}[\s;,/|]*)+)/i.exec(head);
  const listed = listM ? [...new Set(listM[1].match(/\d{3}/g) ?? [])] : [];
  if (listed.length >= 2) {
    const y = yearM ? Number(yearM[1]) : urlYear;
    return { code: null, codes: listed, year: y, by: "texto", conflict: !!yearM && !!urlYear && Number(yearM[1]) !== urlYear };
  }
  const tCode = codeM ? codeM[1] : null;
  const tYear = yearM ? Number(yearM[1]) : null;
  const code = tCode ?? urlCode;
  const year = tYear ?? urlYear;
  const conflict = (!!tCode && !!urlCode && tCode !== urlCode) || (!!tYear && !!urlYear && tYear !== urlYear);
  const by: Identified["by"] = tCode || tYear ? "texto" : code || year ? "url" : "nenhum";
  return { code, year, by, conflict };
}

/** Texto de um PDF sem dependências: streams Flate/simples e operadores Tj/TJ. Melhor esforço (fontes CID não). */
export function pdfTextBestEffort(buf: Buffer): string {
  const raw = buf.toString("latin1");
  const out: string[] = [];
  const re = /stream\r?\n/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) {
    const start = m.index + m[0].length;
    const end = raw.indexOf("endstream", start);
    if (end < 0) break;
    let chunk = buf.subarray(start, end);
    try {
      chunk = inflateSync(chunk);
    } catch {
      /* não comprimido */
    }
    const s = chunk.toString("latin1");
    if (!/\bBT\b/.test(s)) continue;
    for (const t of s.matchAll(/\[((?:\\.|[^\]])*)\]\s*TJ|\(((?:\\.|[^)\\])*)\)\s*Tj/g)) {
      const inner = t[1] ?? `(${t[2]})`;
      const parts = [...inner.matchAll(/\(((?:\\.|[^)\\])*)\)/g)].map((p) => p[1].replace(/\\([()\\nrtbf]|[0-7]{1,3})/g, (_m, c: string) => (/^[0-7]+$/.test(c) ? String.fromCharCode(parseInt(c, 8)) : c === "n" ? "\n" : c === "r" ? "\r" : c === "t" ? "\t" : c === "b" || c === "f" ? "" : c)));
      out.push(parts.join(""));
    }
  }
  return out.join("\n");
}

export const sha256Hex = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

export interface FetchedDoc {
  status: number;
  notModified: boolean;
  body?: Buffer;
  etag?: string;
  lastModified?: string;
  contentType?: string;
}
export type Fetcher = (url: string, validators?: { etag?: string; lastModified?: string }) => Promise<FetchedDoc>;

export const defaultFetcher: Fetcher = async (url, validators) => {
  assertAllowed(url);
  const r = await safeFetch(url, { validators, maxBytes: 60 * 1024 * 1024 });
  return { status: r.status, notModified: r.notModified, body: r.body, etag: r.etag, lastModified: r.lastModified, contentType: r.contentType };
};

function documentText(doc: FetchedDoc): string {
  if (!doc.body) return "";
  const looksPdf = doc.body.subarray(0, 5).toString("latin1") === "%PDF-";
  return looksPdf ? pdfTextBestEffort(doc.body) : doc.body.toString("utf8");
}

export interface DiscoveryEntry {
  url: string;
  code: string | null;
  year: number | null;
  outcome: ObserveOutcome | "ignorado" | "sem_alteracao" | "erro";
  detail?: string;
}
export interface DiscoveryReport {
  startedAt: string;
  sources: string[];
  candidates: number;
  entries: DiscoveryEntry[];
  errors: { url: string; error: string }[];
}

/**
 * Percorre as páginas/sitemaps indicados, procura Informação-Prova e regista o que viu (sem aprovar nada).
 * `fetcher` é injetável; com a lista de hosts permitida por omissão. No máximo `maxDocs` documentos por corrida.
 */
export async function runDiscovery(
  dataDir: string,
  opts: { sources?: string[]; fetcher?: Fetcher; now?: Clock; maxDocs?: number; maxSitemaps?: number } = {},
): Promise<DiscoveryReport> {
  const fetcher = opts.fetcher ?? defaultFetcher;
  const now = opts.now ?? (() => new Date());
  const sources = opts.sources ?? DEFAULT_SOURCES;
  const report: DiscoveryReport = { startedAt: now().toISOString(), sources, candidates: 0, entries: [], errors: [] };
  const queue = [...sources];
  const visited = new Set<string>();
  const cands = new Map<string, Candidate>();
  let sitemaps = 0;

  while (queue.length) {
    const url = queue.shift()!;
    if (visited.has(url)) continue;
    visited.add(url);
    try {
      const doc = await fetcher(url);
      if (doc.body && doc.body.subarray(0, 5).toString("latin1") === "%PDF-") {
        // PDF indicado como fonte: ele próprio, se for Informação-Prova, e as ligações que contém (IP-Geral).
        const self = codeYearFromUrl(url);
        if (self.code && self.year && /\.pdf(?:$|[?#])/i.test(url)) {
          cands.set(url, { url, title: "", page: url, entity: entityOf(url), isRetification: RETIF_RE.test(url), urlCode: self.code, urlYear: self.year, context: "" });
        }
        for (const c of extractCandidatesFromPdf(doc.body, url)) cands.set(c.url, c);
        continue;
      }
      const body = doc.body?.toString("utf8") ?? "";
      if (/<(?:urlset|sitemapindex)\b/i.test(body)) {
        const { index, locs } = parseSitemapLocs(body);
        if (index) {
          for (const l of locs) if (++sitemaps <= (opts.maxSitemaps ?? 20)) queue.push(l);
        } else for (const c of extractCandidatesFromSitemap(body, url)) cands.set(c.url, c);
      } else for (const c of extractCandidatesFromHtml(body, url)) cands.set(c.url, c);
    } catch (e) {
      report.errors.push({ url, error: e instanceof Error ? e.message : String(e) });
    }
  }
  report.candidates = cands.size;

  let n = 0;
  for (const c of cands.values()) {
    try {
      assertAllowed(c.url);
    } catch {
      report.entries.push({ url: c.url, code: c.urlCode, year: c.urlYear, outcome: "ignorado", detail: "Origem não autorizada." });
      continue;
    }
    if (++n > (opts.maxDocs ?? 80)) break;
    try {
      // Validadores só se o registo já conhece este URL (pedido condicional).
      let validators: { etag?: string; lastModified?: string } | undefined;
      if (c.urlCode && c.urlYear) {
        const prev = await readProgram(dataDir, c.urlYear, c.urlCode);
        if (prev && prev.source.url === c.url && prev.source.sha256) validators = { etag: prev.source.etag ?? undefined, lastModified: prev.source.lastModified ?? undefined };
      }
      const doc = await fetcher(c.url, validators);
      if (doc.notModified || !doc.body) {
        report.entries.push({ url: c.url, code: c.urlCode, year: c.urlYear, outcome: "sem_alteracao" });
        continue;
      }
      const text = documentText(doc);
      const id = identifyDocument(text, c.urlCode, c.urlYear);
      const codes = id.codes?.length ? id.codes : id.code ? [id.code] : [];
      if (!codes.length || !id.year) {
        report.entries.push({ url: c.url, code: id.code, year: id.year, outcome: "ignorado", detail: "Sem código/ano identificáveis." });
        continue;
      }
      const excerptSrc = text ? (/informa[cç][ãa]o[\s-]*prova/i.exec(text)?.index ?? 0) : 0;
      const excerpt = (text ? text.slice(excerptSrc, excerptSrc + 300) : c.context).replace(/\s+/g, " ").trim() || c.title;
      for (const code of codes) {
        const res = await observeSource(
          dataDir,
          id.year,
          code,
          {
            url: c.url,
            entity: c.entity,
            page: c.page,
            excerpt,
            sha256: sha256Hex(doc.body),
            etag: doc.etag ?? null,
            lastModified: doc.lastModified ?? null,
            fetchedAt: now().toISOString(),
            text: text || undefined,
            isRetification: c.isRetification,
          },
          { now },
        );
        report.entries.push({ url: c.url, code, year: id.year, outcome: res.outcome, detail: id.conflict ? `Texto e URL discordam (identificado por ${id.by}).` : codes.length > 1 ? `Documento de ${codes.length} provas.` : undefined });
      }
    } catch (e) {
      report.errors.push({ url: c.url, error: e instanceof Error ? e.message : String(e) });
      report.entries.push({ url: c.url, code: c.urlCode, year: c.urlYear, outcome: "erro", detail: e instanceof Error ? e.message : String(e) });
    }
  }
  return report;
}
