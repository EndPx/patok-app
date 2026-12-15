"use client";

import Link from "next/link";
import { useRef, useState, type KeyboardEvent } from "react";
import { Check, Copy } from "lucide-react";
import styles from "@/app/landing.module.css";

const clients = [
  {
    name: "Codex", id: "codex", image: "/agents/codex.png",
    steps: [
      ["Add Patok", "codex mcp add patok --url https://patok-app.vercel.app/mcp"],
      ["Add the sign-in endpoint (optional)", "codex mcp add patok-oauth --url https://patok-app.vercel.app/api/mcp"],
      ["Sign in to the optional endpoint", "codex mcp login patok-oauth"],
    ],
  },
  {
    name: "Claude Code", id: "claude-code", image: "/agents/claude.png",
    steps: [["Add Patok", "claude mcp add --transport http patok https://patok-app.vercel.app/mcp"]],
  },
  {
    name: "OpenCode", id: "opencode", image: "/agents/opencode.png",
    steps: [["Add Patok", "opencode mcp add patok --url https://patok-app.vercel.app/mcp"]],
  },
];

function CommandBlock({ label, command }: { label: string; command: string }) {
  const [status, setStatus] = useState("");

  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setStatus("Command copied.");
    } catch {
      setStatus("Select and copy the command.");
    }
  }

  return (
    <div className={styles.command}>
      <div>
        <strong>{label}</strong>
        <button type="button" onClick={() => void copy()} aria-label={`Copy command: ${label}`}>
          {status === "Command copied." ? <Check size={14} /> : <Copy size={14} />} Copy
        </button>
      </div>
      <pre><code>{command}</code></pre>
      <small role="status">{status}</small>
    </div>
  );
}

export function AgentTutorial() {
  const [active, setActive] = useState(0);
  const refs = useRef<Array<HTMLButtonElement | null>>([]);

  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = ({ ArrowLeft: index - 1, ArrowUp: index - 1, ArrowRight: index + 1, ArrowDown: index + 1, Home: 0, End: clients.length - 1 })[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const target = (next + clients.length) % clients.length;
    setActive(target);
    refs.current[target]?.focus();
  }

  return (
    <div className={styles.agentBlock}>
      <div className={styles.clientTabs} role="tablist" aria-label="Agent client">
        {clients.map((client, index) => (
          <button key={client.id} type="button" ref={(element) => { refs.current[index] = element; }}
            role="tab" id={`agent-${client.id}`} aria-selected={active === index} aria-controls={`setup-${client.id}`}
            tabIndex={active === index ? 0 : -1} onKeyDown={(event) => navigate(event, index)} onClick={() => setActive(index)}>
            <span><img src={client.image} alt="" width={24} height={24} /></span>
            {client.name}
          </button>
        ))}
      </div>
      <div className={styles.setupPanels}>
        {clients.map((client, index) => (
          <div key={client.id} className={styles.setupPanel} role="tabpanel" id={`setup-${client.id}`}
            aria-labelledby={`agent-${client.id}`} inert={index !== active} aria-hidden={index !== active}>
            {client.steps.map(([label, command]) => <CommandBlock key={label} label={label} command={command} />)}
          </div>
        ))}
      </div>
      <Link className={styles.agentLink} href="/apps?tab=agents">Manage agents in Patok ↗</Link>
    </div>
  );
}
