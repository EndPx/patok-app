"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent, type SVGProps } from "react";
import { ActivityView } from "@/components/ActivityView";
import { ApprovalsView } from "@/components/ApprovalsView";
import { CryptoView } from "@/components/CryptoView";
import { MarketView, type CreateReviewValues } from "@/components/MarketView";
import { ReviewView } from "@/components/ReviewView";
import { ReceiptEmpty } from "@/components/ReceiptEmpty";
import { StocksView } from "@/components/StocksView";
import { WorkspaceHome } from "@/components/WorkspaceHome";
import {
  ActivityIcon,
  AgentIcon,
  CheckIcon,
  MarketsIcon,
  MoonIcon,
  OverviewIcon,
  PrivateMarketsIcon,
  SunIcon,
  WalletIcon,
} from "@/components/stockpilot-icons";
import { ASSETS, type AssetSymbol } from "@/lib/domain/assets";
import { parseDecimalToAtomic } from "@/lib/domain/atomic";
import { workspaceHref, type WorkspaceTab } from "@/lib/domain/workspace-tabs";
import type { RangeKey } from "@/lib/domain/schemas";
import type { MarketSnapshot } from "@/lib/server/market-service";
import type { ReviewDto } from "@/lib/server/review-service";
import type { buildReviewOpenUiProgram } from "@/lib/openui/program";

import { AgentSetup, PatokMark, WorkspaceSignIn } from "./workspace-overview";
import { WalletPanel } from "./wallet/wallet-panel";
import { useWalletSession } from "./wallet/wallet-provider";
import styles from "./workspace.module.css";

type Tab = WorkspaceTab;
type IconComponent = (props: SVGProps<SVGSVGElement>) => React.ReactNode;

const menus: Array<{ tab: Tab; label: string; Icon: IconComponent }> = [
  { tab: "overview", label: "Overview", Icon: OverviewIcon },
  { tab: "wallet", label: "Wallet", Icon: WalletIcon },
  { tab: "agents", label: "Agents", Icon: AgentIcon },
  { tab: "approvals", label: "Approvals", Icon: CheckIcon },
  { tab: "activity", label: "Activity", Icon: ActivityIcon },
  { tab: "crypto", label: "Crypto", Icon: MarketsIcon },
  { tab: "stocks", label: "Stocks", Icon: PrivateMarketsIcon },
];

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message ?? "Request failed.");
  return data as T;
}

