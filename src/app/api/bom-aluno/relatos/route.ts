import { NextResponse } from "next/server";
import { dataDirFromEnv } from "@/lib/bomAluno/program";
import { decideGroup, importReports, listGroups, sendToPipeline, type GroupState } from "@/lib/bomAluno/reports";
import { sameOrigin } from "../guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Caixa de revisão: grupos (por pergunta, versão e categoria), ordenados por volume. */
export async function GET() {
  return NextResponse.json(await listGroups(dataDirFromEnv()));
}

/**
 * { action: "import", payload } (o ficheiro exportado pelo PHP público) · { action: "decide", id, to, by, ... }
 * · { action: "send", id, by } (cria o pedido em correcoes/; não executa o pipeline).
 */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Origem não permitida." }, { status: 403 });
  const body = await request.json().catch(() => ({}));
  const dir = dataDirFromEnv();
  try {
    switch (body?.action) {
      case "import":
        return NextResponse.json(await importReports(dir, body.payload, { source: body.source ? String(body.source) : undefined }));
      case "decide":
        return NextResponse.json(
          await decideGroup(dir, String(body.id), {
            to: String(body.to) as GroupState,
            by: String(body.by || ""),
            note: body.note ? String(body.note) : undefined,
            instruction: body.instruction ? String(body.instruction) : undefined,
            duplicateOf: body.duplicateOf ? String(body.duplicateOf) : undefined,
          }),
        );
      case "send":
        return NextResponse.json(await sendToPipeline(dir, String(body.id), String(body.by || "")));
      default:
        return NextResponse.json({ error: "Ação inválida." }, { status: 400 });
    }
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Falha." }, { status: 400 });
  }
}
