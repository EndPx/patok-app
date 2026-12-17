import { z } from "zod";
import { ASSETS } from "@/lib/domain/assets";
import { formatUnits } from "@/lib/domain/atomic";
import { ProviderError } from "@/lib/providers/http";
import { boundedGetOrFetch, type BoundedCacheIssue } from "./bounded-cache";

/**
 * Read-only Solana wallet activity for Patok.
 *
 * Reads finalized signatures from Solana mainnet JSON-RPC, then enriches a
 * bounded slice with parsed transactions. Nothing is synthesized: missing
 * provider fields stay null and partial transaction-detail failures are
 * reported per item instead of being replaced with zeros.
 */

export const ACTIVITY_TX_LIMIT = 8;
export const ACTIVITY_CACHE_MAX_KEYS = 128;
// JSON parsed v1 responses keep the same accountKeys/meta balance layout this parser reads.
const MAX_SUPPORTED_TRANSACTION_VERSION = 1;
const ACTIVITY_TTL_MS = 30_000;
const ACTIVITY_STALE_MS = 10 * 60_000;
const RPC_URL = "https://api.mainnet-beta.solana.com";

const signatureInfoSchema = z.object({
  signature: z.string().min(1),
  slot: z.number().int().nonnegative().nullable().optional(),
  err: z.unknown().nullable().optional(),
  blockTime: z.number().int().nullable().optional(),
  confirmationStatus: z.string().nullable().optional(),
});

const signaturesSchema = z.array(signatureInfoSchema);

export type ActivityItemStatus = "success" | "failed";
export type ActivityDirection = "in" | "out" | "neutral" | "unknown";
export type ActivityKind = "sol" | "spl-token" | "unknown";

export type SolanaActivityItem = {
  signature: string;
  slot: number | null;
  blockTime: number | null;
  blockTimeIso: string | null;
  status: ActivityItemStatus;
  direction: ActivityDirection;
  kind: ActivityKind;
  assetSymbol: string | null;
  /** Signed base-unit integer string, or null when the onchain change is unavailable. */
  amountAtomic: string | null;
  decimals: number | null;
  /** Net native SOL change in lamports (signed), when the account was present in the transaction. */
  lamportsDelta: string | null;
  detailAvailable: boolean;
  detailError: string | null;
};

export type SolanaActivityValue = {
  address: string;
  cluster: "mainnet-beta";
  commitment: "finalized";
  items: SolanaActivityItem[];
  source: "Solana RPC";
  endpoint: "getSignaturesForAddress + getTransaction";
};

export type SolanaActivityResponse = {
  asOf: string;
  address: string;
  cluster: "mainnet-beta";
  commitment: "finalized";
  items: SolanaActivityItem[];
  count: number;
  source: "Solana RPC";
  endpoint: "getSignaturesForAddress + getTransaction";
  fetchedAt: string | null;
  ageSeconds: number | null;
  stale: boolean;
  error: BoundedCacheIssue | null;
};

const KNOWN_TOKEN_SYMBOLS: Record<string, string> = {
  [ASSETS.USDC.mint]: "USDC",
  [ASSETS.JUP.mint]: "JUP",
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB": "USDT",
  [ASSETS.SOL.mint]: "SOL",
};

function knownSymbol(mint: string): string {
  return KNOWN_TOKEN_SYMBOLS[mint] ?? `${mint.slice(0, 4)}…${mint.slice(-4)}`;
}

function parseRetryAfterMs(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(header);
  if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  return undefined;
}

