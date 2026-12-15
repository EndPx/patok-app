import { afterEach, describe, expect, it, vi } from "vitest";
import { readBrokerageReadiness, tradePair } from "@/app/apps/trade/brokerage-client";

const signal = new AbortController().signal;
const availability = {
  mode: "quote-proof",
  enabled: true,
  cluster: "mainnet-beta",
  directions: ["USDC_TO_SOL", "SOL_TO_USDC"],
};

afterEach(() => vi.unstubAllGlobals());

describe("trade quote API", () => {
  it("keeps the form disabled when the server has quotes turned off", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ ...availability, enabled: false })));
    expect(await readBrokerageReadiness(signal)).toEqual({ kind: "disabled" });
  });

  it("binds a buy quote to the approved pair and the same wallet", async () => {
    const { input, output, direction } = tradePair("BUY");
    const proof = {
      id: "quote-1",
      walletAddress: "wallet",
      cluster: "mainnet-beta",
      direction,
      side: "BUY",
      status: "ready",
      reasons: [],
      inputMint: input.mint,
      outputMint: output.mint,
      inputDecimals: input.decimals,
      outputDecimals: output.decimals,
      amountAtomic: "1000000",
      userMinOutAtomic: "12000000",
      expiresAt: "2026-12-16T00:01:00Z",
      orderExpiresAt: null,
      expired: false,
      quote: {
        outAmountAtomic: "14000000",
        otherAmountThresholdAtomic: "13000000",
        router: "metis",
        feeBps: null,
        feeMint: null,
      },
      signing: { allowed: false },
    };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json(availability))
      .mockResolvedValueOnce(Response.json({ mode: "quote-proof", proof }))
      .mockResolvedValueOnce(Response.json({ mode: "quote-proof", proof: { ...proof, walletAddress: "other-wallet" } }));
    vi.stubGlobal("fetch", fetchMock);

    const state = await readBrokerageReadiness(signal);
    if (state.kind !== "ready") throw new Error("Quote form should be ready");
    const trade = { side: "BUY" as const, owner: "wallet", amountAtomic: "1000000", minOutAtomic: "12000000" };
    const credentials = { accessToken: "fixture-access", identityToken: "fixture-identity" };
    expect(await state.client.quote(trade, credentials, "intent-1")).toEqual(proof);
    expect(fetchMock.mock.calls[1][0]).toBe("/api/trades");
    const request = fetchMock.mock.calls[1][1] as RequestInit;
    const headers = new Headers(request.headers);
    expect(headers.get("Idempotency-Key")).toBe("intent-1");
    expect(headers.get("privy-id-token")).toBe("fixture-identity");
    expect(JSON.parse(String(request.body))).toEqual({
      direction: "USDC_TO_SOL",
      amountAtomic: "1000000",
      minOutAtomic: "12000000",
    });
    await expect(state.client.quote(trade, credentials, "intent-2")).rejects.toThrow("does not match");
  });
});
