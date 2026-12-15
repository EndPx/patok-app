export type AssetSymbol = "SOL" | "JUP" | "USDC";

export type AssetConfig = {
  symbol: AssetSymbol;
  name: string;
  mint: string;
  decimals: number;
  coingeckoId: string;
};

/**
 * Fixed asset mapping for the MVP. Anything outside this table is rejected at the
 * boundary; no provider-supplied mint or symbol is ever trusted as identity.
 */
export const ASSETS: Record<AssetSymbol, AssetConfig> = {
  SOL: {
    symbol: "SOL",
    name: "Solana",
    mint: "So11111111111111111111111111111111111111112",
    decimals: 9,
    coingeckoId: "solana",
  },
  JUP: {
    symbol: "JUP",
    name: "Jupiter",
    mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
    decimals: 6,
    coingeckoId: "jupiter-exchange-solana",
  },
  USDC: {
    symbol: "USDC",
    name: "USD Coin",
    mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    decimals: 6,
    coingeckoId: "usd-coin",
  },
};

export const ASSET_SYMBOLS = ["SOL", "JUP", "USDC"] as const;

export const SWAP_PAIR = {
  inputSymbol: "SOL" as const,
  outputSymbol: "USDC" as const,
  inputMint: ASSETS.SOL.mint,
  outputMint: ASSETS.USDC.mint,
};

export function assetByMint(mint: string): AssetConfig | null {
  for (const symbol of ASSET_SYMBOLS) {
    if (ASSETS[symbol].mint === mint) return ASSETS[symbol];
  }
  return null;
}

export function assetByCoingeckoId(id: string): AssetConfig | null {
  for (const symbol of ASSET_SYMBOLS) {
    if (ASSETS[symbol].coingeckoId === id) return ASSETS[symbol];
  }
  return null;
}

export const ATTRIBUTION_TEXT = "Data by CoinGecko API";
export const SOLANA_POOLS_ATTRIBUTION = "Solana on-chain data by CoinGecko API";
