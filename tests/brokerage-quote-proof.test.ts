import { afterEach, describe, expect, it, vi } from "vitest";
import type { JWTPayload } from "jose";
import {
  address,
  appendTransactionMessageInstruction,
  blockhash,
  compileTransaction,
  createTransactionMessage,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Address,
} from "@solana/kit";
import { ASSETS } from "../lib/domain/assets";
import { verifyBrokerageIdentity, type VerifyPrivyToken } from "../lib/server/brokerage/auth";
import {
  brokerageEnabled,
  getBrokerageConfig,
  getBrokerageOrigin,
} from "../lib/server/brokerage/config";
import {
  assertTokenizedEquityEligible,
  type EquityEligibilityRegistry,
} from "../lib/server/brokerage/equity";
import { BrokerageError, brokerageErrorResponse } from "../lib/server/brokerage/errors";
import {
  handleCreateTradeQuoteProof,
  handleGetTradeQuoteProof,
  type TradeRouteDependencies,
} from "../lib/server/brokerage/handlers";
import {
  assertReadSameOrigin,
  assertSameOrigin,
  readBoundedJson,
  requireIdempotencyKey,
} from "../lib/server/brokerage/http";
import {
  fetchJupiterV2Order,
  quoteExpiresAt,
  validateJupiterV2Order,
  type BrokerageJupiterOrder,
} from "../lib/server/brokerage/jupiter";
import { MemoryExecutionLedger } from "../lib/server/brokerage/ledger";
import { BROKERAGE_PAIRS, QUOTE_PROOF_TTL_MS } from "../lib/server/brokerage/pairs";
import {
  evaluateReferenceGuard,
  parseCoinGeckoReference,
  type CoinGeckoReferenceRaw,
} from "../lib/server/brokerage/references";
import {
  BROKERAGE_PROOF_POLICY_VERSION,
  createBrokerageQuoteProof,
  toPublicQuoteProof,
  type QuoteProofInput,
} from "../lib/server/brokerage/service";
import { MemoryBrokerageStore, type BrokerageStore } from "../lib/server/brokerage/store";
import { POST as tradesPost } from "../app/api/trades/route";
import { GET as tradeByIdGet } from "../app/api/trades/[id]/route";

const NOW = 1_760_000_000_000;
const NOW_SEC = Math.floor(NOW / 1000);
const ORIGIN = "https://patok.example.test";
const APP_ID = "test-privy-app-id";
const SOL_MINT = ASSETS.SOL.mint;
const USDC_MINT = ASSETS.USDC.mint;
const WALLET_A = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const WALLET_B = "4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T";
const JUPITER_PROGRAM = address("JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4");
const SPL_TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TEST_BLOCKHASH = blockhash("11111111111111111111111111111111");
const TEST_SECRET = "patok-test-secret-not-for-production-000000";

const CONFIG = {
  origin: ORIGIN,
  privyAppId: APP_ID,
  databaseUrl: "postgresql://brokerage:test@localhost:5432/patok_brokerage",
  solanaRpcUrl: "https://api.mainnet-beta.solana.com",
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function captureError(promise: Promise<unknown> | (() => unknown)): Promise<unknown> {
  try {
    await (typeof promise === "function" ? promise() : promise);
  } catch (error) {
    return error;
  }
  throw new Error("Expected promise/function to throw or reject.");
}

function expectBrokerageError(error: unknown, code: string, status?: number): void {
  expect(error).toBeInstanceOf(BrokerageError);
  expect((error as BrokerageError).code).toBe(code);
  if (status !== undefined) expect((error as BrokerageError).status).toBe(status);
}

function freshReference(now = NOW): CoinGeckoReferenceRaw {
  return {
    solUsd: 150,
    usdcUsd: 1,
    solUpdatedAtSec: Math.floor(now / 1000) - 10,
    usdcUpdatedAtSec: Math.floor(now / 1000) - 10,
  };
}

function buildMessageBytes(feePayer: Address, data = new Uint8Array([1, 2, 3])): Uint8Array {
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (draft) => setTransactionMessageFeePayer(feePayer, draft),
    (draft) =>
      setTransactionMessageLifetimeUsingBlockhash(
        { blockhash: TEST_BLOCKHASH, lastValidBlockHeight: 150n },
        draft,
      ),
    (draft) =>
      appendTransactionMessageInstruction(
        { programAddress: JUPITER_PROGRAM, accounts: [], data },
        draft,
      ),
  );
  return Uint8Array.from(compileTransaction(message).messageBytes);
}

function unsignedTransactionBase64(feePayer = WALLET_A): string {
  const messageBytes = buildMessageBytes(address(feePayer));
  return Buffer.concat([Buffer.from([1]), Buffer.alloc(64), Buffer.from(messageBytes)]).toString("base64");
}

function orderFixture(overrides: Partial<BrokerageJupiterOrder> = {}): BrokerageJupiterOrder {
  return {
    inputMint: SOL_MINT,
    outputMint: USDC_MINT,
    inAmountAtomic: "1000000000",
    outAmountAtomic: "149000000",
    otherAmountThresholdAtomic: "148255000",
    swapMode: "ExactIn",
    requestedSlippageBps: 50,
    providerSlippageBps: 50,
    requestId: "req-1",
    quoteId: "quote-1",
    router: "metis",
    swapType: "aggregator",
    feeMint: null,
    feeBps: null,
    priceImpactPct: "0.01",
    transactionBase64: unsignedTransactionBase64(),
    providerExpiresAt: new Date(NOW + 45_000).toISOString(),
    lastValidBlockHeight: "123",
    ...overrides,
  };
}

function quoteInput(overrides: Partial<QuoteProofInput> = {}): QuoteProofInput {
  return {
    ownerUserId: "did:privy:user_a",
    sessionId: "ses_a",
    walletAddress: WALLET_A,
    direction: "SOL_TO_USDC",
    amountAtomic: "1000000000",
    minOutAtomic: "145000000",
    idempotencyKey: "quote-key-0001",
    ...overrides,
  };
}

function serviceFixture(options: {
  reference?: CoinGeckoReferenceRaw | (() => Promise<CoinGeckoReferenceRaw>);
  order?: BrokerageJupiterOrder | (() => Promise<BrokerageJupiterOrder>);
  store?: BrokerageStore;
  now?: () => number;
} = {}) {
  const store = options.store ?? new MemoryBrokerageStore();
  const now = options.now ?? (() => NOW);
  const fetchReference = vi.fn(async () => {
    if (typeof options.reference === "function") return options.reference();
    return options.reference ?? freshReference(now());
  });
  const fetchOrder = vi.fn(async (_input: Parameters<typeof import("../lib/server/brokerage/jupiter").fetchJupiterV2Order>[0]) => {
    if (typeof options.order === "function") return options.order();
    return options.order ?? orderFixture();
  });
  return { store, now, fetchReference, fetchOrder };
}

function accessPayload(subject = "did:privy:user_a", now = NOW): JWTPayload {
  return {
    sub: subject,
    sid: "ses_test_1",
    aud: APP_ID,
    iss: "privy.io",
    iat: Math.floor(now / 1000),
    exp: Math.floor(now / 1000) + 600,
  };
}

