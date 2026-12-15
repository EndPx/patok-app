import { ASSETS } from "@/lib/domain/assets";
import { formatAtomicId } from "@/lib/domain/atomic";
import type { ReviewDto } from "@/lib/server/review-service";

export type OpenUiTone = "meets_minimum" | "below_minimum" | "expired" | "neutral";

export type ReviewOpenUiProgram = {
  viewId: string;
  kind: "review";
  deterministic: true;
  generator: "patok-openui-template-v1";
  program: string;
};

function langString(value: string): string {
  return JSON.stringify(value);
}

function wibTime(iso: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(new Date(iso)).replace(".", ":");
}

function usdc(atomic: string, maxFractionDigits = 4): string {
  return formatAtomicId(BigInt(atomic), ASSETS.USDC.decimals, { maxFractionDigits });
}

/**
 * Deterministic OpenUI Lang template for a swap review.
 * No model is called here: the same backend DTO always yields the same program.
 */
export function buildReviewOpenUiProgram(review: ReviewDto): ReviewOpenUiProgram {
  const r = review.latest;
  const tone: OpenUiTone = !r.fresh ? "expired" : r.decision.status === "meets_minimum" ? "meets_minimum" : "below_minimum";
  const decisionLine = !r.fresh
    ? `Quote is ${r.ageSeconds} seconds old. Refresh to review within the ${review.freshnessWindowSeconds}-second window.`
    : r.decision.reason;

  const rows: Array<[string, string, boolean]> = [
    ["Pair", "SOL → USDC", false],
    ["Amount", `${review.amountSol} SOL → USDC`, false],
    ["Latest quoted minimum", `${usdc(r.quote.otherAmountThresholdAtomic)} USDC`, true],
    ["Your minimum", `${review.policy.minOutUsdc} USDC`, false],
    ["Revision", `${String(r.revision).padStart(2, "0")} · ${wibTime(r.capturedAt)} WIB`, false],
    ["Quote source", `Jupiter Swap v2 /order${r.quote.router ? ` · ${r.quote.router}` : ""}`, false],
    ["Reference source", r.reference ? `CoinGecko /simple/price · ${wibTime(r.reference.fetchedAt)} WIB` : "CoinGecko unavailable", false],
  ];

  const rowStatements = rows.map(([label, value, emphasis], i) => {
    const id = `row${i + 1}`;
    return `${id} = ProofRow(${langString(label)}, ${langString(value)}, ${emphasis ? "true" : "false"})`;
  });
  const rowRefs = rows.map((_, i) => `row${i + 1}`).join(", ");
  const subtitle = `${review.id} · indicative · read-only · ${review.revisionCount} revisions`;
  const note =
    "Indicative read-only review. Market data by CoinGecko API. Quote by Jupiter Swap v2.";

  const program = [
    `root = ProofCard(${langString(`Review ${review.pair.input.symbol} → ${review.pair.output.symbol}`)}, ${langString(subtitle)}, ${langString(tone)}, ${langString(decisionLine)}, [${rowRefs}], ${langString(note)}, ${langString("Refresh quote")}, @RefreshQuote(${langString(review.id)}))`,
    ...rowStatements,
  ].join("\n");

  return {
    viewId: review.id,
    kind: "review",
    deterministic: true,
    generator: "patok-openui-template-v1",
    program,
  };
}
