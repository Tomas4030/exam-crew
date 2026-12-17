// Stable item ids and frozen anchors (identity.ts), alone and through the real page generator (pages.ts).
// node --import ./scripts/bom-aluno/register.mjs --test src/lib/bomAluno/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Identity, loadIdentity, saveIdentity, seedAnchors, paperKey } from "./identity.ts";
import { buildSite } from "../siteExport/pages.ts";
import { auditSite } from "../siteExport/manifest.ts";
import { subjectByExamCode } from "../siteExport/subjects.ts";

const B = "/exercicios/";
const O = "https://www.examesnacionais.com.pt";
const HA = subjectByExamCode("623");
const TOPIC = HA.taxonomy;

const q = (id, number, group, extra = {}) => ({
  id, number, label: `${group} ${number}`, group, type: "open_answer", points: "10", weight: 1,
  statement: `Enunciado de ${id}`, options: [], isChoice: false, multi: false, figures: [],
  topics: [{ id: "t1", grade: "10", theme: "Tema", topic: "O espaço português" }],
  answer: `Resposta de ${id}`, criterion: "", criterionPoints: "", page: 1, needsContext: false, ...extra,
});
const ha2026 = () => [
  q("grupo_i_q1", "1", "Grupo I"), q("grupo_i_q2", "2", "Grupo I"),
  q("grupo_ii_q1", "1", "Grupo II"), q("grupo_ii_q2", "2", "Grupo II"), q("grupo_ii_q3", "3", "Grupo II"),
  q("grupo_iii_q1", "1", "Grupo III"), q("grupo_iii_q2", "2", "Grupo III"),
  q("grupo_iv_q1", "1", "Grupo IV"),
];
function paper(year, phase, questions, key = `k${year}${phase}`) {
  const e = { key, subject: HA, grade: "12", kind: "exame", year, phase, version: "1", code: "623", questions,
    sourceUrl: "", criteriaUrl: "", audio: [], pointsTotal: 200, assets: new Map(), createdAt: "2026-01-01" };
  const p = { id: `12|${HA.slug}|${year}|${phase}|623`, subject: HA, grade: "12", kind: "exame", year, phase, code: "623",
    slug: `${year}-${phase}-fase`, versions: [e] };
  e.slug = p.slug;
  return p;
}
const taxonomy = () => new Map([[TOPIC, [{ id: "th1", title: "Tema", grade: "10", topics: [{ id: "t1", title: "O espaço português", items: [] }] }]]]);
const build = (papers, identity) => buildSite(papers, taxonomy(), { base: B, origin: O, identity });
const examPage = (files, p) => String(files.find((f) => f.name === `12-ano/${HA.slug}/${p.slug}/index.php`).content);
const topicPage = (files) => String(files.find((f) => f.name.includes("/tema/") && f.name.endsWith("index.php")).content);
/** anchor id → data-qid, in page order */
const anchors = (html) => [...html.matchAll(/<details class="ex-q" id="([^"]+)"[^>]*data-qid="([^"]+)"/g)].map((m) => [m[1], m[2]]);
const opens = (html, frag) => anchors(html).find(([a]) => a === frag)?.[1];

test("ids: one per item, the same in every build and for every version, never given to another key", () => {
  const p = paper("2026", "1", ha2026());
  const a = new Identity(), b = new Identity();
  const ids = p.versions[0].questions.map((x) => a.itemOf(p, p.versions[0], x));
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(p.versions[0].questions.map((x) => b.itemOf(p, p.versions[0], x)), ids);
  for (const id of ids) assert.match(id, /^ba[a-z2-7]{8}$/);
  const v2 = { ...p.versions[0], version: "2", key: "outra" };
  assert.equal(a.itemOf(p, v2, v2.questions[5]), ids[5]);
  assert.equal(paperKey(p), "exame|12|623|2026|1");
});

test("a first build numbers the anchors in page order, as before", () => {
  const p = paper("2026", "1", ha2026());
  const html = examPage(build([p]), p);
  assert.deepEqual(anchors(html).map(([a]) => a), ha2026().map((_, i) => `pergunta-${i + 1}`));
  assert.equal(opens(html, "pergunta-6"), "k20261:grupo_iii_q1");
});

