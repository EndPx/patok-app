import { ASSETS } from "@/lib/domain/assets";
import { formatAtomicId, formatSignedDeltaId } from "@/lib/domain/atomic";
import type { ReviewDto } from "@/lib/server/review-service";

export type OpenUiTone = "meets_minimum" | "below_minimum" | "expired" | "neutral";

export type ReviewOpenUiProgram = {
  viewId: string;
  kind: "review";
  deterministic: true;
  generator: "patok-openui-template-v2";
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

  const gap = BigInt(r.decision.gapAtomic);
  const gapLabel = gap > 0n ? "above minimum" : gap < 0n ? "below minimum" : "at minimum";
  const usdcDecimals = ASSETS.USDC.decimals;
  const rows: Array<[string, string, boolean]> = [
    ["Pair", "SOL → USDC", false],
    ["Amount", `${review.amountSol} SOL → USDC`, false],
    ["Latest quoted minimum", `${usdc(r.quote.otherAmountThresholdAtomic)} USDC`, true],
    ["Your minimum", `${review.policy.minOutUsdc} USDC`, false],
    ["Decision delta", `${formatSignedDeltaId(gap, usdcDecimals)} · ${gapLabel}`, true],
  ];

  if (review.previous && review.comparison) {
    const previous = review.previous;
    const comparison = review.comparison;
    const previousRevision = String(previous.revision).padStart(2, "0");
    const policyNote = comparison.samePolicy ? "same user minimum" : "user changed minimum";
    const intentNote = comparison.sameIntent ? "" : " · intent changed";
    rows.push(
      ["Previous quoted minimum", `${usdc(previous.quote.otherAmountThresholdAtomic)} USDC · revision ${previousRevision}`, false],
      [
        "Revision change",
        `${formatSignedDeltaId(BigInt(comparison.minDeltaAtomic), usdcDecimals)} vs rev ${previousRevision} · ${policyNote}${intentNote}`,
        true,
      ],
    );
  }

  rows.push(
    ["Captured", `${wibTime(r.capturedAt)} WIB · age ${r.ageSeconds}s`, false],
    [
      "Freshness",
      `${r.fresh ? "Fresh" : "Expired"} · expires ${wibTime(r.expiresAt)} WIB (${review.freshnessWindowSeconds}s window)`,
      false,
    ],
    ["Quote source", `Jupiter Swap v2 /order${r.quote.router ? ` · ${r.quote.router}` : ""}`, false],
    ["Reference source", r.reference ? `CoinGecko /simple/price · ${wibTime(r.reference.fetchedAt)} WIB` : "CoinGecko unavailable", false],
  );

  const rowStatements = rows.map(([label, value, emphasis], i) => {
    const id = `row${i + 1}`;
    return `${id} = ProofRow(${langString(label)}, ${langString(value)}, ${emphasis ? "true" : "false"})`;
  });
  const rowRefs = rows.map((_, i) => `row${i + 1}`).join(", ");
  const subtitle = `${review.id} · indicative · read-only · ${review.revisionCount} revisions`;
  const note =
    "Indicative read-only review. Market data by CoinGecko API. Quote by Jupiter Swap v2.";

  const program = [
    `root = ProofCard(${langString(`Review ${review.pair.input.symbol} → ${review.pair.output.symbol}`)}, ${langString(subtitle)}, ${langString(tone)}, ${langString(decisionLine)}, [${rowRefs}], ${langString(note)}, ${langString("Refresh quote")}, @RefreshQuote(${langString(review.id)}), ${langString(r.expiresAt)}, ${langString("Create new review")}, @NewReview(${langString(review.amountSol)}, ${langString(review.policy.minOutUsdc)}))`,
    ...rowStatements,
  ].join("\n");

  return {
    viewId: review.id,
    kind: "review",
    deterministic: true,
    generator: "patok-openui-template-v2",
    program,
  };
}
