import { fetchJson, ProviderError } from "@/lib/providers/http";
import { boundedGetOrFetch, resetBoundedCacheForTests, toCacheIssue, type BoundedCacheIssue } from "./bounded-cache";
import {
  COINGECKO_ATTRIBUTION,
  COINGECKO_ATTRIBUTION_URL,
  joinChartPricesAndVolumes,
  normalizeMarketRow,
  type CryptoChartPoint,
  resolveCoinGeckoRequestConfig,
  sanitizeCoinGeckoImageUrl,
} from "./crypto-market";

/**
 * Read-only tokenized-stock (RWA) catalog for Patok's Stocks workspace.
 *
 * Primary source: CoinGecko /rwas/markets?asset_type=stock, which reports the
 * aggregated onchain tokenized market (`tokenized_market_data`). When that
 * endpoint is unavailable or unusable, fall back to a clearly labelled xStocks
 * catalog from /coins/markets?category=xstocks-ecosystem.
 *
 * Every price in this module is a TOKEN price, never the underlying stock's
 * spot price.
 */

export const STOCKS_RWAS_ENDPOINT =
  "/rwas/markets?asset_type=stock&sparkline=true&price_change_percentage=1h%2C24h%2C7d";
export const STOCKS_XSTOCKS_FALLBACK_ENDPOINT =
  "/coins/markets?vs_currency=usd&category=xstocks-ecosystem&order=market_cap_desc&per_page=50&page=1&sparkline=true&price_change_percentage=1h%2C24h%2C7d&precision=full";
export const STOCKS_SOURCE_LABEL_RWAS = "CoinGecko RWA stock tokens";
export const STOCKS_SOURCE_LABEL_FALLBACK = "xStocks fallback (CoinGecko category=xstocks-ecosystem)";
export const STOCKS_PRICE_NOTE =
  "Token prices reflect tokenized stock tokens, not the underlying share price. Read-only data; no buy or sell orders are prepared or executed.";

const TTL = { ttlMs: 60_000, staleTtlMs: 30 * 60_000, maxKeys: 24 } as const;
const MAX_STOCK_ROWS = 100;

export type StockMarketAsset = {
  id: string;
  symbol: string;
  name: string;
  imageUrl: string | null;
  /** Issuer name when CoinGecko supplies one; null means the provider did not attribute an issuer. */
  issuer: string | null;
  /** Tokenized token price in USD, never the underlying stock spot price. */
  priceUsd: number | null;
  change1hPct: number | null;
  change24hPct: number | null;
  change7dPct: number | null;
  volume24hUsd: number | null;
  marketCapUsd: number | null;
  high24hUsd: number | null;
  low24hUsd: number | null;
  lastUpdated: string | null;
  sparkline7d: number[];
};

export type StocksMode = "rwas" | "xstocks-fallback";

export type StocksCatalogValue = {
  mode: StocksMode;
  label: string;
  issuer: string | null;
  assets: StockMarketAsset[];
  issuers: string[];
  source: "CoinGecko /rwas/markets" | "CoinGecko /coins/markets";
  endpoint: string;
  primaryError: BoundedCacheIssue | null;
};

export type StocksResponse = {
  asOf: string;
  assets: StockMarketAsset[];
  count: number;
  mode: StocksMode;
  label: string;
  issuer: string | null;
  issuers: string[];
  fallback: boolean;
  source: StocksCatalogValue["source"];
  endpoint: string;
  attribution: string;
  attributionUrl: string;
  note: string;
  fetchedAt: string | null;
  ageSeconds: number | null;
  stale: boolean;
  error: BoundedCacheIssue | null;
  /** Why the primary RWA source could not be used when fallback mode is active. */
  fallbackReason: BoundedCacheIssue | null;
};

export class StockRequestError extends Error {
  code: string;
  status: number;
  constructor(code: string, status: number, message: string) {
    super(message);
    this.name = "StockRequestError";
    this.code = code;
    this.status = status;
  }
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

function cleanText(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text || text.length > maxLength) return null;
  return text;
}

function isoDateOrNull(value: unknown): string | null {
  const text = cleanText(value, 64);
  if (!text) return null;
  return Number.isFinite(Date.parse(text)) ? text : null;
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

function extractIssuer(row: Record<string, unknown>, marketData: Record<string, unknown>): string | null {
  const candidates = [
    row.issuer,
    row.issuer_name,
    row.issuerName,
    marketData.issuer,
    marketData.issuer_name,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === "string") {
      const text = cleanText(candidate, 120);
      if (text && !/^[a-z0-9-]+-ecosystem$/i.test(text)) return text;
      if (text && /^[a-z0-9-]+-ecosystem$/i.test(text)) {
        // An ecosystem slug is not a display name; convert conservatively.
        const slug = text.replace(/-ecosystem$/i, "").replace(/-/g, " ");
        return slug ? slug.replace(/\b\w/g, (c) => c.toUpperCase()) : null;
      }
    }
    if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
      const obj = candidate as Record<string, unknown>;
      const name = cleanText(obj.name, 120);
      if (name) return name;
    }
  }
  return null;
}