function idPayload(subject: string, wallet: string, now = NOW, linkedAccounts?: unknown): JWTPayload {
  return {
    sub: subject,
    aud: APP_ID,
    iss: "privy.io",
    iat: Math.floor(now / 1000),
    exp: Math.floor(now / 1000) + 600,
    linked_accounts:
      linkedAccounts ??
      JSON.stringify([
        {
          type: "wallet",
          chain_type: "solana",
          wallet_client_type: "privy",
          wallet_index: 0,
          address: wallet,
        },
      ]),
  };
}

const ACCESS_A = "eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJhIn0.sig-a";
const ID_A = "eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJhIn0.sig-id-a";
const ACCESS_B = "eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJiIn0.sig-b";
const ID_B = "eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJiIn0.sig-id-b";

function verifyTokenFor(map: Record<string, JWTPayload>): VerifyPrivyToken {
  return async ({ token, requiredClaims }) => {
    const payload = map[token];
    if (!payload) return null;
    if (requiredClaims.some((claim) => !(claim in payload))) return null;
    return payload;
  };
}

function tokenMap(
  options: { subject?: string; wallet?: string; now?: number; linkedAccounts?: unknown } = {},
): Record<string, JWTPayload> {
  const subject = options.subject ?? "did:privy:user_a";
  const wallet = options.wallet ?? WALLET_A;
  const now = options.now ?? NOW;
  return {
    [ACCESS_A]: accessPayload(subject, now),
    [ID_A]: idPayload(subject, wallet, now, options.linkedAccounts),
  };
}

function authHeaders(token = ACCESS_A, idToken = ID_A): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    "privy-id-token": idToken,
  };
}

function jsonRequest(
  body: unknown,
  options: {
    origin?: string | null;
    fetchSite?: string | null;
    headers?: Record<string, string>;
    rawBody?: string;
  } = {},
): Request {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    ...authHeaders(),
    ...options.headers,
  };
  const origin = options.origin === undefined ? ORIGIN : options.origin;
  if (origin !== null) headers.origin = origin;
  if (options.fetchSite !== null) headers["sec-fetch-site"] = options.fetchSite ?? "same-origin";
  return new Request(`${ORIGIN}/api/trades`, {
    method: "POST",
    headers,
    body: options.rawBody ?? JSON.stringify(body),
  });
}

function validBody(overrides: Record<string, unknown> = {}) {
  return {
    direction: "SOL_TO_USDC",
    amountAtomic: "1000000000",
    minOutAtomic: "145000000",
    ...overrides,
  };
}

describe("brokerage configuration fails closed", () => {
  it("is disabled by default and only enables on strict 'true'", () => {
    vi.stubEnv("PATOK_BROKERAGE_ENABLED", "");
    expect(brokerageEnabled()).toBe(false);
    for (const value of ["1", "yes", "TRUE", "True", "true!"]) {
      vi.stubEnv("PATOK_BROKERAGE_ENABLED", value);
      expect(brokerageEnabled()).toBe(false);
    }
    // Surrounding whitespace is trimmed; only the exact value "true" enables.
    vi.stubEnv("PATOK_BROKERAGE_ENABLED", " true ");
    expect(brokerageEnabled()).toBe(true);
    vi.stubEnv("PATOK_BROKERAGE_ENABLED", "true");
    expect(brokerageEnabled()).toBe(true);
  });

  it("accepts only canonical https origins (or explicit localhost http)", () => {
    vi.stubEnv("PATOK_ORIGIN", "https://patok.example.test");
    expect(getBrokerageOrigin()).toBe("https://patok.example.test");
    vi.stubEnv("PATOK_ORIGIN", "http://localhost:3000");
    expect(getBrokerageOrigin()).toBe("http://localhost:3000");
    for (const bad of [
      "http://patok.example.test",
      "https://user:pass@patok.example.test",
      "https://patok.example.test/path",
      "https://patok.example.test?x=1",
      "javascript:alert(1)",
    ]) {
      vi.stubEnv("PATOK_ORIGIN", bad);
      expect(getBrokerageOrigin()).toBeNull();
    }
  });

  it("requires a separate brokerage database URL and never falls back to the live DB", () => {
    vi.stubEnv("PATOK_ORIGIN", ORIGIN);
    vi.stubEnv("NEXT_PUBLIC_PRIVY_APP_ID", APP_ID);
    vi.stubEnv("DATABASE_URL", "postgresql://live:secret@db/live");
    vi.stubEnv("PATOK_OAUTH_DATABASE_URL", "postgresql://oauth:secret@db/oauth");
    vi.stubEnv("PATOK_BROKERAGE_DATABASE_URL", "");
    expect(getBrokerageConfig()).toBeNull();

    // Same URL as the live database is rejected.
    vi.stubEnv("PATOK_BROKERAGE_DATABASE_URL", "postgresql://live:secret@db/live");
    expect(getBrokerageConfig()).toBeNull();

    vi.stubEnv("PATOK_BROKERAGE_DATABASE_URL", "mysql://brokerage/db");
    expect(getBrokerageConfig()).toBeNull();

    vi.stubEnv("PATOK_BROKERAGE_DATABASE_URL", "postgresql://brokerage:test@db/patok_brokerage");
    expect(getBrokerageConfig()).toMatchObject({
      origin: ORIGIN,
      privyAppId: APP_ID,
      databaseUrl: "postgresql://brokerage:test@db/patok_brokerage",
    });
  });
});

