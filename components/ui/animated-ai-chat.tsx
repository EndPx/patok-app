"use client";

import Link from "next/link";
import { useCallback, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { AlertCircle, ArrowUpRight, RefreshCw, Send } from "lucide-react";
import { cn } from "@/lib/utils";

const CHART_URL = "/api/crypto/chart?id=bitcoin&range=7d";
const EXAMPLE_PROMPT = "Hey, give me the BTC price now";
const DETAIL_HREF = "/apps?tab=crypto&coin=bitcoin";

type ChartPoint = { t: number; price: number; volume: number | null };

type ChartData = {
  coinId: string;
  range: string;
  points: ChartPoint[];
  pointCount: number;
  attribution: string;
  attributionUrl: string;
  fetchedAt: string | null;
  stale: boolean;
};

type DemoState =
  | { status: "idle" }
  | { status: "loading"; prompt: string }
  | { status: "success"; prompt: string; data: ChartData }
  | { status: "error"; prompt: string; message: string };

function parseChartPayload(raw: unknown): ChartData | null {
  if (!raw || typeof raw !== "object") return null;
  const body = raw as Record<string, unknown>;
  if (!Array.isArray(body.points)) return null;
  const points: ChartPoint[] = [];
  for (const item of body.points) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const t = row.t;
    const price = row.price;
    if (typeof t !== "number" || !Number.isFinite(t)) continue;
    if (typeof price !== "number" || !Number.isFinite(price) || price <= 0) continue;
    const volume =
      typeof row.volume === "number" && Number.isFinite(row.volume) ? row.volume : null;
    points.push({ t, price, volume });
  }
  if (points.length < 2) return null;

  const attributionUrl =
    typeof body.attributionUrl === "string" && /^https:\/\//.test(body.attributionUrl)
      ? body.attributionUrl
      : "https://www.coingecko.com/en/api";

  return {
    coinId: typeof body.coinId === "string" && body.coinId ? body.coinId : "bitcoin",
    range: typeof body.range === "string" && body.range ? body.range : "7d",
    points,
    pointCount: typeof body.pointCount === "number" ? body.pointCount : points.length,
    attribution:
      typeof body.attribution === "string" && body.attribution
        ? body.attribution
        : "Data by CoinGecko API",
    attributionUrl,
    fetchedAt: typeof body.fetchedAt === "string" ? body.fetchedAt : null,
    stale: body.stale === true,
  };
}

function formatPrice(value: number): string {
  const digits = value >= 1 ? 2 : 6;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: digits,
  }).format(value);
}

function formatUtc(timestamp: number): string {
  return `${new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "UTC",
  }).format(new Date(timestamp))} UTC`;
}

function Sparkline({ points }: { points: ChartPoint[] }) {
  const rawId = useId();
  const gradientId = `patok-spark-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const width = 320;
  const height = 84;
  const padX = 4;
  const padY = 8;
  const prices = points.map((point) => point.price);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const span = max - min || Math.max(max * 0.01, 0.000001);
  const x = (index: number) => padX + (index / (points.length - 1)) * (width - padX * 2);
  const y = (price: number) => height - padY - ((price - min) / span) * (height - padY * 2);
  const line = points
    .map((point, index) => `${index === 0 ? "M" : "L"}${x(index).toFixed(2)},${y(point.price).toFixed(2)}`)
    .join(" ");
  const area = `${line} L${width - padX},${height - padY} L${padX},${height - padY} Z`;

  return (
    <svg
      className="patok-chat-sparkline"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={`BTC 7-day price sparkline, ${points.length} data points`}
      preserveAspectRatio="none"
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#4c60f0" stopOpacity="0.42" />
          <stop offset="100%" stopColor="#4c60f0" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${gradientId})`} />
      <path d={line} fill="none" stroke="#8c9bff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * Landing demo of the Patok AI-chat interaction. It does not call a language
 * model: sending the example prompt fetches the read-only BTC chart endpoint
 * and renders the factual response, or a factual error with Retry.
 */
