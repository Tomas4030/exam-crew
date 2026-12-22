/**
 * Subjects of the public site, keyed by exam code ("Prova 702"). The code is the reliable key: file names and the
 * pipeline's subject label disagree (e.g. Latim A files labelled "Literatura Portuguesa").
 * `taxonomy`: subject name in pipeline/data/taxonomy.json whose topics the questions were tagged with.
 * `icon`: a Lucide icon in src/site-export/icons.
 */
export interface SiteSubject {
  code: string;
  name: string;
  slug: string;
  icon: string;
  color: string;
  taxonomy?: string;
  /** Official number of a prova do ensino básico ("25"), whose `code` is the site's own key ("2-pem"). */
  official?: string;
}

const S = (code: string, name: string, slug: string, icon: string, color: string, taxonomy?: string): SiteSubject => ({
  code, name, slug, icon, color, taxonomy,
});

const LIST: SiteSubject[] = [
  S("635", "Matemática A", "matematica-a", "sigma", "#2f5fd0", "Matemática A"),
  S("735", "Matemática B", "matematica-b", "chart-line", "#3a6fb0", "Matemática B"),
  S("835", "MACS", "macs", "calculator", "#c2410c", "MACS"),
  S("639", "Português", "portugues", "book-open", "#b4235a", "Português"),
  S("739", "Português Língua Não Materna (A2)", "portugues-lingua-nao-materna-a2", "languages", "#9d3b6c", "Português"),
  S("839", "Português Língua Não Materna (B1)", "portugues-lingua-nao-materna-b1", "languages", "#9d3b6c", "Português"),
  S("239", "Português Língua Segunda", "portugues-lingua-segunda", "book-open-text", "#9d3b6c", "Português"),
  S("138", "Português Língua Segunda (surdez)", "portugues-lingua-segunda-surdez", "book-open-text", "#9d3b6c", "Português"),
  S("623", "História A", "historia-a", "landmark", "#8a5a14", "História A"),
  S("723", "História B", "historia-b", "scroll-text", "#946b2d", "História B"),
  S("724", "História da Cultura e das Artes", "historia-da-cultura-e-das-artes", "palette", "#a8457a", "História da Cultura e das Artes"),
  S("706", "Desenho A", "desenho-a", "pencil-ruler", "#6d4bb3", "Desenho A"),
  S("702", "Biologia e Geologia", "biologia-e-geologia", "dna", "#1f8a5b", "Biologia e Geologia"),
  S("715", "Física e Química A", "fisica-e-quimica-a", "flask-conical", "#13837a", "Física e Química A"),
  S("719", "Geografia A", "geografia-a", "earth", "#2b7bb9", "Geografia A"),
  S("714", "Filosofia", "filosofia", "brain", "#4a5d8a", "Filosofia"),
  S("712", "Economia A", "economia-a", "trending-up", "#b7791f", "Economia A"),
  S("708", "Geometria Descritiva A", "geometria-descritiva-a", "drafting-compass", "#5b6475", "Geometria Descritiva A"),
  S("550", "Inglês", "ingles", "languages", "#2563a8", "Inglês"),
  S("517", "Francês", "frances", "languages", "#3451a1", "Francês"),
  // From the exam covers: 547 is Espanhol iniciação (bienal), 847 continuação (bienal); 501 Alemão is iniciação.
  S("547", "Espanhol (iniciação)", "espanhol-iniciacao", "languages", "#c0392b", "Espanhol Iniciação"),
  S("847", "Espanhol (continuação)", "espanhol", "languages", "#c0392b", "Espanhol"),
  S("501", "Alemão", "alemao", "languages", "#4b5563", "Alemão"),
  S("848", "Mandarim", "mandarim", "languages", "#b91c1c"),
  S("849", "Italiano", "italiano", "languages", "#15803d"),
  S("732", "Latim A", "latim-a", "library", "#7c5c3b", "Latim A"),
  S("734", "Literatura Portuguesa", "literatura-portuguesa", "book-marked", "#8e3b5a", "Literatura Portuguesa"),
  // Provas finais do 9.º ano, tagged with the 3.º ciclo topics (PLNM and PL2 against Português, as in the 12.º).
  S("91", "Português", "portugues", "book-open", "#b4235a", "Português 9.º ano"),
  S("92", "Matemática", "matematica", "sigma", "#2f5fd0", "Matemática 9.º ano"),
  S("93", "Português Língua Não Materna (A2)", "portugues-lingua-nao-materna-a2", "languages", "#9d3b6c", "Português 9.º ano"),
  S("94", "Português Língua Não Materna (B1)", "portugues-lingua-nao-materna-b1", "languages", "#9d3b6c", "Português 9.º ano"),
  S("95", "Português Língua Segunda", "portugues-lingua-segunda", "book-open-text", "#9d3b6c", "Português 9.º ano"),
  // Provas do ensino básico (2.º, 4.º, 5.º, 6.º e 8.º ano): codes "<grade>-<subject>" from the archive file name (see
  // basicGradeCode). `official`: the number on the covers (and in the EduQA archive). PLNM and PL2 are tagged against Português.
  { ...S("2-pem", "Português e Estudo do Meio", "portugues-e-estudo-do-meio", "book-open", "#b4235a", "Português e Estudo do Meio 2.º ano"), official: "25" },
  { ...S("2-mem", "Matemática e Estudo do Meio", "matematica-e-estudo-do-meio", "sigma", "#2f5fd0", "Matemática e Estudo do Meio 2.º ano"), official: "26" },
  { ...S("4-por", "Português", "portugues", "book-open", "#b4235a", "Português 4.º ano"), official: "41" },
  { ...S("4-mat", "Matemática", "matematica", "sigma", "#2f5fd0", "Matemática 4.º ano"), official: "42" },
  { ...S("4-plnm-a2", "Português Língua Não Materna (A2)", "portugues-lingua-nao-materna-a2", "languages", "#9d3b6c", "Português 4.º ano"), official: "43" },
  { ...S("4-plnm-b1", "Português Língua Não Materna (B1)", "portugues-lingua-nao-materna-b1", "languages", "#9d3b6c", "Português 4.º ano"), official: "44" },
  { ...S("5-por", "Português", "portugues", "book-open", "#b4235a", "Português 5.º ano"), official: "55" },
  { ...S("5-mat", "Matemática", "matematica", "sigma", "#2f5fd0", "Matemática 5.º ano"), official: "56" },
  { ...S("5-mcn", "Matemática e Ciências Naturais", "matematica-e-ciencias-naturais", "flask-conical", "#1f8a5b", "Matemática e Ciências Naturais 5.º ano"), official: "58" },
  { ...S("5-hgp", "História e Geografia de Portugal", "historia-e-geografia-de-portugal", "landmark", "#8a5a14", "História e Geografia de Portugal 5.º ano"), official: "57" },
  { ...S("5-ing", "Inglês", "ingles", "languages", "#2563a8", "Inglês 5.º ano"), official: "51" },
  { ...S("5-pl2", "Português Língua Segunda", "portugues-lingua-segunda", "book-open-text", "#9d3b6c", "Português 5.º ano"), official: "52" },
  { ...S("6-por", "Português", "portugues", "book-open", "#b4235a", "Português 6.º ano"), official: "61" },
  { ...S("6-mat", "Matemática", "matematica", "sigma", "#2f5fd0", "Matemática 6.º ano"), official: "62" },
  { ...S("6-plnm-a2", "Português Língua Não Materna (A2)", "portugues-lingua-nao-materna-a2", "languages", "#9d3b6c", "Português 6.º ano"), official: "63" },
  { ...S("6-plnm-b1", "Português Língua Não Materna (B1)", "portugues-lingua-nao-materna-b1", "languages", "#9d3b6c", "Português 6.º ano"), official: "64" },
  { ...S("8-por", "Português", "portugues", "book-open", "#b4235a", "Português 8.º ano"), official: "85" },
  { ...S("8-mat", "Matemática", "matematica", "sigma", "#2f5fd0", "Matemática 8.º ano"), official: "86" },
  { ...S("8-cnfq", "Ciências Naturais e Físico-Química", "ciencias-naturais-e-fisico-quimica", "flask-conical", "#13837a", "Ciências Naturais e Físico-Química 8.º ano"), official: "88" },
  { ...S("8-his", "História", "historia", "landmark", "#8a5a14", "História 8.º ano"), official: "87" },
  { ...S("8-ing", "Inglês", "ingles", "languages", "#2563a8", "Inglês 8.º ano"), official: "81" },
  { ...S("8-pl2", "Português Língua Segunda", "portugues-lingua-segunda", "book-open-text", "#9d3b6c", "Português 8.º ano"), official: "82" },
];

