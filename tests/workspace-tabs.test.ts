import { describe, expect, it } from "vitest";
import {
  parseCryptoCoinParam,
  parseWorkspaceTab,
  workspaceHref,
} from "../lib/domain/workspace-tabs";

describe("workspace tabs", () => {
  it("maps sidebar tabs, legacy review links, and defaults", () => {
    expect(parseWorkspaceTab({ tab: "wallet" })).toBe("wallet");
    expect(parseWorkspaceTab({ tab: "approvals" })).toBe("approvals");
    expect(parseWorkspaceTab({ tab: "activity" })).toBe("activity");
    expect(parseWorkspaceTab({ tab: "crypto" })).toBe("crypto");
    expect(parseWorkspaceTab({ tab: "stocks" })).toBe("stocks");
    expect(parseWorkspaceTab({ tab: "review" })).toBe("review");
    expect(parseWorkspaceTab({ review: "rev_123" })).toBe("review");
    expect(parseWorkspaceTab({ asset: "SOL" })).toBe("market");
    expect(parseWorkspaceTab({ range: "7d" })).toBe("market");
    expect(parseWorkspaceTab({})).toBe("overview");
    expect(parseWorkspaceTab({ tab: "unknown" })).toBe("overview");
  });

  it("builds deep links and rejects malformed coin ids", () => {
    expect(workspaceHref("overview")).toBe("/apps");
    expect(workspaceHref("crypto", { coin: "bitcoin" })).toBe("/apps?tab=crypto&coin=bitcoin");
    expect(workspaceHref("crypto")).toBe("/apps?tab=crypto");
    expect(workspaceHref("market", { asset: "SOL", range: "24h" })).toBe(
      "/apps?tab=market&asset=SOL&range=24h",
    );
    expect(parseCryptoCoinParam(" Bitcoin ")).toBe("bitcoin");
    expect(parseCryptoCoinParam("../bitcoin")).toBeNull();
    expect(parseCryptoCoinParam("")).toBeNull();
    expect(parseCryptoCoinParam(123)).toBeNull();
  });
});
