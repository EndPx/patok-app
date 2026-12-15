import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { createRoot } from "react-dom/client";
import { App, applyDocumentTheme } from "@modelcontextprotocol/ext-apps";
import { Renderer } from "@openuidev/react-lang";
import { MarketPoints, marketOpenUiLibrary } from "./MarketLibrary";
import { DashboardContext, homeOpenUiLibrary, type DashboardPanel } from "./HomeLibrary";
import { dataOpenUiLibrary } from "./DataLibrary";
import { patokOpenUiLibrary } from "./PatokLibrary";

type MarketPoint = { t: number; p: number };
type WatchAsset = { symbol: "SOL" | "JUP" | "USDC"; price: number | null; change: number | null; stale: boolean };
type DashboardView = { program: string; wallet: string | null; receipts: string | null; cryptoCount: number | null; stockCount: number | null };
type AppView = {
  kind: DashboardPanel;
  program: string;
  points: MarketPoint[];
  assets: WatchAsset[];
  count: number | null;
  totalUsd: number | null;
  reviewId: string | null;
  expiresAt: number | null;
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function webLink(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    return (url.protocol === "https:" || (loopback && url.protocol === "http:")) &&
      !url.username && !url.password && /^\/apps(?:\/|$)/.test(url.pathname) ? url.href : null;
  } catch {
    return null;
  }
}

function viewFromResult(result: unknown): AppView | null {
  const structured = record(record(result).structuredContent);
  const data = record(structured.openUi).kind === "home" ? record(structured.dashboard) : structured;
  const { program, kind } = record(data.openUi);
  if (typeof program !== "string" || !program || program.length > 32_000) return null;
  if (kind === "market") {
    const chart = record(data.chart);
    const points: MarketPoint[] = [];
    if (Array.isArray(chart.points)) {
      for (const point of chart.points.slice(0, 300)) {
        const { t, p } = record(point);
        if (typeof t === "number" && Number.isFinite(t) && t > 0 && t < 8.64e15 &&
            typeof p === "number" && Number.isFinite(p) && p > 0) points.push({ t, p });
      }
    }
    points.sort((left, right) => left.t - right.t);
    const assets: WatchAsset[] = [];
    if (Array.isArray(data.assets)) {
      for (const item of data.assets.slice(0, 3)) {
        const { symbol, priceUsd, change24hPct, priceStale } = record(item);
        if (symbol !== "SOL" && symbol !== "JUP" && symbol !== "USDC") continue;
        assets.push({
          symbol,
          price: typeof priceUsd === "number" && Number.isFinite(priceUsd) ? priceUsd : null,
          change: typeof change24hPct === "number" && Number.isFinite(change24hPct) ? change24hPct : null,
          stale: priceStale === true,
        });
      }
    }
    return { kind, program, points, assets, count: null, totalUsd: null, reviewId: null, expiresAt: null };
  }
  if (kind === "review" && typeof data.reviewId === "string") {
    const review = record(data.review);
    const capturedAt = record(review.latest).capturedAt;
    const windowSeconds = review.freshnessWindowSeconds;
    const expiresAt = typeof capturedAt === "string" && typeof windowSeconds === "number"
      ? Date.parse(capturedAt) + windowSeconds * 1000
      : NaN;
    return { kind, program, points: [], assets: [], count: null, totalUsd: null, reviewId: data.reviewId, expiresAt: Number.isFinite(expiresAt) ? expiresAt : null };
  }
  if (kind === "crypto" || kind === "stocks" || kind === "portfolio" || kind === "activity") {
    return {
      kind, program, points: [], assets: [], reviewId: null, expiresAt: null,
      count: amountOrNull(record(data.activity).count ?? data.count),
      totalUsd: amountOrNull(record(data.portfolio).totalUsd),
    };
  }
  return null;
}

function amountOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function dashboardFromResult(result: unknown): DashboardView | null {
  const data = record(record(result).structuredContent);
  const { kind, program } = record(data.openUi);
  if (kind !== "home" || typeof program !== "string" || !program || program.length > 2000) return null;
  const overview = record(data.overview);
  return { program, wallet: webLink(data.wallet), receipts: webLink(data.receipts),
    cryptoCount: amountOrNull(overview.cryptoCount), stockCount: amountOrNull(overview.stockCount) };
}

