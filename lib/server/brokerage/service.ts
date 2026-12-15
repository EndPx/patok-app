import { randomUUID } from "node:crypto";
import { isAddress } from "@solana/kit";
import { U64_MAX } from "@/lib/domain/atomic";
import { BrokerageError } from "./errors";
import { canonicalJson, sha256Hex } from "./http";
import {
  assertCanonicalBrokeragePair,
  BROKERAGE_PAIRS,
  DEFAULT_MAX_REFERENCE_GAP_BPS,
  DEFAULT_SLIPPAGE_BPS,
  MAX_REFERENCE_GAP_BPS,
  QUOTE_PROOF_TTL_MS,
  isBrokerageDirection,
  type BrokerageDirection,
  type BrokeragePair,
} from "./pairs";
import {
  evaluateReferenceGuard,
  fetchFreshCoinGeckoReference,
  type CoinGeckoReferenceRaw,
  type ReferenceGuard,
} from "./references";
import {
  fetchJupiterV2Order,
  quoteExpiresAt,
  type BrokerageJupiterOrder,
} from "./jupiter";
import {
  inspectUnsignedOrderEnvelope,
  TransactionValidationError,
  type UnsignedEnvelopeInspection,
} from "./transaction-validation";
import type { BrokerageStore, StoredQuoteEvidence, StoredQuoteProof } from "./store";

export const BROKERAGE_PROOF_POLICY_VERSION = "patok-brokerage-proof-v1";
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60_000;
const CANONICAL_U64_RE = /^(?:0|[1-9]\d{0,19})$/;
const PRIVY_SUBJECT_RE = /^did:privy:[A-Za-z0-9_-]{1,118}$/;

function canonicalU64(value: unknown, code: "INVALID_AMOUNT" | "INVALID_REQUEST"): bigint {
  if (typeof value !== "string" || !CANONICAL_U64_RE.test(value) || value.length > 20) {
    throw new BrokerageError(code, 400);
  }
  const parsed = BigInt(value);
  if (parsed > U64_MAX) throw new BrokerageError(code, 400);
  return parsed;
}

export type QuoteProofInput = {
  ownerUserId: string;
  sessionId: string;
  walletAddress: string;
  direction: BrokerageDirection;
  amountAtomic: string;
  minOutAtomic: string;
  maxReferenceGapBps?: number;
  idempotencyKey: string;
};

export type QuoteProofRuntime = {
  store: BrokerageStore;
  now?: () => number;
  fetchReference?: typeof fetchFreshCoinGeckoReference;
  fetchOrder?: typeof fetchJupiterV2Order;
  inspectEnvelope?: typeof inspectUnsignedOrderEnvelope;
};

export type QuoteProofResult = {
  proof: StoredQuoteProof;
  replayed: boolean;
};

function normalizeInput(input: QuoteProofInput, pair: BrokeragePair): {
  amountAtomic: bigint;
  minOutAtomic: bigint;
  gapBps: number;
} {
  if (
    typeof input.ownerUserId !== "string" ||
    !PRIVY_SUBJECT_RE.test(input.ownerUserId)
  ) {
    throw new BrokerageError("UNAUTHENTICATED", 401);
  }
  if (typeof input.sessionId !== "string" || input.sessionId.length === 0 || input.sessionId.length > 200) {
    throw new BrokerageError("UNAUTHENTICATED", 401);
  }
  if (typeof input.walletAddress !== "string" || !isAddress(input.walletAddress)) {
    throw new BrokerageError("WALLET_MISMATCH", 403);
  }
  if (typeof input.idempotencyKey !== "string" || input.idempotencyKey.length === 0) {
    throw new BrokerageError("IDEMPOTENCY_REQUIRED", 400);
  }
  if (!isBrokerageDirection(input.direction)) {
    throw new BrokerageError("ASSET_NOT_ALLOWED", 422);
  }
  assertCanonicalBrokeragePair(pair.input.mint, pair.output.mint);
  const amountAtomic = canonicalU64(input.amountAtomic, "INVALID_AMOUNT");
  const minOutAtomic = canonicalU64(input.minOutAtomic, "INVALID_AMOUNT");
  if (amountAtomic <= 0n || minOutAtomic <= 0n) {
    throw new BrokerageError("INVALID_AMOUNT", 400);
  }
  const gapBps = input.maxReferenceGapBps ?? DEFAULT_MAX_REFERENCE_GAP_BPS;
  if (!Number.isInteger(gapBps) || gapBps < 0 || gapBps > MAX_REFERENCE_GAP_BPS) {
    throw new BrokerageError("INVALID_REQUEST", 400);
  }
  return { amountAtomic, minOutAtomic, gapBps };
}

