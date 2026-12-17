// Exam text formatting (pages.ts fmt): repairs that keep MathJax from showing errors or raw TeX.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fixMath, fmt, fmtCriterion, fmtExcerpt, isProse } from "./text.ts";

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

test("texto de apoio: notas em expoente, referência e notas à parte", () => {
  const html = fmtExcerpt("Obtinha um prémio de solfejo1. O Instituto outorgava-lhe2 um prémio.\nAAVV, Dicionário Biográfico de Autores, Vol. 1, s.d., pp. 406-407. (Texto adaptado)\nNOTAS\n1 solfejo – leitura das notas musicais.\n2 outorgava-lhe – atribuía-lhe.");
  assert.match(html, /solfejo<sup>1<\/sup>\./);
  assert.match(html, /outorgava-lhe<sup>2<\/sup> um/);
  assert.match(html, /<p class="ex-cite">AAVV, Dicionário/);
  assert.match(html, /<div class="ex-notes"><p class="ex-notes-h">NOTAS<\/p><ol><li value="1">solfejo – leitura/);
  // Sem notas nem referência: igual a fmt.
  assert.equal(fmtExcerpt("Um texto.\nOutra linha."), fmt("Um texto.\nOutra linha."));
  // Números que não são notas 1, 2, 3… seguidas ficam no texto.
  assert.doesNotMatch(fmtExcerpt("Tabela\n3 maçãs – fruta\n5 peras – fruta"), /ex-notes/);
});

test("critério: só o que a resposta deve dizer, cotação dobrada à parte", () => {
  const html = fmtCriterion("2. — 22 pontos. A resposta deve incluir os pontos seguintes: • ponto um; • ponto dois. Classificação por níveis de desempenho: Nível 2 — dois pontos — 4; Nível 1 — um ponto — 1. Dá outra resposta. — 00; Resposta em branco. — 99.");
  assert.doesNotMatch(html, /22 pontos|— 00|— 99|Resposta em branco/);
  assert.match(html, /^<p>A resposta deve incluir os pontos seguintes:<\/p><ul><li>ponto um;<\/li><li>ponto dois\.<\/li><\/ul>/);
  assert.match(html, /<details class="ex-cota"><summary>Como é cotada<\/summary>.*<strong>Nível 2<\/strong>: dois pontos — 4 pontos/);
  // Só regras de cotação: mostradas, sem dobrar.
  assert.doesNotMatch(fmtCriterion("conteúdo correcto: 6 pontos; ortografia: 1 ponto."), /ex-cota/);
  // Lixo de página do PDF.
  assert.doesNotMatch(fmtCriterion("Explica o som do piano.\nProva 639/E. Especial | CC\nPágina 6/ 13"), /Prova 639|Página 6/);
});

test("critério: sinais de menos e respostas curtas não se perdem", () => {
  assert.match(fmtCriterion("P(S ∩ V̄) = P(S) - P(S ∩ V) = 0,3"), /P\(S\) - P\(S ∩ V\)/);
  assert.equal(fmtCriterion("7.1. ..... 4 pontos\n1/7").replace(/<[^>]+>/g, "").trim(), "");
  assert.match(fmtCriterion("A probabilidade é 1/7"), /1\/7/);
  assert.match(fmtCriterion("1.1. ... 4 pontos\n4"), /<p>4<\/p>/);
  // Pontos escritos a meio do conteúdo saem; a regra de cotação fica dobrada.
  const h = fmtCriterion("Reconhecer que a = 2 — 2 pontos; Determinar b — 2 pontos\nNível 1 — um ponto — 1");
  assert.doesNotMatch(h.replace(/<details[\s\S]*<\/details>/, ""), /pontos/);
  assert.match(h, /um ponto — 1 ponto</);
  // Só o cabeçalho: vazio (a página mostra «não está disponível»).
  assert.equal(fmtCriterion("2.1. ........ 14 pontos").replace(/<[^>]+>/g, "").trim(), "");
});

test("critério: tópicos depois de «Aspetos de conteúdo» ficam à vista; cotação parcial dobrada", () => {
  const h = fmtCriterion("TEXTO D – 20. – 8 pontos. • Aspetos de conteúdo (C) – 6 pontos. Na resposta, devem constar os tópicos seguintes: • o narrador sente medo; • a casa está vazia.");
  assert.match(h.replace(/<details[\s\S]*<\/details>/, ""), /o narrador sente medo/);
  assert.doesNotMatch(h, /TEXTO D|8 pontos/);
  assert.doesNotMatch(fmtCriterion("6. — 5 / 10 pontos. Escreve um texto sobre a escola."), /5 \/|pontos/);
  const p = fmtCriterion("Preenche os espaços com a), b), c). — 10; Preenche corretamente apenas dois espaços. — 8; Dá outra resposta. Resposta em branco.");
  assert.match(p.replace(/<details[\s\S]*<\/details>/, ""), /Preenche os espaços com a\), b\), c\)/);
  assert.match(p, /<details class="ex-cota">.*apenas dois espaços/);
  assert.doesNotMatch(p, /outra resposta|em branco/i);
});
