// Local, isolated build of the public site, for audits and tests. Never touches the export baseline or the
// pending export (data/site-export-manifest*.json), never encodes or prunes images and never zips.
//
//   node --import ./scripts/bom-aluno/register.mjs scripts/bom-aluno/build-local.mjs --out <dir> [--estatico]
//        [--base /exercicios/] [--origin https://www.examesnacionais.com.pt] [--bomaluno] [--force]
//        [--identidade <pasta>]   (livros de identidade e âncoras, só lidos; por omissão data/bom-aluno)
//        [--dados-bomaluno <pasta>]   (programas anuais e regras numéricas, só lidos; por omissão data/bom-aluno)
//
// Writes <dir>/<base>/… (document root = <dir>) plus <dir>/_build/audit.json with the audit and the counts, and the
// identity/anchor books this build would keep in <dir>/_build/ (the real ones in data/bom-aluno/ are only read).
// Images: the cached WebP when an export already made one, otherwise the original file (always copied).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : def;
};
const flag = (name) => args.includes(`--${name}`);
const out = opt("out");
if (!out) {
  console.error("uso: build-local.mjs --out <pasta> [--estatico] [--base /exercicios/] [--origin https://…] [--bomaluno] [--force]");
  process.exit(2);
}
const base = opt("base", "/exercicios/");
const origin = opt("origin", "https://www.examesnacionais.com.pt");
const outDir = path.resolve(out);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const inside = (a, d) => { const r = path.relative(d.toLowerCase(), a.toLowerCase()); return r === "" || (!r.startsWith("..") && !path.isAbsolute(r)); };
if (inside(outDir, path.join(repo, "data")) || inside(outDir, path.join(repo, "src"))) {
  console.error("A pasta de saída não pode ficar dentro de data/ nem de src/.");
  process.exit(2);
}
process.chdir(repo);

const { loadSiteData } = await import("../../src/lib/siteExport/model.ts");
const pages = await import("../../src/lib/siteExport/pages.ts");
const { auditSite } = await import("../../src/lib/siteExport/manifest.ts");
const { packSite, verifyPacked, PACK_FORMAT } = await import("../../src/lib/siteExport/packed.ts");
const { cachedWebp } = await import("../../src/lib/siteExport/images.ts");
const { loadIdentity, saveIdentity } = await import("../../src/lib/bomAluno/identity.ts");
const identity = loadIdentity(path.resolve(opt("identidade", path.join(repo, "data", "bom-aluno"))));

const t0 = Date.now();
const data = await loadSiteData();
const { papers, taxonomy, concepts, guides } = data;
const siteOpt = { base, origin, concepts, guides, adClient: "ca-pub-9617133401675015", identity };
if (flag("bomaluno")) siteOpt.bomAluno = true;
let files = pages.buildSite(papers, taxonomy, siteOpt);
if (flag("bomaluno")) {
  const { bomAlunoFiles } = await import("../../src/lib/bomAluno/export.ts");
  const baData = path.resolve(opt("dados-bomaluno", path.join(repo, "data", "bom-aluno")));
  let programs = {};
  try { programs = await (await import("../../src/lib/bomAluno/export.ts")).catalogPrograms(baData); } catch (e) { console.warn("programas:", e.message); }
  let numericRules = {};
  try { numericRules = await (await import("../../src/lib/bomAluno/export.ts")).catalogNumericRules(baData); } catch (e) { console.warn("correção numérica:", e.message); }
  // política de qualidade (Fase K): em simulação devolve null e o catálogo fica igual
  const { activeExclusions } = await import("../../src/lib/questionQuality/policy.ts");
  const ba = bomAlunoFiles(papers, taxonomy, identity, { base, programs, numericRules, qualityExclusions: activeExclusions() });
  for (const w of ba.report.warnings) console.warn("aviso:", w);
  files = [...files, ...ba.files];
  console.log("catálogo:", JSON.stringify(ba.report));
}
const ids = identity.finish();
console.log(`itens: ${ids.added} novos, ${ids.retired} retirados, ${ids.ambiguous} ambíguos`);
const manifest = auditSite(files, papers, base, origin);
manifest.errors.push(...identity.swaps.map((x) => `troca de conteúdo: ${x}`));
if (identity.lostAnchors.length) manifest.warnings.push(`${identity.lostAnchors.length} fragmento(s) publicado(s) deixam de abrir uma pergunta (item retirado da página; ex.: ${identity.lostAnchors.slice(0, 3).join("; ")})`);
if (identity.unmigratedPages.length) manifest.warnings.push(`${identity.unmigratedPages.length} página(s) do livro de âncoras ainda por caminho, sem correspondência nesta construção (página retirada ou renomeada antes da migração: confirmar; ex.: ${identity.unmigratedPages.slice(0, 3).join("; ")})`);
if (identity.changed.length) manifest.warnings.push(`${identity.changed.length} item(ns) mudaram de conteúdo (ex.: ${identity.changed.slice(0, 3).join("; ")})`);
console.log(`auditoria: ${manifest.errors.length} erros, ${manifest.warnings.length} avisos`, JSON.stringify(manifest.counts));
if (manifest.errors.length && !flag("force")) {
  fs.mkdirSync(path.join(outDir, "_build"), { recursive: true });
  fs.writeFileSync(path.join(outDir, "_build", "audit.json"), JSON.stringify(manifest, null, 1));
  console.error("A auditoria encontrou erros (ver _build/audit.json). --force para escrever mesmo assim.");
  process.exit(1);
}
let packedInfo = null;
if (!flag("estatico")) {
  const packed = packSite(files, base);
  const problems = verifyPacked(files, packed.files, base);
  if (problems.length) {
    console.error("páginas comprimidas com problemas:", problems.slice(0, 10));
    process.exit(1);
  }
  files = packed.files;
  packedInfo = { name: "comprimido", version: PACK_FORMAT, packed: packed.packed, static: packed.kept };
} else packedInfo = { name: "estatico", version: 0, packed: 0, static: [] };
manifest.format = packedInfo;

const root = path.join(outDir, base.replace(/^\/|\/$/g, ""));
fs.rmSync(root, { recursive: true, force: true });
let images = 0, fallback = 0;
for (const f of files) {
  const dest = path.join(root, f.name);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (f.file) {
    let src = f.file;
    if (f.webp) {
      const c = cachedWebp(f.file);
      if (c) src = c; else fallback++;
      images++;
    }
    fs.copyFileSync(src, dest); // a copy, never a link: nothing written here may reach data/
  } else fs.writeFileSync(dest, f.content ?? "");
}
fs.mkdirSync(path.join(outDir, "_build"), { recursive: true });
fs.writeFileSync(path.join(outDir, "_build", "audit.json"), JSON.stringify(manifest, null, 1));
fs.writeFileSync(path.join(outDir, "_build", "files.json"), JSON.stringify(files.map((f) => f.name)));
saveIdentity(identity, path.join(outDir, "_build"));
console.log(`escrito: ${files.length} ficheiros em ${root} (${images} imagens, ${fallback} sem WebP em cache) · formato ${packedInfo.name} · ${((Date.now() - t0) / 1000).toFixed(1)} s`);
