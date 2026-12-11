import { NextResponse } from "next/server";
import { buildReport } from "@/lib/eduqa/run";

export const runtime = "nodejs";

/** Audit of the system against the EduQA archive (and the latest run, if any). */
export async function GET() {
  try {
    return NextResponse.json(await buildReport());
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Falha na auditoria." }, { status: 500 });
  }
}
