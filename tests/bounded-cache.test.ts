import { afterEach, describe, expect, it, vi } from "vitest";
import {
  boundedGetOrFetch,
  resetBoundedCacheForTests,
  toCacheIssue,
} from "../lib/server/bounded-cache";

afterEach(() => {
  vi.useRealTimers();
  resetBoundedCacheForTests();
});

describe("bounded cache", () => {
  it("serves within TTL, falls back to stale with the original timestamp, then expires", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000);
    const fetcher = vi.fn(async () => ({ value: 1 }));
    const options = {
      ttlMs: 100,
      staleTtlMs: 1_000,
      maxKeys: 8,
      fetcher,
    };
    const first = await boundedGetOrFetch("test", "key", options);
    expect(first).toMatchObject({ value: { value: 1 }, fetchedAt: 1_000, stale: false, error: null });
    expect(fetcher).toHaveBeenCalledTimes(1);

    vi.setSystemTime(1_050);
    const fresh = await boundedGetOrFetch("test", "key", options);
    expect(fresh.stale).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(1);

    vi.setSystemTime(1_200);
    const failing = vi.fn(async () => {
      const error = new Error("rate limited") as Error & { code: string };
      error.code = "HTTP_429";
      throw error;
    });
    const stale = await boundedGetOrFetch("test", "key", { ...options, fetcher: failing });
    expect(stale).toMatchObject({
      value: { value: 1 },
      fetchedAt: 1_000,
      stale: true,
      error: { code: "HTTP_429", message: "rate limited" },
    });

    vi.setSystemTime(2_200);
    await expect(boundedGetOrFetch("test", "key", { ...options, fetcher: failing })).rejects.toMatchObject({
      code: "HTTP_429",
    });
  });

  it("evicts least-recently-used entries past maxKeys", async () => {
    for (const key of ["a", "b", "c"]) {
      await boundedGetOrFetch("lru", key, {
        ttlMs: 10_000,
        staleTtlMs: 10_000,
        maxKeys: 2,
        fetcher: async () => key,
      });
    }
    // "a" was evicted, so fetching it calls the fetcher again.
    const fetcher = vi.fn(async () => "a2");
    const result = await boundedGetOrFetch("lru", "a", {
      ttlMs: 10_000,
      staleTtlMs: 10_000,
      maxKeys: 2,
      fetcher,
    });
    expect(result.value).toBe("a2");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("coalesces concurrent in-flight requests", async () => {
    let resolve!: (value: string) => void;
    const pending = new Promise<string>((done) => { resolve = done; });
    const fetcher = vi.fn(() => pending);
    const first = boundedGetOrFetch("inflight", "key", {
      ttlMs: 1_000,
      staleTtlMs: 1_000,
      maxKeys: 2,
      fetcher,
    });
    const second = boundedGetOrFetch("inflight", "key", {
      ttlMs: 1_000,
      staleTtlMs: 1_000,
      maxKeys: 2,
      fetcher,
    });
    await Promise.resolve();
    resolve("shared");
    const [a, b] = await Promise.all([first, second]);
    expect(a.value).toBe("shared");
    expect(b.value).toBe("shared");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("maps non-provider errors without inventing provider codes", () => {
    expect(toCacheIssue(new Error("boom"))).toEqual({
      code: "PROVIDER_ERROR",
      message: "boom",
      retryAfterSeconds: null,
    });
  });
});
