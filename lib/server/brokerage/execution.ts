import { BrokerageError } from "./errors";
import { jupiterBaseUrl, jupiterHeaders } from "./config";
import {
  assertAuthorizationWallet,
  assertOrderStillValid,
  isSigningAuthorization,
  readSigningAuthorization,
  type SigningAuthorization,
} from "./authorization";
import type { ExecutionLedger, SubmissionKey, SubmissionRecord, SubmissionStatus } from "./ledger";
import { reconcileBrokerageOnChain, type ReconciliationInput, type ReconciliationResult } from "./reconciliation";
import { verifySignedTransaction } from "./transaction-validation";

const SIGNATURE_RE = /^[1-9A-HJ-NP-Za-km-z]{80,88}$/;

export type ProviderExecutionResult =
  | { status: "Success"; signature: string }
  | { status: "Rejected"; code: number | null };

export type BrokerageOutcome =
  | { status: "PENDING"; requestId: string; signature: string }
  | { status: "FAILED"; requestId: string; signature: string; networkFeeLamports: string | null }
  | { status: "REJECTED"; requestId: string; signature: string }
  | {
      status: "CONFIRMED";
      requestId: string;
      signature: string;
      actualInputAmountRaw: string;
      actualOutputAmountRaw: string;
      actualNetworkFeeLamports: string;
      slot: number;
    };

/** Validation stopped this invocation before any durable claim or provider call. */
export class BrokerageNotSubmittedError extends Error {
  constructor(readonly reason: unknown) {
    super(reason instanceof Error ? reason.message : "Trade validation failed before submission.");
    this.name = "BrokerageNotSubmittedError";
  }
}

/**
 * Single-shot Jupiter Swap v2 /execute call. Never retried: any transport or
 * parse ambiguity is surfaced as an error so the executor keeps PENDING and
 * reconciles the same signature on-chain.
 */
