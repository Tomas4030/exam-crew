import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";

const CACHE_DIR = path.join(process.cwd(), "data", "site-cache");

/**
 * Site image settings (v2). Changing any of them renames every image (the name carries them), so browsers and the
 * incremental export never keep an image made with the old ones.
 *  - 850 px wide: the question column is ~1000 px; 850 stays readable there and on phones.
 *  - Tables, formulas and schemes keep 1000 px and a higher quality floor: small text must stay legible.
 *  - Few-colour images (diagrams, tables, text) may become a 16-colour lossless palette, only if it is visually
 *    the same: in colour (RGB), on average (paletteMaxDiff) and in every 16×16 block (paletteMaxBlockDiff, so a
 *    thin line or two legend colours merging is caught).
 *  - Images still above CAP_BYTES lose quality step by step, never below the floor.
 */
export const IMAGE_SETTINGS = {
  maxWidth: 850,
  textMaxWidth: 1000,
  quality: 75,
  capBytes: 60_000,
  floor: 50,
  textFloor: 60,
  paletteColours: 16,
  paletteMaxDiff: 2.5,
  paletteMaxBlockDiff: 12,
};
/** Bump when encodeForSite changes in a way the numbers above do not show: every image is re-encoded and re-sent. */
const ENCODER = 3;
const S = IMAGE_SETTINGS;
/** Images whose small text must stay legible: tables, formulas, schemes, documents and texts (by the crop's name). */
const TEXTY = /tabela|table|formul|equa|esquema|quadro|grafico|gr[aá]fico|chart|texto|text|doc|documento|excerto|fonte|mapa/i;
const SETTINGS = `e${ENCODER}-${JSON.stringify(S)}-${TEXTY.source}`;

// Source hash per file (path|size|mtime): the image name is its content plus the settings.
const hashMemo = new Map<string, string>();

/**
 * The name an exam image ships with: "ab/abcdef0123456789.webp" from its bytes and the settings, so the same image
 * in two exams (versão 1 and 2, repeated documents) is one file, and an unchanged image keeps its name.
 */
export function mediaName(file: string): string {
  let st: fs.Stats;
  try { st = fs.statSync(file); } catch { return `x/${crypto.createHash("sha1").update(file).digest("hex").slice(0, 20)}${path.extname(file)}`; }
  const k = `${file}|${st.size}|${st.mtimeMs}`;
  let h = hashMemo.get(k);
  if (!h) {
    h = crypto.createHash("sha1").update(fs.readFileSync(file)).update(SETTINGS).digest("hex").slice(0, 20);
    hashMemo.set(k, h);
  }
  const ext = /\.(png|jpe?g)$/i.test(file) ? ".webp" : path.extname(file).toLowerCase();
  return `${h.slice(0, 2)}/${h}${ext}`;
}

export interface Encoded { buffer: Buffer; method: string; width: number }

/**
 * How different two images of the same size look, in RGB (on white): the mean absolute difference (0–255) over the
 * whole image and the worst mean over 16×16 blocks, so a local loss is not diluted by large white areas.
 */
async function colourDiff(sharp: typeof import("sharp"), a: Buffer, b: Buffer): Promise<{ mean: number; block: number }> {
  const raw = (x: Buffer) => sharp(x).flatten({ background: "#ffffff" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const [ra, rb] = await Promise.all([raw(a), raw(b)]);
  const { width, height } = ra.info;
  if (ra.data.length !== rb.data.length || rb.info.width !== width) return { mean: 255, block: 255 };
  const B = 16, bw = Math.ceil(width / B), bh = Math.ceil(height / B);
  const sums = new Float64Array(bw * bh), counts = new Uint32Array(bw * bh);
  let total = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      const d = (Math.abs(ra.data[i] - rb.data[i]) + Math.abs(ra.data[i + 1] - rb.data[i + 1]) + Math.abs(ra.data[i + 2] - rb.data[i + 2])) / 3;
      total += d;
      const k = Math.floor(y / B) * bw + Math.floor(x / B);
      sums[k] += d;
      counts[k]++;
    }
  }
  let block = 0;
  for (let k = 0; k < sums.length; k++) if (counts[k]) block = Math.max(block, sums[k] / counts[k]);
  return { mean: total / (width * height), block };
}

