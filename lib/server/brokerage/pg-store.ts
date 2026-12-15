import { neon } from "@neondatabase/serverless";
import type {
  BrokerageStore,
  IdempotencyReservation,
  StoredQuoteProof,
} from "./store";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Durable brokerage store backed by the separate brokerage database
 * (PATOK_BROKERAGE_DATABASE_URL). Tables come from migration 002; this class
 * never touches the live Patok OAuth database.
 */
export class PostgresBrokerageStore implements BrokerageStore {
  private readonly sql: ReturnType<typeof neon>;

  constructor(databaseUrl: string) {
    this.sql = neon(databaseUrl);
  }

  async reserveIdempotency(input: {
    ownerUserId: string;
    action: string;
    key: string;
    requestHash: string;
    now: number;
    expiresAt: number;
  }): Promise<IdempotencyReservation> {
    const { sql } = this;
    await sql`
      DELETE FROM patok_brokerage_idempotency_keys
      WHERE owner_sub = ${input.ownerUserId}
        AND action = ${input.action}
        AND idempotency_key = ${input.key}
        AND expires_at <= to_timestamp(${input.now}::double precision / 1000)
    `;
    const inserted = (await sql`
      INSERT INTO patok_brokerage_idempotency_keys (
        owner_sub, action, idempotency_key, request_hash, quote_id, expires_at
      )
      VALUES (
        ${input.ownerUserId}, ${input.action}, ${input.key}, ${input.requestHash}, NULL,
        to_timestamp(${input.expiresAt}::double precision / 1000)
      )
      ON CONFLICT (owner_sub, action, idempotency_key) DO NOTHING
      RETURNING idempotency_key
    `) as unknown as Array<Record<string, unknown>>;
    if (inserted.length > 0) return { kind: "reserved" };

    const rows = (await sql`
      SELECT request_hash, quote_id
      FROM patok_brokerage_idempotency_keys
      WHERE owner_sub = ${input.ownerUserId}
        AND action = ${input.action}
        AND idempotency_key = ${input.key}
        AND expires_at > to_timestamp(${input.now}::double precision / 1000)
      LIMIT 1
    `) as unknown as Array<Record<string, unknown>>;
    const row = rows[0];
    if (!row) return { kind: "in_progress" };
    if (row.request_hash !== input.requestHash) return { kind: "conflict" };
    if (typeof row.quote_id === "string" && UUID_RE.test(row.quote_id)) {
      return { kind: "replay", quoteId: row.quote_id };
    }
    return { kind: "in_progress" };
  }

  async completeIdempotency(input: {
    ownerUserId: string;
    action: string;
    key: string;
    quoteId: string;
  }): Promise<void> {
    if (!UUID_RE.test(input.quoteId)) throw new Error("Invalid quote id.");
    const { sql } = this;
    await sql`
      UPDATE patok_brokerage_idempotency_keys
      SET quote_id = ${input.quoteId}::uuid
      WHERE owner_sub = ${input.ownerUserId}
        AND action = ${input.action}
        AND idempotency_key = ${input.key}
        AND quote_id IS NULL
    `;
  }

  async releaseIdempotency(input: {
    ownerUserId: string;
    action: string;
    key: string;
  }): Promise<void> {
    const { sql } = this;
    await sql`
      DELETE FROM patok_brokerage_idempotency_keys
      WHERE owner_sub = ${input.ownerUserId}
        AND action = ${input.action}
        AND idempotency_key = ${input.key}
        AND quote_id IS NULL
    `;
  }

  async saveQuoteProof(proof: StoredQuoteProof): Promise<void> {
    if (!UUID_RE.test(proof.id)) throw new Error("Invalid quote proof id.");
    const { sql } = this;
    await sql`
      INSERT INTO patok_brokerage_quote_proofs (
        id, owner_sub, session_id, wallet_address, cluster, direction, status,
        input_mint, output_mint, amount_atomic, user_min_out_atomic, max_reference_gap_bps,
        provider_request_id, checksum, policy_version, proof, created_at, expires_at
      )
      VALUES (
        ${proof.id}::uuid, ${proof.ownerUserId}, ${proof.sessionId}, ${proof.walletAddress},
        ${proof.cluster}, ${proof.direction}, ${proof.status},
        ${proof.inputMint}, ${proof.outputMint}, ${proof.amountAtomic}, ${proof.userMinOutAtomic},
        ${proof.maxReferenceGapBps}, ${proof.providerRequestId}, ${proof.checksum},
        ${proof.policyVersion}, ${JSON.stringify(proof)}::jsonb,
        to_timestamp(${proof.createdAt}::double precision / 1000),
        to_timestamp(${proof.expiresAt}::double precision / 1000)
      )
      ON CONFLICT (id) DO NOTHING
    `;
  }

  async getQuoteProof(id: string): Promise<StoredQuoteProof | null> {
    if (!UUID_RE.test(id)) return null;
    const { sql } = this;
    const rows = (await sql`
      SELECT proof FROM patok_brokerage_quote_proofs WHERE id = ${id}::uuid LIMIT 1
    `) as unknown as Array<Record<string, unknown>>;
    const raw = rows[0]?.proof;
    if (!raw) return null;
    if (typeof raw === "string") {
      try {
        return JSON.parse(raw) as StoredQuoteProof;
      } catch {
        return null;
      }
    }
    if (typeof raw !== "object" || Array.isArray(raw)) return null;
    return raw as StoredQuoteProof;
  }
}
