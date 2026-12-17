import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { createRoot } from "react-dom/client";
import { App, applyDocumentTheme } from "@modelcontextprotocol/ext-apps";
import { Renderer } from "@openuidev/react-lang";
import { MarketPoints, marketOpenUiLibrary } from "./MarketLibrary";
import { DashboardContext, homeOpenUiLibrary, type DashboardPanel, type DashboardSection } from "./HomeLibrary";
import { dataOpenUiLibrary } from "./DataLibrary";
import { ActivityContext, activityOpenUiLibrary } from "./ActivityLibrary";
import { ReviewUiContext, patokOpenUiLibrary } from "./PatokLibrary";
import { PortfolioData, formatPortfolioUsd, portfolioOpenUiLibrary, portfolioSchema, type PortfolioSnapshot } from "./PortfolioLibrary";
import { MarketExplorerContext, type MarketExplorerContextValue, type MarketExplorerDetailStatus } from "./MarketExplorerLibrary";
import { assetDetailSchema, catalogExplorerSchema, detailRangeSchema, type AssetDetail, type DetailRange, type MarketCatalog } from "@/lib/domain/market-explorer";
import { activitySnapshotSchema, solanaExplorerTxUrl, type ActivitySnapshot } from "@/lib/domain/activity";

type MarketPoint = { t: number; p: number };
type WatchAsset = { symbol: "SOL" | "JUP" | "USDC"; price: number | null; change: number | null; stale: boolean };
type DashboardView = { program: string; wallet: string | null; receipts: string | null; cryptoCount: number | null; stockCount: number | null };
type AppViewKind = DashboardPanel | "detail";
type ReviewValues = { amountSol: string; minOutUsdc: string };
type AppView = {
  kind: AppViewKind;
  program: string;
  points: MarketPoint[];
  assets: WatchAsset[];
  count: number | null;
  portfolio?: PortfolioSnapshot;
  catalog?: MarketCatalog;
  detail?: AssetDetail;
  activity?: ActivitySnapshot;
  review?: ReviewValues;
  reviewId: string | null;
  expiresAt: number | null;
};

const REVIEW_AMOUNT_RE = /^(?:0|[1-9][0-9]*)(?:[.][0-9]{1,9})?$/;
const REVIEW_MIN_RE = /^(?:0|[1-9][0-9]*)(?:[.][0-9]{1,6})?$/;

function isPositiveDecimal(value: string): boolean {
  return !/^0+(?:\.0+)?$/.test(value);
}

function reviewValuesFrom(amount: unknown, minimum: unknown): ReviewValues | null {
  if (typeof amount !== "string" || typeof minimum !== "string") return null;
  const amountSol = amount.trim();
  const minOutUsdc = minimum.trim();
  if (!REVIEW_AMOUNT_RE.test(amountSol) || !REVIEW_MIN_RE.test(minOutUsdc)) return null;
  if (!isPositiveDecimal(amountSol) || !isPositiveDecimal(minOutUsdc)) return null;
  return { amountSol, minOutUsdc };
}

function reviewValuesFromReview(review: unknown): ReviewValues | null {
  const data = record(review);
  return reviewValuesFrom(data.amountSol, record(data.policy).minOutUsdc);
}

