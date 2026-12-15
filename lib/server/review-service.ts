import { randomUUID } from "node:crypto";
import { ASSETS, SWAP_PAIR } from "@/lib/domain/assets";
import { formatAtomicId, formatUnits } from "@/lib/domain/atomic";
import {
  buildReferenceSnapshot,
  decideQuote,
  isQuoteFresh,
  QUOTE_FRESHNESS_MS,
  type DecisionStatus,
  type ReferenceSnapshot,
} from "@/lib/domain/decision";
import {
  createReviewInputSchema,
  updatePolicyInputSchema,
} from "@/lib/domain/schemas";
import { fetchJupiterOrder, type QuoteTerms } from "@/lib/providers/jupiter";
import { getReferencePrices } from "./market-service";

export class ReviewNotFoundError extends Error {
  constructor(id: string) {
    super(`Review ${id} is unavailable in this instance. Request a new quote.`);
    this.name = "ReviewNotFoundError";
  }
}

export type InstructionKind = "initial" | "refresh" | "minimum_changed";

type StoredRevision = {
  revision: number;
  capturedAt: number;
  createdAt: string;
  instruction: InstructionKind;
  policyVersion: number;
  userMinOutAtomic: string;
  quote: QuoteTerms;
  decision: {
    status: DecisionStatus;
    gapAtomic: string;
    thresholdAtomic: string;
    userMinAtomic: string;
    reason: string;
  };
  reference: ReferenceSnapshot | null;
  referenceError: string | null;
};

type StoredReview = {
  id: string;
  createdAt: string;
  inputMint: string;
  outputMint: string;
  amountAtomic: string;
  policy: { minOutAtomic: string; version: number };
  revisions: StoredRevision[];
};

export type RevisionDto = {
  revision: number;
  capturedAt: string;
  ageSeconds: number;
  fresh: boolean;
  expiresAt: string;
  instruction: InstructionKind;
  policyVersion: number;
  userMinOutAtomic: string;
  quote: QuoteTerms;
  decision: {
    status: DecisionStatus;
    gapAtomic: string;
    thresholdAtomic: string;
    userMinAtomic: string;
    reason: string;
  };
  reference: ReferenceSnapshot | null;
  referenceError: string | null;
};

export type ReviewComparison = {
  sameIntent: boolean;
  samePolicy: boolean;
  minDeltaAtomic: string;
  minDeltaUsdc: string;
  outDeltaAtomic: string;
  latestVsUserMinAtomic: string;
  previousVsUserMinAtomic: string;
  previousDecisionStatus: DecisionStatus;
  latestDecisionStatus: DecisionStatus;
};

export type ReviewDto = {
  id: string;
  createdAt: string;
  mode: "indicative_read_only";
  pair: {
    input: { symbol: "SOL"; name: string; mint: string; decimals: number };
    output: { symbol: "USDC"; name: string; mint: string; decimals: number };
  };
  amountAtomic: string;
  amountSol: string;
  policy: { minOutAtomic: string; minOutUsdc: string; version: number };
  revisionCount: number;
  latest: RevisionDto;
  previous: RevisionDto | null;
  comparison: ReviewComparison | null;
  freshnessWindowSeconds: number;
  viewUrl: string;
};

type StoreState = {
  reviews: Map<string, StoredReview>;
  inflight: Map<string, Promise<ReviewDto>>;
};

const STORE_KEY = Symbol.for("patok.review-store.v1");

function store(): StoreState {
  const g = globalThis as unknown as Record<symbol, StoreState | undefined>;
  if (!g[STORE_KEY]) {
    g[STORE_KEY] = { reviews: new Map(), inflight: new Map() };
  }
  return g[STORE_KEY]!;
}

function formatUsdc(atomic: bigint): string {
  return formatAtomicId(atomic, ASSETS.USDC.decimals, { maxFractionDigits: 4 });
}

function serializeRevision(rev: StoredRevision, now: number): RevisionDto {
  const fresh = isQuoteFresh(rev.capturedAt, now);
  return {
    revision: rev.revision,
    capturedAt: rev.createdAt,
    ageSeconds: Math.max(0, Math.floor((now - rev.capturedAt) / 1000)),
    fresh,
    expiresAt: new Date(rev.capturedAt + QUOTE_FRESHNESS_MS).toISOString(),
    instruction: rev.instruction,
    policyVersion: rev.policyVersion,
    userMinOutAtomic: rev.userMinOutAtomic,
    quote: rev.quote,
    decision: rev.decision,
    reference: rev.reference,
    referenceError: rev.referenceError,
  };
}

