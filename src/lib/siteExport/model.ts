import { parseGuide, type Guide } from "./guides";
import { buildUnits, type EduqaUnit, type RawDoc } from "@/lib/eduqa/catalog";
import { readLatestUnits } from "@/lib/eduqa/latestStore";
import fs from "fs";
import path from "path";
import { getJobs } from "@/lib/storage";
import { normalizeExamForExport } from "@/lib/examExport";
import { examSubject, phaseLabel } from "@/lib/subject";
import { checkedTotal } from "./stats";
import { keyRowForVersion } from "./keyRow";
import { applyApprovedCorrections, readCorrections } from "@/lib/questionQuality/corrections";
import { basicGradeCode, currentSubjectOf, examCodeOf, ExamKind, examKindOf, fallbackSubject, ninthGradeCode, SiteSubject, siteSubjectNames, slugify, subjectByExamCode } from "./subjects";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyObj = Record<string, any>;

const OUTPUT_DIR = path.join(process.cwd(), "data", "output");
const TAXONOMY_FILE = path.join(process.cwd(), "pipeline", "data", "taxonomy.json");
const CURRICULA_DIR = path.join(process.cwd(), "pipeline", "src", "topics", "curricula");
const GUIDES_DIR = path.join(process.cwd(), "pipeline", "src", "topics", "guides");
const CONCEPTS_FILE = path.join(process.cwd(), "pipeline", "src", "topics", "concepts.json");

export interface Figure { src?: string; text?: string; caption: string }
export interface Option { letter: string; text: string; image?: string; imageAlt?: string }
/** One sub-item of a question whose options came fused ("2.1 (a)", "5.1 A", "1) b"): its own options and key letter. */
export interface Part { n: string; stem: string; options: Option[]; answer: string }
export interface Topic { id: string; grade: string; theme: string; topic: string }

export interface Question {
  id: string;
  number: string;
  label: string;
  group: string;
  type: string;
  points: string;
  /** Share of the points that enters the mark: 1; N/M for an optional item of a best-N-of-M pool; 0 for a group heading. */
  weight: number;
  statement: string;
  options: Option[];
  isChoice: boolean;
  multi: boolean;
  /** Set when the options belong to sub-items (2.1, 2.2…): one choice per sub-item. */
  parts?: Part[];
  figures: Figure[];
  topics: Topic[];
  /** Official answer for this version ("B", "A, C") and the criterion text, when matched. */
  answer: string;
  criterion: string;
  criterionPoints: string;
  /** PDF page of the question; `needsContext`: it cites a text/figure that was not linked to it. */
  page: number;
  needsContext: boolean;
  /**
   * Set only by an approved correction of the question-quality review (src/lib/questionQuality): the matching key as
   * reviewed (slot → option letter), used as is instead of being parsed from the answer; `correction` is its id.
   */
  quality?: { pairs?: { slots: string[]; key: Record<string, string> }; order?: { fixed: string[] }; correction?: string };
}

export interface Exam {
  key: string;
  /** The ExamCrew job this exam came from (data/output/<jobId>.json). */
  jobId?: string;
  subject: SiteSubject;
  grade: string;
  /** Exame nacional, prova final or prova de aferição (examKindOf). */
  kind: ExamKind;
  year: string;
  /** "1" | "2" | "ee" | "" */
  phase: string;
  version: string;
  code: string;
  questions: Question[];
  sourceUrl: string;
  criteriaUrl: string;
  /** The prova's audio from the official archive (listening items), played from there: never shipped. */
  audio: { label: string; url: string }[];
  /** Official total (200) when the items' points add up to it; 0 when they do not (missing or alternative items). */
  pointsTotal: number;
  /** What pointsTotal was checked against (set by toExam): lets an approved points correction recompute it. */
  scoring?: { expected: number; poolOk: boolean };
  /** Asset files to ship: path inside the exam folder → absolute path on disk. */
  assets: Map<string, string>;
  createdAt: string;
  /** Slug of the subject page this exam was on before its name was unified (sameNameForSameCode): redirected. */
  formerSlug?: string;
  // filled by linkPapers
  paperId?: string;
  slug?: string;
  superseded?: boolean;
}

export interface Paper {
  id: string;
  /** Where the exam was published before joining the current discipline (joinCurrentSubjects): redirected; the grade is part of the item ids. */
  former?: { grade: string; slug: string; examSlug: string };
  subject: SiteSubject;
  grade: string;
  kind: ExamKind;
  year: string;
  phase: string;
  code: string;
  slug: string;
  /** Current entry of each version, versão 1 first. */
  versions: Exam[];
}

export interface Curriculum { label: string; note: string; sources: string[] }
export interface TaxTheme { id: string; title: string; grade: string; topics: { id: string; title: string; items: string[] }[];
  /** Set for themes of an earlier curriculum (pipeline/src/topics/curricula): not in the current Aprendizagens Essenciais. */
  curriculum?: Curriculum }

/**
 * Every completed exam, reduced to what the public pages show. Older copies of a version are dropped.
 * Approved question-quality corrections (data/question-quality/corrections.json) are applied unless
 * `corrections: false` (the quality audit reads the extraction as it is).
 */