/** The site encoding of one image (see IMAGE_SETTINGS): the smallest candidate that keeps it legible. */
export async function encodeForSite(file: string): Promise<Encoded> {
  const sharp = (await import("sharp")).default;
  const texty = TEXTY.test(path.basename(file));
  const maxW = texty ? S.textMaxWidth : S.maxWidth;
  const floor = texty ? S.textFloor : S.floor;
  const base = await sharp(file).resize({ width: maxW, withoutEnlargement: true }).png().toBuffer();
  const meta = await sharp(base).metadata();
  const width = meta.width || maxW;
  const img = () => sharp(base);
  const cands: { buffer: Buffer; method: string }[] = [];
  const [lossy, near] = await Promise.all([
    img().webp({ quality: S.quality, effort: 6 }).toBuffer(),
    img().webp({ nearLossless: true, quality: 60, effort: 6 }).toBuffer(),
  ]);
  cands.push({ buffer: lossy, method: `lossy q${S.quality}` }, { buffer: near, method: "near-lossless" });
  const stats = await img().stats();
  if (stats.entropy < 3) {
    const pal = await img().png({ palette: true, colours: S.paletteColours, compressionLevel: 9, dither: 0 }).toBuffer();
    const diff = await colourDiff(sharp, base, pal);
    if (diff.mean <= S.paletteMaxDiff && diff.block <= S.paletteMaxBlockDiff) {
      cands.push({ buffer: await sharp(pal).webp({ lossless: true, effort: 6 }).toBuffer(), method: `palette ${S.paletteColours} (diff ${diff.mean.toFixed(2)}, bloco ${diff.block.toFixed(1)})` });
    }
  }
  let best = cands.reduce((x, y) => (y.buffer.length < x.buffer.length ? y : x));
  // Still heavy (photos, scans): lower the quality step by step, never below the floor.
  for (let q = S.quality - 10; best.buffer.length > S.capBytes && q >= floor; q -= 5) {
    const b = await img().webp({ quality: q, effort: 6 }).toBuffer();
    if (b.length < best.buffer.length) best = { buffer: b, method: `lossy q${q} (limite)` };
  }
  return { ...best, width };
}

/**
 * WebP copy of an exam image for the site (encodeForSite), cached by path, size, mtime and settings so later
 * exports reuse it. Returns the file to ship; on failure the original (browsers sniff the format, so it still shows).
 */
function cachePath(file: string): string | null {
  let st: fs.Stats;
  try { st = fs.statSync(file); } catch { return null; } // deleted meanwhile: nothing to convert
  const key = crypto.createHash("sha1").update(`${file}|${st.size}|${st.mtimeMs}|${SETTINGS}`).digest("hex");
  return path.join(CACHE_DIR, `${key}.webp`);
}

/** The cached WebP of an image if an export already made it; null otherwise. Read-only: never encodes or writes. */
export function cachedWebp(file: string): string | null {
  const out = cachePath(file);
  return out && fs.existsSync(out) ? out : null;
}

/** Images of the list without a cached WebP yet (what an export would have to encode before its ZIP starts). */
export function uncachedImages(files: string[]): string[] {
  return [...new Set(files)].filter((f) => {
    const out = cachePath(f);
    return out !== null && !fs.existsSync(out);
  });
}

// Conversions in progress, shared by every request and hot reload: one image is never encoded twice at once.
const g = globalThis as unknown as { __exWebpInflight?: Map<string, Promise<string>>; __exImagePrep?: ImagePrep };
const inflight = (g.__exWebpInflight ||= new Map());

