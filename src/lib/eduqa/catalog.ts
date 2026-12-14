/**
 * The official EduQA (ex-IAVE) archive: https://arquivo-provas.s3.eu-west-1.amazonaws.com/index.html
 * The page carries its whole catalogue inline (`var D = [...]`, one entry per document); the files live in the
 * same S3 bucket under each entry's key. This module turns those documents into provas ("units"): one per
 * exam code, year, phase (and component), with the paper(s) and the criteria the pipeline needs.
 *
 * No imports, so the tests run it with plain `node --test`.
 */

export const ARCHIVE_ORIGIN = "https://arquivo-provas.s3.eu-west-1.amazonaws.com";
export const ARCHIVE_INDEX = `${ARCHIVE_ORIGIN}/index.html`;

/** One document of the archive, as the page lists it. */
export interface RawDoc {
  /** "Secundário" | "Básico" */
  n: string;
  /** Ciclo: "1.º ciclo" … "" for the secundário. */
  c: string;
  /** "Provas Finais do Ensino Básico" | "Provas de Aferição" | "Provas Ensaio" | "" */
  g: string;
  /** Year of the sitting. */
  a: string;
  /** "Matemática A – 635", "Português e Estudo do Meio – 25 (prova de aferição amostral)" */
  p: string;
  /** "1.ª fase" | "2.ª fase" | "Fase especial" | "1.ª fase – 2.ª chamada" | "Documentos" */
  f: string;
  /** Document label: "Prova – Versão 1", "Critérios de Classificação Definitivos", "Áudio" … */
  x: string;
  /** S3 key ("" for a document only on the digital platform). */
  k: string;
  /** Link to the digital platform (testes.iave.pt) when the paper is only there. */
  u?: string;
  /** Size in bytes. */
  t: number;
}

export type UnitKind = "exame" | "final" | "afericao" | "ensaio";

export interface UnitDoc {
  label: string;
  key: string;
  url: string;
  size: number;
}

export interface EduqaUnit {
  /** Identity of the prova: kind|grade|year|code|phase|component. */
  id: string;
  kind: UnitKind;
  level: "secundario" | "basico";
  cycle: string;
  /** Ano de escolaridade ("12", "11", "9", "6", "5", "4", "2"). */
  grade: string;
  year: string;
  /** Official code as the archive gives it ("635", "26"); "" for the old aferições without one. */
  officialCode: string;
  /** The code the site and the classifier use: "635", "92", "4-mat", "2-pem". */
  siteCode: string;
  /** Subject name without the code ("Matemática A"). */
  subject: string;
  /** "1" | "2" | "ee" | "1c2" (1.ª fase, 2.ª chamada) | "" (aferição and ensaio: single sitting). */
  phase: string;
  /** "" or the component of a prova split in two ("mat", "em", "cn"). */
  component: string;
  /** The archive's own name for the prova, with its notes ("(prova de aferição amostral)"). */
  archiveName: string;
  archivePhase: string;
  /** Papers to process: one PDF, or the cadernos (merged into one before processing). */
  papers: UnitDoc[];
  /** Official criteria (definitive when published). */
  criteria?: UnitDoc;
  /** Criteria of version 2, when the archive publishes them per version. */
  criteriaV2?: UnitDoc;
  /** Other versions of the paper: same questions in another order, so not processed. */
  otherVersions: UnitDoc[];
  /** The paper is only on the digital platform. */
  digitalUrl?: string;
  /** The prova's audio (MP3 tracks of the listening items), version 1 when it comes per version. */
  audio?: UnitDoc[];
  /** Why the unit is not processed (practical prova, no paper in the archive …). */
  skip?: string;
  /** Sort key: secundário first (12.º → 10.º), then 9.º → 1.º; newest year first; phases in order. */
  priority: number;
  /** Where the prova was found: the archive, or only on eduqa.pt so far (latest.ts mergeLatest). */
  source?: "archive" | "latest";
}

/** The catalogue embedded in the archive's index.html. */
export function parseArchiveIndex(html: string): RawDoc[] {
  const start = html.indexOf("var D = ");
  if (start < 0) throw new Error("O índice do arquivo EduQA já não traz o catálogo (var D).");
  const from = start + "var D = ".length;
  const end = html.indexOf("];", from);
  if (end < 0) throw new Error("Catálogo do arquivo EduQA incompleto.");
  const docs = JSON.parse(html.slice(from, end + 1)) as RawDoc[];
  if (!Array.isArray(docs) || !docs.length) throw new Error("Catálogo do arquivo EduQA vazio.");
  return docs;
}

