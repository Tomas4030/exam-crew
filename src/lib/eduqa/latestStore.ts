/**
 * What the eduqa.pt watcher (sync.ts) has found, persisted in data/eduqa/latest.json, and the provas it makes.
 * Kept apart from sync.ts so run.ts can read it without importing the watcher.
 */
import { existsSync } from "fs";
import { mkdir, readFile, rename, writeFile } from "fs/promises";
import path from "path";
import { renameWithRetry } from "@/lib/storage";
import { buildUnits, type EduqaUnit, type RawDoc } from "./catalog";
import { latestDocsForUnits } from "./latest";

export const EDUQA_DIR = path.join(process.cwd(), "data", "eduqa");
export const LATEST_FILE = path.join(EDUQA_DIR, "latest.json");

export interface LatestDoc {
  doc: RawDoc;
  /** Post that links it (the last one seen). */
  post: string;
  firstSeen: string;
  lastSeen: string;
  /** No longer linked by its post. Kept: an official page changing must never lose a document here. */
  gone?: boolean;
  etag?: string;
  lastModified?: string;
}

export interface LatestEvent {
  at: string;
  type: "new" | "changed" | "gone" | "back" | "unclassified" | "auto-run" | "error";
  url?: string;
  unit?: string;
  msg: string;
}

export interface LatestState {
  checkedAt?: string;
  nextCheckAt?: string;
  lastError?: string;
  lastDurationMs?: number;
  /** Consecutive failed reads of a post: failing posts go to the back of the queue. */
  postFailures?: Record<string, number>;
  /** Last check started by the API (to rate-limit forced checks). */
  lastForcedAt?: string;
  /** The automatic import still has provas to plan (more than one run's worth, or a failed attempt). */
  autoPending?: boolean;
  /** Documents changed in place at the source since they were recorded: for a person to review. */
  changed: Record<string, { at: string; from?: string; to?: string; label: string }>;
  posts: Record<string, { lastmod?: string; fetchedAt: string; kind: string; links: number; placed: number }>;
  docs: Record<string, LatestDoc>;
  /** Links in exam posts that could not be placed (kept for review, never guessed). */
  unclassified: Record<string, { post: string; text: string; firstSeen: string }>;
  events: LatestEvent[];
}

export const emptyState = (): LatestState => ({ posts: {}, docs: {}, unclassified: {}, changed: {}, events: [] });

export async function readLatestState(): Promise<LatestState> {
  if (!existsSync(LATEST_FILE)) return emptyState();
  const raw = await readFile(LATEST_FILE, "utf-8"); // I/O errors (EBUSY…) propagate: the file is left alone
  try {
    return { ...emptyState(), ...JSON.parse(raw) };
  } catch (e) {
    // Invalid JSON only: never written over, the file is kept aside and the record starts again from the sources.
    const aside = `${LATEST_FILE}.corrupt-${new Date().toISOString().replace(/[:.]/g, "-")}`;
    await rename(LATEST_FILE, aside).catch(() => undefined);
    console.warn(`[EduQA] latest.json ilegível, guardado em ${aside}:`, e instanceof Error ? e.message : e);
    return emptyState();
  }
}

export async function writeLatestState(state: LatestState): Promise<void> {
  await mkdir(path.dirname(LATEST_FILE), { recursive: true });
  state.events = state.events.slice(-500);
  const tmp = `${LATEST_FILE}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  await writeFile(tmp, JSON.stringify(state, null, 1));
  await renameWithRetry(tmp, LATEST_FILE);
}

/** The provas eduqa.pt has published, built with the archive's own rules (catalog.ts buildUnits). */
export async function readLatestUnits(): Promise<EduqaUnit[]> {
  const state = await readLatestState();
  const docs = latestDocsForUnits(Object.values(state.docs));
  return docs.length ? buildUnits(docs).map((u) => ({ ...u, source: "latest" as const })) : [];
}
