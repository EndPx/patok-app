import { NextResponse } from "next/server";
import { brokerageEnabled, getBrokerageConfig } from "@/lib/server/brokerage/config";
import { brokerageErrorResponse } from "@/lib/server/brokerage/errors";
import { handleCreateTradeQuoteProof } from "@/lib/server/brokerage/handlers";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Stage 1 brokerage quote-proof endpoint. There is no signing, execute, or
 * submission route in this release; signing stays locked fail-closed.
 */
export async function POST(request: Request) {
  try {
    return await handleCreateTradeQuoteProof(request);
  } catch (error) {
    return brokerageErrorResponse(error);
  }
}

export function GET() {
  return NextResponse.json({
    mode: "quote-proof",
    enabled: brokerageEnabled() && getBrokerageConfig() !== null,
    cluster: "mainnet-beta",
    directions: ["USDC_TO_SOL", "SOL_TO_USDC"],
  }, {
    headers: { "Cache-Control": "no-store" },
  });
}
