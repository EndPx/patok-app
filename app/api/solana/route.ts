import { z } from "zod";
import { getOrFetch } from "@/lib/server/cache";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const epochResponse = z.object({
  result: z.object({
    absoluteSlot: z.number().int().nonnegative(),
    blockHeight: z.number().int().nonnegative(),
    epoch: z.number().int().nonnegative(),
  }),
});

export async function GET() {
  try {
    const result = await getOrFetch("solana:mainnet:finalized-epoch:v1", {
      ttlMs: 30_000,
      staleTtlMs: 0,
      fetcher: async () => {
        const response = await fetch("https://api.mainnet-beta.solana.com", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getEpochInfo", params: [{ commitment: "finalized" }] }),
          cache: "no-store",
          signal: AbortSignal.timeout(4000),
        });
        if (!response.ok) throw new Error("Solana RPC unavailable.");
        return epochResponse.parse(await response.json()).result;
      },
    });
    return Response.json({ ...result.value, capturedAt: new Date(result.fetchedAt).toISOString() },
      { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: "Solana RPC unavailable." }, { status: 503 });
  }
}
