import { NextResponse, type NextRequest } from "next/server";
import { filterRows } from "@/lib/questionQuality/panel";
import { fail, filtersFrom } from "../_shared";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RANK: Record<string, number> = { BLOCKED: 0, NEEDS_REVIEW: 1, RECOVERABLE: 2, INSUFFICIENT_DATA: 3, SUSPECT: 4, NO_ISSUES_DETECTED: 5, VALIDATED: 6 };

/** Perguntas com ocorrências, filtradas e paginadas (?page=1&size=50 e os filtros). */
export async function GET(request: NextRequest) {
  try {
    const sp = request.nextUrl.searchParams;
    const size = Math.min(200, Math.max(10, Number(sp.get("size")) || 50));
    const rows = filterRows(filtersFrom(sp)).sort((a, b) => (RANK[a.state] ?? 9) - (RANK[b.state] ?? 9) || a.subject.localeCompare(b.subject, "pt") || a.year.localeCompare(b.year) || a.loc.localeCompare(b.loc));
    const pages = Math.max(1, Math.ceil(rows.length / size));
    const page = Math.min(pages, Math.max(1, Number(sp.get("page")) || 1));
    return NextResponse.json({ total: rows.length, page, pages, size, rows: rows.slice((page - 1) * size, page * size) });
  } catch (e) {
    return fail(e, 500);
  }
}
