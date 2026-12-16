"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowLeft, ArrowUp, RefreshCw, Search, X } from "lucide-react";
import { defineComponent, useTriggerAction } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { MarketPoints, PriceChart } from "./MarketLibrary";
import {
  DETAIL_RANGES,
  DETAIL_RANGE_LABELS,
  detailRangeLabel,
  filterAndSortCatalogAssets,
  type AssetDetail,
  type CatalogAsset,
  type CatalogSortDirection,
  type CatalogSortKey,
  type DetailRange,
  type MarketCatalog,
} from "@/lib/domain/market-explorer";

export type MarketExplorerDetailStatus = "idle" | "loading" | "ready" | "error";

export type MarketExplorerContextValue = {
  catalog: MarketCatalog | null;
  detail: AssetDetail | null;
  detailStatus: MarketExplorerDetailStatus;
  detailError: string | null;
  requestedRange: DetailRange | null;
};

export const MarketExplorerContext = createContext<MarketExplorerContextValue>({
  catalog: null,
  detail: null,
  detailStatus: "idle",
  detailError: null,
  requestedRange: null,
});

const usd2 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const usd4 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 4 });
const usd8 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 8 });
const compactUsd = new Intl.NumberFormat("en-US", {
  style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 2,
});

function formatUsd(value: number | null): string {
  if (value === null) return "—";
  if (value >= 1) return usd2.format(value);
  if (value >= 0.01) return usd4.format(value);
  return usd8.format(value);
}

function formatVolume(value: number | null): string {
  return value === null ? "—" : compactUsd.format(value);
}

function formatChange(value: number | null): string {
  if (value === null) return "—";
  return (value > 0 ? "+" : "") + value.toFixed(2) + "%";
}

function changeClass(value: number | null): string | undefined {
  if (value === null || value === 0) return undefined;
  return value < 0 ? "price-down" : "price-up";
}

function formatUtcTime(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return null;
  return date.toLocaleTimeString("en-GB", { timeZone: "UTC", hour: "2-digit", minute: "2-digit" }) + " UTC";
}

function formatUtcDateTime(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return null;
  return date.toLocaleString("en-GB", {
    timeZone: "UTC", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
  }) + " UTC";
}

function formatAge(seconds: number | null): string | null {
  if (seconds === null) return null;
  if (seconds < 60) return seconds + "s";
  if (seconds < 3600) return Math.floor(seconds / 60) + "m";
  if (seconds < 86_400) return Math.floor(seconds / 3600) + "h";
  return Math.floor(seconds / 86_400) + "d";
}

function DataTime({ fetchedAt, ageSeconds, stale }: {
  fetchedAt: string | null; ageSeconds: number | null; stale: boolean;
}) {
  const time = formatUtcTime(fetchedAt);
  const age = formatAge(ageSeconds);
  return (
    <>
      {fetchedAt && time ? <time dateTime={fetchedAt}>{time}</time> : "time unavailable"}
      {age && <> · {age} old</>}
      {stale ? " · cached data" : " · fresh"}
    </>
  );
}

