"use client";

import { getIdentityToken, usePrivy } from "@privy-io/react-auth";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useWalletSession } from "../wallet/wallet-provider";

export function AgentConsent({ externalAuthId }: { externalAuthId: string }) {
  const { configured, ready, authenticated, login } = useWalletSession();
  const [rejected, setRejected] = useState(false);

  return <main className="wallet-page">
    <Link className="link" href="/apps?tab=agents">Back to Agents</Link>
    <section className="overview-card wallet-card" aria-labelledby="agent-consent-title">
      <h1 className="view-title" id="agent-consent-title">Authorize an agent</h1>
      {!externalAuthId ? <p role="alert">This authorization link is incomplete. Start again from your agent.</p>
        : rejected ? <p role="status">Access denied. You can close this tab and return to your agent.</p>
        : !configured ? <p role="alert">Wallet sign-in is unavailable on this deployment.</p>
        : !ready ? <p role="status">Loading your session&#8230;</p>
        : authenticated ? <ConsentActions externalAuthId={externalAuthId} onReject={() => setRejected(true)} />
        : <>
          <p>Sign in to Patok to review this agent's request for read-only access.</p>
          <button className="btn btn-primary" type="button" onClick={() => login("google")}>Continue with Google</button>
        </>}
    </section>
  </main>;
}

function ConsentActions({ externalAuthId, onReject }: { externalAuthId: string; onReject: () => void }) {
  const { getAccessToken } = usePrivy();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);

  useEffect(() => () => pending.current?.abort(), []);

  async function allow() {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setSubmitting(true);
    setError("");

    try {
      const [accessToken, identityToken] = await Promise.all([getAccessToken(), getIdentityToken()]);
      if (!accessToken || !identityToken) {
        if (!controller.signal.aborted) {
          setError("Patok could not verify your session. Try again or sign in again from the workspace.");
        }
        return;
      }
      const response = await fetch("/api/agents/authorize", {
        method: "POST",
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
          "privy-id-token": identityToken,
        },
        body: JSON.stringify({ externalAuthId }),
      });
      if (!response.ok) throw new Error();
      const { redirectUri } = await response.json();
      if (typeof redirectUri !== "string" || new URL(redirectUri).protocol !== "https:") throw new Error();
      if (!controller.signal.aborted) window.location.assign(redirectUri);
    } catch {
      if (!controller.signal.aborted) setError("Could not authorize this request. Try again or start a new login from your agent.");
    } finally {
      if (!controller.signal.aborted) {
        pending.current = null;
        setSubmitting(false);
      }
    }
  }

  return <>
    <p>This agent is requesting read-only access to Solana market data and indicative swap quotes through Patok.</p>
    <p>Approving access gives the agent permission to read market and quote data. You can revoke access from Agents.</p>
    <div className="app-topbar-actions">
      <button className="btn btn-primary" type="button" disabled={submitting} onClick={() => void allow()}>
        {submitting ? "Authorizing\u2026" : "Allow read-only access"}
      </button>
      <button className="btn" type="button" disabled={submitting} onClick={onReject}>Reject</button>
    </div>
    {error && <p role="alert">{error}</p>}
  </>;
}
