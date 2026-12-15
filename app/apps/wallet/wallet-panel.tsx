"use client";

import { PrivyProvider, usePrivy } from "@privy-io/react-auth";
import { createSolanaRpc, createSolanaRpcSubscriptions } from "@solana/kit";
import { useMemo, useState } from "react";
import type { PrivyClientConfig } from "@privy-io/react-auth";

function WalletAccount() {
  const { ready, authenticated, user, login, logout } = usePrivy();
  const [notice, setNotice] = useState("");
  const account = user?.linkedAccounts.find((candidate) =>
    candidate.type === "wallet" && candidate.chainType === "solana" &&
    candidate.walletClientType === "privy" && "walletIndex" in candidate && candidate.walletIndex === 0
  );
  const address = account && "address" in account ? account.address : undefined;

  async function copy(text: string, message: string) {
    try {
      await navigator.clipboard.writeText(text);
      setNotice(message);
    } catch {
      setNotice("Clipboard unavailable. Select and copy the displayed text.");
    }
  }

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

export function WalletPanel({ appId, clientId }: { appId: string; clientId?: string }) {
  const config = useMemo<PrivyClientConfig>(() => {
    const query = `?privyAppId=${encodeURIComponent(appId)}`;
    return {
      loginMethods: ["google", "email"],
      embeddedWallets: { solana: { createOnLogin: "users-without-wallets" } },
      externalWallets: { walletConnect: { enabled: false } },
      appearance: { theme: "light", accentColor: "#00753A", walletChainType: "solana-only" },
      solana: { rpcs: {
        "solana:mainnet": {
          rpc: createSolanaRpc(`https://solana-mainnet.rpc.privy.systems${query}`),
          rpcSubscriptions: createSolanaRpcSubscriptions(`wss://solana-mainnet.rpc.privy.systems${query}`),
          blockExplorerUrl: "https://explorer.solana.com",
        },
      } },
    };
  }, [appId]);

  return <PrivyProvider appId={appId} clientId={clientId || undefined} config={config}>
    <WalletAccount />
  </PrivyProvider>;
}
