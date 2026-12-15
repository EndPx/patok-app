"use client";

// Shell and account disclosure from EndPx/stockpilot at 147342a. See LICENSE.stockpilot.
import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ActivityIcon, AgentIcon, CheckIcon, MarketsIcon, MoonIcon, MoreIcon,
  OverviewIcon, PrivateMarketsIcon, ShieldIcon, SunIcon, WalletIcon,
} from "@/components/stockpilot-icons";
import { workspaceHref, type WorkspaceTab } from "@/lib/domain/workspace-tabs";
import { useWalletSession } from "./wallet/wallet-provider";
import "./stockpilot-workspace.css";

const walletNavigation = { href: workspaceHref("wallet"), label: "Wallet", icon: WalletIcon, section: "wallet" };
const clientNavigation = { href: workspaceHref("agents"), label: "Agents", icon: AgentIcon, section: "agents" };
const approvalsNavigation = { href: workspaceHref("approvals"), label: "Approvals", icon: CheckIcon, section: "approvals" };
const activityNavigation = { href: workspaceHref("activity"), label: "Activity", icon: ActivityIcon, section: "activity" };
const overviewNavigation = { href: workspaceHref("overview"), label: "Overview", icon: OverviewIcon, section: "overview" };
const marketNavigation = [
  { href: workspaceHref("crypto"), label: "Crypto", icon: MarketsIcon, section: "crypto" },
  { href: workspaceHref("stocks"), label: "Stocks", icon: PrivateMarketsIcon, section: "stocks" },
];
const appNavigation = [overviewNavigation, walletNavigation, clientNavigation, approvalsNavigation, activityNavigation, ...marketNavigation];
const mobileNavigation = [overviewNavigation, ...marketNavigation, clientNavigation];

function Brand() {
  return <Link href="/" className="brand" aria-label="Patok home">
    <Image className="brand-mark" src="/icon.png" alt="" width={32} height={32} />
    <span>Patok</span>
  </Link>;
}

type Theme = "dark" | "light";

function ThemeToggle({ theme, toggle }: { theme: Theme; toggle: () => void }) {
  const label = theme === "dark" ? "Light mode" : "Dark mode";
  return <button type="button" className="theme-toggle" onClick={toggle} aria-label={label} title={label}>
    {theme === "dark" ? <SunIcon className="nav-icon" /> : <MoonIcon className="nav-icon" />}
    <span className="theme-toggle-label">{label}</span>
  </button>;
}

function AccountButton({ onSignOut }: { onSignOut: () => void }) {
  const { ready, authenticated, address, logout } = useWalletSession();
  const disclosure = useRef<HTMLDetailsElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    function dismiss(event: PointerEvent) {
      if (disclosure.current && !disclosure.current.contains(event.target as Node)) disclosure.current.open = false;
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape" && disclosure.current?.open) {
        disclosure.current.open = false;
        disclosure.current.querySelector("summary")?.focus();
      }
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, []);

  if (!ready) return <span className="privy-account-trigger" role="status">Loading account…</span>;
  if (!authenticated) return <Link className="privy-account-trigger" href="/apps" aria-label="Sign in">
    <WalletIcon className="nav-icon" /><span className="privy-account-label">Sign in</span>
  </Link>;

  const account = address ? `${address.slice(0, 4)}…${address.slice(-4)}` : "Patok account";

  async function signOut() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await logout();
      onSignOut();
    } catch {
      setError("Could not sign out. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="privy-account" ref={disclosure}>
      <summary className="privy-account-trigger" aria-label="Account options">
        <span className="privy-account-avatar" aria-hidden="true"><WalletIcon className="nav-icon" /></span>
        <span className="privy-account-label">{account}</span>
        <svg className="privy-account-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
      </summary>
      <div className="privy-account-panel">
        {address && <p className="privy-account-wallet"><WalletIcon /> {`${address.slice(0, 4)}…${address.slice(-4)}`}</p>}
        <Link href="/apps/wallet" className="privy-account-option" onClick={() => { if (disclosure.current) disclosure.current.open = false; }}>
          <WalletIcon /> View wallet
        </Link>
        <button type="button" className="privy-account-option" disabled={busy} onClick={() => void signOut()}>
          {busy ? "Signing out…" : "Sign out"}
        </button>
        {error && <p role="alert" className="wallet-error">{error}</p>}
      </div>
    </details>
  );
}

export function WorkspaceShell({ children, tab, onSignOut }: {
  children: ReactNode;
  tab: WorkspaceTab;
  onSignOut: () => void;
}) {
  const [theme, setTheme] = useState<Theme>("dark");
  const activeSection = tab === "review" || tab === "receipts" ? "approvals" : tab === "market" ? "crypto" : tab;

  useEffect(() => {
    let stored: string | null = null;
    try { stored = localStorage.getItem("patok-theme"); } catch { /* Storage can be unavailable. */ }
    const next = stored === "light" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    setTheme(next);
  }, []);

  function toggleTheme() {
    const next = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("patok-theme", next); } catch { /* Storage can be unavailable. */ }
    setTheme(next);
  }

  return (
    <div className="app-shell" data-workspace-tab={tab}>
      <a href="#main" className="skip-link">Skip to content</a>
      <aside className="app-sidebar">
        <Brand />
        <ThemeToggle theme={theme} toggle={toggleTheme} />
        <nav aria-label="App navigation" className="sidebar-nav">
          {appNavigation.map(({ href, label, icon: Icon, section }) => {
            const active = activeSection === section;
            return (
              <Link key={href} href={href} aria-label={label} aria-current={active ? "page" : undefined} className={active ? "sidebar-link sidebar-link-active" : "sidebar-link"}>
                <Icon className="nav-icon" />
                <span>{label}</span>
              </Link>
            );
          })}
        </nav>
        <div className="sidebar-assurance">
          <ShieldIcon className="nav-icon" />
          <div><strong>Your wallet</strong><span>You approve wallet actions.</span></div>
        </div>
        <div className="sidebar-wallet"><AccountButton onSignOut={onSignOut} /></div>
      </aside>

      <header className="mobile-app-header">
        <Brand />
        <div className="mobile-header-actions"><ThemeToggle theme={theme} toggle={toggleTheme} /><AccountButton onSignOut={onSignOut} /></div>
      </header>

      <main id="main" className="app-main" tabIndex={-1}>{children}</main>

      <nav className="mobile-bottom-nav mobile-bottom-nav-five" aria-label="Mobile app navigation">
        {mobileNavigation.map(({ href, label, icon: Icon, section }) => {
          const active = activeSection === section;
          return (
            <Link key={href} href={href} aria-label={label} aria-current={active ? "page" : undefined} className={active ? "mobile-nav-link mobile-nav-link-active" : "mobile-nav-link"}>
              <Icon className="nav-icon" />
              <span>{label}</span>
            </Link>
          );
        })}
        <details className="mobile-nav-more" key={tab}>
          <summary className={activeSection === "wallet" || activeSection === "approvals" || activeSection === "activity" ? "mobile-nav-link mobile-nav-link-active" : "mobile-nav-link"} aria-label="More pages"><MoreIcon className="nav-icon" /><span>More</span></summary>
          <div className="mobile-nav-menu">
            {[walletNavigation, approvalsNavigation, activityNavigation].map(({ href, label, section }) => <Link key={href} href={href} aria-current={activeSection === section ? "page" : undefined}>{label}</Link>)}
          </div>
        </details>
      </nav>
    </div>
  );
}
