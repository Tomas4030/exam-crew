import { NextResponse } from "next/server";
import { bulkApply, bulkPreview } from "@/lib/questionQuality/panel";
import { sameOrigin } from "../../bom-aluno/guard";
import { actionFrom, fail, filtersFrom } from "../_shared";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Ações em massa em dois passos: { step: "preview", filters, action } devolve quantas perguntas e um código;
 * { step: "apply", filters, action, by, token } só aplica se a seleção for a mesma da pré-visualização.
 */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return fail("Origem não permitida.", 403);
  const body = await request.json().catch(() => ({}));
  const action = actionFrom(body?.action);
  if (!action) return fail("Ação inválida.");
  const filters = filtersFrom(body?.filters || {});
  if (!Object.keys(filters).length) return fail("Uma ação em massa precisa de pelo menos um filtro.");
  try {
    if (body.step === "preview") { const { _prints, ...p } = bulkPreview(filters, action); void _prints; return NextResponse.json(p); }
    if (body.step === "apply") return NextResponse.json(await bulkApply(filters, action, String(body.by || ""), String(body.token || ""), undefined, String(body.confirm || "")));
    return fail("Passo inválido.");
  } catch (e) {
    return fail(e);
  }
}
