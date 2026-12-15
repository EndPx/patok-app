import { z } from "zod";
import { isAddress } from "@solana/kit";
import { jupiterBaseUrl, jupiterHeaders } from "./config";
import { BrokerageError } from "./errors";
import {
  assertCanonicalBrokeragePair,
  DEFAULT_SLIPPAGE_BPS,
  MAX_QUOTE_TTL_MS,
  MAX_SLIPPAGE_BPS,
  type BrokeragePair,
} from "./pairs";

export const MAX_ORDER_TRANSACTION_BYTES = 2_048;
const MAX_U64 = (1n << 64n) - 1n;
const CANONICAL_U64_RE = /^(?:0|[1-9]\d{0,19})$/;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

const u64String = z
  .string()
  .regex(CANONICAL_U64_RE, "Expected a canonical unsigned integer string.")
  .refine((value) => BigInt(value) <= MAX_U64, "Amount exceeds u64.");

const jupiterV2OrderSchema = z
  .object({
    inputMint: z.string().min(32).max(44),
    outputMint: z.string().min(32).max(44),
    inAmount: u64String,
    outAmount: u64String,
    otherAmountThreshold: u64String,
    swapMode: z.literal("ExactIn"),
    slippageBps: z.number().int().min(0).max(10_000),
    requestId: z.string().min(1).max(200),
    quoteId: z.string().min(1).max(200).optional(),
    router: z.string().min(1).max(120).optional(),
    swapType: z.string().min(1).max(120).optional(),
    feeMint: z.string().min(32).max(44).optional(),
    feeBps: z.number().int().min(0).max(1_000).optional(),
    priceImpactPct: z.union([z.string(), z.number()]).optional(),
    signatureFeeLamports: z.number().int().min(0).optional(),
    prioritizationFeeLamports: z.number().int().min(0).optional(),
    rentFeeLamports: z.number().int().min(0).optional(),
    transaction: z.string().min(1).max(4_096).nullable().optional(),
    expireAt: z.union([z.string().max(64), z.number()]).optional(),
    lastValidBlockHeight: z.union([u64String, z.number().int().min(0)]).optional(),
  })
  .loose();

export type BrokerageJupiterOrder = {
  inputMint: string;
  outputMint: string;
  inAmountAtomic: string;
  outAmountAtomic: string;
  otherAmountThresholdAtomic: string;
  swapMode: "ExactIn";
  requestedSlippageBps: number;
  providerSlippageBps: number;
  requestId: string;
  quoteId: string | null;
  router: string | null;
  swapType: string | null;
  feeMint: string | null;
  feeBps: number | null;
  priceImpactPct: string | null;
  transactionBase64: string | null;
  providerExpiresAt: string | null;
  lastValidBlockHeight: string | null;
};

function canonicalU64(value: string): bigint {
  if (!CANONICAL_U64_RE.test(value) || value.length > 20) {
    throw new BrokerageError("JUPITER_ORDER_INVALID", 502);
  }
  const amount = BigInt(value);
  if (amount > MAX_U64) throw new BrokerageError("JUPITER_ORDER_INVALID", 502);
  return amount;
}

function parseProviderExpiry(value: unknown, now: number): string | null {
  if (value === undefined || value === null) return null;
  let ms: number;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (/^\d{10,13}$/.test(trimmed)) {
      const n = Number(trimmed);
      ms = trimmed.length >= 12 ? n : n * 1000;
    } else {
      ms = Date.parse(trimmed);
    }
  } else if (typeof value === "number" && Number.isFinite(value)) {
    ms = value > 1e12 ? value : value * 1000;
  } else {
    return null;
  }
  if (!Number.isFinite(ms)) return null;
  // A provider expiry beyond our own maximum window is clamped by the caller.
  if (ms <= now - 24 * 60 * 60_000 || ms > now + 365 * 24 * 60 * 60_000) return null;
  return new Date(ms).toISOString();
}

