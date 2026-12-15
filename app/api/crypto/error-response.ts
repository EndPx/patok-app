import { NextResponse } from "next/server";
import { ProviderError } from "@/lib/providers/http";
import { CryptoRequestError } from "@/lib/server/crypto-market";

function traceId(): string {
  return `cw_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * JSON error envelope for the read-only crypto endpoints.
 * Provider details are mapped to stable, non-sensitive messages; keys are never echoed.
 */
export function cryptoErrorResponse(err: unknown): NextResponse {
  let status = 500;
  let code = "INTERNAL_ERROR";
  let message = "Internal server error.";
  let retryAfterSeconds: number | null = null;

  if (err instanceof CryptoRequestError) {
    status = err.status;
    code = err.code;
    message = err.message;
    retryAfterSeconds = err.retryAfterSeconds;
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
      message = "CoinGecko market data is temporarily unavailable. Try again shortly.";
    }
  }

  const headers: Record<string, string> = {
    "cache-control": "no-store",
    "x-patok-mode": "read-only",
  };
  if (retryAfterSeconds !== null) headers["retry-after"] = String(retryAfterSeconds);

  return NextResponse.json(
    { error: { code, message }, traceId: traceId() },
    { status, headers },
  );
}
