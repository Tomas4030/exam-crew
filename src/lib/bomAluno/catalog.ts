import crypto from "crypto";
import zlib from "zlib";
import type { Exam, Option, Paper, Question, TaxTheme } from "../siteExport/model";
import { phaseName } from "../siteExport/model";
import type { SiteFile } from "../siteExport/pages";
import { choiceKeyOf } from "../siteExport/pages";
import { interactionOf } from "../siteExport/interact";
import { esc, fmt, fmtCriterion, fmtExcerpt } from "../siteExport/text";
import { mediaName } from "../siteExport/images";
import { examPageKey, paperKey, type Identity } from "./identity";

/**
 * The training catalog (contract C3 in docs/bom-aluno/PROGRESSO.md): every published item with its stable id, the
 * paper, group, topics, format, how it is marked and why it is left out, written for the PHP side only, under
 * <base>_app/bomaluno/ (closed to the web). Keys, solutions and criteria live only here; the browser gets them from
 * the API after the attempt is handed in.
 */

export type Eval = "choice" | "tf" | "pairs" | "order" | "self" | "excluded";
export type Exclusion = "identidade_ambigua" | "contexto_em_falta" | "chave_em_falta" | "criterio_em_falta" | "figura_em_falta" | "audio_em_falta";

export interface ItemIndex {
  id: string; v: string; rev: string;
  paper: string; file: string; year: string; phase: string; kind: string; code: string;
  group: string; number: string; label: string;
  topics: string[]; grade: string;
  fmt: "escolha" | "escrita"; eval: Eval; excl: Exclusion[];
  points: number | null;
  anchor: string;
}

export interface ProgramEntry { year: string; status: "treino_validado" | "simulacao_validada"; eligibleTopics: string[] }

export interface CatalogOptions {
  base: string;
  /** only these subjects (`<grade>-<slug>`); all by default */
  subjects?: string[];
  /** approved yearly programs by exam code (program.ts approvedPrograms) */
  programs?: Record<string, ProgramEntry>;
  now?: string;
}

const DENY = "Require all denied\n<IfModule !mod_authz_core.c>\n  Deny from all\n</IfModule>\n";

export function buildCatalog(papers: Paper[], taxonomy: Map<string, TaxTheme[]>, idn: Identity, opt: CatalogOptions): { files: SiteFile[]; report: CatalogReport } {
  const B = opt.base;
  const root = "_app/bomaluno/";
  const files: SiteFile[] = [{ name: `${root}.htaccess`, content: DENY }];
  const report: CatalogReport = { subjects: 0, papers: 0, items: 0, byEval: {}, byExclusion: {}, byFormat: {} };
  const subjects = new Map<string, Paper[]>();
  for (const p of papers) {
    const id = `${p.grade}-${p.subject.slug}`;
    if (opt.subjects && !opt.subjects.includes(id)) continue;
    (subjects.get(id) || subjects.set(id, []).get(id)!).push(p);
  }
  const catalog = { v: 1, generatedAt: opt.now || new Date().toISOString(), catalogVersion: "", subjects: [] as unknown[], programs: opt.programs || {} };
  const versionHash: string[] = [];

  for (const [sid, list] of subjects) {
    const s = list[0].subject;
    const themes = (s.taxonomy && taxonomy.get(s.taxonomy)) || [];
    const subjectUrl = `${B}${list[0].grade}-ano/${s.slug}/`;
    const items: ItemIndex[] = [];
    for (const p of list) {
      const e = p.versions[0];
      const examPath = `${subjectUrl}${e.slug}/`;
      const file = `${sid}-${p.slug}`;
      const full: Record<string, unknown> = {};
      for (const q of e.questions) {
        const id = idn.itemOf(p, e, q);
        const v = e.version || "1";
        const n = idn.anchors.pages[examPageKey(p)]?.byItem[id];
        const anchor = n ? `${examPath}#pergunta-${n}` : examPath;
        const r = renderItem(q, e, B);
        const excl = [...r.excl];
        if (idn.ids.items[id]?.ambiguous) excl.unshift("identidade_ambigua");
        const ev: Eval = excl.length ? "excluded" : r.eval;
        const idx: ItemIndex = {
          id, v, rev: idn.ids.items[id].revs[v], paper: idn.ids.items[id].paper, file, year: p.year, phase: p.phase,
          kind: p.kind, code: p.code, group: q.group || "", number: q.number || "", label: q.label || "",
          topics: [...new Set(q.topics.map((t) => t.id))], grade: p.grade,
          fmt: r.eval === "self" ? "escrita" : "escolha", eval: ev, excl, points: Number(String(q.points).replace(",", ".")) || null, anchor,
        };
        items.push(idx);
        full[`${id}@${v}`] = { ...idx, html: r.html, ui: r.ui, key: r.key, solutionHtml: r.solutionHtml, criterionHtml: r.criterionHtml,
          source: { url: anchor, label: `${p.subject.name} ${p.year}, ${phaseName(p.phase).toLowerCase()} — ${q.label || q.number}` } };
        report.items++;
        report.byEval[ev] = (report.byEval[ev] || 0) + 1;
        report.byFormat[idx.fmt] = (report.byFormat[idx.fmt] || 0) + 1;
        for (const x of excl) report.byExclusion[x] = (report.byExclusion[x] || 0) + 1;
        versionHash.push(`${id}@${v}:${idx.rev}:${ev}`);
      }
      const paperDoc = { paper: { key: paperKey(p), label: `${p.subject.name} ${p.year}, ${phaseName(p.phase).toLowerCase()}`, url: examPath, year: p.year, phase: p.phase, code: p.code, kind: p.kind, version: e.version || "1" }, items: full };
      files.push({ name: `${root}provas/${file}.json.gz`, content: zlib.gzipSync(JSON.stringify(paperDoc), { level: 9 }) });
      report.papers++;
    }
    const topics = themes.flatMap((th) => th.topics.map((t) => ({ id: t.id, title: t.title, theme: th.title, grade: th.grade })));
    files.push({ name: `${root}disciplinas/${sid}.json`, content: JSON.stringify({ subject: { id: sid, grade: list[0].grade, slug: s.slug, name: s.name, code: s.code, url: subjectUrl }, topics, items }) });
    catalog.subjects.push({ id: sid, grade: list[0].grade, slug: s.slug, name: s.name, code: s.code, url: subjectUrl, indexFile: `disciplinas/${sid}.json`,
      counts: { items: items.length, usable: items.filter((x) => x.eval !== "excluded").length } });
    report.subjects++;
  }
  // The catalog's version changes with any item, rev or exclusion: attempts record it.
  catalog.catalogVersion = crypto.createHash("sha1").update(versionHash.sort().join("\n")).digest("hex").slice(0, 12);
  files.push({ name: `${root}catalogo.json`, content: JSON.stringify(catalog) });
  return { files, report };
}

