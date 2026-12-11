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
];

const BY_CODE = new Map(LIST.map((s) => [s.code, s]));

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
};
export const areaOf = (s: SiteSubject): AreaId | undefined => AREA_OF[s.code];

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
