import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { getCryptoMarkets } from "@/lib/server/crypto-market";
import { getStocksMarkets } from "@/lib/server/stocks-market";
import { registerDashboardTools } from "./mcp-dashboard-tools";
import { buildMarketOpenUiProgram } from "@/lib/openui/market-program";
import { buildReviewOpenUiProgram } from "@/lib/openui/program";
import { patokAppMeta, registerPatokAppResource } from "./mcp-app-resource";
import { ASSETS, SWAP_PAIR } from "@/lib/domain/assets";
import { parseDecimalToAtomic } from "@/lib/domain/atomic";
import { assetSymbolSchema, rangeSchema } from "@/lib/domain/schemas";
import { getMarketSnapshot } from "@/lib/server/market-service";
import { getPublicSolanaBalance, walletAddressSchema } from "@/lib/providers/solana-wallet";
import {
  createReview,
  getReview,
  refreshReviewQuote,
  type ReviewDto,
} from "@/lib/server/review-service";


function reviewSummary(review: ReviewDto, baseUrl: string): string {
  const latest = review.latest;
  const state = !latest.fresh ? "expired" : latest.decision.status === "meets_minimum" ? "meets_minimum" : "below_minimum";
  const lines = [
    `Review ${review.id} · SOL → USDC · ${review.amountSol} SOL · your minimum ${review.policy.minOutUsdc} USDC`,
    `Revision ${latest.revision} (${state}) · minimum quote ${latest.quote.otherAmountThresholdAtomic} atomic USDC · estimated output ${latest.quote.outAmountAtomic} atomic USDC`,
    latest.fresh ? latest.decision.reason : `Quote is ${latest.ageSeconds} seconds old and its ${review.freshnessWindowSeconds}-second freshness window has expired.`,
  ];
  if (review.comparison) {
    lines.push(
      `Compared with previous revision: Δ minimum ${review.comparison.minDeltaAtomic} atomic USDC${review.comparison.samePolicy ? "" : " (user changed the minimum)"}.`,
    );
  }
  lines.push(`Read-only quote review: ${baseUrl}${review.viewUrl}`);
  return lines.join("\n");
}

function errorResult(err: unknown) {
  const message = err instanceof Error ? err.message : "Tool call failed.";
  return {
    isError: true as const,
    content: [{ type: "text" as const, text: message }],
  };
}