function proofChecksum(proof: Omit<StoredQuoteProof, "checksum">): string {
  return sha256Hex(canonicalJson(proof));
}

function blockedExpiry(now: number): number {
  return now + QUOTE_PROOF_TTL_MS;
}

async function buildQuoteProof(
  input: QuoteProofInput,
  runtime: Required<Pick<QuoteProofRuntime, "now" | "fetchReference" | "fetchOrder" | "inspectEnvelope">>,
): Promise<StoredQuoteProof> {
  const pair = BROKERAGE_PAIRS[input.direction];
  const { amountAtomic, minOutAtomic, gapBps } = normalizeInput(input, pair);
  const now = runtime.now();

  let referenceRaw: CoinGeckoReferenceRaw;
  try {
    referenceRaw = await runtime.fetchReference();
  } catch (error) {
    if (error instanceof BrokerageError) throw error;
    throw new BrokerageError("REFERENCE_UNAVAILABLE", 503);
  }

  // This is the active guard: a stale, skewed or future CoinGecko timestamp
  // produces a blocked proof and never reaches Jupiter's order endpoint.
  const reference: ReferenceGuard = evaluateReferenceGuard({
    raw: referenceRaw,
    pair,
    inAtomic: amountAtomic,
    userMinOutAtomic: minOutAtomic,
    maxReferenceGapBps: gapBps,
    now,
  });

  const base = {
    id: randomUUID(),
    ownerUserId: input.ownerUserId,
    sessionId: input.sessionId,
    walletAddress: input.walletAddress,
    cluster: "mainnet-beta" as const,
    direction: input.direction,
    inputMint: pair.input.mint,
    outputMint: pair.output.mint,
    inputDecimals: pair.input.decimals,
    outputDecimals: pair.output.decimals,
    amountAtomic: amountAtomic.toString(),
    userMinOutAtomic: minOutAtomic.toString(),
    maxReferenceGapBps: gapBps,
    reference,
    decodedMinimumOutputRaw: null,
    decodedMinimumVerified: false as const,
    policyVersion: BROKERAGE_PROOF_POLICY_VERSION,
    createdAt: now,
  };

  if (!reference.fresh) {
    const proof: StoredQuoteProof = {
      ...base,
      status: "blocked",
      reasons: [...reference.reasons],
      quote: null,
      providerRequestId: null,
      orderExpiresAt: null,
      lastValidBlockHeight: null,
      messageFingerprint: null,
      expiresAt: blockedExpiry(now),
      checksum: "",
    };
    proof.checksum = proofChecksum(proof);
    return proof;
  }

  let order: BrokerageJupiterOrder;
  try {
    order = await runtime.fetchOrder({
      pair,
      amountAtomic: amountAtomic.toString(),
      taker: input.walletAddress,
      slippageBps: DEFAULT_SLIPPAGE_BPS,
      now,
    });
  } catch (error) {
    if (error instanceof BrokerageError) throw error;
    throw new BrokerageError("JUPITER_ORDER_FAILED", 502);
  }

  if (
    order.inputMint !== pair.input.mint ||
    order.outputMint !== pair.output.mint ||
    order.inAmountAtomic !== amountAtomic.toString() ||
    order.swapMode !== "ExactIn" ||
    order.requestedSlippageBps !== DEFAULT_SLIPPAGE_BPS
  ) {
    throw new BrokerageError("JUPITER_ORDER_INVALID", 502);
  }

  const reasons: string[] = [];
  let envelope: UnsignedEnvelopeInspection | null = null;
  if (!order.transactionBase64) {
    reasons.push("TRANSACTION_MISSING");
  } else {
    try {
      envelope = runtime.inspectEnvelope(order.transactionBase64, input.walletAddress);
    } catch (error) {
      if (!(error instanceof TransactionValidationError)) throw error;
      reasons.push("TRANSACTION_ENVELOPE_UNVERIFIED");
    }
  }

  if (BigInt(order.otherAmountThresholdAtomic) < BigInt(reference.effectiveFloorAtomic)) {
    reasons.push("BELOW_EFFECTIVE_FLOOR");
  }

  const expiresAt = quoteExpiresAt(now, order.providerExpiresAt, QUOTE_PROOF_TTL_MS);
  if (!(expiresAt > now)) reasons.push("PROVIDER_ORDER_EXPIRED");

  const quote: StoredQuoteEvidence = {
    outAmountAtomic: order.outAmountAtomic,
    otherAmountThresholdAtomic: order.otherAmountThresholdAtomic,
    requestedSlippageBps: order.requestedSlippageBps,
    providerSlippageBps: order.providerSlippageBps,
    requestId: order.requestId,
    quoteId: order.quoteId,
    router: order.router,
    swapType: order.swapType,
    feeBps: order.feeBps,
    feeMint: order.feeMint,
    priceImpactPct: order.priceImpactPct,
    providerExpiresAt: order.providerExpiresAt,
    transactionBase64: order.transactionBase64,
    transactionPresent: Boolean(order.transactionBase64),
    envelope: envelope
      ? {
          feePayer: envelope.feePayer,
          messageFingerprint: envelope.messageFingerprint,
          instructionCount: envelope.instructionCount,
          lookupTableCount: envelope.lookupTableCount,
          signerCount: envelope.signerCount,
          staticProgramAddresses: [...envelope.staticProgramAddresses],
          unresolvedLookupTables: envelope.unresolvedLookupTables,
        }
      : null,
  };

  const proof: StoredQuoteProof = {
    ...base,
    status: reasons.length === 0 ? "ready" : "blocked",
    reasons,
    quote,
    providerRequestId: order.requestId,
    orderExpiresAt: order.providerExpiresAt,
    lastValidBlockHeight: order.lastValidBlockHeight,
    messageFingerprint: envelope?.messageFingerprint ?? null,
    expiresAt,
    checksum: "",
  };
  proof.checksum = proofChecksum(proof);
  return proof;
}

