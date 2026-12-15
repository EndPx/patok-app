import Image from "next/image";
import Link from "next/link";
import { AgentTutorial } from "@/components/ui/agent-tutorial";
import { AnimatedAIChat } from "@/components/ui/animated-ai-chat";
import { ContainerScroll } from "@/components/ui/container-scroll-animation";
import { Footer16 } from "@/components/ui/footer-16";
import { InfiniteSlider } from "@/components/ui/infinite-slider";
import { IntegrationShowcase } from "@/components/ui/integration-card";
import { Velaris } from "@/components/ui/velaris";

type TickerItem = {
  label: string;
  src?: string;
  wide?: boolean;
  wordmark?: string;
};

const tickerItems: TickerItem[] = [
  { label: "SOL", src: "/tokens/sol.png" },
  { label: "JUP", src: "/tokens/jup.png" },
  { label: "USDC", src: "/tokens/usdc.png" },
  { label: "CoinGecko", wordmark: "CoinGecko" },
  { label: "Privy", src: "/tech/privy.png" },
  { label: "Neon", src: "/tech/neon.svg" },
  { label: "WorkOS", src: "/tech/workos.svg", wide: true },
];

function HeroCopy() {
  return (
    <div className="patok-hero-copy">
      <p className="patok-eyebrow">Solana markets · Crypto · Stocks · Agent-ready MCP</p>
      <h1 className="patok-hero-title" id="patok-hero-heading">
        Know your price.
        <br />
        <span>Set your minimum.</span>
      </h1>
      <p className="patok-lede">
        Track SOL, JUP, and USDC, browse tokenized stocks, and check an indicative Jupiter quote
        against your own USDC minimum. The same read-only answers are available to AI agents over
        MCP.
      </p>
      <div className="patok-hero-actions">
        <Link className="patok-btn patok-btn-primary" href="/apps">
          Open Patok
        </Link>
        <a className="patok-btn" href="#agents">
          Connect your agent
        </a>
      </div>
      <ul className="patok-hero-proof" aria-label="What Patok shows">
        <li>
          <strong>Market</strong>
          <span>CoinGecko prices, charts, and trending Solana pools.</span>
        </li>
        <li>
          <strong>Review quote</strong>
          <span>Jupiter&apos;s minimum output checked against your limit, down to the atomic unit.</span>
        </li>
        <li>
          <strong>Read-only</strong>
          <span>Research and indicative review. Patok never signs or settles transactions.</span>
        </li>
      </ul>
    </div>
  );
}

export default function Home() {
  return (
    <div className="patok-landing">
      <section className="patok-hero" aria-labelledby="patok-hero-heading">
        <Velaris className="patok-hero-bg" />
        <div className="patok-hero-scrim" aria-hidden="true" />

        <header className="patok-nav">
          <Link className="patok-brand" href="/" aria-label="Patok home">
            <Image src="/icon.png" alt="" width={32} height={32} />
            <span>PATOK</span>
          </Link>
          <nav className="patok-nav-links" aria-label="Primary">
            <Link href="/apps?tab=crypto">Crypto</Link>
            <Link href="/apps?tab=stocks">Stocks</Link>
            <a href="#agents">Agents</a>
            <a href="#integrations">Integrations</a>
          </nav>
          <Link className="patok-nav-cta" href="/apps">
            Open app
          </Link>
        </header>

        <div className="patok-hero-inner">
          <ContainerScroll titleComponent={<HeroCopy />}>
            <div className="patok-scroll-frame">
              <div className="patok-scroll-frame-art" aria-hidden="true">
                <Image
                  src="/patok-hero.webp"
                  alt=""
                  fill
                  priority
                  sizes="(min-width: 1024px) 960px, 100vw"
                />
              </div>
              <div className="patok-scroll-frame-glow" aria-hidden="true" />
              <AnimatedAIChat />
            </div>
          </ContainerScroll>
        </div>
      </section>

      <main>
        <section className="patok-section patok-agents-section" id="agents" aria-labelledby="agents-title">
          <div className="patok-section-head">
            <p className="patok-eyebrow">Agent setup</p>
            <h2 id="agents-title">Bring Patok to the agent you already use</h2>
            <p className="patok-section-lede">
              Choose a client on the orbit, copy its command, and manage connections from the
              agents page. Public <code>/mcp</code> is ready now; OAuth is only described where it
              has been verified.
            </p>
          </div>
          <AgentTutorial />
        </section>

        <section className="patok-section patok-ticker-section" aria-labelledby="ticker-title">
          <div className="patok-ticker-head">
            <h2 id="ticker-title">Built on real data and real infrastructure</h2>
            <p>Assets and services Patok actually reads from or signs in with.</p>
          </div>
          <InfiniteSlider speed={38} gap={18} ariaLabel="Patok assets and integrations">
            {tickerItems.map((item) => (
              <figure
                key={item.label}
                className="patok-logo-item"
                aria-label={item.label}
              >
                {item.src ? (
                  <img
                    className={item.wide ? "patok-logo-img is-wide" : "patok-logo-img"}
                    src={item.src}
                    alt=""
                    loading="lazy"
                    draggable={false}
                  />
                ) : (
                  <span className="patok-logo-wordmark" aria-hidden="true">
                    {item.wordmark ?? item.label}
                  </span>
                )}
                {!item.wide && !item.wordmark && <figcaption>{item.label}</figcaption>}
              </figure>
            ))}
          </InfiniteSlider>
        </section>

        <section
          className="patok-section patok-integrations-section"
          id="integrations"
          aria-labelledby="integrations-title"
        >
          <div className="patok-section-head">
            <p className="patok-eyebrow">Integrations</p>
            <h2 id="integrations-title">From Patok to the services behind each answer</h2>
            <p className="patok-section-lede">
              Every route below maps to a live dependency in this repository. No decorative
              partners, no placeholder logos.
            </p>
          </div>
          <IntegrationShowcase />
        </section>
      </main>

      <Footer16 />
    </div>
  );
}
