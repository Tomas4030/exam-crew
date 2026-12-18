/**
 * Bom Aluno · correção numérica determinística (contrato C12): parte pura (sem ficheiros), também usada no navegador.
 *
 * As regras aprovadas vivem em `<dataDir>/correcao-numerica.json` = { v:1, rules:{ "<itemId>@<v>": entrada } }.
 * Aqui: formato, validação, propostas a partir da resposta oficial (sem IA: só leitura sintática do texto) e
 * leitura/escrita atómica. Uma proposta nunca fica aprovada sozinha: a aprovação é sempre decisão humana.
 */
import type { Paper } from "../siteExport/model";
import type { Identity } from "./identity";

export type NumValue = number | string; // number, ou "p/q"
export interface NumAnswer { value: NumValue; unit?: string }
export interface NumRule {
  answers: NumAnswer[];
  tolerance?: { abs?: number; rel?: number };
  rounding?: { mode: "decimals" | "sig"; digits: number; required: boolean };
  units?: { required: boolean; accepted: Record<string, number> };
  demonstration?: boolean;
}
export type NumStatus = "aprovada" | "proposta" | "rejeitada";
export interface NumRuleEntry {
  rev: string;
  status: NumStatus;
  proposedFrom?: string;
  approvedBy?: string;
  approvedAt?: string;
  rule: NumRule;
}
export interface NumFile { v: 1; rules: Record<string, NumRuleEntry> }


/* ------------------------------------------------------------------ validation */

const FRAC = /^[+-]?\d+\/\d+$/;

export function numValueOf(v: NumValue): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && FRAC.test(v.trim())) {
    const [p, q] = v.trim().split("/").map(Number);
    return q === 0 ? null : p / q;
  }
  return null;
}

/** Erros legíveis (lista vazia = regra válida). */
export function validateNumRule(rule: unknown): string[] {
  const errors: string[] = [];
  if (!rule || typeof rule !== "object" || Array.isArray(rule)) return ["A regra não é um objeto."];
  const r = rule as Partial<NumRule>;
  if (!Array.isArray(r.answers) || r.answers.length === 0) errors.push("Indica pelo menos uma resposta aceite (answers).");
  else {
    r.answers.forEach((a, i) => {
      if (!a || typeof a !== "object" || numValueOf(a.value as NumValue) === null) errors.push(`Resposta ${i + 1}: o valor tem de ser um número ou uma fração «p/q» (denominador diferente de zero).`);
      if (a && a.unit !== undefined && (typeof a.unit !== "string" || !a.unit.trim() || a.unit.length > 24)) errors.push(`Resposta ${i + 1}: a unidade tem de ser um texto curto.`);
    });
  }
  if (r.tolerance !== undefined) {
    const t = r.tolerance;
    if (!t || typeof t !== "object") errors.push("tolerance tem de ser um objeto { abs?, rel? }.");
    else for (const k of ["abs", "rel"] as const) {
      if (t[k] !== undefined && (typeof t[k] !== "number" || !Number.isFinite(t[k]) || (t[k] as number) < 0)) errors.push(`tolerance.${k} tem de ser um número maior ou igual a zero.`);
    }
  }
  if (r.rounding !== undefined) {
    const g = r.rounding;
    if (!g || (g.mode !== "decimals" && g.mode !== "sig")) errors.push("rounding.mode tem de ser «decimals» ou «sig».");
    else {
      const min = g.mode === "sig" ? 1 : 0;
      if (!Number.isInteger(g.digits) || g.digits < min || g.digits > 15) errors.push(`rounding.digits tem de ser um inteiro entre ${min} e 15.`);
      if (typeof g.required !== "boolean") errors.push("rounding.required tem de ser verdadeiro ou falso.");
    }
  }
  if (r.units !== undefined) {
    const u = r.units;
    if (!u || typeof u.required !== "boolean" || !u.accepted || typeof u.accepted !== "object" || Array.isArray(u.accepted)) errors.push("units tem de ter required (verdadeiro/falso) e accepted (unidade → fator).");
    else {
      for (const [k, f] of Object.entries(u.accepted)) if (!k.trim() || typeof f !== "number" || !Number.isFinite(f) || f <= 0) errors.push(`units.accepted «${k}»: o fator tem de ser um número maior que zero.`);
      const hasUnit = Object.keys(u.accepted).length > 0 || (r.answers ?? []).some((a) => a?.unit);
      if (u.required && !hasUnit) errors.push("A unidade é obrigatória mas nenhuma unidade foi indicada.");
    }
  }
  if (r.demonstration !== undefined && typeof r.demonstration !== "boolean") errors.push("demonstration tem de ser verdadeiro ou falso.");
  return errors;
}

