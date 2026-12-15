import { fetchJson, ProviderError } from "@/lib/providers/http";

/**
 * Read-only CoinGecko market catalog + chart service for Patok's Crypto workspace.
 *
 * NOTE ON SHARED PROVIDER CONFIG
 * `lib/providers/coingecko.ts` keeps its `cgBaseUrl()` / `cgHeaders()` helpers
 * private. Until those are exported (or moved to a shared read-only provider
 * config module), this file resolves the same base URL and header contract
 * locally from the existing COINGECKO_API_PLAN / COINGECKO_API_KEY env vars.
 * The key never leaves the server and is never logged or returned to clients.
 */

export const COINGECKO_ATTRIBUTION = "Data by CoinGecko API";
export const COINGECKO_ATTRIBUTION_URL = "https://www.coingecko.com/en/api";

export const CRYPTO_SOL_ID = "solana";
export const CRYPTO_TOP_N = 20;
/** One stable bulk request: top 250 by market cap, so a rank change by SOL still stays in the same payload. */
export const CRYPTO_MARKETS_PAGE_SIZE = 250;
/** 1 markets entry + at most 21 catalog assets * 6 ranges = 127; 160 leaves headroom while staying bounded. */
export const CRYPTO_CACHE_MAX_KEYS = 160;

export const CRYPTO_MARKETS_ENDPOINT = `/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=${CRYPTO_MARKETS_PAGE_SIZE}&page=1&sparkline=true&price_change_percentage=1h%2C24h%2C7d&precision=full`;

export const CRYPTO_CHART_RANGES = [
  { key: "24h", label: "24H", days: "1", description: "24 hours" },
  { key: "7d", label: "7D", days: "7", description: "7 days" },
  { key: "30d", label: "1M", days: "30", description: "1 month" },
  { key: "90d", label: "3M", days: "90", description: "3 months" },
  { key: "1y", label: "1Y", days: "365", description: "1 year" },
  { key: "max", label: "Max", days: "max", description: "Maximum available history", requiresPaidPlan: true },
] as const;

export type CryptoRange = (typeof CRYPTO_CHART_RANGES)[number]["key"];

const TTL = {
  markets: 45_000,
  marketsStale: 30 * 60_000,
  chart: 5 * 60_000,
  chartStale: 6 * 60 * 60_000,
} as const;

const MARKETS_CACHE_KEY = "markets:v1:usd:top20+sol";

// ---------------------------------------------------------------------------
// Provider request config (mirrors the private helpers in lib/providers/coingecko.ts)
// ---------------------------------------------------------------------------

type CoinGeckoEnv = {
  COINGECKO_API_KEY?: string;
  COINGECKO_API_PLAN?: string;
};

export type CoinGeckoRequestConfig = {
  plan: "demo" | "pro";
  baseUrl: string;
  headers: Record<string, string>;
  /** CoinGecko's `days=max` range is only enabled for paid plans; the public/demo plan gets an explicit unsupported answer. */
  maxRangeSupported: boolean;
};

export function resolveCoinGeckoRequestConfig(
  env: CoinGeckoEnv = {
    COINGECKO_API_KEY: process.env.COINGECKO_API_KEY,
    COINGECKO_API_PLAN: process.env.COINGECKO_API_PLAN,
  },
): CoinGeckoRequestConfig {
  const plan = (env.COINGECKO_API_PLAN ?? "demo").trim().toLowerCase() === "pro" ? "pro" : "demo";
  const key = typeof env.COINGECKO_API_KEY === "string" ? env.COINGECKO_API_KEY.trim() : "";
  const headers: Record<string, string> = {};
  if (key) {
    if (plan === "pro") headers["x-cg-pro-api-key"] = key;
    else headers["x-cg-demo-api-key"] = key;
  }
  return {
    plan,
    baseUrl: plan === "pro" ? "https://pro-api.coingecko.com/api/v3" : "https://api.coingecko.com/api/v3",
    headers,
    maxRangeSupported: plan === "pro",
  };
}