function serializeReview(review: StoredReview, now = Date.now()): ReviewDto {
  const revisions = review.revisions;
  const latestRaw = revisions[revisions.length - 1];
  const prevRaw = revisions.length > 1 ? revisions[revisions.length - 2] : null;
  const latest = serializeRevision(latestRaw, now);
  const previous = prevRaw ? serializeRevision(prevRaw, now) : null;
  let comparison: ReviewComparison | null = null;
  if (prevRaw) {
    const prevThreshold = BigInt(prevRaw.quote.otherAmountThresholdAtomic);
    const latestThreshold = BigInt(latestRaw.quote.otherAmountThresholdAtomic);
    const delta = latestThreshold - prevThreshold;
    comparison = {
      sameIntent:
        prevRaw.quote.inputMint === latestRaw.quote.inputMint &&
        prevRaw.quote.outputMint === latestRaw.quote.outputMint &&
        prevRaw.quote.inAmountAtomic === latestRaw.quote.inAmountAtomic,
      samePolicy: prevRaw.policyVersion === latestRaw.policyVersion,
      minDeltaAtomic: delta.toString(),
      minDeltaUsdc: delta === 0n ? "0" : `${delta > 0n ? "+" : "−"}${formatUsdc(delta < 0n ? -delta : delta)}`,
      outDeltaAtomic: (
        BigInt(latestRaw.quote.outAmountAtomic) - BigInt(prevRaw.quote.outAmountAtomic)
      ).toString(),
      latestVsUserMinAtomic: latestRaw.decision.gapAtomic,
      previousVsUserMinAtomic: prevRaw.decision.gapAtomic,
      previousDecisionStatus: prevRaw.decision.status,
      latestDecisionStatus: latestRaw.decision.status,
    };
  }
  const sol = ASSETS.SOL;
  const usdc = ASSETS.USDC;
  return {
    id: review.id,
    createdAt: review.createdAt,
    mode: "indicative_read_only",
    pair: {
      input: { symbol: "SOL", name: sol.name, mint: sol.mint, decimals: sol.decimals },
      output: { symbol: "USDC", name: usdc.name, mint: usdc.mint, decimals: usdc.decimals },
    },
    amountAtomic: review.amountAtomic,
    amountSol: formatUnits(BigInt(review.amountAtomic), sol.decimals),
    policy: {
      minOutAtomic: review.policy.minOutAtomic,
      minOutUsdc: formatUsdc(BigInt(review.policy.minOutAtomic)),
      version: review.policy.version,
    },
    revisionCount: revisions.length,
    latest,
    previous,
    comparison,
    freshnessWindowSeconds: Math.round(QUOTE_FRESHNESS_MS / 1000),
    viewUrl: `/apps?review=${encodeURIComponent(review.id)}`,
  };
}

