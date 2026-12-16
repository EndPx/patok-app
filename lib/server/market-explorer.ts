import {
  chartRangeSpec,
  CryptoRequestError,
  getCryptoChart,
  getCryptoMarkets,
  parseCryptoRange,
  type CryptoChartResponse,
  type CryptoMarketsResponse,
} from "./crypto-market";
import {
  getStockDetail,
  getStocksMarkets,
  STOCKS_PRICE_NOTE,
  StockRequestError,
  type StockDetailResponse,
  type StocksResponse,
} from "./stocks-market";
import {
  MAX_CATALOG_ASSETS,
  MAX_DETAIL_POINTS,
  MAX_DETAIL_PRODUCTS,
  type AssetDetail,
  type CatalogAsset,
  type DetailRange,
  type MarketCatalog,
  type MarketKind,
} from "@/lib/domain/market-explorer";

export class MarketDetailError extends Error {
  code: string;
  status: number;

  constructor(code: string, status: number, message: string) {
    super(message);
    this.name = "MarketDetailError";
    this.code = code;
    this.status = status;
  }
}

function boundedText(value: unknown, max: number, fallback: string): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return fallback;
  return text.length > max ? text.slice(0, max - 1) + "…" : text;
}

function stockCatalogWarning(data: StocksResponse): string | null {
  const parts: string[] = [];
  if (data.fallback) parts.push("RWA stock feed unavailable; showing the labeled xStocks fallback.");
  if (data.stale) parts.push("Showing cached market data; the latest live refresh failed.");
  return parts.length ? parts.join(" ") : null;
}

function cryptoCatalogWarning(data: CryptoMarketsResponse): string | null {
  return data.stale ? "Showing cached market data; the latest live refresh failed." : null;
}

function toCatalogAssets(assets: readonly CatalogAsset[]): { assets: CatalogAsset[]; truncated: boolean; total: number } {
  const total = assets.length;
  const bounded = assets.slice(0, MAX_CATALOG_ASSETS);
  return { assets: bounded, truncated: total > bounded.length, total };
}

export function buildCryptoCatalogExplorer(data: CryptoMarketsResponse): MarketCatalog {
  const mapped: CatalogAsset[] = data.assets.map((asset) => ({
    id: asset.id,
    symbol: asset.symbol,
    name: asset.name,
    issuer: null,
    priceUsd: asset.priceUsd,
    change24hPct: asset.change24hPct,
    volume24hUsd: asset.volume24hUsd,
  }));
  const { assets, truncated } = toCatalogAssets(mapped);
  const count = Math.max(data.count, mapped.length);
  return {
    market: "crypto",
    title: "Crypto markets",
    note: "Spot prices in USD. Search by name or ticker, sort, and open an asset for its chart and details.",
    priceKind: "market",
    source: data.source,
    sourceLabel: "CoinGecko crypto markets",
    attribution: data.attribution,
    attributionUrl: data.attributionUrl,
    endpoint: data.endpoint,
    tokenPriceNote: null,
    fetchedAt: data.fetchedAt,
    ageSeconds: data.ageSeconds,
    stale: data.stale,
    warning: cryptoCatalogWarning(data),
    asOf: data.asOf,
    count: Math.max(count, assets.length),
    truncated: truncated || data.count > assets.length,
    assets,
  };
}

export function buildStocksCatalogExplorer(data: StocksResponse): MarketCatalog {
  const mapped: CatalogAsset[] = data.assets.map((asset) => ({
    id: asset.id,
    symbol: asset.symbol,
    name: asset.name,
    issuer: asset.issuer,
    priceUsd: asset.priceUsd,
    change24hPct: asset.change24hPct,
    volume24hUsd: asset.volume24hUsd,
  }));
  const { assets, truncated } = toCatalogAssets(mapped);
  const count = Math.max(data.count, mapped.length);
  return {
    market: "stocks",
    title: "Tokenized stocks",
    note: "Tokenized stock token prices in USD, not underlying share prices. Search by name or ticker, sort, and open a token for its chart and details.",
    priceKind: "token",
    source: data.source,
    sourceLabel: data.label,
    attribution: data.attribution,
    attributionUrl: data.attributionUrl,
    endpoint: data.endpoint,
    tokenPriceNote: data.note || STOCKS_PRICE_NOTE,
    fetchedAt: data.fetchedAt,
    ageSeconds: data.ageSeconds,
    stale: data.stale,
    warning: stockCatalogWarning(data),
    asOf: data.asOf,
    count: Math.max(count, assets.length),
    truncated: truncated || data.count > assets.length,
    assets,
  };
}