export function normalizeRwasStockRow(raw: unknown): StockMarketAsset | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  const id = cleanText(row.id, 100)?.toLowerCase();
  const symbol = cleanText(row.symbol, 32);
  const name = cleanText(row.name, 140);
  if (!id || !symbol || !name) return null;
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(id)) return null;
  if (typeof row.asset_type === "string" && row.asset_type.trim().toLowerCase() !== "stock") return null;
  const marketData =
    row.tokenized_market_data && typeof row.tokenized_market_data === "object" && !Array.isArray(row.tokenized_market_data)
      ? (row.tokenized_market_data as Record<string, unknown>)
      : {};
  return {
    id,
    symbol: symbol.toUpperCase(),
    name,
    imageUrl: sanitizeCoinGeckoImageUrl(row.image) ?? sanitizeCoinGeckoImageUrl(record(row.image).large),
    issuer: extractIssuer(row, marketData),
    priceUsd: positiveNumber(marketData.current_price),
    change1hPct: finiteNumber(marketData.price_change_percentage_1h_in_currency),
    change24hPct:
      finiteNumber(marketData.price_change_percentage_24h_in_currency) ??
      finiteNumber(marketData.price_change_percentage_24h),
    change7dPct: finiteNumber(marketData.price_change_percentage_7d_in_currency),
    volume24hUsd: nonNegativeNumber(marketData.total_volume),
    marketCapUsd: nonNegativeNumber(marketData.market_cap),
    high24hUsd: positiveNumber(marketData.high_24h),
    low24hUsd: positiveNumber(marketData.low_24h),
    lastUpdated: isoDateOrNull(marketData.last_updated),
    sparkline7d: sparklineFrom(marketData.sparkline_in_7d),
  };
}

export function parseRwasStocksPayload(raw: unknown): StockMarketAsset[] {
  if (!Array.isArray(raw)) {
    throw new ProviderError("INVALID_PAYLOAD", "CoinGecko rwas/markets did not return an array.");
  }
  const seen = new Set<string>();
  const assets: StockMarketAsset[] = [];
  for (const row of raw) {
    const asset = normalizeRwasStockRow(row);
    if (!asset || seen.has(asset.id)) continue;
    seen.add(asset.id);
    assets.push(asset);
  }
  return assets.slice(0, MAX_STOCK_ROWS);
}

export function parseXstocksFallbackPayload(raw: unknown): StockMarketAsset[] {
  if (!Array.isArray(raw)) {
    throw new ProviderError("INVALID_PAYLOAD", "CoinGecko coins/markets did not return an array.");
  }
  const seen = new Set<string>();
  const assets: StockMarketAsset[] = [];
  for (const row of raw) {
    const normalized = normalizeMarketRow(row);
    if (!normalized || seen.has(normalized.id)) continue;
    seen.add(normalized.id);
    assets.push({
      id: normalized.id,
      symbol: normalized.symbol,
      name: normalized.name,
      imageUrl: normalized.imageUrl,
      issuer: "xStocks",
      priceUsd: normalized.priceUsd,
      change1hPct: normalized.change1hPct,
      change24hPct: normalized.change24hPct,
      change7dPct: normalized.change7dPct,
      volume24hUsd: normalized.volume24hUsd,
      marketCapUsd: normalized.marketCapUsd,
      high24hUsd: normalized.high24hUsd,
      low24hUsd: normalized.low24hUsd,
      lastUpdated: normalized.lastUpdated,
      sparkline7d: normalized.sparkline7d,
    });
  }
  return assets.slice(0, MAX_STOCK_ROWS);
}

function parseIssuerParam(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw !== "string") {
    throw new StockRequestError("INVALID_INPUT", 400, "Query parameter 'issuer' must be a single issuer slug.");
  }
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;
  if (trimmed.length > 80 || !/^[a-z0-9][a-z0-9-]*$/.test(trimmed)) {
    throw new StockRequestError(
      "INVALID_INPUT",
      400,
      "Query parameter 'issuer' must contain only lowercase letters, digits, and hyphens (max 80 characters).",
    );
  }
  return trimmed;
}

