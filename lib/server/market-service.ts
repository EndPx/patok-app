import {
  ASSETS,
  ASSET_SYMBOLS,
  ATTRIBUTION_TEXT,
  SOLANA_POOLS_ATTRIBUTION,
  type AssetSymbol,
} from "@/lib/domain/assets";
import type { RangeKey } from "@/lib/domain/schemas";
import {
  fetchChart30d,
  fetchSimplePrices,
  fetchTrendingPools,
  type ChartSeries,
  type SimplePriceSnapshot,
  type TrendingSnapshot,
} from "@/lib/providers/coingecko";
import { getOrFetch } from "./cache";

const RANGE_MS: Record<RangeKey, number> = {
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
};

const TTL = {
  price: 45_000,
  priceStale: 30 * 60_000,
  trending: 90_000,
  trendingStale: 60 * 60_000,
  chart: 10 * 60_000,
  chartStale: 6 * 60 * 60_000,
};

export type SourceMeta = {
  source: string;
  attribution: string | null;
  fetchedAt: string | null;
  ageSeconds: number | null;
  stale: boolean;
  error: string | null;
};

export type AssetPriceView = {
  symbol: AssetSymbol;
  name: string;
  mint: string;
  coingeckoId: string;
  priceUsd: number | null;
  change24hPct: number | null;
  priceUpdatedAt: string | null;
  priceAgeSeconds: number | null;
  priceStale: boolean;
};

export type ChartPointView = { t: number; p: number };

export type ChartView = {
  symbol: AssetSymbol;
  range: RangeKey;
  rangeLabel: string;
  points: ChartPointView[];
  pointCount: number;
  source: string;
  endpoint: string;
  attribution: string;
  fetchedAt: string | null;
  ageSeconds: number | null;
  stale: boolean;
  error: string | null;
  windowStart: string | null;
  windowEnd: string | null;
  summary: string | null;
};

export type TrendingPoolView = TrendingSnapshot["pools"][number];
export type TrendingView = SourceMeta & {
  pools: TrendingPoolView[];
};

export type MarketSnapshot = {
  asOf: string;
  range: RangeKey;
  asset: AssetSymbol;
  degraded: boolean;
  warnings: string[];
  price: SourceMeta;
  assets: AssetPriceView[];
  chart: ChartView;
  trending: TrendingView;
};

function isoOrNull(ms: number | null): string | null {
  return ms === null ? null : new Date(ms).toISOString();
}

function ageSeconds(fetchedAt: number | null, now: number): number | null {
  return fetchedAt === null ? null : Math.max(0, Math.floor((now - fetchedAt) / 1000));
}

function rangeLabel(range: RangeKey): string {
  return range === "24h" ? "24H" : range === "7d" ? "7D" : "30D";
}

/** Slice the cached 30-day hourly series and downsample for the SVG chart. */
export function sliceChart(series: ChartSeries, range: RangeKey, maxPoints = 180): ChartPointView[] {
  const sorted = [...series.points].sort((a, b) => a[0] - b[0]);
  const anchor = sorted[sorted.length - 1]?.[0] ?? Date.now();
  const start = anchor - RANGE_MS[range];
  let picked = sorted.filter(([t]) => t >= start);
  if (picked.length < 2) picked = sorted.slice(-2);
  const stride = Math.max(1, Math.ceil(picked.length / maxPoints));
  const sampled: ChartPointView[] = [];
  for (let i = 0; i < picked.length; i += stride) {
    sampled.push({ t: picked[i][0], p: picked[i][1] });
  }
  const last = picked[picked.length - 1];
  if (sampled[sampled.length - 1]?.t !== last[0]) sampled.push({ t: last[0], p: last[1] });
  return sampled;
}

function chartSummary(symbol: AssetSymbol, range: RangeKey, points: ChartPointView[]): string {
  if (points.length < 2) return "";
  const first = points[0];
  const last = points[points.length - 1];
  const pct = ((last.p - first.p) / first.p) * 100;
  const sign = pct >= 0 ? "+" : "";
  return `${symbol} price ${rangeLabel(range)}: ${first.p.toFixed(4)} → ${last.p.toFixed(4)} USD (${sign}${pct.toFixed(2)}%).`;
}

export async function getReferencePrices() {
  return getOrFetch("cg:simple-price:v1", {
    ttlMs: TTL.price,
    staleTtlMs: TTL.priceStale,
    fetcher: fetchSimplePrices,
  });
}

