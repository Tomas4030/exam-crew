/**
 * Quality check of one processed exam: a run only counts a prova as done when its questions, numbering, images,
 * criteria, answer keys and points hold together. Anything it cannot confirm sends the prova to review.
 *
 * Pure (the caller passes the exam JSON, the criteria JSON and a file check), so it runs under `node --test`.
 */

type Obj = Record<string, unknown>;

export interface Validation {
  ok: boolean;
  questions: number;
  issues: string[];
}

const arr = (v: unknown): Obj[] => (Array.isArray(v) ? (v as Obj[]) : []);

/** "$x$ e $$y$$" balanced; an odd number of unescaped "$" is a formula that was cut. */
function unbalancedMath(text: string): boolean {
  const n = (text.replace(/\\\$/g, "").match(/\$/g) || []).length;
  return n % 2 === 1;
}

export function validateExam(exam: Obj, criteria: Obj | null, fileExists: (relativePath: string) => boolean): Validation {
  const issues: string[] = [];
  const questions = arr(exam.questions);
  const md = (exam.metadata || {}) as Obj;

  if (!questions.length) return { ok: false, questions: 0, issues: ["Nenhum exercício extraído."] };
  if (exam.needsHumanReview === true) issues.push("O pipeline marcou a prova para revisão humana.");

  // Duplicated questions and numbering.
  const ids = new Map<string, number>();
  const numbers = new Map<string, number>();
  for (const q of questions) {
    const id = String(q.questionId || "");
    ids.set(id, (ids.get(id) || 0) + 1);
    const key = `${q.groupId || ""}|${q.number || ""}`;
    numbers.set(key, (numbers.get(key) || 0) + 1);
  }
  const dupIds = [...ids].filter(([id, n]) => !id || n > 1).map(([id]) => id || "(sem id)");
  if (dupIds.length) issues.push(`Exercícios duplicados ou sem identificador: ${dupIds.slice(0, 5).join(", ")}.`);
  const dupNumbers = [...numbers].filter(([k, n]) => n > 1 && !k.endsWith("|")).map(([k]) => k.replace("|", " "));
  if (dupNumbers.length) issues.push(`Numeração repetida: ${dupNumbers.slice(0, 5).join(", ")}.`);
  const unnumbered = questions.filter((q) => !String(q.number || "").trim()).length;
  if (unnumbered) issues.push(`${unnumbered} exercício(s) sem número.`);

  // Gaps in the main numbering of each group (1, 2, 4 → 3 is missing).
  const mains = new Map<string, Set<number>>();
  for (const q of questions) {
    const m = String(q.number || "").match(/^(\d+)/);
    if (!m) continue;
    const g = String(q.groupId || "");
    (mains.get(g) || mains.set(g, new Set()).get(g)!).add(+m[1]);
  }
  for (const [g, set] of mains) {
    const sorted = [...set].sort((a, b) => a - b);
    const missing: number[] = [];
    for (let n = sorted[0]; n < sorted[sorted.length - 1]; n++) if (!set.has(n)) missing.push(n);
    if (missing.length) issues.push(`Numeração com saltos${g ? ` em ${g}` : ""}: falta(m) ${missing.slice(0, 5).join(", ")}.`);
  }

  // Images, graphs and tables the questions point to must exist.
  const assets = new Map(arr(exam.assets).map((a) => [String(a.id || ""), a]));
  let missingAssets = 0;
  for (const q of questions) {
    for (const ref of [...arr(q.imageRefs), ...arr(q.assetRefs), ...arr(q.tableRefs)] as unknown[]) {
      const id = typeof ref === "string" ? ref : String((ref as Obj)?.id || "");
      if (!id) continue;
      const a = assets.get(id);
      const rel = a && String(a.relativePath || "");
      if (!a || (rel && !fileExists(rel))) missingAssets++;
    }
  }
  if (missingAssets) issues.push(`${missingAssets} imagem(ns)/tabela(s) referida(s) que não existe(m).`);

  // Multiple choice without options, and formulas cut in half.
  const noOptions = questions.filter((q) => q.type === "multiple_choice" && arr(q.options).length < 2).length;
  if (noOptions) issues.push(`${noOptions} escolha(s) múltipla(s) sem opções.`);
  const badMath = questions.filter((q) => unbalancedMath(`${q.statement || ""} ${arr(q.options).map((o) => o.text).join(" ")}`)).length;
  if (badMath) issues.push(`${badMath} exercício(s) com fórmulas mal delimitadas.`);

  // Criteria: present, matching the paper, with a key for every multiple choice and the official points.
  if (!criteria) {
    issues.push("Sem critérios de classificação.");
  } else {
    const audit = (((criteria.metadata || {}) as Obj).audit || criteria.audit || {}) as Obj;
    if (audit.verdict && audit.verdict !== "PASS") {
      const top = arr(audit.issues).slice(0, 3).map((i) => String(i.message || i.code || "")).filter(Boolean);
      issues.push(`Critérios não batem com o enunciado (${audit.verdict})${top.length ? `: ${top.join("; ")}` : ""}.`);
    }
    const matched = new Map(arr(criteria.items).filter((i) => i.status === "matched").map((i) => [String(i.questionId), i]));
    const noKey = questions.filter((q) => q.type === "multiple_choice" && !String(matched.get(String(q.questionId))?.answer || "").trim());
    if (noKey.length) issues.push(`${noKey.length} escolha(s) múltipla(s) sem resposta nos critérios.`);
    const noCriteria = questions.filter((q) => !q.parentQuestion && !matched.has(String(q.questionId))).length;
    if (noCriteria) issues.push(`${noCriteria} exercício(s) sem critério associado.`);
  }

  // Points against the paper's total, when the cover gives one and every question has points.
  const total = Number(md.totalPoints || 0);
  const pts = questions.filter((q) => !q.parentQuestion).map((q) => Number(q.points));
  if (total && pts.length && pts.every((p) => Number.isFinite(p) && p > 0)) {
    const optional = questions.some((q) => q.optional === true || q.isMandatory === false);
    const sum = pts.reduce((a, b) => a + b, 0);
    if (!optional && Math.abs(sum - total) > 0.5) issues.push(`Cotações somam ${sum}, mas a prova vale ${total}.`);
  }

  if (!String(md.year || "").trim()) issues.push("Metadados sem ano.");
  return { ok: issues.length === 0, questions: questions.length, issues };
}
