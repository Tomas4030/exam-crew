import { NextResponse } from "next/server";
import { act, bulkConfirmText } from "@/lib/questionQuality/panel";
import { sameOrigin } from "../../bom-aluno/guard";
import { actionFrom, fail } from "../_shared";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** { locs: string[] (máx. 50), action: {...}, by } — decisão humana sobre perguntas escolhidas uma a uma. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return fail("Origem não permitida.", 403);
  const body = await request.json().catch(() => ({}));
  const locs = Array.isArray(body?.locs) ? body.locs.filter((x: unknown) => typeof x === "string").slice(0, 50) : [];
  const action = actionFrom(body?.action);
  if (!locs.length || !action) return fail("Pedido inválido: indica as perguntas e a ação.");
  const need = locs.length > 1 ? bulkConfirmText(action, locs.length) : null;
  if (need && String(body?.confirm || "").trim() !== need) return fail(`Para aprovar ou reverter várias de uma vez escreve exatamente «${need}» (ou usa as ações em massa).`);
  try {
    return NextResponse.json(await act(locs, action, String(body.by || "")));
  } catch (e) {
    return fail(e);
  }
}