export async function getMarketSnapshot(
  range: RangeKey,
  asset: AssetSymbol = "SOL",
): Promise<MarketSnapshot> {
  const now = Date.now();
  const warnings: string[] = [];

  // 1) CoinGecko reference prices (cached + in-flight dedup + stale fallback).
  let priceResult: Awaited<ReturnType<typeof getReferencePrices>> | null = null;
  let priceError: string | null = null;
  try {
    priceResult = await getReferencePrices();
  } catch (err) {
    priceError = err instanceof Error ? err.message : "CoinGecko simple/price failed.";
    warnings.push(`Reference price unavailable: ${priceError}`);
  }

  const priceFetchedAt = priceResult?.fetchedAt ?? null;
  const priceStale = priceResult?.stale ?? true;
  if (priceResult?.error) warnings.push(`Serving cached reference prices: ${priceResult.error.message}`);

  const assets: AssetPriceView[] = ASSET_SYMBOLS.map((symbol) => {
    const cfg = ASSETS[symbol];
    const item = priceResult?.value.prices[symbol];
    const age = item ? Math.max(0, Math.floor(now / 1000 - item.lastUpdatedAt)) : null;
    return {
      symbol,
      name: cfg.name,
      mint: cfg.mint,
      coingeckoId: cfg.coingeckoId,
      priceUsd: item?.usd ?? null,
      change24hPct: item?.change24h ?? null,
      priceUpdatedAt: item?.lastUpdatedAtIso ?? null,
      priceAgeSeconds: age,
      priceStale: item ? age === null || age * 1000 > 120_000 : true,
    };
  });

  // 2) Chart for the selected asset: one 30d hourly call per asset, sliced for 24h/7d/30d.
  let chartView: ChartView;
  try {
    const result = await getOrFetch<ChartSeries>(`cg:chart30d:v1:${asset}`, {
      ttlMs: TTL.chart,
      staleTtlMs: TTL.chartStale,
      fetcher: () => fetchChart30d(asset),
    });
    const points = sliceChart(result.value, range);
    chartView = {
      symbol: asset,
      range,
      rangeLabel: rangeLabel(range),
      points,
      pointCount: result.value.points.length,
      source: result.value.source,
      endpoint: `CoinGecko ${result.value.endpoint} (filtered to ${range})`,
      attribution: ATTRIBUTION_TEXT,
      fetchedAt: isoOrNull(result.fetchedAt),
      ageSeconds: ageSeconds(result.fetchedAt, now),
      stale: result.stale || result.error !== undefined,
      error: result.error?.message ?? null,
      windowStart: isoOrNull(points[0]?.t ?? null),
      windowEnd: isoOrNull(points[points.length - 1]?.t ?? null),
      summary: chartSummary(asset, range, points),
    };
    if (result.error) warnings.push(`Serving cached ${asset} chart: ${result.error.message}`);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Chart CoinGecko failed.";
    chartView = {
      symbol: asset,
      range,
      rangeLabel: rangeLabel(range),
      points: [],
      pointCount: 0,
      source: "CoinGecko /coins/{id}/market_chart",
      endpoint: `CoinGecko /coins/${ASSETS[asset].coingeckoId}/market_chart?vs_currency=usd&days=30`,
      attribution: ATTRIBUTION_TEXT,
      fetchedAt: null,
      ageSeconds: null,
      stale: true,
      error: message,
      windowStart: null,
      windowEnd: null,
      summary: null,
    };
    warnings.push(`${asset} chart unavailable: ${message}`);
  }

  // 3) Solana on-chain trending pools.
  let trendingView: TrendingView;
  try {
    const result = await getOrFetch<TrendingSnapshot>("cg:solana-trending-pools:v1", {
      ttlMs: TTL.trending,
      staleTtlMs: TTL.trendingStale,
      fetcher: fetchTrendingPools,
    });
    trendingView = {
      source: result.value.source,
      attribution: SOLANA_POOLS_ATTRIBUTION,
      fetchedAt: isoOrNull(result.fetchedAt),
      ageSeconds: ageSeconds(result.fetchedAt, now),
      stale: result.stale || result.error !== undefined,
      error: result.error?.message ?? null,
      pools: result.value.pools,
    };
    if (result.error) warnings.push(`Serving cached trending pools: ${result.error.message}`);
  } catch (err) {
    const message = err instanceof Error ? err.message : "CoinGecko trending_pools failed.";
    trendingView = {
      source: "CoinGecko /onchain/networks/solana/trending_pools",
      attribution: SOLANA_POOLS_ATTRIBUTION,
      fetchedAt: null,
      ageSeconds: null,
      stale: true,
      error: message,
      pools: [],
    };
    warnings.push(`Solana trending pools unavailable: ${message}`);
  }

  return {
    asOf: new Date(now).toISOString(),
    range,
    asset,
    degraded: warnings.length > 0,
    warnings,
    price: {
      source: "CoinGecko /simple/price",
      attribution: ATTRIBUTION_TEXT,
      fetchedAt: isoOrNull(priceFetchedAt),
      ageSeconds: ageSeconds(priceFetchedAt, now),
      stale: priceStale,
      error: priceResult?.error?.message ?? priceError,
    },
    assets,
    chart: chartView,
    trending: trendingView,
  };
}
