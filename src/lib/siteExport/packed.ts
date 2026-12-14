import crypto from "crypto";
import zlib from "zlib";

/**
 * Packed site format (format 1): every page keeps its URL and its index.php, but the index.php is a one-line stub
 * and the page's HTML lives compressed in _app/p/<page path with ~ for />.html.gz. _app/page.php decompresses it, checks it and
 * prints it; the three host includes (head, menu, footer with AdSense) stay real PHP includes. No eval anywhere.
 * The HTML served is byte-identical to the static index.php the exporter used to ship (verified by verifyPacked).
 * _app/ is closed to the web with the same .htaccess as _inc/.
 *
 * Pure module (zlib/crypto only) so it can be tested without the app: see packed.test.mjs.
 */
export const PACK_FORMAT = 1;

export interface PackInput { name: string; content?: string | Buffer; file?: string; webp?: boolean }
export interface PackedFile extends PackInput { /** fingerprint for the incremental export when the bytes are not it */ hash?: string }

const INCLUDES = ["head", "topo", "rodape"] as const;
/** What every packed page starts with (checked again by _app/page.php before printing). */
const DOCTYPE = "<!doctype html>";
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The include line pages carry, and PHP's own rule: "?>" also eats the one newline right after it. */
function includeRe(base: string): RegExp {
  return new RegExp(String.raw`<\?php include \$_SERVER\['DOCUMENT_ROOT'\] \. '${esc(base)}_inc\/(head|topo|rodape)\.php'; \?>(?:\r?\n)?`, "g");
}

/** A page file the format can pack: an index.php whose only PHP is the three host includes, once each. */
export function packable(f: PackInput, base: string): boolean {
  if (typeof f.content !== "string" || !/(^|\/)index\.php$/.test(f.name) || f.name.startsWith("_inc/") || f.name.startsWith("_app/")) return false;
  if (f.content.includes("\u0000")) return false; // NUL is the marker byte
  const found = [...f.content.matchAll(includeRe(base))].map((m) => m[1]);
  const phpTags = (f.content.match(/<\?/g) || []).length;
  const key = pageKey(f.name);
  return f.content.startsWith(DOCTYPE) && phpTags === 3 && found.length === 3 && INCLUDES.every((n) => found.includes(n))
    && /^[a-z0-9_/-]*$/i.test(key) && !key.startsWith("_"); // "_..." is reserved (_inicio, _app)
}

/** "12-ano/matematica-a/2018-1-fase/index.php" → "12-ano/matematica-a/2018-1-fase"; the home page → "". */
export const pageKey = (name: string) => name.replace(/(^|\/)index\.php$/, "");
/**
 * Where a page's HTML is stored: one flat folder (no copy of the site's folder tree, which cost a folder, an inode
 * and a disk block per page). "/" becomes "~" (never in a page path); the home page is "_inicio".
 */
export const gzPath = (key: string) => `_app/p/${key ? key.replace(/\//g, "~") : "_inicio"}.html.gz`;

/** Page HTML with each include replaced by "\0INC:name\0" (what is compressed). */
export function markIncludes(html: string, base: string): string {
  return html.replace(includeRe(base), (_, n: string) => `\u0000INC:${n}\u0000`);
}

/**
 * The stub that replaces a page's index.php. _app/page.php only reads and checks the page (ex_parts); printing and
 * the three includes happen here, at global scope, as in the static page (an include may set or read globals).
 * Answers 503 (not a broken page) while _app/ is missing or older than the page.
 */
export function stubFor(key: string, base: string): string {
  return `<?php $__ex_f = $_SERVER['DOCUMENT_ROOT'] . '${base}_app/page.php'; if (is_file($__ex_f)) { require_once $__ex_f; } if (function_exists('ex_parts')) { foreach (ex_parts('${key}', ${PACK_FORMAT}) as $__ex_x) { if (is_array($__ex_x)) { include $__ex_x[0]; } else { echo $__ex_x; } } } else { http_response_code(503); header('Retry-After: 120'); echo 'Página temporariamente indisponível.'; }\n`;
}

