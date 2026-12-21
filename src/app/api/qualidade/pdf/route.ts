import fs from "fs";
import path from "path";
import { type NextRequest } from "next/server";
import { criteriaPdf } from "@/lib/questionQuality/panel";
import { fail } from "../_shared";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** O PDF original de uma prova (data/uploads/<job>.pdf) ou, com ?tipo=criterios, o dos critérios; só para consulta. */
export async function GET(request: NextRequest) {
  const job = request.nextUrl.searchParams.get("job") || "";
  if (!/^[A-Za-z0-9_-]{4,80}$/.test(job)) return fail("Prova inválida.");
  const crit = request.nextUrl.searchParams.get("tipo") === "criterios";
  const file = crit ? criteriaPdf(job) : path.join(process.cwd(), "data", "uploads", `${job}.pdf`);
  if (!file || !fs.existsSync(file)) return fail("PDF não encontrado.", 404);
  return new Response(fs.readFileSync(file), { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="${job}.pdf"` } });
}
