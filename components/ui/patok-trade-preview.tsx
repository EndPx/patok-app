"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { CryptoPriceChart } from "@/components/CryptoPriceChart";
import { fmtPriceUsd } from "@/lib/client/format";
import type { CryptoChartResponse } from "@/lib/server/crypto-market";
import styles from "@/app/landing.module.css";

const ranges = ["24h", "7d", "30d"] as const;
type Range = (typeof ranges)[number];
type Side = "buy" | "sell";

export function TradePreview() {
  const [range, setRange] = useState<Range>("7d");
  const [chart, setChart] = useState<CryptoChartResponse>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [side, setSide] = useState<Side>("sell");
  const [amounts, setAmounts] = useState({ buy: "10", sell: "0.1" });

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/crypto/chart?id=solana&range=${range}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Chart unavailable");
        const data: CryptoChartResponse = await response.json();
        if (data.points.length < 2) throw new Error("Chart unavailable");
        if (!controller.signal.aborted) setChart(data);
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [range, retry]);

  const price = chart?.points.at(-1)?.price;
  const amount = Number(amounts[side]);
  const selling = side === "sell";
  const inputToken = selling ? "SOL" : "USDC";
  const outputToken = selling ? "USDC" : "SOL";
  const result = price && amount > 0 ? (selling ? amount * price : amount / price) : undefined;

  return (
    <div className={styles.bezel}>
      <div className={styles.dashboard}>
        <div className={styles.dashbar}>
          <span><img src="/icon.png" alt="" width={20} height={20} /> Patok</span>
          <span>Trade preview</span>
        </div>
        <div className={styles.dashboardBody}>
          <section className={styles.market} aria-label="Solana chart">
            <div className={styles.marketHeader}>
              <div className={styles.token}><img src="/tokens/sol.png" width={32} height={32} alt="" /><div><strong>Solana</strong><small>SOL / USD</small></div></div>
              <div className={styles.ranges} aria-label="Chart range">
                {ranges.map((option) => (
                  <button key={option} type="button" aria-pressed={range === option} onClick={() => {
                    if (option === range) return;
                    setChart(undefined);
                    setFailed(false);
                    setRange(option);
                  }}>{option}</button>
                ))}
              </div>
            </div>
            <div className={styles.price}>{price ? fmtPriceUsd(price) : "—"}</div>
            <div className={styles.chartArea}>
              {chart ? <CryptoPriceChart points={chart.points} range={range} symbol="SOL" /> : (
                <div className={styles.chartStatus} role="status">
                  {failed ? <>Price history is unavailable. <button type="button" onClick={() => {
                    setFailed(false);
                    setRetry((count) => count + 1);
                  }}>Retry</button></> : "Loading SOL price history…"}
                </div>
              )}
            </div>
            <div className={styles.source}>
              <a href="https://www.coingecko.com/en/api"><img src="/tech/coingecko.png" width={18} height={18} alt="" />CoinGecko</a>
              {chart && <span>{chart.stale ? "Last available data" : "Latest chart price"}</span>}
            </div>
          </section>
          <section className={styles.trade} aria-label="SOL and USDC trade preview">
            <div className={styles.sides} aria-label="Trade direction">
              {(["buy", "sell"] as const).map((option) => <button key={option} type="button" aria-pressed={side === option} onClick={() => setSide(option)}>{option === "buy" ? "Buy" : "Sell"}</button>)}
            </div>
            <h2 className={styles.tradeTitle}>{selling ? "Sell SOL" : "Buy SOL"}</h2>
            <label className={styles.amount}>
              <span>Amount</span>
              <span className={styles.amountRow}>
                <input aria-label={`Amount in ${inputToken}`} inputMode="decimal" value={amounts[side]} onChange={(event) => {
                  const value = event.target.value;
                  if (/^\d{0,10}(\.\d{0,9})?$/.test(value)) setAmounts((previous) => ({ ...previous, [side]: value }));
                }} />
                <strong><img src={selling ? "/tokens/sol.png" : "/tokens/usdc.png"} width={16} height={16} alt="" />{inputToken}</strong>
              </span>
            </label>
            <dl className={styles.tradeDetails}>
              <div><dt>Pay with</dt><dd>{inputToken}</dd></div>
              <div><dt>Estimated output</dt><dd><output>{result !== undefined ? result.toLocaleString("en-US", { maximumFractionDigits: selling ? 4 : 8 }) : "—"}</output> {outputToken}</dd></div>
            </dl>
            {selling ? (
              <Link className={styles.review} href="/apps?tab=review">Open quote review <ArrowUpRight size={16} aria-hidden="true" /></Link>
            ) : (
              <Link className={styles.review} href="/apps?tab=crypto&coin=solana">Explore SOL market <ArrowUpRight size={16} aria-hidden="true" /></Link>
            )}
            <p>{selling ? "Market estimate. Set your amount and minimum in Review Quote." : "Market estimate based on the latest chart price."}</p>
          </section>
        </div>
      </div>
    </div>
  );
}
