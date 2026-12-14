import { NextResponse } from "next/server";
import { confirmPending, pendingExport, readBaseline } from "@/lib/siteExport/manifest";

export const runtime = "nodejs";

/** Is there an export waiting for confirmation, and which one is the current baseline. */
export async function GET() {
  return NextResponse.json({ pending: pendingExport(), baseline: readBaseline()?.generatedAt || null });
}

/** The user sent the last exported ZIP to the server: it becomes the baseline of the next "only changes" export. */
export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const done = confirmPending(body?.applied !== false);
  if (!done) return NextResponse.json({ error: "Não há nenhuma exportação por confirmar." }, { status: 404 });
  return NextResponse.json({ confirmed: done.generatedAt, files: done.files, unapplied: done.unapplied });
}