async function rpcCall<T>(method: string, params: unknown[], timeoutMs = 6_000): Promise<T> {
  let response: Response;
  try {
    response = await fetch(RPC_URL, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    if (err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError")) {
      throw new ProviderError("TIMEOUT", `Solana RPC ${method} timed out.`);
    }
    const cause = (err as { cause?: { code?: string } })?.cause?.code;
    throw new ProviderError("NETWORK", `Solana RPC ${method} could not be reached${cause ? ` (${cause})` : ""}.`);
  }
  if (!response.ok) {
    const retryAfterMs = parseRetryAfterMs(response.headers.get("retry-after"));
    if (response.status === 429) {
      throw new ProviderError("HTTP_429", "Solana RPC rate limit reached (HTTP 429).", { status: 429, retryAfterMs });
    }
    throw new ProviderError("HTTP_ERROR", `Solana RPC ${method} HTTP ${response.status}.`, { status: response.status, retryAfterMs });
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new ProviderError("INVALID_JSON", `Solana RPC ${method} returned invalid JSON.`);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new ProviderError("INVALID_PAYLOAD", `Solana RPC ${method} returned an invalid envelope.`);
  }
  const obj = body as { result?: unknown; error?: unknown };
  if (obj.error) {
    const message =
      typeof obj.error === "object" && obj.error !== null && typeof (obj.error as { message?: unknown }).message === "string"
        ? (obj.error as { message: string }).message
        : "Solana RPC error.";
    throw new ProviderError("HTTP_ERROR", `Solana RPC ${method}: ${message.slice(0, 160)}`);
  }
  return obj.result as T;
}

type ParsedTokenBalance = {
  accountIndex?: unknown;
  mint?: unknown;
  owner?: unknown;
  uiTokenAmount?: { amount?: unknown; decimals?: unknown };
};

type ParsedTransaction = {
  slot?: unknown;
  blockTime?: unknown;
  meta?: {
    err?: unknown;
    preBalances?: unknown;
    postBalances?: unknown;
    preTokenBalances?: unknown;
    postTokenBalances?: unknown;
  } | null;
  transaction?: {
    message?: {
      accountKeys?: unknown;
    };
  };
};

function pubkeyOf(key: unknown): string | null {
  if (typeof key === "string") return key;
  if (key && typeof key === "object" && typeof (key as { pubkey?: unknown }).pubkey === "string") {
    return (key as { pubkey: string }).pubkey;
  }
  return null;
}

function tokenAccountEntry(raw: unknown): { accountIndex: number; mint: string; owner: string | null; amount: bigint; decimals: number } | null {
  if (!raw || typeof raw !== "object") return null;
  const entry = raw as ParsedTokenBalance;
  if (typeof entry.accountIndex !== "number" || typeof entry.mint !== "string") return null;
  const amountText = entry.uiTokenAmount?.amount;
  if (typeof amountText !== "string" || !/^\d+$/.test(amountText)) return null;
  const decimals = entry.uiTokenAmount?.decimals;
  if (typeof decimals !== "number" || !Number.isInteger(decimals) || decimals < 0 || decimals > 18) return null;
  return {
    accountIndex: entry.accountIndex,
    mint: entry.mint,
    owner: typeof entry.owner === "string" ? entry.owner : null,
    amount: BigInt(amountText),
    decimals,
  };
}

function extractTokenDeltas(meta: NonNullable<ParsedTransaction["meta"]>, address: string): Array<{ mint: string; delta: bigint; decimals: number }> {
  const pre = new Map<number, ReturnType<typeof tokenAccountEntry>>();
  const post = new Map<number, ReturnType<typeof tokenAccountEntry>>();
  if (Array.isArray(meta.preTokenBalances)) {
    for (const raw of meta.preTokenBalances) {
      const entry = tokenAccountEntry(raw);
      if (entry) pre.set(entry.accountIndex, entry);
    }
  }
  if (Array.isArray(meta.postTokenBalances)) {
    for (const raw of meta.postTokenBalances) {
      const entry = tokenAccountEntry(raw);
      if (entry) post.set(entry.accountIndex, entry);
    }
  }
  const deltas = new Map<string, { mint: string; delta: bigint; decimals: number }>();
  const indexes = new Set([...pre.keys(), ...post.keys()]);
  for (const index of indexes) {
    const before = pre.get(index);
    const after = post.get(index);
    const owner = after?.owner ?? before?.owner;
    if (owner !== address) continue;
    const mint = after?.mint ?? before?.mint;
    const decimals = after?.decimals ?? before?.decimals;
    if (!mint || decimals === undefined) continue;
    const delta = (after?.amount ?? 0n) - (before?.amount ?? 0n);
    if (delta === 0n) continue;
    const existing = deltas.get(mint);
    if (existing) existing.delta += delta;
    else deltas.set(mint, { mint, delta, decimals });
  }
  return [...deltas.values()].filter((entry) => entry.delta !== 0n);
}

function parseTransactionDetail(
  address: string,
  raw: unknown,
  base: z.infer<typeof signatureInfoSchema>,
): SolanaActivityItem {
  const failed = base.err !== null && base.err !== undefined;
  const blockTime = typeof base.blockTime === "number" && Number.isFinite(base.blockTime)
    ? base.blockTime
    : raw && typeof raw === "object" && typeof (raw as ParsedTransaction).blockTime === "number" &&
        Number.isFinite((raw as ParsedTransaction).blockTime)
      ? ((raw as ParsedTransaction).blockTime as number)
      : null;
  const blockTimeIso = blockTime === null ? null : new Date(blockTime * 1000).toISOString();
  const baseItem: SolanaActivityItem = {
    signature: base.signature,
    slot: typeof base.slot === "number" ? base.slot : null,
    blockTime,
    blockTimeIso,
    status: failed ? "failed" : "success",
    direction: "unknown",
    kind: "unknown",
    assetSymbol: null,
    amountAtomic: null,
    decimals: null,
    lamportsDelta: null,
    detailAvailable: false,
    detailError: null,
  };
  if (!raw || typeof raw !== "object") {
    return { ...baseItem, detailError: "Transaction detail unavailable." };
  }
  const tx = raw as ParsedTransaction;
  const meta = tx.meta;
  if (!meta || typeof meta !== "object") {
    return { ...baseItem, detailError: "Transaction metadata unavailable." };
  }
  const txFailed = meta.err !== null && meta.err !== undefined;
  const status: ActivityItemStatus = failed || txFailed ? "failed" : "success";

  let lamportsDelta: bigint | null = null;
  const keys = tx.transaction?.message?.accountKeys;
  if (Array.isArray(keys) && Array.isArray(meta.preBalances) && Array.isArray(meta.postBalances)) {
    const index = keys.findIndex((key) => pubkeyOf(key) === address);
    if (index >= 0) {
      const pre = meta.preBalances[index];
      const post = meta.postBalances[index];
      if (typeof pre === "number" && typeof post === "number" && Number.isFinite(pre) && Number.isFinite(post)) {
        lamportsDelta = BigInt(Math.trunc(post)) - BigInt(Math.trunc(pre));
      }
    }
  }

  const tokenDeltas = extractTokenDeltas(meta, address);
  const tokenDelta = tokenDeltas[0] ?? null;

  if (tokenDelta) {
    return {
      ...baseItem,
      status,
      direction: tokenDelta.delta > 0n ? "in" : "out",
      kind: "spl-token",
      assetSymbol: knownSymbol(tokenDelta.mint),
      amountAtomic: tokenDelta.delta.toString(),
      decimals: tokenDelta.decimals,
      lamportsDelta: lamportsDelta === null ? null : lamportsDelta.toString(),
      detailAvailable: true,
    };
  }
  if (lamportsDelta !== null && lamportsDelta !== 0n) {
    return {
      ...baseItem,
      status,
      direction: lamportsDelta > 0n ? "in" : "out",
      kind: "sol",
      assetSymbol: "SOL",
      amountAtomic: lamportsDelta.toString(),
      decimals: ASSETS.SOL.decimals,
      lamportsDelta: lamportsDelta.toString(),
      detailAvailable: true,
    };
  }
  return {
    ...baseItem,
    status,
    direction: lamportsDelta === 0n ? "neutral" : "unknown",
    kind: "unknown",
    lamportsDelta: lamportsDelta === null ? null : lamportsDelta.toString(),
    detailAvailable: true,
  };
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  async function run() {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => run()));
  return results;
}

