"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { ArrowLeft, ExternalLink, RefreshCw } from "lucide-react";
import { action, createLibrary, defineAction, defineComponent, useTriggerAction } from "@openuidev/react-lang";
import { z } from "zod/v4";
import {
  activityDirectionLabels,
  activityKindLabels,
  activityStatusLabels,
  defaultActivityFilters,
  filterActivityItems,
  formatActivityAmount,
  formatActivityLamports,
  solanaExplorerTxUrl,
  type ActivityDirectionFilter,
  type ActivityFilters,
  type ActivityItem,
  type ActivityKindFilter,
  type ActivitySnapshot,
  type ActivityStatusFilter,
} from "@/lib/domain/activity";

export type ActivityContextValue = {
  snapshot: ActivitySnapshot | null;
  refreshing: boolean;
};

export const ActivityContext = createContext<ActivityContextValue>({
  snapshot: null,
  refreshing: false,
});

const KIND_ORDER: ActivityItem["kind"][] = ["sol", "spl-token", "unknown"];
const DIRECTION_ORDER: ActivityItem["direction"][] = ["in", "out", "neutral", "unknown"];
const STATUS_ORDER: ActivityItem["status"][] = ["success", "failed"];

function formatUtcTime(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return null;
  return date.toLocaleString("en-GB", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).replace(",", "") + " UTC";
}

function formatAge(seconds: number | null): string | null {
  if (seconds === null) return null;
  if (seconds < 60) return seconds + "s";
  if (seconds < 3600) return Math.floor(seconds / 60) + "m";
  if (seconds < 86_400) return Math.floor(seconds / 3600) + "h";
  return Math.floor(seconds / 86_400) + "d";
}

function shortSignature(signature: string): string {
  return signature.length > 18 ? signature.slice(0, 9) + "." + signature.slice(-7) : signature;
}

