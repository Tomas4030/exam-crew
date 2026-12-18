// SEO regression tests (ronda 5): H1, títulos, descrições, imagens com dimensões, sitemap e ligações do site público.
// Usam o gerador real (pages.ts) com dados sintéticos; node --test src/lib/siteExport/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import "../../../scripts/bom-aluno/register.mjs";

const { buildSite } = await import("./pages.ts");
const { auditSite } = await import("./manifest.ts");
const { fallbackSubject, subjectByExamCode } = await import("./subjects.ts");
const { imageSize, siteImageSize } = await import("./images.ts");

const B = "/exercicios/";
const O = "https://www.examesnacionais.com.pt";
const PT12 = subjectByExamCode("639"); // Português, 12.º ano
const PT9 = subjectByExamCode("91"); // Português, 9.º ano (mesmo nome, outro ano)
const LONG = fallbackSubject("Estrutura, Organização e Tratamento de Dados");

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "seo-test-"));
process.on("exit", () => fs.rmSync(TMP, { recursive: true, force: true }));

/** Minimal PNG (IHDR + IDAT + IEND) of the given size. */
function png(w, h) {
  const crc = (buf) => { let c, t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } let x = 0xffffffff; for (const b of buf) x = t[(x ^ b) & 255] ^ (x >>> 8); return (x ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 0;
  const raw = Buffer.alloc((w + 1) * h);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const wide = path.join(TMP, "figura.png"); fs.writeFileSync(wide, png(1200, 600));
const small = path.join(TMP, "pequena.png"); fs.writeFileSync(small, png(400, 300));
const table = path.join(TMP, "tabela.png"); fs.writeFileSync(table, png(2000, 500));

const tp = (id, grade, topic) => ({ id, grade, theme: "Tema", topic });
const q = (id, number, topics, extra = {}) => ({
  id, number, label: `Grupo I ${number}`, group: "Grupo I", type: "open_answer", points: "10", weight: 1,
  statement: `Enunciado de ${id}`, options: [], isChoice: false, multi: false, figures: [],
  topics, answer: "Resposta", criterion: "", criterionPoints: "", page: 1, needsContext: false, ...extra,
});
function paper(subject, grade, kind, year, phase, code, questions, assets = new Map()) {
  const e = { key: `k${grade}${subject.slug}${year}${phase}`, subject, grade, kind, year, phase, version: "1", code, questions,
    sourceUrl: "", criteriaUrl: "", audio: [], pointsTotal: 200, assets, createdAt: "2026-01-01" };
  const p = { id: `${grade}|${subject.slug}|${year}|${phase}|${code}`, subject, grade, kind, year, phase, code, slug: `${year}-${phase}-fase`, versions: [e] };
  e.slug = p.slug;
  return p;
}
const T12 = [tp("t12", "12", "Textos")];
const T9 = [tp("c7", "7", "Compreensão escrita"), tp("c8", "8", "Compreensão escrita")];
const taxonomy = () => new Map([
  [PT12.taxonomy, [{ id: "th12", title: "Tema", grade: "12", topics: [{ id: "t12", title: "Textos", items: [] }] }]],
  [PT9.taxonomy, [
    { id: "th7", title: "Leitura", grade: "7", topics: [{ id: "c7", title: "Compreensão escrita", items: [] }] },
    { id: "th8", title: "Leitura", grade: "8", topics: [{ id: "c8", title: "Compreensão escrita", items: [] }] },
  ]],
]);
function site(extra = {}) {
  const figs = [{ src: "figura.png", caption: "" }, { src: "pequena.png", caption: "Gráfico" }, { src: "tabela.png", caption: "" }];
  const assets = new Map([["figura.png", wide], ["pequena.png", small], ["tabela.png", table]]);
  const papers = [
    paper(PT12, "12", "exame", "2025", "1", "639", [q("a1", "1", T12, { figures: figs }), q("a2", "2", T12)], assets),
    paper(PT9, "9", "final", "2024", "1", "91", [q("b1", "1", T9), q("b2", "2", T9)]),
    paper(LONG, "12", "exame", "2003", "1", "113", [q("c1", "1", [])]),
  ];
  const files = buildSite(papers, taxonomy(), { base: B, origin: O, ...extra });
  return { papers, files, audit: () => auditSite(files, papers, B, O) };
}
const html = (files, name) => String(files.find((f) => f.name === name)?.content || "");
const meta = (h) => ({
  title: h.match(/<title>([^<]*)<\/title>/)?.[1], desc: h.match(/<meta name="description" content="([^"]*)"/)?.[1],
  canon: h.match(/<link rel="canonical" href="([^"]*)"/)?.[1], h1: (h.match(/<h1[^>]*>[\s\S]*?<\/h1>/g) || []).map((x) => x.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim()),
});
// the audit also compares with the last real export (data/): only what the synthetic site itself causes counts here
const own = (list) => list.filter((e) => !/desapareceu|desapareceram|publicados na exportação anterior|matematica-a/.test(e));
const pageFiles = (files) => files.filter((f) => /(^|\/)index\.php$/.test(f.name) && !f.name.startsWith("_") && typeof f.content === "string" && !f.redirect);

