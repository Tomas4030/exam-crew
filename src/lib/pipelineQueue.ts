import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync } from "fs";
import path from "path";
import { runPipeline } from "@/lib/process";
import { runCriteria } from "@/lib/criteriaProcess";
import { getJobs, updateJob } from "@/lib/storage";
import { compressExamImagesInBackground } from "@/lib/siteExport/images";
import type { ExamPhase } from "@/lib/types";

type QueueItem = {
  examId: string;
  pdfPath: string;
  sourceUrl?: string;
  /** Criteria PDF uploaded by the user (the IAVE site may be down); used instead of downloading. */
  criteriaPdfPath?: string;
  /** Year / phase / version declared on a set upload, written into the exam metadata before the criteria run. */
  overrides?: QueueOverrides;
};

export type QueueOverrides = {
  year?: string;
  phase?: ExamPhase;
  version?: '1' | '2';
  /** Official identity from the EduQA archive: the site and the classifier read these from the metadata. */
  siteCode?: string;
  schoolYear?: string;
  subject?: string;
};

const DATA_DIR = path.join(process.cwd(), "data");
const QUEUE_FILE = path.join(DATA_DIR, "queue.json");

// Next.js (dev) bundles each route on its own, so module-level state would give every route its own queue,
// all overwriting data/queue.json (items were lost that way). Keep one queue per server process on globalThis.
// `recovery` is the one startup-recovery run; runNext waits for it, so nothing is dequeued while it is still
// deciding which jobs are orphaned (otherwise a job dequeued meanwhile could be re-enqueued and run twice).
type QueueState = { queue: QueueItem[]; active: number; recovery?: Promise<void>; running?: Set<string>; concurrency?: number; recovered?: boolean };
const g = globalThis as typeof globalThis & { __examCrewQueue?: QueueState };
const state: QueueState = (g.__examCrewQueue ||= { queue: [], active: 0 });
// Exams whose run (extraction + automatic criteria) is still going: the job status turns "completed" before the
// criteria step, so callers that wait for the whole run (EduQA runs) look here.
const running: Set<string> = (state.running ||= new Set());

/** True while the exam is waiting in the queue or its run (criteria included) has not finished. */
export function isInPipeline(examId: string): boolean {
  return running.has(examId) || queue.some((q) => q.examId === examId);
}
const queue = state.queue;
// Exams run in parallel: each run is bound by model API latency, not local CPU.
const DEFAULT_CONCURRENCY = Math.max(1, Number(process.env.PIPELINE_CONCURRENCY) || 6);
const concurrency = () => state.concurrency || DEFAULT_CONCURRENCY;

/** Exams processed at once (1–24): an EduQA run raises it to its own parallelism, never below the default. */
export function setPipelineConcurrency(n: number) {
  state.concurrency = Math.max(DEFAULT_CONCURRENCY, Math.min(24, Math.round(n)));
  void runNext();
}

