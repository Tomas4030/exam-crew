import { NextResponse } from "next/server";
import { approvedPrograms, dataDirFromEnv, listPrograms, saveMapping, seedPrograms, transitionProgram, type ProgramStatus } from "@/lib/bomAluno/program";
import { runDiscovery } from "@/lib/bomAluno/programDiscovery";
import { sameOrigin } from "../guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Programas anuais (todos os estados) e os códigos que a exportação receberia. */
export async function GET() {
  const dir = dataDirFromEnv();
  const [programs, approved] = await Promise.all([listPrograms(dir), approvedPrograms(dir)]);
  return NextResponse.json({ programs, exportable: Object.entries(approved).flatMap(([code, years]) => Object.values(years).map((p) => ({ code, year: p.year, status: p.status, fromSnapshot: p.fromSnapshot }))) });
}

/**
 * { action: "seed", by, year?, codes? } · { action: "discover", confirm: true, sources? } (única que usa a rede; só por clique)
 * · { action: "mapping"|"transition", year, code, by, to?, eligibleTopics?, ... }
 */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Origem não permitida." }, { status: 403 });
  const body = await request.json().catch(() => ({}));
  const dir = dataDirFromEnv();
  try {
    switch (body?.action) {
      case "seed": {
        const by = String(body.by || "").trim();
        if (!by) return NextResponse.json({ error: "Indica quem cria a semente." }, { status: 400 });
        const year = body.year === undefined || body.year === "" ? undefined : Number(body.year);
        if (year !== undefined && (!Number.isInteger(year) || year < 2000 || year > 2999)) return NextResponse.json({ error: "Ano inválido." }, { status: 400 });
        const codes = Array.isArray(body.codes) ? body.codes.map(String).filter(Boolean) : undefined;
        return NextResponse.json(await seedPrograms(dir, by, undefined, { year, codes }));
      }
      case "discover": {
        if (body.confirm !== true) return NextResponse.json({ error: "A descoberta usa a rede: confirma explicitamente." }, { status: 400 });
        const sources = Array.isArray(body.sources) && body.sources.length ? body.sources.map(String) : undefined;
        return NextResponse.json(await runDiscovery(dir, { sources }));
      }
      case "mapping":
      case "transition": {
        const year = Number(body.year);
        const code = String(body.code || "");
        if (!Number.isInteger(year) || !code) return NextResponse.json({ error: "Indica year e code." }, { status: 400 });
        const input = {
          by: String(body.by || ""),
          note: body.note ? String(body.note) : undefined,
          eligibleTopics: Array.isArray(body.eligibleTopics) ? body.eligibleTopics.map(String) : undefined,
          excludedTopics: Array.isArray(body.excludedTopics) ? body.excludedTopics : undefined,
          structure: body.structure && typeof body.structure === "object" ? { ...body.structure, notes: String(body.structure.notes ?? "") } : undefined,
          simulation: body.simulation === null ? null : body.simulation && typeof body.simulation === "object" ? body.simulation : undefined,
          duration: body.duration,
          tolerance: body.tolerance,
          materials: Array.isArray(body.materials) ? body.materials : undefined,
          subjectId: body.subjectId,
        };
        const rec = body.action === "mapping" ? await saveMapping(dir, year, code, input) : await transitionProgram(dir, year, code, { ...input, to: String(body.to) as ProgramStatus });
        return NextResponse.json(rec);
      }
      default:
        return NextResponse.json({ error: "Ação inválida." }, { status: 400 });
    }
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Falha." }, { status: 400 });
  }
}
