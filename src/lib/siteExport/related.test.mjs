// Run: node --test src/lib/siteExport/related.test.mjs  (Node 22.18+/23.6+ reads the .ts directly)
import test from "node:test";
import assert from "node:assert/strict";
import { recommend, reasonText, vectors } from "./related.ts";

const qs = (...n) => new Set(n);
const T = (id, title, theme, grade, items, questions, recent = 0) => ({ id, title, theme, grade, items, questions, recent });

const trig = T("trig", "Trigonometria", "Geometria", "11", ["círculo trigonométrico", "seno, cosseno e tangente"], qs(1, 2, 3, 4), 5);
const esc = T("esc", "Produto escalar", "Geometria", "11", ["produto escalar de vetores", "relação com normas e cosseno"], qs(5, 6), 4);
const vet = T("vet", "Vetores no plano e no espaço", "Geometria analítica", "10", ["vetores livres", "norma de um vetor"], qs(7, 8), 2);
const der = T("der", "Derivadas, monotonia e concavidades", "Funções", "12", ["derivada da soma", "monotonia e extremos", "concavidades"], qs(10, 11, 12, 13), 9);
const cdif = T("cdif", "Cálculo diferencial", "Funções", "11", ["taxa de variação", "derivada como declive da reta tangente"], qs(14, 15), 3);
const cont = T("cont", "Continuidade e assíntotas", "Funções", "12", ["continuidade num ponto", "assíntotas verticais e horizontais"], qs(10, 11, 16), 7);
const eleic = T("eleic", "Modelos matemáticos nas eleições", "Cidadania", "10", ["método de Hondt", "maioria absoluta"], qs(20), 0);
const prob = T("prob", "Probabilidades", "Probabilidades", "12", ["espaço amostral", "probabilidade condicionada"], qs(30, 31, 32), 10);
const all = [trig, esc, vet, der, cdif, cont, eleic, prob];
const rel = {
  esc: { prerequisites: ["vet", "trig"] },
  der: { prerequisites: ["cdif"] },
  cont: { related: ["der"] },
};
const vecs = vectors(all);
const ids = (t) => recommend(t, all, rel, vecs, 10).map((r) => r.topic.id);
const why = (t, id) => recommend(t, all, rel, vecs, 10).find((r) => r.topic.id === id);

test("relações explícitas: pré-requisitos, o que vem a seguir e conteúdos a par", () => {
  assert.equal(why(esc, "trig").reason, "prerequisite");
  assert.equal(why(esc, "vet").reason, "prerequisite");
  assert.equal(why(trig, "esc").reason, "next");
  assert.equal(why(cdif, "der").reason, "next");
  // related vale nos dois sentidos
  assert.equal(why(der, "cont").reason, "related");
  assert.equal(why(cont, "der").reason, "related");
  assert.deepEqual(ids(esc).slice(0, 2).sort(), ["trig", "vet"]);
});

test("coocorrência: perguntas com os dois temas, só a partir de duas", () => {
  // der e cont partilham as perguntas 10 e 11 (e têm relação explícita)
  assert.equal(why(der, "cont").shared, 2);
  const solo = T("solo", "Isolado", "X", "12", ["nada em comum"], qs(10), 0);
  const r = recommend(solo, [...all, solo], {}, vectors([...all, solo]), 10).find((x) => x.topic.id === "der");
  assert.ok(!r || r.reason !== "together", "uma pergunta partilhada não basta");
});

test("a popularidade nunca é a única razão de uma relação: aparece só a encher e marcada", () => {
  const r = recommend(eleic, all, rel, vecs, 10);
  assert.ok(r.length > 0 && r.length <= 3, "no máximo 3 cartões de preenchimento");
  for (const x of r) assert.equal(x.reason, "frequent");
  // Os mais frequentes primeiro.
  assert.equal(r[0].topic.id, "prob");
  assert.equal(reasonText(r[0]), "Sai muito nos exames");
  // Um tema com relações nunca é preterido por um mais popular sem relação.
  const d = ids(der);
  assert.ok(d.indexOf("cont") < d.indexOf("prob"));
  assert.ok(d.indexOf("cdif") < d.indexOf("prob"));
});

test("conteúdos próximos pelo texto oficial", () => {
  const v = vectors(all);
  const dot = (a, b) => [...v.get(a)].reduce((s, [w, x]) => s + x * (v.get(b).get(w) || 0), 0);
  assert.ok(dot("der", "cdif") > dot("der", "eleic"));
});

test("não se recomenda a si próprio nem repete, e respeita o máximo", () => {
  for (const t of all) {
    const r = ids(t);
    assert.ok(!r.includes(t.id));
    assert.equal(new Set(r).size, r.length);
    assert.ok(r.length <= 6);
  }
});

test("competências transversais só entram por relação explícita", () => {
  const aet = T("aet", "Competências comuns", "Aprendizagens Essenciais Transversais (AET)", "11", ["pesquisar e sistematizar"], qs(10, 11, 12), 10);
  const list = [...all, aet], v = vectors(list);
  assert.ok(!recommend(der, list, rel, v, 10).some((r) => r.topic.id === "aet"));
  assert.ok(recommend(der, list, { der: { related: ["aet"] } }, v, 10).some((r) => r.topic.id === "aet"));
});

test("poucas perguntas em comum entre temas grandes não fazem relação", () => {
  const big1 = T("b1", "Tema grande um", "A", "12", ["alfa"], new Set([...Array(100).keys()].map((i) => "x" + i)), 0);
  const big2 = T("b2", "Tema grande dois", "B", "12", ["beta"], new Set(["x1", "x2", "x3", ...[...Array(60).keys()].map((i) => "y" + i)]), 0);
  const r = recommend(big1, [big1, big2], {}, vectors([big1, big2]), 10);
  assert.ok(!r.some((x) => x.topic.id === "b2"));
});

test("só se enche com temas que saem mesmo muito; senão a lista fica mais curta", () => {
  const rare = T("rare", "Raro", "Z", "10", ["zeta"], qs(90), 1);
  const lone = T("lone", "Sozinho", "W", "10", ["omega"], qs(91), 0);
  const r = recommend(lone, [lone, rare], {}, vectors([lone, rare]), 10);
  assert.equal(r.length, 0);
});

test("textos das razões", () => {
  assert.equal(reasonText({ reason: "together", shared: 4 }), "4 perguntas avaliam os dois temas");
  assert.equal(reasonText({ reason: "prerequisite", shared: 0 }), "Convém saber antes");
});