const BY_CODE = new Map(LIST.map((s) => [s.code, s]));

/**
 * Exam codes of earlier years whose discipline continues today under another code (or another school year): História was
 * prova 123 until 2006 and is 623 since. Their exams go on the current discipline's page instead of one of their own.
 * Only the same discipline: Biologia (102, 602) and Geologia (120, 620) sat beside Biologia e Geologia (702), so they stay
 * apart, as Física and Química do. Levels come from the exam covers (Espanhol 147, 247 and 747: iniciação; 347: continuação).
 * `until`: last year of the old use of a code that was given to another prova later (138 was Português A until 2007).
 */
const SUCCESSORS: { codes: string[]; to: string; grade: "11" | "12"; until?: number }[] = [
  { codes: ["123"], to: "623", grade: "12" },
  { codes: ["135", "435"], to: "635", grade: "12" },
  { codes: ["138"], to: "639", grade: "12", until: 2007 },
  { codes: ["139"], to: "639", grade: "12" },
  { codes: ["239"], to: "138", grade: "12" },
  { codes: ["119"], to: "719", grade: "11" },
  { codes: ["114"], to: "714", grade: "11" },
  { codes: ["132"], to: "732", grade: "11" },
  { codes: ["117", "217", "317", "417", "517", "617"], to: "517", grade: "11" },
  { codes: ["126", "150", "226", "227", "250", "326", "350", "426", "450", "550", "626", "650", "726", "826", "926"], to: "550", grade: "11" },
  { codes: ["101", "201", "301", "401"], to: "501", grade: "11" },
  { codes: ["147", "247", "747"], to: "547", grade: "11" },
  { codes: ["347"], to: "847", grade: "11" },
];

