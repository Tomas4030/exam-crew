import { NextResponse } from "next/server";
import {
  catalogPhase, catalogSchoolYear, isValidCatalogId, catalogSubject, docSlot, fetchCatalogPdf, getCatalogExam, isUsefulDoc,
} from "@/lib/examesCatalog";
import { queueExamSet, SetExam } from "@/lib/examSet";
import { getJobs } from "@/lib/storage";

export const runtime = "nodejs";

// Papers being imported right now: a second request for one of them (another tab, a double click) would queue
// duplicate paid runs, because the "already imported" check only sees jobs once the downloads have finished.
const inFlight = new Set<string>();

/**
 * Import one exames.com paper ({ id: "702-2024-f1", force?: true }): download its versions and criteria
 * (local copy → Internet Archive → iave.pt) and queue each version as its own exam with the shared criteria.
 */
export async function POST(request: Request) {
  let id = "";
  let force = false;
  try {
    const body = await request.json();
    id = String(body?.id || "");
    force = body?.force === true;
  } catch {
    return NextResponse.json({ error: "Pedido inválido." }, { status: 400 });
  }

  if (!isValidCatalogId(id)) {
    return NextResponse.json({ error: `Id de prova inválido: ${id}` }, { status: 400 });
  }
  if (inFlight.has(id)) {
    return NextResponse.json({ error: "Esta prova já está a ser importada.", already: true }, { status: 409 });
  }
  inFlight.add(id);

  try {
    if (!force) {
      const existing = (await getJobs()).filter((j) => j.catalogId === id && j.status !== "error");
      if (existing.length) {
        return NextResponse.json({ error: "Esta prova já foi importada.", already: true }, { status: 409 });
      }
    }

    const exam = await getCatalogExam(id);
    const docs = exam.documentos.filter(isUsefulDoc);
    const phase = catalogPhase(exam.fase);
    const notes: string[] = [];

    const papers = docs.filter((d) => d.tipo === "enunciado" && ["v1", "v2", "prova"].includes(docSlot(d)));
    for (const d of docs) {
      const slot = docSlot(d);
      if (slot === "caderno1" || slot === "caderno2") notes.push(`"${d.rotulo}" ignorado: provas em dois cadernos ainda não são suportadas.`);
      if (slot === "prova-eletronica" || slot === "criterios-eletronica") notes.push(`"${d.rotulo}" ignorado (versão eletrónica).`);
    }
    if (!papers.length) {
      return NextResponse.json({ error: "Esta prova não tem nenhum enunciado que o pipeline consiga processar.", notes }, { status: 422 });
    }

    const exams: SetExam[] = [];
    for (const d of papers) {
      exams.push({
        phase,
        version: docSlot(d) === "v2" ? "2" : "1",
        name: d.url.split("/").pop() || `${id}.pdf`,
        bytes: await fetchCatalogPdf(id, d),
        sourceUrl: d.url,
      });
    }

    // Missing criteria don't block the import: the versions are still extracted, and the criteria PDF can be
    // uploaded later on the exam page. A missing exam PDF does block it (above).
    const critDoc = docs.find((d) => docSlot(d) === "criterios");
    let criteria: Buffer | undefined;
    if (!critDoc) {
      notes.push("A exames.com não tem os critérios desta prova: carrega-os depois na página do exame.");
    } else {
      try {
        criteria = await fetchCatalogPdf(id, critDoc);
      } catch {
        notes.push("Os critérios não estão no Internet Archive nem no iave.pt: carrega-os depois na página do exame.");
      }
    }

    const { setId, created } = await queueExamSet({
      year: String(exam.ano),
      schoolYear: catalogSchoolYear(exam.codigo, exam.nivel),
      subjectName: catalogSubject(exam.codigo, exam.disciplina),
      catalogId: id,
      exams,
      criteria: criteria ? { [phase]: criteria } : {},
    });
    return NextResponse.json({ id, set_id: setId, total: created.length, jobs: created, notes });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Falha na importação." }, { status: 502 });
  } finally {
    inFlight.delete(id);
  }
}
