// The «exames-davinci-v7» layout (2026-12) for the home, grade and subject pages: the markup of the designer's
// prototype, filled with the site's own data. Styles: src/site-export/v7/v7.css (scoped to .v7), behaviour: v7.js.
// The hero text, illustration and training card of each page come from the prototype (v7/scenes.json, made by
// scripts/import_v7.py); paths in them are relative to the site base, written {{B}}.
import fs from "node:fs";
import path from "node:path";
import { esc } from "./text";

type Scene = { intro: string; scene: string; icon?: string };
let cache: { pages: Record<string, Scene>; icons: Record<string, string> } | null = null;
function data() {
  if (!cache) {
    const raw = JSON.parse(fs.readFileSync(path.join(process.cwd(), "src", "site-export", "v7", "scenes.json"), "utf-8"));
    const { _icons, ...pages } = raw;
    cache = { pages, icons: _icons };
  }
  return cache;
}

/** Thousands with a space, as the prototype prints them: from 10 000 (1113, 23 393), or from 1000 in the home
 * page's stats band (2 773). */
export const num = (n: number, from = 10000) => (n >= from ? String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ") : String(n));

const svg = (inner: string) => `<svg aria-hidden="true" viewBox="-81 -81 162 162" fill="#102c36" stroke="#102c36" stroke-width="6" stroke-linejoin="round" stroke-linecap="round">${inner}</svg>`;

const AREA_ICON: Record<string, string> = { ciencias: "math", linguas: "lang", humanidades: "history", artes: "art" };
/** The subject's small drawing in the archive lists: the prototype's, or one for its area. */
export function subjectIcon(rel: string, area: string): string {
  const d = data();
  return d.pages[rel]?.icon || svg(d.icons[AREA_ICON[area] || "word"]);
}

export function examIcon(phase: string): string {
  const color = phase === "1" ? "#ffd43f" : phase === "2" ? "#4ed8c3" : "#f68eb8";
  return svg(`<path fill="${color}" d="M-59 -47H32V70H-59Z"/><path fill="#fffdf3" d="M-36 -69H28L60 -37V50H-36Z"/><path fill="${color}" d="M28 -69V-37H60Z"/><path d="M-16 -13H39M-16 8H39M-16 29H18"/>`);
}

/** The search form of the hero; the site's search (ex.js) fills the results box. */
export function searchForm(B: string, placeholder: string, scope = ""): string {
  return `<form class="v7-search" role="search" action="${esc(B)}pesquisa/" data-scope="${esc(scope)}"><svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg><input name="q" aria-label="Pesquisar" placeholder="${esc(placeholder)}" type="search" autocomplete="off"><button>Procurar</button><div id="results" class="ex-results" role="listbox" hidden></div></form>`;
}

/** Hero text column and illustration of a page ("" = home, else "12-ano/matematica-a/"), with the site's paths. */
export function hero(B: string, rel: string, scope = ""): { intro: string; scene: string } | null {
  const s = data().pages[rel];
  if (!s) return null;
  const intro = s.intro
    .replace(/\{\{FORM:([^}]*)\}\}/, (_, ph) => searchForm(B, ph.replace(/&amp;/g, "&"), scope))
    .replace(/\{\{B\}\}/g, B);
  return { intro, scene: s.scene.replace(/\{\{B\}\}/g, B) };
}

export function stats(items: [string, string][]): string {
  return `<div class="stats"><div class="wrap">${items.map(([v, l]) => `<div><b>${esc(v)}</b> ${esc(l)}</div>`).join("")}</div></div>`;
}

/** One link of an archive list: drawing, name, two lines of detail, arrow. */
export function record(a: { href: string; art: string; name: string; sub: string; extra: string; arrow?: string; search?: string; label?: string }): string {
  return `<a class="record" href="${esc(a.href)}"${a.search ? ` data-search="${esc(a.search)}"` : ""}${a.label ? ` aria-label="${esc(a.label)}"` : ""}>${a.art}<div><span>${esc(a.name)}</span><small>${esc(a.sub)}</small><small class="extra">${esc(a.extra)}</small></div><i aria-hidden="true">${a.arrow || "↗"}</i></a>`;
}

