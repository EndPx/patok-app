"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Check, Copy, ExternalLink } from "lucide-react";
import RadialOrbitalTimeline, { type OrbitItem } from "./avara-radial-orbital-timeline";

type CopyStatus = "idle" | "copied" | "failed";

function AgentLogo({ src, alt }: { src: string; alt: string }) {
  return <img src={src} alt={alt} className="size-full object-contain p-1.5" loading="lazy" />;
}

function CommandBlock({ label, command }: { label: string; command: string }) {
  const [status, setStatus] = useState<CopyStatus>("idle");

  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
  }

  return (
    <div className="patok-command">
      <div className="patok-command-head">
        <span className="patok-command-label">{label}</span>
        <button type="button" className="patok-command-copy" onClick={() => void copy()}>
          {status === "copied" ? (
            <Check size={13} aria-hidden="true" />
          ) : (
            <Copy size={13} aria-hidden="true" />
          )}
          Copy
        </button>
      </div>
      <pre className="patok-command-code">
        <code>{command}</code>
      </pre>
      {status === "copied" && (
        <p className="patok-command-status" role="status">
          Command copied.
        </p>
      )}
      {status === "failed" && (
        <p className="patok-command-status patok-command-status-error" role="alert">
          Clipboard unavailable. Select and copy the command.
        </p>
      )}
    </div>
  );
}

function AgentNote({ children }: { children: ReactNode }) {
  return <p className="patok-agent-note">{children}</p>;
}

const items: OrbitItem[] = [
  {
    id: "codex",
    title: "Codex",
    subtitle: "OAuth or public /mcp",
    description: "Add the OAuth-protected endpoint, then sign in with Patok.",
    logo: <AgentLogo src="/agents/codex.png" alt="" />,
    content: (
      <div className="patok-agent-steps">
        <CommandBlock
          label="1 · Add OAuth server"
          command="codex mcp add patok-oauth --url https://patok-app.vercel.app/api/mcp"
        />
        <CommandBlock label="2 · Sign in" command="codex mcp login patok-oauth" />
        <AgentNote>
          OAuth requires agent access to be configured on the deployment. The public{" "}
          <code>/mcp</code> endpoint <code>https://patok-app.vercel.app/mcp</code> is also available
          for unauthenticated read-only access. Patok&apos;s OAuth client flow has not been
          verified with every client.
        </AgentNote>
      </div>
    ),
  },
  {
    id: "claude-code",
    title: "Claude Code",
    subtitle: "Public Streamable HTTP",
    description: "Register Patok's public MCP endpoint as an HTTP server.",
    logo: <AgentLogo src="/agents/claude.png" alt="" />,
    content: (
      <div className="patok-agent-steps">
        <CommandBlock
          label="Add Patok"
          command="claude mcp add --transport http patok https://patok-app.vercel.app/mcp"
        />
        <AgentNote>
          Uses the public <code>/mcp</code> endpoint. No OAuth client flow is claimed here.
        </AgentNote>
      </div>
    ),
  },
  {
    id: "opencode",
    title: "OpenCode",
    subtitle: "Remote MCP server",
    description: "Add the remote server with OpenCode's current MCP CLI syntax.",
    logo: <AgentLogo src="/agents/opencode.png" alt="" />,
    content: (
      <div className="patok-agent-steps">
        <CommandBlock
          label="Add Patok"
          command="opencode mcp add patok --url https://patok-app.vercel.app/mcp"
        />
        <AgentNote>
          Matches OpenCode&apos;s documented remote-server syntax. Run{" "}
          <code>opencode mcp list</code> to check the connection.
        </AgentNote>
      </div>
    ),
  },
];

export function AgentTutorial() {
  return (
    <div className="patok-agents">
      <RadialOrbitalTimeline
        items={items}
        eyebrow="Agent setup"
        title="Connect your agent in one command"
        description="Pick Codex, Claude Code, or OpenCode on the orbit or from the list. Copy its MCP command, then manage connections on the agents pages."
        hub={{ label: "Patok", caption: "MCP" }}
        rings={2}
        autoRotate
      />
      <div className="patok-agents-foot">
        <p>
          Patok exposes read-only market, chart, wallet, and quote-review tools over Streamable HTTP
          MCP. Nothing here signs or broadcasts a transaction.
        </p>
        <Link className="patok-agent-link" href="/apps?tab=agents">
          Open agent setup in Patok
          <ExternalLink size={14} aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}

export default AgentTutorial;
