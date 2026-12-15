"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { ReviewDto } from "@/lib/server/review-service";
import { useWalletSession } from "./wallet/wallet-provider";

export function PatokMark() {
  return <Image className="workspace-logo" src="/icon.png" alt="" width={36} height={36} />;
}

export function WorkspaceSignIn() {
  const { configured, ready, login } = useWalletSession();
  return <main className="workspace-sign-in">
    <section className="workspace-sign-in-art" aria-labelledby="workspace-welcome">
      <Link className="workspace-identity" href="/"><PatokMark /> Patok</Link>
      <div>
        <h1 id="workspace-welcome">Know your price.<br />Set your minimum.</h1>
        <p>Follow Solana markets and compare swap quotes with your own limit.</p>
      </div>
    </section>
    <section className="workspace-sign-in-panel" aria-labelledby="workspace-sign-in-title">
      <h2 id="workspace-sign-in-title">Sign in to Patok</h2>
      <p>Open your Solana wallet and workspace.</p>
      {configured ? <>
        <button className="btn btn-primary" type="button" disabled={!ready} onClick={() => login("google")}>Continue with Google</button>
        <button className="btn" type="button" disabled={!ready} onClick={() => login("email")}>Continue with email</button>
      </> : <p role="status">Wallet sign-in is unavailable on this deployment.</p>}
      <Link className="link" href="/apps?tab=market">Explore public markets</Link>
    </section>
  </main>;
}

export function AgentSetup() {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  const endpoint = "https://patok-app.vercel.app/mcp";
  const command = `codex mcp add patok --url '${endpoint}'`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      setCopyError(false);
    } catch {
      setCopied(false);
      setCopyError(true);
    }
  }

  return <section className="overview-card workspace-panel" aria-labelledby="agent-setup-title">
    <div className="workspace-panel-header"><h2 id="agent-setup-title">Connect an agent</h2></div>
    <div className="workspace-panel-body">
      <p>Add the Patok MCP endpoint to Codex or another Streamable HTTP client.</p>
      <pre className="agent-command"><code>{command}</code></pre>
      <button className="btn" type="button" onClick={() => void copy()}>
        {copied ? "Copied" : "Copy Codex setup"}
      </button>
      {copyError && <p role="alert">Clipboard unavailable. Select and copy the command.</p>}
      <p>Try asking “Review a quote for 0.1 SOL with a minimum of 5.45 USDC.”</p>
    </div>
  </section>;
}

export function WorkspaceOverview({ review, onReview, onAgents }: {
  review: ReviewDto | null;
  onReview: () => void;
  onAgents: () => void;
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
      <div><h1 className="view-title">Overview</h1><p className="view-sub">Your wallet, agent setup, and latest quote review.</p></div>
    </header>
    <div className="workspace-overview-grid">
      <section className="overview-card workspace-panel" aria-labelledby="overview-activity">
        <div className="workspace-panel-header">
          <h2 id="overview-activity">Activity</h2>
          <button className="link workspace-text-button" type="button" onClick={onReview}>Review quote ↗</button>
        </div>
        <div className="workspace-panel-body">
          {review ? <>
            <strong>SOL → USDC</strong>
            <p>Latest review · revision {review.latest.revision}</p>
            <p>{review.latest.decision.reason}</p>
          </> : <p>No quote reviews in this session.</p>}
        </div>
      </section>
      <section className="overview-card workspace-panel" aria-labelledby="overview-agents">
        <div className="workspace-panel-header">
          <h2 id="overview-agents">Agents</h2>
          <button className="link workspace-text-button" type="button" onClick={onAgents}>Setup ↗</button>
        </div>
        <div className="workspace-panel-body">
          <p>Use the Patok MCP endpoint from Codex or another compatible client.</p>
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
