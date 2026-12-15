"use client";

import { PrivyProvider, usePrivy, type PrivyClientConfig } from "@privy-io/react-auth";
import { createSolanaRpc, createSolanaRpcSubscriptions } from "@solana/kit";
import { createContext, useContext, useMemo, type ReactNode } from "react";

type WalletSession = {
  configured: boolean;
  ready: boolean;
  authenticated: boolean;
  address?: string;
  login: (method?: "google" | "email") => void;
  logout: () => Promise<void>;
};

const WalletContext = createContext<WalletSession>({
  configured: false,
  ready: true,
  authenticated: false,
  login() {},
  async logout() {},
});

export function useWalletSession() {
  return useContext(WalletContext);
}

function WalletSessionProvider({ children }: { children: ReactNode }) {
  const { ready, authenticated, user, login, logout } = usePrivy();
  const wallet = authenticated ? user?.linkedAccounts.find((account) =>
    account.type === "wallet" && account.chainType === "solana" &&
    account.walletClientType === "privy" && "walletIndex" in account && account.walletIndex === 0
  ) : undefined;
  const address = wallet && "address" in wallet ? wallet.address : undefined;
  return <WalletContext.Provider value={{
    configured: true, ready, authenticated, address, logout,
    login: (method) => login(method ? { loginMethods: [method] } : undefined),
  }}>{children}</WalletContext.Provider>;
}

export function PatokWalletProvider({ appId, clientId, children }: {
  appId?: string;
  clientId?: string;
  children: ReactNode;
}) {
  if (!appId) return children;
  return <ConfiguredWalletProvider appId={appId} clientId={clientId}>{children}</ConfiguredWalletProvider>;
}

function ConfiguredWalletProvider({ appId, clientId, children }: {
  appId: string;
  clientId?: string;
  children: ReactNode;
}) {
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

  return <PrivyProvider appId={appId} clientId={clientId} config={config}>
    <WalletSessionProvider>{children}</WalletSessionProvider>
  </PrivyProvider>;
}
