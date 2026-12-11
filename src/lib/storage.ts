import { readFile, writeFile, mkdir, rename, rm } from 'fs/promises';
import { existsSync } from 'fs';
import path from 'path';
import { ExamJob } from './types';

const DATA_DIR = path.join(process.cwd(), 'data');
const JOBS_FILE = path.join(DATA_DIR, 'jobs.json');

async function ensureDataDir() {
  await mkdir(DATA_DIR, { recursive: true });
}

// In-process mutex: serializes every read-modify-write on jobs.json so two
// concurrent API requests can't clobber each other's updates.
// One lock per server process (on globalThis): Next.js bundles routes separately, and per-bundle locks would let
// two routes write jobs.json at once and drop each other's updates.
const lockHolder = globalThis as typeof globalThis & { __examCrewJobsLock?: { p: Promise<void> } };
const lock = (lockHolder.__examCrewJobsLock ||= { p: Promise.resolve() });

function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const result = lock.p.then(fn, fn);
  lock.p = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

// Atomic write: write to a temp file then rename, so a crash mid-write can
// never leave jobs.json truncated/corrupted.
async function writeJobsAtomic(jobs: ExamJob[]): Promise<void> {
  await ensureDataDir();
  // A temp name of its own: two writers sharing "jobs.json.tmp" renamed each other's file (ENOENT).
  const tmp = `${JOBS_FILE}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  await writeFile(tmp, JSON.stringify(jobs, null, 2));
  try {
    await renameWithRetry(tmp, JOBS_FILE);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
}

// On Windows a reader (antivirus, file watcher, another process) briefly locks jobs.json and the rename fails with
// EPERM/EBUSY/EACCES: retry for a few seconds instead of losing the update.
export async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let i = 0; ; i++) {
    try {
      await rename(from, to);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (i >= 20 || !["EPERM", "EBUSY", "EACCES"].includes(String(code))) throw err;
      await new Promise((r) => setTimeout(r, 100 * (i + 1)));
    }
  }
}

export async function getJobs(): Promise<ExamJob[]> {
  if (!existsSync(JOBS_FILE)) return [];
  // A file that exists but cannot be read right now (Windows lock during a rename) must never read as "no jobs":
  // the next write would replace every exam with an empty list. Retry, then fail loudly.
  for (let i = 0; ; i++) {
    try {
      return JSON.parse(await readFile(JOBS_FILE, 'utf-8'));
    } catch (err) {
      if (i >= 20) throw err;
      await new Promise((r) => setTimeout(r, 50 * (i + 1)));
    }
  }
}

export async function getJob(id: string): Promise<ExamJob | undefined> {
  const jobs = await getJobs();
  return jobs.find(j => j.id === id);
}

export async function updateJob(id: string, updates: Partial<ExamJob>): Promise<void> {
  return withLock(async () => {
    const jobs = await getJobs();
    const idx = jobs.findIndex(j => j.id === id);
    if (idx !== -1) {
      jobs[idx] = { ...jobs[idx], ...updates, updatedAt: new Date().toISOString() };
      await writeJobsAtomic(jobs);
    }
  });
}

export async function createJob(job: ExamJob): Promise<void> {
  return withLock(async () => {
    const jobs = await getJobs();
    jobs.push(job);
    await writeJobsAtomic(jobs);
  });
}

export async function deleteJobs(ids: string[]): Promise<number> {
  const idSet = new Set(ids);
  if (!idSet.size) return 0;

  return withLock(async () => {
    const jobs = await getJobs();
    const nextJobs = jobs.filter(job => !idSet.has(job.id));
    const deleted = jobs.length - nextJobs.length;

    if (deleted > 0) {
      await writeJobsAtomic(nextJobs);
    }

    return deleted;
  });
}
