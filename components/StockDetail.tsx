"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { fmtChangePct, fmtCompactUsd, fmtPriceUsd } from "@/lib/client/format";
import type { StockDetailResponse, StockMarketAsset, StocksMode } from "@/lib/server/stocks-market";
import { CryptoPriceChart } from "./CryptoPriceChart";
import { Sparkline } from "./Sparkline";
import styles from "./AssetDetail.module.css";

export function StockDetail({ initial, mode }: { initial: StockMarketAsset; mode: StocksMode }) {
  const [result, setResult] = useState<StockDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [side, setSide] = useState<"buy" | "sell" | null>(null);
  const [mint, setMint] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ id: initial.id, range: "7d" });
    fetch(`/api/stocks?${query}`, { signal: controller.signal })
      .then(async (response) => response.ok ? await response.json() as StockDetailResponse : null)
      .then((detail) => {
        if (!controller.signal.aborted) setResult(detail);
      })
      .catch(() => {})
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [initial.id]);

  const asset = result?.asset ?? initial;
  const products = result?.products ?? [];
  const product = products.find((item) => item.mint === mint);
  const xStock = (result?.mode ?? mode) === "xstocks-fallback";

  return (
    <section className={styles.asset} aria-labelledby="stock-title">
      <Link className={`btn btn-sm ${styles.back}`} href="/apps?tab=stocks">← Stocks</Link>
      <div className={styles.layout}>
        <div className={styles.summary}>
          <div className={styles.identity}>
            {asset.imageUrl && <img src={asset.imageUrl} alt="" width={44} height={44} />}
            <div>
              <h1 id="stock-title">{asset.name}</h1>
              <small>{asset.symbol} · {xStock ? "xStocks" : "Tokenized stock"}</small>
            </div>
          </div>
          <strong className={styles.price}>{fmtPriceUsd(asset.priceUsd)}</strong>
          <span>{fmtChangePct(asset.change24hPct)} · 24h</span>
          <div className={styles.actions} role="group" aria-label={`Trade ${asset.symbol}`}>
            {(["buy", "sell"] as const).map((action) => (
              <button key={action} className="btn btn-sm" type="button" aria-pressed={side === action} onClick={() => setSide(action)}>
                {action === "buy" ? "Buy" : "Sell"}
              </button>
            ))}
          </div>
          {side && (
            <div className={styles.productPanel}>
              {products.length > 0 && (
                <>
                  <label htmlFor="stock-product">Solana token</label>
                  <select id="stock-product" value={mint} onChange={(event) => setMint(event.target.value)}>
                    <option value="">Choose a token</option>
                    {products.map((item) => (
                      <option key={item.mint} value={item.mint}>
                        {item.name} ({item.symbol}){item.issuer ? ` · ${item.issuer}` : ""}
                      </option>
                    ))}
                  </select>
                </>
              )}
              {product && (
                <p className={styles.muted}>
                  {product.symbol} · {product.network}<br />
                  <code>{product.mint}</code>
                </p>
              )}
              <p className={styles.muted} role="status">
                {loading ? "Loading Solana tokens…" : products.length
                  ? "Trading is unavailable for these tokens."
                  : !result || result.metadataUnavailable ? "Solana token data is unavailable." : "No Solana tokens are listed."}
              </p>
            </div>
          )}
          <dl className={styles.stats}>
            {(product?.issuer ?? asset.issuer) && <div><dt>Issuer</dt><dd>{product?.issuer ?? asset.issuer}</dd></div>}
            <div><dt>Market cap</dt><dd>{fmtCompactUsd(asset.marketCapUsd)}</dd></div>
            <div><dt>24h volume</dt><dd>{fmtCompactUsd(asset.volume24hUsd)}</dd></div>
            <div><dt>24h low / high</dt><dd>{fmtPriceUsd(asset.low24hUsd)} / {fmtPriceUsd(asset.high24hUsd)}</dd></div>
          </dl>
        </div>
        <div className={styles.chart}>
          <h2>7-day price history</h2>
          <p className={styles.chartCaption}>
            CoinGecko · {xStock ? "xStocks token price" : "Aggregated token prices"} · USD
            {result?.chartStale && " · Cached"}
          </p>
          {loading ? <p role="status">Loading price history…</p>
            : result && result.points.length >= 2 ? <CryptoPriceChart points={result.points} range="7d" symbol={asset.symbol} />
            : asset.sparkline7d.length >= 2 ? (
              <>
                <Sparkline values={asset.sparkline7d} width={720} height={240} className={styles.indicator} />
                <p className={styles.chartCaption}>7-day trend · timestamps and volume unavailable</p>
              </>
            ) : <p role="status">Price history is unavailable.</p>}
        </div>
      </div>
    </section>
  );
}
