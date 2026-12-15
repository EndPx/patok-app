import { createHmac, timingSafeEqual } from "node:crypto";
import { isAddress } from "@solana/kit";
import { BrokerageError } from "./errors";
import {
  assertCanonicalBrokeragePair,
  MAX_QUOTE_TTL_MS,
  MAX_SLIPPAGE_BPS,
  type BrokeragePair,
} from "./pairs";

const MAX_U64 = (1n << 64n) - 1n;
const U64_RE = /^(?:0|[1-9]\d{0,19})$/;
const FINGERPRINT_RE = /^[A-Za-z0-9_-]{43}$/;
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const TOKEN_VERSION = 1;
const MAX_TOKEN_LENGTH = 4_096;

export type SigningAuthorization = Readonly<{
  kind: "patok-brokerage-signing";
  version: 1;
  quoteId: string;
  ownerUserId: string;
  walletAddress: string;
  inputMint: string;
  outputMint: string;
  inputDecimals: number;
  outputDecimals: number;
  inputAmountRaw: string;
  userMinOutAtomic: string;
  referenceOutAtomic: string;
  effectiveFloorAtomic: string;
  /** Minimum output decoded from the frozen transaction bytes, never from the API label. */
  decodedMinimumOutputRaw: string;
  feeBps: number | null;
  feeMint: string | null;
  providerRequestId: string;
  messageFingerprint: string;
  orderExpiresAt: string;
  lastValidBlockHeight: string | null;
  /** Separate signed cap for the network fee only. */
  maximumNetworkFeeLamports: string;
  /** Separate signed cap for net wallet-native debit; must cover the network fee cap. */
  maximumWalletNativeDebitLamportsRaw: string;
  createdAt: number;
  expiresAt: number;
}>;

function u64(value: unknown): value is string {
  if (typeof value !== "string" || !U64_RE.test(value) || value.length > 20) return false;
  return BigInt(value) <= MAX_U64;
}

function sign(payloadPart: string, secret: string): string {
  return createHmac("sha256", secret).update(payloadPart, "utf8").digest("base64url");
}

export function isSigningAuthorization(value: unknown): value is SigningAuthorization {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const token = value as Partial<SigningAuthorization>;
  if (
    token.kind !== "patok-brokerage-signing" ||
    token.version !== TOKEN_VERSION ||
    typeof token.quoteId !== "string" || token.quoteId.length === 0 || token.quoteId.length > 100 ||
    typeof token.ownerUserId !== "string" || !/^did:privy:[A-Za-z0-9_-]{1,118}$/.test(token.ownerUserId) ||
    typeof token.walletAddress !== "string" || !isAddress(token.walletAddress) ||
    typeof token.inputMint !== "string" || !isAddress(token.inputMint) ||
    typeof token.outputMint !== "string" || !isAddress(token.outputMint) ||
    token.inputMint === token.outputMint
  ) {
    return false;
  }
  let pair: BrokeragePair;
  try {
    pair = assertCanonicalBrokeragePair(token.inputMint, token.outputMint);
  } catch {
    return false;
  }
  if (
    token.inputDecimals !== pair.input.decimals ||
    token.outputDecimals !== pair.output.decimals ||
    !u64(token.inputAmountRaw) || BigInt(token.inputAmountRaw) <= 0n ||
    !u64(token.userMinOutAtomic) || BigInt(token.userMinOutAtomic) <= 0n ||
    !u64(token.referenceOutAtomic) || BigInt(token.referenceOutAtomic) <= 0n ||
    !u64(token.effectiveFloorAtomic) || BigInt(token.effectiveFloorAtomic) <= 0n ||
    !u64(token.decodedMinimumOutputRaw) || BigInt(token.decodedMinimumOutputRaw) <= 0n ||
    !u64(token.maximumNetworkFeeLamports) || BigInt(token.maximumNetworkFeeLamports) <= 0n ||
    !u64(token.maximumWalletNativeDebitLamportsRaw) || BigInt(token.maximumWalletNativeDebitLamportsRaw) <= 0n ||
    BigInt(token.maximumWalletNativeDebitLamportsRaw) < BigInt(token.maximumNetworkFeeLamports) ||
    typeof token.providerRequestId !== "string" || token.providerRequestId.length === 0 || token.providerRequestId.length > 200 ||
    typeof token.messageFingerprint !== "string" || !FINGERPRINT_RE.test(token.messageFingerprint) ||
    typeof token.orderExpiresAt !== "string" || !Number.isFinite(Date.parse(token.orderExpiresAt)) ||
    !(token.lastValidBlockHeight === null || u64(token.lastValidBlockHeight)) ||
    !(token.feeBps === null || (Number.isInteger(token.feeBps) && (token.feeBps as number) >= 0 && (token.feeBps as number) <= MAX_SLIPPAGE_BPS * 10)) ||
    !(token.feeMint === null || (typeof token.feeMint === "string" && isAddress(token.feeMint))) ||
    typeof token.createdAt !== "number" || !Number.isFinite(token.createdAt) ||
    typeof token.expiresAt !== "number" || !Number.isFinite(token.expiresAt) ||
    token.expiresAt <= token.createdAt
  ) {
    return false;
  }
  return true;
}