/**
 * Public URL of an S3 key (each path segment encoded, as the archive page does). A key that is already an
 * absolute URL (a document found on eduqa.pt, latest.ts) is returned as it is.
 */
export function archiveUrl(key: string): string {
  if (/^https:\/\//i.test(key)) return key;
  return `${ARCHIVE_ORIGIN}/${key.split("/").map(encodeURIComponent).join("/")}`;
}

const plain = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ª/g, "a").replace(/º/g, "o").toLowerCase();

/** "Matemática A – 635" → { name: "Matemática A", code: "635", note: "" }. */
export function splitProvaName(p: string): { name: string; code: string; note: string } {
  const note = p.match(/\(([^)]*)\)\s*$/)?.[1] || "";
  const base = note ? p.slice(0, p.lastIndexOf("(")).trim() : p.trim();
  const m = base.match(/^(.*?)\s+[–-]\s+(\d{2,3})(?:\s*-\s*\w+)?$/);
  if (m) return { name: m[1].trim(), code: m[2], note };
  return { name: base, code: "", note };
}

export function phaseOf(f: string): string {
  const t = plain(f);
  if (t.includes("especial")) return "ee";
  if (t.includes("2.a chamada")) return "1c2";
  if (t.startsWith("2.a fase")) return "2";
  if (t.startsWith("1.a fase")) return "1";
  return "";
}

/** Practical provas (arts, music, physical education) have no written questions the pipeline can read. */
function practical(name: string): boolean {
  return /educa[cç][aã]o (art[ií]stica|f[ií]sica|musical|visual)|express[oõ]es|provas eletr[oó]nicas/i.test(name);
}

/** Secundário: the year the exam closes (11.º or 12.º), as the existing archive folders have it. */
export function secondaryGrade(code: string, year: number): string {
  // Before 2006, and the old-curriculum codes still used until 2009 (1xx–4xx, 9xx): exams of the 12.º ano.
  if (year < 2006 || /^[1-49]\d\d$/.test(code) && !["138", "239"].includes(code) && year < 2010) return "12";
  if (/^6\d\d$/.test(code) || ["138", "239", "706", "739", "839"].includes(code)) return "12";
  return "11";
}

const BASIC_BY_CODE: Record<string, [string, string]> = {
  // 2.º ano (aferição)
  "25": ["2", "2-pem"], "26": ["2", "2-mem"],
  // 4.º ano (provas finais 2014–2015)
  "41": ["4", "4-por"], "42": ["4", "4-mat"], "43": ["4", "4-plnm-a2"], "44": ["4", "4-plnm-b1"],
  // 5.º ano (aferição)
  "51": ["5", "5-ing"], "52": ["5", "5-pl2"], "55": ["5", "5-por"], "56": ["5", "5-mat"], "57": ["5", "5-hgp"], "58": ["5", "5-mcn"],
  // 6.º ano (provas finais 2012–2015)
  "61": ["6", "6-por"], "62": ["6", "6-mat"], "63": ["6", "6-plnm-a2"], "64": ["6", "6-plnm-b1"],
  // 9.º ano (provas finais); 22/23/28/29 are the codes before 2012
  "91": ["9", "91"], "92": ["9", "92"], "93": ["9", "93"], "94": ["9", "94"], "95": ["9", "95"],
  "22": ["9", "91"], "23": ["9", "92"], "28": ["9", "93"], "29": ["9", "94"],
};

/** Grade and site code of a prova do ensino básico; null when the system has no subject for it. */
export function basicIdentity(cycle: string, group: string, name: string, code: string, year: number): [string, string] | null {
  const n = plain(name);
  // The aferições before 2013 have no code: 4.º ano (1.º ciclo) and 6.º ano (2.º ciclo).
  if (!code && group === "Provas de Aferição") {
    const grade = cycle.startsWith("1") ? "4" : cycle.startsWith("2") ? "6" : "";
    if (!grade) return null;
    if (n.includes("matem")) return [grade, `${grade}-mat`];
    if (n.includes("portug")) return [grade, `${grade}-por`];
    return null;
  }
  // The ensaios use the codes of the provas finais of their cycle, which are not all the same subject as before.
  if (group === "Provas Ensaio") {
    const grade = cycle.startsWith("1") ? "4" : cycle.startsWith("2") ? "6" : "9";
    return [grade, code ? `${grade}-ensaio-${code}` : `${grade}-ensaio`];
  }
  const hit = BASIC_BY_CODE[code];
  if (!hit) return null;
  // Codes 28/29 were the 9.º ano PLNM until 2011, and later the 1.º ciclo physical education aferição.
  if ((code === "28" || code === "29") && !cycle.startsWith("3")) return null;
  if (code === "44" && year >= 2025) return null;
  return hit;
}

