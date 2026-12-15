import Image from "next/image";
import Link from "next/link";

const productLinks = [
  { label: "Apps", href: "/apps" },
  { label: "Crypto", href: "/apps?tab=crypto" },
  { label: "Stocks", href: "/apps?tab=stocks" },
];

const developerLinks = [
  { label: "Agent setup", href: "/apps?tab=agents" },
  { label: "GitHub", href: "https://github.com/EndPx/patok-app", external: true },
];

/**
 * Patok footer: real destinations only. No social accounts, badges, or
 * newsletter forms that the project does not have.
 */
export function Footer16() {
  return (
    <footer className="patok-footer" aria-labelledby="patok-footer-title">
      <div className="patok-footer-inner">
        <div className="patok-footer-brand">
          <Link className="patok-footer-logo" href="/">
            <Image src="/icon.png" alt="" width={38} height={38} />
            <span id="patok-footer-title">PATOK</span>
          </Link>
          <p>
            Read-only Solana market research, tokenized-stock catalogs, and indicative quote review
            for people and AI agents. No settled transactions.
          </p>
          <p className="patok-footer-endpoint">
            Public MCP endpoint <code>https://patok-app.vercel.app/mcp</code>
          </p>
        </div>

        <nav className="patok-footer-col" aria-label="Product">
          <h2>Product</h2>
          <ul>
            {productLinks.map((link) => (
              <li key={link.href}>
                <Link href={link.href}>{link.label}</Link>
              </li>
            ))}
          </ul>
        </nav>

        <nav className="patok-footer-col" aria-label="Developers">
          <h2>Developers</h2>
          <ul>
            {developerLinks.map((link) => (
              <li key={link.href}>
                {link.external ? (
                  <a href={link.href} target="_blank" rel="noreferrer">
                    {link.label}
                  </a>
                ) : (
                  <Link href={link.href}>{link.label}</Link>
                )}
              </li>
            ))}
          </ul>
        </nav>
      </div>

      <div className="patok-footer-bottom">
        <span>© {new Date().getFullYear()} Patok</span>
        <span>
          Market data by{" "}
          <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">
            CoinGecko API
          </a>
          {" · "}Quotes by Jupiter Swap V2
        </span>
      </div>
    </footer>
  );
}

export default Footer16;