export function createSigningAuthorization(
  input: Omit<SigningAuthorization, "kind" | "version" | "createdAt" | "expiresAt">,
  secret: string,
  now = Date.now(),
): string {
  if (typeof secret !== "string" || secret.length < 32) {
    throw new BrokerageError("BROKERAGE_NOT_CONFIGURED", 503);
  }
  const orderExpires = Date.parse(input.orderExpiresAt);
  if (!Number.isFinite(orderExpires) || orderExpires <= now) {
    throw new BrokerageError("ORDER_EXPIRED", 409);
  }
  const token: SigningAuthorization = {
    ...input,
    kind: "patok-brokerage-signing",
    version: TOKEN_VERSION,
    createdAt: now,
    expiresAt: Math.min(now + MAX_QUOTE_TTL_MS, orderExpires),
  };
  if (!isSigningAuthorization(token)) throw new BrokerageError("TRANSACTION_MISMATCH", 409);
  if (BigInt(token.decodedMinimumOutputRaw) < BigInt(token.effectiveFloorAtomic)) {
    throw new BrokerageError("TRANSACTION_MISMATCH", 409, "Decoded minimum is below the effective floor.");
  }
  const payloadPart = Buffer.from(JSON.stringify(token), "utf8").toString("base64url");
  return `${payloadPart}.${sign(payloadPart, secret)}`;
}

export function readSigningAuthorization(
  token: string,
  secret: string,
  now = Date.now(),
): SigningAuthorization {
  if (typeof token !== "string" || token.length === 0 || token.length > MAX_TOKEN_LENGTH) {
    throw new BrokerageError("TRANSACTION_MISMATCH", 409);
  }
  const parts = token.split(".");
  if (parts.length !== 2 || !BASE64URL_RE.test(parts[0]) || !BASE64URL_RE.test(parts[1])) {
    throw new BrokerageError("TRANSACTION_MISMATCH", 409);
  }
  const expected = sign(parts[0], secret);
  const actual = parts[1];
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(actual, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new BrokerageError("TRANSACTION_MISMATCH", 409);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
  } catch {
    throw new BrokerageError("TRANSACTION_MISMATCH", 409);
  }
  if (!isSigningAuthorization(parsed)) throw new BrokerageError("TRANSACTION_MISMATCH", 409);
  if (parsed.expiresAt <= now || Date.parse(parsed.orderExpiresAt) <= now) {
    throw new BrokerageError("ORDER_EXPIRED", 409);
  }
  return parsed;
}

export function assertAuthorizationWallet(auth: SigningAuthorization, walletAddress: string): void {
  if (auth.walletAddress !== walletAddress) throw new BrokerageError("WALLET_MISMATCH", 403);
}

export function assertOrderStillValid(
  auth: SigningAuthorization,
  currentBlockHeight: bigint | null,
  now = Date.now(),
): void {
  if (auth.expiresAt <= now || Date.parse(auth.orderExpiresAt) <= now) {
    throw new BrokerageError("ORDER_EXPIRED", 409);
  }
  if (auth.lastValidBlockHeight !== null) {
    if (currentBlockHeight === null || currentBlockHeight > BigInt(auth.lastValidBlockHeight)) {
      throw new BrokerageError("ORDER_EXPIRED", 409);
    }
  }
}
