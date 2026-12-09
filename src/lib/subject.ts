// Subject from the exam code ("Prova 635"): the filename alone can't tell PLNM or PL2 apart from Português.
const BY_CODE: Record<string, string> = {
  "635": "Matemática A",
  "702": "Biologia e Geologia",
  "715": "Física e Química A",
  "91": "Português",
  "92": "Matemática",
  "623": "História A",
  "639": "Português",
  "706": "Desenho A",
  "839": "Português Língua Não Materna",
  "739": "Português Língua Não Materna",
  "239": "Português Língua Segunda",
  "138": "Português Língua Segunda",
};

/** Subject for an exam code ("635"), or "" when unknown. */
export function subjectByCode(code: string): string {
  return BY_CODE[String(code || "").trim()] || "";
}

/** `text`: filename, source URL and/or metadata subject; `examCode`: metadata.examCode ("635", "94/839"). */
export function examSubject(text: string, examCode?: string): string {
  const code = String(examCode || "").match(/(\d{3})(?!\d)(?!.*\d{3})/)?.[1] || text.match(/_(\d{3})(?!\d)/)?.[1];
  if (code && BY_CODE[code]) return BY_CODE[code];
  const t = text.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  if (/nao[\s-]*materna/.test(t)) return BY_CODE["839"];
  if (/lingua[\s-]*segunda/.test(t)) return BY_CODE["239"];
  if (t.includes("historia")) return "História A";
  if (t.includes("desenho")) return "Desenho A";
  if (t.includes("matemat")) return "Matemática A";
  if (t.includes("portugues")) return "Português";
  return "Exame";
}

/** "1ª Fase" / "2fase" → "1.ª fase". */
export function phaseLabel(text: string): string {
  if (/[ée]poca\s+especial/i.test(String(text || ""))) return "época especial";
  const n = String(text || "").match(/([12])\s*\.?\s*[ªa]?\s*-?\s*fase/i)?.[1];
  return n ? `${n}.ª fase` : "";
}
