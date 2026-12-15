import { ASSETS, ASSET_SYMBOLS, type AssetSymbol } from "@/lib/domain/assets";
import {
  coingeckoSimplePriceSchema,
  marketChartSchema,
  trendingPoolsSchema,
} from "@/lib/domain/schemas";
import { fetchJson, ProviderError } from "./http";

const SIMPLE_PATH = "/simple/price?ids=solana,jupiter-exchange-solana,usd-coin&vs_currencies=usd&include_24hr_change=true&include_last_updated_at=true";
const TRENDING_URL = "https://api.coingecko.com/api/v3/onchain/networks/solana/trending_pools?page=1";

function cgBaseUrl(): string {
  const plan = (process.env.COINGECKO_API_PLAN ?? "demo").toLowerCase();
  if (plan === "pro") return "https://pro-api.coingecko.com/api/v3";
  return "https://api.coingecko.com/api/v3";
}

function cgHeaders(): Record<string, string> {
  const key = process.env.COINGECKO_API_KEY;
  if (!key) return {};
  const plan = (process.env.COINGECKO_API_PLAN ?? "demo").toLowerCase();
  return plan === "pro" ? { "x-cg-pro-api-key": key } : { "x-cg-demo-api-key": key };
}

export type SimplePriceSnapshot = {
  prices: Record<
    AssetSymbol,
    { usd: number; change24h: number; lastUpdatedAt: number; lastUpdatedAtIso: string }
  >;
  fetchedAt: number;
  source: "CoinGecko /simple/price";
};

export async function fetchSimplePrices(): Promise<SimplePriceSnapshot> {
  const raw = await fetchJson(`${cgBaseUrl()}${SIMPLE_PATH}`, {
    label: "CoinGecko simple/price",
    headers: cgHeaders(),
  });
  const parsed = coingeckoSimplePriceSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ProviderError(
      "INVALID_PAYLOAD",
      `Payload CoinGecko simple/price does not match the schema: ${parsed.error.issues[0]?.path.join(".")} ${parsed.error.issues[0]?.message}`,
    );
  }
  const data = parsed.data;
  const prices = {} as SimplePriceSnapshot["prices"];
  for (const symbol of ASSET_SYMBOLS) {
    const id = ASSETS[symbol].coingeckoId;
    const item = data[id as keyof typeof data] as {
      usd: number;
      usd_24h_change: number;
      last_updated_at: number;
    };
    prices[symbol] = {
      usd: item.usd,
      change24h: item.usd_24h_change,
      lastUpdatedAt: item.last_updated_at,
      lastUpdatedAtIso: new Date(item.last_updated_at * 1000).toISOString(),
    };
  }
  return { prices, fetchedAt: Date.now(), source: "CoinGecko /simple/price" };
}

export type ChartSeries = {
  symbol: AssetSymbol;
  points: Array<[number, number]>;
  fetchedAt: number;
  source: "CoinGecko /coins/{id}/market_chart";
  endpoint: string;
  days: 30;
};

export async function fetchChart30d(symbol: AssetSymbol): Promise<ChartSeries> {
  const id = ASSETS[symbol].coingeckoId;
  const url = `${cgBaseUrl()}/coins/${encodeURIComponent(id)}/market_chart?vs_currency=usd&days=30`;
  const raw = await fetchJson(url, {
    label: `CoinGecko market_chart ${symbol}`,
    headers: cgHeaders(),
  });
  const parsed = marketChartSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ProviderError(
      "INVALID_PAYLOAD",
      `Payload CoinGecko market_chart ${symbol} does not match the schema: ${parsed.error.issues[0]?.message}`,
    );
  }
  const points = parsed.data.prices
    .filter(([t, p]) => Number.isFinite(t) && Number.isFinite(p) && p > 0)
    .map(([t, p]) => [t, p] as [number, number]);
  if (points.length < 2) {
    throw new ProviderError("INVALID_PAYLOAD", `Payload CoinGecko market_chart ${symbol} has too few price points.`);
  }
  return {
    symbol,
    points,
    fetchedAt: Date.now(),
    source: "CoinGecko /coins/{id}/market_chart",
    endpoint: `/coins/${id}/market_chart?vs_currency=usd&days=30`,
    days: 30,
  };
}

export type TrendingPool = {
  id: string;
  name: string;
  poolAddress: string;
  dex: string;
  basePriceUsd: number | null;
  quotePriceUsd: number | null;
  volume24hUsd: number | null;
  priceChange24hPct: number | null;
  priceChange1hPct: number | null;
  txns24h: { buys: number; sells: number } | null;
  fdvUsd: number | null;
  createdAt: string | null;
  explorerUrl: string;
};

export type TrendingSnapshot = {
  pools: TrendingPool[];
  fetchedAt: number;
  source: "CoinGecko /onchain/networks/solana/trending_pools";
  endpoint: "/onchain/networks/solana/trending_pools?page=1";
};

function numberFromString(value: string | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export async function fetchTrendingPools(): Promise<TrendingSnapshot> {
  const raw = await fetchJson(TRENDING_URL, {
    label: "CoinGecko onchain trending_pools",
    headers: cgHeaders(),
  });
  const parsed = trendingPoolsSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ProviderError(
      "INVALID_PAYLOAD",
      `Payload CoinGecko trending_pools does not match the schema: ${parsed.error.issues[0]?.path.join(".")} ${parsed.error.issues[0]?.message}`,
    );
  }
  if (parsed.data.data.length === 0) {
    throw new ProviderError("INVALID_PAYLOAD", "CoinGecko returned no trending pools.");
  }
  const pools: TrendingPool[] = parsed.data.data.slice(0, 8).map((item) => {
    const a = item.attributes;
    const tx = a.transactions?.h24;
    const fdv = numberFromString(a.fdv_usd);
    return {
      id: item.id,
      name: a.name,
      poolAddress: a.address,
      dex: item.relationships?.dex?.data?.id ?? "solana-dex",
      basePriceUsd: numberFromString(a.base_token_price_usd),
      quotePriceUsd: numberFromString(a.quote_token_price_usd),
      volume24hUsd: numberFromString(a.volume_usd?.h24),
      priceChange24hPct: numberFromString(a.price_change_percentage?.h24),
      priceChange1hPct: numberFromString(a.price_change_percentage?.h1),
      txns24h: tx ? { buys: tx.buys, sells: tx.sells } : null,
      fdvUsd: fdv,
      createdAt: a.pool_created_at ?? null,
      explorerUrl: `https://solscan.io/account/${a.address}`,
    };
  });
  return {
    pools,
    fetchedAt: Date.now(),
    source: "CoinGecko /onchain/networks/solana/trending_pools",
    endpoint: "/onchain/networks/solana/trending_pools?page=1",
  };
}