/**
 * Creates (or idempotently replays) a stage-1 quote proof. Nothing here can
 * request a wallet signature or submit a transaction: the proof binds the
 * CoinGecko guard, the Jupiter v2 order evidence and the envelope inspection
 * only, and signing stays locked.
 */
export async function createBrokerageQuoteProof(
  input: QuoteProofInput,
  runtime: QuoteProofRuntime,
): Promise<QuoteProofResult> {
  const pair = BROKERAGE_PAIRS[input.direction];
  if (!isBrokerageDirection(input.direction) || !pair) {
    throw new BrokerageError("ASSET_NOT_ALLOWED", 422);
  }
  const { amountAtomic, minOutAtomic, gapBps } = normalizeInput(input, pair);
  const now = runtime.now ?? Date.now;
  const resolved = {
    store: runtime.store,
    now,
    fetchReference: runtime.fetchReference ?? fetchFreshCoinGeckoReference,
    fetchOrder: runtime.fetchOrder ?? fetchJupiterV2Order,
    inspectEnvelope: runtime.inspectEnvelope ?? inspectUnsignedOrderEnvelope,
  };
  const requestHash = sha256Hex(
    canonicalJson({
      policy: BROKERAGE_PROOF_POLICY_VERSION,
      ownerUserId: input.ownerUserId,
      walletAddress: input.walletAddress,
      direction: input.direction,
      amountAtomic: amountAtomic.toString(),
      minOutAtomic: minOutAtomic.toString(),
      maxReferenceGapBps: gapBps,
    }),
  );
  const startedAt = now();
  const idempotency = {
    ownerUserId: input.ownerUserId,
    action: "quote-proof",
    key: input.idempotencyKey,
  };

  let reservation;
  try {
    reservation = await resolved.store.reserveIdempotency({
      ...idempotency,
      requestHash,
      now: startedAt,
      expiresAt: startedAt + IDEMPOTENCY_TTL_MS,
    });
  } catch {
    throw new BrokerageError("IDEMPOTENCY_UNAVAILABLE", 503);
  }
  if (reservation.kind === "conflict") {
    throw new BrokerageError("IDEMPOTENCY_CONFLICT", 409);
  }
  if (reservation.kind === "in_progress") {
    throw new BrokerageError("IDEMPOTENCY_IN_PROGRESS", 409, undefined, { retryable: true });
  }
  if (reservation.kind === "replay") {
    let existing: StoredQuoteProof | null;
    try {
      existing = await resolved.store.getQuoteProof(reservation.quoteId);
    } catch {
      throw new BrokerageError("BROKERAGE_DB_UNAVAILABLE", 503);
    }
    if (!existing) throw new BrokerageError("IDEMPOTENCY_UNAVAILABLE", 503);
    if (existing.ownerUserId !== input.ownerUserId || existing.walletAddress !== input.walletAddress) {
      throw new BrokerageError("IDEMPOTENCY_CONFLICT", 409);
    }
    return { proof: existing, replayed: true };
  }

  let proof: StoredQuoteProof;
  try {
    proof = await buildQuoteProof(input, resolved);
    await resolved.store.saveQuoteProof(proof);
  } catch (error) {
    try {
      await resolved.store.releaseIdempotency(idempotency);
    } catch {
      // A failed release only keeps the key reserved until its TTL.
    }
    if (error instanceof BrokerageError) throw error;
    throw new BrokerageError("BROKERAGE_DB_UNAVAILABLE", 503);
  }

  try {
    await resolved.store.completeIdempotency({ ...idempotency, quoteId: proof.id });
  } catch {
    try {
      await resolved.store.releaseIdempotency(idempotency);
    } catch {
      // Ignore: the key expires on its own.
    }
    throw new BrokerageError("IDEMPOTENCY_UNAVAILABLE", 503);
  }
  return { proof, replayed: false };
}

