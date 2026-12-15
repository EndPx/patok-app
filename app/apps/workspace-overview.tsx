"use client";

import { usePrivy } from "@privy-io/react-auth";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import { z } from "zod";
import { TravelConnectSignIn } from "@/components/ui/travel-connect-signin-1";
import { useWalletSession } from "./wallet/wallet-provider";
import signIn from "./sign-in.module.css";

export function PatokMark() {
  return <Image className="workspace-logo" src="/icon.png" alt="" width={36} height={36} />;
}

export function WorkspaceSignIn() {
  const { configured, ready, login } = useWalletSession();
  return <main className={signIn.shell}>
    <div className={signIn.card}>
      <div className={signIn.art}>
        <TravelConnectSignIn className={signIn.map} />
        <Link className={signIn.brand} href="/"><Image src="/icon.png" alt="" width={38} height={38} />Patok</Link>
        <p>Follow Solana markets and compare swap quotes.</p>
      </div>
      <section className={signIn.panel} aria-labelledby="workspace-sign-in-title">
        <h1 id="workspace-sign-in-title">Welcome back</h1>
        <p>Sign in to your Patok workspace.</p>
        <button className={signIn.google} type="button" disabled={!configured || !ready} onClick={() => login("google")}>
          <Image src="/tech/google.png" alt="" width={19} height={19} />
          Continue with Google
        </button>
        <div className={signIn.divider}>or</div>
        <button className={signIn.email} type="button" disabled={!configured || !ready} onClick={() => login("email")}>Continue with email</button>
        {!configured && <p role="status">Sign-in is unavailable right now.</p>}
        <Link className={signIn.marketLink} href="/apps?tab=market">Explore markets</Link>
      </section>
    </div>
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
      <p>Solana market data and indicative swap quotes without signing in.</p>
      <AgentCommand command={publicCommand} label="Copy public setup" />
      <p>Try asking “Review a quote for 0.1 SOL with a minimum of 5.45 USDC.”</p>
    </div>
  </section>;
}

function AuthenticatedAgents() {
  const { user, getAccessToken } = usePrivy();
  return <AgentConnections key={user?.id} getAccessToken={getAccessToken} />;
}

export function useAgentConnections(getAccessToken?: () => Promise<string | null>) {
  const [agents, setAgents] = useState<AgentList | null>(null);
  const [loadError, setLoadError] = useState("");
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
          if (!controller.signal.aborted) setLoadError("OAuth connections are unavailable.");
          return;
        }
        if (!response.ok) throw new Error();
        const saved = agentsResponse.parse(await response.json());
        if (!controller.signal.aborted) setAgents(saved);
      } catch {
        if (!controller.signal.aborted) setLoadError("Could not load OAuth connections.");
      }
    }

    void load();
    return () => controller.abort();
  }, [attempt, getAccessToken]);

  return { agents, setAgents, loadError, retry: attempt === 0 ? () => { setLoadError(""); setAttempt(1); } : undefined };
}

function AgentConnections({ getAccessToken }: { getAccessToken?: () => Promise<string | null> }) {
  const { agents, setAgents, loadError, retry } = useAgentConnections(getAccessToken);
  const [revokeError, setRevokeError] = useState("");
  const [revoking, setRevoking] = useState<string | null>(null);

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
    {retry && <button className="btn" type="button" onClick={retry}>Try again</button>}
  </>;
  if (!agents) return <p role="status">Loading OAuth connections…</p>;

  return <>
    <h3>OAuth access</h3>
    {agents.enabled ? <>
      <p>Add the MCP endpoint, then sign in to approve read-only access.</p>
      <AgentCommand command={oauthCommand} label="Copy OAuth setup" />
    </> : <p>OAuth setup is unavailable.</p>}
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
