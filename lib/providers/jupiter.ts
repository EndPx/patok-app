import { ASSETS, SWAP_PAIR } from "@/lib/domain/assets";
import { validateJupiterOrder } from "@/lib/domain/schemas";
import { fetchJson, ProviderError } from "./http";

const DEFAULT_BASE = "https://api.jup.ag/swap/v2";
export const JUPITER_REQUESTED_SLIPPAGE_BPS = 50;

export type QuoteTerms = {
  source: "Jupiter Swap v2 /order";
  inputMint: string;
  outputMint: string;
  inAmountAtomic: string;
  outAmountAtomic: string;
  otherAmountThresholdAtomic: string;
  swapMode: "ExactIn";
  requestedSlippageBps: number;
  providerSlippageBps: number;
  router: string | null;
  swapType: string | null;
  requestId: string;
  quoteId: string | null;
  feeBps: number | null;
  feeMint: string | null;
  feeMintSymbol: string | null;
  priceImpactPct: string | null;
  inUsdValue: number | null;
  outUsdValue: number | null;
  transactionPresent: boolean;
};

function jupiterHeaders(): Record<string, string> {
  const key = process.env.JUPITER_API_KEY;
  return key ? { "x-api-key": key } : {};
}

export async function fetchJupiterOrder(args: {
  inputMint: string;
  outputMint: string;
  amountAtomic: string;
  slippageBps?: number;
}): Promise<{ quote: QuoteTerms; fetchedAt: number }> {
  // Defense in depth: only the reviewed MVP pair may reach the provider.
  if (args.inputMint !== SWAP_PAIR.inputMint || args.outputMint !== SWAP_PAIR.outputMint) {
    throw new ProviderError("INVALID_PAYLOAD", "This review supports SOL to USDC.");
  }
  const base = (process.env.JUPITER_API_BASE ?? DEFAULT_BASE).replace(/\/$/, "");
  const params = new URLSearchParams({
    inputMint: args.inputMint,
    outputMint: args.outputMint,
    amount: args.amountAtomic,
    slippageBps: String(args.slippageBps ?? JUPITER_REQUESTED_SLIPPAGE_BPS),
    swapMode: "ExactIn",
  });
  const url = `${base}/order?${params.toString()}`;
  const raw = await fetchJson(url, {
    label: "Jupiter Swap v2 /order",
    headers: jupiterHeaders(),
    retries: 1,
  });
  let order;
  try {
    order = validateJupiterOrder(raw, {
      inputMint: args.inputMint,
      outputMint: args.outputMint,
      amountAtomic: args.amountAtomic,
    });
  } catch (err) {
    throw new ProviderError(
      "INVALID_PAYLOAD",
      `Jupiter /order payload rejected: ${err instanceof Error ? err.message : "invalid"}`,
    );
  }
  const feeMint = order.feeMint ?? null;
  const feeMintSymbol = feeMint
    ? Object.values(ASSETS).find((asset) => asset.mint === feeMint)?.symbol ?? null
    : null;
  const quote: QuoteTerms = {
    source: "Jupiter Swap v2 /order",
    inputMint: order.inputMint,
    outputMint: order.outputMint,
    inAmountAtomic: order.inAmount,
    outAmountAtomic: order.outAmount,
    otherAmountThresholdAtomic: order.otherAmountThreshold,
    swapMode: order.swapMode,
    requestedSlippageBps: args.slippageBps ?? JUPITER_REQUESTED_SLIPPAGE_BPS,
    providerSlippageBps: order.slippageBps,
    router: order.router ?? null,
    swapType: order.swapType ?? null,
    requestId: order.requestId,
    quoteId: order.quoteId ?? null,
    feeBps: order.feeBps ?? null,
    feeMint,
    feeMintSymbol,
    priceImpactPct: order.priceImpactPct !== undefined ? String(order.priceImpactPct) : null,
    inUsdValue: order.inUsdValue ?? null,
    outUsdValue: order.outUsdValue ?? null,
    transactionPresent: order.transaction !== null && order.transaction !== undefined,
  };
  return { quote, fetchedAt: Date.now() };
}
