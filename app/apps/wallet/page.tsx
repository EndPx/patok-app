import type { Metadata } from "next";
import Link from "next/link";
import { WalletPanel } from "./wallet-panel";

export const metadata: Metadata = { title: "Wallet | Patok" };

export default function WalletPage() {
  const appId = process.env.NEXT_PUBLIC_PRIVY_APP_ID?.trim();

  return (
    <main className="wallet-page">
      <Link className="link" href="/apps">Back to workspace</Link>
      <section className="overview-card wallet-card" aria-labelledby="wallet-title">
        <h1 className="view-title" id="wallet-title">Solana wallet</h1>
        {appId ? (
          <WalletPanel appId={appId} clientId={process.env.NEXT_PUBLIC_PRIVY_CLIENT_ID?.trim()} />
        ) : (
          <p className="view-sub" role="status">Wallet sign-in is unavailable on this deployment.</p>
        )}
      </section>
    </main>
  );
}