/** Groups of records with the sticky bar to jump between them (subject pages: topics by year, exams by year). */
export function collection(a: { label: string; groups: { id: string; tab: string; title: string; count: string; records: string[] }[]; switchTo?: [string, string] }): string {
  const bar = `<div class="yearbar inner"><div class="years" role="navigation" aria-label="${esc(a.label)}">${a.switchTo ? `<a class="switch" href="${esc(a.switchTo[0])}">${esc(a.switchTo[1])}</a>` : ""}${a.groups.map((g) => `<a href="#${esc(g.id)}">${esc(g.tab)}</a>`).join("")}</div><button class="details-toggle" aria-pressed="false">Detalhes</button></div>`;
  return `<div class="collection">${bar}${a.groups.map((g) => `<section class="year" id="${esc(g.id)}"><h3><span>${esc(g.title)}</span><small>${esc(g.count)}</small></h3><div class="subjects">${g.records.join("")}</div></section>`).join("")}</div>`;
}

// ---------- "Os temas que mais saem" and "Temas por ano" (subject pages, layout temas-v8) ----------
export type TopicIn = { title: string; url: string; grade: string; theme: string; n: number; hits: { paper: string; year: number }[] };

const slug = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const span = (from: number, to: number) => (from === to ? `${from}` : `${from}–${to}`);

/** The ranking for one window of years: in how many of its exams each topic came up, and the change against the
 * window of the same length just before it (percentage points). */
function rankWindow(w: number, top: number, papers: { id: string; year: number }[], topics: TopicIn[]) {
  const inWin = papers.filter((p) => p.year > top - w);
  const prev = papers.filter((p) => p.year > top - 2 * w && p.year <= top - w);
  const rows = topics.map((t) => {
    const hits = t.hits.filter((h) => h.year > top - w);
    const exams = new Set(hits.map((h) => h.paper)).size;
    const before = new Set(t.hits.filter((h) => h.year > top - 2 * w && h.year <= top - w).map((h) => h.paper)).size;
    const pct = inWin.length ? Math.round((100 * exams) / inWin.length) : 0;
    const delta = prev.length ? pct - Math.round((100 * before) / prev.length) : null;
    const last = Math.max(0, ...t.hits.map((h) => h.year));
    return { t, exams, questions: hits.length, pct, delta, last };
  }).filter((r) => r.exams > 0)
    .sort((a, b) => b.exams - a.exams || b.questions - a.questions || a.t.title.localeCompare(b.t.title, "pt"));
  const prevYears = prev.map((p) => p.year);
  return { w, n: inWin.length, from: Math.min(...inWin.map((p) => p.year)), rows,
    prevLabel: prev.length ? span(Math.min(...prevYears), Math.max(...prevYears)) : "" };
}

