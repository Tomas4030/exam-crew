import crypto from "crypto";
import fs from "fs";
import path from "path";
import type { Exam, Paper, Question } from "../siteExport/model";

/**
 * Stable identity of the published items and frozen anchors of their pages (contracts C1 and C2 in
 * docs/bom-aluno/PROGRESSO.md).
 *
 * An item is a question of a paper (prova), the same in every version of the paper: its natural key is the paper
 * (kind, grade, code, year, phase) and the question id the pipeline gives it from the group and the printed number
 * ("grupo_iii_q1"). Each key gets an id once ("ba" + 8 base32 characters, from the key's hash) that never changes
 * and is never given to another item. `rev` fingerprints what a version of the item asks and how it is marked, so
 * an attempt can tell which wording it answered.
 *
 * A page's anchors (#pergunta-N on an exam page, #exercicio-N on a topic page) are frozen the same way: an item keeps
 * its number on that page for good, a new item takes the next number never used there, and the number of an item
 * that left the page is not given to another. A first build with an empty book numbers in page order, as before.
 */

export interface IdentityItem {
  key: string;
  paper: string;
  qid: string;
  /** version → rev of the content seen in that version */
  revs: Record<string, string>;
  first: string;
  last: string;
  /** two questions of one version share the qid: the item cannot be told apart from the other one */
  ambiguous?: true;
  /** not in the last build */
  retired?: true;
}

export interface IdentityBook {
  v: 1;
  updatedAt: string;
  items: Record<string, IdentityItem>;
  byKey: Record<string, string>;
}

export interface AnchorPage {
  /** next number never used on the page */
  next: number;
  /** item id (with "#2"… when the same item shows twice on the page) → number */
  byItem: Record<string, number>;
}

export interface AnchorBook {
  v: 1;
  updatedAt: string;
  /**
   * page → its anchors. Keyed by what the page is, not by its URL, so a renamed subject or exam (301 to the new URL,
   * fragment kept) keeps its numbers: "prova|<paperKey>" and "tema|<grade>|<subject code>|<topic id>". Books seeded
   * by URL path ("12-ano/historia-a/2026-1-fase/") move to the stable key the first time the page is built.
   */
  pages: Record<string, AnchorPage>;
}

type PaperRef = Pick<Paper, "kind" | "grade" | "code" | "year" | "phase" | "subject" | "former">;
export const examPageKey = (p: PaperRef) => `prova|${paperKey(p)}`;
export const topicPageKey = (grade: string, subject: { code: string; slug: string }, topicId: string) =>
  `tema|${grade}|${subject.code || subject.slug}|${topicId}`;

export const emptyIdentity = (): IdentityBook => ({ v: 1, updatedAt: "", items: {}, byKey: {} });
export const emptyAnchors = (): AnchorBook => ({ v: 1, updatedAt: "", pages: {} });

/**
 * The paper of an item, without the subject's slug (it can be renamed): kind, grade, code, year and phase. An old exam that
 * joined the current discipline of another grade keeps the grade it had, so its item ids and anchors do not change.
 */
export function paperKey(p: PaperRef): string {
  return [p.kind, p.former?.grade ?? p.grade, p.code || p.subject.slug, p.year, p.phase || "-"].join("|");
}

const B32 = "abcdefghijklmnopqrstuvwxyz234567";
function base32(buf: Buffer, n: number): string {
  let bits = 0, value = 0, out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5 && out.length < n) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
    if (out.length >= n) break;
  }
  return out;
}

/** What a version of an item asks and how it is marked (statement, options, figures, sub-items, key, criterion). */
export function itemRev(q: Question): string {
  const content = {
    s: q.statement, t: q.type, o: q.options.map((o) => [o.letter, o.text, o.image || ""]),
    f: q.figures.map((f) => [f.src || "", f.text || "", f.caption]),
    p: (q.parts || []).map((x) => [x.n, x.stem, x.options.map((o) => [o.letter, o.text]), x.answer]),
    a: q.answer, c: q.criterion, pts: q.points,
  };
  return crypto.createHash("sha1").update(JSON.stringify(content)).digest("hex").slice(0, 10);
}

