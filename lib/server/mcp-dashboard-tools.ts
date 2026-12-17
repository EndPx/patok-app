import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import { formatActivityBaseAmount, getSolanaActivity } from "./solana-activity";
import { getTrackedPortfolio } from "./mcp-portfolio";
import { getCryptoMarkets } from "./crypto-market";
import { getStocksMarkets } from "./stocks-market";
import { walletAddressSchema } from "@/lib/providers/solana-wallet";
import { patokAppMeta } from "./mcp-app-resource";
import {
  assetDetailText,
  buildCryptoCatalogExplorer,
  buildStocksCatalogExplorer,
  catalogText,
  getMarketAssetDetail,
  MarketDetailError,
} from "./market-explorer";
import { detailRangeSchema, marketKindSchema, type MarketKind } from "@/lib/domain/market-explorer";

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

function activityProgram(address: string) {
  return "root = ActivityCard(@RefreshActivity(" + JSON.stringify(address) + "))";
}

function explorerProgram(market: MarketKind, focus: string | null) {
  return "root = MarketExplorer(" + JSON.stringify(market) + ", " + JSON.stringify(focus ?? "") + ")";
}

function failed(message: string) {
  return { isError: true, content: [{ type: "text" as const, text: message }] };
}

export function registerDashboardTools(server: McpServer) {
  registerAppTool(server, "asset_catalog", {
    title: "Patok crypto and stock-token markets",
    description: "Show live CoinGecko crypto or tokenized stock token prices, 24-hour changes and volume for interactive search, sorting and chart details. Stock prices refer to the listed tokens, not underlying share prices.",
    inputSchema: z.object({ market: marketKindSchema }),
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
    _meta: patokAppMeta,
  }, async ({ market }) => {
    try {
      const stocks = market === "stocks";
      const catalog = stocks
        ? buildStocksCatalogExplorer(await getStocksMarkets())
        : buildCryptoCatalogExplorer(await getCryptoMarkets());
      return {
        content: [{ type: "text" as const, text: catalogText(catalog) }],
        structuredContent: {
          market,
          count: catalog.count,
          source: catalog.source,
          stale: catalog.stale,
          catalog,
          openUi: { kind: market, program: explorerProgram(market, null) },
        },
      };
    } catch {
      return failed(
        market === "stocks"
          ? "CoinGecko stock token market data is unavailable. Try again in a moment."
          : "CoinGecko market data is unavailable. Try again in a moment.",
      );
    }
  });

  registerAppTool(server, "asset_detail", {
    title: "Patok asset detail and chart",
    description: "Show one crypto asset or tokenized stock token from the current CoinGecko catalog: token/market price, 24-hour change, volume, market details, chart and source/time/cache metadata. Crypto charts support 24h, 7d, 30d (1M), 90d (3M) and 1y ranges; stock token history is 7d only. Stock prices refer to listed tokens, not underlying share prices.",
    inputSchema: z.object({
      market: marketKindSchema,
      id: z.string().min(1).max(100).describe("CoinGecko asset id from asset_catalog, for example bitcoin or nvidia."),
      range: detailRangeSchema.optional().describe("Chart range for crypto assets: 24h, 7d, 30d (1M), 90d (3M) or 1y. Defaults to 7d; stock token history is 7d only."),
    }),
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
    _meta: patokAppMeta,
  }, async ({ market, id, range }) => {
    try {
      const detail = await getMarketAssetDetail(market, id, range ?? "7d");
      return {
        content: [{ type: "text" as const, text: assetDetailText(detail) }],
        structuredContent: {
          market: detail.market,
          id: detail.id,
          detail,
          openUi: { kind: "detail", program: explorerProgram(detail.market, detail.id) },
        },
      };
    } catch (err) {
      if (err instanceof MarketDetailError) return failed(err.message);
      return failed(
        market === "stocks"
          ? "CoinGecko stock token detail is unavailable. Try again in a moment."
          : "CoinGecko asset detail is unavailable. Try again in a moment.",
      );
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
      const title = "Recent finalized activity";
      const note = "Solana mainnet" + (activity.stale ? " · Cached activity" : "");
      const headline = activity.count + (activity.count === 1 ? " transaction" : " transactions");
      const rows = activity.items.map((item) => [
        item.signature.slice(0, 6) + "…" + item.signature.slice(-4),
        item.blockTimeIso ?? "—",
        item.amountAtomic != null && item.decimals != null
          ? formatActivityBaseAmount(item.amountAtomic, item.decimals) + " " + (item.assetSymbol ?? "")
          : "—",
        item.status === "success" ? "Finalized" : "Failed",
      ]);
      return {
        content: [{
          type: "text" as const,
          text: [title, headline, note, ...rows.map((values) => values.join(" · "))].filter(Boolean).join("\n"),
        }],
        structuredContent: {
          activity,
          openUi: { kind: "activity", program: activityProgram(address) },
        },
      };
    } catch {
      return failed("Solana wallet data is unavailable. Check the address or try again shortly.");
    }
  });
}
