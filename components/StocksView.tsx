"use client";

import { useEffect, useMemo, useState } from "react";
import { fmtChangePct, fmtCompactUsd, fmtPriceUsd, wibShortDateTime } from "@/lib/client/format";
import type { StocksResponse } from "@/lib/server/stocks-market";
import { Sparkline } from "./Sparkline";
import styles from "./StocksView.module.css";

type StocksState =
  | { status: "loading" }
  | { status: "ready"; data: StocksResponse }
  | { status: "error"; message: string };

function parseErrorMessage(body: unknown, fallback: string): string {
  if (body && typeof body === "object" && "error" in body) {
    const message = (body as { error?: { message?: unknown } }).error?.message;
    if (typeof message === "string" && message) return message;
  }
  return fallback;
}

function changeClass(value: number | null): string {
  if (value === null || !Number.isFinite(value) || value === 0) return styles.changeNeutral;
  return value > 0 ? styles.changeUp : styles.changeDown;
}

export function StocksView() {
  const [state, setState] = useState<StocksState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [issuerFilter, setIssuerFilter] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: "loading" });
    fetch("/api/stocks", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const body: unknown = await response.json().catch(() => null);
        if (!response.ok) {
          throw new Error(parseErrorMessage(body, "Tokenized stock data is unavailable."));
        }
        if (!controller.signal.aborted) {
          setState({ status: "ready", data: body as StocksResponse });
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setState({
          status: "error",
          message: error instanceof Error ? error.message : "Tokenized stock data is unavailable.",
        });
      });
    return () => controller.abort();
  }, [attempt]);

  const data = state.status === "ready" ? state.data : null;
  const assets = useMemo(() => {
    if (!data) return [];
    if (!issuerFilter) return data.assets;
    return data.assets.filter((asset) => asset.issuer === issuerFilter);
  }, [data, issuerFilter]);

  useEffect(() => {
    if (data && issuerFilter && !data.issuers.includes(issuerFilter)) setIssuerFilter(null);
  }, [data, issuerFilter]);

  return (
    <div>
      <header className="view-head">
        <div>
          <h1 className="view-title">Stocks</h1>
          <p className="view-sub">
            Tokenized stock tokens from CoinGecko real-world-asset markets. Prices are token prices, not underlying
            share prices.
          </p>
        </div>
        {data && (
          <span className="attribution">
            <a href={data.attributionUrl} target="_blank" rel="noreferrer noopener">
              {data.attribution}
            </a>
          </span>
        )}
      </header>

      {state.status === "error" ? (
        <div className="banner banner-error" role="alert" style={{ marginBottom: 14 }}>
          <span>{state.message}</span>
          <button className="btn btn-sm" type="button" onClick={() => setAttempt((n) => n + 1)}>
            Retry
          </button>
        </div>
      ) : null}

      {state.status === "loading" ? (
        <section className={`overview-card workspace-panel ${styles.stateCard}`} aria-label="Stocks loading">
          <p role="status">Loading tokenized stocks from CoinGecko…</p>
        </section>
      ) : null}

      {data ? (
        <>
          <div className={`banner banner-neutral ${styles.priceNote}`} role="note">
            <span>
              <strong>Token price, not share price.</strong> {data.note}
            </span>
          </div>

          {data.fallback && (
            <div className={`banner banner-neutral ${styles.fallbackNote}`} role="status">
              <span>
                <strong>xStocks fallback active.</strong> CoinGecko RWA stock markets were unavailable
                {data.fallbackReason ? ` (${data.fallbackReason.message})` : ""}. Showing the labelled xStocks catalog
                from <code>{data.endpoint.split("?")[0]}</code> instead.
              </span>
            </div>
          )}

          {data.stale && (
            <div className={`banner banner-neutral ${styles.notice}`} role="status">
              <span>
                Showing cached stock-token data from {wibShortDateTime(data.fetchedAt)} ({data.ageSeconds ?? "—"}s old)
                {data.error ? ` · ${data.error.message}` : ""}.
              </span>
            </div>
          )}

          <section className={`overview-card workspace-panel ${styles.tableCard}`} aria-labelledby="stocks-table-title">
            <div className={styles.tableHead}>
              <div>
                <h2 id="stocks-table-title">Tokenized stock markets</h2>
                <p className={styles.tableSub}>
                  {data.label} · {data.count} tokens · source {data.source}
                  {data.issuer ? ` · issuer filter ${data.issuer}` : ""}
                  {" · "}fetched {wibShortDateTime(data.fetchedAt)}
                  {data.stale ? " · cached" : " · fresh"}
                </p>
              </div>
              <div className={styles.headActions}>
                <span className={data.fallback ? styles.modeFallback : styles.modePrimary}>
                  {data.fallback ? "xStocks fallback" : "CoinGecko RWA"}
                </span>
                <button className="btn btn-sm" type="button" onClick={() => setAttempt((n) => n + 1)}>
                  Refresh
                </button>
              </div>
            </div>

            {data.issuers.length > 1 && (
              <div className={styles.issuerFilter} role="group" aria-label="Filter by issuer">
                <span className={styles.filterLabel}>Issuer</span>
                <button
                  type="button"
                  className={styles.filterBtn}
                  aria-pressed={issuerFilter === null}
                  onClick={() => setIssuerFilter(null)}
                >
                  All ({data.assets.length})
                </button>
                {data.issuers.map((issuer) => {
                  const count = data.assets.filter((asset) => asset.issuer === issuer).length;
                  return (
                    <button
                      key={issuer}
                      type="button"
                      className={styles.filterBtn}
                      aria-pressed={issuerFilter === issuer}
                      onClick={() => setIssuerFilter(issuer)}
                    >
                      {issuer} ({count})
                    </button>
                  );
                })}
              </div>
            )}

            {assets.length === 0 ? (
              <p className={styles.empty} role="status">No tokenized stock tokens are available for this filter.</p>
            ) : (
              <div className={styles.tableScroll}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th scope="col" className={styles.colAsset}>Token</th>
                      <th scope="col" className={styles.colIssuer}>Issuer</th>
                      <th scope="col" className={styles.colRight}>Token price</th>
                      <th scope="col" className={styles.colRight}>24h</th>
                      <th scope="col" className={`${styles.colRight} ${styles.colVolume}`}>24h Volume</th>
                      <th scope="col" className={`${styles.colRight} ${styles.colCap}`}>Market Cap</th>
                      <th scope="col" className={`${styles.colSpark} ${styles.colSparkHead}`}>Last 7 Days</th>
                    </tr>
                  </thead>
                  <tbody>
                    {assets.map((asset) => {
                      const sparkTone =
                        (asset.change7dPct ?? (asset.sparkline7d.length >= 2
                          ? asset.sparkline7d[asset.sparkline7d.length - 1] - asset.sparkline7d[0]
                          : 0)) >= 0
                          ? styles.sparkUp
                          : styles.sparkDown;
                      return (
                        <tr key={`${asset.id}:${asset.issuer ?? "none"}`} className={styles.row}>
                          <td className={styles.colAsset}>
                            <div className={styles.assetCell}>
                              {asset.imageUrl ? (
                                <img className={styles.logo} src={asset.imageUrl} alt="" width={28} height={28} loading="lazy" decoding="async" />
                              ) : (
                                <span className={styles.logoFallback} aria-hidden="true">{asset.symbol.slice(0, 1)}</span>
                              )}
                              <span className={styles.assetNames}>
                                <strong>{asset.name}</strong>
                                <small>{asset.symbol}</small>
                              </span>
                            </div>
                          </td>
                          <td className={styles.colIssuer}>{asset.issuer ?? "—"}</td>
                          <td className={styles.colRight}>
                            <strong className={styles.tokenPrice}>{fmtPriceUsd(asset.priceUsd)}</strong>
                          </td>
                          <td className={`${styles.colRight} ${changeClass(asset.change24hPct)}`}>
                            {fmtChangePct(asset.change24hPct)}
                          </td>
                          <td className={`${styles.colRight} ${styles.colVolume}`}>{fmtCompactUsd(asset.volume24hUsd)}</td>
                          <td className={`${styles.colRight} ${styles.colCap}`}>{fmtCompactUsd(asset.marketCapUsd)}</td>
                          <td className={`${styles.colSpark} ${sparkTone}`}>
                            <Sparkline values={asset.sparkline7d} width={128} height={36} className={styles.sparkline} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <div className={styles.tableFoot}>
              Source: {data.source} · {data.endpoint.split("?")[0]} · These are onchain tokenized-stock token prices,
              never the underlying stock&apos;s spot price. Read-only data; no orders, signatures, or transactions are
              prepared or submitted.
              {data.assets.some((asset) => asset.sparkline7d.length === 0) &&
                " Sparklines are shown only when the provider returns them; missing series are marked —."}
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}
