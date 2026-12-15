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
            Patok does not queue, sign, or submit swaps from quote reviews.
          </p>
        </div>
      </header>

      <section className={`overview-card workspace-panel ${styles.panel}`} aria-labelledby="approvals-state-title">
        <div className="workspace-panel-header">
          <h2 id="approvals-state-title">Transaction approvals</h2>
          <span className={styles.noneChip}>No pending approvals</span>
        </div>
        <div className={`workspace-panel-body ${styles.body}`}>
          <dl className={styles.facts}>
            <div>
              <dt>Mode</dt>
              <dd>Read-only review</dd>
            </div>
            <div>
              <dt>Signing</dt>
              <dd>Disabled</dd>
            </div>
            <div>
              <dt>Network</dt>
              <dd>Solana mainnet</dd>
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
                  <dd>Indicative quote</dd>
                </div>
              </dl>
            </>
          ) : (
            <>
              <p className={styles.lead}>
                No quote review in this session. Compare a SOL → USDC quote with your minimum.
              </p>
            </>
          )}
        </div>
      </section>

      <section className={`overview-card workspace-panel ${styles.panel}`} aria-labelledby="approvals-market-title">
        <div className="workspace-panel-header">
          <h2 id="approvals-market-title">Workspace tools</h2>
        </div>
        <div className={`workspace-panel-body ${styles.body}`}>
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
