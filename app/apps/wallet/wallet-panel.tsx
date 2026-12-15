"use client";

import { useState } from "react";
import { useWalletSession } from "./wallet-provider";

export function WalletPanel() {
  const { configured, ready, authenticated, address, login, logout } = useWalletSession();
  const [notice, setNotice] = useState("");

  async function copy(text: string, message: string) {
    try {
      await navigator.clipboard.writeText(text);
      setNotice(message);
    } catch {
      setNotice("Clipboard unavailable. Select and copy the displayed text.");
    }
  }

  if (!configured) return <p role="status">Wallet sign-in is unavailable on this deployment.</p>;
  if (!ready) return <p role="status">Loading wallet…</p>;
  if (!authenticated) return (
    <>
      <p className="view-sub">Sign in to open your embedded Solana wallet.</p>
      <button className="btn btn-primary" type="button" onClick={() => login()}>Sign in</button>
    </>
  );

  return (
    <>
      {address ? (
        <>
          <dl className="wallet-address"><dt>Solana mainnet address</dt><dd><code>{address}</code></dd></dl>
          <div className="wallet-actions">
            <button className="btn" type="button" onClick={() => void copy(address, "Address copied.")}>Copy address</button>
            <a className="link" href={`https://explorer.solana.com/address/${address}`} target="_blank" rel="noreferrer">View on Solana Explorer</a>
          </div>
          <p>Ask a connected Patok agent to read the finalized SOL balance using this public address.</p>
          <code className="wallet-agent-command">{`Use wallet_view to look up the SOL balance of ${address}.`}</code>
          <button className="btn" type="button" onClick={() => void copy(
            `Use wallet_view to look up the SOL balance of ${address}.`, "Agent prompt copied."
          )}>Copy agent prompt</button>
        </>
      ) : <p role="status">Waiting for your Solana wallet.</p>}
      <button className="btn" type="button" onClick={() => void logout().catch(() => setNotice("Sign-out failed. Try again."))}>Sign out</button>
      <p role="status">{notice}</p>
    </>
  );
}
