/**
 * Topic guides (pipeline/src/topics/guides/<topicId>.json): original explanations for a topic page, written ahead of
 * time, stored with who wrote them and whether a teacher reviewed them, and checked here before any page uses them.
 * Nothing is generated during a visit.
 *
 * The sections a guide has depend on the subject (formulas for Mathematics and Physics, a timeline for History,
 * grammar notes for Portuguese); a guide uses only the kinds that fit.
 */

export const GUIDE_KINDS = {
  concepts: "Conceitos fundamentais",
  formulas: "Fórmulas essenciais",
  methods: "Como resolver",
  timeline: "Cronologia",
  mistakes: "Erros frequentes",
  tips: "Dicas de preparação",
} as const;
export type GuideKind = keyof typeof GUIDE_KINDS;

export interface GuideEntry { term?: string; text: string }
export interface Guide {
  topic: string;
  /** "rascunho": written (with AI or not) and not reviewed by a teacher; "revisto": reviewedBy says who reviewed it. */
  status: "rascunho" | "revisto";
  /** Who wrote it and how, shown on the page as is. */
  author: string;
  written: string;
  reviewedBy?: string;
  reviewedAt?: string;
  intro: string;
  sections: { kind: GuideKind; items: GuideEntry[] }[];
  /** A question of this topic's page, explained step by step. exam: the exam's key (last part of its id). */
  example?: { exam: string; question: string; steps: string[]; note?: string };
  sources: { label: string; url?: string }[];
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** AAAA-MM-DD that names a real day (2026-13-40 has the right shape but is not a date). */
const DATE = { test: (s: string) => { const d = new Date(`${s}T00:00:00Z`); return DATE_RE.test(s) && !isNaN(+d) && d.toISOString().slice(0, 10) === s; } };
const KEYS = new Set(["topic", "status", "author", "written", "reviewedBy", "reviewedAt", "intro", "sections", "example", "sources"]);

/** Checks a guide file; throws with the file name, so a typo or a missing field cannot reach a page silently. */
export function parseGuide(raw: unknown, file: string, topicIds: Set<string>): Guide {
  const fail = (m: string): never => { throw new Error(`${file}: ${m}`); };
  const text = (v: unknown, where: string, max = 1200): string => {
    if (typeof v !== "string" || !v.trim()) fail(`${where} tem de ser texto`);
    const s = (v as string).trim();
    if (s.length > max) fail(`${where} tem mais de ${max} caracteres`);
    // An odd number of "$" leaves MathJax reading the rest of the page as a formula.
    if ((s.replace(/\\\$/g, "").match(/\$/g) || []).length % 2) fail(`${where}: "$" sem par`);
    return s;
  };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail("tem de ser um objeto");
  const g = raw as Record<string, unknown>;
  const extra = Object.keys(g).filter((k) => !KEYS.has(k));
  if (extra.length) fail(`chave desconhecida: ${extra.join(", ")}`);
  const topic = text(g.topic, "topic", 200);
  if (!topicIds.has(topic)) fail(`tópico desconhecido ${topic}`);
  if (file.replace(/^.*[\\/]/, "") !== `${topic}.json`) fail(`o ficheiro tem de chamar-se ${topic}.json`);
  if (g.status !== "rascunho" && g.status !== "revisto") fail(`status tem de ser "rascunho" ou "revisto"`);
  // A review is claimed only with who did it and when; a draft never carries a reviewer.
  if (g.status === "revisto") {
    text(g.reviewedBy, "reviewedBy", 200);
    if (typeof g.reviewedAt !== "string" || !DATE.test(g.reviewedAt)) fail("reviewedAt tem de ser uma data AAAA-MM-DD");
  } else if (g.reviewedBy !== undefined || g.reviewedAt !== undefined) fail("um rascunho não tem reviewedBy nem reviewedAt");
  if (typeof g.written !== "string" || !DATE.test(g.written)) fail("written tem de ser uma data AAAA-MM-DD");
  const out: Guide = {
    topic, status: g.status as Guide["status"], author: text(g.author, "author", 300), written: g.written as string,
    ...(g.status === "revisto" ? { reviewedBy: (g.reviewedBy as string).trim(), reviewedAt: g.reviewedAt as string } : {}),
    intro: text(g.intro, "intro", 800), sections: [], sources: [],
  };
  if (!Array.isArray(g.sections) || g.sections.length < 2) fail("sections tem de ter pelo menos duas secções");
  const seen = new Set<string>();
  for (const [i, s] of (g.sections as unknown[]).entries()) {
    const sec = (s || {}) as Record<string, unknown>;
    const kind = sec.kind as string;
    if (typeof kind !== "string" || !Object.hasOwn(GUIDE_KINDS, kind)) fail(`sections[${i}].kind desconhecido: ${kind} (usa ${Object.keys(GUIDE_KINDS).join(", ")})`);
    if (seen.has(kind)) fail(`a secção ${kind} aparece mais de uma vez`);
    seen.add(kind);
    if (Object.keys(sec).some((k) => k !== "kind" && k !== "items")) fail(`sections[${i}]: só kind e items`);
    if (!Array.isArray(sec.items) || !sec.items.length) fail(`sections[${i}].items tem de ser uma lista não vazia`);
    const items = (sec.items as unknown[]).map((it, j) => {
      const where = `sections[${i}].items[${j}]`;
      if (typeof it === "string") return { text: text(it, where) };
      const e = (it || {}) as Record<string, unknown>;
      if (Object.keys(e).some((k) => k !== "term" && k !== "text")) fail(`${where}: só term e text`);
      return { ...(e.term !== undefined ? { term: text(e.term, `${where}.term`, 120) } : {}), text: text(e.text, `${where}.text`) };
    });
    out.sections.push({ kind: kind as GuideKind, items });
  }
  if (g.example !== undefined) {
    const e = (g.example || {}) as Record<string, unknown>;
    if (Object.keys(e).some((k) => !["exam", "question", "steps", "note"].includes(k))) fail("example: só exam, question, steps e note");
    if (!Array.isArray(e.steps) || !e.steps.length) fail("example.steps tem de ser uma lista não vazia");
    out.example = {
      exam: text(e.exam, "example.exam", 80), question: text(e.question, "example.question", 80),
      steps: (e.steps as unknown[]).map((s, j) => text(s, `example.steps[${j}]`)),
      ...(e.note !== undefined ? { note: text(e.note, "example.note") } : {}),
    };
  }
  if (!Array.isArray(g.sources) || !g.sources.length) fail("sources tem de ter pelo menos uma fonte");
  for (const [i, s] of (g.sources as unknown[]).entries()) {
    const src = (s || {}) as Record<string, unknown>;
    if (Object.keys(src).some((k) => k !== "label" && k !== "url")) fail(`sources[${i}]: só label e url`);
    if (src.url !== undefined && (typeof src.url !== "string" || !/^https:\/\/[^\s"<>]+$/.test(src.url))) fail(`sources[${i}].url tem de começar por https://`);
    out.sources.push({ label: text(src.label, `sources[${i}].label`, 200), ...(src.url ? { url: src.url as string } : {}) });
  }
  return out;
}

function esc(v: unknown): string {
  return String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Guide text: escaped, $…$ left for MathJax, **bold**. */
export function inline(text: string): string {
  return text.split(/(\$\$[\s\S]*?\$\$|\$[^$]*\$)/).map((p, i) => (i % 2 ? esc(p) : esc(p).replace(/\*\*([\s\S]+?)\*\*/g, "<strong>$1</strong>"))).join("");
}

const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const longDate = (d: string) => `${+d.slice(8, 10)} de ${MONTHS[+d.slice(5, 7) - 1]} de ${d.slice(0, 4)}`;

/** Who wrote the guide and whether a teacher reviewed it: always shown, never more than the file says. */
export function guideByline(g: Guide): string {
  return g.status === "revisto"
    ? `${g.author} Revisto por ${g.reviewedBy} em ${longDate(g.reviewedAt!)}.`
    : `${g.author} Ainda não foi revisto por um professor: se encontrares um erro, confirma no critério oficial.`;
}

/** The guide section of a topic page. `example`: link and label of the explained question on this page. */
export function guideHtml(g: Guide, example?: { href: string; label: string; criteriaUrl?: string }): string {
  const entry = (e: GuideEntry) => `<li>${e.term ? `<strong>${inline(e.term)}</strong> — ` : ""}${inline(e.text)}</li>`;
  const sections = g.sections.map((s) => `<h3>${GUIDE_KINDS[s.kind]}</h3>\n<ul class="ex-guide-list">${s.items.map(entry).join("")}</ul>`).join("\n");
  const ex = g.example && example
    ? `<h3>Exemplo resolvido</h3>
<p>Exercício: <a href="${esc(example.href)}">${esc(example.label)}</a> (enunciado completo na lista de exercícios abaixo).</p>
<ol class="ex-guide-steps">${g.example.steps.map((s) => `<li>${inline(s)}</li>`).join("")}</ol>
${g.example.note ? `<p class="ex-muted">${inline(g.example.note)}</p>` : ""}`
    : "";
  const srcs = [...g.sources.map((s) => (s.url ? `<a href="${esc(s.url)}" rel="nofollow noopener" target="_blank">${esc(s.label)}</a>` : esc(s.label))),
    ...(example?.criteriaUrl ? [`<a href="${esc(example.criteriaUrl)}" rel="nofollow noopener" target="_blank">critérios de classificação do exame do exemplo</a>`] : [])];
  return `<section class="ex-box ex-guide" aria-labelledby="ex-guide-h">
<h2 id="ex-guide-h">Guia do tema</h2>
<p class="ex-guide-by">${esc(guideByline(g))}</p>
<p>${inline(g.intro)}</p>
${sections}
${ex}
<p class="ex-src">Fontes: ${srcs.join("; ")}.</p>
</section>`;
}