/** The current discipline of an exam of the secundário, when it is on another page; undefined when it is where it belongs. */
export function currentSubjectOf(p: { code: string; grade: string; year: string | number; subject: SiteSubject }): { subject: SiteSubject; grade: string } | undefined {
  if (p.grade !== "11" && p.grade !== "12") return undefined;
  const s = SUCCESSORS.find((x) => x.codes.includes(p.code) && (!x.until || (+p.year > 0 && +p.year <= x.until)));
  const subject = s && BY_CODE.get(s.to);
  if (!s || !subject || (p.grade === s.grade && p.subject.slug === subject.slug)) return undefined;
  return { subject, grade: s.grade };
}

/** Areas of the home page filter (the designer's grouping). A subject without one shows only under "Todas". */
export const AREAS = [
  { id: "ciencias", label: "Ciências e Matemática" },
  { id: "linguas", label: "Línguas" },
  { id: "humanidades", label: "Humanidades e Sociais" },
  { id: "artes", label: "Artes" },
] as const;
export type AreaId = (typeof AREAS)[number]["id"];
const AREA_OF: Record<string, AreaId> = {
  "635": "ciencias", "735": "ciencias", "835": "ciencias", "702": "ciencias", "715": "ciencias", "92": "ciencias",
  "639": "humanidades", "623": "humanidades", "723": "humanidades", "724": "humanidades", "719": "humanidades",
  "714": "humanidades", "712": "humanidades", "734": "humanidades", "91": "humanidades",
  "739": "linguas", "839": "linguas", "239": "linguas", "138": "linguas", "550": "linguas", "517": "linguas",
  "547": "linguas", "847": "linguas", "501": "linguas", "848": "linguas", "849": "linguas", "732": "linguas",
  "93": "linguas", "94": "linguas", "95": "linguas",
  "706": "artes", "708": "artes",
  "2-mem": "ciencias", "4-mat": "ciencias", "5-mat": "ciencias", "5-mcn": "ciencias", "6-mat": "ciencias", "8-mat": "ciencias",
  "8-cnfq": "ciencias", "2-pem": "humanidades", "4-por": "humanidades", "5-por": "humanidades", "5-hgp": "humanidades",
  "6-por": "humanidades", "8-por": "humanidades", "8-his": "humanidades",
  "4-plnm-a2": "linguas", "4-plnm-b1": "linguas", "5-ing": "linguas", "5-pl2": "linguas", "6-plnm-a2": "linguas",
  "6-plnm-b1": "linguas", "8-ing": "linguas", "8-pl2": "linguas",
};
/**
 * Old subjects the table does not know (1997–2008 exams, named from their label) get an area by name, so every
 * subject shows under one of the filter's areas.
 */
