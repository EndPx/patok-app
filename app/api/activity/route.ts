import { NextResponse } from "next/server";
import { ProviderError } from "@/lib/providers/http";
import { walletAddressSchema } from "@/lib/providers/solana-wallet";
import { getSolanaActivity } from "@/lib/server/solana-activity";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function traceId(): string {
  return `ac_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function errorResponse(err: unknown): NextResponse {
  let status = 503;
  let code = "PROVIDER_UNAVAILABLE";
  let message = "Solana wallet activity is temporarily unavailable. Try again shortly.";
  let retryAfterSeconds: number | null = null;
  if (err instanceof ProviderError) {
    if (err.code === "HTTP_429") {
      status = 429;
      code = "RATE_LIMITED";
      retryAfterSeconds =
        err.retryAfterMs !== undefined && Number.isFinite(err.retryAfterMs)
          ? Math.max(1, Math.ceil(err.retryAfterMs / 1000))
          : null;
      message = retryAfterSeconds
        ? `Solana RPC rate limit reached (HTTP 429). Retry in about ${retryAfterSeconds} seconds.`
        : "Solana RPC rate limit reached (HTTP 429). Wait a moment and try again.";
    } else if (err.code === "TIMEOUT") {
      status = 504;
      code = "PROVIDER_TIMEOUT";
      message = "Solana RPC did not respond in time. Try again shortly.";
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
  const input = walletAddressSchema.safeParse(new URL(request.url).searchParams.get("address"));
  if (!input.success) {
    return NextResponse.json(
      { error: { code: "INVALID_INPUT", message: "Enter a Solana public address." }, traceId: traceId() },
      { status: 400, headers: { "cache-control": "no-store", "x-patok-mode": "read-only" } },
    );
  }
  try {
    const snapshot = await getSolanaActivity(input.data);
    return NextResponse.json(snapshot, {
      headers: { "cache-control": "no-store", "x-patok-mode": "read-only" },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
