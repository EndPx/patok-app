import { NextResponse } from "next/server";
import { z } from "zod";
import { assetSymbolSchema, rangeSchema } from "@/lib/domain/schemas";
import { jsonError } from "@/lib/server/http";
import { getMarketSnapshot } from "@/lib/server/market-service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const querySchema = z.object({
  range: rangeSchema.default("24h"),
  asset: assetSymbolSchema.default("SOL"),
});

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const parsed = querySchema.parse({
      range: url.searchParams.get("range") ?? undefined,
      asset: url.searchParams.get("asset") ?? undefined,
    });
    const snapshot = await getMarketSnapshot(parsed.range, parsed.asset);
    return NextResponse.json(snapshot, {
      headers: { "cache-control": "no-store", "x-patok-mode": "read-only" },
    });
  } catch (err) {
    return jsonError(err);
  }
}