export async function executeJupiterV2Order(input: {
  signedTransaction: string;
  requestId: string;
  fetchImpl?: typeof fetch;
}): Promise<ProviderExecutionResult> {
  const doFetch = input.fetchImpl ?? fetch;
  const response = await doFetch(`${jupiterBaseUrl()}/execute`, {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      "user-agent": "Patok/0.1 (brokerage; +https://patok.local)",
      ...jupiterHeaders(),
    },
    body: JSON.stringify({
      signedTransaction: input.signedTransaction,
      requestId: input.requestId,
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    throw new BrokerageError("JUPITER_ORDER_FAILED", 502, "Jupiter execute response was not acknowledged.");
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new BrokerageError("JUPITER_ORDER_FAILED", 502, "Jupiter execute response was not valid JSON.");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new BrokerageError("JUPITER_ORDER_FAILED", 502);
  }
  const row = body as Record<string, unknown>;
  if (row.status === "Success" && typeof row.signature === "string" && SIGNATURE_RE.test(row.signature)) {
    return { status: "Success", signature: row.signature };
  }
  if (row.status === "Rejected" || row.code === -32002) {
    const code = typeof row.code === "number" && Number.isInteger(row.code) ? row.code : null;
    return { status: "Rejected", code };
  }
  throw new BrokerageError("JUPITER_ORDER_FAILED", 502, "Jupiter execute result is ambiguous.");
}

function terminal(record: SubmissionRecord): BrokerageOutcome | null {
  const common = { requestId: record.providerRequestId, signature: record.signature };
  if (record.status === "FAILED") {
    return { status: "FAILED", ...common, networkFeeLamports: record.actualNetworkFeeLamports };
  }
  if (record.status === "REJECTED") return { status: "REJECTED", ...common };
  if (
    record.status === "CONFIRMED" &&
    record.actualInputAmountRaw &&
    record.actualOutputAmountRaw &&
    record.actualNetworkFeeLamports &&
    record.slot !== null
  ) {
    return {
      status: "CONFIRMED",
      ...common,
      actualInputAmountRaw: record.actualInputAmountRaw,
      actualOutputAmountRaw: record.actualOutputAmountRaw,
      actualNetworkFeeLamports: record.actualNetworkFeeLamports,
      slot: record.slot,
    };
  }
  return null;
}

export type ExecutionDependencies = {
  now: () => number;
  blockHeight: () => Promise<bigint | null>;
  ledger: ExecutionLedger;
  assertSigned: typeof verifySignedTransaction;
  executeProvider: typeof executeJupiterV2Order;
  reconcile: (input: ReconciliationInput) => Promise<ReconciliationResult>;
};

export type ExecutionInput = {
  /** Verified Privy subject from the server session, never from the request body. */
  accountId: string;
  walletAddress: string;
  authorization: SigningAuthorization;
  signedTransaction: string;
};

/**
 * One signed Jupiter order may cross the provider boundary only after an
 * atomic durable claim. A duplicate call is read-only, including after a
 * timeout or process restart. Provider success is not chain confirmation:
 * only finalized Solana evidence advances the ledger to CONFIRMED.
 *
 * This module is NOT reachable from any HTTP route in stage 1; the signing
 * and submission routes are hard-locked fail-closed.
 */
export async function executeBrokerageOnce(
  input: ExecutionInput,
  deps: ExecutionDependencies,
): Promise<BrokerageOutcome> {
  const auth = input.authorization;
  let signature: string;
  try {
    if (!input.accountId || !/^did:privy:[A-Za-z0-9_-]{1,118}$/.test(input.accountId)) {
      throw new BrokerageError("UNAUTHENTICATED", 401);
    }
    if (!isSigningAuthorization(auth)) {
      throw new BrokerageError("TRANSACTION_MISMATCH", 409);
    }
    if (auth.expiresAt <= deps.now() || Date.parse(auth.orderExpiresAt) <= deps.now()) {
      throw new BrokerageError("ORDER_EXPIRED", 409);
    }
    if (
      BigInt(auth.decodedMinimumOutputRaw) < BigInt(auth.effectiveFloorAtomic) ||
      BigInt(auth.maximumNetworkFeeLamports) <= 0n ||
      BigInt(auth.maximumWalletNativeDebitLamportsRaw) <= 0n ||
      BigInt(auth.maximumWalletNativeDebitLamportsRaw) < BigInt(auth.maximumNetworkFeeLamports)
    ) {
      throw new BrokerageError("TRANSACTION_MISMATCH", 409);
    }
    assertAuthorizationWallet(auth, input.walletAddress);
    const blockHeight = auth.lastValidBlockHeight === null ? null : await deps.blockHeight();
    assertOrderStillValid(auth, blockHeight, deps.now());
    const verified = await deps.assertSigned({
      signedTransaction: input.signedTransaction,
      walletAddress: input.walletAddress,
      expectedMessageFingerprint: auth.messageFingerprint,
    });
    signature = verified.signature;
  } catch (error) {
    throw new BrokerageNotSubmittedError(error);
  }

  const key: SubmissionKey = {
    ownerUserId: input.accountId,
    walletAddress: input.walletAddress,
    providerRequestId: auth.providerRequestId,
    signature,
  };
  // Never wrap claim failures as "not submitted": a lost DB response may hide
  // a committed claim that another tab already observed.
  const claim = await deps.ledger.claim({
    ...key,
    quoteId: auth.quoteId,
    messageFingerprint: auth.messageFingerprint,
    inputMint: auth.inputMint,
    outputMint: auth.outputMint,
    inputDecimals: auth.inputDecimals,
    outputDecimals: auth.outputDecimals,
    inputAmountRaw: auth.inputAmountRaw,
    requiredMinimumOutputRaw: auth.decodedMinimumOutputRaw,
    maximumNetworkFeeLamports: auth.maximumNetworkFeeLamports,
    maximumWalletNativeDebitLamportsRaw: auth.maximumWalletNativeDebitLamportsRaw,
    orderExpiresAt: auth.orderExpiresAt,
    expiresAt: auth.expiresAt,
  });
  const previous = terminal(claim.record);
  if (previous) return previous;

  if (claim.claimed) {
    let providerResult: ProviderExecutionResult | undefined;
    try {
      providerResult = await deps.executeProvider({
        signedTransaction: input.signedTransaction,
        requestId: auth.providerRequestId,
      });
    } catch {
      // A timeout/dropped response can still mean Jupiter received the wire bytes.
      providerResult = undefined;
    }
    try {
      if (providerResult?.status === "Rejected") {
        const result = terminal(await deps.ledger.markRejected(key));
        if (result) return result;
      } else if (providerResult?.status === "Success" && providerResult.signature === signature) {
        await deps.ledger.markSubmitted(key);
      } else {
        await deps.ledger.markUncertain(key);
      }
    } catch {
      // The durable claim still prevents replay; reconciliation stays read-only.
    }
  }

  try {
    const chain = await deps.reconcile({
      signature,
      walletAddress: input.walletAddress,
      inputMint: auth.inputMint,
      outputMint: auth.outputMint,
      inputDecimals: auth.inputDecimals,
      outputDecimals: auth.outputDecimals,
      expectedInputAmountRaw: auth.inputAmountRaw,
      requiredMinimumOutputRaw: auth.decodedMinimumOutputRaw,
      maximumNetworkFeeLamports: auth.maximumNetworkFeeLamports,
      maximumWalletNativeDebitLamportsRaw: auth.maximumWalletNativeDebitLamportsRaw,
    });
    if (chain.status === "CONFIRMED") {
      if (BigInt(chain.actualOutputAmountRaw) < BigInt(auth.decodedMinimumOutputRaw)) {
        // On-chain success below the authorized floor needs incident review;
        // it is neither a failed transaction nor a compliant confirmation.
        return { status: "PENDING", requestId: auth.providerRequestId, signature };
      }
      const record = await deps.ledger.settle({
        ...key,
        outcome: "CONFIRMED",
        actualInputAmountRaw: chain.actualInputAmountRaw,
        actualOutputAmountRaw: chain.actualOutputAmountRaw,
        actualNetworkFeeLamports: chain.networkFeeLamports,
        slot: chain.slot,
      });
      const result = terminal(record);
      if (result) return result;
    } else if (chain.status === "FAILED") {
      const record = await deps.ledger.settle({
        ...key,
        outcome: "FAILED",
        actualNetworkFeeLamports: chain.networkFeeLamports,
        slot: chain.slot,
      });
      const result = terminal(record);
      if (result) return result;
    }
  } catch {
    // Never label an RPC/ledger failure as a failed on-chain transaction.
  }
  return { status: "PENDING", requestId: auth.providerRequestId, signature };
}

export type { SubmissionStatus };

/** Convenience for tests and future stage-2 routes: read-only status lookup. */
export async function readSubmissionStatus(
  ledger: ExecutionLedger,
  providerRequestId: string,
): Promise<SubmissionRecord | null> {
  return ledger.get(providerRequestId);
}

export { readSigningAuthorization, reconcileBrokerageOnChain };
