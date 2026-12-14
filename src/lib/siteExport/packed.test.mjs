// Regression tests for the packed site format (packed.ts). The PHP tests run the real _app/page.php when a PHP
// binary is available (EX_PHP, "php" on the PATH or the local portable copy) and are skipped otherwise.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { spawnSync } from "node:child_process";
import { gzPath, markIncludes, packable, packSite, PACK_FORMAT, pageKey, renderPacked, stubFor, verifyPacked } from "./packed.ts";

const B = "/exercicios/";
const inc = (n) => `<?php include $_SERVER['DOCUMENT_ROOT'] . '${B}_inc/${n}.php'; ?>`;
const page = (title, body) => `<!doctype html>
<html lang="pt">
<head>
<meta charset="utf-8">
<title>${title}</title>
<script type="application/ld+json">{"@type":"BreadcrumbList"}</script>
${inc("head")}
</head>
<body>
${inc("topo")}
<main class="ex" id="conteudo">${body}</main>
${inc("rodape")}
</body>
</html>
`;
const INCLUDES = {
  head: "<?php /* comentário */ ?>\n\t<link rel=\"stylesheet\" href=\"/exercicios/assets/ex.css?v=1\">\n",
  topo: "<?php /* menu */ ?>\n<header>Menu ção</header>\n",
  rodape: "<?php /* rodapé */ ?>\n<footer><ins class=\"adsbygoogle\" data-ad-client=\"ca-pub-x\"></ins></footer>",
};
const FILES = [
  { name: "index.php", content: page("Início", "<h1>Exercícios</h1>") },
  { name: "12-ano/matematica-a/2018-1-fase/index.php", content: page("Exame", '<details class="ex-q" id="pergunta-1"><summary>1</summary><p>$x^2$ &lt; 3 — çã “aspas” não</p></details>') },
  { name: "12-ano/matematica-a/tema/12-ano-probabilidades/index.php", content: page("Tema", "<p>Probabilidades</p>".repeat(2000)) },
  { name: "assets/ex.css", content: "body{}" },
  { name: "media/ab/abcdef.webp", file: "x.webp", webp: true },
];

test("packable: só páginas com exatamente os três includes do site", () => {
  assert.equal(packable(FILES[0], B), true);
  assert.equal(packable(FILES[3], B), false);
  assert.equal(packable({ name: "x/index.php", content: page("x", "<?php echo 1; ?>") }, B), false);
  assert.equal(packable({ name: "x/index.php", content: page("x", "").replace(inc("topo"), "") }, B), false);
  assert.equal(packable({ name: "_inc/head.php", content: "x" }, B), false);
  assert.equal(packable({ name: "x/index.php", content: page("x", "a\u0000b") }, B), false); // NUL is the marker byte
});

test("markIncludes engole a quebra de linha que o PHP come depois de ?>", () => {
  const m = markIncludes(`a${inc("head")}\nb${inc("topo")}\r\nc${inc("rodape")}d`, B);
  assert.equal(m, "a\u0000INC:head\u0000b\u0000INC:topo\u0000c\u0000INC:rodape\u0000d");
});

test("packSite: stub no mesmo URL, gzip em _app/p, ficheiros do _app, resto intacto", () => {
  const { files, packed, kept } = packSite(FILES, B);
  assert.equal(packed, 3);
  assert.deepEqual(kept, []);
  const by = new Map(files.map((f) => [f.name, f]));
  assert.equal(by.get("index.php").content, stubFor("", B));
  assert.equal(by.get("12-ano/matematica-a/2018-1-fase/index.php").content, stubFor("12-ano/matematica-a/2018-1-fase", B));
  assert.ok(Buffer.isBuffer(by.get(gzPath("")).content));
  assert.equal(gzPath("a/b"), "_app/p/a~b.html.gz");
  assert.equal(gzPath(""), "_app/p/_inicio.html.gz");
  assert.match(by.get(gzPath("a".slice(1))).hash, /^html:[0-9a-f]{40}$/);
  assert.equal(by.get("_app/.htaccess").content, "Require all denied\n");
  assert.equal(JSON.parse(by.get("_app/paginas.json").content).formato, PACK_FORMAT);
  assert.equal(by.get("assets/ex.css"), FILES[3]);
  assert.equal(by.get("media/ab/abcdef.webp"), FILES[4]);
  assert.deepEqual(verifyPacked(FILES, files, B), []);
  assert.equal(pageKey("index.php"), "");
});

