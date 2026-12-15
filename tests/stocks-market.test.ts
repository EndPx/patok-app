import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getStockDetail,
  getStocksMarkets,
  normalizeRwasStockRow,
  parseRwasStocksPayload,
  parseXstocksFallbackPayload,
  resetStocksCacheForTests,
} from "../lib/server/stocks-market";

const image = "https://coin-images.coingecko.com/coins/images/1/large/bitcoin.png?1696501400";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  resetStocksCacheForTests();
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("stocks normalization", () => {
  it("keeps tokenized token prices and nullable fields honest", () => {
    const asset = normalizeRwasStockRow({
      id: "nvidia",
      symbol: "nvda",
      name: "Nvidia",
      asset_type: "stock",
      image,
      tokenized_market_data: {
        current_price: 121.15,
        market_cap: 394_426_236,
        total_volume: 168_778_904,
        high_24h: 126.4,
        low_24h: 120.08,
        price_change_percentage_24h: -3.93,
        price_change_percentage_1h_in_currency: 0.42,
        price_change_percentage_7d_in_currency: -7.51,
        sparkline_in_7d: { price: [130.43, 121.15] },
        last_updated: "2026-12-15T19:21:50Z",
      },
    });
    expect(asset).toMatchObject({
      id: "nvidia",
      symbol: "NVDA",
      name: "Nvidia",
      priceUsd: 121.15,
      change24hPct: -3.93,
      change1hPct: 0.42,
      change7dPct: -7.51,
      marketCapUsd: 394_426_236,
      issuer: null,
      imageUrl: image,
      sparkline7d: [130.43, 121.15],
    });
    expect(normalizeRwasStockRow({
      id: "tesla",
      symbol: "tsla",
      name: "Tesla",
      asset_type: "stock",
      tokenized_market_data: { current_price: 367.27, price_change_percentage_24h: 1.2 },
    })).toMatchObject({
      change1hPct: null,
      change7dPct: null,
      sparkline7d: [],
    });
    expect(normalizeRwasStockRow({
      id: "nvidia",
      symbol: "nvda",
      name: "Nvidia",
      asset_type: "etf",
    })).toBeNull();
    expect(normalizeRwasStockRow({ id: "nvidia" })).toBeNull();
  });

  it("labels xStocks fallback rows with the xStocks issuer", () => {
    const assets = parseXstocksFallbackPayload([
      {
        id: "nvidia-xstock",
        symbol: "nvdax",
        name: "NVIDIA xStock",
        image,
        current_price: 121.25,
        market_cap: 123_832_083,
        total_volume: 6_752_513,
        price_change_percentage_24h: -3.92,
        price_change_percentage_1h_in_currency: -0.4,
        price_change_percentage_7d_in_currency: -8.2,
        sparkline_in_7d: { price: [120, 121.25] },
        last_updated: "2026-12-15T19:22:54.000Z",
      },
    ]);
    expect(assets).toHaveLength(1);
    expect(assets[0]).toMatchObject({
      id: "nvidia-xstock",
      issuer: "xStocks",
      priceUsd: 121.25,
      sparkline7d: [120, 121.25],
    });
  });

  it("rejects non-array payloads", () => {
    expect(() => parseRwasStocksPayload({})).toThrow();
    expect(() => parseXstocksFallbackPayload(null)).toThrow();
  });
});

