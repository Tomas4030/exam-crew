import { guideHtml, type Guide } from "./guides";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { Concepts, Curriculum, Exam, Option, Paper, phaseName, phaseOrder, Question, TaxTheme } from "./model";
import { areaOf, ExamKind, paperCode, SiteSubject, slugify, subjectCode } from "./subjects";
import { esc, fmt, fmtCriterion, fmtExcerpt } from "./text";
import * as v7 from "./v7";
import { interactionOf } from "./interact";
import { reasonText, recommend, vectors } from "./related";
import { percent, StatPaper, topicStats, TopicStats } from "./stats";
import { mediaName, siteImageSize } from "./images";
import { examPageKey, Identity, topicPageKey } from "../bomAluno/identity";

/**
 * The public exercise site: one index.php per page (static HTML, crawlable), wrapped by the host site's own head,
 * navbar and footer through PHP includes, so the exported folder only needs to be copied to the server.
 */
export interface SiteOptions {
  /** URL path the folder is served at, with slashes: "/exercicios/". */
  base: string;
  /** Origin for canonical URLs and the sitemap: "https://www.examesnacionais.com.pt". */
  origin: string;
  /** Students' words for topics and subjects, for the search index. */
  concepts?: Concepts;
  /** Topic guides by topic id (guides.ts). */
  guides?: Map<string, Guide>;
  /** AdSense unit for the ad spaces; without a slot the pages keep an empty box of the same size. */
  adClient?: string;
  adSlot?: string;
  /** Item ids and frozen anchors (bomAluno/identity.ts); without it a fresh book numbers the anchors in page order. */
  identity?: Identity;
  /** Bom Aluno (docs/bom-aluno/): the training and account pages (noindex) and the entries to them. Off by default. */
  bomAluno?: boolean;
}

export interface SiteFile {
  name: string;
  /** text, or bytes for files packed by packed.ts (gzip) */
  content?: string | Buffer;
  file?: string;
  /** convert the image to WebP */
  webp?: boolean;
  /** fingerprint for the incremental export when the bytes are not it (packed pages: their HTML) */
  hash?: string;
  /** a moved page: content is a 301 redirect to this URL (not a page: no HTML to audit, not in the sitemap) */
  redirect?: string;
}

/** Exam images ship as WebP (PNG crops are ~10x bigger). */
export const webpName = (rel: string) => rel.replace(/\.(png|jpe?g)$/i, ".webp");

const ICON_DIR = path.join(process.cwd(), "src", "site-export", "icons");
// Where the sprite is served (set by buildSite).
let iconSprite = "/assets/icons.svg";

/**
 * A Lucide icon from the site's sprite (assets/icons.svg): pages carry a <use> reference, not the paths
 * (~27 MB less HTML). The stroke settings are on each <symbol>, so an old cached ex.css still draws them right.
 * Decorative, hidden from screen readers.
 */
function icon(name: string, cls = "ex-i"): string {
  const id = fs.existsSync(path.join(ICON_DIR, `${name}.svg`)) ? name : "file-text";
  return `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="${iconSprite}#${id}"></use></svg>`;
}

/**
 * The sprite: every icon file as a <symbol> with its own drawing. All of them, not only the ones in use, so the
 * sprite (and the pages' references to it) only changes when an icon file does.
 */
