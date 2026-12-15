import { NextResponse } from "next/server";
import { ProviderError } from "@/lib/providers/http";
import { getStockDetail, getStocksMarkets, StockRequestError } from "@/lib/server/stocks-market";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function traceId(): string {
  return `st_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function errorResponse(err: unknown): NextResponse {
  let status = 500;
  let code = "INTERNAL_ERROR";
  let message = "Internal server error.";
  let retryAfterSeconds: number | null = null;
  if (err instanceof StockRequestError) {
    status = err.status;
    code = err.code;
    message = err.message;
  } else if (err instanceof ProviderError) {
    if (err.code === "HTTP_429") {
      status = 429;
      code = "RATE_LIMITED";
      retryAfterSeconds =
        err.retryAfterMs !== undefined && Number.isFinite(err.retryAfterMs)
          ? Math.max(1, Math.ceil(err.retryAfterMs / 1000))
          : null;
      message = retryAfterSeconds
        ? `CoinGecko rate limit reached (HTTP 429). Retry in about ${retryAfterSeconds} seconds.`
        : "CoinGecko rate limit reached (HTTP 429). Wait a moment and try again.";
    } else if (err.code === "TIMEOUT") {
      status = 504;
      code = "PROVIDER_TIMEOUT";
      message = "CoinGecko did not respond in time. Try again shortly.";
    } else {
      status = 503;
      code = "PROVIDER_UNAVAILABLE";
      message = "CoinGecko stock token data is temporarily unavailable. Try again shortly.";
    }
  }
  const headers: Record<string, string> = {
    "cache-control": "no-store",
    "x-patok-mode": "read-only",
  };
  if (retryAfterSeconds !== null) headers["retry-after"] = String(retryAfterSeconds);
  return NextResponse.json({ error: { code, message }, traceId: traceId() }, { status, headers });
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const snapshot = url.searchParams.has("id")
      ? await getStockDetail(url.searchParams.get("id"), url.searchParams.get("range"))
      : await getStocksMarkets(url.searchParams.get("issuer"));
    return NextResponse.json(snapshot, {
      headers: { "cache-control": "no-store", "x-patok-mode": "read-only" },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
