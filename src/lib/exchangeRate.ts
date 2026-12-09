export interface UsdEurRate {
  rate: number;
  date: string;
  source: string;
}

const CACHE_TTL_MS = 60 * 60 * 1000;
const RATE_URL = 'https://api.frankfurter.dev/v2/providers/ecb/rate/usd/eur';

let cachedRate: { value: UsdEurRate; expiresAt: number } | null = null;
let pendingRequest: Promise<UsdEurRate | null> | null = null;

/** Fetch the ECB reference rate through Frankfurter, cached for one hour per server process. */
export async function getUsdToEurRate(): Promise<UsdEurRate | null> {
  if (cachedRate && cachedRate.expiresAt > Date.now()) return cachedRate.value;
  if (pendingRequest) return pendingRequest;

  pendingRequest = (async () => {
    try {
      const response = await fetch(RATE_URL, {
        next: { revalidate: 60 * 60 },
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) return null;

      const data: unknown = await response.json();
      if (!data || typeof data !== 'object') return null;
      const result = data as { base?: unknown; quote?: unknown; rate?: unknown; date?: unknown };
      if (
        result.base !== 'USD' ||
        result.quote !== 'EUR' ||
        typeof result.rate !== 'number' ||
        !Number.isFinite(result.rate) ||
        result.rate <= 0 ||
        typeof result.date !== 'string'
      ) {
        return null;
      }

      const value: UsdEurRate = {
        rate: result.rate,
        date: result.date,
        source: 'ECB via Frankfurter',
      };
      cachedRate = { value, expiresAt: Date.now() + CACHE_TTL_MS };
      return value;
    } catch {
      return null;
    } finally {
      pendingRequest = null;
    }
  })();

  return pendingRequest;
}