// ---------------------------------------------------------------------------
// Normalisation: every missing or malformed field becomes null, never a fabricated number.
// ---------------------------------------------------------------------------

export type CryptoMarketAsset = {
  id: string;
  symbol: string;
  name: string;
  /** Whitelisted https CoinGecko image URL, or null when the provider sent an unusable URL. */
  imageUrl: string | null;
  rank: number | null;
  priceUsd: number | null;
  change1hPct: number | null;
  change24hPct: number | null;
  change7dPct: number | null;
  volume24hUsd: number | null;
  marketCapUsd: number | null;
  fdvUsd: number | null;
  high24hUsd: number | null;
  low24hUsd: number | null;
  circulatingSupply: number | null;
  totalSupply: number | null;
  maxSupply: number | null;
  lastUpdated: string | null;
  sparkline7d: number[];
  /** True only when SOL was preserved from the same bulk response but sits outside the top 20. */
  pinned: boolean;
};

const COINGECKO_IMAGE_HOSTS = new Set(["coin-images.coingecko.com", "assets.coingecko.com"]);

/**
 * Only accept real CoinGecko-hosted https image URLs (PNG/JPEG/WEBP, as returned by CoinGecko).
 * Never accept data URLs, http, credentials, custom ports, or lookalike hosts.
 */
export function sanitizeCoinGeckoImageUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (!raw || raw.length > 512) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  if (url.port) return null;
  if (!COINGECKO_IMAGE_HOSTS.has(url.hostname.toLowerCase())) return null;
  if (!/\.(png|jpe?g|webp)$/i.test(url.pathname)) return null;
  return url.toString();
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function positiveNumber(value: unknown): number | null {
  const n = finiteNumber(value);
  return n !== null && n > 0 ? n : null;
}

function nonNegativeNumber(value: unknown): number | null {
  const n = finiteNumber(value);
  return n !== null && n >= 0 ? n : null;
}

function positiveInteger(value: unknown): number | null {
  const n = finiteNumber(value);
  return n !== null && Number.isInteger(n) && n > 0 ? n : null;
}

function cleanText(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text || text.length > maxLength) return null;
  return text;
}

function lowerSlug(value: unknown, maxLength: number): string | null {
  const text = cleanText(value, maxLength);
  if (!text) return null;
  return /^[a-z0-9][a-z0-9._-]*$/i.test(text) ? text.toLowerCase() : null;
}

function isoDateOrNull(value: unknown): string | null {
  const text = cleanText(value, 64);
  if (!text) return null;
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? text : null;
}

function sparklineFrom(value: unknown): number[] {
  if (!value || typeof value !== "object") return [];
  const price = (value as { price?: unknown }).price;
  if (!Array.isArray(price)) return [];
  const out: number[] = [];
  for (const item of price.slice(0, 2_000)) {
    const n = positiveNumber(item);
    if (n !== null) out.push(n);
  }
  return out;
}

export function normalizeMarketRow(raw: unknown): CryptoMarketAsset | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  const id = lowerSlug(row.id, 80);
  const symbol = cleanText(row.symbol, 32);
  const name = cleanText(row.name, 120);
  if (!id || !symbol || !name) return null;
  return {
    id,
    symbol: symbol.toUpperCase(),
    name,
    imageUrl: sanitizeCoinGeckoImageUrl(row.image),
    rank: positiveInteger(row.market_cap_rank),
    priceUsd: positiveNumber(row.current_price),
    change1hPct: finiteNumber(row.price_change_percentage_1h_in_currency),
    change24hPct:
      finiteNumber(row.price_change_percentage_24h_in_currency) ?? finiteNumber(row.price_change_percentage_24h),
    change7dPct: finiteNumber(row.price_change_percentage_7d_in_currency),
    volume24hUsd: nonNegativeNumber(row.total_volume),
    marketCapUsd: nonNegativeNumber(row.market_cap),
    fdvUsd: nonNegativeNumber(row.fully_diluted_valuation),
    high24hUsd: positiveNumber(row.high_24h),
    low24hUsd: positiveNumber(row.low_24h),
    circulatingSupply: nonNegativeNumber(row.circulating_supply),
    totalSupply: nonNegativeNumber(row.total_supply),
    maxSupply: nonNegativeNumber(row.max_supply),
    lastUpdated: isoDateOrNull(row.last_updated),
    sparkline7d: sparklineFrom(row.sparkline_in_7d),
    pinned: false,
  };
}

