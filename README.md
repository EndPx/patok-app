# Patok

Patok is a read-only Solana market and quote review app for browsers and MCP clients.

The workspace at `/apps` opens with Privy sign-in for the personal Overview. Public market links use `/apps?tab=market`. The Overview shows the current wallet, MCP setup, and the latest quote review from the current browser session.

- **Market** shows CoinGecko reference prices, SOL/JUP/USDC charts for 24H, 7D, and 30D, and trending Solana pools. The UI labels stale and unavailable sources.
- **Review Quote** compares the minimum output of an indicative Jupiter SOL → USDC quote against a user-supplied minimum using atomic integers.
- **Receipts** is an empty state for this read-only release. Patok never signs or submits transactions.

## Run locally

Use Node.js 24 and npm.

```sh
npm ci
cp .env.example .env.local
npm run dev
```

Open http://localhost:3000. The environment variables in `.env.example` are optional for the public provider tiers. On Vercel, set `COINGECKO_API_KEY` and `COINGECKO_API_PLAN` in the Patok project environment, then redeploy. Use `demo` with a Demo key or `pro` with a Pro key. Keep keys server-side. Trending pools require a key with access to CoinGecko Onchain.

## How the CoinGecko API is used

Patok uses `/simple/price` for reference prices and 24-hour changes, and `/coins/{id}/market_chart` for sampled 24H, 7D and 30D charts. The watchlist covers SOL, JUP and USDC. The trending-pools card uses `/onchain/networks/solana/trending_pools` and shows an unavailable state if the provider rejects the request.

## How Solana is used

The network card reads finalized epoch, slot and block height from Solana mainnet via [`getEpochInfo`](https://solana.com/docs/rpc/http/getepochinfo). Pool rankings come from CoinGecko Onchain. Jupiter returns an indicative SOL to USDC quote, whose integer minimum is compared against the user limit. Patok never signs or broadcasts transactions.

## Connect an agent

Add `https://patok-app.vercel.app/mcp` as a Streamable HTTP MCP server. For local development use `http://localhost:3000/mcp`.

Ask “Show me the SOL price and 7-day chart” to call `market_view`, or use `patok_home` for the menu. Quote tools are `prepare_swap`, `refresh_swap_quote`, and `get_swap_review`. For example, ask “Review an indicative quote for 0.1 SOL with a minimum of 5.45 USDC.”

MCP Apps hosts can render Patok's OpenUI Lang dashboard and its market and quote cards in chat. Call `patok_home` to open the dashboard, browse Crypto and Stocks, or enter a public Solana address in Portfolio or Activity. Choose a tile to open its view. After looking up a public Solana address, inspect its SOL, JUP and USDC balances, select an asset to see its allocation or open its chart, and refresh balances or open finalized wallet activity from the same card. The wallet stays available while switching views in that dashboard. Use the chart range buttons to reload market data or Refresh quote to review a new Jupiter revision. All MCP clients still receive text, structured data, and a link to the web app.

Use `asset_catalog` with `market: "crypto"` or `market: "stocks"` to show the interactive market explorer. Search by name or ticker, sort by price, 24-hour change or volume, and select a row to load `asset_detail` in the same panel; Back restores the search and sort state. Crypto detail has a 24H/7D/1M/3M/1Y chart range picker backed by `asset_detail`, including standalone `asset_detail` results; stock token detail stays on 7D with a clear backend label. A failed range change keeps the previous chart and offers retry. Stock quotes are tokenized stock token prices, not underlying share prices, and the panel labels its source, update time and cached data. Catalog payloads are bounded to 100 assets and chart payloads to 240 points; unavailable history and provider failures show explicit states instead of invented data.

Reviews live in the current process. A serverless cold start or another deployment instance can make a review URL or refresh unavailable. Create a new review if the server cannot find it. The quote freshness window is 60 seconds.

Activity shows finalized Solana transactions for a public address with source, endpoint, cluster, commitment, wallet, update time and freshness provenance. Filters match the backend kind, direction and status values. Opening a transaction shows its signature, amount, lamport change, slot, block time and detail availability, with a validated Solana Explorer link; Back preserves the active filters, and refresh, stale, empty and partially unavailable states keep the last card visible.

Review cards show the Jupiter decision, the signed delta against your minimum, captured/expiry freshness and revision-to-revision comparison after Refresh quote. Refresh keeps the previous card and form inputs visible while pending and after failure. When the server reports that a review ID is unavailable, the card keeps the last review and offers Create new review with the retained SOL amount and minimum; an expired card also offers that action. Legacy cached `DataPanel` and `ProofCard` programs still render, and resource URIs remain compatible with v4/v3/v2.

## In ChatGPT

![Patok dashboard with the Solana price chart inside a ChatGPT conversation](docs/screenshots/chatgpt-dashboard.png)

![Tokenized stocks and seven-day price trends in the Patok panel](docs/screenshots/chatgpt-stocks.png)

For Long Tail, Patok added the public CoinGecko and Solana workspace, MCP market and quote tools, and the interactive OpenUI Lang dashboard in chat. The demo uses a live CoinGecko market snapshot and an indicative Jupiter quote. A wallet signature is never needed for this demo.

## Verify

```sh
npm run typecheck
npm test
npm run build
npm start
# In another terminal:
npm run smoke -- http://localhost:3000
```

Set `SMOKE_REQUIRE_LIVE=1` to require fresh market price and chart data plus a valid Jupiter quote. The default smoke reports real upstream failures and checks that the app and MCP still respond.

To verify the interactive explorer flow without a ChatGPT login, run the local MCP Apps harness in headless Chrome (or omit `--check` to open its URL):

```sh
node scripts/build-mcp-app.mjs
node scripts/market-explorer-harness.mjs --check
node scripts/activity-review-harness.mjs --check
```

The Activity/Review harness covers direct tool results and dashboard navigation, filters, transaction detail and explorer links, keyboard focus/Back, refresh failure, stale/empty/partial states, review delta/revision comparison, live expiry, new-review recovery, narrow iframes and legacy fallbacks.

For smoke, set `SMOKE_PUBLIC_SOLANA_ADDRESS` to a funded mainnet address to exercise Activity over Solana RPC, and `SMOKE_REQUIRE_MCP_APP=1` to require the OpenUI resource and program assertions.

Market data by [CoinGecko API](https://www.coingecko.com/en/api). Indicative quote data by [Jupiter Swap V2](https://developers.jup.ag/docs/api-reference/swap/order).

Visual references: [Neon Block by serafimcloud](https://21st.dev/@serafimcloud/themes/neon-block) and [Market Snapshot by Savva Sicevs / ssych ui](https://mcp.21st.dev/@ssychui/components/market-snapshot) (upstream listing: MIT). Patok implements its chart with its own React and SVG code.

## Optional Solana wallet

Set `NEXT_PUBLIC_PRIVY_APP_ID` and, if your app uses a dedicated client, `NEXT_PUBLIC_PRIVY_CLIENT_ID`. Allow the exact Patok origins in the Privy dashboard. Open `/apps/wallet` to create or reopen a Patok embedded Solana wallet.

The wallet page can copy a prompt that supplies the public address to the `wallet_view` MCP tool. That tool reads a finalized SOL balance. It cannot authenticate ownership, access signing keys, or submit a transaction. The indicative Jupiter review stays separate from signing.

The responsive app shell and Privy wallet pattern draw on the MIT-licensed [StockPilot components](https://github.com/EndPx/stockpilot). Patok's market data, quote logic, MCP tools and deployment live in this repository.