export function buildPatokMcpServer(baseUrl: string): McpServer {
  const server = new McpServer(
    { name: "patok", version: "0.1.0" },
    {
      instructions:
        "Patok provides read-only Solana market data and indicative SOL to USDC quotes. Use market_view for prices and charts, asset_catalog to show crypto or tokenized stock-token markets with search, sorting and charts, asset_detail to open one catalog asset's chart and details (crypto ranges 24h, 7d, 30d, 90d, 1y; stock token history is 7d only), prepare_swap to check the user's minimum, and refresh_swap_quote to compare revisions. Stock prices are token prices, not underlying share prices. Quotes include atomic amounts, timestamps, and sources. Use wallet_view for public SOL balances only when the user supplies the address. No signing or transaction execution.",
    },
  );

  registerAppTool(
    server,
    "patok_home",
    {
      _meta: patokAppMeta,
      title: "Open Patok",
      description: "Open the Patok market dashboard and menu for market data, quote reviews, wallet and receipts.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () => {
      const [market, crypto, stocks] = await Promise.allSettled([
        getMarketSnapshot("7d", "SOL"), getCryptoMarkets(), getStocksMarkets(),
      ] as const);
      const menu = {
        market: `${baseUrl}/apps?tab=market`,
        reviewQuote: `${baseUrl}/apps?tab=review`,
        receipts: `${baseUrl}/apps?tab=receipts`,
        wallet: `${baseUrl}/apps/wallet`,
      };
      return {
        content: [{ type: "text", text: `Market: ${menu.market}\nReview Quote: ${menu.reviewQuote}\nReceipts: ${menu.receipts} (no settlements)\nWallet: ${menu.wallet}` }],
        structuredContent: {
          ...menu,
          openUi: {
            kind: "home",
            program: 'root = Dashboard(@DashboardNavigate("market"), @DashboardNavigate("crypto"), @DashboardNavigate("stocks"), @DashboardNavigate("portfolio"), @DashboardNavigate("activity"), @DashboardNavigate("review"), @DashboardNavigate("wallet"), @DashboardNavigate("receipts"))',
          },
          overview: {
            cryptoCount: crypto.status === "fulfilled" ? crypto.value.count : null,
            stockCount: stocks.status === "fulfilled" ? stocks.value.count : null,
          },
          dashboard: market.status === "fulfilled" ? {
            ...market.value,
            openUi: buildMarketOpenUiProgram(market.value),
            viewUrl: baseUrl + "/apps?asset=SOL&range=7d",
          } : null,
        },
      };
    },
  );

  registerAppTool(
    server,
    "market_view",
    {
      _meta: patokAppMeta,
      title: "Patok market view",
      description:
        "Get SOL, JUP and USDC prices, 24-hour changes, a 24h/7d/30d chart, and trending Solana pools. Data by CoinGecko API.",
      inputSchema: z.object({
        assets: z.array(assetSymbolSchema).min(1).max(3).optional().describe("Requested assets. Defaults to all three (SOL, JUP, USDC)."),
        range: rangeSchema.optional().describe("Chart range: 24h, 7d, or 30d. Defaults to 24h."),
        chartAsset: assetSymbolSchema.optional().describe("Chart asset. Defaults to the first requested asset."),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        const assets = args.assets ?? ["SOL", "JUP", "USDC"];
        const range = args.range ?? "24h";
        const chartAsset = args.chartAsset ?? assets[0];
        const snapshot = await getMarketSnapshot(range, chartAsset);
        const wanted = new Set(assets);
        const filtered = { ...snapshot, assets: snapshot.assets.filter((a) => wanted.has(a.symbol)) };
        const structured = {
          ...filtered,
          requestedAssets: assets,
          chartAsset,
          openUi: buildMarketOpenUiProgram(snapshot),
          viewUrl: `${baseUrl}/apps?asset=${chartAsset}&range=${range}`,
        };
        const priceLines = filtered.assets.map(
          (a) =>
            `${a.symbol}: ${a.priceUsd !== null ? `$${a.priceUsd}` : "unavailable"} (${a.change24hPct !== null ? `${a.change24hPct.toFixed(2)}%` : "n/a"} 24h, ${a.priceUpdatedAt ?? "n/a"})`,
        );
        const text = [
          `Solana market · ${snapshot.asOf}`,
          ...priceLines,
          filtered.chart.summary || `${chartAsset} chart ${range}: unavailable (${filtered.chart.error ?? "error"}).`,
          `Source: ${filtered.price.source} (${filtered.price.stale ? "stale/cache" : "fresh"}), ${filtered.chart.endpoint}`,
          `Solana trending pools: ${filtered.trending.pools.length} pool${filtered.trending.error ? ` (${filtered.trending.error})` : ""}`,
          filtered.trending.pools
            .slice(0, 3)
            .map((p) => `- ${p.name} · ${p.dex} · vol24h ${p.volume24hUsd ?? "n/a"} USD · ${p.explorerUrl}`)
            .join("\n"),
          filtered.warnings.length ? `Warnings: ${filtered.warnings.join(" | ")}` : "",
          "Data by CoinGecko API. Read-only.",
          `Open chart: ${structured.viewUrl}`,
        ]
          .filter(Boolean)
          .join("\n");
        return {
          content: [{ type: "text", text }],
          structuredContent: structured as unknown as Record<string, unknown>,
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  registerAppTool(
    server,
    "prepare_swap",
    {
      _meta: patokAppMeta,
      title: "Patok prepare swap review",
      description:
        "Get an indicative Jupiter SOL to USDC quote, compare its minimum output with the user's minimum using atomic integers, and return a review ID and browser link.",
      inputSchema: z.object({
        amountSol: z.string().describe('Requested SOL amount, for example "0.1".'),
        minOutUsdc: z.string().describe('Minimum USDC output specified by the user, for example "5.45".'),
        inputSymbol: z.literal("SOL").optional(),
        outputSymbol: z.literal("USDC").optional(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        if (args.inputSymbol && args.inputSymbol !== SWAP_PAIR.inputSymbol) throw new Error("Hanya SOL → USDC.");
        if (args.outputSymbol && args.outputSymbol !== SWAP_PAIR.outputSymbol) throw new Error("Hanya SOL → USDC.");
        const amountAtomic = parseDecimalToAtomic(args.amountSol, ASSETS.SOL.decimals);
        const minOutAtomic = parseDecimalToAtomic(args.minOutUsdc, ASSETS.USDC.decimals);
        const review = await createReview({
          inputMint: SWAP_PAIR.inputMint,
          outputMint: SWAP_PAIR.outputMint,
          amountAtomic: amountAtomic.toString(),
          minOutAtomic: minOutAtomic.toString(),
        });
        const structured = {
          review,
          reviewId: review.id,
          openUi: buildReviewOpenUiProgram(review),
          reviewUrl: `${baseUrl}${review.viewUrl}`,
          note: "Indicative quote for review only.",
        };
        return {
          content: [{ type: "text", text: reviewSummary(review, baseUrl) }],
          structuredContent: structured as unknown as Record<string, unknown>,
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  registerAppTool(
    server,
    "refresh_swap_quote",
    {
      _meta: patokAppMeta,
      title: "Patok refresh swap quote",
      description:
        "Refresh a Jupiter quote with the same pair, amount, and minimum. Return both revisions, the minimum-output delta, and the decision. Supply minOutUsdc only when the user explicitly changes their minimum.",
      inputSchema: z.object({
        reviewId: z.string().min(3),
        minOutUsdc: z.string().optional().describe('Optional new USDC minimum, for example "5.40".'),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        let minOutAtomic: string | undefined;
        if (args.minOutUsdc !== undefined) {
          minOutAtomic = parseDecimalToAtomic(args.minOutUsdc, ASSETS.USDC.decimals).toString();
        }
        const review = await refreshReviewQuote(args.reviewId, { minOutAtomic });
        const structured = {
          review,
          reviewId: review.id,
          openUi: buildReviewOpenUiProgram(review),
          reviewUrl: `${baseUrl}${review.viewUrl}`,
          note: "Indicative quote for review only.",
        };
        return {
          content: [{ type: "text", text: reviewSummary(review, baseUrl) }],
          structuredContent: structured as unknown as Record<string, unknown>,
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  registerAppTool(
    server,
    "get_swap_review",
    {
      _meta: patokAppMeta,
      title: "Patok read swap review",
      description:
        "Retrieve an indicative swap review by ID, including revisions, minimum-output delta, decision, sources and timestamps.",
      inputSchema: z.object({
        reviewId: z.string().min(3),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const review = getReview(args.reviewId);
        return {
          content: [{ type: "text", text: reviewSummary(review, baseUrl) }],
          structuredContent: {
            review,
            reviewId: review.id,
            openUi: buildReviewOpenUiProgram(review),
            reviewUrl: `${baseUrl}${review.viewUrl}`,
          } as unknown as Record<string, unknown>,
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "wallet_view",
    {
      title: "Read Solana wallet balance",
      description: "Read a finalized SOL balance for a public wallet address explicitly provided by the user.",
      inputSchema: z.object({ address: walletAddressSchema }).strict(),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ address }) => {
      try {
        const balance = await getPublicSolanaBalance(address);
        return {
          content: [{ type: "text", text: `${balance.sol} SOL at finalized slot ${balance.slot} · ${balance.address}` }],
          structuredContent: balance,
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  registerDashboardTools(server);
  registerPatokAppResource(server, baseUrl);
  return server;
}
