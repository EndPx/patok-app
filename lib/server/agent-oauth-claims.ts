import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";

export interface OAuthConfig {
  origin: string;
  resource: string;
  issuer: string;
  databaseUrl: string;
  workosKey: string;
  privyAppId: string;
}

export const CODEX_CIMD_CLIENT_ID = "https://chatgpt.com/oauth/codex";

export type OAuthClientKind = "codex" | "mcp";

const OFFICIAL_CODEX_CLIENT_RE =
  /^https:\/\/chatgpt\.com\/oauth\/codex\/(?:[A-Za-z0-9_-]+\/)?client\.json$/;

export function isOfficialCodexClient(clientId: string): boolean {
  return OFFICIAL_CODEX_CLIENT_RE.test(clientId);
}

export function classifyOAuthClient(clientId: string): OAuthClientKind {
  return isOfficialCodexClient(clientId) ? "codex" : "mcp";
}

function exactHttpsOrigin(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    if (url.origin !== value) return null;
    return url.origin;
  } catch {
    return null;
  }
}

function trimmedEnv(name: string): string {
  return (process.env[name] ?? "").trim();
}

export function getOAuthConfig(): OAuthConfig | null {
  const origin = exactHttpsOrigin(
    trimmedEnv("PATOK_ORIGIN") || "https://patok-app.vercel.app",
  );
  if (!origin) return null;

  const issuer = exactHttpsOrigin(trimmedEnv("WORKOS_AUTHKIT_ISSUER"));
  if (!issuer) return null;

  const databaseUrl = trimmedEnv("PATOK_OAUTH_DATABASE_URL");
  const workosKey = trimmedEnv("WORKOS_API_KEY");
  const privyAppId = trimmedEnv("NEXT_PUBLIC_PRIVY_APP_ID");
  if (!databaseUrl || !workosKey || !privyAppId) return null;

  return {
    origin,
    resource: `${origin}/api/mcp`,
    issuer,
    databaseUrl,
    workosKey,
    privyAppId,
  };
}

type RemoteJwks = ReturnType<typeof createRemoteJWKSet>;

const jwksCache = new Map<string, RemoteJwks>();

const MAX_JWT_LENGTH = 16000;
const COMPACT_JWT_RE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

function isBoundedCompactJwt(value: string): boolean {
  return value.length <= MAX_JWT_LENGTH && COMPACT_JWT_RE.test(value);
}

function getJwks(url: string): RemoteJwks {
  let jwks = jwksCache.get(url);
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(url));
    jwksCache.set(url, jwks);
  }
  return jwks;
}

function getBearerToken(req: Request): string | null {
  const header = req.headers.get("authorization")?.trim();
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  const token = match?.[1] ?? null;
  return token && isBoundedCompactJwt(token) ? token : null;
}

function getPrivyIdToken(req: Request): string | null {
  const header = req.headers.get("privy-id-token")?.trim();
  if (!header) return null;
  const token = header.replace(/^Bearer\s+/i, "").trim();
  return token && isBoundedCompactJwt(token) ? token : null;
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function privyJwksUrl(appId: string): string {
  return `https://auth.privy.io/api/v1/apps/${encodeURIComponent(appId)}/jwks.json`;
}

async function verifyPrivyToken(
  token: string,
  config: OAuthConfig,
  requiredClaims: string[],
): Promise<JWTPayload | null> {
  if (!isBoundedCompactJwt(token)) return null;

  try {
    const { payload } = await jwtVerify(token, getJwks(privyJwksUrl(config.privyAppId)), {
      algorithms: ["ES256"],
      issuer: "privy.io",
      audience: config.privyAppId,
      requiredClaims,
    });

    if (payload.aud !== config.privyAppId) return null;
    if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp)) return null;
    if (typeof payload.iat !== "number" || !Number.isFinite(payload.iat)) return null;
    if (!(payload.exp > payload.iat)) return null;

    return payload;
  } catch {
    return null;
  }
}

const PRIVY_SUBJECT_RE = /^did:privy:[A-Za-z0-9_-]{1,118}$/;

function isPrivySubject(value: unknown): value is string {
  return typeof value === "string" && PRIVY_SUBJECT_RE.test(value);
}

