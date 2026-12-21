import { NextResponse } from "next/server";
import { overview } from "@/lib/questionQuality/panel";
import { fail } from "../_shared";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Resumo da última auditoria completa, contagens das decisões e opções para os filtros. */
export async function GET() {
  try {
    const o = overview();
    if (!o) return NextResponse.json({ empty: true });
    return NextResponse.json(o);
  } catch (e) {
    return fail(e, 500);
  }
}
