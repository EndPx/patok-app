import { ASSETS } from "@/lib/domain/assets";

/**
 * Canonical Solana mainnet assets for the first brokerage slice.
 * Only SOL and USDC, exact-in, are verified for quote proofs. Nothing outside
 * this table can reach CoinGecko or Jupiter through the brokerage API.
 */
export type BrokerageDirection = "SOL_TO_USDC" | "USDC_TO_SOL";

export type BrokeragePair = Readonly<{
  direction: BrokerageDirection;
  /** Human label, e.g. "SOL → USDC". */
  label: string;
  /** "BUY" means the user buys the non-stable asset with USDC. */
  side: "BUY" | "SELL";
  input: Readonly<{ symbol: "SOL" | "USDC"; mint: string; decimals: number }>;
  output: Readonly<{ symbol: "SOL" | "USDC"; mint: string; decimals: number }>;
  swapMode: "ExactIn";
  /** Verified for quote proof only; signing/execution stays fail-closed. */
  verifiedForSigning: false;
}>;

const SOL = { symbol: "SOL" as const, mint: ASSETS.SOL.mint, decimals: ASSETS.SOL.decimals };
const USDC = { symbol: "USDC" as const, mint: ASSETS.USDC.mint, decimals: ASSETS.USDC.decimals };

export const BROKERAGE_PAIRS: Readonly<Record<BrokerageDirection, BrokeragePair>> = Object.freeze({
  SOL_TO_USDC: Object.freeze({
    direction: "SOL_TO_USDC",
    label: "SOL → USDC",
    side: "SELL",
    input: Object.freeze(SOL),
    output: Object.freeze(USDC),
    swapMode: "ExactIn",
    verifiedForSigning: false,
  }),
  USDC_TO_SOL: Object.freeze({
    direction: "USDC_TO_SOL",
    label: "USDC → SOL",
    side: "BUY",
    input: Object.freeze(USDC),
    output: Object.freeze(SOL),
    swapMode: "ExactIn",
    verifiedForSigning: false,
  }),
});

export const BROKERAGE_DIRECTIONS: readonly BrokerageDirection[] = Object.freeze([
  "SOL_TO_USDC",
  "USDC_TO_SOL",
]);

export const DEFAULT_SLIPPAGE_BPS = 50;
export const MAX_SLIPPAGE_BPS = 100;
export const DEFAULT_MAX_REFERENCE_GAP_BPS = 200;
export const MAX_REFERENCE_GAP_BPS = 1_000;

/** Quote proof lifetime; signing gets an even shorter, separate window. */
export const QUOTE_PROOF_TTL_MS = 60_000;
/** Maximum lifetime accepted from a provider order expiry. */
export const MAX_QUOTE_TTL_MS = 5 * 60_000;

export function isBrokerageDirection(value: unknown): value is BrokerageDirection {
  return value === "SOL_TO_USDC" || value === "USDC_TO_SOL";
}

export function getBrokeragePair(direction: BrokerageDirection): BrokeragePair {
  return BROKERAGE_PAIRS[direction];
}

/** Defense in depth: reject any mint pair that is not the verified table. */
export function assertCanonicalBrokeragePair(inputMint: string, outputMint: string): BrokeragePair {
  for (const direction of BROKERAGE_DIRECTIONS) {
    const pair = BROKERAGE_PAIRS[direction];
    if (pair.input.mint === inputMint && pair.output.mint === outputMint) return pair;
  }
  throw new Error("Unsupported brokerage mint pair.");
}
