// Exams of old codes on the page of today's discipline (subjects.ts SUCCESSORS, model.ts joinCurrentSubjects).
import { test } from "node:test";
import assert from "node:assert/strict";
import { currentSubjectOf, fallbackSubject, subjectByExamCode } from "./subjects.ts";
import { joinCurrentSubjects } from "./model.ts";
import { buildSite } from "./pages.ts";
import { buildCatalog } from "../bomAluno/catalog.ts";
import { Identity, examPageKey, paperKey } from "../bomAluno/identity.ts";

const q = (id, topics = []) => ({ id, number: "1", label: "Grupo I 1", group: "Grupo I", type: "open_answer", points: "10", weight: 1, statement: `Enunciado ${id}`,
  options: [], isChoice: false, multi: false, figures: [], topics, answer: "x", criterion: "", criterionPoints: "", page: 1, needsContext: false });
function paper(code, year, { grade = "12", name, phase = "1", slug = `${year}-${phase}-fase`, topics } = {}) {
  const subject = subjectByExamCode(code) || fallbackSubject(name);
  const base = { subject, grade, kind: "exame", year: String(year), phase, code };
  return { ...base, id: `${grade}|${subject.slug}|${year}|${phase}|${code}`, slug, versions: [{ ...base, key: `k${code}${year}`, version: "1", slug,
    questions: [q("grupo_i_q1", topics)], sourceUrl: "", criteriaUrl: "", audio: [], pointsTotal: 0, assets: new Map(), createdAt: "2026-01-01" }] };
}
const where = (p) => { const s = currentSubjectOf(p); return s && `${s.grade}/${s.subject.slug}`; };

test("cada código antigo vai para a disciplina atual", () => {
  for (const [code, year, name, to] of [["123", 2001, "História", "12/historia-a"], ["435", 2005, "Matemática", "12/matematica-a"], ["139", 2003, "Português B", "12/portugues"],
    ["119", 2000, "Geografia", "11/geografia-a"], ["114", 1999, "Filosofia", "11/filosofia"], ["217", 2004, "Francês", "11/frances"], ["517", 2001, "Francês", "11/frances"],
    ["247", 2005, "Espanhol", "11/espanhol-iniciacao"], ["347", 2005, "Espanhol", "11/espanhol"], ["239", 2010, "", "12/portugues-lingua-segunda-surdez"]])
    assert.equal(where(paper(code, year, { name })), to, code);
});

test("138 era Português A até 2007; depois é Português Língua Segunda", () => {
  assert.equal(where(paper("138", 1997)), "12/portugues");
  assert.equal(where(paper("138", 2007)), "12/portugues");
  assert.equal(where(paper("138", 2018)), undefined);
  assert.equal(where(paper("138", "")), undefined);
});

test("não mexe no que já está no sítio, noutras disciplinas nem no ensino básico", () => {
  assert.equal(where(paper("623", 2026)), undefined);
  assert.equal(where(paper("517", 2026, { grade: "11" })), undefined);
  for (const [code, name] of [["102", "Biologia"], ["120", "Geologia"], ["115", "Física"], ["142", "Química"], ["140", "Psicologia"]]) assert.equal(where(paper(code, 2003, { name })), undefined, code);
  assert.equal(where({ code: "123", grade: "9", year: "2003", subject: fallbackSubject("História") }), undefined);
});

test("2006 tem 123 e 623: a atual mantém o endereço, a antiga redireciona para a prova certa, com os mesmos ids", () => {
  const now = paper("623", 2006), old = paper("123", 2006, { name: "História" }), geo = paper("119", 2000, { name: "Geografia" });
  const keys = [now, old, geo].map((p) => [paperKey(p), examPageKey(p)]);
  const all = joinCurrentSubjects([old, now, geo]);
  assert.equal(now.slug, "2006-1-fase");
  assert.equal(old.slug, "2006-1-fase-prova-123");
  assert.deepEqual([now, old, geo].map((p) => [paperKey(p), examPageKey(p)]), keys);
  const files = buildSite(all, new Map(), { base: "/exercicios/", origin: "https://x.pt" });
  const to = (n) => files.find((f) => f.name === n)?.redirect;
  assert.equal(to("12-ano/historia/index.php"), "https://x.pt/exercicios/12-ano/historia-a/");
  assert.equal(to("12-ano/historia/2006-1-fase/index.php"), "https://x.pt/exercicios/12-ano/historia-a/2006-1-fase-prova-123/");
  assert.equal(to("12-ano/geografia/2000-1-fase/index.php"), "https://x.pt/exercicios/11-ano/geografia-a/2000-1-fase/");
  assert.equal(to("12-ano/historia-a/2006-1-fase/index.php"), undefined);
});

