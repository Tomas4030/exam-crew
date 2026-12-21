import { NextResponse } from "next/server";
import { readPolicy } from "@/lib/questionQuality/policy";
import { updatePolicy } from "@/lib/questionQuality/panel";
import { sameOrigin } from "../../bom-aluno/guard";
import { fail } from "../_shared";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(readPolicy());
}

/** { policy: {...}, by, confirm } — muda a política; passar a «ativo» exige confirm === "ATIVAR". */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return fail("Origem não permitida.", 403);
  const body = await request.json().catch(() => ({}));
  try {
    return NextResponse.json(updatePolicy(body?.policy || {}, String(body?.by || ""), String(body?.confirm || "")));
  } catch (e) {
    return fail(e);
  }
}
