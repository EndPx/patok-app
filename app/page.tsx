import Image from "next/image";
import Link from "next/link";
import { PatokHeroMotion } from "@/components/PatokHeroMotion";

export default function Home() {
  return (
    <div className="landing">
      <header className="landing-header">
        <Link className="brand workspace-identity" href="/">
          <Image className="workspace-logo" src="/icon.png" alt="" width={36} height={36} />
          PATOK
        </Link>
      </header>
      <main className="landing-main">
        <section className="hero-panel" aria-labelledby="hero-title">
          <PatokHeroMotion />
          <div className="hero">
            <div className="hero-copy">
              <p className="eyebrow">Solana market and quote review</p>
              <h1 id="hero-title">Know your price.<br />Set your minimum.</h1>
              <p className="hero-lede">Track SOL, JUP, and USDC, then check an indicative Jupiter quote against your minimum USDC output.</p>
              <div className="hero-actions">
                <Link className="btn btn-primary" href="/apps">Open Patok →</Link>
                <a className="btn" href="#connect">Connect your agent</a>
              </div>
            </div>
            <div className="hero-proof proof-body">
              <strong>Market</strong><p>CoinGecko prices, charts, and trending Solana pools.</p>
              <strong>Review Quote</strong><p>Compare Jupiter’s minimum output with your own, down to the atomic unit.</p>
              <strong>Receipts</strong><p>Read-only demo. No settled transactions.</p>
            </div>
          </div>
        </section>
        <section className="mcp-card" id="connect">
          <h2>Connect your agent</h2>
          <p>Add Patok to a client that supports Streamable HTTP MCP. Use this site&apos;s origin followed by <code>/mcp</code>.</p>
          <p>Try asking “Show me the SOL price and 7-day chart.”</p>
        </section>
      </main>
    </div>
  );
}