test("H1: disciplinas com o mesmo nome em anos diferentes têm H1 único, com ano e tipo de prova", () => {
  const { files, audit } = site();
  const a = meta(html(files, "12-ano/portugues/index.php")).h1[0];
  const b = meta(html(files, "9-ano/portugues/index.php")).h1[0];
  assert.notEqual(a, b);
  assert.match(a, /^Português\b.*12\.º ano/);
  assert.match(a, /exames nacionais/);
  assert.match(b, /^Português\b.*9\.º ano/);
  assert.match(b, /provas finais/);
  assert.deepEqual(audit().warnings.filter((w) => w.startsWith("H1 repetido")), []);
});

test("H1: o texto visível do cabeçalho não muda (o complemento é só para leitores de ecrã e motores de pesquisa)", () => {
  const { files } = site();
  const h = html(files, "12-ano/portugues/index.php");
  // o <span> do prototipo fica igual, sem elementos novos com estilo; o complemento usa a classe .sr que já existe
  assert.match(h, /<h1[^>]*><span>Português<\/span>(<small class="sr">[^<]+<\/small>)<\/h1>/);
  assert.equal((h.match(/<h1/g) || []).length, 1);
});

test("título, descrição e canonical de cada página são únicos e o canonical é absoluto e igual ao sitemap", () => {
  const { files } = site();
  const pages = pageFiles(files).filter((f) => !/^pesquisa\//.test(f.name));
  const titles = new Set(), descs = new Set();
  const map = new Set([...html(files, "sitemap.xml").matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]));
  for (const f of pages) {
    const m = meta(f.content);
    assert.ok(m.title && m.title.length <= 65, `${f.name}: título ${m.title}`);
    assert.ok(!titles.has(m.title), `título repetido: ${m.title}`);
    titles.add(m.title);
    assert.ok(m.desc && m.desc.length <= 160, `${f.name}: descrição`);
    assert.ok(!descs.has(m.desc), `${f.name}: descrição repetida: ${m.desc}`);
    descs.add(m.desc);
    assert.equal(m.canon, O + B + f.name.replace(/index\.php$/, ""));
    assert.ok(map.has(m.canon), `${m.canon} fora do sitemap`);
  }
  assert.equal(map.size, pages.length);
});

test("descrições: temas com o mesmo nome em anos curriculares diferentes não repetem a descrição", () => {
  const { files } = site();
  const d7 = meta(html(files, "9-ano/portugues/tema/7-ano-compreensao-escrita/index.php")).desc;
  const d8 = meta(html(files, "9-ano/portugues/tema/8-ano-compreensao-escrita/index.php")).desc;
  assert.ok(d7 && d8);
  assert.notEqual(d7, d8);
  assert.match(d7, /7\.º ano/);
  assert.match(d8, /8\.º ano/);
});

