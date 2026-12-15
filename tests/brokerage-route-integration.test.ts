import { afterEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/trades/route";
import { ASSETS } from "@/lib/domain/assets";
import {
  handleCreateTradeQuoteProof,
  handleGetTradeQuoteProof,
  type TradeRouteDependencies,
} from "@/lib/server/brokerage/handlers";
import { MemoryBrokerageStore } from "@/lib/server/brokerage/store";

const origin = "https://patok.example";
const timestamp = Date.parse("2026-12-16T00:00:00Z");
const epoch = timestamp / 1000;
const appId = "test-privy-app";
const address = ASSETS.SOL.mint;

function deps(user = "did:privy:fixture-owner"): TradeRouteDependencies {
  return {
    enabled: () => true,
    config: () => ({
      origin,
      privyAppId: appId,
      databaseUrl: "postgresql://unused.invalid/fixture",
      solanaRpcUrl: "https://rpc.invalid",
    }),
    now: () => timestamp,
    verifyToken: async ({ kind }) => ({
      sub: user,
      sid: "fixture-session",
      iss: "privy.io",
      aud: appId,
      exp: epoch + 600,
      iat: epoch - 1,
      ...(kind === "id" ? {
        linked_accounts: [{ type: "wallet", chain_type: "solana", wallet_client_type: "privy", address, wallet_index: 0 }],
      } : {}),
    }),
    store: new MemoryBrokerageStore(),
    fetchReference: async () => ({
      solUsd: 50,
      usdcUsd: 1,
      solUpdatedAtSec: epoch - 200,
      usdcUpdatedAtSec: epoch - 200,
    }),
    fetchOrder: vi.fn(async () => { throw new Error("Stale references must block the provider call."); }),
  };
}

function request(method: "POST" | "GET", body?: unknown, site = origin) {
  return new Request(origin + "/api/trades", {
    method,
    headers: {
      Origin: site,
      Authorization: "Bearer aaa.bbb.ccc",
      "privy-id-token": "aaa.bbb.ccc",
      "Idempotency-Key": "patok-intent-1",
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

afterEach(() => vi.unstubAllEnvs());

describe("brokerage quote routes", () => {
  it("advertises disabled quotes without touching the wallet or database", async () => {
    vi.stubEnv("PATOK_BROKERAGE_ENABLED", "");
    expect(await GET().json()).toEqual({
      mode: "quote-proof",
      enabled: false,
      cluster: "mainnet-beta",
      directions: ["USDC_TO_SOL", "SOL_TO_USDC"],
    });
    expect((await POST(request("POST", {}))).status).toBe(503);
  });

  it("blocks stale quotes, reuses an intent, and only shows the proof to its owner", async () => {
    const runtime = deps();
    const body = { direction: "USDC_TO_SOL", amountAtomic: "1000000", minOutAtomic: "18000000" };
    const first = await (await handleCreateTradeQuoteProof(request("POST", body), runtime)).json();
    const second = await (await handleCreateTradeQuoteProof(request("POST", body), runtime)).json();
    expect(first).toMatchObject({
      replayed: false,
      proof: { status: "blocked", walletAddress: address, quote: null, signing: { allowed: false }, receipt: null },
    });
    expect(second).toMatchObject({ replayed: true, proof: { id: first.proof.id } });
    expect(runtime.fetchOrder).not.toHaveBeenCalled();

    const result = await handleGetTradeQuoteProof(request("GET"), first.proof.id, runtime);
    expect(result.status).toBe(200);
    await expect(handleGetTradeQuoteProof(request("GET"), first.proof.id, {
      ...deps("did:privy:other-owner"),
      store: runtime.store,
    })).rejects.toMatchObject({ code: "QUOTE_NOT_FOUND" });
  });

  it("rejects a foreign origin and caller-supplied wallet before any quote call", async () => {
    const runtime = deps();
    await expect(handleCreateTradeQuoteProof(request("POST", {}, "https://other.example"), runtime))
      .rejects.toMatchObject({ code: "ORIGIN_NOT_ALLOWED" });
    await expect(handleCreateTradeQuoteProof(request("POST", {
      direction: "SOL_TO_USDC", amountAtomic: "1000000000", minOutAtomic: "40000000", walletAddress: address,
    }), runtime)).rejects.toMatchObject({ code: "INVALID_REQUEST" });
    expect(runtime.fetchOrder).not.toHaveBeenCalled();
  });
});
