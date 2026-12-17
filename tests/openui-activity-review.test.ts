import { describe, expect, it } from "vitest";
import {
  activitySnapshotSchema,
  filterActivityItems,
  formatActivityAmount,
  formatActivityLamports,
  solanaExplorerTxUrl,
  type ActivityItem,
  type ActivitySnapshot,
} from "../lib/domain/activity";
import { buildReviewOpenUiProgram } from "../lib/openui/program";
import type { ReviewDto, RevisionDto } from "../lib/server/review-service";

const ADDRESS = "GgBaCs3NCBuZNbDC7M5jJfP5n7u2vJh5J2e2eXq4F7yA";

const item = (overrides: Partial<ActivityItem> = {}): ActivityItem => ({
  signature: "sig-default",
  slot: 100,
  blockTime: 1_700_000_000,
  blockTimeIso: "2023-11-14T22:13:20.000Z",
  status: "success",
  direction: "in",
  kind: "sol",
  assetSymbol: "SOL",
  amountAtomic: "500000000",
  decimals: 9,
  lamportsDelta: "500000000",
  detailAvailable: true,
  detailError: null,
  ...overrides,
});

const snapshot: ActivitySnapshot = {
  asOf: "2026-12-16T00:00:00.000Z",
  address: ADDRESS,
  cluster: "mainnet-beta",
  commitment: "finalized",
  items: [
    item({ signature: "sig-sol", kind: "sol", direction: "in", status: "success" }),
    item({ signature: "sig-usdc", kind: "spl-token", direction: "out", status: "success", assetSymbol: "USDC", decimals: 6, amountAtomic: "-4000000" }),
    item({ signature: "sig-failed", kind: "unknown", direction: "neutral", status: "failed", assetSymbol: null, amountAtomic: null, decimals: null, lamportsDelta: null, detailAvailable: false, detailError: "node unavailable" }),
  ],
  count: 3,
  source: "Solana RPC",
  endpoint: "getSignaturesForAddress + getTransaction",
  fetchedAt: "2026-12-16T00:00:00.000Z",
  ageSeconds: 12,
  stale: false,
  error: null,
};

const revision = (overrides: Partial<RevisionDto> = {}): RevisionDto => ({
  revision: 2,
  capturedAt: "2026-12-16T01:00:00.000Z",
  ageSeconds: 12,
  fresh: true,
  expiresAt: "2026-12-16T01:01:00.000Z",
  instruction: "refresh",
  policyVersion: 1,
  userMinOutAtomic: "5400000",
  quote: {
    inputMint: "So11111111111111111111111111111111111111112",
    outputMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    inAmountAtomic: "100000000",
    outAmountAtomic: "5600000",
    otherAmountThresholdAtomic: "5500000",
    slippageBps: 50,
    swapMode: "ExactIn",
    router: "metis",
  } as unknown as RevisionDto["quote"],
  decision: {
    status: "meets_minimum",
    gapAtomic: "100000",
    thresholdAtomic: "5500000",
    userMinAtomic: "5400000",
    reason: "The quoted minimum of 5.5 USDC is 0.1 USDC above your 5.4 USDC minimum.",
  },
  reference: { fetchedAt: "2026-12-16T00:59:58.000Z" } as RevisionDto["reference"],
  referenceError: null,
  ...overrides,
});

