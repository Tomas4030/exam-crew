import crypto from "crypto";
import fs from "fs";
import path from "path";

const CACHE_DIR = path.join(process.cwd(), "data", "site-cache");
// The question column is ~1000 px wide: 1100 px stays sharp there and on most retina phones.
const MAX_WIDTH = 1100;
const QUALITY = 75;
const SETTINGS = `w${MAX_WIDTH}-q${QUALITY}-e6-best`;

/**
 * WebP copy of an exam image (max 1100 px wide), cached by path, size and mtime so later exports reuse it.
 * Encodes it twice, lossy and near-lossless, and keeps the smaller: diagrams and text come out smaller and
 * sharper near-lossless, photos and scans lossy.
 * Returns the file to ship; on failure the original (browsers sniff the format, so it still shows).
 */
async function toWebp(file: string): Promise<string> {
  let st: fs.Stats;
  try { st = fs.statSync(file); } catch { return file; } // deleted meanwhile: nothing to convert
  const key = crypto.createHash("sha1").update(`${file}|${st.size}|${st.mtimeMs}|${SETTINGS}`).digest("hex");
  const out = path.join(CACHE_DIR, `${key}.webp`);
  if (fs.existsSync(out)) return out;
  try {
    // sharp ships with Next.js (image optimisation); loaded lazily so the rest of the app never needs it.
    const sharp = (await import("sharp")).default;
    const tmp = `${out}.${process.pid}.tmp`;
    const resized = () => sharp(file).resize({ width: MAX_WIDTH, withoutEnlargement: true });
    const [lossy, nearLossless] = await Promise.all([
      resized().webp({ quality: QUALITY, effort: 6 }).toBuffer(),
      resized().webp({ nearLossless: true, quality: 60, effort: 6 }).toBuffer(),
    ]);
    fs.writeFileSync(tmp, nearLossless.length < lossy.length ? nearLossless : lossy);
    fs.renameSync(tmp, out);
    return out;
  } catch (err) {
    console.warn("[site-export] WebP conversion failed, shipping the original:", file, err);
    return file;
  }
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
export async function convertImages(files: string[]): Promise<Map<string, string>> {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const todo = [...new Set(files)];
  const result = new Map<string, string>();
  let next = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (next < todo.length) {
      const f = todo[next++];
      result.set(f, await toWebp(f));
    }
  }));
  return result;
}
