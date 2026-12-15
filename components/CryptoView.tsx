"use client";

import { useEffect, useState } from "react";
import { fmtChangePct, fmtCompactUsd, fmtPriceUsd, wibShortDateTime } from "@/lib/client/format";
import { workspaceHref } from "@/lib/domain/workspace-tabs";
import type { CryptoMarketAsset, CryptoMarketsResponse } from "@/lib/server/crypto-market";
import { CryptoDetail } from "./CryptoDetail";
import { Sparkline } from "./Sparkline";
import styles from "./CryptoView.module.css";

type MarketsState =
  | { status: "loading" }
  | { status: "ready"; data: CryptoMarketsResponse }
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

function CoinLogo({ asset }: { asset: CryptoMarketAsset }) {
  if (!asset.imageUrl) {
    return <span className={styles.logoFallback} aria-hidden="true">{asset.symbol.slice(0, 1)}</span>;
  }
  return (
    <img
      className={styles.logo}
      src={asset.imageUrl}
      alt=""
      width={26}
      height={26}
      loading="lazy"
      decoding="async"
    />
  );
}

export function CryptoView({
  coin,
  onCoinChange,
}: {
  coin: string | null;
  onCoinChange: (id: string | null) => void;
}) {
  const [state, setState] = useState<MarketsState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: "loading" });
    fetch("/api/crypto/markets", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const body: unknown = await response.json().catch(() => null);
        if (!response.ok) {
          throw new Error(parseErrorMessage(body, "Crypto markets are unavailable."));
        }
        if (!controller.signal.aborted) {
          setState({ status: "ready", data: body as CryptoMarketsResponse });
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setState({
          status: "error",
          message: error instanceof Error ? error.message : "Crypto markets are unavailable.",
        });
      });
    return () => controller.abort();
  }, [attempt]);

  const data = state.status === "ready" ? state.data : null;
  const selected = data && coin ? data.assets.find((asset) => asset.id === coin) ?? null : null;

  return (
    <div>
      {!selected && <header className="view-head">
        <div>
          <h1 className="view-title">Crypto</h1>
          <p className="view-sub">
            Top assets by market cap plus Solana (SOL). Prices and 7-day sparklines are read-only CoinGecko data.
          </p>
        </div>
        <span className="attribution">
          <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer noopener">
            Data by CoinGecko API
          </a>
        </span>
      </header>}

      {state.status === "error" ? (
        <div className="banner banner-error" role="alert" style={{ marginBottom: 14 }}>
          <span>{state.message}</span>
          <button className="btn btn-sm" type="button" onClick={() => setAttempt((n) => n + 1)}>
            Retry
          </button>
        </div>
      ) : null}

      {state.status === "loading" ? (
        <section className={`overview-card workspace-panel ${styles.stateCard}`} aria-label="Crypto markets loading">
          <p role="status">Loading crypto markets from CoinGecko…</p>
        </section>
      ) : null}

      {data?.stale && (
        <div className={`banner banner-neutral ${styles.notice}`} role="status">
          <span>
            Showing cached crypto markets from {wibShortDateTime(data.fetchedAt)} ({data.ageSeconds ?? "—"}s old)
            {data.error ? ` · ${data.error.message}` : ""}.
          </span>
        </div>
      )}

      {data && coin && !selected && (
        <div className={`banner banner-neutral ${styles.notice}`} role="status">
          <span>
            Coin <code>{coin}</code> is not in the current market catalog (top 20 by market cap plus SOL).
          </span>
          <button className="btn btn-sm" type="button" onClick={() => onCoinChange(null)}>
            Show full table
          </button>
        </div>
      )}

      {selected && data ? (
        <CryptoDetail
          key={selected.id}
          asset={selected}
          maxRangeSupported={data.capabilities.maxRange}
          solTradeEnabled={data.capabilities.solTrade === true}
          onClose={() => onCoinChange(null)}
        />
      ) : null}

      {data && !selected ? (
        <section className={`overview-card workspace-panel ${styles.tableCard}`} aria-labelledby="crypto-table-title">
          <div className={styles.tableHead}>
            <div>
              <h2 id="crypto-table-title">Cryptocurrency prices by market cap</h2>
              <p className={styles.tableSub}>
                {data.count} assets · fetched {wibShortDateTime(data.fetchedAt)}
                {data.stale ? " · cached" : " · fresh"}
                {data.solPinned ? " · SOL pinned from the same bulk response" : ""}
              </p>
            </div>
            <button className="btn btn-sm" type="button" onClick={() => setAttempt((n) => n + 1)}>
              Refresh
            </button>
          </div>
          <div className={styles.tableScroll}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col" className={styles.colRank}>#</th>
                  <th scope="col" className={styles.colCoin}>Coin</th>
                  <th scope="col" className={styles.colRight}>Price</th>
                  <th scope="col" className={`${styles.colRight} ${styles.col1h}`}>1h</th>
                  <th scope="col" className={styles.colRight}>24h</th>
                  <th scope="col" className={`${styles.colRight} ${styles.col7d}`}>7d</th>
                  <th scope="col" className={`${styles.colRight} ${styles.colVolume}`}>24h Volume</th>
                  <th scope="col" className={`${styles.colRight} ${styles.colCap}`}>Market Cap</th>
                  <th scope="col" className={`${styles.colSpark} ${styles.colSparkHead}`}>Last 7 Days</th>
                </tr>
              </thead>
              <tbody>
                {data.assets.map((asset) => {
                  const href = workspaceHref("crypto", { coin: asset.id });
                  const active = coin === asset.id;
                  const sparkTone =
                    (asset.change7dPct ?? (asset.sparkline7d.length >= 2
                      ? asset.sparkline7d[asset.sparkline7d.length - 1] - asset.sparkline7d[0]
                      : 0)) >= 0
                      ? styles.sparkUp
                      : styles.sparkDown;
                  return (
                    <tr
                      key={asset.id}
                      className={`${styles.row} ${active ? styles.rowActive : ""}`}
                      onClick={() => onCoinChange(asset.id)}
                    >
                      <td className={styles.colRank}>{asset.rank ?? "—"}</td>
                      <td className={styles.colCoin}>
                        <a
                          className={styles.coinLink}
                          href={href}
                          onClick={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            onCoinChange(asset.id);
                          }}
                        >
                          <CoinLogo asset={asset} />
                          <span className={styles.coinNames}>
                            <strong>{asset.name}</strong>
                            <small>
                              {asset.symbol}
                              {asset.pinned ? " · pinned" : ""}
                            </small>
                          </span>
                        </a>
                      </td>
                      <td className={styles.colRight}>{fmtPriceUsd(asset.priceUsd)}</td>
                      <td className={`${styles.colRight} ${styles.col1h} ${changeClass(asset.change1hPct)}`}>
                        {fmtChangePct(asset.change1hPct)}
                      </td>
                      <td className={`${styles.colRight} ${changeClass(asset.change24hPct)}`}>
                        {fmtChangePct(asset.change24hPct)}
                      </td>
                      <td className={`${styles.colRight} ${styles.col7d} ${changeClass(asset.change7dPct)}`}>
                        {fmtChangePct(asset.change7dPct)}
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
          <div className={styles.tableFoot}>
            Source: {data.source} · {data.endpoint.split("?")[0]} · Read-only market data. Click a coin to open its
            detail and chart.
          </div>
        </section>
      ) : null}
    </div>
  );
}
