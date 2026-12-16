import { afterEach, describe, expect, it, vi } from "vitest";
import {
  catalogExplorerSchema,
  DETAIL_RANGES,
  detailRangeLabel,
  detailRangeSchema,
  MAX_CATALOG_ASSETS,
  MAX_DETAIL_POINTS,
  filterAndSortCatalogAssets,
  type CatalogAsset,
  type MarketCatalog,
} from "../lib/domain/market-explorer";
import {
  assetDetailText,
  buildCryptoCatalogExplorer,
  buildStocksCatalogExplorer,
  catalogText,
  getMarketAssetDetail,
  MarketDetailError,
} from "../lib/server/market-explorer";
import { resetCryptoCacheForTests } from "../lib/server/crypto-market";
import { resetStocksCacheForTests } from "../lib/server/stocks-market";

const image = "https://coin-images.coingecko.com/coins/images/1/large/bitcoin.png";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  resetCryptoCacheForTests();
  resetStocksCacheForTests();
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const assets: CatalogAsset[] = [
  { id: "bitcoin", symbol: "BTC", name: "Bitcoin", issuer: null, priceUsd: 100, change24hPct: -2, volume24hUsd: 1_000 },
  { id: "ethereum", symbol: "ETH", name: "Ethereum", issuer: null, priceUsd: 20, change24hPct: 4, volume24hUsd: 5_000 },
  { id: "nvidia", symbol: "NVDA", name: "Nvidia", issuer: "xStocks", priceUsd: null, change24hPct: null, volume24hUsd: 200 },
  { id: "solana", symbol: "SOL", name: "Solana", issuer: null, priceUsd: 100, change24hPct: null, volume24hUsd: 500 },
];

describe("market explorer catalog helpers", () => {
  it("searches all records by name, ticker, CoinGecko id and issuer", () => {
    expect(filterAndSortCatalogAssets(assets, "bit", "price", "desc").map(({ id }) => id)).toEqual(["bitcoin"]);
    expect(filterAndSortCatalogAssets(assets, "eth", "price", "desc").map(({ id }) => id)).toEqual(["ethereum"]);
    expect(filterAndSortCatalogAssets(assets, "nvidia", "price", "desc").map(({ id }) => id)).toEqual(["nvidia"]);
    expect(filterAndSortCatalogAssets(assets, "xstocks", "price", "desc").map(({ id }) => id)).toEqual(["nvidia"]);
    expect(filterAndSortCatalogAssets(assets, "  SOL  ", "price", "desc").map(({ id }) => id)).toEqual(["solana"]);
    expect(filterAndSortCatalogAssets(assets, "nvda xstocks", "price", "desc").map(({ id }) => id)).toEqual(["nvidia"]);
    expect(filterAndSortCatalogAssets(assets, "no-match", "price", "desc")).toEqual([]);
  });

  it("sorts deterministically in both directions and keeps missing values last", () => {
    expect(filterAndSortCatalogAssets(assets, "", "price", "desc").map(({ id }) => id)).toEqual([
      "bitcoin", "solana", "ethereum", "nvidia",
    ]);
    expect(filterAndSortCatalogAssets(assets, "", "price", "asc").map(({ id }) => id)).toEqual([
      "ethereum", "bitcoin", "solana", "nvidia",
    ]);
    expect(filterAndSortCatalogAssets(assets, "", "change", "desc").map(({ id }) => id)).toEqual([
      "ethereum", "bitcoin", "nvidia", "solana",
    ]);
    expect(filterAndSortCatalogAssets(assets, "", "volume", "desc").map(({ id }) => id)).toEqual([
      "ethereum", "bitcoin", "solana", "nvidia",
    ]);
    // Input is never mutated.
    expect(assets.map(({ id }) => id)).toEqual(["bitcoin", "ethereum", "nvidia", "solana"]);
  });

  it("validates the bounded catalog schema", () => {
    const catalog: MarketCatalog = {
      market: "crypto",
      title: "Crypto markets",
      note: "Spot prices in USD.",
      priceKind: "market",
      source: "CoinGecko /coins/markets",
      sourceLabel: "CoinGecko crypto markets",
      attribution: "Data by CoinGecko API",
      attributionUrl: "https://www.coingecko.com/en/api",
      endpoint: "/coins/markets",
      tokenPriceNote: null,
      fetchedAt: new Date().toISOString(),
      ageSeconds: 0,
      stale: false,
      warning: null,
      asOf: new Date().toISOString(),
      count: 1,
      truncated: false,
      assets: assets.slice(0, 1),
    };
    expect(catalogExplorerSchema.safeParse(catalog).success).toBe(true);
    expect(catalogExplorerSchema.safeParse({
      ...catalog,
      assets: Array.from({ length: MAX_CATALOG_ASSETS + 1 }, () => catalog.assets[0]),
    }).success).toBe(false);
    expect(detailRangeSchema.safeParse("max").success).toBe(false);
    expect(DETAIL_RANGES.map(detailRangeLabel)).toEqual(["24H", "7D", "1M", "3M", "1Y"]);
  });
});