export async function loadSiteData(opts: { corrections?: boolean } = {}) {
  const jobs = (await getJobs()).filter((j) => j.status === "completed" || j.status === "completed_with_warnings");
  const exams: Exam[] = [];
  const corrections = opts.corrections === false ? null : readCorrections();
  for (const job of jobs) {
    const jsonPath = path.join(OUTPUT_DIR, `${job.id}.json`);
    if (!fs.existsSync(jsonPath)) continue;
    const raw = normalizeExamForExport(JSON.parse(fs.readFileSync(jsonPath, "utf-8")));
    const criteriaPath = path.join(OUTPUT_DIR, `${job.id}.criteria.json`);
    const criteria = fs.existsSync(criteriaPath) ? JSON.parse(fs.readFileSync(criteriaPath, "utf-8")) : null;
    const exam = toExam(job as AnyObj, raw, criteria);
    if (exam && corrections) {
      for (const w of applyApprovedCorrections(String(job.id), exam, corrections).warnings) console.warn(`[site-export] ${w}`);
    }
    if (exam && exam.questions.length) exams.push(exam);
  }
  dropEmptyQuestions(exams);
  sameNameForSameCode(exams);
  attachAudio(exams, await readLatestUnits().catch(() => []));
  const papers = joinCurrentSubjects(linkPapers(exams.filter((e) => e.questions.length)));
  const taxonomy = loadTaxonomy();
  return { papers, taxonomy, concepts: loadConcepts(taxonomy), guides: loadGuides(taxonomy) };
}

/**
 * A question the extraction left empty (no statement, figure, parts or option text: 9.º ano Português 2023, 1.ª fase)
 * is not published; an exam left without questions is not either (to be reprocessed). Logged for the export.
 */
function dropEmptyQuestions(exams: Exam[]) {
  for (const e of exams) {
    const empty = e.questions.filter((q) => !String(q.statement || "").trim() && !q.figures.length && !q.parts?.length
      && q.options.every((o) => !String(o.text || "").trim() && !o.image));
    if (!empty.length) continue;
    e.questions = e.questions.filter((q) => !empty.includes(q));
    console.warn(`[site-export] ${e.subject.name} ${e.grade}.º ${e.year} ${e.phase} (${e.key}): ${empty.length} pergunta(s) vazia(s) não publicada(s)${e.questions.length ? "" : " — a prova fica de fora: reprocessa-a"}.`);
  }
}

/**
 * Old exams (1997–2008) the subject table does not know are named from the job's label, which is spelled several
 * ways for one prova ("História de Arte" / "História da Arte", four spellings of IDES, "Geografia A" for 119 in 1999):
 * each would be a subject page of its own. Within a grade, a code keeps the name most of its exams have.
 */
function sameNameForSameCode(exams: Exam[]) {
  const byCode = new Map<string, Exam[]>();
  for (const e of exams) {
    if (e.subject.code || !/^\d{3}$/.test(e.code)) continue;
    const k = `${e.grade}|${e.code}`;
    (byCode.get(k) || byCode.set(k, []).get(k)!).push(e);
  }
  for (const list of byCode.values()) {
    const count = new Map<string, number>();
    for (const e of list) count.set(e.subject.name, (count.get(e.subject.name) || 0) + 1);
    const best = [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0][0];
    const subject = list.find((e) => e.subject.name === best)!.subject;
    for (const e of list) if (e.subject.name !== best) { e.formerSlug = e.subject.slug; e.subject = subject; }
  }
}

/**
 * Audio of the listening items, from the EduQA archive's index (data/eduqa/catalog.json, kept by the EduQA runs).
 * Matched by grade, year, site code and phase, as the runs identify a prova. No index, no audio: nothing else changes.
 * `latest`: provas eduqa.pt published before the archive has them (latestStore), whose audio is linked there.
 */
function attachAudio(exams: Exam[], latest: EduqaUnit[] = []) {
  const file = path.join(process.cwd(), "data", "eduqa", "catalog.json");
  if (!fs.existsSync(file)) return;
  let raw: RawDoc[] | undefined;
  try { raw = JSON.parse(fs.readFileSync(file, "utf-8")).raw; } catch { return; }
  if (!Array.isArray(raw)) return;
  const byId = new Map<string, { label: string; url: string }[]>();
  for (const u of [...buildUnits(raw), ...latest]) {
    if (!u.audio?.length) continue;
    const k = `${u.grade}|${u.year}|${u.siteCode}|${u.phase}`;
    if (!byId.has(k)) byId.set(k, u.audio.map((a) => ({ label: a.label, url: a.url })));
  }
  for (const e of exams) e.audio = byId.get(`${e.grade}|${e.year}|${e.code}|${e.phase}`) || [];
}

/** Topic guides (guides.ts), checked here: a malformed file stops the export instead of reaching a page. */
function loadGuides(taxonomy: Map<string, TaxTheme[]>): Map<string, Guide> {
  const out = new Map<string, Guide>();
  if (!fs.existsSync(GUIDES_DIR)) return out;
  const ids = new Set([...taxonomy.values()].flatMap((ths) => ths.flatMap((th) => th.topics.map((t) => t.id))));
  for (const f of fs.readdirSync(GUIDES_DIR).filter((n) => n.endsWith(".json")).sort()) {
    const g = parseGuide(JSON.parse(fs.readFileSync(path.join(GUIDES_DIR, f), "utf-8")), f, ids);
    out.set(g.topic, g);
  }
  return out;
}

