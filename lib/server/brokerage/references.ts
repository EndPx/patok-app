import { z } from "zod";
import { computeReferenceOutput, U64_MAX } from "@/lib/domain/atomic";
import { coinGeckoBaseUrl, coinGeckoHeaders } from "./config";
import { BrokerageError } from "./errors";
import { DEFAULT_MAX_REFERENCE_GAP_BPS, MAX_REFERENCE_GAP_BPS, type BrokeragePair } from "./pairs";

/**
 * CoinGecko is the active market-reference guard for brokerage quotes:
 *  - both SOL and USDC USD prices come from one fresh /simple/price response;
 *  - each asset's last_updated_at is checked (max age 120s, skew 60s, future 5s);
 *  - freshness is evaluated on every quote and never served from a stale cache;
 *  - if the guard fails, the proof is blocked and signing stays closed.
 */
export const REFERENCE_POLICY_VERSION = "brokerage-reference-v1";
export const REFERENCE_SOURCE = "CoinGecko /simple/price";
export const MAX_REFERENCE_AGE_MS = 120_000;
export const MAX_REFERENCE_SKEW_MS = 60_000;
export const MAX_REFERENCE_FUTURE_MS = 5_000;

const REFERENCE_PATH =
  "/simple/price?ids=solana,usd-coin&vs_currencies=usd&include_last_updated_at=true";

const coinGeckoReferenceSchema = z
  .object({
    solana: z
      .object({
        usd: z.number().positive().finite(),
        last_updated_at: z.number().int().positive(),
      })
      .loose(),
    "usd-coin": z
      .object({
        usd: z.number().positive().finite(),
        last_updated_at: z.number().int().positive(),
      })
      .loose(),
  })
  .loose();

export type CoinGeckoReferenceRaw = {
  solUsd: number;
  usdcUsd: number;
  solUpdatedAtSec: number;
  usdcUpdatedAtSec: number;
};

export type ReferenceGuard = {
  policyVersion: string;
  source: string;
  fresh: boolean;
  reasons: string[];
  solUsd: number | null;
  usdcUsd: number | null;
  solUpdatedAt: string | null;
  usdcUpdatedAt: string | null;
  observedAt: string;
  ageMs: number | null;
  skewMs: number | null;
  maxAgeMs: number;
  maxSkewMs: number;
  referenceOutAtomic: string | null;
  maxReferenceGapBps: number;
  marketFloorAtomic: string | null;
  userMinOutAtomic: string;
  effectiveFloorAtomic: string;
};

export function parseCoinGeckoReference(raw: unknown): CoinGeckoReferenceRaw {
  const parsed = coinGeckoReferenceSchema.safeParse(raw);
  if (!parsed.success) {
    throw new BrokerageError("REFERENCE_UNAVAILABLE", 503);
  }
  return {
    solUsd: parsed.data.solana.usd,
    usdcUsd: parsed.data["usd-coin"].usd,
    solUpdatedAtSec: parsed.data.solana.last_updated_at,
    usdcUpdatedAtSec: parsed.data["usd-coin"].last_updated_at,
  };
}

export async function fetchFreshCoinGeckoReference(
  fetchImpl: typeof fetch = fetch,
): Promise<CoinGeckoReferenceRaw> {
  let response: Response;
  try {
    response = await fetchImpl(`${coinGeckoBaseUrl()}${REFERENCE_PATH}`, {
      method: "GET",
      headers: {
        accept: "application/json",
        "user-agent": "Patok/0.1 (brokerage quote proof; +https://patok.local)",
        ...coinGeckoHeaders(),
      },
      cache: "no-store",
      signal: AbortSignal.timeout(6_000),
    });
  } catch (err) {
    if (err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError")) {
      throw new BrokerageError("PROVIDER_TIMEOUT", 504);
    }
    throw new BrokerageError("REFERENCE_UNAVAILABLE", 503);
  }
  if (response.status === 429) throw new BrokerageError("RATE_LIMITED", 429);
  if (!response.ok) throw new BrokerageError("REFERENCE_UNAVAILABLE", 503);
  let raw: unknown;
  try {
    raw = await response.json();
  } catch {
    throw new BrokerageError("REFERENCE_UNAVAILABLE", 503);
  }
  return parseCoinGeckoReference(raw);
}

function ceilMulBps(value: bigint, bps: number): bigint {
  const keep = BigInt(10_000 - bps);
  return (value * keep + 9_999n) / 10_000n;
}

