import { z } from "zod";
import { formatAtomicId } from "./atomic";

export const activityItemSchema = z.object({
  signature: z.string().min(1),
  slot: z.number().int().nonnegative().nullable(),
  blockTime: z.number().int().nullable(),
  blockTimeIso: z.string().nullable(),
  status: z.enum(["success", "failed"]),
  direction: z.enum(["in", "out", "neutral", "unknown"]),
  kind: z.enum(["sol", "spl-token", "unknown"]),
  assetSymbol: z.string().nullable(),
  amountAtomic: z.string().regex(/^-?\d+$/).nullable(),
  decimals: z.number().int().min(0).max(18).nullable(),
  lamportsDelta: z.string().regex(/^-?\d+$/).nullable(),
  detailAvailable: z.boolean(),
  detailError: z.string().nullable(),
});

export const activitySnapshotSchema = z.object({
  asOf: z.string(),
  address: z.string().min(1),
  cluster: z.literal("mainnet-beta"),
  commitment: z.literal("finalized"),
  items: z.array(activityItemSchema).max(32),
  count: z.number().int().nonnegative(),
  source: z.literal("Solana RPC"),
  endpoint: z.literal("getSignaturesForAddress + getTransaction"),
  fetchedAt: z.string().nullable(),
  ageSeconds: z.number().int().nonnegative().nullable(),
  stale: z.boolean(),
  error: z.object({
    code: z.string(),
    message: z.string(),
    retryAfterSeconds: z.number().int().positive().nullable(),
  }).nullable(),
});

export type ActivityItem = z.infer<typeof activityItemSchema>;
export type ActivitySnapshot = z.infer<typeof activitySnapshotSchema>;

export type ActivityKindFilter = "all" | ActivityItem["kind"];
export type ActivityDirectionFilter = "all" | ActivityItem["direction"];
export type ActivityStatusFilter = "all" | ActivityItem["status"];

export type ActivityFilters = {
  kind: ActivityKindFilter;
  direction: ActivityDirectionFilter;
  status: ActivityStatusFilter;
};

export const defaultActivityFilters: ActivityFilters = {
  kind: "all",
  direction: "all",
  status: "all",
};

export const activityKindLabels: Record<ActivityKindFilter, string> = {
  all: "All types",
  sol: "SOL",
  "spl-token": "SPL token",
  unknown: "Other",
};

export const activityDirectionLabels: Record<ActivityDirectionFilter, string> = {
  all: "All directions",
  in: "Received",
  out: "Sent",
  neutral: "Neutral",
  unknown: "Unknown",
};

export const activityStatusLabels: Record<ActivityStatusFilter, string> = {
  all: "All statuses",
  success: "Finalized",
  failed: "Failed",
};

export function filterActivityItems(items: ActivityItem[], filters: ActivityFilters): ActivityItem[] {
  return items.filter((item) =>
    (filters.kind === "all" || item.kind === filters.kind) &&
    (filters.direction === "all" || item.direction === filters.direction) &&
    (filters.status === "all" || item.status === filters.status),
  );
}

export function solanaExplorerTxUrl(signature: string, cluster: string = "mainnet-beta"): string {
  const base = `https://explorer.solana.com/tx/${encodeURIComponent(signature)}`;
  const clusterParam = encodeURIComponent(cluster || "mainnet-beta");
  return `${base}?cluster=${clusterParam}`;
}

export function formatActivityAmount(
  amountAtomic: string | null,
  decimals: number | null,
  assetSymbol: string | null,
  maxFractionDigits = 4,
): string {
  if (amountAtomic === null || decimals === null || !assetSymbol) return "Unavailable";
  try {
    const value = BigInt(amountAtomic);
    const abs = value < 0n ? -value : value;
    const body = formatAtomicId(abs, decimals, { maxFractionDigits });
    const sign = value > 0n ? "+" : value < 0n ? "-" : "";
    return `${sign}${body} ${assetSymbol}`;
  } catch {
    return "Unavailable";
  }
}

export function formatActivityLamports(lamportsDelta: string | null): string {
  if (lamportsDelta === null) return "Unavailable";
  try {
    const value = BigInt(lamportsDelta);
    const abs = value < 0n ? -value : value;
    const body = formatAtomicId(abs, 9, { maxFractionDigits: 9 });
    const sign = value > 0n ? "+" : value < 0n ? "-" : "";
    return `${sign}${body} SOL`;
  } catch {
    return "Unavailable";
  }
}
