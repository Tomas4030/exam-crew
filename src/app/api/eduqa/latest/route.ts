import { NextResponse } from "next/server";
import { inSeason } from "@/lib/eduqa/latest";
import { readLatestState, readLatestUnits } from "@/lib/eduqa/latestStore";
import { FORCED_MIN_INTERVAL_MS, autoImportEnabled, cadence, checkLatest, syncEnabled } from "@/lib/eduqa/sync";

export const runtime = "nodejs";

/** State of the eduqa.pt watcher: schedule, documents found, provas they make, changes to review, events. */
export async function GET() {
  const state = await readLatestState();
  const units = await readLatestUnits();
  const docs = Object.entries(state.docs);
  const c = cadence();
  return NextResponse.json({
    enabled: syncEnabled(),
    autoImport: autoImportEnabled(),
    autoPending: !!state.autoPending,
    season: inSeason(new Date(), c.seasons),
    cadence: c,
    checkedAt: state.checkedAt,
    nextCheckAt: state.nextCheckAt,
    lastError: state.lastError,
    lastDurationMs: state.lastDurationMs,
    posts: Object.keys(state.posts).length,
    documents: docs.length,
    documentsGone: docs.filter(([, d]) => d.gone).length,
    changed: Object.entries(state.changed).map(([url, ch]) => ({ url, ...ch })),
    unclassified: Object.entries(state.unclassified).map(([url, u]) => ({ url, ...u })),
    units: units.map((u) => ({
      id: u.id, subject: u.subject, code: u.officialCode, year: u.year, phase: u.phase, grade: u.grade,
      papers: u.papers.map((p) => p.url), criteria: u.criteria?.url, digitalUrl: u.digitalUrl, skip: u.skip,
    })),
    events: state.events.slice(-100).reverse(),
  });
}

/**
 * Check eduqa.pt now, outside the schedule. At most one forced check a minute (429 otherwise), so the API cannot
 * be used to hammer the source. The check runs in the background: 202 at once, GET shows the result.
 */
export async function POST() {
  const state = await readLatestState();
  const last = Math.max(Date.parse(state.lastForcedAt || "") || 0, Date.parse(state.checkedAt || "") || 0);
  const wait = last + FORCED_MIN_INTERVAL_MS - Date.now();
  if (wait > 0) {
    return NextResponse.json({ error: "Verificação recente; tente daqui a pouco." }, { status: 429, headers: { "retry-after": String(Math.ceil(wait / 1000)) } });
  }
  void checkLatest({ force: true }).catch((e) => console.warn("[EduQA] sync:", e));
  return NextResponse.json({ accepted: true }, { status: 202 });
}