function PatokApp() {
  const [view, setView] = useState<AppView | null>(null);
  const [lastMarket, setLastMarket] = useState<AppView | null>(null);
  const [lastReview, setLastReview] = useState<AppView | null>(null);
  const [dashboard, setDashboard] = useState<DashboardView | null>(null);
  const [section, setSection] = useState<DashboardPanel>("market");
  const [walletAddress, setWalletAddress] = useState("");
  const [portfolio, setPortfolio] = useState<AppView | null>(null);
  const [activity, setActivity] = useState<AppView | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [canExpand, setCanExpand] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [renderError, setRenderError] = useState(false);
  const [pending, setPending] = useState(false);
  const [expired, setExpired] = useState(false);
  const amountInput = useRef<HTMLInputElement>(null);
  const minimumInput = useRef<HTMLInputElement>(null);
  const walletInput = useRef<HTMLInputElement>(null);
  const active = useRef(false);
  const connection = useRef<App | null>(null);

  useEffect(() => {
    const app = new App({ name: "Patok", version: "0.1.0" });
    connection.current = app;
    let disposed = false;
    function applyHostContext(context: ReturnType<App["getHostContext"]>) {
      if (context?.theme) applyDocumentTheme(context.theme);
      setFullscreen(context?.displayMode === "fullscreen");
      setCanExpand(context?.availableDisplayModes?.includes("fullscreen") ?? false);
    }
    app.ontoolresult = (result) => {
      if (disposed) return;
      const next = viewFromResult(result);
      const menu = dashboardFromResult(result);
      if (result.isError || (!next && !menu)) {
        setError("Patok could not load this card.");
        return;
      }
      setRenderError(false);
      setError(null);
      setView(next);
      if (menu) {
        setDashboard(menu);
        setSection("market");
      }
      if (next?.kind === "market") setLastMarket(next);
      if (next?.kind === "review") setLastReview(next);
    };
    app.onhostcontextchanged = applyHostContext;
    app.onteardown = async () => ({});
    void app.connect().then(() => {
      if (!disposed) applyHostContext(app.getHostContext());
    }).catch(() => {
      if (!disposed) setError("Patok could not connect to this chat.");
    });
    return () => {
      disposed = true;
      connection.current = null;
      void app.close().catch(() => undefined);
    };
  }, []);

  useEffect(() => {
    if (view?.expiresAt == null) {
      setExpired(false);
      return;
    }
    const remaining = view.expiresAt - Date.now();
    setExpired(remaining <= 0);
    if (remaining > 0) {
      const timer = window.setTimeout(() => setExpired(true), remaining);
      return () => window.clearTimeout(timer);
    }
  }, [view]);

  async function callTool(name: string, args: Record<string, string>) {
    const app = connection.current;
    if (!app || active.current) return;
    active.current = true;
    setPending(true);
    setError(null);
    try {
      const result = await app.callServerTool({ name, arguments: args });
      const next = viewFromResult(result);
      if (result.isError || !next) throw new Error("Patok tool failed");
      setRenderError(false);
      setView(next);
      if (next.kind === "market") setLastMarket(next);
      if (next.kind === "review") setLastReview(next);
      if (next.kind === "portfolio") setPortfolio(next);
      if (next.kind === "activity") setActivity(next);
    } catch {
      setError("Patok could not update the card. Try again.");
    } finally {
      active.current = false;
      setPending(false);
    }
  }

  function openDashboardLink(url: string | null) {
    if (!url) return;
    void connection.current?.openLink({ url }).then((result) => {
      if (result.isError) setError("Could not open Patok in this chat.");
    }).catch(() => setError("Could not open Patok in this chat."));
  }

  function submitQuote() {
    const amount = amountInput.current;
    const minimum = minimumInput.current;
    if (!amount?.reportValidity() || !minimum?.reportValidity()) return;
    void callTool("prepare_swap", { amountSol: amount.value, minOutUsdc: minimum.value });
  }

  function submitQuoteOnEnter(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter") return;
    event.preventDefault();
    submitQuote();
  }

  const toolPanel = view && (
    <fieldset disabled={pending} className="app-tool-content">
      {view.kind === "market" ? (
        <MarketPoints.Provider value={view.points}>
          <Renderer library={marketOpenUiLibrary} response={view.program}
            onError={(errors) => setRenderError(errors.some(({ severity }) => severity !== "warning"))}
            onAction={(event) => {
              if (event.type === "ChangeRange") {
                void callTool("market_view", { chartAsset: event.params.symbol, range: event.params.range });
              }
            }} />
        </MarketPoints.Provider>
      ) : view.kind === "review" ? (
        <Renderer library={patokOpenUiLibrary} response={view.program}
          onError={(errors) => setRenderError(errors.some(({ severity }) => severity !== "warning"))}
          onAction={(event) => {
            if (event.type === "RefreshQuote" && event.params.reviewId === view.reviewId) {
              void callTool("refresh_swap_quote", { reviewId: event.params.reviewId });
            }
          }} />
      ) : (
        <Renderer library={dataOpenUiLibrary} response={view.program}
          onError={(errors) => setRenderError(errors.some(({ severity }) => severity !== "warning"))} />
      )}
    </fieldset>
  );

  const quoteForm = (
    <div className="dashboard-quote-form" role="group" aria-label="Jupiter quote details">
      <label>SOL amount<input ref={amountInput} inputMode="decimal" pattern="[0-9]+([.][0-9]{1,9})?" placeholder="0.1" required onKeyDown={submitQuoteOnEnter} /></label>
      <label>Minimum USDC<input ref={minimumInput} inputMode="decimal" pattern="[0-9]+([.][0-9]{1,6})?" placeholder="5.45" required onKeyDown={submitQuoteOnEnter} /></label>
      <button type="button" disabled={pending} onClick={submitQuote}>Get Jupiter quote</button>
    </div>
  );

  function submitWallet() {
    const input = walletInput.current;
    if (!input?.reportValidity() || active.current || (section !== "portfolio" && section !== "activity")) return;
    if (input.value !== walletAddress) {
      setWalletAddress(input.value);
      setPortfolio(null);
      setActivity(null);
      setView(null);
    }
    void callTool("account_snapshot", { address: input.value, view: section });
  }

  const walletLookup = (
    <div className="dashboard-quote-form wallet-lookup" role="group" aria-label="Look up wallet">
      <label>Public Solana address<input ref={walletInput} key={section} defaultValue={walletAddress} pattern="[1-9A-HJ-NP-Za-km-z]{32,44}"
        autoComplete="off" spellCheck={false} aria-describedby="mcp-wallet-lookup-help" required
        onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); submitWallet(); } }} /></label>
      <p className="status" id="mcp-wallet-lookup-help">Enter a public address to view its tracked balances or recent finalized activity.</p>
      <button type="button" disabled={pending} onClick={submitWallet}>Look up wallet</button>
    </div>
  );

  const watchlist = lastMarket?.assets.length ? (
    <>
      <h2>Solana watchlist</h2>
      <ul>{lastMarket.assets.map((asset) => (
        <li key={asset.symbol}>
          <button type="button" disabled={pending} onClick={() => {
            setSection("market");
            void callTool("market_view", { chartAsset: asset.symbol, range: "7d" });
          }}>
            <strong>{asset.symbol}</strong>
            <span>
              {asset.price == null ? "—" : asset.price.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 4 })}
              {asset.change !== null && <small className={asset.change < 0 ? "price-down" : "price-up"}>
                {asset.change > 0 ? "+" : ""}{asset.change.toFixed(2)}%
              </small>}
              {asset.stale && <small>Cached</small>}
            </span>
          </button>
        </li>
      ))}</ul>
    </>
  ) : null;

  const dashboardSummary = (
    <dl className="dashboard-summary" aria-label="Dashboard totals">
      <div><dt>Crypto assets</dt><dd>{dashboard?.cryptoCount ?? "—"}</dd></div>
      <div><dt>Stock tokens</dt><dd>{dashboard?.stockCount ?? "—"}</dd></div>
      <div><dt>Tracked portfolio</dt><dd>{portfolio?.totalUsd == null ? "—" : portfolio.totalUsd.toLocaleString("en-US", { style: "currency", currency: "USD" })}</dd></div>
      <div><dt>Recent activity</dt><dd>{activity?.count ?? "—"}</dd></div>
    </dl>
  );

  const controls = <>
    {view?.kind === "review" && expired && <p role="status" className="status">Quote expired. Refresh it to check your minimum.</p>}
    {pending && <p role="status" className="status">Updating…</p>}
    {(error || renderError) && <p role="alert" className="status app-error">{error ?? "Patok could not render this card."}</p>}
  </>;

  return (
    <main aria-busy={pending}>
      {dashboard ? (
        <DashboardContext.Provider value={{
          active: section,
          main: <>
            {section === "market" && dashboardSummary}
            {section === "review" && quoteForm}
            {(section === "portfolio" || section === "activity") && walletLookup}
            {view?.kind === section && toolPanel}
            {section === "market" && view?.kind !== "market" && !pending &&
              <button className="mcp-button" type="button" onClick={() =>
                void callTool("market_view", { chartAsset: "SOL", range: "7d" })}>Load Solana prices</button>}
            {(section === "crypto" || section === "stocks") && view?.kind !== section && !pending &&
              <button className="mcp-button" type="button" onClick={() =>
                void callTool("asset_catalog", { market: section })}>Load market data</button>}
            {controls}
          </>,
          sidebar: watchlist,
          fullscreen,
          expand: canExpand ? () => {
            void connection.current?.requestDisplayMode({ mode: fullscreen ? "inline" : "fullscreen" })
              .then(({ mode }) => setFullscreen(mode === "fullscreen"))
              .catch(() => setError("Full screen is unavailable in this chat."));
          } : undefined,
        }}>
          <Renderer library={homeOpenUiLibrary} response={dashboard.program} onAction={(event) => {
            if (event.type !== "DashboardNavigate" || active.current) return;
            const target = event.params.section;
            if (target === "wallet" || target === "receipts") {
              openDashboardLink(dashboard[target]);
              return;
            }
            setError(null);
            setRenderError(false);
            setSection(target);
            if (target === "market") setView(lastMarket);
            else if (target === "review") setView(lastReview);
            else if (target === "crypto" || target === "stocks") {
              setView(null);
              void callTool("asset_catalog", { market: target });
            } else setView(target === "portfolio" ? portfolio : activity);
          }} onError={(errors) => {
            if (errors.some(({ severity }) => severity !== "warning")) setError("Patok could not render the dashboard.");
          }} />
        </DashboardContext.Provider>
      ) : <>
        {!view && !error && <p role="status">Loading Patok…</p>}
        {toolPanel}
        {controls}
      </>}
    </main>
  );
}

const root = document.getElementById("root");
if (root) createRoot(root).render(<PatokApp />);
