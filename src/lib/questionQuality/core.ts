import crypto from "crypto";
import type { Exam, Paper, Question } from "../siteExport/model";

/**
 * Qualidade das perguntas (Fase K): tipos e utilitários partilhados pelo auditor, pelo motor de recuperação,
 * pelo painel do ExamCrew e pelos testes. Nada aqui altera dados: só lê o modelo das provas.
 */

/** Versão do auditor: muda quando a forma de guardar resultados muda (invalida toda a cache). */
export const AUDITOR_VERSION = "1.0.0";

export const SEVERITIES = ["CRITICAL", "HIGH", "MEDIUM", "LOW", "INFO"] as const;
export type Severity = (typeof SEVERITIES)[number];
export const SEVERITY_RANK: Record<Severity, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3, INFO: 4 };

/**
 * Estado de qualidade de uma pergunta. NO_ISSUES_DETECTED não quer dizer que a pergunta está certa: só que nenhuma
 * regra disparou. VALIDATED só existe depois de uma revisão humana.
 */
export const STATES = ["BLOCKED", "NEEDS_REVIEW", "RECOVERABLE", "SUSPECT", "INSUFFICIENT_DATA", "NO_ISSUES_DETECTED", "VALIDATED"] as const;
export type QualityState = (typeof STATES)[number];

export const CATEGORIES = ["enunciado", "opcoes", "criterios", "imagens", "matematica", "curricular", "duplicados", "recuperacao"] as const;
export type Category = (typeof CATEGORIES)[number];

/**
 * Natureza de uma ocorrência: «confirmado» vem de uma verificação determinística (ficheiro que não existe, chave fora
 * das opções); «suspeita» vem de uma heurística e precisa de olhos humanos antes de se dizer que é erro.
 */
export type FindingKind = "confirmado" | "suspeita";

/** O que uma regra encontrou numa pergunta (antes de juntar a identificação da pergunta). */
export interface Hit {
  evidence: string;
  explanation?: string;
  proposal?: string;
  /** Sobrepõe a gravidade da regra neste caso concreto. */
  severity?: Severity;
}

/** Uma pergunta da prova tal como o auditor a vê: o modelo do site mais a identificação estável. */
export interface QRecord {
  /** Localizador técnico: prova (job) + id da pergunta na extração + ordem quando há ids repetidos. */
  loc: string;
  jobId: string;
  qid: string;
  /** Identificador estável do Bom Aluno (livro de identidade) e versão da prova. */
  itemId: string;
  v: string;
  /** Revisão do conteúdo (identity.itemRev): muda quando o enunciado, as opções, a chave ou o critério mudam. */
  rev: string;
  q: Question;
  exam: Exam;
  paper: Paper;
  /** Como o treino mostra a pergunta hoje (renderItem): escolha, pares, ordem, verdadeiro/falso, escrita… */
  evalNow: string;
  exclNow: string[];
}

export interface RuleContext {
  /** Temas conhecidos da taxonomia (id → ano), para as regras curriculares. */
  topicGrade: Map<string, string>;
  /** Taxonomias existentes (para saber se uma disciplina devia ter temas). */
  taxonomies: Set<string>;
  /** Tamanho em bytes e cabeçalho dos ficheiros de imagem (cache por caminho absoluto). */
  fileInfo: (abs: string) => FileInfo | null;
}

export interface FileInfo { size: number; head: Buffer; width?: number; height?: number; sha1?: string }

export interface Rule {
  id: string;
  /** Muda quando a lógica da regra muda: invalida só os resultados desta regra na cache. */
  version: string;
  category: Category;
  severity: Severity;
  kind: FindingKind;
  title: string;
  /** Uma ocorrência desta regra exige revisão humana antes de qualquer correção. */
  needsHuman: boolean;
  check: (r: QRecord, ctx: RuleContext) => Hit[];
}

/** Ocorrência guardada: a regra, a pergunta e a evidência. */
export interface Finding {
  id: string;
  loc: string;
  itemId: string;
  v: string;
  rev: string;
  jobId: string;
  subject: string;
  subjectSlug: string;
  code: string;
  grade: string;
  year: string;
  phase: string;
  examKind: string;
  label: string;
  qtype: string;
  rule: string;
  ruleVersion: string;
  category: Category;
  severity: Severity;
  kind: FindingKind;
  title: string;
  evidence: string;
  explanation: string;
  proposal: string;
  needsHuman: boolean;
  auditedAt: string;
  auditorVersion: string;
}

/** Resumo por pergunta (uma linha por pergunta analisada). */
export interface QuestionSummary {
  loc: string;
  itemId: string;
  v: string;
  rev: string;
  jobId: string;
  subject: string;
  subjectSlug: string;
  code: string;
  grade: string;
  year: string;
  phase: string;
  examKind: string;
  label: string;
  qtype: string;
  evalNow: string;
  state: QualityState;
  worst: Severity | "";
  rules: string[];
  recovery: string;
  family: string;
}

// ---------------------------------------------------------------- texto

const ACCENTS = /[\u0300-\u036f]/g;

/** Texto sem marcação, acentos, pontuação nem espaços repetidos (para comparar e para hashes de conteúdo). */
export function normText(s: string): string {
  return String(s || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\$+/g, " ")
    .normalize("NFD").replace(ACCENTS, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function plain(s: string): string {
  return String(s || "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
}

export function sha1(s: string, n = 16): string {
  return crypto.createHash("sha1").update(s).digest("hex").slice(0, n);
}

/** Excerto curto para a evidência de uma ocorrência. */
export function snippet(s: string, at = 0, len = 120): string {
  const t = String(s || "");
  const start = Math.max(0, at - Math.floor(len / 3));
  const cut = t.slice(start, start + len).replace(/\s+/g, " ").trim();
  return (start > 0 ? "…" : "") + cut + (start + len < t.length ? "…" : "");
}

/** Conteúdo de uma pergunta para a cache do auditor: tudo o que as regras leem. */
export function contentOf(q: Question): unknown {
  return {
    s: q.statement, t: q.type, pts: q.points, w: q.weight, l: q.label, n: q.number, g: q.group,
    o: q.options.map((o) => [o.letter, o.text, o.image || ""]),
    f: q.figures.map((f) => [f.src || "", f.text || "", f.caption]),
    p: (q.parts || []).map((x) => [x.n, x.stem, x.options.map((o) => [o.letter, o.text]), x.answer]),
    a: q.answer, c: q.criterion, cp: q.criterionPoints, tp: q.topics.map((t) => t.id), nc: q.needsContext, pg: q.page,
    ic: q.isChoice, m: q.multi,
  };
}

export const ROMAN = /^(?:X{0,3})(?:IX|IV|V?I{0,3})$/;
export const isRoman = (s: string) => !!s && ROMAN.test(s);
export const isLetter = (s: string) => /^[A-Z]$/.test(s);

export function worstOf(sevs: Severity[]): Severity | "" {
  let best: Severity | "" = "";
  for (const s of sevs) if (!best || SEVERITY_RANK[s] < SEVERITY_RANK[best]) best = s;
  return best;
}

/** Nome curto da fase para relatórios. */
export function phaseText(p: string): string {
  return p === "1" ? "1.ª fase" : p === "2" ? "2.ª fase" : p === "ee" ? "época especial" : p ? p : "fase única";
}