export type CryptoCatalog = {
  assets: CryptoMarketAsset[];
  topN: number;
  solIncluded: boolean;
  solPinned: boolean;
};

/**
 * Turns one `/coins/markets` bulk response into the visible catalog:
 * the top 20 ranked assets, plus SOL from that same response when it has
 * dropped outside the top 20 (pinned first, keeping its real rank).
 */
export function buildCryptoCatalog(raw: unknown): CryptoCatalog {
  if (!Array.isArray(raw)) {
    throw new ProviderError("INVALID_PAYLOAD", "CoinGecko coins/markets did not return an array.");
  }
  const normalized: CryptoMarketAsset[] = [];
  const seen = new Set<string>();
  for (const row of raw) {
    const asset = normalizeMarketRow(row);
    if (!asset || seen.has(asset.id)) continue;
    seen.add(asset.id);
    normalized.push(asset);
  }
  const top = normalized.slice(0, CRYPTO_TOP_N).map((asset) => ({ ...asset, pinned: false }));
  if (top.length === 0) {
    throw new ProviderError("INVALID_PAYLOAD", "CoinGecko returned no usable market rows.");
  }
  const sol = normalized.find((asset) => asset.id === CRYPTO_SOL_ID) ?? null;
  const solInTop = top.some((asset) => asset.id === CRYPTO_SOL_ID);
  let assets = top;
  let solPinned = false;
  if (sol && !solInTop) {
    assets = [{ ...sol, pinned: true }, ...top];
    solPinned = true;
  }
  return { assets, topN: CRYPTO_TOP_N, solIncluded: Boolean(sol), solPinned };
}

// ---------------------------------------------------------------------------
// Chart parsing: exact timestamp join between prices and total_volumes.
// ---------------------------------------------------------------------------

export type CryptoChartPoint = {
  t: number;
  price: number;
  /** Exact-timestamp total volume; null when CoinGecko did not report that timestamp. Rendered as "—". */
  volume: number | null;
};

/**
 * Left-joins price timestamps to total_volumes by exact timestamp equality.
 * No interpolation, nearest-timestamp matching or synthetic points.
 */
export function joinChartPricesAndVolumes(pricesRaw: unknown, volumesRaw: unknown): CryptoChartPoint[] {
  const volumes = new Map<number, number>();
  if (Array.isArray(volumesRaw)) {
    for (const pair of volumesRaw) {
      if (!Array.isArray(pair) || pair.length < 2) continue;
      const [t, v] = pair;
      if (typeof t !== "number" || !Number.isFinite(t)) continue;
      if (typeof v !== "number" || !Number.isFinite(v) || v < 0) continue;
      volumes.set(t, v);
    }
  }
  const prices = new Map<number, number>();
  if (Array.isArray(pricesRaw)) {
    for (const pair of pricesRaw) {
      if (!Array.isArray(pair) || pair.length < 2) continue;
      const [t, p] = pair;
      if (typeof t !== "number" || !Number.isFinite(t)) continue;
      if (typeof p !== "number" || !Number.isFinite(p) || p <= 0) continue;
      prices.set(t, p);
    }
  }
  return [...prices.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([t, price]) => ({
      t,
      price,
      volume: volumes.has(t) ? volumes.get(t)! : null,
    }));
}

export function parseMarketChartPayload(raw: unknown): CryptoChartPoint[] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new ProviderError("INVALID_PAYLOAD", "CoinGecko market_chart did not return an object.");
  }
  const obj = raw as Record<string, unknown>;
  const points = joinChartPricesAndVolumes(obj.prices, obj.total_volumes);
  if (points.length < 2) {
    throw new ProviderError("INVALID_PAYLOAD", "CoinGecko market_chart returned fewer than 2 usable price points.");
  }
  return points;
}

