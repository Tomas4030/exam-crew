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
import { fillSimulation, validateSimulation, type FillItem, type SimStructure } from "./simulation";
import type { NumRule, NumRuleEntry } from "./numeric";

/**
 * The training catalog (contract C3 in docs/bom-aluno/PROGRESSO.md): every published item with its stable id, the
 * paper, group, topics, format, how it is marked and why it is left out, written for the PHP side only, under
 * <base>_app/bomaluno/ (closed to the web). Keys, solutions and criteria live only here; the browser gets them from
 * the API after the attempt is handed in.
 */

export type Eval = "choice" | "tf" | "pairs" | "order" | "self" | "numeric" | "excluded";
export type Exclusion = "identidade_ambigua" | "contexto_em_falta" | "chave_em_falta" | "criterio_em_falta" | "figura_em_falta" | "audio_em_falta" | "qualidade";

export interface ItemIndex {
  id: string; v: string; rev: string;
  /** Versão da correção (C14): sha1(12) de {eval, key}. Muda quando muda a chave, a regra numérica ou a forma de corrigir;
   *  não muda com edições do enunciado. As tentativas guardam-na na entrega para identificar retificações. */
  kh: string;
  paper: string; file: string; year: string; phase: string; kind: string; code: string;
  group: string; number: string; label: string;
  topics: string[]; grade: string;
  fmt: "escolha" | "escrita"; eval: Eval; excl: Exclusion[];
  points: number | null;
  anchor: string;
}

/** Um ano de um programa no catálogo (C9). `simulationCheck` é calculado aqui, com os itens do catálogo. */
export interface ProgramYear {
  year: number;
  status: "treino_validado" | "simulacao_validada";
  approvedAt: string | null;
  fromSnapshot: boolean;
  rulesVersion: string;
  eligibleTopics: string[];
  excludedTopics: string[];
  simulation: SimStructure | null;
  simulationCheck: { ok: boolean; possible: number; problems: string[] } | null;
}
export type ProgramYearInput = Omit<ProgramYear, "simulationCheck">;
export type ProgramsInput = Record<string, { years: Record<string, ProgramYearInput> }>;
export type ProgramsCatalog = Record<string, { years: Record<string, ProgramYear> }>;

export interface CatalogOptions {
  base: string;
  /** only these subjects (`<grade>-<slug>`); all by default */
  subjects?: string[];
  /** approved yearly programs by exam code (program.ts approvedPrograms) */
  programs?: ProgramsInput;
  /** correção numérica aprovada (numeric.ts approvedNumRules), por `<id>@<v>` */
  numericRules?: Record<string, NumRuleEntry>;
  /** exclusões da política de qualidade (Fase K6), só quando a política está «ativo»; chave «id@v», com a revisão auditada */
  qualityExclusions?: Map<string, { d: string; rev: string }> | null;
  now?: string;
}

/** Versão da correção de um item (C14): muda só quando muda a forma de corrigir ou a chave (incluindo a regra numérica). */
export function keyHash(ev: string, key: unknown): string {
  return crypto.createHash("sha1").update(JSON.stringify({ eval: ev, key: key === undefined ? null : key })).digest("hex").slice(0, 12);
}

const DENY = "Require all denied\n<IfModule !mod_authz_core.c>\n  Deny from all\n</IfModule>\n";