/** The images the public site ships for one exam (absolute paths), read the same way as the export. */
export async function siteImagesOf(jobId: string): Promise<string[]> {
  const job = (await getJobs()).find((j) => j.id === jobId);
  const jsonPath = path.join(OUTPUT_DIR, `${jobId}.json`);
  if (!job || !fs.existsSync(jsonPath)) return [];
  const raw = normalizeExamForExport(JSON.parse(fs.readFileSync(jsonPath, "utf-8")));
  const exam = toExam(job as AnyObj, raw, null);
  return exam ? [...exam.assets.values()].filter((f) => /\.(png|jpe?g)$/i.test(f)) : [];
}

function toExam(job: AnyObj, raw: AnyObj, criteria: AnyObj | null): Exam | null {
  const md = raw.metadata || {};
  const source = String(md.sourceUrl || job.sourceUrl || "");
  // The provas of the ensino básico are known by their archive folder and file name: the cover's code (a 2-digit
  // number, or none) is easy to misread.
  // Exams from the EduQA archive carry the official identity in their metadata (src/lib/eduqa).
  const siteCode = String(md.siteCode || job.eduqa?.siteCode || "");
  const code = siteCode || basicGradeCode(source) || ninthGradeCode(source) || examCodeOf(md.examCode) || examCodeOf(job.catalogId?.split("-")[0]);
  const subject = subjectByExamCode(code)
    || fallbackSubject(job.subjectName || examSubject(`${md.subject || ""} ${md.originalFilename || job.filename || ""} ${source}`, md.examCode));
  // A 91–95 code is a prova final do 9.º ano even when it came without the archive folder (uploaded by hand).
  // The archive folder wins for the provas of the ensino básico: the catalog and upload forms only know 9–12.
  const pathGrade = source.match(/\/(\d{1,2})ano\//i)?.[1];
  const grade = String((siteCode && (md.schoolYear || job.schoolYear)) || (basicGradeCode(source) && pathGrade) || job.schoolYear || pathGrade || (/^9[1-5]$/.test(code) ? "9" : "12"));
  const phaseText = phaseLabel(`${md.phase || ""} ${source}`);
  // For the provas of the ensino básico the archive folder gives the year (/4ano/2012/, /8ano/2024-1fase/).
  const year = String((basicGradeCode(source) && source.match(/\/\d{1,2}ano\/(\d{4})/i)?.[1]) || md.year || job.examYear || "");
  const kind = examKindOf(grade, year);
  // A prova de aferição has a single sitting: the archive's "-1fase" folder is not a phase.
  const phase = kind === "afericao" ? "" : job.examPhase || (phaseText.startsWith("época") ? "ee" : phaseText.match(/^[12]/)?.[0] || "");
  const version = examVersion(job.examVersion, criteria?.metadata?.examVersion, md.version);
  const key = String(job.id).split("_").pop() || job.id;
  const assets = new Map<string, string>();

  // Topics only count when tagged against this subject's own topic list (old runs used the wrong one).
  const topicsOk = !!subject.taxonomy && md.topicTaxonomy?.subject === subject.taxonomy;
  const crit: Record<string, AnyObj> = {};
  for (const it of criteria?.items || []) if (it.questionId && it.status === "matched") crit[it.questionId] = it;

  // Optional items ("the best N of these M count"): each counts for N/M of its points in the expected mark.
  // `isMandatory` is what apply_scoring_policy sets from the cotations table (disciplineData.optional can be stale),
  // and it only means "optional" when the table has a pool; the flagged items must be exactly the pool's M items.
  const pool = md.scoringPolicy?.optionalPool;
  // The structurer also sets isMandatory, so the item's number must be one of the table's pool items too.
  const poolNumbers = new Set<string>((pool?.itemNumbers || []).map((n: unknown) => String(n).trim().replace(/\.$/, "")));
  const optionalIds = new Set<string>(pool ? (raw.questions || []).filter((q: AnyObj) => q.isMandatory === false
    && poolNumbers.has(String(q.number ?? q.displayNumber ?? "").trim().replace(/\.$/, ""))).map((q: AnyObj) => String(q.questionId)) : []);
  const poolOk = !pool || (+pool.from > 0 && +pool.choose > 0 && +pool.choose <= +pool.from && optionalIds.size === +pool.from);
  const poolShare = pool && poolOk ? +pool.choose / +pool.from : 1;
  const questions: Question[] = [];
  for (const q of raw.questions || []) {
    if (!q.statement && !(q.options || []).length) continue;
    const isGroup = !!q.isGroup || String(q.type || "").toLowerCase() === "group";
    const item = crit[q.questionId];
    const options: Option[] = (q.options || []).map((o: AnyObj) => {
      const img = shipAsset(o.imageRelativePath, job.id, assets);
      return { letter: String(o.letter || "").trim().replace(/^[(\[]\s*|\s*[)\].:]+$/g, "").trim().toUpperCase(), text: String(o.text || ""), image: img, imageAlt: o.imageAlt };
    });
    questions.push({
      id: String(q.questionId),
      number: String(q.number ?? ""),
      label: String(q.displayNumber || q.number || ""),
      group: String(q.group || ""),
      type: String(q.type || ""),
      points: q.points ? String(q.points) : "",
      weight: isGroup ? 0 : optionalIds.has(String(q.questionId)) ? poolShare : 1,
      statement: String(q.statement || ""),
      options,
      isChoice: options.length >= 2 && /multiple_choice|multi_select|true_false/.test(q.type),
      multi: q.type === "multi_select",
      figures: figures(q, raw, job.id, assets),
      topics: topicsOk ? (q.topics || []).filter((t: AnyObj) => t && t.id) : [],
      answer: item ? onlyVersion(String(item.answer || ""), version) : "",
      criterion: item ? criterionForVersion(String(item.rawText || ""), version, !!item.answer, onlyVersion(String(item.answer || ""), version)) : "",
      criterionPoints: item?.points ? String(item.points) : "",
      page: Number(q.sourcePage) || 0,
      needsContext: false,
    });
    const last = questions[questions.length - 1];
    const parts = splitParts(q.options || [], options, last.answer, last.statement);
    if (parts) Object.assign(last, { parts, isChoice: true, multi: false });
    last.needsContext = !last.figures.length && CONTEXT_WORDS.test(last.statement);
  }

  return {
    key,
    jobId: String(job.id),
    subject,
    grade,
    kind,
    year,
    phase,
    version,
    code,
    questions,
    sourceUrl: /^https?:/i.test(source) ? source : "",
    audio: [],
    criteriaUrl: /^https?:/i.test(String(criteria?.metadata?.sourcePdf || "")) ? criteria!.metadata.sourcePdf : "",
    // National exams are out of 200 points unless the cotations table says otherwise.
    pointsTotal: !poolOk ? 0 : checkedTotal(questions.filter((q) => q.weight > 0).map((q) => ({ points: Number(q.points), weight: q.weight })),
      Number(md.scoringPolicy?.totalPoints) || 200),
    scoring: { expected: Number(md.scoringPolicy?.totalPoints) || 200, poolOk },
    assets,
    createdAt: String(job.createdAt || ""),
  };
}

// "Versão 1" / "VERSÃO 2", not "Versão 12 págs".
const VERSION_LABEL = /vers[aã]o\s*([12])(?!\d)\s*[:.\-‒–—)=]?\s*/gi;
const VERSION_TEST = /vers[aã]o\s*[12](?!\d)/i;