export function AnimatedAIChat({ className }: { className?: string }) {
  const [input, setInput] = useState(EXAMPLE_PROMPT);
  const [state, setState] = useState<DemoState>({ status: "idle" });
  const abortRef = useRef<AbortController | null>(null);

  const load = useCallback(async (prompt: string) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setState({ status: "loading", prompt });

    try {
      const response = await fetch(CHART_URL, { cache: "no-store", signal: controller.signal });
      if (!response.ok) {
        let message =
          response.status === 404
            ? "Chart endpoint unavailable (HTTP 404)."
            : `Chart request failed (HTTP ${response.status}).`;
        try {
          const body = (await response.json()) as { error?: { message?: unknown } };
          if (typeof body?.error?.message === "string" && body.error.message) {
            message = body.error.message;
          }
        } catch {
          /* keep the status-based message */
        }
        if (!controller.signal.aborted) setState({ status: "error", prompt, message });
        return;
      }
      const body: unknown = await response.json();
      const data = parseChartPayload(body);
      if (!data) {
        if (!controller.signal.aborted) {
          setState({ status: "error", prompt, message: "Chart response was invalid. Try again." });
        }
        return;
      }
      if (!controller.signal.aborted) setState({ status: "success", prompt, data });
    } catch (error) {
      if (controller.signal.aborted) return;
      setState({
        status: "error",
        prompt,
        message:
          error instanceof Error && error.message
            ? error.message
            : "Could not reach the chart endpoint. Try again.",
      });
    }
  }, []);

  function submit(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const prompt = input.trim() || EXAMPLE_PROMPT;
    if (state.status === "loading") return;
    if (!input.trim()) setInput(EXAMPLE_PROMPT);
    void load(prompt);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      submit();
    }
  }

  const loading = state.status === "loading";
  const lastPrompt =
    state.status === "loading" || state.status === "success" || state.status === "error"
      ? state.prompt
      : null;

  return (
    <section className={cn("patok-chat", className)} aria-label="Patok AI chat demo">
      <header className="patok-chat-head">
        <div className="patok-chat-ident">
          <span className="patok-chat-orb" aria-hidden="true" />
          <div>
            <span className="patok-chat-name">Patok agent demo</span>
            <span className="patok-chat-sub">Live chart lookup · read-only</span>
          </div>
        </div>
        <span className="patok-chat-badge">MCP-ready</span>
      </header>

      <div className="patok-chat-log" role="log" aria-live="polite" aria-busy={loading}>
        {state.status === "idle" && (
          <div className="patok-chat-note">
            <p>
              Type the example prompt below and press Enter. This demo does not ask a model for a
              price: it requests Patok&apos;s read-only BTC chart from{" "}
              <code>/api/crypto/chart?id=bitcoin&amp;range=7d</code>.
            </p>
          </div>
        )}

        {lastPrompt && (
          <div className="patok-chat-row patok-chat-row-user">
            <p className="patok-chat-bubble">{lastPrompt}</p>
          </div>
        )}

        {state.status === "loading" && (
          <div className="patok-chat-row">
            <p className="patok-chat-bubble patok-chat-bubble-bot">
              Fetching the BTC chart from /api/crypto/chart…
            </p>
          </div>
        )}

        {state.status === "error" && (
          <div className="patok-chat-row">
            <div className="patok-chat-error" role="alert">
              <div className="patok-chat-error-head">
                <AlertCircle size={16} aria-hidden="true" />
                <span>Live BTC chart unavailable</span>
              </div>
              <p>{state.message}</p>
              <button
                type="button"
                className="patok-chat-retry"
                onClick={() => void load(state.prompt)}
              >
                <RefreshCw size={14} aria-hidden="true" />
                Retry
              </button>
            </div>
          </div>
        )}

        {state.status === "success" && (
          <div className="patok-chat-row">
            <article className="patok-chat-result" aria-label="BTC live chart response">
              <div className="patok-chat-result-head">
                <div>
                  <p className="patok-chat-symbol">BTC / USD</p>
                  <p className="patok-chat-range">
                    7-day chart · {state.data.pointCount} points
                  </p>
                </div>
                <div className="patok-chat-tags">
                  <span className="patok-chat-tag">CoinGecko</span>
                  {state.data.stale && <span className="patok-chat-tag patok-chat-tag-warn">Stale</span>}
                </div>
              </div>

              <div className="patok-chat-price-row">
                <strong className="patok-chat-price">
                  {formatPrice(state.data.points[state.data.points.length - 1].price)}
                </strong>
                <span className="patok-chat-time">
                  {formatUtc(state.data.points[state.data.points.length - 1].t)}
                </span>
              </div>

              <Sparkline points={state.data.points} />

              <div className="patok-chat-result-foot">
                <a
                  className="patok-chat-source"
                  href={state.data.attributionUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  {state.data.attribution}
                </a>
                <Link className="patok-chat-detail" href={DETAIL_HREF}>
                  Open detail
                  <ArrowUpRight size={14} aria-hidden="true" />
                </Link>
              </div>
            </article>
          </div>
        )}
      </div>

      <form className="patok-chat-form" onSubmit={submit}>
        <label className="patok-chat-label" htmlFor="patok-ai-chat-input">
          Ask for the live BTC price
        </label>
        <div className="patok-chat-input-row">
          <textarea
            id="patok-ai-chat-input"
            className="patok-chat-input"
            value={input}
            rows={1}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder={EXAMPLE_PROMPT}
            spellCheck={false}
            disabled={loading}
          />
          <button
            type="submit"
            className="patok-chat-send"
            aria-label="Send message"
            title="Send message"
            disabled={loading}
          >
            <Send size={17} aria-hidden="true" />
          </button>
        </div>
        <p className="patok-chat-hint">Enter to send · Shift+Enter for a new line · demo fetch only</p>
      </form>
    </section>
  );
}

export default AnimatedAIChat;
