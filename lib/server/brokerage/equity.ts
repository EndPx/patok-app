import { z } from "zod";
import { BrokerageError } from "./errors";

/**
 * Tokenized equities are intentionally NOT tradable in the first stage.
 *
 * Requirements for a future stage:
 *  - identity comes from a canonical Solana mint address, never a CoinGecko id
 *    or symbol;
 *  - an issuer-backed eligibility record must exist, be current, and cover the
 *    authenticated wallet;
 *  - CoinGecko RWA/aggregate prices are market context only and can never become
 *    a signable quote or a transaction floor.
 *
 * Until that registry exists on the server, every tokenized-equity request is
 * rejected fail-closed.
 */

const SOLANA_ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export const equityEligibilitySchema = z.object({
  mint: z.string().regex(SOLANA_ADDRESS_RE),
  issuerId: z.string().min(1).max(120),
  symbol: z.string().min(1).max(32),
  walletAddress: z.string().regex(SOLANA_ADDRESS_RE),
  eligible: z.boolean(),
  reviewedAt: z.string().datetime(),
  expiresAt: z.string().datetime(),
  restrictionsComplete: z.boolean(),
  tradingHalted: z.boolean(),
  evidenceRef: z.string().min(1).max(200),
});

export type EquityEligibilityRecord = z.infer<typeof equityEligibilitySchema>;

export type EquityEligibilityRegistry = {
  lookup(mint: string, walletAddress: string): Promise<EquityEligibilityRecord | null>;
};

/** No issuer eligibility registry exists in the stage-1 deployment. */
export const NO_EQUITY_ELIGIBILITY_REGISTRY: EquityEligibilityRegistry = Object.freeze({
  async lookup() {
    return null;
  },
});

const MAX_REVIEW_AGE_MS = 24 * 60 * 60_000;
const MAX_CLOCK_SKEW_MS = 5_000;

export async function assertTokenizedEquityEligible(
  input: { mint: string; walletAddress: string },
  registry: EquityEligibilityRegistry = NO_EQUITY_ELIGIBILITY_REGISTRY,
  now = Date.now(),
): Promise<EquityEligibilityRecord> {
  if (!SOLANA_ADDRESS_RE.test(input.mint) || !SOLANA_ADDRESS_RE.test(input.walletAddress)) {
    throw new BrokerageError("EQUITY_NOT_ELIGIBLE", 403);
  }
  let row: EquityEligibilityRecord | null = null;
  try {
    row = await registry.lookup(input.mint, input.walletAddress);
  } catch {
    row = null;
  }
  const parsed = row ? equityEligibilitySchema.safeParse(row) : null;
  if (!parsed?.success) throw new BrokerageError("EQUITY_NOT_ELIGIBLE", 403);
  const record = parsed.data;
  const reviewedAt = Date.parse(record.reviewedAt);
  const expiresAt = Date.parse(record.expiresAt);
  const fresh = Number.isFinite(reviewedAt) && Number.isFinite(expiresAt) &&
    reviewedAt <= now + MAX_CLOCK_SKEW_MS && now - reviewedAt <= MAX_REVIEW_AGE_MS &&
    expiresAt > now;
  if (
    record.mint !== input.mint ||
    record.walletAddress !== input.walletAddress ||
    record.eligible !== true ||
    record.restrictionsComplete !== true ||
    record.tradingHalted !== false ||
    !fresh
  ) {
    throw new BrokerageError("EQUITY_NOT_ELIGIBLE", 403);
  }
  return record;
}
