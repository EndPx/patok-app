import type { BrokerageDirection } from "./pairs";
import type { ReferenceGuard } from "./references";

export type QuoteProofStatus = "ready" | "blocked";

export type StoredQuoteEvidence = {
  outAmountAtomic: string;
  otherAmountThresholdAtomic: string;
  requestedSlippageBps: number;
  providerSlippageBps: number;
  requestId: string;
  quoteId: string | null;
  router: string | null;
  swapType: string | null;
  feeBps: number | null;
  feeMint: string | null;
  priceImpactPct: string | null;
  providerExpiresAt: string | null;
  transactionBase64: string | null;
  transactionPresent: boolean;
  envelope: {
    feePayer: string;
    messageFingerprint: string;
    instructionCount: number;
    lookupTableCount: number;
    signerCount: number;
    staticProgramAddresses: string[];
    unresolvedLookupTables: boolean;
  } | null;
};

export type StoredQuoteProof = {
  id: string;
  ownerUserId: string;
  sessionId: string;
  walletAddress: string;
  cluster: "mainnet-beta";
  direction: BrokerageDirection;
  status: QuoteProofStatus;
  reasons: string[];
  inputMint: string;
  outputMint: string;
  inputDecimals: number;
  outputDecimals: number;
  amountAtomic: string;
  userMinOutAtomic: string;
  maxReferenceGapBps: number;
  reference: ReferenceGuard;
  quote: StoredQuoteEvidence | null;
  providerRequestId: string | null;
  orderExpiresAt: string | null;
  lastValidBlockHeight: string | null;
  messageFingerprint: string | null;
  /** Null until a reviewed instruction-level decoder proves the on-chain minimum. */
  decodedMinimumOutputRaw: null;
  decodedMinimumVerified: false;
  checksum: string;
  policyVersion: string;
  createdAt: number;
  expiresAt: number;
};

export type IdempotencyReservation =
  | { kind: "reserved" }
  | { kind: "replay"; quoteId: string }
  | { kind: "conflict" }
  | { kind: "in_progress" };

export interface BrokerageStore {
  reserveIdempotency(input: {
    ownerUserId: string;
    action: string;
    key: string;
    requestHash: string;
    now: number;
    expiresAt: number;
  }): Promise<IdempotencyReservation>;
  completeIdempotency(input: {
    ownerUserId: string;
    action: string;
    key: string;
    quoteId: string;
  }): Promise<void>;
  releaseIdempotency(input: { ownerUserId: string; action: string; key: string }): Promise<void>;
  saveQuoteProof(proof: StoredQuoteProof): Promise<void>;
  getQuoteProof(id: string): Promise<StoredQuoteProof | null>;
}

type IdempotencyRow = {
  ownerUserId: string;
  action: string;
  key: string;
  requestHash: string;
  quoteId: string | null;
  expiresAt: number;
};

/** Bounded in-memory store for local tests and dependency injection. */
export class MemoryBrokerageStore implements BrokerageStore {
  private readonly idempotency = new Map<string, IdempotencyRow>();
  private readonly proofs = new Map<string, StoredQuoteProof>();
  private readonly maxProofs: number;

  constructor(options: { maxProofs?: number } = {}) {
    this.maxProofs = options.maxProofs ?? 500;
  }

  private idKey(owner: string, action: string, key: string): string {
    return `${owner}\u0000${action}\u0000${key}`;
  }

  async reserveIdempotency(input: {
    ownerUserId: string;
    action: string;
    key: string;
    requestHash: string;
    now: number;
    expiresAt: number;
  }): Promise<IdempotencyReservation> {
    const id = this.idKey(input.ownerUserId, input.action, input.key);
    const existing = this.idempotency.get(id);
    if (existing && existing.expiresAt <= input.now) this.idempotency.delete(id);
    const current = this.idempotency.get(id);
    if (current) {
      if (current.requestHash !== input.requestHash) return { kind: "conflict" };
      if (current.quoteId) return { kind: "replay", quoteId: current.quoteId };
      return { kind: "in_progress" };
    }
    this.idempotency.set(id, {
      ownerUserId: input.ownerUserId,
      action: input.action,
      key: input.key,
      requestHash: input.requestHash,
      quoteId: null,
      expiresAt: input.expiresAt,
    });
    return { kind: "reserved" };
  }

  async completeIdempotency(input: {
    ownerUserId: string;
    action: string;
    key: string;
    quoteId: string;
  }): Promise<void> {
    const row = this.idempotency.get(this.idKey(input.ownerUserId, input.action, input.key));
    if (row) row.quoteId = input.quoteId;
  }

  async releaseIdempotency(input: {
    ownerUserId: string;
    action: string;
    key: string;
  }): Promise<void> {
    const id = this.idKey(input.ownerUserId, input.action, input.key);
    const row = this.idempotency.get(id);
    if (row && row.quoteId === null) this.idempotency.delete(id);
  }

  async saveQuoteProof(proof: StoredQuoteProof): Promise<void> {
    if (!this.proofs.has(proof.id) && this.proofs.size >= this.maxProofs) {
      const oldest = this.proofs.keys().next().value;
      if (oldest !== undefined) this.proofs.delete(oldest);
    }
    this.proofs.set(proof.id, proof);
  }

  async getQuoteProof(id: string): Promise<StoredQuoteProof | null> {
    return this.proofs.get(id) ?? null;
  }
}
