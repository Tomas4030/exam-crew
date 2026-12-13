/**
 * EduQA runs: import every prova of the official archive that the system does not have yet, and fix the ones
 * whose criteria or paper are wrong, through the existing pipeline queue.
 *
 *  - The plan (one item per prova) is persisted in data/eduqa/runs/<id>.json and survives restarts.
 *  - At most `parallel` items of a run are in flight, so other imports keep their place in the shared queue.
 *  - Items go pending → downloading → queued/processing → done | review | failed | skipped, newest provas of
 *    the highest grade first. Each item is tried at most `maxAttempts` times.
 *  - Creating a run is idempotent: provas already done (or in another run) are left out, so a second run with the
 *    same name resumes the first instead of queuing anything twice.
 */
import { createHash } from "crypto";
import { spawn } from "child_process";
import { existsSync, readFileSync, statSync } from "fs";
import { mkdir, readFile, readdir, rename, rm, writeFile, copyFile } from "fs/promises";
import path from "path";
import { createJob, deleteJobs, getJobs, renameWithRetry, updateJob } from "@/lib/storage";
import { enqueuePipeline, isInPipeline, isQueueRecovered, removeFromQueue, setPipelineConcurrency } from "@/lib/pipelineQueue";
import { runCriteria } from "@/lib/criteriaProcess";
import { basicGradeCode, examKindOf, ninthGradeCode } from "@/lib/siteExport/subjects";
import type { ExamJob, ExamPhase } from "@/lib/types";
import { ARCHIVE_INDEX, buildUnits, isLinkOnlyPdf, parseArchiveIndex, type EduqaUnit, type RawDoc } from "./catalog";
import { pdfProblem, safeFetch } from "./http";
import { mergeLatest } from "./latest";
import { readLatestUnits } from "./latestStore";
import { existingIdentity, fileStem, type ExistingIdentity } from "./identity";
import { validateExam, type Validation } from "./validate";

const DATA = path.join(process.cwd(), "data");
const DIR = path.join(DATA, "eduqa");
const RUNS = path.join(DIR, "runs");
const CATALOG_FILE = path.join(DIR, "catalog.json");
const HASH_FILE = path.join(DIR, "hashes.json");
/** Provas whose archive PDF is only a link to the digital platform: recorded so no run downloads them again. */
const DIGITAL_FILE = path.join(DIR, "digital.json");
const OUTPUT = path.join(DATA, "output");
const UPLOADS = path.join(DATA, "uploads");

export const DEFAULT_RUN_NAME = "EduQA — Importação Completa 1997–2026";

// ───────────────────────── catalogue ─────────────────────────

/** data/eduqa/catalog.json: the archive's documents as last downloaded, with the validators to re-check them. */
interface CatalogFile {
  /** When the index was last downloaded (it changed). */
  fetchedAt: string;
  /** When it was last checked (304 or 200). */
  checkedAt?: string;
  etag?: string;
  lastModified?: string;
  documents: number;
  raw?: RawDoc[];
}

interface CatalogCache {
  fetchedAt: string;
  checkedAt: string;
  documents: number;
  /** The archive's provas plus those so far only on eduqa.pt (source "latest"). */
  units: EduqaUnit[];
  archiveUnits: number;
  latestOnly: number;
}

const ARCHIVE_TTL_MS = 6 * 3600_000;
let builtCatalog: { key: string; units: EduqaUnit[] } | null = null;

/**
 * The archive's provas, merged with what eduqa.pt published since (latest.ts). The ~2 MB index is re-checked
 * at most every 6 hours with a conditional request (If-None-Match / If-Modified-Since): unchanged, it is not
 * downloaded again. `refresh` forces the check now.
 */
export async function loadCatalog(refresh = false): Promise<CatalogCache> {
  let file: CatalogFile | null = existsSync(CATALOG_FILE) ? JSON.parse(await readFile(CATALOG_FILE, "utf-8")) : null;
  if (file && !file.raw) file = null; // older cache format: download again
  const checked = file ? Date.parse(file.checkedAt || file.fetchedAt) : 0;
  if (!file || refresh || Date.now() - checked >= ARCHIVE_TTL_MS) {
    try {
      const res = await safeFetch(ARCHIVE_INDEX, { validators: file ? { etag: file.etag, lastModified: file.lastModified } : undefined, timeoutMs: 60_000, maxBytes: 50 * 1024 * 1024 });
      const now = new Date().toISOString();
      if (res.notModified && file) {
        file.checkedAt = now;
      } else {
        const raw = parseArchiveIndex(res.body!.toString("utf-8"));
        file = { fetchedAt: now, checkedAt: now, etag: res.etag, lastModified: res.lastModified, documents: raw.length, raw };
      }
      await writeAtomic(CATALOG_FILE, file);
    } catch (e) {
      // The archive being down must not stop the runs: the last copy is used.
      if (!file) throw e;
      console.warn("[EduQA] arquivo indisponível, uso a cópia local:", e instanceof Error ? e.message : e);
    }
  }
  const f = file!;
  if (!builtCatalog || builtCatalog.key !== f.fetchedAt) builtCatalog = { key: f.fetchedAt, units: buildUnits(f.raw!) };
  const archiveUnits = builtCatalog.units;
  const latest = await readLatestUnits().catch(() => []);
  const units = mergeLatest(archiveUnits, latest);
  return {
    fetchedAt: f.fetchedAt,
    checkedAt: f.checkedAt || f.fetchedAt,
    documents: f.documents,
    units,
    archiveUnits: archiveUnits.length,
    latestOnly: units.filter((u) => u.source === "latest").length,
  };
}

// ───────────────────────── digital provas ─────────────────────────

type DigitalRegistry = Record<string, { reason: string; at: string; url?: string }>;

export async function loadDigital(): Promise<DigitalRegistry> {
  return existsSync(DIGITAL_FILE) ? JSON.parse(await readFile(DIGITAL_FILE, "utf-8")) : {};
}

async function recordDigital(unit: string, reason: string, url?: string) {
  const reg = await loadDigital();
  reg[unit] = { reason, at: new Date().toISOString(), url };
  await writeAtomic(DIGITAL_FILE, reg);
}

