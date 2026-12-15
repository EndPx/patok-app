import Image from "next/image";
import Link from "next/link";
import { AgentTutorial } from "@/components/ui/agent-tutorial";
import { ContainerScroll } from "@/components/ui/container-scroll-animation";
import { Footer16 } from "@/components/ui/footer-16";
import { IntegrationDiagram } from "@/components/ui/patok-integration-diagram";
import { TradePreview } from "@/components/ui/patok-trade-preview";
import styles from "./landing.module.css";

export default function Home() {
  return (
    <div className={`patok-landing ${styles.landing}`}>
      <header className={styles.nav}>
        <Link className={styles.brand} href="/">
          <Image src="/icon.png" alt="" width={32} height={32} />
          Patok
        </Link>
        <nav aria-label="Primary">
          <Link href="/apps?tab=crypto">Crypto</Link>
          <Link href="/apps?tab=stocks">Stocks</Link>
          <a href="#agents">Agents</a>
          <a href="#integrations">Integrations</a>
        </nav>
        <Link className={styles.secondary} href="/apps">Open app</Link>
      </header>
      <main>
        <section className={styles.hero} aria-labelledby="landing-title">
          <ContainerScroll titleComponent={
            <div className={styles.heroCopy}>
              <div className={styles.heroActions}>
                <Link className={styles.primary} href="/apps">Open Patok ↗</Link>
                <a className={styles.secondary} href="#agents">Connect your agent</a>
              </div>
              <h1 id="landing-title">Trade with<br /><span>perspective.</span></h1>
            </div>
          }>
            <TradePreview />
          </ContainerScroll>
        </section>
        <section className={styles.agents} id="agents" aria-labelledby="agents-title">
          <header className={styles.sectionHead}>
            <h2 id="agents-title">Patok for your agent</h2>
            <p>Connect your client to explore markets and review quotes.</p>
          </header>
          <AgentTutorial />
        </section>
        <section className={styles.integrations} id="integrations" aria-labelledby="integrations-title">
          <header className={styles.sectionHead}>
            <h2 id="integrations-title">Integrations</h2>
          </header>
          <IntegrationDiagram />
        </section>
      </main>
      <Footer16 />
    </div>
  );
}