describe("brokerage HTTP request guards", () => {
  it("requires the exact same Origin and rejects cross-site Sec-Fetch-Site", async () => {
    for (const request of [
      jsonRequest({}, { origin: null }),
      jsonRequest({}, { origin: "https://evil.example" }),
      jsonRequest({}, { origin: "https://patok.example.test.evil.example" }),
      jsonRequest({}, { fetchSite: "cross-site" }),
      jsonRequest({}, { fetchSite: "same-site" }),
    ]) {
      const error = await captureError(() => assertSameOrigin(request, ORIGIN));
      expectBrokerageError(error, "ORIGIN_NOT_ALLOWED", 403);
    }
    expect(() => assertSameOrigin(jsonRequest({}), ORIGIN)).not.toThrow();
  });

  it("allows browser same-origin GETs but rejects cross-site or foreign-origin reads", () => {
    const sameOriginGet = new Request(`${ORIGIN}/api/trades/id`, {
      headers: { "sec-fetch-site": "same-origin" },
    });
    expect(() => assertReadSameOrigin(sameOriginGet, ORIGIN)).not.toThrow();
    const bareGet = new Request(`${ORIGIN}/api/trades/id`);
    expect(() => assertReadSameOrigin(bareGet, ORIGIN)).not.toThrow();
    const forbiddenHeaders: Array<Record<string, string>> = [
      { "sec-fetch-site": "cross-site" },
      { origin: "https://evil.example" },
    ];
    for (const headers of forbiddenHeaders) {
      const request = new Request(`${ORIGIN}/api/trades/id`, { headers });
      expect(() => assertReadSameOrigin(request, ORIGIN)).toThrowError(BrokerageError);
    }
  });

  it("rejects oversized, non-JSON, malformed and non-object bodies", async () => {
    const tooLargeHeader = new Request(`${ORIGIN}/api/trades`, {
      method: "POST",
      headers: { "content-type": "application/json", "content-length": "5000" },
      body: "{}",
    });
    expectBrokerageError(
      await captureError(readBoundedJson(tooLargeHeader)),
      "REQUEST_TOO_LARGE",
      413,
    );

    const streamedLarge = new Request(`${ORIGIN}/api/trades`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ pad: "x".repeat(3000) }),
    });
    expectBrokerageError(
      await captureError(readBoundedJson(streamedLarge)),
      "REQUEST_TOO_LARGE",
      413,
    );

    for (const contentType of ["text/plain", "application/x-www-form-urlencoded", ""]) {
      const request = new Request(`${ORIGIN}/api/trades`, {
        method: "POST",
        headers: contentType ? { "content-type": contentType } : {},
        body: "{}",
      });
      expectBrokerageError(await captureError(readBoundedJson(request)), "INVALID_REQUEST", 400);
    }

    for (const raw of ["", "not json", "[1,2,3]", "null", "\"str\""]) {
      const request = new Request(`${ORIGIN}/api/trades`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: raw,
      });
      expectBrokerageError(await captureError(readBoundedJson(request)), "INVALID_REQUEST", 400);
    }

    const valid = new Request(`${ORIGIN}/api/trades`, {
      method: "POST",
      headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify({ a: 1 }),
    });
    await expect(readBoundedJson(valid)).resolves.toEqual({ a: 1 });
  });

  it("requires a bounded safe Idempotency-Key header", async () => {
    for (const value of [null, "", "short", "has space", "x".repeat(129), "bad/slash"]) {
      const headers: Record<string, string> = {};
      if (value !== null) headers["idempotency-key"] = value;
      const request = new Request(`${ORIGIN}/api/trades`, { method: "POST", headers });
      expectBrokerageError(await captureError(() => requireIdempotencyKey(request)), "IDEMPOTENCY_REQUIRED", 400);
    }
    const ok = new Request(`${ORIGIN}/api/trades`, {
      method: "POST",
      headers: { "idempotency-key": "  quote-key-0001  " },
    });
    expect(requireIdempotencyKey(ok)).toBe("quote-key-0001");
  });

  it("maps errors to a stable JSON envelope with a trace id", async () => {
    const response = brokerageErrorResponse(new BrokerageError("ORIGIN_NOT_ALLOWED", 403));
    expect(response.status).toBe(403);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.json();
    expect(body).toMatchObject({
      error: { code: "ORIGIN_NOT_ALLOWED", retryable: false },
    });
    expect(body.traceId).toMatch(/^br_/);

    const internal = brokerageErrorResponse(new Error("boom"));
    expect(internal.status).toBe(500);
    expect((await internal.json()).error.code).toBe("INTERNAL_ERROR");
  });
});

describe("brokerage Privy identity binding", () => {
  it("verifies access + ID tokens for the same subject and extracts the embedded Solana wallet", async () => {
    const identity = await verifyBrokerageIdentity(
      new Request(`${ORIGIN}/api/trades`, { headers: authHeaders() }),
      { appId: APP_ID, now: NOW, verifyToken: verifyTokenFor(tokenMap()) },
    );
    expect(identity).toEqual({
      userId: "did:privy:user_a",
      sessionId: "ses_test_1",
      walletAddress: WALLET_A,
      expiresAt: (Math.floor(NOW / 1000) + 600) * 1000,
    });
  });

  it("selects the embedded wallet at index 0 among multiple wallets", async () => {
    const linked = [
      { type: "wallet", chain_type: "solana", wallet_client_type: "privy", wallet_index: 1, address: WALLET_B },
      { type: "wallet", chain_type: "solana", wallet_client_type: "privy", wallet_index: "0", address: WALLET_A },
      { type: "wallet", chain_type: "ethereum", wallet_client_type: "privy", wallet_index: 0, address: "0xabc" },
    ];
    const identity = await verifyBrokerageIdentity(
      new Request(`${ORIGIN}/api/trades`, { headers: authHeaders() }),
      { appId: APP_ID, now: NOW, verifyToken: verifyTokenFor(tokenMap({ linkedAccounts: JSON.stringify(linked) })) },
    );
    expect(identity.walletAddress).toBe(WALLET_A);
  });

  it("rejects missing tokens, wrong subject, wrong claims, expiry and missing/ambiguous wallets", async () => {
    const requireAuth = async (request: Request, verifyToken: VerifyPrivyToken) => {
      const error = await captureError(
        verifyBrokerageIdentity(request, { appId: APP_ID, now: NOW, verifyToken }),
      );
      expectBrokerageError(error, "UNAUTHENTICATED", 401);
    };

    // Missing access or ID token.
    await requireAuth(new Request(`${ORIGIN}/api/trades`, { headers: { "privy-id-token": ID_A } }), verifyTokenFor(tokenMap()));
    await requireAuth(new Request(`${ORIGIN}/api/trades`, { headers: { Authorization: `Bearer ${ACCESS_A}` } }), verifyTokenFor(tokenMap()));

    // Access token subject differs from ID token subject.
    const mismatch = { ...tokenMap(), [ID_A]: idPayload("did:privy:user_b", WALLET_A) };
    await requireAuth(new Request(`${ORIGIN}/api/trades`, { headers: authHeaders() }), verifyTokenFor(mismatch));

    // Wrong issuer.
    const wrongIssuer = tokenMap();
    wrongIssuer[ACCESS_A] = { ...wrongIssuer[ACCESS_A], iss: "https://evil.example" };
    await requireAuth(new Request(`${ORIGIN}/api/trades`, { headers: authHeaders() }), verifyTokenFor(wrongIssuer));

    // Wrong audience.
    const wrongAudience = tokenMap();
    wrongAudience[ACCESS_A] = { ...wrongAudience[ACCESS_A], aud: "other-app" };
    await requireAuth(new Request(`${ORIGIN}/api/trades`, { headers: authHeaders() }), verifyTokenFor(wrongAudience));

    // Missing sid claim.
    const noSession = tokenMap();
    noSession[ACCESS_A] = { ...noSession[ACCESS_A], sid: "" };
    await requireAuth(new Request(`${ORIGIN}/api/trades`, { headers: authHeaders() }), verifyTokenFor(noSession));

    // Expired access token.
    const expiredAccess = tokenMap();
    expiredAccess[ACCESS_A] = { ...expiredAccess[ACCESS_A], exp: NOW_SEC - 1 };
    await requireAuth(new Request(`${ORIGIN}/api/trades`, { headers: authHeaders() }), verifyTokenFor(expiredAccess));

    // Invalid subject format.
    const badSubject = tokenMap();
    badSubject[ACCESS_A] = { ...badSubject[ACCESS_A], sub: "user_a" };
    badSubject[ID_A] = { ...badSubject[ID_A], sub: "user_a" };
    await requireAuth(new Request(`${ORIGIN}/api/trades`, { headers: authHeaders() }), verifyTokenFor(badSubject));

    // No embedded Solana wallet.
    await requireAuth(
      new Request(`${ORIGIN}/api/trades`, { headers: authHeaders() }),
      verifyTokenFor(tokenMap({ linkedAccounts: JSON.stringify([]) })),
    );

    // Two wallets without index 0 is ambiguous.
    const ambiguous = [
      { type: "wallet", chain_type: "solana", wallet_client_type: "privy", wallet_index: 1, address: WALLET_A },
      { type: "wallet", chain_type: "solana", wallet_client_type: "privy", wallet_index: 2, address: WALLET_B },
    ];
    await requireAuth(
      new Request(`${ORIGIN}/api/trades`, { headers: authHeaders() }),
      verifyTokenFor(tokenMap({ linkedAccounts: JSON.stringify(ambiguous) })),
    );
  });
});

