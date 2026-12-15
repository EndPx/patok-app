"use client";

import { createContext, useContext, type ReactNode } from "react";
import { Activity, ArrowUpRight, ChartCandlestick, ChartNoAxesCombined, ClipboardList, Expand, History, LayoutDashboard, Wallet } from "lucide-react";
import { action, createLibrary, defineAction, defineComponent, useTriggerAction } from "@openuidev/react-lang";
import { z } from "zod/v4";

export const dashboardSections = ["market", "crypto", "stocks", "portfolio", "activity", "review", "wallet", "receipts"] as const;
export type DashboardSection = (typeof dashboardSections)[number];
export type DashboardPanel = Exclude<DashboardSection, "wallet" | "receipts">;
const icon = [LayoutDashboard, ChartCandlestick, ChartNoAxesCombined, Wallet, History, Activity, Wallet, ClipboardList];
const label = ["Dashboard", "Crypto", "Stocks", "Portfolio", "Activity", "Review quote", "Wallet", "Receipts"];

type DashboardContextValue = {
  active: DashboardPanel;
  main: ReactNode;
  sidebar: ReactNode;
  expand?: () => void;
  fullscreen: boolean;
};

export const DashboardContext = createContext<DashboardContextValue>({
  active: "market",
  main: null,
  sidebar: null,
  fullscreen: false,
});

const DashboardNavigate = defineAction({
  name: "DashboardNavigate",
  description: "Open a section of the Patok dashboard.",
  params: z.object({ section: z.enum(dashboardSections) }),
});

const Dashboard = defineComponent({
  name: "Dashboard",
  description: "Patok desktop dashboard with navigation, a workspace, and a watchlist.",
  props: z.object({
    market: action(),
    crypto: action(),
    stocks: action(),
    portfolio: action(),
    activity: action(),
    review: action(),
    wallet: action(),
    receipts: action(),
  }),
  component: ({ props }) => {
    const navigate = useTriggerAction();
    const { active, main, sidebar, expand, fullscreen } = useContext(DashboardContext);

    return (
      <section className="patok-dashboard" aria-label="Patok dashboard" data-openui-component="Dashboard">
        <aside className="dashboard-rail">
          <div className="dashboard-brand"><span aria-hidden="true">P</span><strong>Patok</strong></div>
          <nav aria-label="Dashboard sections">
            {dashboardSections.map((section, index) => {
              const Icon = icon[index];
              const opensPage = section === "wallet" || section === "receipts";
              return (
                <button key={section} type="button" aria-current={active === section ? "page" : undefined}
                  onClick={() => navigate(label[index], undefined, props[section])}>
                  <Icon aria-hidden="true" size={16} />
                  {label[index]}
                  {opensPage && <ArrowUpRight size={13} aria-hidden="true" className="dashboard-outbound" />}
                </button>
              );
            })}
          </nav>
        </aside>
        <div className="dashboard-content">
          <header className="dashboard-title">
            <h1>{active === "market" ? "Market overview" : label[dashboardSections.indexOf(active)]}</h1>
            {expand && <button className="mcp-button dashboard-expand" type="button" onClick={expand}>
              <Expand size={15} aria-hidden="true" /> {fullscreen ? "Exit full screen" : "Full screen"}
            </button>}
          </header>
          <div className="dashboard-columns">
            <div className="dashboard-main">{main}</div>
            {sidebar && <aside className="dashboard-watch" aria-label="Solana watchlist">{sidebar}</aside>}
          </div>
        </div>
      </section>
    );
  },
});

export const homeOpenUiLibrary = createLibrary({
  root: "Dashboard",
  components: [Dashboard],
  actions: [DashboardNavigate],
});
