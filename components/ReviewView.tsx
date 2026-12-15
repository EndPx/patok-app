"use client";

import { useEffect, useState, type FormEvent } from "react";
import { ASSETS } from "@/lib/domain/assets";
import { formatAtomicId } from "@/lib/domain/atomic";
import type { RevisionDto, ReviewDto } from "@/lib/server/review-service";
import {
  fmtChangePct,
  formatInputDecimal,
  parseUiDecimal,
  shortReviewId,
  wibDateTime,
  wibShortDateTime,
} from "@/lib/client/format";
import { OpenUiProof } from "./OpenUiProof";

type Props = {
  review: ReviewDto;
  now: number;
  refreshing: boolean;
  updatingPolicy: boolean;
  error: string | null;
  onRefresh: () => void;
  onUpdateMin: (minOutAtomic: string) => Promise<string | null>;
  layoutProgram: string | null;
  layoutLoading: boolean;
  layoutError: string | null;
  onOpenUiRefresh: (reviewId: string) => void;
};

function usdc(atomic: string | bigint, maxFractionDigits = 4): string {
  return formatAtomicId(typeof atomic === "string" ? BigInt(atomic) : atomic, ASSETS.USDC.decimals, {
    maxFractionDigits,
  });
}

function signedUsdc(atomic: string | bigint, maxFractionDigits = 4): string {
  const n = typeof atomic === "string" ? BigInt(atomic) : atomic;
  if (n === 0n) return "0 USDC";
  const body = usdc(n < 0n ? -n : n, maxFractionDigits);
  return `${n > 0n ? "+" : "−"}${body} USDC`;
}

function statusLabel(status: "meets_minimum" | "below_minimum" | "expired"): string {
  return status === "meets_minimum" ? "Meets minimum" : status === "below_minimum" ? "Below minimum" : "Expired";
}

type ScaleMarker = { key: string; label: string; value: number; cls: string };

function ReviewScale({ markers }: { markers: ScaleMarker[] }) {
  const values = markers.map((m) => m.value);
  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  const pad = Math.max((rawMax - rawMin) * 0.22, 0.03);
  const lo = rawMin - pad;
  const hi = rawMax + pad;
  const posOf = (v: number) => Math.min(96, Math.max(4, ((v - lo) / (hi - lo)) * 100));

  const placed = [...markers]
    .map((m) => ({ ...m, pos: posOf(m.value) }))
    .sort((a, b) => a.pos - b.pos);
  const laneLast: Record<number, number> = { 0: -100, 1: -100 };
  const withLanes = placed.map((m) => {
    let lane = 0;
    if (m.pos - laneLast[0] < 26) lane = 1;
    if (m.pos - laneLast[1] < 26 && lane === 1 && m.pos - laneLast[0] >= 26) lane = 0;
    laneLast[lane] = m.pos;
    return { ...m, lane };
  });

  return (
    <div
      className="scale"
      role="img"
      aria-label={`USDC minimum scale: ${markers.map((m) => `${m.label} ${m.value.toFixed(2)} USDC`).join(", ")}`}
    >
      <div className="scale-track" />
      {withLanes.map((m) => (
        <div
          key={m.key}
          className={`scale-mark ${m.cls}`}
          style={{ left: `${m.pos}%` }}
          aria-hidden="true"
        >
          <span className={m.lane === 1 ? "scale-below" : undefined}>{m.label}</span>
        </div>
      ))}
      <div className="scale-axis" aria-hidden="true">
        <span>{lo.toFixed(2)}</span>
        <span>{hi.toFixed(2)} USDC</span>
      </div>
    </div>
  );
}

