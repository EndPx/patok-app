# Patok

Patok is a read-only Solana market and quote review app for browsers and MCP clients.

- **Market** shows CoinGecko reference prices, SOL/JUP/USDC charts for 24H, 7D, and 30D, and trending Solana pools. The UI labels stale and unavailable sources.
- **Review Quote** compares the minimum output of an indicative Jupiter SOL → USDC quote against a user-supplied minimum using atomic integers.
- **Receipts** is an empty state for this read-only release. Patok never signs or submits transactions.

## Run locally

Use Node.js 24 and npm.

```sh
npm ci
npm run dev
```

Open http://localhost:3000. The environment variables in `.env.example` are optional for the public provider tiers. Set provider keys as server-side environment variables to use an authenticated tier.

## Connect an agent

Add `https://patok-app.vercel.app/mcp` as a Streamable HTTP MCP server. For local development use `http://localhost:3000/mcp`.

Ask “Show me the SOL price and 7-day chart” to call `market_view`, or use `patok_home` for the menu. Quote tools are `prepare_swap`, `refresh_swap_quote`, and `get_swap_review`. For example, ask “Review an indicative quote for 0.1 SOL with a minimum of 5.45 USDC.”

Reviews live in the current process. A serverless cold start or another deployment instance can make a review URL or refresh unavailable. Create a new review if the server cannot find it. The quote freshness window is 60 seconds.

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

Market data by [CoinGecko API](https://www.coingecko.com/en/api). Indicative quote data by [Jupiter Swap V2](https://developers.jup.ag/docs/api-reference/swap/order).