function isReviewUnavailableMessage(message: string): boolean {
  return /unavailable in this instance|request a new quote|review .*not found|review .*unavailable/i.test(message);
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function toolErrorText(result: unknown): string | null {
  const content = record(result).content;
  if (!Array.isArray(content)) return null;
  const first = record(content[0]);
  const text = typeof first.text === "string" ? first.text.trim() : "";
  return text ? text.slice(0, 240) : null;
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
    return { kind, program, points, assets, count: null, reviewId: null, expiresAt: null };
  }
  if (kind === "review" && typeof data.reviewId === "string") {
    const review = record(data.review);
    const latest = record(review.latest);
    const capturedAt = latest.capturedAt;
    const windowSeconds = review.freshnessWindowSeconds;
    const expiresAt = typeof latest.expiresAt === "string"
      ? Date.parse(latest.expiresAt)
      : typeof capturedAt === "string" && typeof windowSeconds === "number"
        ? Date.parse(capturedAt) + windowSeconds * 1000
        : NaN;
    return {
      kind, program, points: [], assets: [], count: null,
      review: reviewValuesFromReview(review) ?? undefined,
      reviewId: data.reviewId, expiresAt: Number.isFinite(expiresAt) ? expiresAt : null,
    };
  }
  if (kind === "portfolio") {
    const portfolio = portfolioSchema.safeParse(data.portfolio);
    if (portfolio.success && typeof data.portfolioProgram === "string" && data.portfolioProgram.length < 2_000) {
      return { kind, program: data.portfolioProgram, points: [], assets: [], count: null,
        reviewId: null, expiresAt: null, portfolio: portfolio.data };
    }
  }
  if (kind === "detail") {
    const detail = assetDetailSchema.safeParse(data.detail);
    if (detail.success) {
      return {
        kind: "detail", program, points: [], assets: [], count: null,
        detail: detail.data, reviewId: null, expiresAt: null,
      };
    }
  }
  if (kind === "crypto" || kind === "stocks") {
    const parsedCatalog = catalogExplorerSchema.safeParse(data.catalog);
    const catalog = parsedCatalog.success && parsedCatalog.data.market === kind ? parsedCatalog.data : undefined;
    return {
      kind, program, points: [], assets: [], reviewId: null, expiresAt: null,
      count: amountOrNull(record(data.activity).count ?? data.count),
      catalog,
    };
  }
  if (kind === "activity") {
    const parsedActivity = activitySnapshotSchema.safeParse(data.activity);
    return {
      kind, program, points: [], assets: [], reviewId: null, expiresAt: null,
      count: amountOrNull(parsedActivity.success ? parsedActivity.data.count : record(data.activity).count ?? data.count),
      activity: parsedActivity.success ? parsedActivity.data : undefined,
    };
  }
  if (kind === "portfolio") {
    return {
      kind, program, points: [], assets: [], reviewId: null, expiresAt: null,
      count: amountOrNull(record(data.activity).count ?? data.count),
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
  const [explorerDetail, setExplorerDetail] = useState<AssetDetail | null>(null);
  const [explorerDetailStatus, setExplorerDetailStatus] = useState<MarketExplorerDetailStatus>("idle");
  const [explorerDetailError, setExplorerDetailError] = useState<string | null>(null);
  const [explorerDetailRequestedRange, setExplorerDetailRequestedRange] = useState<DetailRange | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [canExpand, setCanExpand] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [renderError, setRenderError] = useState(false);
  const [pending, setPending] = useState(false);
  const [expired, setExpired] = useState(false);
  const [reviewUnavailable, setReviewUnavailable] = useState(false);
  const amountInput = useRef<HTMLInputElement>(null);
  const minimumInput = useRef<HTMLInputElement>(null);
  const walletInput = useRef<HTMLInputElement>(null);
  const active = useRef(false);
  const detailRequestId = useRef(0);
  const connection = useRef<App | null>(null);

  function clearExplorerDetail() {
    detailRequestId.current += 1;
    setExplorerDetail(null);
    setExplorerDetailStatus("idle");
    setExplorerDetailError(null);
    setExplorerDetailRequestedRange(null);
  }

  function prepareStandaloneDetail(detail: AssetDetail) {
    detailRequestId.current += 1;
    setExplorerDetail(null);
    setExplorerDetailStatus("ready");
    setExplorerDetailError(null);
    setExplorerDetailRequestedRange(detail.range);
  }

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
        const message = toolErrorText(result);
        if (result.isError && message) {
          setError(message);
          setReviewUnavailable(isReviewUnavailableMessage(message));
        } else {
          setError("Patok could not load this card.");
          setReviewUnavailable(false);
        }
        return;
      }
      setRenderError(false);
      setError(null);
      setReviewUnavailable(false);
      setView(next);
      if (menu) {
        setDashboard(menu);
        setSection("market");
      }
      if (next?.kind === "market") setLastMarket(next);
      if (next?.kind === "review") setLastReview(next);
      if (next?.kind === "activity") {
        setActivity(next);
        if (next.activity) setWalletAddress(next.activity.address);
        setSection("activity");
      }
      if (next?.kind === "crypto" || next?.kind === "stocks") clearExplorerDetail();
      if (next?.kind === "crypto" || next?.kind === "stocks" || next?.kind === "market" || next?.kind === "review" || next?.kind === "portfolio") {
        setSection(next.kind);
      }
      if (next?.kind === "detail" && next.detail) {
        prepareStandaloneDetail(next.detail);
        setSection(next.detail.market === "stocks" ? "stocks" : "crypto");
      }
      if (next?.portfolio) {
        setWalletAddress(next.portfolio.address);
        setPortfolio(next);
        setActivity(null);
      }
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

  useEffect(() => {
    if (view?.kind !== "review" || !view.review) return;
    if (amountInput.current) amountInput.current.value = view.review.amountSol;
    if (minimumInput.current) minimumInput.current.value = view.review.minOutUsdc;
  }, [view]);

  async function callTool(name: string, args: Record<string, string>, showResult = true): Promise<AppView | null> {
    const app = connection.current;
    if (!app || active.current) return null;
    active.current = true;
    setPending(true);
    setError(null);
    let toolFailure: string | null = null;
    try {
      const result = await app.callServerTool({ name, arguments: args });
      const next = viewFromResult(result);
      if (result.isError || !next) {
        toolFailure = toolErrorText(result) ?? "Patok tool failed";
        throw new Error(toolFailure);
      }
      setRenderError(false);
      setReviewUnavailable(false);
      if (showResult) {
        setView(next);
        if (next.kind === "market") setLastMarket(next);
        if (next.kind === "review") setLastReview(next);
        if (next.kind === "portfolio") setPortfolio(next);
        if (next.kind === "activity") {
          setActivity(next);
          if (next.activity) setWalletAddress(next.activity.address);
        }
        if (next.kind === "crypto" || next.kind === "stocks") clearExplorerDetail();
        if (next.kind === "detail" && next.detail) {
          prepareStandaloneDetail(next.detail);
          setSection(next.detail.market === "stocks" ? "stocks" : "crypto");
        }
      }
      return next;
    } catch (err) {
      const raw = err instanceof Error ? err.message.trim() : "";
      const failure = toolFailure && raw === toolFailure ? toolFailure : null;
      setError(failure ?? "Patok could not update the card. Try again.");
      if (failure && isReviewUnavailableMessage(failure)) setReviewUnavailable(true);
      return null;
    } finally {
      active.current = false;
      setPending(false);
    }
  }

  async function loadExplorerDetail(market: "crypto" | "stocks", id: string, range: DetailRange = "7d", standalone = false) {
    const app = connection.current;
    if (!app) return;
    const requestId = detailRequestId.current + 1;
    detailRequestId.current = requestId;
    setExplorerDetailStatus("loading");
    setExplorerDetailError(null);
    setExplorerDetailRequestedRange(range);
    setError(null);
    try {
      const result = await app.callServerTool({ name: "asset_detail", arguments: { market, id, range } });
      if (detailRequestId.current !== requestId) return;
      const next = viewFromResult(result);
      if (result.isError || !next || next.kind !== "detail" || !next.detail) {
        throw new Error(toolErrorText(result) ?? "Could not load asset details. Check your connection and try again.");
      }
      if (next.detail.market !== market || next.detail.id !== id) {
        throw new Error("Patok returned a different asset. Try again.");
      }
      if (next.detail.range !== range) {
        throw new Error("Patok returned a different chart range. Try again.");
      }
      if (standalone) {
        setView((current) => current?.kind === "detail" ? { ...current, detail: next.detail! } : current);
      } else {
        setExplorerDetail(next.detail);
      }
      setExplorerDetailStatus("ready");
    } catch (err) {
      if (detailRequestId.current !== requestId) return;
      const message = err instanceof Error ? err.message.trim() : "";
      const reason = message && !/^(failed to fetch|networkerror|load failed|patok tool failed)/i.test(message)
        ? message
        : null;
      setExplorerDetailError(reason ?? "Could not load asset details. Check your connection and try again.");
      setExplorerDetailStatus("error");
    }
  }

  function openDashboardLink(url: string | null) {
    if (!url) return;
    void connection.current?.openLink({ url }).then((result) => {
      if (result.isError) setError("Could not open Patok in this chat.");
    }).catch(() => setError("Could not open Patok in this chat."));
  }

  function openExplorerLink(url: string) {
    void connection.current?.openLink({ url }).then((result) => {
      if (result.isError) setError("Could not open Solana Explorer in this chat.");
    }).catch(() => setError("Could not open Solana Explorer in this chat."));
  }

  function submitQuote() {
    const amount = amountInput.current;
    const minimum = minimumInput.current;
    if (!amount?.reportValidity() || !minimum?.reportValidity()) return;
    const values = reviewValuesFrom(amount.value, minimum.value);
    if (!values) {
      setError("Enter a positive SOL amount and minimum USDC.");
      return;
    }
    void callTool("prepare_swap", { amountSol: values.amountSol, minOutUsdc: values.minOutUsdc });
  }

  function createNewReview(fallback?: ReviewValues | null) {
    const amountText = amountInput.current?.value ?? "";
    const minText = minimumInput.current?.value ?? "";
    const values = fallback ?? (view?.kind === "review" ? view.review ?? null : null) ?? reviewValuesFrom(amountText, minText);
    if (!values) {
      setError("Enter a SOL amount and minimum USDC to create a new review.");
      return;
    }
    void callTool("prepare_swap", { amountSol: values.amountSol, minOutUsdc: values.minOutUsdc });
  }

  function submitQuoteOnEnter(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter") return;
    event.preventDefault();
    submitQuote();
  }

  const explorerContext: MarketExplorerContextValue = view
    ? {
        catalog: view.kind === "detail" ? null : view.catalog ?? null,
        detail: view.kind === "detail" ? view.detail ?? null : explorerDetail,
        detailStatus: explorerDetailStatus,
        detailError: explorerDetailError,
        requestedRange: explorerDetailRequestedRange,
      }
    : { catalog: null, detail: null, detailStatus: "idle", detailError: null, requestedRange: null };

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
        <ReviewUiContext.Provider value={{ allowNewReview: !reviewUnavailable }}>
          <Renderer library={patokOpenUiLibrary} response={view.program}
            onError={(errors) => setRenderError(errors.some(({ severity }) => severity !== "warning"))}
            onAction={(event) => {
              if (event.type === "RefreshQuote" && event.params.reviewId === view.reviewId) {
                void callTool("refresh_swap_quote", { reviewId: event.params.reviewId });
              } else if (event.type === "NewReview") {
                const params = record(event.params);
                const retained = reviewValuesFrom(params.amountSol, params.minOutUsdc);
                createNewReview(retained);
              }
            }} />
        </ReviewUiContext.Provider>
      ) : view.kind === "activity" && /^root\s*=\s*ActivityCard\b/.test(view.program) ? (
        <ActivityContext.Provider value={{ snapshot: view.activity ?? null, refreshing: pending }}>
          <Renderer library={activityOpenUiLibrary} response={view.program}
            onError={(errors) => setRenderError(errors.some(({ severity }) => severity !== "warning"))}
            onAction={(event) => {
              if (event.type === "RefreshActivity") {
                const address = event.params.address;
                if (address && (address === view.activity?.address || address === walletAddress)) {
                  void callTool("account_snapshot", { address, view: "activity" });
                }
              } else if (event.type === "OpenActivityLink") {
                const url = typeof event.params.url === "string" ? event.params.url : "";
                const snapshot = view.activity;
                const valid = Boolean(snapshot && snapshot.items.some((item) =>
                  solanaExplorerTxUrl(item.signature, snapshot.cluster) === url));
                if (valid) openExplorerLink(url);
              }
            }} />
        </ActivityContext.Provider>
      ) : view.portfolio ? (
        <PortfolioData.Provider value={view.portfolio}>
          <Renderer key={view.portfolio.address} library={portfolioOpenUiLibrary} response={view.program}
            onError={(errors) => setRenderError(errors.some(({ severity }) => severity !== "warning"))}
            onAction={(event) => {
              if (event.type === "PortfolioWallet" && event.params.address === view.portfolio?.address) {
                const target = event.params.view;
                if (target === "activity") {
                  setSection(target);
                  setView(activity);
                }
                void callTool("account_snapshot", { address: event.params.address, view: target });
              } else if (event.type === "PortfolioChart") {
                setSection("market");
                setView(lastMarket);
                void callTool("market_view", { chartAsset: event.params.symbol, range: "7d" });
              }
            }} />
        </PortfolioData.Provider>
      ) : (
        <MarketExplorerContext.Provider value={explorerContext}>
          <Renderer library={dataOpenUiLibrary} response={view.program}
            onError={(errors) => setRenderError(errors.some(({ severity }) => severity !== "warning"))}
            onAction={(event) => {
              if (event.type !== "AssetDetail") return;
              const params = (event.params ?? {}) as Record<string, unknown>;
              const { market, id, range } = params;
              if ((market === "crypto" || market === "stocks") &&
                  typeof id === "string" && id.length > 0 && id.length <= 100) {
                const parsedRange = typeof range === "string" ? detailRangeSchema.safeParse(range) : null;
                const allowed: DetailRange = market === "crypto" && parsedRange?.success ? parsedRange.data : "7d";
                void loadExplorerDetail(market, id, allowed, view.kind === "detail");
              }
            }} />
        </MarketExplorerContext.Provider>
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

  function openPanel(target: DashboardPanel) {
    if (active.current) return;
    setError(null);
    setRenderError(false);
    setReviewUnavailable(false);
    setSection(target);
    if (target === "market") setView(lastMarket);
    else if (target === "review") setView(lastReview);
    else if (target === "crypto" || target === "stocks") {
      setView(null);
      clearExplorerDetail();
      void callTool("asset_catalog", { market: target });
    } else {
      const saved = target === "portfolio" ? portfolio : activity;
      setView(saved);
      if (!saved && walletAddress) void callTool("account_snapshot", { address: walletAddress, view: target });
    }
  }

  const walletTotal = portfolio?.portfolio?.totalUsd;
  const dashboardSummary = (
    <div className="dashboard-summary" role="group" aria-label="Dashboard shortcuts">
      <button type="button" disabled={pending} onClick={() => openPanel("crypto")}>
        <span>Crypto assets</span><strong>{dashboard?.cryptoCount ?? "—"}</strong>
      </button>
      <button type="button" disabled={pending} onClick={() => openPanel("stocks")}>
        <span>Stock tokens</span><strong>{dashboard?.stockCount ?? "—"}</strong>
      </button>
      <button type="button" disabled={pending} onClick={() => openPanel("portfolio")}>
        <span>Tracked portfolio</span><strong>{walletTotal != null ? formatPortfolioUsd(walletTotal) : walletAddress ? "View status" : "Look up wallet"}</strong>
      </button>
      <button type="button" disabled={pending} onClick={() => openPanel("activity")}>
        <span>Recent activity</span><strong>{activity?.count ?? (walletAddress ? "View activity" : "Look up wallet")}</strong>
      </button>
    </div>
  );

  const dashboardWallet = walletAddress && (
    <div className="dashboard-wallet">
      <span>Tracked wallet <code title={walletAddress}>{walletAddress.slice(0, 6)}…{walletAddress.slice(-6)}</code></span>
      <button type="button" className="mcp-button" disabled={pending} onClick={() =>
        void callTool("account_snapshot", { address: walletAddress, view: "portfolio" }, false)}>Refresh balance</button>
    </div>
  );

  const retainedReview = view?.kind === "review" ? view.review ?? null : null;
  const cardHasNewReview = Boolean(view?.kind === "review" && view.program.includes("@NewReview("));
  const showReviewRecovery = Boolean(
    view?.kind === "review" && (reviewUnavailable || (expired && !cardHasNewReview)),
  );
  const controls = <>
    {view?.kind === "review" && expired && <p role="status" className="status">Quote expired. Refresh it to check your minimum.</p>}
    {pending && (
      <p role="status" className="status">
        {view?.kind === "review"
          ? "Refreshing quote. The previous card remains visible."
          : view?.kind === "activity"
            ? "Refreshing activity. The previous results remain visible."
            : "Updating…"}
      </p>
    )}
    {(error || renderError) && <p role="alert" className="status app-error">{error ?? "Patok could not render this card."}</p>}
    {showReviewRecovery && (
      <div className="review-recovery" role="group" aria-label="Review recovery">
        <p>
          {reviewUnavailable
            ? "This review ID is unavailable on this server."
            : "The quote has expired."}{" "}
          {retainedReview
            ? `Create a new review with ${retainedReview.amountSol} SOL and a ${retainedReview.minOutUsdc} USDC minimum.`
            : "Enter a SOL amount and minimum USDC to create a new review."}
        </p>
        <button
          type="button"
          className="mcp-button"
          disabled={pending || (!retainedReview && !dashboard)}
          onClick={() => createNewReview(retainedReview)}
        >
          Create new review
        </button>
      </div>
    )}
  </>;

  const detailBusy = explorerDetailStatus === "loading";

  return (
    <main aria-busy={pending || detailBusy}>
      {dashboard ? (
        <DashboardContext.Provider value={{
          active: section,
          main: <>
            {section === "market" && <>{dashboardSummary}{dashboardWallet}</>}
            {section === "review" && quoteForm}
            {(section === "portfolio" || section === "activity") && walletLookup}
            {view?.kind === section && toolPanel}
            {view?.kind === "detail" && toolPanel}
            {section === "market" && view?.kind !== "market" && !pending &&
              <button className="mcp-button" type="button" onClick={() =>
                void callTool("market_view", { chartAsset: "SOL", range: "7d" })}>Load Solana prices</button>}
            {(section === "crypto" || section === "stocks") && view?.kind !== section && view?.kind !== "detail" && !pending &&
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
            const target: DashboardSection = event.params.section;
            if (target === "wallet" || target === "receipts") {
              openDashboardLink(dashboard[target]);
              return;
            }
            openPanel(target as DashboardPanel);
          }} onError={(errors) => {
            if (errors.some(({ severity }) => severity !== "warning")) setError("Patok could not render the dashboard.");
          }} />
        </DashboardContext.Provider>
      ) : <>
        {!view && !error && <p role="status">Loading Patok…</p>}
        {portfolio && portfolio !== view && <button className="mcp-button" type="button" disabled={pending}
          onClick={() => setView(portfolio)}>Back to portfolio</button>}
        {toolPanel}
        {controls}
      </>}
    </main>
  );
}

const root = document.getElementById("root");
if (root) createRoot(root).render(<PatokApp />);