/**
 * The criterion text with only this exam's version: drops the other version's key ("Versão 2: (B)",
 * "C (versão 2)") and the "Versão N" label of its own, keeping everything else (levels, topics, notes).
 * A short criterion that still names both versions (a key table) is only the key, which the answer
 * already gives, so it is left out; a long one is kept as it is.
 */
export function criterionForVersion(text: string, version: string, hasAnswer: boolean, answer = ""): string {
  // A labelled table ("Versão 1 | Versão 2") is handled below, column by column.
  if (!VERSION_TEST.test(text)) return keyRowForVersion(text, version, answer);
  const mine = version === "2" ? "2" : "1";
  const other = mine === "1" ? "2" : "1";
  // A key table can't be cut by columns ("ITEM | VERSÃO 1 | VERSÃO 2 | PONTUAÇÃO", or one cell per line):
  // the answer already gives the key, and without one the labelled table is the clearest thing to show.
  if (/vers[aã]o\s*1(?!\d)\s*\|\s*vers[aã]o\s*2(?!\d)/i.test(text)) return hasAnswer ? "" : text;
  if (/vers[aã]o\s*1(?!\d)\s*\n\s*vers[aã]o\s*2(?!\d)/i.test(text)) return hasAnswer ? "" : lineTablesForVersion(text, mine);
  // A table with one row per version ("Versão 1 | A | C\nVersão 2 | C | B"): keep this version's row.
  if (/^\s*vers[aã]o\s*[12](?!\d)\s*\|/im.test(text)) {
    if (hasAnswer) return "";
    return text
      .replace(new RegExp(String.raw`^\s*vers[aã]o\s*${other}(?!\d)\s*\|.*(?:\n|$)`, "gim"), "")
      .replace(new RegExp(String.raw`^\s*vers[aã]o\s*${mine}(?!\d)\s*\|`, "gim"), "Chave |")
      .trim();
  }
  const sep = String.raw`\s*(?:[:=‒–—-]+|\.{2,})?\s*`;
  const word = String.raw`[^\s()/,;]+`;
  const dash = String.raw`\s*[‒–—-]\s*`;
  const t = text
    // "imagem B ‒ versões 1 e 2" → "imagem B"
    .replace(new RegExp(String.raw`${dash}vers[õo]es\s*1\s*e\s*2(?!\d)`, "gi"), "")
    .replace(/\s*\(\s*vers[õo]es\s*1\s*e\s*2\s*\)/gi, "")
    // "imagem C ‒ versão 1; imagem A ‒ versão 2" → "imagem A" in versão 2
    .replace(new RegExp(String.raw`(${word})${dash}vers[aã]o\s*1(?!\d)\s*(?:[/,;]|\bou\b|\be\b)\s*(?:[A-Za-zÀ-ú.]+\s+)?(${word})${dash}vers[aã]o\s*2(?!\d)`, "gi"), mine === "1" ? "$1" : "$2")
    // "imagem A (versão 1) / C (versão 2)" → "imagem C" in versão 2
    .replace(new RegExp(String.raw`(${word})\s*\(\s*vers[aã]o\s*1(?!\d)\s*\)\s*(?:/|,|;|\bou\b|\be\b)\s*(${word})\s*\(\s*vers[aã]o\s*2(?!\d)\s*\)`, "gi"), mine === "1" ? "$1" : "$2")
    .replace(new RegExp(String.raw`\s*(?:/|,|;|\bou\b|\be\b)?\s*${word}\s*\(\s*vers[aã]o\s*${other}(?!\d)\s*\)`, "gi"), "")
    .replace(new RegExp(String.raw`\s*\(\s*vers[aã]o\s*${mine}(?!\d)\s*\)`, "gi"), "")
    // "Versão 2: (B)" or "Versão 2: (a) → (3); (b) → (1)" up to the next label, line, or text that follows the key
    .replace(new RegExp(String.raw`[\s;,/|]*vers[aã]o\s*${other}(?!\d)${sep}[^|/\n]*?(?=;\s*[A-Za-zÀ-ú]{3,}|\s[A-ZÀ-Ú][a-zà-ú]{2,}|\s\((?![A-Za-z0-9]{1,2}\))|[|/\n]|vers[aã]o\s*[12](?!\d)|$)`, "gi"), "")
    .replace(new RegExp(String.raw`[\s;,/|]*vers[aã]o\s*${mine}(?!\d)${sep}`, "gi"), " ")
    // separators left dangling at the end of a line or before another one
    .replace(/[ \t]*[;|/][ \t]*(?=[;|/]|\n|$)/g, "")
    .replace(/^[\s;|/]+/, "")
    .replace(/[\s;|/‒–—-]+$/, "")
    .trim();
  if (VERSION_TEST.test(t)) return hasAnswer && t.length < 300 ? "" : text;
  return t;
}

