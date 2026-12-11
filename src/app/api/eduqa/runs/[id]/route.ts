import { NextResponse } from "next/server";
import { buildReport, getRun, setRunParallel, setRunState, startRunner } from "@/lib/eduqa/run";

export const runtime = "nodejs";

/** Progress report of one run, globally and per ano de escolaridade. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!(await getRun(id))) return NextResponse.json({ error: "Run não encontrada." }, { status: 404 });
  startRunner();
  return NextResponse.json(await buildReport(id));
}

/** { action: "pause" | "resume" | "parallel", parallel?: number } */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const action = body?.action;
  if (action === "parallel") {
    const n = Number(body?.parallel);
    if (!Number.isFinite(n) || n < 1) return NextResponse.json({ error: "Indica parallel (1–32)." }, { status: 400 });
    const run = await setRunParallel(id, n);
    if (!run) return NextResponse.json({ error: "Run não encontrada." }, { status: 404 });
    return NextResponse.json({ id: run.id, state: run.state, parallel: run.parallel });
  }
  if (action !== "pause" && action !== "resume") {
    return NextResponse.json({ error: "Ação inválida: usa pause, resume ou parallel." }, { status: 400 });
  }
  const run = await setRunState(id, action === "pause" ? "paused" : "running");
  if (!run) return NextResponse.json({ error: "Run não encontrada." }, { status: 404 });
  return NextResponse.json({ id: run.id, state: run.state });
}
