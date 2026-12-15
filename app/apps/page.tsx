import { parseCryptoCoinParam, parseWorkspaceTab } from "@/lib/domain/workspace-tabs";
import { assetSymbolSchema, rangeSchema } from "@/lib/domain/schemas";
import { Cockpit } from "./cockpit";

export default async function Apps({ searchParams }: {
  searchParams: Promise<{
    asset?: string;
    range?: string;
    review?: string;
    tab?: string;
    coin?: string;
  }>;
}) {
  const params = await searchParams;
  return <Cockpit
    initialAsset={assetSymbolSchema.catch("SOL").parse(params.asset)}
    initialRange={rangeSchema.catch("24h").parse(params.range)}
    initialReview={typeof params.review === "string" ? params.review : undefined}
    initialTab={parseWorkspaceTab({
      tab: typeof params.tab === "string" ? params.tab : undefined,
      asset: typeof params.asset === "string" ? params.asset : undefined,
      range: typeof params.range === "string" ? params.range : undefined,
      review: typeof params.review === "string" ? params.review : undefined,
    })}
    initialCoin={parseCryptoCoinParam(params.coin)}
  />;
}
