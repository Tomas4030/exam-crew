import { mkdir, writeFile } from "fs/promises";
import path from "path";
import { createJob } from "@/lib/storage";
import { enqueuePipeline } from "@/lib/pipelineQueue";
import { ExamJob, ExamPhase } from "@/lib/types";

export interface SetExam {
  phase: ExamPhase;
  version: "1" | "2";
  name: string;
  bytes: Buffer;
  sourceUrl?: string;
}

export interface QueueSetInput {
  year: string;
  schoolYear: string;
  exams: SetExam[];
  /** Criteria PDF per phase, shared by both versions of that phase. */
  criteria: Partial<Record<ExamPhase, Buffer>>;
  /** exames.com id ("702-2024-f1") when imported from the catalog. */
  catalogId?: string;
  subjectName?: string;
}

export function phaseName(phase: ExamPhase): string {
  return phase === "ee" ? "época especial" : phase === "1c2" ? "1.ª fase, 2.ª chamada" : `${phase}.ª fase`;
}

/**
 * Save the PDFs and queue one job per exam version. Phase and version are declared (not guessed by the
 * pipeline), and both versions of a phase share its criteria PDF, so each version gets its own answer key.
 */
export async function queueExamSet(input: QueueSetInput) {
  const setId = `set_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const uploadsDir = path.join(process.cwd(), "data", "uploads");
  const criteriaDir = path.join(uploadsDir, "criteria");
  await mkdir(criteriaDir, { recursive: true });

  const criteriaPaths: Partial<Record<ExamPhase, string>> = {};
  for (const [phase, bytes] of Object.entries(input.criteria) as [ExamPhase, Buffer | undefined][]) {
    if (!bytes) continue;
    criteriaPaths[phase] = path.join(criteriaDir, `${setId}_${phase === "ee" ? "ee" : `f${phase}`}_criterios.pdf`);
    await writeFile(criteriaPaths[phase]!, bytes);
  }

  const created: { exam_id: string; phase: ExamPhase; version: string; filename: string }[] = [];
  for (let i = 0; i < input.exams.length; i++) {
    const e = input.exams[i];
    const examId = `exam_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 8)}`;
    const pdfPath = path.join(uploadsDir, `${examId}.pdf`);
    await writeFile(pdfPath, e.bytes);
    const now = new Date().toISOString();
    const job: ExamJob = {
      id: examId,
      filename: `${input.year} ${phaseName(e.phase)} V${e.version} · ${e.name}`,
      status: "queued",
      createdAt: now,
      updatedAt: now,
      sourceUrl: e.sourceUrl,
      batchId: setId,
      batchIndex: i + 1,
      setId,
      catalogId: input.catalogId,
      subjectName: input.subjectName,
      examYear: input.year,
      schoolYear: input.schoolYear,
      examPhase: e.phase,
      examVersion: e.version,
      criteriaPdfPath: criteriaPaths[e.phase],
    };
    await createJob(job);
    enqueuePipeline({
      examId,
      pdfPath,
      sourceUrl: e.sourceUrl,
      criteriaPdfPath: criteriaPaths[e.phase],
      overrides: { year: input.year, phase: e.phase, version: e.version },
    });
    created.push({ exam_id: examId, phase: e.phase, version: e.version, filename: e.name });
  }
  return { setId, created };
}
