import { NextResponse } from "next/server";
import { listCatalog, catalogSchoolYear, catalogSubject } from "@/lib/examesCatalog";
import { getJobs } from "@/lib/storage";

export const runtime = "nodejs";

/** Every paper in the exames.com archive, with what this project already did with it. */
export async function GET() {
  try {
    const [list, jobs] = await Promise.all([listCatalog(), getJobs()]);
    const byCatalog = new Map<string, { id: string; status: string; version?: string }[]>();
    for (const j of jobs) {
      if (!j.catalogId) continue;
      if (!byCatalog.has(j.catalogId)) byCatalog.set(j.catalogId, []);
      byCatalog.get(j.catalogId)!.push({ id: j.id, status: j.status, version: j.examVersion });
    }
    const exams = list.map((e) => ({
      id: e.id,
      codigo: e.codigo,
      disciplina: catalogSubject(e.codigo, e.disciplina),
      schoolYear: catalogSchoolYear(e.codigo, e.nivel),
      ano: e.ano,
      fase: e.fase,
      faseNome: e.faseNome,
      temEnunciado: e.temEnunciado !== false,
      temCriterios: !!e.temCriterios,
      jobs: byCatalog.get(e.id) || [],
    }));
    return NextResponse.json({ exams });
  } catch (error) {
    return NextResponse.json(
      { error: `Não foi possível ler o catálogo da exames.com: ${error instanceof Error ? error.message : error}` },
      { status: 502 },
    );
  }
}
