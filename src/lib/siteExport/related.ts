/**
 * "Continua a estudar": the topics to recommend on a topic page, worked out at export time from signals that say
 * something about the content, not only about popularity:
 *  - explicit relations (pipeline/src/topics/concepts.json): prerequisites, the topics that build on this one, related;
 *  - co-occurrence: questions of the exams tagged with both topics;
 *  - conceptual proximity: shared words in the official contents (TF-IDF cosine within the subject);
 *  - curriculum: same theme, same school year.
 * Popularity only breaks ties, and fills the list (marked as such) when nothing else is related.
 * No imports, so `node --test` runs the tests in related.test.mjs directly.
 */

export interface RelTopic {
  id: string;
  title: string;
  theme: string;
  grade: string;
  items: string[];
  /** The questions tagged with this topic (any value that identifies a question). */
  questions: Set<unknown>;
  /** In how many of the subject's recent exams the topic came up. */
  recent: number;
}

export interface Relations { [id: string]: { prerequisites?: string[]; related?: string[] } }

export type Reason = "prerequisite" | "next" | "related" | "together" | "close" | "theme" | "frequent";

export interface Recommendation<T extends RelTopic> { topic: T; reason: Reason; /** shared questions, for "together" */ shared: number; score: number }

// A crude singular, so "funções"/"função", "vetores"/"vetor" meet.
const singular = (w: string) => w.replace(/oes$/, "ao").replace(/(ais)$/, "al").replace(/(res)$/, "r").replace(/s$/, "");

// Compared after singular(), so "dados", "situações" and "valores" are caught too.
const STOP = new Set(("para pelo pela pelos pelas entre como sobre quando onde cada mais menos muito outro outra outros outras " +
  "seus suas deste desta destes destas este esta estes estas esse essa isso nesta neste numa num dois duas tres " +
  "com sem dos das nos nas aos uma umas uns que qual quais ser sao seja tendo tem tendo partir base caso casos tipo tipos " +
  "identificar explicar interpretar relacionar distinguir caracterizar compreender reconhecer aplicar utilizar resolver " +
  "analisar descrever conhecer discutir avaliar planificar realizar procedimentos dados situacoes problemas problema " +
  "exemplos exemplo diferentes diversos forma formas estudo processo processos " +
  // Procedural and generic words that two unrelated topics share ("representação", "fórmula", "operação"…).
  "representacao representar geometrica geometrico algebrica algebrico origem operacao adicao subtracao multiplicacao " +
  "divisao resolucao formula calculo propriedade aplicacao modelacao contexto contextualizacao historica historico " +
  "situacao simple caso relacao funcao grafico tabela nocao conceito valor valore numero numerico metodo tecnica " +
  "atividade trabalho projeto tecnologia recurso").split(" ").map(singular));
/** Gerunds ("envolvendo", "recorrendo") say how, not what. */
const GERUND = /ndo$/;

const TRANSVERSAL = /transversa/i;
/** Thresholds: share of questions in common (cosine), content similarity (TF-IDF cosine), share of recent exams. */
const TOGETHER_MIN = 0.1;
const CLOSE_MIN = 0.15;
const FREQUENT_MIN = 0.5;
/** At most this many "frequent" cards: the section is about related topics, not a second ranking. */
const FREQUENT_MAX = 3;

function words(s: string): string[] {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 4 && !/^\d+$/.test(w) && !GERUND.test(w))
    .map(singular)
    .filter((w) => !STOP.has(w));
}

/** TF-IDF vectors of each topic's title and contents, unit length, within one subject. */
export function vectors(topics: RelTopic[]): Map<string, Map<string, number>> {
  const docs = topics.map((t) => words(`${t.title} ${t.title} ${t.items.join(" ")}`));
  const df = new Map<string, number>();
  for (const d of docs) for (const w of new Set(d)) df.set(w, (df.get(w) || 0) + 1);
  const out = new Map<string, Map<string, number>>();
  topics.forEach((t, i) => {
    const v = new Map<string, number>();
    for (const w of docs[i]) v.set(w, (v.get(w) || 0) + 1);
    let norm = 0;
    for (const [w, tf] of v) {
      // A word in every topic says nothing about which ones are close.
      const x = tf * Math.log(topics.length / (df.get(w) || 1));
      v.set(w, x);
      norm += x * x;
    }
    norm = Math.sqrt(norm) || 1;
    for (const [w, x] of v) v.set(w, x / norm);
    out.set(t.id, v);
  });
  return out;
}