const DIGITAL_REASON = "Prova digital: o PDF só tem a ligação para testes.iave.pt (o enunciado não está publicado em PDF).";

/**
 * Exams already in the system whose PDF is only the digital platform's link: they can never be extracted, so they
 * leave the queue, keep the reason as their error and their prova is recorded as digital.
 */
async function markDigitalJobs(): Promise<string[]> {
  const marked: string[] = [];
  for (const job of await getJobs()) {
    if (job.status === "completed" || job.status === "completed_with_warnings") continue;
    const file = path.join(UPLOADS, `${job.id}.pdf`);
    if (!existsSync(file) || statSync(file).size > 400_000) continue;
    if (!isLinkOnlyPdf(await readFile(file))) continue;
    if (isInPipeline(job.id) && job.status === "processing") continue;
    removeFromQueue([job.id]);
    if (job.status !== "error" || job.error !== DIGITAL_REASON) await updateJob(job.id, { status: "error", error: DIGITAL_REASON });
    marked.push(job.id);
  }
  return marked;
}

// ───────────────────────── existing exams ─────────────────────────

export type ExistingState = "in_progress" | "validated" | "review" | "failed" | "no_output";

export interface ExistingExam {
  job: ExamJob;
  ident: ExistingIdentity | null;
  state: ExistingState;
  validation?: Validation;
  /** The validation found problems the official criteria can fix. */
  criteriaProblem: boolean;
}

const RULES = { basicGradeCode, ninthGradeCode, examKindOf };

function readJson(file: string): Record<string, unknown> | null {
  try {
    return JSON.parse(readFileSync(file, "utf-8"));
  } catch {
    return null;
  }
}

let existingCache: { key: string; at: number; data: ExistingExam[] } | null = null;

