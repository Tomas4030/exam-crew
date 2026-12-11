/**
 * The EduQA watcher: checks eduqa.pt for new exam publications (fonte B) at a cadence that follows the exam
 * seasons, and re-validates the archive's catalogue (fonte A) with a conditional request. No AI is used here.
 *
 *  - Cadence: every EDUQA_SEASON_MINUTES (5) inside EDUQA_SEASONS ("06-01:09-30", Lisbon dates), else every
 *    EDUQA_OFFSEASON_MINUTES (360). The schedule is persisted, so restarts do not cause extra requests.
 *  - The sitemaps (a few KB) are read every check; only posts that are new, whose <lastmod> changed or whose
 *    last fetch failed are fetched, at most EDUQA_MAX_POSTS_PER_CHECK (20) per check — the rest stay
 *    candidates for the next check, because a post is recorded only once it was read.
 *  - Documents are recorded, never deleted: a link that disappears is marked `gone`. Each document's
 *    ETag/Last-Modified is recorded (HEAD) and compared again whenever its post changes (<lastmod>): a file
 *    replaced in place is then recorded as `changed`, for review. A replacement that does not touch the post
 *    is not seen here (the archive's own re-checks catch it once it is there).
 *  - With EDUQA_AUTO_IMPORT=1, provas published on eduqa.pt that the system lacks go to runs of their own, at
 *    most EDUQA_AUTO_MAX_ITEMS (10) per check, until none is left. By default a prova waits for its criteria
 *    (EDUQA_AUTO_IMPORT_WITHOUT_CRITERIA=1 imports papers alone), so the AI does not run twice on it. The run's
 *    own checks apply: nothing validated, in progress or in another run is processed again.
 *  - One check at a time across processes (a lock file kept fresh while the check runs).
 *  - EDUQA_SYNC=off turns the scheduler off (the API can still trigger a check).
 */
import { existsSync, statSync } from "fs";
import { mkdir, open, readFile, rm, utimes } from "fs/promises";
import path from "path";
import { safeFetch } from "./http";
import {
  DEFAULT_CADENCE, LATEST_SITEMAP_INDEX, examPost, extractLinks, intervalMinutes, linkToDoc, parseSeasons,
  parseSitemap, postSitemaps, type Cadence,
} from "./latest";
import { EDUQA_DIR, readLatestState, readLatestUnits, writeLatestState, type LatestState } from "./latestStore";
import { createRun, loadCatalog } from "./run";

const LOCK = path.join(EDUQA_DIR, "locks", "latest.lock");
const LOCK_STALE_MS = 15 * 60_000;
/** Minimum time between two checks started by the API. */
export const FORCED_MIN_INTERVAL_MS = 60_000;

export function cadence(): Cadence {
  const seasons = parseSeasons(process.env.EDUQA_SEASONS);
  return {
    seasons: seasons.length ? seasons : DEFAULT_CADENCE.seasons,
    seasonMinutes: Math.max(1, Number(process.env.EDUQA_SEASON_MINUTES) || DEFAULT_CADENCE.seasonMinutes),
    offSeasonMinutes: Math.max(5, Number(process.env.EDUQA_OFFSEASON_MINUTES) || DEFAULT_CADENCE.offSeasonMinutes),
  };
}

export const autoImportEnabled = () => process.env.EDUQA_AUTO_IMPORT === "1";
export const syncEnabled = () => process.env.EDUQA_SYNC !== "off";

// ───────────────────────── lock ─────────────────────────

/** Cross-process lock: a file created exclusively, holding a token; kept fresh by touch() while held. */
async function acquire(): Promise<string | null> {
  await mkdir(path.dirname(LOCK), { recursive: true });
  if (existsSync(LOCK) && Date.now() - statSync(LOCK).mtimeMs > LOCK_STALE_MS) await rm(LOCK, { force: true });
  const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  try {
    const fh = await open(LOCK, "wx");
    await fh.writeFile(token);
    await fh.close();
    return token;
  } catch {
    return null;
  }
}

async function ours(token: string): Promise<boolean> {
  try {
    return (await readFile(LOCK, "utf-8")) === token;
  } catch {
    return false;
  }
}

async function touch(token: string) {
  if (await ours(token)) await utimes(LOCK, new Date(), new Date()).catch(() => undefined);
}

async function release(token: string) {
  if (await ours(token)) await rm(LOCK, { force: true });
}

// ───────────────────────── check ─────────────────────────

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const text = (b?: Buffer) => (b ? b.toString("utf-8") : "");
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface CheckResult {
  ran: boolean;
  reason?: string;
  postsFetched: number;
  postsFailed: number;
  postsLeft: number;
  newDocs: number;
  changedDocs: number;
  autoRun?: { id: string; items: number } | null;
}

