import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import { formatActivityBaseAmount, getSolanaActivity } from "./solana-activity";
import { getTrackedPortfolio } from "./mcp-portfolio";
import { getCryptoMarkets } from "./crypto-market";
import { getStocksMarkets } from "./stocks-market";
import { walletAddressSchema } from "@/lib/providers/solana-wallet";
import { patokAppMeta } from "./mcp-app-resource";

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 5 });
const abbreviated = new Intl.NumberFormat("en-US", {
  style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 2,
});
const price = (amount: number | null) => amount === null ? "—" : usd.format(amount);

type DataRow = { values: string[]; trend?: number | null; series?: number[] };
type PanelData = {
  title: string;
  note: string;
  headline?: string;
  columns: string[];
  rows: DataRow[];
};

function catalogProgram(panel: PanelData) {
  const lines = panel.rows.map(({ values, trend, series }, index) =>
    "row" + index + " = DataRow(" + JSON.stringify(values) + ", " +
    JSON.stringify(trend == null ? "" : trend < 0 ? "down" : "up") + ", " +
    JSON.stringify(series ?? []) + ")",
  );
  const args = [panel.title, panel.note, panel.headline ?? "", panel.columns].map((arg) => JSON.stringify(arg));
  args.push("[" + panel.rows.map((_, index) => "row" + index).join(", ") + "]");
  return ["root = DataPanel(" + args.join(", ") + ")", ...lines].join("\n");
}

function panelResult(kind: "crypto" | "stocks" | "portfolio" | "activity", panel: PanelData, extra: Record<string, unknown> = {}) {
  return {
    content: [{
      type: "text" as const,
      text: [panel.title, panel.headline, panel.note, ...panel.rows.map(({ values }) => values.join(" · "))].filter(Boolean).join("\n"),
    }],
    structuredContent: { ...extra, openUi: { kind, program: catalogProgram(panel) } },
  };
}

function portfolioProgram(address: string) {
  const wallet = JSON.stringify(address);
  return "root = PortfolioCard(@PortfolioWallet(" + wallet + ', "portfolio"), @PortfolioWallet(' +
    wallet + ', "activity"), @PortfolioChart("SOL"), @PortfolioChart("JUP"), @PortfolioChart("USDC"))';
}

function failed(message: string) {
  return { isError: true, content: [{ type: "text" as const, text: message }] };
}

export function registerDashboardTools(server: McpServer) {
  registerAppTool(server, "asset_catalog", {
    title: "Patok crypto and stock-token markets",
    description: "Show live CoinGecko crypto or tokenized stock prices, 24-hour changes and volume. Stock prices refer to the listed tokens.",
    inputSchema: z.object({ market: z.enum(["crypto", "stocks"]) }),
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
    _meta: patokAppMeta,
  }, async ({ market }) => {
    try {
      const stocks = market === "stocks";
      const data = stocks ? await getStocksMarkets() : await getCryptoMarkets();
      const title = stocks ? "Tokenized stocks" : "Crypto markets";
      const note = [
        stocks ? "Token prices in USD" : "Prices in USD",
        data.attribution,
        ("fallback" in data && data.fallback) ? "xStocks catalog" : null,
        data.stale ? "Cached data" : null,
      ].filter(Boolean).join(" · ");
      const rows = data.assets.slice(0, 16).map((asset) => ({
        values: [
          asset.name, asset.symbol.toUpperCase(), price(asset.priceUsd),
          asset.change24hPct == null ? "—" : (asset.change24hPct > 0 ? "+" : "") + asset.change24hPct.toFixed(2) + "%",
          asset.volume24hUsd == null ? "—" : abbreviated.format(asset.volume24hUsd),
        ],
        trend: asset.change24hPct,
        series: asset.sparkline7d.filter(Number.isFinite).filter((_, index, points) => index % 6 === 0 || index === points.length - 1),
      }));
      return panelResult(market, {
        title, note, headline: new Intl.NumberFormat("en-US").format(data.count) + " assets",
        columns: ["Asset", "Ticker", "USD", "24h", "Volume", "7d"], rows,
      }, { count: data.count, source: data.source, stale: data.stale });
    } catch {
      return failed("CoinGecko market data is unavailable. Try again in a moment.");
    }
  });

  registerAppTool(server, "account_snapshot", {
    title: "Patok portfolio and activity",
    description: "Read tracked Solana balances or recent finalized activity for a public Solana wallet address explicitly supplied by the user.",
    inputSchema: z.object({ address: walletAddressSchema, view: z.enum(["portfolio", "activity"]) }),
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
    _meta: patokAppMeta,
  }, async ({ address, view }) => {
    try {
      if (view === "portfolio") {
        const portfolio = await getTrackedPortfolio(address);
        return panelResult(view, {
          title: "Tracked portfolio",
          note: portfolio.scope + " · Solana RPC balances · CoinGecko indicative USD" +
            (portfolio.assets.some((asset) => asset.priceStale) ? " · Cached prices" : ""),
          headline: portfolio.complete ? price(portfolio.totalUsd) : "Total unavailable",
          columns: ["Asset", "Balance", "Est. value", "Weight"],
          rows: portfolio.assets.map((asset) => {
            const weight = portfolio.totalUsd && asset.valueUsd !== null ? 100 * asset.valueUsd / portfolio.totalUsd : null;
            return { values: [asset.symbol, asset.amount ?? "Unavailable", price(asset.valueUsd), weight === null ? "—" : weight.toFixed(1) + "%"] };
          }),
        }, { portfolio, portfolioProgram: portfolioProgram(portfolio.address) });
      }

      const activity = await getSolanaActivity(address);
      return panelResult(view, {
        title: "Recent finalized activity",
        note: "Solana mainnet" + (activity.stale ? " · Cached activity" : ""),
        headline: activity.count + (activity.count === 1 ? " transaction" : " transactions"),
        columns: ["Signature", "Time", "Net change", "Status"],
        rows: activity.items.map((item) => ({
          values: [
            item.signature.slice(0, 6) + "…" + item.signature.slice(-4),
            item.blockTimeIso ?? "—",
            item.amountAtomic != null && item.decimals != null
              ? formatActivityBaseAmount(item.amountAtomic, item.decimals) + " " + (item.assetSymbol ?? "")
              : "—",
            item.status === "success" ? "Finalized" : "Failed",
          ],
          trend: item.status === "success" ? null : -1,
        })),
      }, { activity });
    } catch {
      return failed("Solana wallet data is unavailable. Check the address or try again shortly.");
    }
  });
}