function CatalogProvenance({ catalog }: { catalog: MarketCatalog }) {
  return (
    <footer className="explorer-provenance">
      <p>
        <strong>Source</strong> {catalog.sourceLabel} <code title={catalog.endpoint}>{catalog.source}</code> · {catalog.attribution}
      </p>
      <p>
        <strong>Updated</strong>{" "}
        <DataTime fetchedAt={catalog.fetchedAt} ageSeconds={catalog.ageSeconds} stale={catalog.stale} />
      </p>
      {catalog.tokenPriceNote && <p className="explorer-token-note">{catalog.tokenPriceNote}</p>}
    </footer>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

type AssetDetailBodyProps = {
  detail: AssetDetail;
  detailStatus: MarketExplorerDetailStatus;
  detailError: string | null;
  requestedRange: DetailRange | null;
  onRangeChange: (range: DetailRange) => void;
  onRetry: () => void;
};

function AssetDetailBody({
  detail,
  detailStatus,
  detailError,
  requestedRange,
  onRangeChange,
  onRetry,
}: AssetDetailBodyProps) {
  const lastUpdated = formatUtcDateTime(detail.lastUpdated);
  const chartTime = formatUtcTime(detail.chartFetchedAt);
  const loading = detailStatus === "loading";
  const updatingLabel = requestedRange ? detailRangeLabel(requestedRange) : detail.rangeLabel;
  return (
    <>
      <header className="explorer-detail-head">
        <div className="explorer-detail-title">
          <h2>{detail.name}</h2>
          <p>
            <strong>{detail.symbol}</strong>
            {detail.issuer && <> · Issuer {detail.issuer}</>}
            <> · {detail.market === "stocks" ? "tokenized stock token" : "crypto"} · CoinGecko ID <code>{detail.id}</code></>
          </p>
        </div>
        <div className="explorer-detail-price">
          <span>{detail.priceKind === "token" ? "Token price (USD)" : "Price (USD)"}</span>
          <strong>{formatUsd(detail.priceUsd)}</strong>
          <span className={changeClass(detail.change24hPct)}>{formatChange(detail.change24hPct)} 24h</span>
        </div>
      </header>

      {detail.warning && <p className="explorer-warning" role="status">{detail.warning}</p>}

      <section
        className="explorer-chart"
        aria-label={detail.name + " " + detail.rangeLabel + " price chart"}
        aria-busy={loading || undefined}
      >
        <div className="explorer-section-head">
          <h3>{detail.rangeLabel} {detail.priceKind === "token" ? "token price history" : "price history"}</h3>
          <div className="explorer-chart-controls">
            {detail.market === "crypto" ? (
              <div className="explorer-ranges" role="group" aria-label="Chart range">
                {DETAIL_RANGES.map((range) => (
                  <button
                    key={range}
                    type="button"
                    aria-pressed={detail.range === range}
                    disabled={loading}
                    onClick={() => onRangeChange(range)}
                  >
                    {DETAIL_RANGE_LABELS[range]}
                  </button>
                ))}
              </div>
            ) : (
              <div className="explorer-range-fixed" role="group" aria-label="Chart range">
                <span className="explorer-badge">7D only</span>
                <span className="explorer-range-note">Stock token history is available for 7 days.</span>
              </div>
            )}
            {detail.chartStale && detail.chartAvailable && <span className="explorer-badge">Cached chart</span>}
          </div>
        </div>
        {loading && (
          <p className="status explorer-range-status" role="status">
            Updating to {updatingLabel} chart…
          </p>
        )}
        {detailStatus === "error" && detailError && (
          <div className="explorer-range-error">
            <p role="alert" className="status app-error">
              {detailError} Showing {detail.rangeLabel} data.
            </p>
            <button type="button" className="mcp-button explorer-retry" onClick={onRetry}>
              <RefreshCw size={14} aria-hidden="true" /> Try again
            </button>
          </div>
        )}
        {detail.chartAvailable ? (
          <MarketPoints.Provider value={detail.points}>
            <PriceChart key={detail.id + detail.range + (detail.chartFetchedAt ?? "")}
              symbol={detail.symbol + (detail.priceKind === "token" ? " token" : "")} />
          </MarketPoints.Provider>
        ) : (
          <p className="chart-empty" role="status">{detail.historyNote ?? "Price history is unavailable."}</p>
        )}
      </section>

      <dl className="explorer-facts">
        <Fact label="1h change"><span className={changeClass(detail.change1hPct)}>{formatChange(detail.change1hPct)}</span></Fact>
        <Fact label="24h change"><span className={changeClass(detail.change24hPct)}>{formatChange(detail.change24hPct)}</span></Fact>
        <Fact label="7d change"><span className={changeClass(detail.change7dPct)}>{formatChange(detail.change7dPct)}</span></Fact>
        <Fact label="24h volume">{formatVolume(detail.volume24hUsd)}</Fact>
        <Fact label="Market cap">{formatVolume(detail.marketCapUsd)}</Fact>
        <Fact label="24h low">{formatUsd(detail.low24hUsd)}</Fact>
        <Fact label="24h high">{formatUsd(detail.high24hUsd)}</Fact>
        {detail.market === "crypto"
          ? <Fact label="Market rank">{detail.rank ?? "—"}</Fact>
          : <Fact label="Issuer">{detail.issuer ?? "—"}</Fact>}
        <Fact label="Last updated">{lastUpdated ?? "—"}</Fact>
      </dl>

      {detail.market === "stocks" && (
        <section className="explorer-products" aria-label="Solana token contracts">
          <h3>Solana token contracts</h3>
          {detail.metadataUnavailable ? (
            <p className="status">Solana token metadata is unavailable.</p>
          ) : detail.products.length ? (
            <ul>
              {detail.products.map((product) => (
                <li key={product.mint}>
                  <span><strong>{product.name}</strong> ({product.symbol}){product.issuer ? " · " + product.issuer : ""}</span>
                  <code title={product.mint}>{product.mint.slice(0, 6)}…{product.mint.slice(-4)}</code>
                </li>
              ))}
            </ul>
          ) : (
            <p className="status">No Solana token contract is listed for this asset.</p>
          )}
        </section>
      )}

      <footer className="explorer-provenance">
        <p>
          <strong>Source</strong> {detail.sourceLabel} <code title={detail.endpoint}>{detail.source}</code> · {detail.attribution}
        </p>
        <p>
          <strong>Market data</strong>{" "}
          <DataTime fetchedAt={detail.fetchedAt} ageSeconds={detail.ageSeconds} stale={detail.stale} />
        </p>
        {detail.chartAvailable && (
          <p>
            <strong>Chart</strong> <code>{detail.chartSource}</code>
            {chartTime && <> · updated {chartTime}</>}
            {detail.chartStale ? " · cached data" : " · fresh"}
          </p>
        )}
        {detail.tokenPriceNote && <p className="explorer-token-note">{detail.tokenPriceNote}</p>}
      </footer>
    </>
  );
}

export const MarketExplorer = defineComponent({
  name: "MarketExplorer",
  description: "Interactive Patok market catalog with keyboard search, sorting, asset detail and chart.",
  props: z.object({
    market: z.enum(["crypto", "stocks"]),
    focus: z.string(),
  }),
  component: ({ props }) => {
    const context = useContext(MarketExplorerContext);
    const trigger = useTriggerAction();
    const [query, setQuery] = useState("");
    const [sortKey, setSortKey] = useState<CatalogSortKey>("price");
    const [direction, setDirection] = useState<CatalogSortDirection>("desc");
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const backRef = useRef<HTMLButtonElement>(null);
    const searchRef = useRef<HTMLInputElement>(null);
    const rowButtons = useRef(new Map<string, HTMLButtonElement>());
    const restoreFocusId = useRef<string | null>(null);
    const catalog = context.catalog;
    const detail = context.detail;

    const filtered = useMemo(
      () => catalog ? filterAndSortCatalogAssets(catalog.assets, query, sortKey, direction) : [],
      [catalog, query, sortKey, direction],
    );

    useEffect(() => {
      if (!catalog) return;
      if (selectedId !== null) {
        const frame = requestAnimationFrame(() => backRef.current?.focus());
        return () => cancelAnimationFrame(frame);
      }
      if (restoreFocusId.current) {
        const id = restoreFocusId.current;
        restoreFocusId.current = null;
        const frame = requestAnimationFrame(() => rowButtons.current.get(id)?.focus());
        return () => cancelAnimationFrame(frame);
      }
    }, [selectedId, catalog]);

    function requestDetail(market: "crypto" | "stocks", id: string, range: DetailRange, label: string) {
      const requested = market === "stocks" ? "7d" : range;
      void trigger(label, undefined, {
        type: "AssetDetail",
        params: { market, id, range: requested },
      });
    }

    if (!catalog) {
      if (detail) {
        return (
          <section className="market-card market-explorer" aria-label={"Asset details for " + detail.name} data-openui-component="MarketExplorer">
            <AssetDetailBody
              detail={detail}
              detailStatus={context.detailStatus}
              detailError={context.detailError}
              requestedRange={context.requestedRange}
              onRangeChange={(range) => requestDetail(
                detail.market, detail.id, range,
                "View " + detail.name + " " + detailRangeLabel(range) + " chart",
              )}
              onRetry={() => requestDetail(
                detail.market, detail.id, context.requestedRange ?? detail.range,
                "Retry " + detail.name + " details",
              )}
            />
          </section>
        );
      }
      return (
        <section className="market-card market-explorer" aria-label={props.market === "stocks" ? "Tokenized stocks" : "Crypto markets"} data-openui-component="MarketExplorer">
          <p className="status">Market data is unavailable. Reload the catalog and try again.</p>
        </section>
      );
    }

    const selected = selectedId ? catalog.assets.find((asset) => asset.id === selectedId) ?? null : null;
    const activeDetail = selectedId && detail && detail.id === selectedId && detail.market === catalog.market ? detail : null;
    const detailError = selectedId !== null && context.detailStatus === "error"
      ? context.detailError ?? "Could not load asset details. Try again."
      : null;

    function openAsset(asset: CatalogAsset) {
      setSelectedId(asset.id);
      requestDetail(catalog!.market, asset.id, "7d", "View " + asset.name + " details");
    }

    function backToList() {
      restoreFocusId.current = selectedId;
      setSelectedId(null);
    }

    function retry() {
      if (!selectedId) return;
      if (!activeDetail) backRef.current?.focus();
      requestDetail(catalog!.market, selectedId, context.requestedRange ?? "7d", "Retry " + selectedId + " details");
    }

    if (selectedId !== null) {
      return (
        <section className="market-card market-explorer" aria-label={catalog.title + " asset details"} data-openui-component="MarketExplorer">
          <button ref={backRef} type="button" className="explorer-back" onClick={backToList}>
            <ArrowLeft size={15} aria-hidden="true" /> Back to {catalog.market === "stocks" ? "stocks" : "crypto"} list
          </button>
          {activeDetail ? (
            <AssetDetailBody
              detail={activeDetail}
              detailStatus={context.detailStatus}
              detailError={detailError}
              requestedRange={context.requestedRange}
              onRangeChange={(range) => requestDetail(
                catalog.market, activeDetail.id, range,
                "View " + activeDetail.name + " " + detailRangeLabel(range) + " chart",
              )}
              onRetry={retry}
            />
          ) : detailError ? (
            <div className="explorer-detail-state">
              <h2>{selected?.name ?? "Asset details"}</h2>
              <p role="alert" className="status app-error">{detailError}</p>
              <button type="button" className="mcp-button explorer-retry" onClick={retry}>
                <RefreshCw size={14} aria-hidden="true" /> Try again
              </button>
            </div>
          ) : (
            <div className="explorer-detail-state">
              <h2>{selected?.name ?? "Asset details"}</h2>
              <p className="status" role="status">Loading chart and asset details…</p>
            </div>
          )}
        </section>
      );
    }

    const total = catalog.assets.length;
    const countText = total === 0
      ? "No assets available in this catalog"
      : "Showing " + filtered.length + " of " + total + " assets" +
        (catalog.truncated ? " (catalog shows the first " + total + " of " + catalog.count + ")" : "");

    return (
      <section className="market-card market-explorer" aria-label={catalog.title} data-openui-component="MarketExplorer">
        <header className="data-panel-header explorer-head">
          <div>
            <h2>{catalog.title}</h2>
            <strong>{catalog.count} {catalog.count === 1 ? "asset" : "assets"}</strong>
            <p>{catalog.note}</p>
          </div>
        </header>

        {catalog.warning && <p className="explorer-warning" role="status">{catalog.warning}</p>}

        <div
          className="explorer-toolbar"
          role="search"
          aria-label="Search and sort assets"
          onKeyDown={(event) => {
            const target = event.target;
            const editing = target instanceof HTMLElement &&
              (target.tagName === "INPUT" || target.tagName === "SELECT" || target.tagName === "TEXTAREA");
            if (event.key === "/" && !editing) {
              event.preventDefault();
              searchRef.current?.focus();
            }
          }}
        >
          <label className="explorer-search">
            <span className="sr-only">Search assets by name or ticker</span>
            <Search size={15} aria-hidden="true" />
            <input
              ref={searchRef}
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search name or ticker"
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          {query && (
            <button
              type="button"
              className="explorer-clear"
              onClick={() => { setQuery(""); searchRef.current?.focus(); }}
              aria-label="Clear search"
            >
              <X size={14} aria-hidden="true" /> Clear
            </button>
          )}
          <label className="explorer-sort">
            <span>Sort by</span>
            <select value={sortKey} onChange={(event) => setSortKey(event.target.value as CatalogSortKey)}>
              <option value="price">Price (USD)</option>
              <option value="change">24h change</option>
              <option value="volume">24h volume</option>
            </select>
          </label>
          <button
            type="button"
            className="explorer-direction"
            onClick={() => setDirection((current) => current === "desc" ? "asc" : "desc")}
            aria-label={direction === "desc" ? "Sort descending. Switch to ascending." : "Sort ascending. Switch to descending."}
          >
            {direction === "desc" ? <ArrowDown size={14} aria-hidden="true" /> : <ArrowUp size={14} aria-hidden="true" />}
            {direction === "desc" ? "High to low" : "Low to high"}
          </button>
        </div>

        <p className="status explorer-count" role="status" aria-live="polite">{countText}</p>
        {total === 0 ? (
          <p className="status">No assets are available in this catalog right now.</p>
        ) : filtered.length === 0 ? (
          <div className="explorer-empty">
            <p className="status">No assets match “{query.trim()}”. Try a different name or ticker.</p>
            <button type="button" className="mcp-button" onClick={() => { setQuery(""); searchRef.current?.focus(); }}>
              Clear search
            </button>
          </div>
        ) : (
          <div className="explorer-table" role="region" aria-label={catalog.title + " table"} tabIndex={0}>
            <table>
              <caption className="sr-only">
                {catalog.title} with {catalog.priceKind === "token" ? "token prices" : "spot prices"} in USD, 24-hour change and volume
              </caption>
              <thead>
                <tr>
                  <th scope="col">Asset</th>
                  <th scope="col">Ticker</th>
                  <th scope="col">{catalog.priceKind === "token" ? "Token price" : "Price"}</th>
                  <th scope="col">24h</th>
                  <th scope="col">Volume</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((asset) => (
                  <tr
                    key={asset.id}
                    className="explorer-row"
                    onClick={(event) => {
                      if (event.target instanceof Element && event.target.closest("button")) return;
                      openAsset(asset);
                    }}
                  >
                    <th scope="row">
                      <button
                        type="button"
                        className="explorer-asset-button"
                        ref={(node) => {
                          if (node) rowButtons.current.set(asset.id, node);
                          else rowButtons.current.delete(asset.id);
                        }}
                        onClick={() => openAsset(asset)}
                        aria-label={"View chart and details for " + asset.name + " (" + asset.symbol + ")"}
                      >
                        <span>{asset.name}</span>
                        {asset.issuer && <small>{asset.issuer}</small>}
                      </button>
                    </th>
                    <td><span className="explorer-ticker">{asset.symbol}</span></td>
                    <td>{formatUsd(asset.priceUsd)}</td>
                    <td className={changeClass(asset.change24hPct)}>{formatChange(asset.change24hPct)}</td>
                    <td>{formatVolume(asset.volume24hUsd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <CatalogProvenance catalog={catalog} />
      </section>
    );
  },
});