export interface CatalogReport {
  subjects: number; papers: number; items: number;
  byEval: Record<string, number>; byExclusion: Record<string, number>; byFormat: Record<string, number>;
}

/** What the student sees before handing in (no key), the key, and what the review shows after. */
export function renderItem(q: Question, e: Exam, B: string) {
  const excl: Exclusion[] = [];
  const media = (rel: string) => {
    const file = e.assets.get(rel);
    if (!file) excl.push("figura_em_falta");
    return file ? `${B}media/${mediaName(file)}` : "";
  };
  const isAudioFig = (f: { caption?: string; text?: string }) => !f.text && /^[áa]udio\b/i.test((f.caption || "").trim());
  const audio = q.figures.some(isAudioFig);
  if (audio && !e.audio.length) excl.push("audio_em_falta");
  const player = audio && e.audio.length
    ? `<div class="ex-audio">${e.audio.map((a) => `<audio controls preload="none" src="${esc(a.url)}"></audio>`).join("")}</div>` : "";
  const figs = q.figures.filter((f) => !isAudioFig(f)).map((f) => f.text
    ? `<figure class="ex-excerpt">${f.caption ? `<figcaption>${esc(f.caption)}</figcaption>` : ""}${fmtExcerpt(f.text)}</figure>`
    : `<figure class="ex-fig"><img src="${esc(media(f.src!))}" alt="${esc(f.caption || "Figura da pergunta")}" loading="lazy">${f.caption ? `<figcaption>${esc(f.caption)}</figcaption>` : ""}</figure>`).join("");
  if (q.needsContext) excl.push("contexto_em_falta");
  const html = `${player}${figs}<div class="ex-statement">${fmt(q.statement)}</div>`;
  const opt = (o: Option) => ({ l: o.letter, html: `${o.text ? fmt(o.text) : ""}${o.image ? `<img src="${esc(media(o.image))}" alt="Opção ${esc(o.letter)}" loading="lazy">` : ""}` });

  const choiceKey = choiceKeyOf(q);
  const how = interactionOf(q, choiceKey);
  let ev: Exclude<Eval, "excluded">;
  let ui: unknown;
  let key: unknown = null;
  if (how.kind === "choice") {
    ev = "choice";
    if (!choiceKey) excl.push("chave_em_falta");
    if (q.parts) {
      ui = { options: [], multi: false, parts: q.parts.map((pt) => ({ n: pt.n, stem: pt.stem ? fmt(pt.stem) : "", options: pt.options.map(opt), multi: false })) };
      key = { parts: Object.fromEntries(q.parts.map((pt) => [pt.n, pt.answer.split(",").map((x) => x.trim().toUpperCase()).filter(Boolean)])) };
    } else {
      ui = { options: q.options.map(opt), multi: q.multi, parts: null };
      key = { answer: choiceKey ? choiceKey.split(",") : [] };
    }
  } else if (how.kind === "tf") {
    ev = "tf";
    ui = { statements: q.options.filter((o) => o.letter).map(opt) };
    key = { answer: how.key };
  } else if (how.kind === "pairs") {
    ev = "pairs";
    ui = { slots: how.slots.map((s) => ({ id: s.id, html: s.text ? fmt(s.text) : "" })), values: how.values.map(opt) };
    key = { answer: how.key };
  } else if (how.kind === "order") {
    ev = "order";
    ui = { items: q.options.filter((o) => o.letter).map(opt) };
    key = { answer: how.key };
  } else {
    ev = "self";
    ui = { lines: /essay/.test(q.type) ? 12 : /short|fill/.test(q.type) ? 2 : 5, paper: true, options: q.options.map(opt) };
    if (!q.answer && !q.criterion) excl.push("criterio_em_falta");
  }
  const critHtml = q.criterion ? fmtCriterion(q.criterion) : "";
  const solutionHtml = q.answer && (q.isChoice || how.kind !== "open")
    ? `<p class="ex-key">Resposta: <b>${esc(q.answer)}</b></p>`
    : q.answer ? `<div class="ex-crit">${fmt(q.answer)}</div>` : "";
  const criterionHtml = critHtml && critHtml.replace(/<[^>]+>/g, "").trim() ? critHtml : "";
  return { html, ui, key, solutionHtml, criterionHtml, eval: ev, excl: [...new Set(excl)] };
}