async function buildRevision(args: {
  revision: number;
  instruction: InstructionKind;
  policyVersion: number;
  userMinOutAtomic: string;
  amountAtomic: string;
}): Promise<StoredRevision> {
  const [quoteResult, refResult] = await Promise.all([
    fetchJupiterOrder({
      inputMint: SWAP_PAIR.inputMint,
      outputMint: SWAP_PAIR.outputMint,
      amountAtomic: args.amountAtomic,
    }),
    (async () => {
      const now = Date.now();
      // Reference only depends on nominal + threshold; threshold is not known yet,
      // so fetch prices now and compute the snapshot once the quote arrives.
      try {
        const result = await getReferencePrices();
        return { result, error: null as string | null, now };
      } catch (err) {
        return { result: null, error: err instanceof Error ? err.message : "Reference price unavailable.", now };
      }
    })(),
  ]);
  const capturedAt = Date.now();
  const threshold = BigInt(quoteResult.quote.otherAmountThresholdAtomic);
  const userMin = BigInt(args.userMinOutAtomic);
  const decision = decideQuote({
    thresholdAtomic: threshold,
    userMinAtomic: userMin,
    policyVersion: args.policyVersion,
    outputDecimals: ASSETS.USDC.decimals,
    formatAmount: formatUsdc,
  });
  let reference: ReferenceSnapshot | null = null;
  let referenceError: string | null = refResult.error;
  if (refResult.result) {
    const sol = refResult.result.value.prices.SOL;
    const usdc = refResult.result.value.prices.USDC;
    reference = buildReferenceSnapshot({
      inputAsset: ASSETS.SOL,
      outputAsset: ASSETS.USDC,
      inAtomic: BigInt(args.amountAtomic),
      solUsd: sol.usd,
      usdcUsd: usdc.usd,
      solUpdatedAt: sol.lastUpdatedAt,
      usdcUpdatedAt: usdc.lastUpdatedAt,
      fetchedAt: refResult.result.fetchedAt,
      now: capturedAt,
      thresholdAtomic: threshold,
    });
    if (refResult.result.error) referenceError = refResult.result.error.message;
  }
  return {
    revision: args.revision,
    capturedAt,
    createdAt: new Date(capturedAt).toISOString(),
    instruction: args.instruction,
    policyVersion: args.policyVersion,
    userMinOutAtomic: args.userMinOutAtomic,
    quote: quoteResult.quote,
    decision: {
      status: decision.status,
      gapAtomic: decision.gapAtomic.toString(),
      thresholdAtomic: decision.thresholdAtomic.toString(),
      userMinAtomic: decision.userMinAtomic.toString(),
      reason: decision.reason,
    },
    reference,
    referenceError,
  };
}

export async function createReview(raw: unknown): Promise<ReviewDto> {
  const input = createReviewInputSchema.parse(raw);
  const revision = await buildRevision({
    revision: 1,
    instruction: "initial",
    policyVersion: 1,
    userMinOutAtomic: input.minOutAtomic,
    amountAtomic: input.amountAtomic,
  });
  const id = `rev_${randomUUID().replace(/-/g, "").slice(0, 10)}`;
  const review: StoredReview = {
    id,
    createdAt: new Date().toISOString(),
    inputMint: SWAP_PAIR.inputMint,
    outputMint: SWAP_PAIR.outputMint,
    amountAtomic: input.amountAtomic,
    policy: { minOutAtomic: input.minOutAtomic, version: 1 },
    revisions: [revision],
  };
  store().reviews.set(id, review);
  return serializeReview(review);
}

export function getReview(id: string): ReviewDto {
  const review = store().reviews.get(id);
  if (!review) throw new ReviewNotFoundError(id);
  return serializeReview(review);
}

export async function refreshReviewQuote(
  id: string,
  options: { minOutAtomic?: string } = {},
): Promise<ReviewDto> {
  const review = store().reviews.get(id);
  if (!review) throw new ReviewNotFoundError(id);
  let nextPolicy = { ...review.policy };
  let instruction: InstructionKind = "refresh";
  if (options.minOutAtomic !== undefined) {
    const parsed = updatePolicyInputSchema.parse({ minOutAtomic: options.minOutAtomic });
    if (parsed.minOutAtomic !== review.policy.minOutAtomic) {
      nextPolicy = { minOutAtomic: parsed.minOutAtomic, version: review.policy.version + 1 };
      instruction = "minimum_changed";
    }
  }
  const dedupKey = `${id}:${nextPolicy.version}:${nextPolicy.minOutAtomic}`;
  const pending = store().inflight.get(dedupKey);
  if (pending) return pending;

  const task = (async () => {
    try {
      const revision = await buildRevision({
        revision: review.revisions.length + 1,
        instruction,
        policyVersion: nextPolicy.version,
        userMinOutAtomic: nextPolicy.minOutAtomic,
        amountAtomic: review.amountAtomic,
      });
      // Commit policy and revision only after the provider quote validated.
      review.policy = nextPolicy;
      review.revisions.push(revision);
      return serializeReview(review);
    } finally {
      store().inflight.delete(dedupKey);
    }
  })();
  store().inflight.set(dedupKey, task);
  return task;
}

export function resetReviewStoreForTests(): void {
  const s = store();
  s.reviews.clear();
  s.inflight.clear();
}
