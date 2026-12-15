import type { AssetConfig } from "./assets";
import { computeReferenceOutput, gapBps } from "./atomic";

export type DecisionStatus = "meets_minimum" | "below_minimum";

export type QuoteDecision = {
  status: DecisionStatus;
  /** threshold - userMinOut, signed atomic USDC. */
  gapAtomic: bigint;
  thresholdAtomic: bigint;
  userMinAtomic: bigint;
  reason: string;
  policyVersion: number;
};

export const QUOTE_FRESHNESS_MS = 60_000;
export const REFERENCE_FRESHNESS_MS = 120_000;
export const REFERENCE_SKEW_MS = 60_000;

export function decideQuote(args: {
  thresholdAtomic: bigint;
  userMinAtomic: bigint;
  policyVersion: number;
  outputDecimals: number;
  formatAmount?: (atomic: bigint) => string;
}): QuoteDecision {
  const { thresholdAtomic, userMinAtomic, policyVersion, outputDecimals } = args;
  const fmt = args.formatAmount ?? ((n: bigint) => `${n}`);
  const gapAtomic = thresholdAtomic - userMinAtomic;
  if (gapAtomic >= 0n) {
    return {
      status: "meets_minimum",
      gapAtomic,
      thresholdAtomic,
      userMinAtomic,
      policyVersion,
      reason:
        gapAtomic === 0n
          ? `The quoted minimum of ${fmt(thresholdAtomic)} USDC exactly matches your ${fmt(userMinAtomic)} USDC minimum.`
          : `The quoted minimum of ${fmt(thresholdAtomic)} USDC is ${fmt(gapAtomic)} USDC above your ${fmt(userMinAtomic)} USDC minimum.`,
    };
  }
  void outputDecimals;
  return {
    status: "below_minimum",
    gapAtomic,
    thresholdAtomic,
    userMinAtomic,
    policyVersion,
    reason: `The quoted minimum of ${fmt(thresholdAtomic)} USDC is ${fmt(-gapAtomic)} USDC below your ${fmt(userMinAtomic)} USDC minimum.`,
  };
}

export type ReferenceSnapshot = {
  solUsd: number;
  usdcUsd: number;
  solUpdatedAt: string;
  usdcUpdatedAt: string;
  fetchedAt: string;
  ageMs: number;
  fresh: boolean;
  staleReason: string | null;
  referenceOutputAtomic: string;
  gapBps: number;
  source: "CoinGecko /simple/price";
};

export function buildReferenceSnapshot(args: {
  inputAsset: AssetConfig;
  outputAsset: AssetConfig;
  inAtomic: bigint;
  solUsd: number;
  usdcUsd: number;
  solUpdatedAt: number;
  usdcUpdatedAt: number;
  fetchedAt: number;
  now: number;
  thresholdAtomic: bigint;
}): ReferenceSnapshot {
  const reference = computeReferenceOutput(
    args.inAtomic,
    args.solUsd,
    args.usdcUsd,
    args.inputAsset.decimals,
    args.outputAsset.decimals,
  );
  const ages = [args.now - args.solUpdatedAt * 1000, args.now - args.usdcUpdatedAt * 1000];
  const maxAge = Math.max(...ages);
  const skew = Math.abs(args.solUpdatedAt - args.usdcUpdatedAt) * 1000;
  const future = Math.max(args.solUpdatedAt * 1000 - args.now, args.usdcUpdatedAt * 1000 - args.now);
  let staleReason: string | null = null;
  if (future > 5_000) staleReason = "CoinGecko price timestamp is in the future.";
  else if (maxAge > REFERENCE_FRESHNESS_MS) {
    staleReason = `CoinGecko reference price is ${Math.round(maxAge / 1000)} seconds old (limit ${REFERENCE_FRESHNESS_MS / 1000} seconds).`;
  } else if (skew > REFERENCE_SKEW_MS) {
    staleReason = `SOL and USDC price timestamp gap is ${Math.round(skew / 1000)} seconds old (limit ${REFERENCE_SKEW_MS / 1000} seconds).`;
  }
  return {
    solUsd: args.solUsd,
    usdcUsd: args.usdcUsd,
    solUpdatedAt: new Date(args.solUpdatedAt * 1000).toISOString(),
    usdcUpdatedAt: new Date(args.usdcUpdatedAt * 1000).toISOString(),
    fetchedAt: new Date(args.fetchedAt).toISOString(),
    ageMs: Math.max(0, maxAge),
    fresh: staleReason === null,
    staleReason,
    referenceOutputAtomic: reference.toString(),
    gapBps: Number(gapBps(args.thresholdAtomic, reference)),
    source: "CoinGecko /simple/price",
  };
}

export function isQuoteFresh(capturedAt: number, now: number): boolean {
  return now - capturedAt <= QUOTE_FRESHNESS_MS;
}