/**
 * Keeps only this exam's version in a key that lists both ("C e E; Versão 2: A e D 13 pontos",
 * "Versão 1: D; Versão 2: B"), without the "Versão N" label: the site shows one version. Text before the
 * first label is the unlabelled versão 1 key, kept only when this exam has no labelled part of its own.
 */
export function onlyVersion(text: string, version: string): string {
  const labels = [...text.matchAll(VERSION_LABEL)];
  if (!labels.length) return text;
  const prefix = text.slice(0, labels[0].index);
  const mine = labels
    .map((m, i) => ({ v: m[1], body: text.slice(m.index! + m[0].length, i + 1 < labels.length ? labels[i + 1].index : text.length) }))
    .filter((p) => p.v === (version || "1"))
    .map((p) => p.body.replace(/^[\s;,.–—-]+|[\s;,–—-]+$/g, ""));
  const kept = (mine.length ? mine.join("; ") : prefix).replace(/\s*\d+\s*pontos\s*$/i, "").replace(/[\s;,.–—-]+$/g, "").trim();
  return kept || text;
}

/**
 * Key tables extracted one cell per line ("Coluna A\nColuna B\nVersão 1\nVersão 2\n(a)\n(6)\n(7)\n(b)…",
 * "Item\nVersão 1\nVersão 2\nPontuação\n1.\n(C)\n(B)\n5…"): rebuilds each as rows "a | b" without the other
 * version's column. A table whose cells don't line up is left as it is.
 */
function lineTablesForVersion(text: string, mine: string): string {
  const lines = text.split("\n");
  const isV = (s: string, n: string) => new RegExp(String.raw`^\s*vers[aã]o\s*${n}\s*$`, "i").test(s);
  const isCell = (s: string) => /^\s*\(?[A-Za-z0-9]{1,2}\)?\.?\s*$/.test(s);
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!(isV(lines[i], "1") && isV(lines[i + 1] || "", "2"))) { out.push(lines[i]); continue; }
    // column labels after the two version columns ("Pontuação"), then the run of cells
    let after = 0;
    while (after < 2 && i + 2 + after < lines.length && !isCell(lines[i + 2 + after]) && lines[i + 2 + after].trim().length < 20) after++;
    const start = i + 2 + after;
    let end = start;
    while (end < lines.length && isCell(lines[end])) end++;
    const n = end - start;
    // one or more label columns before the versions: the narrowest row width that splits the cells evenly
    let width = 0;
    for (let w = 3 + after; w <= 6 && !width; w++) if (n >= w && n % w === 0) width = w;
    // no cells (the text was cut after the header): just drop the two labels
    if (!n) { i += 1; continue; }
    if (!width) return text;
    const drop = width - 2 - after + (mine === "1" ? 1 : 0);
    out.push(...lines.slice(i + 2, start));
    for (let j = start; j < end; j += width) out.push(lines.slice(j, j + width).map((s) => s.trim()).filter((_, k) => k !== drop).join(" | "));
    i = end - 1;
  }
  return out.join("\n");
}

/** An option letter that carries its sub-item: "2.1 (a)", "5.1 A", "2.1.1-A", "1) b", "4.1a". */
const FUSED_LETTER = /^(\d+(?:\.\d+)*)\.?\s*[-–)]?\s*\(?([A-Za-z])\)?$/;

/**
 * Fill-in / matching items whose options were extracted as one list with the sub-item in the letter
 * ("2.1 (a)", "5.1 A", "2.1.1-A", "1) b", "4.1a"). Splits them per sub-item; the key comes from answers like
 * "2.1 – B; 2.2 – C", "1) B; 2) B" or, in order, "D, D, C, B". Null when the options are ordinary.
 */