export function iconSpriteSvg(): string {
  const names = fs.readdirSync(ICON_DIR).filter((f) => f.endsWith(".svg")).map((f) => f.slice(0, -4));
  const symbols = names.sort().map((n) => {
    const raw = fs.readFileSync(path.join(ICON_DIR, `${n}.svg`), "utf-8").replace(/<!--[\s\S]*?-->/g, "");
    const body = (raw.match(/<svg[^>]*>([\s\S]*)<\/svg>/)?.[1] || "").replace(/\s*\n\s*/g, " ").trim();
    return `<symbol id="${n}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</symbol>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg">${symbols.join("")}</svg>\n`;
}

// ---------- text ----------
/** Short plain-text preview of a statement (summary line, meta description). */
function plain(text: string, max: number): string {
  const t = String(text || "")
    .replace(/\$\$?([^$]*)\$\$?/g, "$1")
    .replace(/\\[()[\]]/g, "")
    .replace(/\\[a-zA-Z]+/g, " ")
    .replace(/[{}^_*]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return t.length > max ? `${t.slice(0, max - 1).replace(/\s+\S*$/, "")}…` : t;
}

function plural(n: number, one: string, many: string) { return `${n} ${n === 1 ? one : many}`; }

/** The first candidate that fits in max characters (search results cut longer titles and descriptions); else the last, cut at a word. */
function fit(max: number, ...candidates: string[]): string {
  const ok = candidates.find((c) => c.length <= max);
  if (ok) return ok;
  return cut(candidates[candidates.length - 1], max);
}

// Words a cut text must not end on ("A cidade medieval e a…").
const DANGLING = /\s+(?:a|o|as|os|e|ou|de|da|do|das|dos|em|no|na|nos|nas|ao|aos|à|às|com|para|por|pelo|pela|um|uma|que|se|entre|sobre|sem)$/i;

/** text cut at a word to at most max characters with "…", without a dangling word or an unclosed bracket. */
function cut(text: string, max: number): string {
  let s = text.slice(0, max - 1);
  const space = s.lastIndexOf(" ");
  if (space >= max / 2) s = s.slice(0, space);
  for (let prev = ""; prev !== s;) {
    prev = s;
    for (const [open, close] of [["(", ")"], ["[", "]"], ["«", "»"]]) {
      if (s.split(open).length > s.split(close).length) s = s.slice(0, s.lastIndexOf(open));
    }
    s = s.replace(/[\s,;:.–—/-]+$/, "").replace(DANGLING, "");
  }
  return (s || text.slice(0, max - 1)) + "…";
}

/** "de" before a name: contracted with a leading article ("O espaço português" → "do espaço português"). */
function deOf(name: string): string {
  const m = /^(o|a|os|as)\s+([\s\S]*)$/i.exec(name);
  return m ? `d${m[1].toLowerCase()} ${m[2]}` : `de ${name}`;
}

const TITLE_MAX = 65;
const DESC_MAX = 160;

/** What a listening item says (the question asks about what was heard). Only used on exams that have audio. */
const LISTEN_RE = /(?<!\p{L})(ouv(?:e|es|ir|iste|ido|ida|ires|irás|irá|iram)|escut\p{L}*|áudio|gravaç(?:ão|ões)|listen\p{L}*|écout\p{L}*|hör\p{L}*|escuch\p{L}*|ascolt\p{L}*)(?!\p{L})/iu;

const TYPE_LABEL: Record<string, string> = {
  multiple_choice: "Escolha múltipla", multi_select: "Seleção múltipla", true_false: "Verdadeiro ou falso",
  open_answer: "Resposta aberta", short_answer: "Resposta curta", fill_blank: "Completamento", essay: "Composição",
  calculation: "Cálculo", proof: "Demonstração", matching: "Associação", ordering: "Ordenação",
  document_analysis: "Análise de documentos",
};

// ---------- site ----------
export function buildSite(papers: Paper[], taxonomy: Map<string, TaxTheme[]>, opt: SiteOptions): SiteFile[] {
  const files: SiteFile[] = [];
  const B = opt.base;
  iconSprite = `${B}assets/icons.svg`;
  // Students' words and curricular relations (pipeline/src/topics/concepts.json), for the search and the recommendations.
  const concepts = opt.concepts || { synonyms: [], subjects: {}, topics: {}, relations: {} };
  // Guides that reached a page; one that reached none (its example question left the topic) stops the export.
  const guidesShown = new Set<string>();
  const abs = (u: string) => opt.origin.replace(/\/$/, "") + u;
  const gradeUrl = (g: string) => `${B}${g}-ano/`;
  const subjectUrl = (g: string, s: SiteSubject) => `${B}${g}-ano/${s.slug}/`;
  const examUrl = (p: Paper, e: Exam) => `${subjectUrl(p.grade, p.subject)}${e.slug}/`;
  // Images are named by their content (images.ts mediaName): one file per distinct image, stable across exports.
  const media = (e: Exam, rel: string) => {
    const file = e.assets.get(rel);
    return file ? `${B}media/${mediaName(file)}` : `${B}media/${e.key}/${webpName(rel)}`;
  };
  /** width and height of an image as shipped: the browser reserves its room before it loads (no layout shift). */
  const dims = (e: Exam, rel: string) => {
    const file = e.assets.get(rel);
    const d = file ? siteImageSize(file) : null;
    return d ? ` width="${d.width}" height="${d.height}"` : "";
  };
  const urls: string[] = [];
  // Bom Aluno: links into the training app carry their choice in the fragment (#d=…&t=…), never as query
  // parameters, so they make no new URLs for search engines; the app's pages are noindex and out of the sitemap.
  const treino = (sid: string, extra = "") => `${B}treino/#d=${encodeURIComponent(sid)}${extra}`;
  // Anchors are frozen per page (bomAluno/identity.ts): an item keeps its #pergunta-N / #exercicio-N for good.
  const idn = opt.identity || new Identity();
  idn.beginBuild();
  const rel = (u: string) => u.slice(B.length);
  const examAnchor = new Map<Question, number>();
  const anchorInExam = (p: Paper, e: Exam, q: Question) => {
    let n = examAnchor.get(q);
    if (n === undefined) {
      // the whole exam at once, in its order: a first build numbers 1, 2, 3… as the pages always did
      for (const x of e.questions) examAnchor.set(x, idn.anchorOf(examPageKey(p), idn.itemOf(p, e, x), rel(examUrl(p, e))));
      n = examAnchor.get(q)!;
    }
    return n;
  };

  // subject pages: grade + subject slug
  const subjects = new Map<string, { grade: string; subject: SiteSubject; papers: Paper[] }>();
  for (const p of papers) {
    const k = `${p.grade}|${p.subject.slug}`;
    if (!subjects.has(k)) subjects.set(k, { grade: p.grade, subject: p.subject, papers: [] });
    // Exams of one subject page can come from the table and without it (Inglês 550 and 850): the table's wins.
    else if (!subjects.get(k)!.subject.code && p.subject.code) subjects.get(k)!.subject = p.subject;
    subjects.get(k)!.papers.push(p);
  }
  const grades = [...new Set([...subjects.values()].map((s) => s.grade))].sort((a, b) => +a - +b);

  // topic pages per subject page
  type TopicPage = { id: string; title: string; theme: string; grade: string; items: string[]; slug: string; url: string;
    curriculum?: Curriculum; entries: { q: Question; e: Exam; p: Paper }[] };
  const topicPages = new Map<string, Map<string, TopicPage>>();
  for (const [k, s] of subjects) {
    const pages = new Map<string, TopicPage>();
    const themes = (s.subject.taxonomy && taxonomy.get(s.subject.taxonomy)) || [];
    const used = new Set<string>();
    for (const th of themes) for (const t of th.topics) {
      let slug = `${th.grade}-ano-${slugify(t.title)}`;
      for (let n = 2; used.has(slug); n++) slug = `${th.grade}-ano-${slugify(t.title)}-${n}`;
      used.add(slug);
      pages.set(t.id, { id: t.id, title: t.title, theme: th.title, grade: th.grade, items: t.items || [], slug,
        url: `${subjectUrl(s.grade, s.subject)}tema/${slug}/`, curriculum: th.curriculum, entries: [] });
    }
    // Questions are listed under their topics once: the version-1 entry of each paper.
    for (const p of s.papers) {
      const e = p.versions[0];
      for (const q of e.questions) for (const t of q.topics) pages.get(t.id)?.entries.push({ q, e, p });
    }
    for (const tp of pages.values()) tp.entries.sort((a, b) => b.p.year.localeCompare(a.p.year) || phaseOrder(a.p.phase) - phaseOrder(b.p.phase) || a.q.number.localeCompare(b.q.number, "pt", { numeric: true }));
    topicPages.set(k, pages);
  }
  const topicUrl = (grade: string, s: SiteSubject, id: string) => topicPages.get(`${grade}|${s.slug}`)?.get(id);

  // ----- page shell -----
  function page(a: { path: string; title: string; description: string; crumbs: [string, string][]; body: string;
    canonical?: string; noindex?: boolean; /** no ads nor analytics (the training app: a static page, not packed) */ semPublicidade?: boolean; /** no bottom padding: the page ends with a full-width band */ flush?: boolean;
    /** the v7 layout (v7.ts): 0 home, 1 subject, 4 grade (the prototype's data-page) */ v7?: number }): SiteFile {
    const canonical = abs(a.canonical || a.path);
    if (!a.noindex && !a.canonical) urls.push(abs(a.path));
    const ld = {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: a.crumbs.map(([name, url], i) => ({ "@type": "ListItem", position: i + 1, name, item: abs(url) })),
    };
    // The trail itself only goes to search engines (BreadcrumbList above); on the page, one link back up.
    const up = a.crumbs.length > 2 ? a.crumbs[a.crumbs.length - 2] : null;
    const back = up ? `<a class="ex-back" href="${esc(up[1])}">${icon("arrow-left", "ex-i ex-i-sm")} ${esc(up[0])}</a>` : "";
    const inc = (f: string) => `<?php include $_SERVER['DOCUMENT_ROOT'] . '${B}_inc/${f}'; ?>`;
    const html = `${a.semPublicidade ? "<?php $baSemPublicidade = true; ?>\n" : ""}<!doctype html>
<html lang="pt">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(a.title)}</title>
<meta name="description" content="${esc(a.description)}">
<link rel="canonical" href="${esc(canonical)}">
${a.noindex ? '<meta name="robots" content="noindex, follow">\n' : ""}<meta property="og:locale" content="pt_PT">
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(a.title)}">
<meta property="og:description" content="${esc(a.description)}">
<meta property="og:url" content="${esc(canonical)}">
<meta property="og:site_name" content="Exames Nacionais">
<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>
${inc("head.php")}
</head>
<body>
${inc("topo.php")}
<main class="ex${a.flush || a.v7 !== undefined ? " ex-flush" : ""}${a.v7 !== undefined ? " v7 v7-main" : ""}" id="conteudo" data-base="${esc(B)}"${a.v7 !== undefined ? ` data-page="${a.v7}"` : ""}${a.v7 === 1 ? ` data-url="${esc(a.path)}"` : ""}>
${a.body.replace("{{BACK}}", back)}
</main>
${inc("rodape.php")}
</body>
</html>
`;
    return { name: `${a.path.slice(B.length)}index.php`, content: html };
  }

  // How often each topic comes up: in how many of the subject's exams, the last year, and points per exam.
  // (Points are not used: a question can count for several topics and recent exams have optional items.)
  type TopicStat = { exams: number; recent: number; recentQ: number; last: string };
  const topicStat = (t: TopicPage, papers: Paper[]): TopicStat => {
    const top = Math.max(0, ...papers.map((p) => +p.year || 0));
    const ids = new Set(t.entries.map((x) => x.p.id));
    const recent = new Set(t.entries.filter((x) => +x.p.year >= top - 4).map((x) => x.p.id));
    const recentQ = t.entries.filter((x) => +x.p.year >= top - 4).length;
    return { exams: ids.size, recent: recent.size, recentQ, last: t.entries.reduce((y, x) => (x.p.year > y ? x.p.year : y), "") };
  };
  const nf = (n: number) => n.toLocaleString("pt-PT");

  /** "Como este tema sai nos exames": closed by default, the headline in the summary. */
  function statsHtml(st: TopicStats): string {
    // A window that adds nothing (the subject has no older exams) is not repeated.
    const windows = st.windows.filter((w, i, a) => w.of > 0 && !(i > 0 && a[i - 1].of === w.of));
    if (!windows.length) return "";
    const head = windows.find((w) => w.years === 5) || windows[0];
    const yearsTxt = (w: { years: number; from: number }) => (w.from === st.latest ? `${st.latest}` : `${w.from} a ${st.latest}`);
    const maxQ = Math.max(1, ...st.byYear.map((y) => y.questions));
    const phases = st.phases.filter((p) => p.of > 0 && p.phase);
    const ten = st.windows[st.windows.length - 1].of;
    return `<details class="ex-box ex-st">
  <summary>${icon("trending-up", "ex-i ex-i-sm")} Como este tema sai nos exames: em ${head.exams} de ${head.of} exames (${yearsTxt(head)})</summary>
  <ul class="ex-st-grid">${windows.map((w) => `<li><b>${w.exams} de ${w.of}</b> exames<small>últimos ${w.years} anos (${yearsTxt(w)})</small></li>`).join("")}${
    st.weight ? `<li><b>${esc(percent(st.weight.share))}</b> da cotação<small>média estimada em ${st.weight.exams} de ${ten} exames (${st.weight.from === st.weight.to ? st.weight.from : `${st.weight.from} a ${st.weight.to}`})</small></li>` : ""}</ul>
  ${st.byYear.length > 1 ? `<div class="ex-st-years" role="img" aria-label="Perguntas por ano: ${esc(st.byYear.map((y) => `${y.year}: ${y.questions}`).join(", "))}">${st.byYear.map((y) => `<span><small><span class="ex-st-c">${String(y.year).slice(0, 2)}</span>${String(y.year).slice(2)}</small><span class="ex-st-bar" style="height:${Math.round((56 * y.questions) / maxQ)}px"></span><b>${y.questions || ""}</b></span>`).join("")}</div>
  <p class="ex-st-cap">Perguntas por ano (todas as fases, últimos 10 anos)</p>` : ""}
  ${phases.length > 1 ? `<p><strong>Por fase</strong> (últimos 10 anos): ${phases.map((p) => `${esc(phaseName(p.phase))}: ${p.exams} de ${p.of}`).join(" · ")}</p>` : ""}
  ${st.types.length ? `<p><strong>Tipos de pergunta</strong> (últimos 10 anos): ${st.types.map((x) => `${esc(TYPE_LABEL[x.type] || "Outro")} (${x.n})`).join(" · ")}</p>` : ""}
  <p class="ex-muted ex-st-note">Conta-se uma versão de cada prova. ${st.weight ? "A cotação é uma estimativa: só entram exames em que a soma das cotações dá o total da prova (nos outros faltam cotações de itens opcionais ou alternativos), uma pergunta com vários temas divide os pontos por eles e um item opcional conta pela parte que entra na nota. " : ""}São dados de exames passados: não dizem o que vai sair no próximo.</p>
</details>`;
  }

  const subjectStats = (papers: Paper[]) => {
    const years = papers.map((p) => +p.year).filter(Boolean);
    const questions = papers.reduce((n, p) => n + p.versions[0].questions.length, 0);
    return { exams: papers.length, questions, from: years.length ? Math.min(...years) : 0, to: years.length ? Math.max(...years) : 0 };
  };

  const searchBox = (placeholder: string, scope = "", button = false) => `<form class="ex-search${button ? " ex-search-big" : ""}" role="search" action="${esc(B)}pesquisa/" data-scope="${esc(scope)}">
  <label class="ex-sr" for="ex-q${scope ? "-" + esc(slugify(scope)) : ""}">Pesquisar um tema</label>
  <span class="ex-search-field">${icon("search")}<input id="ex-q${scope ? "-" + esc(slugify(scope)) : ""}" name="q" type="search" autocomplete="off" placeholder="${esc(placeholder)}"></span>
  ${button ? `<button type="submit" class="ex-search-btn">Procurar</button>` : ""}
  <div class="ex-results" role="listbox" hidden></div>
</form>`;

  /** Room for an ad: the AdSense unit when the export has a slot id, otherwise an empty box of the same size. */
  const adSlot = () => opt.adSlot
    ? `<aside class="ex-ad" aria-label="Publicidade"><ins class="adsbygoogle" style="display:block" data-ad-client="${esc(opt.adClient || "")}" data-ad-slot="${esc(opt.adSlot)}" data-ad-format="auto" data-full-width-responsive="true"></ins><script>(adsbygoogle = window.adsbygoogle || []).push({});</script></aside>`
    : `<aside class="ex-ad ex-ad-empty" aria-hidden="true"></aside>`;


  // ----- home -----
  const all = [...subjects.values()];
  const totalQ = papers.reduce((n, p) => n + p.versions[0].questions.length, 0);
  const totalTopics = [...topicPages.values()].reduce((n, m) => n + [...m.values()].filter((t) => t.entries.length).length, 0);
  const byQuestions = (list: typeof all) => list.sort((a, b) => subjectStats(b.papers).questions - subjectStats(a.papers).questions);
  const latestYear = Math.max(0, ...papers.map((p) => +p.year || 0));
  const allYears = papers.map((p) => +p.year).filter(Boolean);
  const firstYear = allYears.length ? Math.min(...allYears) : 0;
  const nextExams = latestYear ? latestYear + 1 : 0;
  const roundedQ = totalQ >= 1000 ? `mais de ${nf(Math.floor(totalQ / 1000) * 1000)}` : nf(totalQ);
  // v7 archive: one record per subject, by school year.
  const subjectRecord = (s: { grade: string; subject: SiteSubject; papers: Paper[] }) => {
    const st = subjectStats(s.papers);
    const code = subjectCode(s.subject, s.papers);
    const span = st.from ? (st.from === st.to ? `${st.from}` : `${st.from}–${st.to}`) : "";
    return v7.record({ href: subjectUrl(s.grade, s.subject), art: v7.subjectIcon(`${s.grade}-ano/${s.subject.slug}/`, areaOf(s.subject) || ""),
      name: s.subject.name, sub: `${v7.num(st.questions)} ${st.questions === 1 ? "exercício" : "exercícios"} · ${plural(st.exams, "prova", "provas")}`,
      extra: [code === "Várias" ? "Várias provas" : code ? `Prova ${code}` : "", span].filter(Boolean).join(" · "), arrow: "→" });
  };
  const gradeBar = (current?: string) => `<div class="yearbar"><div class="years" role="navigation" aria-label="Anos de escolaridade">${grades.map((g) => current
    ? `<a href="${esc(gradeUrl(g))}"${g === current ? ' aria-current="page"' : ""}>${g}.º</a>`
    : `<a href="#ano${g}" aria-label="${g}.º ano">${g}.º</a>`).join("")}</div><button id="info" aria-pressed="false">Detalhes</button></div>`;
  const groupsHtml = grades.map((g) => {
    const list = byQuestions(all.filter((s) => s.grade === g));
    return `<section class="year" id="ano${g}"><h3><a href="${esc(gradeUrl(g))}"><span>${g}.º ano</span> <i aria-hidden="true">↗</i></a><small>${plural(list.length, "disciplina", "disciplinas")}</small></h3><div class="subjects">${list.map(subjectRecord).join("")}</div></section>`;
  }).join("");
  const homeHero = v7.hero(B, "")!;
  files.push(page({
    path: B,
    flush: true,
    title: "Exercícios de Exames Nacionais por Tema e Disciplina",
    description: `Pratica ${roundedQ} exercícios de exames nacionais com soluções e critérios de classificação. Escolhe a disciplina${nextExams ? ` e prepara-te para os exames de ${nextExams}` : ""}.`,
    crumbs: [["Exames Nacionais", "/"], ["Exercícios", B]],
    v7: 0,
    body: `<section class="hero"><div class="wrap grid"><div class="intro">${firstYear ? homeHero.intro.replace(/\d{4} — \d{4}/, `${firstYear} — ${latestYear}`) : homeHero.intro}</div><div class="scene">${homeHero.scene}</div></div></section>
${v7.stats([[v7.num(totalQ, 1000), "exercícios"], [v7.num(papers.length, 1000), "exames"], [String(all.length), "disciplinas"], ...(totalTopics ? [[v7.num(totalTopics, 1000), "temas"] as [string, string]] : [])])}
<section class="wrap section" id="arquivo"><div class="small">Arquivo de provas</div><h2>Exames por ano de escolaridade</h2><a id="resume" hidden></a>${gradeBar()}${opt.adSlot ? adSlot() : ""}${groupsHtml}</section>`,
  }));

  // ----- grade pages -----
  for (const g of grades) {
    const list = byQuestions(all.filter((s) => s.grade === g));
    const gq = list.reduce((n, s) => n + subjectStats(s.papers).questions, 0);
    const W = kindWords(list.flatMap((s) => s.papers));
    files.push(page({
      path: gradeUrl(g),
      title: fit(TITLE_MAX, `Exercícios de ${W.Many} do ${g}.º Ano por Disciplina`, `Exercícios de ${W.Many} do ${g}.º Ano`, `Exercícios do ${g}.º Ano por Disciplina`),
      description: fit(DESC_MAX,
        `Exercícios ${W.ofMany} do ${g}.º ano por disciplina e por tema: ${[...list].sort((a, b) => a.subject.name.localeCompare(b.subject.name, "pt")).map((s) => s.subject.name).join(", ")}. Com soluções e critérios oficiais.`,
        `Exercícios ${W.ofMany} do ${g}.º ano em ${list.length} disciplinas, como ${list.slice(0, 4).map((s) => s.subject.name).join(", ")}. Com soluções e critérios oficiais.`,
        `Exercícios ${W.ofMany} do ${g}.º ano em ${list.length} disciplinas, por tema e por ${W.noun}, com soluções e critérios oficiais.`),
      crumbs: [["Exames Nacionais", "/"], ["Exercícios", B], [`${g}.º ano`, gradeUrl(g)]],
      v7: 4,
      body: `<section class="gradeintro"><div class="wrap"><a class="small" href="${esc(B)}#ano${g}">← Todos os anos</a><h1>${W.fem ? "Provas" : "Exames"} do <span>${g}.º ano</span></h1><p>${plural(list.length, "disciplina", "disciplinas")} · ${v7.num(gq)} exercícios</p></div></section>
<section id="arquivo" class="wrap single">${gradeBar(g)}<a id="resume" hidden></a>${opt.adSlot ? adSlot() : ""}<section class="year" id="ano${g}"><h2 class="sr">Disciplinas</h2><div class="subjects">${list.map(subjectRecord).join("")}</div></section></section>`,
    }));
  }

  // ----- topic titles -----
  // Worked out once, over every topic of the taxonomy in a fixed order (subject, then slug), so a title
  // doesn't change between exports when exams are added. The title names the subject ("Compreensão" is a
  // topic of every language) and a long topic name is shortened, never the subject at the end.
  const topicTitles = new Map<TopicPage, string>();
  const sharedTopicNames = new Set<string>();
  {
    const used = new Set<string>();
    const seenName = new Map<string, string>();
    const withSuffix = (name: string, suffix: string) => {
      const room = TITLE_MAX - suffix.length;
      return name.length <= room ? name + suffix : cut(name, room) + suffix;
    };
    for (const k of [...topicPages.keys()].sort()) {
      const subject = subjects.get(k)!.subject;
      for (const t of [...topicPages.get(k)!.values()].sort((a, b) => a.slug.localeCompare(b.slug))) {
        const nameKey = `${t.title}|${t.grade}`;
        if (seenName.has(nameKey) && seenName.get(nameKey) !== k) sharedTopicNames.add(nameKey);
        seenName.set(nameKey, k);
        const g = `${t.grade}.º Ano`;
        let title = [`${t.title} ${g} – Exercícios de ${subject.name}`, `${t.title} ${g} – ${subject.name}`, `${t.title} – ${subject.name}`]
          .find((o) => o.length <= TITLE_MAX && !used.has(o))
          || [withSuffix(t.title, ` – ${subject.name} ${g}`), withSuffix(t.title, ` – ${subject.name}`), withSuffix(t.title, ` – ${t.theme}`)]
            .find((o) => o.length <= TITLE_MAX && !used.has(o))
          || withSuffix(t.title, ` – ${subject.name} ${g}`);
        for (let n = 2; used.has(title); n++) title = withSuffix(t.title, ` – ${subject.name} ${g} (${n})`);
        used.add(title);
        topicTitles.set(t, title);
      }
    }
  }

  // Exams named alike in two school years (the 5.º and 8.º ano provas de aferição de Inglês 2021) get the year in
  // their title, so no two pages share one.
  const examNameGrades = new Map<string, Set<string>>();
  for (const p of papers) {
    const n = `${p.kind}|${p.subject.name}|${p.year}|${p.phase}`;
    (examNameGrades.get(n) || examNameGrades.set(n, new Set()).get(n)!).add(p.grade);
  }

  // ----- topic descriptions -----
  // Short form first (no school year); a topic whose short description another topic shares (the same name in two
  // curricular years: Compreensão escrita do 7.º and 8.º ano) takes the form with its year, so no two descriptions repeat.
  const topicDescs = new Map<TopicPage, string>();
  {
    const forms = (t: TopicPage, subject: SiteSubject, W: ReturnType<typeof kindWords>) => {
      const lower = t.title.charAt(0).toLowerCase() + t.title.slice(1);
      return [
        `Pratica ${plural(t.entries.length, "exercício", "exercícios")} ${deOf(lower)} de ${subject.name}, retirados ${W.ofMany}, com soluções e critérios oficiais de classificação.`,
        `Pratica ${plural(t.entries.length, "exercício", "exercícios")} ${deOf(lower)} de ${subject.name} (${t.grade}.º ano), ${W.ofMany}, com soluções e critérios oficiais.`,
        `${plural(t.entries.length, "exercício", "exercícios")} de ${W.many} de ${subject.name}, ${t.grade}.º ano: ${lower}.`,
      ];
    };
    const short = new Map<TopicPage, string>();
    const count = new Map<string, number>();
    for (const [k, sj] of subjects) {
      const W = kindWords(sj.papers);
      for (const t of topicPages.get(k)!.values()) {
        const d = fit(DESC_MAX, ...forms(t, sj.subject, W));
        short.set(t, d);
        count.set(d, (count.get(d) || 0) + 1);
      }
    }
    for (const [k, sj] of subjects) {
      const W = kindWords(sj.papers);
      for (const t of topicPages.get(k)!.values()) {
        const d = short.get(t)!;
        topicDescs.set(t, (count.get(d) || 0) > 1 ? fit(DESC_MAX, ...forms(t, sj.subject, W).slice(1)) : d);
      }
    }
  }

  // ----- subject, topic and exam pages -----
  for (const [k, s] of subjects) {
    const { grade, subject } = s;
    const W = kindWords(s.papers);
    const code = subjectCode(subject, s.papers);
    const codeTxt = code && code !== "Várias" ? code : "";
    const sUrl = subjectUrl(grade, subject);
    const st = subjectStats(s.papers);
    const tps = [...topicPages.get(k)!.values()];
    const withQ = tps.filter((t) => t.entries.length);
    const stats = new Map(withQ.map((t) => [t.id, topicStat(t, s.papers)]));
    const crumbsS: [string, string][] = [["Exames Nacionais", "/"], ["Exercícios", B], [`${grade}.º ano`, gradeUrl(grade)], [subject.name, sUrl]];

    // by topic: grade → theme → topic cards
    const themes = (subject.taxonomy && taxonomy.get(subject.taxonomy)) || [];
    const byGrade = [...new Set(themes.map((t) => t.grade))];
    // The last five years of exams (topic pages: what comes up most).
    const top = Math.max(0, ...s.papers.map((p) => +p.year || 0));
    const recentPapers = s.papers.filter((p) => +p.year >= top - 4).length;
    const years = [...new Set(s.papers.map((p) => p.year))].sort().reverse();
    const ofYear = (y: string) => s.papers.filter((p) => p.year === y)
      .sort((a, b) => phaseOrder(a.phase) - phaseOrder(b.phase) || paperCode(a).localeCompare(paperCode(b)));
    // Two exams of the same year and phase (old 12.º ano: one code per curriculum, 141 and 241) are told apart by
    // their number.
    const examLabel = (p: Paper) => {
      const twin = s.papers.some((o) => o !== p && o.year === p.year && o.phase === p.phase);
      return twin && paperCode(p) ? `${phaseName(p.phase)} · ${paperCode(p)}` : phaseName(p.phase);
    };
    const examTitle = (p: Paper) => `${KIND[p.kind].one} de ${subject.name} ${p.year}, ${phaseName(p.phase).toLowerCase()}${paperCode(p) ? ` (Prova ${paperCode(p)})` : ""}: ${p.versions[0].questions.length} perguntas`;
    files.push(page({
      path: sUrl,
      title: fit(TITLE_MAX, `Exercícios de ${subject.name} ${grade}.º Ano – ${W.Many} com Solução`,
        `Exercícios de ${subject.name} ${grade}.º Ano – ${W.Many}`, `Exercícios de ${subject.name} ${grade}.º Ano`,
        // a long name: the whole name and the year, without the lead-in words
        `${subject.name} ${grade}.º Ano – ${W.Many}`, `${subject.name} ${grade}.º Ano – Exercícios`, `${subject.name} ${grade}.º Ano`),
      description: fit(DESC_MAX, `Pratica ${nf(st.questions)} exercícios de ${W.many} de ${subject.name}${codeTxt ? ` (Prova ${codeTxt})` : ""}${st.from ? `, de ${st.from === st.to ? st.from : `${st.from} a ${st.to}`}` : ""}, ${withQ.length ? `organizados em ${withQ.length} temas, ` : ""}com soluções e critérios oficiais de classificação.`,
        `Pratica ${nf(st.questions)} exercícios de ${W.many} de ${subject.name}, com soluções e critérios oficiais de classificação.`),
      crumbs: crumbsS,
      v7: 1,
      body: (() => {
        const rel = `${grade}-ano/${subject.slug}/`;
        const span = st.from ? (st.from === st.to ? `${st.from}` : `${st.from}–${st.to}`) : "";
        const h = v7.hero(B, rel, `${grade}|${subject.name}`) || {
          // a subject the prototype did not have: the same hero, written as its build script writes it
          intro: `<div class="small"><i></i> ${grade}.º ano &nbsp; / &nbsp; ${codeTxt ? `Prova ${esc(codeTxt)}` : "Várias provas"}</div><h1 class="size${subject.name.length < 15 ? 0 : subject.name.length < 28 ? 1 : 2}"><span>${esc(subject.name)}</span></h1><p>${withQ.length ? `Escolhe um tema ou uma prova de ${span.replace("–", " a ")}. Treina com perguntas de exames anteriores.` : `Consulta as provas de ${span.replace("–", " a ")}. Escolhe o ano e a fase para começares a resolver os exercícios.`}</p>${v7.searchForm(B, withQ.length ? `Pesquisa um tema, ano ou fase` : "Pesquisa um ano ou uma fase", `${grade}|${subject.name}`)}<div class="quick"><a href="${esc(gradeUrl(grade))}">← Disciplinas do ${grade}.º ano</a><a href="#arquivo">Ver ${withQ.length ? "temas" : "provas"} ↓</a></div>`,
          scene: `<div class="scene"></div>`,
        };
        // The prototype's text has the years written in; the exams of old codes moved here change them.
        if (span) h.intro = h.intro.replace(/(\bprovas? de )\d{4} a \d{4}/, (_, pre) => `${pre}${span.replace("–", " a ")}`);
        // The H1 is the subject's name; the same name exists in several school years, so each page's H1 carries its year
        // and kind of paper in text for screen readers and search engines (class .sr of the layout: the look is unchanged).
        h.intro = h.intro.replace(/(<h1[^>]*><span>[^<]*<\/span>)(<\/h1>)/, `$1<small class="sr"> · ${esc(W.many)} do ${grade}.º ano</small>$2`);
        if (opt.bomAluno) h.intro = h.intro.replace(/(<div class="quick">[\s\S]*?)(<\/div>)/, `$1<a href="${esc(treino(`${grade}-${subject.slug}`))}" rel="nofollow">Treinar ${esc(subject.name)} →</a>$2`);
        // topics in curricular order (year learnt in, then domain), for "Os temas que mais saem" and "Temas por ano"
        const ordered = byGrade.flatMap((g) => themes.filter((t) => t.grade === g).flatMap((th) => th.topics.map((t) => tps.find((x) => x.id === t.id)!)))
          .filter((t) => t && t.entries.length);
        const temasHtml = v7.temas({ subject: subject.name, grade, fem: W.fem, papers: s.papers.map((p) => ({ id: p.id, year: +p.year || 0 })),
          topics: ordered.map((t) => ({ title: t.title, url: t.url, grade: t.grade, theme: t.theme, n: t.entries.length, hits: t.entries.map((x) => ({ paper: x.p.id, year: +x.p.year || 0 })) })) });
        if (temasHtml) h.intro = h.intro.replace('href="#arquivo">Ver temas', 'href="#temas">Ver temas');
        const examGroups = years.map((y) => ({ id: `g${y || "x"}`, tab: y || "Sem ano", title: y || "Sem ano", count: plural(ofYear(y).length, "prova", "provas"),
          records: ofYear(y).map((p) => v7.record({ href: examUrl(p, p.versions[0]), art: v7.examIcon(p.phase), name: examLabel(p),
            sub: paperCode(p) ? `Prova ${paperCode(p)}` : KIND[p.kind].one, extra: `${subject.name} · ${p.year}`,
            search: `${subject.name} ${p.year}, ${phaseName(p.phase).toLowerCase()}`, label: examTitle(p) })) }));
        return `<section class="hero"><div class="wrap grid"><div class="intro">${h.intro}</div>${h.scene}</div></section>
${v7.stats([[v7.num(st.questions), st.questions === 1 ? "exercício" : "exercícios"], [String(st.exams), st.exams === 1 ? "prova" : "provas"], ...(withQ.length ? [[String(withQ.length), withQ.length === 1 ? "tema" : "temas"] as [string, string]] : []), [span, ""]])}
${temasHtml}
<section class="wrap section" id="arquivo"><a id="resume" hidden></a><h2 id="provas">Provas por ano</h2>${v7.collection({ label: "Provas por ano", groups: examGroups, switchTo: temasHtml ? ["#temas", "Temas ↑"] : undefined })}</section>`;
      })(),
    }));

    // How each topic comes up (stats.ts): one version per exam, points only from exams whose items add up.
    const statPapers: StatPaper[] = s.papers.map((p) => ({
      id: p.id, year: +p.year || 0, phase: p.phase, total: p.versions[0].pointsTotal,
      questions: p.versions[0].questions.map((q) => ({ topics: q.topics.map((x) => x.id), points: Number(q.points) || 0, weight: q.weight, type: q.type })),
    }));
    // Recommendations: curricular relations, shared questions and close contents first (related.ts).
    const relTopics = withQ.map((t) => ({ ...t, questions: new Set<unknown>(t.entries.map((x) => x.q)), recent: stats.get(t.id)!.recent, page: t }));
    const relVecs = vectors(relTopics);
    for (const t of withQ) {
      const ts = stats.get(t.id)!;
      const lower = t.title.charAt(0).toLowerCase() + t.title.slice(1);
      const related = recommend(relTopics.find((x) => x.page === t)!, relTopics, concepts.relations, relVecs, recentPapers)
        .map((r) => ({ x: r.topic.page, why: reasonText(r) }));
      const seenIn = s.papers.filter((p) => t.entries.some((x) => x.p === p));
      // A topic id can be shared by several subjects (Português and Português Língua Não Materna): a guide with an
      // explained question goes only on the page that lists that question, so the link lands on it.
      const topicAnchors = t.entries.map((x) => idn.anchorOf(topicPageKey(grade, subject, t.id), idn.itemOf(x.p, x.e, x.q), rel(t.url)));
      // Exercises whose exam moved from this page to another subject (138 → Português) keep their #exercicio-N here, on a
      // link to where the question is now.
      const pageKey = topicPageKey(grade, subject, t.id);
      const movedAway = papers.filter((p) => p.former?.grade === grade && p.former.slug === subject.slug).flatMap((p) => {
        const e = p.versions[0];
        return e.questions.filter((q) => q.topics.some((x) => x.id === t.id)).flatMap((q) => {
          const id = idn.itemOf(p, e, q);
          return idn.anchors.pages[pageKey]?.byItem[id] === undefined ? [] : [{ p, e, q, n: idn.anchorOf(pageKey, id) }];
        });
      });
      let guide = opt.guides?.get(t.id);
      let guideExample: { href: string; label: string; criteriaUrl?: string } | undefined;
      const exIdx = guide?.example ? t.entries.findIndex((x) => x.e.key === guide!.example!.exam && x.q.id === guide!.example!.question) : -1;
      if (guide?.example && exIdx < 0) guide = undefined;
      if (guide) guidesShown.add(guide.topic);
      if (guide?.example) {
        const i = exIdx;
        const { q, e, p } = t.entries[i];
        guideExample = { href: `#exercicio-${topicAnchors[i]}`, label: `${KIND[p.kind].one} de ${subject.name} ${p.year}, ${phaseName(p.phase).toLowerCase()} — ${/item/i.test(q.label) ? "" : "item "}${q.label}`, criteriaUrl: e.criteriaUrl || undefined };
      }
      files.push(page({
        path: t.url,
        title: topicTitles.get(t)!,
        description: topicDescs.get(t)!,
        crumbs: [...crumbsS, [t.title, t.url]],
        body: `<header class="ex-hero ex-hero-subject ex-hero-sm" style="--c:${subject.color}"><span class="ex-hero-bg" aria-hidden="true"></span><div class="ex-wrap">{{BACK}}
  <p class="ex-kicker">${esc(subject.name)} · ${esc(t.theme)}</p>
  <h1>Exercícios ${esc(deOf(t.title))} – ${sharedTopicNames.has(`${t.title}|${t.grade}`) ? `${esc(subject.name)}, ` : ""}${t.grade}.º ano${t.grade !== grade ? ` <small class="ex-h1-note">(prova do ${grade}.º ano)</small>` : ""}</h1>
  <ul class="ex-stats"><li><b>${t.entries.length}</b> ${t.entries.length === 1 ? "exercício" : "exercícios"}</li><li>Saiu em <b>${ts.exams}</b> de ${s.papers.length} ${W.nouns}</li>${ts.last ? `<li>Última vez: <b>${esc(ts.last)}</b></li>` : ""}</ul>${opt.bomAluno ? `
  <div class="ex-hero-actions"><a class="ex-btn-light" href="${esc(treino(`${grade}-${subject.slug}`, `&t=${encodeURIComponent(t.id)}`))}" rel="nofollow">${icon("check", "ex-i ex-i-sm")} Treinar este tema</a></div>` : ""}
</div></header>
<div class="ex-wrap">
  ${t.grade !== grade ? `<p class="ex-note">Tema das Aprendizagens Essenciais do ${t.grade}.º ano, que ${W.fem ? "a prova" : "o exame"} de ${esc(subject.name)} do ${grade}.º ano também avalia.</p>` : ""}
  ${t.curriculum ? `<p class="ex-note">${esc(t.curriculum.note)}</p>` : ""}
  ${t.items.length ? `<details class="ex-box"><summary>${icon("lightbulb", "ex-i ex-i-sm")} O que este tema avalia (${esc(t.curriculum?.label || "Aprendizagens Essenciais")})</summary><ul>${t.items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>${t.curriculum?.sources.length ? `<p class="ex-src">Fonte: ${t.curriculum.sources.map((u, i) => `<a href="${esc(u)}" rel="nofollow noopener" target="_blank">documento ${i + 1} (DGE)</a>`).join(", ")}</p>` : ""}</details>` : ""}
  ${guide ? guideHtml(guide, guideExample) : ""}
  ${statsHtml(topicStats(t.id, statPapers))}
  ${filters(t.entries.map((x) => ({ year: x.p.year, choice: autoChecked(x.q) })))}
  <ol class="ex-qlist" id="exercicios">${t.entries.map((x, i) => questionHtml(x.q, x.e, x.p, i + 1, true, topicAnchors[i])).join("\n")}</ol>
  <section class="ex-section ex-related" aria-labelledby="ex-rel-h">
    <h2 id="ex-rel-h">Continua a estudar ${esc(subject.name)}</h2>
    ${related.length ? `<div class="ex-grid ex-grid-topics">${related.map(({ x, why }) => `<a class="ex-topic" href="${esc(x.url)}"><small class="ex-topic-theme">${esc(x.theme)}${x.grade !== t.grade ? ` · ${x.grade}.º ano` : ""}</small><strong>${esc(x.title)}</strong><span>${esc(why)} · ${plural(x.entries.length, "exercício", "exercícios")}</span></a>`).join("")}</div>` : ""}
    ${movedAway.length ? `<p class="ex-muted ex-seen">Perguntas que estão agora em ${esc(movedAway[0].p.subject.name)}: ${movedAway.map(({ p, e, q, n }) => `<a id="exercicio-${n}" href="${esc(examUrl(p, e))}#pergunta-${anchorInExam(p, e, q)}">${esc(p.year)}, ${esc(phaseName(p.phase).toLowerCase())} — ${/item/i.test(q.label) ? "" : "item "}${esc(q.label)}</a>`).join("; ")}.</p>` : ""}
    <p class="ex-muted ex-seen">${seenIn.length > 6 ? `Este tema saiu em ${seenIn.length} ${W.nouns} de ${esc(subject.name)}. ${W.fem ? "As mais recentes" : "Os mais recentes"}:` : (W.fem ? "Este tema saiu nas provas:" : "Este tema saiu nos exames:")} ${seenIn.slice(0, 6).map((p) => `<a href="${esc(examUrl(p, p.versions[0]))}">${KIND[p.kind].short} de ${esc(p.year)}, ${esc(phaseName(p.phase).toLowerCase())}</a>`).join(", ")}.</p>
  </section>
</div>`,
      }));
    }

    // exam pages: one per exam (the site keeps a single version)
    for (const p of s.papers) {
      const e = p.versions[0];
      const url = examUrl(p, e);
      const baseName = `${subject.name} ${p.year}${p.phase ? `, ${phaseName(p.phase).toLowerCase()}` : ""}`;
      const K = KIND[p.kind];
      const pcode = paperCode(p);
      // Two exams of one subject in the same sitting (old language exams: Inglês 550 and 850): the number tells them apart.
      const twin = s.papers.some((x) => x !== p && x.year === p.year && x.phase === p.phase);
      const inTwoGrades = (examNameGrades.get(`${p.kind}|${p.subject.name}|${p.year}|${p.phase}`)?.size || 0) > 1;
      const name = `${twin && pcode ? `${baseName} (Prova ${pcode})` : baseName}${inTwoGrades ? `, ${grade}.º ano` : ""}`;
      const groups = [...new Set(e.questions.map((q) => q.group))];
      const list = groups.map((g) => {
        const qs = e.questions.filter((q) => q.group === g);
        return `${g ? `<li class="ex-group"><h2>${esc(g)}</h2></li>` : ""}${qs.map((q) => questionHtml(q, e, p, e.questions.indexOf(q) + 1, false, anchorInExam(p, e, q))).join("\n")}`;
      }).join("\n");
      // Topics this exam covers, most questions first, and the other exams of the subject next to it.
      const inExam = withQ.map((t) => ({ t, n: t.entries.filter((x) => x.p === p).length })).filter((x) => x.n).sort((a, b) => b.n - a.n);
      const idx = s.papers.indexOf(p);
      const near = s.papers.filter((x, i) => x !== p && Math.abs(i - idx) <= 3).slice(0, 6);
      files.push(page({
        path: url,
        title: fit(TITLE_MAX, `${K.one} de ${name} – Perguntas e Soluções`, `${K.one} de ${name} – Soluções`, `${K.one} de ${name}`, `${K.short} de ${name}`, name,
          // a long name loses its end when cut: the number that tells two exams apart goes first
          ...(twin && pcode ? [`Prova ${pcode} – ${name.replace(` (Prova ${pcode})`, "")}`] : []),
          // none fits: the subject's name is cut, the year, phase and sitting stay
          ((pre, tail) => `${pre}${cut(subject.name, TITLE_MAX - pre.length - tail.length)}${tail}`)(
            twin && pcode ? `Prova ${pcode} – ` : "", name.slice(subject.name.length).replace(twin && pcode ? ` (Prova ${pcode})` : "\u0000", ""))),
        description: fit(DESC_MAX, `Resolve as ${e.questions.length} perguntas ${K.of} de ${name}${pcode && !twin ? ` (Prova ${pcode})` : ""}, com a resposta e os critérios oficiais de classificação.`,
          `Resolve as ${e.questions.length} perguntas ${K.of} de ${name}, com a resposta e os critérios oficiais.`,
          `${plural(e.questions.length, "pergunta", "perguntas")} ${K.of} de ${name}, com resposta e critérios.`,
          `${plural(e.questions.length, "pergunta", "perguntas")} de ${name}.`),
        crumbs: [...crumbsS, [`${p.year} ${phaseName(p.phase).toLowerCase()}`, url]],
        body: `<header class="ex-hero ex-hero-subject ex-hero-sm" style="--c:${subject.color}"><span class="ex-hero-bg" aria-hidden="true"></span><div class="ex-wrap">{{BACK}}
  <p class="ex-kicker">${pcode ? `Prova ${esc(pcode)} · ` : ""}${p.former?.grade ?? grade}.º ano</p>
  <h1>${K.one} de ${esc(name)}</h1>
  <ul class="ex-stats"><li><b>${e.questions.length}</b> perguntas</li>${inExam.length ? `<li><b>${inExam.length}</b> temas</li>` : ""}</ul>
  <div class="ex-hero-actions">
    ${e.sourceUrl ? `<a class="ex-btn-light" href="${esc(e.sourceUrl)}" target="_blank" rel="noopener nofollow">${icon("file-text", "ex-i ex-i-sm")} Enunciado (PDF)</a>` : ""}
    ${e.criteriaUrl ? `<a class="ex-btn-light" href="${esc(e.criteriaUrl)}" target="_blank" rel="noopener nofollow">${icon("list-checks", "ex-i ex-i-sm")} Critérios (PDF)</a>` : ""}${opt.bomAluno ? `
    <a class="ex-btn-light" href="${esc(treino(`${p.grade}-${p.subject.slug}`, `&p=${encodeURIComponent(p.slug)}`))}" rel="nofollow">${icon("check", "ex-i ex-i-sm")} Resolver em modo treino</a>` : ""}
  </div>
</div></header>
<div class="ex-wrap">
  ${e.audio.length ? `<section class="ex-box ex-audio-box" aria-labelledby="ex-audio-h"><h2 id="ex-audio-h">${icon("volume-2", "ex-i")} Áudio ${K.fem ? "da prova" : "do exame"}</h2><p class="ex-muted">As perguntas de compreensão do oral usam este áudio, que também aparece dentro de cada uma. Vem do arquivo oficial de provas.</p>${audioHtml(e, `${K.one} de ${name}`)}</section>` : ""}
  ${filters(e.questions.map((q) => ({ year: "", choice: autoChecked(q) })))}
  <ol class="ex-qlist">${list}</ol>
  <section class="ex-section ex-related" aria-labelledby="ex-rel-h">
    ${inExam.length ? `<h2 id="ex-rel-h">Temas que saíram ${K.fem ? "nesta prova" : "neste exame"}</h2>
    <div class="ex-grid ex-grid-topics">${inExam.slice(0, 9).map(({ t, n }) => `<a class="ex-topic" href="${esc(t.url)}"><small class="ex-topic-theme">${esc(t.theme)}</small><strong>${esc(t.title)}</strong><span>${plural(n, "pergunta", "perguntas")} ${K.fem ? "nesta prova" : "neste exame"} · ${plural(t.entries.length, "exercício", "exercícios")} no total</span></a>`).join("")}</div>` : `<h2 id="ex-rel-h">Mais ${W.nouns} de ${esc(subject.name)}</h2>`}
    ${near.length ? `<p class="ex-muted ex-seen">${W.fem ? "Outras provas" : "Outros exames"} de ${esc(subject.name)}: ${near.map((x) => `<a href="${esc(examUrl(x, x.versions[0]))}">${esc(x.year)} ${esc(phaseName(x.phase).toLowerCase())}</a>`).join(", ")}.</p>` : ""}
  </section>
</div>`,
      }));
    }
  }

  // ----- moved pages -----
  // Subject pages whose name was unified (model.ts sameNameForSameCode) were published under their old slug: the old
  // subject and exam URLs answer with a permanent redirect to the new ones, so links and search results keep working.
  // The same for the exams of old codes that joined the current discipline (joinCurrentSubjects), with their topic pages.
  const names = new Set(files.map((f) => f.name));
  for (const [k, s] of subjects) {
    for (const p of s.papers) {
      const e = p.versions[0];
      const sUrl = subjectUrl(s.grade, s.subject);
      const moves: [from: string, to: string, fragment?: string][] = [];
      for (const former of new Set([p.former?.slug, e.formerSlug])) {
        if (!former) continue;
        const oldSubject = `${B}${p.former?.grade ?? s.grade}-ano/${former}/`;
        if (oldSubject === sUrl) continue;
        moves.push([oldSubject, sUrl], [`${oldSubject}${p.former?.examSlug ?? p.slug}/`, examUrl(p, e)]);
        if (p.former) for (const id of new Set(e.questions.flatMap((q) => q.topics.map((t) => t.id)))) {
          const t = topicPages.get(k)!.get(id);
          // the exercises are numbered anew there: an old #exercicio-N must not open another one (a fragment here replaces it)
          if (t) moves.push([`${oldSubject}tema/${t.slug}/`, t.url, "#exercicios"]);
        }
      }
      for (const [from, to, fragment = ""] of moves) {
        const name = `${from.slice(B.length)}index.php`;
        // several exams share the old subject and topic addresses; an exam's own address must never be another page
        if (names.has(name)) {
          if (p.former && from === `${B}${p.former.grade}-ano/${p.former.slug}/${p.former.examSlug}/`) throw new Error(`endereço antigo ocupado por outra página: ${from}`);
          continue;
        }
        names.add(name);
        files.push({ name, redirect: abs(to), content: `<?php header('Location: ${abs(to).replace(/'/g, "%27")}${fragment}', true, 301); exit;\n` });
      }
    }
  }

  // ----- search page (works without the dropdown script too) -----
  files.push(page({
    path: `${B}pesquisa/`,
    noindex: true,
    title: "Pesquisar temas e exames | Exames Nacionais",
    description: "Pesquisa temas, disciplinas e exames nacionais.",
    crumbs: [["Exames Nacionais", "/"], ["Exercícios", B], ["Pesquisa", `${B}pesquisa/`]],
    body: `<header class="ex-hero ex-hero-sm"><span class="ex-hero-bg" aria-hidden="true"><span class="ex-deco ex-deco-sun"></span></span><div class="ex-wrap"><p class="ex-eyebrow">Exames nacionais · pesquisa</p><h1>Pesquisar</h1>${searchBox("Tema, disciplina ou exame…", "", true)}</div></header>
<div class="ex-wrap"><ol class="ex-search-page" data-search-page></ol></div>`,
  }));

  // ----- search index (read by src/site-export/search.js) -----
  // g: the grade of the subject's exam page; c: the grade of the topic's content (a 10.º ano topic can sit under an
  // 11.º ano exam). sj: subject, for "biologia", "fq"… y/f: exam year and phase. a: students' words (concepts.json).
  const entries: unknown[] = [];
  const shown = new Set<string>();
  for (const [k, s] of subjects) {
    const st = subjectStats(s.papers);
    shown.add(s.subject.name);
    entries.push({ k: "d", t: s.subject.name, s: `${kindWords(s.papers).label} do ${s.grade}.º ano · ${st.questions} exercícios`, u: subjectUrl(s.grade, s.subject), g: s.grade, sj: s.subject.name });
    for (const t of topicPages.get(k)!.values()) {
      if (!t.entries.length) continue;
      const aliases = concepts.topics[t.id]?.aliases || [];
      entries.push({ k: "t", t: t.title, s: `${s.subject.name} · ${t.grade}.º ano · ${t.theme}`, u: t.url, g: s.grade, c: t.grade, sj: s.subject.name,
        n: t.entries.length, w: `${t.theme} ${t.items.join(" ")}`.slice(0, 2000), ...(aliases.length ? { a: aliases.join(" · ") } : {}) });
    }
    for (const p of s.papers) {
      entries.push({ k: "e", t: `${s.subject.name} ${p.year}, ${phaseName(p.phase).toLowerCase()}`, s: `${KIND[p.kind].label} · ${p.former?.grade ?? s.grade}.º ano${paperCode(p) ? ` · Prova ${paperCode(p)}` : ""}`,
        u: examUrl(p, p.versions[0]), g: s.grade, sj: s.subject.name, y: String(p.year), f: p.phase === "ee" ? "3" : p.phase });
    }
  }
  // Subjects by their full name and by the abbreviations in concepts.json, only those this export has.
  const sub: Record<string, string[]> = {};
  for (const name of shown) sub[name] = [name];
  for (const [alias, names] of Object.entries(concepts.subjects)) {
    const here = names.filter((n) => shown.has(n));
    if (here.length) sub[alias] = here;
  }
  files.push({ name: "assets/pesquisa.json", content: JSON.stringify({ v: 2, syn: concepts.synonyms, sub, e: entries }) });

  // ----- media, static assets, sitemap -----
  const shipped = new Set<string>();
  for (const p of papers) for (const e of p.versions) for (const [rel, file] of e.assets) {
    const name = `media/${mediaName(file)}`;
    if (shipped.has(name)) continue; // the same image in another exam or version
    shipped.add(name);
    files.push({ name, file, webp: webpName(rel) !== rel });
  }
  const STATIC = path.join(process.cwd(), "src", "site-export");
  files.push({ name: "assets/icons.svg", content: iconSpriteSvg() });
  // v7 layout: styles (fonts in assets/v7/), the logo and the page behaviour (trainer, archive bars).
  const v7css = [fs.readFileSync(path.join(STATIC, "v7", "v7.css"), "utf-8"), fs.readFileSync(path.join(STATIC, "v7", "temas.css"), "utf-8")].join("\n");
  files.push({ name: "assets/v7.css", content: v7css });
  files.push({ name: "assets/v7.js", file: path.join(STATIC, "v7", "v7.js") });
  files.push({ name: "assets/v7/logo.svg", file: path.join(STATIC, "v7", "logo.svg") });
  for (const f of fs.readdirSync(path.join(STATIC, "v7", "fonts"))) files.push({ name: `assets/v7/${f}`, file: path.join(STATIC, "v7", "fonts", f) });
  files.push({ name: "assets/ex.css", file: path.join(STATIC, "ex.css") });
  // One script for the pages: the search engine, then the page behaviour that uses it.
  const js = [fs.readFileSync(path.join(STATIC, "search.js"), "utf-8"), fs.readFileSync(path.join(STATIC, "ex.js"), "utf-8")].join("\n");
  files.push({ name: "assets/ex.js", content: js });
  // ?v= from the content: browsers fetch the new CSS/JS as soon as the new head.php is on the server.
  const v = (s: string | Buffer) => crypto.createHash("sha1").update(s).digest("hex").slice(0, 10);
  const cssV = v(fs.readFileSync(path.join(STATIC, "ex.css"))), jsV = v(js);
  const v7cssV = v(v7css), v7jsV = v(fs.readFileSync(path.join(STATIC, "v7", "v7.js")));
  for (const f of ["head.php", "topo.php", "rodape.php"]) {
    files.push({ name: `_inc/${f}`, content: fs.readFileSync(path.join(STATIC, "inc", f), "utf-8")
      .replace(/\{\{BASE\}\}assets\/ex\.css"/g, `{{BASE}}assets/ex.css?v=${cssV}"`)
      .replace(/\{\{BASE\}\}assets\/ex\.js"/g, `{{BASE}}assets/ex.js?v=${jsV}"`)
      .replace(/\{\{BASE\}\}assets\/v7\.css"/g, `{{BASE}}assets/v7.css?v=${v7cssV}"`)
      .replace(/\{\{BASE\}\}assets\/v7\.js"/g, `{{BASE}}assets/v7.js?v=${v7jsV}"`)
      .replace(/\{\{BASE\}\}/g, B) });
  }
  for (const g of opt.guides?.values() || []) {
    if (!guidesShown.has(g.topic)) {
      throw new Error(`guia ${g.topic}: não entra em nenhuma página${g.example ? ` (a pergunta do exemplo ${g.example.exam}:${g.example.question} não está em nenhuma página deste tema)` : " (o tema não tem página)"}`);
    }
  }
  if (opt.bomAluno) {
    const appV = (f: string) => { const p = path.join(STATIC, "bomaluno", "public", f); return fs.existsSync(p) ? crypto.createHash("sha1").update(fs.readFileSync(p)).digest("hex").slice(0, 10) : "0"; };
    const app = (dir: string, title: string, h1: string, lead: string) => page({
      path: `${B}${dir}/`, title, description: lead, noindex: true, semPublicidade: true,
      crumbs: [["Exercícios", B], [h1, `${B}${dir}/`]],
      body: `<header class="ex-hero ex-hero-sm"><span class="ex-hero-bg" aria-hidden="true"></span><div class="ex-wrap">{{BACK}}<h1>${esc(h1)}</h1><p class="ex-muted">${esc(lead)}</p></div></header>
<div class="ex-wrap"><div id="ba-app" data-app="${dir}" data-base="${esc(B)}" data-api="${esc(B)}treino/api.php"><noscript><p class="ex-note">O treino precisa de JavaScript. Os exercícios continuam disponíveis nas páginas de cada disciplina.</p></noscript></div></div>
<link rel="stylesheet" href="${esc(B)}treino/app.css?v=${appV("treino/app.css")}">
<script src="${esc(B)}treino/app.js?v=${appV("treino/app.js")}" defer></script>`,
    });
    files.push(app("treino", "Treino de exames nacionais", "Treino", "Escolhe a disciplina e treina com perguntas de exames anteriores. Corriges no fim, depois de entregar."));
    files.push(app("conta", "A minha conta · Treino de exames nacionais", "A minha conta", "Guarda o teu progresso noutro dispositivo. Não é obrigatório para treinar."));
  }
  files.push({ name: "_inc/.htaccess", content: "Require all denied\n" });
  files.push({ name: "LEIA-ME.txt", content: readme(opt, files.length) });
  files.push({
    name: "sitemap.xml",
    content: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `<url><loc>${esc(u)}</loc></url>`).join("\n")}\n</urlset>\n`,
  });
  return files;

  // ----- pieces -----
  function filters(rows: { year: string; choice: boolean }[]): string {
    const years = [...new Set(rows.map((r) => +r.year).filter(Boolean))];
    const buckets = new Map<number, number[]>();
    for (const y of years) {
      const start = Math.floor((y - 1) / 5) * 5 + 1;
      if (!buckets.has(start)) buckets.set(start, []);
      buckets.get(start)!.push(y);
    }
    const periods = [...buckets.entries()].sort((a, b) => a[0] - b[0]).map(([start, ys]) => {
      const n = rows.filter((r) => +r.year >= start && +r.year <= start + 4).length;
      const lo = Math.min(...ys), hi = Math.max(...ys);
      return `<button type="button" class="ex-pill" data-period="${start}-${start + 4}">${lo === hi ? lo : `${lo}–${hi}`} <small>${n}</small></button>`;
    });
    const nChoice = rows.filter((r) => r.choice).length;
    const kinds = nChoice && nChoice < rows.length
      ? `<div class="ex-pills" data-group="kind"><button type="button" class="ex-pill" aria-pressed="true" data-kind="">Todos os tipos</button><button type="button" class="ex-pill" data-kind="choice">Correção automática <small>${nChoice}</small></button><button type="button" class="ex-pill" data-kind="open">Resposta escrita <small>${rows.length - nChoice}</small></button></div>`
      : "";
    return `<div class="ex-filters">
  ${periods.length > 1 ? `<div class="ex-pills" data-group="period"><button type="button" class="ex-pill" aria-pressed="true" data-period="">Todos os anos</button>${periods.join("")}</div>` : ""}
  ${kinds}
  <p class="ex-progress"><span data-done>0</span>/<span data-total>${rows.length}</span> feitos <span class="ex-bar"><span></span></span></p>
</div>`;
  }

  /** The prova's audio tracks: players that load nothing until pressed, playing the official archive's file. */
  function audioHtml(e: Exam, where: string): string {
    if (!e.audio.length) return "";
    const name = (label: string, i: number) => label.match(/faixa\s*\d+/i)?.[0].replace(/^f/, "F") || (e.audio.length > 1 ? `Faixa ${i + 1}` : "Áudio");
    return `<div class="ex-audio">${e.audio.map((a, i) => `<div class="ex-audio-track"><span>${icon("volume-2", "ex-i ex-i-sm")} ${esc(name(a.label, i))}</span><audio controls preload="none" src="${esc(a.url)}" aria-label="${esc(`${name(a.label, i)} — ${where}`)}"></audio></div>`).join("")}</div>`;
  }

  function questionHtml(q: Question, e: Exam, p: Paper, n: number, fromTopic: boolean, frozen: number): string {
    // Labels repeat across groups (Grupo I 1., Grupo II 1.), so anchors are numbers: frozen per page (identity.ts).
    const anchor = fromTopic ? `exercicio-${frozen}` : `pergunta-${frozen}`;
    // On exam pages the group is the heading above, so the item number alone ("2.1") is enough.
    const short = q.number || q.label.replace(/^.*item\s*/i, "") || String(n);
    const sourceLine = fromTopic
      ? `<a href="${esc(examUrl(p, e))}#pergunta-${anchorInExam(p, e, q)}">${KIND[p.kind].one} ${esc(p.year)}, ${esc(phaseName(p.phase).toLowerCase())}</a> — ${/item/i.test(q.label) ? "" : "item "}${esc(q.label)}`
      : `${esc(TYPE_LABEL[q.type] || "Pergunta")}${q.points ? ` · ${esc(q.points)} pontos` : ""}`;
    // Alt text says what the image is and where it comes from ("Documento 2 — pergunta 3.1 do Exame Nacional de…").
    const where = `${KIND[p.kind].of} de ${p.subject.name} ${p.year}${p.phase ? `, ${phaseName(p.phase).toLowerCase()}` : ""}`;
    const figAlt = (caption: string) => `${caption ? `${caption} — ` : "Imagem da "}pergunta ${q.number || q.label} ${where}`;
    const optAlt = (o: Option) => o.imageAlt || `Opção ${o.letter} da pergunta ${q.number || q.label} ${where}`;
    // Listening items: the speaker picture copied from the paper ("Áudio") becomes the prova's audio player, which
    // also goes on any item that asks about what was heard. Without the audio file the picture stays, with a note.
    const isAudioFig = (f: { caption?: string; text?: string }) => !f.text && /^[áa]udio\b/i.test((f.caption || "").trim());
    const listens = q.figures.some(isAudioFig) || LISTEN_RE.test(`${q.statement} ${q.group || ""}`);
    const player = listens && e.audio.length ? audioHtml(e, `${KIND[p.kind].one} de ${p.subject.name} ${p.year}`) : "";
    const noAudio = q.figures.some(isAudioFig) && !e.audio.length ? `<p class="ex-note">O áudio desta pergunta não está disponível no arquivo oficial.</p>` : "";
    const figs = q.figures.filter((f) => !(player && isAudioFig(f))).map((f) => f.text
      ? `<figure class="ex-excerpt">${f.caption ? `<figcaption>${esc(f.caption)}</figcaption>` : ""}${fmtExcerpt(f.text)}</figure>`
      : `<figure class="ex-fig"><img src="${esc(media(e, f.src!))}" alt="${esc(figAlt(f.caption || ""))}"${dims(e, f.src!)} loading="lazy">${f.caption ? `<figcaption>${esc(f.caption)}</figcaption>` : ""}</figure>`).join("");
    const optHtml = (o: Option, id: string) => `<li><button type="button" class="ex-opt" data-l="${esc(id)}"><span class="ex-l">${esc(o.letter)}</span><span class="ex-otext">${o.text ? fmt(o.text) : ""}${o.image ? `<img src="${esc(media(e, o.image))}" alt="${esc(optAlt(o))}"${dims(e, o.image)} loading="lazy">` : ""}</span></button></li>`;
    // A row of small buttons (one choice per row): sub-items, matching slots and true/false statements.
    const row = (label: string, stem: string, choices: { id: string; text: string }[]) =>
      `<div class="ex-part"><div class="ex-part-n"><b>${esc(label)}</b>${stem ? `<div class="ex-part-stem">${fmt(stem)}</div>` : ""}</div><ol class="ex-opts ex-opts-row" data-multi="0">${choices.map((c) => `<li><button type="button" class="ex-opt ex-opt-sm" data-l="${esc(c.id)}"><span class="ex-l">${esc(c.text)}</span></button></li>`).join("")}</ol></div>`;
    const choiceKey = choiceKeyOf(q);
    const how = interactionOf(q, choiceKey);
    let opts = "";
    let correct = "";
    let hint = "";
    if (how.kind === "choice") {
      correct = choiceKey;
      opts = q.parts
        ? `<div class="ex-parts">${q.parts.map((pt) => `<div class="ex-part"><div class="ex-part-n"><b>${esc(pt.n)}.</b>${pt.stem ? `<div class="ex-part-stem">${fmt(pt.stem)}</div>` : ""}</div><ol class="ex-opts" data-multi="0">${pt.options.map((o) => optHtml(o, `${pt.n}:${o.letter}`)).join("")}</ol></div>`).join("")}</div>`
        : `<ol class="ex-opts" data-multi="${q.multi ? 1 : 0}">${q.options.map((o) => optHtml(o, o.letter)).join("")}</ol>`;
      hint = q.parts ? "Escolhe uma opção em cada alínea." : q.multi ? `Escolhe ${correct ? correct.split(",").length : "as"} opções.` : "Escolhe uma opção.";
    } else if (how.kind === "pairs") {
      correct = Object.entries(how.key).map(([s, v]) => `${s}:${v}`).join(",");
      const colB = `<ol class="ex-colb">${how.values.map((o) => `<li><span class="ex-l">${esc(o.letter)}</span><span class="ex-otext">${o.text ? fmt(o.text) : ""}${o.image ? `<img src="${esc(media(e, o.image))}" alt="${esc(optAlt(o))}"${dims(e, o.image)} loading="lazy">` : ""}</span></li>`).join("")}</ol>`;
      opts = `${colB}<div class="ex-parts">${how.slots.map((s) => row(s.id, s.text, how.values.map((o) => ({ id: `${s.id}:${o.letter}`, text: o.letter })))).join("")}</div>`;
      hint = "Associa cada elemento à opção certa.";
    } else if (how.kind === "tf") {
      correct = Object.entries(how.key).map(([l, v]) => `${l}:${v}`).join(",");
      opts = `<div class="ex-parts">${q.options.filter((o) => o.letter).map((o) => row(o.letter, o.text, [{ id: `${o.letter}:V`, text: "V" }, { id: `${o.letter}:F`, text: "F" }])).join("")}</div>`;
      hint = "Marca cada afirmação como verdadeira (V) ou falsa (F).";
    } else if (how.kind === "order") {
      // options the statement already places (reviewed correction) start numbered and cannot be moved
      const fixed = how.fixed || [];
      opts = `<ol class="ex-opts" data-order="${esc(how.key.join(","))}"${fixed.length ? ` data-fixed="${esc(fixed.join(","))}"` : ""}>${q.options.filter((o) => o.letter).map((o) => {
        const fp = fixed.indexOf(o.letter.toUpperCase()) + 1;
        return `<li><button type="button" class="ex-opt${fp ? " is-fixed" : ""}" data-l="${esc(o.letter)}"${fp ? ` data-pos="${fp}" data-fixed="1" aria-pressed="true" aria-disabled="true" title="Já colocada no enunciado"` : ""}><span class="ex-l">${esc(o.letter)}</span><span class="ex-otext">${o.text ? fmt(o.text) : ""}</span><span class="ex-pos" aria-hidden="true">${fp || ""}</span></button></li>`;
      }).join("")}</ol><p class="ex-seq" aria-live="polite"></p>`;
      hint = fixed.length ? `Clica nas opções pela ordem certa. ${fixed.length === 1 ? `A opção ${fixed[0]} já está colocada` : `As opções ${fixed.join(", ")} já estão colocadas`}, como no enunciado. Clica outra vez para desfazer.` : "Clica nas opções pela ordem certa. Clica outra vez para desfazer.";
    } else {
      opts = `${q.options.length ? `<ol class="ex-colb">${q.options.map((o) => `<li><span class="ex-l">${esc(o.letter)}</span><span class="ex-otext">${o.text ? fmt(o.text) : ""}</span></li>`).join("")}</ol>` : ""}<label class="ex-write"><span>A tua resposta</span><textarea rows="${/essay/.test(q.type) ? 8 : /short|fill/.test(q.type) ? 2 : 4}" placeholder="Escreve aqui e depois compara com a solução. Fica guardado neste browser."></textarea></label>`;
      hint = "";
    }
    // The solution is the answer and nothing else: the key for choice items; for open items what the answer must say,
    // with the scoring rules folded away (fmtCriterion).
    const critHtml = q.criterion && !q.answer ? fmtCriterion(q.criterion) : "";
    const sol = q.answer && (q.isChoice || how.kind !== "open")
      ? `<p class="ex-key">Resposta: <b>${esc(q.answer)}</b></p>`
      : q.answer
        ? `<div class="ex-crit"><h4>Resposta</h4>${fmt(q.answer)}</div>`
        : critHtml && critHtml.replace(/<[^>]+>/g, "").trim()
          ? `<div class="ex-crit"><h4>Resposta</h4>${critHtml}</div>`
          : `<p class="ex-muted">A resposta desta pergunta não está disponível. Consulta o PDF oficial dos critérios.</p>`;
    const self = how.kind === "open" || !correct && how.kind !== "order"
      ? `<div class="ex-self"><span>Como correu?</span><button type="button" class="ex-btn-light" data-self="ok">${icon("check", "ex-i ex-i-sm")} Acertei</button><button type="button" class="ex-btn-light" data-self="no">Ainda não</button></div>`
      : "";
    const topics = q.topics.map((t) => topicUrl(p.grade, p.subject, t.id)).filter(Boolean)
      .map((t) => `<a class="ex-tag" href="${esc(t!.url)}">${esc(t!.title)}</a>`).join("");
    return `<li><details class="ex-q" id="${esc(anchor)}" data-year="${esc(p.year)}" data-kind="${autoChecked(q) ? "choice" : "open"}" data-qid="${esc(e.key)}:${esc(q.id)}">
  <summary><span class="ex-num">${fromTopic ? n : esc(short)}</span><span class="ex-sum"><span class="ex-sum-title">${fromTopic ? `Exercício ${n}` : `Pergunta ${esc(short)}`}<span class="ex-src">${sourceLine}</span></span><span class="ex-preview">${esc(plain(q.statement, 150))}</span></span>${icon("chevron-down", "ex-i ex-chev")}</summary>
  <div class="ex-qbody" data-answer="${esc(correct)}">
    ${player}${noAudio}
    ${figs}
    ${q.needsContext ? `<p class="ex-note">Esta pergunta refere-se a um texto ou figura do enunciado que não está aqui.${e.sourceUrl ? ` <a href="${esc(e.sourceUrl)}${q.page ? `#page=${q.page}` : ""}" target="_blank" rel="noopener nofollow">Abrir o enunciado${q.page ? ` na página ${q.page}` : ""}</a>.` : ""}</p>` : ""}
    <div class="ex-statement">${fmt(q.statement)}</div>
    ${hint ? `<p class="ex-hint">${esc(hint)}</p>` : ""}
    ${opts}
    <div class="ex-actions"><button type="button" class="ex-btn" data-act="sol">${icon("check", "ex-i ex-i-sm")} Ver solução</button>${how.kind === "order" ? `<button type="button" class="ex-btn-light" data-act="reset">Recomeçar</button>` : ""}<span class="ex-verdict" aria-live="polite"></span></div>
    <div class="ex-sol" hidden>${sol}${self}</div>
    ${topics ? `<p class="ex-tags">${topics}</p>` : ""}
  </div>
</details></li>`;
  }
}

/** The key of a choice question as data-answer: "A,D", or "2.1:B,2.2:C" for sub-items; "" when unusable. */
export function choiceKeyOf(q: Question): string {
  if (q.parts) return q.parts.every((pt) => pt.answer) ? q.parts.map((pt) => `${pt.n}:${pt.answer}`).join(",") : "";
  return q.isChoice ? answerLetters(q) : "";
}

/** Whether the site answers the question by clicking (options, matching, order, true/false), not in writing. */
export function autoChecked(q: Question): boolean {
  const key = choiceKeyOf(q);
  const kind = interactionOf(q, key).kind;
  return kind !== "open" && (kind !== "choice" || !!key);
}

/**
 * Option letters of a choice answer ("B", "(B)", "Opção C", "A e D") as "A,D".
 * Empty for anything else (roman numerals, V/F, "2.1 – B; 2.2 – C"): the page then only shows the answer.
 */
function answerLetters(q: Question): string {
  const valid = new Set(q.options.map((o) => o.letter).filter(Boolean));
  // "E" is a connective ("II E V") unless it is one of the options.
  const tokens = q.answer.split(/[\s,;/()[\]\-–—.:]+/).filter(Boolean)
    .filter((t) => valid.has(t.toUpperCase()) || !/^(e|ou|op[cç][aã]o|op[cç][oõ]es|alternativas?|respostas?|corretas?)$/i.test(t));
  if (!tokens.length || tokens.some((t) => !valid.has(t.toUpperCase()))) return "";
  const letters = [...new Set(tokens.map((t) => t.toUpperCase()))];
  if (!q.multi && letters.length !== 1) return "";
  return letters.join(",");
}

/** Exames nacionais (secundário), provas finais (9.º, and 4.º/6.º ano 2012–2015) and provas de aferição: each paper is
 * named by what it is (Paper.kind), and a subject or grade by the kinds of its papers. */
const KIND: Record<ExamKind, { one: string; of: string; short: string; label: string; many: string; fem: boolean }> = {
  exame: { one: "Exame Nacional", of: "do Exame Nacional", short: "Exame", label: "Exame nacional", many: "exames nacionais", fem: false },
  final: { one: "Prova Final", of: "da Prova Final", short: "Prova", label: "Prova final", many: "provas finais", fem: true },
  afericao: { one: "Prova de Aferição", of: "da Prova de Aferição", short: "Prova", label: "Prova de aferição", many: "provas de aferição", fem: true },
};
const KIND_ORDER: ExamKind[] = ["afericao", "final", "exame"];
const titleCase = (t: string) => t.replace(/(^|\s)(\p{Ll})(?=\p{L}{3})/gu, (_, sp, c) => sp + c.toUpperCase());
/** Words for a set of papers: "provas de aferição e provas finais", "exames"… */
function kindWords(papers: { kind: ExamKind }[]) {
  const kinds = KIND_ORDER.filter((k) => papers.some((p) => p.kind === k));
  if (!kinds.length) kinds.push("exame");
  const fem = kinds.every((k) => KIND[k].fem);
  const many = kinds.map((k) => KIND[k].many).join(" e ");
  return {
    many, Many: titleCase(many), ofMany: `${fem ? "das" : "dos"} ${many}`, fem,
    noun: fem ? "prova" : "exame", nouns: fem ? "provas" : "exames",
    label: kinds.map((k, i) => (i ? KIND[k].label.toLowerCase() : KIND[k].label)).join(" e "),
  };
}

function readme(opt: SiteOptions, n: number): string {
  return `Exercícios de exames nacionais: site estático com PHP
=====================================================

Copia o conteúdo desta pasta para ${opt.base} no servidor (${opt.origin}${opt.base}).

- Cada página tem o seu index.php no URL de sempre. No formato comprimido (o normal) o index.php tem uma linha e o
  HTML da página está comprimido em _app/p/<página>.html.gz; _app/page.php descomprime-o, confirma-o e
  escreve-o. No formato antigo (estático) o index.php tem o HTML inteiro. Em ambos o PHP só junta o <head>, o menu
  e o rodapé do site: _inc/head.php, _inc/topo.php e _inc/rodape.php (cabeçalho e rodapé do layout novo).
- _inc/ e _app/ estão fechados à web (.htaccess). Não apagues _app/ no formato comprimido.
- Para mudar o menu ou o rodapé de todas as páginas, edita os ficheiros em _inc/.
- sitemap.xml lista as páginas públicas: junta-o ao robots.txt (Sitemap: ${opt.origin}${opt.base}sitemap.xml)
  ou ao Google Search Console.
- assets/pesquisa.json alimenta a pesquisa de temas. media/ tem as imagens das perguntas.
- Ficheiros: ${n}.

Ao publicar uma versão nova
- Segue o INSTRUCOES-envio.txt que vem ao lado desta pasta no ZIP: diz o que enviar e, se houver ficheiros que
  deixaram de existir, como os apagar com o _aplicar.php (uma vez, com a chave). Sem isso continuam acessíveis.
- Depois confirma o envio na aplicação: o botão "Exportar site (alterações)" passa a trazer só o que mudou desde então.
- Se existir outra área de exercícios no site (por exemplo /exercicios-exames/), aponta os links do
  menu e da página inicial para ${opt.base} e redireciona (301) só as páginas que têm equivalente aqui.
  Não redireciones as do ensino básico, que esta área não cobre.
`;
}