function RevisionCard({
  revision,
  latest,
  now,
  freshnessWindowSeconds,
}: {
  revision: RevisionDto;
  latest: boolean;
  now: number;
  freshnessWindowSeconds: number;
}) {
  const capturedAt = Date.parse(revision.capturedAt);
  const isFresh = now - capturedAt <= freshnessWindowSeconds * 1000;
  const age = Math.max(0, Math.floor((now - capturedAt) / 1000));
  const blocked = revision.decision.status === "below_minimum";
  const fee =
    revision.quote.feeBps !== null
      ? `${(revision.quote.feeBps / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}% (${revision.quote.feeBps} bps)${revision.quote.feeMintSymbol ? ` · ${revision.quote.feeMintSymbol}` : ""}`
      : "—";
  return (
    <article className={`revision-card${latest ? " latest" : ""}`} aria-label={`Revision ${revision.revision}`}>
      <div className="rev-head">
        <span className="rev-label">
          {latest ? "Latest" : "Previous"} · Rev {String(revision.revision).padStart(2, "0")}
        </span>
        <span className={`rev-badge${blocked ? " honey" : " ok"}`}>
          {blocked ? "Below minimum" : "Meets minimum"}
          {!isFresh ? " · expired" : ""}
        </span>
      </div>
      <div className="rev-main">
        <span>Minimum quote · otherAmountThreshold</span>
        <div className="rev-min">
          {usdc(revision.quote.otherAmountThresholdAtomic)}
          <small>USDC</small>
        </div>
      </div>
      <div className="rev-facts">
        <div className="rev-fact">
          <span>Estimated output · outAmount</span>
          <span className="mono">{usdc(revision.quote.outAmountAtomic)} USDC</span>
        </div>
        <div className="rev-fact">
          <span>User minimum at quote time</span>
          <span className="mono">{usdc(revision.userMinOutAtomic)} USDC</span>
        </div>
        <div className="rev-fact">
          <span>Swap fee</span>
          <span className="mono">{fee}</span>
        </div>
        <div className="rev-fact">
          <span>Router</span>
          <span className="mono">{revision.quote.router ?? "—"}{revision.quote.swapType ? ` · ${revision.quote.swapType}` : ""}</span>
        </div>
        <div className="rev-fact">
          <span>Captured</span>
          <span className="mono">
            {wibShortDateTime(revision.capturedAt)} · age {age} sec
          </span>
        </div>
      </div>
      {revision.instruction === "minimum_changed" ? (
        <span className="rev-instruction">User explicitly changed the minimum.</span>
      ) : null}
      {revision.reference && !revision.reference.fresh ? (
        <p className="rev-reason">CoinGecko reference at quote time: {revision.reference.staleReason}</p>
      ) : null}
      <p className="rev-reason">{revision.decision.reason}</p>
    </article>
  );
}

