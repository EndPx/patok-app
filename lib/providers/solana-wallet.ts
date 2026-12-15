import { address, createSolanaRpc, isAddress } from "@solana/kit";
import { z } from "zod";
import { ASSETS } from "@/lib/domain/assets";
import { formatUnits } from "@/lib/domain/atomic";

export const walletAddressSchema = z.string().refine(isAddress, "Enter a Solana public address.");

export async function getPublicSolanaBalance(publicAddress: string) {
  const rpc = createSolanaRpc("https://api.mainnet-beta.solana.com");
  try {
    const { context, value } = await rpc
      .getBalance(address(publicAddress), { commitment: "finalized" })
      .send({ abortSignal: AbortSignal.timeout(4_000) });
    return {
      address: publicAddress,
      cluster: "mainnet-beta",
      commitment: "finalized",
      slot: context.slot.toString(),
      lamports: value.toString(),
      sol: formatUnits(value, ASSETS.SOL.decimals),
      source: "Solana RPC",
    };
  } catch {
    throw new Error("Solana RPC balance is unavailable.");
  }
}
