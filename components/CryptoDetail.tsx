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
  CryptoSourceIssue,
} from "@/lib/server/crypto-market";
import { CryptoPriceChart } from "./CryptoPriceChart";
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
  | { status: "idle" | "loading" }
  | { status: "ready"; data: CryptoChartResponse }
  | { status: "error"; message: string; issue: CryptoSourceIssue | null };

function compactNumber(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 }).format(value);
}

function changeTone(value: number | null): string {
  if (value === null || !Number.isFinite(value) || value === 0) return styles.changeNeutral ?? "";
  return value > 0 ? styles.changeUp ?? "" : styles.changeDown ?? "";
}

export function CryptoDetail({
  asset,
  maxRangeSupported,
  onClose,
}: {
  asset: CryptoMarketAsset;
  maxRangeSupported: boolean;
  onClose: () => void;
}) {
  const [range, setRange] = useState<CryptoRange>("24h");
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<ChartState>({ status: "loading" });

  useEffect(() => {
    setRange("24h");
  }, [asset.id]);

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
          issue: null,
        });
      });
    return () => controller.abort();
  }, [asset.id, range, attempt]);

  const data = state.status === "ready" ? state.data : null;
  const chartCapability = data?.capabilities.maxRange ?? maxRangeSupported;

  return (
    <section className={styles.detail} aria-labelledby="crypto-detail-title">
      <div className={styles.detailHead}>
        <div className={styles.detailIdentity}>
          {asset.imageUrl ? (
            <img className={styles.logoLarge} src={asset.imageUrl} alt="" width={44} height={44} loading="lazy" />
          ) : (
            <span className={styles.logoFallback} aria-hidden="true">{asset.symbol.slice(0, 1)}</span>
          )}
          <div>
            <div className={styles.detailTitleRow}>
              <h2 id="crypto-detail-title">{asset.name}</h2>
              <span className={styles.symbolBadge}>{asset.symbol}</span>
              {asset.rank !== null && <span className={styles.rankBadge}>Rank #{asset.rank}</span>}
              {asset.pinned && <span className={styles.pinBadge}>Pinned</span>}
            </div>
            <p className={styles.detailSub}>
              Token price in USD · CoinGecko ID <code>{asset.id}</code>
              {asset.lastUpdated ? ` · updated ${wibShortDateTime(asset.lastUpdated)}` : ""}
            </p>
          </div>
        </div>
        <button className="btn btn-sm" type="button" onClick={onClose}>Close detail</button>
      </div>

      <div className={styles.detailBody}>
        <div className={styles.detailPriceRow}>
          <strong className={styles.detailPrice}>{fmtPriceUsd(asset.priceUsd)}</strong>
          <span className={`${styles.changePill} ${changeTone(asset.change24hPct)}`}>
            {fmtChangePct(asset.change24hPct)} · 24H
          </span>
          <span className={`${styles.changePill} ${changeTone(asset.change7dPct)}`}>
            {fmtChangePct(asset.change7dPct)} · 7D
          </span>
        </div>

        <dl className={styles.statsGrid}>
          <div>
            <dt>Market cap</dt>
            <dd>{fmtCompactUsd(asset.marketCapUsd)}</dd>
          </div>
          <div>
            <dt>24h volume</dt>
            <dd>{fmtCompactUsd(asset.volume24hUsd)}</dd>
          </div>
          <div>
            <dt>24h high / low</dt>
            <dd>{asset.high24hUsd !== null || asset.low24hUsd !== null
              ? `${fmtPriceUsd(asset.high24hUsd)} / ${fmtPriceUsd(asset.low24hUsd)}`
              : "—"}</dd>
          </div>
          <div>
            <dt>FDV</dt>
            <dd>{fmtCompactUsd(asset.fdvUsd)}</dd>
          </div>
          <div>
            <dt>Circulating supply</dt>
            <dd>{compactNumber(asset.circulatingSupply)}{asset.circulatingSupply !== null ? ` ${asset.symbol}` : ""}</dd>
          </div>
          <div>
            <dt>Max supply</dt>
            <dd>{compactNumber(asset.maxSupply)}</dd>
          </div>
        </dl>

        <div className={styles.chartHead}>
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

        {state.status === "loading" || state.status === "idle" ? (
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
            <div className={styles.chartFoot}>
              <span>
                Source: {data?.source} · {data?.label} · {data?.pointCount ?? 0} points · volume shown only for exact
                CoinGecko timestamps (— when unavailable)
              </span>
              <span>
                {data?.fetchedAt ? `Fetched ${wibShortDateTime(data.fetchedAt)}` : ""}
                {data?.stale ? " · cached" : data?.fetchedAt ? " · fresh" : ""}
              </span>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