test("V7: inserting, removing and reordering items keeps every old fragment on its item; new items get new numbers", () => {
  const first = new Identity();
  const p = paper("2026", "1", ha2026());
  build([p], first);
  first.finish();
  const before = structuredClone(first.anchors);

  // insert a question before group III, remove grupo_ii_q2 and swap two items of group I
  const qs = ha2026().filter((x) => x.id !== "grupo_ii_q2");
  qs.splice(qs.findIndex((x) => x.id === "grupo_iii_q1"), 0, q("grupo_ii_q4", "4", "Grupo II"));
  [qs[0], qs[1]] = [qs[1], qs[0]];
  const p2 = paper("2026", "1", qs);
  const second = new Identity(first.ids, first.anchors);
  const files = build([p2], second);
  const html = examPage(files, p2);
  assert.equal(opens(html, "pergunta-6"), "k20261:grupo_iii_q1");
  assert.equal(opens(html, "pergunta-1"), "k20261:grupo_i_q1");
  assert.equal(opens(html, "pergunta-2"), "k20261:grupo_i_q2");
  assert.equal(opens(html, "pergunta-10"), undefined, "no number past the last before the new one");
  assert.equal(opens(html, "pergunta-9"), "k20261:grupo_ii_q4", "the new item takes the next number never used");
  assert.equal(opens(html, "pergunta-4"), undefined, "the removed item's number is not given to another");
  // the topic page's links to the exam point at the frozen anchor of the same item
  const t = topicPage(files);
  for (const m of t.matchAll(/data-qid="([^"]+)"[\s\S]*?#pergunta-(\d+)"/g)) assert.equal(opens(html, `pergunta-${m[2]}`), m[1]);
  // nothing that existed before changed number
  for (const [page, pg] of Object.entries(before.pages)) for (const [item, n] of Object.entries(pg.byItem)) {
    if (second.anchors.pages[page].byItem[item] !== undefined) assert.equal(second.anchors.pages[page].byItem[item], n);
  }
  const s = second.finish();
  assert.deepEqual(s, { added: 1, retired: 1, ambiguous: 0, changed: 0, swaps: 0, lost: 2, unmigrated: 0 });
});

test("V7: a new exam in a topic gets new exercise numbers instead of moving the old ones", () => {
  const old = paper("2025", "1", ha2026().slice(0, 3));
  const first = new Identity();
  const t1 = topicPage(build([old], first));
  const before = anchors(t1);
  const next = new Identity(first.ids, first.anchors);
  const t2 = topicPage(build([paper("2026", "1", ha2026().slice(0, 2)), old], next));
  for (const [a, dq] of before) assert.equal(opens(t2, a), dq, a);
  assert.deepEqual(anchors(t2).slice(0, 2).map(([a]) => a), ["exercicio-4", "exercicio-5"]);
  // the shown number stays the position on the page
  assert.match(t2, /id="exercicio-4"[\s\S]*?<span class="ex-num">1<\/span>/);
});

test("the audit rejects a fragment that opens another item or nothing", () => {
  const p = paper("2026", "1", ha2026());
  const files = build([p]);
  assert.deepEqual(auditSite(files, [p], B, O).errors.filter((e) => /fragmento/.test(e)), []);
  const topic = files.find((f) => f.name.includes("/tema/") && f.name.endsWith("index.php"));
  const swapped = files.map((f) => f === topic ? { ...f, content: String(f.content).replace("#pergunta-6\"", "#pergunta-7\"") } : f);
  assert.ok(auditSite(swapped, [p], B, O).errors.some((e) => /fragmento .*outro item/.test(e)));
  const gone = files.map((f) => f === topic ? { ...f, content: String(f.content).replace("#pergunta-6\"", "#pergunta-60\"") } : f);
  assert.ok(auditSite(gone, [p], B, O).errors.some((e) => /fragmento sem destino/.test(e)));
});

test("two questions with one id in a version: two items, marked ambiguous", () => {
  const qs = ha2026();
  qs.push(q("grupo_iv_q1", "1", "Grupo IV"));
  const p = paper("2026", "1", qs);
  const idn = new Identity();
  const ids = qs.map((x) => idn.itemOf(p, p.versions[0], x));
  assert.notEqual(ids[7], ids[8]);
  assert.equal(idn.finish().ambiguous, 2);
});