function cryptoResponse(count: number) {
  return {
    asOf: "2026-12-16T00:00:00.000Z",
    assets: Array.from({ length: count }, (_, index) => ({
      id: `coin-${index + 1}`,
      symbol: `C${index + 1}`,
      name: `Coin ${index + 1}`,
      imageUrl: index === 0 ? image : null,
      rank: index + 1,
      priceUsd: index === 0 ? 101.25 : 1 + index,
      change1hPct: 0.5,
      change24hPct: -1.25,
      change7dPct: 3.5,
      volume24hUsd: 1_000_000 + index,
      marketCapUsd: 10_000_000,
      fdvUsd: null,
      high24hUsd: 110,
      low24hUsd: 90,
      circulatingSupply: null,
      totalSupply: null,
      maxSupply: null,
      lastUpdated: "2026-12-16T00:00:00.000Z",
      sparkline7d: [100, 101],
      pinned: false,
    })),
    count,
    topN: 20,
    solId: "solana",
    solIncluded: false,
    solPinned: false,
    source: "CoinGecko /coins/markets",
    endpoint: "/coins/markets",
    attribution: "Data by CoinGecko API",
    attributionUrl: "https://www.coingecko.com/en/api",
    fetchedAt: "2026-12-16T00:00:00.000Z",
    ageSeconds: 12,
    stale: false,
    error: null,
    capabilities: { maxRange: false, solTrade: false },
  };
}

describe("market explorer catalog builders", () => {
  it("bounds crypto catalogs to 100 records while keeping the total count honest", () => {
    const catalog = buildCryptoCatalogExplorer(cryptoResponse(120) as never);
    expect(catalog.assets).toHaveLength(MAX_CATALOG_ASSETS);
    expect(catalog.count).toBe(120);
    expect(catalog.truncated).toBe(true);
    expect(catalogExplorerSchema.safeParse(catalog).success).toBe(true);
    expect(catalogText(catalog)).toContain("showing 100");
  });

  it("labels stock catalogs as token prices with fallback warning and token note", () => {
    const catalog = buildStocksCatalogExplorer({
      asOf: "2026-12-16T00:00:00.000Z",
      assets: [{
        id: "nvidia", symbol: "NVDA", name: "Nvidia", issuer: "xStocks", imageUrl: image,
        priceUsd: 121.15, change1hPct: 0.4, change24hPct: -3.9, change7dPct: -7.5,
        volume24hUsd: 168_000, marketCapUsd: 394_000, fdvUsd: null, high24hUsd: 126, low24hUsd: 120,
        circulatingSupply: null, totalSupply: null, maxSupply: null, lastUpdated: "2026-12-16T00:00:00.000Z",
        sparkline7d: [130, 121.15],
      }],
      count: 1,
      mode: "xstocks-fallback",
      label: "xStocks fallback (CoinGecko category=xstocks-ecosystem)",
      source: "CoinGecko /coins/markets",
      endpoint: "/coins/markets?category=xstocks-ecosystem",
      attribution: "Data by CoinGecko API",
      attributionUrl: "https://www.coingecko.com/en/api",
      fetchedAt: "2026-12-16T00:00:00.000Z",
      ageSeconds: 12,
      stale: false,
      fallback: true,
      fallbackReason: null,
      issuer: null,
      issuers: [],
      note: "Tokenized stock token prices, not underlying share prices.",
    } as never);
    expect(catalog.priceKind).toBe("token");
    expect(catalog.tokenPriceNote).toMatch(/token/i);
    expect(catalog.warning).toMatch(/fallback/i);
    expect(catalog.assets[0]).toMatchObject({ issuer: "xStocks", priceUsd: 121.15 });
  });
});

