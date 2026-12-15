import { NextResponse } from "next/server";
import { verifyBrokerageIdentity, type VerifyPrivyToken } from "./auth";
import { brokerageEnabled, getBrokerageConfig, type BrokerageConfig } from "./config";
import { BrokerageError } from "./errors";
import {
  assertReadSameOrigin,
  assertSameOrigin,
  readBoundedJson,
  requireIdempotencyKey,
} from "./http";
import { isBrokerageDirection } from "./pairs";
import { PostgresBrokerageStore } from "./pg-store";
import {
  createBrokerageQuoteProof,
  toPublicQuoteProof,
  type QuoteProofRuntime,
} from "./service";
import type { BrokerageStore } from "./store";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const REQUIRED_BODY_KEYS = ["direction", "amountAtomic", "minOutAtomic"] as const;
const OPTIONAL_BODY_KEYS = ["maxReferenceGapBps"] as const;
const ALLOWED_BODY_KEYS = new Set<string>([...REQUIRED_BODY_KEYS, ...OPTIONAL_BODY_KEYS]);

/**
 * Explicitly injectable dependencies for local tests. Production routes use
 * the defaults: separate brokerage DB, Privy JWKS verification and live
 * CoinGecko/Jupiter fetchers gated by the deployment flags.
 */
export type TradeRouteDependencies = {
  enabled?: () => boolean;
  config?: () => BrokerageConfig | null;
  verifyToken?: VerifyPrivyToken;
  store?: BrokerageStore;
  now?: () => number;
  fetchReference?: QuoteProofRuntime["fetchReference"];
  fetchOrder?: QuoteProofRuntime["fetchOrder"];
  inspectEnvelope?: QuoteProofRuntime["inspectEnvelope"];
};

const QUOTE_PROOF_HEADERS = {
  "cache-control": "no-store",
  "x-patok-mode": "brokerage-quote-proof",
} as const;

function requireRuntime(deps: TradeRouteDependencies): BrokerageConfig {
  const enabled = deps.enabled ?? brokerageEnabled;
  if (!enabled()) throw new BrokerageError("BROKERAGE_DISABLED", 503);
  const config = (deps.config ?? getBrokerageConfig)();
  if (!config) throw new BrokerageError("BROKERAGE_NOT_CONFIGURED", 503);
  return config;
}

function parseQuoteProofBody(raw: unknown): {
  direction: "SOL_TO_USDC" | "USDC_TO_SOL";
  amountAtomic: string;
  minOutAtomic: string;
  maxReferenceGapBps: number | undefined;
} {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new BrokerageError("INVALID_REQUEST", 400);
  }
  const body = raw as Record<string, unknown>;
  const keys = Object.keys(body);
  // Unknown keys are rejected, including any attempt to pass a wallet address;
  // the wallet always comes from the verified Privy ID token server-side.
  if (keys.some((key) => !ALLOWED_BODY_KEYS.has(key))) {
    throw new BrokerageError("INVALID_REQUEST", 400, "Unexpected field in quote-proof request.");
  }
  for (const key of REQUIRED_BODY_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(body, key)) {
      throw new BrokerageError("INVALID_REQUEST", 400);
    }
  }
  if (typeof body.direction !== "string") throw new BrokerageError("INVALID_REQUEST", 400);
  if (!isBrokerageDirection(body.direction)) {
    throw new BrokerageError("ASSET_NOT_ALLOWED", 422);
  }
  if (typeof body.amountAtomic !== "string" || typeof body.minOutAtomic !== "string") {
    throw new BrokerageError("INVALID_AMOUNT", 400);
  }
  let maxReferenceGapBps: number | undefined;
  if (Object.prototype.hasOwnProperty.call(body, "maxReferenceGapBps")) {
    if (typeof body.maxReferenceGapBps !== "number" || !Number.isInteger(body.maxReferenceGapBps)) {
      throw new BrokerageError("INVALID_REQUEST", 400);
    }
    maxReferenceGapBps = body.maxReferenceGapBps;
  }
  return {
    direction: body.direction,
    amountAtomic: body.amountAtomic,
    minOutAtomic: body.minOutAtomic,
    maxReferenceGapBps,
  };
}

/**
 * POST /api/trades — stage 1 quote proof only.
 *
 * Order of guards: deployment switch, runtime config, strict same-origin,
 * verified Privy access + ID tokens bound to the embedded Solana wallet,
 * idempotency key, bounded JSON body. The response never contains signing
 * material and signing stays locked fail-closed.
 */
export async function handleCreateTradeQuoteProof(
  request: Request,
  deps: TradeRouteDependencies = {},
): Promise<NextResponse> {
  const config = requireRuntime(deps);
  assertSameOrigin(request, config.origin);
  const identity = await verifyBrokerageIdentity(request, {
    appId: config.privyAppId,
    now: deps.now?.(),
    verifyToken: deps.verifyToken,
  });
  const idempotencyKey = requireIdempotencyKey(request);
  const body = parseQuoteProofBody(await readBoundedJson(request));
  const now = deps.now ?? Date.now;
  const store = deps.store ?? new PostgresBrokerageStore(config.databaseUrl);

  const result = await createBrokerageQuoteProof(
    {
      ownerUserId: identity.userId,
      sessionId: identity.sessionId,
      walletAddress: identity.walletAddress,
      direction: body.direction,
      amountAtomic: body.amountAtomic,
      minOutAtomic: body.minOutAtomic,
      maxReferenceGapBps: body.maxReferenceGapBps,
      idempotencyKey,
    },
    {
      store,
      now,
      fetchReference: deps.fetchReference,
      fetchOrder: deps.fetchOrder,
      inspectEnvelope: deps.inspectEnvelope,
    },
  );

  return NextResponse.json(
    {
      mode: "quote-proof",
      replayed: result.replayed,
      proof: toPublicQuoteProof(result.proof, now()),
    },
    { status: 200, headers: QUOTE_PROOF_HEADERS },
  );
}

/**
 * GET /api/trades/:id — read back a stored quote proof owned by the verified
 * session. Another user's proof is reported as not found. Read-only.
 */
export async function handleGetTradeQuoteProof(
  request: Request,
  id: string,
  deps: TradeRouteDependencies = {},
): Promise<NextResponse> {
  const config = requireRuntime(deps);
  assertReadSameOrigin(request, config.origin);
  const identity = await verifyBrokerageIdentity(request, {
    appId: config.privyAppId,
    now: deps.now?.(),
    verifyToken: deps.verifyToken,
  });
  if (typeof id !== "string" || !UUID_RE.test(id)) {
    throw new BrokerageError("QUOTE_NOT_FOUND", 404);
  }
  const store = deps.store ?? new PostgresBrokerageStore(config.databaseUrl);
  let proof;
  try {
    proof = await store.getQuoteProof(id);
  } catch {
    throw new BrokerageError("BROKERAGE_DB_UNAVAILABLE", 503);
  }
  if (
    !proof ||
    proof.ownerUserId !== identity.userId ||
    proof.walletAddress !== identity.walletAddress
  ) {
    throw new BrokerageError("QUOTE_NOT_FOUND", 404);
  }
  const now = deps.now ?? Date.now;
  return NextResponse.json(
    {
      mode: "quote-proof",
      proof: toPublicQuoteProof(proof, now()),
    },
    { status: 200, headers: QUOTE_PROOF_HEADERS },
  );
}