export function buildCatalog(papers: Paper[], taxonomy: Map<string, TaxTheme[]>, idn: Identity, opt: CatalogOptions): { files: SiteFile[]; report: CatalogReport } {
  const B = opt.base;
  const root = "_app/bomaluno/";
  const files: SiteFile[] = [{ name: `${root}.htaccess`, content: DENY }];
  const report: CatalogReport = { subjects: 0, papers: 0, items: 0, byEval: {}, byExclusion: {}, byFormat: {}, warnings: [] };
  const subjects = new Map<string, Paper[]>();
  for (const p of papers) {
    const id = `${p.grade}-${p.subject.slug}`;
    if (opt.subjects && !opt.subjects.includes(id)) continue;
    (subjects.get(id) || subjects.set(id, []).get(id)!).push(p);
  }
  const catalog = { v: 1, generatedAt: opt.now || new Date().toISOString(), catalogVersion: "", subjects: [] as unknown[], programs: {} as ProgramsCatalog,
    /** disciplina que deixou de existir → a atual (joinCurrentSubjects) */ moved: {} as Record<string, string>,
    /** disciplina → todas aquelas para onde foram provas suas (uma pode dividir-se: Espanhol → iniciação e continuação) */ movedTo: {} as Record<string, string[]> };
  const current = new Set(papers.map((p) => `${p.grade}-${p.subject.slug}`));
  /** ficheiro de prova antigo → atual: as tentativas guardam o nome que a prova tinha */
  const movedPapers: Record<string, string> = {};
  const fillByCode = new Map<string, FillItem[]>();
  const versionHash: string[] = [];

  for (const [sid, list] of subjects) {
    const s = list[0].subject;
    const themes = (s.taxonomy && taxonomy.get(s.taxonomy)) || [];
    const subjectUrl = `${B}${list[0].grade}-ano/${s.slug}/`;
    const items: ItemIndex[] = [];
    const topicGrade = new Map<string, string>();
    for (const th of themes) for (const t of th.topics) if (th.grade) topicGrade.set(t.id, String(th.grade));
    for (const p of list) {
      const e = p.versions[0];
      const examPath = `${subjectUrl}${e.slug}/`;
      const file = `${sid}-${p.slug}`;
      if (p.former) {
        const old = `${p.former.grade}-${p.former.slug}`;
        movedPapers[`${old}-${p.former.examSlug}`] = file;
        if (!current.has(old)) catalog.moved[old] = sid;
        const to = (catalog.movedTo[old] ||= []);
        if (!to.includes(sid)) to.push(sid);
      }
      const full: Record<string, unknown> = {};
      for (const q of e.questions) {
        const id = idn.itemOf(p, e, q);
        const v = e.version || "1";
        const n = idn.anchors.pages[examPageKey(p)]?.byItem[id];
        const anchor = n ? `${examPath}#pergunta-${n}` : examPath;
        const nr = opt.numericRules?.[`${id}@${v}`];
        let num: NumRule | null = null;
        if (nr && nr.status === "aprovada") {
          if (nr.rev === idn.ids.items[id].revs[v]) num = nr.rule;
          else report.warnings.push(`regra numérica de ${id}@${v} ignorada: o item mudou (revisão ${nr.rev} → ${idn.ids.items[id].revs[v]}); volta a propor e a aprovar.`);
        }
        const qx = opt.qualityExclusions?.get(`${id}@${v}`);
        // decisão da política de qualidade (só com a política ativa e só para a revisão em que foi decidida)
        const r = withQualityDecision(renderItem(q, e, B, num), qx && qx.rev === idn.ids.items[id]?.revs[v] ? qx.d : null);
        const kh = keyHash(r.eval, r.key);
        const excl = [...r.excl];
        if (idn.ids.items[id]?.ambiguous) excl.unshift("identidade_ambigua");
        const ev: Eval = excl.length ? "excluded" : r.eval;
        const idx: ItemIndex = {
          id, v, rev: idn.ids.items[id].revs[v], kh, paper: idn.ids.items[id].paper, file, year: p.year, phase: p.phase,
          kind: p.kind, code: p.code, group: q.group || "", number: q.number || "", label: q.label || "",
          topics: [...new Set(q.topics.map((t) => t.id))], grade: p.grade,
          fmt: r.eval === "self" || r.eval === "numeric" ? "escrita" : "escolha", eval: ev, excl, points: Number(String(q.points).replace(",", ".")) || null, anchor,
        };
        items.push(idx);
        if (ev !== "excluded") (fillByCode.get(p.code) || fillByCode.set(p.code, []).get(p.code)!).push({ id, fmt: idx.fmt, eval: ev, topics: idx.topics, grade: idx.grade,
          grades: [...new Set(idx.topics.map((t) => topicGrade.get(t)).filter((g): g is string => !!g))] });
        full[`${id}@${v}`] = { ...idx, html: r.html, ui: r.ui, key: r.key, solutionHtml: r.solutionHtml, criterionHtml: r.criterionHtml,
          source: { url: anchor, label: `${p.subject.name} ${p.year}, ${phaseName(p.phase).toLowerCase()} — ${q.label || q.number}` } };
        report.items++;
        report.byEval[ev] = (report.byEval[ev] || 0) + 1;
        report.byFormat[idx.fmt] = (report.byFormat[idx.fmt] || 0) + 1;
        for (const x of excl) report.byExclusion[x] = (report.byExclusion[x] || 0) + 1;
        versionHash.push(`${id}@${v}:${idx.rev}:${ev}${num ? ":" + crypto.createHash("sha1").update(JSON.stringify(num)).digest("hex").slice(0, 8) : ""}`);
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
  // Programs (C9): every approved year, with the simulation checked against the items this catalog really has.
  for (const [code, entry] of Object.entries(opt.programs || {})) {
    const years: Record<string, ProgramYear> = {};
    for (const [y, py] of Object.entries(entry.years)) {
      years[y] = { ...py, simulationCheck: simulationCheck(py, fillByCode.get(code) || []) };
    }
    catalog.programs[code] = { years };
  }
  // The catalog's version changes with any item, rev or exclusion: attempts record it.
  for (const [a, b] of Object.entries(movedPapers)) versionHash.push(`movida:${a}:${b}`);
  catalog.catalogVersion = crypto.createHash("sha1").update(versionHash.sort().join("\n")).digest("hex").slice(0, 12);
  for (const old of Object.keys(movedPapers)) if (files.some((f) => f.name === `${root}provas/${old}.json.gz`)) throw new Error(`nome de prova antigo reutilizado: ${old}`);
  files.push({ name: `${root}movidas.json`, content: JSON.stringify(movedPapers) });
  files.push({ name: `${root}catalogo.json`, content: JSON.stringify(catalog) });
  return { files, report };
}

export interface CatalogReport {
  subjects: number; papers: number; items: number;
  byEval: Record<string, number>; byExclusion: Record<string, number>; byFormat: Record<string, number>;
  /** avisos de exportação (ex.: regra numérica ignorada porque o item mudou) */
  warnings: string[];
}

/** Matéria do programa: TODOS os temas do item elegíveis e nenhum excluído; item sem temas fica fora. */
export function inProgram(topics: string[], eligible: string[], excluded: string[]): boolean {
  if (!topics.length) return false;
  const ok = new Set(eligible);
  const no = new Set(excluded);
  return topics.every((t) => ok.has(t) && !no.has(t));
}

/** Preenche a estrutura da simulação com itens utilizáveis do âmbito do programa (famílias distintas). */
export function simulationCheck(py: ProgramYearInput, usable: FillItem[]): ProgramYear["simulationCheck"] {
  if (!py.simulation) return null;
  const v = validateSimulation(py.simulation, py.eligibleTopics);
  if (!v.ok) return { ok: false, possible: 0, problems: v.errors };
  const scope = usable.filter((it) => inProgram(it.topics, py.eligibleTopics, py.excludedTopics));
  return fillSimulation(py.simulation, scope);
}

/** What the student sees before handing in (no key), the key, and what the review shows after. */
/**
 * Aplica a decisão da política de qualidade a um item já renderizado (fase K.1).
 *   exclusao_temporaria       sai do treino («qualidade»)
 *   sem_correcao_automatica   deixa de ter correção automática: passa a autoavaliação com o critério oficial, sem
 *                             mostrar a resposta extraída (a que está em dúvida); sem critério utilizável, sai do treino
 *   outras                    nada muda
 * Uma pergunta que deixa de ser automática nunca é marcada «errada» (a correção de autoavaliação dá pendente/papel).
 */
export function withQualityDecision<T extends ReturnType<typeof renderItem>>(r: T, decision: string | null | undefined): T {
  if (decision === "exclusao_temporaria") return { ...r, excl: [...new Set([...r.excl, "qualidade" as Exclusion])] };
  if (decision !== "sem_correcao_automatica" || r.eval === "self") return r;
  if (!r.criterionHtml) return { ...r, excl: [...new Set([...r.excl, "qualidade" as Exclusion])] };
  const u = (r.ui || {}) as { options?: unknown[]; values?: unknown[]; items?: unknown[]; statements?: unknown[]; parts?: { options: unknown[] }[] | null };
  const options = u.parts?.length ? u.parts.flatMap((p) => p.options) : u.options || u.values || u.items || u.statements || [];
  return { ...r, eval: "self", key: null, solutionHtml: "", ui: { lines: 5, paper: true, options } };
}

export function renderItem(q: Question, e: Exam, B: string, num: NumRule | null = null) {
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
    ui = how.fixed?.length ? { items: q.options.filter((o) => o.letter).map(opt), fixed: how.fixed } : { items: q.options.filter((o) => o.letter).map(opt) };
    key = { answer: how.key };
  } else {
    ev = "self";
    ui = { lines: /essay/.test(q.type) ? 12 : /short|fill/.test(q.type) ? 2 : 5, paper: true, options: q.options.map(opt) };
    if (!q.answer && !q.criterion) excl.push("criterio_em_falta");
    if (num) {
      // Numeric rule (C12): approved and for this very revision. A demonstration stays self-marked; the rule is only shown in the review.
      if (num.demonstration) key = { numeric: num };
      else {
        ev = "numeric";
        const units = num.units ? [...new Set([...Object.keys(num.units.accepted), ...num.answers.map((a) => a.unit).filter((u): u is string => !!u)])] : null;
        ui = { ...(ui as object), numeric: true, units: units && units.length ? units : null };
        key = { numeric: num };
      }
    }
  }
  const critHtml = q.criterion ? fmtCriterion(q.criterion) : "";
  const solutionHtml = q.answer && (q.isChoice || how.kind !== "open")
    ? `<p class="ex-key">Resposta: <b>${esc(q.answer)}</b></p>`
    : q.answer ? `<div class="ex-crit">${fmt(q.answer)}</div>` : "";
  const criterionHtml = critHtml && critHtml.replace(/<[^>]+>/g, "").trim() ? critHtml : "";
  return { html, ui, key, solutionHtml, criterionHtml, eval: ev, excl: [...new Set(excl)] };
}