function boundPoints(points: readonly { t: number; p: number }[]): { t: number; p: number }[] {
  const clean = points
    .filter(({ t, p }) => Number.isFinite(t) && t > 0 && t < 8.64e15 && Number.isFinite(p) && p > 0)
    .slice()
    .sort((left, right) => left.t - right.t);
  if (clean.length <= MAX_DETAIL_POINTS) return clean.map(({ t, p }) => ({ t, p }));
  const sampled: { t: number; p: number }[] = [];
  for (let index = 0; index < MAX_DETAIL_POINTS; index += 1) {
    const sourceIndex = Math.round(index * (clean.length - 1) / (MAX_DETAIL_POINTS - 1));
    sampled.push(clean[sourceIndex]);
  }
  return sampled;
}

async function cryptoAssetDetail(id: string, rawRange: unknown): Promise<AssetDetail> {
  const parsedRange = parseCryptoRange(rawRange ?? "7d");
  const range: DetailRange | null = parsedRange && parsedRange !== "max" ? parsedRange : null;
  if (!range) {
    throw new MarketDetailError("INVALID_RANGE", 400, "Chart range must be one of: 24h, 7d, 30d, 90d, 1y.");
  }
  let catalogResp: CryptoMarketsResponse;
  try {
    catalogResp = await getCryptoMarkets();
  } catch {
    throw new MarketDetailError("PROVIDER_ERROR", 503, "CoinGecko crypto market data is unavailable. Try again in a moment.");
  }
  const asset = catalogResp.assets.find((item) => item.id === id);
  if (!asset) {
    throw new MarketDetailError("ASSET_NOT_FOUND", 404, "This asset is not in the current market catalog.");
  }

  let chart: CryptoChartResponse | null = null;
  let unavailableReason: string | null = null;
  try {
    chart = await getCryptoChart(asset.id, range);
  } catch (err) {
    if (err instanceof CryptoRequestError) {
      if (err.code === "INVALID_INPUT" || err.code === "COIN_NOT_FOUND") {
        throw new MarketDetailError(err.code, err.status, err.message);
      }
      unavailableReason = boundedText(err.message, 200, "CoinGecko chart data is unavailable.");
    } else {
      unavailableReason = "Price history is unavailable. " + boundedText(
        err instanceof Error ? err.message : null, 150, "CoinGecko did not return chart data.",
      );
    }
  }

  const points = boundPoints((chart?.points ?? []).map(({ t, price }) => ({ t, p: price })));
  const chartAvailable = points.length >= 2;
  return {
    market: "crypto",
    asOf: catalogResp.asOf,
    id: asset.id,
    symbol: asset.symbol,
    name: asset.name,
    issuer: null,
    imageUrl: asset.imageUrl,
    priceUsd: asset.priceUsd,
    change1hPct: asset.change1hPct,
    change24hPct: asset.change24hPct,
    change7dPct: asset.change7dPct,
    volume24hUsd: asset.volume24hUsd,
    marketCapUsd: asset.marketCapUsd,
    high24hUsd: asset.high24hUsd,
    low24hUsd: asset.low24hUsd,
    rank: asset.rank,
    priceKind: "market",
    range,
    rangeLabel: chart?.label ?? chartRangeSpec(range).label,
    points,
    chartAvailable,
    historyNote: chartAvailable ? null : unavailableReason ?? "Price history is unavailable.",
    chartStale: chart?.stale ?? false,
    chartSource: chart?.source ?? "CoinGecko /coins/{id}/market_chart",
    chartFetchedAt: chart?.fetchedAt ?? null,
    chartAgeSeconds: chart?.ageSeconds ?? null,
    source: catalogResp.source,
    sourceLabel: "CoinGecko crypto markets",
    attribution: catalogResp.attribution,
    attributionUrl: catalogResp.attributionUrl,
    endpoint: catalogResp.endpoint,
    tokenPriceNote: null,
    fetchedAt: catalogResp.fetchedAt,
    ageSeconds: catalogResp.ageSeconds,
    stale: catalogResp.stale,
    warning: cryptoCatalogWarning(catalogResp),
    lastUpdated: asset.lastUpdated,
    products: [],
    metadataUnavailable: false,
  };
}