function splitParts(rawOptions: AnyObj[], options: Option[], answer: string, statement: string): Part[] | null {
  if (options.length < 4) return null;
  const parts: Part[] = [];
  for (let i = 0; i < options.length; i++) {
    const m = String(rawOptions[i]?.letter || "").trim().match(FUSED_LETTER);
    if (!m) return null;
    let part = parts.find((p) => p.n === m[1]);
    if (!part) parts.push(part = { n: m[1], stem: "", options: [], answer: "" });
    part.options.push({ ...options[i], letter: m[2].toUpperCase() });
  }
  if (parts.length < 2 || parts.some((p) => p.options.length < 2)) return null;
  for (const p of parts) {
    const esc = p.n.replace(/\./g, "\\.");
    p.stem = statement.match(new RegExp(`^\\s*${esc}(?:\\.|\\))?\\s+(.+)$`, "m"))?.[1].trim() || "";
    // '"bogus" in line 11 — fake', '"bogus" in line 11 — private'…: the shared head is the sub-item's stem.
    const heads = p.options.map((o) => o.text.match(/^(.+?)\s+[—–]\s+/)?.[1]);
    if (heads[0] && heads.every((h) => h === heads[0])) {
      p.stem ||= heads[0];
      p.options = p.options.map((o) => ({ ...o, text: o.text.slice(o.text.indexOf(heads[0]!) + heads[0]!.length).replace(/^\s+[—–]\s+/, "") }));
    }
  }
  const valid = (p: Part, l: string) => p.options.some((o) => o.letter === l);
  const pairs = new Map<string, string>();
  for (const m of answer.matchAll(/(\d+(?:\.\d+)*)\.?\s*[-–—:)]*\s*\(?([A-Za-z])\)?(?![A-Za-z])/g)) pairs.set(m[1], m[2].toUpperCase());
  if (parts.every((p) => valid(p, pairs.get(p.n) || ""))) parts.forEach((p) => { p.answer = pairs.get(p.n)!; });
  else if (!/\d/.test(answer)) {
    const seq = answer.split(/[\s,;]+/).filter(Boolean).map((t) => t.replace(/[()]/g, "").toUpperCase());
    if (seq.length === parts.length && parts.every((p, i) => valid(p, seq[i]))) parts.forEach((p, i) => { p.answer = seq[i]; });
  }
  return parts;
}

/** Statement words that point at material outside the question (a text, figure, table…). */
const CONTEXT_WORDS = /\b(textos?|figuras?|gr[aá]ficos?|tabelas?|documentos?|fontes?|excertos?|imagem|imagens|mapas?|esquemas?|quadros?|poemas?|cartoons?|cartaz|transcri[cç][aã]o|gravura|pintura)\b/i;

function examVersion(...candidates: unknown[]): string {
  for (const c of candidates) {
    const found = new Set(String(c ?? "").match(/[12]/g) || []);
    if (found.size === 1) return [...found][0];
  }
  return "1";
}

/** Record an "assets/..." file of the exam to ship and return its path inside the exam's media folder. */
function shipAsset(rel: unknown, jobId: string, assets: Map<string, string>): string | undefined {
  if (typeof rel !== "string" || !rel.startsWith("assets/") || rel.split("/").includes("..")) return undefined;
  const abs = path.join(OUTPUT_DIR, jobId, rel);
  if (!fs.existsSync(abs)) return undefined;
  assets.set(rel, abs);
  return rel;
}

/** Images and text excerpts a question refers to (same rules as the review quiz). */
function figures(q: AnyObj, exam: AnyObj, jobId: string, assets: Map<string, string>): Figure[] {
  const out: Figure[] = [];
  const seen = new Set<string>();
  const p = (o: AnyObj | undefined) => (o && o.relativePath) || "";
  const add = (rel: string, caption?: string) => {
    if (!rel || seen.has(rel)) return;
    const shipped = shipAsset(rel, jobId, assets);
    if (!shipped) return;
    seen.add(rel);
    out.push({ src: shipped, caption: caption || "" });
  };
  const assetPath = (a: AnyObj | undefined) => {
    if (!a) return "";
    const c = a.crops || {};
    return p(c.best) || p(a.crop) || p(c.visual) || p(c.context) || p(c.full) || a.relativePath || "";
  };
  const findAsset = (id: string) => (exam.assets || []).find((a: AnyObj) => a.id === id);

  for (const ref of q.sourceRefs || []) {
    const src = (exam.sources || []).find((s: AnyObj) => s.sourceId === ref.sourceId);
    if (!src) continue;
    const c = src.crops || {};
    if (ref.childId) {
      const child = (src.childCrops || {})[ref.childId] || (c.children || {})[ref.childId];
      let rel = p(child);
      if (!rel && src.assetRefs?.length) {
        const last = String(ref.childId).split("_").pop()!.toLowerCase();
        const idx = /^[a-z]$/.test(last) ? last.charCodeAt(0) - 97 : /^\d+$/.test(last) ? +last - 1 : -1;
        rel = assetPath(findAsset(src.assetRefs[idx]));
      }
      if (rel) { add(rel, src.label); continue; }
    }
    const full = p(c.best) || p(c.full) || p(c.document) || p(c.visual);
    if (full) add(full, src.label);
    else if (src.text && !seen.has(`text:${src.sourceId}`)) {
      seen.add(`text:${src.sourceId}`);
      out.push({ text: String(src.text), caption: src.label || "" });
    }
  }
  for (const id of [...(q.imageRefs || []), ...(q.assetRefs || [])]) {
    const a = findAsset(id);
    add(assetPath(a), a?.label);
  }
  if (!out.length) for (const m of q.media || []) add(m.relativePath);
  return out;
}

/**
 * Group the versions of each paper (subject, grade, year, phase, exam code); per version the newest entry wins.
 * Each paper gets a readable slug ("2024-1-fase"), unique inside its subject.
 */
