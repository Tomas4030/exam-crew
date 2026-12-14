// Side-by-side check of the site image settings (src/lib/siteExport/images.ts) before they reach every image.
// Picks the heaviest images of the current site plus a random sample, encodes them the old way (1100 px WebP)
// and the new way, and writes data/site-compare/index.html to open in a browser.
//   node scripts/site-image-compare.mjs [count=200]
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { encodeForSite, IMAGE_SETTINGS } from "../src/lib/siteExport/images.ts";

const COUNT = Number(process.argv[2]) || 200;
const ROOT = path.join(process.cwd(), "data", "output");
const OUT = path.join(process.cwd(), "data", "site-compare");

const all = [];
for (const d of fs.readdirSync(ROOT, { withFileTypes: true })) {
  const dir = path.join(ROOT, d.name, "assets");
  if (!d.isDirectory() || !fs.existsSync(dir)) continue;
  for (const f of fs.readdirSync(dir, { recursive: true })) {
    if (/\.(png|jpe?g)$/i.test(String(f))) all.push(path.join(dir, String(f)));
  }
}
// Heaviest sources first (they change the most), then a fixed pseudo-random sample of the rest.
const bySize = all.map((f) => ({ f, s: fs.statSync(f).size })).sort((a, b) => b.s - a.s);
const heavy = bySize.slice(0, Math.floor(COUNT / 2)).map((x) => x.f);
let seed = 11;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const rest = bySize.slice(Math.floor(COUNT / 2)).map((x) => x.f).sort(() => rnd() - 0.5).slice(0, COUNT - heavy.length);
const sample = [...heavy, ...rest];

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, "img"), { recursive: true });

const oldWay = async (file) => {
  const r = () => sharp(file).resize({ width: 1100, withoutEnlargement: true });
  const [a, b] = await Promise.all([r().webp({ quality: 75, effort: 6 }).toBuffer(), r().webp({ nearLossless: true, quality: 60, effort: 6 }).toBuffer()]);
  return a.length <= b.length ? a : b;
};

const rows = [];
let oldTotal = 0, newTotal = 0;
for (const [i, file] of sample.entries()) {
  try {
    const [before, after] = await Promise.all([oldWay(file), encodeForSite(file)]);
    const id = String(i + 1).padStart(3, "0");
    fs.writeFileSync(path.join(OUT, "img", `${id}-atual.webp`), before);
    fs.writeFileSync(path.join(OUT, "img", `${id}-novo.webp`), after.buffer);
    oldTotal += before.length;
    newTotal += after.buffer.length;
    rows.push({ id, file: path.relative(ROOT, file), before: before.length, after: after.buffer.length, method: after.method, heavy: i < heavy.length });
    if ((i + 1) % 20 === 0) console.log(`${i + 1}/${sample.length}`);
  } catch (err) {
    console.warn("falhou:", file, err.message);
  }
}

const kb = (n) => `${(n / 1024).toFixed(0)} KB`;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const html = `<!doctype html><html lang="pt"><meta charset="utf-8"><title>Comparação de imagens do site</title>
<style>
body{font:15px/1.5 system-ui,sans-serif;margin:0;background:#f3f6f7;color:#0e2a33}
header{position:sticky;top:0;background:#0e2a33;color:#fff;padding:14px 24px;z-index:2}
header b{color:#7ee0c8}
.row{background:#fff;margin:18px 24px;padding:14px;border-radius:12px;box-shadow:0 2px 8px rgba(0,0,0,.06)}
.row h3{margin:0 0 8px;font-size:14px;font-weight:600}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:14px;align-items:start}
figure{margin:0}figcaption{font-size:13px;color:#4b6470;margin-bottom:6px}
img{max-width:100%;height:auto;border:1px solid #dde5e8;background:#fff;image-rendering:auto}
.tag{display:inline-block;font-size:12px;padding:1px 8px;border-radius:99px;background:#eef3f5;margin-left:6px}
.save{color:#0a7d55;font-weight:700}
</style>
<header>Comparação de ${rows.length} imagens — <b>atual ${kb(oldTotal)} → novo ${kb(newTotal)} (${Math.round((newTotal / oldTotal) * 100)} %)</b>.
Definições novas: ${IMAGE_SETTINGS.maxWidth} px (tabelas/fórmulas ${IMAGE_SETTINGS.textMaxWidth} px), limite ${kb(IMAGE_SETTINGS.capBytes)}, qualidade mínima ${IMAGE_SETTINGS.floor} (${IMAGE_SETTINGS.textFloor} em tabelas), paleta de ${IMAGE_SETTINGS.paletteColours} cores só se igual à vista.
As primeiras ${rows.filter((r) => r.heavy).length} são as mais pesadas (as que mais mudam). Clica numa imagem para a abrir no tamanho real.</header>
${rows.map((r) => `<section class="row"><h3>${r.id} · ${esc(r.file)}<span class="tag">${esc(r.method)}</span>${r.heavy ? '<span class="tag">das mais pesadas</span>' : ""}</h3>
<div class="pair"><figure><figcaption>Atual: ${kb(r.before)}</figcaption><a href="img/${r.id}-atual.webp" target="_blank"><img src="img/${r.id}-atual.webp" loading="lazy" alt=""></a></figure>
<figure><figcaption>Novo: ${kb(r.after)} <span class="save">(${r.after <= r.before ? "−" : "+"}${Math.abs(Math.round((1 - r.after / r.before) * 100))} %)</span></figcaption><a href="img/${r.id}-novo.webp" target="_blank"><img src="img/${r.id}-novo.webp" loading="lazy" alt=""></a></figure></div></section>`).join("\n")}
</html>`;
fs.writeFileSync(path.join(OUT, "index.html"), html);
console.log(`feito: ${rows.length} imagens, atual ${kb(oldTotal)} → novo ${kb(newTotal)} (${Math.round((newTotal / oldTotal) * 100)} %)`);
console.log(path.join(OUT, "index.html"));