describe("CoinGecko freshness guard", () => {
  it("parses only valid dual-asset payloads with positive finite prices and timestamps", () => {
    const parsed = parseCoinGeckoReference({
      solana: { usd: 150, last_updated_at: NOW_SEC },
      "usd-coin": { usd: 1, last_updated_at: NOW_SEC },
    });
    expect(parsed).toEqual({ solUsd: 150, usdcUsd: 1, solUpdatedAtSec: NOW_SEC, usdcUpdatedAtSec: NOW_SEC });
    for (const bad of [
      null,
      {},
      { solana: { usd: 150, last_updated_at: NOW_SEC } },
      { solana: { usd: 0, last_updated_at: NOW_SEC }, "usd-coin": { usd: 1, last_updated_at: NOW_SEC } },
      { solana: { usd: 150, last_updated_at: 1.5 }, "usd-coin": { usd: 1, last_updated_at: NOW_SEC } },
      { solana: { usd: "150", last_updated_at: NOW_SEC }, "usd-coin": { usd: 1, last_updated_at: NOW_SEC } },
    ]) {
      expect(() => parseCoinGeckoReference(bad)).toThrowError(BrokerageError);
    }
  });

  it("computes max(user minimum, market floor) from both SOL and USDC prices", () => {
    const pair = BROKERAGE_PAIRS.SOL_TO_USDC;
    const fresh = evaluateReferenceGuard({
      raw: freshReference(),
      pair,
      inAtomic: 1_000_000_000n,
      userMinOutAtomic: 145_000_000n,
      maxReferenceGapBps: 200,
      now: NOW,
    });
    expect(fresh.fresh).toBe(true);
    expect(fresh.reasons).toEqual([]);
    expect(fresh.referenceOutAtomic).toBe("150000000");
    expect(fresh.marketFloorAtomic).toBe("147000000");
    // User minimum 145.0 is below the market floor, so the market floor governs.
    expect(fresh.effectiveFloorAtomic).toBe("147000000");

    const stricterUser = evaluateReferenceGuard({
      raw: freshReference(),
      pair,
      inAtomic: 1_000_000_000n,
      userMinOutAtomic: 148_000_000n,
      maxReferenceGapBps: 200,
      now: NOW,
    });
    expect(stricterUser.marketFloorAtomic).toBe("147000000");
    expect(stricterUser.effectiveFloorAtomic).toBe("148000000");
  });

  it("marks stale, future and skewed timestamps as not fresh with explicit reasons", () => {
    const pair = BROKERAGE_PAIRS.SOL_TO_USDC;
    const evalGuard = (raw: CoinGeckoReferenceRaw) =>
      evaluateReferenceGuard({
        raw,
        pair,
        inAtomic: 1_000_000_000n,
        userMinOutAtomic: 145_000_000n,
        maxReferenceGapBps: 200,
        now: NOW,
      });

    expect(evalGuard({ ...freshReference(), solUpdatedAtSec: NOW_SEC - 121 }).reasons).toContain("REFERENCE_STALE");
    expect(evalGuard({ ...freshReference(), solUpdatedAtSec: NOW_SEC + 10 }).reasons).toContain("REFERENCE_TIMESTAMP_FUTURE");
    expect(evalGuard({ ...freshReference(), usdcUpdatedAtSec: NOW_SEC - 80 }).reasons).toContain("REFERENCE_SKEW_TOO_LARGE");
    expect(evalGuard({ ...freshReference(), usdcUpdatedAtSec: NOW_SEC - 80 }).fresh).toBe(false);
  });
});