/** One check of eduqa.pt (and of the archive). Never runs twice at once, in this process or another. */
export async function checkLatest(opts: { force?: boolean } = {}): Promise<CheckResult> {
  const result: CheckResult = { ran: false, postsFetched: 0, postsFailed: 0, postsLeft: 0, newDocs: 0, changedDocs: 0 };
  const before = await readLatestState();
  if (!opts.force && before.nextCheckAt && Date.now() < Date.parse(before.nextCheckAt)) return { ...result, reason: "Ainda não é hora." };
  const token = await acquire();
  if (!token) return { ...result, reason: "Outra verificação está a decorrer." };

  result.ran = true;
  const started = Date.now();
  const now = () => new Date().toISOString();
  let state: LatestState = before;
  try {
    state = await readLatestState();
    if (opts.force) state.lastForcedAt = now();
    try {
      await discover(state, result, token);
    } catch (e) {
      state.lastError = errMsg(e);
      state.events.push({ at: now(), type: "error", msg: state.lastError });
    }

    // The archive (fonte A): a conditional request; 304 costs nothing.
    await loadCatalog().catch((e) => state.events.push({ at: now(), type: "error", msg: `Arquivo: ${errMsg(e)}` }));
    await touch(token);

    if (autoImportEnabled() && state.autoPending && (await ours(token))) {
      // Saved first: createRun reads the provas from latest.json.
      await writeLatestState(state);
      result.autoRun = await autoImport(state);
    }
  } finally {
    try {
      const minutes = intervalMinutes(new Date(), cadence());
      state.checkedAt = now();
      state.nextCheckAt = new Date(Date.now() + minutes * 60_000).toISOString();
      state.lastDurationMs = Date.now() - started;
      // Only while the lock is still ours: a check taken for abandoned must not write over the next one.
      if (await ours(token)) await writeLatestState(state);
      else console.warn("[EduQA] sync: o lock deixou de ser desta verificação; o estado não foi gravado.");
    } finally {
      await release(token);
    }
  }
  return result;
}

/** Sitemaps → changed posts → documents. Changes `state` in place. */
async function discover(state: LatestState, result: CheckResult, token: string) {
  const now = () => new Date().toISOString();
  const index = await safeFetch(LATEST_SITEMAP_INDEX, { timeoutMs: 30_000, maxBytes: 5 * 1024 * 1024 });
  const sitemaps = postSitemaps(parseSitemap(text(index.body)));
  if (!sitemaps.length) throw new Error("O sitemap do eduqa.pt já não lista os posts (post-sitemap.xml).");

  const candidates: { loc: string; lastmod?: string }[] = [];
  for (const sm of sitemaps) {
    const res = await safeFetch(sm.loc, { timeoutMs: 30_000, maxBytes: 10 * 1024 * 1024 });
    for (const e of parseSitemap(text(res.body))) {
      if (!examPost(e.loc)) continue;
      const known = state.posts[e.loc];
      if (!known || (e.lastmod && known.lastmod !== e.lastmod)) candidates.push(e);
    }
  }
  state.lastError = undefined;

  // Newest first (posts that keep failing last), a bounded number per check; a post is recorded only once read,
  // so the rest come back.
  const failures = (state.postFailures ||= {});
  candidates.sort((a, b) => (failures[a.loc] || 0) - (failures[b.loc] || 0) || String(b.lastmod || "").localeCompare(String(a.lastmod || "")));
  const maxPosts = Math.max(1, Number(process.env.EDUQA_MAX_POSTS_PER_CHECK) || 20);
  result.postsLeft = Math.max(0, candidates.length - maxPosts);
  for (const post of candidates.slice(0, maxPosts)) {
    try {
      await readPost(state, post, result, token);
      result.postsFetched++;
      delete failures[post.loc];
    } catch (e) {
      result.postsFailed++;
      failures[post.loc] = (failures[post.loc] || 0) + 1;
      state.events.push({ at: now(), type: "error", url: post.loc, msg: `Post não lido (repete na próxima verificação): ${errMsg(e)}` });
    }
    await touch(token);
    await sleep(500);
  }
  if (result.postsLeft) state.events.push({ at: now(), type: "error", msg: `${result.postsLeft} posts ficam para a próxima verificação.` });
}