test("books: saved atomically with the previous copy kept, and read back the same", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ba-id-"));
  const p = paper("2026", "1", ha2026());
  const a = loadIdentity(dir);
  build([p], a);
  a.finish();
  saveIdentity(a, dir);
  saveIdentity(a, dir);
  const hist = fs.readdirSync(path.join(dir, "historico"));
  assert.equal(hist.length, 1);
  assert.ok(fs.existsSync(path.join(dir, "historico", hist[0], "ancoras.json")));
  const b = loadIdentity(dir);
  assert.deepEqual(b.anchors, a.anchors);
  fs.writeFileSync(path.join(dir, "ancoras.json"), JSON.stringify({ v: 2 }));
  assert.throws(() => loadIdentity(dir), /inválido/);
  // one book without the other, or both gone from a folder with history: stop instead of renumbering
  fs.rmSync(path.join(dir, "ancoras.json"));
  assert.throws(() => loadIdentity(dir), /incompletos/);
  fs.rmSync(path.join(dir, "identidade.json"));
  assert.throws(() => loadIdentity(dir), /desapareceram/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("review: a question that takes another's content under the same id is reported as a swap", () => {
  const p = paper("2026", "1", ha2026());
  const a = new Identity();
  build([p], a);
  const qs = ha2026();
  // a reprocessing that gives the first two ids the other way round
  [qs[0].statement, qs[1].statement] = [qs[1].statement, qs[0].statement];
  [qs[0].answer, qs[1].answer] = [qs[1].answer, qs[0].answer];
  const b = new Identity(a.ids, a.anchors);
  build([paper("2026", "1", qs)], b);
  assert.equal(b.swaps.length, 2);
  assert.match(b.swaps[0], /grupo_i_q1/);
  // an edit (content new to the paper) is only a change, not a swap
  const qs2 = ha2026();
  qs2[3].statement += " (corrigido)";
  const c = new Identity(a.ids, a.anchors);
  build([paper("2026", "1", qs2)], c);
  assert.equal(c.swaps.length, 0);
  assert.equal(c.changed.length, 1);
});

test("review: a renamed subject (301 that keeps the fragment) keeps every number", () => {
  const p = paper("2026", "1", ha2026().slice(1));
  const a = new Identity();
  const before = anchors(examPage(build([p], a), p));
  const renamed = { ...HA, slug: HA.slug + "-novo", formerSlug: HA.slug };
  const p2 = { ...p, subject: renamed, versions: p.versions.map((e) => ({ ...e, subject: renamed })) };
  const b = new Identity(a.ids, a.anchors);
  const files = build([p2], b);
  const html = String(files.find((f) => f.name === `12-ano/${renamed.slug}/${p.slug}/index.php`).content);
  assert.deepEqual(anchors(html).map(([x, qid]) => [x, qid.split(":")[1]]), before.map(([x, qid]) => [x, qid.split(":")[1]]));
});

test("review: building twice with the same books gives the same numbers", () => {
  const p = paper("2026", "1", ha2026());
  const idn = new Identity();
  const one = anchors(examPage(build([p], idn), p));
  const two = anchors(examPage(build([p], idn), p));
  assert.deepEqual(two, one);
  assert.deepEqual(anchors(topicPage(build([p], idn))), anchors(topicPage(build([p], new Identity()))));
});

test("review: the audit survives a malformed fragment and sees links after a nested details", () => {
  const p = paper("2026", "1", ha2026());
  const files = build([p], new Identity());
  const page = files.find((f) => f.name.includes("/tema/") && f.name.endsWith("index.php"));
  const html = String(page.content);
  const firstQ = html.indexOf('<details class="ex-q"');
  const nested = html.indexOf("</summary>", firstQ) + "</summary>".length;
  const examUrl = `${B}12-ano/${HA.slug}/${p.slug}/`;
  page.content = html.slice(0, nested) + `<details><summary>x</summary>y</details><a href="${examUrl}#pergunta-2">a</a><a href="${examUrl}#pergunta-%E0">b</a>` + html.slice(nested);
  const errs = auditSite(files, [p], B, O).errors.join("\n");
  assert.match(errs, /mal codificado/);
  assert.match(errs, /abre outro item/);
});

test("seed from the published site keeps today's fragments even where the local order differs", () => {
  const local = ha2026();
  [local[5], local[6]] = [local[6], local[5]]; // locally grupo_iii_q2 now comes first
  const p = paper("2026", "1", local, "novachave");
  const url = `${B}12-ano/${HA.slug}/2026-1-fase/`;
  const published = { [url]: { status: 200, anchors: ha2026().map((x, i) => [`pergunta-${i + 1}`, `hqxkle:${x.id}`]) } };
  const idn = new Identity();
  const r = seedAnchors(published, [p], B, (x) => `${B}12-ano/${HA.slug}/${x.slug}/`, idn);
  assert.deepEqual(r.unmatched, []);
  const html = examPage(build([p], idn), p);
  assert.equal(opens(html, "pergunta-6"), "novachave:grupo_iii_q1");
  assert.equal(opens(html, "pergunta-7"), "novachave:grupo_iii_q2");
});

test("review: a published fragment whose item left the page is reported; a page still keyed by path too", () => {
  const p = paper("2026", "1", ha2026());
  const a = new Identity();
  build([p], a);
  a.finish();
  const b = new Identity(a.ids, a.anchors);
  b.anchors.pages["12-ano/velho/2026-1-fase/"] = { next: 3, byItem: { x: 1, y: 2 } };
  build([paper("2026", "1", ha2026().filter((x) => x.id !== "grupo_ii_q2"))], b);
  const s = b.finish();
  assert.equal(s.lost, 2); // the exam page and the topic page
  assert.ok(b.lostAnchors.some((x) => x.startsWith("prova|") && x.endsWith("#4")));
  assert.deepEqual(b.unmigratedPages, ["12-ano/velho/2026-1-fase/"]);
});
