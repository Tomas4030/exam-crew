import { test } from "node:test";
import assert from "node:assert/strict";
import { bomAlunoPublished, diffFiles, fileHashes, deleteScript } from "./manifest.ts";

const files = [
  { name: "a/index.php", content: "<h1>A</h1>" },
  { name: "media/ab/ab12.webp", file: "x.png", webp: true },
  { name: "_inc/export-manifest.json", content: "{}" },
];

test("fileHashes: conteúdo por hash, imagens pelo nome, ficheiros únicos de fora", () => {
  const h = fileHashes(files);
  assert.equal(h["media/ab/ab12.webp"], "n:media/ab/ab12.webp");
  assert.match(h["a/index.php"], /^[0-9a-f]{40}$/);
  assert.equal("_inc/export-manifest.json" in h, false);
});

test("diffFiles: só o que mudou e o que desapareceu", () => {
  const now = fileHashes(files);
  const prev = { generatedAt: "x", urls: [], files: { ...now, "a/index.php": "outro", "b/index.php": "1", "_aplicar.php": "z" } };
  assert.deepEqual(diffFiles(now, prev, "/e/"), { changed: ["a/index.php"], removed: ["b/index.php"], full: false });
  assert.deepEqual(diffFiles(now, { ...prev, files: now }, "/e/"), { changed: [], removed: [], full: false });
});

test("diffFiles: referência antiga sem impressões envia tudo e apaga páginas e imagens antigas", () => {
  const now = fileHashes(files);
  const d = diffFiles(now, { generatedAt: "x", urls: ["/e/a/", "/e/old/"] }, "/e/", ["media/k1/f.webp", "media/ab/ab12.webp"]);
  assert.equal(d.full, true);
  assert.deepEqual(d.changed.sort(), Object.keys(now).sort());
  assert.deepEqual(d.removed, ["media/k1/f.webp", "old/index.php"]);
});

test("deleteScript: exige a chave e recusa caminhos para fora da pasta", () => {
  const php = deleteScript("abc123");
  assert.match(php, /hash_equals\(\$token/);
  assert.match(php, /strpos\(\$rel, '\.\.'\) !== false/);
  assert.match(php, /@unlink\(__FILE__\)/);
});

test("diffFiles: remoções que ficaram por aplicar voltam a ser listadas, salvo se o ficheiro voltou", () => {
  const now = fileHashes(files);
  const prev = { generatedAt: "x", urls: [], files: now, unapplied: ["velho/index.php", "a/index.php"] };
  assert.deepEqual(diffFiles(now, prev, "/e/").removed, ["velho/index.php"]);
});

test("deleteScript: confirma que as respostas do Bom Aluno e os dados dos alunos estão fechados à web", () => {
  const php = deleteScript("abc123");
  for (const p of ["_app/paginas.json", "_app/bomaluno/catalogo.json", "_dados/index.html"]) assert.ok(php.includes(`'${p}'`), p);
});

test("bomAlunoPublished: o último envio confirmado trazia o treino", () => {
  assert.equal(bomAlunoPublished(null), false);
  assert.equal(bomAlunoPublished({ generatedAt: "x", urls: [] }), false);
  assert.equal(bomAlunoPublished({ generatedAt: "x", urls: [], files: { "index.php": "1" } }), false);
  assert.equal(bomAlunoPublished({ generatedAt: "x", urls: [], files: { "treino/index.php": "1" } }), true);
});