async function stocksAssetDetail(id: string, rawRange: unknown): Promise<AssetDetail> {
  if ((rawRange ?? "7d") !== "7d") {
    throw new MarketDetailError("INVALID_RANGE", 400, "Stock token history is available for 7 days.");
  }
  let catalogResp: StocksResponse;
  try {
    catalogResp = await getStocksMarkets();
  } catch {
    throw new MarketDetailError("PROVIDER_ERROR", 503, "CoinGecko stock token data is unavailable. Try again in a moment.");
  }
  const listed = catalogResp.assets.find((item) => item.id === id);
  if (!listed) {
    throw new MarketDetailError("STOCK_NOT_FOUND", 404, "This stock token is unavailable in the current catalog.");
  }

  let detail: StockDetailResponse;
  try {
    detail = await getStockDetail(id, "7d");
  } catch (err) {
    if (err instanceof StockRequestError) {
      throw new MarketDetailError(err.code, err.status, err.message);
    }
    throw new MarketDetailError("PROVIDER_ERROR", 503, "Stock token detail is unavailable. Try again in a moment.");
  }
  const asset = detail.asset;
  const points = boundPoints(detail.points.map(({ t, price }) => ({ t, p: price })));
  const chartAvailable = points.length >= 2;
  return {
    market: "stocks",
    asOf: catalogResp.asOf,
    id: asset.id,
    symbol: asset.symbol,
    name: asset.name,
    issuer: asset.issuer,
    imageUrl: asset.imageUrl,
    priceUsd: asset.priceUsd,
    change1hPct: asset.change1hPct,
    change24hPct: asset.change24hPct,
    change7dPct: asset.change7dPct,
    volume24hUsd: asset.volume24hUsd,
    marketCapUsd: asset.marketCapUsd,
    high24hUsd: asset.high24hUsd,
    low24hUsd: asset.low24hUsd,
    rank: null,
    priceKind: "token",
    range: "7d",
    rangeLabel: "7D",
    points,
    chartAvailable,
    historyNote: chartAvailable ? null : "7-day token price history is unavailable.",
    chartStale: detail.chartStale,
    chartSource: catalogResp.fallback
      ? "CoinGecko /coins/{id}/market_chart"
      : "CoinGecko /rwas/{id}/market_chart",
    chartFetchedAt: null,
    chartAgeSeconds: null,
    source: catalogResp.source,
    sourceLabel: catalogResp.label,
    attribution: catalogResp.attribution,
    attributionUrl: catalogResp.attributionUrl,
    endpoint: catalogResp.endpoint,
    tokenPriceNote: catalogResp.note || STOCKS_PRICE_NOTE,
    fetchedAt: catalogResp.fetchedAt,
    ageSeconds: catalogResp.ageSeconds,
    stale: catalogResp.stale,
    warning: stockCatalogWarning(catalogResp),
    lastUpdated: asset.lastUpdated,
    products: detail.products.slice(0, MAX_DETAIL_PRODUCTS).map((product) => ({
      id: product.id,
      name: product.name,
      symbol: product.symbol,
      mint: product.mint,
      network: product.network,
      issuer: product.issuer,
    })),
    metadataUnavailable: detail.metadataUnavailable,
  };
}

export async function getMarketAssetDetail(
  market: MarketKind,
  rawId: string,
  rawRange?: string,
): Promise<AssetDetail> {
  const id = typeof rawId === "string" ? rawId.trim() : "";
  if (!id || id.length > 100) {
    throw new MarketDetailError("INVALID_ID", 400, "Choose an asset from the current catalog.");
  }
  if (market === "crypto") return cryptoAssetDetail(id, rawRange);
  if (market === "stocks") return stocksAssetDetail(id, rawRange);
  throw new MarketDetailError("INVALID_MARKET", 400, "Market must be crypto or stocks.");
}

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 5 });
const compactUsd = new Intl.NumberFormat("en-US", {
  style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 2,
});

