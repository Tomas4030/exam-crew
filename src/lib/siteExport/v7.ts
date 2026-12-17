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
