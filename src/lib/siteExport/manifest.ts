import crypto from "crypto";
import fs from "fs";
import path from "path";
import type { Paper } from "./model";
import type { SiteFile } from "./pages";

/** Last export's URL list, kept locally to report added/removed public URLs on the next export. */
const LAST_FILE = path.join(process.cwd(), "data", "site-export-manifest.json");

export interface ExportManifest {
  generatedAt: string;
  counts: { papers: number; questions: number; untagged: number; withoutCriterion: number; pages: number; indexable: number; files: number };
  urls: string[];
  changes: { previous: string | null; added: string[]; removed: string[] };
  errors: string[];
  warnings: string[];
  /** How the pages ship: "comprimido" (packed.ts, _app/page.php) or "estatico" (whole HTML in each index.php). */
  format?: { name: "comprimido" | "estatico"; version: number; packed: number; static: string[] };
}

const META = /<meta\s+name="robots"\s+content="noindex/i;

/**
 * Checks the generated site before it ships: duplicate paths, broken internal links, a <title> and one <h1> per
 * page, canonical = own URL, sitemap only with existing indexable pages. `errors` should stop a publish;
 * `warnings` are for a look.
 */
export function auditSite(files: SiteFile[], papers: Paper[], base: string, origin: string): ExportManifest {
  const errors: string[] = [];
  const warnings: string[] = [];
  const names = new Set<string>();
  for (const f of files) {
    if (names.has(f.name)) errors.push(`caminho repetido: ${f.name}`);
    names.add(f.name);
    if (f.file && !fs.existsSync(f.file)) errors.push(`ficheiro em falta: ${f.name} (${f.file})`);
  }

  // The pages' HTML: audited before packing (packed.ts), so the checks see exactly what the server will print.
  const pages = files.filter((f): f is SiteFile & { content: string } => typeof f.content === "string" && !f.redirect && /(^|\/)index\.php$/.test(f.name) && !f.name.startsWith("_inc/") && !f.name.startsWith("_app/"));
  const urlOf = (name: string) => base + name.replace(/index\.php$/, "");
  const exists = (u: string) => {
    let rel: string;
    try { rel = decodeURI(u.slice(base.length).replace(/[?#].*$/, "")); } catch { return false; } // a malformed path opens nothing
    return rel === "" || rel.endsWith("/") ? names.has(`${rel}index.php`) : names.has(rel);
  };
  const site = origin.replace(/\/$/, "");
  const titles = new Map<string, string>();
  const h1s = new Map<string, string>();
  const indexable: string[] = [];
  const broken = new Map<string, Set<string>>();
  // who links to whom (<a href> between generated pages, absolute links to the site's own origin included)
  const inbound = new Map<string, Set<string>>();

  for (const p of pages) {
    const html = p.content;
    const url = urlOf(p.name);
    const noindex = META.test(html);
    const title = html.match(/<title>([^<]*)<\/title>/)?.[1]?.trim();
    const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/g) || [];
    const canonical = html.match(/<link rel="canonical" href="([^"]*)"/)?.[1];
    if (!title) errors.push(`sem <title>: ${url}`);
    if (h1.length !== 1) errors.push(`${h1.length} <h1>: ${url}`);
    if (!noindex) {
      indexable.push(site + url);
      if (canonical !== site + url) errors.push(`canonical ${canonical} ≠ ${site + url}`);
      const t = title || "";
      if (titles.has(t)) warnings.push(`título repetido "${t}": ${titles.get(t)} e ${url}`);
      else titles.set(t, url);
      const h = h1[0]?.replace(/<[^>]+>/g, "").trim() || "";
      if (h1s.has(h)) warnings.push(`H1 repetido "${h}": ${h1s.get(h)} e ${url}`);
      else h1s.set(h, url);
    }
    for (const m of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
      let u = m[1].replace(/&amp;/g, "&");
      if (u.startsWith(site + base)) u = u.slice(site.length); // an absolute link to the site's own pages is checked like a relative one
      if (!u.startsWith(base) || u.includes("<?")) continue;
      if (m[0].startsWith("href") && /<a\b[^>]*$/.test(String(html).slice(Math.max(0, m.index! - 200), m.index!))) {
        const target = u.replace(/[?#].*$/, "");
        if (target !== url) (inbound.get(target) || inbound.set(target, new Set()).get(target)!).add(url);
      }
      if (!exists(u)) {
        if (!broken.has(u)) broken.set(u, new Set());
        broken.get(u)!.add(url);
      }
    }
  }
  // An indexable page no other page links to (the includes are not in the HTML, so the home is the only one allowed)
  // is only reachable through the sitemap: search engines and students find pages by following links.
  for (const u of indexable.map((x) => x.slice(site.length))) {
    if (u !== base && !inbound.get(u)?.size) warnings.push(`página indexável sem ligação de entrada (órfã): ${u}`);
  }
  for (const [u, from] of broken) errors.push(`link quebrado ${u} (em ${from.size} página(s), ex.: ${[...from][0]})`);
  errors.push(...fragmentErrors(pages.map((p) => [urlOf(p.name), p.content]), base));

  const sitemap = String(files.find((f) => f.name === "sitemap.xml")?.content || "");
  const inMap = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].replace(/&amp;/g, "&"));
  const idx = new Set(indexable);
  for (const u of inMap) if (!idx.has(u)) errors.push(`sitemap com URL que não é página indexável: ${u}`);
  const mapSet = new Set(inMap);
  for (const u of indexable) if (!mapSet.has(u)) warnings.push(`página indexável fora do sitemap: ${u}`);

  let questions = 0, untagged = 0, withoutCriterion = 0;
  for (const p of papers) {
    const e = p.versions[0];
    if (!e) continue;
    for (const q of e.questions) {
      questions++;
      if (!q.topics.length) untagged++;
      if (!q.answer && !q.criterion) withoutCriterion++;
    }
  }

  const urls = pages.map((p) => urlOf(p.name)).sort();
  const prev = readLast();
  const before = new Set(prev?.urls || []);
  // A moved page redirects (301) to its new address: its URL still answers, so it is not lost.
  const now = new Set([...urls, ...files.filter((f) => f.redirect).map((f) => urlOf(f.name))]);
  const removed = prev ? prev.urls.filter((u) => !now.has(u)) : [];
  const added = prev ? urls.filter((u) => !before.has(u)) : [];
  if (removed.length) warnings.push(`${removed.length} URL(s) publicados na exportação anterior deixaram de existir (ver changes.removed)`);
  // A whole grade or subject gone (e.g. a taxonomy without that subject) is small next to 1000+ pages: block it.
  for (const u of removed) {
    if (u.slice(base.length).split("/").filter(Boolean).length <= 2) errors.push(`página de ano/disciplina desapareceu: ${u}`);
  }
  if (prev && prev.urls.length && removed.length > prev.urls.length * 0.1) {
    errors.push(`${removed.length} de ${prev.urls.length} URLs desapareceram face à exportação anterior: confirma a taxonomia e os exames antes de publicar`);
  }

  return {
    generatedAt: new Date().toISOString(),
    counts: {
      papers: papers.length, questions, untagged, withoutCriterion,
      pages: pages.length, indexable: indexable.length, files: files.length,
    },
    urls,
    changes: { previous: prev?.generatedAt || null, added, removed },
    errors,
    warnings,
  };
}

/**
 * Fragments of the question anchors (#pergunta-N, #exercicio-N), checked by identity and not only by page: each one
 * must open an element of its page, and a link from a question to another page's question (the topic page's link
 * to the exam) must open that same question (same data-qid). A fragment that opens another item is the silent swap
 * the frozen anchors (bomAluno/identity.ts) exist to prevent: it stops the export.
 */
export function fragmentErrors(pages: [string, string][], base: string): string[] {
  // A question runs from its <details class="ex-q"> to the next one (it can hold other <details> inside).
  const BLOCK = /<details class="ex-q" id="([^"]+)"[^>]*data-qid="([^"]+)"[^>]*>([\s\S]*?)(?=<details class="ex-q"|<\/ol>|$)/g;
  const ids = new Map<string, Map<string, string>>();
  for (const [url, html] of pages) {
    const m = new Map<string, string>();
    for (const b of html.matchAll(BLOCK)) m.set(b[1], b[2]);
    ids.set(url, m);
  }
  const errors: string[] = [];
  let missing = 0, swapped = 0;
  const check = (from: string, href: string, qid: string | null) => {
    const h = href.replace(/&amp;/g, "&");
    const hash = h.indexOf("#");
    if (hash < 0) return;
    let frag: string;
    try { frag = decodeURIComponent(h.slice(hash + 1)); } catch { if (missing++ < 20) errors.push(`fragmento mal codificado: ${h} (em ${from})`); return; }
    if (!/^(pergunta|exercicio)-\d+$/.test(frag)) return;
    const target = hash === 0 ? from : h.slice(0, hash).replace(/\?.*$/, "");
    if (!target.startsWith(base)) return;
    const there = ids.get(target)?.get(frag);
    if (there === undefined) {
      if (missing++ < 20) errors.push(`fragmento sem destino: ${target}#${frag} (em ${from})`);
    } else if (qid && target !== from && there !== qid) {
      if (swapped++ < 20) errors.push(`fragmento ${target}#${frag} abre outro item (${there}) em vez de ${qid} (em ${from})`);
    }
  };
  for (const [url, html] of pages) {
    const inBlocks: [number, number, string][] = [];
    for (const b of html.matchAll(BLOCK)) inBlocks.push([b.index!, b.index! + b[0].length, b[2]]);
    for (const m of html.matchAll(/href="([^"]*#[^"]*)"/g)) {
      const blk = inBlocks.find(([a, z]) => m.index! > a && m.index! < z);
      check(url, m[1], blk ? blk[2] : null);
    }
  }
  if (missing > 20) errors.push(`fragmento sem destino: mais ${missing - 20}`);
  if (swapped > 20) errors.push(`fragmento que abre outro item: mais ${swapped - 20}`);
  return errors;
}

function readLast(): { generatedAt: string; urls: string[] } | null {
  try {
    const j = JSON.parse(fs.readFileSync(LAST_FILE, "utf-8"));
    return Array.isArray(j.urls) ? j : null;
  } catch {
    return null;
  }
}

/** Remember this export's URLs (only for an export without errors). */
export function saveManifest(m: ExportManifest): void {
  fs.mkdirSync(path.dirname(LAST_FILE), { recursive: true });
  const tmp = `${LAST_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ generatedAt: m.generatedAt, counts: m.counts, urls: m.urls }, null, 1));
  fs.renameSync(tmp, LAST_FILE);
}

// ---------- incremental export ----------
/** Export waiting for the user to say it reached the server; only then it becomes the baseline (LAST_FILE). */
const PENDING_FILE = path.join(process.cwd(), "data", "site-export-manifest.pending.json");
/** One-off files of an export: never compared, never listed for deletion. */
const ONE_OFF = new Set(["_aplicar.php", "_apagar.txt", "_inc/export-manifest.json"]);

/**
 * A fingerprint per shipped file. Images are named by their content and settings (images.ts mediaName), so the
 * name is their fingerprint; everything else is hashed.
 */
export function fileHashes(files: SiteFile[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of files) {
    if (ONE_OFF.has(f.name)) continue;
    if (f.hash) out[f.name] = f.hash;
    else if (f.webp && f.file) out[f.name] = `n:${f.name}`;
    else if (f.file) out[f.name] = crypto.createHash("sha1").update(fs.readFileSync(f.file)).digest("hex");
    else out[f.name] = crypto.createHash("sha1").update(f.content ?? "").digest("hex");
  }
  return out;
}

export interface Baseline {
  generatedAt: string;
  urls: string[];
  files?: Record<string, string>;
  /** Files to delete that the user said were not deleted on the server yet: listed again by the next export. */
  unapplied?: string[];
}

/** The last export confirmed as sent to the server. */
export function readBaseline(): Baseline | null {
  return readLast() as Baseline | null;
}

/** Did the last confirmed export carry the Bom Aluno (treino/)? */
export function bomAlunoPublished(prev: Baseline | null): boolean {
  return !!prev?.files && "treino/index.php" in prev.files;
}

/**
 * What the server lacks compared with the baseline: new or changed files to ship and files to delete.
 * `legacy` lists names an old baseline without fingerprints may still have on the server (old image layout).
 */
export function diffFiles(now: Record<string, string>, prev: Baseline | null, base: string, legacy: string[] = []): { changed: string[]; removed: string[]; full: boolean } {
  if (!prev?.files) {
    // No fingerprints yet: ship everything; delete the old pages and the old image names that are not shipped now.
    const removed = new Set<string>();
    for (const u of prev?.urls || []) {
      const name = `${u.slice(base.length)}index.php`;
      if (!(name in now)) removed.add(name);
    }
    for (const n of legacy) if (!(n in now)) removed.add(n);
    return { changed: Object.keys(now), removed: [...removed].sort(), full: true };
  }
  const changed = Object.keys(now).filter((n) => prev.files![n] !== now[n]);
  const gone = [...Object.keys(prev.files), ...(prev.unapplied || [])].filter((n) => !(n in now) && !ONE_OFF.has(n));
  const removed = [...new Set(gone)].sort();
  return { changed, removed, full: false };
}

/** Keep this export as pending: it becomes the baseline only through confirmPending(). */
export function savePending(m: ExportManifest, files: Record<string, string>, removed: string[]): void {
  fs.mkdirSync(path.dirname(PENDING_FILE), { recursive: true });
  const tmp = `${PENDING_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ generatedAt: m.generatedAt, counts: m.counts, urls: m.urls, files, removed }));
  fs.renameSync(tmp, PENDING_FILE);
}