/* ------------------------------------------------------------------ reading an official answer */

export interface ParsedNumber {
  value: NumValue;
  unit: string;
  /** casas decimais da mantissa, como escritas */
  decimals: number;
  /** expoente de dez (notação científica); 0 nos outros casos */
  exp: number;
  kind: "int" | "decimal" | "sci" | "fraction";
}

const UNIT_TOKEN = /^[A-Za-zµμΩ°%][A-Za-zµμΩ°%·/^\-⁻¹²³]*[0-9]*$/;
const STOP = new Set(["e", "ou", "a", "o", "as", "os", "de", "da", "do", "um", "uma", "se", "que", "em", "no", "na"]);

function validUnit(raw: string): string | null {
  const u = raw.trim().replace(/[.;]$/, "").trim();
  if (!u) return "";
  const tokens = u.split(/\s+/);
  if (tokens.length > 3) return null;
  for (const t of tokens) {
    if (!UNIT_TOKEN.test(t) || STOP.has(t.toLowerCase())) return null;
    if (/^[A-Za-zµμ]+$/.test(t) && t.length > 4) return null; // palavra, não unidade
  }
  return tokens.join(" ");
}

const normalize = (text: string) =>
  text
    .replace(/[−–—‒]/g, "-")
    .replace(/[     ]/g, " ")
    .replace(/\*\*|__|\$/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.;]$/, "")
    .trim();

/** Lê «2,5 m/s», «−3,0 × 10^-2 mol», «1/2», «3e-2». Devolve null se não for claramente UM número (com unidade opcional). */
export function parseNumeric(text: string): ParsedNumber | null {
  const t = normalize(String(text || ""));
  if (!t || t.length > 64 || /[\r\n]/.test(String(text).trim())) return null;
  const dec = (s: string) => Number(s.replace(",", "."));
  const decimalsOf = (s: string) => (/[.,](\d+)$/.exec(s)?.[1].length ?? 0);

  if (/^[+-]?\d+\s+\/|^[+-]?\d+\/\s+/.test(t)) return null; // «6 / 8»: alternativas, não uma fração
  let m = /^([+-]?\d+)\/(\d+)(?!\d)(.*)$/.exec(t);
  if (m) {
    if (Number(m[2]) === 0) return null;
    const unit = validUnit(m[3]);
    if (unit === null) return null;
    return { value: `${Number(m[1])}/${Number(m[2])}`, unit, decimals: 0, exp: 0, kind: "fraction" };
  }
  m = /^([+-]?\d+(?:[.,]\d+)?)\s*(?:[×xX*·]\s*10\s*(?:\^|\*\*)?\s*\{?([+-]?\d+)\}?)(?!\d)(.*)$/.exec(t);
  if (m) {
    const unit = validUnit(m[3]);
    if (unit === null) return null;
    return { value: dec(m[1]) * 10 ** Number(m[2]), unit, decimals: decimalsOf(m[1]), exp: Number(m[2]), kind: "sci" };
  }
  m = /^([+-]?\d+(?:[.,]\d+)?)[eE]([+-]?\d+)(?!\d)(.*)$/.exec(t);
  if (m) {
    const unit = validUnit(m[3]);
    if (unit === null) return null;
    return { value: dec(m[1]) * 10 ** Number(m[2]), unit, decimals: decimalsOf(m[1]), exp: Number(m[2]), kind: "sci" };
  }
  m = /^([+-]?\d+(?:[.,]\d+)?)(?![\d.,])\s*(.*)$/.exec(t);
  if (m) {
    if (/^[+-]?\d{1,3}(\.\d{3})+$/.test(m[1])) return null; // «1.000»: separador de milhares ou decimal? não se adivinha
    const unit = validUnit(m[2]);
    if (unit === null) return null;
    const d = decimalsOf(m[1]);
    const value = dec(m[1]);
    return { value, unit, decimals: d, exp: 0, kind: d ? "decimal" : "int" };
  }
  return null;
}

