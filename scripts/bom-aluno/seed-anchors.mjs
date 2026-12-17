// First anchor book from the published site (contract C2): every published #pergunta-N / #exercicio-N keeps the
// question it opens today. Reads a map of the published anchors (page path → [[anchor, data-qid], …]), builds the
// site with it in memory and writes identidade.json + ancoras.json to --out (never to data/ unless asked with
// --out data/bom-aluno and no books there yet). Also says how many fragments the positional numbering would break.
//
//   node --import ./scripts/bom-aluno/register.mjs scripts/bom-aluno/seed-anchors.mjs --publicado <mapa.json> --out <pasta>
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
const pub = opt("publicado"), out = opt("out");
if (!pub || !out) { console.error("uso: seed-anchors.mjs --publicado <mapa.json> --out <pasta>"); process.exit(2); }
const outDir = path.resolve(out);
if (fs.existsSync(path.join(outDir, "ancoras.json")) || fs.existsSync(path.join(outDir, "identidade.json"))) {
  console.error(`Já existem livros em ${outDir}: não os substituo.`);
  process.exit(1);
}
const base = "/exercicios/";
const { loadSiteData } = await import("../../src/lib/siteExport/model.ts");
const { buildSite } = await import("../../src/lib/siteExport/pages.ts");
const { Identity, seedAnchors, saveIdentity } = await import("../../src/lib/bomAluno/identity.ts");
const { fragmentErrors } = await import("../../src/lib/siteExport/manifest.ts");

const published = JSON.parse(fs.readFileSync(pub, "utf8")).pages;
const { papers, taxonomy, concepts, guides } = await loadSiteData();
const subjectSlug = new Map(papers.map((p) => [p, p.subject.slug]));
const examPath = (p) => `${base}${p.grade}-ano/${subjectSlug.get(p)}/${p.versions[0].slug}/`;
const idn = new Identity();
const seeded = seedAnchors(published, papers, base, examPath, idn);
const opts = { base, origin: "https://www.examesnacionais.com.pt", concepts, guides };
const files = buildSite(papers, taxonomy, { ...opts, identity: idn });
const sum = idn.finish();
const pages = (fs) => fs.filter((f) => typeof f.content === "string" && f.name.endsWith("index.php")).map((f) => [base + f.name.replace(/index\.php$/, ""), f.content]);
const frozenPages = new Map(pages(files));
const positional = new Map(pages(buildSite(papers, taxonomy, opts)));

// published fragment → what it opens with frozen anchors and with the old positional numbering
const BLOCK = /<details class="ex-q" id="([^"]+)"[^>]*data-qid="([^"]+)"/g;
const map = (html) => new Map([...String(html || "").matchAll(BLOCK)].map((m) => [m[1], m[2].slice(m[2].indexOf(":") + 1)]));
let total = 0, keptFrozen = 0, keptPositional = 0, goneFrozen = 0;
const brokenPositional = [];
for (const [url, pg] of Object.entries(published)) {
  const f = map(frozenPages.get(url)), p = map(positional.get(url));
  for (const [a, dq] of pg.anchors) {
    total++;
    const qid = dq.slice(dq.indexOf(":") + 1);
    if (f.get(a) === qid) keptFrozen++; else if (!f.has(a)) goneFrozen++;
    if (p.get(a) === qid) keptPositional++; else brokenPositional.push(`${url}#${a}: ${qid} → ${p.get(a) || "nada"}`);
  }
}
const errs = fragmentErrors([...frozenPages.entries()], base);
saveIdentity(idn, outDir);
const report = { seededPages: seeded.pages, unmatched: seeded.unmatched.length, unmatchedSample: seeded.unmatched.slice(0, 20), items: sum,
  published: total, keptFrozen, goneFrozen, keptPositional, brokenPositional: brokenPositional.length,
  brokenPositionalSample: brokenPositional.slice(0, 30), fragmentErrors: errs };
fs.writeFileSync(path.join(outDir, "relatorio-semente.json"), JSON.stringify({ ...report, brokenPositionalAll: brokenPositional, unmatchedAll: seeded.unmatched }, null, 1));
console.log(JSON.stringify(report, null, 1));