export function parseCryptoRange(value: unknown): CryptoRange | null {
  if (typeof value !== "string") return null;
  const key = value.trim().toLowerCase();
  const match = CRYPTO_CHART_RANGES.find((range) => range.key === key);
  return match ? match.key : null;
}

export function chartRangeSpec(range: CryptoRange): (typeof CRYPTO_CHART_RANGES)[number] {
  return CRYPTO_CHART_RANGES.find((item) => item.key === range)!;
}

// ---------------------------------------------------------------------------
// Provider fetches
// ---------------------------------------------------------------------------

type ChartCacheValue = {
  points: CryptoChartPoint[];
  source: "CoinGecko /coins/{id}/market_chart";
  endpoint: string;
};

async function fetchCoinGeckoMarkets(): Promise<CryptoCatalog> {
  const config = resolveCoinGeckoRequestConfig();
  const raw = await fetchJson(`${config.baseUrl}${CRYPTO_MARKETS_ENDPOINT}`, {
    label: "CoinGecko coins/markets",
    headers: config.headers,
    timeoutMs: 15_000,
    retries: 0,
  });
  return buildCryptoCatalog(raw);
}

async function fetchCoinGeckoMarketChart(coinId: string, range: CryptoRange): Promise<ChartCacheValue> {
  const config = resolveCoinGeckoRequestConfig();
  const spec = chartRangeSpec(range);
  const endpoint = `/coins/${encodeURIComponent(coinId)}/market_chart?vs_currency=usd&days=${encodeURIComponent(spec.days)}`;
  const raw = await fetchJson(`${config.baseUrl}${endpoint}`, {
    label: `CoinGecko market_chart ${coinId}`,
    headers: config.headers,
    timeoutMs: 15_000,
    retries: 0,
  });
  return {
    points: parseMarketChartPayload(raw),
    source: "CoinGecko /coins/{id}/market_chart",
    endpoint,
  };
}

// ---------------------------------------------------------------------------
// Bounded LRU cache with TTL, in-flight coalescing and stale fallback.
// ---------------------------------------------------------------------------

export type CryptoSourceIssue = {
  code: string;
  message: string;
  retryAfterSeconds: number | null;
};

type CacheResult<T> = {
  value: T;
  fetchedAt: number;
  stale: boolean;
  error: CryptoSourceIssue | null;
};

type CacheEntry = { value: unknown; fetchedAt: number };
type CryptoCacheState = {
  entries: Map<string, CacheEntry>;
  inflight: Map<string, Promise<CacheResult<unknown>>>;
};

const CACHE_STATE_KEY = Symbol.for("patok.crypto-market.cache.v1");

function cacheState(): CryptoCacheState {
  const g = globalThis as unknown as Record<symbol, CryptoCacheState | undefined>;
  if (!g[CACHE_STATE_KEY]) {
    g[CACHE_STATE_KEY] = { entries: new Map(), inflight: new Map() };
  }
  return g[CACHE_STATE_KEY]!;
}

function retryAfterSecondsFromMs(retryAfterMs: number | undefined): number | null {
  if (retryAfterMs === undefined || !Number.isFinite(retryAfterMs)) return null;
  return Math.max(1, Math.ceil(retryAfterMs / 1000));
}

function toSourceIssue(err: unknown): CryptoSourceIssue {
  if (err instanceof ProviderError) {
    const retryAfterSeconds = retryAfterSecondsFromMs(err.retryAfterMs);
    if (err.code === "HTTP_429") {
      return {
        code: err.code,
        message: retryAfterSeconds
          ? `CoinGecko rate limit reached (HTTP 429). Retry in about ${retryAfterSeconds}s.`
          : "CoinGecko rate limit reached (HTTP 429).",
        retryAfterSeconds,
      };
    }
    if (err.code === "TIMEOUT") {
      return { code: err.code, message: "CoinGecko did not respond in time.", retryAfterSeconds };
    }
    return { code: err.code, message: err.message, retryAfterSeconds };
  }
  if (err instanceof Error) {
    const rawCode = (err as unknown as { code?: unknown }).code;
    const code = typeof rawCode === "string" ? rawCode : "PROVIDER_ERROR";
    return { code, message: err.message, retryAfterSeconds: null };
  }
  return { code: "PROVIDER_ERROR", message: "Provider request failed.", retryAfterSeconds: null };
}

