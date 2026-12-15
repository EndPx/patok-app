import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import { address, isAddress } from "@solana/kit";
import { BrokerageError } from "./errors";

const MAX_JWT_LENGTH = 16_000;
const COMPACT_JWT_RE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const PRIVY_SUBJECT_RE = /^did:privy:[A-Za-z0-9_-]{1,118}$/;

export type BrokerageIdentity = {
  /** Verified Privy subject, always from the signed JWT, never the request body. */
  userId: string;
  sessionId: string;
  /** Verified embedded Solana wallet address from the Privy ID token. */
  walletAddress: string;
  expiresAt: number;
};

export type VerifyPrivyTokenInput = {
  token: string;
  appId: string;
  requiredClaims: readonly string[];
  kind: "access" | "id";
};

export type VerifyPrivyToken = (input: VerifyPrivyTokenInput) => Promise<JWTPayload | null>;

const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

function getJwks(appId: string) {
  const url = `https://auth.privy.io/api/v1/apps/${encodeURIComponent(appId)}/jwks.json`;
  let jwks = jwksCache.get(url);
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(url));
    jwksCache.set(url, jwks);
  }
  return jwks;
}

function isBoundedCompactJwt(value: string): boolean {
  return value.length <= MAX_JWT_LENGTH && COMPACT_JWT_RE.test(value);
}

/** Default verifier: Privy JWKS, ES256, issuer privy.io, audience = Patok app id. */
export const verifyPrivyToken: VerifyPrivyToken = async ({ token, appId, requiredClaims }) => {
  if (!isBoundedCompactJwt(token)) return null;
  try {
    const { payload } = await jwtVerify(token, getJwks(appId), {
      algorithms: ["ES256"],
      issuer: "privy.io",
      audience: appId,
      requiredClaims: [...requiredClaims],
    });
    if (payload.aud !== appId) return null;
    if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp)) return null;
    if (typeof payload.iat !== "number" || !Number.isFinite(payload.iat)) return null;
    if (!(payload.exp > payload.iat)) return null;
    return payload;
  } catch {
    return null;
  }
};

function readTokenHeader(request: Request, name: string): string | null {
  const raw = request.headers.get(name)?.trim();
  if (!raw) return null;
  const stripped = name === "privy-id-token" ? raw.replace(/^Bearer\s+/i, "").trim() : raw;
  return isBoundedCompactJwt(stripped) ? stripped : null;
}

function readBearer(request: Request): string | null {
  const header = request.headers.get("authorization")?.trim();
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  if (!match?.[1] || !isBoundedCompactJwt(match[1])) return null;
  return match[1];
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function parseLinkedAccounts(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (typeof value !== "string") return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function embeddedWalletsFromIdToken(payload: JWTPayload): string[] {
  const accounts = parseLinkedAccounts((payload as Record<string, unknown>).linked_accounts);
  const found: Array<{ address: string; index: number | null }> = [];
  for (const raw of accounts) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const account = raw as Record<string, unknown>;
    if (account.type !== "wallet") continue;
    const chainType = account.chain_type ?? account.chainType;
    const clientType = account.wallet_client_type ?? account.walletClientType;
    if (chainType !== "solana" || clientType !== "privy") continue;
    const rawAddress = account.address;
    if (typeof rawAddress !== "string" || !isAddress(rawAddress)) continue;
    const rawIndex = account.wallet_index ?? account.walletIndex;
    let index: number | null = null;
    if (typeof rawIndex === "number" && Number.isInteger(rawIndex) && rawIndex >= 0) index = rawIndex;
    else if (typeof rawIndex === "string" && /^\d+$/.test(rawIndex)) index = Number(rawIndex);
    try {
      found.push({ address: address(rawAddress).toString(), index });
    } catch {
      // ignore malformed address
    }
  }
  // Match the browser wallet selection: the embedded Solana wallet at index 0.
  const unique = [...new Map(found.map((item) => [item.address, item])).values()];
  if (unique.length === 1) return [unique[0].address];
  const zero = unique.filter((item) => item.index === 0);
  return zero.length === 1 ? [zero[0].address] : [];
}

/**
 * Verifies the Privy access token (Authorization: Bearer) and the Privy ID
 * token (privy-id-token header) for the same subject, then binds the request
 * to the user's embedded Solana wallet. Any failure is an unauthenticated
 * request; the wallet is never taken from the JSON body.
 */
export async function verifyBrokerageIdentity(
  request: Request,
  options: {
    appId: string;
    now?: number;
    verifyToken?: VerifyPrivyToken;
  },
): Promise<BrokerageIdentity> {
  const now = options.now ?? Date.now();
  const verify = options.verifyToken ?? verifyPrivyToken;
  const accessToken = readBearer(request);
  const idToken = readTokenHeader(request, "privy-id-token");
  if (!accessToken || !idToken) throw new BrokerageError("UNAUTHENTICATED", 401);

  let access: JWTPayload | null = null;
  let identity: JWTPayload | null = null;
  try {
    access = await verify({
      token: accessToken,
      appId: options.appId,
      requiredClaims: ["exp", "iat", "sub", "sid"],
      kind: "access",
    });
    identity = await verify({
      token: idToken,
      appId: options.appId,
      requiredClaims: ["exp", "iat", "sub"],
      kind: "id",
    });
  } catch {
    throw new BrokerageError("UNAUTHENTICATED", 401);
  }
  if (!access || !identity) throw new BrokerageError("UNAUTHENTICATED", 401);
  if (access.aud !== options.appId || identity.aud !== options.appId) {
    throw new BrokerageError("UNAUTHENTICATED", 401);
  }
  if (access.iss !== "privy.io" || identity.iss !== "privy.io") {
    throw new BrokerageError("UNAUTHENTICATED", 401);
  }
  if (typeof access.sub !== "string" || !PRIVY_SUBJECT_RE.test(access.sub)) {
    throw new BrokerageError("UNAUTHENTICATED", 401);
  }
  if (identity.sub !== access.sub) throw new BrokerageError("UNAUTHENTICATED", 401);
  const sessionId = nonEmptyString(access.sid);
  if (!sessionId) throw new BrokerageError("UNAUTHENTICATED", 401);
  if (
    typeof access.exp !== "number" || !Number.isFinite(access.exp) ||
    typeof access.iat !== "number" || !Number.isFinite(access.iat) ||
    !(access.exp > access.iat) || access.exp * 1000 <= now
  ) {
    throw new BrokerageError("UNAUTHENTICATED", 401);
  }
  if (
    typeof identity.exp !== "number" || !Number.isFinite(identity.exp) ||
    identity.exp * 1000 <= now
  ) {
    throw new BrokerageError("UNAUTHENTICATED", 401);
  }

  const wallets = embeddedWalletsFromIdToken(identity);
  if (wallets.length !== 1) {
    throw new BrokerageError("UNAUTHENTICATED", 401, "A verified Privy embedded Solana wallet is required.");
  }
  return {
    userId: access.sub,
    sessionId,
    walletAddress: wallets[0],
    expiresAt: Math.floor(access.exp * 1000),
  };
}

export function assertIdentityWallet(identity: BrokerageIdentity, walletAddress: string): void {
  if (identity.walletAddress !== walletAddress) {
    throw new BrokerageError("WALLET_MISMATCH", 403);
  }
}
