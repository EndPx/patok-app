"use client";

import { useId, type PointerEvent as ReactPointerEvent } from "react";
import { cn } from "@/lib/utils";

const NODES = [
  { id: "sol", x: 18, y: 24, r: 2.4 },
  { id: "jup", x: 36, y: 15, r: 2.0 },
  { id: "usdc", x: 62, y: 22, r: 2.6 },
  { id: "atom", x: 78, y: 38, r: 2.2 },
  { id: "frank", x: 46, y: 34, r: 2.0 },
  { id: "privy", x: 86, y: 62, r: 2.2 },
  { id: "neon", x: 64, y: 76, r: 2.5 },
  { id: "workos", x: 30, y: 70, r: 2.1 },
  { id: "crypto", x: 14, y: 52, r: 1.8 },
] as const;

const ROUTES = [
  "M18 71 C28 58 44 60 55 42",
  "M55 42 C64 34 72 30 86 29",
  "M55 42 C45 48 34 60 17 76",
  "M17 76 C30 86 50 88 66 83",
  "M66 83 C76 80 84 72 90 62",
  "M86 29 C92 42 92 52 90 62",
] as const;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Visual-only sign-in artwork inspired by Travel Connect: a dot map with
 * animated routes and pulses in Patok's indigo / navy palette. No form fields,
 * no credentials, no focusable controls; all motion stops for
 * prefers-reduced-motion.
 */
export function TravelConnectSignIn({ className }: { className?: string }) {
  const grainId = useId().replace(/[^a-zA-Z0-9_-]/g, "");

  function onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.pointerType !== "mouse") return;
    const rect = event.currentTarget.getBoundingClientRect();
    const px = clamp((event.clientX - rect.left) / Math.max(1, rect.width) - 0.5, -0.5, 0.5);
    const py = clamp((event.clientY - rect.top) / Math.max(1, rect.height) - 0.5, -0.5, 0.5);
    event.currentTarget.style.setProperty("--tx", `${(px * -14).toFixed(2)}px`);
    event.currentTarget.style.setProperty("--ty", `${(py * -10).toFixed(2)}px`);
  }

  function onPointerLeave(event: ReactPointerEvent<HTMLDivElement>) {
    event.currentTarget.style.setProperty("--tx", "0px");
    event.currentTarget.style.setProperty("--ty", "0px");
  }

  return (
    <div
      className={cn("patok-travel", className)}
      aria-hidden="true"
      onPointerMove={onPointerMove}
      onPointerLeave={onPointerLeave}
    >
      <div className="patok-travel-glow" />
      <svg className="patok-travel-map" viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice">
        <defs>
          <pattern id={`map-dots-${grainId}`} width="3.2" height="3.2" patternUnits="userSpaceOnUse">
            <circle cx="0.55" cy="0.55" r="0.26" fill="rgba(165,176,255,0.18)" />
          </pattern>
          <radialGradient id={`map-fade-${grainId}`} cx="50%" cy="42%" r="62%">
            <stop offset="0%" stopColor="#0b1226" />
            <stop offset="55%" stopColor="#070b16" />
            <stop offset="100%" stopColor="#03050b" />
          </radialGradient>
        </defs>
        <rect width="100" height="100" fill={`url(#map-fade-${grainId})`} />
        <rect width="100" height="100" fill={`url(#map-dots-${grainId})`} />

        <g className="patok-travel-rotor patok-travel-rotor-a">
          <circle cx="50" cy="46" r="31" fill="none" stroke="rgba(76,96,240,0.2)" strokeWidth="0.22" strokeDasharray="0.7 2.1" />
        </g>
        <g className="patok-travel-rotor patok-travel-rotor-b">
          <circle cx="50" cy="46" r="19" fill="none" stroke="rgba(165,176,255,0.22)" strokeWidth="0.2" strokeDasharray="0.4 1.5" />
        </g>
        <circle cx="50" cy="46" r="38" fill="none" stroke="rgba(165,176,255,0.08)" strokeWidth="0.18" />

        <g className="patok-travel-routes">
          {ROUTES.map((route, index) => (
            <g key={route}>
              <path
                d={route}
                fill="none"
                stroke={index % 2 === 0 ? "rgba(124,140,248,0.24)" : "rgba(94,208,196,0.2)"}
                strokeWidth="0.32"
                strokeLinecap="round"
              />
              <path
                className={`patok-travel-route patok-travel-route-${index + 1}`}
                d={route}
                fill="none"
                stroke={index % 2 === 0 ? "#8f9cff" : "#6fe0d4"}
                strokeWidth="0.46"
                strokeLinecap="round"
                pathLength="100"
                strokeDasharray="12 88"
              />
            </g>
          ))}
        </g>

        <g>
          {NODES.map((node, index) => (
            <g
              key={node.id}
              className={`patok-travel-node patok-travel-node-${(index % 4) + 1}`}
              style={{ transformOrigin: `${node.x}px ${node.y}px` }}
            >
              <circle cx={node.x} cy={node.y} r={node.r + 1.6} fill="rgba(76,96,240,0.16)" />
              <circle cx={node.x} cy={node.y} r={node.r} fill="#dfe4ff" />
              <circle cx={node.x} cy={node.y} r={node.r * 0.45} fill="#4c60f0" />
            </g>
          ))}
        </g>

        <g className="patok-travel-pulse">
          <circle cx="55" cy="42" r="1.1" fill="#ffffff" />
          <circle cx="55" cy="42" r="2.8" fill="none" stroke="rgba(165,176,255,0.55)" strokeWidth="0.3" />
        </g>
      </svg>

      <div className="patok-travel-chips" aria-hidden="true">
        <span className="patok-travel-chip">
          <i className="patok-chip-dot patok-chip-dot-a" /> Solana RPC
        </span>
        <span className="patok-travel-chip">
          <i className="patok-chip-dot patok-chip-dot-b" /> CoinGecko chart
        </span>
        <span className="patok-travel-chip">
          <i className="patok-chip-dot patok-chip-dot-c" /> Jupiter quote
        </span>
      </div>
    </div>
  );
}

export default TravelConnectSignIn;