function componentOf(label: string): string {
  const t = plain(label);
  if (t.includes("componente de matem")) return "mat";
  if (t.includes("componente de estudo do meio")) return "em";
  if (t.includes("componente de ciencias")) return "cn";
  return "";
}

const NOT_CONTENT = /adaptad|braille|[aá]udio|gui[aã]o|ficha|grelha|oral|gerais|link provas|entrelinha/i;

function isPaper(x: string): boolean {
  return /^prova\b/i.test(x) && !NOT_CONTENT.test(x);
}

/** Adapted papers (larger print, Braille…) share the label of the regular ones ("Prova – Caderno 1"): the key tells. */
const ADAPTED_KEY = /adp|adapt|-el\d|braille|entrelinha/i;
/**
 * Documents found on eduqa.pt (absolute URL as key, latest.ts) are already classified by their link text, and
 * their file names do not follow this rule: "…_v1_v2_vadp_cc.pdf" is the criteria common to the regular versions.
 */
const adaptedKey = (d: RawDoc) => !/^https:\/\//i.test(d.k) && ADAPTED_KEY.test(d.k.split("/").pop() || "");

function isCriteria(x: string): boolean {
  return /^crit[ée]rios de classifica[çc][ãa]o/i.test(x) && !NOT_CONTENT.test(x);
}

const doc = (d: RawDoc): UnitDoc => ({ label: d.x, key: d.k, url: archiveUrl(d.k), size: d.t });

/**
 * The MP3 tracks of a prova ("Áudio", "Áudio – Faixa 2 – Versão 1"), in track order. Version 2 tracks are left out
 * when version 1 has its own (the site shows version 1); zipped audio and the adapted prova's script are not tracks.
 */
