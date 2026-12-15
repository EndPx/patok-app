"use client";

import { MarketSnapshot } from "./ui/market-snapshot";
import type { ChartView } from "@/lib/server/market-service";
type Props = {
  chart: ChartView | null;
  loading: boolean;
  range: "24h" | "7d" | "30d";
  assetSymbol: string;
  onRetry: () => void;
};

export function PriceChart({ chart, loading, range, assetSymbol, onRetry }: Props) {
  const hasPoints = Boolean(chart && chart.points.length >= 2);
  return (
    <div className="chart-card">
      <div className="chart-frame">
        {loading && !hasPoints ? (
          <div className="chart-skeleton" role="status" aria-live="polite">
            Loading chart for {assetSymbol} {range}…
          </div>
        ) : hasPoints && chart ? (
          <>
            <MarketSnapshot points={chart.points} range={range} symbol={assetSymbol} />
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
          {chart?.rangeLabel ?? range} · {hasPoints ? `${chart?.points.length ?? 0} points` : "tanpa points"}
        </span>
        <span className="attribution">
          {chart?.fetchedAt ? (
            <>
              Captured {new Date(chart.fetchedAt).toLocaleTimeString("en-US", { timeZone: "Asia/Jakarta", hour12: false }).replace(/\./g, ":")} WIB
              {chart.ageSeconds !== null ? ` · age ${chart.ageSeconds} sec` : ""}
              {chart.stale ? " · " : " · "}
            </>
          ) : null}
          {chart?.stale ? <span className="stale-tag">cache / stale</span> : chart?.fetchedAt ? "fresh" : "unavailable"}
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
          Refreshing chart…
        </p>
      ) : null}
    </div>
  );
}