/**
 * The identity and anchors of one build: reads the books, hands out ids and numbers while the pages are made, and
 * says at the end what changed. Nothing is written until `save` (the export does it once the audit passes).
 */
export class Identity {
  readonly ids: IdentityBook;
  readonly anchors: AnchorBook;
  private seen = new Set<string>();
  private seenOnPage = new Map<string, Map<string, number>>();
  private now: string;
  /** paper → "version:rev" → item, from the books as they were read (to tell a swap from an edit) */
  private before = new Map<string, Map<string, string>>();
  /** item ids given out for the first time in this build */
  readonly added: string[] = [];
  /** items whose content is now what another item of the paper had: an id given to the wrong question */
  readonly swaps: string[] = [];
  /** items whose content changed since the books were written (an edit or a correction: for a look) */
  readonly changed: string[] = [];

  constructor(ids?: IdentityBook, anchors?: AnchorBook, now = new Date().toISOString()) {
    this.ids = ids ? structuredClone(ids) : emptyIdentity();
    this.anchors = anchors ? structuredClone(anchors) : emptyAnchors();
    this.now = now;
    for (const [id, it] of Object.entries(this.ids.items)) {
      const m = this.before.get(it.paper) || this.before.set(it.paper, new Map()).get(it.paper)!;
      for (const [v, rev] of Object.entries(it.revs)) m.set(`${v}:${rev}`, id);
    }
  }

  /** A new build with these books: a page's showings are counted again (building twice must not renumber). */
  beginBuild() {
    this.seenOnPage.clear();
  }

  /** The item id of a question of a paper's version (the same for every version of the paper). */
  itemOf(p: Paper, e: Exam, q: Question): string {
    const pk = paperKey(p);
    const key = `${pk}|${q.id}`;
    const same = e.questions.filter((x) => x.id === q.id);
    const twins = same.length > 1;
    // Two questions with one id in a version: the first keeps the item it always had, the others get their own,
    // told apart only by their order (marked ambiguous: left out of the training until reviewed).
    const nth = same.indexOf(q);
    const k = nth > 0 ? `${key}|#${nth + 1}` : key;
    let id = this.ids.byKey[k];
    if (!id) {
      const h = crypto.createHash("sha256").update(k).digest();
      id = `ba${base32(h, 8)}`;
      for (let n = 2; this.ids.items[id] && this.ids.items[id].key !== k; n++) {
        id = `ba${base32(crypto.createHash("sha256").update(`${k}|${n}`).digest(), 8)}`;
      }
      this.ids.byKey[k] = id;
      this.ids.items[id] = { key: k, paper: pk, qid: q.id, revs: {}, first: this.now, last: this.now };
      this.added.push(id);
    }
    const it = this.ids.items[id];
    if (twins) it.ambiguous = true;
    if (!this.seen.has(id)) {
      this.seen.add(id);
      it.last = this.now;
      delete it.retired;
    }
    const v = e.version || "1";
    const rev = itemRev(q);
    const old = it.revs[v];
    if (old !== undefined && old !== rev) {
      const other = this.before.get(pk)?.get(`${v}:${rev}`);
      if (other && other !== id) this.swaps.push(`${pk} ${q.id}: o item ${id} passou a ter o conteúdo que era do item ${other}`);
      else this.changed.push(`${pk} ${q.id} (${id})`);
    }
    it.revs[v] = rev;
    return id;
  }