async function fetchActivityValue(address: string): Promise<SolanaActivityValue> {
  const rawSignatures = await rpcCall<unknown>(
    "getSignaturesForAddress",
    [address, { limit: ACTIVITY_TX_LIMIT, commitment: "finalized" }],
  );
  const parsedSignatures = signaturesSchema.safeParse(rawSignatures);
  if (!parsedSignatures.success) {
    throw new ProviderError("INVALID_PAYLOAD", "Solana RPC getSignaturesForAddress returned an invalid payload.");
  }
  const signatures = parsedSignatures.data;
  const details = await mapWithConcurrency(signatures, 3, async (info) => {
    try {
      const tx = await rpcCall<unknown>(
        "getTransaction",
        [info.signature, { commitment: "finalized", encoding: "jsonParsed", maxSupportedTransactionVersion: MAX_SUPPORTED_TRANSACTION_VERSION }],
      );
      return parseTransactionDetail(address, tx, info);
    } catch (err) {
      const base = parseTransactionDetail(address, null, info);
      return {
        ...base,
        detailError: err instanceof Error ? err.message : "Transaction detail unavailable.",
      };
    }
  });
  return {
    address,
    cluster: "mainnet-beta",
    commitment: "finalized",
    items: details,
    source: "Solana RPC",
    endpoint: "getSignaturesForAddress + getTransaction",
  };
}

export async function getSolanaActivity(address: string): Promise<SolanaActivityResponse> {
  const now = Date.now();
  const result = await boundedGetOrFetch<SolanaActivityValue>("activity", `activity:v2:${address}`, {
    ttlMs: ACTIVITY_TTL_MS,
    staleTtlMs: ACTIVITY_STALE_MS,
    maxKeys: ACTIVITY_CACHE_MAX_KEYS,
    fetcher: () => fetchActivityValue(address),
  });
  return {
    asOf: new Date(now).toISOString(),
    address: result.value.address,
    cluster: result.value.cluster,
    commitment: result.value.commitment,
    items: result.value.items,
    count: result.value.items.length,
    source: result.value.source,
    endpoint: result.value.endpoint,
    fetchedAt: new Date(result.fetchedAt).toISOString(),
    ageSeconds: Math.max(0, Math.floor((now - result.fetchedAt) / 1000)),
    stale: result.stale,
    error: result.error,
  };
}

/** Exposed for tests and deterministic formatting checks. */
export function formatActivityBaseAmount(amountAtomic: string, decimals: number): string {
  return formatUnits(BigInt(amountAtomic), decimals);
}
