import { randomUUID } from "node:crypto";

/**
 * Durable one-submit ledger contract. The runtime deployment is stage 1
 * (quote proof only), so no HTTP route reaches this ledger yet; the SQL schema
 * lives in migrations/002_brokerage.sql and the in-memory implementation below
 * is used by unit tests.
 */

export type SubmissionStatus =
  | "CLAIMED"
  | "SUBMITTED"
  | "UNKNOWN"
  | "CONFIRMED"
  | "FAILED"
  | "REJECTED"
  | "REVIEW_REQUIRED";

export type SubmissionRecord = {
  id: string;
  ownerUserId: string;
  walletAddress: string;
  quoteId: string;
  providerRequestId: string;
  signature: string;
  messageFingerprint: string;
  inputMint: string;
  outputMint: string;
  inputDecimals: number;
  outputDecimals: number;
  inputAmountRaw: string;
  requiredMinimumOutputRaw: string;
  maximumNetworkFeeLamports: string;
  maximumWalletNativeDebitLamportsRaw: string;
  orderExpiresAt: string;
  expiresAt: number;
  status: SubmissionStatus;
  attempts: number;
  actualInputAmountRaw: string | null;
  actualOutputAmountRaw: string | null;
  actualNetworkFeeLamports: string | null;
  slot: number | null;
  createdAt: number;
  updatedAt: number;
};

export type ClaimSubmissionInput = Omit<
  SubmissionRecord,
  | "id"
  | "status"
  | "attempts"
  | "actualInputAmountRaw"
  | "actualOutputAmountRaw"
  | "actualNetworkFeeLamports"
  | "slot"
  | "createdAt"
  | "updatedAt"
>;

export type SubmissionKey = {
  ownerUserId: string;
  walletAddress: string;
  providerRequestId: string;
  signature: string;
};

export type SettleInput = SubmissionKey & (
  | {
      outcome: "CONFIRMED";
      actualInputAmountRaw: string;
      actualOutputAmountRaw: string;
      actualNetworkFeeLamports: string;
      slot: number;
    }
  | { outcome: "FAILED"; actualNetworkFeeLamports: string | null; slot: number | null }
);

export interface ExecutionLedger {
  /** Atomic compare-and-set; returns claimed=false with the existing row on replay. */
  claim(input: ClaimSubmissionInput): Promise<{ claimed: boolean; record: SubmissionRecord }>;
  markSubmitted(key: SubmissionKey): Promise<SubmissionRecord>;
  markUncertain(key: SubmissionKey): Promise<SubmissionRecord>;
  markRejected(key: SubmissionKey): Promise<SubmissionRecord>;
  settle(input: SettleInput): Promise<SubmissionRecord>;
  get(providerRequestId: string): Promise<SubmissionRecord | null>;
}

export class ExecutionLedgerError extends Error {
  constructor(
    readonly code:
      | "WALLET_BINDING_MISMATCH"
      | "SIGNATURE_CONFLICT"
      | "NOT_FOUND"
      | "INVALID_COST_CAPS",
  ) {
    super(code);
    this.name = "ExecutionLedgerError";
  }
}

const MAX_U64 = (1n << 64n) - 1n;
const POSITIVE_U64_RE = /^[1-9]\d{0,19}$/;

function positiveU64(value: unknown): bigint | null {
  if (typeof value !== "string" || value.length > 20 || !POSITIVE_U64_RE.test(value)) return null;
  const parsed = BigInt(value);
  return parsed <= MAX_U64 ? parsed : null;
}

/** Test implementation that mirrors the SQL unique constraints. */
export class MemoryExecutionLedger implements ExecutionLedger {
  private readonly byRequestId = new Map<string, SubmissionRecord>();
  private readonly bySignature = new Map<string, string>();
  private readonly now: () => number;

  constructor(options: { now?: () => number } = {}) {
    this.now = options.now ?? Date.now;
  }