/** _app/page.php: decompress, validate and print a packed page. */
export function rendererPhp(base: string): string {
  return `<?php
// Exercícios: serve as páginas guardadas comprimidas em _app/p/<página com ~ em vez de />.html.gz (formato ${PACK_FORMAT}).
// Sem eval: ex_parts lê e confirma a página (gzip com CRC32 e tamanho, início, marcas) e devolve os pedaços de
// HTML e os includes; o index.php da página escreve-os e faz os includes no âmbito global, como a página estática.
// Se algo falhar responde 503 com Retry-After antes de escrever o que quer que seja (nunca meia página).
if (!defined('EX_PAGE_FORMAT')) {
  define('EX_PAGE_FORMAT', ${PACK_FORMAT});

  function ex_unavailable() {
    if (!headers_sent()) {
      http_response_code(503);
      header('Retry-After: 120');
      header('Content-Type: text/html; charset=utf-8');
    }
    echo 'Página temporariamente indisponível.';
    exit;
  }

  function ex_parts($key, $format) {
    if ($format !== EX_PAGE_FORMAT || !is_string($key) || !preg_match('#^[A-Za-z0-9_/-]*$#', $key) || strpos($key, '..') !== false) ex_unavailable();
    $gz = @file_get_contents(__DIR__ . '/p/' . ($key === '' ? '_inicio' : str_replace('/', '~', $key)) . '.html.gz');
    if ($gz === false || strlen($gz) < 18 || substr($gz, 0, 2) !== "\\x1f\\x8b") ex_unavailable();
    $html = @gzdecode($gz);
    if ($html === false || substr($html, 0, 15) !== '<!doctype html>' || substr_count($html, "\\0INC:") !== 3) ex_unavailable();
    $parts = explode("\\0INC:", $html);
    $out = array($parts[0]);
    for ($i = 1, $n = count($parts); $i < $n; $i++) {
      $end = strpos($parts[$i], "\\0");
      $name = $end === false ? '' : substr($parts[$i], 0, $end);
      if ($name !== 'head' && $name !== 'topo' && $name !== 'rodape') ex_unavailable();
      $out[] = array($_SERVER['DOCUMENT_ROOT'] . '${base}_inc/' . $name . '.php');
      $out[] = substr($parts[$i], $end + 1);
    }
    return $out;
  }
}
`;
}

const sha1 = (s: string | Buffer) => crypto.createHash("sha1").update(s).digest("hex");

/**
 * Pack every packable page: index.php → stub, plus _app/p/<page>/index.html.gz, _app/page.php, _app/.htaccess and
 * _app/paginas.json (sha1 of each page's stored HTML, as decompressed, for the check on the server). Other files pass through unchanged.
 * Gzip hashes are of the HTML, so a zlib update does not make every page look changed.
 */
export function packSite(files: PackInput[], base: string): { files: PackedFile[]; packed: number; kept: string[] } {
  // Order = upload order in the ZIP: _app/ and the compressed pages first, the stubs last, so while a ZIP is being
  // extracted a page never points at a page.php or .gz that has not arrived yet.
  const pagesGz: PackedFile[] = [], others: PackedFile[] = [], stubs: PackedFile[] = [];
  const index: Record<string, string> = {};
  const kept: string[] = [];
  for (const f of files) {
    if (!packable(f, base)) {
      if (typeof f.content === "string" && /(^|\/)index\.php$/.test(f.name) && !f.name.startsWith("_inc/")) kept.push(f.name);
      others.push(f);
      continue;
    }
    const key = pageKey(f.name);
    const marked = markIncludes(f.content as string, base);
    index[key] = sha1(marked);
    pagesGz.push({ name: gzPath(key), content: zlib.gzipSync(marked, { level: 9 }), hash: `html:${index[key]}` });
    stubs.push({ name: f.name, content: stubFor(key, base) });
  }
  const app: PackedFile[] = [
    { name: "_app/.htaccess", content: "Require all denied\n" },
    { name: "_app/page.php", content: rendererPhp(base) },
    { name: "_app/paginas.json", content: JSON.stringify({ formato: PACK_FORMAT, paginas: index }) },
  ];
  return { files: [...app, ...pagesGz, ...others, ...stubs], packed: Object.keys(index).length, kept };
}

/** What the renderer prints for a packed page, given the include files' own output (no PHP needed). */
export function renderPacked(gz: Buffer, includes: Record<string, string>): string {
  const html = zlib.gunzipSync(gz).toString("utf-8");
  return html.replace(/\u0000INC:(head|topo|rodape)\u0000/g, (_, n: string) => includes[n] ?? "");
}

/**
 * Check a packed export against the static pages it replaces: each gz must decompress (CRC) to the marked HTML of
 * its page, each stub must point to its own page, and nothing may be missing. Returns the problems found.
 */
export function verifyPacked(original: PackInput[], packed: PackedFile[], base: string): string[] {
  const errors: string[] = [];
  const byName = new Map(packed.map((f) => [f.name, f]));
  for (const f of original) {
    if (!packable(f, base)) continue;
    const key = pageKey(f.name);
    const stub = byName.get(f.name);
    const gz = byName.get(gzPath(key));
    if (!stub || stub.content !== stubFor(key, base)) errors.push(`stub errado ou em falta: ${f.name}`);
    if (!gz || !Buffer.isBuffer(gz.content)) { errors.push(`página comprimida em falta: ${gzPath(key)}`); continue; }
    let html: string;
    try { html = zlib.gunzipSync(gz.content).toString("utf-8"); } catch { errors.push(`gzip inválido: ${gzPath(key)}`); continue; }
    if (html !== markIncludes(f.content as string, base)) errors.push(`conteúdo diferente do original: ${f.name}`);
    if (html.split("\u0000INC:").length !== 4) errors.push(`marcas de include erradas: ${f.name}`);
    if (!html.startsWith(DOCTYPE)) errors.push(`não começa por ${DOCTYPE}: ${f.name}`);
  }
  for (const n of ["_app/page.php", "_app/.htaccess", "_app/paginas.json"]) if (!byName.has(n)) errors.push(`em falta: ${n}`);
  return errors;
}
