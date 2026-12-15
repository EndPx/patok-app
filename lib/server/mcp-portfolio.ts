import { address, createSolanaRpc } from "@solana/kit";
import { z } from "zod";
import { ASSETS, ASSET_SYMBOLS } from "@/lib/domain/assets";
import { formatUnits } from "@/lib/domain/atomic";
import { getPublicSolanaBalance } from "@/lib/providers/solana-wallet";
import { getMarketSnapshot } from "./market-service";

const tokenAccountInfo = z.object({
  owner: z.string(),
  mint: z.string(),
  tokenAmount: z.object({ amount: z.string().regex(/^\d{1,20}$/), decimals: z.number().int() }),
});

async function getTokenBalance(publicAddress: string, symbol: "JUP" | "USDC") {
  const asset = ASSETS[symbol];
  const { value } = await createSolanaRpc("https://api.mainnet-beta.solana.com")
    .getTokenAccountsByOwner(address(publicAddress), { mint: address(asset.mint) }, {
      commitment: "finalized", encoding: "jsonParsed",
    })
    .send({ abortSignal: AbortSignal.timeout(5_000) });
  const amount = value.reduce((total, { account }) => {
    const info = tokenAccountInfo.parse(account.data.parsed.info);
    if (info.owner !== publicAddress || info.mint !== asset.mint || info.tokenAmount.decimals !== asset.decimals) {
      throw new Error("Solana token account did not match the requested wallet and mint.");
    }
    return total + BigInt(info.tokenAmount.amount);
  }, 0n);
  return formatUnits(amount, asset.decimals);
}

export async function getTrackedPortfolio(publicAddress: string) {
  const [sol, jup, usdc, market] = await Promise.allSettled([
    getPublicSolanaBalance(publicAddress).then((balance) => balance.sol),
    getTokenBalance(publicAddress, "JUP"),
    getTokenBalance(publicAddress, "USDC"),
    getMarketSnapshot("24h", "SOL"),
  ] as const);
  const balances = [sol, jup, usdc];
  const assets = ASSET_SYMBOLS.map((symbol, index) => {
    const result = balances[index];
    const amount = result.status === "fulfilled" ? result.value : null;
    const price = market.status === "fulfilled" ? market.value.assets.find((asset) => asset.symbol === symbol) : undefined;
    const valueUsd = amount === null ? null : Number(amount) === 0 ? 0 :
      price?.priceUsd == null ? null : Number(amount) * price.priceUsd;

    return { symbol, amount, valueUsd, priceStale: price?.priceStale ?? false };
  });
  const complete = assets.every((asset) => asset.valueUsd !== null);
  return {
    address: publicAddress,
    assets,
    complete,
    totalUsd: complete ? assets.reduce((sum, asset) => sum + (asset.valueUsd ?? 0), 0) : null,
    scope: "Native SOL, JUP and USDC",
    asOf: new Date().toISOString(),
  };
}