  async claim(input: ClaimSubmissionInput): Promise<{ claimed: boolean; record: SubmissionRecord }> {
    // Network fee and total wallet-native debit are independent signed caps;
    // mirror the SQL check constraint so a malformed claim never persists.
    const maximumNetworkFee = positiveU64(input.maximumNetworkFeeLamports);
    const maximumWalletNativeDebit = positiveU64(input.maximumWalletNativeDebitLamportsRaw);
    if (
      maximumNetworkFee === null ||
      maximumWalletNativeDebit === null ||
      maximumWalletNativeDebit < maximumNetworkFee
    ) {
      throw new ExecutionLedgerError("INVALID_COST_CAPS");
    }
    const existing = this.byRequestId.get(input.providerRequestId);
    if (existing) {
      if (existing.ownerUserId !== input.ownerUserId || existing.walletAddress !== input.walletAddress) {
        throw new ExecutionLedgerError("WALLET_BINDING_MISMATCH");
      }
      if (existing.signature !== input.signature || existing.messageFingerprint !== input.messageFingerprint) {
        throw new ExecutionLedgerError("SIGNATURE_CONFLICT");
      }
      return { claimed: false, record: existing };
    }
    const conflicting = this.bySignature.get(input.signature);
    if (conflicting !== undefined && conflicting !== input.providerRequestId) {
      throw new ExecutionLedgerError("SIGNATURE_CONFLICT");
    }
    const timestamp = this.now();
    const record: SubmissionRecord = {
      ...input,
      id: randomUUID(),
      status: "CLAIMED",
      attempts: 1,
      actualInputAmountRaw: null,
      actualOutputAmountRaw: null,
      actualNetworkFeeLamports: null,
      slot: null,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    this.byRequestId.set(input.providerRequestId, record);
    this.bySignature.set(input.signature, input.providerRequestId);
    return { claimed: true, record };
  }

  private update(key: SubmissionKey, fn: (record: SubmissionRecord) => SubmissionRecord): SubmissionRecord {
    const record = this.byRequestId.get(key.providerRequestId);
    if (!record) throw new ExecutionLedgerError("NOT_FOUND");
    if (record.ownerUserId !== key.ownerUserId || record.walletAddress !== key.walletAddress) {
      throw new ExecutionLedgerError("WALLET_BINDING_MISMATCH");
    }
    if (record.signature !== key.signature) throw new ExecutionLedgerError("SIGNATURE_CONFLICT");
    const next = fn(record);
    this.byRequestId.set(key.providerRequestId, next);
    return next;
  }

  async markSubmitted(key: SubmissionKey): Promise<SubmissionRecord> {
    return this.update(key, (record) => ({
      ...record,
      status: record.status === "CLAIMED" || record.status === "UNKNOWN" ? "SUBMITTED" : record.status,
      updatedAt: this.now(),
    }));
  }

  async markUncertain(key: SubmissionKey): Promise<SubmissionRecord> {
    return this.update(key, (record) => ({
      ...record,
      status: record.status === "CLAIMED" || record.status === "SUBMITTED" ? "UNKNOWN" : record.status,
      attempts: record.attempts + 1,
      updatedAt: this.now(),
    }));
  }

  async markRejected(key: SubmissionKey): Promise<SubmissionRecord> {
    return this.update(key, (record) => ({
      ...record,
      status: record.status === "CLAIMED" ? "REJECTED" : record.status,
      updatedAt: this.now(),
    }));
  }

  async settle(input: SettleInput): Promise<SubmissionRecord> {
    return this.update(input, (record) => {
      if (record.status === "CONFIRMED" || record.status === "FAILED" || record.status === "REJECTED") {
        return record;
      }
      if (input.outcome === "CONFIRMED") {
        return {
          ...record,
          status: "CONFIRMED",
          actualInputAmountRaw: input.actualInputAmountRaw,
          actualOutputAmountRaw: input.actualOutputAmountRaw,
          actualNetworkFeeLamports: input.actualNetworkFeeLamports,
          slot: input.slot,
          updatedAt: this.now(),
        };
      }
      return {
        ...record,
        status: "FAILED",
        actualNetworkFeeLamports: input.actualNetworkFeeLamports,
        slot: input.slot,
        updatedAt: this.now(),
      };
    });
  }

  async get(providerRequestId: string): Promise<SubmissionRecord | null> {
    return this.byRequestId.get(providerRequestId) ?? null;
  }
}