describe("market explorer asset detail", () => {
  it("loads crypto detail, bounds chart points and keeps source and time metadata", async () => {
    const marketRows = [{
      id: "bitcoin", symbol: "btc", name: "Bitcoin", image, market_cap_rank: 1,
      current_price: 101.25, market_cap: 10_000_000, total_volume: 1_000_000,
      high_24h: 110, low_24h: 90, price_change_percentage_24h: -1.25,
      price_change_percentage_1h_in_currency: 0.5, price_change_percentage_7d_in_currency: 3.5,
      last_updated: "2026-12-16T00:00:00.000Z",
    }];
    const prices = Array.from({ length: 500 }, (_, index) => [1_780_000_000_000 + index * 60_000, 100 + index / 100]);
    const volumes = prices.map(([t]) => [t, 10]);
    vi.stubEnv("COINGECKO_API_PLAN", "demo");
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/coins/markets")) return jsonResponse(marketRows);
      if (url.pathname.endsWith("/coins/bitcoin/market_chart") && url.searchParams.get("days") === "7") {
        return jsonResponse({ prices, total_volumes: volumes });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal("fetch", fetcher);

    const detail = await getMarketAssetDetail("crypto", "bitcoin", "7d");
    expect(detail).toMatchObject({
      market: "crypto", id: "bitcoin", symbol: "BTC", name: "Bitcoin",
      priceUsd: 101.25, change24hPct: -1.25, range: "7d", rangeLabel: "7D",
      chartAvailable: true, chartStale: false, priceKind: "market",
      source: "CoinGecko /coins/markets", attribution: "Data by CoinGecko API",
      stale: false,
    });
    expect(detail.points).toHaveLength(MAX_DETAIL_POINTS);
    expect(detail.fetchedAt).toBeTruthy();
    expect(detail.points[0].t).toBeLessThan(detail.points.at(-1)!.t);
    expect(assetDetailText(detail)).toContain("Source: CoinGecko crypto markets");
    expect(assetDetailText(detail)).toContain("7D history");
  });

  it("loads every supported crypto chart range with matching day windows and labels", async () => {
    const marketRows = [{
      id: "bitcoin", symbol: "btc", name: "Bitcoin", image, market_cap_rank: 1,
      current_price: 101.25, market_cap: 10_000_000, total_volume: 1_000_000,
      high_24h: 110, low_24h: 90, price_change_percentage_24h: -1.25,
      last_updated: "2026-12-16T00:00:00.000Z",
    }];
    const requestedDays: string[] = [];
    vi.stubEnv("COINGECKO_API_PLAN", "demo");
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/coins/markets")) return jsonResponse(marketRows);
      if (url.pathname.endsWith("/coins/bitcoin/market_chart")) {
        requestedDays.push(url.searchParams.get("days") ?? "");
        const t = 1_780_000_000_000;
        return jsonResponse({ prices: [[t, 100], [t + 3_600_000, 101]], total_volumes: [[t, 10], [t + 3_600_000, 10]] });
      }
      return jsonResponse({}, 404);
    }));

    const expected = [
      ["24h", "1", "24H"],
      ["7d", "7", "7D"],
      ["30d", "30", "1M"],
      ["90d", "90", "3M"],
      ["1y", "365", "1Y"],
    ] as const;
    for (const [range, , label] of expected) {
      const detail = await getMarketAssetDetail("crypto", "bitcoin", range);
      expect(detail).toMatchObject({ range, rangeLabel: label, chartAvailable: true });
      expect(assetDetailText(detail)).toContain(`${label} history`);
    }
    expect(requestedDays).toEqual(expected.map(([, days]) => days));
  });

  it("returns honest detail with unavailable history when the chart request fails", async () => {
    vi.stubEnv("COINGECKO_API_PLAN", "demo");
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/coins/markets")) {
        return jsonResponse([{ id: "bitcoin", symbol: "btc", name: "Bitcoin", current_price: 101.25 }]);
      }
      return jsonResponse({ error: "upstream failed" }, 500);
    }));
    const detail = await getMarketAssetDetail("crypto", "bitcoin", "7d");
    expect(detail.chartAvailable).toBe(false);
    expect(detail.points).toEqual([]);
    expect(detail.historyNote).toBeTruthy();
    expect(assetDetailText(detail)).toContain("History unavailable");
  });

  it("rejects unknown crypto ids and unsupported ranges", async () => {
    vi.stubEnv("COINGECKO_API_PLAN", "demo");
    const fetcher = vi.fn(async () => jsonResponse([{ id: "bitcoin", symbol: "btc", name: "Bitcoin", current_price: 1 }]));
    vi.stubGlobal("fetch", fetcher);
    await expect(getMarketAssetDetail("crypto", "unknown-asset")).rejects.toMatchObject({ code: "ASSET_NOT_FOUND" });
    await expect(getMarketAssetDetail("crypto", "bitcoin", "max")).rejects.toMatchObject({ code: "INVALID_RANGE" });
    expect(fetcher).toHaveBeenCalled();
  });

  it("loads stock token detail with token note, source and Solana products", async () => {
    const mint = "So11111111111111111111111111111111111111112";
    const t = 1_780_000_000_000;
    const row = {
      id: "nvidia", name: "NVIDIA", symbol: "nvda", asset_type: "stock", image,
      tokenized_market_data: { current_price: 121.15, last_updated: "2026-12-16T00:00:00.000Z" },
    };
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/rwas/markets")) return jsonResponse([row]);
      if (url.pathname.endsWith("/rwas/nvidia/market_chart")) {
        return jsonResponse({ tokenized_prices: [[t, 120], [t + 1000, 121]], tokenized_total_volumes: [[t, 200]] });
      }
      if (url.pathname.endsWith("/rwas/nvidia") && url.searchParams.get("tokens") === "true") {
        return jsonResponse({
          ...row,
          tokens: [{
            id: "nvidia-xstock", name: "NVIDIA xStock", symbol: "nvdax",
            platforms: { solana: mint }, issuer_details: { name: "xStocks" },
          }],
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal("fetch", fetcher);

    const detail = await getMarketAssetDetail("stocks", "nvidia", "7d");
    expect(detail).toMatchObject({
      market: "stocks", id: "nvidia", symbol: "NVDA", priceKind: "token",
      priceUsd: 121.15, chartAvailable: true, range: "7d",
      source: "CoinGecko /rwas/markets", metadataUnavailable: false,
    });
    expect(detail.tokenPriceNote).toMatch(/token/i);
    expect(detail.products).toEqual([{
      id: "nvidia-xstock", name: "NVIDIA xStock", symbol: "NVDAX", mint, network: "Solana", issuer: "xStocks",
    }]);
    expect(assetDetailText(detail)).toContain("Token price");
    expect(assetDetailText(detail)).toContain(mint);
    await expect(getMarketAssetDetail("stocks", "nvidia", "30d")).rejects.toMatchObject({ code: "INVALID_RANGE" });
    await expect(getMarketAssetDetail("stocks", "missing", "7d")).rejects.toBeInstanceOf(MarketDetailError);
  });
});
