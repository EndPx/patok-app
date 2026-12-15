import { NextResponse } from "next/server";

export type BrokerageErrorCode =
  | "BROKERAGE_DISABLED"
  | "BROKERAGE_NOT_CONFIGURED"
  | "UNAUTHENTICATED"
  | "ORIGIN_NOT_ALLOWED"
  | "WALLET_MISMATCH"
  | "INVALID_REQUEST"
  | "REQUEST_TOO_LARGE"
  | "IDEMPOTENCY_REQUIRED"
  | "IDEMPOTENCY_CONFLICT"
  | "IDEMPOTENCY_IN_PROGRESS"
  | "ASSET_NOT_ALLOWED"
  | "EQUITY_NOT_ELIGIBLE"
  | "INVALID_AMOUNT"
  | "JUPITER_ORDER_FAILED"
  | "JUPITER_ORDER_INVALID"
  | "REFERENCE_UNAVAILABLE"
  | "TRANSACTION_ENVELOPE_UNVERIFIED"
  | "QUOTE_NOT_FOUND"
  | "QUOTE_EXPIRED"
  | "SIGNING_LOCKED"
  | "EXECUTION_LOCKED"
  | "TRANSACTION_MISMATCH"
  | "ORDER_EXPIRED"
  | "UNRESOLVED_TRADE"
  | "IDEMPOTENCY_UNAVAILABLE"
  | "BROKERAGE_DB_UNAVAILABLE"
  | "RATE_LIMITED"
  | "PROVIDER_TIMEOUT"
  | "INTERNAL_ERROR";

const DEFAULT_MESSAGE: Record<BrokerageErrorCode, string> = {
  BROKERAGE_DISABLED: "Brokerage is disabled for this deployment. No quote, signature, or transaction was created.",
  BROKERAGE_NOT_CONFIGURED: "Brokerage is not configured for this deployment.",
  UNAUTHENTICATED: "Sign in with a verified Privy session and embedded Solana wallet.",
  ORIGIN_NOT_ALLOWED: "This request origin is not allowed.",
  WALLET_MISMATCH: "The connected wallet does not match the authenticated session.",
  INVALID_REQUEST: "The brokerage request is not valid.",
  REQUEST_TOO_LARGE: "The brokerage request body is too large.",
  IDEMPOTENCY_REQUIRED: "An Idempotency-Key header is required.",
  IDEMPOTENCY_CONFLICT: "This Idempotency-Key was already used with a different request.",
  IDEMPOTENCY_IN_PROGRESS: "A request with this Idempotency-Key is still being processed.",
  ASSET_NOT_ALLOWED: "This asset or direction is not enabled in the first brokerage stage.",
  EQUITY_NOT_ELIGIBLE: "This tokenized equity mint has no current issuer eligibility review.",
  INVALID_AMOUNT: "Enter a canonical atomic amount as a decimal string.",
  JUPITER_ORDER_FAILED: "Jupiter Swap v2 order is temporarily unavailable. No transaction was created.",
  JUPITER_ORDER_INVALID: "Jupiter Swap v2 order did not pass Patok's validation.",
  REFERENCE_UNAVAILABLE: "The CoinGecko reference price is unavailable or unusable. Signing stays closed.",
  TRANSACTION_ENVELOPE_UNVERIFIED: "The order transaction did not pass the fail-closed envelope check.",
  QUOTE_NOT_FOUND: "This quote proof is not available.",
  QUOTE_EXPIRED: "This quote proof expired. Request a new quote.",
  SIGNING_LOCKED: "Signing is locked in this stage. No wallet signature was requested.",
  EXECUTION_LOCKED: "Execution is locked in this stage. Nothing was submitted or retried.",
  TRANSACTION_MISMATCH: "The signed transaction does not match the reviewed order.",
  ORDER_EXPIRED: "The provider order expired. Request a new quote.",
  UNRESOLVED_TRADE: "An earlier submission is unresolved. Reconcile it by signature before a new order.",
  IDEMPOTENCY_UNAVAILABLE: "Idempotency storage is temporarily unavailable. Nothing was created.",
  BROKERAGE_DB_UNAVAILABLE: "The separate brokerage database is temporarily unavailable.",
  RATE_LIMITED: "A provider rate limit was reached. Try again shortly.",
  PROVIDER_TIMEOUT: "A provider did not respond in time. Try again shortly.",
  INTERNAL_ERROR: "Internal brokerage error. Nothing was submitted.",
};

const RETRYABLE: Partial<Record<BrokerageErrorCode, boolean>> = {
  JUPITER_ORDER_FAILED: true,
  REFERENCE_UNAVAILABLE: true,
  IDEMPOTENCY_UNAVAILABLE: true,
  BROKERAGE_DB_UNAVAILABLE: true,
  RATE_LIMITED: true,
  PROVIDER_TIMEOUT: true,
  INTERNAL_ERROR: true,
};

export class BrokerageError extends Error {
  readonly retryable: boolean;
  constructor(
    readonly code: BrokerageErrorCode,
    readonly status: number,
    message?: string,
    options?: { retryable?: boolean },
  ) {
    super(message ?? DEFAULT_MESSAGE[code]);
    this.name = "BrokerageError";
    this.retryable = options?.retryable ?? RETRYABLE[code] ?? false;
  }
}

export function traceId(): string {
  return `br_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export function brokerageErrorResponse(err: unknown): NextResponse {
  const normalized = err instanceof BrokerageError
    ? err
    : new BrokerageError("INTERNAL_ERROR", 500);
  if (!(err instanceof BrokerageError)) {
    console.error("[brokerage] request failed", err instanceof Error ? err.name : "UnknownError");
  }
  return NextResponse.json(
    {
      error: {
        code: normalized.code,
        message: normalized.message,
        retryable: normalized.retryable,
      },
      traceId: traceId(),
    },
    {
      status: normalized.status,
      headers: {
        "cache-control": "no-store",
        "x-patok-mode": "brokerage-quote-proof",
      },
    },
  );
}
