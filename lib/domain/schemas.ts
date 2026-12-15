import { z } from "zod";
import { ASSETS, ASSET_SYMBOLS, type AssetSymbol } from "./assets";
import { assertAtomicString, U64_MAX } from "./atomic";

export const assetSymbolSchema = z.enum(ASSET_SYMBOLS);
export const rangeSchema = z.enum(["24h", "7d", "30d"]);
export type RangeKey = z.infer<typeof rangeSchema>;

/** Canonical atomic integer encoded as a decimal string; never a JSON number. */
export const atomicStringSchema = z
  .string()
  .regex(/^(?:0|[1-9]\d{0,19})$/, "Use a canonical atomic integer string.")
  .refine((value) => {
    try {
      const n = assertAtomicString(value);
      return n > 0n && n <= U64_MAX;
    } catch {
      return false;
    }
  }, "Atomic units must be positive and fit in an unsigned 64-bit integer.");

export const createReviewInputSchema = z.object({
  inputMint: z.literal(ASSETS.SOL.mint),
  outputMint: z.literal(ASSETS.USDC.mint),
  amountAtomic: atomicStringSchema,
  minOutAtomic: atomicStringSchema,
});
export type CreateReviewInput = z.infer<typeof createReviewInputSchema>;

export const updatePolicyInputSchema = z.object({
  minOutAtomic: atomicStringSchema,
});
export type UpdatePolicyInput = z.infer<typeof updatePolicyInputSchema>;

// ---------------------------------------------------------------------------
// Provider payload validation. Status 200 alone is never treated as success:
// every field used by the UI or the decision is parsed and cross-checked.
// ---------------------------------------------------------------------------

export const jupiterOrderSchema = z
  .object({
    inputMint: z.string().min(32).max(44),
    outputMint: z.string().min(32).max(44),
    inAmount: atomicStringSchema,
    outAmount: atomicStringSchema,
    otherAmountThreshold: atomicStringSchema,
    swapMode: z.literal("ExactIn"),
    slippageBps: z.number().int().min(0).max(10_000),
    priceImpactPct: z.union([z.string(), z.number()]).optional(),
    routePlan: z.array(z.unknown()).optional(),
    requestId: z.string().min(1),
    quoteId: z.string().min(1).optional(),
    router: z.string().min(1).optional(),
    swapType: z.string().min(1).optional(),
    feeMint: z.string().min(32).max(44).optional(),
    feeBps: z.number().int().min(0).max(10_000).optional(),
    signatureFeeLamports: z.number().int().min(0).optional(),
    prioritizationFeeLamports: z.number().int().min(0).optional(),
    rentFeeLamports: z.number().int().min(0).optional(),
    inUsdValue: z.number().finite().optional(),
    outUsdValue: z.number().finite().optional(),
    transaction: z.unknown().nullable().optional(),
  })
  .loose();

export type JupiterOrder = z.infer<typeof jupiterOrderSchema>;

export function validateJupiterOrder(
  raw: unknown,
  expected: { inputMint: string; outputMint: string; amountAtomic: string },
): JupiterOrder {
  if (raw && typeof raw === "object" && ("error" in raw || "errorCode" in raw || "message" in raw)) {
    const candidate = raw as Record<string, unknown>;
    if (!("outAmount" in candidate)) {
      throw new Error("Jupiter returned an error payload.");
    }
  }
  const parsed = jupiterOrderSchema.parse(raw);
  if (parsed.inputMint !== expected.inputMint) throw new Error("Jupiter inputMint does not match the request.");
  if (parsed.outputMint !== expected.outputMint) throw new Error("Jupiter outputMint does not match the request.");
  if (parsed.inAmount !== expected.amountAtomic) throw new Error("Jupiter inAmount does not match the request.");
  const threshold = BigInt(parsed.otherAmountThreshold);
  const out = BigInt(parsed.outAmount);
  if (threshold <= 0n) throw new Error("Jupiter otherAmountThreshold must be positive.");
  if (threshold > out) throw new Error("Jupiter otherAmountThreshold exceeds outAmount.");
  return parsed;
}

export const coingeckoSimplePriceSchema = z
  .object({
    solana: z.object({
      usd: z.number().positive().finite(),
      usd_24h_change: z.number().finite(),
      last_updated_at: z.number().int().positive(),
    }),
    "jupiter-exchange-solana": z.object({
      usd: z.number().positive().finite(),
      usd_24h_change: z.number().finite(),
      last_updated_at: z.number().int().positive(),
    }),
    "usd-coin": z.object({
      usd: z.number().positive().finite(),
      usd_24h_change: z.number().finite(),
      last_updated_at: z.number().int().positive(),
    }),
  })
  .loose();
export type CoingeckoSimplePrice = z.infer<typeof coingeckoSimplePriceSchema>;

export const marketChartSchema = z.object({
  prices: z.array(z.tuple([z.number().finite(), z.number().positive().finite()])).min(2),
});
export type MarketChart = z.infer<typeof marketChartSchema>;

const trendingPoolSchema = z
  .object({
    id: z.string().min(1),
    type: z.literal("pool"),
    attributes: z
      .object({
        name: z.string().min(1).max(120),
        address: z.string().min(32).max(44),
        base_token_price_usd: z.string().nullable().optional(),
        quote_token_price_usd: z.string().nullable().optional(),
        base_token_price_quote_token: z.string().nullable().optional(),
        pool_created_at: z.string().nullable().optional(),
        fdv_usd: z.string().nullable().optional(),
        market_cap_usd: z.string().nullable().optional(),
        price_change_percentage: z
          .object({
            m5: z.string().nullable().optional(),
            h1: z.string().nullable().optional(),
            h6: z.string().nullable().optional(),
            h24: z.string().nullable().optional(),
          })
          .loose()
          .optional(),
        transactions: z
          .object({
            h24: z
              .object({
                buys: z.number().int().min(0),
                sells: z.number().int().min(0),
                buyers: z.number().int().min(0).optional(),
                sellers: z.number().int().min(0).optional(),
              })
              .loose()
              .optional(),
          })
          .loose()
          .optional(),
        volume_usd: z
          .object({
            h24: z.string().nullable().optional(),
          })
          .loose()
          .optional(),
      })
      .loose(),
    relationships: z
      .object({
        dex: z
          .object({
            data: z.object({ id: z.string().min(1), type: z.string().optional() }).loose().optional(),
          })
          .loose()
          .optional(),
      })
      .loose()
      .optional(),
  })
  .loose();
export type CoingeckoTrendingPool = z.infer<typeof trendingPoolSchema>;

export const trendingPoolsSchema = z.object({
  data: z.array(trendingPoolSchema),
});
export type TrendingPoolsResponse = z.infer<typeof trendingPoolsSchema>;

export function coingeckoIdFor(symbol: AssetSymbol): string {
  return ASSETS[symbol].coingeckoId;
}