function formatPrice(value: number | null): string {
  return value === null ? "—" : usd.format(value);
}

function formatChange(value: number | null): string {
  if (value === null) return "—";
  return (value > 0 ? "+" : "") + value.toFixed(2) + "%";
}

function formatVolume(value: number | null): string {
  return value === null ? "—" : compactUsd.format(value);
}

function dataTime(fetchedAt: string | null, ageSeconds: number | null, stale: boolean): string {
  if (!fetchedAt) return "time unavailable";
  const age = ageSeconds === null ? "" : " (" + ageSeconds + "s old)";
  return fetchedAt + age + (stale ? " · cached/stale" : " · fresh");
}

export function catalogText(catalog: MarketCatalog): string {
  const lines = [
    `${catalog.title} · ${catalog.count} ${catalog.count === 1 ? "asset" : "assets"}` +
      (catalog.truncated ? ` (showing ${catalog.assets.length})` : ""),
    catalog.note,
    `Source: ${catalog.sourceLabel} (${catalog.source}) · ${catalog.attribution}`,
    `Data time: ${dataTime(catalog.fetchedAt, catalog.ageSeconds, catalog.stale)}`,
  ];
  if (catalog.warning) lines.push(`Warning: ${catalog.warning}`);
  if (catalog.tokenPriceNote) lines.push(catalog.tokenPriceNote);
  lines.push("Asset · Ticker · USD · 24h · Volume");
  for (const asset of catalog.assets) {
    lines.push([
      asset.name,
      asset.symbol,
      formatPrice(asset.priceUsd),
      formatChange(asset.change24hPct),
      formatVolume(asset.volume24hUsd),
    ].join(" · "));
  }
  if (catalog.assets.length === 0) lines.push("No assets available.");
  return lines.join("\n");
}

export function assetDetailText(detail: AssetDetail): string {
  const lines = [
    `${detail.name} (${detail.symbol}) · ${detail.market === "stocks" ? "tokenized stock token" : "crypto"} · CoinGecko ID ${detail.id}`,
    `${detail.priceKind === "token" ? "Token price" : "Price"}: ${formatPrice(detail.priceUsd)} · 24h ${formatChange(detail.change24hPct)} · 7d ${formatChange(detail.change7dPct)} · Volume ${formatVolume(detail.volume24hUsd)}`,
  ];
  if (detail.issuer) lines.push(`Issuer: ${detail.issuer}`);
  if (detail.rank !== null) lines.push(`Market rank: ${detail.rank}`);
  if (detail.marketCapUsd !== null) lines.push(`Market cap: ${formatVolume(detail.marketCapUsd)}`);
  if (detail.high24hUsd !== null || detail.low24hUsd !== null) {
    lines.push(`24h range: ${formatPrice(detail.low24hUsd)} – ${formatPrice(detail.high24hUsd)}`);
  }
  if (detail.chartAvailable) {
    lines.push(
      `${detail.rangeLabel} history: ${detail.points.length} points from ${detail.chartSource}` +
        (detail.chartStale ? " (cached)" : ""),
    );
  } else {
    lines.push(`History unavailable: ${detail.historyNote ?? "No chart data."}`);
  }
  lines.push(`Source: ${detail.sourceLabel} (${detail.source}) · ${detail.attribution}`);
  lines.push(`Data time: ${dataTime(detail.fetchedAt, detail.ageSeconds, detail.stale)}`);
  if (detail.chartFetchedAt && detail.chartAvailable) {
    lines.push(`Chart data time: ${dataTime(detail.chartFetchedAt, detail.chartAgeSeconds, detail.chartStale)}`);
  }
  if (detail.warning) lines.push(`Warning: ${detail.warning}`);
  if (detail.tokenPriceNote) lines.push(detail.tokenPriceNote);
  if (detail.market === "stocks") {
    if (detail.metadataUnavailable) {
      lines.push("Solana token metadata unavailable.");
    } else if (detail.products.length) {
      for (const product of detail.products) {
        lines.push(
          `Solana token: ${product.name} (${product.symbol}) · mint ${product.mint}` +
            (product.issuer ? ` · ${product.issuer}` : ""),
        );
      }
    } else {
      lines.push("No Solana token contract listed for this asset.");
    }
  }
  return lines.join("\n");
}
