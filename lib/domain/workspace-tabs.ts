export type WorkspaceTab =
  | "overview"
  | "wallet"
  | "agents"
  | "approvals"
  | "activity"
  | "crypto"
  | "stocks"
  | "market"
  | "review"
  | "receipts";

const SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,79}$/i;

export function parseWorkspaceTab(params: {
  tab?: string;
  asset?: string;
  range?: string;
  review?: string;
}): WorkspaceTab {
  if (params.review) return "review";
  switch (params.tab) {
    case "wallet":
      return "wallet";
    case "agents":
      return "agents";
    case "review":
      return "review";
    case "approvals":
      return "approvals";
    case "activity":
      return "activity";
    case "crypto":
      return "crypto";
    case "stocks":
      return "stocks";
    case "receipts":
      return "receipts";
    case "market":
      return "market";
    case "overview":
      return "overview";
    default:
      return params.asset || params.range ? "market" : "overview";
  }
}

export function parseCryptoCoinParam(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().toLowerCase();
  return SLUG_RE.test(trimmed) ? trimmed : null;
}

export function workspaceHref(
  tab: WorkspaceTab,
  options: { coin?: string | null; asset?: string; range?: string } = {},
): string {
  if (tab === "overview") return "/apps";
  const params = new URLSearchParams();
  params.set("tab", tab);
  if (tab === "crypto" && options.coin) params.set("coin", options.coin);
  if (tab === "market") {
    if (options.asset) params.set("asset", options.asset);
    if (options.range) params.set("range", options.range);
  }
  return `/apps?${params.toString()}`;
}