/* ------------------------------------------------------------------ proposals */

export interface NumCandidate {
  id: string;
  v: string;
  rev: string;
  type: string;
  isChoice?: boolean;
  hasParts?: boolean;
  /** resposta oficial (q.answer) */
  answer: string;
  /** enunciado (para ver se pede demonstração, aproximação, ou se fixa a unidade) */
  statement?: string;
  /** a pergunta tem opções: um número na resposta aponta para uma opção, não é uma resposta numérica */
  hasOptions?: boolean;
}

/* Unidades escritas em maiúsculas pela extração («M2», «KG»): só se aceitam as conhecidas, na grafia certa. */
const CAPS_UNITS: Record<string, string> = {
  M: "m", M2: "m²", M3: "m³", CM: "cm", CM2: "cm²", CM3: "cm³", MM: "mm", MM2: "mm²", KM: "km", KM2: "km²", DM: "dm", DM2: "dm²", DM3: "dm³",
  KG: "kg", G: "g", MG: "mg", L: "L", ML: "mL", DL: "dL", CL: "cL", "MG/L": "mg/L", "G/L": "g/L", "KG/M3": "kg/m³", "G/CM3": "g/cm³",
  S: "s", H: "h", MIN: "min", DIAS: "dias", ANOS: "anos", UA: "UA", J: "J", KJ: "kJ", N: "N", W: "W", KW: "kW", V: "V", A: "A", PA: "Pa", HZ: "Hz",
  K: "K", MOL: "mol", "M/S": "m/s", "KM/H": "km/h", "M/S2": "m/s²", "MOL/DM3": "mol/dm³", "%": "%", "°C": "°C",
};
/** Grafia certa de uma unidade; null se vier em maiúsculas e não for conhecida (não se adivinha). */
export function canonicalUnit(u: string): string | null {
  if (!u) return u;
  if (/[a-zµμ]/.test(u) || !/[A-Z]/.test(u)) return u;
  return CAPS_UNITS[u.replace(/\s+/g, "")] ?? null;
}
/** Variantes aceites de uma unidade com expoente: «m²» aceita também «m2» e «m^2». */
function unitVariants(u: string): Record<string, number> {
  const out: Record<string, number> = { [u]: 1 };
  if (/[²³]/.test(u)) {
    out[u.replace(/²/g, "2").replace(/³/g, "3")] = 1;
    out[u.replace(/²/g, "^2").replace(/³/g, "^3")] = 1;
  }
  return out;
}
const DEMONSTRATION = /(apresent[ae]\s+(todos\s+)?os\s+c[áa]lculos|mostr[ae]\s+como|explic[ae]|justific[ae]|apresent[ae]\s+o\s+(teu\s+|seu\s+)?racioc[íi]nio|indic[ae]\s+(todos\s+)?os\s+c[áa]lculos|percurso|deve(s|r[áa])?\s+apresentar)/i;
const APPROXIMATION = /(arredond|aproximad|valor\s+aproximado|casas\s+decimais|algarismos\s+significativos|às\s+(décimas|centésimas|milésimas|unidades))/i;
const UNIT_NAMES: Record<string, string[]> = {
  m: ["metros?"], cm: ["cent[íi]metros?"], mm: ["mil[íi]metros?"], km: ["quil[óo]metros?"], kg: ["quilogramas?"], g: ["gramas?"],
  s: ["segundos?"], h: ["horas?"], min: ["minutos?"], dias: ["dias"], "m²": ["metros\\s+quadrados"], "cm²": ["cent[íi]metros\\s+quadrados"], L: ["litros?"],
};
const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\/]/g, (c) => "\\" + c);
/** O enunciado já fixa a unidade («____ kg», «(em m)», «em metros»): o aluno não a tem de escrever. */
function unitFixedBy(statement: string, unit: string): boolean {
  const u = esc(unit);
  if (new RegExp(`(\\(\\s*em\\s+${u}\\s*\\)|_{2,}\\s*${u}(?![\\p{L}\\d])|…\\s*${u}(?![\\p{L}\\d])|\\.{3}\\s*${u}(?![\\p{L}\\d]))`, "iu").test(statement)) return true;
  return (UNIT_NAMES[unit] || []).some((n) => new RegExp(`\\bem\\s+${n}\\b`, "i").test(statement));
}

