// Run: node --test src/lib/siteExport/guides.test.mjs  (Node 22.18+/23.6+ reads the .ts directly)
import test from "node:test";
import assert from "node:assert/strict";
import { guideByline, guideHtml, inline, parseGuide } from "./guides.ts";

const ids = new Set(["m.11.trig"]);
const base = () => ({
  topic: "m.11.trig", status: "rascunho", author: "Escrito com IA.", written: "2026-12-10",
  intro: "Introdução com $\\alpha$.",
  sections: [{ kind: "concepts", items: [{ term: "Seno", text: "ordenada" }] }, { kind: "mistakes", items: ["graus <b>"] }],
  example: { exam: "abc", question: "q1", steps: ["passo"] },
  sources: [{ label: "AE" }],
});
const parse = (g, f = "m.11.trig.json") => parseGuide(g, f, ids);

test("a valid draft parses", () => {
  const g = parse(base());
  assert.equal(g.sections.length, 2);
  assert.equal(g.sections[1].items[0].text, "graus <b>");
});

test("rejects unknown topic, wrong file name, unknown keys and kinds", () => {
  assert.throws(() => parse({ ...base(), topic: "x" }), /tópico desconhecido/);
  assert.throws(() => parse(base(), "outro.json"), /tem de chamar-se/);
  assert.throws(() => parse({ ...base(), extra: 1 }), /chave desconhecida/);
  assert.throws(() => parse({ ...base(), sections: [{ kind: "x", items: ["a"] }, { kind: "tips", items: ["b"] }] }), /kind desconhecido/);
  assert.throws(() => parse({ ...base(), sections: [{ kind: "toString", items: ["a"] }, { kind: "tips", items: ["b"] }] }), /kind desconhecido/);
  assert.throws(() => parse({ ...base(), sections: [{ kind: "tips", items: ["a"] }, { kind: "tips", items: ["b"] }] }), /mais de uma vez/);
  assert.throws(() => parse({ ...base(), sections: [{ kind: "tips", items: ["a"] }] }), /pelo menos duas/);
});

test("a draft never claims a review; a review needs who and when", () => {
  assert.throws(() => parse({ ...base(), reviewedBy: "X" }), /rascunho não tem reviewedBy/);
  assert.throws(() => parse({ ...base(), status: "revisto" }), /reviewedBy/);
  assert.throws(() => parse({ ...base(), status: "revisto", reviewedBy: "Prof. X", reviewedAt: "ontem" }), /reviewedAt/);
  assert.throws(() => parse({ ...base(), status: "revisto", reviewedBy: "Prof. X", reviewedAt: "2026-13-40" }), /reviewedAt/);
  assert.throws(() => parse({ ...base(), written: "2026-02-30" }), /written/);
  const r = parse({ ...base(), status: "revisto", reviewedBy: "Prof. X", reviewedAt: "2026-12-11" });
  assert.match(guideByline(r), /Revisto por Prof\. X em 11 de dezembro de 2026/);
  assert.match(guideByline(parse(base())), /Ainda não foi revisto por um professor/);
});

test("unpaired $ and non-https sources are rejected", () => {
  assert.throws(() => parse({ ...base(), intro: "custa $5" }), /sem par/);
  assert.doesNotThrow(() => parse({ ...base(), intro: "custa \\$5" }));
  assert.throws(() => parse({ ...base(), sources: [{ label: "a", url: "http://x.pt" }] }), /https/);
});

test("html escapes text, keeps math and links the example", () => {
  assert.equal(inline("a <b> **c** $x<1$"), "a &lt;b&gt; <strong>c</strong> $x&lt;1$");
  const h = guideHtml(parse(base()), { href: "#exercicio-3", label: "Exame 2026" });
  assert.match(h, /<h2 id="ex-guide-h">Guia do tema<\/h2>/);
  assert.match(h, /graus &lt;b&gt;/);
  assert.match(h, /href="#exercicio-3"/);
  assert.match(h, /Erros frequentes/);
  assert.doesNotMatch(guideHtml(parse(base())), /Exemplo resolvido/);
});
