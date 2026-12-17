// Run: node --test src/site-export/search.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("./search.js");

// A small index in the shape pages.ts writes (assets/pesquisa.json, v2).
const DATA = {
  v: 2,
  syn: [["adn", "dna"], ["combinatória", "cálculo combinatório"], ["log", "logaritmo"]],
  sub: {
    "Matemática A": ["Matemática A"], "Biologia e Geologia": ["Biologia e Geologia"], "Física e Química A": ["Física e Química A"],
    "Português": ["Português"], "mat a": ["Matemática A"], "matemática": ["Matemática A"], "bio": ["Biologia e Geologia"], "biologia": ["Biologia e Geologia"],
    "fq": ["Física e Química A"], "química": ["Física e Química A"], "português": ["Português"],
  },
  e: [
    { k: "d", t: "Matemática A", s: "Exame do 12.º ano", u: "/m/", g: "12", sj: "Matemática A" },
    { k: "d", t: "Biologia e Geologia", s: "Exame do 11.º ano", u: "/b/", g: "11", sj: "Biologia e Geologia" },
    { k: "t", t: "Funções exponenciais e logarítmicas", s: "Matemática A · 12.º ano · Funções", u: "/m/exp/", g: "12", c: "12", sj: "Matemática A", n: 40, w: "Funções" },
    { k: "t", t: "Cálculo combinatório", s: "Matemática A · 12.º ano · Probabilidades e Cálculo Combinatório", u: "/m/comb/", g: "12", c: "12", sj: "Matemática A", n: 30, w: "arranjos" },
    { k: "t", t: "Probabilidades", s: "Matemática A · 12.º ano · Probabilidades e Cálculo Combinatório", u: "/m/prob/", g: "12", c: "12", sj: "Matemática A", n: 50, w: "probabilidade condicionada" },
    { k: "t", t: "Vetores", s: "Matemática A · 10.º ano · Geometria", u: "/m/vet/", g: "12", c: "10", sj: "Matemática A", n: 5, w: "vetores" },
    { k: "t", t: "Expressão genética e ciclo celular", s: "Biologia e Geologia · 11.º ano · Crescimento", u: "/b/gen/", g: "11", c: "11", sj: "Biologia e Geologia", n: 20, w: "mitose teor de ADN", a: "mitose · ADN" },
    { k: "t", t: "Transporte transmembranar", s: "Biologia e Geologia · 10.º ano · Obtenção de Matéria", u: "/b/osm/", g: "11", c: "10", sj: "Biologia e Geologia", n: 15, w: "difusão e osmose" },
    { k: "t", t: "Ligação Química", s: "Física e Química A · 10.º ano · Materiais", u: "/f/lig/", g: "11", c: "10", sj: "Física e Química A", n: 9, w: "ligação" },
    { k: "t", t: "Lógica e argumentação", s: "Filosofia · 10.º ano · Lógica", u: "/fi/log/", g: "11", c: "10", sj: "Filosofia", n: 8, w: "logica proposicional" },
    { k: "t", t: "Romantismo e realismo", s: "HCA · 11.º ano · Módulo 8", u: "/h/rom/", g: "11", c: "11", sj: "HCA", n: 3, w: "romantismo" },
    { k: "t", t: "Arte romana", s: "HCA · 10.º ano · Módulo 2", u: "/h/roma/", g: "11", c: "10", sj: "HCA", n: 3, w: "romanos" },
    { k: "t", t: "Terrorismo global", s: "História A · 12.º ano · Mundo atual", u: "/h/set/", g: "12", c: "12", sj: "História A", n: 2, w: "atentados de 11 de setembro de 2001" },
    { k: "t", t: "O caso português", s: "História B · 10.º ano · Industrialização", u: "/hb/pt/", g: "11", c: "10", sj: "História B", n: 4, w: "industrialização portuguesa" },
    { k: "e", t: "Matemática A 2026, 1.ª fase", s: "Exame nacional · 12.º ano", u: "/m/2026-1/", g: "12", sj: "Matemática A", y: "2026", f: "1" },
    { k: "e", t: "Matemática A 2026, 2.ª fase", s: "Exame nacional · 12.º ano", u: "/m/2026-2/", g: "12", sj: "Matemática A", y: "2026", f: "2" },
    { k: "e", t: "Matemática A 2015, 1.ª fase", s: "Exame nacional · 12.º ano", u: "/m/2015-1/", g: "12", sj: "Matemática A", y: "2015", f: "1" },
    { k: "e", t: "Biologia e Geologia 2024, 1.ª fase", s: "Exame nacional · 11.º ano", u: "/b/2024-1/", g: "11", sj: "Biologia e Geologia", y: "2024", f: "1" },
    { k: "e", t: "Física e Química A 2019, 2.ª fase", s: "Exame nacional · 11.º ano", u: "/f/2019-2/", g: "11", sj: "Física e Química A", y: "2019", f: "2" },
  ],
};
const engine = S.prepare(JSON.parse(JSON.stringify(DATA)));
const urls = (q, scope) => S.search(engine, q, scope || "").map((e) => e.u);
const first = (q) => urls(q)[0];

test("plurais e terminações do português", () => {
  assert.equal(S.stem(S.norm("funções")), "funcao");
  assert.equal(S.stem("funcao"), "funcao");
  assert.equal(S.stem("vetores"), "vetor");
  assert.equal(S.stem("exponenciais"), "exponencial");
  assert.equal(S.stem("logaritmos"), "logaritmo");
});