function touchEntry(state: CryptoCacheState, key: string, entry: CacheEntry): void {
  state.entries.delete(key);
  state.entries.set(key, entry);
}

function writeEntry(state: CryptoCacheState, key: string, entry: CacheEntry): void {
  state.entries.delete(key);
  state.entries.set(key, entry);
  while (state.entries.size > CRYPTO_CACHE_MAX_KEYS) {
    const oldest = state.entries.keys().next().value;
    if (oldest === undefined) break;
    state.entries.delete(oldest);
  }
}

async function boundedGetOrFetch<T>(
  key: string,
  options: { ttlMs: number; staleTtlMs: number; fetcher: () => Promise<T> },
): Promise<CacheResult<T>> {
  const state = cacheState();
  const now = Date.now();
  const existing = state.entries.get(key);
  if (existing) {
    const age = now - existing.fetchedAt;
    if (age >= 0 && age <= options.ttlMs) {
      touchEntry(state, key, existing);
      return { value: existing.value as T, fetchedAt: existing.fetchedAt, stale: false, error: null };
    }
  }

  const pending = state.inflight.get(key);
  if (pending) return (await pending) as CacheResult<T>;

  // Deferring with a microtask guarantees the in-flight entry is registered before
  // `finally` can run, even if a fetcher throws synchronously.
  const task: Promise<CacheResult<T>> = Promise.resolve().then(async () => {
    try {
      const value = await options.fetcher();
      const fetchedAt = Date.now();
      writeEntry(state, key, { value, fetchedAt });
      return { value, fetchedAt, stale: false, error: null };
    } catch (err) {
      const issue = toSourceIssue(err);
      const fallback = state.entries.get(key);
      if (fallback && Date.now() - fallback.fetchedAt <= options.staleTtlMs) {
        touchEntry(state, key, fallback);
        return { value: fallback.value as T, fetchedAt: fallback.fetchedAt, stale: true, error: issue };
      }
      if (fallback) state.entries.delete(key);
      throw err;
    } finally {
      state.inflight.delete(key);
    }
  });

  state.inflight.set(key, task as Promise<CacheResult<unknown>>);
  return task;
}

export function resetCryptoCacheForTests(): void {
  const state = cacheState();
  state.entries.clear();
  state.inflight.clear();
}

// ---------------------------------------------------------------------------
// Public read-only service API
// ---------------------------------------------------------------------------

export class CryptoRequestError extends Error {
  code: string;
  status: number;
  retryAfterSeconds: number | null;

