import Link from "next/link";
import { notFound } from "next/navigation";
import { workspaceHref } from "@/lib/domain/workspace-tabs";
import { TradePanel } from "./trade-panel";
import { TradeChart } from "./trade-chart";
import styles from "./trade.module.css";

export const metadata = { title: "Trade SOL | Patok" };

export default async function TradePage({ searchParams }: {
  searchParams: Promise<{ asset?: string | string[]; side?: string | string[] }>;
}) {
  const { asset, side } = await searchParams;
  if (asset !== undefined && asset !== "sol") notFound();

  return (
    <main className={styles.page}>
      <nav className={styles.breadcrumb} aria-label="Breadcrumb">
        <Link href="/apps">Apps</Link><span aria-hidden="true">/</span>
        <Link href={workspaceHref("crypto", { coin: "solana" })}>SOL</Link><span aria-hidden="true">/</span>
        <span aria-current="page">Trade</span>
      </nav>
      <header className={styles.hero}>
        <div className={styles.identity}>
          <img src="/tokens/sol.png" alt="" width={52} height={52} />
          <div><p className={styles.eyebrow}>SOL / USDC</p><h1>Solana</h1></div>
        </div>
        <span className={styles.muted}>Solana mainnet</span>
      </header>
      <div className={styles.layout}>
        <TradeChart />
        <TradePanel key={side === "sell" ? "SELL" : "BUY"} initialSide={side === "sell" ? "SELL" : "BUY"} />
      </div>
    </main>
  );
}