describe("stocks service", () => {
  it("uses CoinGecko RWA stock markets when available", async () => {
    const fetchMock = vi.fn(async () => jsonResponse([
      {
        id: "tesla",
        symbol: "tsla",
        name: "Tesla",
        asset_type: "stock",
        image,
        tokenized_market_data: { current_price: 367.27, last_updated: "2026-12-15T19:21:50Z" },
      },
    ]));
    vi.stubGlobal("fetch", fetchMock);
    const snapshot = await getStocksMarkets();
    expect(snapshot).toMatchObject({
      mode: "rwas",
      fallback: false,
      count: 1,
      source: "CoinGecko /rwas/markets",
      stale: false,
    });
    expect(snapshot.assets[0]).toMatchObject({ id: "tesla", priceUsd: 367.27 });
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain(
      "/rwas/markets?asset_type=stock&sparkline=true&price_change_percentage=1h%2C24h%2C7d",
    );
  });

  it("falls back to the labelled xStocks catalog when RWA markets fail", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target.includes("/rwas/markets")) return jsonResponse({ error: "not available" }, 404);
      return jsonResponse([
        {
          id: "nvidia-xstock",
          symbol: "nvdax",
          name: "NVIDIA xStock",
          image,
          current_price: 121.25,
          price_change_percentage_24h: -3.92,
          sparkline_in_7d: { price: [120, 121.25] },
        },
      ]);
    });
    vi.stubGlobal("fetch", fetchMock);
    const snapshot = await getStocksMarkets();
    expect(snapshot).toMatchObject({
      mode: "xstocks-fallback",
      fallback: true,
      source: "CoinGecko /coins/markets",
      label: "xStocks fallback (CoinGecko category=xstocks-ecosystem)",
    });
    expect(snapshot.fallbackReason?.code).toBe("HTTP_ERROR");
    expect(snapshot.assets[0]).toMatchObject({ issuer: "xStocks", priceUsd: 121.25 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String((fetchMock.mock.calls[1] as unknown[])[0])).toContain("category=xstocks-ecosystem");
  });

  it("rejects malformed issuer slugs before calling the provider", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(getStocksMarkets("../bad slug")).rejects.toMatchObject({
      code: "INVALID_INPUT",
      status: 400,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("stock detail", () => {
  it("joins only matching RWA volume timestamps and lists Solana products from metadata", async () => {
    const mint = "So11111111111111111111111111111111111111112";
    const t = 1_780_000_000_000;
    const row = { id: "nvidia", name: "NVIDIA", symbol: "nvda", tokenized_market_data: { current_price: 121 } };
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/rwas/markets")) return jsonResponse([row]);
      if (url.pathname.endsWith("/rwas/nvidia/market_chart") && url.searchParams.get("days") === "7") {
        return jsonResponse({
          tokenized_prices: [[t, 120], [t + 1000, 121]],
          tokenized_total_volumes: [[t, 200], [t + 999, 300]],
        });
      }
      if (url.pathname.endsWith("/rwas/nvidia") && url.searchParams.get("tokens") === "true") {
        return jsonResponse({
          ...row,
          tokens: [
            { id: "nvidia-xstock", name: "NVIDIA xStock", symbol: "nvdax", platforms: { solana: mint }, issuer_details: { name: "xStocks" } },
            { id: "nvidia-eth", name: "NVIDIA E", symbol: "nvdae", platforms: { ethereum: "0x000000000000" } },
          ],
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal("fetch", fetcher);

    await expect(getStockDetail("nvidia", "30d")).rejects.toMatchObject({ code: "INVALID_RANGE" });
    await expect(getStockDetail("absent", "7d")).rejects.toMatchObject({ code: "STOCK_NOT_FOUND" });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const detail = await getStockDetail("nvidia", "7d");
    expect(detail.points).toEqual([
      { t, price: 120, volume: 200 },
      { t: t + 1000, price: 121, volume: null },
    ]);
    expect(detail.products).toEqual([{ id: "nvidia-xstock", name: "NVIDIA xStock", symbol: "NVDAX", mint, network: "Solana", issuer: "xStocks" }]);
    await getStockDetail("nvidia", "7d");
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("keeps the xStocks indicator without inventing timestamps when history fails", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const { pathname } = new URL(String(input));
      if (pathname.endsWith("/coins/markets")) {
        return jsonResponse([{ id: "tesla-xstock", name: "Tesla xStock", symbol: "tslax", current_price: 100, sparkline_in_7d: { price: [98, 100] } }]);
      }
      return jsonResponse({}, 403);
    });
    vi.stubGlobal("fetch", fetcher);
    const detail = await getStockDetail("tesla-xstock", "7d");
    expect(detail).toMatchObject({ mode: "xstocks-fallback", points: [], products: [], asset: { sparkline7d: [98, 100] } });
    expect(fetcher.mock.calls.some(([url]) => String(url).includes("/coins/tesla-xstock/market_chart?vs_currency=usd&days=7"))).toBe(true);
  });
});
