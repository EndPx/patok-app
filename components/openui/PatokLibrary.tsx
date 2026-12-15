"use client";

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

const toneLabel: Record<string, string> = {
  meets_minimum: "Meets minimum",
  below_minimum: "Below minimum",
  expired: "Expired",
  neutral: "Info",
};

const ProofCard = defineComponent({
  name: "ProofCard",
  description: "Deterministic review card with a decision, quote details and a refresh action.",
  props: z.object({
    title: z.string().describe("Judul kartu."),
    subtitle: z.string().describe("ID dan mode review."),
    tone: z.enum(["meets_minimum", "below_minimum", "expired", "neutral"]).describe("Decision tone."),
    decision: z.string().describe("Kalimat keputusan atau alasan."),
    rows: z.array(ProofRow.ref).describe("Baris fakta review."),
    note: z.string().describe("Data sources and read-only scope."),
    actionLabel: z.string().optional().describe("Label tombol aksi."),
    action: action().optional().describe("Available action."),
  }),
  component: ({ props, renderNode }) => {
    const triggerAction = useTriggerAction();
    return (
      <div className="patok-proof" data-openui-component="ProofCard">
        <div className="proof-head">
          <div>
            <div className="proof-head-title">{props.title}</div>
            <div className="proof-head-sub">{props.subtitle}</div>
          </div>
          <span className={`proof-tone proof-tone-${props.tone}`}>{toneLabel[props.tone] ?? props.tone}</span>
        </div>
        <p className="proof-decision">{props.decision}</p>
        <div className="proof-rows">{renderNode(props.rows)}</div>
        <p className="proof-note">{props.note}</p>
        {props.actionLabel && props.action ? (
          <div className="proof-action-row">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => triggerAction(props.actionLabel ?? "Aksi", undefined, props.action)}
            >
              {props.actionLabel}
            </button>
          </div>
        ) : null}
      </div>
    );
  },
});

export const patokOpenUiLibrary = createLibrary({
  root: "ProofCard",
  components: [ProofRow, ProofCard],
  actions: [RefreshQuoteAction],
});
