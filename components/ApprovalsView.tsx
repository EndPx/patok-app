"use client";

import { wibDateTime } from "@/lib/client/format";
import { workspaceHref } from "@/lib/domain/workspace-tabs";
import type { ReviewDto } from "@/lib/server/review-service";
import styles from "./ApprovalsView.module.css";

function decisionLabel(status: "meets_minimum" | "below_minimum" | "expired"): string {
  return status === "meets_minimum" ? "Meets minimum" : status === "below_minimum" ? "Below minimum" : "Expired";
}

export function ApprovalsView({
  review,
  reviewError,
  onOpenReview,
}: {
  review: ReviewDto | null;
  reviewError: string | null;
  onOpenReview: () => void;
}) {
  return (
    <div>
      <header className="view-head">
        <div>
          <h1 className="view-title">Approvals</h1>
          <p className="view-sub">
            Transaction approvals stay honest: Patok is read-only and never queues, signs, or submits swaps.
          </p>
        </div>
        <span className="attribution">Read-only workspace</span>
      </header>

      <section className={`overview-card workspace-panel ${styles.panel}`} aria-labelledby="approvals-state-title">
        <div className="workspace-panel-header">
          <h2 id="approvals-state-title">Transaction approvals</h2>
          <span className={styles.noneChip}>No pending approvals</span>
        </div>
        <div className={`workspace-panel-body ${styles.body}`}>
          <p className={styles.lead}>
            There are no transactions awaiting your signature. This workspace does not build transaction payloads,
            request wallet signatures, or broadcast anything to Solana.
          </p>
          <dl className={styles.facts}>
            <div>
              <dt>Mode</dt>
              <dd>Read-only review</dd>
            </div>
            <div>
              <dt>Signing</dt>
              <dd>Disabled — no wallet signature is requested here</dd>
            </div>
            <div>
              <dt>Network</dt>
              <dd>Solana mainnet-beta data reads only</dd>
            </div>
            <div>
              <dt>Settlement receipts</dt>
              <dd>
                None submitted ·{" "}
                <a className="link" href={workspaceHref("receipts")}>Open receipts</a>
              </dd>
            </div>
          </dl>
        </div>
      </section>

      <section className={`overview-card workspace-panel ${styles.panel}`} aria-labelledby="approvals-review-title">
        <div className="workspace-panel-header">
          <h2 id="approvals-review-title">Quote review</h2>
          <button className="btn btn-sm" type="button" onClick={onOpenReview}>
            {review ? "Open review quote" : "Review a quote"}
          </button>
        </div>
        <div className={`workspace-panel-body ${styles.body}`}>
          {reviewError ? (
            <div className="banner banner-error" role="alert">
              <span>{reviewError}</span>
            </div>
          ) : null}
          {review ? (
            <>
              <p className={styles.lead}>
                Latest indicative review connects to the existing quote-review workflow. Comparing a quote never
                executes a swap.
              </p>
              <dl className={styles.facts}>
                <div>
                  <dt>Pair</dt>
                  <dd>SOL → USDC</dd>
                </div>
                <div>
                  <dt>Decision</dt>
                  <dd>
                    {decisionLabel(review.latest.decision.status)} · revision {review.latest.revision}
                  </dd>
                </div>
                <div>
                  <dt>Reason</dt>
                  <dd>{review.latest.decision.reason}</dd>
                </div>
                <div>
                  <dt>Captured</dt>
                  <dd>{wibDateTime(review.latest.capturedAt)}</dd>
                </div>
                <div>
                  <dt>Minimum output</dt>
                  <dd className="mono">{review.policy.minOutAtomic} atomic USDC</dd>
                </div>
                <div>
                  <dt>Indicative output price</dt>
                  <dd>Reference-only quote, not an executable order</dd>
                </div>
              </dl>
            </>
          ) : (
            <>
              <p className={styles.lead}>
                No quote review is attached in this session. Request an indicative SOL → USDC quote, compare it with
                your minimum, and keep the decision in the review view. Nothing is sent onchain.
              </p>
              <p className={styles.note}>
                Want the existing review screen?{" "}
                <a className="link" href={workspaceHref("review")} onClick={(event) => { event.preventDefault(); onOpenReview(); }}>
                  Open quote review
                </a>
                .
              </p>
            </>
          )}
        </div>
      </section>

      <section className={`overview-card workspace-panel ${styles.panel}`} aria-labelledby="approvals-market-title">
        <div className="workspace-panel-header">
          <h2 id="approvals-market-title">Existing workspace tools</h2>
        </div>
        <div className={`workspace-panel-body ${styles.body}`}>
          <p className={styles.lead}>
            Existing read-only quote review, market overview, and receipts remain available:
          </p>
          <ul className={styles.links}>
            <li><a className="link" href={workspaceHref("market")}>Market overview</a> — Solana market snapshot and indicative quote form</li>
            <li><a className="link" href={workspaceHref("review")}>Review quote</a> — compare indicative output with your minimum</li>
            <li><a className="link" href={workspaceHref("receipts")}>Receipts</a> — settlement receipts (read-only, none submitted)</li>
          </ul>
        </div>
      </section>
    </div>
  );
}