async function readPost(state: LatestState, post: { loc: string; lastmod?: string }, result: CheckResult, token: string) {
  const now = () => new Date().toISOString();
  const ctx = examPost(post.loc)!;
  const knownPost = !!state.posts[post.loc];
  const res = await safeFetch(post.loc, { timeoutMs: 30_000, maxBytes: 5 * 1024 * 1024 });
  const links = extractLinks(text(res.body));
  // A page without a single document where there were some is a maintenance/challenge page, not a change.
  const hadDocs = Object.values(state.docs).some((d) => d.post === post.loc && !d.gone);
  if (!links.length && hadDocs) throw new Error("O post deixou de ter ligações (página de manutenção?).");
  const seenHere = new Set<string>();
  let placed = 0;

  for (const link of links) {
    const doc = linkToDoc(link, ctx);
    if (!doc) {
      if (!state.unclassified[link.href]) {
        state.unclassified[link.href] = { post: post.loc, text: link.text, firstSeen: now() };
        state.events.push({ at: now(), type: "unclassified", url: link.href, msg: `Ligação por classificar: "${link.text}"` });
      }
      continue;
    }
    placed++;
    const url = doc.k || doc.u!;
    seenHere.add(url);
    let cur = state.docs[url];
    const isNew = !cur;
    if (!cur) {
      cur = state.docs[url] = { doc, post: post.loc, firstSeen: now(), lastSeen: now() };
      state.events.push({ at: now(), type: "new", url, msg: `Novo: ${doc.p} · ${doc.a} · ${doc.f} · ${doc.x}` });
      result.newDocs++;
      state.autoPending = true;
    } else {
      cur.doc = doc;
      cur.post = post.loc;
      cur.lastSeen = now();
      if (cur.gone) {
        cur.gone = false;
        state.events.push({ at: now(), type: "back", url, msg: `Voltou a estar publicado: ${doc.p} · ${doc.x}` });
      }
    }
    // Validators of the file: a baseline for a new one; for a known one, only when its post changed.
    if (doc.k && (isNew || knownPost || !cur.etag)) {
      try {
        const head = await safeFetch(url, { method: "HEAD", timeoutMs: 20_000, retries: 1 });
        const changed = !isNew && ((cur.etag && head.etag && cur.etag !== head.etag) || (cur.lastModified && head.lastModified && cur.lastModified !== head.lastModified));
        if (changed) {
          const from = cur.etag || cur.lastModified;
          const to = head.etag || head.lastModified;
          state.changed[url] = { at: now(), from, to, label: `${doc.p} · ${doc.a} · ${doc.f} · ${doc.x}` };
          state.events.push({ at: now(), type: "changed", url, msg: `Alterado na fonte (para revisão): ${doc.p} · ${doc.x} (${from} → ${to})` });
          result.changedDocs++;
          state.autoPending = true;
        }
        cur.etag = head.etag;
        cur.lastModified = head.lastModified;
      } catch {
        /* HEAD is best effort: the document stays recorded as it was */
      }
      await touch(token);
      await sleep(200);
    }
  }
  for (const [url, d] of Object.entries(state.docs)) {
    if (d.post === post.loc && !seenHere.has(url) && !d.gone) {
      d.gone = true;
      state.events.push({ at: now(), type: "gone", url, msg: `Já não está no post (registo e cópias locais preservados): ${d.doc.p} · ${d.doc.x}` });
    }
  }
  state.posts[post.loc] = { lastmod: post.lastmod, fetchedAt: now(), kind: ctx.kind, links: links.length, placed };
}

/**
 * Plan the provas published on eduqa.pt that the system still lacks (createRun decides: existing, in progress
 * and other runs are left out). `autoPending` stays set while a run came out full or failed, so the backlog is
 * worked through check by check.
 */
async function autoImport(state: LatestState): Promise<{ id: string; items: number } | null> {
  const at = new Date().toISOString();
  const withoutCriteria = process.env.EDUQA_AUTO_IMPORT_WITHOUT_CRITERIA === "1";
  const maxItems = Math.max(1, Number(process.env.EDUQA_AUTO_MAX_ITEMS) || 10);
  const units = (await readLatestUnits())
    .filter((u) => !u.skip && !u.digitalUrl && u.papers.length && (withoutCriteria || u.criteria))
    .map((u) => u.id);
  if (!units.length) {
    state.autoPending = false;
    return null;
  }
  try {
    const { run, created } = await createRun(`EduQA — Publicações recentes ${at.slice(0, 16).replace("T", " ")} UTC`, {
      onlyUnits: units, archiveDuplicates: false, maxItems,
    });
    state.autoPending = created && run.items.length >= maxItems;
    state.events.push({
      at, type: "auto-run",
      msg: created ? `Run automática ${run.id}: ${run.items.length} provas${state.autoPending ? " (há mais; seguem na próxima verificação)" : ""}.` : "Nada a importar: as provas publicadas já estão no sistema ou noutra run.",
    });
    return created ? { id: run.id, items: run.items.length } : null;
  } catch (e) {
    state.events.push({ at, type: "error", msg: `Importação automática falhou (repete na próxima verificação): ${errMsg(e)}` });
    return null;
  }
}

// ───────────────────────── scheduler ─────────────────────────

type SchedulerState = { timer?: ReturnType<typeof setInterval>; busy: boolean };
const sg = globalThis as typeof globalThis & { __eduqaSync?: SchedulerState };
const scheduler: SchedulerState = (sg.__eduqaSync ||= { busy: false });

/** Start the watcher (idempotent). It wakes every minute and checks only when the persisted schedule says so. */
export function startSyncScheduler() {
  if (scheduler.timer || !syncEnabled()) return;
  const tick = async () => {
    if (scheduler.busy) return;
    scheduler.busy = true;
    try {
      await checkLatest();
    } catch (e) {
      console.warn("[EduQA] sync:", e);
    } finally {
      scheduler.busy = false;
    }
  };
  scheduler.timer = setInterval(() => void tick(), 60_000);
  void tick();
}
