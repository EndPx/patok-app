import { z } from "zod/v4";

export const MARKET_KINDS = ["crypto", "stocks"] as const;
export const marketKindSchema = z.enum(MARKET_KINDS);
export type MarketKind = z.infer<typeof marketKindSchema>;

export const DETAIL_RANGES = ["24h", "7d", "30d", "90d", "1y"] as const;
export const detailRangeSchema = z.enum(DETAIL_RANGES);
export type DetailRange = z.infer<typeof detailRangeSchema>;

export const DETAIL_RANGE_LABELS: Record<DetailRange, string> = {
  "24h": "24H",
  "7d": "7D",
  "30d": "1M",
  "90d": "3M",
  "1y": "1Y",
};

export function detailRangeLabel(range: DetailRange): string {
  return DETAIL_RANGE_LABELS[range];
}

/** Upper bounds for the bounded catalog and detail payloads sent to MCP hosts. */
export const MAX_CATALOG_ASSETS = 100;
export const MAX_DETAIL_POINTS = 240;
export const MAX_DETAIL_PRODUCTS = 12;

export const catalogAssetSchema = z.object({
  id: z.string().min(1).max(100),
  symbol: z.string().min(1).max(32),
  name: z.string().min(1).max(140),
  issuer: z.string().max(120).nullable(),
  priceUsd: z.number().finite().nonnegative().nullable(),
  change24hPct: z.number().finite().nullable(),
  volume24hUsd: z.number().finite().nonnegative().nullable(),
});
export type CatalogAsset = z.infer<typeof catalogAssetSchema>;

export const catalogExplorerSchema = z.object({
  market: marketKindSchema,
  title: z.string().max(80),
  note: z.string().max(400),
  priceKind: z.enum(["market", "token"]),
  source: z.string().max(120),
  sourceLabel: z.string().max(160),
  attribution: z.string().max(120),
  attributionUrl: z.string().url(),
  endpoint: z.string().max(400),
  tokenPriceNote: z.string().max(400).nullable(),
  fetchedAt: z.iso.datetime().nullable(),
  ageSeconds: z.number().int().nonnegative().nullable(),
  stale: z.boolean(),
  warning: z.string().max(300).nullable(),
  asOf: z.iso.datetime(),
  count: z.number().int().nonnegative(),
  truncated: z.boolean(),
  assets: z.array(catalogAssetSchema).max(MAX_CATALOG_ASSETS),
});
export type MarketCatalog = z.infer<typeof catalogExplorerSchema>;

export const detailPointSchema = z.object({
  t: z.number().finite().positive(),
  p: z.number().finite().positive(),
});

export const stockProductSchema = z.object({
  id: z.string().min(1).max(100),
  name: z.string().min(1).max(140),
  symbol: z.string().min(1).max(32),
  mint: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/),
  network: z.literal("Solana"),
  issuer: z.string().max(120).nullable(),
});

export const assetDetailSchema = z.object({
  market: marketKindSchema,
  asOf: z.iso.datetime(),
  id: z.string().min(1).max(100),
  symbol: z.string().min(1).max(32),
  name: z.string().min(1).max(140),
  issuer: z.string().max(120).nullable(),
  imageUrl: z.string().url().nullable(),
  priceUsd: z.number().finite().nonnegative().nullable(),
  change1hPct: z.number().finite().nullable(),
  change24hPct: z.number().finite().nullable(),
  change7dPct: z.number().finite().nullable(),
  volume24hUsd: z.number().finite().nonnegative().nullable(),
  marketCapUsd: z.number().finite().nonnegative().nullable(),
  high24hUsd: z.number().finite().nonnegative().nullable(),
  low24hUsd: z.number().finite().nonnegative().nullable(),
  rank: z.number().int().positive().nullable(),
  priceKind: z.enum(["market", "token"]),
  range: detailRangeSchema,
  rangeLabel: z.string().max(8),
  points: z.array(detailPointSchema).max(MAX_DETAIL_POINTS),
  chartAvailable: z.boolean(),
  historyNote: z.string().max(240).nullable(),
  chartStale: z.boolean(),
  chartSource: z.string().max(120),
  chartFetchedAt: z.iso.datetime().nullable(),
  chartAgeSeconds: z.number().int().nonnegative().nullable(),
  source: z.string().max(120),
  sourceLabel: z.string().max(160),
  attribution: z.string().max(120),
  attributionUrl: z.string().url(),
  endpoint: z.string().max(400),
  tokenPriceNote: z.string().max(400).nullable(),
  fetchedAt: z.iso.datetime().nullable(),
  ageSeconds: z.number().int().nonnegative().nullable(),
  stale: z.boolean(),
  warning: z.string().max(300).nullable(),
  lastUpdated: z.iso.datetime().nullable(),
  products: z.array(stockProductSchema).max(MAX_DETAIL_PRODUCTS),
  metadataUnavailable: z.boolean(),
});
export type AssetDetail = z.infer<typeof assetDetailSchema>;

export const catalogSortKeys = ["price", "change", "volume"] as const;
export type CatalogSortKey = (typeof catalogSortKeys)[number];
export type CatalogSortDirection = "desc" | "asc";

function searchableText(asset: CatalogAsset): string {
  return [asset.name, asset.symbol, asset.id, asset.issuer ?? ""].join(" ").toLowerCase();
}

function sortValue(asset: CatalogAsset, key: CatalogSortKey): number | null {
  if (key === "price") return asset.priceUsd;
  if (key === "change") return asset.change24hPct;
  return asset.volume24hUsd;
}

function compareNames(left: CatalogAsset, right: CatalogAsset): number {
  return left.name.localeCompare(right.name, "en", { sensitivity: "base" }) || left.id.localeCompare(right.id);
}

/**
 * Search covers every bounded catalog record by name, ticker, CoinGecko id and
 * issuer. Sorting is deterministic, keeps missing values last, and never mutates
 * the input array.
 */
export function filterAndSortCatalogAssets(
  assets: readonly CatalogAsset[],
  query: string,
  sortKey: CatalogSortKey,
  direction: CatalogSortDirection,
): CatalogAsset[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const filtered = terms.length
    ? assets.filter((asset) => {
        const haystack = searchableText(asset);
        return terms.every((term) => haystack.includes(term));
      })
    : assets.slice();
  return filtered.sort((left, right) => {
    const lv = sortValue(left, sortKey);
    const rv = sortValue(right, sortKey);
    if (lv === null && rv === null) return compareNames(left, right);
    if (lv === null) return 1;
    if (rv === null) return -1;
    if (lv === rv) return compareNames(left, right);
    return direction === "desc" ? rv - lv : lv - rv;
  });
}
