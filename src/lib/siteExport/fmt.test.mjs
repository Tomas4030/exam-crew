// Exam text formatting (pages.ts fmt): repairs that keep MathJax from showing errors or raw TeX.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fixMath, fmt, isProse } from "./text.ts";

test("€ dentro de uma fórmula passa a \\text{€}", () => {
  assert.equal(fixMath("$€800$"), "$\\text{€}800$");
  assert.equal(fixMath("$2{,}50\\ €$"), "$2{,}50\\ \\text{€}$");
  assert.equal(fixMath("$\\mathrm{€}$"), "$\\text{€}$");
  assert.equal(fixMath("$\\text{€}5$"), "$\\text{€}5$");
});

test("chavetas a mais ou em falta no fim, expoente vazio", () => {
  assert.equal(fixMath("$\\frac{a}{b}}$"), "$\\frac{a}{b}$");
  assert.equal(fixMath("$120\\ \\mathrm{km\\ h^{-1}$"), "$120\\ \\mathrm{km\\ h^{-1}}$");
  assert.equal(fixMath("$\\dfrac{2}{n^}$"), "$\\dfrac{2}{n}$");
  assert.equal(fixMath("$x^2$"), "$x^2$");
});

test("preços em prosa não são fórmulas; fórmulas curtas sim", () => {
  assert.equal(isProse("$950. I bought it and put a callout to my friends ______ b)____ and it cost less than $"), true);
  assert.equal(isProse("$x + y = 2$"), false);
  assert.equal(isProse("$40 a day$"), false);
  const html = fmt("It cost $950. I bought it and put a callout to my five thousand friends, then less than $10.");
  assert.match(html, /<span class="tex2jax_ignore">\$950\./);
});

test("\\n escrito por extenso vira mudança de linha, sem estragar \\neq", () => {
  assert.equal(fmt("$r = 0,224$\\n$y = 9x$"), "<p>$r = 0,224$<br>$y = 9x$</p>");
  assert.equal(fmt("20 bolas.\\nAdmita"), "<p>20 bolas.<br>Admita</p>");
  assert.equal(fmt("$a \\neq b$"), "<p>$a \\neq b$</p>");
});

test("expoentes e índices fora de fórmulas", () => {
  assert.equal(fmt("Determinar lim_{x→0} f(x)"), "<p>Determinar lim<sub>x→0</sub> f(x)</p>");
  assert.equal(fmt("Obter e^{−1} e u_n"), "<p>Obter e<sup>−1</sup> e u<sub>n</sub></p>");
  assert.equal(fmt("Completa: a)____ b)______"), "<p>Completa: a)____ b)______</p>");
});

test("um $ sozinho não abre uma fórmula até ao próximo", () => {
  assert.equal(fmt("Custa $5 por dia"), '<p><span class="tex2jax_ignore">Custa $5 por dia</span></p>');
});

test("casos da revisão: \\nRightarrow, € em \\text, $$, \\_, potências decimais, e-mail, parágrafos", () => {
  assert.equal(fmt("$a \\nRightarrow b$"), "<p>$a \\nRightarrow b$</p>");
  assert.equal(fixMath("$\\text{custo em €}$"), "$\\text{custo em €}$");
  assert.equal(fixMath("$5\\,\\mathrm{€/kg}$"), "$5\\,\\text{€/kg}$");
  assert.equal(fixMath("$$x^{2$$"), "$$x^{2}$$");
  assert.equal(fixMath("$$\\frac{a}{b}}$$"), "$$\\frac{a}{b}$$");
  assert.equal(fixMath("$\\text{a\\_}$"), "$\\text{a\\_}$");
  assert.equal(fixMath("$y_{} + 1$"), "$y + 1$");
  assert.equal(fmt("2te^-0,3t e e^2,5"), "<p>2te<sup>-0,3t</sup> e e<sup>2,5</sup></p>");
  assert.equal(fmt("Escreve para a_b@c.pt"), "<p>Escreve para a_b@c.pt</p>");
  assert.equal(fmt("Custa $5\n\nDepois"), '<p><span class="tex2jax_ignore">Custa $5</span></p><p>Depois</p>');
});