export async function verifyPrivyBearer(
  req: Request,
  config: OAuthConfig,
): Promise<string | null> {
  const token = getBearerToken(req);
  if (!token) return null;

  const payload = await verifyPrivyToken(token, config, ["exp", "iat", "sub", "sid"]);
  if (!payload) return null;

  if (!isPrivySubject(payload.sub)) return null;
  if (!nonEmptyString(payload.sid)) return null;

  return payload.sub;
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

const EMAIL_RE =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

function validEmail(value: unknown): string | null {
  const email = nonEmptyString(value);
  if (!email || email.length > 254) return null;
  return EMAIL_RE.test(email) ? email : null;
}

export async function verifyPrivyEmail(
  req: Request,
  config: OAuthConfig,
  subject: string,
): Promise<string | null> {
  const token = getPrivyIdToken(req);
  if (!token || !isPrivySubject(subject)) return null;

  const payload = await verifyPrivyToken(token, config, ["exp", "iat", "sub"]);
  if (!payload || payload.sub !== subject) return null;

  const accounts = parseLinkedAccounts(payload.linked_accounts);
  for (const account of accounts) {
    if (!account || typeof account !== "object") continue;
    const record = account as Record<string, unknown>;

    if (record.type === "google_oauth") {
      const email = validEmail(record.email);
      if (email) return email;
      continue;
    }

    if (record.type === "email") {
      const email =
        validEmail(record.email) ?? validEmail(record.address);
      if (email) return email;
    }
  }

  return null;
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const WORKOS_SUBJECT_RE = /^user_[A-Za-z0-9_-]{8,128}$/;
const WORKOS_CLIENT_ID_RE = /^client_[A-Za-z0-9_-]{1,128}$/;
const MAX_WORKOS_CLIENT_ID_LENGTH = 512;

function isCanonicalHttpsUrlWithoutCredentialsOrHash(value: string): boolean {
  if (value.length > MAX_WORKOS_CLIENT_ID_LENGTH) return false;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return false;
    if (url.username || url.password) return false;
    if (url.hash) return false;
    return url.href === value;
  } catch {
    return false;
  }
}

function isValidWorkosClientId(value: string): boolean {
  if (value.length > MAX_WORKOS_CLIENT_ID_LENGTH) return false;
  return (
    WORKOS_CLIENT_ID_RE.test(value) ||
    isCanonicalHttpsUrlWithoutCredentialsOrHash(value)
  );
}

function hasOpenIdScope(payload: JWTPayload): boolean {
  const raw = (payload as Record<string, unknown>).scope ?? (payload as Record<string, unknown>).scp;
  const values = Array.isArray(raw)
    ? raw
    : typeof raw === "string"
      ? raw.split(/\s+/)
      : [];
  return values.some((value) => value === "openid");
}

export interface WorkosBearerClaims {
  subject: string;
  clientId: string;
  sessionId: string;
  grantId: string;
  name: string;
  expiresAt: number;
  issuedAt: number;
}

export async function verifyWorkosBearer(
  req: Request,
  config: OAuthConfig,
): Promise<WorkosBearerClaims | null> {
  const token = getBearerToken(req);
  if (!token) return null;

  try {
    const { payload } = await jwtVerify(
      token,
      getJwks(`${config.issuer}/oauth2/jwks`),
      {
        algorithms: ["RS256"],
        issuer: config.issuer,
        audience: config.resource,
        requiredClaims: ["exp", "iat", "sub", "sid", "client_id", "jti"],
      },
    );

    if (payload.aud !== config.resource) return null;

    const rawSubject = payload.sub;
    if (typeof rawSubject !== "string" || !(isPrivySubject(rawSubject) || WORKOS_SUBJECT_RE.test(rawSubject))) return null;
    const subject = rawSubject;

    const rawClientId = (payload as Record<string, unknown>).client_id;
    if (typeof rawClientId !== "string" || !isValidWorkosClientId(rawClientId)) return null;
    const clientId = rawClientId;

    const sessionId = nonEmptyString(payload.sid);
    const jti = nonEmptyString(payload.jti);
    const grantId = nonEmptyString((payload as Record<string, unknown>)["urn:patok:grant"]);

    if (!sessionId || !jti || !grantId) return null;
    if (!UUID_RE.test(grantId)) return null;
    if (!hasOpenIdScope(payload)) return null;

    if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp)) return null;
    if (typeof payload.iat !== "number" || !Number.isFinite(payload.iat)) return null;
    if (!(payload.exp > payload.iat)) return null;

    const name = isOfficialCodexClient(clientId) ? "Codex" : "MCP client";

    return {
      subject,
      clientId,
      sessionId,
      grantId,
      name,
      expiresAt: payload.exp,
      issuedAt: payload.iat,
    };
  } catch {
    return null;
  }
}
