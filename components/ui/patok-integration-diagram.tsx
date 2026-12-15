"use client";

import { motion, useReducedMotion } from "framer-motion";
import styles from "@/app/landing.module.css";

const nodes = [
  { name: "CoinGecko", role: "Market data", logo: "/tech/coingecko.png", x: 19, y: 17, bend: 35 },
  { name: "Jupiter", role: "Swap quotes", logo: "/tokens/jup.png", x: 19, y: 50, bend: 35 },
  { name: "Solana", role: "Network", logo: "/tokens/sol.png", x: 19, y: 83, bend: 35 },
  { name: "Privy", role: "Wallet access", logo: "/tech/privy.png", x: 81, y: 17, bend: 65 },
  { name: "WorkOS", role: "Agent sign-in", logo: "/tech/workos.svg", x: 81, y: 50, bend: 65 },
  { name: "Neon", role: "Data storage", logo: "/tech/neon.svg", x: 81, y: 83, bend: 65 },
];

function route({ x, y, bend }: (typeof nodes)[number]) {
  const inbound = x < 50 ? 1 : -1;
  const socket = y < 50 ? 44 : 56;
  const vertical = y < 50 ? 1 : -1;
  return y === 50
    ? `M ${x * 10} 200 H 500`
    : `M ${x * 10} ${y * 4} H ${bend * 10 - inbound * 12}
       q ${inbound * 12} 0 ${inbound * 12} ${vertical * 12}
       V ${socket * 4 - vertical * 12}
       q 0 ${vertical * 12} ${inbound * 12} ${vertical * 12} H 500`;
}

export function IntegrationDiagram() {
  const reduced = useReducedMotion();

  return (
    <figure className={styles.diagram} aria-label="Patok and its integrations">
      <svg viewBox="0 0 1000 400" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="patok-connection" gradientUnits="userSpaceOnUse" x1="0" x2="1000" y1="0" y2="0">
            <stop stopColor="#8580ff" />
            <stop offset="50%" stopColor="#cac6ff" />
            <stop offset="100%" stopColor="#8580ff" />
          </linearGradient>
        </defs>
        {nodes.map((node, index) => (
          <g key={node.name}>
            <path d={route(node)} fill="none" stroke="url(#patok-connection)" strokeOpacity=".46" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
            {!reduced && <motion.path className={styles.signal} d={route(node)} fill="none"
              stroke="url(#patok-connection)" strokeWidth="2.5" vectorEffect="non-scaling-stroke"
              initial={{ pathLength: 0.24, pathOffset: -0.24, opacity: 0 }}
              whileInView={{ pathOffset: 1, opacity: [0, 1, 1, 0] }}
              viewport={{ once: true, amount: 0.65 }}
              transition={{ duration: 1.65, delay: index * 0.16, ease: "easeInOut" }} />}
          </g>
        ))}
      </svg>
      <div className={styles.hub}><img src="/icon.png" alt="" width={38} height={38} /><strong>Patok</strong></div>
      <ul>
        {nodes.map((node) => (
          <li key={node.name} className={styles.node} style={{ left: `${node.x}%`, top: `${node.y}%` }}>
            <img className={node.name === "WorkOS" ? styles.wordmark : undefined} src={node.logo} alt="" width={28} height={28} />
            <div><strong>{node.name}</strong><small>{node.role}</small></div>
          </li>
        ))}
      </ul>
    </figure>
  );
}
