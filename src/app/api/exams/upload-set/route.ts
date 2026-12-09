import { NextResponse } from "next/server";
import { queueExamSet } from "@/lib/examSet";

export const runtime = "nodejs";

const PHASES = ["1", "2"] as const;
const VERSIONS = ["1", "2"] as const;

/**
 * One exam year uploaded by hand (for when the IAVE site is down):
 *   f1v1, f1v2, f1crit  → 1.ª fase, versão 1 / versão 2 / critérios
 *   f2v1, f2v2, f2crit  → 2.ª fase, the same
 * plus "year". Every slot is optional, but each phase with an exam needs its criteria PDF.
 * Each exam PDF becomes its own job (phase and version declared, not guessed), and both
 * versions of a phase share that phase's criteria PDF; each version then gets its own answer key.
 */
export async function POST(request: Request) {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "Pedido inválido: envia os PDFs como multipart/form-data." }, { status: 400 });
  }

  const year = String(form.get("year") || "").trim();
  if (!/^20\d{2}$/.test(year)) {
    return NextResponse.json({ error: "Indica o ano do exame (ex.: 2022)." }, { status: 400 });
  }
  const schoolYear = String(form.get("schoolYear") || "12").trim();
  if (!["9", "10", "11", "12"].includes(schoolYear)) {
    return NextResponse.json({ error: "Ano de escolaridade inválido." }, { status: 400 });
  }

  const pdf = async (field: string) => {
    const value = form.get(field);
    if (!value || typeof value === "string" || value.size === 0) return null;
    const bytes = Buffer.from(await value.arrayBuffer());
    if (bytes.subarray(0, 5).toString("ascii") !== "%PDF-") {
      throw new Error(`"${value.name}" não é um PDF válido.`);
    }
    return { name: value.name, bytes };
  };

  type Slot = { phase: "1" | "2"; version: "1" | "2"; name: string; bytes: Buffer };
  const exams: Slot[] = [];
  const criteria: Partial<Record<"1" | "2", { name: string; bytes: Buffer }>> = {};
  try {
    for (const phase of PHASES) {
      for (const version of VERSIONS) {
        const file = await pdf(`f${phase}v${version}`);
        if (file) exams.push({ phase, version, ...file });
      }
      const crit = await pdf(`f${phase}crit`);
      if (crit) criteria[phase] = crit;
    }
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "PDF inválido." }, { status: 400 });
  }

  if (!exams.length) {
    return NextResponse.json({ error: "Escolhe pelo menos um PDF de exame." }, { status: 400 });
  }
  const missing = PHASES.filter((p) => exams.some((e) => e.phase === p) && !criteria[p]);
  if (missing.length) {
    return NextResponse.json({
      error: `Falta o PDF dos critérios da ${missing.map((p) => `${p}.ª fase`).join(" e da ")}.`,
    }, { status: 400 });
  }

  const { setId, created } = await queueExamSet({
    year,
    schoolYear,
    exams,
    criteria: { "1": criteria["1"]?.bytes, "2": criteria["2"]?.bytes },
  });

  return NextResponse.json({ set_id: setId, total: created.length, jobs: created });
}