export function ReviewView({
  review,
  now,
  refreshing,
  updatingPolicy,
  error,
  onRefresh,
  onUpdateMin,
  layoutProgram,
  layoutLoading,
  layoutError,
  onOpenUiRefresh,
}: Props) {
  const [minInput, setMinInput] = useState(review.policy.minOutUsdc);
  const [policyError, setPolicyError] = useState<string | null>(null);

  useEffect(() => {
    setMinInput(review.policy.minOutUsdc);
  }, [review.policy.minOutUsdc]);

  const latest = review.latest;
  const previous = review.previous;
  const capturedAt = Date.parse(latest.capturedAt);
  const ageSeconds = Math.max(0, Math.floor((now - capturedAt) / 1000));
  const fresh = now - capturedAt <= review.freshnessWindowSeconds * 1000;
  const status: "meets_minimum" | "below_minimum" | "expired" = !fresh ? "expired" : latest.decision.status;
  const blocked = status === "below_minimum";
  const expired = status === "expired";
  const panelClass = blocked ? "blocked" : expired ? "expired" : "ready";

  const threshold = BigInt(latest.quote.otherAmountThresholdAtomic);
  const policyMin = BigInt(review.policy.minOutAtomic);
  const latestGap = BigInt(latest.decision.gapAtomic);
  const gapLabel = latestGap < 0n ? "below minimum" : latestGap > 0n ? "above minimum" : "exactly at minimum";

  const markers: ScaleMarker[] = [
    { key: "user", label: `Your minimum ${usdc(policyMin, 2)}`, value: Number(policyMin) / 1e6, cls: "user" },
  ];
  if (previous) {
    markers.push({
      key: "prev",
      label: `Lalu ${usdc(previous.quote.otherAmountThresholdAtomic, 2)}`,
      value: Number(previous.quote.otherAmountThresholdAtomic) / 1e6,
      cls: "prev",
    });
  }
  markers.push({
    key: "latest",
    label: `Kini ${usdc(threshold, 2)}`,
    value: Number(threshold) / 1e6,
    cls: "latest",
  });

  async function handlePolicySubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPolicyError(null);
    try {
      const atomic = parseUiDecimal(minInput, ASSETS.USDC.decimals);
      if (atomic === policyMin) {
        setPolicyError("This is the current minimum. Use Refresh quote to get a new quote.");
        return;
      }
      const err = await onUpdateMin(atomic.toString());
      if (err) setPolicyError(err);
    } catch (err) {
      setPolicyError(err instanceof Error ? err.message : "Invalid minimum.");
    }
  }

  const reference = latest.reference;
  const referenceGapText = reference
    ? `${reference.gapBps > 0 ? "+" : ""}${reference.gapBps} bps vs reference`
    : null;

  return (
    <div className="review-wrap">
      <div className="view-head">
        <div>
          <h2 className="view-title" tabIndex={-1}>
            Review Quote
          </h2>
          <p className="view-sub">
            Compare the quoted minimum with yours using atomic integers.
          </p>
        </div>
        <span className="chip chip-honey chip-dot">Indicative · read-only</span>
      </div>

      {error ? (
        <div className="banner banner-error" role="alert" style={{ marginBottom: 14 }}>
          <span>{error}</span>
        </div>
      ) : null}

      <div className="instruction-card" aria-label="Review instructions">
        <div className="instruction-cell">
          <span>Pair &amp; requested amount</span>
          <strong>SOL → USDC</strong>
          <small className="mono">
            {formatInputDecimal(review.amountSol)} SOL · {review.amountAtomic} lamports
          </small>
        </div>
        <div className="instruction-cell">
          <span>Your minimum</span>
          <strong className="mono">{review.policy.minOutUsdc} USDC</strong>
          <small className="mono">
            Minimum v{review.policy.version} · {review.policy.minOutAtomic} atomic
          </small>
        </div>
        <div className="instruction-cell">
          <span>Review</span>
          <strong className="mono" title={review.id}>
            {shortReviewId(review.id)}
          </strong>
          <small>{review.revisionCount} revisions · freshness window {review.freshnessWindowSeconds} sec</small>
        </div>
      </div>

      <div className={`revision-grid${previous ? "" : " single"}`}>
        {previous ? (
          <RevisionCard
            revision={previous}
            latest={false}
            now={now}
            freshnessWindowSeconds={review.freshnessWindowSeconds}
          />
        ) : null}
        <RevisionCard
          revision={latest}
          latest
          now={now}
          freshnessWindowSeconds={review.freshnessWindowSeconds}
        />
      </div>

      <ReviewScale markers={markers} />

      <div className={`comparison-strip${review.comparison ? "" : " single"}`}>
        {review.comparison ? (
          <div className="compare-item">
            <span>Minimum delta · latest − previous</span>
            <strong>{signedUsdc(review.comparison.minDeltaAtomic)}</strong>
            <small>
              {usdc(latest.quote.otherAmountThresholdAtomic)} − {usdc(previous?.quote.otherAmountThresholdAtomic ?? "0")} USDC
              {review.comparison.samePolicy
                ? " · same user minimum"
                : " · user changed the minimum"}
            </small>
          </div>
        ) : null}
        <div className="compare-item">
          <span>Latest quoted minimum versus yours</span>
          <strong>{signedUsdc(latestGap)}</strong>
          <small>
            {usdc(threshold)} − {usdc(policyMin)} USDC · {gapLabel}
            {review.comparison ? "" : " · refresh to compare revisions"}
          </small>
        </div>
      </div>

      <section
        className={`decision-panel ${panelClass}`}
        aria-label="Review decision"
        aria-live="polite"
      >
        <div className="decision-top">
          <span className="decision-label">
            Decision · revision {String(latest.revision).padStart(2, "0")} · {fresh ? "fresh" : "expired"}
          </span>
          <span className="decision-status">{statusLabel(status)}</span>
        </div>
        <p className="decision-reason">
          {expired
            ? `Quote is ${ageSeconds} seconds old and its ${review.freshnessWindowSeconds}-second freshness window has expired. Refresh to review.`
            : latest.decision.reason}
        </p>
        {expired ? <p className="decision-extra">Decision at quote time: {latest.decision.reason}</p> : null}
        {reference ? (
          <p className="decision-extra">
            CoinGecko reference: {formatInputDecimal(review.amountSol)} SOL ≈{" "}
            {usdc(reference.referenceOutputAtomic, 2)} USDC · {referenceGapText}.{" "}
            {reference.fresh ? (
              <>Fresh reference price (updated {wibShortDateTime(reference.fetchedAt)}).</>
            ) : (
              <span style={{ color: "var(--accent)" }}>Stale reference: {reference.staleReason}</span>
            )}
          </p>
        ) : (
          <p className="decision-extra" style={{ color: "var(--accent)" }}>
            CoinGecko reference price unavailable{latest.referenceError ? `: ${latest.referenceError}` : ""}.
            The decision uses your minimum and the Jupiter quote.
          </p>
        )}
        {refreshing ? (
          <p className="decision-extra" role="status">
            Refreshing quote. The previous revision remains visible while Jupiter responds.
          </p>
        ) : null}
        <div className="decision-actions">
          <span className="decision-actions-note">
            {expired
              ? "The expired quote remains available for comparison."
              : blocked
                ? "Refreshing keeps your SOL amount and minimum unchanged."
                : "The quote meets your minimum."}
          </span>
          <button type="button" className="btn btn-primary" onClick={onRefresh} disabled={refreshing}>
            {refreshing ? "Refreshing…" : "Refresh quote"}
          </button>
        </div>
      </section>

      <section className="subcard" aria-labelledby="policy-title">
        <h3 id="policy-title">Change your minimum</h3>
        <p>
          Changing the minimum creates a new quote revision and recalculates the decision.
        </p>
        <form className="policy-form" onSubmit={handlePolicySubmit} noValidate>
          <div className="field">
            <label className="field-label" htmlFor="policy-min">
              New USDC minimum
            </label>
            <div className="input-wrap">
              <input
                id="policy-min"
                name="minOutUsdc"
                inputMode="decimal"
                autoComplete="off"
                spellCheck={false}
                value={minInput}
                onChange={(e) => {
                  setMinInput(e.target.value);
                  setPolicyError(null);
                }}
              />
              <span className="input-suffix">USDC</span>
            </div>
          </div>
          <button type="submit" className="btn" disabled={updatingPolicy || refreshing}>
            {updatingPolicy ? "Fetching a new quote…" : "Update minimum and refresh"}
          </button>
        </form>
        {policyError ? (
          <div className="banner banner-error" role="alert" style={{ marginTop: 10 }}>
            <span>{policyError}</span>
          </div>
        ) : null}
      </section>

      <details className="disclosure">
        <summary>Quote details, fees, and reference prices</summary>
        <div className="disclosure-body">
          <div className="detail-grid">
            <div className="detail-row">
              <span>Quote source</span>
              <strong>{latest.quote.source}</strong>
            </div>
            <div className="detail-row">
              <span>requestId Jupiter</span>
              <strong>{latest.quote.requestId}</strong>
            </div>
            <div className="detail-row">
              <span>quoteId</span>
              <strong>{latest.quote.quoteId ?? "—"}</strong>
            </div>
            <div className="detail-row">
              <span>Router / type</span>
              <strong>
                {latest.quote.router ?? "—"} / {latest.quote.swapType ?? "—"}
              </strong>
            </div>
            <div className="detail-row">
              <span>Input mint (fixed mapping)</span>
              <strong>{latest.quote.inputMint}</strong>
            </div>
            <div className="detail-row">
              <span>Output mint (fixed mapping)</span>
              <strong>{latest.quote.outputMint}</strong>
            </div>
            <div className="detail-row">
              <span>inAmount / outAmount (atomic)</span>
              <strong>
                {latest.quote.inAmountAtomic} → {latest.quote.outAmountAtomic}
              </strong>
            </div>
            <div className="detail-row">
              <span>otherAmountThreshold (atomic)</span>
              <strong>{latest.quote.otherAmountThresholdAtomic}</strong>
            </div>
            <div className="detail-row">
              <span>Swap mode / slippage</span>
              <strong>
                {latest.quote.swapMode} · diminta {latest.quote.requestedSlippageBps} bps · provider{" "}
                {latest.quote.providerSlippageBps} bps
              </strong>
            </div>
            <div className="detail-row">
              <span>Swap fee</span>
              <strong>
                {latest.quote.feeBps !== null ? `${latest.quote.feeBps} bps` : "—"}
                {latest.quote.feeMintSymbol ? ` · ${latest.quote.feeMintSymbol}` : ""}
                {latest.quote.feeMint ? ` (${latest.quote.feeMint})` : ""}
              </strong>
            </div>
            <div className="detail-row">
              <span>Price impact</span>
              <strong>
                {latest.quote.priceImpactPct !== null
                  ? `${(Number(latest.quote.priceImpactPct) * 100).toFixed(4)}%`
                  : "—"}
              </strong>
            </div>
            <div className="detail-row">
              <span>Jupiter USD value (in / out)</span>
              <strong>
                {latest.quote.inUsdValue !== null ? `$${latest.quote.inUsdValue.toFixed(4)}` : "—"} /{" "}
                {latest.quote.outUsdValue !== null ? `$${latest.quote.outUsdValue.toFixed(4)}` : "—"}
              </strong>
            </div>
            <div className="detail-row">
              <span>Captured / expired</span>
              <strong>
                {wibDateTime(latest.capturedAt)} → {wibDateTime(latest.expiresAt)}
              </strong>
            </div>
            <div className="detail-row">
              <span>Transaction in provider response</span>
              <strong>{latest.quote.transactionPresent ? "Present, withheld" : "None (quote only)"}</strong>
            </div>
            {reference ? (
              <>
                <div className="detail-row">
                  <span>CoinGecko reference price</span>
                  <strong>
                    SOL ${reference.solUsd} · USDC ${reference.usdcUsd}
                  </strong>
                </div>
                <div className="detail-row">
                  <span>SOL / USDC price timestamps</span>
                  <strong>
                    {wibDateTime(reference.solUpdatedAt)} / {wibDateTime(reference.usdcUpdatedAt)}
                  </strong>
                </div>
                <div className="detail-row">
                  <span>CoinGecko reference output</span>
                  <strong>
                    {usdc(reference.referenceOutputAtomic, 4)} USDC · gap {reference.gapBps} bps
                  </strong>
                </div>
                <div className="detail-row">
                  <span>Reference price status</span>
                  <strong className={reference.fresh ? "ok" : "warn"}>
                    {reference.fresh ? `fresh · age ${Math.round(reference.ageMs / 1000)} sec` : reference.staleReason}
                  </strong>
                </div>
              </>
            ) : null}
          </div>
          {latest.referenceError ? (
            <p className="rev-reason" style={{ marginTop: 8 }}>
              Reference note: {latest.referenceError}
            </p>
          ) : null}
          <p className="attribution" style={{ marginTop: 10 }}>
            Market reference:{" "}
            <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer noopener">
              Data by CoinGecko API
            </a>{" "}
            · Quote: Jupiter Swap v2 /order · Indicative review only.
          </p>
        </div>
      </details>

      <OpenUiProof
        program={layoutProgram}
        loading={layoutLoading}
        error={layoutError}
        onRefresh={onOpenUiRefresh}
      />
    </div>
  );
}
