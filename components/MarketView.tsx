"use client";

import { useMemo, useState, type FormEvent } from "react";
import { ASSETS } from "@/lib/domain/assets";
import { computeReferenceOutput, formatAtomicId, formatUnits } from "@/lib/domain/atomic";
import type { RangeKey } from "@/lib/domain/schemas";
import type { AssetSymbol } from "@/lib/domain/assets";
import type { MarketSnapshot } from "@/lib/server/market-service";
import {
  fmtChangePct,
  fmtCompactUsd,
  fmtInteger,
  fmtPriceUsd,
  parseUiDecimal,
  shortAddress,
  wibShortDateTime,
} from "@/lib/client/format";
import { SolanaNetwork } from "./SolanaNetwork";
import { PriceChart } from "./PriceChart";
import { TokenIcon } from "./TokenIcon";

export type CreateReviewValues = {
  amountAtomic: string;
  minOutAtomic: string;
  amountSol: string;
  minOutUsdc: string;
};

type Props = {
  snapshot: MarketSnapshot | null;
  loading: boolean;
  error: string | null;
  range: RangeKey;
  asset: AssetSymbol;
  onRangeChange: (range: RangeKey) => void;
  onAssetChange: (asset: AssetSymbol) => void;
  onRetry: () => void;
  onCreateReview: (values: CreateReviewValues) => Promise<string | null>;
  creating: boolean;
};

const RANGES: Array<{ value: RangeKey; label: string }> = [
  { value: "24h", label: "24H" },
  { value: "7d", label: "7D" },
  { value: "30d", label: "30D" },
];

const ASSET_ORDER: AssetSymbol[] = ["SOL", "JUP", "USDC"];