const AREA_BY_NAME: [RegExp, AreaId][] = [
  [/^(inglês|francês|alemão|espanhol|latim|grego|italiano|mandarim)\b/i, "linguas"],
  [/^(desenho|teoria d[ao]|materiais e técnicas|história d[ae] arte|geometria descritiva)/i, "artes"],
  [/^(biologia|geologia|química|física|matemática|ciências|sistemas digitais|estrutura|aplicações informáticas|técnicas de informática)/i, "ciencias"],
  [/^(filosofia|psicologia|psicossociologia|sociologia|história|geografia|introdução|economia|português|comunicação|direito)/i, "humanidades"],
];
export const areaOf = (s: SiteSubject): AreaId | undefined =>
  AREA_OF[s.code] || (s.code ? undefined : AREA_BY_NAME.find(([re]) => re.test(s.name))?.[1]);

/** Last 3-digit code in "94/839" or "Prova 702", or the 2-digit 9.º ano codes. */
export function examCodeOf(raw: unknown): string {
  const t = String(raw ?? "");
  return t.match(/(\d{3})(?!.*\d{3})/)?.[1] || t.match(/\b(9[1-5])\b/)?.[1] || "";
}

/**
 * Code of a prova final do 9.º ano from the archive file name (/9ano/<year>-<phase>fase/<file>.pdf), for exams
 * whose cover gave no code. Same rule as ninth_grade_code in pipeline/src/topics/classify.py.
 */