function linkPapers(exams: Exam[]): Paper[] {
  const byPaper = new Map<string, Exam[]>();
  for (const e of exams) {
    const id = [e.grade, e.subject.slug, e.year, e.phase, e.code].join("|");
    e.paperId = id;
    if (!byPaper.has(id)) byPaper.set(id, []);
    byPaper.get(id)!.push(e);
  }
  const papers: Paper[] = [];
  for (const [id, list] of byPaper) {
    const newest = new Map<string, Exam>();
    for (const e of list) {
      const cur = newest.get(e.version);
      if (cur) console.warn(`[site-export] ${e.subject.name} ${e.year} ${e.phase} (${e.key}): duas entradas da versão ${e.version}; fica a mais recente.`);
      if (!cur || e.createdAt > cur.createdAt) newest.set(e.version, e);
    }
    // One page per exam: versions only reorder the same questions, so the site keeps just the first
    // (versão 1 when there is one), with its own key.
    const versions = [...newest.values()].sort((a, b) => a.version.localeCompare(b.version)).slice(0, 1);
    const e = versions[0];
    papers.push({ id, subject: e.subject, grade: e.grade, kind: e.kind, year: e.year, phase: e.phase, code: e.code, slug: "", versions });
  }
  // Readable, unique slugs per subject page.
  const taken = new Map<string, Set<string>>();
  papers.sort((a, b) => b.year.localeCompare(a.year) || phaseOrder(a.phase) - phaseOrder(b.phase));
  for (const p of papers) {
    const scope = `${p.grade}|${p.subject.slug}`;
    if (!taken.has(scope)) taken.set(scope, new Set());
    const used = taken.get(scope)!;
    const base = [p.year || "sem-ano", phaseSlug(p.phase)].filter(Boolean).join("-");
    let slug = base;
    if (used.has(slug)) slug = p.code ? `${base}-prova-${p.code}` : `${base}-${p.versions[0].key}`;
    for (let n = 2; used.has(slug); n++) slug = `${base}-${n}`;
    used.add(slug);
    p.slug = slug;
    p.versions.forEach((v) => (v.slug = v.version === p.versions[0].version ? slug : `${slug}-versao-${v.version}`));
  }
  return papers;
}

/**
 * Moves the exams of old codes to the page of the discipline they belong to today (subjects.ts SUCCESSORS). Runs after
 * linkPapers, so `former` has the address each exam had. The exams already on the page keep theirs; one that would take
 * the same (2006 has both 123 and 623) gets its code in the slug. The addresses left behind stay reserved too: Português A
 * (138) left the page that Português B for deaf students (239) joined, and each old address must lead to its own exam.
 */
export function joinCurrentSubjects(papers: Paper[]): Paper[] {
  const moves = papers.flatMap((p) => { const to = currentSubjectOf(p); return to ? [{ p, to }] : []; });
  const moving = new Set(moves.map((m) => m.p));
  const taken = new Set(papers.filter((p) => !moving.has(p)).map((p) => `${p.grade}|${p.subject.slug}|${p.slug}`));
  for (const { p } of moves) taken.add(`${p.grade}|${p.subject.slug}|${p.slug}`);
  for (const { p, to } of moves) {
    p.former = { grade: p.grade, slug: p.subject.slug, examSlug: p.slug };
    const scope = `${to.grade}|${to.subject.slug}|`;
    const base = [p.year || "sem-ano", phaseSlug(p.phase)].filter(Boolean).join("-");
    let slug = p.slug;
    if (taken.has(scope + slug)) slug = `${base}-prova-${p.code}`;
    for (let n = 2; taken.has(scope + slug); n++) slug = `${base}-prova-${p.code}-${n}`;
    taken.add(scope + slug);
    p.slug = slug;
    p.subject = to.subject;
    p.grade = to.grade;
    for (const e of p.versions) { e.subject = to.subject; e.grade = to.grade; e.slug = slug; }
  }
  return papers;
}

export function phaseOrder(phase: string): number {
  return phase === "1" ? 1 : phase === "1c2" ? 1.5 : phase === "2" ? 2 : phase === "ee" ? 3 : 4;
}

export function phaseSlug(phase: string): string {
  return phase === "ee" ? "epoca-especial" : phase === "1c2" ? "1-fase-2-chamada" : phase ? `${phase}-fase` : "";
}

export function phaseName(phase: string): string {
  return phase === "ee" ? "Época especial" : phase === "1c2" ? "1.ª fase, 2.ª chamada" : phase ? `${phase}.ª fase` : "Fase única";
}

/** Throws when the topic list is missing or empty: without it every topic page would vanish from the export. */
function loadTaxonomy(): Map<string, TaxTheme[]> {
  const out = new Map<string, TaxTheme[]>();
  if (!fs.existsSync(TAXONOMY_FILE)) throw new Error(`Falta a lista de temas (${TAXONOMY_FILE}): corre pipeline/scripts/fetch_taxonomy.py`);
  const tax = JSON.parse(fs.readFileSync(TAXONOMY_FILE, "utf-8"));
  for (const [name, s] of Object.entries<AnyObj>(tax.subjects || {})) {
    const themes: TaxTheme[] = [];
    for (const [grade, g] of Object.entries<AnyObj>(s.grades || {})) {
      for (const th of g.themes || []) themes.push({ id: th.id, title: th.title, grade, topics: th.topics || [] });
    }
    out.set(name, themes);
  }
  if (!out.size) throw new Error(`A lista de temas (${TAXONOMY_FILE}) não tem disciplinas`);
  // Earlier curricula go after the current themes, so the current topics keep their slugs.
  if (fs.existsSync(CURRICULA_DIR)) {
    for (const f of fs.readdirSync(CURRICULA_DIR).filter((n) => n.endsWith(".json")).sort()) {
      const c = JSON.parse(fs.readFileSync(path.join(CURRICULA_DIR, f), "utf-8"));
      const themes = out.get(c.subject);
      if (!themes) continue;
      const curriculum: Curriculum = { label: c.label, note: c.note, sources: c.sources || [] };
      for (const th of c.themes || []) {
        if (!th.id || !th.title || !th.grade || !th.topics?.length) throw new Error(`${f}: tema incompleto (id, title, grade, topics): ${th.id}`);
        themes.push({ id: th.id, title: th.title, grade: String(th.grade), topics: th.topics, curriculum });
      }
    }
  }
  return out;
}

