/**
 * The only HTTP client of the EduQA sync: HTTPS to the official hosts only (every redirect checked too, against
 * SSRF), an honest User-Agent, timeouts, a size limit, limited retries with backoff that honour 429/Retry-After,
 * and conditional requests (ETag / Last-Modified). An ETag is an opaque token here, never taken for a hash.
 */

export const ALLOWED_HOSTS = new Set([
  "eduqa.pt",
  "arquivo-provas.s3.eu-west-1.amazonaws.com",
  "iave.pt",
  "www.iave.pt",
]);

export const USER_AGENT =
  process.env.EDUQA_USER_AGENT || "ExamesNacionais-EduQA-Sync/1.0 (+https://www.examesnacionais.com.pt/)";

export function assertAllowed(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`URL inválido: ${raw}`);
  }
  if (url.protocol !== "https:") throw new Error(`Só HTTPS: ${raw}`);
  if (url.username || url.password || (url.port && url.port !== "443")) throw new Error(`URL não permitido: ${raw}`);
  if (!ALLOWED_HOSTS.has(url.hostname.toLowerCase())) throw new Error(`Origem não autorizada: ${url.hostname}`);
  return url;
}

export interface Validators {
  etag?: string;
  lastModified?: string;
}

export interface FetchResult {
  status: number;
  notModified: boolean;
  url: string;
  etag?: string;
  lastModified?: string;
  contentType?: string;
  body?: Buffer;
}

export interface SafeFetchOptions {
  method?: "GET" | "HEAD";
  validators?: Validators;
  timeoutMs?: number;
  maxBytes?: number;
  retries?: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function retryAfterMs(h: string | null, attempt: number): number {
  const base = 2_000 * 2 ** attempt;
  if (!h) return base;
  const secs = Number(h);
  if (Number.isFinite(secs)) return Math.min(120_000, Math.max(base, secs * 1000));
  const at = Date.parse(h);
  return Number.isFinite(at) ? Math.min(120_000, Math.max(base, at - Date.now())) : base;
}

/** One request, following at most 5 redirects, each to an allowed host. */
async function once(url: string, opts: SafeFetchOptions): Promise<Response & { finalUrl: string }> {
  let current = assertAllowed(url).toString();
  for (let hop = 0; hop <= 5; hop++) {
    const headers: Record<string, string> = { "user-agent": USER_AGENT, accept: "*/*" };
    if (opts.validators?.etag) headers["if-none-match"] = opts.validators.etag;
    if (opts.validators?.lastModified) headers["if-modified-since"] = opts.validators.lastModified;
    const res = await fetch(current, {
      method: opts.method || "GET",
      headers,
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(opts.timeoutMs ?? 60_000),
    });
    if (res.status >= 300 && res.status < 400 && res.status !== 304) {
      const loc = res.headers.get("location");
      await res.body?.cancel().catch(() => undefined);
      if (!loc) throw new Error(`Redirecionamento sem destino: ${current}`);
      current = assertAllowed(new URL(loc, current).toString()).toString();
      continue;
    }
    return Object.assign(res, { finalUrl: current });
  }
  throw new Error(`Demasiados redirecionamentos: ${url}`);
}

async function readLimited(res: Response, maxBytes: number, url: string): Promise<Buffer> {
  const declared = Number(res.headers.get("content-length") || 0);
  if (declared > maxBytes) {
    await res.body?.cancel().catch(() => undefined);
    throw new Error(`Ficheiro demasiado grande (${declared} bytes): ${url}`);
  }
  if (!res.body) return Buffer.alloc(0);
  const chunks: Buffer[] = [];
  let total = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new Error(`Ficheiro demasiado grande (> ${maxBytes} bytes): ${url}`);
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

/** GET/HEAD with the policy above. 304 → notModified; any other non-2xx after the retries throws. */
export async function safeFetch(url: string, opts: SafeFetchOptions = {}): Promise<FetchResult> {
  const retries = opts.retries ?? 2;
  const maxBytes = opts.maxBytes ?? 100 * 1024 * 1024;
  let last: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await once(url, opts);
      const meta = {
        status: res.status,
        url: res.finalUrl,
        etag: res.headers.get("etag") || undefined,
        lastModified: res.headers.get("last-modified") || undefined,
        contentType: res.headers.get("content-type") || undefined,
      };
      if (res.status === 304) return { ...meta, notModified: true };
      if (res.ok) {
        const body = opts.method === "HEAD" ? undefined : await readLimited(res, maxBytes, url);
        return { ...meta, notModified: false, body };
      }
      await res.body?.cancel().catch(() => undefined);
      last = new Error(`HTTP ${res.status} em ${url}`);
      if (res.status !== 429 && res.status < 500) break;
      if (attempt < retries) await sleep(retryAfterMs(res.headers.get("retry-after"), attempt));
    } catch (e) {
      last = e;
      if (e instanceof Error && /não autorizada|Só HTTPS|URL inválido|não permitido|demasiado grande/.test(e.message)) break;
      if (attempt < retries) await sleep(2_000 * 2 ** attempt);
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}

/**
 * A PDF by its bytes, not its name or Content-Type: a server can answer 200 with an HTML error page.
 * Checks the signature and the end-of-file marker (pages can sit in compressed object streams, so they are not
 * counted here; the pipeline reads the PDF properly).
 */
export function pdfProblem(b: Buffer): string | null {
  if (b.length < 1024) return "Ficheiro demasiado pequeno para ser um PDF.";
  if (b.subarray(0, 5).toString("ascii") !== "%PDF-") {
    const head = b.subarray(0, 200).toString("latin1").toLowerCase();
    return head.includes("<html") || head.includes("<!doctype") ? "O servidor devolveu uma página HTML em vez do PDF." : "Sem assinatura %PDF.";
  }
  if (!b.subarray(Math.max(0, b.length - 4096)).toString("latin1").includes("%%EOF")) return "PDF truncado (sem %%EOF).";
  return null;
}
