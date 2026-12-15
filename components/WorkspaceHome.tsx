"use client";

// Overview and previews from EndPx/stockpilot at 147342a. See LICENSE.stockpilot.
import { usePrivy } from "@privy-io/react-auth";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { useAgentConnections } from "@/app/apps/workspace-overview";
import { useWalletSession } from "@/app/apps/wallet/wallet-provider";
import { wibDateTime } from "@/lib/client/format";
import { workspaceHref } from "@/lib/domain/workspace-tabs";
import { useSolanaActivity } from "./ActivityView";
import { WalletIcon } from "./stockpilot-icons";

export type ActivityDay = { date: string; activityCount: number };
const weekdayFormatter = new Intl.DateTimeFormat("en", { weekday: "short", timeZone: "UTC" });
const dateFormatter = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

function dayLabel(date: string): string {
  return weekdayFormatter.format(new Date(`${date}T12:00:00Z`));
}

export function ActivityWeekChart({ week, scope }: { week: ActivityDay[]; scope: string }) {
  const [hoveredDate, setHoveredDate] = useState<string | null>(null);
  const [focusedDate, setFocusedDate] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const total = week.reduce((sum, day) => sum + day.activityCount, 0);
  const maximum = Math.max(1, ...week.map((day) => day.activityCount));
  const activeDate = hoveredDate ?? focusedDate ?? selectedDate;
  const activeDay = week.find((day) => day.date === activeDate);
  const activeCount = activeDay ? activeDay.activityCount : 0;
  return <div className="activity-week">
    <div className="activity-week-head">
      <p className="activity-week-count"><strong>{total}</strong><span>transactions shown in 7 days · UTC</span></p>
      {total > 0 && <div className="activity-week-inspect" aria-hidden="true">
        {activeDay ? <>
          <span>{dateFormatter.format(new Date(`${activeDay.date}T12:00:00Z`))} · UTC</span>
          <strong>{activeCount} {activeCount === 1 ? "transaction" : "transactions"}</strong>
        </> : <><span>Daily breakdown</span><small>Hover, focus, or tap a day</small></>}
      </div>}
    </div>
    {total === 0 ? <p className="activity-week-empty">No dated transactions in this window.</p> : <>
    <ol className="activity-week-bars" aria-label="Activity by UTC day">
      {week.map((day, index) => {
        const count = day.activityCount;
        return <li key={day.date}>
          <button type="button" className={`activity-week-hit${activeDate === day.date ? " is-active" : ""}`}
            aria-label={`${day.date} UTC: ${count} ${count === 1 ? "transaction" : "transactions"}`}
            aria-pressed={selectedDate === day.date}
            onPointerEnter={(event) => { if (event.pointerType !== "touch") setHoveredDate(day.date); }}
            onPointerLeave={() => setHoveredDate(null)}
            onFocus={() => { setHoveredDate(null); setFocusedDate(day.date); }}
            onBlur={() => setFocusedDate(null)}
            onClick={() => setSelectedDate(day.date)}>
            <span className="activity-week-track" aria-hidden="true">
              {count > 0 && <span className="activity-week-bar" style={{ height: `${Math.max(10, count / maximum * 100)}%` }}>
                {day.activityCount > 0 && <span className="activity-week-general" style={{ flexGrow: day.activityCount }} />}
              </span>}
            </span>
            <span className="activity-week-day" aria-hidden="true">{index === week.length - 1 ? "Today" : dayLabel(day.date)}</span>
            <span className="activity-week-mobile-count" aria-hidden="true">{count}</span>
          </button>
        </li>;
      })}
    </ol>
    <div className="activity-week-legend"><span><i className="activity-legend-general" aria-hidden="true" />Finalized transactions</span>
      <p className="activity-week-scope">{scope}</p>
    </div>
    </>}
    {total === 0 && <p className="activity-week-scope">{scope}</p>}
  </div>;
}


function ActivityPreview({ address }: { address: string }) {
  const { state, retry } = useSolanaActivity(address);
  const [retried, setRetried] = useState(false);
  let chart: ReactNode;
  if (state.status === "ready" && state.data.address === address) {
    const { data } = state;
    const today = new Date(data.asOf);
    today.setUTCHours(0, 0, 0, 0);
    const week = Array.from({ length: 7 }, (_, index) => ({
      date: new Date(today.getTime() - (6 - index) * 86_400_000).toISOString().slice(0, 10),
      activityCount: 0,
    }));
    const seen = new Set<string>();
    let undated = 0;
    for (const item of data.items) {
      if (seen.has(item.signature)) continue;
      seen.add(item.signature);
      if (!item.blockTimeIso) {
        undated++;
        continue;
      }
      const day = week.find(({ date }) => date === item.blockTimeIso?.slice(0, 10));
      if (day) day.activityCount++;
    }
    const scope = [
      "Recent wallet signatures only",
      undated > 0 && `${undated} without a timestamp`,
      data.stale && `Cached · ${wibDateTime(data.fetchedAt)}`,
    ].filter(Boolean).join(" · ");
    chart = <ActivityWeekChart week={week} scope={scope} />;
  } else if (state.status === "error") {
    chart = <div className="activity-preview-state" role="alert"><p>Could not load wallet activity.</p>
      {!retried && <button type="button" className="secondary-button" onClick={() => { setRetried(true); retry(); }}>Try again</button>}
    </div>;
  } else {
    chart = <div className="activity-preview-state" role="status">Loading wallet activity…</div>;
  }
  return <section className="surface activity-preview" aria-labelledby="activity-preview-heading">
    <div className="surface-header">
      <h2 id="activity-preview-heading">Activity</h2>
      <Link href={workspaceHref("activity")} className="text-link">View all <span aria-hidden="true">↗</span></Link>
    </div>
    {chart}
  </section>;
}