test("páginas de tema da disciplina antiga redirecionam para o mesmo tema", () => {
  const tax = new Map([["Português", [{ id: "th", title: "Leitura", grade: "12", topics: [{ id: "t1", title: "Leitura de textos", items: [] }] }]]]);
  const old = paper("239", 2010, { topics: [{ id: "t1", grade: "12", theme: "Leitura", topic: "Leitura de textos" }] });
  const files = buildSite(joinCurrentSubjects([old]), tax, { base: "/exercicios/", origin: "https://x.pt" });
  const t = "tema/12-ano-leitura-de-textos/";
  assert.equal(files.find((f) => f.name === `12-ano/portugues-lingua-segunda/${t}index.php`)?.redirect, `https://x.pt/exercicios/12-ano/portugues-lingua-segunda-surdez/${t}`);
  // the exercises are numbered anew there: the old #exercicio-N must not open another one
  assert.match(files.find((f) => f.name === `12-ano/portugues-lingua-segunda/${t}index.php`).content, /#exercicios'/);
});

test("a página que a 138 deixou e onde a 239 entrou: cada endereço antigo abre a sua prova", () => {
  const tp = [{ id: "t1", grade: "12", theme: "Leitura", topic: "Leitura de textos" }];
  const tax = new Map([["Português", [{ id: "th", title: "Leitura", grade: "12", topics: [{ id: "t1", title: "Leitura de textos", items: [] }] }]]]);
  const make = () => [paper("138", 2000, { topics: tp }), paper("239", 2000, { topics: tp }), paper("138", 2020, { topics: tp })];
  const idn = new Identity(), opt = { base: "/exercicios/", origin: "https://x.pt", identity: idn };
  const pls = "12-ano/portugues-lingua-segunda-surdez/", tema = `${pls}tema/12-ano-leitura-de-textos/index.php`;
  const ids = (h) => [...h.matchAll(/id="(exercicio-\d+)"/g)].map((m) => m[1]).sort();
  const before = buildSite(make(), tax, opt).find((f) => f.name === tema).content;
  const all = joinCurrentSubjects(make());
  assert.deepEqual(all.map((p) => p.slug), ["2000-1-fase", "2000-1-fase-prova-239", "2020-1-fase"]);
  const files = buildSite(all, tax, opt);
  const to = (n) => files.find((f) => f.name === n)?.redirect;
  assert.equal(to(`${pls}2000-1-fase/index.php`), "https://x.pt/exercicios/12-ano/portugues/2000-1-fase/");
  assert.equal(to("12-ano/portugues-lingua-segunda/2000-1-fase/index.php"), `https://x.pt/exercicios/${pls}2000-1-fase-prova-239/`);
  // the topic page stays, with every number it had: the one that moved is a link to its question
  const after = files.find((f) => f.name === tema).content;
  assert.equal(ids(before).length, 2);
  for (const id of ids(before)) assert.ok(ids(after).includes(id), id);
  assert.match(after, /<a id="exercicio-\d+" href="\/exercicios\/12-ano\/portugues\/2000-1-fase\/#pergunta-1">/);
  const cat = buildCatalog(all, tax, idn, { base: "/exercicios/" }).files;
  const json = (n) => JSON.parse(cat.find((f) => f.name === `_app/bomaluno/${n}`).content);
  assert.equal(json("movidas.json")["12-portugues-lingua-segunda-surdez-2000-1-fase"], "12-portugues-2000-1-fase");
  assert.deepEqual(json("catalogo.json").movedTo, { "12-portugues-lingua-segunda-surdez": ["12-portugues"], "12-portugues-lingua-segunda": ["12-portugues-lingua-segunda-surdez"] });
  assert.deepEqual(json("catalogo.json").moved, { "12-portugues-lingua-segunda": "12-portugues-lingua-segunda-surdez" });
});

test("a página da prova diz o ano em que ela se fazia, não o da disciplina atual", () => {
  const files = buildSite(joinCurrentSubjects([paper("119", 2000, { name: "Geografia" })]), new Map(), { base: "/exercicios/", origin: "https://x.pt" });
  assert.match(files.find((f) => f.name === "11-ano/geografia-a/2000-1-fase/index.php").content, /Prova 119 · 12\.º ano/);
});
