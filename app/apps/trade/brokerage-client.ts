import { z } from "zod";
import { ASSETS } from "@/lib/domain/assets";
import { assertAtomicString } from "@/lib/domain/atomic";

export type Side = "BUY" | "SELL";

export function tradePair(side: Side) {
  return side === "BUY"
    ? { input: ASSETS.USDC, output: ASSETS.SOL, direction: "USDC_TO_SOL" as const }
    : { input: ASSETS.SOL, output: ASSETS.USDC, direction: "SOL_TO_USDC" as const };
}

const atomic = z.string().refine((value) => {
  try { return assertAtomicString(value) > 0n; } catch { return false; }
});

const proofSchema = z.object({
  id: z.string().min(1).max(128),
  walletAddress: z.string(),
  cluster: z.literal("mainnet-beta"),
  direction: z.enum(["USDC_TO_SOL", "SOL_TO_USDC"]),
  side: z.enum(["BUY", "SELL"]),
  status: z.enum(["ready", "blocked"]),
  reasons: z.array(z.string()),
  inputMint: z.string(),
  outputMint: z.string(),
  inputDecimals: z.number().int(),
  outputDecimals: z.number().int(),
  amountAtomic: atomic,
  userMinOutAtomic: atomic,
  expiresAt: z.iso.datetime(),
  orderExpiresAt: z.iso.datetime().nullable(),
  expired: z.boolean(),
  quote: z.object({
    outAmountAtomic: atomic,
    otherAmountThresholdAtomic: atomic,
    router: z.string().nullable(),
    feeBps: z.number().int().nonnegative().nullable(),
    feeMint: z.string().nullable(),
  }).nullable(),
  signing: z.object({ allowed: z.literal(false) }),
});

const envelope = z.object({ mode: z.literal("quote-proof"), proof: z.unknown() });
const responseError = z.object({ error: z.object({ code: z.string() }) });

export type QuoteProof = z.infer<typeof proofSchema>;
export type QuoteInput = { side: Side; owner: string; amountAtomic: string; minOutAtomic: string };
export type TradeCredentials = { accessToken: string; identityToken: string };

export function readQuoteProof(value: unknown, input: QuoteInput): QuoteProof {
  const proof = proofSchema.parse(value);
  const pair = tradePair(input.side);
  if (
    proof.walletAddress !== input.owner || proof.side !== input.side ||
    proof.direction !== pair.direction ||
    proof.inputMint !== pair.input.mint || proof.outputMint !== pair.output.mint ||
    proof.inputDecimals !== pair.input.decimals || proof.outputDecimals !== pair.output.decimals ||
    proof.amountAtomic !== input.amountAtomic || proof.userMinOutAtomic !== input.minOutAtomic
  ) throw new Error("The quote does not match your wallet or trade.");

  if (proof.status === "ready" && (!proof.quote ||
      BigInt(proof.quote.otherAmountThresholdAtomic) < BigInt(input.minOutAtomic) ||
      BigInt(proof.quote.otherAmountThresholdAtomic) > BigInt(proof.quote.outAmountAtomic))) {
    throw new Error("The quote does not meet your minimum.");
  }
  return proof;
}

export function quoteExpiry(proof: QuoteProof): number {
  return Math.min(Date.parse(proof.expiresAt), proof.orderExpiresAt ? Date.parse(proof.orderExpiresAt) : Infinity);
}

type ReadyBrokerage = {
  quote: (input: QuoteInput, credentials: TradeCredentials, key: string) => Promise<QuoteProof>;
};

export type BrokerageReadiness =
  | { kind: "loading" | "disabled" | "error" }
  | { kind: "ready"; client: ReadyBrokerage };

export class QuoteRequestError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

async function requestQuote(input: QuoteInput, credentials: TradeCredentials, key: string): Promise<QuoteProof> {
  const response = await fetch("/api/trades", {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${credentials.accessToken}`,
      "privy-id-token": credentials.identityToken,
      "Idempotency-Key": key,
    },
    body: JSON.stringify({
      direction: tradePair(input.side).direction,
      amountAtomic: input.amountAtomic,
      minOutAtomic: input.minOutAtomic,
    }),
  });
  const value: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const parsed = responseError.safeParse(value);
    const code = parsed.success ? parsed.data.error.code : "QUOTE_UNAVAILABLE";
    const message = code === "UNAUTHENTICATED" || code === "WALLET_MISMATCH"
      ? "Sign in again to verify your wallet."
      : "The quote is unavailable. Try again.";
    throw new QuoteRequestError(code, message);
  }
  const result = envelope.safeParse(value);
  if (!result.success) throw new Error("The server returned an invalid quote.");
  return readQuoteProof(result.data.proof, input);
}

const readinessSchema = z.object({
  mode: z.literal("quote-proof"),
  enabled: z.boolean(),
  cluster: z.literal("mainnet-beta"),
  directions: z.array(z.enum(["USDC_TO_SOL", "SOL_TO_USDC"])),
});

export async function readBrokerageReadiness(signal: AbortSignal): Promise<BrokerageReadiness> {
  const response = await fetch("/api/trades", {
    cache: "no-store",
    credentials: "same-origin",
    signal: AbortSignal.any([signal, AbortSignal.timeout(8_000)]),
  });
  if (response.status === 404 || response.status === 405) return { kind: "disabled" };
  const value: unknown = await response.json().catch(() => null);
  if (!response.ok) return { kind: "error" };
  const result = readinessSchema.safeParse(value);
  if (!result.success) return { kind: "error" };
  const { enabled, directions } = result.data;
  if (!enabled || !directions.includes("USDC_TO_SOL") || !directions.includes("SOL_TO_USDC")) {
    return { kind: "disabled" };
  }
  return { kind: "ready", client: { quote: requestQuote } };
}
