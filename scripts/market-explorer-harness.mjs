/**
 * Local MCP Apps harness for the Patok Market Explorer.
 *
 * Usage:
 *   node scripts/market-explorer-harness.mjs          # serve the harness and print its URL
 *   node scripts/market-explorer-harness.mjs --check  # run the scripted flow in headless Chrome
 *
 * The harness serves the built dist/patok-mcp-app.html inside a mock MCP Apps
 * host. Fixtures are deterministic, so the flow can be verified without a
 * ChatGPT login. Run `npm run prebuild` (or `npm run build`) first.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const appPath = join(process.cwd(), "dist", "patok-mcp-app.html");
if (!existsSync(appPath)) {
  console.error("Missing dist/patok-mcp-app.html. Run `npm run build` or `node scripts/build-mcp-app.mjs` first.");
  process.exit(1);
}
const appHtml = readFileSync(appPath, "utf8");

const now = "2026-12-16T00:00:00.000Z";
const RANGE_LABELS = { "24h": "24H", "7d": "7D", "30d": "1M", "90d": "3M", "1y": "1Y" };
const zeroToTen = Array.from({ length: 10 }, (_, index) => ({
  t: 1_780_000_000_000 + index * 3_600_000,
  p: 140 + index,
}));
const catalogBase = {
  priceKind: "market",
  source: "CoinGecko /coins/markets",
  sourceLabel: "CoinGecko crypto markets",
  attribution: "Data by CoinGecko API",
  attributionUrl: "https://www.coingecko.com/en/api",
  endpoint: "/coins/markets?vs_currency=usd",
  tokenPriceNote: null,
  fetchedAt: now,
  ageSeconds: 12,
  stale: false,
  warning: null,
  asOf: now,
  count: 5,
  truncated: false,
};

const cryptoAssets = [
  { id: "bitcoin", symbol: "BTC", name: "Bitcoin", issuer: null, priceUsd: 100_000, change24hPct: -2, volume24hUsd: 30_000_000_000 },
  { id: "ethereum", symbol: "ETH", name: "Ethereum", issuer: null, priceUsd: 3_000, change24hPct: 4, volume24hUsd: 15_000_000_000 },
  { id: "usd-coin", symbol: "USDC", name: "USD Coin", issuer: null, priceUsd: 1, change24hPct: 0, volume24hUsd: 7_000_000_000 },
  { id: "solana", symbol: "SOL", name: "Solana", issuer: null, priceUsd: 150, change24hPct: -5, volume24hUsd: 4_000_000_000 },
  { id: "jupiter-exchange-solana", symbol: "JUP", name: "Jupiter", issuer: null, priceUsd: 1.2, change24hPct: 8, volume24hUsd: 500_000_000 },
];
const stocksAssets = [
  { id: "nvidia", symbol: "NVDA", name: "Nvidia", issuer: null, priceUsd: 121.15, change24hPct: -3.93, volume24hUsd: 168_000_000 },
  { id: "tesla", symbol: "TSLA", name: "Tesla", issuer: null, priceUsd: 367.27, change24hPct: 1.2, volume24hUsd: 95_000_000 },
];
const catalogs = {
  crypto: {
    ...catalogBase,
    market: "crypto",
    title: "Crypto markets",
    note: "Spot prices in USD. Search by name or ticker, sort, and open an asset for its chart and details.",
    assets: cryptoAssets,
  },
  stocks: {
    ...catalogBase,
    market: "stocks",
    title: "Tokenized stocks",
    note: "Tokenized stock token prices in USD, not underlying share prices. Search by name or ticker, sort, and open a token for its chart and details.",
    priceKind: "token",
    source: "CoinGecko /rwas/markets",
    sourceLabel: "CoinGecko RWA stock tokens",
    endpoint: "/rwas/markets?asset_type=stock",
    tokenPriceNote: "Stock prices are tokenized stock token prices, not underlying share prices.",
    count: 2,
    assets: stocksAssets,
  },
};

const mint = "So11111111111111111111111111111111111111112";
function detailFor(market, asset, range = "7d") {
  const stock = market === "stocks";
  const nvidia = stock && asset.id === "nvidia";
  const chartAvailable = market === "crypto" || !nvidia;
  return {
    market,
    asOf: now,
    id: asset.id,
    symbol: asset.symbol,
    name: asset.name,
    issuer: asset.issuer ?? null,
    imageUrl: null,
    priceUsd: asset.priceUsd,
    change1hPct: 0.4,
    change24hPct: asset.change24hPct,
    change7dPct: 3.5,
    volume24hUsd: asset.volume24hUsd,
    marketCapUsd: 400_000_000,
    high24hUsd: asset.priceUsd * 1.04,
    low24hUsd: asset.priceUsd * 0.96,
    rank: stock ? null : 1,
    priceKind: stock ? "token" : "market",
    range: stock ? "7d" : range,
    rangeLabel: stock ? "7D" : RANGE_LABELS[range] ?? range.toUpperCase(),
    points: chartAvailable ? zeroToTen.map(({ t, p }) => ({ t, p })) : [],
    chartAvailable,
    historyNote: chartAvailable ? null : "7-day token price history is unavailable.",
    chartStale: false,
    chartSource: stock ? "CoinGecko /rwas/{id}/market_chart" : "CoinGecko /coins/{id}/market_chart",
    chartFetchedAt: chartAvailable ? now : null,
    chartAgeSeconds: chartAvailable ? 15 : null,
    source: stock ? "CoinGecko /rwas/markets" : "CoinGecko /coins/markets",
    sourceLabel: stock ? "CoinGecko RWA stock tokens" : "CoinGecko crypto markets",
    attribution: "Data by CoinGecko API",
    attributionUrl: "https://www.coingecko.com/en/api",
    endpoint: stock ? "/rwas/markets?asset_type=stock" : "/coins/markets?vs_currency=usd",
    tokenPriceNote: stock ? "Stock prices are tokenized stock token prices, not underlying share prices." : null,
    fetchedAt: now,
    ageSeconds: 25,
    stale: false,
    warning: null,
    lastUpdated: now,
    products: stock && nvidia ? [{
      id: "nvidia-xstock", name: "NVIDIA xStock", symbol: "NVDAX",
      mint, network: "Solana", issuer: "xStocks",
    }] : [],
    metadataUnavailable: false,
  };
}

function catalogResult(market) {
  return {
    content: [{ type: "text", text: `Catalog fixture: ${market}` }],
    structuredContent: {
      market,
      count: catalogs[market].count,
      source: catalogs[market].source,
      stale: false,
      catalog: catalogs[market],
      openUi: { kind: market, program: `root = MarketExplorer(${JSON.stringify(market)}, null)` },
    },
  };
}

function detailResult(market, asset, range = "7d") {
  const detail = detailFor(market, asset, range);
  return {
    content: [{ type: "text", text: `${asset.name} detail fixture` }],
    structuredContent: {
      market,
      id: asset.id,
      detail,
      openUi: { kind: "detail", program: `root = MarketExplorer(${JSON.stringify(market)}, ${JSON.stringify(asset.id)})` },
    },
  };
}

const homeResult = {
  content: [{ type: "text", text: "Patok menu fixture" }],
  structuredContent: {
    wallet: "http://localhost/apps/wallet",
    receipts: "http://localhost/apps?tab=receipts",
    overview: { cryptoCount: 5, stockCount: 2 },
    openUi: {
      kind: "home",
      program: 'root = Dashboard(@DashboardNavigate("market"), @DashboardNavigate("crypto"), @DashboardNavigate("stocks"), @DashboardNavigate("portfolio"), @DashboardNavigate("activity"), @DashboardNavigate("review"), @DashboardNavigate("wallet"), @DashboardNavigate("receipts"))',
    },
  },
};

const legacyResult = {
  content: [{ type: "text", text: "Legacy cached result" }],
  structuredContent: {
    openUi: {
      kind: "crypto",
      program: [
        'root = DataPanel("Legacy crypto", "Legacy cached note", "", ["Asset", "Price"], [row0])',
        'row0 = DataRow(["Bitcoin", "$100"], "", [])',
      ].join("\n"),
    },
  },
};
const directDetail = detailFor("crypto", cryptoAssets[0], "7d");
const directDetailResult = {
  content: [{ type: "text", text: "Bitcoin standalone detail fixture" }],
  structuredContent: {
    market: "crypto",
    id: "bitcoin",
    detail: directDetail,
    openUi: { kind: "detail", program: 'root = MarketExplorer("crypto", "bitcoin")' },
  },
};
const directStockDetail = detailFor("stocks", stocksAssets[0], "7d");
const directStockDetailResult = {
  content: [{ type: "text", text: "Nvidia standalone detail fixture" }],
  structuredContent: {
    market: "stocks",
    id: "nvidia",
    detail: directStockDetail,
    openUi: { kind: "detail", program: 'root = MarketExplorer("stocks", "nvidia")' },
  },
};

const harnessHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Patok Market Explorer Harness</title>
<style>
  body { margin: 0; background: #111; color: #eee; font: 14px system-ui, sans-serif; }
  header { padding: 10px 14px; }
  #status { font-weight: 700; }
  #log { color: #bbb; margin-top: 6px; white-space: pre-wrap; }
  iframe { display: block; width: 100%; max-width: 1040px; height: 900px; margin: 0 14px 14px; border: 1px solid #444; border-radius: 10px; background: #0c0c0f; }
</style>
</head>
<body>
<header>
  <div id="status">Starting harness…</div>
  <div id="log"></div>
</header>
<iframe id="app" title="Patok MCP App"></iframe>
<script>
const FIXTURES = ${JSON.stringify({ catalogs, homeResult, legacyResult, directDetailResult, directStockDetailResult, rangeLabels: RANGE_LABELS })};
const iframe = document.getElementById("app");
const statusEl = document.getElementById("status");
const logEl = document.getElementById("log");
const log = [];
const calls = [];
let failNvidiaOnce = true;
let failSol3mOnce = true;
let failBitcoin1yOnce = true;
let initialized = false;

function setStatus(text) { statusEl.textContent = text; }
function addLog(line) { log.push(line); logEl.textContent = log.join("\\n"); }
function send(message) { iframe.contentWindow.postMessage(message, "*"); }
function respond(id, result) {
  send({ jsonrpc: "2.0", id, result });
}
function sendToolResult(result) {
  send({ jsonrpc: "2.0", method: "ui/notifications/tool-result", params: result });
}

window.addEventListener("message", (event) => {
  if (event.source !== iframe.contentWindow) return;
  const message = event.data;
  if (!message || message.jsonrpc !== "2.0") return;
  if (message.method === "ui/initialize") {
    respond(message.id, {
      protocolVersion: message.params?.protocolVersion ?? "2026-01-26",
      hostInfo: { name: "patok-harness", version: "1.0.0" },
      hostCapabilities: { openLinks: {}, serverTools: {} },
      hostContext: {
        theme: "dark",
        displayMode: "inline",
        availableDisplayModes: ["inline", "fullscreen"],
        containerDimensions: { width: 1024, height: 900 },
      },
    });
    return;
  }
  if (message.method === "ui/notifications/initialized") {
    if (initialized) return;
    initialized = true;
    setTimeout(() => sendToolResult(FIXTURES.homeResult), 50);
    return;
  }
  if (message.method === "tools/call") {
    const name = message.params?.name;
    const args = message.params?.arguments ?? {};
    calls.push({ name, args });
    let result;
    if (name === "asset_catalog" && (args.market === "crypto" || args.market === "stocks")) {
      result = {
        content: [{ type: "text", text: "Catalog fixture: " + args.market }],
        structuredContent: {
          market: args.market,
          count: FIXTURES.catalogs[args.market].count,
          source: FIXTURES.catalogs[args.market].source,
          stale: false,
          catalog: FIXTURES.catalogs[args.market],
          openUi: { kind: args.market, program: 'root = MarketExplorer(' + JSON.stringify(args.market) + ', "")' },
        },
      };
    } else if (name === "asset_detail") {
      const market = args.market;
      const stock = market === "stocks";
      const requestedRange = stock ? "7d" : (args.range ?? "7d");
      const asset = FIXTURES.catalogs[market]?.assets.find((item) => item.id === args.id);
      let failure = null;
      if (market === "stocks" && args.id === "nvidia" && failNvidiaOnce) {
        failNvidiaOnce = false;
        failure = "Network unavailable. Try again.";
      } else if (market === "crypto" && args.id === "solana" && args.range === "90d" && failSol3mOnce) {
        failSol3mOnce = false;
        failure = "Chart service unavailable. Try again.";
      } else if (market === "crypto" && args.id === "bitcoin" && args.range === "1y" && failBitcoin1yOnce) {
        failBitcoin1yOnce = false;
        failure = "Standalone chart unavailable. Try again.";
      }
      if (failure) {
        result = { isError: true, content: [{ type: "text", text: failure }] };
      } else if (!asset) {
        result = { isError: true, content: [{ type: "text", text: "Asset not found." }] };
      } else {
        const nvidia = stock && asset.id === "nvidia";
        const chartAvailable = market === "crypto" || !nvidia;
        const detail = {
          market,
          asOf: ${JSON.stringify(now)},
          id: asset.id,
          symbol: asset.symbol,
          name: asset.name,
          issuer: asset.issuer ?? null,
          imageUrl: null,
          priceUsd: asset.priceUsd,
          change1hPct: 0.4,
          change24hPct: asset.change24hPct,
          change7dPct: 3.5,
          volume24hUsd: asset.volume24hUsd,
          marketCapUsd: 400000000,
          high24hUsd: asset.priceUsd * 1.04,
          low24hUsd: asset.priceUsd * 0.96,
          rank: stock ? null : 1,
          priceKind: stock ? "token" : "market",
          range: requestedRange,
          rangeLabel: stock ? "7D" : (FIXTURES.rangeLabels[requestedRange] ?? requestedRange.toUpperCase()),
          points: chartAvailable ? ${JSON.stringify(zeroToTen)}.map(({ t, p }) => ({ t, p })) : [],
          chartAvailable,
          historyNote: chartAvailable ? null : "7-day token price history is unavailable.",
          chartStale: false,
          chartSource: stock ? "CoinGecko /rwas/{id}/market_chart" : "CoinGecko /coins/{id}/market_chart",
          chartFetchedAt: chartAvailable ? ${JSON.stringify(now)} : null,
          chartAgeSeconds: chartAvailable ? 15 : null,
          source: stock ? "CoinGecko /rwas/markets" : "CoinGecko /coins/markets",
          sourceLabel: stock ? "CoinGecko RWA stock tokens" : "CoinGecko crypto markets",
          attribution: "Data by CoinGecko API",
          attributionUrl: "https://www.coingecko.com/en/api",
          endpoint: stock ? "/rwas/markets?asset_type=stock" : "/coins/markets?vs_currency=usd",
          tokenPriceNote: stock ? "Stock prices are tokenized stock token prices, not underlying share prices." : null,
          fetchedAt: ${JSON.stringify(now)},
          ageSeconds: 25,
          stale: false,
          warning: null,
          lastUpdated: ${JSON.stringify(now)},
          products: stock && nvidia ? [{
            id: "nvidia-xstock", name: "NVIDIA xStock", symbol: "NVDAX",
            mint: ${JSON.stringify(mint)}, network: "Solana", issuer: "xStocks",
          }] : [],
          metadataUnavailable: false,
        };
        result = {
          content: [{ type: "text", text: asset.name + " detail fixture" }],
          structuredContent: {
            market,
            id: asset.id,
            detail,
            openUi: { kind: "detail", program: 'root = MarketExplorer(' + JSON.stringify(market) + ', ' + JSON.stringify(asset.id) + ')' },
          },
        };
      }
      if (market === "crypto" && args.id === "solana" && args.range === "30d") {
        setTimeout(() => respond(message.id, result), 250);
      } else {
        respond(message.id, result);
      }
      return;
    } else if (name === "patok_home") {
      result = FIXTURES.homeResult;
    } else {
      result = { isError: true, content: [{ type: "text", text: "Unexpected tool: " + name }] };
    }
    respond(message.id, result);
  }
});

function assert(condition, message) {
  if (!condition) throw new Error("Assertion failed: " + message);
}
function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
async function waitFor(check, label, timeout = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try {
      const value = check();
      if (value) return value;
    } catch {}
    await sleep(40);
  }
  throw new Error("Timed out waiting for: " + label);
}
function setNativeValue(element, value, prototype) {
  const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
  setter.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
  element.dispatchEvent(new Event("change", { bubbles: true }));
}
function buttonByText(root, text, selector = "button") {
  return Array.from(root.querySelectorAll(selector)).find((node) => node.textContent.trim().includes(text));
}

async function run() {
  const doc = iframe.contentDocument;
  const win = iframe.contentWindow;
  await waitFor(() => doc.querySelector(".patok-dashboard"), "dashboard shell");
  addLog("1. Dashboard rendered from patok_home tool result.");

  const cryptoNav = await waitFor(
    () => buttonByText(doc, "Crypto", ".patok-dashboard nav button"),
    "Crypto navigation button",
  );
  cryptoNav.click();
  await waitFor(() => doc.querySelectorAll(".explorer-table tbody tr").length === 5, "crypto catalog rows");
  assert(calls.some((call) => call.name === "asset_catalog" && call.args.market === "crypto"), "asset_catalog crypto called");
  const cryptoText = doc.body.textContent;
  assert(cryptoText.includes("CoinGecko crypto markets"), "crypto source label visible");
  assert(cryptoText.includes("fresh"), "crypto freshness visible");
  assert(cryptoText.includes("Search name or ticker"), "search input visible");
  addLog("2. Crypto catalog opened with 5 fixture assets and provenance.");

  const search = doc.querySelector(".explorer-search input");
  setNativeValue(search, "o", win.HTMLInputElement.prototype);
  await waitFor(() => doc.querySelector(".explorer-count")?.textContent.includes("Showing 4 of 5 assets"), "filtered count");
  let rows = Array.from(doc.querySelectorAll(".explorer-table tbody tr"));
  assert(JSON.stringify(rows.map((row) => row.querySelector("td .explorer-ticker")?.textContent)) === JSON.stringify(["BTC", "SOL", "JUP", "USDC"]), "default price-desc order after search");
  const sortSelect = doc.querySelector(".explorer-sort select");
  setNativeValue(sortSelect, "volume", win.HTMLSelectElement.prototype);
  await waitFor(() => doc.querySelector(".explorer-direction")?.textContent.includes("High to low"), "volume desc control");
  const direction = doc.querySelector(".explorer-direction");
  direction.click();
  await waitFor(() => doc.querySelector(".explorer-direction")?.textContent.includes("Low to high"), "ascending toggle");
  rows = Array.from(doc.querySelectorAll(".explorer-table tbody tr"));
  assert(JSON.stringify(rows.map((row) => row.querySelector("td .explorer-ticker")?.textContent)) === JSON.stringify(["JUP", "SOL", "USDC", "BTC"]), "volume asc order after search");
  addLog("3. Search and sort by 24h volume (low to high) worked.");

  rows.find((row) => row.querySelector("td .explorer-ticker")?.textContent === "SOL").querySelector(".explorer-asset-button").click();
  await waitFor(() => doc.querySelector(".explorer-facts") && doc.querySelector("svg.market-svg"), "Solana detail and chart");
  assert(doc.querySelector(".explorer-detail-title h2")?.textContent === "Solana", "Solana detail heading");
  assert(doc.querySelector(".explorer-detail-price")?.textContent.includes("$150.00"), "Solana price");
  const chartSvg = doc.querySelector("svg.market-svg");
  assert((chartSvg.getAttribute("aria-label") ?? "").includes("SOL price history in USD"), "chart aria label");
  assert(doc.querySelector(".explorer-provenance")?.textContent.includes("CoinGecko /coins/{id}/market_chart"), "chart source visible");
  assert(calls.some((call) => call.name === "asset_detail" && call.args.market === "crypto" && call.args.id === "solana" && call.args.range === "7d"), "asset_detail called for Solana 7d");
  const rangeButton = (label) => Array.from(doc.querySelectorAll(".explorer-ranges button")).find((button) => button.textContent.trim() === label);
  const rangeLabels = Array.from(doc.querySelectorAll(".explorer-ranges button")).map((button) => button.textContent.trim());
  assert(JSON.stringify(rangeLabels) === JSON.stringify(["24H", "7D", "1M", "3M", "1Y"]), "crypto range labels");
  assert(rangeButton("7D").getAttribute("aria-pressed") === "true", "7D selected initially");
  assert(doc.querySelector(".explorer-chart h3")?.textContent.includes("7D price history"), "7D heading initially");
  addLog("4. Selecting Solana opened its chart, details, source/time metadata and range picker.");

  rangeButton("1M").click();
  await waitFor(() => doc.querySelector(".explorer-range-status")?.textContent.includes("Updating to 1M chart"), "1M loading status");
  assert(doc.querySelector(".explorer-chart h3")?.textContent.includes("7D price history"), "old 7D heading stays while loading 1M");
  assert(doc.querySelector("svg.market-svg"), "old chart stays while loading 1M");
  assert(Array.from(doc.querySelectorAll(".explorer-ranges button")).every((button) => button.disabled), "range buttons disabled while loading");
  await waitFor(() => doc.querySelector(".explorer-chart h3")?.textContent.includes("1M price history") && !doc.querySelector(".explorer-range-status"), "1M chart loaded");
  assert(rangeButton("1M").getAttribute("aria-pressed") === "true", "1M selected after load");
  assert(rangeButton("7D").getAttribute("aria-pressed") === "false", "7D deselected after load");
  assert(calls.some((call) => call.name === "asset_detail" && call.args.market === "crypto" && call.args.id === "solana" && call.args.range === "30d"), "1M requested through asset_detail as 30d");

  rangeButton("3M").click();
  await waitFor(() => doc.querySelector(".explorer-range-error [role=alert]")?.textContent.includes("Chart service unavailable"), "3M failure alert");
  assert(doc.querySelector(".explorer-range-error [role=alert]")?.textContent.includes("Showing 1M data."), "failure message names preserved range");
  assert(doc.querySelector(".explorer-chart h3")?.textContent.includes("1M price history"), "old 1M heading stays after range failure");
  assert(doc.querySelector("svg.market-svg"), "old chart stays after range failure");
  assert(rangeButton("1M").getAttribute("aria-pressed") === "true", "old range remains selected after failure");
  assert(calls.filter((call) => call.name === "asset_detail" && call.args.market === "crypto" && call.args.id === "solana" && call.args.range === "90d").length === 1, "3M requested once before failure");
  buttonByText(doc.querySelector(".explorer-range-error"), "Try again").click();
  await waitFor(() => doc.querySelector(".explorer-chart h3")?.textContent.includes("3M price history") && !doc.querySelector(".explorer-range-error"), "3M chart after retry");
  assert(rangeButton("3M").getAttribute("aria-pressed") === "true", "3M selected after retry");
  assert(calls.filter((call) => call.name === "asset_detail" && call.args.market === "crypto" && call.args.id === "solana" && call.args.range === "90d").length === 2, "3M retried once");

  rangeButton("24H").click();
  await waitFor(() => doc.querySelector(".explorer-chart h3")?.textContent.includes("24H price history"), "24H chart loaded");
  assert(calls.some((call) => call.name === "asset_detail" && call.args.market === "crypto" && call.args.id === "solana" && call.args.range === "24h"), "24H requested through asset_detail");
  rangeButton("1Y").click();
  await waitFor(() => doc.querySelector(".explorer-chart h3")?.textContent.includes("1Y price history"), "1Y chart loaded");
  assert(calls.some((call) => call.name === "asset_detail" && call.args.market === "crypto" && call.args.id === "solana" && call.args.range === "1y"), "1Y requested through asset_detail");
  addLog("5. Crypto range picker worked across 24H/7D/1M/3M/1Y; loading and failed range kept old chart and retry succeeded.");

  doc.querySelector(".explorer-back").click();
  await waitFor(() => doc.querySelector(".explorer-search input"), "back to crypto catalog");
  assert(doc.querySelector(".explorer-search input").value === "o", "search restored after Back");
  assert(doc.querySelector(".explorer-sort select").value === "volume", "sort key restored after Back");
  assert(doc.querySelector(".explorer-direction").textContent.includes("Low to high"), "sort direction restored after Back");
  rows = Array.from(doc.querySelectorAll(".explorer-table tbody tr"));
  assert(JSON.stringify(rows.map((row) => row.querySelector("td .explorer-ticker")?.textContent)) === JSON.stringify(["JUP", "SOL", "USDC", "BTC"]), "filtered/sorted rows restored after Back");
  addLog("6. Back restored the search, sort key, direction and rows after range changes.");

  setNativeValue(doc.querySelector(".explorer-search input"), "zzzz", win.HTMLInputElement.prototype);
  await waitFor(() => doc.querySelector(".explorer-empty")?.textContent.includes("No assets match"), "empty search state");
  buttonByText(doc.querySelector(".explorer-empty"), "Clear search").click();
  await waitFor(() => doc.querySelectorAll(".explorer-table tbody tr").length === 5, "cleared empty search");
  assert(doc.querySelector(".explorer-search input").value === "", "search cleared");
  addLog("7. Empty search state and Clear search handled.");

  sendToolResult(FIXTURES.legacyResult);
  await waitFor(() => doc.querySelector(".data-panel-header h2")?.textContent === "Legacy crypto", "legacy DataPanel rendering");
  assert(doc.querySelector(".data-panel-table")?.textContent.includes("Bitcoin"), "legacy DataPanel row rendered");
  addLog("8. Prior cached DataPanel OpenUI program still renders.");

  buttonByText(doc, "Stocks", ".patok-dashboard nav button").click();
  await waitFor(() => doc.querySelectorAll(".explorer-table tbody tr").length === 2, "stocks catalog rows");
  assert(doc.body.textContent.includes("Stock prices are tokenized stock token prices, not underlying share prices."), "stock token price note visible");
  assert(doc.querySelector(".explorer-table thead")?.textContent.includes("Token price"), "token price column label");
  const stockSearch = doc.querySelector(".explorer-search input");
  setNativeValue(stockSearch, "nv", win.HTMLInputElement.prototype);
  await waitFor(() => doc.querySelectorAll(".explorer-table tbody tr").length === 1, "Nvidia stock row");
  doc.querySelector(".explorer-asset-button").click();
  await waitFor(() => doc.querySelector(".explorer-detail-state [role=alert]")?.textContent.includes("Network unavailable"), "detail error state");
  buttonByText(doc, "Try again").click();
  await waitFor(() => doc.querySelector(".chart-empty")?.textContent.includes("7-day token price history is unavailable"), "unavailable stock history state");
  assert(doc.querySelector(".explorer-detail-title h2")?.textContent === "Nvidia", "Nvidia detail heading");
  assert(doc.querySelector(".explorer-detail-price")?.textContent.includes("Token price (USD)"), "token price label in detail");
  assert(doc.querySelector(".explorer-products")?.textContent.includes("NVDAX"), "Solana product contract visible");
  assert(doc.querySelector(".explorer-provenance")?.textContent.includes("CoinGecko /rwas/markets"), "stock source visible");
  assert(doc.querySelectorAll(".explorer-ranges button").length === 0, "stocks detail has no crypto range buttons");
  const stockRangeText = doc.querySelector(".explorer-range-fixed")?.textContent ?? "";
  assert(stockRangeText.includes("7D only"), "stocks fixed 7D badge visible");
  assert(stockRangeText.includes("Stock token history is available for 7 days."), "stocks backend 7-day label visible");
  assert(doc.querySelector(".explorer-chart h3")?.textContent.includes("7D token price history"), "stocks 7D heading");
  assert(calls.filter((call) => call.name === "asset_detail" && call.args.market === "stocks").every((call) => call.args.range === "7d"), "stocks details always requested with 7d");
  assert(calls.filter((call) => call.name === "asset_detail" && call.args.market === "stocks" && call.args.id === "nvidia").length === 2, "retry called asset_detail twice");
  addLog("9. Stock detail error, retry, unavailable history state, token price, contract and fixed 7D label rendered.");
  doc.querySelector(".explorer-back").click();
  await waitFor(() => doc.querySelector(".explorer-search input")?.value === "nv", "back to filtered stocks");
  addLog("10. Back restored the stocks search filter.");

  sendToolResult(FIXTURES.directDetailResult);
  await waitFor(() => doc.querySelector(".explorer-detail-title h2")?.textContent === "Bitcoin", "standalone detail result");
  assert(!doc.querySelector(".explorer-back"), "standalone detail has no Back button");
  assert(doc.querySelector("svg.market-svg"), "standalone detail renders chart");
  const standaloneLabels = Array.from(doc.querySelectorAll(".explorer-ranges button")).map((button) => button.textContent.trim());
  assert(JSON.stringify(standaloneLabels) === JSON.stringify(["24H", "7D", "1M", "3M", "1Y"]), "standalone crypto range picker labels");
  const standaloneButton = (label) => Array.from(doc.querySelectorAll(".explorer-ranges button")).find((button) => button.textContent.trim() === label);
  assert(standaloneButton("7D").getAttribute("aria-pressed") === "true", "standalone 7D selected initially");
  standaloneButton("1M").click();
  await waitFor(() => doc.querySelector(".explorer-chart h3")?.textContent.includes("1M price history"), "standalone 1M chart loaded");
  assert(calls.some((call) => call.name === "asset_detail" && call.args.market === "crypto" && call.args.id === "bitcoin" && call.args.range === "30d"), "standalone range change calls asset_detail");
  standaloneButton("1Y").click();
  await waitFor(() => doc.querySelector(".explorer-range-error [role=alert]")?.textContent.includes("Standalone chart unavailable"), "standalone range failure alert");
  assert(doc.querySelector(".explorer-chart h3")?.textContent.includes("1M price history"), "standalone old 1M heading stays after failure");
  assert(doc.querySelector("svg.market-svg"), "standalone old chart stays after failure");
  assert(doc.querySelector(".explorer-range-error [role=alert]")?.textContent.includes("Showing 1M data."), "standalone failure names preserved range");
  buttonByText(doc.querySelector(".explorer-range-error"), "Try again").click();
  await waitFor(() => doc.querySelector(".explorer-chart h3")?.textContent.includes("1Y price history") && !doc.querySelector(".explorer-range-error"), "standalone 1Y chart after retry");
  assert(standaloneButton("1Y").getAttribute("aria-pressed") === "true", "standalone 1Y selected after retry");
  assert(calls.filter((call) => call.name === "asset_detail" && call.args.market === "crypto" && call.args.id === "bitcoin" && call.args.range === "1y").length === 2, "standalone 1Y retried once");
  addLog("11. Standalone crypto detail supports range switching, preserves old data on failure and retries.");

  sendToolResult(FIXTURES.directStockDetailResult);
  await waitFor(() => doc.querySelector(".explorer-detail-title h2")?.textContent === "Nvidia", "standalone stock detail result");
  assert(!doc.querySelector(".explorer-back"), "standalone stock detail has no Back button");
  assert(doc.querySelectorAll(".explorer-ranges button").length === 0, "standalone stock detail has no range buttons");
  const standaloneStockRange = doc.querySelector(".explorer-range-fixed")?.textContent ?? "";
  assert(standaloneStockRange.includes("7D only"), "standalone stock fixed 7D badge visible");
  assert(standaloneStockRange.includes("Stock token history is available for 7 days."), "standalone stock 7-day note visible");
  addLog("12. Standalone stock detail stays on 7D with clear backend label.");
  addLog("HARNESS_PASS");
  setStatus("HARNESS_PASS");
  document.title = "HARNESS_PASS";
}

iframe.addEventListener("load", () => {
  setStatus("Harness running…");
  setTimeout(() => {
    run().catch((error) => {
      const message = error instanceof Error ? error.message : String(error);
      addLog("HARNESS_FAIL: " + message);
      try {
        const text = iframe.contentDocument?.body?.innerText?.replace(/\\s+/g, " ").slice(0, 1200) ?? "";
        addLog("APP_DOM: " + text);
        addLog("CALLS: " + JSON.stringify(calls));
      } catch {}
      setStatus("HARNESS_FAIL");
      document.title = "HARNESS_FAIL";
      console.error("HARNESS_FAIL", message);
    });
  }, 120);
});
iframe.src = "/app.html";
</script>
</body>
</html>`;

const server = createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://localhost");
  if (url.pathname === "/app.html") {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(appHtml);
    return;
  }
  if (url.pathname === "/" || url.pathname === "/harness") {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(harnessHtml);
    return;
  }
  response.writeHead(404);
  response.end("Not found");
});

function chromeBinary() {
  const candidates = [
    process.env.CHROME_PATH,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].filter(Boolean);
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

function killChrome(child) {
  if (!child.pid) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    child.kill("SIGTERM");
  }
}

async function waitFor(check, label, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value) return value;
    } catch {}
    await delay(100);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function runHeadless(chrome, url) {
  const profile = mkdtempSync(join(tmpdir(), "patok-harness-"));
  const child = spawn(chrome, [
    "--headless=new",
    "--disable-gpu",
    "--no-sandbox",
    "--no-first-run",
    "--disable-extensions",
    "--disable-background-networking",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "about:blank",
  ], { stdio: "ignore" });
  try {
    const portFile = join(profile, "DevToolsActivePort");
    const port = await waitFor(() => {
      if (!existsSync(portFile)) return null;
      const value = readFileSync(portFile, "utf8").split(/\r?\n/)[0].trim();
      return value || null;
    }, "Chrome DevTools port", 15_000);
    const targets = await waitFor(async () => {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (!response.ok) return null;
      const list = await response.json();
      return list.find((target) => target.type === "page" && target.webSocketDebuggerUrl) ?? null;
    }, "Chrome page target", 15_000);
    const socket = new WebSocket(targets.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve, { once: true });
      socket.addEventListener("error", () => reject(new Error("CDP WebSocket failed")), { once: true });
    });
    let nextId = 1;
    const pending = new Map();
    const consoleErrors = [];
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data));
      if (message.id && pending.has(message.id)) {
        const { resolve, reject } = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) reject(new Error(message.error.message));
        else resolve(message.result);
      } else if (message.method === "Runtime.exceptionThrown") {
        consoleErrors.push(message.params?.exceptionDetails?.text ?? "Runtime exception");
      } else if (message.method === "Runtime.consoleAPICalled" && message.params?.type === "error") {
        consoleErrors.push(message.params.args?.map((arg) => arg.value ?? arg.description ?? "").join(" "));
      }
    });
    function send(method, params = {}) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        socket.send(JSON.stringify({ id, method, params }));
      });
    }
    async function evaluate(expression) {
      const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      return result?.result?.value;
    }
    await send("Runtime.enable");
    await send("Page.enable");
    await send("Page.navigate", { url });
    const snapshot = await waitFor(async () => {
      const raw = await evaluate('JSON.stringify({ title: document.title, status: document.getElementById("status")?.textContent ?? "", log: document.getElementById("log")?.textContent ?? "" })');
      if (!raw) return null;
      const state = JSON.parse(raw);
      return state.title === "HARNESS_PASS" || state.title === "HARNESS_FAIL" ? state : null;
    }, "harness result", 35_000);
    if (snapshot.log) console.log(snapshot.log);
    if (consoleErrors.length) console.error("Browser errors:", consoleErrors.join("\n"));
    if (snapshot.status !== "HARNESS_PASS") throw new Error(snapshot.log || snapshot.status || "Harness failed");
    console.log("Headless Chrome harness passed:", snapshot.status);
    socket.close();
  } finally {
    killChrome(child);
    await delay(300);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        rmSync(profile, { recursive: true, force: true });
        break;
      } catch (error) {
        const code = error && typeof error === "object" ? error.code : null;
        if ((code !== "EPERM" && code !== "EBUSY") || attempt === 4) {
          if (code !== "EPERM" && code !== "EBUSY") throw error;
          break;
        }
        await delay(250);
      }
    }
  }
}

server.listen(0, "127.0.0.1", async () => {
  const { port } = server.address();
  const url = `http://127.0.0.1:${port}/`;
  if (!process.argv.includes("--check")) {
    console.log(`Market Explorer harness: ${url}`);
    console.log("Open the URL in a browser, or run with --check for the scripted headless flow.");
    return;
  }
  const chrome = chromeBinary();
  if (!chrome) {
    console.error("No local Chrome/Edge binary found. Set CHROME_PATH or open the harness URL manually.");
    server.close();
    process.exitCode = 1;
    return;
  }
  try {
    await runHeadless(chrome, url);
  } catch (error) {
    console.error("Headless harness failed:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  } finally {
    server.close();
  }
});
