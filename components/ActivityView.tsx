"use client";

import { useEffect, useId, useState } from "react";
import { formatAtomicId } from "@/lib/domain/atomic";
import type { SolanaActivityItem, SolanaActivityResponse } from "@/lib/server/solana-activity";
import { wibDateTime, wibShortDateTime } from "@/lib/client/format";
import { ActivityIcon } from "./stockpilot-icons";
import styles from "./ActivityView.module.css";

type ActivityState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; data: SolanaActivityResponse }
  | { status: "error"; message: string };

export function useSolanaActivity(address: string | undefined) {
  const [state, setState] = useState<ActivityState>({ status: "idle" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!address) {
      setState({ status: "idle" });
      return;
    }
    const controller = new AbortController();
    setState({ status: "loading" });
    fetch(`/api/activity?address=${encodeURIComponent(address)}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        const body: unknown = await response.json().catch(() => null);
        if (!response.ok) {
          const message =
            body && typeof body === "object" && "error" in body
              ? (body as { error?: { message?: unknown } }).error?.message
              : undefined;
          throw new Error(typeof message === "string" && message ? message : "Could not load wallet activity.");
        }
        const data = body as SolanaActivityResponse | null;
        if (data?.address !== address || !Array.isArray(data.items)) throw new Error("Could not load wallet activity.");
        if (!controller.signal.aborted) setState({ status: "ready", data });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setState({ status: "error", message: error instanceof Error ? error.message : "Could not load wallet activity." });
      });
    return () => controller.abort();
  }, [address, attempt]);

  return { state, retry: () => setAttempt((value) => value + 1) };
}

function activityAmount(item: SolanaActivityItem): string {
  if (item.amountAtomic === null || item.decimals === null || !item.assetSymbol) return "—";
  let numeric: bigint;
  try {
    numeric = BigInt(item.amountAtomic);
  } catch {
    return "—";
  }
  const abs = numeric < 0n ? -numeric : numeric;
  const body = formatAtomicId(abs, item.decimals, { maxFractionDigits: 4 });
  const sign = numeric > 0n ? "+" : numeric < 0n ? "-" : "";
  return `${sign}${body} ${item.assetSymbol}`;
}

function activityType(item: SolanaActivityItem): string {
  if (item.kind === "unknown") {
    return item.status === "failed" ? "Transaction failed" : "Onchain transaction";
  }
  const verb = item.direction === "in" ? "Received" : item.direction === "out" ? "Sent" : "Moved";
  return `${verb} ${item.assetSymbol ?? "token"}`;
}

function relativeTime(iso: string | null): string {
  if (!iso) return "Time unavailable";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "Time unavailable";
  const diff = Math.max(0, Date.now() - ms);
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (diff < minute) return "Just now";
  if (diff < hour) return `${Math.floor(diff / minute)}m ago`;
  if (diff < day) return `${Math.floor(diff / hour)}h ago`;
  if (diff < 7 * day) return `${Math.floor(diff / day)}d ago`;
  return new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric" }).format(new Date(ms));
}

export function ActivityRows({ items }: { items: SolanaActivityItem[] }) {
  return <ul className={styles.list}>
    {items.map((item) => {
      const failed = item.status === "failed";
      const tone = failed ? styles.iconFailed : item.direction === "in" ? styles.iconIn : item.direction === "out" ? styles.iconOut : "";
      return <li key={item.signature} className={styles.row} title={item.detailError ?? undefined}>
        <span className={`${styles.rowIcon} ${tone}`} aria-hidden="true"><ActivityIcon /></span>
        <span className={styles.rowBody}>
          <strong className={styles.rowType}>{activityType(item)}</strong>
          <span className={styles.rowMeta}>
            <time dateTime={item.blockTimeIso ?? undefined} title={item.blockTimeIso ? wibDateTime(item.blockTimeIso) : undefined}>
              {relativeTime(item.blockTimeIso)}
            </time>
            {!item.detailAvailable && <span> · detail unavailable</span>}
          </span>
        </span>
        <span className={styles.rowRight}>
          <strong className={`${styles.rowAmount} ${item.direction === "in" ? styles.amountIn : item.direction === "out" ? styles.amountOut : ""}`}>
            {activityAmount(item)}
          </strong>
          <span className={`${styles.rowStatus} ${failed ? styles.statusFailed : styles.statusOk}`}>
            {failed ? "Failed" : "Confirmed"}
          </span>
        </span>
      </li>;
    })}
  </ul>;
}

function ActivityStateBlock({ address, state, retry, canSignIn, onSignIn }: {
  address?: string;
  state: ActivityState;
  retry: () => void;
  canSignIn?: boolean;
  onSignIn?: () => void;
}) {
  if (!address) {
    return <div className={styles.state}>
      <p>{canSignIn ? "Sign in to read your Solana wallet activity." : "Waiting for your Solana wallet…"}</p>
      {canSignIn && onSignIn && <button className="btn btn-sm" type="button" onClick={onSignIn}>Sign in</button>}
    </div>;
  }
  if (state.status === "loading" || state.status === "idle") {
    return <p className={styles.state} role="status">Loading wallet activity…</p>;
  }
  if (state.status === "error") {
    return <div className={`${styles.state} ${styles.stateError}`} role="alert">
      <p>{state.message}</p>
      <button className="btn btn-sm" type="button" onClick={retry}>Try again</button>
    </div>;
  }
  if (state.data.items.length === 0) {
    return <p className={styles.state}>No transactions found.</p>;
  }
  return <>
    {state.data.stale && <div className={`banner banner-neutral ${styles.notice}`} role="status">
      Showing cached activity from {wibShortDateTime(state.data.fetchedAt)} ({state.data.ageSeconds ?? "—"}s old)
      {state.data.error ? ` · ${state.data.error.message}` : ""}.
    </div>}
    <ActivityRows items={state.data.items} />
  </>;
}

export function ActivityCard({
  address,
  limit = 4,
  onViewAll,
  canSignIn,
  onSignIn,
}: {
  address?: string;
  limit?: number;
  onViewAll?: () => void;
  canSignIn?: boolean;
  onSignIn?: () => void;
}) {
  const headingId = useId();
  const { state, retry } = useSolanaActivity(address);
  const items = state.status === "ready" ? state.data.items.slice(0, limit) : [];
  return <section className="overview-card workspace-panel" aria-labelledby={headingId}>
    <div className="workspace-panel-header">
      <h2 id={headingId}>Activity</h2>
      {onViewAll && <button className="link workspace-text-button" type="button" onClick={onViewAll}>View all →</button>}
    </div>
    <div className="workspace-panel-body">
      {state.status === "ready" && items.length > 0
        ? <ActivityRows items={items} />
        : <ActivityStateBlock address={address} state={state} retry={retry} canSignIn={canSignIn} onSignIn={onSignIn} />}
    </div>
  </section>;
}

export function ActivityView({
  address,
  canSignIn,
  onSignIn,
}: {
  address?: string;
  canSignIn?: boolean;
  onSignIn?: () => void;
}) {
  const { state, retry } = useSolanaActivity(address);
  const data = state.status === "ready" ? state.data : null;
  return <div>
    <header className="view-head">
      <div>
        <h1 className="view-title">Activity</h1>
        <p className="view-sub">Finalized transactions for your Solana wallet.</p>
      </div>
      <span className="attribution">Source: Solana RPC · finalized</span>
    </header>
    <section className="overview-card workspace-panel" aria-labelledby="activity-view-heading">
      <div className="workspace-panel-header">
        <h2 id="activity-view-heading">Recent transactions</h2>
        <div className={styles.toolbar}>
          {data && <span className={styles.sourceMeta}>{data.count} transactions · updated {wibShortDateTime(data.fetchedAt)}</span>}
          {address && <button className="btn btn-sm" type="button" onClick={retry} disabled={state.status === "loading"}>Refresh</button>}
        </div>
      </div>
      <div className="workspace-panel-body">
        <ActivityStateBlock address={address} state={state} retry={retry} canSignIn={canSignIn} onSignIn={onSignIn} />
        {data && data.items.length > 0 && <p className={styles.footnote}>
          Wallet <span className="mono">{data.address.slice(0, 4)}…{data.address.slice(-4)}</span>.
          {data.error ? ` Last refresh issue: ${data.error.message}` : ""}
        </p>}
      </div>
    </section>
  </div>;
}