export function audioDocs(list: RawDoc[]): UnitDoc[] {
  const mp3 = list.filter((d) => /^[áa]udio\b/i.test(d.x.trim()) && /\.mp3$/i.test(d.k.replace(/[?#].*$/, "")));
  const v = (d: RawDoc) => d.x.match(/vers[ãa]o\s*(\d)/i)?.[1] || "";
  const hasV1 = mp3.some((d) => v(d) === "1");
  const track = (d: RawDoc) => +(d.x.match(/faixa\s*(\d+)/i)?.[1] || 0);
  return mp3.filter((d) => !hasV1 || v(d) !== "2").sort((a, b) => track(a) - track(b) || a.k.localeCompare(b.k)).map(doc);
}

const KIND_OF_GROUP: Record<string, UnitKind> = {
  "Provas Finais do Ensino Básico": "final",
  "Provas de Aferição": "afericao",
  "Provas Ensaio": "ensaio",
};

const GRADE_ORDER = ["12", "11", "10", "9", "8", "7", "6", "5", "4", "3", "2", "1"];
const PHASE_ORDER = ["1", "", "1c2", "2", "ee"];

function priorityOf(grade: string, year: string, phase: string): number {
  const g = GRADE_ORDER.indexOf(grade);
  return (g < 0 ? 99 : g) * 1_000_000 + (3000 - Number(year || 0)) * 100 + Math.max(0, PHASE_ORDER.indexOf(phase)) * 10;
}

/** Group the archive's documents into provas, choosing the paper(s) and criteria of each. */
export function buildUnits(docs: RawDoc[]): EduqaUnit[] {
  const groups = new Map<string, RawDoc[]>();
  for (const d of docs) {
    const k = [d.n, d.c, d.g, d.a, d.p, d.f].join("|");
    (groups.get(k) || groups.set(k, []).get(k)!).push(d);
  }

  const units: EduqaUnit[] = [];
  for (const list of groups.values()) {
    const first = list[0];
    const { name, code } = splitProvaName(first.p);
    const year = first.a;
    const secundario = first.n === "Secundário";
    const kind: UnitKind = secundario ? "exame" : KIND_OF_GROUP[first.g] || "final";
    const phase = kind === "afericao" || kind === "ensaio" ? "" : phaseOf(first.f);

    let grade = "";
    let siteCode = "";
    let skip: string | undefined;
    if (secundario) {
      grade = secondaryGrade(code, +year);
      siteCode = code;
      if (!code) skip = "Prova sem código no arquivo.";
    } else {
      const id = basicIdentity(first.c, first.g, name, code, +year);
      if (id) [grade, siteCode] = id;
      else {
        // Unmapped aferições since 2016 (practical provas): 2.º ano (2x) and 5.º ano (5x).
        grade = /^2\d$/.test(code) ? "2" : /^5\d$/.test(code) ? "5" : first.c.startsWith("1") ? "4" : first.c.startsWith("2") ? "6" : "9";
        siteCode = code || plain(name).replace(/[^a-z0-9]+/g, "-");
        skip = practical(name) ? "Prova prática: sem perguntas escritas para extrair." : "Disciplina sem correspondência no sistema.";
      }
    }
    if (!skip && practical(name)) skip = "Prova prática: sem perguntas escritas para extrair.";

    // Split a prova with components (Matemática e Estudo do Meio 2025) into one unit per component.
    const components = new Set(list.filter((d) => isPaper(d.x)).map((d) => componentOf(d.x)));
    if (!components.size) components.add("");
    for (const component of components) {
      const mine = list.filter((d) => componentOf(d.x) === component || (!componentOf(d.x) && !isPaper(d.x) && !isCriteria(d.x)));
      const papersAll = mine.filter((d) => isPaper(d.x));
      const files = papersAll.filter((d) => d.k && !adaptedKey(d));
      const digital = papersAll.find((d) => !d.k && d.u);

      let papers: RawDoc[] = [];
      let others: RawDoc[] = [];
      const v1 = files.filter((d) => /vers[ãa]o 1/i.test(d.x));
      // One caderno 1 and one caderno 2 (version 1 when the cadernos come in versions).
      const cad = [1, 2]
        .map((n) => files.filter((d) => new RegExp(`caderno ${n}`, "i").test(d.x)).sort((a, b) => Number(/vers[ãa]o 2/i.test(a.x)) - Number(/vers[ãa]o 2/i.test(b.x)))[0])
        .filter((d): d is RawDoc => !!d);
      if (cad.length) {
        papers = cad;
        others = files.filter((d) => !cad.includes(d));
      } else if (v1.length) {
        papers = [v1[0]];
        others = files.filter((d) => d !== v1[0]);
      } else if (files.length) {
        papers = [files.find((d) => /^prova$/i.test(d.x.trim())) || files[0]];
        others = files.filter((d) => d !== papers[0]);
      }

      const crits = list.filter((d) => d.k && isCriteria(d.x) && (componentOf(d.x) === component || !componentOf(d.x)));
      const rank = (d: RawDoc) =>
        (componentOf(d.x) === component && component ? 0 : 1) * 10 +
        (/vers[ãa]o 2/i.test(d.x) ? 5 : 0) +
        (/definitiv/i.test(d.x) ? 0 : 1);
      const ranked = [...crits].filter((d) => !adaptedKey(d)).sort((a, b) => rank(a) - rank(b));
      const criteria = ranked[0];
      // Criteria published per version: version 2 exams need their own answer key.
      const criteriaV2 = ranked.find((d) => /vers[ãa]o 2/i.test(d.x));

      const unitSkip = skip || (!papers.length && !digital ? "O arquivo não tem o enunciado desta prova." : undefined);
      units.push({
        id: [kind, grade, year, siteCode, phase, component].join("|"),
        kind,
        level: secundario ? "secundario" : "basico",
        cycle: first.c,
        grade,
        year,
        officialCode: code,
        siteCode,
        subject: name,
        phase,
        component,
        archiveName: first.p,
        archivePhase: first.f,
        papers: papers.map(doc),
        criteria: criteria ? doc(criteria) : undefined,
        criteriaV2: criteriaV2 ? doc(criteriaV2) : undefined,
        otherVersions: others.map(doc),
        digitalUrl: !papers.length && digital ? digital.u : undefined,
        audio: audioDocs(list),
        skip: unitSkip,
        priority: priorityOf(grade, year, phase),
      });
    }
  }

  // Two archive entries can name the same prova (a renamed subject in one year): keep the one with a paper.
  const byId = new Map<string, EduqaUnit>();
  for (const u of units) {
    const cur = byId.get(u.id);
    if (!cur || (!cur.papers.length && u.papers.length)) byId.set(u.id, u);
  }
  return [...byId.values()].sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
}

/** Identity of a prova as the queue and the duplicate check use it (see EduqaUnit.id). */
export function unitId(kind: string, grade: string, year: string, siteCode: string, phase: string, component = ""): string {
  return [kind, grade, year, siteCode, kind === "afericao" || kind === "ensaio" ? "" : phase, component].join("|");
}

/**
 * A digital prova's "PDF" is a one-page cover whose only content is a link to testes.iave.pt: there are no
 * questions in it, so it must not go to the pipeline.
 */
export function isLinkOnlyPdf(bytes: Uint8Array): boolean {
  if (bytes.length > 400_000) return false;
  const text = Buffer.from(bytes).toString("latin1");
  return /testes\.iave\.pt\/publication/i.test(text) && (text.match(/\/Type\s*\/Page[^s]/g) || []).length <= 2;
}
