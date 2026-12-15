"use client";

import { usePrivy } from "@privy-io/react-auth";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import { z } from "zod";
import { TravelConnectSignIn } from "@/components/ui/travel-connect-signin-1";
import type { ReviewDto } from "@/lib/server/review-service";
import { useWalletSession } from "./wallet/wallet-provider";

export function PatokMark() {
  return <Image className="workspace-logo" src="/icon.png" alt="" width={36} height={36} />;
}

export function WorkspaceSignIn() {
  const { configured, ready, login } = useWalletSession();
  return <main className="workspace-sign-in">
    <section className="workspace-sign-in-art patok-signin-art" aria-labelledby="workspace-welcome">
      <TravelConnectSignIn />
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

const agentsResponse = z.object({
  enabled: z.boolean(),
  connections: z.array(z.object({
    id: z.uuid(),
    name: z.string(),
    lastUsedAt: z.string(),
  })),
});

type AgentConnection = z.infer<typeof agentsResponse>["connections"][number];
type AgentList = z.infer<typeof agentsResponse>;

const publicCommand = "codex mcp add patok --url 'https://patok-app.vercel.app/mcp'";
const oauthCommand = [
  "codex mcp add patok-oauth --url 'https://patok-app.vercel.app/api/mcp'",
  "codex mcp login patok-oauth",
].join("\n");

function AgentCommand({ command, label }: { command: string; label: string }) {
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">("idle");

  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setCopyStatus("copied");
    } catch {
      setCopyStatus("failed");
    }
  }

  return <>
    <pre className="agent-command"><code>{command}</code></pre>
    <button className="btn" type="button" onClick={() => void copy()}>{label}</button>
    {copyStatus === "copied" && <p role="status">Copied.</p>}
    {copyStatus === "failed" && <p role="alert">Clipboard unavailable. Select and copy the commands.</p>}
  </>;
}

export function AgentSetup() {
  const { configured, ready, authenticated } = useWalletSession();
  return <section className="overview-card workspace-panel" aria-labelledby="agent-setup-title">
    <div className="workspace-panel-header"><h2 id="agent-setup-title">Connect an agent</h2></div>
    <div className="workspace-panel-body">
      {configured && ready && authenticated ? <AuthenticatedAgents /> : <AgentConnections />}
      <h3>Public access</h3>
      <p>Use the public MCP endpoint for Solana market data and indicative swap quotes.</p>
      <AgentCommand command={publicCommand} label="Copy public setup" />
      <p>Try asking “Review a quote for 0.1 SOL with a minimum of 5.45 USDC.”</p>
    </div>
  </section>;
}

function AuthenticatedAgents() {
  const { user, getAccessToken } = usePrivy();
  return <AgentConnections key={user?.id} getAccessToken={getAccessToken} />;
}

function AgentConnections({ getAccessToken }: { getAccessToken?: () => Promise<string | null> }) {
  const [agents, setAgents] = useState<AgentList | null>(null);
  const [loadError, setLoadError] = useState("");
  const [revokeError, setRevokeError] = useState("");
  const [revoking, setRevoking] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      try {
        const token = await getAccessToken?.();
        if (getAccessToken && !token) throw new Error();
        const response = await fetch("/api/agents", {
          cache: "no-store",
          signal: controller.signal,
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        });
        if (response.status === 503) {
          if (!controller.signal.aborted) setLoadError("Agent connection storage is temporarily unavailable.");
          return;
        }
        if (!response.ok) throw new Error();
        const saved = agentsResponse.parse(await response.json());
        if (!controller.signal.aborted) setAgents(saved);
      } catch {
        if (!controller.signal.aborted) setLoadError("Could not load OAuth setup. Try again.");
      }
    }

    void load();
    return () => controller.abort();
  }, [attempt, getAccessToken]);

  async function revoke(connection: AgentConnection) {
    if (!getAccessToken || revoking) return;
    setRevoking(connection.id);
    setRevokeError("");
    try {
      const token = await getAccessToken();
      if (!token) throw new Error();
      const response = await fetch(`/api/agents?id=${encodeURIComponent(connection.id)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (response.status === 503) {
        setRevokeError("Agent connection storage is temporarily unavailable.");
        return;
      }
      if (!response.ok) throw new Error();
      setAgents((current) => current && {
        ...current,
        connections: current.connections.filter(({ id }) => id !== connection.id),
      });
    } catch {
      setRevokeError(`Could not revoke access for ${connection.name}. Try again.`);
    } finally {
      setRevoking(null);
    }
  }

  if (loadError) return <>
    <p role="alert">{loadError}</p>
    <button className="btn" type="button" onClick={() => {
      setLoadError("");
      setAttempt((current) => current + 1);
    }}>Retry OAuth setup</button>
  </>;
  if (!agents) return <p role="status">Loading OAuth setup…</p>;

  return <>
    <h3>OAuth access</h3>
    {agents.enabled ? <>
      <p>Add the authenticated MCP endpoint, then sign in and approve read-only access in Patok.</p>
      <AgentCommand command={oauthCommand} label="Copy OAuth setup" />
    </> : <p>OAuth setup is unavailable on this deployment.</p>}
    {getAccessToken && (agents.connections.length > 0 ? <ul>
      {agents.connections.map((connection) => {
        const lastUsed = new Date(connection.lastUsedAt);
        return <li key={connection.id}>
          <strong>{connection.name}</strong>
          <p>Connected with OAuth{Number.isFinite(lastUsed.getTime()) && <>
            {" · Last used "}<time dateTime={connection.lastUsedAt}>{lastUsed.toLocaleString()}</time>
          </>}</p>
          <button className="btn" type="button" aria-label={`Revoke access for ${connection.name}`}
            disabled={revoking !== null} onClick={() => void revoke(connection)}>
            {revoking === connection.id ? "Revoking…" : "Revoke access"}
          </button>
        </li>;
      })}
    </ul> : agents.enabled && <p>No OAuth connections yet.</p>)}
    {revokeError && <p role="alert">{revokeError}</p>}
  </>;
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
