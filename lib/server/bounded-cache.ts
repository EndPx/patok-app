import { ProviderError } from "@/lib/providers/http";

/**
 * Small, process-local bounded LRU cache with TTL, in-flight coalescing and
 * stale fallback. Used for read-only third-party reads (stocks, Solana
 * activity). Values are never refreshed lazily by the cache itself: a stale
 * response keeps its original fetchedAt so the UI can label its age honestly.
 */

export type BoundedCacheIssue = {
  code: string;
  message: string;
  retryAfterSeconds: number | null;
};

export type BoundedCacheResult<T> = {
  value: T;
  fetchedAt: number;
  stale: boolean;
  error: BoundedCacheIssue | null;
};

type CacheEntry = { value: unknown; fetchedAt: number };
type NamespaceState = {
  entries: Map<string, CacheEntry>;
  inflight: Map<string, Promise<BoundedCacheResult<unknown>>>;
};

const STATES_KEY = Symbol.for("patok.bounded-cache.v1");

function allStates(): Map<string, NamespaceState> {
  const g = globalThis as unknown as Record<symbol, Map<string, NamespaceState> | undefined>;
  if (!g[STATES_KEY]) g[STATES_KEY] = new Map();
  return g[STATES_KEY]!;
}

function namespaceState(namespace: string): NamespaceState {
  const states = allStates();
  let state = states.get(namespace);
  if (!state) {
    state = { entries: new Map(), inflight: new Map() };
    states.set(namespace, state);
  }
  return state;
}

function retryAfterSecondsFromMs(retryAfterMs: number | undefined): number | null {
  if (retryAfterMs === undefined || !Number.isFinite(retryAfterMs)) return null;
  return Math.max(1, Math.ceil(retryAfterMs / 1000));
}

export function toCacheIssue(err: unknown): BoundedCacheIssue {
  if (err instanceof ProviderError) {
    const retryAfterSeconds = retryAfterSecondsFromMs(err.retryAfterMs);
    if (err.code === "HTTP_429") {
      return {
        code: err.code,
        message: retryAfterSeconds
          ? `Provider rate limit reached (HTTP 429). Retry in about ${retryAfterSeconds}s.`
          : "Provider rate limit reached (HTTP 429).",
        retryAfterSeconds,
      };
    }
    if (err.code === "TIMEOUT") {
      return { code: err.code, message: "Provider did not respond in time.", retryAfterSeconds };
    }
    return { code: err.code, message: err.message, retryAfterSeconds };
  }
  if (err instanceof Error) {
    const rawCode = (err as unknown as { code?: unknown }).code;
    const code = typeof rawCode === "string" ? rawCode : "PROVIDER_ERROR";
    return { code, message: err.message, retryAfterSeconds: null };
  }
  return { code: "PROVIDER_ERROR", message: "Provider request failed.", retryAfterSeconds: null };
}

function touch(state: NamespaceState, key: string, entry: CacheEntry): void {
  state.entries.delete(key);
  state.entries.set(key, entry);
}

function write(state: NamespaceState, key: string, entry: CacheEntry, maxKeys: number): void {
  state.entries.delete(key);
  state.entries.set(key, entry);
  while (state.entries.size > Math.max(1, maxKeys)) {
    const oldest = state.entries.keys().next().value;
    if (oldest === undefined) break;
    state.entries.delete(oldest);
  }
}

export async function boundedGetOrFetch<T>(
  namespace: string,
  key: string,
  options: {
    ttlMs: number;
    staleTtlMs: number;
    maxKeys: number;
    fetcher: () => Promise<T>;
  },
): Promise<BoundedCacheResult<T>> {
  const state = namespaceState(namespace);
  const now = Date.now();
  const existing = state.entries.get(key);
  if (existing) {
    const age = now - existing.fetchedAt;
    if (age >= 0 && age <= options.ttlMs) {
      touch(state, key, existing);
      return { value: existing.value as T, fetchedAt: existing.fetchedAt, stale: false, error: null };
    }
  }

  const pending = state.inflight.get(key);
  if (pending) return (await pending) as BoundedCacheResult<T>;

  const task: Promise<BoundedCacheResult<T>> = Promise.resolve().then(async () => {
    try {
      const value = await options.fetcher();
      const fetchedAt = Date.now();
      write(state, key, { value, fetchedAt }, options.maxKeys);
      return { value, fetchedAt, stale: false, error: null };
    } catch (err) {
      const issue = toCacheIssue(err);
      const fallback = state.entries.get(key);
      if (fallback && Date.now() - fallback.fetchedAt <= options.staleTtlMs) {
        touch(state, key, fallback);
        return { value: fallback.value as T, fetchedAt: fallback.fetchedAt, stale: true, error: issue };
      }
      if (fallback) state.entries.delete(key);
      throw err;
    } finally {
      state.inflight.delete(key);
    }
  });

  state.inflight.set(key, task as Promise<BoundedCacheResult<unknown>>);
  return task;
}

export function resetBoundedCacheForTests(namespace?: string): void {
  const states = allStates();
  if (namespace) {
    const state = states.get(namespace);
    state?.entries.clear();
    state?.inflight.clear();
    states.delete(namespace);
    return;
  }
  states.clear();
}
