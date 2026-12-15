"use client";

import { useEffect, useState } from "react";
import { CryptoPriceChart } from "@/components/CryptoPriceChart";
import { fmtPriceUsd, wibShortDateTime } from "@/lib/client/format";
import { ASSETS } from "@/lib/domain/assets";
import type { CryptoChartResponse, CryptoRange } from "@/lib/server/crypto-market";
import styles from "./trade.module.css";

const ranges = { "24h": "24H", "7d": "7D", "30d": "1M", "90d": "3M" } as const;
type State = { kind: "loading" | "error" } | { kind: "ready"; data: CryptoChartResponse };

export function TradeChart() {
  const [range, setRange] = useState<CryptoRange>("24h");
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<State>({ kind: "loading" });
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
      setState({ kind: "error" });
    }, 15_000);
    setState({ kind: "loading" });
    void fetch(`/api/crypto/chart?id=${ASSETS.SOL.coingeckoId}&range=${range}`, {
      cache: "no-store",
      signal: controller.signal,
    }).then(async (response) => {
      if (!response.ok) throw new Error();
      const data: CryptoChartResponse = await response.json();
      if (!Array.isArray(data.points) || data.points.length < 2) throw new Error();
      if (!controller.signal.aborted) setState({ kind: "ready", data });
    }).catch(() => {
      if (!controller.signal.aborted) setState({ kind: "error" });
    }).finally(() => clearTimeout(timer));
    return () => { clearTimeout(timer); controller.abort(); };
  }, [range, attempt]);

  return (
    <section className={`${styles.surface} ${styles.chart}`} aria-labelledby="trade-chart">
      <header className={styles.chartHeader}>
        <div><h2 id="trade-chart">Price history</h2>
          {state.kind === "ready" && <strong>{fmtPriceUsd(state.data.points.at(-1)?.price ?? null)}</strong>}
        </div>
        <div className={styles.ranges} role="group" aria-label="Chart time range">
          {Object.entries(ranges).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={value === range} onClick={() => setRange(value as CryptoRange)}>{label}</button>
          ))}
        </div>
      </header>
      {state.kind === "ready" ? (
        <>
          {state.data.stale && <p className={styles.muted}>Cached chart · {wibShortDateTime(state.data.fetchedAt)}</p>}
          <CryptoPriceChart points={state.data.points} range={range} symbol="SOL" />
        </>
      ) : (
        <div className={styles.chartState}>
          {state.kind === "loading" ? <p role="status">Loading SOL prices…</p> : (
            <><p role="status">SOL prices are unavailable.</p>
              <button className={styles.secondary} onClick={() => setAttempt((n) => n + 1)}>Try again</button></>
          )}
        </div>
      )}
      <footer className={styles.muted}>CoinGecko · USD</footer>
    </section>
  );
}
