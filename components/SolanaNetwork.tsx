"use client";

import { useEffect, useState } from "react";
import { fmtInteger, wibShortDateTime } from "@/lib/client/format";

type Network = { absoluteSlot: number; blockHeight: number; epoch: number; capturedAt: string };

export function SolanaNetwork() {
  const [network, setNetwork] = useState<Network | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/solana", { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error("Solana RPC unavailable.");
        return response.json() as Promise<Network>;
      })
      .then(setNetwork)
      .catch(() => { if (!controller.signal.aborted) setUnavailable(true); });
    return () => controller.abort();
  }, []);

  return <section className="overview-card network-card" aria-labelledby="network-title">
    <h3 id="network-title">Solana network</h3>
    <p className="muted">Mainnet · finalized</p>
    {network ? <>
      <dl className="network-stats">
        <div><dt>Slot</dt><dd>{fmtInteger(network.absoluteSlot)}</dd></div>
        <div><dt>Block height</dt><dd>{fmtInteger(network.blockHeight)}</dd></div>
        <div><dt>Epoch</dt><dd>{fmtInteger(network.epoch)}</dd></div>
      </dl>
      <p className="attribution">{wibShortDateTime(network.capturedAt)}</p>
    </> : <p className="attribution" role="status">{unavailable ? "Solana RPC unavailable." : "Reading Solana RPC…"}</p>}
  </section>;
}