test("renderPacked devolve a página estática com os includes no sítio", () => {
  const { files } = packSite(FILES, B);
  const gz = files.find((f) => f.name === gzPath("12-ano/matematica-a/2018-1-fase")).content;
  const out = renderPacked(gz, { head: "H", topo: "T", rodape: "R" });
  assert.equal(out, markIncludes(FILES[1].content, B).replace("\u0000INC:head\u0000", "H").replace("\u0000INC:topo\u0000", "T").replace("\u0000INC:rodape\u0000", "R"));
});

test("verifyPacked deteta conteúdo trocado, gzip estragado e stub errado", () => {
  const { files } = packSite(FILES, B);
  const swap = files.map((f) => (f.name === gzPath("") ? { ...f, content: zlib.gzipSync("<!doctype html>outra") } : f));
  assert.match(verifyPacked(FILES, swap, B).join(), /conteúdo diferente/);
  const cut = files.map((f) => (f.name === gzPath("") ? { ...f, content: f.content.subarray(0, 20) } : f));
  assert.match(verifyPacked(FILES, cut, B).join(), /gzip inválido/);
  const stub = files.map((f) => (f.name === "index.php" ? { ...f, content: stubFor("outra", B) } : f));
  assert.match(verifyPacked(FILES, stub, B).join(), /stub errado/);
});

test("o gzip é determinístico (a exportação incremental não reenvia páginas iguais)", () => {
  const a = packSite(FILES, B).files.find((f) => f.name === gzPath("")).content;
  const b = packSite(FILES, B).files.find((f) => f.name === gzPath("")).content;
  assert.ok(a.equals(b));
});

// ---------- the real PHP renderer ----------
function findPhp() {
  for (const c of [process.env.EX_PHP, "php", "C:/Users/miguell/tools/php-8.3/php.exe"]) {
    if (!c) continue;
    const r = spawnSync(c, ["-r", "echo function_exists('gzdecode') ? 'ok' : 'no';"], { encoding: "utf-8" });
    if (r.stdout === "ok") return c;
  }
  return null;
}
const PHP = findPhp();

function site(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ex-packed-"));
  const write = (rel, data) => { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data); };
  for (const [n, c] of Object.entries(INCLUDES)) write(`exercicios/_inc/${n}.php`, c);
  for (const f of files) if (f.content !== undefined) write(`exercicios/${f.name}`, f.content);
  write("run.php", "<?php $_SERVER['DOCUMENT_ROOT'] = $argv[1]; register_shutdown_function(function () { echo \"\\n#STATUS:\" . (int) http_response_code(); }); chdir(dirname($argv[2])); include $argv[2];");
  return root;
}
function run(root, page) {
  const r = spawnSync(PHP, ["-d", "display_errors=stderr", path.join(root, "run.php"), root, path.join(root, "exercicios", page)]);
  const out = r.stdout;
  const i = out.lastIndexOf("\n#STATUS:");
  // CLI: no code set means a normal page (200)
  return { body: out.subarray(0, i), status: Number(out.subarray(i + 9).toString()) || 200, stderr: r.stderr.toString() };
}

test("PHP: cada página comprimida é servida igual byte a byte à estática", { skip: !PHP && "sem PHP" }, () => {
  const stat = site(FILES), pack = site(packSite(FILES, B).files);
  try {
    for (const f of FILES.filter((x) => packable(x, B))) {
      const a = run(stat, f.name), b = run(pack, f.name);
      assert.equal(b.stderr, "", f.name);
      assert.ok(b.body.equals(a.body), `HTML diferente: ${f.name}`);
      assert.ok(b.body.includes("adsbygoogle"));
    }
  } finally { fs.rmSync(stat, { recursive: true, force: true }); fs.rmSync(pack, { recursive: true, force: true }); }
});