  /** The anchor number of an item on a page: its number for good, or the page's next one. */
  anchorOf(page: string, itemId: string, legacyPath?: string): number {
    if (!this.anchors.pages[page] && legacyPath && this.anchors.pages[legacyPath]) {
      this.anchors.pages[page] = this.anchors.pages[legacyPath];
      delete this.anchors.pages[legacyPath];
    }
    const pg = (this.anchors.pages[page] ||= { next: 1, byItem: {} });
    // The same item twice on one page (a question listed under one topic twice) gets a number per showing.
    const count = this.seenOnPage.get(page) || this.seenOnPage.set(page, new Map()).get(page)!;
    const n = (count.get(itemId) || 0) + 1;
    count.set(itemId, n);
    const slot = n === 1 ? itemId : `${itemId}#${n}`;
    if (pg.byItem[slot] === undefined) pg.byItem[slot] = pg.next++;
    return pg.byItem[slot];
  }

  /** Published fragments that now open nothing: a number of a page built now whose item is no longer on it. */
  readonly lostAnchors: string[] = [];
  /** Pages of the book still keyed by URL path (seeded, never matched): their numbers are not being honoured. */
  readonly unmigratedPages: string[] = [];

  /** Items of the book left out of this build are marked retired (their ids and numbers stay taken). */
  finish(): { added: number; retired: number; ambiguous: number; changed: number; swaps: number; lost: number; unmigrated: number } {
    this.lostAnchors.length = 0;
    this.unmigratedPages.length = 0;
    for (const [page, shown] of this.seenOnPage) {
      const pg = this.anchors.pages[page];
      if (!pg) continue;
      for (const [slot, n] of Object.entries(pg.byItem)) {
        const [id, k] = slot.split("#");
        if ((shown.get(id) || 0) < (k ? Number(k) : 1)) this.lostAnchors.push(`${page} #${n}`);
      }
    }
    for (const page of Object.keys(this.anchors.pages)) if (!/^(prova|tema)\|/.test(page)) this.unmigratedPages.push(page);
    let retired = 0, ambiguous = 0;
    for (const [id, it] of Object.entries(this.ids.items)) {
      if (!this.seen.has(id) && !it.retired) { it.retired = true; retired++; }
      if (it.ambiguous && this.seen.has(id)) ambiguous++;
    }
    this.ids.updatedAt = this.now;
    this.anchors.updatedAt = this.now;
    return { added: this.added.length, retired, ambiguous, changed: this.changed.length, swaps: this.swaps.length,
      lost: this.lostAnchors.length, unmigrated: this.unmigratedPages.length };
  }
}

// ---------- persistence (data/bom-aluno/) ----------

export const dataDir = () => process.env.BA_DATA_DIR || path.join(process.cwd(), "data", "bom-aluno");
const IDS_FILE = "identidade.json";
const ANCHORS_FILE = "ancoras.json";

function readJson<T>(file: string): T | undefined {
  if (!fs.existsSync(file)) return undefined;
  return JSON.parse(fs.readFileSync(file, "utf-8")) as T;
}

function writeAtomic(file: string, data: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}

/**
 * The books kept in `dir` (empty ones on a first run). A malformed book, one book without the other, or books gone
 * from a folder that had them (its history or seed report is still there) stop: guessing would renumber the
 * published anchors.
 */
export function loadIdentity(dir = dataDir(), now?: string): Identity {
  const hasIds = fs.existsSync(path.join(dir, IDS_FILE)), hasAnchors = fs.existsSync(path.join(dir, ANCHORS_FILE));
  if (hasIds !== hasAnchors) throw new Error(`livros de identidade incompletos em ${dir}: falta ${hasIds ? ANCHORS_FILE : IDS_FILE} (repõe-no a partir de historico/)`);
  if (!hasIds && fs.existsSync(dir) && fs.readdirSync(dir).some((n) => n === "historico" || /^semente-.*\.json$/.test(n))) {
    throw new Error(`os livros de identidade desapareceram de ${dir}: repõe-nos a partir de historico/ antes de exportar`);
  }
  const ids = readJson<IdentityBook>(path.join(dir, IDS_FILE));
  const anchors = readJson<AnchorBook>(path.join(dir, ANCHORS_FILE));
  if (ids && (ids.v !== 1 || typeof ids.items !== "object" || typeof ids.byKey !== "object")) throw new Error(`${IDS_FILE} inválido`);
  if (anchors && (anchors.v !== 1 || typeof anchors.pages !== "object")) throw new Error(`${ANCHORS_FILE} inválido`);
  return new Identity(ids, anchors, now);
}