  constructor(code: string, status: number, message: string, retryAfterSeconds: number | null = null) {
    super(message);
    this.name = "CryptoRequestError";
    this.code = code;
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export type CryptoMarketsResponse = {
  asOf: string;
  assets: CryptoMarketAsset[];
  count: number;
  topN: number;
  solId: typeof CRYPTO_SOL_ID;
  solIncluded: boolean;
  solPinned: boolean;
  source: "CoinGecko /coins/markets";
  endpoint: string;
  attribution: string;
  attributionUrl: string;
  fetchedAt: string | null;
  ageSeconds: number | null;
  stale: boolean;
  error: CryptoSourceIssue | null;
  capabilities: { maxRange: boolean; solTrade: boolean };
};

export type CryptoChartResponse = {
  asOf: string;
  coinId: string;
  range: CryptoRange;
  label: string;
  days: string;
  points: CryptoChartPoint[];
  pointCount: number;
  source: "CoinGecko /coins/{id}/market_chart";
  endpoint: string;
  attribution: string;
  attributionUrl: string;
  fetchedAt: string | null;
  ageSeconds: number | null;
  stale: boolean;
  error: CryptoSourceIssue | null;
  capabilities: { maxRange: boolean };
};

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

export async function getCryptoMarkets(): Promise<CryptoMarketsResponse> {
  const now = Date.now();
  const result = await boundedGetOrFetch<CryptoCatalog>(MARKETS_CACHE_KEY, {
    ttlMs: TTL.markets,
    staleTtlMs: TTL.marketsStale,
    fetcher: fetchCoinGeckoMarkets,
  });
  const config = resolveCoinGeckoRequestConfig();
  return {
    asOf: iso(now),
    assets: result.value.assets,
    count: result.value.assets.length,
    topN: result.value.topN,
    solId: CRYPTO_SOL_ID,
    solIncluded: result.value.solIncluded,
    solPinned: result.value.solPinned,
    source: "CoinGecko /coins/markets",
    endpoint: CRYPTO_MARKETS_ENDPOINT,
    attribution: COINGECKO_ATTRIBUTION,
    attributionUrl: COINGECKO_ATTRIBUTION_URL,
    fetchedAt: iso(result.fetchedAt),
    ageSeconds: Math.max(0, Math.floor((now - result.fetchedAt) / 1000)),
    stale: result.stale,
    error: result.error,
    capabilities: {
      maxRange: config.maxRangeSupported,
      solTrade: process.env.PATOK_SOL_TRADE_ENABLED === "true",
    },
  };
}

export async function getCryptoChart(rawId: unknown, rawRange: unknown = "24h"): Promise<CryptoChartResponse> {
  const id = typeof rawId === "string" ? rawId.trim() : "";
  if (!id || id.length > 80) {
    throw new CryptoRequestError("INVALID_INPUT", 400, "Query parameter 'id' is required (1-80 characters).");
  }
  const range = parseCryptoRange(rawRange);
  if (!range) {
    throw new CryptoRequestError(
      "INVALID_INPUT",
      400,
      `Query parameter 'range' must be one of: ${CRYPTO_CHART_RANGES.map((item) => item.key).join(", ")}.`,
    );
  }
  const config = resolveCoinGeckoRequestConfig();
  if (range === "max" && !config.maxRangeSupported) {
    throw new CryptoRequestError(
      "RANGE_UNSUPPORTED",
      422,
      "The Max range is not supported by the current CoinGecko API plan (demo/public). Use 24H, 7D, 1M, 3M, or 1Y instead.",
    );
  }

  // Resolve the id strictly through the cached catalog (top 20 + SOL). Arbitrary ids
  // never reach CoinGecko and never create cache keys.
  const catalogResult = await boundedGetOrFetch<CryptoCatalog>(MARKETS_CACHE_KEY, {
    ttlMs: TTL.markets,
    staleTtlMs: TTL.marketsStale,
    fetcher: fetchCoinGeckoMarkets,
  });
  const asset = catalogResult.value.assets.find((item) => item.id === id);
  if (!asset) {
    throw new CryptoRequestError(
      "COIN_NOT_FOUND",
      404,
      "This coin is not in the current market catalog (top 20 by market cap plus SOL).",
    );
  }

  const spec = chartRangeSpec(range);
  const now = Date.now();
  const result = await boundedGetOrFetch<ChartCacheValue>(`chart:v1:${asset.id}:${range}`, {
    ttlMs: TTL.chart,
    staleTtlMs: TTL.chartStale,
    fetcher: () => fetchCoinGeckoMarketChart(asset.id, range),
  });

  return {
    asOf: iso(now),
    coinId: asset.id,
    range,
    label: spec.label,
    days: spec.days,
    points: result.value.points,
    pointCount: result.value.points.length,
    source: result.value.source,
    endpoint: result.value.endpoint,
    attribution: COINGECKO_ATTRIBUTION,
    attributionUrl: COINGECKO_ATTRIBUTION_URL,
    fetchedAt: iso(result.fetchedAt),
    ageSeconds: Math.max(0, Math.floor((now - result.fetchedAt) / 1000)),
    stale: result.stale,
    error: result.error,
    capabilities: { maxRange: config.maxRangeSupported },
  };
}
