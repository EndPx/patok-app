/**
 * Local MCP Apps harness for Patok Activity and Review Quote cards.
 *
 * Usage:
 *   node scripts/activity-review-harness.mjs          # serve the harness and print its URL
 *   node scripts/activity-review-harness.mjs --check  # run the scripted flow in headless Chrome
 *
 * Fixtures are deterministic and cover direct tool results, dashboard navigation,
 * failure/stale/empty/partial states, keyboard focus, narrow iframes and legacy fallbacks.
 * Run `node scripts/build-mcp-app.mjs` first.
 */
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

const harnessHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Patok Activity Review Harness</title>
<style>
  body { margin: 0; background: #111; color: #eee; font: 14px system-ui, sans-serif; }
  header { padding: 10px 14px; }
  #status { font-weight: 700; }
  #log { color: #bbb; margin-top: 6px; white-space: pre-wrap; }
  iframe { display: block; width: 100%; max-width: 1040px; height: 920px; margin: 0 14px 14px; border: 1px solid #444; border-radius: 10px; background: #0c0c0f; }
</style>
</head>
<body>
<header>
  <div id="status">Starting harness…</div>
  <div id="log"></div>
</header>
<iframe id="app" title="Patok MCP App"></iframe>
<script>
const ADDRESS = "GgBaCs3NCBuZNbDC7M5jJfP5n7u2vJh5J2e2eXq4F7yA";
const FIXTURES = {
  homeResult: {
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
  },
};
const iframe = document.getElementById("app");
const statusEl = document.getElementById("status");
const logEl = document.getElementById("log");
const log = [];
const state = {
  mode: "direct-activity",
  initialized: false,
  pendingInitial: null,
  calls: [],
  links: [],
  messages: [],
  activityCount: 0,
  prepareCount: 0,
  refreshCount: 0,
};

function setStatus(text) { statusEl.textContent = text; }
function addLog(line) { log.push(line); logEl.textContent = log.join("\\n"); }
function send(message) { iframe.contentWindow.postMessage(message, "*"); }
function respond(id, result) { send({ jsonrpc: "2.0", id, result }); }
function sendToolResult(result) {
  send({ jsonrpc: "2.0", method: "ui/notifications/tool-result", params: result });
}
function resetPhaseState(mode, initial) {
  state.mode = mode;
  state.initialized = false;
  state.pendingInitial = initial;
  state.calls = [];
  state.links = [];
  state.activityCount = 0;
  state.prepareCount = 0;
  state.refreshCount = 0;
}

function activityItems() {
  const base = Date.now() - 3_600_000;
  const iso = (offset) => new Date(base + offset * 1000).toISOString();
  const seconds = (offset) => Math.floor((base + offset * 1000) / 1000);
  return [
    { signature: "sig-sol-in-1", slot: 300, blockTime: seconds(0), blockTimeIso: iso(0), status: "success", direction: "in", kind: "sol", assetSymbol: "SOL", amountAtomic: "500000000", decimals: 9, lamportsDelta: "500000000", detailAvailable: true, detailError: null },
    { signature: "sig-usdc-out-2", slot: 299, blockTime: seconds(30), blockTimeIso: iso(30), status: "success", direction: "out", kind: "spl-token", assetSymbol: "USDC", amountAtomic: "-4000000", decimals: 6, lamportsDelta: "-5000", detailAvailable: true, detailError: null },
    { signature: "sig-sol-out-3", slot: 298, blockTime: seconds(60), blockTimeIso: iso(60), status: "success", direction: "out", kind: "sol", assetSymbol: "SOL", amountAtomic: "-1250000000", decimals: 9, lamportsDelta: "-1250005000", detailAvailable: true, detailError: null },
    { signature: "sig-unknown-failed-4", slot: 297, blockTime: seconds(90), blockTimeIso: iso(90), status: "failed", direction: "neutral", kind: "unknown", assetSymbol: null, amountAtomic: null, decimals: null, lamportsDelta: null, detailAvailable: false, detailError: "node unavailable" },
    { signature: "sig-sol-in-5", slot: 296, blockTime: seconds(120), blockTimeIso: iso(120), status: "success", direction: "in", kind: "sol", assetSymbol: "SOL", amountAtomic: "250000000", decimals: 9, lamportsDelta: "250000000", detailAvailable: true, detailError: null },
    { signature: "sig-usdc-in-6", slot: 295, blockTime: seconds(150), blockTimeIso: iso(150), status: "success", direction: "in", kind: "spl-token", assetSymbol: "USDC", amountAtomic: "10000000", decimals: 6, lamportsDelta: "5000", detailAvailable: true, detailError: null },
    { signature: "sig-sol-out-7", slot: 294, blockTime: seconds(180), blockTimeIso: iso(180), status: "success", direction: "out", kind: "sol", assetSymbol: "SOL", amountAtomic: "-300000000", decimals: 9, lamportsDelta: "-300000000", detailAvailable: true, detailError: null },
    { signature: "sig-sol-in-8", slot: 293, blockTime: seconds(210), blockTimeIso: iso(210), status: "success", direction: "in", kind: "sol", assetSymbol: "SOL", amountAtomic: "1000000000", decimals: 9, lamportsDelta: "1000000000", detailAvailable: true, detailError: null },
    { signature: "sig-sol-out-9", slot: 292, blockTime: seconds(240), blockTimeIso: iso(240), status: "success", direction: "out", kind: "sol", assetSymbol: "SOL", amountAtomic: "-750000000", decimals: 9, lamportsDelta: "-750000000", detailAvailable: true, detailError: null },
  ];
}

function makeActivitySnapshot(options) {
  const opts = options || {};
  const items = opts.items || activityItems();
  const now = Date.now();
  const ageSeconds = opts.ageSeconds == null ? 0 : opts.ageSeconds;
  return {
    asOf: new Date(now).toISOString(),
    address: ADDRESS,
    cluster: "mainnet-beta",
    commitment: "finalized",
    items,
    count: opts.count == null ? items.length : opts.count,
    source: "Solana RPC",
    endpoint: "getSignaturesForAddress + getTransaction",
    fetchedAt: new Date(now - ageSeconds * 1000).toISOString(),
    ageSeconds,
    stale: Boolean(opts.stale),
    error: opts.error || null,
  };
}

function activityResult(snapshot) {
  const rows = snapshot.items.map((item) =>
    item.signature.slice(0, 6) + "…" + item.signature.slice(-4) + " · " + (item.blockTimeIso || "—") +
    " · " + (item.amountAtomic == null ? "—" : item.amountAtomic) + " · " + (item.status === "success" ? "Finalized" : "Failed"),
  );
  return {
    content: [{ type: "text", text: ["Recent finalized activity", snapshot.count + " transactions", "Solana mainnet", ...rows].join("\\n") }],
    structuredContent: {
      activity: snapshot,
      openUi: { kind: "activity", program: "root = ActivityCard(@RefreshActivity(" + JSON.stringify(ADDRESS) + "))" },
    },
  };
}

function usdcFromAtomic(atomic) {
  const value = BigInt(atomic);
  const abs = value < 0n ? -value : value;
  const whole = abs / 1000000n;
  const frac = (abs % 1000000n).toString().padStart(6, "0").slice(0, 4).replace(/0+$/, "");
  return whole.toString() + (frac ? "." + frac : "");
}

function signedUsdc(atomic) {
  const value = BigInt(atomic);
  if (value === 0n) return "0 USDC";
  return (value > 0n ? "+" : "−") + usdcFromAtomic(value < 0n ? -value : value) + " USDC";
}

function dateLabel(iso) {
  return new Date(iso).toISOString().replace("T", " ").slice(0, 19) + " UTC";
}

function revisionDto(o) {
  const now = Date.now();
  return {
    revision: o.revision,
    capturedAt: new Date(o.capturedAtMs).toISOString(),
    ageSeconds: Math.max(0, Math.floor((now - o.capturedAtMs) / 1000)),
    fresh: o.fresh,
    expiresAt: new Date(o.expiresAtMs).toISOString(),
    instruction: o.instruction,
    policyVersion: 1,
    userMinOutAtomic: "5400000",
    quote: {
      inputMint: "So11111111111111111111111111111111111111112",
      outputMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
      inAmountAtomic: "100000000",
      outAmountAtomic: String(o.out),
      otherAmountThresholdAtomic: String(o.threshold),
      slippageBps: 50,
      swapMode: "ExactIn",
      router: "metis",
    },
    decision: {
      status: o.status,
      gapAtomic: String(o.gap),
      thresholdAtomic: String(o.threshold),
      userMinAtomic: "5400000",
      reason: o.reason,
    },
    reference: { fetchedAt: new Date(now - 2000).toISOString() },
    referenceError: null,
  };
}

function initialReview(o) {
  const opts = o || {};
  const now = Date.now();
  const id = opts.id || "review-1";
  const expiresAtMs = opts.expiresInMs != null ? now + opts.expiresInMs : now + 300000;
  const latest = revisionDto({
    revision: 1,
    capturedAtMs: now - 4000,
    expiresAtMs,
    fresh: true,
    instruction: "initial",
    threshold: 5500000,
    out: 5650000,
    gap: 100000,
    status: "meets_minimum",
    reason: "The quoted minimum of 5.5 USDC is 0.1 USDC above your 5.4 USDC minimum.",
  });
  return {
    id,
    createdAt: new Date(now - 5000).toISOString(),
    mode: "indicative_read_only",
    pair: {
      input: { symbol: "SOL", name: "Solana", mint: "So11111111111111111111111111111111111111112", decimals: 9 },
      output: { symbol: "USDC", name: "USD Coin", mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", decimals: 6 },
    },
    amountAtomic: "100000000",
    amountSol: "0.1",
    policy: { minOutAtomic: "5400000", minOutUsdc: "5.4", version: 1 },
    revisionCount: 1,
    latest,
    previous: null,
    comparison: null,
    freshnessWindowSeconds: 60,
    viewUrl: "/apps?review=" + encodeURIComponent(id),
  };
}

function belowRevisionReview(id) {
  const now = Date.now();
  const previous = revisionDto({
    revision: 1,
    capturedAtMs: now - 9000,
    expiresAtMs: now - 3000,
    fresh: false,
    instruction: "initial",
    threshold: 5500000,
    out: 5650000,
    gap: 100000,
    status: "meets_minimum",
    reason: "The quoted minimum of 5.5 USDC is 0.1 USDC above your 5.4 USDC minimum.",
  });
  const latest = revisionDto({
    revision: 2,
    capturedAtMs: now - 2000,
    expiresAtMs: now + 300000,
    fresh: true,
    instruction: "refresh",
    threshold: 5350000,
    out: 5500000,
    gap: -50000,
    status: "below_minimum",
    reason: "The quoted minimum of 5.35 USDC is 0.05 USDC below your 5.4 USDC minimum.",
  });
  const base = initialReview({ id });
  return {
    ...base,
    revisionCount: 2,
    latest,
    previous,
    comparison: {
      sameIntent: true,
      samePolicy: true,
      minDeltaAtomic: "-150000",
      minDeltaUsdc: "-0.15",
      outDeltaAtomic: "-150000",
      latestVsUserMinAtomic: "-50000",
      previousVsUserMinAtomic: "100000",
      previousDecisionStatus: "meets_minimum",
      latestDecisionStatus: "below_minimum",
    },
  };
}

function buildReviewProgram(review) {
  const r = review.latest;
  const tone = !r.fresh ? "expired" : r.decision.status === "meets_minimum" ? "meets_minimum" : "below_minimum";
  const decisionLine = !r.fresh
    ? "Quote is " + r.ageSeconds + " seconds old. Refresh to review within the " + review.freshnessWindowSeconds + "-second window."
    : r.decision.reason;
  const gap = BigInt(r.decision.gapAtomic);
  const gapLabel = gap > 0n ? "above minimum" : gap < 0n ? "below minimum" : "at minimum";
  const rows = [
    ["Pair", "SOL → USDC", false],
    ["Amount", review.amountSol + " SOL → USDC", false],
    ["Latest quoted minimum", usdcFromAtomic(r.quote.otherAmountThresholdAtomic) + " USDC", true],
    ["Your minimum", review.policy.minOutUsdc + " USDC", false],
    ["Decision delta", signedUsdc(gap) + " · " + gapLabel, true],
  ];
  if (review.previous && review.comparison) {
    const previous = review.previous;
    const comparison = review.comparison;
    const previousRevision = String(previous.revision).padStart(2, "0");
    const policyNote = comparison.samePolicy ? "same user minimum" : "user changed minimum";
    const intentNote = comparison.sameIntent ? "" : " · intent changed";
    rows.push(["Previous quoted minimum", usdcFromAtomic(previous.quote.otherAmountThresholdAtomic) + " USDC · revision " + previousRevision, false]);
    rows.push(["Revision change", signedUsdc(BigInt(comparison.minDeltaAtomic)) + " vs rev " + previousRevision + " · " + policyNote + intentNote, true]);
  }
  rows.push(["Captured", dateLabel(r.capturedAt) + " · age " + r.ageSeconds + "s", false]);
  rows.push(["Freshness", (r.fresh ? "Fresh" : "Expired") + " · expires " + dateLabel(r.expiresAt) + " (" + review.freshnessWindowSeconds + "s window)", false]);
  rows.push(["Quote source", "Jupiter Swap v2 /order" + (r.quote.router ? " · " + r.quote.router : ""), false]);
  rows.push(["Reference source", r.reference ? "CoinGecko /simple/price · " + dateLabel(r.reference.fetchedAt) : "CoinGecko unavailable", false]);
  const rowStatements = rows.map((row, index) => "row" + (index + 1) + " = ProofRow(" + JSON.stringify(row[0]) + ", " + JSON.stringify(row[1]) + ", " + (row[2] ? "true" : "false") + ")");
  const rowRefs = rows.map((_, index) => "row" + (index + 1)).join(", ");
  const subtitle = review.id + " · indicative · read-only · " + review.revisionCount + " revisions";
  const note = "Indicative read-only review. Market data by CoinGecko API. Quote by Jupiter Swap v2.";
  const args = [
    JSON.stringify("Review " + review.pair.input.symbol + " → " + review.pair.output.symbol),
    JSON.stringify(subtitle),
    JSON.stringify(tone),
    JSON.stringify(decisionLine),
    "[" + rowRefs + "]",
    JSON.stringify(note),
    JSON.stringify("Refresh quote"),
    "@RefreshQuote(" + JSON.stringify(review.id) + ")",
    JSON.stringify(r.expiresAt),
    JSON.stringify("Create new review"),
    "@NewReview(" + JSON.stringify(review.amountSol) + ", " + JSON.stringify(review.policy.minOutUsdc) + ")",
  ];
  return "root = ProofCard(" + args.join(", ") + ")\\n" + rowStatements.join("\\n");
}

function reviewResult(review, program) {
  return {
    content: [{ type: "text", text: "Review " + review.id + " · SOL → USDC · " + review.amountSol + " SOL · your minimum " + review.policy.minOutUsdc + " USDC" }],
    structuredContent: {
      review,
      reviewId: review.id,
      openUi: {
        kind: "review",
        viewId: review.id,
        deterministic: true,
        generator: "patok-openui-template-v2",
        program: program || buildReviewProgram(review),
      },
      reviewUrl: "http://localhost/apps?review=" + encodeURIComponent(review.id),
      note: "Indicative quote for review only.",
    },
  };
}

function legacyReviewResult() {
  const review = initialReview({ id: "review-legacy" });
  const rows = [
    'row1 = ProofRow("Pair", "SOL → USDC", false)',
    'row2 = ProofRow("Your minimum", "5.4 USDC", true)',
  ];
  const program = [
    'root = ProofCard("Review SOL → USDC", "review-legacy · cached template", "meets_minimum", "The quoted minimum is above your minimum.", [row1, row2], "Indicative read-only review.", "Refresh quote", @RefreshQuote("review-legacy"))',
    ...rows,
  ].join("\\n");
  return reviewResult(review, program);
}

function legacyActivityResult() {
  const snapshot = makeActivitySnapshot({});
  const program = [
    'root = DataPanel("Legacy activity panel", "Cached DataPanel program", "9 transactions", ["Signature", "Amount", "Status"], [row0])',
    'row0 = DataRow(["sig-sol-in-1", "+0.5 SOL", "Finalized"], "", [])',
  ].join("\\n");
  return {
    content: [{ type: "text", text: "Legacy activity panel" }],
    structuredContent: {
      activity: snapshot,
      openUi: { kind: "activity", program },
    },
  };
}

window.addEventListener("message", (event) => {
  if (event.source !== iframe.contentWindow) return;
  const message = event.data;
  if (!message || message.jsonrpc !== "2.0") return;
  if (message.method) state.messages.push(message.method);
  if (message.method === "ui/initialize") {
    respond(message.id, {
      protocolVersion: message.params?.protocolVersion ?? "2026-01-26",
      hostInfo: { name: "patok-activity-review-harness", version: "1.0.0" },
      hostCapabilities: { openLinks: {}, serverTools: {} },
      hostContext: {
        theme: "dark",
        displayMode: "inline",
        availableDisplayModes: ["inline", "fullscreen"],
        containerDimensions: { width: 1024, height: 920 },
      },
    });
    return;
  }
  if (message.method === "ui/notifications/initialized") {
    if (state.initialized) return;
    state.initialized = true;
    setTimeout(() => {
      if (state.pendingInitial) sendToolResult(state.pendingInitial());
    }, 40);
    return;
  }
  if (message.method === "ui/open-link") {
    state.links.push(message.params?.url ?? "");
    respond(message.id, {});
    return;
  }
  if (message.method === "tools/call") {
    const name = message.params?.name;
    const args = message.params?.arguments ?? {};
    state.calls.push({ name, args });
    const finish = (result, wait) => {
      if (wait) setTimeout(() => respond(message.id, result), wait);
      else respond(message.id, result);
    };
    if (name === "account_snapshot") {
      if (args.view !== "activity") {
        finish({ isError: true, content: [{ type: "text", text: "Unexpected snapshot view." }] });
        return;
      }
      if (state.mode === "direct-activity") {
        state.activityCount += 1;
        if (state.activityCount === 1) {
          finish({ isError: true, content: [{ type: "text", text: "Solana RPC unavailable. Try again." }] }, 180);
        } else if (state.activityCount === 2) {
          finish(activityResult(makeActivitySnapshot({
            stale: true,
            ageSeconds: 45,
            error: { code: "RPC_UPSTREAM", message: "Provider rate limited; cached finalized activity shown.", retryAfterSeconds: 30 },
          })));
        } else if (state.activityCount === 3) {
          finish(activityResult(makeActivitySnapshot({ items: [], count: 0 })));
        } else {
          finish(activityResult(makeActivitySnapshot({})));
        }
        return;
      }
      state.activityCount += 1;
      finish(activityResult(makeActivitySnapshot({})));
      return;
    }
    if (name === "prepare_swap") {
      state.prepareCount += 1;
      if (state.mode === "direct-review") {
        if (state.prepareCount === 1) finish(reviewResult(initialReview({ id: "review-2", expiresInMs: 2000 })));
        else finish(reviewResult(initialReview({ id: "review-3" })));
        return;
      }
      finish(reviewResult(initialReview({ id: "review-dash-1" })));
      return;
    }
    if (name === "refresh_swap_quote") {
      state.refreshCount += 1;
      if (state.mode === "direct-review") {
        if (state.refreshCount === 1) finish(reviewResult(belowRevisionReview("review-1")), 300);
        else if (state.refreshCount === 2) finish({ isError: true, content: [{ type: "text", text: "Jupiter unavailable. Try again." }] });
        else if (state.refreshCount === 3) finish({ isError: true, content: [{ type: "text", text: "Review review-1 is unavailable in this instance. Request a new quote." }] });
        else finish({ isError: true, content: [{ type: "text", text: "Unexpected refresh call." }] });
        return;
      }
      if (state.refreshCount === 1) finish(reviewResult(belowRevisionReview(args.reviewId || "review-dash-1")));
      else finish({ isError: true, content: [{ type: "text", text: "Jupiter unavailable. Try again." }] });
      return;
    }
    finish({ isError: true, content: [{ type: "text", text: "Unexpected tool: " + name }] });
  }
});

function assert(condition, message) {
  if (!condition) throw new Error("Assertion failed: " + message);
}
function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
async function waitFor(check, label, timeout) {
  const limit = timeout || 8000;
  const start = Date.now();
  while (Date.now() - start < limit) {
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
function buttonByText(root, text, selector) {
  return Array.from(root.querySelectorAll(selector || "button")).find((node) => node.textContent.trim().includes(text));
}
function proofValue(doc, label) {
  const row = Array.from(doc.querySelectorAll(".proof-row")).find((node) => node.querySelector(".proof-row-label")?.textContent === label);
  return row?.querySelector(".proof-row-value")?.textContent ?? "";
}
function proofText(doc) {
  return doc.querySelector(".patok-proof")?.textContent ?? "";
}
function activeText(doc) {
  return doc.activeElement?.textContent?.trim() ?? "";
}

let phaseSeq = 0;
async function bootPhase(mode, initial, readySelector, label) {
  resetPhaseState(mode, initial);
  const token = "p" + (++phaseSeq);
  iframe.src = "/app.html?phase=" + token;
  await waitFor(() => {
    try {
      const d = iframe.contentDocument;
      return iframe.contentWindow.location.search.includes("phase=" + token) &&
        d.readyState === "complete" && d.querySelector(readySelector);
    } catch {
      return false;
    }
  }, label || "phase " + mode, 12000);
  await sleep(120);
}

async function run() {
  // Phase 1: direct ActivityCard tool result without a dashboard.
  await bootPhase("direct-activity", () => activityResult(makeActivitySnapshot({})), ".activity-card .activity-list", "direct activity card");
  let doc = iframe.contentDocument;
  let win = iframe.contentWindow;
  assert(!doc.querySelector(".patok-dashboard"), "direct activity result should not render dashboard");
  assert(doc.querySelectorAll(".activity-row").length === 6, "activity shows first 6 rows");
  assert(doc.querySelector(".explorer-count")?.textContent.includes("Showing 6 of 9 finalized transactions"), "activity count shows visible vs total");
  assert(buttonByText(doc, "Show all 9 transactions"), "show all activity toggle visible");
  const provenance = doc.querySelector(".activity-provenance")?.textContent ?? "";
  assert(provenance.includes("Solana RPC"), "activity source shown");
  assert(provenance.includes("getSignaturesForAddress + getTransaction"), "activity endpoint shown");
  assert(provenance.includes("mainnet-beta") && provenance.includes("finalized"), "activity cluster and commitment shown");
  assert(provenance.includes(ADDRESS), "activity full address shown");
  assert(provenance.includes("fresh"), "activity freshness shown");
  addLog("1. Direct ActivityCard rendered 6 of 9 rows with filters and full provenance.");

  let rows = Array.from(doc.querySelectorAll(".activity-row"));
  const partialRow = rows.find((row) => row.textContent.includes("Failed transaction"));
  assert(partialRow, "partial/failed row rendered");
  assert(partialRow.textContent.includes("detail unavailable"), "partial detail marker visible in list");
  partialRow.click();
  await waitFor(() => doc.querySelector(".activity-facts"), "partial detail view");
  assert(doc.querySelector(".explorer-warning")?.textContent.includes("Transaction detail is partially unavailable: node unavailable"), "partial detail warning shown");
  assert(doc.querySelector(".app-error")?.textContent.includes("node unavailable"), "partial detail error shown");
  assert(doc.querySelector(".activity-hash")?.textContent === "sig-unknown-failed-4", "detail hash shown");
  await waitFor(() => activeText(doc).includes("Back to activity"), "detail focus moves to back");
  doc.querySelector(".activity-card[aria-label='Finalized transaction details']").dispatchEvent(
    new win.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
  );
  await waitFor(() => doc.querySelector(".activity-list"), "Escape returns to activity list");
  await waitFor(() => activeText(doc).includes("Failed transaction"), "Escape restores focus to row");
  assert(doc.querySelector(".activity-toolbar"), "activity toolbar visible after Escape");
  addLog("2. Partial transaction detail, warning and keyboard Escape/focus restoration worked.");

  const selects = () => Array.from(doc.querySelectorAll(".activity-filter select"));
  setNativeValue(selects()[0], "sol", win.HTMLSelectElement.prototype);
  await waitFor(() => doc.querySelector(".explorer-count")?.textContent.includes("Showing 6 of 9 finalized transactions (filtered)"), "sol filter count");
  setNativeValue(selects()[1], "in", win.HTMLSelectElement.prototype);
  await waitFor(() => doc.querySelector(".explorer-count")?.textContent.includes("Showing 3 of 9 finalized transactions (filtered)"), "direction filter count");
  setNativeValue(selects()[2], "success", win.HTMLSelectElement.prototype);
  await waitFor(() => doc.querySelectorAll(".activity-row").length === 3, "status filter rows");
  assert(doc.querySelector(".explorer-count")?.textContent.includes("Showing 3 of 9 finalized transactions (filtered)"), "combined filter count");
  rows = Array.from(doc.querySelectorAll(".activity-row"));
  assert(rows.every((row) => row.getAttribute("aria-label")?.includes("Received SOL")), "filtered rows are received SOL only");
  rows[0].click();
  await waitFor(() => doc.querySelector(".activity-hash")?.textContent === "sig-sol-in-1", "filtered detail signature");
  const expectedExplorer = "https://explorer.solana.com/tx/sig-sol-in-1?cluster=mainnet-beta";
  const explorerLink = doc.querySelector(".activity-explorer-link");
  assert(explorerLink?.getAttribute("href") === expectedExplorer, "explorer href uses cluster");
  assert(explorerLink?.getAttribute("rel")?.includes("noopener"), "explorer anchor has safe rel");
  explorerLink.dispatchEvent(new win.MouseEvent("click", { bubbles: true, cancelable: true }));
  await waitFor(() => state.links.length === 1, "openLink action emitted");
  assert(state.links[0] === expectedExplorer, "openLink URL validated");
  doc.querySelector(".explorer-back").click();
  await waitFor(() => doc.querySelector(".activity-list"), "back returns to list");
  assert(selects().map((select) => select.value).join(",") === "sol,in,success", "filters preserved after back");
  assert(doc.querySelector(".explorer-count")?.textContent.includes("Showing 3 of 9 finalized transactions (filtered)"), "filtered count preserved after back");
  buttonByText(doc.querySelector(".activity-toolbar"), "Clear filters").click();
  await waitFor(() => doc.querySelector(".explorer-count")?.textContent.includes("Showing 6 of 9 finalized transactions"), "filters cleared");
  buttonByText(doc, "Show all 9 transactions").click();
  await waitFor(() => doc.querySelectorAll(".activity-row").length === 9, "show all rows");
  assert(buttonByText(doc, "Show fewer transactions"), "show fewer control visible");
  buttonByText(doc, "Show fewer transactions").click();
  await waitFor(() => doc.querySelectorAll(".activity-row").length === 6, "show fewer rows");
  addLog("3. Activity filters, clear, show-all, detail explorer link and filter preservation on Back worked.");

  buttonByText(doc.querySelector(".activity-head"), "Refresh activity").click();
  await waitFor(() => doc.body.textContent.includes("Refreshing finalized activity. Previous results remain visible."), "activity refresh pending status");
  assert(doc.querySelectorAll(".activity-row").length === 6, "old activity rows stay during refresh");
  await waitFor(() => doc.querySelector(".app-error")?.textContent.includes("Solana RPC unavailable"), "activity refresh failure alert");
  assert(doc.querySelectorAll(".activity-row").length === 6, "old activity rows stay after failure");
  assert(doc.querySelector(".activity-card"), "activity card remains after failure");
  buttonByText(doc.querySelector(".activity-head"), "Refresh activity").click();
  await waitFor(() => doc.querySelector(".activity-card .explorer-warning")?.textContent.includes("Showing cached finalized activity"), "stale activity warning");
  assert(doc.querySelector(".activity-card .explorer-warning")?.textContent.includes("Provider rate limited"), "stale activity error message");
  assert(doc.querySelector(".activity-provenance")?.textContent.includes("cached data"), "stale provenance label");
  assert(doc.querySelectorAll(".activity-row").length === 6, "stale activity rows visible");
  assert(!doc.querySelector(".app-error"), "stale success clears error");
  buttonByText(doc.querySelector(".activity-head"), "Refresh activity").click();
  await waitFor(() => doc.querySelector(".activity-empty")?.textContent.includes("No finalized transactions found"), "empty activity state");
  assert(buttonByText(doc.querySelector(".activity-empty"), "Check again"), "empty state retry button");
  assert(doc.querySelector(".activity-provenance")?.textContent.includes("Solana RPC"), "empty state keeps provenance");
  buttonByText(doc.querySelector(".activity-empty"), "Check again").click();
  await waitFor(() => doc.querySelectorAll(".activity-row").length === 6, "activity recovers from empty");
  assert(!doc.querySelector(".activity-empty"), "empty state cleared after retry");
  addLog("4. Activity refresh failure kept old rows, stale warning/provenance and empty/retry states worked.");

  iframe.style.width = "340px";
  await sleep(180);
  assert(doc.documentElement.scrollWidth <= win.innerWidth + 1, "activity narrow iframe has no horizontal overflow");
  const narrowActivity = doc.querySelector(".activity-card").getBoundingClientRect();
  assert(narrowActivity.right <= win.innerWidth + 1, "activity card fits narrow viewport");
  assert(Array.from(doc.querySelectorAll(".activity-filter select")).every((select) => select.getBoundingClientRect().right <= win.innerWidth + 1), "activity filters fit narrow viewport");
  iframe.style.width = "100%";
  await sleep(120);
  addLog("5. Activity layout fits a 340px narrow iframe.");

  sendToolResult(legacyActivityResult());
  await waitFor(() => doc.querySelector(".data-panel-header h2")?.textContent === "Legacy activity panel", "legacy activity DataPanel");
  assert(!doc.querySelector(".activity-card"), "legacy activity uses DataPanel fallback");
  assert(doc.querySelector(".data-panel-table")?.textContent.includes("sig-sol-in-1"), "legacy activity row rendered");
  addLog("6. Cached legacy Activity DataPanel program still renders.");

  // Phase 2: direct Review Quote tool result without a dashboard.
  await bootPhase("direct-review", () => reviewResult(initialReview({ id: "review-1" })), ".patok-proof", "direct review card");
  doc = iframe.contentDocument;
  win = iframe.contentWindow;
  assert(!doc.querySelector(".patok-dashboard"), "direct review result should not render dashboard");
  assert(doc.querySelector(".patok-proof")?.getAttribute("data-tone") === "meets_minimum", "initial review tone");
  assert(doc.querySelector(".proof-tone")?.textContent === "Meets minimum", "initial review badge");
  assert(doc.querySelector(".proof-decision")?.textContent.includes("0.1 USDC above your 5.4 USDC minimum"), "initial decision text");
  assert(proofValue(doc, "Decision delta") === "+0.1 USDC · above minimum", "initial decision delta row");
  assert(proofValue(doc, "Latest quoted minimum") === "5.5 USDC", "quoted minimum row");
  assert(proofValue(doc, "Your minimum") === "5.4 USDC", "user minimum row");
  assert(proofValue(doc, "Freshness").startsWith("Fresh · expires"), "freshness row");
  assert(proofValue(doc, "Quote source").includes("Jupiter Swap v2 /order"), "quote source row");
  assert(proofValue(doc, "Reference source").includes("CoinGecko /simple/price"), "reference source row");
  buttonByText(doc, "Refresh quote").click();
  await waitFor(() => doc.body.textContent.includes("Refreshing quote. The previous card remains visible."), "review pending status");
  assert(doc.querySelector(".patok-proof"), "old review card stays while pending");
  assert(proofValue(doc, "Decision delta") === "+0.1 USDC · above minimum", "old review content stays while pending");
  await waitFor(() => doc.querySelector(".patok-proof")?.getAttribute("data-tone") === "below_minimum", "refreshed review below tone");
  assert(doc.querySelector(".proof-tone")?.textContent === "Below minimum", "refreshed review badge");
  assert(proofValue(doc, "Decision delta") === "−0.05 USDC · below minimum", "refreshed decision delta row");
  assert(proofValue(doc, "Latest quoted minimum") === "5.35 USDC", "refreshed quoted minimum");
  assert(proofValue(doc, "Previous quoted minimum") === "5.5 USDC · revision 01", "previous minimum row");
  assert(proofValue(doc, "Revision change") === "−0.15 USDC vs rev 01 · same user minimum", "revision change row");
  assert(doc.querySelector(".proof-head-sub")?.textContent.includes("2 revisions"), "revision count in subtitle");
  assert(proofValue(doc, "Decision delta") === "−0.05 USDC · below minimum", "below delta still rendered");
  addLog("7. Direct review card rendered decision, delta, expiry, revision comparison and pending refresh state.");

  buttonByText(doc, "Refresh quote").click();
  await waitFor(() => doc.querySelector(".app-error")?.textContent.includes("Jupiter unavailable"), "review failure alert");
  assert(doc.querySelector(".patok-proof")?.getAttribute("data-tone") === "below_minimum", "old review tone preserved on failure");
  assert(proofValue(doc, "Previous quoted minimum") === "5.5 USDC · revision 01", "old review comparison preserved on failure");
  assert(!doc.querySelector(".review-recovery"), "transient failure does not show missing-review recovery");
  addLog("8. Review refresh failure preserved the old card and kept input values.");

  buttonByText(doc, "Refresh quote").click();
  await waitFor(() => doc.querySelector(".review-recovery")?.textContent.includes("This review ID is unavailable on this server."), "missing review recovery bar");
  assert(doc.querySelector(".app-error")?.textContent.includes("unavailable in this instance"), "missing review error alert");
  assert(doc.querySelector(".patok-proof")?.getAttribute("data-tone") === "below_minimum", "old review card preserved on missing ID");
  assert(proofValue(doc, "Revision change") === "−0.15 USDC vs rev 01 · same user minimum", "old card rows preserved on missing ID");
  assert(!doc.querySelector(".proof-new-review"), "card-level new review hidden while ID unavailable");
  const recoveryButton = buttonByText(doc.querySelector(".review-recovery"), "Create new review");
  assert(recoveryButton && !recoveryButton.disabled, "recovery new-review button enabled");
  recoveryButton.click();
  await waitFor(() => doc.querySelector(".proof-head-sub")?.textContent.includes("review-2"), "new review after missing ID");
  assert(!doc.querySelector(".review-recovery"), "recovery bar cleared after new review");
  assert(!doc.querySelector(".app-error"), "error cleared after new review");
  assert(doc.querySelector(".patok-proof")?.getAttribute("data-tone") === "meets_minimum", "new review tone after recovery");
  const newReviewCall = state.calls.filter((call) => call.name === "prepare_swap");
  assert(newReviewCall.length === 1 && newReviewCall[0].args.amountSol === "0.1" && newReviewCall[0].args.minOutUsdc === "5.4", "new review retained amount and minimum after missing ID");
  await waitFor(() => doc.querySelector(".patok-proof")?.getAttribute("data-tone") === "expired", "live review expiry tone", 6000);
  assert(doc.querySelector(".proof-tone")?.textContent === "Expired", "expired badge after timer");
  assert(doc.querySelector(".proof-decision")?.textContent.includes("Quote expired."), "expired decision text");
  const expiredNewReview = doc.querySelector(".proof-new-review");
  assert(expiredNewReview && expiredNewReview.textContent.trim() === "Create new review", "expired card shows new review action");
  expiredNewReview.click();
  await waitFor(() => doc.querySelector(".proof-head-sub")?.textContent.includes("review-3"), "new review after expiry");
  const newReviewCalls = state.calls.filter((call) => call.name === "prepare_swap");
  assert(newReviewCalls.length === 2 && newReviewCalls[1].args.amountSol === "0.1" && newReviewCalls[1].args.minOutUsdc === "5.4", "expired card retained amount and minimum");
  assert(doc.querySelector(".patok-proof")?.getAttribute("data-tone") === "meets_minimum", "fresh tone after expired-card new review");
  assert(!doc.querySelector(".proof-new-review"), "new review action hidden on fresh card");
  addLog("9. Missing review ID recovery and live expiry/new-review action worked with retained values.");

  iframe.style.width = "340px";
  await sleep(180);
  assert(doc.documentElement.scrollWidth <= win.innerWidth + 1, "review narrow iframe has no horizontal overflow");
  const narrowProof = doc.querySelector(".patok-proof").getBoundingClientRect();
  assert(narrowProof.right <= win.innerWidth + 1, "review card fits narrow viewport");
  assert(buttonByText(doc, "Refresh quote").getBoundingClientRect().right <= win.innerWidth + 1, "review action fits narrow viewport");
  iframe.style.width = "100%";
  await sleep(120);
  addLog("10. Review card fits a 340px narrow iframe.");

  sendToolResult(legacyReviewResult());
  await waitFor(() => doc.querySelector(".proof-head-sub")?.textContent.includes("review-legacy · cached template"), "legacy ProofCard");
  assert(!doc.querySelector(".proof-new-review"), "legacy ProofCard has no new-review action");
  assert(buttonByText(doc, "Refresh quote"), "legacy ProofCard keeps refresh action");
  assert(doc.querySelector(".proof-row")?.textContent.includes("SOL → USDC"), "legacy ProofCard rows render");
  addLog("11. Prior cached ProofCard program still renders.");

  // Phase 3: dashboard navigation with wallet lookup and review form input retention.
  await bootPhase("dashboard", () => FIXTURES.homeResult, ".patok-dashboard", "dashboard");
  doc = iframe.contentDocument;
  win = iframe.contentWindow;
  buttonByText(doc, "Activity", ".patok-dashboard nav button").click();
  await waitFor(() => doc.querySelector(".wallet-lookup input"), "dashboard activity wallet lookup");
  const walletInput = doc.querySelector(".wallet-lookup input");
  setNativeValue(walletInput, ADDRESS, win.HTMLInputElement.prototype);
  buttonByText(doc, "Look up wallet").click();
  await waitFor(() => doc.querySelector(".dashboard-main .activity-card .activity-list"), "dashboard activity card");
  assert(state.calls.some((call) => call.name === "account_snapshot" && call.args.address === ADDRESS && call.args.view === "activity"), "dashboard lookup called account_snapshot activity");
  assert(doc.querySelector(".wallet-lookup input").value === ADDRESS, "wallet address retained after lookup");
  assert(doc.querySelectorAll(".activity-row").length === 6, "dashboard activity rows rendered");
  assert(doc.querySelector(".activity-provenance")?.textContent.includes("Solana RPC"), "dashboard activity provenance visible");
  addLog("12. Dashboard Activity wallet lookup rendered ActivityCard with provenance.");

  buttonByText(doc, "Review quote", ".patok-dashboard nav button").click();
  await waitFor(() => doc.querySelector(".dashboard-quote-form input"), "dashboard quote form");
  const amount = doc.querySelectorAll(".dashboard-quote-form input")[0];
  const minimum = doc.querySelectorAll(".dashboard-quote-form input")[1];
  setNativeValue(amount, "0.1", win.HTMLInputElement.prototype);
  setNativeValue(minimum, "5.4", win.HTMLInputElement.prototype);
  buttonByText(doc, "Get Jupiter quote").click();
  await waitFor(() => doc.querySelector(".dashboard-main .patok-proof"), "dashboard review card");
  assert(state.calls.some((call) => call.name === "prepare_swap" && call.args.amountSol === "0.1" && call.args.minOutUsdc === "5.4"), "dashboard form called prepare_swap");
  assert(doc.querySelectorAll(".dashboard-quote-form input")[0].value === "0.1", "dashboard amount input retained");
  assert(doc.querySelectorAll(".dashboard-quote-form input")[1].value === "5.4", "dashboard minimum input retained");
  buttonByText(doc, "Refresh quote").click();
  await waitFor(() => doc.querySelector(".dashboard-main .patok-proof")?.getAttribute("data-tone") === "below_minimum", "dashboard review refresh");
  assert(doc.querySelectorAll(".dashboard-quote-form input")[0].value === "0.1", "dashboard amount input retained after refresh");
  buttonByText(doc, "Refresh quote").click();
  await waitFor(() => doc.querySelector(".app-error")?.textContent.includes("Jupiter unavailable"), "dashboard review failure alert");
  assert(doc.querySelector(".dashboard-main .patok-proof")?.getAttribute("data-tone") === "below_minimum", "dashboard old card preserved on failure");
  assert(proofValue(doc, "Revision change") === "−0.15 USDC vs rev 01 · same user minimum", "dashboard old comparison preserved on failure");
  assert(doc.querySelectorAll(".dashboard-quote-form input")[0].value === "0.1", "dashboard amount input preserved on failure");
  assert(doc.querySelectorAll(".dashboard-quote-form input")[1].value === "5.4", "dashboard minimum input preserved on failure");
  addLog("13. Dashboard Review quote preserved inputs and old card on success and failure.");

  addLog("HARNESS_PASS");
  setStatus("HARNESS_PASS");
  document.title = "HARNESS_PASS";
}

let runStarted = false;
iframe.addEventListener("load", () => {
  if (runStarted) return;
  runStarted = true;
  setStatus("Harness running…");
  setTimeout(() => {
    run().catch((error) => {
      const message = error instanceof Error ? error.message : String(error);
      addLog("HARNESS_FAIL: " + message);
      try {
        const text = iframe.contentDocument?.body?.innerText?.replace(/\\s+/g, " ").slice(0, 1400) ?? "";
        addLog("APP_DOM: " + text);
        addLog("CALLS: " + JSON.stringify(state.calls));
        addLog("LINKS: " + JSON.stringify(state.links));
        addLog("MESSAGES: " + JSON.stringify(state.messages));
      } catch {}
      setStatus("HARNESS_FAIL");
      document.title = "HARNESS_FAIL";
      console.error("HARNESS_FAIL", message);
    });
  }, 120);
});
resetPhaseState("direct-activity", () => activityResult(makeActivitySnapshot({})));
iframe.src = "/app.html?phase=initial";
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

async function waitForNode(check, label, timeoutMs) {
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
  const profile = mkdtempSync(join(tmpdir(), "patok-activity-review-harness-"));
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
    const port = await waitForNode(() => {
      if (!existsSync(portFile)) return null;
      const value = readFileSync(portFile, "utf8").split(/\r?\n/)[0].trim();
      return value || null;
    }, "Chrome DevTools port", 15_000);
    const targets = await waitForNode(async () => {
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
    const snapshot = await waitForNode(async () => {
      const raw = await evaluate('JSON.stringify({ title: document.title, status: document.getElementById("status")?.textContent ?? "", log: document.getElementById("log")?.textContent ?? "" })');
      if (!raw) return null;
      const state = JSON.parse(raw);
      return state.title === "HARNESS_PASS" || state.title === "HARNESS_FAIL" ? state : null;
    }, "activity/review harness result", 70_000);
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
    console.log(`Activity/Review harness: ${url}`);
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
