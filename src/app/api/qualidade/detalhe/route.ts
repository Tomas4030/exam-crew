import { NextResponse, type NextRequest } from "next/server";
import { detail } from "@/lib/questionQuality/panel";
import { fail } from "../_shared";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Uma pergunta lado a lado: original, extraída, Bom Aluno, proposta, critério, imagens, PDF e histórico (?loc=). */
export async function GET(request: NextRequest) {
  const loc = request.nextUrl.searchParams.get("loc") || "";
  if (!loc) return fail("Indica a pergunta (loc).");
  try {
    return NextResponse.json(await detail(loc));
  } catch (e) {
    return fail(e, 500);
  }
}
