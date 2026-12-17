import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const base = new URL(process.argv[2] ?? "http://localhost:3000");

async function json(path, options) {
  const res = await fetch(new URL(path, base), { ...options, signal: AbortSignal.timeout(75_000) });
  return { status: res.status, data: await res.json() };
}

for (const path of ["/", "/apps", "/apps?tab=market", "/apps?tab=review", "/apps?tab=agents", "/apps?tab=receipts", "/apps/wallet"]) {
  const response = await fetch(new URL(path, base), { signal: AbortSignal.timeout(30_000) });
  assert.equal(response.status, 200, path);
  assert.ok(/patok/i.test(await response.text()), `Missing Patok branding on ${path}`);
}
const health = await json("/api/health");
assert.equal(health.data.service, "patok");
const market = await json("/api/market?asset=SOL&range=7d");
assert.equal(market.status, 200);
assert.equal(market.data.assets.length, 3);
const prices = market.data.assets.filter(({ priceUsd }) => priceUsd !== null);
console.log("Market", { prices: prices.map(({ symbol, priceUsd }) => [symbol, priceUsd]),
  chartPoints: market.data.chart.points.length, pools: market.data.trending.pools.length,
  degraded: market.data.degraded, warnings: market.data.warnings });

const client = new Client({ name: "patok-smoke", version: "1.0.0" });
try {
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", base)));
  const { tools } = await client.listTools();
  const names = tools.map(({ name }) => name);
  for (const name of ["patok_home", "market_view", "prepare_swap", "refresh_swap_quote", "get_swap_review", "wallet_view", "asset_catalog", "asset_detail", "account_snapshot"]) {
    assert.ok(names.includes(name), name);
  }
  const requireMcpApp = process.env.SMOKE_REQUIRE_MCP_APP === "1";
  if (requireMcpApp) {
    const uri = tools.find(({ name }) => name === "market_view")._meta?.ui?.resourceUri;
    assert.match(uri ?? "", /^ui:\/\/patok\//);
    for (const name of ["patok_home", "prepare_swap", "refresh_swap_quote", "get_swap_review", "asset_catalog", "asset_detail", "account_snapshot"]) {
      assert.equal(tools.find((tool) => tool.name === name)._meta?.ui?.resourceUri, uri);
    }
    for (const compatibleUri of new Set([uri, "ui://patok/openui-v4.html", "ui://patok/openui-v3.html", "ui://patok/openui-v2.html"])) {
      const resource = (await client.readResource({ uri: compatibleUri })).contents[0];
      assert.equal(resource.mimeType, "text/html;profile=mcp-app");
      assert.match(resource.text, /<!doctype html>/i);
      assert.match(resource.text, /data-openui-component/);
      assert.doesNotMatch(resource.text, /Open in Patok/);
    }
  }
  const home = await client.callTool({ name: "patok_home", arguments: {} });
  assert.ok(!home.isError && home.structuredContent?.receipts);
  assert.equal(new URL(home.structuredContent.wallet).pathname, "/apps/wallet");
  if (requireMcpApp) {
    assert.match(home.structuredContent.openUi.program, /^root = Dashboard\(/);
    assert.match(home.structuredContent.dashboard.openUi.program, /^root = MarketCard\(/);
    for (const market of ["crypto", "stocks"]) {
      const catalog = await client.callTool({ name: "asset_catalog", arguments: { market } });
      assert.ok(!catalog.isError, JSON.stringify(catalog.content));
      assert.equal(catalog.structuredContent.openUi.kind, market);
      assert.match(catalog.structuredContent.openUi.program, /^root = MarketExplorer\(/);
      assert.ok(catalog.structuredContent.openUi.program.length < 200);
      assert.ok(catalog.structuredContent.count > 0);
      const explorer = catalog.structuredContent.catalog;
      assert.equal(explorer.market, market);
      assert.ok(explorer.assets.length <= explorer.count);
      if (!explorer.truncated) assert.equal(explorer.assets.length, explorer.count);
      assert.ok(explorer.assets.length <= 100);
      assert.equal(explorer.priceKind, market === "stocks" ? "token" : "market");
      assert.ok(explorer.assets.every((asset) => asset.id && asset.symbol && asset.name));
      if (market === "stocks") assert.ok(explorer.tokenPriceNote && /token/i.test(explorer.tokenPriceNote));
      const first = explorer.assets[0];
      const detail = await client.callTool({ name: "asset_detail", arguments: { market, id: first.id, range: "7d" } });
      assert.ok(!detail.isError, JSON.stringify(detail.content));
      assert.equal(detail.structuredContent.openUi.kind, "detail");
      assert.match(detail.structuredContent.openUi.program, /^root = MarketExplorer\(/);
      assert.equal(detail.structuredContent.detail.id, first.id);
      assert.equal(detail.structuredContent.detail.market, market);
      assert.equal(detail.structuredContent.detail.range, "7d");
      assert.ok(Array.isArray(detail.structuredContent.detail.points));
      assert.ok(detail.structuredContent.detail.points.length <= 240);
      assert.match(detail.content[0].text, /Source:/);
      console.log("Catalog", { market, count: explorer.count, source: explorer.source, stale: explorer.stale, first: first.id });
      console.log("Detail", { market, id: first.id, chartAvailable: detail.structuredContent.detail.chartAvailable, points: detail.structuredContent.detail.points.length });
      if (market === "crypto") {
        const month = await client.callTool({ name: "asset_detail", arguments: { market, id: first.id, range: "30d" } });
        assert.ok(!month.isError, JSON.stringify(month.content));
        assert.equal(month.structuredContent.detail.range, "30d");
        assert.equal(month.structuredContent.detail.rangeLabel, "1M");
        assert.match(month.content[0].text, /1M history|History unavailable/);
        console.log("Detail range", {
          market, id: first.id, range: month.structuredContent.detail.range,
          label: month.structuredContent.detail.rangeLabel,
          chartAvailable: month.structuredContent.detail.chartAvailable,
          points: month.structuredContent.detail.points.length,
        });
      } else {
        const unsupported = await client.callTool({ name: "asset_detail", arguments: { market, id: first.id, range: "30d" } });
        assert.equal(unsupported.isError, true);
        assert.match(unsupported.content[0].text, /7 days/);
      }
    }
    const missingDetail = await client.callTool({ name: "asset_detail", arguments: { market: "crypto", id: "not-a-real-patook-asset" } });
    assert.equal(missingDetail.isError, true);
    const invalid = await client.callTool({ name: "account_snapshot", arguments: { address: "invalid", view: "activity" } });
    assert.equal(invalid.isError, true);
    const missingReview = await client.callTool({ name: "get_swap_review", arguments: { reviewId: "review-smoke-missing" } });
    assert.equal(missingReview.isError, true);
    assert.match(missingReview.content[0].text, /unavailable in this instance|request a new quote/i);
  }
  const unknownAddress = await client.callTool({ name: "wallet_view", arguments: { address: "invalid" } });
  assert.equal(unknownAddress.isError, true);
  const publicAddress = process.env.SMOKE_PUBLIC_SOLANA_ADDRESS;
  if (publicAddress) {
    const wallet = await client.callTool({ name: "wallet_view", arguments: { address: publicAddress } });
    assert.ok(!wallet.isError, JSON.stringify(wallet.content));
    assert.equal(wallet.structuredContent.address, publicAddress);
    assert.equal(wallet.structuredContent.commitment, "finalized");
    assert.match(wallet.structuredContent.lamports, /^\d+$/);
    if (requireMcpApp) {
      const result = await client.callTool({ name: "account_snapshot", arguments: { address: publicAddress, view: "portfolio" } });
      assert.ok(!result.isError, JSON.stringify(result.content));
      const { portfolio, portfolioProgram } = result.structuredContent;
      assert.equal(portfolio.address, publicAddress);
      assert.deepEqual(portfolio.assets.map(({ symbol }) => symbol), ["SOL", "JUP", "USDC"]);
      assert.match(portfolioProgram, /^root = PortfolioCard\(/);
      assert.equal(portfolioProgram.split(JSON.stringify(publicAddress)).length, 3);
      assert.equal(portfolio.totalUsd !== null, portfolio.complete);
      console.log("Portfolio", { trackedAssets: portfolio.assets.length, complete: portfolio.complete });
      const activity = await client.callTool({ name: "account_snapshot", arguments: { address: publicAddress, view: "activity" } });
      assert.ok(!activity.isError, JSON.stringify(activity.content));
      const snapshot = activity.structuredContent.activity;
      assert.equal(snapshot.address, publicAddress);
      assert.equal(snapshot.cluster, "mainnet-beta");
      assert.equal(snapshot.commitment, "finalized");
      assert.equal(snapshot.source, "Solana RPC");
      assert.equal(snapshot.endpoint, "getSignaturesForAddress + getTransaction");
      assert.ok(Array.isArray(snapshot.items) && snapshot.items.length <= 32);
      assert.equal(activity.structuredContent.openUi.kind, "activity");
      assert.equal(
        activity.structuredContent.openUi.program,
        `root = ActivityCard(@RefreshActivity(${JSON.stringify(publicAddress)}))`,
      );
      assert.match(activity.content[0].text, /Recent finalized activity/);
      console.log("Activity", { count: snapshot.count, items: snapshot.items.length, stale: snapshot.stale });
    }
    console.log("Wallet", wallet.structuredContent);
  }
  const view = await client.callTool({ name: "market_view", arguments: { chartAsset: "SOL", range: "7d" } });
  assert.ok(!view.isError, JSON.stringify(view.content));
  assert.equal(new URL(view.structuredContent.viewUrl).pathname, "/apps");
  if (requireMcpApp) assert.match(view.structuredContent.openUi.program, /^root = MarketCard\(/);
  console.log("MCP", { tools: names, chartPoints: view.structuredContent.chart.points.length,
    viewUrl: view.structuredContent.viewUrl, degraded: view.structuredContent.degraded });
  const quote = await client.callTool({ name: "prepare_swap", arguments: { amountSol: "0.1", minOutUsdc: "5.45" } });
  if (quote.isError) {
    console.log("Jupiter unavailable", quote.content);
  } else {
    const { review, openUi } = quote.structuredContent;
    if (requireMcpApp) {
      assert.match(openUi.program, /^root = ProofCard\(/);
      assert.equal(openUi.generator, "patok-openui-template-v2");
      assert.match(openUi.program, /Decision delta/);
      assert.match(openUi.program, /@NewReview\(/);
      assert.match(openUi.program, /Create new review/);
      assert.equal(openUi.program.split(JSON.stringify(review.latest.expiresAt)).length, 2);
    }
    assert.match(review.latest.quote.otherAmountThresholdAtomic, /^\d+$/);
    assert.equal(review.policy.minOutAtomic, "5450000");
    console.log("Jupiter", { revision: review.latest.revision, status: review.latest.decision.status,
      minOutAtomic: review.latest.quote.otherAmountThresholdAtomic });
    const refreshed = await client.callTool({ name: "refresh_swap_quote", arguments: { reviewId: review.id } });
    assert.ok(!refreshed.isError, JSON.stringify(refreshed.content));
    assert.equal(refreshed.structuredContent.review.latest.revision, 2);
    assert.ok(refreshed.structuredContent.review.previous);
    assert.ok(refreshed.structuredContent.review.comparison);
    if (requireMcpApp) {
      const program = refreshed.structuredContent.openUi.program;
      assert.match(program, /Previous quoted minimum/);
      assert.match(program, /Revision change/);
      assert.equal(refreshed.structuredContent.openUi.generator, "patok-openui-template-v2");
    }
    console.log("Jupiter refresh", { revision: refreshed.structuredContent.review.latest.revision,
      revisions: refreshed.structuredContent.review.revisionCount,
      minDeltaAtomic: refreshed.structuredContent.review.comparison.minDeltaAtomic });
  }
  if (process.env.SMOKE_REQUIRE_LIVE === "1") {
    assert.ok(prices.length > 0 && !market.data.price.stale && market.data.chart.points.length > 0 &&
      !market.data.chart.stale && !view.structuredContent.chart.stale && !quote.isError, "Live price, chart or quote evidence missing");
  }
} finally {
  await client.close();
}
