import fs from "node:fs";
import path from "node:path";

type CacheEntry = { value: unknown; fetchedAt: number };

export type CacheError = { code: string; message: string };

export type CacheResult<T> = {
  value: T;
  fetchedAt: number;
  stale: boolean;
  error?: CacheError;
};

type CacheState = {
  entries: Map<string, CacheEntry>;
  inflight: Map<string, Promise<CacheResult<unknown>>>;
  diskLoaded: boolean;
};

const GLOBAL_KEY = Symbol.for("patok.cache.v1");

function state(): CacheState {
  const g = globalThis as unknown as Record<symbol, CacheState | undefined>;
  if (!g[GLOBAL_KEY]) {
    g[GLOBAL_KEY] = { entries: new Map(), inflight: new Map(), diskLoaded: false };
  }
  return g[GLOBAL_KEY]!;
}

function cacheFile(): string {
  return process.env.PATOK_CACHE_FILE || path.join(process.cwd(), ".patok-cache", "market.json");
}

function diskEnabled(): boolean {
  return process.env.PATOK_CACHE_DISABLE !== "1";
}

function ensureDiskLoaded(s: CacheState): void {
  if (s.diskLoaded) return;
  s.diskLoaded = true;
  if (!diskEnabled()) return;
  try {
    const file = cacheFile();
    if (!fs.existsSync(file)) return;
    const raw = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, CacheEntry>;
    for (const [key, entry] of Object.entries(raw)) {
      if (
        entry &&
        typeof entry.fetchedAt === "number" &&
        Number.isFinite(entry.fetchedAt) &&
        entry.value !== undefined &&
        !s.entries.has(key)
      ) {
        s.entries.set(key, entry);
      }
    }
  } catch {
    // A corrupt or unreadable local cache is ignored; providers will refetch.
  }
}

function persistDisk(s: CacheState): void {
  if (!diskEnabled()) return;
  try {
    const file = cacheFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const obj: Record<string, CacheEntry> = {};
    for (const [key, entry] of s.entries) obj[key] = entry;
    fs.writeFileSync(file, JSON.stringify(obj), "utf8");
  } catch {
    // Disk persistence is a local convenience; serverless filesystems may be read-only.
  }
}

export function getCachedEntry<T>(key: string): CacheEntry | null {
  const s = state();
  ensureDiskLoaded(s);
  const entry = s.entries.get(key);
  return entry ? ({ value: entry.value as T, fetchedAt: entry.fetchedAt } as CacheEntry) : null;
}

function errorFrom(err: unknown): CacheError {
  if (err instanceof Error) {
    const anyErr = err as Error & { code?: string };
    return { code: anyErr.code || "PROVIDER_ERROR", message: err.message };
  }
  return { code: "PROVIDER_ERROR", message: "Provider request failed." };
}

/**
 * Server-side TTL cache with:
 *  - in-flight de-duplication for identical keys,
 *  - stale fallback that keeps the original fetchedAt (never refreshed by cache),
 *  - best-effort disk persistence for local runs and restarts.
 */
export async function getOrFetch<T>(
  key: string,
  options: { ttlMs: number; staleTtlMs: number; fetcher: () => Promise<T> },
): Promise<CacheResult<T>> {
  const s = state();
  ensureDiskLoaded(s);
  const now = Date.now();
  const existing = s.entries.get(key);

  if (existing && now - existing.fetchedAt <= options.ttlMs && now - existing.fetchedAt >= -5_000) {
    return { value: existing.value as T, fetchedAt: existing.fetchedAt, stale: false };
  }

  const pending = s.inflight.get(key);
  if (pending) {
    return (await pending) as CacheResult<T>;
  }

  const task = (async (): Promise<CacheResult<T>> => {
    try {
      const value = await options.fetcher();
      const fetchedAt = Date.now();
      s.entries.set(key, { value, fetchedAt });
      persistDisk(s);
      return { value, fetchedAt, stale: false };
    } catch (err) {
      const error = errorFrom(err);
      const fallback = s.entries.get(key);
      if (fallback && Date.now() - fallback.fetchedAt <= options.staleTtlMs) {
        return { value: fallback.value as T, fetchedAt: fallback.fetchedAt, stale: true, error };
      }
      throw Object.assign(new Error(error.message), { code: error.code });
    } finally {
      s.inflight.delete(key);
    }
  })();

  s.inflight.set(key, task as Promise<CacheResult<unknown>>);
  return task;
}

export function resetCacheForTests(): void {
  const s = state();
  s.entries.clear();
  s.inflight.clear();
  s.diskLoaded = true;
}
