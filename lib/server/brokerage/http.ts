import { createHash } from "node:crypto";
import { BrokerageError } from "./errors";

export const MAX_BROKERAGE_BODY_BYTES = 2_048;

/**
 * Strict same-origin check. Browser mutations must carry the exact canonical
 * Patok Origin; requests without an Origin are rejected fail-closed.
 */
export function assertSameOrigin(request: Request, expectedOrigin: string): void {
  const origin = request.headers.get("origin");
  if (!origin || origin !== expectedOrigin) {
    throw new BrokerageError("ORIGIN_NOT_ALLOWED", 403);
  }
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin") {
    throw new BrokerageError("ORIGIN_NOT_ALLOWED", 403);
  }
}

/**
 * Same-origin guard for authenticated reads. Browsers omit Origin on
 * same-origin GETs but send Sec-Fetch-Site; cross-site values always fail.
 */
export function assertReadSameOrigin(request: Request, expectedOrigin: string): void {
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== expectedOrigin) {
    throw new BrokerageError("ORIGIN_NOT_ALLOWED", 403);
  }
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite !== null && fetchSite !== "same-origin") {
    throw new BrokerageError("ORIGIN_NOT_ALLOWED", 403);
  }
}

function assertJsonContentType(request: Request): void {
  const contentType = request.headers.get("content-type") ?? "";
  const mime = contentType.split(";")[0]?.trim().toLowerCase();
  if (mime !== "application/json") {
    throw new BrokerageError("INVALID_REQUEST", 400, "Content-Type must be application/json.");
  }
}

/** Reads a bounded UTF-8 JSON body; Content-Length and streamed bytes are both capped. */
export async function readBoundedJson(
  request: Request,
  maxBytes = MAX_BROKERAGE_BODY_BYTES,
): Promise<unknown> {
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    const length = Number(contentLength);
    if (!Number.isFinite(length) || length < 0) {
      throw new BrokerageError("INVALID_REQUEST", 400);
    }
    if (length > maxBytes) throw new BrokerageError("REQUEST_TOO_LARGE", 413);
  }
  assertJsonContentType(request);
  const body = request.body;
  if (!body) throw new BrokerageError("INVALID_REQUEST", 400);
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new BrokerageError("REQUEST_TOO_LARGE", 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (total === 0) throw new BrokerageError("INVALID_REQUEST", 400);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
  } catch {
    throw new BrokerageError("INVALID_REQUEST", 400, "Request body must be valid UTF-8 JSON.");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new BrokerageError("INVALID_REQUEST", 400, "Invalid JSON body.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new BrokerageError("INVALID_REQUEST", 400);
  }
  return parsed;
}

export function exactObjectKeys(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new BrokerageError("INVALID_REQUEST", 400);
  }
  const record = value as Record<string, unknown>;
  const actual = Object.keys(record);
  if (actual.length !== keys.length || keys.some((key) => !Object.prototype.hasOwnProperty.call(record, key))) {
    throw new BrokerageError("INVALID_REQUEST", 400);
  }
  return record;
}

const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9._:-]{8,128}$/;

export function requireIdempotencyKey(request: Request): string {
  const raw = request.headers.get("idempotency-key");
  if (raw === null || raw.trim() === "") {
    throw new BrokerageError("IDEMPOTENCY_REQUIRED", 400);
  }
  const key = raw.trim();
  if (!IDEMPOTENCY_KEY_RE.test(key)) {
    throw new BrokerageError("IDEMPOTENCY_REQUIRED", 400, "Idempotency-Key must be 8-128 safe characters.");
  }
  return key;
}

/** Stable JSON for hashing: object keys are sorted recursively. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function sha256Base64Url(value: Uint8Array | string): string {
  return createHash("sha256").update(value).digest("base64url");
}
