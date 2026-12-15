"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { ReviewDto } from "@/lib/server/review-service";
import { ActivityCard } from "./ActivityView";
import { useWalletSession } from "@/app/apps/wallet/wallet-provider";

export function WorkspaceHome({
  review,
  onReview,
  onAgents,
  onActivity,
}: {
  review: ReviewDto | null;
  onReview: () => void;
  onAgents: () => void;
  onActivity: () => void;
}) {
  const { address } = useWalletSession();
  const [balance, setBalance] = useState<{ address: string; sol: string } | null>(null);
  const [failedAddress, setFailedAddress] = useState<string | null>(null);

  useEffect(() => {
    if (!address) return;
    const controller = new AbortController();
    fetch(`/api/solana/balance?address=${encodeURIComponent(address)}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const saved = await response.json() as { address: string; sol: string };
        if (saved.address !== address) throw new Error();
        if (!controller.signal.aborted) setBalance(saved);
      })
      .catch(() => { if (!controller.signal.aborted) setFailedAddress(address); });
    return () => controller.abort();
  }, [address]);

  return <>
    <header className="view-head">
      <div>
        <h1 className="view-title">Overview</h1>
        <p className="view-sub">Your Solana wallet activity, agent setup, and quote review status.</p>
      </div>
      {review ? (
        <button className="btn btn-sm" type="button" onClick={onReview}>Open review quote</button>
      ) : null}
    </header>
    <div className="workspace-overview-grid">
      <ActivityCard address={address} limit={4} onViewAll={onActivity} />
      <section className="overview-card workspace-panel" aria-labelledby="overview-agents">
        <div className="workspace-panel-header">
          <h2 id="overview-agents">Agents</h2>
          <button className="link workspace-text-button" type="button" onClick={onAgents}>Setup ↗</button>
        </div>
        <div className="workspace-panel-body">
          <p>Use the Patok MCP endpoint from Codex or another compatible client.</p>
          <p>
            {review
              ? `Latest review: revision ${review.latest.revision} · ${review.latest.decision.status.replace("_", " ")}.`
              : "No quote review in this session yet."}
          </p>
        </div>
      </section>
      <section className="overview-card workspace-panel workspace-wallet-summary" aria-labelledby="overview-wallet">
        <div className="workspace-panel-header">
          <h2 id="overview-wallet">Wallet</h2>
          <Link className="link" href="/apps/wallet">View wallet ↗</Link>
        </div>
        <div className="workspace-panel-body">
          {address ? <>
            <strong className="workspace-balance">
              {balance?.address === address ? `${balance.sol} SOL` : failedAddress === address ? "Balance unavailable" : "Loading balance…"}
            </strong>
            <p>Solana mainnet · finalized RPC</p>
            <code className="workspace-wallet-address">{address}</code>
          </> : <p role="status">Preparing your embedded Solana wallet.</p>}
        </div>
      </section>
    </div>
  </>;
}
