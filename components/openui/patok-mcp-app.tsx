import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { App, applyDocumentTheme } from "@modelcontextprotocol/ext-apps";
import { Renderer } from "@openuidev/react-lang";
import { MarketPoints, marketOpenUiLibrary } from "./MarketLibrary";
import { patokOpenUiLibrary } from "./PatokLibrary";

type MarketPoint = { t: number; p: number };
type AppView = {
  kind: "market" | "review";
  program: string;
  points: MarketPoint[];
  url: string | null;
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
  const data = record(record(result).structuredContent);
  const { program, kind } = record(data.openUi);
  if (typeof program !== "string" || !program || program.length > 12_000) return null;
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
    return { kind, program, points, url: webLink(data.viewUrl), reviewId: null, expiresAt: null };
  }
  if (kind === "review" && typeof data.reviewId === "string") {
    const review = record(data.review);
    const capturedAt = record(review.latest).capturedAt;
    const windowSeconds = review.freshnessWindowSeconds;
    const expiresAt = typeof capturedAt === "string" && typeof windowSeconds === "number"
      ? Date.parse(capturedAt) + windowSeconds * 1000
      : NaN;
    return { kind, program, points: [], url: webLink(data.reviewUrl), reviewId: data.reviewId, expiresAt: Number.isFinite(expiresAt) ? expiresAt : null };
  }
  return null;
}

function PatokApp() {
  const [view, setView] = useState<AppView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [renderError, setRenderError] = useState(false);
  const [pending, setPending] = useState(false);
  const [expired, setExpired] = useState(false);
  const active = useRef(false);
  const connection = useRef<App | null>(null);

  useEffect(() => {
    const app = new App({ name: "Patok", version: "0.1.0" });
    connection.current = app;
    let disposed = false;
    app.ontoolresult = (result) => {
      if (disposed) return;
      const next = viewFromResult(result);
      if (result.isError || !next) {
        setError("Patok could not load this card.");
        return;
      }
      setRenderError(false);
      setError(null);
      setView(next);
    };
    app.onhostcontextchanged = ({ theme }) => {
      if (theme) applyDocumentTheme(theme);
    };
    app.onteardown = async () => ({});
    void app.connect().then(() => {
      const theme = app.getHostContext()?.theme;
      if (!disposed && theme) applyDocumentTheme(theme);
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
    } catch {
      setError("Patok could not update the card. Try again.");
    } finally {
      active.current = false;
      setPending(false);
    }
  }

  return (
    <main aria-busy={pending}>
      {!view && !error && <p role="status">Loading Patok…</p>}
      {view && (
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
          ) : (
            <Renderer library={patokOpenUiLibrary} response={view.program}
              onError={(errors) => setRenderError(errors.some(({ severity }) => severity !== "warning"))}
              onAction={(event) => {
                if (event.type === "RefreshQuote" && event.params.reviewId === view.reviewId) {
                  void callTool("refresh_swap_quote", { reviewId: event.params.reviewId });
                }
              }} />
          )}
        </fieldset>
      )}
      {expired && <p role="status" className="status">Quote expired. Refresh it to check your minimum.</p>}
      {pending && <p role="status" className="status">Updating…</p>}
      {(error || renderError) && <p role="alert" className="status app-error">{error ?? "Patok could not render this card."}</p>}
      {view?.url && (
        <button className="open-patok" type="button" onClick={() => {
          const url = view.url;
          if (!url) return;
          void connection.current?.openLink({ url }).then((result) => {
            if (result.isError) setError("Could not open Patok in this chat.");
          }).catch(() => setError("Could not open Patok in this chat."));
        }}>Open in Patok ↗</button>
      )}
    </main>
  );
}

const root = document.getElementById("root");
if (root) createRoot(root).render(<PatokApp />);