async function fetchRwasStocks(issuer: string | null): Promise<StocksCatalogValue> {
  const config = resolveCoinGeckoRequestConfig();
  const endpoint = issuer
    ? `${STOCKS_RWAS_ENDPOINT}&issuer=${encodeURIComponent(issuer)}`
    : STOCKS_RWAS_ENDPOINT;
  const raw = await fetchJson(`${config.baseUrl}${endpoint}`, {
    label: "CoinGecko rwas/markets",
    headers: config.headers,
    timeoutMs: 15_000,
    retries: 0,
  });
  const parsed = parseRwasStocksPayload(raw);
  const assets = parsed.filter((asset) => asset.priceUsd !== null);
  if (assets.length === 0) {
    throw new ProviderError("INVALID_PAYLOAD", "CoinGecko rwas/markets returned no stock rows with a token price.");
  }
  const issuers = [...new Set(assets.map((asset) => asset.issuer).filter((value): value is string => Boolean(value)))];
  return {
    mode: "rwas",
    label: STOCKS_SOURCE_LABEL_RWAS,
    issuer,
    assets,
    issuers,
    source: "CoinGecko /rwas/markets",
    endpoint,
    primaryError: null,
  };
}

async function fetchXstocksFallback(primaryError: BoundedCacheIssue, issuer: string | null): Promise<StocksCatalogValue> {
  const config = resolveCoinGeckoRequestConfig();
  const raw = await fetchJson(`${config.baseUrl}${STOCKS_XSTOCKS_FALLBACK_ENDPOINT}`, {
    label: "CoinGecko coins/markets (xstocks-ecosystem)",
    headers: config.headers,
    timeoutMs: 15_000,
    retries: 0,
  });
  const assets = parseXstocksFallbackPayload(raw).filter((asset) => asset.priceUsd !== null);
  if (assets.length === 0) {
    throw new ProviderError("INVALID_PAYLOAD", "CoinGecko xStocks fallback returned no rows with a token price.");
  }
  return {
    mode: "xstocks-fallback",
    label: STOCKS_SOURCE_LABEL_FALLBACK,
    issuer,
    assets,
    issuers: ["xStocks"],
    source: "CoinGecko /coins/markets",
    endpoint: STOCKS_XSTOCKS_FALLBACK_ENDPOINT,
    primaryError,
  };
}

