import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildCryptoCatalog,
  getCryptoChart,
  joinChartPricesAndVolumes,
  parseMarketChartPayload,
  resetCryptoCacheForTests,
  sanitizeCoinGeckoImageUrl,
} from "../lib/server/crypto-market";

afterEach(() => {
  vi.unstubAllEnvs();
  resetCryptoCacheForTests();
});

describe("crypto market normalization", () => {
  it("only accepts CoinGecko-hosted https image URLs", () => {
    expect(sanitizeCoinGeckoImageUrl("https://coin-images.coingecko.com/coins/images/1/large/bitcoin.png")).toBe(
      "https://coin-images.coingecko.com/coins/images/1/large/bitcoin.png",
    );
    expect(sanitizeCoinGeckoImageUrl("http://coin-images.coingecko.com/coins/images/1/large/bitcoin.png")).toBeNull();
    expect(sanitizeCoinGeckoImageUrl("https://evil.example/bitcoin.png")).toBeNull();
    expect(sanitizeCoinGeckoImageUrl("data:image/png;base64,AAAA")).toBeNull();
  });

  it("builds top 20 plus SOL pinned from the same bulk response", () => {
    const rows = Array.from({ length: 22 }, (_, index) => ({
      id: index === 21 ? "solana" : `coin-${index + 1}`,
      symbol: index === 21 ? "sol" : `c${index + 1}`,
      name: index === 21 ? "Solana" : `Coin ${index + 1}`,
      market_cap_rank: index + 1,
      current_price: 1 + index,
      sparkline_in_7d: { price: [1, 2] },
    }));
    const catalog = buildCryptoCatalog(rows);
    expect(catalog.assets).toHaveLength(21);
    expect(catalog.solPinned).toBe(true);
    expect(catalog.assets[0]).toMatchObject({ id: "solana", pinned: true, rank: 22 });
    expect(catalog.assets[1].id).toBe("coin-1");
  });

  it("joins prices and volumes by exact timestamp only", () => {
    const joined = joinChartPricesAndVolumes(
      [[1000, 10], [2000, 11], [3000, 12]],
      [[1000, 500], [2000, 600], [3999, 999]],
    );
    expect(joined).toEqual([
      { t: 1000, price: 10, volume: 500 },
      { t: 2000, price: 11, volume: 600 },
      { t: 3000, price: 12, volume: null },
    ]);
    expect(() => parseMarketChartPayload({ prices: [[1, 2]], total_volumes: [] })).toThrow();
  });

  it("rejects Max range on demo plan before touching the provider", async () => {
    vi.stubEnv("COINGECKO_API_PLAN", "demo");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(getCryptoChart("bitcoin", "max")).rejects.toMatchObject({
      code: "RANGE_UNSUPPORTED",
      status: 422,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