async function toWebp(file: string): Promise<string> {
  const out = cachePath(file);
  if (!out) return file;
  if (fs.existsSync(out)) return out;
  const running = inflight.get(out);
  if (running) return running;
  const job = (async () => {
    try {
      const { buffer } = await encodeForSite(file);
      const tmp = `${out}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
      fs.writeFileSync(tmp, buffer);
      fs.renameSync(tmp, out);
      return out;
    } catch (err) {
      console.warn("[site-export] WebP conversion failed, shipping the original:", file, err);
      return file;
    } finally {
      inflight.delete(out);
    }
  })();
  inflight.set(out, job);
  return job;
}

export interface ImagePrep { total: number; done: number; failed: number; startedAt: number; finishedAt?: number }

/**
 * Encode the images an export is missing, in the background, with most of the CPU. One preparation at a time:
 * a second call while one runs returns its progress. The export page polls this instead of hanging the download.
 */
export function prepareImages(files: string[]): ImagePrep {
  const cur = g.__exImagePrep;
  if (cur && !cur.finishedAt) return cur;
  const todo = uncachedImages(files);
  const prep: ImagePrep = { total: todo.length, done: 0, failed: 0, startedAt: Date.now() };
  g.__exImagePrep = prep;
  const workers = Math.max(4, os.cpus().length - 4);
  console.log(`[site-export] a preparar ${todo.length} imagens com ${workers} processos em paralelo`);
  void convertImages(todo, workers, (f, out) => { prep.done++; if (out === f) prep.failed++; })
    .catch((err) => console.error("[site-export] preparação das imagens falhou:", err))
    .finally(() => {
      prep.finishedAt = Date.now();
      console.log(`[site-export] imagens preparadas: ${prep.done} (${prep.failed} falharam) em ${((prep.finishedAt - prep.startedAt) / 60000).toFixed(1)} min`);
    });
  return prep;
}

export function imagePrepStatus(): ImagePrep | null {
  return g.__exImagePrep || null;
}

/**
 * Compress a finished exam's images for the public site right away, in the background, so they are never
 * stored only as heavy PNGs waiting for an export. Exams are done one after another (each with 4 workers)
 * so a batch of 10 finishing together does not saturate the CPU; the export reuses the cached WebP files.
 * The original PNGs stay as the masters: the preview, quiz and reprocessing read them.
 */
export function compressExamImagesInBackground(jobId: string): void {
  const g = globalThis as unknown as { __exImageChain?: Promise<void> };
  g.__exImageChain = (g.__exImageChain || Promise.resolve()).then(async () => {
    try {
      const { siteImagesOf } = await import("./model");
      const files = await siteImagesOf(jobId);
      if (!files.length) return;
      const t = Date.now();
      await convertImages(files);
      console.log(`[site-export] ${jobId}: ${files.length} imagens comprimidas para WebP em ${((Date.now() - t) / 1000).toFixed(1)} s`);
    } catch (err) {
      console.warn(`[site-export] ${jobId}: compressão automática das imagens falhou (a exportação volta a tentar):`, err);
    }
  });
}

/**
 * After a full export: delete cached WebP files no exam uses any more (deleted or reprocessed exams,
 * old settings), so the cache stays the size of the site. Only touches *.webp inside data/site-cache.
 */
export function pruneCache(used: Iterable<string>): { removed: number; bytes: number } {
  const keep = new Set([...used].map((f) => path.resolve(f)));
  let removed = 0, bytes = 0;
  for (const e of fs.readdirSync(CACHE_DIR, { withFileTypes: true })) {
    if (!e.isFile() || !e.name.endsWith(".webp")) continue;
    const f = path.join(CACHE_DIR, e.name);
    if (keep.has(path.resolve(f))) continue;
    try { bytes += fs.statSync(f).size; fs.unlinkSync(f); removed++; } catch { /* in use or gone: next export */ }
  }
  return { removed, bytes };
}

/** Convert every image (4 at a time); returns original path → file to ship. */
export async function convertImages(files: string[], workers = 4, onDone?: (file: string, out: string) => void): Promise<Map<string, string>> {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const todo = [...new Set(files)];
  const result = new Map<string, string>();
  let next = 0;
  await Promise.all(Array.from({ length: workers }, async () => {
    while (next < todo.length) {
      const f = todo[next++];
      const out = await toWebp(f);
      result.set(f, out);
      onDone?.(f, out);
    }
  }));
  return result;
}

// ---------- sizes (width and height attributes: the browser reserves the room before the image loads) ----------
const sizeMemo = new Map<string, { width: number; height: number } | null>();

/** Pixel size of a PNG, JPEG, WebP or GIF from its header; null when the file is missing or not one of them. */
export function imageSize(file: string): { width: number; height: number } | null {
  let fd: number | undefined;
  try {
    fd = fs.openSync(file, "r");
    const head = Buffer.alloc(64 * 1024);
    const n = fs.readSync(fd, head, 0, head.length, 0);
    const b = head.subarray(0, n);
    const ok = (w: number, h: number) => (w > 0 && h > 0 ? { width: w, height: h } : null);
    if (b.length >= 24 && b.readUInt32BE(0) === 0x89504e47 && b.toString("latin1", 12, 16) === "IHDR") return ok(b.readUInt32BE(16), b.readUInt32BE(20));
    if (b.length >= 10 && b.toString("latin1", 0, 3) === "GIF") return ok(b.readUInt16LE(6), b.readUInt16LE(8));
    if (b.length >= 30 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") {
      const kind = b.toString("latin1", 12, 16);
      if (kind === "VP8 ") return ok(b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff);
      if (kind === "VP8L") { const v = b.readUInt32LE(21); return ok((v & 0x3fff) + 1, ((v >> 14) & 0x3fff) + 1); }
      if (kind === "VP8X") return ok(1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3));
      return null;
    }
    if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
      for (let i = 2; i + 9 < b.length;) {
        if (b[i] !== 0xff) { i++; continue; }
        const m = b[i + 1];
        if (m === 0xff) { i++; continue; }
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return ok(b.readUInt16BE(i + 7), b.readUInt16BE(i + 5));
        if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) { i += 2; continue; }
        i += 2 + b.readUInt16BE(i + 2);
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch { /* ignore */ }
  }
}

/**
 * Size of the image as the site ships it (encodeForSite: at most 850 px wide, 1000 for tables and formulas, never
 * enlarged), worked out from the original so the page does not depend on whether the WebP is already cached.
 * Height is rounded as the encoder does, so the aspect ratio is kept to a pixel.
 */
export function siteImageSize(file: string): { width: number; height: number } | null {
  let st: fs.Stats;
  try { st = fs.statSync(file); } catch { return null; }
  const k = `${file}|${st.size}|${st.mtimeMs}`;
  if (sizeMemo.has(k)) return sizeMemo.get(k)!;
  const s = imageSize(file);
  let out = s;
  if (s && /\.(png|jpe?g)$/i.test(file)) {
    const maxW = TEXTY.test(path.basename(file)) ? S.textMaxWidth : S.maxWidth;
    if (s.width > maxW) out = { width: maxW, height: Math.max(1, Math.round((s.height * maxW) / s.width)) };
  }
  sizeMemo.set(k, out);
  return out;
}
