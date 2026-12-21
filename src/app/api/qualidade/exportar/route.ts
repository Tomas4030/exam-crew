import { type NextRequest } from "next/server";
import { exportFindings } from "@/lib/questionQuality/panel";
import { fail, filtersFrom } from "../_shared";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Ocorrências filtradas em CSV (por omissão) ou JSON (?formato=json). */
export async function GET(request: NextRequest) {
  try {
    const sp = request.nextUrl.searchParams;
    const json = sp.get("formato") === "json";
    const body = exportFindings(filtersFrom(sp), json ? "json" : "csv");
    const name = `qualidade-perguntas-${new Date().toISOString().slice(0, 10)}.${json ? "json" : "csv"}`;
    return new Response(body, { headers: { "content-type": json ? "application/json; charset=utf-8" : "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${name}"` } });
  } catch (e) {
    return fail(e, 500);
  }
}