/** Students' words for the official topics (pipeline/src/topics/concepts.json): synonyms, subject abbreviations, topic aliases. */
export interface Concepts {
  synonyms: string[][];
  subjects: Record<string, string[]>;
  topics: Record<string, { aliases: string[] }>;
  /** Curricular relations between topics of one subject: what to know before, what goes with it. */
  relations: Record<string, { prerequisites?: string[]; related?: string[] }>;
}

/** Throws on a malformed file or a topic id the topic list does not have, so a typo cannot silently do nothing. */
function loadConcepts(taxonomy: Map<string, TaxTheme[]>): Concepts {
  const empty: Concepts = { synonyms: [], subjects: {}, topics: {}, relations: {} };
  if (!fs.existsSync(CONCEPTS_FILE)) return empty;
  const c = JSON.parse(fs.readFileSync(CONCEPTS_FILE, "utf-8"));
  const out: Concepts = { synonyms: c.synonyms || [], subjects: c.subjects || {}, topics: c.topics || {}, relations: c.relations || {} };
  // A term must keep a letter or digit once accents and punctuation go: "—" would match every page.
  const term = (w: unknown) => typeof w === "string" && /[a-z0-9]/.test(w.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase());
  if (!Array.isArray(out.synonyms) || out.synonyms.some((g) => !Array.isArray(g) || g.length < 2 || !g.every(term))) {
    throw new Error(`${CONCEPTS_FILE}: synonyms tem de ser uma lista de grupos com 2 ou mais termos com letras`);
  }
  const names = siteSubjectNames();
  for (const [alias, list] of Object.entries(out.subjects)) {
    if (!term(alias)) throw new Error(`${CONCEPTS_FILE}: abreviatura sem letras: "${alias}"`);
    if (!Array.isArray(list) || !list.length || list.some((n) => !names.has(n))) {
      throw new Error(`${CONCEPTS_FILE}: a abreviatura "${alias}" aponta para uma disciplina desconhecida: ${JSON.stringify(list)}`);
    }
  }
  const ids = new Set([...taxonomy.values()].flatMap((ths) => ths.flatMap((th) => th.topics.map((t) => t.id))));
  for (const [id, t] of Object.entries(out.topics)) {
    if (!ids.has(id)) throw new Error(`${CONCEPTS_FILE}: tópico desconhecido ${id}`);
    if (!t || !Array.isArray(t.aliases) || !t.aliases.every(term)) throw new Error(`${CONCEPTS_FILE}: aliases inválidos em ${id}`);
  }
  // Relations join topics of the same subject (the id starts with the subject's slug) and never a topic to itself.
  const subjectOf = (id: string) => id.split(".")[0];
  for (const [id, r] of Object.entries(out.relations)) {
    if (!ids.has(id)) throw new Error(`${CONCEPTS_FILE}: relations: tópico desconhecido ${id}`);
    // A typo ("prerequisite") or a bare list would otherwise do nothing, silently.
    if (!r || typeof r !== "object" || Array.isArray(r)) throw new Error(`${CONCEPTS_FILE}: relations.${id} tem de ser um objeto { prerequisites, related }`);
    const unknown = Object.keys(r).filter((k) => k !== "prerequisites" && k !== "related");
    if (unknown.length) throw new Error(`${CONCEPTS_FILE}: relations.${id}: chave desconhecida ${unknown.join(", ")} (usa prerequisites ou related)`);
    const seen = new Set<string>();
    for (const kind of ["prerequisites", "related"] as const) {
      const list = r[kind];
      if (list === undefined) continue;
      if (!Array.isArray(list)) throw new Error(`${CONCEPTS_FILE}: relations.${id}.${kind} tem de ser uma lista`);
      for (const o of list) {
        if (!ids.has(o)) throw new Error(`${CONCEPTS_FILE}: relations.${id}.${kind}: tópico desconhecido ${o}`);
        if (o === id || subjectOf(o) !== subjectOf(id)) throw new Error(`${CONCEPTS_FILE}: relations.${id}.${kind}: ${o} não é outro tópico da mesma disciplina`);
        if (seen.has(o)) throw new Error(`${CONCEPTS_FILE}: relations.${id}: ${o} aparece mais de uma vez`);
        seen.add(o);
      }
    }
  }
  // Two topics cannot each come before the other: each page would say "Convém saber antes" of the other.
  for (const [id, r] of Object.entries(out.relations)) {
    for (const o of r.prerequisites || []) {
      if (out.relations[o]?.prerequisites?.includes(id)) throw new Error(`${CONCEPTS_FILE}: ${id} e ${o} são pré-requisito um do outro`);
    }
  }
  return out;
}

export { slugify };