export function temas(a: { subject: string; grade: string; fem: boolean; papers: { id: string; year: number }[]; topics: TopicIn[] }): string {
  const { topics } = a;
  if (!topics.length) return "";
  // an exam whose questions were never sorted into topics would only lower every percentage: leave it out
  const tagged = new Set(topics.flatMap((t) => t.hits.map((h) => h.paper)));
  const papers = a.papers.filter((p) => tagged.has(p.id) && p.year > 0);
  const top = Math.max(0, ...papers.map((p) => p.year));
  const noun = (n: number) => (a.fem ? (n === 1 ? "prova" : "provas") : (n === 1 ? "exame" : "exames"));

  // ranking: 3, 5 and 10 years (a window that adds no exam to the one before is left out)
  const windows = [3, 5, 10].map((w) => rankWindow(w, top, papers, topics))
    .filter((x, i, all) => x.n >= 2 && x.rows.length >= 3 && !(i > 0 && all[i - 1].n === x.n));
  const def = windows.find((x) => x.w === 5) || windows[0];
  const li = (r: ReturnType<typeof rankWindow>["rows"][number], i: number, n: number, prevLabel: string) => {
    const d = r.delta;
    const delta = d === null ? "" : `<small class="dv-delta ${d > 0 ? "dv-up" : d < 0 ? "dv-down" : "dv-same"}">${d > 0 ? `↑ +${d}` : d < 0 ? `↓ −${-d}` : "→ 0"} p.p. face a ${esc(prevLabel)}</small>`;
    return `<li data-exams="${r.exams}" data-questions="${r.questions}" data-delta="${d ?? -999}"><a href="${esc(r.t.url)}"><span class="dv-place">${String(i + 1).padStart(2, "0")}</span><span class="ex-rank-name"><strong>${esc(r.t.title)}</strong><small>${esc(r.t.grade)}.º ano · Última vez em ${r.last}</small>${delta}</span><span class="ex-rank-n"><b>${r.pct}%</b><small>${r.exams} de ${n} ${n === 1 ? "prova" : "provas"}</small><small>${r.questions} ${r.questions === 1 ? "pergunta" : "perguntas"}</small></span><span class="ex-rank-bar" aria-hidden="true"><span style="width:${r.pct}%"></span></span><span class="dv-go" aria-hidden="true">Praticar este tema →</span></a></li>`;
  };
  const rank = def ? `<section class="ex-rank" aria-labelledby="ex-rank-h">
  <div class="dv-eyebrow" data-eyebrow>${span(def.from, top).replace("–", " – ")} · ${def.n} ${def.n === 1 ? "prova" : "provas"}</div>
  <h3 id="ex-rank-h">Os temas que mais saem</h3>
  <p>Compara a frequência nas provas anteriores. A percentagem indica em quantas provas surgiu cada tema.</p>
  <div class="dv-tools">${windows.length > 1 ? `<div class="dv-windows" role="group" aria-label="Período">${windows.map((x) => `<button type="button" data-w="${x.w}" aria-pressed="${x === def}">${x.w} anos</button>`).join("")}</div>` : "<span></span>"}
  <label class="dv-sort"><span class="ex-sr">Ordenar temas</span><select data-rank-sort><option value="exams">Mais exames</option><option value="questions">Mais perguntas</option>${windows.some((x) => x.prevLabel) ? `<option value="delta">Maior subida</option>` : ""}</select></label></div>
  ${windows.map((x) => `<ol class="ex-rank-list" data-w="${x.w}" data-eyebrow="${span(x.from, top).replace("–", " – ")} · ${x.n} ${x.n === 1 ? "prova" : "provas"}"${x === def ? "" : " hidden"}>${x.rows.map((r, i) => li(r, i, x.n, x.prevLabel)).join("")}</ol>`).join("\n  ")}
  <button type="button" class="dv-more" data-more hidden></button>
</section>` : "";

  // topics by the year they are learnt in, then by curricular domain
  const grades = [...new Set(topics.map((t) => t.grade))];
  const note = grades.length > 1
    ? `<p class="ex-note">${a.fem ? "A prova" : "O exame"} do ${a.grade}.º ano avalia o que se aprende ${grades.length === 2 ? `no ${grades[0]}.º e no ${grades[1]}.º ano` : `do ${grades[0]}.º ao ${grades[grades.length - 1]}.º ano`}. Os temas estão arrumados pelo ano em que se aprendem (Aprendizagens Essenciais).</p>`
    : "";
  const domains = (g: string) => [...new Set(topics.filter((t) => t.grade === g).map((t) => t.theme))];
  const did = (g: string, d: string) => `td-${g}-${slug(d) || "outros"}`;
  const row = (t: TopicIn) => {
    const ex = new Set(t.hits.map((h) => h.paper)).size;
    return `<a class="ex-topic" href="${esc(t.url)}" data-search="${esc(`${t.title} ${t.theme}`.toLowerCase())}"><strong>${esc(t.title)}</strong><span><b>${t.n} ${t.n === 1 ? "exercício" : "exercícios"}</b> · ${ex} ${noun(ex)}</span></a>`;
  };
  const byYear = `<div class="ex-main-head"><h2 id="ex-temas-h">Temas por ano</h2><label class="ex-filter-input"><span class="ex-sr">Filtrar temas</span><input type="search" placeholder="Filtrar temas de ${esc(a.subject)}…" data-filter-topics></label></div>
${note}
<label class="dv-jump"><span class="ex-sr">Ir para um domínio curricular</span><select data-domain-jump><option value="">Ir para um domínio curricular…</option>${grades.map((g) => `<optgroup label="${g}.º ano">${domains(g).map((d) => `<option value="${did(g, d)}">${esc(d)}</option>`).join("")}</optgroup>`).join("")}</select></label>
<div class="dv-navgrade">${grades.map((g) => `<a href="#tg${g}">${g}.º ano</a>`).join("")}<output>${topics.length} ${topics.length === 1 ? "tema" : "temas"}</output></div>
<p class="dv-empty" hidden>Não encontrámos temas. Experimenta outra palavra.</p>
${grades.map((g) => `<section class="ex-grade-block" id="tg${g}"><h2>${g}.º ano</h2><div class="ex-grid-topics">${domains(g).map((d) => `<div class="dv-group"><h3 class="dv-domain" id="${did(g, d)}">${esc(d)}</h3>${topics.filter((t) => t.grade === g && t.theme === d).map(row).join("")}</div>`).join("")}</div></section>`).join("\n")}`;
  return `<section class="wrap section dv8" id="temas">${rank}${byYear}</section>`;
}