test("título de disciplina com nome longo não corta o nome nem acaba em reticências", () => {
  const { files } = site();
  const t = meta(html(files, "12-ano/estrutura-organizacao-e-tratamento-de-dados/index.php")).title;
  assert.ok(t.length <= 65, t);
  assert.ok(!t.endsWith("…"), t);
  assert.ok(t.includes("Estrutura, Organização e Tratamento de Dados"), t);
  assert.ok(t.includes("12.º"), t);
});

test("título de tema não repete «de O»: contrai o artigo", () => {
  const { files } = site();
  for (const f of pageFiles(files)) {
    const m = meta(f.content);
    assert.ok(!/\b[Dd]e (O|A|Os|As) /.test(m.h1.join(" ") + (m.desc || "")), `${f.name}: ${m.h1} ${m.desc}`);
  }
});

test("imageSize lê PNG e calcula o tamanho da imagem publicada (reduzida, sem ampliar)", () => {
  assert.deepEqual(imageSize(wide), { width: 1200, height: 600 });
  assert.deepEqual(siteImageSize(wide), { width: 850, height: 425 }); // 850 px de largura máxima
  assert.deepEqual(siteImageSize(small), { width: 400, height: 300 }); // nunca amplia
  assert.deepEqual(siteImageSize(table), { width: 1000, height: 250 }); // tabelas: 1000 px
  assert.equal(imageSize(path.join(TMP, "nao-existe.png")), null);
  const lixo = path.join(TMP, "lixo.png"); fs.writeFileSync(lixo, "isto não é uma imagem");
  assert.equal(imageSize(lixo), null);
});

test("imageSize lê JPEG e WebP", async () => {
  // JPEG: SOI + APP0 + SOF0 (altura 30, largura 50)
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0, 30, 0, 50, 1, 1, 0x11, 0]);
  const jf = path.join(TMP, "a.jpg"); fs.writeFileSync(jf, jpg);
  assert.deepEqual(imageSize(jf), { width: 50, height: 30 });
  // WebP: o sharp gera um real; sem o sharp o teste fica por esta parte
  let sharp; try { sharp = (await import("sharp")).default; } catch { return; }
  for (const [w, h, opts] of [[120, 80, { lossless: true }], [90, 60, { quality: 60 }]]) {
    const wf = path.join(TMP, `w${w}.webp`);
    fs.writeFileSync(wf, await sharp({ create: { width: w, height: h, channels: 3, background: "#fff" } }).webp(opts).toBuffer());
    assert.deepEqual(imageSize(wf), { width: w, height: h });
  }
});

test("todas as <img> das perguntas levem width e height, no tamanho publicado (sem deslocações de layout)", () => {
  const { files } = site();
  const h = html(files, "12-ano/portugues/2025-1-fase/index.php");
  const imgs = [...h.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]).filter((t) => /media\//.test(t));
  assert.equal(imgs.length, 3);
  for (const t of imgs) {
    assert.match(t, /\swidth="\d+"/, t);
    assert.match(t, /\sheight="\d+"/, t);
    assert.match(t, /loading="lazy"/);
  }
  assert.ok(imgs.some((t) => /width="850" height="425"/.test(t)));
  assert.ok(imgs.some((t) => /width="400" height="300"/.test(t)));
  assert.ok(imgs.some((t) => /width="1000" height="250"/.test(t)));
});

