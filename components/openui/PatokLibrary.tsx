"use client";

import { createContext, useContext, useEffect, useState } from "react";
import {
  action,
  createLibrary,
  defineAction,
  defineComponent,
  useTriggerAction,
} from "@openuidev/react-lang";
import { z } from "zod/v4";

const ProofRow = defineComponent({
  name: "ProofRow",
  description: "Satu baris label dan nilai pada kartu bukti review.",
  props: z.object({
    label: z.string().describe("Label baris."),
    value: z.string().describe("Displayed value."),
    emphasis: z.boolean().describe("Tandai nilai keputusan utama."),
  }),
  component: ({ props }) => (
    <div className={`proof-row${props.emphasis ? " proof-row-emphasis" : ""}`}>
      <span className="proof-row-label">{props.label}</span>
      <span className="proof-row-value">{props.value}</span>
    </div>
  ),
});

export const RefreshQuoteAction = defineAction({
  name: "RefreshQuote",
  description: "Refresh the quote for the same review ID.",
  params: z.object({
    reviewId: z.string().describe("Review ID to refresh."),
  }),
});

export const NewReviewAction = defineAction({
  name: "NewReview",
  description: "Create a new review for the same pair using retained amount and minimum.",
  params: z.object({
    amountSol: z.string().describe("Retained SOL amount."),
    minOutUsdc: z.string().describe("Retained minimum USDC output."),
  }),
});

export const ReviewUiContext = createContext({ allowNewReview: false });

const toneLabel: Record<string, string> = {
  meets_minimum: "Meets minimum",
  below_minimum: "Below minimum",
  expired: "Expired",
  neutral: "Info",
};

const ProofCard = defineComponent({
  name: "ProofCard",
  description: "Deterministic review card with a decision, delta, expiry, revision comparison and refresh/new-review actions.",
  props: z.object({
    title: z.string().describe("Judul kartu."),
    subtitle: z.string().describe("ID dan mode review."),
    tone: z.enum(["meets_minimum", "below_minimum", "expired", "neutral"]).describe("Decision tone."),
    decision: z.string().describe("Kalimat keputusan atau alasan."),
    rows: z.array(ProofRow.ref).describe("Baris fakta review."),
    note: z.string().describe("Data sources and read-only scope."),
    actionLabel: z.string().optional().describe("Label tombol aksi."),
    action: action().optional().describe("Available action."),
    expiresAt: z.string().optional().describe("ISO expiry time for the quote freshness window."),
    newReviewLabel: z.string().optional().describe("Label tombol review baru."),
    newReview: action().optional().describe("Action to create a new review with retained values."),
  }),
  component: ({ props, renderNode }) => {
    const triggerAction = useTriggerAction();
    const ui = useContext(ReviewUiContext);
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
      setNow(Date.now());
      if (!props.expiresAt) return;
      const timer = window.setInterval(() => setNow(Date.now()), 1000);
      return () => window.clearInterval(timer);
    }, [props.expiresAt]);
    const expiryMs = props.expiresAt ? Date.parse(props.expiresAt) : NaN;
    const expiredNow = Number.isFinite(expiryMs) && now >= expiryMs;
    const effectiveTone = expiredNow ? "expired" : props.tone;
    const decision = expiredNow && props.tone !== "expired"
      ? "Quote expired. Refresh to check your minimum or create a new review. Decision at capture: " + props.decision
      : props.decision;
    const showNewReview = Boolean(
      expiredNow && props.newReview && props.newReviewLabel && ui.allowNewReview,
    );
    const showRefresh = Boolean(props.actionLabel && props.action);

    return (
      <div
        className={`patok-proof${expiredNow ? " patok-proof-expired" : ""}`}
        data-openui-component="ProofCard"
        data-tone={effectiveTone}
      >
        <div className="proof-head">
          <div>
            <div className="proof-head-title">{props.title}</div>
            <div className="proof-head-sub">{props.subtitle}</div>
          </div>
          <span className={`proof-tone proof-tone-${effectiveTone}`}>{toneLabel[effectiveTone] ?? effectiveTone}</span>
        </div>
        <p className="proof-decision">{decision}</p>
        <div className="proof-rows">{renderNode(props.rows)}</div>
        <p className="proof-note">{props.note}</p>
        {(showRefresh || showNewReview) ? (
          <div className="proof-action-row">
            {showRefresh && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => triggerAction(props.actionLabel ?? "Aksi", undefined, props.action)}
              >
                {props.actionLabel}
              </button>
            )}
            {showNewReview && (
              <button
                type="button"
                className="btn btn-sm proof-new-review"
                onClick={() => triggerAction(props.newReviewLabel ?? "Create new review", undefined, props.newReview)}
              >
                {props.newReviewLabel}
              </button>
            )}
          </div>
        ) : null}
      </div>
    );
  },
});

export const patokOpenUiLibrary = createLibrary({
  root: "ProofCard",
  components: [ProofRow, ProofCard],
  actions: [RefreshQuoteAction, NewReviewAction],
});