const NON_NUMERIC_TYPES = /^(multiple_choice|true_false|matching|ordering|essay|proof)$/;

export function ruleFromParsed(p: ParsedNumber, statement = ""): NumRule {
  const rule: NumRule = { answers: [p.unit ? { value: p.value, unit: p.unit } : { value: p.value }] };
  // Sem pedido de aproximação no enunciado, o valor é exato (meia unidade aceitaria 2,254 para 2,25).
  if ((p.kind === "decimal" || p.kind === "sci") && APPROXIMATION.test(statement)) {
    // meia unidade do último algarismo escrito: aceita a mesma resposta arredondada de outra forma
    const abs = 0.5 * 10 ** (p.exp - p.decimals);
    rule.tolerance = { abs: Number(abs.toPrecision(6)) };
  }
  if (p.unit) rule.units = { required: !unitFixedBy(statement, p.unit), accepted: unitVariants(p.unit) };
  if (DEMONSTRATION.test(statement)) rule.demonstration = true;
  return rule;
}

/**
 * Propostas para itens de resposta curta cuja resposta oficial é claramente um número (com ou sem unidade).
 * Não toca em ficheiros nem aprova nada: devolve `status:"proposta"`.
 */
export function proposeNumericRules(items: NumCandidate[]): { key: string; entry: NumRuleEntry }[] {
  const out: { key: string; entry: NumRuleEntry }[] = [];
  for (const it of items) {
    if (it.isChoice || it.hasParts || it.hasOptions || NON_NUMERIC_TYPES.test(it.type)) continue;
    const parsed = parseNumeric(it.answer);
    if (!parsed) continue;
    const unit = canonicalUnit(parsed.unit);
    if (unit === null) continue; // unidade em maiúsculas desconhecida: não se adivinha
    parsed.unit = unit;
    out.push({
      key: `${it.id}@${it.v}`,
      entry: { rev: it.rev, status: "proposta", proposedFrom: it.answer.trim().slice(0, 64), rule: ruleFromParsed(parsed, it.statement || "") },
    });
  }
  return out;
}

/** Candidatos a partir das provas carregadas (só leitura; os ids vêm do livro de identidade, nada é gravado). */
export function numericCandidates(papers: Paper[], idn: Identity): NumCandidate[] {
  const out: NumCandidate[] = [];
  for (const p of papers) {
    const e = p.versions[0];
    if (!e) continue;
    for (const q of e.questions) {
      if (!q.answer || q.isChoice) continue;
      const id = idn.itemOf(p, e, q);
      const v = e.version || "1";
      out.push({ id, v, rev: idn.ids.items[id].revs[v], type: q.type, isChoice: q.isChoice, hasParts: !!q.parts, answer: q.answer,
        statement: q.statement || "", hasOptions: Array.isArray(q.options) && q.options.length > 0 });
    }
  }
  return out;
}


export type NumAction = "save" | "approve" | "reject";
