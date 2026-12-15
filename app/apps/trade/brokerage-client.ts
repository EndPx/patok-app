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
  signing: z.object({ allowed: z.boolean() }),
});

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

const readinessSchema = z.object({
  mode: z.literal("quote-proof"),
  enabled: z.boolean(),
  cluster: z.literal("mainnet-beta"),
  directions: z.array(z.enum(["USDC_TO_SOL", "SOL_TO_USDC"])),
});

const quoteResponseSchema = z.object({
  mode: z.literal("quote-proof"),
  proof: z.unknown(),
});

const errorResponseSchema = z.object({
  error: z.object({ message: z.string().min(1).max(240) }),
});

async function requestQuote(
  input: QuoteInput,
  credentials: TradeCredentials,
  idempotencyKey: string,
): Promise<QuoteProof> {
  const { direction } = tradePair(input.side);
  const response = await fetch("/api/trades", {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + credentials.accessToken,
      "privy-id-token": credentials.identityToken,
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify({
      direction,
      amountAtomic: input.amountAtomic,
      minOutAtomic: input.minOutAtomic,
    }),
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const failure = errorResponseSchema.safeParse(body);
    throw new Error(failure.success ? failure.data.error.message : "Could not get a quote. Try again.");
  }
  return readQuoteProof(quoteResponseSchema.parse(body).proof, input);
}

export async function readBrokerageReadiness(signal: AbortSignal): Promise<BrokerageReadiness> {
  const response = await fetch("/api/trades", {
    credentials: "same-origin",
    cache: "no-store",
    signal,
  });
  if (response.status === 404) return { kind: "disabled" };
  if (!response.ok) return { kind: "error" };
  const parsed = readinessSchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) return { kind: "error" };
  if (!parsed.data.enabled) return { kind: "disabled" };
  const directions = parsed.data.directions;
  if (!directions.includes("USDC_TO_SOL") || !directions.includes("SOL_TO_USDC")) {
    return { kind: "error" };
  }
  return { kind: "ready", client: { quote: requestQuote } };
}
