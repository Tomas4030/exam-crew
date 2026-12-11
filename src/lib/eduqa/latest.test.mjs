import { test } from "node:test";
import assert from "node:assert/strict";
import { buildUnits } from "./catalog.ts";
import { examPost, extractLinks, latestDocsForUnits, inSeason, intervalMinutes, linkToDoc, mergeLatest, parseSeasons, parseSitemap, postSitemaps } from "./latest.ts";
import { assertAllowed, pdfProblem } from "./http.ts";

const U = "https://eduqa.pt/wp-content/uploads/2026";

test("sitemap index and post sitemaps", () => {
  const index = `<sitemapindex><sitemap><loc>https://eduqa.pt/post-sitemap.xml</loc><lastmod>2026-12-11T15:22:53+00:00</lastmod></sitemap>
    <sitemap><loc>https://eduqa.pt/page-sitemap.xml</loc></sitemap><sitemap><loc>https://eduqa.pt/post-sitemap2.xml</loc></sitemap></sitemapindex>`;
  assert.deepEqual(postSitemaps(parseSitemap(index)).map((e) => e.loc), ["https://eduqa.pt/post-sitemap.xml", "https://eduqa.pt/post-sitemap2.xml"]);
  const urls = parseSitemap(`<urlset><url>\n\t<loc>https://eduqa.pt/a/</loc>\n\t<lastmod>2026-11-13T12:54:05+00:00</lastmod></url></urlset>`);
  assert.deepEqual(urls, [{ loc: "https://eduqa.pt/a/", lastmod: "2026-11-13T12:54:05+00:00" }]);
});

test("exam posts by slug, for any year", () => {
  assert.deepEqual(examPost("https://eduqa.pt/exames-nacionais-2026-1-a-fase-enunciados/"), { kind: "enunciados", year: "2026", phase: "1.ª fase" });
  assert.deepEqual(examPost("https://eduqa.pt/exames-nacionais-2028-2-a-fase-criterios-de-classificacao/"), { kind: "criterios", year: "2028", phase: "2.ª fase" });
  assert.deepEqual(examPost("https://eduqa.pt/exames-nacionais-2027-epoca-especial-audios/"), { kind: "audios", year: "2027", phase: "Fase especial" });
  assert.equal(examPost("https://eduqa.pt/exames-nacionais-2026-divulgacao-de-enunciados-e-criterios-1-a-fase/").kind, "divulgacao");
  assert.equal(examPost("https://eduqa.pt/exames-nacionais-2026-2-a-fase-divulgacao-de-enunciados-e-criterios-de-classificacao/").kind, "divulgacao");
  assert.equal(examPost("https://eduqa.pt/provas-finais-do-ensino-basico-2025-enunciados-e-criterios-de-classificacao/").kind, "provas-finais");
  assert.equal(examPost("https://eduqa.pt/exames-nacionais-2026-1-a-fase-componente-de-producao-e-interacao-orais/"), null);
  assert.equal(examPost("https://eduqa.pt/resultados-do-exames-finais-nacionais-do-ensino-secundario-2026-1-a-fase/"), null);
  assert.equal(examPost("https://evil.example/exames-nacionais-2026-1-a-fase-enunciados/"), null);
});

test("links with their text", () => {
  const html = `<p><a href="${U}/06/matematica_a_prova_635_enunciado.pdf"><strong>Matemática A &#8211; Prova 635</strong></a>
    <a href="https://eduqa.pt/outra-pagina/">x</a><a href="https://testes.iave.pt/publication/abc">Prova Final do Ensino Básico 91 | Português | 1.ª Fase | 2025</a></p>`;
  const links = extractLinks(html);
  assert.equal(links.length, 2);
  assert.equal(links[0].text, "Matemática A – Prova 635");
});

const ctx1 = { kind: "enunciados", year: "2026", phase: "1.ª fase" };
const ctxC = { kind: "criterios", year: "2026", phase: "1.ª fase" };

