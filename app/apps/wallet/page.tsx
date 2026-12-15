import type { Metadata } from "next";
import Link from "next/link";
import { WalletPanel } from "./wallet-panel";

export const metadata: Metadata = { title: "Wallet | Patok" };

export default function WalletPage() {
  return (
    <main className="wallet-page">
      <Link className="link" href="/apps">Back to workspace</Link>
      <section className="overview-card wallet-card" aria-labelledby="wallet-title">
        <h1 className="view-title" id="wallet-title">Solana wallet</h1>
        <WalletPanel />
      </section>
    </main>
  );
}
