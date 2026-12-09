export interface QuizPresentation {
  infoLines: string[];
  warningMessages: string[];
}

export const INTEGRITY_AUDIT_VERSION = 1;

export function sanitizeDisplayText(value: unknown): string {
  return String(value ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
}

export function hasCurrentIntegrityAudit(value: unknown): boolean {
  return Number(asRecord(value).integrityVersion) === INTEGRITY_AUDIT_VERSION;
}

interface FormattingSpan {
  start?: number;
  end?: number;
  text?: string;
  style?: string;
  leftContext?: string;
  rightContext?: string;
}

export interface TextPart {
  text: string;
  underline: boolean;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function groupLabel(groupId: string): string {
  const labels: Record<string, string> = {
    grupo_i: "Grupo I",
    grupo_ii: "Grupo II",
    grupo_iii: "Grupo III",
  };
  return labels[groupId.toLowerCase()] || groupId || "Perguntas";
}

function summarizeItems(items: unknown[]): string {
  const grouped = new Map<string, string[]>();
  for (const value of items) {
    const item = asRecord(value);
    const number = String(item.number ?? "").trim();
    if (!number) continue;
    const group = String(item.groupId ?? "").trim();
    const values = grouped.get(group) || [];
    if (!values.includes(number)) values.push(number);
    grouped.set(group, values);
  }
  return Array.from(grouped.entries())
    .map(([group, numbers]) => `${groupLabel(group)} ${numbers.join(", ")}`)
    .join("; ");
}

function auditMessages(audit: unknown): string[] {
  const record = asRecord(audit);
  return asArray(record.issues)
    .map((issue) => sanitizeDisplayText(asRecord(issue).message).trim())
    .filter(Boolean);
}

export function buildQuizPresentation(examValue: unknown, criteriaValue?: unknown): QuizPresentation {
  const exam = asRecord(examValue);
  const metadata = asRecord(exam.metadata);
  const scoring = asRecord(metadata.scoringPolicy);
  const infoLines: string[] = [];
  const warnings: string[] = [];

  const duration = Number(metadata.duration_minutes);
  const extraTime = Number(metadata.extra_time_minutes);
  if (Number.isFinite(duration) && duration > 0) {
    infoLines.push(`Duração: ${duration} minutos${Number.isFinite(extraTime) && extraTime > 0 ? ` · tolerância adicional: ${extraTime} minutos` : ""}`);
  } else if (Number.isFinite(extraTime) && extraTime > 0) {
    infoLines.push(`Tolerância adicional: ${extraTime} minutos`);
  }

  const totalPoints = Number(scoring.totalPoints);
  if (Number.isFinite(totalPoints) && totalPoints > 0) {
    infoLines.push(`Cotação total: ${totalPoints} pontos`);
  }

  const policyItems = asArray(scoring.items).map(asRecord);
  const mandatoryItems = policyItems.filter((item) => item.isMandatory !== false);
  const optionalItems = policyItems.filter((item) => item.isMandatory === false);
  const mandatorySummary = summarizeItems(mandatoryItems);
  const optionalSummary = summarizeItems(optionalItems);
  if (mandatorySummary) infoLines.push(`Itens obrigatórios: ${mandatorySummary}`);
  if (optionalSummary) infoLines.push(`Itens opcionais: ${optionalSummary}`);

  const pool = asRecord(scoring.optionalPool);
  const choose = Number(pool.choose);
  const from = Number(pool.from);
  const pointsEach = Number(pool.pointsEach);
  if (Number.isFinite(choose) && choose > 0 && Number.isFinite(from) && from > 0) {
    const pointsText = Number.isFinite(pointsEach) && pointsEach > 0 ? ` (${pointsEach} pontos cada)` : "";
    infoLines.push(`Escolher ${choose} de ${from} itens opcionais${pointsText}.`);
  }

  const instructions = sanitizeDisplayText(metadata.examInstructions).trim();
  if (instructions) infoLines.push(`Instruções oficiais:\n${instructions}`);

  for (const warning of asArray(exam.warnings)) {
    const message = sanitizeDisplayText(asRecord(warning).message).trim();
    if (message) warnings.push(message);
  }
  for (const key of ["portugueseAudit", "historyAudit", "genericAudit"]) {
    warnings.push(...auditMessages(metadata[key]));
  }
  if (!hasCurrentIntegrityAudit(metadata.genericAudit)) {
    warnings.push("Este exame ainda não tem a auditoria de integridade atual; reprocessa-o para validar cobertura, duplicados e qualidade da extração.");
  }
  if (criteriaValue != null) {
    const criteria = asRecord(criteriaValue);
    if (!hasCurrentIntegrityAudit(criteria.audit)) {
      warnings.push("Os critérios guardados ainda não têm a auditoria de associação atual; reprocessa o exame para os validar.");
    }
    warnings.push(...auditMessages(criteria.audit));
  }

  const uniqueWarnings = Array.from(new Set(warnings));
  if ((exam.needsHumanReview === true || exam.processingStatus === "needs_review") && uniqueWarnings.length === 0) {
    uniqueWarnings.push("O resultado requer revisão humana.");
  }
  const maxWarnings = 50;
  const warningMessages = uniqueWarnings.slice(0, maxWarnings);
  if (uniqueWarnings.length > maxWarnings) {
    warningMessages.push(`Mais ${uniqueWarnings.length - maxWarnings} avisos não apresentados.`);
  }

  return { infoLines, warningMessages };
}

export function getQuizQuestionStatement(questionValue: unknown): string {
  const question = asRecord(questionValue);
  const latex = String(question.statementLatexFormatted || question.statementLatex || "");
  const quality = asRecord(question.textQuality);
  const badLatex = latex.includes("�")
    || latex.includes("\\begin{itemize}")
    || latex.includes("\\n")
    || latex.includes("\\u2022")
    || latex.includes("\\u00")
    || quality.status === "corrupt";
  if (badLatex) {
    return sanitizeDisplayText(
      question.statementPlainFormatted
      || question.statementFormatted
      || question.statementPlain
      || question.statement
      || "",
    );
  }
  return sanitizeDisplayText(
    latex
    || question.statementPlainFormatted
    || question.statementFormatted
    || question.statementPlain
    || question.statement
    || "",
  );
}

function contextTokens(value: string): string[] {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase()
    .match(/[a-z0-9]+/g) || [];
}

function spanContextScore(text: string, start: number, end: number, span: FormattingSpan): number {
  const before = contextTokens(text.slice(0, start));
  const after = contextTokens(text.slice(end));
  const left = contextTokens(String(span.leftContext || "")).slice(-3);
  const right = contextTokens(String(span.rightContext || "")).slice(0, 3);
  let score = 0;
  for (let offset = 1; offset <= left.length; offset += 1) {
    if (before.length >= offset && before[before.length - offset] === left[left.length - offset]) score += 1;
    else break;
  }
  for (let offset = 0; offset < right.length; offset += 1) {
    if (after[offset] === right[offset]) score += 1;
    else break;
  }
  return score;
}

function resolveFormattingRange(text: string, span: FormattingSpan): [number, number] | null {
  if (typeof span.start === "number" && typeof span.end === "number"
    && span.start >= 0 && span.end > span.start && span.end <= text.length
    && (!span.text || text.slice(span.start, span.end) === span.text)) {
    return [span.start, span.end];
  }
  const needle = String(span.text || "");
  if (!needle) return null;
  const candidates: number[] = [];
  let from = 0;
  while (from < text.length) {
    const index = text.toLocaleLowerCase().indexOf(needle.toLocaleLowerCase(), from);
    if (index < 0) break;
    const before = text[index - 1] || "";
    const after = text[index + needle.length] || "";
    if (!/[\p{L}\p{N}_]/u.test(before) && !/[\p{L}\p{N}_]/u.test(after)) candidates.push(index);
    from = index + Math.max(needle.length, 1);
  }
  if (candidates.length === 1) return [candidates[0], candidates[0] + needle.length];
  if (candidates.length < 2) return null;
  const scored = candidates.map((index) => ({
    index,
    score: spanContextScore(text, index, index + needle.length, span),
  })).sort((a, b) => b.score - a.score);
  if (scored[0].score <= 0 || scored[0].score === scored[1].score) return null;
  return [scored[0].index, scored[0].index + needle.length];
}

export function splitFormattingText(text: string, rawSpans: unknown): TextPart[] {
  const ranges: Array<{ start: number; end: number }> = [];
  for (const raw of asArray(rawSpans)) {
    const span = asRecord(raw) as FormattingSpan;
    if (span.style !== "underline") continue;
    const range = resolveFormattingRange(text, span);
    if (!range) continue;
    if (ranges.some((existing) => range[0] < existing.end && range[1] > existing.start)) continue;
    ranges.push({ start: range[0], end: range[1] });
  }
  ranges.sort((a, b) => a.start - b.start);
  if (!ranges.length) return [{ text, underline: false }];

  const parts: TextPart[] = [];
  let cursor = 0;
  for (const range of ranges) {
    if (range.start > cursor) parts.push({ text: text.slice(cursor, range.start), underline: false });
    parts.push({ text: text.slice(range.start, range.end), underline: true });
    cursor = range.end;
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor), underline: false });
  return parts;
}