export function ninthGradeCode(source: string): string {
  if (!/\/9ano\//i.test(source)) return "";
  const name = (source.split("/").pop() || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (name.includes("materna")) return name.match(/9[34]/)?.[0] || "93";
  if (name.includes("segunda") || /(^|\D)95(\D|$)/.test(name)) return "95";
  if (name.includes("matem")) return "92";
  if (name.includes("portug")) return "91";
  return "";
}

/**
 * Code of a prova of the 2.º, 4.º, 5.º, 6.º or 8.º ano from the archive path
 * (/<grade>ano/<year>[-<phase>fase]/<file>.pdf); "" for any other exam and for the practical provas (Educação Física,
 * artes, TIC). Same rule as basic_grade_code in pipeline/src/topics/classify.py; both are tested with
 * pipeline/tests/fixtures/basic_grade_codes.json.
 */
export function basicGradeCode(source: string): string {
  const m = source.match(/\/([24568])ano\/(\d{4})/i);
  if (!m) return "";
  const [grade, year] = [m[1], +m[2]];
  const name = (source.split("/").pop() || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  let short = "";
  if (grade === "2") short = name.includes("portug") ? "pem" : name.includes("matem") ? "mem" : "";
  else if (name.includes("materna")) {
    const lvl = name.match(new RegExp(`(^|\\D)${grade}([34])(\\D|$)`))?.[2];
    // The 6.º ano 2012 files carry no level; from 2013 a plain file sits next to the "-64" one, so it is A2.
    short = lvl ? `plnm-${lvl === "3" ? "a2" : "b1"}` : grade === "6" && year >= 2013 ? "plnm-a2" : "";
  } else if (name.includes("segunda")) short = "pl2";
  else if ((grade === "5" || grade === "8") && name.includes("ciencias")) short = grade === "5" ? "mcn" : "cnfq";
  else if (name.includes("matem") || /(^|[^a-z])mat([^a-z]|$)/.test(name)) short = "mat";
  else if ((grade === "5" || grade === "8") && name.includes("histor")) short = grade === "5" ? "hgp" : "his";
  else if ((grade === "5" || grade === "8") && name.includes("ingles")) short = "ing";
  else if (name.includes("port")) short = "por";
  return short ? `${grade}-${short}` : "";
}

/**
 * What a paper is: the secundário sits exames nacionais, the 9.º ano provas finais. The 2.º, 5.º and 8.º ano sit provas
 * de aferição; the 4.º and 6.º ano sat provas de aferição until the provas finais began (4.º ano in 2013, 6.º ano in
 * 2012), and the archive has none after 2015.
 */
export type ExamKind = "exame" | "final" | "afericao";
export function examKindOf(grade: string, year: string | number): ExamKind {
  const y = +year || 0;
  if (grade === "2" || grade === "5" || grade === "8") return "afericao";
  if (grade === "4") return y >= 2013 ? "final" : "afericao";
  if (grade === "6") return y >= 2012 ? "final" : "afericao";
  if (grade === "9") return "final";
  return "exame";
}

/** The official exam number to show ("Prova 702"); the site's own codes ("4-mat") are not shown. */
export const shownCode = (code: string): string => (/^\d+$/.test(code) ? code : "");

/**
 * The number of one exam: its own code ("850" for an Inglês exam listed under 550), or the subject's official one for
 * a prova do ensino básico; none for the 4.º and 6.º ano provas de aferição before the provas finais (they had none).
 */
export function paperCode(p: { code: string; subject: SiteSubject; grade: string; kind: ExamKind }): string {
  if (/^\d+$/.test(p.code)) return p.code;
  if (p.kind === "afericao" && (p.grade === "4" || p.grade === "6")) return "";
  return p.subject.official || BY_CODE.get(p.code)?.official || "";
}

/**
 * The number shown for a subject: the table's (or official) one; otherwise (an old subject, or a page whose exams
 * mostly carry other codes) its
 * exams' code ("140"), or two codes ("124/224"). Many codes (old language exams: one per level) show "Várias".
 */
export function subjectCode(s: SiteSubject, papers: { code: string }[]): string {
  if (s.official) return s.official;
  const count = new Map<string, number>();
  for (const p of papers) if (/^\d+$/.test(p.code)) count.set(p.code, (count.get(p.code) || 0) + 1);
  const coded = [...count.values()].reduce((a, b) => a + b, 0);
  // The table's code, when most of the page's exams carry it (11.º Inglês: 550, with a few old 850 and 750). The old
  // 12.º Inglês page (1997–2008) has a handful of 550 exams among 15 codes: not "Prova 550".
  if (/^\d+$/.test(s.code) && (count.get(s.code) || 0) * 2 >= coded) return s.code;
  const codes = [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([c]) => c);
  return codes.length === 0 ? "" : codes.length <= 2 ? codes.sort().join("/") : "Várias";
}

/** Every subject name the site can show. */
export function siteSubjectNames(): Set<string> {
  return new Set(LIST.map((s) => s.name));
}

export function subjectByExamCode(code: string): SiteSubject | undefined {
  return BY_CODE.get(code);
}

/** A subject the table does not know (no exam code): named from the pipeline's label. */
export function fallbackSubject(name: string): SiteSubject {
  const clean = name.trim() || "Exame";
  return { code: "", name: clean, slug: slugify(clean), icon: "file-text", color: "#3a7f75" };
}

export function slugify(text: string): string {
  return String(text || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}