describe("Jupiter v2 order validation", () => {
  const expected = { pair: BROKERAGE_PAIRS.SOL_TO_USDC, amountAtomic: "1000000000", now: NOW };
  const rawOrder = {
    inputMint: SOL_MINT,
    outputMint: USDC_MINT,
    inAmount: "1000000000",
    outAmount: "149000000",
    otherAmountThreshold: "148255000",
    swapMode: "ExactIn",
    slippageBps: 50,
    requestId: "req-1",
    quoteId: "quote-1",
    router: "metis",
    swapType: "aggregator",
    feeMint: USDC_MINT,
    feeBps: 10,
    priceImpactPct: "0.01",
    transaction: unsignedTransactionBase64(),
    expireAt: NOW + 45_000,
    lastValidBlockHeight: "123",
  };

  it("accepts a canonical exact-in order for the verified SOL/USDC pair", () => {
    const order = validateJupiterV2Order(rawOrder, expected);
    expect(order).toMatchObject({
      inputMint: SOL_MINT,
      outputMint: USDC_MINT,
      inAmountAtomic: "1000000000",
      outAmountAtomic: "149000000",
      otherAmountThresholdAtomic: "148255000",
      swapMode: "ExactIn",
      requestedSlippageBps: 50,
      providerSlippageBps: 50,
      requestId: "req-1",
      feeMint: USDC_MINT,
      feeBps: 10,
      lastValidBlockHeight: "123",
    });
    expect(order.providerExpiresAt).toBe(new Date(NOW + 45_000).toISOString());
  });

  it("rejects wrong mint pair, exact-out, slippage mismatch, bad thresholds and bad transaction bytes", async () => {
    for (const bad of [
      { ...rawOrder, inputMint: ASSETS.JUP.mint },
      { ...rawOrder, outputMint: ASSETS.JUP.mint },
      { ...rawOrder, inAmount: "1000000001" },
      { ...rawOrder, swapMode: "ExactOut" },
      { ...rawOrder, slippageBps: 100 },
      { ...rawOrder, otherAmountThreshold: "149000001" },
      { ...rawOrder, outAmount: "0" },
      { ...rawOrder, outAmount: "01" },
      { ...rawOrder, feeMint: ASSETS.JUP.mint },
      { ...rawOrder, feeMint: USDC_MINT, feeBps: undefined },
      { ...rawOrder, transaction: "not base64!" },
      { ...rawOrder, transaction: Buffer.from([1, 2, 3, 4]).toString("base64url") },
      { ...rawOrder, requestId: "" },
    ]) {
      const error = await captureError(() => validateJupiterV2Order(bad, expected));
      expectBrokerageError(error, "JUPITER_ORDER_INVALID", 502);
    }
  });

  it("calls the configured Jupiter v2 order endpoint with exact-in params for the verified pair", async () => {
    vi.stubEnv("JUPITER_API_BASE", "https://jupiter.example.test/swap/v2/");
    vi.stubEnv("JUPITER_API_KEY", "test-key");
    const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      new Response(JSON.stringify(rawOrder), { status: 200, headers: { "content-type": "application/json" } }),
    );
    const order = await fetchJupiterV2Order({
      pair: BROKERAGE_PAIRS.SOL_TO_USDC,
      amountAtomic: "1000000000",
      taker: WALLET_A,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      now: NOW,
    });
    expect(order.requestId).toBe("req-1");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const url = new URL(String(fetchImpl.mock.calls[0][0]));
    expect(url.origin + url.pathname).toBe("https://jupiter.example.test/swap/v2/order");
    expect(url.searchParams.get("inputMint")).toBe(SOL_MINT);
    expect(url.searchParams.get("outputMint")).toBe(USDC_MINT);
    expect(url.searchParams.get("amount")).toBe("1000000000");
    expect(url.searchParams.get("slippageBps")).toBe("50");
    expect(url.searchParams.get("swapMode")).toBe("ExactIn");
    expect(url.searchParams.get("taker")).toBe(WALLET_A);
    const init = fetchImpl.mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>)["x-api-key"]).toBe("test-key");
  });

  it("rejects non-canonical pairs before any provider call and maps rate limit/timeout errors", async () => {
    const fetchImpl = vi.fn();
    const swappedButMislabelled = {
      ...BROKERAGE_PAIRS.SOL_TO_USDC,
      input: BROKERAGE_PAIRS.USDC_TO_SOL.input,
      output: BROKERAGE_PAIRS.USDC_TO_SOL.output,
    };
    const pairError = await captureError(
      fetchJupiterV2Order({
        pair: swappedButMislabelled,
        amountAtomic: "1000000",
        taker: WALLET_A,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    );
    expectBrokerageError(pairError, "ASSET_NOT_ALLOWED", 422);
    const wrongMints = await captureError(
      fetchJupiterV2Order({
        pair: { ...BROKERAGE_PAIRS.SOL_TO_USDC, output: { ...BROKERAGE_PAIRS.SOL_TO_USDC.output, mint: ASSETS.JUP.mint } },
        amountAtomic: "1000000000",
        taker: WALLET_A,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    );
    expectBrokerageError(wrongMints, "ASSET_NOT_ALLOWED", 422);
    expect(fetchImpl).not.toHaveBeenCalled();

    const rateLimited = await captureError(
      fetchJupiterV2Order({
        pair: BROKERAGE_PAIRS.SOL_TO_USDC,
        amountAtomic: "1000000000",
        taker: WALLET_A,
        fetchImpl: (async () => new Response("slow down", { status: 429 })) as unknown as typeof fetch,
      }),
    );
    expectBrokerageError(rateLimited, "RATE_LIMITED", 429);

    const timedOut = await captureError(
      fetchJupiterV2Order({
        pair: BROKERAGE_PAIRS.SOL_TO_USDC,
        amountAtomic: "1000000000",
        taker: WALLET_A,
        fetchImpl: (async () => {
          const error = new Error("timed out");
          error.name = "TimeoutError";
          throw error;
        }) as unknown as typeof fetch,
      }),
    );
    expectBrokerageError(timedOut, "PROVIDER_TIMEOUT", 504);
  });

  it("clamps proof expiry to the short Patok window and provider expiry", () => {
    expect(quoteExpiresAt(NOW, null, QUOTE_PROOF_TTL_MS)).toBe(NOW + QUOTE_PROOF_TTL_MS);
    expect(quoteExpiresAt(NOW, new Date(NOW + 10_000).toISOString(), QUOTE_PROOF_TTL_MS)).toBe(NOW + 10_000);
    expect(quoteExpiresAt(NOW, new Date(NOW + 600_000).toISOString(), QUOTE_PROOF_TTL_MS)).toBe(NOW + QUOTE_PROOF_TTL_MS);
  });
});

describe("stage 1 quote proof service", () => {
  it("builds a ready proof from fresh CoinGecko + valid Jupiter order and keeps signing locked", async () => {
    const fixture = serviceFixture();
    const result = await createBrokerageQuoteProof(quoteInput(), {
      store: fixture.store,
      now: fixture.now,
      fetchReference: fixture.fetchReference,
      fetchOrder: fixture.fetchOrder,
    });
    expect(result.replayed).toBe(false);
    const { proof } = result;
    expect(proof.status).toBe("ready");
    expect(proof.reasons).toEqual([]);
    expect(proof.policyVersion).toBe(BROKERAGE_PROOF_POLICY_VERSION);
    expect(proof.checksum).toMatch(/^[0-9a-f]{64}$/);
    expect(proof.reference.fresh).toBe(true);
    expect(proof.reference.effectiveFloorAtomic).toBe("147000000");
    expect(proof.decodedMinimumOutputRaw).toBeNull();
    expect(proof.decodedMinimumVerified).toBe(false);
    expect(proof.messageFingerprint).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(proof.quote?.transactionBase64).toBe(unsignedTransactionBase64());
    expect(proof.quote?.envelope?.feePayer).toBe(WALLET_A);
    expect(proof.expiresAt).toBe(NOW + 45_000);
    expect(fixture.fetchOrder).toHaveBeenCalledTimes(1);
    expect(fixture.fetchOrder).toHaveBeenCalledWith({
      pair: BROKERAGE_PAIRS.SOL_TO_USDC,
      amountAtomic: "1000000000",
      taker: WALLET_A,
      slippageBps: 50,
      now: NOW,
    });

    const dto = toPublicQuoteProof(proof, NOW);
    expect(dto.signing.allowed).toBe(false);
    expect(dto.signing.code).toBe("SIGNING_LOCKED");
    expect(dto.decodedMinimumOutputRaw).toBeNull();
    expect(dto.decodedMinimumVerified).toBe(false);
    expect(dto.quote).not.toBeNull();
    expect("transactionBase64" in (dto.quote as object)).toBe(false);
    expect(JSON.stringify(dto)).not.toContain(proof.quote?.transactionBase64 ?? "___never___");
    expect(dto.expired).toBe(false);
  });

  it("blocks on stale CoinGecko reference and never calls Jupiter for an order", async () => {
    const stale = freshReference();
    stale.solUpdatedAtSec = NOW_SEC - 500;
    const fixture = serviceFixture({ reference: stale });
    const result = await createBrokerageQuoteProof(quoteInput(), {
      store: fixture.store,
      now: fixture.now,
      fetchReference: fixture.fetchReference,
      fetchOrder: fixture.fetchOrder,
    });
    expect(result.proof.status).toBe("blocked");
    expect(result.proof.reasons).toContain("REFERENCE_STALE");
    expect(result.proof.quote).toBeNull();
    expect(result.proof.providerRequestId).toBeNull();
    expect(result.proof.expiresAt).toBeGreaterThan(NOW);
    expect(fixture.fetchOrder).not.toHaveBeenCalled();
    const dto = toPublicQuoteProof(result.proof, NOW);
    expect(dto.signing.allowed).toBe(false);
    expect(dto.quote).toBeNull();
  });

  it("blocks below the effective floor, on missing transaction, on unverifiable envelope and on expired order", async () => {
    const cases: Array<{ name: string; order: BrokerageJupiterOrder; reason: string }> = [
      {
        name: "below floor",
        order: orderFixture({ otherAmountThresholdAtomic: "146999999" }),
        reason: "BELOW_EFFECTIVE_FLOOR",
      },
      {
        name: "missing transaction",
        order: orderFixture({ transactionBase64: null }),
        reason: "TRANSACTION_MISSING",
      },
      {
        name: "wrong fee payer envelope",
        order: orderFixture({ transactionBase64: unsignedTransactionBase64(WALLET_B) }),
        reason: "TRANSACTION_ENVELOPE_UNVERIFIED",
      },
      {
        name: "expired provider order",
        order: orderFixture({ providerExpiresAt: new Date(NOW - 1_000).toISOString() }),
        reason: "PROVIDER_ORDER_EXPIRED",
      },
    ];
    for (const testCase of cases) {
      const fixture = serviceFixture({ order: testCase.order });
      const result = await createBrokerageQuoteProof(
        quoteInput({ idempotencyKey: `key-${testCase.name.replace(/\s+/g, "-")}` }),
        {
          store: fixture.store,
          now: fixture.now,
          fetchReference: fixture.fetchReference,
          fetchOrder: fixture.fetchOrder,
        },
      );
      expect(result.proof.status, testCase.name).toBe("blocked");
      expect(result.proof.reasons, testCase.name).toContain(testCase.reason);
      expect(toPublicQuoteProof(result.proof, NOW).signing.allowed, testCase.name).toBe(false);
    }
  });

  it("replays the same proof for a repeated idempotency key and rejects a conflicting body", async () => {
    const fixture = serviceFixture();
    const runtime = {
      store: fixture.store,
      now: fixture.now,
      fetchReference: fixture.fetchReference,
      fetchOrder: fixture.fetchOrder,
    };
    const first = await createBrokerageQuoteProof(quoteInput(), runtime);
    const second = await createBrokerageQuoteProof(quoteInput(), runtime);
    expect(second.replayed).toBe(true);
    expect(second.proof.id).toBe(first.proof.id);
    expect(second.proof.checksum).toBe(first.proof.checksum);
    expect(fixture.fetchReference).toHaveBeenCalledTimes(1);
    expect(fixture.fetchOrder).toHaveBeenCalledTimes(1);

    const conflict = await captureError(
      createBrokerageQuoteProof(quoteInput({ amountAtomic: "2000000000" }), runtime),
    );
    expectBrokerageError(conflict, "IDEMPOTENCY_CONFLICT", 409);
    expect(fixture.fetchOrder).toHaveBeenCalledTimes(1);

    // Another owner reusing the same key is isolated by owner scope.
    const otherOwner = await createBrokerageQuoteProof(
      quoteInput({ ownerUserId: "did:privy:user_b", walletAddress: WALLET_B, idempotencyKey: "quote-key-0001" }),
      runtime,
    );
    expect(otherOwner.replayed).toBe(false);
    expect(otherOwner.proof.id).not.toBe(first.proof.id);
    expect(fixture.fetchOrder).toHaveBeenCalledTimes(2);
  });

  it("reports an in-progress key and releases the reservation when a provider fails", async () => {
    const inProgressStore = new MemoryBrokerageStore();
    inProgressStore.reserveIdempotency = async () => ({ kind: "in_progress" });
    const inProgressError = await captureError(
      createBrokerageQuoteProof(quoteInput(), {
        store: inProgressStore,
        now: () => NOW,
        fetchReference: async () => freshReference(),
        fetchOrder: async () => orderFixture(),
      }),
    );
    expectBrokerageError(inProgressError, "IDEMPOTENCY_IN_PROGRESS", 409);
    expect((inProgressError as BrokerageError).retryable).toBe(true);

    const fixture = serviceFixture({ order: async () => {
      throw new BrokerageError("JUPITER_ORDER_FAILED", 502);
    } });
    const failed = await captureError(
      createBrokerageQuoteProof(quoteInput(), {
        store: fixture.store,
        now: fixture.now,
        fetchReference: fixture.fetchReference,
        fetchOrder: fixture.fetchOrder,
      }),
    );
    expectBrokerageError(failed, "JUPITER_ORDER_FAILED", 502);

    // The key was released, so the next attempt can succeed with the same key.
    fixture.fetchOrder.mockResolvedValueOnce(orderFixture());
    const retried = await createBrokerageQuoteProof(quoteInput(), {
      store: fixture.store,
      now: fixture.now,
      fetchReference: fixture.fetchReference,
      fetchOrder: fixture.fetchOrder,
    });
    expect(retried.replayed).toBe(false);
    expect(retried.proof.status).toBe("ready");
  });

  it("maps reference provider failures without creating a proof or leaking the key", async () => {
    const fixture = serviceFixture({ reference: async () => {
      throw new BrokerageError("RATE_LIMITED", 429);
    } });
    const error = await captureError(
      createBrokerageQuoteProof(quoteInput(), {
        store: fixture.store,
        now: fixture.now,
        fetchReference: fixture.fetchReference,
        fetchOrder: fixture.fetchOrder,
      }),
    );
    expectBrokerageError(error, "RATE_LIMITED", 429);

    const unreserved = await captureError(
      createBrokerageQuoteProof(quoteInput(), {
        store: fixture.store,
        now: fixture.now,
        fetchReference: fixture.fetchReference,
        fetchOrder: fixture.fetchOrder,
      }),
    );
    expectBrokerageError(unreserved, "RATE_LIMITED", 429);
  });

  it("flags a replayed proof as expired after its TTL while keeping signing locked", async () => {
    const fixture = serviceFixture();
    let clock = NOW;
    const runtime = {
      store: fixture.store,
      now: () => clock,
      fetchReference: fixture.fetchReference,
      fetchOrder: fixture.fetchOrder,
    };
    const first = await createBrokerageQuoteProof(quoteInput(), runtime);
    clock = NOW + QUOTE_PROOF_TTL_MS;
    const replay = await createBrokerageQuoteProof(quoteInput(), runtime);
    expect(replay.replayed).toBe(true);
    expect(replay.proof.id).toBe(first.proof.id);
    const dto = toPublicQuoteProof(replay.proof, clock);
    expect(dto.expired).toBe(true);
    expect(dto.signing.allowed).toBe(false);
    expect(fixture.fetchOrder).toHaveBeenCalledTimes(1);
  });

  it("rejects non-canonical amounts and disallowed directions before any provider call", async () => {
    const fixture = serviceFixture();
    const runtime = {
      store: fixture.store,
      now: fixture.now,
      fetchReference: fixture.fetchReference,
      fetchOrder: fixture.fetchOrder,
    };
    for (const amountAtomic of ["0", "01", "-1", "1e9", "18446744073709551616", "abc", ""]) {
      const error = await captureError(
        createBrokerageQuoteProof(quoteInput({ amountAtomic, idempotencyKey: `key-${Math.random()}` }), runtime),
      );
      expectBrokerageError(error, "INVALID_AMOUNT", 400);
    }
    const directionError = await captureError(
      createBrokerageQuoteProof(
        quoteInput({ direction: "SOL_TO_JUP" as unknown as QuoteProofInput["direction"] }),
        runtime,
      ),
    );
    expectBrokerageError(directionError, "ASSET_NOT_ALLOWED", 422);
    expect(fixture.fetchReference).not.toHaveBeenCalled();
    expect(fixture.fetchOrder).not.toHaveBeenCalled();
  });
});

describe("trade API route handlers", () => {
  function routeDeps(overrides: Partial<TradeRouteDependencies> = {}): TradeRouteDependencies {
    const fixture = serviceFixture();
    return {
      enabled: () => true,
      config: () => CONFIG,
      verifyToken: verifyTokenFor(tokenMap()),
      store: fixture.store,
      now: () => NOW,
      fetchReference: fixture.fetchReference,
      fetchOrder: fixture.fetchOrder,
      ...overrides,
    };
  }

  it("route module is disabled by default with no provider or DB calls", async () => {
    vi.stubEnv("PATOK_BROKERAGE_ENABLED", "");
    const response = await tradesPost(jsonRequest(validBody(), {
      headers: { "idempotency-key": "quote-key-0001" },
    }));
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.json();
    expect(body.error.code).toBe("BROKERAGE_DISABLED");

    vi.stubEnv("PATOK_BROKERAGE_ENABLED", "true");
    vi.stubEnv("NEXT_PUBLIC_PRIVY_APP_ID", "");
    vi.stubEnv("PATOK_BROKERAGE_DATABASE_URL", "");
    const unconfigured = await tradesPost(jsonRequest(validBody(), {
      headers: { "idempotency-key": "quote-key-0001" },
    }));
    expect(unconfigured.status).toBe(503);
    expect((await unconfigured.json()).error.code).toBe("BROKERAGE_NOT_CONFIGURED");
  });

  it("creates a quote proof through the route handler and omits transaction bytes", async () => {
    const response = await handleCreateTradeQuoteProof(
      jsonRequest(validBody(), { headers: { "idempotency-key": "quote-key-0001" } }),
      routeDeps(),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-patok-mode")).toBe("brokerage-quote-proof");
    const raw = await response.text();
    expect(raw).not.toContain(unsignedTransactionBase64());
    const body = JSON.parse(raw);
    expect(body).toMatchObject({
      mode: "quote-proof",
      replayed: false,
      proof: {
        walletAddress: WALLET_A,
        status: "ready",
        inputSymbol: "SOL",
        outputSymbol: "USDC",
        decodedMinimumOutputRaw: null,
        decodedMinimumVerified: false,
        signing: { allowed: false, code: "SIGNING_LOCKED" },
        receipt: null,
      },
    });
    expect(body.proof.quote.transactionBase64).toBeUndefined();
    expect(body.proof.inputMint).toBe(SOL_MINT);
    expect(body.proof.outputMint).toBe(USDC_MINT);
  });

  it("enforces deployment guards, origin, auth, idempotency and bounded body before providers", async () => {
    const disabled = await captureError(
      handleCreateTradeQuoteProof(
        jsonRequest(validBody(), { headers: { "idempotency-key": "quote-key-0001" } }),
        routeDeps({ enabled: () => false }),
      ),
    );
    expectBrokerageError(disabled, "BROKERAGE_DISABLED", 503);

    const unconfigured = await captureError(
      handleCreateTradeQuoteProof(
        jsonRequest(validBody(), { headers: { "idempotency-key": "quote-key-0001" } }),
        routeDeps({ config: () => null }),
      ),
    );
    expectBrokerageError(unconfigured, "BROKERAGE_NOT_CONFIGURED", 503);

    const wrongOrigin = await captureError(
      handleCreateTradeQuoteProof(
        jsonRequest(validBody(), { origin: "https://evil.example", headers: { "idempotency-key": "quote-key-0001" } }),
        routeDeps(),
      ),
    );
    expectBrokerageError(wrongOrigin, "ORIGIN_NOT_ALLOWED", 403);

    const crossSite = await captureError(
      handleCreateTradeQuoteProof(
        jsonRequest(validBody(), { fetchSite: "cross-site", headers: { "idempotency-key": "quote-key-0001" } }),
        routeDeps(),
      ),
    );
    expectBrokerageError(crossSite, "ORIGIN_NOT_ALLOWED", 403);

    const noAuth = await captureError(
      handleCreateTradeQuoteProof(
        new Request(`${ORIGIN}/api/trades`, {
          method: "POST",
          headers: {
            origin: ORIGIN,
            "content-type": "application/json",
            "idempotency-key": "quote-key-0001",
          },
          body: JSON.stringify(validBody()),
        }),
        routeDeps(),
      ),
    );
    expectBrokerageError(noAuth, "UNAUTHENTICATED", 401);

    const noKey = await captureError(
      handleCreateTradeQuoteProof(jsonRequest(validBody()), routeDeps()),
    );
    expectBrokerageError(noKey, "IDEMPOTENCY_REQUIRED", 400);

    const oversized = await captureError(
      handleCreateTradeQuoteProof(
        jsonRequest(validBody(), {
          headers: { "idempotency-key": "quote-key-0001", "content-length": "9999" },
        }),
        routeDeps(),
      ),
    );
    expectBrokerageError(oversized, "REQUEST_TOO_LARGE", 413);

    const walletInBody = await captureError(
      handleCreateTradeQuoteProof(
        jsonRequest(validBody({ walletAddress: WALLET_B }), { headers: { "idempotency-key": "quote-key-0001" } }),
        routeDeps(),
      ),
    );
    expectBrokerageError(walletInBody, "INVALID_REQUEST", 400);

    const wrongAsset = await captureError(
      handleCreateTradeQuoteProof(
        jsonRequest(validBody({ direction: "SOL_TO_JUP" }), { headers: { "idempotency-key": "quote-key-0001" } }),
        routeDeps(),
      ),
    );
    expectBrokerageError(wrongAsset, "ASSET_NOT_ALLOWED", 422);

    const tooWideGap = await captureError(
      handleCreateTradeQuoteProof(
        jsonRequest(validBody({ maxReferenceGapBps: 1001 }), { headers: { "idempotency-key": "quote-key-0001" } }),
        routeDeps(),
      ),
    );
    expectBrokerageError(tooWideGap, "INVALID_REQUEST", 400);

    const nonCanonical = await captureError(
      handleCreateTradeQuoteProof(
        jsonRequest(validBody({ amountAtomic: "01" }), { headers: { "idempotency-key": "quote-key-0001" } }),
        routeDeps(),
      ),
    );
    expectBrokerageError(nonCanonical, "INVALID_AMOUNT", 400);
  });

  it("replays idempotently and serves the stored proof only to its verified owner", async () => {
    const fixture = serviceFixture();
    const deps = routeDeps({
      store: fixture.store,
      fetchReference: fixture.fetchReference,
      fetchOrder: fixture.fetchOrder,
    });
    const firstResponse = await handleCreateTradeQuoteProof(
      jsonRequest(validBody(), { headers: { "idempotency-key": "quote-key-0001" } }),
      deps,
    );
    const first = await firstResponse.json();
    const second = await handleCreateTradeQuoteProof(
      jsonRequest(validBody(), { headers: { "idempotency-key": "quote-key-0001" } }),
      deps,
    );
    const secondBody = await second.json();
    expect(secondBody.replayed).toBe(true);
    expect(secondBody.proof.id).toBe(first.proof.id);
    expect(fixture.fetchOrder).toHaveBeenCalledTimes(1);

    const getRequest = (headers: Record<string, string> = {}) =>
      new Request(`${ORIGIN}/api/trades/${first.proof.id}`, {
        headers: { ...authHeaders(), "sec-fetch-site": "same-origin", ...headers },
      });

    const own = await handleGetTradeQuoteProof(getRequest(), first.proof.id, deps);
    expect(own.status).toBe(200);
    const ownBody = await own.json();
    expect(ownBody.proof.id).toBe(first.proof.id);
    expect(ownBody.proof.signing.allowed).toBe(false);
    expect(JSON.stringify(ownBody)).not.toContain(unsignedTransactionBase64());

    const malformed = await captureError(handleGetTradeQuoteProof(getRequest(), "not-a-uuid", deps));
    expectBrokerageError(malformed, "QUOTE_NOT_FOUND", 404);

    const missing = await captureError(
      handleGetTradeQuoteProof(getRequest(), "00000000-0000-4000-8000-000000000000", deps),
    );
    expectBrokerageError(missing, "QUOTE_NOT_FOUND", 404);

    // Another verified user cannot read user A's proof, even knowing its id.
    const depsAsB = {
      ...deps,
      verifyToken: verifyTokenFor({
        [ACCESS_A]: accessPayload("did:privy:user_b", NOW),
        [ID_A]: idPayload("did:privy:user_b", WALLET_B, NOW),
      }),
    };
    const otherUser = await captureError(handleGetTradeQuoteProof(getRequest(), first.proof.id, depsAsB));
    expectBrokerageError(otherUser, "QUOTE_NOT_FOUND", 404);

    const crossSite = await captureError(
      handleGetTradeQuoteProof(getRequest({ "sec-fetch-site": "cross-site" }), first.proof.id, deps),
    );
    expectBrokerageError(crossSite, "ORIGIN_NOT_ALLOWED", 403);
  });

  it("threads route module errors through the JSON error envelope", async () => {
    vi.stubEnv("PATOK_BROKERAGE_ENABLED", "true");
    vi.stubEnv("PATOK_ORIGIN", ORIGIN);
    vi.stubEnv("NEXT_PUBLIC_PRIVY_APP_ID", APP_ID);
    vi.stubEnv("PATOK_BROKERAGE_DATABASE_URL", "postgresql://brokerage:test@db/patok_brokerage");
    vi.stubEnv("DATABASE_URL", "postgresql://live:secret@db/live");
    const response = await tradesPost(jsonRequest(validBody(), {
      origin: "https://evil.example",
      headers: { "idempotency-key": "quote-key-0001" },
    }));
    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe("ORIGIN_NOT_ALLOWED");

    const getResponse = await tradeByIdGet(
      new Request(`${ORIGIN}/api/trades/00000000-0000-4000-8000-000000000000`, {
        headers: { "sec-fetch-site": "cross-site" },
      }),
      { params: Promise.resolve({ id: "00000000-0000-4000-8000-000000000000" }) },
    );
    expect(getResponse.status).toBe(403);
    expect((await getResponse.json()).error.code).toBe("ORIGIN_NOT_ALLOWED");
  });
});

describe("tokenized equity, ledger and single-submit invariants", () => {
  it("rejects every tokenized equity request without a current issuer eligibility record", async () => {
    const base = {
      mint: USDC_MINT,
      issuerId: "issuer-1",
      symbol: "TSOL",
      walletAddress: WALLET_A,
      eligible: true,
      reviewedAt: new Date(NOW - 60_000).toISOString(),
      expiresAt: new Date(NOW + 60_000).toISOString(),
      restrictionsComplete: true,
      tradingHalted: false,
      evidenceRef: "issuer-doc-1",
    };
    const registry = (record: unknown): EquityEligibilityRegistry => ({
      lookup: async () => record as never,
    });

    // Default deployment registry has no eligibility records at all.
    const defaultError = await captureError(
      assertTokenizedEquityEligible({ mint: USDC_MINT, walletAddress: WALLET_A }, undefined, NOW),
    );
    expectBrokerageError(defaultError, "EQUITY_NOT_ELIGIBLE", 403);

    await expect(
      assertTokenizedEquityEligible({ mint: USDC_MINT, walletAddress: WALLET_A }, registry(base), NOW),
    ).resolves.toMatchObject({ mint: USDC_MINT, eligible: true });

    for (const bad of [
      { ...base, eligible: false },
      { ...base, restrictionsComplete: false },
      { ...base, tradingHalted: true },
      { ...base, expiresAt: new Date(NOW - 1).toISOString() },
      { ...base, reviewedAt: new Date(NOW - 25 * 60 * 60_000).toISOString() },
      { ...base, walletAddress: WALLET_B },
      { ...base, mint: "not-a-mint" },
      null,
    ]) {
      const error = await captureError(
        assertTokenizedEquityEligible({ mint: USDC_MINT, walletAddress: WALLET_A }, registry(bad), NOW),
      );
      expectBrokerageError(error, "EQUITY_NOT_ELIGIBLE", 403);
    }

    const failingRegistry: EquityEligibilityRegistry = {
      lookup: async () => {
        throw new Error("registry unavailable");
      },
    };
    const lookupError = await captureError(
      assertTokenizedEquityEligible({ mint: USDC_MINT, walletAddress: WALLET_A }, failingRegistry, NOW),
    );
    expectBrokerageError(lookupError, "EQUITY_NOT_ELIGIBLE", 403);
  });

  it("claims a provider request id once and rejects wallet or signature conflicts", async () => {
    const ledger = new MemoryExecutionLedger({ now: () => NOW });
    const claim = {
      ownerUserId: "did:privy:user_a",
      walletAddress: WALLET_A,
      quoteId: "quote-1",
      providerRequestId: "req-1",
      signature: "4".repeat(88),
      messageFingerprint: "A".repeat(43),
      inputMint: SOL_MINT,
      outputMint: USDC_MINT,
      inputDecimals: 9,
      outputDecimals: 6,
      inputAmountRaw: "1000000000",
      requiredMinimumOutputRaw: "145000000",
      maximumNetworkFeeLamports: "2000000000",
      maximumWalletNativeDebitLamportsRaw: "2000000000",
      orderExpiresAt: new Date(NOW + 60_000).toISOString(),
      expiresAt: NOW + 60_000,
    };
    const first = await ledger.claim(claim);
    expect(first.claimed).toBe(true);
    expect(first.record.status).toBe("CLAIMED");
    const duplicate = await ledger.claim(claim);
    expect(duplicate.claimed).toBe(false);
    expect(duplicate.record.id).toBe(first.record.id);

    const wrongWallet = await captureError(ledger.claim({ ...claim, walletAddress: WALLET_B }));
    expect((wrongWallet as { code?: string }).code).toBe("WALLET_BINDING_MISMATCH");

    const otherSignature = await captureError(
      ledger.claim({ ...claim, signature: "5".repeat(88) }),
    );
    expect((otherSignature as { code?: string }).code).toBe("SIGNATURE_CONFLICT");

    // A signature already bound to another provider request cannot be claimed again.
    const reusedSignature = await captureError(
      ledger.claim({ ...claim, providerRequestId: "req-2" }),
    );
    expect((reusedSignature as { code?: string }).code).toBe("SIGNATURE_CONFLICT");

    const confirmed = await ledger.settle({
      ownerUserId: claim.ownerUserId,
      walletAddress: claim.walletAddress,
      providerRequestId: claim.providerRequestId,
      signature: claim.signature,
      outcome: "CONFIRMED",
      actualInputAmountRaw: "1000000000",
      actualOutputAmountRaw: "146000000",
      actualNetworkFeeLamports: "5000",
      slot: 900,
    });
    expect(confirmed.status).toBe("CONFIRMED");
    // A later settlement attempt cannot rewrite a terminal record.
    const again = await ledger.settle({
      ownerUserId: claim.ownerUserId,
      walletAddress: claim.walletAddress,
      providerRequestId: claim.providerRequestId,
      signature: claim.signature,
      outcome: "FAILED",
      actualNetworkFeeLamports: "0",
      slot: null,
    });
    expect(again.status).toBe("CONFIRMED");
    expect(again.actualOutputAmountRaw).toBe("146000000");
  });

  it("never exposes a signing/execute route or permissive transaction policy", async () => {
    const tradesRoute = await import("../app/api/trades/route");
    expect(Object.keys(tradesRoute).sort()).toEqual(["GET", "POST", "dynamic", "runtime"]);
    const byIdRoute = await import("../app/api/trades/[id]/route");
    expect(Object.keys(byIdRoute).sort()).toEqual(["GET", "dynamic", "runtime"]);

    const { readFile } = await import("node:fs/promises");
    const routeSource = await readFile(new URL("../app/api/trades/route.ts", import.meta.url), "utf8");
    expect(routeSource).not.toContain("executeBrokerageOnce");
    expect(routeSource).not.toContain("executeJupiterV2Order");
    expect(routeSource).not.toContain("createSigningAuthorization");
  });
});