test("exam links become archive documents", () => {
  const p = (text, file, ctx = ctx1) => linkToDoc({ text, href: `${U}/06/${file}` }, ctx);
  assert.equal(p("Português – Prova 639 (Versão 1)", "portugues_prova_639_enunciado.pdf").x, "Prova – Versão 1");
  assert.equal(p("Português – Prova 639 (Versão 2)", "portugues_prova_639_v2_enunciado.pdf").x, "Prova – Versão 2");
  assert.equal(p("Português – Prova 639 (Prova adaptada)", "portugues_prova_639_vadp_enunciado.pdf").x, "Prova – adaptada");
  assert.equal(p("História A – Prova 623 (Prova Braille)", "x.pdf").x, "Prova – Braille");
  const m = p("Matemática A – Prova 635", "matematica_a_prova_635_enunciado.pdf");
  assert.deepEqual({ n: m.n, a: m.a, p: m.p, f: m.f, x: m.x }, { n: "Secundário", a: "2026", p: "Matemática A – 635", f: "1.ª fase", x: "Prova" });
  assert.equal(m.k, `${U}/06/matematica_a_prova_635_enunciado.pdf`);
  assert.equal(p("Português Língua Não Materna (B1) – Prova 839", "plnm.pdf").p, "Português Língua Não Materna (B1) – 839");
  // criteria: the ordinary ones, and the adapted ones apart
  assert.equal(p("Biologia e Geologia – Prova 702 (Comum às Versões 1, 2 e Prova adaptada)", "biologia_geologia_prova702_cc.pdf", ctxC).x, "Critérios de Classificação");
  assert.equal(p("Inglês – Prova 550 (Comum à Prova e Prova adaptada)", "ingles_550_cc.pdf", ctxC).x, "Critérios de Classificação");
  assert.match(p("História A – Prova 623 (Comum às Versões Adaptada e Braille)", "historia_a_prova_623_vadp_br_cc.pdf", ctxC).x, /adaptada/i);
  assert.equal(linkToDoc({ text: "Alemão – Prova 501", href: `${U}/11/audio_501_EE_2026.mp3` }, { kind: "audios", year: "2026", phase: "Fase especial" }).x, "Áudio");
  assert.equal(linkToDoc({ text: "Espanhol (547)", href: `${U}/09/espanhol_prova_547_ee_2026_cc.pdf` }, { kind: "criterios", year: "2026", phase: "Fase especial" }).p, "Espanhol – 547");
  // not placed: no code in the text
  assert.equal(p("Guião 1", "Guiao1.pdf"), null);
});

test("provas finais: digital paper and PDF criteria", () => {
  const ctx = { kind: "provas-finais", year: "2025", phase: "" };
  const paper = linkToDoc({ text: "Prova Final do Ensino Básico 92 | Matemática | 2.ª Fase | 2025", href: "https://testes.iave.pt/publication/4fbd" }, ctx);
  assert.deepEqual({ c: paper.c, g: paper.g, a: paper.a, f: paper.f, x: paper.x, k: paper.k, u: paper.u },
    { c: "3.º ciclo", g: "Provas Finais do Ensino Básico", a: "2025", f: "2.ª fase", x: "Prova", k: "", u: "https://testes.iave.pt/publication/4fbd" });
  const cc = linkToDoc({ text: "Prova Final do Ensino Básico 92 | Matemática | 2.ª Fase | 2025", href: `${U}/11/PF-Mat92-2025-F2-CC.pdf` }, ctx);
  assert.equal(cc.x, "Critérios de Classificação");
  const [unit] = buildUnits([paper, cc]);
  assert.equal(unit.id, "final|9|2025|92|2|");
  assert.equal(unit.digitalUrl, "https://testes.iave.pt/publication/4fbd");
  assert.equal(unit.criteria.url, `${U}/11/PF-Mat92-2025-F2-CC.pdf`);
});

test("eduqa.pt documents group into provas with the archive's identity", () => {
  const docs = [
    linkToDoc({ text: "Filosofia – Prova 714 (Versão 1)", href: `${U}/06/filosofia_prova_714_enunciado.pdf` }, ctx1),
    linkToDoc({ text: "Filosofia – Prova 714 (Versão 2)", href: `${U}/06/filosofia_prova_714_v2_enunciado.pdf` }, ctx1),
    linkToDoc({ text: "Filosofia – Prova 714 (Prova adaptada)", href: `${U}/06/filosofia_prova_714_vadp_enunciado.pdf` }, ctx1),
    // the file name says "vadp", but the text says it is common to the regular versions
    linkToDoc({ text: "Filosofia – Prova 714 (Comum às Versões 1, 2 e Prova adaptada)", href: `${U}/07/filosofia_prova_714_v1_v2_vadp_cc.pdf` }, ctxC),
  ];
  const units = buildUnits(docs);
  assert.equal(units.length, 1);
  const u = units[0];
  assert.equal(u.id, "exame|11|2026|714|1|");
  assert.deepEqual(u.papers.map((p) => p.url), [`${U}/06/filosofia_prova_714_enunciado.pdf`]);
  assert.equal(u.criteria.url, `${U}/07/filosofia_prova_714_v1_v2_vadp_cc.pdf`);
});

