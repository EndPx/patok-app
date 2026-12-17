import { afterEach, describe, expect, it, vi } from "vitest";
import { ASSETS } from "../lib/domain/assets";
import { resetBoundedCacheForTests } from "../lib/server/bounded-cache";
import { getSolanaActivity } from "../lib/server/solana-activity";

const ADDRESS = "GgBaCs3NCBuZNbDC7M5jJfP5n7u2vJh5J2e2eXq4F7yA";
const USDC = ASSETS.USDC.mint;

afterEach(() => {
  vi.unstubAllGlobals();
  resetBoundedCacheForTests("activity");
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function rpcResult(id: number, result: unknown): Response {
  return jsonResponse({ jsonrpc: "2.0", id, result });
}

function signature(sig: string, slot: number, blockTime: number, err: unknown = null) {
  return { signature: sig, slot, blockTime, err, confirmationStatus: "finalized" };
}

describe("Solana activity service", () => {
  it("maps finalized signatures and transaction details without inventing amounts", async () => {
    const sigSol = "sig-sol-receive";
    const sigToken = "sig-token-out";
    const sigFailed = "sig-failed";
    const calls: Array<{ method: string; params: unknown[] }> = [];

    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { id: number; method: string; params: unknown[] };
      calls.push({ method: body.method, params: body.params });
      if (body.method === "getSignaturesForAddress") {
        return rpcResult(body.id, [
          signature(sigSol, 300, 1_700_000_000),
          signature(sigToken, 299, 1_699_999_900),
          signature(sigFailed, 298, 1_699_999_800, { InstructionError: [0, "Custom"] }),
        ]);
      }
      if (body.method === "getTransaction") {
        const wanted = body.params[0];
        if (wanted === sigSol) {
          return rpcResult(body.id, {
            slot: 300,
            blockTime: 1_700_000_000,
            meta: {
              err: null,
              preBalances: [1_000_000_000, 5_000_000],
              postBalances: [1_500_000_000, 5_000_000],
              preTokenBalances: [],
              postTokenBalances: [],
            },
            transaction: { message: { accountKeys: [ADDRESS, "OtherAccount"] } },
          });
        }
        if (wanted === sigToken) {
          return rpcResult(body.id, {
            slot: 299,
            blockTime: 1_699_999_900,
            meta: {
              err: null,
              preBalances: [2_000_000, 2_000_000],
              postBalances: [1_995_000, 2_005_000],
              preTokenBalances: [
                { accountIndex: 1, mint: USDC, owner: ADDRESS, uiTokenAmount: { amount: "5000000", decimals: 6 } },
              ],
              postTokenBalances: [
                { accountIndex: 1, mint: USDC, owner: ADDRESS, uiTokenAmount: { amount: "1000000", decimals: 6 } },
              ],
            },
            transaction: { message: { accountKeys: [{ pubkey: ADDRESS }, { pubkey: "OtherAccount" }] } },
          });
        }
        if (wanted === sigFailed) {
          return rpcResult(body.id, {
            slot: 298,
            blockTime: 1_699_999_900,
            meta: {
              err: { InstructionError: [0, "Custom"] },
              preBalances: [2_000_000],
              postBalances: [2_000_000],
              preTokenBalances: [],
              postTokenBalances: [],
            },
            transaction: { message: { accountKeys: [ADDRESS] } },
          });
        }
      }
      return rpcResult(body.id, null);
    }));

    const snapshot = await getSolanaActivity(ADDRESS);
    expect(snapshot).toMatchObject({
      address: ADDRESS,
      cluster: "mainnet-beta",
      commitment: "finalized",
      count: 3,
      source: "Solana RPC",
      stale: false,
      error: null,
    });
    expect(calls.filter((call) => call.method === "getSignaturesForAddress")).toHaveLength(1);
    const txCalls = calls.filter((call) => call.method === "getTransaction");
    expect(txCalls).toHaveLength(3);
    expect(txCalls.every((call) => (call.params[1] as { maxSupportedTransactionVersion?: number }).maxSupportedTransactionVersion === 1)).toBe(true);

    const [sol, token, failed] = snapshot.items;
    expect(sol).toMatchObject({
      signature: sigSol,
      status: "success",
      direction: "in",
      kind: "sol",
      assetSymbol: "SOL",
      amountAtomic: "500000000",
      decimals: 9,
      detailAvailable: true,
    });
    expect(token).toMatchObject({
      signature: sigToken,
      status: "success",
      direction: "out",
      kind: "spl-token",
      assetSymbol: "USDC",
      amountAtomic: "-4000000",
      decimals: 6,
      lamportsDelta: "-5000",
      detailAvailable: true,
    });
    expect(failed).toMatchObject({
      signature: sigFailed,
      status: "failed",
      direction: "neutral",
      kind: "unknown",
      amountAtomic: null,
      detailAvailable: true,
    });
  });

  it("requests version 1 support and parses jsonParsed version 1 transaction responses", async () => {
    const calls: Array<{ method: string; params: unknown[] }> = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { id: number; method: string; params: unknown[] };
      calls.push({ method: body.method, params: body.params });
      if (body.method === "getSignaturesForAddress") {
        return rpcResult(body.id, [signature("sig-v1", 400, 1_700_000_200)]);
      }
      const config = body.params[1] as { maxSupportedTransactionVersion?: number };
      if (config.maxSupportedTransactionVersion !== 1) {
        return jsonResponse({
          jsonrpc: "2.0",
          id: body.id,
          error: {
            code: -32015,
            message: 'Transaction version (1) is not supported by the requesting client. Please try the request again with the following configuration parameter: "maxSupportedTransactionVersion": 1',
          },
        });
      }
      return rpcResult(body.id, {
        slot: 400,
        blockTime: 1_700_000_200,
        version: 1,
        meta: {
          err: null,
          preBalances: [5_000_000, 1_000_000, 0],
          postBalances: [4_995_000, 1_000_000, 0],
          preTokenBalances: [
            { accountIndex: 2, mint: USDC, owner: ADDRESS, uiTokenAmount: { amount: "10000000", decimals: 6 } },
          ],
          postTokenBalances: [
            { accountIndex: 2, mint: USDC, owner: ADDRESS, uiTokenAmount: { amount: "12500000", decimals: 6 } },
          ],
        },
        transaction: {
          signatures: ["sig-v1"],
          message: {
            accountKeys: [
              { pubkey: ADDRESS, signer: true, source: "transaction", writable: true },
              { pubkey: "OtherAccount", signer: false, source: "transaction", writable: false },
              { pubkey: "TokenAccount", signer: false, source: "transaction", writable: true },
            ],
            instructions: [],
            recentBlockhash: "11111111111111111111111111111111",
            transactionConfig: { computeUnitLimit: 54400, heapSize: null, loadedAccountsDataSizeLimit: 13598720, priorityFee: 8664 },
          },
        },
      });
    }));

    const snapshot = await getSolanaActivity(ADDRESS);
    const txConfig = calls.find((call) => call.method === "getTransaction")?.params[1] as { maxSupportedTransactionVersion?: number };
    expect(txConfig.maxSupportedTransactionVersion).toBe(1);
    expect(snapshot.items).toHaveLength(1);
    expect(snapshot.items[0]).toMatchObject({
      signature: "sig-v1",
      status: "success",
      direction: "in",
      kind: "spl-token",
      assetSymbol: "USDC",
      amountAtomic: "2500000",
      decimals: 6,
      lamportsDelta: "-5000",
      detailAvailable: true,
      detailError: null,
    });
  });

  it("keeps legacy and version 0 jsonParsed responses working with version 1 requested", async () => {
    const calls: Array<{ method: string; params: unknown[] }> = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { id: number; method: string; params: unknown[] };
      calls.push({ method: body.method, params: body.params });
      if (body.method === "getSignaturesForAddress") {
        return rpcResult(body.id, [
          signature("sig-legacy", 402, 1_700_000_400),
          signature("sig-v0", 401, 1_700_000_300),
        ]);
      }
      if (body.params[0] === "sig-legacy") {
        return rpcResult(body.id, {
          slot: 402,
          blockTime: 1_700_000_400,
          meta: {
            err: null,
            preBalances: [1_000_000_000, 5_000_000],
            postBalances: [1_500_000_000, 5_000_000],
            preTokenBalances: [],
            postTokenBalances: [],
          },
          transaction: { message: { accountKeys: [ADDRESS, "OtherAccount"] } },
        });
      }
      return rpcResult(body.id, {
        slot: 401,
        blockTime: 1_700_000_300,
        version: 0,
        meta: {
          err: null,
          preBalances: [2_000_000, 2_000_000],
          postBalances: [1_995_000, 2_005_000],
          preTokenBalances: [
            { accountIndex: 1, mint: USDC, owner: ADDRESS, uiTokenAmount: { amount: "5000000", decimals: 6 } },
          ],
          postTokenBalances: [
            { accountIndex: 1, mint: USDC, owner: ADDRESS, uiTokenAmount: { amount: "1000000", decimals: 6 } },
          ],
        },
        transaction: {
          message: {
            accountKeys: [
              { pubkey: ADDRESS, signer: true, source: "transaction", writable: true },
              { pubkey: "TokenAccount", signer: false, source: "lookupTable", writable: true },
            ],
            addressTableLookups: [],
          },
        },
      });
    }));

    const snapshot = await getSolanaActivity(ADDRESS);
    expect(calls.filter((call) => call.method === "getTransaction").every((call) =>
      (call.params[1] as { maxSupportedTransactionVersion?: number }).maxSupportedTransactionVersion === 1)).toBe(true);
    expect(snapshot.items.map(({ signature, kind, direction, amountAtomic, detailAvailable }) => ({
      signature, kind, direction, amountAtomic, detailAvailable,
    }))).toEqual([
      { signature: "sig-legacy", kind: "sol", direction: "in", amountAtomic: "500000000", detailAvailable: true },
      { signature: "sig-v0", kind: "spl-token", direction: "out", amountAtomic: "-4000000", detailAvailable: true },
    ]);
  });

  it("keeps partial v1 failures isolated per row when another v1 row succeeds", async () => {
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { id: number; method: string; params: unknown[] };
      if (body.method === "getSignaturesForAddress") {
        return rpcResult(body.id, [
          signature("sig-v1-ok", 403, 1_700_000_500),
          signature("sig-v1-failed-detail", 401, 1_700_000_450),
        ]);
      }
      if (body.params[0] === "sig-v1-ok") {
        return rpcResult(body.id, {
          slot: 403,
          blockTime: 1_700_000_500,
          version: 1,
          meta: {
            err: null,
            preBalances: [10_000_000],
            postBalances: [10_000_000],
            preTokenBalances: [
              { accountIndex: 0, mint: ASSETS.JUP.mint, owner: ADDRESS, uiTokenAmount: { amount: "1000000", decimals: 6 } },
            ],
            postTokenBalances: [
              { accountIndex: 0, mint: ASSETS.JUP.mint, owner: ADDRESS, uiTokenAmount: { amount: "3500000", decimals: 6 } },
            ],
          },
          transaction: {
            message: {
              accountKeys: [{ pubkey: ADDRESS, signer: true, source: "transaction", writable: true }],
              transactionConfig: { computeUnitLimit: 50000, heapSize: null, loadedAccountsDataSizeLimit: 100000, priorityFee: 1 },
            },
          },
        });
      }
      return jsonResponse({ jsonrpc: "2.0", id: body.id, error: { code: -32000, message: "node unavailable" } });
    }));

    const snapshot = await getSolanaActivity(ADDRESS);
    expect(snapshot.items).toHaveLength(2);
    expect(snapshot.items[0]).toMatchObject({
      signature: "sig-v1-ok",
      status: "success",
      direction: "in",
      kind: "spl-token",
      assetSymbol: "JUP",
      amountAtomic: "2500000",
      detailAvailable: true,
      detailError: null,
    });
    expect(snapshot.items[1]).toMatchObject({
      signature: "sig-v1-failed-detail",
      status: "success",
      direction: "unknown",
      kind: "unknown",
      amountAtomic: null,
      detailAvailable: false,
    });
    expect(snapshot.items[1].detailError).toContain("node unavailable");
  });

  it("keeps partial transaction detail failures explicit instead of fabricating rows", async () => {
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { id: number; method: string };
      if (body.method === "getSignaturesForAddress") {
        return rpcResult(body.id, [signature("sig-missing-detail", 100, 1_700_000_000)]);
      }
      return jsonResponse({ jsonrpc: "2.0", id: body.id, error: { code: -32000, message: "node unavailable" } });
    }));

    const snapshot = await getSolanaActivity(ADDRESS);
    expect(snapshot.items).toHaveLength(1);
    expect(snapshot.items[0]).toMatchObject({
      signature: "sig-missing-detail",
      status: "success",
      direction: "unknown",
      kind: "unknown",
      amountAtomic: null,
      detailAvailable: false,
    });
    expect(snapshot.items[0].detailError).toContain("node unavailable");
  });

  it("caches results per address within the cache window", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { id: number; method: string };
      if (body.method === "getSignaturesForAddress") return rpcResult(body.id, []);
      return rpcResult(body.id, null);
    });
    vi.stubGlobal("fetch", fetchMock);
    const first = await getSolanaActivity(ADDRESS);
    const second = await getSolanaActivity(ADDRESS);
    expect(first.count).toBe(0);
    expect(second.count).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rejects malformed signature payloads", async () => {
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { id: number; method: string };
      return rpcResult(body.id, { not: "an array" });
    }));
    await expect(getSolanaActivity(ADDRESS)).rejects.toMatchObject({ code: "INVALID_PAYLOAD" });
  });
});
