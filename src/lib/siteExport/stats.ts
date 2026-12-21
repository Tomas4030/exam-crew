/**
 * How a topic comes up in a subject's exams, for its topic page. One version of each exam (as everywhere on the site).
 *
 * Method, shown on the page in short:
 *  - Frequency: in how many exams of the last 3, 5 and 10 years (counted back from the subject's latest exam year) the
 *    topic had at least one question; the same per phase; questions per year.
 *  - Estimated weight: share of the exam's points that went to the topic, averaged over the exams of the last 10 years
 *    whose item points add up to the official total (others are left out, so a missing or doubled item cannot skew it);
 *    shown only when those are at least half of the decade's exams and include one of the last 3 years.
 *    A question with several topics splits its points equally between them; an optional item ("the best N of M")
 *    counts for the share that enters the mark (N/M). Never a prediction: past exams only.
 * No imports, so `node --test` runs the tests in stats.test.mjs directly.
 */

export interface StatQuestion {
  topics: string[];
  points: number;
  /** Share of the item's points that enters the mark: 1, or N/M for an optional item of a best-N-of-M pool. */
  weight: number;
  type: string;
}

export interface StatPaper {
  id: string;
  year: number;
  phase: string;
  /** Official total when the items' points add up to it; 0 when they do not (then left out of the weight). */
  total: number;
  questions: StatQuestion[];
}

export interface TopicStats {
  latest: number;
  windows: { years: number; from: number; exams: number; of: number }[];
  phases: { phase: string; exams: number; of: number }[];
  byYear: { year: number; questions: number }[];
  types: { type: string; n: number }[];
  /** null when fewer than WEIGHT_MIN_EXAMS exams have checked points. */
  weight: { share: number; exams: number; from: number; to: number } | null;
}

export const WEIGHT_MIN_EXAMS = 3;
const WINDOWS = [3, 5, 10];

const has = (p: StatPaper, id: string) => p.questions.some((q) => q.topics.includes(id));

export function topicStats(id: string, papers: StatPaper[]): TopicStats {
  const dated = papers.filter((p) => p.year > 0);
  const latest = Math.max(0, ...dated.map((p) => p.year));
  const windows = WINDOWS.map((years) => {
    const from = latest - years + 1;
    const inside = dated.filter((p) => p.year >= from);
    return { years, from, exams: inside.filter((p) => has(p, id)).length, of: inside.length };
  });
  // Phases and question types over the same ten years as the chart (the page says so).
  const ten = dated.filter((p) => p.year > latest - 10);
  const phases = [...new Set(ten.map((p) => p.phase))].sort().map((phase) => {
    const ps = ten.filter((p) => p.phase === phase);
    return { phase, exams: ps.filter((p) => has(p, id)).length, of: ps.length };
  });
  // Years that had exams, last ten: a year with exams and no question of the topic shows as 0.
  const years = [...new Set(dated.map((p) => p.year))].sort((a, b) => a - b).filter((y) => y > latest - 10);
  const byYear = years.map((year) => ({
    year,
    questions: dated.filter((p) => p.year === year).reduce((n, p) => n + p.questions.filter((q) => q.topics.includes(id)).length, 0),
  }));
  const typeCount = new Map<string, number>();
  for (const p of ten) for (const q of p.questions) if (q.topics.includes(id)) typeCount.set(q.type, (typeCount.get(q.type) || 0) + 1);
  const types = [...typeCount].map(([type, n]) => ({ type, n })).sort((a, b) => b.n - a.n || a.type.localeCompare(b.type));

  // Only when the checked exams are recent and most of the decade: an average of old exams next to recent
  // frequencies would mislead (recent exams often have optional items without an extracted cotations table).
  const checked = ten.filter((p) => p.total > 0);
  let weight: TopicStats["weight"] = null;
  const recentChecked = checked.some((p) => p.year > latest - 3);
  if (checked.length >= WEIGHT_MIN_EXAMS && checked.length * 2 >= ten.length && recentChecked) {
    const shares = checked.map((p) => p.questions.reduce((s, q) => (q.topics.includes(id) ? s + (q.points * q.weight) / q.topics.length : s), 0) / p.total);
    weight = {
      share: shares.reduce((a, b) => a + b, 0) / shares.length,
      exams: checked.length,
      from: Math.min(...checked.map((p) => p.year)),
      to: Math.max(...checked.map((p) => p.year)),
    };
  }
  return { latest, windows, phases, byYear, types, weight };
}

/** The official total when the items add up to it (optional items by the share that counts), else 0. */
export function checkedTotal(questions: { points: number; weight: number }[], official: number): number {
  if (!questions.length || questions.some((q) => !(q.points > 0))) return 0;
  const sum = questions.reduce((s, q) => s + q.points * q.weight, 0);
  return Math.abs(sum - official) < 0.5 ? official : 0;
}

/**
 * Recalcula o total de uma prova depois de correções de cotação. `scoring` (total oficial e se o conjunto de itens
 * opcionais é coerente) vem de toExam; sem ele (provas montadas à mão) o total fica como está.
 */
export function recomputePointsTotal(e: { questions: { points: string; weight: number }[]; pointsTotal: number; scoring?: { expected: number; poolOk: boolean } }): void {
  if (!e.scoring) return;
  e.pointsTotal = !e.scoring.poolOk ? 0 : checkedTotal(e.questions.filter((q) => q.weight > 0).map((q) => ({ points: Number(q.points), weight: q.weight })), e.scoring.expected);
}

/** "≈ 12 %", "< 1 %", "0 %": an estimate, never shown with decimals (plain text: escape before HTML). */
export function percent(share: number): string {
  if (share <= 0) return "0 %";
  const p = Math.round(share * 100);
  return p < 1 ? "< 1 %" : `≈ ${p} %`;
}
