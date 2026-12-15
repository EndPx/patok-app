/**
 * Patok brokerage configuration (stage 1: quote proof, fail-closed).
 *
 * Every capability is off unless the operator explicitly enables it. The
 * signing/execution switch is separate and is additionally hard-locked by the
 * fail-closed transaction verifier, because no instruction-level decoder for
 * Jupiter Swap v2 routes has been verified for this release.
 */

const DEFAULT_ORIGIN = "https://patok-app.vercel.app";
const MAX_ENV_LENGTH = 4096;

function env(name: string): string {
  const raw = process.env[name];
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  return trimmed.length <= MAX_ENV_LENGTH ? trimmed : "";
}

export function brokerageEnabled(): boolean {
  // Strict equality: unset, "1", "yes" and "TRUE" all keep the feature off.
  return env("PATOK_BROKERAGE_ENABLED") === "true";
}

/**
 * Stage 2 switch. It is intentionally not enough on its own: the signing and
 * submission routes still call the fail-closed transaction verifier and stay
 * locked until a reviewed instruction-level decoder exists.
 */
export function brokerageSigningSwitchOn(): boolean {
  return brokerageEnabled() && env("PATOK_BROKERAGE_SIGNING_ENABLED") === "true";
}

function canonicalOrigin(value: string): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.username || url.password) return null;
    if (url.pathname !== "/" && url.pathname !== "") return null;
    if (url.search || url.hash) return null;
    const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) return null;
    return url.origin;
  } catch {
    return null;
  }
}

export type BrokerageConfig = {
  origin: string;
  privyAppId: string;
  /** Separate database URL. Patok never falls back to the live Patok OAuth DB. */
  databaseUrl: string;
  solanaRpcUrl: string;
};

export function getBrokerageOrigin(): string | null {
  return canonicalOrigin(env("PATOK_ORIGIN") || DEFAULT_ORIGIN);
}

/**
 * Returns the runtime config only when every required value is present and
 * valid. A missing separate brokerage DB URL is a hard configuration error,
 * never a silent fallback to the live database.
 */
export function getBrokerageConfig(): BrokerageConfig | null {
  const origin = getBrokerageOrigin();
  const privyAppId = env("NEXT_PUBLIC_PRIVY_APP_ID");
  const databaseUrl = env("PATOK_BROKERAGE_DATABASE_URL");
  const solanaRpcUrl = env("PATOK_BROKERAGE_SOLANA_RPC_URL") || env("SOLANA_RPC_URL") ||
    "https://api.mainnet-beta.solana.com";
  if (!origin || !privyAppId || !databaseUrl) return null;
  if (!/^postgres(?:ql)?:\/\//i.test(databaseUrl)) return null;
  if (databaseUrl === env("DATABASE_URL") || databaseUrl === env("PATOK_OAUTH_DATABASE_URL")) {
    // Refuse to share a database with live Patok data.
    return null;
  }
  return { origin, privyAppId, databaseUrl, solanaRpcUrl };
}

export function coinGeckoBaseUrl(): string {
  const plan = env("COINGECKO_API_PLAN").toLowerCase();
  return plan === "pro" ? "https://pro-api.coingecko.com/api/v3" : "https://api.coingecko.com/api/v3";
}

export function coinGeckoHeaders(): Record<string, string> {
  const key = env("COINGECKO_API_KEY");
  if (!key) return {};
  return env("COINGECKO_API_PLAN").toLowerCase() === "pro"
    ? { "x-cg-pro-api-key": key }
    : { "x-cg-demo-api-key": key };
}

export function jupiterBaseUrl(): string {
  return (env("JUPITER_API_BASE") || "https://api.jup.ag/swap/v2").replace(/\/+$/, "");
}

export function jupiterHeaders(): Record<string, string> {
  const key = env("JUPITER_API_KEY");
  return key ? { "x-api-key": key } : {};
}