export function Cockpit({ initialAsset, initialRange, initialReview, initialTab, initialCoin }: {
  initialAsset: AssetSymbol;
  initialRange: RangeKey;
  initialReview?: string;
  initialTab: Tab;
  initialCoin?: string | null;
}) {
  const router = useRouter();
  const { ready, authenticated, address, logout } = useWalletSession();
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [signOutError, setSignOutError] = useState(false);
  const [tab, setTab] = useState<Tab>(initialReview ? "review" : initialTab);
  const [coin, setCoin] = useState<string | null>(initialCoin ?? null);
  const [asset, setAsset] = useState(initialAsset);
  const [range, setRange] = useState(initialRange);
  const [retry, setRetry] = useState(0);
  const [market, setMarket] = useState<MarketSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [marketError, setMarketError] = useState<string | null>(null);
  const [review, setReview] = useState<ReviewDto | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"create" | "refresh" | "update" | null>(null);
  const [now, setNow] = useState(0);
  const [layout, setLayout] = useState<string | null>(null);
  const [layoutError, setLayoutError] = useState<string | null>(null);
  const [layoutLoading, setLayoutLoading] = useState(false);

  useEffect(() => {
    let stored: string | null = null;
    try { stored = window.localStorage.getItem("patok-theme"); } catch { /* storage unavailable */ }
    const next = stored === "light" ? "light" : "dark";
    setTheme(next);
    document.documentElement.dataset.theme = next;
  }, []);

  function toggleTheme() {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.dataset.theme = next;
    try { window.localStorage.setItem("patok-theme", next); } catch { /* storage unavailable */ }
  }

  function navigate(next: Tab) {
    setTab(next);
    if (next !== "crypto") setCoin(null);
    const href = workspaceHref(next, {
      coin: next === "crypto" ? coin : null,
      asset: next === "market" ? asset : undefined,
      range: next === "market" ? range : undefined,
    });
    router.replace(href, { scroll: false });
  }

  function selectCoin(next: string | null) {
    setCoin(next);
    router.replace(workspaceHref("crypto", { coin: next }), { scroll: false });
  }

  useEffect(() => {
    if (tab !== "market") return;
    const controller = new AbortController();
    setLoading(true);
    setMarketError(null);
    request<MarketSnapshot>(`/api/market?asset=${asset}&range=${range}`, { signal: controller.signal })
      .then(setMarket)
      .catch((error: Error) => { if (!controller.signal.aborted) setMarketError(error.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [asset, range, retry, tab]);

  useEffect(() => {
    if (!initialReview) return;
    const controller = new AbortController();
    request<ReviewDto>(`/api/reviews/${encodeURIComponent(initialReview)}`, { signal: controller.signal })
      .then(setReview)
      .catch((error: Error) => { if (!controller.signal.aborted) setReviewError(error.message); });
    return () => controller.abort();
  }, [initialReview]);

  useEffect(() => {
    if (!review) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [review]);

  useEffect(() => {
    if (!review) return;
    const controller = new AbortController();
    setLayout(null);
    setLayoutError(null);
    setLayoutLoading(true);
    request<ReturnType<typeof buildReviewOpenUiProgram>>(`/api/views/${review.id}/layout`, { signal: controller.signal })
      .then((data) => setLayout(data.program))
      .catch((error: Error) => { if (!controller.signal.aborted) setLayoutError(error.message); })
      .finally(() => { if (!controller.signal.aborted) setLayoutLoading(false); });
    return () => controller.abort();
  }, [review]);

  async function submit(mode: "create" | "refresh" | "update", body?: object) {
    setBusy(mode);
    setReviewError(null);
    try {
      const base = mode === "create" ? "/api/reviews" : `/api/reviews/${review?.id}`;
      const next = await request<ReviewDto>(mode === "refresh" ? `${base}/quotes` : base, {
        method: mode === "update" ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body ?? {}),
      });
      setReview(next);
      navigate("review");
      return null;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Quote request failed.";
      setReviewError(message);
      return message;
    } finally {
      setBusy(null);
    }
  }

  function create(values: Pick<CreateReviewValues, "amountAtomic" | "minOutAtomic">) {
    return submit("create", { ...values, inputMint: ASSETS.SOL.mint, outputMint: ASSETS.USDC.mint });
  }

  async function createFromForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    try {
      await create({
        amountAtomic: parseDecimalToAtomic(String(data.get("amount")), ASSETS.SOL.decimals).toString(),
        minOutAtomic: parseDecimalToAtomic(String(data.get("minimum")), ASSETS.USDC.decimals).toString(),
      });
    } catch (error) {
      setReviewError(error instanceof Error ? error.message : "Invalid amount.");
    }
  }

  if (tab === "overview" && ready && !authenticated) return <WorkspaceSignIn />;

  return <div className={`app-page ${styles.app}`}>
    <a className="workspace-skip" href="#workspace-content">Skip to content</a>
    <aside className={`workspace-sidebar ${styles.sidebar}`}>
      <div className="workspace-brand-row">
        <div className="workspace-brand">
          <Link className="brand workspace-identity" href="/"><PatokMark /> PATOK</Link>
        </div>
        <button className="theme-toggle" type="button" onClick={toggleTheme}
          aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
          title={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}>
          <span className={styles.themeToggleIcon} aria-hidden="true">
            {theme === "dark" ? <SunIcon className={styles.themeIcon} /> : <MoonIcon className={styles.themeIcon} />}
          </span>
          <span>{theme === "dark" ? "Light" : "Dark"}</span>
        </button>
      </div>
      <nav className={styles.rail} aria-label="Workspace navigation">
        {menus.map(({ tab: item, label, Icon }) => {
          const active = tab === item || (item === "approvals" && tab === "review");
          return (
            <button key={item} className={`rail-item ${styles.railItem}`} type="button"
              aria-pressed={active} onClick={() => navigate(item)}>
              <span className={styles.navIcon} aria-hidden="true"><Icon /></span>
              <span className={styles.navLabel}>{label}</span>
            </button>
          );
        })}
      </nav>
      <div className="workspace-sidebar-footer">
        <span className="chip">Read-only</span>
        <Link className="workspace-connect" href="/apps/wallet">Wallet</Link>
        {authenticated ? <>
          {address && <span className="workspace-account-address">{address.slice(0, 4)}…{address.slice(-4)}</span>}
          <button className="workspace-connect workspace-text-button" type="button"
            onClick={() => void logout().then(() => navigate("overview")).catch(() => setSignOutError(true))}>Sign out</button>
          {signOutError && <p role="alert">Sign-out failed. Try again.</p>}
        </> : <button className="workspace-connect workspace-text-button" type="button" onClick={() => navigate("overview")}>Sign in</button>}
      </div>
    </aside>
    <header className="app-topbar">
      <div className="app-topbar-inner">
        <Link className="brand workspace-identity" href="/"><PatokMark /> PATOK</Link>
        <div className="app-topbar-actions">
          <Link className="link" href="/apps/wallet">Wallet</Link>
          <Link className="link" href="/#connect">Connect agent <span aria-hidden="true">↗</span></Link>
        </div>
      </div>
    </header>
    <main className={`app-main ${styles.main}`} id="workspace-content" tabIndex={-1}>
        <div className="view">
          {tab === "overview" && (ready && authenticated
            ? <WorkspaceHome review={review} onReview={() => navigate("review")}
                onAgents={() => navigate("agents")} onActivity={() => navigate("activity")} />
            : <p role="status">Loading your workspace…</p>)}
          {tab === "wallet" && <div>
            <header className="view-head">
              <div>
                <h1 className="view-title">Wallet</h1>
                <p className="view-sub">Your embedded Solana wallet on mainnet.</p>
              </div>
              <span className="attribution">Read-only · Privy embedded wallet</span>
            </header>
            <section className="overview-card wallet-card" aria-label="Solana wallet">
              <WalletPanel />
            </section>
          </div>}
          {tab === "agents" && <AgentSetup />}
          {tab === "approvals" && <ApprovalsView review={review} reviewError={reviewError}
            onOpenReview={() => navigate("review")} />}
          {tab === "activity" && <ActivityView address={address} canSignIn={ready && !authenticated}
            onSignIn={() => navigate("overview")} />}
          {tab === "crypto" && <CryptoView coin={coin} onCoinChange={selectCoin} />}
          {tab === "stocks" && <StocksView />}
          {tab === "market" && <MarketView snapshot={market?.asset === asset && market.range === range ? market : null}
            range={range} asset={asset} loading={loading} error={marketError} onRetry={() => setRetry((n) => n + 1)}
            onRangeChange={setRange} onAssetChange={setAsset} onCreateReview={create} creating={busy === "create"} />}
          {tab === "review" && (review ? <ReviewView review={review} now={now || Date.parse(review.latest.capturedAt)}
            refreshing={busy === "refresh"} updatingPolicy={busy === "update"} error={reviewError}
            onRefresh={() => void submit("refresh")} onUpdateMin={(minOutAtomic) => submit("update", { minOutAtomic })}
            layoutProgram={layout} layoutError={layoutError} layoutLoading={layoutLoading}
            onOpenUiRefresh={() => void submit("refresh")} /> : <section>
            <h1 className="view-title">Review Quote</h1>
            <p>Request an indicative SOL → USDC quote and compare its minimum output with yours.</p>
            <form className="direct-review" onSubmit={createFromForm}>
              <label>SOL amount<input name="amount" inputMode="decimal" defaultValue="0.1" required /></label>
              <label>Minimum USDC<input name="minimum" inputMode="decimal" defaultValue="5.45" required /></label>
              <button className="btn btn-primary" disabled={busy !== null}>Review quote</button>
            </form>
            {reviewError && <p role="alert" className="banner banner-error">{reviewError}</p>}
          </section>)}
          {tab === "receipts" && <ReceiptEmpty />}
        </div>
    </main>
  </div>;
}
