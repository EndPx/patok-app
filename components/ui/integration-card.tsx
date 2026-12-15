import Link from "next/link";
import { ArrowUpRight } from "lucide-react";

export type IntegrationCardData = {
  id: string;
  name: string;
  category: string;
  description: string;
  href: string;
  accent: string;
  logoSrc?: string;
  logoText?: string;
  /** Up to three small logos drawn at the route endpoint (used by the assets card). */
  logoSrcs?: string[];
};

const integrations: IntegrationCardData[] = [
  {
    id: "coingecko",
    name: "CoinGecko",
    category: "Market data",
    description:
      "Reference prices, 7-day charts, and tokenized-stock catalogs from CoinGecko's read-only API.",
    href: "https://docs.coingecko.com/",
    accent: "#8dc63f",
    logoText: "CG",
  },
  {
    id: "jupiter",
    name: "Jupiter",
    category: "Indicative quotes",
    description:
      "SOL → USDC indicative swap quotes compared against your minimum output down to the atomic unit.",
    href: "https://developers.jup.ag/docs/api-reference/swap/order",
    accent: "#5ed0c4",
    logoText: "J",
  },
  {
    id: "solana",
    name: "Solana mainnet",
    category: "Finalized RPC",
    description:
      "Finalized epoch, slot, block height, and SOL balances read from Solana mainnet JSON-RPC.",
    href: "https://solana.com/docs/rpc",
    accent: "#8f9cff",
    logoSrc: "/tokens/sol.png",
  },
  {
    id: "privy",
    name: "Privy",
    category: "Wallet sign-in",
    description:
      "Google and email sign-in with an embedded Solana wallet, enabled when Privy keys are configured.",
    href: "https://docs.privy.io/",
    accent: "#a5b0ff",
    logoSrc: "/tech/privy.png",
  },
  {
    id: "workos",
    name: "WorkOS Connect",
    category: "Agent OAuth",
    description:
      "Agent access tokens issued through WorkOS Connect and verified for Patok's protected MCP endpoint.",
    href: "https://workos.com/docs",
    accent: "#7c8cf8",
    logoText: "W",
  },
  {
    id: "neon",
    name: "Neon",
    category: "OAuth store",
    description:
      "Serverless Postgres storage for agent OAuth connections and revocation metadata.",
    href: "https://neon.com/docs",
    accent: "#37c38f",
    logoSrc: "/tech/neon.svg",
  },
  {
    id: "assets",
    name: "SOL · JUP · USDC",
    category: "Tracked assets",
    description:
      "Watchlist and chart assets with local token artwork, used by the read-only market workspace.",
    href: "/apps?tab=market",
    accent: "#e8b05c",
    logoSrcs: ["/tokens/sol.png", "/tokens/jup.png", "/tokens/usdc.png"],
  },
];

const ROUTE_PATHS = [
  "M64 66 C 118 28, 188 30, 250 56",
  "M64 66 C 122 98, 194 102, 250 78",
  "M64 66 C 126 52, 192 52, 250 66",
  "M64 66 C 118 24, 184 20, 250 50",
  "M64 66 C 124 110, 200 110, 250 82",
  "M64 66 C 130 84, 206 88, 250 72",
  "M64 66 C 124 44, 198 44, 250 66",
];

function EndpointLogos({ item }: { item: IntegrationCardData }) {
  if (item.logoSrcs && item.logoSrcs.length > 1) {
    return (
      <g>
        {item.logoSrcs.map((src, index) => {
          const x = 248 + index * 18;
          const y = 66 + (index % 2 === 0 ? -10 : 6);
          return (
            <g key={src}>
              <circle cx={x + 10} cy={y + 10} r="11" fill="#0d1322" stroke="rgba(238,242,248,0.16)" strokeWidth="1" />
              <image href={src} x={x + 3} y={y + 3} width="14" height="14" preserveAspectRatio="xMidYMid meet" />
            </g>
          );
        })}
      </g>
    );
  }
  if (item.logoSrc) {
    return (
      <g>
        <circle cx="262" cy="66" r="22" fill="#0d1322" stroke="rgba(238,242,248,0.16)" strokeWidth="1" />
        <image href={item.logoSrc} x="248" y="52" width="28" height="28" preserveAspectRatio="xMidYMid meet" />
      </g>
    );
  }
  return (
    <g>
      <circle cx="262" cy="66" r="22" fill="#0d1322" stroke={item.accent} strokeOpacity="0.55" strokeWidth="1" />
      <text
        x="262"
        y="66"
        textAnchor="middle"
        dominantBaseline="central"
        fill="#eef2f8"
        fontSize="13"
        fontWeight="700"
        fontFamily="system-ui, sans-serif"
      >
        {item.logoText ?? item.name.slice(0, 2).toUpperCase()}
      </text>
    </g>
  );
}

/**
 * One integration card. The route diagram is deterministic SVG whose dash
 * motion is pure CSS, so server and client markup match on hydration.
 */
export function IntegrationCard({
  item,
  index,
}: {
  item: IntegrationCardData;
  index: number;
}) {
  const path = ROUTE_PATHS[index % ROUTE_PATHS.length];
  const external = /^https:\/\//.test(item.href);
  const delayClass = `patok-flow-delay-${(index % 4) + 1}`;

  return (
    <article className="patok-integration-card">
      <div className="patok-integration-visual">
        <svg
          viewBox="0 0 320 132"
          role="img"
          aria-label={`Route diagram from Patok to ${item.name}`}
          className="patok-integration-svg"
        >
          <defs>
            <pattern id={`grid-${item.id}`} width="16" height="16" patternUnits="userSpaceOnUse">
              <circle cx="1" cy="1" r="0.8" fill="rgba(165,176,255,0.16)" />
            </pattern>
          </defs>
          <rect width="320" height="132" fill={`url(#grid-${item.id})`} />
          <path d={path} fill="none" stroke="rgba(165,176,255,0.18)" strokeWidth="1.4" strokeLinecap="round" />
          <path
            d={path}
            fill="none"
            stroke={item.accent}
            strokeWidth="1.8"
            strokeLinecap="round"
            pathLength="100"
            strokeDasharray="7 15"
            className={`patok-integration-flow ${delayClass}`}
          />
          <circle cx="64" cy="66" r="18" fill="#0d1322" stroke="rgba(238,242,248,0.18)" strokeWidth="1" />
          <image href="/icon.png" x="47" y="49" width="34" height="34" preserveAspectRatio="xMidYMid meet" />
          <EndpointLogos item={item} />
        </svg>
        <span className="patok-integration-category">{item.category}</span>
      </div>

      <div className="patok-integration-body">
        <h3>{item.name}</h3>
        <p>{item.description}</p>
        {external ? (
          <a
            className="patok-integration-link"
            href={item.href}
            target="_blank"
            rel="noreferrer"
            aria-label={`Learn more about ${item.name}`}
          >
            Learn more <ArrowUpRight size={14} aria-hidden="true" />
          </a>
        ) : (
          <Link
            className="patok-integration-link"
            href={item.href}
            aria-label={`Learn more about ${item.name}`}
          >
            Learn more <ArrowUpRight size={14} aria-hidden="true" />
          </Link>
        )}
      </div>
    </article>
  );
}

export function IntegrationShowcase() {
  return (
    <div className="patok-integrations-grid">
      {integrations.map((item, index) => (
        <IntegrationCard key={item.id} item={item} index={index} />
      ))}
    </div>
  );
}

export default IntegrationCard;
