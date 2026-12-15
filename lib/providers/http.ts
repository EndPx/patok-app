export type ProviderErrorCode =
  | "HTTP_429"
  | "HTTP_ERROR"
  | "TIMEOUT"
  | "NETWORK"
  | "INVALID_JSON"
  | "INVALID_PAYLOAD";

export class ProviderError extends Error {
  code: ProviderErrorCode;
  status?: number;
  retryAfterMs?: number;
  constructor(code: ProviderErrorCode, message: string, extra: { status?: number; retryAfterMs?: number } = {}) {
    super(message);
    this.name = "ProviderError";
    this.code = code;
    this.status = extra.status;
    this.retryAfterMs = extra.retryAfterMs;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(header);
  if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  return undefined;
}

function extractProviderMessage(text: string): string {
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    const status = parsed.status as Record<string, unknown> | undefined;
    if (status && typeof status.error_message === "string") return status.error_message;
    if (typeof parsed.error === "string") return parsed.error;
    if (typeof parsed.message === "string") return parsed.message;
    if (typeof parsed.error === "object" && parsed.error && "message" in parsed.error) {
      const msg = (parsed.error as { message?: unknown }).message;
      if (typeof msg === "string") return msg;
    }
  } catch {
    // not JSON
  }
  return text.replace(/\s+/g, " ").trim().slice(0, 180);
}

export async function fetchJson(
  url: string,
  options: {
    label: string;
    headers?: Record<string, string>;
    timeoutMs?: number;
    retries?: number;
    retryDelayMs?: number;
    fetchImpl?: typeof fetch;
  },
): Promise<unknown> {
  const timeoutMs = options.timeoutMs ?? 9_000;
  const retries = options.retries ?? 1;
  const retryDelayMs = options.retryDelayMs ?? 1_200;
  const doFetch = options.fetchImpl ?? fetch;

  let lastError: ProviderError | null = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await doFetch(url, {
        method: "GET",
        headers: {
          accept: "application/json",
          "user-agent": "Patok/0.1 (read-only market review; +https://patok.local)",
          ...options.headers,
        },
        signal: controller.signal,
        cache: "no-store",
      });
      const text = await res.text();
      if (!res.ok) {
        const retryAfterMs = parseRetryAfterMs(res.headers.get("retry-after"));
        const detail = extractProviderMessage(text);
        const code: ProviderErrorCode = res.status === 429 ? "HTTP_429" : "HTTP_ERROR";
        lastError = new ProviderError(code, `${options.label} HTTP ${res.status}: ${detail || res.statusText}`, {
          status: res.status,
          retryAfterMs,
        });
        const retryable = res.status === 429 || res.status >= 500;
        // Do not stall a request behind a long rate-limit window; stale cache or the UI handles it.
        if (!retryable || attempt === retries || (retryAfterMs !== undefined && retryAfterMs > 4_000)) {
          throw lastError;
        }
      } else {
        let json: unknown;
        try {
          json = JSON.parse(text);
        } catch {
          throw new ProviderError("INVALID_JSON", `${options.label} returned invalid JSON.`);
        }
        if (json && typeof json === "object") {
          const obj = json as Record<string, unknown>;
          // Some providers return HTTP 200 with an error envelope.
          if (obj.status && typeof obj.status === "object" && "error_code" in (obj.status as object)) {
            const st = obj.status as { error_code?: unknown; error_message?: unknown };
            throw new ProviderError(
              "INVALID_PAYLOAD",
              `${options.label} returned an error in HTTP 200 (${String(st.error_code)}): ${String(st.error_message ?? "").slice(0, 140)}`,
            );
          }
          if (typeof obj.error === "string" && obj.error.length > 0) {
            throw new ProviderError("INVALID_PAYLOAD", `${options.label} returned an error: ${obj.error.slice(0, 140)}`);
          }
        }
        return json;
      }
    } catch (err) {
      if (err instanceof ProviderError) {
        lastError = err;
        if (err.code !== "HTTP_429" && err.code !== "HTTP_ERROR") throw err;
        if (err.status !== undefined && err.status < 500 && err.status !== 429) throw err;
      } else if (err instanceof Error && err.name === "AbortError") {
        lastError = new ProviderError("TIMEOUT", `${options.label} timed out after ${timeoutMs} ms.`);
      } else {
        const cause = (err as { cause?: { code?: string } })?.cause?.code;
        lastError = new ProviderError(
          "NETWORK",
          `${options.label} could not be reached${cause ? ` (${cause})` : ""}.`,
        );
      }
      if (attempt === retries) throw lastError;
    } finally {
      clearTimeout(timer);
    }
    const wait = lastError?.retryAfterMs
      ? Math.min(lastError.retryAfterMs, 3_000)
      : retryDelayMs * (attempt + 1);
    await sleep(wait);
  }
  throw lastError ?? new ProviderError("NETWORK", `${options.label} failed.`);
}
