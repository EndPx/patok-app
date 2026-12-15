import { afterEach, describe, expect, it, vi } from "vitest";
import { decideQuote } from "../lib/domain/decision";
import { atomicStringSchema } from "../lib/domain/schemas";
import { fetchJson } from "../lib/providers/http";
import { getOrFetch, resetCacheForTests } from "../lib/server/cache";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  resetCacheForTests();
});

const limited = () => fetchJson("https://example.invalid/market", {
  label: "CoinGecko",
  retries: 0,
  fetchImpl: async () => new Response("{}", { status: 429 }),
});

describe("market rate limit", () => {
  it("surfaces a cold 429 instead of fabricating prices", async () => {
    vi.stubEnv("PATOK_CACHE_DISABLE", "1");
    resetCacheForTests();
    await expect(getOrFetch("market", { ttlMs: 10, staleTtlMs: 100, fetcher: limited }))
      .rejects.toMatchObject({ code: "HTTP_429" });
  });

  it("returns a stale price with the original timestamp, then expires it", async () => {
    vi.stubEnv("PATOK_CACHE_DISABLE", "1");
    resetCacheForTests();
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const options = { ttlMs: 10, staleTtlMs: 100 };
    await getOrFetch("market", { ...options, fetcher: async () => ({ SOL: 80 }) });
    vi.setSystemTime(1050);
    await expect(getOrFetch("market", { ...options, fetcher: limited })).resolves.toMatchObject({
      value: { SOL: 80 }, fetchedAt: 1000, stale: true, error: { code: "HTTP_429" },
    });
    vi.setSystemTime(1101);
    await expect(getOrFetch("market", { ...options, fetcher: limited })).rejects.toMatchObject({ code: "HTTP_429" });
  });
});

describe("minimum output guard", () => {
  it("blocks a one-unit shortfall beyond Number's safe integer range", () => {
    const userMinAtomic = 9007199254740993n;
    const input = { userMinAtomic, policyVersion: 1, outputDecimals: 6 };
    expect(decideQuote({ ...input, thresholdAtomic: userMinAtomic - 1n }))
      .toMatchObject({ status: "below_minimum", gapAtomic: -1n });
    expect(decideQuote({ ...input, thresholdAtomic: userMinAtomic }))
      .toMatchObject({ status: "meets_minimum", gapAtomic: 0n });
  });

  it.each([1, "1.2", "1e6", "0", "18446744073709551616"])("rejects invalid atomic minimum %s", (value) => {
    expect(atomicStringSchema.safeParse(value).success).toBe(false);
  });
});