export function evaluateReferenceGuard(input: {
  raw: CoinGeckoReferenceRaw;
  pair: BrokeragePair;
  inAtomic: bigint;
  userMinOutAtomic: bigint;
  maxReferenceGapBps?: number;
  now: number;
}): ReferenceGuard {
  const gapBps = input.maxReferenceGapBps ?? DEFAULT_MAX_REFERENCE_GAP_BPS;
  if (
    !Number.isInteger(gapBps) || gapBps < 0 || gapBps > MAX_REFERENCE_GAP_BPS ||
    input.inAtomic <= 0n || input.inAtomic > U64_MAX ||
    input.userMinOutAtomic <= 0n || input.userMinOutAtomic > U64_MAX
  ) {
    throw new BrokerageError("INVALID_REQUEST", 400);
  }
  const raw = input.raw;
  if (
    !Number.isFinite(raw.solUsd) || raw.solUsd <= 0 ||
    !Number.isFinite(raw.usdcUsd) || raw.usdcUsd <= 0 ||
    !Number.isInteger(raw.solUpdatedAtSec) || raw.solUpdatedAtSec <= 0 ||
    !Number.isInteger(raw.usdcUpdatedAtSec) || raw.usdcUpdatedAtSec <= 0
  ) {
    throw new BrokerageError("REFERENCE_UNAVAILABLE", 503);
  }

  const solMs = raw.solUpdatedAtSec * 1000;
  const usdcMs = raw.usdcUpdatedAtSec * 1000;
  const ages = [input.now - solMs, input.now - usdcMs];
  const maxAge = Math.max(...ages);
  const skew = Math.abs(solMs - usdcMs);
  const future = Math.max(solMs - input.now, usdcMs - input.now);
  const reasons: string[] = [];
  if (future > MAX_REFERENCE_FUTURE_MS) reasons.push("REFERENCE_TIMESTAMP_FUTURE");
  if (maxAge > MAX_REFERENCE_AGE_MS) reasons.push("REFERENCE_STALE");
  if (skew > MAX_REFERENCE_SKEW_MS) reasons.push("REFERENCE_SKEW_TOO_LARGE");

  let referenceOut: bigint;
  try {
    referenceOut = computeReferenceOutput(
      input.inAtomic,
      input.pair.input.symbol === "SOL" ? raw.solUsd : raw.usdcUsd,
      input.pair.output.symbol === "SOL" ? raw.solUsd : raw.usdcUsd,
      input.pair.input.decimals,
      input.pair.output.decimals,
    );
  } catch {
    throw new BrokerageError("REFERENCE_UNAVAILABLE", 503);
  }
  if (referenceOut <= 0n || referenceOut > U64_MAX) {
    throw new BrokerageError("REFERENCE_UNAVAILABLE", 503);
  }
  const marketFloor = ceilMulBps(referenceOut, gapBps);
  if (marketFloor <= 0n || marketFloor > U64_MAX) {
    throw new BrokerageError("REFERENCE_UNAVAILABLE", 503);
  }
  const effectiveFloor = marketFloor > input.userMinOutAtomic ? marketFloor : input.userMinOutAtomic;
  if (effectiveFloor <= 0n || effectiveFloor > U64_MAX) {
    throw new BrokerageError("REFERENCE_UNAVAILABLE", 503);
  }
  const fresh = reasons.length === 0;
  return {
    policyVersion: REFERENCE_POLICY_VERSION,
    source: REFERENCE_SOURCE,
    fresh,
    reasons: fresh ? [] : reasons,
    solUsd: raw.solUsd,
    usdcUsd: raw.usdcUsd,
    solUpdatedAt: new Date(solMs).toISOString(),
    usdcUpdatedAt: new Date(usdcMs).toISOString(),
    observedAt: new Date(input.now).toISOString(),
    ageMs: Math.max(0, maxAge),
    skewMs: skew,
    maxAgeMs: MAX_REFERENCE_AGE_MS,
    maxSkewMs: MAX_REFERENCE_SKEW_MS,
    referenceOutAtomic: referenceOut.toString(),
    maxReferenceGapBps: gapBps,
    marketFloorAtomic: marketFloor.toString(),
    userMinOutAtomic: input.userMinOutAtomic.toString(),
    effectiveFloorAtomic: effectiveFloor.toString(),
  };
}