function cosine(a: Map<string, number> | undefined, b: Map<string, number> | undefined): number {
  if (!a || !b) return 0;
  let s = 0;
  for (const [w, x] of a) { const y = b.get(w); if (y) s += x * y; }
  return s;
}

/**
 * The topics to recommend for t, best first. `all` is every topic of the subject page that has exercises;
 * `vecs` comes from vectors(all); `recentPapers` is the number of recent exams `recent` counts against.
 */
export function recommend<T extends RelTopic>(t: T, all: T[], rel: Relations, vecs: Map<string, Map<string, number>>,
  recentPapers: number, max = 6): Recommendation<T>[] {
  const pre = new Set(rel[t.id]?.prerequisites || []);
  const next = new Set(all.filter((x) => rel[x.id]?.prerequisites?.includes(t.id)).map((x) => x.id));
  const related = new Set([...(rel[t.id]?.related || []), ...all.filter((x) => rel[x.id]?.related?.includes(t.id)).map((x) => x.id)]);
  const scored: Recommendation<T>[] = [];
  for (const x of all) {
    if (x.id === t.id) continue;
    // Cross-cutting skills ("Aprendizagens Essenciais Transversais", "Temas transversais") tag many questions
    // without being a subject to study next: only an explicit relation brings them in.
    if (TRANSVERSAL.test(x.theme) && !pre.has(x.id) && !next.has(x.id) && !related.has(x.id)) continue;
    let shared = 0;
    for (const q of x.questions) if (t.questions.has(q)) shared++;
    // Weighted signals, each with the reason it would show.
    const signals: [Reason, number][] = [];
    if (pre.has(x.id)) signals.push(["prerequisite", 10]);
    if (next.has(x.id)) signals.push(["next", 9.5]);
    if (related.has(x.id)) signals.push(["related", 9]);
    // Two or more shared questions, and a real share of both topics (cosine): a few stray tags between two big
    // topics are noise, not a relation.
    const together = shared / Math.sqrt(t.questions.size * x.questions.size || 1);
    if (shared >= 2 && together >= TOGETHER_MIN) signals.push(["together", 3 + 5 * together]);
    const close = cosine(vecs.get(t.id), vecs.get(x.id));
    if (close >= CLOSE_MIN) signals.push(["close", 6 * close]);
    if (x.theme === t.theme && x.grade === t.grade) signals.push(["theme", 2.5]);
    if (!signals.length) continue;
    const [reason] = signals.reduce((a, b) => (b[1] > a[1] ? b : a));
    let score = signals.reduce((s, x2) => s + x2[1], 0);
    if (x.grade === t.grade) score += 0.5;
    score += 0.3 * Math.min(1, recentPapers ? x.recent / recentPapers : 0);
    scored.push({ topic: x, reason, shared, score });
  }
  scored.sort((a, b) => b.score - a.score || a.topic.title.localeCompare(b.topic.title, "pt"));
  const out = scored.slice(0, max);
  // Room left: topics that really come up often (in at least FREQUENT_MIN of the recent exams), labelled as such,
  // never passed off as related. Otherwise the list stays shorter.
  if (out.length < max && recentPapers) {
    const taken = new Set(out.map((r) => r.topic.id).concat(t.id));
    const frequent = all.filter((x) => !taken.has(x.id) && x.recent / recentPapers >= FREQUENT_MIN && !TRANSVERSAL.test(x.theme))
      .sort((a, b) => b.recent - a.recent || b.questions.size - a.questions.size || a.title.localeCompare(b.title, "pt"));
    for (const x of frequent.slice(0, Math.min(FREQUENT_MAX, max - out.length))) out.push({ topic: x, reason: "frequent", shared: 0, score: 0 });
  }
  return out;
}

/** The short line under a recommended topic. */
export function reasonText(r: Recommendation<RelTopic>): string {
  switch (r.reason) {
    case "prerequisite": return "Convém saber antes";
    case "next": return "Vem a seguir a este tema";
    case "related": return "Estuda-se a par deste tema";
    case "together": return `${r.shared} perguntas avaliam os dois temas`;
    case "close": return "Conteúdos próximos";
    case "theme": return "Do mesmo tema";
    case "frequent": return "Sai muito nos exames";
  }
}
