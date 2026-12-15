import type { ReactNode } from "react";
import { PatokWalletProvider } from "./wallet/wallet-provider";

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  return (
    <PatokWalletProvider appId={process.env.NEXT_PUBLIC_PRIVY_APP_ID?.trim()}
      clientId={process.env.NEXT_PUBLIC_PRIVY_CLIENT_ID?.trim()}>
      {children}
    </PatokWalletProvider>
  );
}
