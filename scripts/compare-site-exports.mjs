// Compares two exported site ZIPs (the old static format and the packed one) the way the server will run them.
//   node scripts/compare-site-exports.mjs <estatico.zip> <comprimido.zip> [php.exe]
// Extracts both, counts files, folders (inodes) and disk use, checks that every non-page file is identical, serves
// both with PHP's built-in server and compares every page byte by byte, timing each request (time, CPU, memory),
// then runs the packed export's _aplicar.php check. Writes <comprimido>.relatorio.json next to the packed ZIP.
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const [staticZip, packedZip, phpArg] = process.argv.slice(2);
if (!staticZip || !packedZip) { console.error("uso: node scripts/compare-site-exports.mjs <estatico.zip> <comprimido.zip> [php]"); process.exit(2); }
const PHP = phpArg || process.env.EX_PHP || "php";
const work = fs.mkdtempSync(path.join(os.tmpdir(), "ex-compare-"));
const sha1 = (b) => crypto.createHash("sha1").update(b).digest("hex");
const MB = (n) => +(n / 1e6).toFixed(1);

function extract(zip, name) {
  const dir = path.join(work, name);
  fs.mkdirSync(dir);
  // Windows: its own bsdtar (reads ZIPs and C:\ paths), not a GNU tar from Git Bash on the PATH.
  const tar = process.platform === "win32" ? path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe") : "tar";
  const r = spawnSync(tar, ["-xf", path.resolve(zip), "-C", dir]);
  if (r.status !== 0) throw new Error(`não consegui extrair ${zip}: ${r.stderr}`);
  return dir;
}

function walk(root) {
  const files = new Map(); let dirs = 0;
  const go = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { dirs++; go(p); } else files.set(path.relative(root, p).split(path.sep).join("/"), fs.statSync(p).size);
    }
  };
  go(root);
  return { files, dirs };
}

function stats(root) {
  const { files, dirs } = walk(root);
  let bytes = 0, disk4k = 0;
  const parts = {};
  for (const [rel, size] of files) {
    bytes += size; disk4k += Math.ceil(size / 4096) * 4096;
    const k = rel.startsWith("media/") ? "imagens" : rel.startsWith("_app/p/") ? "páginas comprimidas (.gz)" : /(^|\/)index\.php$/.test(rel) ? "index.php" : "outros";
    parts[k] = parts[k] || { ficheiros: 0, MB: 0 };
    parts[k].ficheiros++; parts[k].MB += size / 1e6;
  }
  for (const p of Object.values(parts)) p.MB = +p.MB.toFixed(1);
  return { ficheiros: files.size, pastas: dirs, inodes: files.size + dirs, MB: MB(bytes), disco_blocos_4KB_MB: MB(disk4k), partes: parts, files };
}

const rootOf = (dir) => path.join(dir, fs.readdirSync(dir).find((n) => fs.statSync(path.join(dir, n)).isDirectory()));
const S = extract(staticZip, "estatico"), P = extract(packedZip, "comprimido");
const sRoot = rootOf(S), pRoot = rootOf(P);
const base = "/" + path.basename(sRoot) + "/";
const s = stats(sRoot), p = stats(pRoot);

// Every file that is not a page, the one-off scripts or the packed format's own must be byte-identical.
const ONE_OFF = new Set(["_aplicar.php", "_apagar.txt", "_inc/export-manifest.json"]);
const notPage = (rel) => !/(^|\/)index\.php$/.test(rel) && !rel.startsWith("_app/") && !ONE_OFF.has(rel);
const diffOther = [];
for (const [rel] of s.files) if (notPage(rel) && (!p.files.has(rel) || sha1(fs.readFileSync(path.join(sRoot, rel))) !== sha1(fs.readFileSync(path.join(pRoot, rel))))) diffOther.push(rel);
for (const [rel] of p.files) if (notPage(rel) && !s.files.has(rel)) diffOther.push(rel);
const pages = [...s.files.keys()].filter((r) => /(^|\/)index\.php$/.test(r) && !r.startsWith("_inc/")).sort();
const missingStubs = pages.filter((r) => !p.files.has(r));
const media = [...s.files.keys()].filter((r) => r.startsWith("media/"));
const mediaHashes = new Set(media.map((r) => sha1(fs.readFileSync(path.join(pRoot, r)))));

