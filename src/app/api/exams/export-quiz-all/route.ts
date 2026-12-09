import { NextResponse } from "next/server";
import path from "path";
import fs from "fs";
import archiver from "archiver";
import { getJobs } from "@/lib/storage";
import { normalizeExamForExport } from "@/lib/examExport";
import { examSubject, phaseLabel } from "@/lib/subject";

export const runtime = "nodejs";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyObj = Record<string, any>;

const OUTPUT_DIR = path.join(process.cwd(), "data", "output");
const SITE_DIR = path.join(process.cwd(), "src", "quiz-site");

/** Every exam as one offline review site: index.html → school year → subject → year → phase → quiz. */
export async function GET() {
  const jobs = (await getJobs()).filter((j) => j.status === "completed" || j.status === "completed_with_warnings");
  const catalog: AnyObj[] = [];
  const archive = archiver("zip", { zlib: { level: 6 } });
  const chunks: Buffer[] = [];
  const done = new Promise<void>((resolve, reject) => {
    archive.on("data", (c: Buffer) => chunks.push(c));
    archive.on("end", resolve);
    archive.on("error", reject);
  });

  for (const job of jobs) {
    const jsonPath = path.join(OUTPUT_DIR, `${job.id}.json`);
    if (!fs.existsSync(jsonPath)) continue;
    const exam = normalizeExamForExport(JSON.parse(fs.readFileSync(jsonPath, "utf-8")));
    const criteriaPath = path.join(OUTPUT_DIR, `${job.id}.criteria.json`);
    const criteria = fs.existsSync(criteriaPath) ? JSON.parse(fs.readFileSync(criteriaPath, "utf-8")) : null;
    const md = exam.metadata || {};
    const source = String(md.sourceUrl || job.sourceUrl || "");
    const key = job.id.split("_").pop() || job.id;

    catalog.push({
      key,
      schoolYear: job.schoolYear || source.match(/\/(\d{1,2})ano\//i)?.[1] || "12",
      subject: job.subjectName || examSubject(`${md.subject || ""} ${md.originalFilename || job.filename || ""} ${source}`, md.examCode),
      variant: String(md.subject || ""),
      year: String(md.year || ""),
      phase: phaseLabel(`${md.phase || ""} ${source}`),
      examCode: md.examCode || "",
      questions: (exam.questions || []).length,
      // V1 and V2 share the items with the options shuffled; each entry is one version with its own key.
      version: examVersion(job.examVersion, criteria?.metadata?.examVersion, md.version),
      examCodeDigits: String(md.examCode || "").match(/(\d{3})(?!.*\d{3})/)?.[1] || "",
      createdAt: job.createdAt || "",
      sourceUrl: /^https?:/i.test(source) ? source : "",
      criteriaUrl: /^https?:/i.test(String(criteria?.metadata?.sourcePdf || "")) ? criteria.metadata.sourcePdf : "",
    });

    delete exam.warnings;
    for (const q of exam.questions || []) delete q.rawText;
    archive.append(`window.__loadExam(${scriptJson(key)}, ${scriptJson({ exam, criteria })});`, {
      name: `exams/${key}/data.js`,
    });
    for (const rel of assetPaths(exam)) {
      const abs = path.join(OUTPUT_DIR, job.id, rel);
      if (fs.existsSync(abs)) archive.file(abs, { name: `exams/${key}/${rel}` });
    }
  }

  linkVersions(catalog);

  if (!catalog.length) {
    return NextResponse.json({ error: "No completed exams" }, { status: 404 });
  }

  archive.append(`window.CATALOG = ${scriptJson(catalog)};`, { name: "catalog.js" });
  for (const file of ["index.html", "quiz.css", "quiz.js"]) {
    archive.file(path.join(SITE_DIR, file), { name: file });
  }
  archive.finalize();
  await done;

  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  return new NextResponse(Buffer.concat(chunks) as unknown as BodyInit, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="QuizExames_${stamp}.zip"`,
      "Cache-Control": "no-store",
    },
  });
}

function examVersion(...candidates: unknown[]): string {
  for (const c of candidates) {
    const found = new Set(String(c ?? "").match(/[12]/g) || []);
    if (found.size === 1) return [...found][0];
  }
  return "1";
}

/**
 * `group`: entries that are the same paper (school year, subject, year, phase, exam code).
 * A missing exam code is taken from the other entries of that paper when they agree on one.
 * Per version the newest entry is the one the quiz links to; older copies get `superseded`.
 */
function linkVersions(catalog: AnyObj[]) {
  const paper = (e: AnyObj) => [e.schoolYear, e.subject, e.year, e.phase].join("|");
  const codes = new Map<string, Set<string>>();
  for (const e of catalog) {
    if (!e.examCodeDigits) continue;
    if (!codes.has(paper(e))) codes.set(paper(e), new Set());
    codes.get(paper(e))!.add(e.examCodeDigits);
  }
  for (const e of catalog) {
    const known = codes.get(paper(e));
    const code = e.examCodeDigits || (known && known.size === 1 ? [...known][0] : "");
    e.group = `${paper(e)}|${code}`;
  }
  const newest = new Map<string, AnyObj>();
  for (const e of catalog) {
    const k = `${e.group}|${e.version}`;
    const cur = newest.get(k);
    if (!cur || String(e.createdAt) > String(cur.createdAt)) newest.set(k, e);
  }
  for (const e of catalog) {
    if (newest.get(`${e.group}|${e.version}`) !== e) e.superseded = true;
    delete e.examCodeDigits;
  }
}

/** Every "assets/..." path the exam JSON points at (crops, option images, media). */
function assetPaths(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((v) => assetPaths(v, out));
  else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      if (typeof v === "string" && /relativePath$/i.test(k) && v.startsWith("assets/") && !v.split("/").includes("..")) {
        out.add(v);
      } else assetPaths(v, out);
    }
  }
  return out;
}

function scriptJson(data: unknown) {
  // "<" escaped so "</script>" in exam text cannot close the tag; U+2028 is legal in JS strings since ES2019.
  return JSON.stringify(data).replace(/</g, "\\x3c");
}