/** Every exam in the system, placed against the archive and checked; cached while jobs.json is unchanged. */
export async function analyzeExisting(force = false): Promise<ExistingExam[]> {
  const jobsFile = path.join(DATA, "jobs.json");
  const key = existsSync(jobsFile) ? String(statSync(jobsFile).mtimeMs) : "";
  if (!force && existingCache && existingCache.key === key && Date.now() - existingCache.at < 120_000) return existingCache.data;

  const jobs = await getJobs();
  const metas = new Map<string, Record<string, unknown>>();
  const exams = new Map<string, Record<string, unknown> | null>();
  for (const j of jobs) {
    const exam = readJson(path.join(OUTPUT, `${j.id}.json`));
    exams.set(j.id, exam);
    metas.set(j.id, ((exam?.metadata as Record<string, unknown>) || {}));
  }
  // Code of a secundário file name, learnt from the exams of the same subject whose cover gave it.
  const codeByStem = new Map<string, string>();
  for (const j of jobs) {
    const codes = String(metas.get(j.id)?.examCode || "").match(/\d{3}/g);
    if (codes && /\/1[012]ano\//.test(j.sourceUrl || "")) codeByStem.set(fileStem(j.sourceUrl || ""), codes[codes.length - 1]);
  }

  const data: ExistingExam[] = jobs.map((job) => {
    const ident = existingIdentity(job, metas.get(job.id) || {}, RULES, codeByStem);
    if (job.status === "queued" || job.status === "processing" || job.status === "pending" || isInPipeline(job.id)) {
      return { job, ident, state: "in_progress", criteriaProblem: false };
    }
    if (job.status !== "completed" && job.status !== "completed_with_warnings") {
      return { job, ident, state: "failed", criteriaProblem: false };
    }
    const exam = exams.get(job.id);
    if (!exam) return { job, ident, state: "no_output", criteriaProblem: false };
    const criteria = readJson(path.join(OUTPUT, `${job.id}.criteria.json`));
    const validation = validateExam(exam, criteria, (rel) => existsSync(path.join(OUTPUT, job.id, rel)));
    const criteriaProblem = validation.issues.some((i) => /crit[ée]rio|resposta nos crit|Cota[çc][õo]es/i.test(i));
    return { job, ident, state: validation.ok ? "validated" : "review", validation, criteriaProblem };
  });
  existingCache = { key, at: Date.now(), data };
  return data;
}

const STATE_SCORE: Record<ExistingState, number> = { validated: 4, review: 3, in_progress: 2, no_output: 1, failed: 0 };

/** Keeper first: validated, then the most questions, then the newest. */
function rankExisting(a: ExistingExam, b: ExistingExam): number {
  return STATE_SCORE[b.state] - STATE_SCORE[a.state]
    || (b.validation?.questions || 0) - (a.validation?.questions || 0)
    || String(b.job.createdAt).localeCompare(String(a.job.createdAt));
}

export interface DuplicateGroup {
  key: string;
  keep: string;
  redundant: string[];
}

/**
 * Exams that are the same prova and version. In-flight exams are never redundant (their group waits); a group
 * whose best exam failed keeps one failed record so the failure stays visible.
 */
export function findDuplicates(existing: ExistingExam[]): DuplicateGroup[] {
  const groups = new Map<string, ExistingExam[]>();
  for (const e of existing) {
    if (!e.ident) continue;
    const k = `${e.ident.unitId}#${e.ident.version}`;
    (groups.get(k) || groups.set(k, []).get(k)!).push(e);
  }
  const out: DuplicateGroup[] = [];
  for (const [key, list] of groups) {
    if (list.length < 2 || list.some((e) => e.state === "in_progress")) continue;
    const sorted = [...list].sort(rankExisting);
    out.push({ key, keep: sorted[0].job.id, redundant: sorted.slice(1).map((e) => e.job.id) });
  }
  return out;
}

// ───────────────────────── backups ─────────────────────────

function jobFiles(id: string): string[] {
  return [
    path.join(UPLOADS, `${id}.pdf`),
    path.join(UPLOADS, "criteria", `${id}_criterios.pdf`),
    path.join(UPLOADS, "criteria", `${id}_eduqa.pdf`),
    path.join(DATA, "extracted", id),
    path.join(DATA, "extracted", `${id}_criteria`),
    path.join(OUTPUT, id),
    path.join(OUTPUT, `${id}.json`),
    path.join(OUTPUT, `${id}.criteria.json`),
    path.join(DATA, `progress_${id}.json`),
    path.join(DATA, "usage", `${id}.json`),
  ];
}

/**
 * Take exams out of the system without losing them: their job records and every file (PDF, extraction, images,
 * criteria, usage) move to data/eduqa/backups/<stamp>/<id>/, with a manifest to restore them.
 */
export async function archiveJobs(ids: string[], reason: string): Promise<string | null> {
  if (!ids.length) return null;
  const jobs = await getJobs();
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dir = path.join(DIR, "backups", stamp);
  await mkdir(dir, { recursive: true });
  const manifest: { reason: string; at: string; jobs: ExamJob[]; files: Record<string, string[]> } = {
    reason, at: new Date().toISOString(), jobs: jobs.filter((j) => ids.includes(j.id)), files: {},
  };
  removeFromQueue(ids);
  for (const id of ids) {
    if (isInPipeline(id)) continue;
    manifest.files[id] = [];
    for (const file of jobFiles(id)) {
      if (!existsSync(file)) continue;
      const rel = path.relative(DATA, file);
      const dest = path.join(dir, id, rel);
      await mkdir(path.dirname(dest), { recursive: true });
      await rename(file, dest).catch(async () => {
        await copyFile(file, dest);
        await rm(file, { recursive: true, force: true });
      });
      manifest.files[id].push(rel);
    }
  }
  await writeFile(path.join(dir, "manifest.json"), JSON.stringify(manifest, null, 2));
  await deleteJobs(Object.keys(manifest.files));
  existingCache = null;
  return dir;
}

// ───────────────────────── hashes of the PDFs already in the system ─────────────────────────

type HashIndex = Record<string, { size: number; mtime: number; sha256: string }>;

const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");

/** SHA-256 of every exam PDF in data/uploads, recomputed only for files that changed. */
export async function hashExistingPdfs(): Promise<Map<string, string>> {
  const index: HashIndex = existsSync(HASH_FILE) ? JSON.parse(await readFile(HASH_FILE, "utf-8")) : {};
  const next: HashIndex = {};
  for (const job of await getJobs()) {
    const file = path.join(UPLOADS, `${job.id}.pdf`);
    if (!existsSync(file)) continue;
    const st = statSync(file);
    const cur = index[job.id];
    next[job.id] = cur && cur.size === st.size && cur.mtime === st.mtimeMs
      ? cur
      : { size: st.size, mtime: st.mtimeMs, sha256: sha256(await readFile(file)) };
  }
  await writeAtomic(HASH_FILE, next);
  const bySha = new Map<string, string>();
  for (const [id, h] of Object.entries(next)) bySha.set(h.sha256, id);
  return bySha;
}

// ───────────────────────── runs ─────────────────────────

export type ItemAction = "import" | "reimport" | "fix-criteria";
export type ItemStatus = "pending" | "downloading" | "queued" | "processing" | "criteria" | "done" | "review" | "failed" | "skipped";

export interface RunItem {
  unit: string;
  action: ItemAction;
  label: string;
  grade: string;
  year: string;
  priority: number;
  status: ItemStatus;
  attempts: number;
  /** Times the job was found stuck outside the queue and enqueued again. */
  requeues?: number;
  /** Exam created (import) or fixed (fix-criteria). */
  jobId?: string;
  /** Existing exams this item replaces once it is done (failed or incomplete copies). */
  replaces: string[];
  papers: string[];
  criteria?: string;
  sha256?: string;
  reason?: string;
  issues?: string[];
  questions?: number;
  costUsd?: number;
  startedAt?: string;
  finishedAt?: string;
}

export interface RunAudit {
  at: string;
  catalogUnits: number;
  catalogDocuments: number;
  existingJobs: number;
  duplicates: DuplicateGroup[];
  archivedDuplicates: string[];
  backupDir: string | null;
  excludedOtherRun: number;
}

export interface Run {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  state: "running" | "paused" | "done";
  parallel: number;
  maxAttempts: number;
  items: RunItem[];
  audit: RunAudit;
  log: { at: string; msg: string }[];
}

const FINAL: ItemStatus[] = ["done", "review", "failed", "skipped"];
const IN_FLIGHT: ItemStatus[] = ["downloading", "queued", "processing", "criteria"];

async function writeAtomic(file: string, data: unknown) {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  await writeFile(tmp, JSON.stringify(data, null, 1));
  await renameWithRetry(tmp, file);
}

const runFile = (id: string) => path.join(RUNS, `${id}.json`);

export async function listRuns(): Promise<Run[]> {
  if (!existsSync(RUNS)) return [];
  const files = (await readdir(RUNS)).filter((f) => f.endsWith(".json"));
  const runs = await Promise.all(files.map(async (f) => JSON.parse(await readFile(path.join(RUNS, f), "utf-8")) as Run));
  return runs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getRun(id: string): Promise<Run | null> {
  if (!/^run_[a-z0-9_]+$/i.test(id) || !existsSync(runFile(id))) return null;
  return JSON.parse(await readFile(runFile(id), "utf-8"));
}

// One lock per process for every write of a run file (the runner and the API change the same runs).
const lockHolder = globalThis as typeof globalThis & { __eduqaRunLock?: { p: Promise<void> } };
const lock = (lockHolder.__eduqaRunLock ||= { p: Promise.resolve() });
function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const result = lock.p.then(fn, fn);
  lock.p = result.then(() => undefined, () => undefined);
  return result;
}

/** Read-modify-write of one run, under the lock. */
async function changeRun(id: string, fn: (run: Run) => void | Promise<void>): Promise<Run | null> {
  return withLock(async () => {
    const run = await getRun(id);
    if (!run) return null;
    await fn(run);
    // A name sent in a non-UTF-8 request arrives with U+FFFD in place of the accents.
    if (run.name.includes("�") && run.name.replace(/�/g, "") === DEFAULT_RUN_NAME.replace(/[^\x00-\x7f]/g, "")) run.name = DEFAULT_RUN_NAME;
    run.updatedAt = new Date().toISOString();
    run.log = run.log.slice(-300);
    await writeAtomic(runFile(id), run);
    return run;
  });
}

function itemFor(unit: EduqaUnit, action: ItemAction, extra: Partial<RunItem> = {}): RunItem {
  return {
    unit: unit.id,
    action,
    label: `${unit.subject}${unit.officialCode ? ` (${unit.officialCode})` : ""} · ${unit.year}${unit.phase ? ` · ${phaseText(unit.phase)}` : ""}${unit.component ? ` · componente ${unit.component}` : ""}`,
    grade: unit.grade,
    year: unit.year,
    priority: unit.priority,
    status: "pending",
    attempts: 0,
    replaces: [],
    papers: unit.papers.map((p) => p.url),
    criteria: unit.criteria?.url,
    ...extra,
  };
}

function phaseText(phase: string): string {
  return phase === "ee" ? "época especial" : phase === "1c2" ? "1.ª fase, 2.ª chamada" : `${phase}.ª fase`;
}

/**
 * Audit the system against the archive, clear the redundant duplicates (backed up) and create the run with
 * every prova that is missing or needs fixing. A run with the same name that is not finished is returned instead.
 */
const createHolder = globalThis as typeof globalThis & { __eduqaCreate?: { p: Promise<unknown> } };
const createLock = (createHolder.__eduqaCreate ||= { p: Promise.resolve() });

export interface CreateRunOptions {
  parallel?: number;
  maxAttempts?: number;
  /** Plan only these provas (unit ids), e.g. the ones just published on eduqa.pt (sync.ts). */
  onlyUnits?: string[];
  /** Back up and remove redundant duplicates first (default true; the automatic runs leave that to a person). */
  archiveDuplicates?: boolean;
  /** At most this many items; the rest are planned by a later run. */
  maxItems?: number;
}

export function createRun(name = DEFAULT_RUN_NAME, opts: CreateRunOptions = {}): Promise<{ run: Run; created: boolean }> {
  // One creation at a time: two clicks must not plan (and pay for) the same provas twice.
  const result = createLock.p.then(() => createRunNow(name, opts), () => createRunNow(name, opts));
  createLock.p = result.catch(() => undefined);
  return result;
}

async function createRunNow(name: string, opts: CreateRunOptions): Promise<{ run: Run; created: boolean }> {
  const runs = await listRuns();
  const open = runs.find((r) => r.name === name && r.state !== "done");
  if (open) {
    if (open.state === "paused") await setRunState(open.id, "running");
    startRunner();
    return { run: (await getRun(open.id))!, created: false };
  }

  const catalog = await loadCatalog();
  // Digital provas already in the system (the PDF is only a link): out of the queue, recorded with the reason.
  const digitalJobs = await markDigitalJobs();
  let existing = await analyzeExisting(true);
  for (const e of existing) if (e.ident && digitalJobs.includes(e.job.id)) await recordDigital(e.ident.unitId, DIGITAL_REASON, e.job.sourceUrl);
  const digital = await loadDigital();

  // Duplicates: keep the best copy of each prova/version, back up and remove the rest.
  const duplicates = findDuplicates(existing);
  const redundant = opts.archiveDuplicates === false ? [] : duplicates.flatMap((d) => d.redundant);
  const backupDir = await archiveJobs(redundant, "Duplicados: outra cópia da mesma prova e versão foi preservada.");
  if (redundant.length) existing = await analyzeExisting(true);

  // Provas another unfinished run already has: left to that run.
  const elsewhere = new Set(runs.filter((r) => r.state !== "done").flatMap((r) => r.items.filter((i) => !FINAL.includes(i.status)).map((i) => i.unit)));

  const byUnit = new Map<string, ExistingExam[]>();
  for (const e of existing) if (e.ident) (byUnit.get(e.ident.unitId) || byUnit.set(e.ident.unitId, []).get(e.ident.unitId)!).push(e);

  let items: RunItem[] = [];
  let excludedOtherRun = 0;
  const only = opts.onlyUnits ? new Set(opts.onlyUnits) : null;
  for (const unit of catalog.units) {
    if (only && !only.has(unit.id)) continue;
    if (unit.skip || unit.digitalUrl || digital[unit.id]) continue;
    if (elsewhere.has(unit.id)) {
      excludedOtherRun++;
      continue;
    }
    const mine = (byUnit.get(unit.id) || []).sort(rankExisting);
    const best = mine[0];
    // A copy still being processed decides on its own: nothing is planned for its prova meanwhile.
    if (mine.some((e) => e.state === "in_progress")) continue;
    if (!best) {
      items.push(itemFor(unit, "import"));
    } else if (best.state === "validated") {
      continue;
    } else if (best.state === "review") {
      if (best.ident?.partialCaderno && unit.papers.length > 1) {
        items.push(itemFor(unit, "reimport", { replaces: mine.map((e) => e.job.id), reason: "Só tinha um dos cadernos." }));
      } else if (best.criteriaProblem && unit.criteria && !best.job.eduqa?.criteriaSha256) {
        const criteria = best.ident?.version === "2" && unit.criteriaV2 ? unit.criteriaV2.url : unit.criteria.url;
        items.push(itemFor(unit, "fix-criteria", { jobId: best.job.id, papers: [], criteria, reason: best.validation?.issues.join(" ") }));
      }
    } else {
      // failed / no output: a fresh import from the official PDF replaces the broken records.
      items.push(itemFor(unit, "reimport", { replaces: mine.map((e) => e.job.id), reason: best.job.error || "Sem resultado." }));
    }
  }
  items.sort((a, b) => a.priority - b.priority);
  if (opts.maxItems && opts.maxItems > 0) items = items.slice(0, opts.maxItems);

  const now = new Date().toISOString();
  const run: Run = {
    id: `run_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    name,
    createdAt: now,
    updatedAt: now,
    state: "running",
    parallel: Math.max(1, Math.min(12, opts.parallel || Number(process.env.EDUQA_RUN_PARALLEL) || 4)),
    maxAttempts: Math.max(1, Math.min(5, opts.maxAttempts || 2)),
    items,
    audit: {
      at: now,
      catalogUnits: catalog.units.length,
      catalogDocuments: catalog.documents,
      existingJobs: existing.length + redundant.length,
      duplicates,
      archivedDuplicates: redundant,
      backupDir,
      excludedOtherRun,
    },
    log: [{ at: now, msg: `Run criada: ${items.length} provas (${redundant.length} duplicados arquivados em ${backupDir || "—"}; ${digitalJobs.length} provas digitais marcadas).` }],
  };
  // A targeted run with nothing to do is not saved (the automatic checks would otherwise leave empty runs).
  if (only && !items.length) return { run, created: false };
  await writeAtomic(runFile(run.id), run);
  startRunner();
  return { run, created: true };
}

/** How many items of the run may be in flight at once (1–32). */
export async function setRunParallel(id: string, parallel: number): Promise<Run | null> {
  const n = Math.max(1, Math.min(32, Math.round(parallel)));
  return changeRun(id, (r) => {
    r.parallel = n;
    if (r.state === "running") setPipelineConcurrency(n);
    r.log.push({ at: new Date().toISOString(), msg: `Paralelismo: ${n}.` });
  });
}

export async function setRunState(id: string, state: "running" | "paused"): Promise<Run | null> {
  const run = await changeRun(id, (r) => {
    if (r.state === "done") return;
    r.state = state;
    r.log.push({ at: new Date().toISOString(), msg: state === "paused" ? "Pausada." : "Retomada." });
  });
  if (state === "running") startRunner();
  return run;
}

// ───────────────────────── runner ─────────────────────────

type RunnerState = { timer?: ReturnType<typeof setInterval>; busy: boolean; recovered: Set<string>; starting: Set<string>; tick?: () => Promise<void> };
const rg = globalThis as typeof globalThis & { __eduqaRunner?: RunnerState };
const runner: RunnerState = (rg.__eduqaRunner ||= { busy: false, recovered: new Set(), starting: new Set() });

/** Start the background loop (idempotent): every few seconds it syncs and tops up every running run. */
export function startRunner() {
  if (runner.timer) return;
  // The timer calls whatever `tick` the latest load of this module registered (below), so a reloaded module (dev
  // hot reload) never leaves the loop running old code.
  runner.timer = setInterval(() => void runner.tick?.(), 10_000);
  void tick();
}

async function tick() {
  if (runner.busy) return;
  runner.busy = true;
  try {
    const runs = await listRuns();
    // The queue processes as many exams at once as the busiest running run asks for (kept across restarts).
    setPipelineConcurrency(Math.max(0, ...runs.filter((r) => r.state === "running").map((r) => r.parallel)));
    for (const run of runs) {
      if (run.state === "done") continue;
      await recover(run.id);
      await syncRun(run.id);
      if (run.state === "running") await topUp(run.id);
    }
  } catch (err) {
    console.warn("[EduQA] runner:", err);
  } finally {
    runner.busy = false;
  }
}
runner.tick = tick;

/** After a restart, work that lived only in memory (a download, a criteria run) starts again. */
async function recover(id: string) {
  if (runner.recovered.has(id)) return;
  runner.recovered.add(id);
  await changeRun(id, (run) => {
    for (const item of run.items) {
      if ((item.status === "downloading" || item.status === "criteria") && !runner.starting.has(item.unit)) {
        item.status = "pending";
        run.log.push({ at: new Date().toISOString(), msg: `Retomada após reinício: ${item.label}` });
      }
    }
  });
}

const log = (run: Run, msg: string) => run.log.push({ at: new Date().toISOString(), msg });

/** Follow the exams of the run through the pipeline and settle the ones that finished. */
const ORPHAN_GRACE_MS = 3 * 60_000;
const MAX_REQUEUES = 3;

async function syncRun(id: string) {
  const jobs = new Map((await getJobs()).map((j) => [j.id, j]));
  const finished: { item: RunItem; job: ExamJob }[] = [];
  await changeRun(id, (run) => {
    for (const item of run.items) {
      if (!(item.status === "queued" || item.status === "processing") || !item.jobId) continue;
      const job = jobs.get(item.jobId);
      if (!job) {
        item.status = "failed";
        item.reason = "O registo da prova foi apagado durante o processamento.";
        item.finishedAt = new Date().toISOString();
        continue;
      }
      if (isInPipeline(job.id)) {
        if (job.status === "processing") item.status = "processing";
        continue;
      }
      // Waiting or running according to the job, but not in this server's queue: nothing will ever finish it.
      // After a grace period (a job is created just before it is enqueued) it goes back to the queue, a few times.
      // Only once the queue has recovered after a restart: until then the jobs it is re-enqueueing look orphaned too.
      if (isQueueRecovered() && (job.status === "queued" || job.status === "processing") && Date.now() - Date.parse(job.updatedAt) > ORPHAN_GRACE_MS) {
        item.requeues = (item.requeues || 0) + 1;
        if (item.requeues > MAX_REQUEUES) {
          item.status = "failed";
          item.reason = "A prova ficou parada fora da fila várias vezes.";
          item.finishedAt = new Date().toISOString();
          log(run, `Falhou: ${item.label} — ${item.reason}`);
        } else {
          item.status = "queued";
          log(run, `Prova parada fora da fila, volta à fila (${item.requeues}/${MAX_REQUEUES}): ${item.label}`);
          void retryJob(job);
        }
        continue;
      }
      if (job.status === "error") {
        if (item.attempts < run.maxAttempts) {
          item.attempts++;
          item.status = "queued";
          log(run, `Nova tentativa (${item.attempts}/${run.maxAttempts}): ${item.label} — ${job.error || "erro"}`);
          void retryJob(job);
        } else {
          item.status = "failed";
          item.reason = job.error || "O pipeline falhou.";
          item.finishedAt = new Date().toISOString();
          item.costUsd = cost(job);
          log(run, `Falhou: ${item.label} — ${item.reason}`);
        }
      } else if (job.status === "completed" || job.status === "completed_with_warnings") {
        finished.push({ item, job });
      }
    }
  });

  // A restart between the extraction and the criteria step leaves exams without criteria: build them now, several
  // at once (one by one, a restart with dozens of them in flight held the whole run for half an hour).
  const parallel = (await getRun(id))?.parallel || 4;
  const missing = finished.filter(({ job }) =>
    !existsSync(path.join(OUTPUT, `${job.id}.criteria.json`)) && !job.criteriaError && job.criteriaPdfPath && existsSync(job.criteriaPdfPath));
  for (let i = 0; i < missing.length; i += parallel) {
    await Promise.all(missing.slice(i, i + parallel).map(async ({ job }) => {
      const r = await runCriteria(job.id, { pdfPath: job.criteriaPdfPath! }).catch((e) => ({ success: false, error: String(e) }));
      await updateJob(job.id, { criteriaError: r.success ? undefined : ("error" in r && r.error) || "Critérios falharam" });
    }));
  }
  for (const { item, job } of finished) {
    const v = validateJob(job.id);
    await changeRun(id, (run) => {
      const it = run.items.find((i) => i.unit === item.unit);
      if (!it) return;
      it.status = v.ok ? "done" : "review";
      it.issues = v.issues;
      it.questions = v.questions;
      it.costUsd = cost(job);
      it.finishedAt = new Date().toISOString();
      log(run, `${v.ok ? "Concluída" : "Para revisão"}: ${it.label} (${v.questions} exercícios)`);
    });
    // The fresh copy replaces the broken ones (backed up), unless it came out worse than what was there.
    if (item.replaces.length) {
      const all = new Map((await getJobs()).map((j) => [j.id, j]));
      const old = item.replaces.filter((oid) => all.has(oid) && !isInPipeline(oid));
      const better = old.every((oid) => {
        const o = all.get(oid)!;
        return !(o.status === "completed" || o.status === "completed_with_warnings") || validateJob(oid).questions <= v.questions;
      });
      if (better) await archiveJobs(old, `Substituída pela prova do arquivo EduQA (${item.unit}).`);
    }
  }

  await changeRun(id, (run) => {
    if (run.state !== "done" && run.items.every((i) => FINAL.includes(i.status))) {
      run.state = "done";
      log(run, "Run terminada.");
    }
  });
}

function cost(job: ExamJob): number {
  const usage = readJson(path.join(DATA, "usage", `${job.id}.json`));
  const fromUsage = Number(usage?.costUsd || 0);
  return Math.max(fromUsage, Number((job.tokenUsage as { costUsd?: number } | undefined)?.costUsd || 0));
}

function validateJob(id: string): Validation {
  const exam = readJson(path.join(OUTPUT, `${id}.json`));
  if (!exam) return { ok: false, questions: 0, issues: ["Sem resultado do pipeline."] };
  return validateExam(exam, readJson(path.join(OUTPUT, `${id}.criteria.json`)), (rel) => existsSync(path.join(OUTPUT, id, rel)));
}

async function retryJob(job: ExamJob) {
  const pdfPath = path.join(UPLOADS, `${job.id}.pdf`);
  if (!existsSync(pdfPath)) {
    // Without its PDF the job can never run: an error with the real reason (the run then retries or fails it).
    await updateJob(job.id, { status: "error", error: "O PDF da prova já não existe em data/uploads." });
    return;
  }
  await updateJob(job.id, { status: "queued", error: undefined });
  enqueuePipeline({ examId: job.id, pdfPath, sourceUrl: job.sourceUrl, criteriaPdfPath: job.criteriaPdfPath });
}

/** Start pending items until `parallel` of them are in flight. */
async function topUp(id: string) {
  const picked: RunItem[] = [];
  await changeRun(id, (run) => {
    if (run.state !== "running") return;
    let free = run.parallel - run.items.filter((i) => IN_FLIGHT.includes(i.status)).length;
    for (const item of run.items) {
      if (free <= 0) break;
      if (item.status !== "pending") continue;
      item.status = item.action === "fix-criteria" ? "criteria" : "downloading";
      item.startedAt = new Date().toISOString();
      picked.push({ ...item });
      runner.starting.add(item.unit);
      free--;
    }
  });
  for (const item of picked) {
    void startItem(id, item).finally(() => runner.starting.delete(item.unit));
  }
}

async function startItem(runId: string, item: RunItem) {
  try {
    if (item.action === "fix-criteria") await fixCriteria(runId, item);
    else await importItem(runId, item);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await changeRun(runId, (run) => {
      const it = run.items.find((i) => i.unit === item.unit);
      if (!it) return;
      it.attempts++;
      if (it.attempts < run.maxAttempts) {
        it.status = "pending";
        log(run, `Erro (${it.attempts}/${run.maxAttempts}), volta à fila: ${it.label} — ${msg}`);
      } else {
        it.status = "failed";
        it.reason = msg;
        it.finishedAt = new Date().toISOString();
        log(run, `Falhou: ${it.label} — ${msg}`);
      }
    });
  }
}

/** An official PDF: allowed hosts only, retries with backoff (429/Retry-After), checked by its bytes. */
async function download(url: string): Promise<Buffer> {
  const res = await safeFetch(url, { timeoutMs: 180_000, retries: 2, maxBytes: 150 * 1024 * 1024 });
  const b = res.body || Buffer.alloc(0);
  const problem = pdfProblem(b);
  if (problem) throw new Error(`${problem} (${url})`);
  return b;
}

/** Caderno 1 + Caderno 2 → one PDF (pipeline/scripts/merge_pdfs.py). */
function mergePdfs(out: string, inputs: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.UV_PATH || "uv", ["run", "python", "-X", "utf8", "scripts/merge_pdfs.py", out, ...inputs], {
      cwd: path.join(process.cwd(), "pipeline"),
      env: { ...process.env },
    });
    let err = "";
    child.stderr.on("data", (d) => (err += d.toString()));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`Falha a juntar os cadernos: ${err.trim().slice(-300)}`))));
  });
}

let hashCache: { at: number; bySha: Map<string, string> } | null = null;

async function importItem(runId: string, item: RunItem) {
  const catalog = await loadCatalog();
  const unit = catalog.units.find((u) => u.id === item.unit);
  if (!unit || !unit.papers.length) throw new Error("A prova já não está no catálogo do arquivo.");

  const examId = `exam_${Date.now()}_eduqa_${Math.random().toString(36).slice(2, 8)}`;
  await mkdir(path.join(UPLOADS, "criteria"), { recursive: true });
  const pdfPath = path.join(UPLOADS, `${examId}.pdf`);

  const parts = [];
  for (const p of unit.papers) parts.push(await download(p.url));
  if (parts.some((b) => isLinkOnlyPdf(b))) {
    await recordDigital(item.unit, DIGITAL_REASON, unit.papers[0].url);
    await settle(runId, item.unit, "skipped", DIGITAL_REASON);
    return;
  }
  if (parts.length > 1) {
    const tmp = parts.map((_, i) => path.join(UPLOADS, `${examId}_parte${i + 1}.pdf`));
    await Promise.all(parts.map((b, i) => writeFile(tmp[i], b)));
    try {
      await mergePdfs(pdfPath, tmp);
    } finally {
      await Promise.all(tmp.map((t) => rm(t, { force: true })));
    }
  } else {
    await writeFile(pdfPath, parts[0]);
  }
  const bytes = await readFile(pdfPath);
  const hash = sha256(bytes);

  // The same PDF is already in the system (and not one of the copies this item replaces): nothing to process.
  if (!hashCache || Date.now() - hashCache.at > 10 * 60_000) hashCache = { at: Date.now(), bySha: await hashExistingPdfs() };
  const twin = hashCache.bySha.get(hash);
  if (twin && !item.replaces.includes(twin)) {
    const job = (await getJobs()).find((j) => j.id === twin);
    if (job && job.status !== "error") {
      await rm(pdfPath, { force: true });
      await settle(runId, item.unit, "skipped", `Duplicado: o mesmo PDF já está no sistema (${twin}).`);
      return;
    }
  }

  let criteriaPdfPath: string | undefined;
  if (unit.criteria) {
    try {
      criteriaPdfPath = path.join(UPLOADS, "criteria", `${examId}_eduqa.pdf`);
      await writeFile(criteriaPdfPath, await download(unit.criteria.url));
    } catch {
      criteriaPdfPath = undefined;
    }
  }

  const now = new Date().toISOString();
  const phase = (unit.phase || undefined) as ExamPhase | undefined;
  const job: ExamJob = {
    id: examId,
    filename: `${unit.year}${unit.phase ? ` ${phaseText(unit.phase)}` : ""} · ${unit.subject}${unit.officialCode ? ` ${unit.officialCode}` : ""} · ${unit.papers.map((p) => p.key.split("/").pop()).join(" + ")}`,
    status: "queued",
    createdAt: now,
    updatedAt: now,
    sourceUrl: unit.papers[0].url,
    batchId: runId,
    examYear: unit.year,
    schoolYear: unit.grade,
    examPhase: phase,
    examVersion: "1",
    subjectName: unit.subject,
    criteriaPdfPath,
    eduqa: {
      unit: unit.id,
      siteCode: unit.siteCode,
      kind: unit.kind,
      papers: unit.papers.map((p) => p.url),
      criteria: unit.criteria?.url,
      sha256: hash,
      runId,
    },
  };
  await createJob(job);
  hashCache.bySha.set(hash, examId);
  enqueuePipeline({
    examId,
    pdfPath,
    sourceUrl: job.sourceUrl,
    criteriaPdfPath,
    overrides: { year: unit.year, phase, version: "1", siteCode: unit.siteCode, schoolYear: unit.grade, subject: unit.subject },
  });
  await changeRun(runId, (run) => {
    const it = run.items.find((i) => i.unit === item.unit);
    if (!it) return;
    it.jobId = examId;
    it.sha256 = hash;
    it.status = "queued";
    if (!criteriaPdfPath && unit.criteria) log(run, `Critérios não descarregados (o pipeline tenta encontrá-los): ${it.label}`);
  });
}

/** Rebuild an exam's criteria from the official PDF; the previous criteria come back if the new ones are worse. */
async function fixCriteria(runId: string, item: RunItem) {
  if (!item.jobId || !item.criteria) throw new Error("Sem prova ou sem critérios oficiais.");
  const job = (await getJobs()).find((j) => j.id === item.jobId);
  if (!job) throw new Error("A prova já não existe no sistema.");
  // Being (re)processed right now: its files would be written twice at once.
  if (isInPipeline(job.id) || job.status === "queued" || job.status === "processing") throw new Error("A prova está a ser processada; tenta-se mais tarde.");
  const before = validateJob(job.id);

  const bytes = await download(item.criteria);
  const hash = sha256(bytes);
  const pdf = path.join(UPLOADS, "criteria", `${job.id}_eduqa.pdf`);
  await mkdir(path.dirname(pdf), { recursive: true });
  await writeFile(pdf, bytes);

  // The criteria step rewrites both files (criteria, and the exam's points corrected from them): back up both.
  const critFile = path.join(OUTPUT, `${job.id}.criteria.json`);
  const examFile = path.join(OUTPUT, `${job.id}.json`);
  const backupDir = path.join(DIR, "criteria-backup", job.id);
  await mkdir(backupDir, { recursive: true });
  const hadCriteria = existsSync(critFile);
  if (hadCriteria) await copyFile(critFile, path.join(backupDir, "criteria.json"));
  await copyFile(examFile, path.join(backupDir, "exam.json"));

  const result = await runCriteria(job.id, { pdfPath: pdf });
  let after = validateJob(job.id);
  const worse = !result.success || after.issues.length > before.issues.length;
  if (worse) {
    await copyFile(path.join(backupDir, "exam.json"), examFile);
    if (hadCriteria) await copyFile(path.join(backupDir, "criteria.json"), critFile);
    else await rm(critFile, { force: true });
    after = before;
  }
  await updateJob(job.id, {
    criteriaPdfPath: worse ? job.criteriaPdfPath : pdf,
    criteriaError: result.success ? undefined : result.error,
    eduqa: { ...(job.eduqa || { unit: item.unit, siteCode: "", kind: "", papers: [] }), criteria: item.criteria, criteriaSha256: hash },
  });
  existingCache = null;
  await changeRun(runId, (run) => {
    const it = run.items.find((i) => i.unit === item.unit);
    if (!it) return;
    it.status = after.ok ? "done" : "review";
    it.issues = after.issues;
    it.questions = after.questions;
    it.finishedAt = new Date().toISOString();
    if (!result.success) it.reason = `Critérios oficiais rejeitados: ${result.error}`;
    log(run, `${after.ok ? "Critérios corrigidos" : worse ? "Critérios oficiais não melhoraram; ficam os anteriores" : "Critérios refeitos, ainda para revisão"}: ${it.label}`);
  });
}

async function settle(runId: string, unit: string, status: ItemStatus, reason: string) {
  await changeRun(runId, (run) => {
    const it = run.items.find((i) => i.unit === unit);
    if (!it) return;
    it.status = status;
    it.reason = reason;
    it.finishedAt = new Date().toISOString();
    log(run, `${status === "skipped" ? "Ignorada" : status}: ${it.label} — ${reason}`);
  });
}

// ───────────────────────── report ─────────────────────────

export interface GradeReport {
  grade: string;
  catalog: number;
  processable: number;
  digital: number;
  notProcessable: number;
  inSystem: number;
  preserved: number;
  covered: number;
  coveragePct: number;
  existingJobs: number;
  existingReview: number;
  existingFailed: number;
  onlyInSystem: number;
  exercises: number;
  run: Record<ItemStatus, number> & { toImport: number; toFix: number };
}

export interface Report {
  generatedAt: string;
  catalogFetchedAt: string;
  run?: Pick<Run, "id" | "name" | "state" | "createdAt" | "updatedAt" | "parallel" | "maxAttempts"> & {
    audit: Omit<RunAudit, "duplicates"> & { duplicateGroups: number };
    costUsd: number;
    estimatedCostUsd: number;
    log: Run["log"];
    items: RunItem[];
  };
  totals: GradeReport;
  grades: GradeReport[];
}

const STATUSES: ItemStatus[] = ["pending", "downloading", "queued", "processing", "criteria", "done", "review", "failed", "skipped"];

function emptyGrade(grade: string): GradeReport {
  const run = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<ItemStatus, number>;
  return {
    grade, catalog: 0, processable: 0, digital: 0, notProcessable: 0, inSystem: 0, preserved: 0, covered: 0, coveragePct: 0,
    existingJobs: 0, existingReview: 0, existingFailed: 0, onlyInSystem: 0, exercises: 0,
    run: { ...run, toImport: 0, toFix: 0 },
  };
}

/** Progress of the import, globally and per ano de escolaridade. */
export async function buildReport(runId?: string): Promise<Report> {
  const catalog = await loadCatalog();
  const existing = await analyzeExisting();
  const digital = await loadDigital();
  const run = runId ? await getRun(runId) : (await listRuns())[0] || null;
  const grades = new Map<string, GradeReport>();
  const g = (grade: string) => grades.get(grade) || grades.set(grade, emptyGrade(grade)).get(grade)!;

  const unitIds = new Set(catalog.units.map((u) => u.id));
  const okByUnit = new Map<string, ExistingExam>();
  for (const e of existing) {
    const r = g(e.ident?.grade || e.job.schoolYear || "?");
    r.existingJobs++;
    if (e.state === "review") r.existingReview++;
    if (e.state === "failed" || e.state === "no_output") r.existingFailed++;
    if (e.validation) r.exercises += e.validation.questions;
    if (e.ident && !unitIds.has(e.ident.unitId)) r.onlyInSystem++;
    if (e.ident && (e.state === "validated" || e.state === "review")) {
      const cur = okByUnit.get(e.ident.unitId);
      if (!cur || rankExisting(e, cur) < 0) okByUnit.set(e.ident.unitId, e);
    }
  }
  for (const u of catalog.units) {
    const r = g(u.grade);
    r.catalog++;
    if (u.skip) r.notProcessable++;
    else if (u.digitalUrl || digital[u.id]) r.digital++;
    else r.processable++;
    const have = okByUnit.get(u.id);
    if (have) {
      r.inSystem++;
      if (have.state === "validated") r.preserved++;
      if (!u.skip && !u.digitalUrl) r.covered++;
    }
  }
  if (run) {
    for (const it of run.items) {
      const r = g(it.grade);
      r.run[it.status]++;
      if (it.status === "pending") (it.action === "fix-criteria" ? r.run.toFix++ : r.run.toImport++);
    }
  }

  const order = ["12", "11", "10", "9", "8", "7", "6", "5", "4", "3", "2", "1", "?"];
  const list = [...grades.values()].sort((a, b) => order.indexOf(a.grade) - order.indexOf(b.grade));
  const totals = emptyGrade("total");
  for (const r of list) {
    r.coveragePct = r.processable ? Math.round((1000 * r.covered) / r.processable) / 10 : 0;
    for (const k of Object.keys(r) as (keyof GradeReport)[]) {
      if (k === "grade" || k === "coveragePct") continue;
      if (k === "run") for (const s of Object.keys(r.run) as (keyof GradeReport["run"])[]) totals.run[s] += r.run[s];
      else (totals[k] as number) += r[k] as number;
    }
  }
  totals.coveragePct = totals.processable ? Math.round((1000 * totals.covered) / totals.processable) / 10 : 0;

  let runPart: Report["run"];
  if (run) {
    const costs = existing.map((e) => cost(e.job)).filter((c) => c > 0);
    const avg = costs.length ? costs.reduce((a, b) => a + b, 0) / costs.length : 0.005;
    const left = run.items.filter((i) => !FINAL.includes(i.status) && i.action !== "fix-criteria").length;
    const fixes = run.items.filter((i) => !FINAL.includes(i.status) && i.action === "fix-criteria").length;
    const { duplicates, ...audit } = run.audit;
    runPart = {
      id: run.id, name: run.name, state: run.state, createdAt: run.createdAt, updatedAt: run.updatedAt,
      parallel: run.parallel, maxAttempts: run.maxAttempts,
      audit: { ...audit, duplicateGroups: duplicates.length },
      costUsd: Math.round(run.items.reduce((a, i) => a + (i.costUsd || 0), 0) * 10000) / 10000,
      estimatedCostUsd: Math.round((left * avg + fixes * avg * 0.3) * 100) / 100,
      log: run.log.slice(-60),
      items: run.items,
    };
  }
  return { generatedAt: new Date().toISOString(), catalogFetchedAt: catalog.fetchedAt, run: runPart, totals, grades: list };
}