test("sitemap: só páginas públicas indexáveis, absolutas e únicas, sem parâmetros nem fragmentos", () => {
  const { files } = site({ bomAluno: true });
  const map = [...html(files, "sitemap.xml").matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert.equal(new Set(map).size, map.length);
  for (const u of map) {
    assert.ok(u.startsWith(O + B), u);
    assert.ok(!/[?#]/.test(u), u);
    assert.ok(u.endsWith("/"), u);
  }
  for (const dir of ["pesquisa", "treino", "conta"]) {
    const h = html(files, `${dir}/index.php`);
    assert.match(h, /<meta name="robots" content="noindex, follow">/, dir);
    assert.ok(!map.includes(`${O}${B}${dir}/`), dir);
  }
  // as ligações para o treino usam fragmento, nunca parâmetros
  const all = pageFiles(files).map((f) => f.content).join("\n").replace(/<link[^>]*>|<script[^>]*>/g, "");
  const treino = [...all.matchAll(/href="([^"]*treino\/[^"]*)"/g)].map((m) => m[1]);
  assert.ok(treino.length > 0);
  for (const u of treino) assert.ok(!/treino\/\?/.test(u) && /treino\/(#|$)/.test(u), u);
  assert.ok(!/href="[^"]*\?[^"]*"/.test(all.replace(/<form[\s\S]*?<\/form>/g, "")), "parâmetros nas ligações");
});

test("ligações internas: sem ligações partidas, temas, provas e disciplinas ligados entre si", () => {
  const { files, audit } = site();
  const a = audit();
  assert.deepEqual(own(a.errors), []);
  const subj = html(files, "9-ano/portugues/index.php");
  assert.match(subj, /href="\/exercicios\/9-ano\/portugues\/tema\/8-ano-compreensao-escrita\/"/);
  assert.match(subj, /href="\/exercicios\/9-ano\/portugues\/2024-1-fase\/"/);
  const tema = html(files, "9-ano/portugues/tema/8-ano-compreensao-escrita/index.php");
  assert.match(tema, /href="\/exercicios\/9-ano\/portugues\/2024-1-fase\/#pergunta-\d+"/);
  assert.match(tema, /href="\/exercicios\/9-ano\/portugues\/"/);
  const prova = html(files, "9-ano/portugues/2024-1-fase/index.php");
  assert.match(prova, /href="\/exercicios\/9-ano\/portugues\/tema\/[^"]+\/"/);
  assert.match(prova, /class="ex-back" href="\/exercicios\/9-ano\/portugues\/"/);
});

test("auditoria: ligação absoluta ao próprio site que não existe é erro", () => {
  const page = (name, body) => ({ name, content: `<!doctype html><html><head><title>${name}</title><link rel="canonical" href="${O}${B}${name.replace(/index\.php$/, "")}"></head><body><h1>${name}</h1>${body}</body></html>` });
  const files = [
    page("index.php", `<a href="${O}${B}a/">a</a><a href="${O}${B}falta/">partida</a><a href="${O}/outro-sitio/">fora</a>`),
    page("a/index.php", `<a href="${B}">início</a>`),
    { name: "sitemap.xml", content: `<urlset><url><loc>${O}${B}</loc></url><url><loc>${O}${B}a/</loc></url></urlset>` },
  ];
  const r = auditSite(files, [], B, O);
  assert.ok(r.errors.some((e) => e.includes(`${B}falta/`)), r.errors.join("\n"));
  assert.ok(!r.errors.some((e) => e.includes("outro-sitio")));
  assert.deepEqual(own(r.errors).filter((e) => !e.includes("falta/")), []);
});

test("auditoria: página indexável que nenhuma outra liga (órfã) é avisada", () => {
  const page = (name, body, noindex = false) => ({ name, content: `<!doctype html><html><head><title>${name}</title><link rel="canonical" href="${O}${B}${name.replace(/index\.php$/, "")}">${noindex ? '<meta name="robots" content="noindex, follow">' : ""}</head><body><h1>${name}</h1>${body}</body></html>` });
  const files = [
    page("index.php", `<a href="${B}a/">a</a>`),
    page("a/index.php", `<a href="${B}">início</a>`),
    page("orfa/index.php", `<a href="${B}">início</a>`),
    page("pesquisa/index.php", "", true), // noindex: não é avisada
    { name: "sitemap.xml", content: `<urlset><url><loc>${O}${B}</loc></url><url><loc>${O}${B}a/</loc></url><url><loc>${O}${B}orfa/</loc></url></urlset>` },
  ];
  const r = auditSite(files, [], B, O);
  assert.ok(r.warnings.some((w) => w.includes("órfã") && w.includes(`${B}orfa/`)), r.warnings.join("\n"));
  assert.ok(!r.warnings.some((w) => w.includes("órfã") && (w.includes(`${B}a/`) || w.includes("pesquisa"))));
});
