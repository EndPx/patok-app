"use client";

import { useEffect, useState } from "react";
import {
  fmtChangePct,
  fmtCompactUsd,
  fmtPriceUsd,
  wibShortDateTime,
} from "@/lib/client/format";
import type {
  CryptoChartResponse,
  CryptoMarketAsset,
  CryptoRange,
} from "@/lib/server/crypto-market";
import { CryptoPriceChart } from "./CryptoPriceChart";
import Link from "next/link";
import layout from "./AssetDetail.module.css";
import styles from "./CryptoView.module.css";

const RANGES: Array<{ key: CryptoRange; label: string; description: string; requiresPaidPlan?: boolean }> = [
  { key: "24h", label: "24H", description: "24 hours" },
  { key: "7d", label: "7D", description: "7 days" },
  { key: "30d", label: "1M", description: "1 month" },
  { key: "90d", label: "3M", description: "3 months" },
  { key: "1y", label: "1Y", description: "1 year" },
  { key: "max", label: "Max", description: "Maximum available history", requiresPaidPlan: true },
];

type ChartState =
  | { status: "loading" }
  | { status: "ready"; data: CryptoChartResponse }
  | { status: "error"; message: string };

function changeTone(value: number | null): string {
  if (value === null || !Number.isFinite(value) || value === 0) return styles.changeNeutral ?? "";
  return value > 0 ? styles.changeUp ?? "" : styles.changeDown ?? "";
}

export function CryptoDetail({
  asset,
  maxRangeSupported,
  solTradeEnabled,
  onClose,
}: {
  asset: CryptoMarketAsset;
  maxRangeSupported: boolean;
  solTradeEnabled: boolean;
  onClose: () => void;
}) {
  const [showUnavailable, setShowUnavailable] = useState(false);
  const [range, setRange] = useState<CryptoRange>("24h");
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<ChartState>({ status: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: "loading" });
    fetch(`/api/crypto/chart?id=${encodeURIComponent(asset.id)}&range=${encodeURIComponent(range)}`, {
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
          throw new Error(
            typeof message === "string" && message ? message : "CoinGecko chart data is unavailable.",
          );
        }
        if (!controller.signal.aborted) {
          setState({ status: "ready", data: body as CryptoChartResponse });
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setState({
          status: "error",
          message: error instanceof Error ? error.message : "CoinGecko chart data is unavailable.",
        });
      });
    return () => controller.abort();
  }, [asset.id, range, attempt]);

  const data = state.status === "ready" ? state.data : null;
  const chartCapability = data?.capabilities.maxRange ?? maxRangeSupported;

  return (
    <section className={layout.asset} aria-labelledby="crypto-detail-title">
      <button className={`btn btn-sm ${layout.back}`} type="button" onClick={onClose}>&larr; Crypto</button>
      <div className={layout.layout}>
        <div className={layout.summary}>
          <div className={layout.identity}>
            {asset.imageUrl && <img src={asset.imageUrl} alt="" width={44} height={44} />}
            <div>
              <h1 id="crypto-detail-title">{asset.name}</h1>
              <small>{asset.symbol}{asset.rank !== null && ` · Rank #${asset.rank}`}</small>
            </div>
          </div>
          <strong className={layout.price}>{fmtPriceUsd(asset.priceUsd)}</strong>
          <span className={changeTone(asset.change24hPct)}>{fmtChangePct(asset.change24hPct)} · 24h</span>
          <div className={layout.actions}>
            {(["buy", "sell"] as const).map((side) => {
              const label = side === "buy" ? "Buy" : "Sell";
              return asset.id === "solana" && solTradeEnabled
                ? <Link key={side} className="btn btn-sm" href={`/apps/trade?side=${side}&asset=sol`}>{label}</Link>
                : <button key={side} className="btn btn-sm" type="button" onClick={() => setShowUnavailable(true)}>{label}</button>;
            })}
          </div>
          {showUnavailable && <p className={layout.muted} role="status">Trading is unavailable for {asset.symbol}.</p>}
          <dl className={layout.stats}>
            <div><dt>Market cap</dt><dd>{fmtCompactUsd(asset.marketCapUsd)}</dd></div>
            <div><dt>24h volume</dt><dd>{fmtCompactUsd(asset.volume24hUsd)}</dd></div>
            <div><dt>24h low / high</dt><dd>{fmtPriceUsd(asset.low24hUsd)} / {fmtPriceUsd(asset.high24hUsd)}</dd></div>
            {asset.fdvUsd !== null && <div><dt>FDV</dt><dd>{fmtCompactUsd(asset.fdvUsd)}</dd></div>}
          </dl>
        </div>
        <div className={layout.chart}>
          <div className={styles.chartHead}>
            <h2>Price history</h2>
            <div className={styles.rangeGroup} role="group" aria-label="Chart time range">
              {RANGES.map((item) => {
                const unsupported = item.requiresPaidPlan === true && !chartCapability;
                return (
                  <button
                    key={item.key}
                    type="button"
                    className={styles.rangeBtn}
                    aria-pressed={range === item.key}
                    disabled={unsupported}
                    title={unsupported ? "Max range requires a CoinGecko Pro API plan" : item.description}
                    onClick={() => setRange(item.key)}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
            {!maxRangeSupported && (
              <span className={styles.rangeNote}>Max range requires a CoinGecko Pro plan.</span>
            )}
          </div>

          {state.status === "loading" ? (
            <p className={styles.chartState} role="status">
              Loading {asset.symbol} {range.toUpperCase()} price and volume chart…
            </p>
          ) : state.status === "error" ? (
            <div className={`${styles.chartState} ${styles.chartError}`} role="alert">
              <p>{state.message}</p>
              <button className="btn btn-sm" type="button" onClick={() => setAttempt((n) => n + 1)}>
                Try again
              </button>
            </div>
          ) : (
            <>
              {data?.stale && (
                <div className={`banner banner-neutral ${styles.notice}`} role="status">
                  Showing cached chart from {wibShortDateTime(data.fetchedAt)} ({data.ageSeconds ?? "—"}s old)
                  {data.error ? ` · ${data.error.message}` : ""}.
                </div>
              )}
              <CryptoPriceChart points={data?.points ?? []} range={range} symbol={asset.symbol} />
              <p className={layout.chartCaption}>CoinGecko &middot; USD</p>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