const review = (overrides: Partial<ReviewDto> = {}): ReviewDto => ({
  id: "review-1",
  createdAt: "2026-12-16T00:59:50.000Z",
  mode: "indicative_read_only",
  pair: {
    input: { symbol: "SOL", name: "Solana", mint: "So11111111111111111111111111111111111111112", decimals: 9 },
    output: { symbol: "USDC", name: "USD Coin", mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", decimals: 6 },
  },
  amountAtomic: "100000000",
  amountSol: "0.1",
  policy: { minOutAtomic: "5400000", minOutUsdc: "5.4", version: 1 },
  revisionCount: 2,
  latest: revision(),
  previous: revision({ revision: 1, instruction: "initial", quote: { ...revision().quote, otherAmountThresholdAtomic: "5300000" } }),
  comparison: {
    sameIntent: true,
    samePolicy: true,
    minDeltaAtomic: "200000",
    minDeltaUsdc: "+0.2",
    outDeltaAtomic: "100000",
    latestVsUserMinAtomic: "100000",
    previousVsUserMinAtomic: "-100000",
    previousDecisionStatus: "below_minimum",
    latestDecisionStatus: "meets_minimum",
  },
  freshnessWindowSeconds: 60,
  viewUrl: "/apps?review=review-1",
  ...overrides,
});

describe("Activity domain", () => {
  it("validates public activity snapshots and rejects malformed items", () => {
    expect(activitySnapshotSchema.safeParse(snapshot).success).toBe(true);
    expect(activitySnapshotSchema.safeParse({ ...snapshot, cluster: "devnet" }).success).toBe(false);
    expect(activitySnapshotSchema.safeParse({
      ...snapshot,
      items: [{ ...snapshot.items[0], status: "pending" }],
    }).success).toBe(false);
  });

  it("filters by actual backend kind, direction and status enums together", () => {
    expect(filterActivityItems(snapshot.items, { kind: "all", direction: "all", status: "all" })).toHaveLength(3);
    expect(filterActivityItems(snapshot.items, { kind: "spl-token", direction: "all", status: "all" }).map(({ signature }) => signature))
      .toEqual(["sig-usdc"]);
    expect(filterActivityItems(snapshot.items, { kind: "all", direction: "out", status: "success" }).map(({ signature }) => signature))
      .toEqual(["sig-usdc"]);
    expect(filterActivityItems(snapshot.items, { kind: "unknown", direction: "neutral", status: "failed" }).map(({ signature }) => signature))
      .toEqual(["sig-failed"]);
    expect(filterActivityItems(snapshot.items, { kind: "sol", direction: "out", status: "all" })).toEqual([]);
  });

  it("builds explorer links and formats signed amounts without floats", () => {
    expect(solanaExplorerTxUrl("sig/with space")).toBe("https://explorer.solana.com/tx/sig%2Fwith%20space?cluster=mainnet-beta");
    expect(formatActivityAmount("500000000", 9, "SOL")).toBe("+0.5 SOL");
    expect(formatActivityAmount("-4000000", 6, "USDC")).toBe("-4 USDC");
    expect(formatActivityAmount("123456789", 6, "USDC")).toBe("+123.4568 USDC");
    expect(formatActivityAmount(null, 6, "USDC")).toBe("Unavailable");
    expect(formatActivityLamports("-5000")).toBe("-0.000005 SOL");
    expect(formatActivityLamports(null)).toBe("Unavailable");
  });
});

describe("Review OpenUI program v2", () => {
  it("renders delta, comparison, expiry and new-review action deterministically", () => {
    const result = buildReviewOpenUiProgram(review());
    expect(result.generator).toBe("patok-openui-template-v2");
    expect(result.kind).toBe("review");
    expect(result.viewId).toBe("review-1");
    expect(result.program).toMatch(/^root = ProofCard\("Review SOL → USDC"/);
    expect(result.program).toContain("@RefreshQuote(\"review-1\")");
    expect(result.program).toContain("@NewReview(\"0.1\", \"5.4\")");
    expect(result.program).toContain("\"Create new review\"");
    expect(result.program).toContain("\"Decision delta\", \"+0.1 USDC · above minimum\"");
    expect(result.program).toContain("\"Previous quoted minimum\", \"5.3 USDC · revision 01\"");
    expect(result.program).toContain("\"Revision change\", \"+0.2 USDC vs rev 01 · same user minimum\"");
    expect(result.program).toContain("Fresh · expires");
    expect(result.program).toContain(JSON.stringify("2026-12-16T01:01:00.000Z"));
    expect(buildReviewOpenUiProgram(review()).program).toBe(result.program);
  });

  it("shows below-minimum and expired states explicitly", () => {
    const below = buildReviewOpenUiProgram(review({
      latest: revision({
        decision: {
          status: "below_minimum",
          gapAtomic: "-50000",
          thresholdAtomic: "5350000",
          userMinAtomic: "5400000",
          reason: "The quoted minimum is below your minimum.",
        },
      }),
      comparison: null,
      previous: null,
    }));
    expect(below.program).toContain("\"below_minimum\"");
    expect(below.program).toContain("\"Decision delta\", \"−0.05 USDC · below minimum\"");
    expect(below.program).not.toContain("Previous quoted minimum");

    const expired = buildReviewOpenUiProgram(review({
      latest: revision({ fresh: false, ageSeconds: 75 }),
    }));
    expect(expired.program).toContain("\"expired\"");
    expect(expired.program).toContain("Quote is 75 seconds old. Refresh to review within the 60-second window.");
    expect(expired.program).toContain("Expired · expires");
  });
});
