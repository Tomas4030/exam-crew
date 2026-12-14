import { guideHtml, type Guide } from "./guides";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { Concepts, Curriculum, Exam, Option, Paper, phaseName, phaseOrder, Question, TaxTheme } from "./model";
import { AREAS, areaOf, ExamKind, paperCode, SiteSubject, slugify, subjectCode } from "./subjects";
import { esc, fmt } from "./text";
import { interactionOf } from "./interact";
import { reasonText, recommend, vectors } from "./related";
import { percent, StatPaper, topicStats, TopicStats } from "./stats";
import { mediaName } from "./images";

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
  const urls: string[] = [];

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
    canonical?: string; noindex?: boolean; /** no bottom padding: the page ends with a full-width band */ flush?: boolean }): SiteFile {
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
    const html = `<!doctype html>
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
<main class="ex${a.flush ? " ex-flush" : ""}" id="conteudo" data-base="${esc(B)}">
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

  /** One subject in the home and grade lists: exam code, name, span and how many exercises it has. */
  function subjectRow(grade: string, s: SiteSubject, ps: Paper[], max: number): string {
    const st = subjectStats(ps);
    const span = st.from ? (st.from === st.to ? `${st.from}` : `${st.from}–${st.to}`) : "";
    void max;
    const code = subjectCode(s, ps);
    return `<a class="ex-row ex-row-g${esc(grade)}" href="${esc(subjectUrl(grade, s))}" data-grade="${esc(grade)}" data-area="${esc(areaOf(s) || "")}">
  <span class="ex-row-code${code.length > 3 ? " ex-row-code-long" : ""}"><small>Prova</small><b>${esc(code || "—")}</b></span>
  <span class="ex-row-name"><strong>${esc(s.name)}</strong><small>${plural(st.exams, "prova", "provas")}${span ? ` · ${span}` : ""}</small></span>
  <span class="ex-row-count"><b>${nf(st.questions)}</b> ${st.questions === 1 ? "exercício" : "exercícios"}</span>
  <span class="ex-go" aria-hidden="true">${icon("arrow-right", "ex-i")}</span>
</a>`;
  }

  /** Room for an ad: the AdSense unit when the export has a slot id, otherwise an empty box of the same size. */
  const adSlot = () => opt.adSlot
    ? `<aside class="ex-ad" aria-label="Publicidade"><ins class="adsbygoogle" style="display:block" data-ad-client="${esc(opt.adClient || "")}" data-ad-slot="${esc(opt.adSlot)}" data-ad-format="auto" data-full-width-responsive="true"></ins><script>(adsbygoogle = window.adsbygoogle || []).push({});</script></aside>`
    : `<aside class="ex-ad ex-ad-empty" aria-hidden="true"></aside>`;

  /** "E depois do secundário?": the yellow band at the end of the home page. */
  const afterBand = () => `<section class="ex-band-yellow" aria-labelledby="ex-after-h"><div class="ex-wrap ex-band-yellow-grid">
  <h2 id="ex-after-h">E depois do secundário?</h2>
  <nav class="ex-bigpills" aria-label="Descobrir mais">
    <a href="/cursos-universidades.php">Cursos ensino superior <span aria-hidden="true">→</span></a>
    <a href="/acesso-ensino-superior/index.php">Acesso ensino superior <span aria-hidden="true">→</span></a>
    <a class="ex-bigpill-dark" href="https://www.ginasiosdavinci.com/" target="_blank" rel="noopener">Ginásios da Educação Da Vinci <span aria-hidden="true">→</span></a>
  </nav>
</div></section>`;

  // ----- home -----
  const all = [...subjects.values()];
  const totalQ = papers.reduce((n, p) => n + p.versions[0].questions.length, 0);
  const totalTopics = [...topicPages.values()].reduce((n, m) => n + [...m.values()].filter((t) => t.entries.length).length, 0);
  const maxSubjectQ = Math.max(1, ...all.map((s) => subjectStats(s.papers).questions));
  const byQuestions = (list: typeof all) => list.sort((a, b) => subjectStats(b.papers).questions - subjectStats(a.papers).questions);
  const latestYear = Math.max(0, ...papers.map((p) => +p.year || 0));
  const allYears = papers.map((p) => +p.year).filter(Boolean);
  const firstYear = allYears.length ? Math.min(...allYears) : 0;
  const nextExams = latestYear ? latestYear + 1 : 0;
  const roundedQ = totalQ >= 1000 ? `mais de ${nf(Math.floor(totalQ / 1000) * 1000)}` : nf(totalQ);
  const groupsHtml = grades.map((g) => {
    const list = byQuestions(all.filter((s) => s.grade === g));
    return `<div class="ex-group-block" data-group="${esc(g)}">
  <div class="ex-group-head"><h2><a href="${esc(gradeUrl(g))}">${g}.º ano</a></h2><p>${esc(gradeBlurb(g))}</p><span data-group-count>${plural(list.length, "disciplina", "disciplinas")}</span></div>
  ${list.map((s) => subjectRow(g, s.subject, s.papers, maxSubjectQ)).join("\n")}
</div>`;
  }).join("\n");
  const areaCount = (id: string) => all.filter((s) => areaOf(s.subject) === id).length;
  files.push(page({
    path: B,
    flush: true,
    title: "Exercícios de Exames Nacionais por Tema e Disciplina",
    description: `Pratica ${roundedQ} exercícios de exames nacionais com soluções e critérios de classificação. Escolhe a disciplina${nextExams ? ` e prepara-te para os exames de ${nextExams}` : ""}.`,
    crumbs: [["Exames Nacionais", "/"], ["Exercícios", B]],
    body: `<section class="ex-hero ex-hero-home">
  <span class="ex-hero-bg" aria-hidden="true"><span class="ex-deco ex-deco-sun"></span><span class="ex-deco ex-deco-ring"></span></span>
  <div class="ex-wrap ex-hero-home-grid">
    <div class="ex-hero-main">
      <p class="ex-eyebrow">Exames nacionais${firstYear ? ` · arquivo ${firstYear}–${latestYear}` : ""}</p>
      <h1>Todos os exames nacionais, pergunta a pergunta.</h1>
      <p class="ex-lead">As perguntas dos exames${firstYear ? ` desde ${firstYear}` : ""}, arrumadas por disciplina e pelos temas das Aprendizagens Essenciais. Resolve, vê se acertaste e confirma com os critérios oficiais de classificação.</p>
      ${searchBox("Pesquisa um tema: números complexos, genética, Renascimento…", "", true)}
    </div>
    <div class="ex-hero-aside">
      <span class="ex-seal">Com critérios oficiais</span>
      <div class="ex-hero-card">
        <b class="ex-big">${nf(totalQ)}</b><span class="ex-big-label">exercícios para treinar</span>
        <dl class="ex-hero-nums"><div><dt>${nf(papers.length)}</dt><dd>exames</dd></div><div><dt>${all.length}</dt><dd>disciplinas</dd></div>${totalTopics ? `<div><dt>${nf(totalTopics)}</dt><dd>temas</dd></div>` : ""}</dl>
      </div>
    </div>
  </div>
</section>
<section class="ex-band-dark" aria-labelledby="ex-how-h"><div class="ex-wrap">
  <div class="ex-band-head"><h2 id="ex-how-h">Como estudar com os exames</h2><p>Quatro passos, por esta ordem.</p></div>
  <ol class="ex-steps4">
    <li><span class="ex-step-n">01</span><h3>Escolhe um tema, não um exame</h3><p>Cada disciplina está organizada por temas. Vês quais saíram em mais exames nos últimos cinco anos e começas por esses.</p></li>
    <li><span class="ex-step-n">02</span><h3>Resolve antes de ver a solução</h3><p>Nas perguntas de escolha, associação, ordenação ou verdadeiro e falso vês logo se acertaste. Nas de resposta escrita, escreves e comparas.</p></li>
    <li><span class="ex-step-n">03</span><h3>Lê os critérios oficiais</h3><p>Mostram o que o classificador procura e quanto vale cada parte da resposta. É aí que se percebe porque se perdem pontos.</p></li>
    <li><span class="ex-step-n ex-step-last">04</span><h3>Faz um exame completo no fim</h3><p>Quando dominares os temas, resolve uma prova inteira, com tempo, para treinar a gestão do exame.</p></li>
  </ol>
</div></section>
<section class="ex-catalog"><div class="ex-wrap ex-catalog-grid">
  <aside class="ex-fside" data-home-filters aria-label="Filtrar disciplinas">
    <p class="ex-eyebrow ex-pink">Filtrar</p>
    <p class="ex-flabel" id="ex-f-ano">Ano do exame</p>
    <div class="ex-fchips" role="group" aria-labelledby="ex-f-ano">
      <button type="button" class="ex-fchip" data-fgrade="" aria-pressed="true">Todos</button>
      ${grades.map((g) => `<button type="button" class="ex-fchip" data-fgrade="${esc(g)}" aria-pressed="false">${g}.º ano</button>`).join("")}
    </div>
    <p class="ex-flabel" id="ex-f-area">Área</p>
    <div class="ex-fchips ex-fcol" role="group" aria-labelledby="ex-f-area">
      <button type="button" class="ex-fchip" data-farea="" aria-pressed="true"><span>Todas as áreas</span><span class="ex-fn" data-fcount="">${all.length}</span></button>
      ${AREAS.filter((a) => areaCount(a.id)).map((a) => `<button type="button" class="ex-fchip" data-farea="${a.id}" aria-pressed="false"><span>${esc(a.label)}</span><span class="ex-fn" data-fcount="${a.id}">${areaCount(a.id)}</span></button>`).join("")}
    </div>
  </aside>
  <div class="ex-catalog-main">
    ${adSlot()}
    ${groupsHtml}
    <p class="ex-empty" data-home-empty hidden>Não há disciplinas com esta combinação de filtros.</p>
  </div>
</div></section>
${afterBand()}`,
  }));

  // ----- grade pages -----
  for (const g of grades) {
    const list = byQuestions(all.filter((s) => s.grade === g));
    const gq = list.reduce((n, s) => n + subjectStats(s.papers).questions, 0);
    const gp = list.reduce((n, s) => n + s.papers.length, 0);
    const W = kindWords(list.flatMap((s) => s.papers));
    files.push(page({
      path: gradeUrl(g),
      title: fit(TITLE_MAX, `Exercícios de ${W.Many} do ${g}.º Ano por Disciplina`, `Exercícios de ${W.Many} do ${g}.º Ano`, `Exercícios do ${g}.º Ano por Disciplina`),
      description: fit(DESC_MAX,
        `Exercícios ${W.ofMany} do ${g}.º ano por disciplina e por tema: ${[...list].sort((a, b) => a.subject.name.localeCompare(b.subject.name, "pt")).map((s) => s.subject.name).join(", ")}. Com soluções e critérios oficiais.`,
        `Exercícios ${W.ofMany} do ${g}.º ano em ${list.length} disciplinas, como ${list.slice(0, 4).map((s) => s.subject.name).join(", ")}. Com soluções e critérios oficiais.`,
        `Exercícios ${W.ofMany} do ${g}.º ano em ${list.length} disciplinas, por tema e por ${W.noun}, com soluções e critérios oficiais.`),
      crumbs: [["Exames Nacionais", "/"], ["Exercícios", B], [`${g}.º ano`, gradeUrl(g)]],
      body: `<header class="ex-hero ex-hero-sm"><span class="ex-hero-bg" aria-hidden="true"><span class="ex-deco ex-deco-sun"></span></span><div class="ex-wrap">{{BACK}}
  <p class="ex-eyebrow">${esc(W.many.replace(/^./, (c) => c.toUpperCase()))} · ${g}.º ano</p>
  <h1>Exercícios de ${W.many} do ${g}.º ano</h1>
  <p class="ex-lead">${esc(gradeBlurb(g))} Escolhe a disciplina.</p>
  <ul class="ex-stats"><li><b>${nf(gq)}</b> exercícios</li><li><b>${nf(gp)}</b> ${W.nouns}</li><li><b>${list.length}</b> disciplinas</li></ul>
  ${searchBox(`Pesquisa um tema do ${g}.º ano…`, `${g}`, true)}
</div></header>
<div class="ex-wrap ex-body">
  ${adSlot()}
  <div class="ex-group-block">
    <div class="ex-group-head"><h2>Disciplinas</h2><p>Ordenadas pelo número de exercícios disponíveis.</p><span>${plural(list.length, "disciplina", "disciplinas")}</span></div>
    ${list.map((s) => subjectRow(g, s.subject, s.papers, maxSubjectQ)).join("\n")}
  </div>
</div>`,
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
          || [withSuffix(t.title, ` – ${subject.name}`), withSuffix(t.title, ` – ${subject.name} ${g}`), withSuffix(t.title, ` – ${t.theme}`)]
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
    const gradesWithQ = byGrade.filter((g) => themes.some((th) => th.grade === g && th.topics.some((t) => tps.find((x) => x.id === t.id)?.entries.length)));
    // A prova covers what is learnt in earlier years too (the 2.º ano aferição: 1.º and 2.º ano; the 12.º ano exam:
    // 10.º to 12.º): the topics are listed by the year they are learnt in, which a student may not expect.
    const yearsNote = gradesWithQ.length > 1
      ? `<p class="ex-note">${W.fem ? "A prova" : "O exame"} do ${grade}.º ano avalia o que se aprende ${gradesWithQ.length === 2 ? `no ${gradesWithQ[0]}.º e no ${gradesWithQ[1]}.º ano` : `do ${gradesWithQ[0]}.º ao ${gradesWithQ[gradesWithQ.length - 1]}.º ano`}. Os temas estão arrumados pelo ano em que se aprendem (Aprendizagens Essenciais).</p>`
      : "";
    const topicsHtml = withQ.length ? yearsNote + byGrade.map((g) => {
      // One grid per grade (as the reference layout); the theme is a small label on each card.
      const cards = themes.filter((t) => t.grade === g).flatMap((th) => th.topics.map((t) => tps.find((x) => x.id === t.id)!))
        .filter((t) => t && t.entries.length);
      if (!cards.length) return "";
      return `<section class="ex-grade-block"><h2>${gradesWithQ.length > 1 ? `Temas do ${g}.º ano` : `${g}.º ano`}</h2><div class="ex-grid ex-grid-topics">${cards.map((t) => `<a class="ex-topic" href="${esc(t.url)}" data-search="${esc(`${t.title} ${t.theme} ${t.items.join(" ")}`.toLowerCase())}">
  <small class="ex-topic-theme">${esc(t.theme)}</small><strong>${esc(t.title)}</strong><span>${plural(t.entries.length, "exercício", "exercícios")} · saiu em ${plural(stats.get(t.id)!.exams, W.noun, W.nouns)}</span>
</a>`).join("")}</div></section>`;
    }).join("") : "";

    // The topics that come up most in the last five years of exams: what to study first.
    const top = Math.max(0, ...s.papers.map((p) => +p.year || 0));
    const recentPapers = s.papers.filter((p) => +p.year >= top - 4).length;
    const ranked = withQ.filter((t) => stats.get(t.id)!.recent > 0)
      .sort((a, b) => stats.get(b.id)!.recent - stats.get(a.id)!.recent || stats.get(b.id)!.recentQ - stats.get(a.id)!.recentQ || a.title.localeCompare(b.title, "pt")).slice(0, 8);
    const rankHtml = ranked.length >= 3 && recentPapers >= 2 ? `<section class="ex-rank" aria-labelledby="ex-rank-h">
      <h3 id="ex-rank-h">${icon("trending-up", "ex-i")} Os temas que mais saem</h3>
      <p class="ex-muted">Em quant${W.fem ? "as das" : "os dos"} ${recentPapers} ${W.nouns} de ${top - 4} a ${top} cada tema apareceu, e com quantas perguntas no total.</p>
      <ol class="ex-rank-list">${ranked.map((t) => {
        const ts = stats.get(t.id)!;
        const pct = Math.round((100 * ts.recent) / recentPapers);
        return `<li><a href="${esc(t.url)}"><span class="ex-rank-name"><strong>${esc(t.title)}</strong><small>${t.grade}.º ano · ${esc(t.theme)}</small></span><span class="ex-rank-bar" aria-hidden="true"><span style="width:${pct}%"></span></span><span class="ex-rank-n">${ts.recent} de ${recentPapers}<small>${plural(ts.recentQ, "pergunta", "perguntas")}</small></span></a></li>`;
      }).join("")}</ol>
    </section>` : "";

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
    const examsHtml = `<ul class="ex-years">${years.map((y) => `<li class="ex-year"><span class="ex-year-n">${esc(y || "Sem ano")}</span><span class="ex-chips">${
      ofYear(y).map((p) => `<a class="ex-chip" href="${esc(examUrl(p, p.versions[0]))}" title="${esc(examTitle(p))}">${esc(examLabel(p))}</a>`).join("")
    }</span></li>`).join("")}</ul>`;
    // A subject without topics (old 12.º ano subjects): the exams are the content of the page, as cards by year in
    // the main column, not only the short list at the side.
    const examCards = years.map((y) => `<section class="ex-grade-block"><h2>${esc(y || "Sem ano")}</h2><div class="ex-grid ex-grid-topics">${ofYear(y).map((p) => `<a class="ex-topic" href="${esc(examUrl(p, p.versions[0]))}" title="${esc(examTitle(p))}">
  <small class="ex-topic-theme">${esc(paperCode(p) ? `Prova ${paperCode(p)}` : KIND[p.kind].one)}</small><strong>${esc(`${p.year} · ${phaseName(p.phase)}`)}</strong><span>${plural(p.versions[0].questions.length, "exercício", "exercícios")}</span>
</a>`).join("")}</div></section>`).join("");

    files.push(page({
      path: sUrl,
      title: fit(TITLE_MAX, `Exercícios de ${subject.name} ${grade}.º Ano – ${W.Many} com Solução`,
        `Exercícios de ${subject.name} ${grade}.º Ano – ${W.Many}`, `Exercícios de ${subject.name} ${grade}.º Ano`),
      description: fit(DESC_MAX, `Pratica ${nf(st.questions)} exercícios de ${W.many} de ${subject.name}${codeTxt ? ` (Prova ${codeTxt})` : ""}${st.from ? `, de ${st.from === st.to ? st.from : `${st.from} a ${st.to}`}` : ""}, ${withQ.length ? `organizados em ${withQ.length} temas, ` : ""}com soluções e critérios oficiais de classificação.`,
        `Pratica ${nf(st.questions)} exercícios de ${W.many} de ${subject.name}, com soluções e critérios oficiais de classificação.`),
      crumbs: crumbsS,
      body: `<header class="ex-hero ex-hero-subject" style="--c:${subject.color}"><span class="ex-hero-bg" aria-hidden="true"></span><div class="ex-wrap ex-hero-grid">
  <div>{{BACK}}
    ${codeTxt ? `<p class="ex-kicker">Prova ${esc(codeTxt)}</p>` : ""}
    <h1>Exercícios de ${esc(subject.name)} – ${grade}.º ano</h1>
    <p class="ex-lead">Exercícios ${W.ofMany} de ${esc(subject.name)} ${st.from ? `de ${st.from} a ${st.to}` : ""}${withQ.length ? ", organizados pelos temas das Aprendizagens Essenciais" : ""}, com a solução e os critérios oficiais.</p>
    <ul class="ex-stats"><li><b>${st.questions}</b> exercícios</li><li><b>${st.exams}</b> ${W.nouns}</li>${withQ.length ? `<li><b>${withQ.length}</b> temas</li>` : ""}</ul>
    <div class="ex-hero-actions">
      <a class="ex-btn" href="${withQ.length ? "#exames" : "#todos-exames"}">${icon("file-text", "ex-i ex-i-sm")} Ver ${W.nouns}</a>
      ${withQ.length ? `<a class="ex-btn-light" href="#temas">${icon("layers", "ex-i ex-i-sm")} Ver temas</a>` : ""}
    </div>
  </div>
  <span class="ex-hero-ico">${icon(subject.icon)}</span>
</div></header>
${withQ.length ? `<div class="ex-wrap ex-subject">
  <aside class="ex-side" id="exames" aria-labelledby="ex-exames-h">
    <h2 id="ex-exames-h">${icon("file-text", "ex-i")} ${W.fem ? "Provas" : "Exames"}</h2>
    <p class="ex-muted">${plural(st.exams, "prova", "provas")}. ${W.fem ? "Abre uma prova para a resolver" : "Abre um exame para o resolver"} pergunta a pergunta.</p>
    ${examsHtml}
  </aside>` : `<div class="ex-wrap ex-subject" style="grid-template-columns:minmax(0,1fr)">`}
  ${withQ.length ? `<section class="ex-main" id="temas" aria-labelledby="ex-temas-h">
    <div class="ex-main-head"><h2 id="ex-temas-h">${icon("layers", "ex-i")} Temas</h2>
    <label class="ex-filter-input">${icon("search", "ex-i ex-i-sm")}<span class="ex-sr">Filtrar temas</span><input type="search" placeholder="Filtrar temas de ${esc(subject.name)}…" data-filter-topics></label></div>
    ${rankHtml}
    ${topicsHtml}
  </section>` : `<section class="ex-main" id="todos-exames" aria-labelledby="ex-todos-h">
    <div class="ex-main-head"><h2 id="ex-todos-h">${icon("file-text", "ex-i")} ${W.fem ? "Todas as provas" : "Todos os exames"}</h2></div>
    <p class="ex-note">${W.fem ? "As provas" : "Os exames"} de ${esc(subject.name)} ainda não estão organizad${W.fem ? "as" : "os"} por tema: escolhe ${W.fem ? "uma prova" : "um exame"} para resolver as perguntas, com a solução e os critérios oficiais.</p>
    ${examCards}
  </section>`}
</div>`,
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
      let guide = opt.guides?.get(t.id);
      let guideExample: { href: string; label: string; criteriaUrl?: string } | undefined;
      const exIdx = guide?.example ? t.entries.findIndex((x) => x.e.key === guide!.example!.exam && x.q.id === guide!.example!.question) : -1;
      if (guide?.example && exIdx < 0) guide = undefined;
      if (guide) guidesShown.add(guide.topic);
      if (guide?.example) {
        const i = exIdx;
        const { q, e, p } = t.entries[i];
        guideExample = { href: `#exercicio-${i + 1}`, label: `${KIND[p.kind].one} de ${subject.name} ${p.year}, ${phaseName(p.phase).toLowerCase()} — ${/item/i.test(q.label) ? "" : "item "}${q.label}`, criteriaUrl: e.criteriaUrl || undefined };
      }
      files.push(page({
        path: t.url,
        title: topicTitles.get(t)!,
        description: fit(DESC_MAX,
          `Pratica ${plural(t.entries.length, "exercício", "exercícios")} de ${lower} de ${subject.name}, retirados ${W.ofMany}, com soluções e critérios oficiais de classificação.`,
          `Pratica ${plural(t.entries.length, "exercício", "exercícios")} de ${lower} de ${subject.name} (${t.grade}.º ano), ${W.ofMany}, com soluções e critérios oficiais.`,
          `${plural(t.entries.length, "exercício", "exercícios")} de ${W.many} de ${subject.name}, ${t.grade}.º ano: ${lower}.`),
        crumbs: [...crumbsS, [t.title, t.url]],
        body: `<header class="ex-hero ex-hero-subject ex-hero-sm" style="--c:${subject.color}"><span class="ex-hero-bg" aria-hidden="true"></span><div class="ex-wrap">{{BACK}}
  <p class="ex-kicker">${esc(subject.name)} · ${esc(t.theme)}</p>
  <h1>Exercícios de ${esc(t.title)} – ${sharedTopicNames.has(`${t.title}|${t.grade}`) ? `${esc(subject.name)}, ` : ""}${t.grade}.º ano${t.grade !== grade ? ` <small class="ex-h1-note">(prova do ${grade}.º ano)</small>` : ""}</h1>
  <ul class="ex-stats"><li><b>${t.entries.length}</b> ${t.entries.length === 1 ? "exercício" : "exercícios"}</li><li>Saiu em <b>${ts.exams}</b> de ${s.papers.length} ${W.nouns}</li>${ts.last ? `<li>Última vez: <b>${esc(ts.last)}</b></li>` : ""}</ul>
</div></header>
<div class="ex-wrap">
  ${t.grade !== grade ? `<p class="ex-note">Tema das Aprendizagens Essenciais do ${t.grade}.º ano, que ${W.fem ? "a prova" : "o exame"} de ${esc(subject.name)} do ${grade}.º ano também avalia.</p>` : ""}
  ${t.curriculum ? `<p class="ex-note">${esc(t.curriculum.note)}</p>` : ""}
  ${t.items.length ? `<details class="ex-box"><summary>${icon("lightbulb", "ex-i ex-i-sm")} O que este tema avalia (${esc(t.curriculum?.label || "Aprendizagens Essenciais")})</summary><ul>${t.items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>${t.curriculum?.sources.length ? `<p class="ex-src">Fonte: ${t.curriculum.sources.map((u, i) => `<a href="${esc(u)}" rel="nofollow noopener" target="_blank">documento ${i + 1} (DGE)</a>`).join(", ")}</p>` : ""}</details>` : ""}
  ${guide ? guideHtml(guide, guideExample) : ""}
  ${statsHtml(topicStats(t.id, statPapers))}
  ${filters(t.entries.map((x) => ({ year: x.p.year, choice: autoChecked(x.q) })))}
  <ol class="ex-qlist">${t.entries.map((x, i) => questionHtml(x.q, x.e, x.p, i + 1, true)).join("\n")}</ol>
  <section class="ex-section ex-related" aria-labelledby="ex-rel-h">
    <h2 id="ex-rel-h">Continua a estudar ${esc(subject.name)}</h2>
    ${related.length ? `<div class="ex-grid ex-grid-topics">${related.map(({ x, why }) => `<a class="ex-topic" href="${esc(x.url)}"><small class="ex-topic-theme">${esc(x.theme)}${x.grade !== t.grade ? ` · ${x.grade}.º ano` : ""}</small><strong>${esc(x.title)}</strong><span>${esc(why)} · ${plural(x.entries.length, "exercício", "exercícios")}</span></a>`).join("")}</div>` : ""}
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
        return `${g ? `<li class="ex-group"><h2>${esc(g)}</h2></li>` : ""}${qs.map((q) => questionHtml(q, e, p, e.questions.indexOf(q) + 1, false)).join("\n")}`;
      }).join("\n");
      // Topics this exam covers, most questions first, and the other exams of the subject next to it.
      const inExam = withQ.map((t) => ({ t, n: t.entries.filter((x) => x.p === p).length })).filter((x) => x.n).sort((a, b) => b.n - a.n);
      const idx = s.papers.indexOf(p);
      const near = s.papers.filter((x, i) => x !== p && Math.abs(i - idx) <= 3).slice(0, 6);
      files.push(page({
        path: url,
        title: fit(TITLE_MAX, `${K.one} de ${name} – Perguntas e Soluções`, `${K.one} de ${name} – Soluções`, `${K.one} de ${name}`, `${K.short} de ${name}`, name,
          // a long name loses its end when cut: the number that tells two exams apart goes first
          ...(twin && pcode ? [`Prova ${pcode} – ${name.replace(` (Prova ${pcode})`, "")}`] : [])),
        description: fit(DESC_MAX, `Resolve as ${e.questions.length} perguntas ${K.of} de ${name}${pcode && !twin ? ` (Prova ${pcode})` : ""}, com a resposta e os critérios oficiais de classificação.`,
          `Resolve as ${e.questions.length} perguntas ${K.of} de ${name}, com a resposta e os critérios oficiais.`),
        crumbs: [...crumbsS, [`${p.year} ${phaseName(p.phase).toLowerCase()}`, url]],
        body: `<header class="ex-hero ex-hero-subject ex-hero-sm" style="--c:${subject.color}"><span class="ex-hero-bg" aria-hidden="true"></span><div class="ex-wrap">{{BACK}}
  <p class="ex-kicker">${pcode ? `Prova ${esc(pcode)} · ` : ""}${grade}.º ano</p>
  <h1>${K.one} de ${esc(name)}</h1>
  <ul class="ex-stats"><li><b>${e.questions.length}</b> perguntas</li>${inExam.length ? `<li><b>${inExam.length}</b> temas</li>` : ""}</ul>
  <div class="ex-hero-actions">
    ${e.sourceUrl ? `<a class="ex-btn-light" href="${esc(e.sourceUrl)}" target="_blank" rel="noopener nofollow">${icon("file-text", "ex-i ex-i-sm")} Enunciado (PDF)</a>` : ""}
    ${e.criteriaUrl ? `<a class="ex-btn-light" href="${esc(e.criteriaUrl)}" target="_blank" rel="noopener nofollow">${icon("list-checks", "ex-i ex-i-sm")} Critérios (PDF)</a>` : ""}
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
  for (const [, s] of subjects) {
    for (const p of s.papers) {
      const former = p.versions[0].formerSlug;
      if (!former || former === s.subject.slug) continue;
      const oldSubject = `${B}${s.grade}-ano/${former}/`;
      for (const [from, to] of [[oldSubject, subjectUrl(s.grade, s.subject)], [`${oldSubject}${p.slug}/`, examUrl(p, p.versions[0])]] as const) {
        const name = `${from.slice(B.length)}index.php`;
        if (files.some((f) => f.name === name)) continue;
        files.push({ name, redirect: abs(to), content: `<?php header('Location: ${abs(to).replace(/'/g, "%27")}', true, 301); exit;\n` });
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
      entries.push({ k: "e", t: `${s.subject.name} ${p.year}, ${phaseName(p.phase).toLowerCase()}`, s: `${KIND[p.kind].label} · ${s.grade}.º ano${paperCode(p) ? ` · Prova ${paperCode(p)}` : ""}`,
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
  files.push({ name: "assets/ex.css", file: path.join(STATIC, "ex.css") });
  // One script for the pages: the search engine, then the page behaviour that uses it.
  const js = [fs.readFileSync(path.join(STATIC, "search.js"), "utf-8"), fs.readFileSync(path.join(STATIC, "ex.js"), "utf-8")].join("\n");
  files.push({ name: "assets/ex.js", content: js });
  // ?v= from the content: browsers fetch the new CSS/JS as soon as the new head.php is on the server.
  const v = (s: string | Buffer) => crypto.createHash("sha1").update(s).digest("hex").slice(0, 10);
  const cssV = v(fs.readFileSync(path.join(STATIC, "ex.css"))), jsV = v(js);
  for (const f of ["head.php", "topo.php", "rodape.php"]) {
    files.push({ name: `_inc/${f}`, content: fs.readFileSync(path.join(STATIC, "inc", f), "utf-8")
      .replace(/\{\{BASE\}\}assets\/ex\.css"/g, `{{BASE}}assets/ex.css?v=${cssV}"`)
      .replace(/\{\{BASE\}\}assets\/ex\.js"/g, `{{BASE}}assets/ex.js?v=${jsV}"`)
      .replace(/\{\{BASE\}\}/g, B) });
  }
  for (const g of opt.guides?.values() || []) {
    if (!guidesShown.has(g.topic)) {
      throw new Error(`guia ${g.topic}: não entra em nenhuma página${g.example ? ` (a pergunta do exemplo ${g.example.exam}:${g.example.question} não está em nenhuma página deste tema)` : " (o tema não tem página)"}`);
    }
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

  function questionHtml(q: Question, e: Exam, p: Paper, n: number, fromTopic: boolean): string {
    // Labels repeat across groups (Grupo I 1., Grupo II 1.), so exam anchors use the position in the exam.
    const anchor = fromTopic ? `exercicio-${n}` : `pergunta-${n}`;
    // On exam pages the group is the heading above, so the item number alone ("2.1") is enough.
    const short = q.number || q.label.replace(/^.*item\s*/i, "") || String(n);
    const sourceLine = fromTopic
      ? `<a href="${esc(examUrl(p, e))}#pergunta-${e.questions.indexOf(q) + 1}">${KIND[p.kind].one} ${esc(p.year)}, ${esc(phaseName(p.phase).toLowerCase())}</a> — ${/item/i.test(q.label) ? "" : "item "}${esc(q.label)}`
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
      ? `<figure class="ex-excerpt">${f.caption ? `<figcaption>${esc(f.caption)}</figcaption>` : ""}${fmt(f.text)}</figure>`
      : `<figure class="ex-fig"><img src="${esc(media(e, f.src!))}" alt="${esc(figAlt(f.caption || ""))}" loading="lazy">${f.caption ? `<figcaption>${esc(f.caption)}</figcaption>` : ""}</figure>`).join("");
    const optHtml = (o: Option, id: string) => `<li><button type="button" class="ex-opt" data-l="${esc(id)}"><span class="ex-l">${esc(o.letter)}</span><span class="ex-otext">${o.text ? fmt(o.text) : ""}${o.image ? `<img src="${esc(media(e, o.image))}" alt="${esc(optAlt(o))}" loading="lazy">` : ""}</span></button></li>`;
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
      const colB = `<ol class="ex-colb">${how.values.map((o) => `<li><span class="ex-l">${esc(o.letter)}</span><span class="ex-otext">${o.text ? fmt(o.text) : ""}${o.image ? `<img src="${esc(media(e, o.image))}" alt="${esc(optAlt(o))}" loading="lazy">` : ""}</span></li>`).join("")}</ol>`;
      opts = `${colB}<div class="ex-parts">${how.slots.map((s) => row(s.id, s.text, how.values.map((o) => ({ id: `${s.id}:${o.letter}`, text: o.letter })))).join("")}</div>`;
      hint = "Associa cada elemento à opção certa.";
    } else if (how.kind === "tf") {
      correct = Object.entries(how.key).map(([l, v]) => `${l}:${v}`).join(",");
      opts = `<div class="ex-parts">${q.options.filter((o) => o.letter).map((o) => row(o.letter, o.text, [{ id: `${o.letter}:V`, text: "V" }, { id: `${o.letter}:F`, text: "F" }])).join("")}</div>`;
      hint = "Marca cada afirmação como verdadeira (V) ou falsa (F).";
    } else if (how.kind === "order") {
      opts = `<ol class="ex-opts" data-order="${esc(how.key.join(","))}">${q.options.filter((o) => o.letter).map((o) => `<li><button type="button" class="ex-opt" data-l="${esc(o.letter)}"><span class="ex-l">${esc(o.letter)}</span><span class="ex-otext">${o.text ? fmt(o.text) : ""}</span><span class="ex-pos" aria-hidden="true"></span></button></li>`).join("")}</ol><p class="ex-seq" aria-live="polite"></p>`;
      hint = "Clica nas opções pela ordem certa. Clica outra vez para desfazer.";
    } else {
      opts = `${q.options.length ? `<ol class="ex-colb">${q.options.map((o) => `<li><span class="ex-l">${esc(o.letter)}</span><span class="ex-otext">${o.text ? fmt(o.text) : ""}</span></li>`).join("")}</ol>` : ""}<label class="ex-write"><span>A tua resposta</span><textarea rows="${/essay/.test(q.type) ? 8 : /short|fill/.test(q.type) ? 2 : 4}" placeholder="Escreve aqui e depois compara com a solução. Fica guardado neste browser."></textarea></label>`;
      hint = "";
    }
    const sol = q.answer || q.criterion
      ? `${q.answer ? `<p class="ex-key">Resposta: ${q.isChoice || how.kind !== "open" ? `<b>${esc(q.answer)}</b></p>` : `</p>${fmt(q.answer)}`}` : ""}${q.criterion ? `<div class="ex-crit"><h4>Critérios de classificação${q.criterionPoints ? ` (${esc(q.criterionPoints)} pontos)` : ""}</h4>${fmt(q.criterion.replace(/;\s+/g, ";\n"))}</div>` : ""}`
      : `<p class="ex-muted">Os critérios desta pergunta não estão disponíveis. Consulta o PDF oficial dos critérios.</p>`;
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
function choiceKeyOf(q: Question): string {
  if (q.parts) return q.parts.every((pt) => pt.answer) ? q.parts.map((pt) => `${pt.n}:${pt.answer}`).join(",") : "";
  return q.isChoice ? answerLetters(q) : "";
}

/** Whether the site answers the question by clicking (options, matching, order, true/false), not in writing. */
function autoChecked(q: Question): boolean {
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

function gradeBlurb(g: string): string {
  if (g === "2") return "Provas de aferição do 2.º ano, sobre o 1.º e o 2.º ano.";
  if (g === "4") return "Provas de aferição (até 2012) e provas finais (2013 a 2015) do 4.º ano, sobre o 1.º ciclo.";
  if (g === "5") return "Provas de aferição do 5.º ano.";
  if (g === "6") return "Provas de aferição (até 2011) e provas finais (2012 a 2015) do 6.º ano, sobre o 2.º ciclo.";
  if (g === "8") return "Provas de aferição do 8.º ano.";
  if (g === "9") return "Provas finais do 9.º ano, que cobrem a matéria do 3.º ciclo.";
  if (g === "11") return "Realizados no fim do 11.º ano, cobrem a matéria do 10.º e do 11.º ano.";
  if (g === "12") return "Realizados no fim do 12.º ano, cobrem a matéria do ensino secundário.";
  return `Exames do ${g}.º ano.`;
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
