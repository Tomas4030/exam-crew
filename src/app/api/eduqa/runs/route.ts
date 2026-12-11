import { NextResponse } from "next/server";
import { createRun, DEFAULT_RUN_NAME, listRuns, startRunner } from "@/lib/eduqa/run";

export const runtime = "nodejs";

/** Runs of the EduQA archive import, newest first (without their item lists). */
export async function GET() {
  startRunner();
  const runs = await listRuns();
  return NextResponse.json(runs.map(({ items, log, audit, ...r }) => ({
    ...r,
    items: items.length,
    finished: items.filter((i) => ["done", "review", "failed", "skipped"].includes(i.status)).length,
    lastLog: log[log.length - 1],
    duplicatesArchived: audit.archivedDuplicates.length,
  })));
}

/**
 * Audit the system against the archive and start a run ({ name?, parallel?, maxAttempts? }). Idempotent: an
 * unfinished run with the same name is resumed instead of creating another.
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  try {
    const { run, created } = await createRun(String(body?.name || DEFAULT_RUN_NAME), {
      parallel: Number(body?.parallel) || undefined,
      maxAttempts: Number(body?.maxAttempts) || undefined,
    });
    return NextResponse.json({ id: run.id, name: run.name, created, items: run.items.length, state: run.state, audit: { ...run.audit, duplicates: run.audit.duplicates.length } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Falha ao criar a run." }, { status: 500 });
  }
}
