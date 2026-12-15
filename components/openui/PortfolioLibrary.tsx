"use client";

import { createContext, useContext, useState } from "react";
import { ArrowRight, RefreshCw } from "lucide-react";
import { action, createLibrary, defineAction, defineComponent, useTriggerAction } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { ASSETS, ASSET_SYMBOLS } from "@/lib/domain/assets";

const amount = z.number().finite().nonnegative().nullable();
export const portfolioSchema = z.object({
  address: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/),
  asOf: z.iso.datetime(),
  totalUsd: amount,
  assets: z.array(z.object({
    symbol: z.enum(ASSET_SYMBOLS),
    amount: z.string().regex(/^\d+(?:\.\d+)?$/).nullable(),
    valueUsd: amount,
    priceStale: z.boolean(),
  })).length(3).refine((assets) => new Set(assets.map(({ symbol }) => symbol)).size === 3),
});
export type PortfolioSnapshot = z.infer<typeof portfolioSchema>;
export const PortfolioData = createContext<PortfolioSnapshot | null>(null);

export const formatPortfolioUsd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format;

const PortfolioWalletAction = defineAction({
  name: "PortfolioWallet",
  description: "Refresh this portfolio or open finalized activity for the same public wallet.",
  params: z.object({ address: z.string(), view: z.enum(["portfolio", "activity"]) }),
});
const PortfolioChartAction = defineAction({
  name: "PortfolioChart",
  description: "Open the market chart for a portfolio asset.",
  params: z.object({ symbol: z.enum(ASSET_SYMBOLS) }),
});

const PortfolioCard = defineComponent({
  name: "PortfolioCard",
  description: "Inspect tracked holdings, estimated allocation and wallet activity.",
  props: z.object({
    refresh: action(),
    activity: action(),
    solChart: action(),
    jupChart: action(),
    usdcChart: action(),
  }),
  component: ({ props }) => {
    const portfolio = useContext(PortfolioData);
    const trigger = useTriggerAction();
    const [symbol, setSymbol] = useState<(typeof ASSET_SYMBOLS)[number] | null>(null);
    if (!portfolio) return null;
    const { totalUsd, assets, address } = portfolio;
    const selected = assets.find((asset) => asset.symbol === symbol);
    const chartActions = { SOL: props.solChart, JUP: props.jupChart, USDC: props.usdcChart };
    const weight = (value: number | null) => totalUsd && value !== null ? value / totalUsd * 100 : null;
    const selectedWeight = selected ? weight(selected.valueUsd) : null;

    return (
      <section className="market-card portfolio-card" aria-label="Tracked portfolio" data-openui-component="PortfolioCard">
        <header className="portfolio-heading">
          <div>
            <h2>Tracked portfolio</h2>
            <strong>{totalUsd === null ? "Total unavailable" : formatPortfolioUsd(totalUsd)}</strong>
            <p><code title={address}>{address.slice(0, 6)}…{address.slice(-6)}</code> · Solana mainnet</p>
          </div>
          <button className="mcp-button" type="button" onClick={() => trigger("Refresh balances", undefined, props.refresh)}>
            <RefreshCw size={14} aria-hidden="true" /> Refresh balances
          </button>
        </header>
        <div className="portfolio-allocation">
          <h3>Allocation by estimated USD value</h3>
          {totalUsd !== null && totalUsd > 0 ? (
            <div className="portfolio-allocation-bar" aria-hidden="true">
              {assets.map((asset) => <span key={asset.symbol} data-asset={asset.symbol}
                data-muted={symbol !== null && symbol !== asset.symbol} style={{ flexGrow: weight(asset.valueUsd) ?? 0 }} />)}
            </div>
          ) : <p className="status">{totalUsd === null ? "Some balances or prices are unavailable." : "No tracked holdings at this address."}</p>}
          <ul className="portfolio-holdings" aria-label="Tracked assets">
            {assets.map((asset) => {
              const share = weight(asset.valueUsd);
              return (
                <li key={asset.symbol}>
                  <button type="button" aria-pressed={asset.symbol === symbol} onClick={() => setSymbol(asset.symbol)}>
                    <span className="portfolio-asset-dot" data-asset={asset.symbol} aria-hidden="true" />
                    <span><strong>{asset.symbol}</strong><small>{asset.amount ?? "Balance unavailable"}</small></span>
                    <span><strong>{asset.valueUsd === null ? "—" : formatPortfolioUsd(asset.valueUsd)}</strong>
                      <small>{share === null ? "—" : share.toFixed(1) + "%"}</small></span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
        {selected && (
          <div className="portfolio-detail" aria-live="polite">
            <div>
              <strong>{ASSETS[selected.symbol].name}</strong>
              <p>{selected.amount === null ? "Balance unavailable" : selected.amount + " " + selected.symbol}
                {selectedWeight !== null && " · " + selectedWeight.toFixed(1) + "% of tracked value"}</p>
              {selected.priceStale && <p>Estimated value uses a cached price.</p>}
            </div>
            <button type="button" className="mcp-button" onClick={() =>
              trigger("View " + selected.symbol + " chart", undefined, chartActions[selected.symbol])}>
              View {selected.symbol} chart <ArrowRight size={14} aria-hidden="true" />
            </button>
          </div>
        )}
        <footer className="portfolio-footer">
          <p>Native SOL, JUP and USDC only. Balances from Solana RPC. Prices by CoinGecko API.
            {assets.some((asset) => asset.priceStale) && " Some prices are cached."}
            {" "}<time dateTime={portfolio.asOf}>{new Date(portfolio.asOf).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", timeZone: "UTC" })} UTC</time>
          </p>
          <button type="button" className="mcp-button" onClick={() => trigger("View wallet activity", undefined, props.activity)}>
            Wallet activity <ArrowRight size={14} aria-hidden="true" />
          </button>
        </footer>
      </section>
    );
  },
});

export const portfolioOpenUiLibrary = createLibrary({
  root: "PortfolioCard",
  components: [PortfolioCard],
  actions: [PortfolioWalletAction, PortfolioChartAction],
});