export function validateJupiterV2Order(
  raw: unknown,
  expected: {
    pair: BrokeragePair;
    amountAtomic: string;
    slippageBps?: number;
    now?: number;
  },
): BrokerageJupiterOrder {
  const now = expected.now ?? Date.now();
  const slippage = expected.slippageBps ?? DEFAULT_SLIPPAGE_BPS;
  let parsed: z.infer<typeof jupiterV2OrderSchema>;
  try {
    parsed = jupiterV2OrderSchema.parse(raw);
  } catch {
    throw new BrokerageError("JUPITER_ORDER_INVALID", 502);
  }
  if (
    parsed.inputMint !== expected.pair.input.mint ||
    parsed.outputMint !== expected.pair.output.mint ||
    parsed.inAmount !== expected.amountAtomic ||
    parsed.swapMode !== "ExactIn" ||
    parsed.slippageBps !== slippage ||
    slippage > MAX_SLIPPAGE_BPS
  ) {
    throw new BrokerageError("JUPITER_ORDER_INVALID", 502);
  }
  const out = canonicalU64(parsed.outAmount);
  const threshold = canonicalU64(parsed.otherAmountThreshold);
  const input = canonicalU64(parsed.inAmount);
  if (input <= 0n || out <= 0n || threshold <= 0n || threshold > out) {
    throw new BrokerageError("JUPITER_ORDER_INVALID", 502);
  }
  if (parsed.feeMint !== undefined) {
    if (
      parsed.feeMint !== expected.pair.input.mint &&
      parsed.feeMint !== expected.pair.output.mint
    ) {
      throw new BrokerageError("JUPITER_ORDER_INVALID", 502);
    }
    if (parsed.feeBps === undefined || parsed.feeBps < 0) {
      throw new BrokerageError("JUPITER_ORDER_INVALID", 502);
    }
  }
  if (parsed.transaction !== undefined && parsed.transaction !== null) {
    if (!BASE64_RE.test(parsed.transaction)) {
      throw new BrokerageError("JUPITER_ORDER_INVALID", 502);
    }
    const bytes = Buffer.from(parsed.transaction, "base64");
    if (
      bytes.length === 0 ||
      bytes.length > MAX_ORDER_TRANSACTION_BYTES ||
      bytes.toString("base64") !== parsed.transaction
    ) {
      throw new BrokerageError("JUPITER_ORDER_INVALID", 502);
    }
  }
  const lastValidBlockHeight = parsed.lastValidBlockHeight === undefined
    ? null
    : typeof parsed.lastValidBlockHeight === "number"
      ? BigInt(parsed.lastValidBlockHeight).toString()
      : parsed.lastValidBlockHeight;
  return {
    inputMint: parsed.inputMint,
    outputMint: parsed.outputMint,
    inAmountAtomic: parsed.inAmount,
    outAmountAtomic: parsed.outAmount,
    otherAmountThresholdAtomic: parsed.otherAmountThreshold,
    swapMode: "ExactIn",
    requestedSlippageBps: slippage,
    providerSlippageBps: parsed.slippageBps,
    requestId: parsed.requestId,
    quoteId: parsed.quoteId ?? null,
    router: parsed.router ?? null,
    swapType: parsed.swapType ?? null,
    feeMint: parsed.feeMint ?? null,
    feeBps: parsed.feeBps ?? null,
    priceImpactPct: parsed.priceImpactPct === undefined ? null : String(parsed.priceImpactPct),
    transactionBase64: parsed.transaction ?? null,
    providerExpiresAt: parseProviderExpiry(parsed.expireAt, now),
    lastValidBlockHeight,
  };
}

export async function fetchJupiterV2Order(input: {
  pair: BrokeragePair;
  amountAtomic: string;
  taker: string;
  slippageBps?: number;
  fetchImpl?: typeof fetch;
  now?: number;
}): Promise<BrokerageJupiterOrder> {
  let parsed: BrokeragePair;
  try {
    parsed = assertCanonicalBrokeragePair(input.pair.input.mint, input.pair.output.mint);
  } catch {
    throw new BrokerageError("ASSET_NOT_ALLOWED", 422);
  }
  if (parsed.direction !== input.pair.direction) {
    throw new BrokerageError("ASSET_NOT_ALLOWED", 422);
  }
  if (!/^(?:0|[1-9]\d*)$/.test(input.amountAtomic) || input.amountAtomic.length > 20) {
    throw new BrokerageError("INVALID_AMOUNT", 400);
  }
  const amount = canonicalU64(input.amountAtomic);
  if (amount <= 0n) throw new BrokerageError("INVALID_AMOUNT", 400);
  if (!isAddress(input.taker)) throw new BrokerageError("WALLET_MISMATCH", 403);
  const slippageBps = input.slippageBps ?? DEFAULT_SLIPPAGE_BPS;
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > MAX_SLIPPAGE_BPS) {
    throw new BrokerageError("INVALID_REQUEST", 400);
  }
  const params = new URLSearchParams({
    inputMint: parsed.input.mint,
    outputMint: parsed.output.mint,
    amount: input.amountAtomic,
    slippageBps: String(slippageBps),
    swapMode: "ExactIn",
    taker: input.taker,
  });
  const doFetch = input.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await doFetch(`${jupiterBaseUrl()}/order?${params.toString()}`, {
      method: "GET",
      headers: {
        accept: "application/json",
        "user-agent": "Patok/0.1 (brokerage quote proof; +https://patok.local)",
        ...jupiterHeaders(),
      },
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
  } catch (err) {
    if (err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError")) {
      throw new BrokerageError("PROVIDER_TIMEOUT", 504);
    }
    throw new BrokerageError("JUPITER_ORDER_FAILED", 502);
  }
  if (response.status === 429) throw new BrokerageError("RATE_LIMITED", 429);
  if (!response.ok) throw new BrokerageError("JUPITER_ORDER_FAILED", 502, undefined, { retryable: response.status >= 500 });
  let raw: unknown;
  try {
    raw = await response.json();
  } catch {
    throw new BrokerageError("JUPITER_ORDER_INVALID", 502);
  }
  return validateJupiterV2Order(raw, {
    pair: parsed,
    amountAtomic: input.amountAtomic,
    slippageBps,
    now: input.now,
  });
}

/** Provider order expiry is clamped to Patok's short proof window. */
export function quoteExpiresAt(now: number, providerExpiresAt: string | null, ttlMs: number): number {
  const base = now + Math.min(ttlMs, MAX_QUOTE_TTL_MS);
  if (!providerExpiresAt) return base;
  const provider = Date.parse(providerExpiresAt);
  if (!Number.isFinite(provider)) return base;
  return Math.min(base, provider);
}