/** A new export started: an older one waiting for confirmation is no longer what goes to the server. */
export function clearPending(): void {
  try { fs.unlinkSync(PENDING_FILE); } catch { /* none */ }
}

/**
 * The user sent the last export to the server: it becomes the baseline of the next one. `applied` says whether
 * _aplicar.php was run; if not, its files to delete are kept and listed again by the next export.
 */
export function confirmPending(applied: boolean): { generatedAt: string; files: number; unapplied: number } | null {
  let j: Baseline & { removed?: string[] };
  try { j = JSON.parse(fs.readFileSync(PENDING_FILE, "utf-8")); } catch { return null; }
  if (!Array.isArray(j.urls) || !j.files) return null;
  const unapplied = applied ? [] : j.removed || [];
  const tmp = `${LAST_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ generatedAt: j.generatedAt, counts: (j as { counts?: unknown }).counts, urls: j.urls, files: j.files, unapplied }));
  fs.renameSync(tmp, LAST_FILE);
  fs.unlinkSync(PENDING_FILE);
  return { generatedAt: j.generatedAt, files: Object.keys(j.files).length, unapplied: unapplied.length };
}

export function pendingExport(): { generatedAt: string; removed: number } | null {
  try { const j = JSON.parse(fs.readFileSync(PENDING_FILE, "utf-8")); return { generatedAt: String(j.generatedAt), removed: Array.isArray(j.removed) ? j.removed.length : 0 }; } catch { return null; }
}

/**
 * PHP run once after an upload: deletes the files listed in _apagar.txt (inside its own folder only), then checks
 * the packed pages (each _app/p/<página>.html.gz decompresses, matches the sha1 in _app/paginas.json and has its
 * stub) and that _app/ is closed to the web; then deletes itself and the list.
 */
export function deleteScript(token: string): string {
  return `<?php
// Apaga os ficheiros que a exportação deixou de ter (lista em _apagar.txt), só dentro desta pasta.
// Abre-o uma vez com a chave das instruções; no fim apaga-se a si próprio e à lista.
header('Content-Type: text/plain; charset=utf-8');
header('X-Robots-Tag: noindex');
$token = '${token}';
if (!isset($_GET['t']) || !hash_equals($token, (string) $_GET['t'])) { http_response_code(403); exit("Chave errada.\\n"); }
$root = realpath(__DIR__);
$list = @file(__DIR__ . '/_apagar.txt', FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES);
if ($list === false) { @unlink(__FILE__); exit("Não encontrei _apagar.txt.\\n"); }
@set_time_limit(300);
$ok = 0; $fail = 0; $dirs = array();
foreach ($list as $rel) {
  $rel = trim($rel);
  if ($rel === '' || !preg_match('#^[A-Za-z0-9_./~-]+$#', $rel) || strpos($rel, '..') !== false || $rel[0] === '/') { $fail++; echo "ignorado: $rel\\n"; continue; }
  $f = realpath($root . '/' . $rel);
  if ($f === false || !is_file($f)) continue; // já não existe
  if (strpos($f, $root . DIRECTORY_SEPARATOR) !== 0) { $fail++; echo "fora da pasta: $rel\\n"; continue; }
  if (@unlink($f)) { $ok++; $dirs[dirname($f)] = true; } else { $fail++; echo "não consegui apagar: $rel\\n"; }
}
// Pastas que ficaram vazias, das mais fundas para cima (rmdir só apaga pastas vazias).
$dirs = array_keys($dirs);
usort($dirs, function ($a, $b) { return strlen($b) - strlen($a); });
foreach ($dirs as $d) {
  while ($d !== $root && strpos($d, $root . DIRECTORY_SEPARATOR) === 0 && @rmdir($d)) $d = dirname($d);
}
echo "Apagados: $ok. Falhas: $fail.\\n";

// Páginas comprimidas (formato do _app/page.php): cada uma descomprime, bate com a impressão digital e tem o stub.
$idx = @json_decode((string) @file_get_contents(__DIR__ . '/_app/paginas.json'), true);
if (is_array($idx) && isset($idx['paginas']) && is_array($idx['paginas'])) {
  $n = 0; $bad = array();
  foreach ($idx['paginas'] as $key => $sha) {
    $n++;
    $key = (string) $key;
    $label = $key === '' ? '(página inicial)' : $key;
    if (!preg_match('#^[A-Za-z0-9_/-]*$#', $key) || strpos($key, '..') !== false) { $bad[] = $label . ' (nome inválido)'; continue; }
    $dir = $key === '' ? '' : $key . '/';
    $gz = @file_get_contents(__DIR__ . '/_app/p/' . ($key === '' ? '_inicio' : str_replace('/', '~', $key)) . '.html.gz');
    $html = $gz === false ? false : @gzdecode($gz);
    if ($html === false) { $bad[] = $label . ' (página comprimida em falta ou estragada)'; continue; }
    if (sha1($html) !== $sha) { $bad[] = $label . ' (conteúdo diferente do exportado)'; continue; }
    $stub = @file_get_contents(__DIR__ . '/' . $dir . 'index.php');
    if ($stub === false || strpos($stub, "ex_parts('" . $key . "', ") === false) $bad[] = $label . ' (index.php não é o desta exportação)';
  }
  echo "Páginas verificadas: $n. Com problemas: " . count($bad) . ".\\n";
  foreach (array_slice($bad, 0, 30) as $b) echo "  - $b\\n";
  if (count($bad) > 30) echo "  … e mais " . (count($bad) - 30) . "\\n";
  // _app/ tem de estar fechado à web (como _inc/). Pedido HEAD curto, sem seguir redirecionamentos.
  $https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') || (isset($_SERVER['HTTP_X_FORWARDED_PROTO']) && $_SERVER['HTTP_X_FORWARDED_PROTO'] === 'https');
  $site = ($https ? 'https' : 'http') . '://' . $_SERVER['HTTP_HOST'] . rtrim(dirname($_SERVER['SCRIPT_NAME']), '/');
  $ctx = stream_context_create(array('http' => array('method' => 'HEAD', 'timeout' => 5, 'follow_location' => 0, 'ignore_errors' => true)));
  // Com o Bom Aluno: as respostas certas (_app/bomaluno/) e os dados dos alunos (_dados/) também têm de estar fechados.
  $closed = array('_app/' => '_app/paginas.json');
  if (is_file(__DIR__ . '/_app/bomaluno/catalogo.json')) $closed['_app/bomaluno/'] = '_app/bomaluno/catalogo.json';
  if (is_dir(__DIR__ . '/_dados')) {
    if (!is_file(__DIR__ . '/_dados/.htaccess')) @file_put_contents(__DIR__ . '/_dados/.htaccess', "Require all denied\\n<IfModule !mod_authz_core.c>\\nDeny from all\\n</IfModule>\\n");
    if (!is_file(__DIR__ . '/_dados/index.html')) @file_put_contents(__DIR__ . '/_dados/index.html', '');
    $closed['_dados/'] = '_dados/index.html';
  }
  foreach ($closed as $name => $probe) {
    $url = $site . '/' . $probe;
    $headers = @get_headers($url, false, $ctx);
    $code = ($headers && preg_match('#^HTTP/\\S+\\s+(\\d{3})#', $headers[0], $m)) ? (int) $m[1] : 0;
    if ($code === 401 || $code === 403 || $code === 404 || $code === 500) echo "Acesso direto a $name: bloqueado ($code).\\n";
    elseif ($code >= 200 && $code < 300) echo "Acesso direto a $name: ABERTO ($code). Confirma que o .htaccess de $name está no servidor.\\n";
    else echo "Acesso direto a $name: inconclusivo" . ($code ? " ($code)" : '') . ". Abre " . $url . " no browser: deve dar 403.\\n";
  }
}
@unlink(__DIR__ . '/_apagar.txt');
@unlink(__FILE__);
`;
}