const KEEP = 10;

/**
 * Keeps the books of a build whose ZIP was written (also one forced past errors: what ships is what is recorded).
 * The books they replace go to historico/<time>/ (the last 10 generations are kept).
 */
export function saveIdentity(idn: Identity, dir = dataDir()) {
  const hist = path.join(dir, "historico");
  if (fs.existsSync(path.join(dir, IDS_FILE))) {
    const to = path.join(hist, new Date().toISOString().replace(/[:.]/g, "-"));
    fs.mkdirSync(to, { recursive: true });
    for (const name of [IDS_FILE, ANCHORS_FILE]) if (fs.existsSync(path.join(dir, name))) fs.copyFileSync(path.join(dir, name), path.join(to, name));
    const gens = fs.readdirSync(hist).sort();
    for (const g of gens.slice(0, Math.max(0, gens.length - KEEP))) fs.rmSync(path.join(hist, g), { recursive: true, force: true });
  }
  for (const [name, data] of [[IDS_FILE, idn.ids], [ANCHORS_FILE, idn.anchors]] as const) writeAtomic(path.join(dir, name), data);
}

// ---------- seeding from the published site ----------

/** The anchors the published site shows: page path (with the base) → [anchor id, data-qid] in page order. */
export type PublishedAnchors = Record<string, { status: number; anchors: [string, string | null][] }>;

/**
 * A first anchor book that keeps the published fragments: on every published exam or topic page, each anchor keeps
 * the item it opens today (found by its data-qid: the exam key, from the exam page it was published on, and the
 * question id). Numbers whose item is not found stay taken. Returns the book and what could not be matched.
 */
export function seedAnchors(published: PublishedAnchors, papers: Paper[], base: string, examPath: (p: Paper) => string,
  idn: Identity): { unmatched: string[]; pages: number } {
  const unmatched: string[] = [];
  const byPath = new Map(papers.map((p) => [examPath(p), p]));
  // exam key on the published site → paper (an exam page's data-qids carry its key)
  const keyToPaper = new Map<string, Paper>();
  for (const [url, pg] of Object.entries(published)) {
    const p = byPath.get(url);
    if (!p) continue;
    for (const [, dq] of pg.anchors) if (dq) keyToPaper.set(dq.slice(0, dq.indexOf(":")), p);
  }
  let pages = 0;
  for (const [url, pg] of Object.entries(published)) {
    if (pg.status !== 200 || !pg.anchors.length || !url.startsWith(base)) continue;
    const rel = url.slice(base.length);
    const page = (idn.anchors.pages[rel] ||= { next: 1, byItem: {} });
    pages++;
    for (const [anchor, dq] of pg.anchors) {
      const n = Number(anchor.replace(/^\D+-/, ""));
      if (!Number.isInteger(n) || n < 1) continue;
      page.next = Math.max(page.next, n + 1);
      const sep = dq ? dq.indexOf(":") : -1;
      const p = dq && sep > 0 ? keyToPaper.get(dq.slice(0, sep)) : undefined;
      const e = p?.versions[0];
      const qid = dq && sep > 0 ? dq.slice(sep + 1) : "";
      const q = e?.questions.find((x) => x.id === qid);
      if (!p || !e || !q) { unmatched.push(`${url}#${anchor} (${dq || "sem data-qid"})`); continue; }
      const id = idn.itemOf(p, e, q);
      let slot = id;
      for (let k = 2; page.byItem[slot] !== undefined && page.byItem[slot] !== n; k++) slot = `${id}#${k}`;
      page.byItem[slot] = n;
    }
  }
  return { unmatched, pages };
}
