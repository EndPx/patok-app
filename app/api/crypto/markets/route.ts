import { NextResponse } from "next/server";
import { getCryptoMarkets } from "@/lib/server/crypto-market";
import { cryptoErrorResponse } from "../error-response";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    const snapshot = await getCryptoMarkets();
    return NextResponse.json(snapshot, {
      headers: { "cache-control": "no-store", "x-patok-mode": "read-only" },
    });
  } catch (err) {
    return cryptoErrorResponse(err);
  }
}