async function fetchStocksCatalog(issuer: string | null): Promise<StocksCatalogValue> {
  try {
    return await fetchRwasStocks(issuer);
  } catch (primaryErr) {
    const primaryIssue = toCacheIssue(primaryErr);
    try {
      return await fetchXstocksFallback(primaryIssue, issuer);
    } catch (fallbackErr) {
      const fallbackIssue = toCacheIssue(fallbackErr);
      const code = fallbackErr instanceof ProviderError ? fallbackErr.code : "NETWORK";
      throw new ProviderError(
        code,
        `CoinGecko RWA stock data is unavailable (${primaryIssue.message}); xStocks fallback also failed (${fallbackIssue.message}).`,
      );
    }
  }
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

export async function getStocksMarkets(rawIssuer: unknown = null): Promise<StocksResponse> {
  const issuer = parseIssuerParam(rawIssuer);
  const key = issuer ? `rwas:v1:stock:issuer:${issuer}` : "rwas:v1:stock:all";
  const now = Date.now();
  const result = await boundedGetOrFetch<StocksCatalogValue>("stocks", key, {
    ...TTL,
    fetcher: () => fetchStocksCatalog(issuer),
  });
  const value = result.value;
  return {
    asOf: iso(now),
    assets: value.assets,
    count: value.assets.length,
    mode: value.mode,
    label: value.label,
    issuer: value.issuer,
    issuers: value.issuers,
    fallback: value.mode === "xstocks-fallback",
    source: value.source,
    endpoint: value.endpoint,
    attribution: COINGECKO_ATTRIBUTION,
    attributionUrl: COINGECKO_ATTRIBUTION_URL,
    note: STOCKS_PRICE_NOTE,
    fetchedAt: iso(result.fetchedAt),
    ageSeconds: Math.max(0, Math.floor((now - result.fetchedAt) / 1000)),
    stale: result.stale,
    error: result.error,
    fallbackReason: value.primaryError,
  };
}

export function resetStocksCacheForTests(): void {
  resetBoundedCacheForTests("stocks");
  resetBoundedCacheForTests("stock-charts");
  resetBoundedCacheForTests("stock-products");
}

export type SolanaStockProduct = {
  id: string;
  name: string;
  symbol: string;
  mint: string;
  network: "Solana";
  issuer: string | null;
};

export type StockDetailResponse = {
  asset: StockMarketAsset;
  mode: StocksMode;
  points: CryptoChartPoint[];
  products: SolanaStockProduct[];
  chartStale: boolean;
  metadataUnavailable: boolean;
};

function record(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
}

function solanaProduct(raw: unknown, issuer: string | null): SolanaStockProduct | null {
  const row = record(raw);
  const id = cleanText(row.id, 100);
  const name = cleanText(row.name, 140);
  const symbol = cleanText(row.symbol, 32);
  const mint = cleanText(record(row.platforms).solana, 44);
  if (!id || !name || !symbol || !mint || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) return null;
  return { id, name, symbol: symbol.toUpperCase(), mint, network: "Solana", issuer };
}

export async function getStockDetail(id: string | null, range: string | null): Promise<StockDetailResponse> {
  if (!id || !/^[a-z0-9][a-z0-9._-]{0,99}$/.test(id)) {
    throw new StockRequestError("INVALID_STOCK", 400, "Choose a stock from the catalog.");
  }
  if (range !== null && range !== "7d") {
    throw new StockRequestError("INVALID_RANGE", 400, "Stock history is available for 7 days.");
  }

  const catalog = await getStocksMarkets();
  const asset = catalog.assets.find((item) => item.id === id);
  if (!asset) throw new StockRequestError("STOCK_NOT_FOUND", 404, "This stock is unavailable in the current catalog.");

  const config = resolveCoinGeckoRequestConfig();
  const fallback = catalog.mode === "xstocks-fallback";
  const key = `${catalog.mode}:${id}`;
  const base = `${fallback ? "/coins" : "/rwas"}/${encodeURIComponent(id)}`;
  const fetchDetail = (path: string) => fetchJson(`${config.baseUrl}${path}`, {
    label: "CoinGecko stock detail",
    headers: config.headers,
    timeoutMs: 6500,
    retries: 0,
  });

  const [chart, metadata] = await Promise.allSettled([
    boundedGetOrFetch("stock-charts", key, {
      ttlMs: 120_000, staleTtlMs: 30 * 60_000, maxKeys: MAX_STOCK_ROWS,
      fetcher: async () => {
        const query = fallback ? "vs_currency=usd&days=7" : "days=7";
        const raw = record(await fetchDetail(`${base}/market_chart?${query}`));
        const points = joinChartPricesAndVolumes(
          fallback ? raw.prices : raw.tokenized_prices,
          fallback ? raw.total_volumes : raw.tokenized_total_volumes,
        ).filter(({ t }) => t > 0 && t <= 8.64e15);
        if (points.length < 2) throw new ProviderError("INVALID_PAYLOAD", "Stock history is unavailable.");
        return points;
      },
    }),
    boundedGetOrFetch("stock-products", key, {
      ttlMs: 300_000, staleTtlMs: 300_000, maxKeys: MAX_STOCK_ROWS,
      fetcher: async () => {
        const query = fallback ? "localization=false&tickers=false&market_data=false&community_data=false&developer_data=false" : "tokens=true";
        const raw = record(await fetchDetail(`${base}?${query}`));
        if (raw.id !== id) throw new ProviderError("INVALID_PAYLOAD", "Stock metadata is unavailable.");
        const products = new Map<string, SolanaStockProduct>();
        const rows = fallback ? [raw] : Array.isArray(raw.tokens) ? raw.tokens : [];
        for (const row of rows) {
          const issuer = fallback ? asset.issuer : cleanText(record(record(row).issuer_details).name, 120);
          const product = solanaProduct(row, issuer);
          if (product) products.set(product.mint, product);
        }
        const market = normalizeRwasStockRow({ ...raw, asset_type: "stock" });
        return {
          products: [...products.values()],
          imageUrl: sanitizeCoinGeckoImageUrl(record(raw.image).large),
          market: fallback ? null : market,
        };
      },
    }),
  ]);

  const details = metadata.status === "fulfilled" ? metadata.value.value : null;
  const market = details?.market;
  return {
    asset: {
      ...asset,
      imageUrl: details?.imageUrl ?? asset.imageUrl,
      priceUsd: market?.priceUsd ?? asset.priceUsd,
      change24hPct: market?.change24hPct ?? asset.change24hPct,
      high24hUsd: market?.high24hUsd ?? asset.high24hUsd,
      low24hUsd: market?.low24hUsd ?? asset.low24hUsd,
      marketCapUsd: market?.marketCapUsd ?? asset.marketCapUsd,
      volume24hUsd: market?.volume24hUsd ?? asset.volume24hUsd,
      sparkline7d: market && market.sparkline7d.length >= 2 ? market.sparkline7d : asset.sparkline7d,
    },
    mode: catalog.mode,
    points: chart.status === "fulfilled" ? chart.value.value : [],
    chartStale: chart.status === "fulfilled" && chart.value.stale,
    products: details?.products ?? [],
    metadataUnavailable: metadata.status === "rejected",
  };
}