function persistQueue() {
  try {
    mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${QUEUE_FILE}.tmp`;
    writeFileSync(tmp, JSON.stringify(queue, null, 2));
    renameSync(tmp, QUEUE_FILE);
  } catch (err) {
    console.warn("[Queue] Failed to persist queue:", err);
  }
}

/**
 * Crash recovery, run once per server start:
 *  1. Reload any queued items persisted before the restart.
 *  2. Jobs stuck in "processing" (the run died with the server), or left "queued" without being in the
 *     queue, are re-enqueued when their PDF still exists, otherwise marked as error.
 */
function recoverOnStartup(): Promise<void> {
  // Next.js (dev) also loads server modules in short-lived helper processes (jest-worker). They must never
  // recover: the jobs "processing" there are running in the real server, and re-enqueueing them started a second
  // copy that died with the helper and left the job stuck, while both processes wrote data/jobs.json.
  if (process.env.JEST_WORKER_ID) return (state.recovery ||= Promise.resolve());
  return (state.recovery ||= recover().finally(() => { state.recovered = true; }));
}

/** Server start (instrumentation.ts): recover the queue left by the previous run and start processing it. */
export function startQueue() {
  void runNext();
}

async function recover() {
  try {
    if (existsSync(QUEUE_FILE)) {
      const saved: QueueItem[] = JSON.parse(readFileSync(QUEUE_FILE, "utf-8"));
      for (const item of saved) {
        if (!queue.some((q) => q.examId === item.examId)) queue.push(item);
      }
    }
  } catch (err) {
    console.warn("[Queue] Failed to reload persisted queue:", err);
  }

  try {
    const jobs = await getJobs();
    for (const job of jobs) {
      if (job.status !== "processing" && job.status !== "queued") continue;
      if (queue.some((q) => q.examId === job.id)) continue;
      const pdfPath = path.join(DATA_DIR, "uploads", `${job.id}.pdf`);
      if (existsSync(pdfPath)) {
        console.log(`[Queue] Re-enqueueing orphaned job ${job.id} after restart`);
        await updateJob(job.id, { status: "queued" });
        queue.push({ examId: job.id, pdfPath, sourceUrl: job.sourceUrl });
      } else {
        console.warn(`[Queue] Orphaned job ${job.id} has no PDF — marking as error`);
        await updateJob(job.id, {
          status: "error",
          error: "Processamento interrompido por reinício do servidor (PDF original não encontrado).",
        });
      }
    }
  } catch (err) {
    console.warn("[Queue] Orphan recovery failed:", err);
  }

  persistQueue();
}

// A recovery started by an older load of this module (dev hot reload) still marks itself as finished.
if (state.recovery && state.recovered === undefined) void state.recovery.finally(() => { state.recovered = true; });

/** True once the startup recovery has put the jobs left by the previous run back in the queue. */
export function isQueueRecovered(): boolean {
  return state.recovered === true;
}

export function enqueuePipeline(item: QueueItem) {
  // Already waiting or running: a second copy would run over the same output files.
  if (isInPipeline(item.examId)) return;
  queue.push(item);
  persistQueue();
  void runNext();
}

/** Drop queued items for exams that were deleted in the UI. */
export function removeFromQueue(examIds: string[]): number {
  const ids = new Set(examIds);
  let removed = 0;
  for (let i = queue.length - 1; i >= 0; i--) {
    if (ids.has(queue[i].examId)) {
      queue.splice(i, 1);
      removed++;
    }
  }
  if (removed > 0) persistQueue();
  return removed;
}

export function getQueueState() {
  return { running: state.active > 0, queued: queue.map((i) => i.examId) };
}

async function runNext() {
  await recoverOnStartup();
  while (state.active < concurrency() && queue.length > 0) {
    const item = queue.shift()!;
    persistQueue();
    state.active++;
    running.add(item.examId);
    void processItem(item).finally(() => {
      running.delete(item.examId);
      state.active--;
      void runNext();
    });
  }
}

async function processItem(item: QueueItem) {
  // The exam (and its PDF) may have been deleted while waiting in the queue.
  if (!existsSync(item.pdfPath)) {
    console.warn(`[Queue] Skipping ${item.examId}: PDF no longer exists (exam deleted?)`);
    return;
  }
  const startedAt = new Date().toISOString();
  await updateJob(item.examId, { status: "processing", startedAt });
  const result = await runPipeline(item.pdfPath, item.examId, item.sourceUrl);
  const completedAt = new Date().toISOString();
  const durationMs = Math.max(0, new Date(completedAt).getTime() - new Date(startedAt).getTime());
  await updateJob(item.examId, result.success
    ? {
        status: result.status || "completed",
        completedAt,
        durationMs,
        tokenUsage: result.tokenUsage,
      }
    : {
        status: "error",
        error: result.error || "Pipeline failed",
        completedAt,
        durationMs,
      }
  );

  // Auto-build the official criteria right after a successful exam run, so the
  // Critérios badge/panel is populated without the user opening the exam.
  // Failures never block the queue; one retry covers transient network/model
  // errors, and a final failure is stored on the job so the list shows it.
  if (result.success) {
    // Light WebP copies of the images for the public site, made now rather than at export time.
    compressExamImagesInBackground(item.examId);
    // The job record is the source of truth, so restarts and reprocessing keep the declared values.
    const job = (await getJobs()).find((j) => j.id === item.examId);
    const overrides = item.overrides || (job && {
      year: job.examYear, phase: job.examPhase, version: job.examVersion,
      siteCode: job.eduqa?.siteCode, schoolYear: job.eduqa ? job.schoolYear : undefined, subject: job.eduqa ? job.subjectName : undefined,
    });
    applyOverrides(item.examId, overrides);
    const pdf = item.criteriaPdfPath || job?.criteriaPdfPath;
    const criteriaPdf = pdf && existsSync(pdf) ? pdf : undefined;
    let error = "";
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const crit = await runCriteria(item.examId, criteriaPdf ? { pdfPath: criteriaPdf } : undefined);
        error = crit.success ? "" : crit.error || "Critérios falharam";
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
      }
      if (!error) break;
      console.warn(`[Criteria:auto] ${item.examId} attempt ${attempt} failed: ${error}`);
    }
    await updateJob(item.examId, { criteriaError: error || undefined });
  }
}

/**
 * Write the year / phase / version the user declared into the exam JSON. The criteria step reads
 * metadata.version to pick the right answer key (V1 and V2 differ only in option order), and
 * year/phase to check the criteria PDF belongs to this paper, so the declared values must win.
 */
function applyOverrides(examId: string, o: QueueItem["overrides"]) {
  if (!o || (!o.year && !o.phase && !o.version && !o.siteCode)) return;
  const file = path.join(DATA_DIR, "output", `${examId}.json`);
  try {
    const exam = JSON.parse(readFileSync(file, "utf-8"));
    const md = (exam.metadata ||= {});
    if (o.year) md.year = o.year;
    if (o.phase) md.phase = o.phase === "ee" ? "Época Especial" : o.phase === "1c2" ? "1ª Fase – 2ª Chamada" : `${o.phase}ª Fase`;
    if (o.version) md.version = o.version;
    if (o.siteCode) md.siteCode = o.siteCode;
    if (o.schoolYear) md.schoolYear = o.schoolYear;
    if (o.subject) md.subject = o.subject;
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(exam, null, 2));
    renameSync(tmp, file);
  } catch (err) {
    console.warn(`[Queue] Could not apply declared year/phase/version to ${examId}:`, err);
  }
}

// Recovery starts from instrumentation.ts (startQueue), in the server process only, not on module load.
