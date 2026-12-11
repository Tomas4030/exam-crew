/**
 * Identity of a prova already in the system, in the same terms as an EduQA unit (catalog.ts `unitId`), so the
 * archive can be compared with what was imported before (mostly from examesnacionais.com.pt).
 *
 * Pure: the site's code rules come in as `rules`, so the tests run this with plain `node --test`.
 */
import type { EduqaUnit } from "./catalog";

export interface JobLike {
  id: string;
  status: string;
  filename?: string;
  sourceUrl?: string;
  createdAt?: string;
  examYear?: string;
  examPhase?: string;
  examVersion?: string;
  schoolYear?: string;
  /** Set on the exams imported from the archive (run.ts). */
  eduqa?: { unit?: string };
  catalogId?: string;
}

export interface MetaLike {
  examCode?: unknown;
  year?: unknown;
  phase?: unknown;
  version?: unknown;
  siteCode?: unknown;
}

export interface CodeRules {
  basicGradeCode(source: string): string;
  ninthGradeCode(source: string): string;
  examKindOf(grade: string, year: string | number): string;
}

export interface ExistingIdentity {
  unitId: string;
  /** "1", "2" or "" (no version on the cover). */
  version: string;
  /** The paper is a caderno on its own ("Caderno 1" without the second one): incomplete. */
  partialCaderno: boolean;
  grade: string;
  year: string;
  code: string;
  phase: string;
}

/** "Versão 1", "V1", "VERSÃO 1" → "1"; "Caderno 1" and anything else → "". */
export function normalizeVersion(raw: unknown): string {
  const t = String(raw ?? "").trim();
  if (/caderno/i.test(t)) return "";
  const m = t.match(/^(?:v(?:ers[ãa]o)?\s*)?([12])$/i) || t.match(/^vers[ãa]o\s*([12])\b/i);
  return m ? m[1] : "";
}

/** Phase from the archive folder ("2024-1fase", "2024-2fase", "2024-epoca-especial") or the declared one. */
function phaseFrom(folder: string, declared?: string, mdPhase?: unknown): string {
  if (declared) return declared;
  if (/especial/i.test(folder)) return "ee";
  const f = folder.match(/-([12])fase/i)?.[1];
  if (f) return f;
  const t = String(mdPhase ?? "");
  if (/especial/i.test(t)) return "ee";
  return t.match(/([12])\s*\.?\s*[ªa]?\s*fase/i)?.[1] || "";
}

/**
 * Identity of an existing exam; null when it cannot be placed (no year or code). `codeByStem` gives the code of a
 * secundário file name ("matematica-a") from the other exams of the same subject, for covers read without one.
 */
export function existingIdentity(
  job: JobLike,
  md: MetaLike,
  rules: CodeRules,
  codeByStem: Map<string, string> = new Map(),
): ExistingIdentity | null {
  const unit = job.eduqa?.unit;
  if (unit) {
    const [, grade, year, code, phase] = unit.split("|");
    return { unitId: unit, version: normalizeVersion(job.examVersion), partialCaderno: false, grade, year, code, phase };
  }
  const source = String(job.sourceUrl || "");
  const m = source.match(/\/(\d{1,2})ano\/((\d{4})[^/]*)\//i);
  const grade = m?.[1] || job.schoolYear || "";
  const folder = m?.[2] || "";
  const year = String(m?.[3] || job.examYear || md.year || "").slice(0, 4);
  if (!/^\d{4}$/.test(year)) return null;

  let code = String(md.siteCode || "") || rules.basicGradeCode(source) || rules.ninthGradeCode(source);
  if (!code) {
    const codes = String(md.examCode ?? "").match(/\d{3}/g);
    code = codes?.[codes.length - 1] || source.match(/_(\d{3})(?=[^/]*$)/)?.[1] || "";
  }
  if (!code) code = codeByStem.get(fileStem(source || job.filename || "")) || "";
  if (!code && /^9[1-5]$/.test(String(md.examCode ?? "").trim())) code = String(md.examCode).trim();
  if (!code) return null;

  const g = /^\d{3}$/.test(code) ? grade || "12" : /^9[1-5]$/.test(code) ? "9" : grade;
  const kind = /^\d{3}$/.test(code) ? "exame" : rules.examKindOf(g, year);
  const single = kind === "afericao";
  const phase = single ? "" : phaseFrom(folder, job.examPhase, md.phase) || "1";
  const rawVersion = String(md.version ?? "");
  return {
    unitId: [kind, g, year, code, phase, ""].join("|"),
    version: normalizeVersion(job.examVersion || rawVersion),
    partialCaderno: /caderno\s*[12]/i.test(rawVersion) && !/caderno\s*1\D+caderno\s*2|\+|\be\s+caderno/i.test(rawVersion),
    grade: g,
    year,
    code,
    phase,
  };
}

/** "…/12ano/2008-1fase/Matematica-A.pdf" → "matematica-a" (version and code suffixes dropped). */
export function fileStem(source: string): string {
  const base = (source.split("/").pop() || "").replace(/\.pdf$/i, "").toLowerCase();
  return base.replace(/[_-](v[12]|\d{3})$/i, "").replace(/[_-](v[12]|\d{3})$/i, "");
}

/** The units of the archive by identity, for the comparison. */
export function unitsById(units: EduqaUnit[]): Map<string, EduqaUnit> {
  return new Map(units.map((u) => [u.id, u]));
}