test("merge: the archive wins, eduqa.pt fills the gaps and adds new provas", () => {
  const unit = (o) => ({ id: "x", kind: "exame", level: "secundario", cycle: "", grade: "12", year: "2026", officialCode: "635", siteCode: "635", subject: "M", phase: "1", component: "", archiveName: "", archivePhase: "", papers: [], otherVersions: [], priority: 1, ...o });
  const doc = (url) => ({ label: "", key: url, url, size: 0 });
  const archive = [unit({ id: "a", papers: [doc("s3/a.pdf")] }), unit({ id: "b", papers: [], skip: "O arquivo não tem o enunciado desta prova." })];
  const latest = [
    unit({ id: "a", papers: [doc("eduqa/a.pdf")], criteria: doc("eduqa/a_cc.pdf") }),
    unit({ id: "b", papers: [doc("eduqa/b.pdf")] }),
    unit({ id: "c", papers: [doc("eduqa/c.pdf")], priority: 0 }),
  ];
  const out = new Map(mergeLatest(archive, latest).map((u) => [u.id, u]));
  assert.equal(out.get("a").papers[0].url, "s3/a.pdf");
  assert.equal(out.get("a").criteria.url, "eduqa/a_cc.pdf");
  assert.equal(out.get("a").source, "archive");
  assert.equal(out.get("b").papers[0].url, "eduqa/b.pdf");
  assert.equal(out.get("b").skip, undefined);
  assert.equal(out.get("c").source, "latest");
  assert.equal(archive[0].criteria, undefined, "the archive units are not mutated");
});

test("documents no longer linked: kept, but a current one with the same role wins", () => {
  const d = (p, x, k, gone) => ({ doc: { n: "Secundário", c: "", g: "", a: "2027", p, f: "1.ª fase", x, k, t: 0 }, gone });
  const out = latestDocsForUnits([
    d("Matemática A – 635", "Prova", `${U}/a.pdf`),
    d("Matemática A – 635", "Critérios de Classificação", `${U}/old_cc.pdf`, true),
    d("Matemática A – 635", "Critérios de Classificação", `${U}/new_cc.pdf`),
    d("Mat. A – 635", "Prova – Versão 2", `${U}/a_v2.pdf`),
    d("Filosofia – 714", "Critérios de Classificação", `${U}/f_cc.pdf`, true),
  ]);
  assert.deepEqual(out.map((x) => x.k), [`${U}/a.pdf`, `${U}/new_cc.pdf`, `${U}/a_v2.pdf`, `${U}/f_cc.pdf`]);
  assert.equal(out[2].p, "Matemática A – 635", "same prova, same name for buildUnits");
  const [m] = buildUnits(out).filter((u) => u.officialCode === "635");
  assert.equal(m.criteria.url, `${U}/new_cc.pdf`);
});

test("cadence follows the exam seasons (Lisbon dates)", () => {
  const seasons = parseSeasons("06-01:09-30, bad, 12-20:01-05");
  assert.deepEqual(seasons, ["06-01:09-30", "12-20:01-05"]);
  assert.equal(inSeason(new Date("2027-06-15T12:00:00Z"), seasons), true);
  assert.equal(inSeason(new Date("2027-10-15T12:00:00Z"), seasons), false);
  assert.equal(inSeason(new Date("2027-01-02T12:00:00Z"), seasons), true);
  // 31 May 23:30 UTC is already 1 June in Lisbon (WEST, UTC+1)
  assert.equal(inSeason(new Date("2027-05-31T23:30:00Z"), ["06-01:09-30"]), true);
  assert.equal(intervalMinutes(new Date("2027-07-01T10:00:00Z")), 5);
  assert.equal(intervalMinutes(new Date("2027-11-01T10:00:00Z")), 360);
});

test("only HTTPS to the official hosts", () => {
  assert.equal(assertAllowed("https://eduqa.pt/x.pdf").hostname, "eduqa.pt");
  assert.equal(assertAllowed("https://arquivo-provas.s3.eu-west-1.amazonaws.com/index.html").protocol, "https:");
  for (const bad of ["http://eduqa.pt/x", "https://eduqa.pt.evil.com/x", "https://user:pw@eduqa.pt/", "https://eduqa.pt:8443/", "https://127.0.0.1/", "file:///etc/passwd", "nonsense"]) {
    assert.throws(() => assertAllowed(bad), undefined, bad);
  }
});

test("a PDF is checked by its bytes", () => {
  const pdf = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(2000, 32), Buffer.from("\n%%EOF\n")]);
  assert.equal(pdfProblem(pdf), null);
  assert.match(pdfProblem(Buffer.from(`<!DOCTYPE html><html>${" ".repeat(2000)}</html>`)), /HTML/);
  assert.match(pdfProblem(Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(5000, 32)])), /truncado/);
  assert.match(pdfProblem(Buffer.from("%PDF-")), /pequeno/);
});