function AgentMark({ name }: { name: string }) {
  const host = name.match(/\b(codex|claude|opencode)\b/i)?.[0].toLowerCase();
  return host ? <span className={`agent-host-mark agent-host-mark-${host}`} aria-hidden="true">
    <Image src={`/agents/${host}.png`} width={38} height={38} alt="" />
  </span> : <span className="agent-host-mark agent-host-mark-generic" aria-hidden="true">AI</span>;
}
export function AgentsPreviewList({ active }: { active: { id: string; name: string; lastUsedAt: string }[] }) {
  return <div className="agents-preview-content"><p className="agents-preview-count">{active.length} {active.length === 1 ? "OAuth connection" : "OAuth connections"}</p><ul>
    {active.slice(0, 3).map((client) => <li key={client.id}><Link href={workspaceHref("agents")}>
      <AgentMark name={client.name} />
      <span className="agents-preview-identity"><strong>{client.name}</strong><small>OAuth · {client.lastUsedAt ? `Last used ${wibDateTime(client.lastUsedAt)}` : "Not used yet"}</small></span>
      <span className="agents-preview-arrow" aria-hidden="true">↗</span>
    </Link></li>)}
  </ul></div>;
}


function AgentsPreview() {
  const { user, getAccessToken } = usePrivy();
  return <OAuthPreview key={user?.id} getAccessToken={getAccessToken} />;
}

function OAuthPreview({ getAccessToken }: { getAccessToken: () => Promise<string | null> }) {
  const { agents, loadError, retry } = useAgentConnections(getAccessToken);
  const active = agents?.connections ?? [];
  return <section className="surface agents-preview" aria-labelledby="agents-preview-heading">
    <div className="surface-header"><h2 id="agents-preview-heading">Agents</h2><Link href={workspaceHref("agents")} className="text-link">View all <span aria-hidden="true">↗</span></Link></div>
    {loadError ? <div className="agents-preview-state" role="alert"><p>{loadError}</p>{retry && <button type="button" className="secondary-button" onClick={retry}>Try again</button>}</div>
      : !agents ? <div className="agents-preview-state" role="status">Loading OAuth connections…</div>
        : active.length === 0 ? <div className="agents-preview-state"><p>{agents.enabled ? "No OAuth connections yet." : "OAuth setup is unavailable."}</p><Link href={workspaceHref("agents")} className="secondary-button">Agent setup</Link></div>
          : <AgentsPreviewList active={active} />}
  </section>;
}
type BalanceState = { kind: "loading" } | { kind: "ready"; sol: string } | { kind: "error"; message: string };

export function WalletOverviewCard({ address, balance, retry }: { address: string; balance: BalanceState; retry?: () => void }) {
  return <section className="surface wallet-overview" aria-labelledby="wallet-overview-heading">
    <div className="surface-header"><h2 id="wallet-overview-heading">Wallet</h2><Link href="/apps/wallet" className="text-link">View wallet <span aria-hidden="true">↗</span></Link></div>
    {balance.kind === "ready" ? <div className="wallet-overview-value"><strong>{balance.sol} SOL</strong><span>SOL balance · finalized</span></div>
      : balance.kind === "loading" ? <div className="wallet-overview-value" role="status"><span>Loading SOL balance…</span></div>
        : <div className="wallet-overview-value" role="alert"><span>{balance.message}</span>{retry && <button type="button" className="secondary-button" onClick={retry}>Try again</button>}</div>}
    <div className="wallet-overview-identity"><span className="wallet-overview-icon" aria-hidden="true"><WalletIcon /></span><div><strong>Solana wallet</strong><span>Privy · mainnet</span><code>{address}</code></div></div>
  </section>;
}

function WalletOverview({ address }: { address: string }) {
  const [balance, setBalance] = useState<BalanceState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/solana/balance?address=${encodeURIComponent(address)}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const data = await response.json() as { address: string; sol: string };
        if (data.address !== address || typeof data.sol !== "string") throw new Error();
        if (!controller.signal.aborted) setBalance({ kind: "ready", sol: data.sol });
      })
      .catch(() => {
        if (!controller.signal.aborted) setBalance({ kind: "error", message: "Could not load SOL balance." });
      });
    return () => controller.abort();
  }, [address, attempt]);
  const retry = attempt === 0 ? () => { setBalance({ kind: "loading" }); setAttempt(1); } : undefined;
  return <WalletOverviewCard address={address} balance={balance} retry={retry} />;
}

export function WorkspaceHome({ onReview }: { onReview?: () => void }) {
  const { address } = useWalletSession();
  return (
    <div className="dashboard-stack">
      <header className="app-page-header"><div><h1 className="page-title">Overview</h1><p className="page-description">Wallet balances, agents, and recent transactions.</p></div>{onReview && <button type="button" className="secondary-button" onClick={onReview}>Open quote review</button>}</header>
      <div className="overview-panels">
        {address ? <ActivityPreview key={address} address={address} /> : <section className="surface activity-preview">
          <div className="surface-header"><h2>Activity</h2></div>
          <div className="activity-preview-state" role="status">Waiting for your Solana wallet…</div>
        </section>}
        <AgentsPreview />
      </div>
      {address && <WalletOverview key={address} address={address} />}
    </div>
  );
}