test("ignora palavras sem conteúdo e percebe ano, ano do exame, fase e disciplina", () => {
  const p = S.parse(engine, "exercícios resolvidos de logaritmos 12.º ano");
  assert.deepEqual([p.words, p.grade], [["logaritmo"], "12"]);
  const e = S.parse(engine, "exame matemática 2026 primeira fase");
  assert.deepEqual([e.subjects, e.year, e.phase, e.exam, e.words], [["Matemática A"], "2026", "1", true, []]);
  assert.equal(S.parse(engine, "fq 2019 2ª fase").phase, "2");
  assert.equal(S.parse(engine, "mat a 2015 fase 1").phase, "1");
  assert.equal(S.parse(engine, "época especial").phase, "3");
  assert.deepEqual(S.parse(engine, "mat a").subjects, ["Matemática A"]);
  // Glued ordinals and two numbers in a row.
  const g = S.parse(engine, "2ªfase mat a 2025 12ºano");
  assert.deepEqual([g.phase, g.year, g.grade, g.words], ["2", "2025", "12", []]);
  assert.equal(S.parse(engine, "2025 2026 matemática").words.length, 0);
});

test("plurais em -ões e palavras curtas que não são plurais", () => {
  assert.equal(S.stem("ioes"), S.stem("iao"));
  assert.equal(S.stem("acoes"), "acao");
  assert.equal(S.stem("mais"), "mai");
  assert.notEqual(S.stem("mais"), "mal");
});

test("um número solto só é o ano de escolaridade se isso der resultados", () => {
  assert.deepEqual(urls("vetores 10"), ["/m/vet/"]);
  assert.deepEqual(urls("11 de setembro"), ["/h/set/"]);
});

test("termos vazios no ficheiro de conceitos não apanham tudo", () => {
  const e = S.prepare({ v: 2, syn: [["xpto", "—"]], sub: { "+": ["HCA"] }, e: JSON.parse(JSON.stringify(DATA.e)) });
  assert.equal(S.search(e, "xpto", "").length, 0);
  assert.ok(S.search(e, "romantismo", "").length > 0);
});

test("variantes, sinónimos, termos dos alunos e erros pequenos", () => {
  assert.equal(first("exercícios de logaritmos resolvidos"), "/m/exp/");
  assert.equal(first("exponencias"), "/m/exp/");
  assert.equal(first("exercícios de DNA"), "/b/gen/");
  assert.equal(first("mitose 11 ano"), "/b/gen/");
  assert.equal(first("osmose e difusão"), "/b/osm/");
  // Both topics answer it; nothing else does.
  assert.deepEqual(urls("probabilidades com combinatória").sort(), ["/m/comb/", "/m/prob/"]);
  assert.equal(first("probabilidads"), "/m/prob/");
});

test("um erro só conta quando a palavra não existe tal como foi escrita", () => {
  assert.deepEqual(urls("romantismo"), ["/h/rom/"]);
});

test("um sinónimo curto só vale por inteiro", () => {
  assert.deepEqual(urls("logaritmos"), ["/m/exp/"]);
  // Typed as is, "log" is also the start of "lógica": both, the synonym first.
  assert.deepEqual(urls("log"), ["/m/exp/", "/fi/log/"]);
});

test("ano do conteúdo e ano do exame: um tema do 10.º ano numa disciplina com exame no 11.º", () => {
  assert.deepEqual(urls("osmose 10 ano"), ["/b/osm/"]);
  assert.deepEqual(urls("osmose 12 ano"), []);
  // The grade page scope is the exam's grade.
  assert.deepEqual(urls("osmose", "11"), ["/b/osm/"]);
  const bio10 = urls("biologia 10 ano");
  assert.ok(bio10.includes("/b/osm/") && !bio10.includes("/b/gen/"));
});

test("exames por disciplina, ano e fase", () => {
  assert.deepEqual(urls("exame matemática 2026 primeira fase"), ["/m/2026-1/"]);
  assert.deepEqual(urls("fq 2019 2 fase"), ["/f/2019-2/"]);
  const bio = urls("exame de biologia com soluções");
  assert.equal(bio[0], "/b/");
  assert.ok(bio.includes("/b/2024-1/") && !bio.includes("/b/gen/"));
  // Newest first.
  const mat = urls("exames mat a");
  assert.ok(mat.indexOf("/m/2026-1/") < mat.indexOf("/m/2015-1/"));
});

test("a disciplina filtra, mas um nome de disciplina também pode ser uma palavra do tema", () => {
  assert.deepEqual(urls("ligação química"), ["/f/lig/"]);
  assert.deepEqual(urls("o caso português"), ["/hb/pt/"]);
});

test("sem todas as palavras, mostra os que têm quase todas e diz que são aproximados", () => {
  const r = S.search(engine, "mitose cromossomas", "");
  assert.equal(r.approximate, true);
  assert.equal(r[0].u, "/b/gen/");
  assert.deepEqual(urls("xyzzy"), []);
  assert.deepEqual(urls("de"), []);
});

test("na página de uma disciplina a pesquisa fica nessa disciplina", () => {
  // "11|Física e Química A": only that subject's topics and exams, not Biologia e Geologia (same grade).
  assert.deepEqual(urls("ligação", "11|Física e Química A"), ["/f/lig/"]);
  assert.deepEqual(urls("osmose", "11|Física e Química A"), []);
  assert.ok(urls("osmose", "11|Biologia e Geologia").includes("/b/osm/"));
});