export function MarketView({
  snapshot,
  loading,
  error,
  range,
  asset,
  onRangeChange,
  onAssetChange,
  onRetry,
  onCreateReview,
  creating,
}: Props) {
  const [amountInput, setAmountInput] = useState("0.1");
  const [minInput, setMinInput] = useState("5.45");
  const [formError, setFormError] = useState<string | null>(null);

  const selected = snapshot?.assets.find((a) => a.symbol === asset) ?? null;
  const solAsset = snapshot?.assets.find((a) => a.symbol === "SOL") ?? null;
  const usdcAsset = snapshot?.assets.find((a) => a.symbol === "USDC") ?? null;

  const reference = useMemo(() => {
    if (!solAsset?.priceUsd || !usdcAsset?.priceUsd) return null;
    try {
      const inAtomic = parseUiDecimal(amountInput, ASSETS.SOL.decimals);
      const refAtomic = computeReferenceOutput(
        inAtomic,
        solAsset.priceUsd,
        usdcAsset.priceUsd,
        ASSETS.SOL.decimals,
        ASSETS.USDC.decimals,
      );
      return { refAtomic };
    } catch {
      return null;
    }
  }, [amountInput, solAsset?.priceUsd, usdcAsset?.priceUsd]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    try {
      const amountAtomic = parseUiDecimal(amountInput, ASSETS.SOL.decimals);
      const minOutAtomic = parseUiDecimal(minInput, ASSETS.USDC.decimals);
      const err = await onCreateReview({
        amountAtomic: amountAtomic.toString(),
        minOutAtomic: minOutAtomic.toString(),
        amountSol: formatUnits(amountAtomic, ASSETS.SOL.decimals),
        minOutUsdc: formatUnits(minOutAtomic, ASSETS.USDC.decimals),
      });
      if (err) setFormError(err);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Invalid amount.");
    }
  }

  function applyReferenceOffset(offsetUnits: bigint) {
    if (!reference) return;
    let next = reference.refAtomic + offsetUnits;
    if (next <= 0n) next = 1n;
    setMinInput(formatUnits(next, ASSETS.USDC.decimals));
    setFormError(null);
  }

  const warnings = snapshot?.warnings.filter((warning) => !warning.includes("trending pools")) ?? [];

  return (
    <div>
      <div className="view-head">
        <div>
          <h1 className="view-title" tabIndex={-1}>Market overview</h1>
          <p className="view-sub">
            Track Solana assets and compare an indicative swap quote with your minimum.
          </p>
        </div>
        <span className="attribution">
          <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer noopener">
            Data by CoinGecko API
          </a>
        </span>
      </div>

      {error ? (
        <div className="banner banner-error" role="alert" style={{ marginBottom: 14 }}>
          <span>{error}</span>
          <button type="button" className="btn btn-sm" onClick={onRetry}>
            Retry
          </button>
        </div>
      ) : null}

      {warnings.length > 0 ? (
        <div className="banner banner-neutral" role="status" style={{ marginBottom: 14 }}>
          <span>
            {warnings.length === 1 ? warnings[0] : `${warnings[0]} (+${warnings.length - 1} other source warnings)`}
            {warnings.length > 1 ? (
              <span className="muted"> · {warnings.slice(1).join(" | ")}</span>
            ) : null}
          </span>
        </div>
      ) : null}

      <div className="market-grid">
        <div className="overview-main">
          <section className="overview-card snapshot-card" aria-label="Market snapshot">
          <div className="price-head">
            <div className="price-block">
              <div className="price-id">
                <strong>
                  {asset} / USD
                </strong>
                <span>{ASSETS[asset].name}</span>
              </div>
              <div className="price-line">
                <span className="price-value" aria-label={`${asset} price in USD`}>
                  {selected?.priceUsd !== null && selected?.priceUsd !== undefined
                    ? fmtPriceUsd(selected.priceUsd)
                    : loading
                      ? "…"
                      : "—"}
                </span>
                <span className={`price-change${(selected?.change24hPct ?? 0) > 0 ? " up" : ""}`}>
                  {selected?.change24hPct !== null && selected?.change24hPct !== undefined
                    ? `${fmtChangePct(selected.change24hPct)} · 24H`
                    : "24H —"}
                </span>
              </div>
              <p className="price-meta">
                {selected?.priceUpdatedAt ? (
                  <>
                    CoinGecko price · {wibShortDateTime(selected.priceUpdatedAt)} · age{" "}
                    {selected.priceAgeSeconds ?? "—"} sec
                    {selected.priceStale ? (
                      <>
                        {" · "}
                        <span className="stale-tag">stale (&gt;120 sec)</span>
                      </>
                    ) : (
                      " · fresh"
                    )}
                  </>
                ) : (
                  <>
                    CoinGecko reference price unavailable
                    {snapshot?.price.error ? ` · ${snapshot.price.error}` : ""}
                  </>
                )}
              </p>
            </div>

            <div className="range-group" role="group" aria-label="Chart time range">
              {RANGES.map((r) => (
                <button
                  key={r.value}
                  type="button"
                  className="range-btn"
                  aria-pressed={range === r.value}
                  onClick={() => onRangeChange(r.value)}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>

          <PriceChart
            chart={snapshot?.chart ?? null}
            loading={loading}
            range={range}
            assetSymbol={asset}
            onRetry={onRetry}
          />

          </section>
          <section className="swap-card" aria-labelledby="swap-card-title">
            <div className="swap-card-head">
              <h3 id="swap-card-title">Review SOL → USDC</h3>
              <span className="chip chip-honey">Indicative · read-only</span>
            </div>
            <form onSubmit={handleSubmit} noValidate>
              <div className="swap-form">
                <div>
                  <label className="field-label" htmlFor="amount-sol">
                    SOL amount
                  </label>
                  <div className="input-wrap">
                    <input
                      id="amount-sol"
                      name="amountSol"
                      inputMode="decimal"
                      autoComplete="off"
                      spellCheck={false}
                      value={amountInput}
                      onChange={(e) => {
                        setAmountInput(e.target.value);
                        setFormError(null);
                      }}
                      aria-describedby="swap-prompt-preview"
                    />
                    <span className="input-suffix"><TokenIcon symbol="SOL" small /> SOL</span>
                  </div>
                </div>
                <div>
                  <label className="field-label" htmlFor="min-usdc">
                    Your minimum USDC
                  </label>
                  <div className="input-wrap">
                    <input
                      id="min-usdc"
                      name="minOutUsdc"
                      inputMode="decimal"
                      autoComplete="off"
                      spellCheck={false}
                      value={minInput}
                      onChange={(e) => {
                        setMinInput(e.target.value);
                        setFormError(null);
                      }}
                    />
                    <span className="input-suffix"><TokenIcon symbol="USDC" small /> USDC</span>
                  </div>
                </div>
              </div>

              {reference ? (
                <div className="swap-presets">
                  <button
                    type="button"
                    className="preset-btn"
                    onClick={() => applyReferenceOffset(-50_000n)}
                    title="Set minimum 0.05 USDC below the CoinGecko reference"
                  >
                    Below reference (−0.05 USDC)
                  </button>
                  <button
                    type="button"
                    className="preset-btn"
                    onClick={() => applyReferenceOffset(50_000n)}
                    title="Set minimum 0.05 USDC above the CoinGecko reference"
                  >
                    Above reference (+0.05 USDC)
                  </button>
                  <span className="muted" style={{ fontSize: 11, alignSelf: "center" }}>
                    CoinGecko reference: {amountInput || "0"} SOL ≈{" "}
                    {formatAtomicId(reference.refAtomic, ASSETS.USDC.decimals, { maxFractionDigits: 2 })} USDC
                  </span>
                </div>
              ) : null}

              <p className="prompt-preview" id="swap-prompt-preview">
                <span className="prompt-prefix">PROMPT</span>
                Review quote <strong>{amountInput || "…"} SOL → USDC</strong>, minimum{" "}
                <strong>{minInput || "…"} USDC</strong>. Indicative review only.
              </p>

              {formError ? (
                <div className="banner banner-error swap-error" role="alert">
                  <span>{formError}</span>
                </div>
              ) : null}

              <div className="swap-actions">
                <span className="attribution">
                  SOL → USDC · 1 USDC = 1,000,000 atomic units
                </span>
                <button type="submit" className="btn btn-primary" disabled={creating}>
                  {creating ? "Fetching quote…" : "Review quote"}
                </button>
              </div>
            </form>
          </section>
        </div>

        <aside className="overview-aside" aria-label="Solana market details">
          <section className="overview-card watchlist" aria-labelledby="watchlist-title">
            <h3 id="watchlist-title">Watchlist</h3>
            {ASSET_ORDER.map((symbol) => {
              const item = snapshot?.assets.find((entry) => entry.symbol === symbol);
              return <button key={symbol} type="button" className="watch-row"
                aria-pressed={asset === symbol} onClick={() => onAssetChange(symbol)}>
                <TokenIcon symbol={symbol} />
                <span><strong>{symbol}</strong><small>{ASSETS[symbol].name}</small></span>
                <span className="watch-value"><strong>{fmtPriceUsd(item?.priceUsd)}</strong>
                  <small className={(item?.change24hPct ?? 0) > 0 ? "watch-up" : undefined}>
                    {fmtChangePct(item?.change24hPct)} · 24H
                  </small>
                </span>
              </button>;
            })}
          </section>
          <SolanaNetwork />
          <section className="pools-panel" aria-labelledby="pools-title">
          <div className="pools-head">
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <h3 id="pools-title">Solana on-chain trending pools</h3>
              <span className="chip">Solana</span>
            </div>
            <p>
              Trending Solana pools from CoinGecko Onchain.
              {" "}
              {snapshot?.trending.stale && snapshot.trending.pools.length > 0 ? (
                <span className="stale-tag">cache / stale</span>
              ) : snapshot?.trending.fetchedAt ? (
                `Updated ${wibShortDateTime(snapshot.trending.fetchedAt)}`
              ) : null}
            </p>
          </div>

          {snapshot?.trending.pools.length ? (
            <>
              <div className="pools-list">
                {snapshot.trending.pools.slice(0, 6).map((pool) => (
                  <article key={pool.id} className="pool-card">
                    <div className="pool-top">
                      <span className="pool-name" title={pool.name}>
                        {pool.name}
                      </span>
                      <span className="pool-dex" title={pool.dex}>
                        {pool.dex}
                      </span>
                    </div>
                    <div className="pool-metrics">
                      <div className="pool-metric">
                        <span>Base price</span>
                        <strong title={pool.basePriceUsd !== null ? `$${pool.basePriceUsd}` : undefined}>
                          {fmtPriceUsd(pool.basePriceUsd)}
                        </strong>
                      </div>
                      <div className="pool-metric">
                        <span>Vol 24h</span>
                        <strong>{fmtCompactUsd(pool.volume24hUsd)}</strong>
                      </div>
                      <div className="pool-metric">
                        <span>24h change</span>
                        <strong className={(pool.priceChange24hPct ?? 0) > 0 ? "up" : ""}>
                          {fmtChangePct(pool.priceChange24hPct)}
                        </strong>
                      </div>
                      <div className="pool-metric">
                        <span>Buys / Sells</span>
                        <strong>
                          {pool.txns24h ? `${fmtInteger(pool.txns24h.buys)} / ${fmtInteger(pool.txns24h.sells)}` : "—"}
                        </strong>
                      </div>
                    </div>
                    <div className="pool-foot">
                      <span className="mono" title={pool.poolAddress}>
                        pool {shortAddress(pool.poolAddress)}
                      </span>
                      <a href={pool.explorerUrl} target="_blank" rel="noreferrer noopener">
                        Solscan ↗
                      </a>
                    </div>
                  </article>
                ))}
              </div>
              <div className="pools-foot">
                {snapshot.trending.error ? (
                  <div className="banner banner-error" style={{ marginBottom: 8 }}>
                    <span>Showing cached pools: {snapshot.trending.error}</span>
                  </div>
                ) : null}
                Source: {snapshot.trending.source} · {snapshot.trending.pools.length} pools from the provider response
                {" · "}
                <a className="link" href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer noopener">
                  Solana on-chain data by CoinGecko API
                </a>
              </div>
            </>
          ) : (
            <div className="pools-empty">
              {loading ? (
                "Loading trending Solana pools…"
              ) : (
                <>
                  <strong>Trending pools unavailable.</strong>
                  <br />
                  {snapshot?.trending.error ? "CoinGecko Onchain is unavailable." : "CoinGecko Onchain returned no pool data."}
                  <div style={{ marginTop: 10 }}>
                    <button type="button" className="btn btn-sm" onClick={onRetry}>
                      Retry
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
          </section>
        </aside>
      </div>
    </div>
  );
}