test("PHP: gzip estragado, em falta ou de outro formato → 503, nunca meia página", { skip: !PHP && "sem PHP" }, () => {
  const { files } = packSite(FILES, B);
  const key = "12-ano/matematica-a/tema/12-ano-probabilidades";
  const root = site(files);
  try {
    const gz = path.join(root, "exercicios", gzPath(key));
    const good = fs.readFileSync(gz);
    fs.writeFileSync(gz, good.subarray(0, good.length >> 1));
    let r = run(root, `${key}/index.php`);
    assert.equal(r.status, 503);
    assert.match(r.body.toString(), /temporariamente indispon/);
    assert.ok(!r.body.includes("<html"));
    const flipped = Buffer.from(good); flipped[flipped.length - 9] ^= 0xff; // CRC32
    fs.writeFileSync(gz, flipped);
    assert.equal(run(root, `${key}/index.php`).status, 503);
    fs.rmSync(gz);
    assert.equal(run(root, `${key}/index.php`).status, 503);
    fs.writeFileSync(gz, good);
    assert.equal(run(root, `${key}/index.php`).status, 200);
    fs.writeFileSync(path.join(root, "exercicios", key, "index.php"), stubFor(key, B).replace(`, ${PACK_FORMAT})`, `, ${PACK_FORMAT + 1})`));
    assert.equal(run(root, `${key}/index.php`).status, 503);
    fs.rmSync(path.join(root, "exercicios/_app/page.php"));
    r = run(root, "index.php");
    assert.equal(r.status, 503);
    assert.equal(r.stderr, "");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("PHP: o renderizador não usa eval nem executa o conteúdo guardado", { skip: !PHP && "sem PHP" }, () => {
  const evil = [{ name: "x/index.php", content: page("x", "<b><?= 'não' ?></b>".replace("<?=", "&lt;?=")) }];
  const { files } = packSite(evil, B);
  const php = files.find((f) => f.name === "_app/page.php").content;
  assert.ok(!/\beval\s*\(|assert\s*\(|create_function|preg_replace\s*\([^)]*\/e/.test(php));
  const root = site(files);
  try {
    // a stored page carrying PHP-looking text is printed as text
    const gz = path.join(root, "exercicios", gzPath("x"));
    fs.writeFileSync(gz, zlib.gzipSync(markIncludes(page("x", "<?php echo 'EXECUTADO'; ?>"), B)));
    const r = run(root, "x/index.php");
    assert.ok(r.body.includes("<?php echo 'EXECUTADO'; ?>"));
    assert.ok(!r.body.toString().includes(">EXECUTADO"));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("packable: DOCTYPE diferente, BOM ou pasta começada por _ ficam estáticas", () => {
  assert.equal(packable({ name: "x/index.php", content: page("x", "").replace("<!doctype html>", "<!DOCTYPE html>") }, B), false);
  assert.equal(packable({ name: "x/index.php", content: "﻿" + page("x", "") }, B), false);
  assert.equal(packable({ name: "_inicio/index.php", content: page("x", "") }, B), false);
  assert.equal(packable({ name: "a/_b/index.php", content: page("x", "") }, B), true);
});

test("ordem no ZIP: _app/ e .gz antes dos stubs (nunca um stub sem o que precisa)", () => {
  const names = packSite(FILES, B).files.map((f) => f.name);
  const firstStub = names.findIndex((n) => /(^|\/)index\.php$/.test(n));
  assert.ok(names.indexOf("_app/page.php") < firstStub);
  assert.ok(names.filter((n) => n.startsWith("_app/p/")).every((n) => names.indexOf(n) < firstStub));
});

test("PHP: includes no âmbito global, como na página estática (variáveis partilhadas)", { skip: !PHP && "sem PHP" }, () => {
  const inc = { head: "<?php $parts = ['H']; $i = 5; $name = 'x'; $html = 1; $cor = 'azul'; ?>[h]", topo: "<?php global $cor; echo \"[$cor]\"; $GLOBALS['n'] = 7; ?>", rodape: "<?php echo isset($n) ? \"[n=$n]\" : '[sem n]'; ?>" };
  const saved = { ...INCLUDES };
  Object.assign(INCLUDES, inc);
  const stat = site(FILES), pack = site(packSite(FILES, B).files);
  try {
    for (const f of FILES.filter((x) => packable(x, B))) {
      const a = run(stat, f.name), b = run(pack, f.name);
      assert.equal(b.stderr, "", f.name);
      assert.ok(a.body.includes("[azul]") && a.body.includes("[n=7]"));
      assert.ok(b.body.equals(a.body), `HTML diferente: ${f.name}`);
    }
  } finally { Object.assign(INCLUDES, saved); fs.rmSync(stat, { recursive: true, force: true }); fs.rmSync(pack, { recursive: true, force: true }); }
});
