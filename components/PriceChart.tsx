"use client";

import { useMemo } from "react";
import type { ChartView } from "@/lib/server/market-service";
import { chartTick, fmtAxisPrice, fmtPriceUsd, fmtChangePct } from "@/lib/client/format";

type Props = {
  chart: ChartView | null;
  loading: boolean;
  range: "24h" | "7d" | "30d";
  assetSymbol: string;
  onRetry: () => void;
};

const W = 680;
const H = 236;
const PAD_L = 4;
const PAD_R = 60;
const PAD_T = 16;
const PAD_B = 30;

export function PriceChart({ chart, loading, range, assetSymbol, onRetry }: Props) {
  const geom = useMemo(() => {
    if (!chart || chart.points.length < 2) return null;
    const pts = chart.points;
    const t0 = pts[0].t;
    const t1 = pts[pts.length - 1].t;
    const prices = pts.map((p) => p.p);
    let min = Math.min(...prices);
    let max = Math.max(...prices);
    if (max === min) {
      const delta = Math.max(Math.abs(max) * 0.01, 0.0001);
      min -= delta;
      max += delta;
    }
    const pad = (max - min) * 0.08;
    const lo = min - pad;
    const hi = max + pad;
    const x = (t: number) => PAD_L + ((t - t0) / Math.max(1, t1 - t0)) * (W - PAD_L - PAD_R);
    const y = (p: number) => PAD_T + (1 - (p - lo) / (hi - lo)) * (H - PAD_T - PAD_B);
    const line = pts.map((p, i) => `${i === 0 ? "M" : "L"}${x(p.t).toFixed(2)},${y(p.p).toFixed(2)}`).join(" ");
    const area = `${line} L${x(t1).toFixed(2)},${H - PAD_B} L${x(t0).toFixed(2)},${H - PAD_B} Z`;
    const last = pts[pts.length - 1];
    const ticks = [0, 1, 2].map((i) => {
      const p = lo + ((hi - lo) * (2 - i)) / 2;
      return { y: y(p), label: fmtAxisPrice(p) };
    });
    const xTicks = [0, 0.5, 1].map((f, i) => {
      const t = t0 + (t1 - t0) * f;
      return { x: x(t), label: chartTick(t, range), anchor: i === 0 ? "start" as const : i === 2 ? "end" as const : "middle" as const };
    });
    const first = pts[0];
    const change = ((last.p - first.p) / first.p) * 100;
    return { line, area, last, lastX: x(last.t), lastY: y(last.p), ticks, xTicks, change };
  }, [chart, range]);

  const hasPoints = Boolean(chart && chart.points.length >= 2 && geom);

  return (
    <div className="chart-card">
      <div className="chart-frame" style={{ minHeight: 248 }}>
        {loading && !hasPoints ? (
          <div className="chart-skeleton" role="status" aria-live="polite">
            Loading chart for {assetSymbol} {range}…
          </div>
        ) : hasPoints && chart && geom ? (
          <>
            <svg
              className="chart-svg"
              viewBox={`0 0 ${W} ${H}`}
              role="img"
              aria-label={
                chart.summary ??
                `${assetSymbol} ${chart.rangeLabel} price chart from CoinGecko, ${chart.points.length} points.`
              }
              style={{ opacity: loading ? 0.55 : 1, transition: "opacity 160ms ease" }}
            >
              <title>{chart.summary ?? `Chart ${assetSymbol} ${chart.rangeLabel}`}</title>
              {geom.ticks.map((tick) => (
                <g key={tick.label + tick.y}>
                  <line
                    x1={PAD_L}
                    x2={W - PAD_R}
                    y1={tick.y}
                    y2={tick.y}
                    stroke="#35383A"
                    strokeWidth="1"
                    strokeDasharray="2 4"
                  />
                  <text className="chart-axis-label" x={W - PAD_R + 8} y={tick.y + 3}>
                    {tick.label}
                  </text>
                </g>
              ))}
              <line
                x1={PAD_L}
                x2={W - PAD_R}
                y1={H - PAD_B}
                y2={H - PAD_B}
                stroke="#35383A"
                strokeWidth="1"
              />
              <path d={geom.area} fill="rgba(233, 189, 120, 0.07)" />
              <path d={geom.line} fill="none" stroke="#E9BD78" strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round" />
              <line
                x1={geom.lastX}
                x2={geom.lastX}
                y1={PAD_T}
                y2={H - PAD_B}
                stroke="rgba(233, 189, 120, 0.35)"
                strokeWidth="1"
                strokeDasharray="2 3"
              />
              <circle cx={geom.lastX} cy={geom.lastY} r="4" fill="#101112" stroke="#E9BD78" strokeWidth="2" />
              {geom.xTicks.map((tick) => (
                <text
                  key={tick.label + tick.x}
                  className="chart-axis-label"
                  x={tick.x}
                  y={H - 8}
                  textAnchor={tick.anchor}
                >
                  {tick.label}
                </text>
              ))}
              <text className="chart-axis-title" x={PAD_L} y={12}>
                USD · {chart.rangeLabel} · WIB
              </text>
            </svg>
            {chart.summary ? <p className="chart-summary">{chart.summary}</p> : null}
          </>
        ) : (
          <div className="chart-empty" role="alert">
            <strong>Chart {assetSymbol} unavailable</strong>
            {chart?.error ? chart.error : "CoinGecko returned no data for this range."}
            <div style={{ marginTop: 10 }}>
              <button type="button" className="btn btn-sm" onClick={onRetry}>
                Retry
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="chart-foot">
        <span>
          Source: {chart?.source ?? "CoinGecko /coins/{id}/market_chart"} · 30-day series filtered to{" "}
          {chart?.rangeLabel ?? range} · {hasPoints ? `${chart?.points.length ?? 0} titik` : "tanpa titik"}
          {hasPoints && geom ? ` · perubahan jendela ${fmtChangePct(geom.change)}` : ""}
          {hasPoints && geom ? ` · terakhir ${fmtPriceUsd(geom.last.p)}` : ""}
        </span>
        <span className="attribution">
          {chart?.fetchedAt ? (
            <>
              Captured {new Date(chart.fetchedAt).toLocaleTimeString("en-US", { timeZone: "Asia/Jakarta", hour12: false }).replace(/\./g, ":")} WIB
              {chart.ageSeconds !== null ? ` · age ${chart.ageSeconds} sec` : ""}
              {chart.stale ? " · " : " · "}
            </>
          ) : null}
          {chart?.stale ? <span className="stale-tag">cache / stale</span> : "fresh"}
          {" · "}
          <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer noopener">
            Data by CoinGecko API
          </a>
        </span>
      </div>
      {chart?.stale && chart.error ? (
        <div className="banner banner-error" style={{ marginTop: 10 }} role="status">
          <span>
            Showing cached data after a provider failure: {chart.error}
          </span>
        </div>
      ) : null}
      {loading && hasPoints ? (
        <p className="chart-summary" role="status" aria-live="polite">
          Refreshing grafik…
        </p>
      ) : null}
    </div>
  );
}