export type PublicQuoteEvidence = Omit<StoredQuoteEvidence, "transactionBase64">;

export type QuoteProofDto = {
  id: string;
  walletAddress: string;
  cluster: "mainnet-beta";
  direction: BrokerageDirection;
  side: "BUY" | "SELL";
  label: string;
  status: "ready" | "blocked";
  reasons: string[];
  inputMint: string;
  outputMint: string;
  inputSymbol: string;
  outputSymbol: string;
  inputDecimals: number;
  outputDecimals: number;
  amountAtomic: string;
  userMinOutAtomic: string;
  maxReferenceGapBps: number;
  reference: ReferenceGuard;
  quote: PublicQuoteEvidence | null;
  providerRequestId: string | null;
  orderExpiresAt: string | null;
  lastValidBlockHeight: string | null;
  messageFingerprint: string | null;
  decodedMinimumOutputRaw: null;
  decodedMinimumVerified: false;
  checksum: string;
  policyVersion: string;
  createdAt: string;
  expiresAt: string;
  expired: boolean;
  signing: {
    allowed: false;
    code: "SIGNING_LOCKED";
    reason: string;
  };
  receipt: null;
};

export function toPublicQuoteProof(proof: StoredQuoteProof, now = Date.now()): QuoteProofDto {
  const pair = BROKERAGE_PAIRS[proof.direction];
  let quote: PublicQuoteEvidence | null = null;
  if (proof.quote) {
    const { transactionBase64: _transactionBase64, ...publicQuote } = proof.quote;
    quote = publicQuote;
  }
  return {
    id: proof.id,
    walletAddress: proof.walletAddress,
    cluster: proof.cluster,
    direction: proof.direction,
    side: pair.side,
    label: pair.label,
    status: proof.status,
    reasons: [...proof.reasons],
    inputMint: proof.inputMint,
    outputMint: proof.outputMint,
    inputSymbol: pair.input.symbol,
    outputSymbol: pair.output.symbol,
    inputDecimals: proof.inputDecimals,
    outputDecimals: proof.outputDecimals,
    amountAtomic: proof.amountAtomic,
    userMinOutAtomic: proof.userMinOutAtomic,
    maxReferenceGapBps: proof.maxReferenceGapBps,
    reference: proof.reference,
    quote,
    providerRequestId: proof.providerRequestId,
    orderExpiresAt: proof.orderExpiresAt,
    lastValidBlockHeight: proof.lastValidBlockHeight,
    messageFingerprint: proof.messageFingerprint,
    decodedMinimumOutputRaw: null,
    decodedMinimumVerified: false,
    checksum: proof.checksum,
    policyVersion: proof.policyVersion,
    createdAt: new Date(proof.createdAt).toISOString(),
    expiresAt: new Date(proof.expiresAt).toISOString(),
    expired: proof.expiresAt <= now,
    signing: {
      allowed: false,
      code: "SIGNING_LOCKED",
      reason: "Stage 1 quote proof only: no reviewed instruction-level decoder for Jupiter Swap v2 routes.",
    },
    receipt: null,
  };
}