function activityType(item: ActivityItem): string {
  if (item.kind === "unknown") {
    return item.status === "failed" ? "Failed transaction" : "Onchain transaction";
  }
  const verb = item.direction === "in" ? "Received" : item.direction === "out" ? "Sent" : "Moved";
  return verb + " " + (item.assetSymbol ?? "asset");
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export const RefreshActivityAction = defineAction({
  name: "RefreshActivity",
  description: "Reload finalized activity for the same public Solana address.",
  params: z.object({
    address: z.string().describe("Public Solana address to refresh."),
  }),
});

export const OpenActivityLinkAction = defineAction({
  name: "OpenActivityLink",
  description: "Open a finalized transaction in Solana Explorer.",
  params: z.object({
    url: z.string().describe("Validated Solana Explorer transaction URL."),
  }),
});

export const ActivityCard = defineComponent({
  name: "ActivityCard",
  description: "Recent finalized Solana activity with provenance, filters, transaction detail and explorer link.",
  props: z.object({
    refresh: action(),
  }),
  component: ({ props }) => {
    const context = useContext(ActivityContext);
    const snapshot = context.snapshot;
    const trigger = useTriggerAction();
    const [filters, setFilters] = useState<ActivityFilters>(defaultActivityFilters);
    const [selectedSignature, setSelectedSignature] = useState<string | null>(null);
    const [showAll, setShowAll] = useState(false);
    const backRef = useRef<HTMLButtonElement>(null);
    const rowButtons = useRef(new Map<string, HTMLButtonElement>());
    const restoreFocus = useRef<string | null>(null);

    const items = snapshot?.items ?? [];

    useEffect(() => {
      if (!snapshot) return;
      setFilters((current) => {
        const next = { ...current };
        let changed = false;
        if (current.kind !== "all" && !snapshot.items.some((item) => item.kind === current.kind)) {
          next.kind = "all";
          changed = true;
        }
        if (current.direction !== "all" && !snapshot.items.some((item) => item.direction === current.direction)) {
          next.direction = "all";
          changed = true;
        }
        if (current.status !== "all" && !snapshot.items.some((item) => item.status === current.status)) {
          next.status = "all";
          changed = true;
        }
        return changed ? next : current;
      });
    }, [snapshot]);

    useEffect(() => {
      if (selectedSignature !== null) {
        const frame = requestAnimationFrame(() => backRef.current?.focus());
        return () => cancelAnimationFrame(frame);
      }
      const id = restoreFocus.current;
      if (!id) return;
      restoreFocus.current = null;
      const frame = requestAnimationFrame(() => rowButtons.current.get(id)?.focus());
      return () => cancelAnimationFrame(frame);
    }, [selectedSignature]);

    const filtered = useMemo(() => filterActivityItems(items, filters), [items, filters]);
    const presentKinds = useMemo(() => KIND_ORDER.filter((kind) => items.some((item) => item.kind === kind)), [items]);
    const presentDirections = useMemo(
      () => DIRECTION_ORDER.filter((direction) => items.some((item) => item.direction === direction)),
      [items],
    );
    const presentStatuses = useMemo(
      () => STATUS_ORDER.filter((status) => items.some((item) => item.status === status)),
      [items],
    );
    const activeFilter = filters.kind !== "all" || filters.direction !== "all" || filters.status !== "all";

    function backToList() {
      restoreFocus.current = selectedSignature;
      setSelectedSignature(null);
    }

    function openLink(event: ReactMouseEvent<HTMLAnchorElement>, url: string) {
      event.preventDefault();
      void trigger("Open transaction in Solana Explorer", undefined, {
        steps: [{ type: "custom_action", name: "OpenActivityLink", params: { url } }],
      });
    }

    if (!snapshot) {
      return (
        <section className="market-card activity-card" aria-label="Recent finalized activity" data-openui-component="ActivityCard">
          <p className="status">Activity data is unavailable. Refresh the tool and try again.</p>
        </section>
      );
    }

    const selected = selectedSignature ? items.find((item) => item.signature === selectedSignature) ?? null : null;
    const updatedTime = formatUtcTime(snapshot.fetchedAt);
    const age = formatAge(snapshot.ageSeconds);

    const provenance = (
      <footer className="explorer-provenance activity-provenance">
        <p>
          <strong>Source</strong> {snapshot.source} <code title={snapshot.endpoint}>{snapshot.endpoint}</code>{" "}
          · {snapshot.cluster} · {snapshot.commitment}
        </p>
        <p className="activity-address-line">
          <strong>Wallet</strong> <code title={snapshot.address}>{snapshot.address}</code>
        </p>
        <p>
          <strong>Updated</strong>{" "}
          {snapshot.fetchedAt && updatedTime
            ? <time dateTime={snapshot.fetchedAt}>{updatedTime}</time>
            : "time unavailable"}
          {age && <> · {age} old</>}
          {" · "}{snapshot.stale ? "cached data" : "fresh"}
        </p>
        {snapshot.error && (
          <p className="activity-provenance-error">
            <strong>Last refresh issue</strong> {snapshot.error.code}: {snapshot.error.message}
            {snapshot.error.retryAfterSeconds ? ` Retry in about ${snapshot.error.retryAfterSeconds}s.` : ""}
          </p>
        )}
      </footer>
    );

    if (selectedSignature !== null) {
      const explorerUrl = selected ? solanaExplorerTxUrl(selected.signature, snapshot.cluster) : null;
      return (
        <section
          className="market-card activity-card"
          aria-label="Finalized transaction details"
          aria-busy={context.refreshing}
          data-openui-component="ActivityCard"
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              backToList();
            }
          }}
        >
          <button ref={backRef} type="button" className="explorer-back" onClick={backToList}>
            <ArrowLeft size={15} aria-hidden="true" /> Back to activity
          </button>
          {selected ? (
            <>
              <header className="activity-detail-head">
                <div>
                  <h2>Transaction details</h2>
                  <p>{activityType(selected)} · {snapshot.cluster} · {snapshot.commitment}</p>
                </div>
                <span className={`activity-badge activity-status-${selected.status}`}>
                  {selected.status === "success" ? "Finalized" : "Failed"}
                </span>
              </header>
              {!selected.detailAvailable && (
                <p className="explorer-warning" role="status">
                  Transaction detail is partially unavailable{selected.detailError ? `: ${selected.detailError}` : "."}
                </p>
              )}
              <dl className="explorer-facts activity-facts">
                <Fact label="Signature">
                  <code className="activity-hash">{selected.signature}</code>
                </Fact>
                <Fact label="Status">{selected.status === "success" ? "Finalized" : "Failed"}</Fact>
                <Fact label="Direction">{activityDirectionLabels[selected.direction]}</Fact>
                <Fact label="Type">{activityKindLabels[selected.kind]}</Fact>
                <Fact label="Amount">{formatActivityAmount(selected.amountAtomic, selected.decimals, selected.assetSymbol)}</Fact>
                <Fact label="Lamport change">{formatActivityLamports(selected.lamportsDelta)}</Fact>
                <Fact label="Slot">{selected.slot === null ? "Unavailable" : selected.slot}</Fact>
                <Fact label="Block time">
                  {selected.blockTimeIso && formatUtcTime(selected.blockTimeIso)
                    ? <time dateTime={selected.blockTimeIso}>{formatUtcTime(selected.blockTimeIso)}</time>
                    : "Unavailable"}
                </Fact>
                <Fact label="Detail">
                  {selected.detailAvailable ? "Parsed transaction detail available" : "Unavailable"}
                </Fact>
              </dl>
              {selected.detailError && (
                <p className="status app-error" role="alert">Detail issue: {selected.detailError}</p>
              )}
              {explorerUrl && (
                <div className="activity-detail-actions">
                  <a
                    className="mcp-button activity-explorer-link"
                    href={explorerUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                    onClick={(event) => openLink(event, explorerUrl)}
                    aria-label={"Open transaction " + selected.signature + " in Solana Explorer"}
                  >
                    Open in Solana Explorer <ExternalLink size={14} aria-hidden="true" />
                  </a>
                  <p>Solana Explorer · cluster {snapshot.cluster} · read-only</p>
                </div>
              )}
            </>
          ) : (
            <div className="activity-detail-missing">
              <h2>Transaction no longer listed</h2>
              <p className="status" role="status">
                This finalized transaction is not in the latest activity response. Return to the list to refresh.
              </p>
            </div>
          )}
          {provenance}
        </section>
      );
    }

    const visible = showAll || activeFilter ? filtered : filtered.slice(0, 6);
    const countText = items.length === 0
      ? "No finalized transactions found"
      : "Showing " + visible.length + " of " + items.length +
        (activeFilter ? " finalized transactions (filtered)" : " finalized transactions");

    return (
      <section
        className="market-card activity-card"
        aria-label="Recent finalized activity"
        aria-busy={context.refreshing}
        data-openui-component="ActivityCard"
      >
        <header className="activity-head">
          <div>
            <h2>Recent finalized activity</h2>
            <p>
              <code title={snapshot.address}>{snapshot.address.slice(0, 6)}.{snapshot.address.slice(-6)}</code>{" "}
              · Solana mainnet · finalized
            </p>
            <strong>{snapshot.count} {snapshot.count === 1 ? "transaction" : "transactions"}</strong>
          </div>
          <button
            className="mcp-button"
            type="button"
            onClick={() => trigger("Refresh finalized activity", undefined, props.refresh)}
          >
            <RefreshCw size={14} aria-hidden="true" /> Refresh activity
          </button>
        </header>

        {context.refreshing && (
          <p className="status" role="status">Refreshing finalized activity. Previous results remain visible.</p>
        )}
        {snapshot.error && (
          <p className="explorer-warning" role="status">
            {snapshot.stale ? "Showing cached finalized activity. " : "Activity refresh issue: "}
            {snapshot.error.message}
            {snapshot.error.retryAfterSeconds ? ` Retry in about ${snapshot.error.retryAfterSeconds}s.` : ""}
          </p>
        )}

        {items.length === 0 ? (
          <div className="explorer-empty activity-empty">
            <p className="status">No finalized transactions found for this public Solana address.</p>
            <button
              type="button"
              className="mcp-button"
              onClick={() => trigger("Refresh finalized activity", undefined, props.refresh)}
            >
              Check again
            </button>
          </div>
        ) : (
          <>
            <div className="activity-toolbar" role="group" aria-label="Filter finalized activity">
              <label className="activity-filter">
                <span>Type</span>
                <select
                  value={filters.kind}
                  onChange={(event) => setFilters((current) => ({
                    ...current,
                    kind: event.target.value as ActivityKindFilter,
                  }))}
                >
                  <option value="all">{activityKindLabels.all}</option>
                  {presentKinds.map((kind) => (
                    <option key={kind} value={kind}>{activityKindLabels[kind]}</option>
                  ))}
                </select>
              </label>
              <label className="activity-filter">
                <span>Direction</span>
                <select
                  value={filters.direction}
                  onChange={(event) => setFilters((current) => ({
                    ...current,
                    direction: event.target.value as ActivityDirectionFilter,
                  }))}
                >
                  <option value="all">{activityDirectionLabels.all}</option>
                  {presentDirections.map((direction) => (
                    <option key={direction} value={direction}>{activityDirectionLabels[direction]}</option>
                  ))}
                </select>
              </label>
              <label className="activity-filter">
                <span>Status</span>
                <select
                  value={filters.status}
                  onChange={(event) => setFilters((current) => ({
                    ...current,
                    status: event.target.value as ActivityStatusFilter,
                  }))}
                >
                  <option value="all">{activityStatusLabels.all}</option>
                  {presentStatuses.map((status) => (
                    <option key={status} value={status}>{activityStatusLabels[status]}</option>
                  ))}
                </select>
              </label>
              {activeFilter && (
                <button
                  type="button"
                  className="explorer-clear"
                  onClick={() => setFilters(defaultActivityFilters)}
                >
                  Clear filters
                </button>
              )}
            </div>

            <p className="status explorer-count" role="status" aria-live="polite">{countText}</p>

            {filtered.length === 0 ? (
              <div className="explorer-empty activity-empty">
                <p className="status">No finalized transactions match the selected filters.</p>
                <button type="button" className="mcp-button" onClick={() => setFilters(defaultActivityFilters)}>
                  Clear filters
                </button>
              </div>
            ) : (
              <ul className="activity-list" aria-label="Finalized transactions">
                {visible.map((item) => (
                  <li key={item.signature}>
                    <button
                      type="button"
                      className="activity-row"
                      ref={(node) => {
                        if (node) rowButtons.current.set(item.signature, node);
                        else rowButtons.current.delete(item.signature);
                      }}
                      onClick={() => setSelectedSignature(item.signature)}
                      aria-label={
                        "View transaction details for " + activityType(item) + ", " +
                        formatActivityAmount(item.amountAtomic, item.decimals, item.assetSymbol) + ", " +
                        (item.status === "success" ? "finalized" : "failed")
                      }
                    >
                      <span className="activity-row-main">
                        <strong>{activityType(item)}</strong>
                        <code title={item.signature}>{shortSignature(item.signature)}</code>
                      </span>
                      <span className="activity-row-meta">
                        <time dateTime={item.blockTimeIso ?? undefined}>
                          {formatUtcTime(item.blockTimeIso) ?? "Time unavailable"}
                        </time>
                        {!item.detailAvailable && <small title={item.detailError ?? undefined}>detail unavailable</small>}
                      </span>
                      <span className="activity-row-amount">
                        <strong>{formatActivityAmount(item.amountAtomic, item.decimals, item.assetSymbol)}</strong>
                        <span className={`activity-badge activity-status-${item.status}`}>
                          {item.status === "success" ? "Finalized" : "Failed"}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {filtered.length > 6 && (
              <button type="button" className="mcp-button activity-toggle" onClick={() => setShowAll((value) => !value)}>
                {showAll ? "Show fewer transactions" : "Show all " + filtered.length + " transactions"}
              </button>
            )}
          </>
        )}

        {provenance}
      </section>
    );
  },
});

export const activityOpenUiLibrary = createLibrary({
  root: "ActivityCard",
  components: [ActivityCard],
  actions: [RefreshActivityAction, OpenActivityLinkAction],
});
