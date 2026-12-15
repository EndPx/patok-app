import { assetSymbolSchema, rangeSchema } from "@/lib/domain/schemas";
import { Cockpit } from "./cockpit";

export default async function Apps({ searchParams }: {
  searchParams: Promise<{ asset?: string; range?: string; review?: string; tab?: string }>;
}) {
  const params = await searchParams;
  const initialTab = params.tab === "review" || params.tab === "receipts" || params.tab === "agents"
    ? params.tab
    : params.tab === "market" || params.asset || params.range ? "market" : "overview";
  return <Cockpit initialAsset={assetSymbolSchema.catch("SOL").parse(params.asset)}
    initialRange={rangeSchema.catch("24h").parse(params.range)}
    initialReview={typeof params.review === "string" ? params.review : undefined}
    initialTab={initialTab} />;
}
