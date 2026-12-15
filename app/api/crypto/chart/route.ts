import { NextResponse } from "next/server";
import { getCryptoChart } from "@/lib/server/crypto-market";
import { cryptoErrorResponse } from "../error-response";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const snapshot = await getCryptoChart(
      url.searchParams.get("id") ?? "",
      url.searchParams.get("range") ?? "24h",
    );
    return NextResponse.json(snapshot, {
      headers: { "cache-control": "no-store", "x-patok-mode": "read-only" },
    });
  } catch (err) {
    return cryptoErrorResponse(err);
  }
}