// ---------- serve both and compare every page ----------
const ROUTER = path.join(work, "router.php");
fs.writeFileSync(ROUTER, `<?php
$uri = urldecode(parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH));
$file = $_SERVER['DOCUMENT_ROOT'] . $uri;
if (substr($uri, -1) !== '/' || !is_file($file . 'index.php')) return false;
$t = hrtime(true); $r = getrusage();
register_shutdown_function(function () use ($t, $r, $uri) {
  $e = getrusage();
  $cpu = ($e['ru_utime.tv_sec'] - $r['ru_utime.tv_sec']) * 1e3 + ($e['ru_utime.tv_usec'] - $r['ru_utime.tv_usec']) / 1e3
       + ($e['ru_stime.tv_sec'] - $r['ru_stime.tv_sec']) * 1e3 + ($e['ru_stime.tv_usec'] - $r['ru_stime.tv_usec']) / 1e3;
  file_put_contents(getenv('EX_LOG'), sprintf("%s\\t%.3f\\t%d\\t%.3f\\n", $uri, (hrtime(true) - $t) / 1e6, memory_get_peak_usage(true), $cpu), FILE_APPEND);
});
chdir($file);
include $file . 'index.php';
return true;
`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const q = (arr, f) => { const x = [...arr].sort((a, b) => a - b); return x.length ? x[Math.floor(f * (x.length - 1))] : 0; };

async function serve(docroot, port, fn) {
  const log = path.join(work, `log-${port}.tsv`);
  const proc = spawn(PHP, ["-d", "opcache.enable=1", "-d", "opcache.enable_cli=1", "-d", "memory_limit=128M", "-S", `127.0.0.1:${port}`, "-t", docroot, ROUTER], { env: { ...process.env, EX_LOG: log }, stdio: "ignore" });
  await sleep(1500);
  try { return await fn(`http://127.0.0.1:${port}`, log); } finally { proc.kill(); await sleep(300); }
}

const urls = pages.map((r) => base + r.replace(/index\.php$/, ""));
const bodies = new Map();
const timing = {};
for (const [name, dir, port] of [["estatico", S, 8731], ["comprimido", P, 8732]]) {
  timing[name] = await serve(dir, port, async (origin, log) => {
    for (const u of urls.slice(0, 60)) await fetch(origin + u).then((r) => r.arrayBuffer()); // warm-up
    fs.writeFileSync(log, "");
    const lat = []; let errors = 0, different = 0; const examples = [];
    for (let round = 0; round < 2; round++) {
      for (const u of urls) {
        const t = performance.now();
        const r = await fetch(origin + u);
        const b = Buffer.from(await r.arrayBuffer());
        lat.push(performance.now() - t);
        if (r.status !== 200) errors++;
        if (round === 0) {
          if (name === "estatico") bodies.set(u, b);
          else if (!b.equals(bodies.get(u))) { different++; if (examples.length < 5) examples.push(u); }
        }
      }
    }
    const rows = fs.readFileSync(log, "utf-8").trim().split("\n").map((l) => l.split("\t"));
    const php = rows.map((r) => +r[1]), mem = rows.map((r) => +r[2]), cpu = rows.map((r) => +r[3]);
    return {
      pedidos: lat.length, erros: errors, paginas_diferentes: different, exemplos: examples,
      http_ms: { p50: +q(lat, 0.5).toFixed(2), p95: +q(lat, 0.95).toFixed(2), max: +q(lat, 1).toFixed(1) },
      php_ms: { p50: +q(php, 0.5).toFixed(2), p95: +q(php, 0.95).toFixed(2), max: +q(php, 1).toFixed(1) },
      cpu_ms_por_pagina: +(cpu.reduce((a, b) => a + b, 0) / cpu.length).toFixed(3),
      memoria_pico_MB: +(Math.max(...mem) / 1048576).toFixed(1),
    };
  });
  console.log(name, JSON.stringify(timing[name]));
}

// ---------- content and SEO, on the pages the packed site served ----------
let exercises = 0, titles = 0, canonicals = 0, jsonld = 0, descriptions = 0, ads = 0;
for (const [u, b] of bodies) {
  const h = b.toString("utf-8");
  if (/\/(19|20)\d\d[^/]*\/$/.test(u)) exercises += (h.match(/<details class="ex-q"/g) || []).length;
  if (/<title>[^<]+<\/title>/.test(h)) titles++;
  if (/<link rel="canonical" href="[^"]+">/.test(h)) canonicals++;
  if (h.includes('<script type="application/ld+json">')) jsonld++;
  if (/<meta name="description" content="[^"]+">/.test(h)) descriptions++;
  if (h.includes("adsbygoogle") || h.includes("pagead2.googlesyndication.com")) ads++;
}
const sitemap = fs.readFileSync(path.join(pRoot, "sitemap.xml"), "utf-8");
const inMap = [...sitemap.matchAll(/<loc>[^<]*?(\/[^<]*)<\/loc>/g)].map((m) => new URL(m[0].replace(/<\/?loc>/g, "")).pathname);
const mapMissing = inMap.filter((u) => !bodies.has(u));

// ---------- the packed export's own check (_aplicar.php) ----------
const token = (fs.readFileSync(path.join(P, "INSTRUCOES-envio.txt"), "utf-8").match(/_aplicar\.php\?t=([0-9a-f]{32})/) || [])[1];
let aplicar = "sem chave nas instruções";
if (token) {
  aplicar = await serve(P, 8733, async (origin) => (await fetch(`${origin}${base}_aplicar.php?t=${token}`)).text());
}

const report = {
  gerado: new Date().toISOString(),
  estatico: { ...s, files: undefined },
  comprimido: { ...p, files: undefined },
  reducao: { MB: +(s.MB - p.MB).toFixed(1), percentagem: +((1 - p.MB / s.MB) * 100).toFixed(1), disco_percentagem: +((1 - p.disco_blocos_4KB_MB / s.disco_blocos_4KB_MB) * 100).toFixed(1) },
  integridade: {
    paginas: pages.length, stubs_em_falta: missingStubs.length, outros_ficheiros_diferentes: diffOther,
    imagens: media.length, imagens_distintas: mediaHashes.size, exercicios_nas_paginas_de_exame: exercises,
  },
  seo: { titulos: titles, canonicals, descricoes: descriptions, json_ld: jsonld, paginas_com_adsense: ads, sitemap_urls: inMap.length, sitemap_sem_pagina: mapMissing.slice(0, 10) },
  desempenho: timing,
  aplicar_php: aplicar.trim(),
};
const out = packedZip.replace(/\.zip$/i, "") + ".relatorio.json";
fs.writeFileSync(out, JSON.stringify(report, null, 1));
console.log(JSON.stringify({ ...report, desempenho: undefined }, null, 1));
console.log("relatório:", out);
fs.rmSync(work, { recursive: true, force: true });
