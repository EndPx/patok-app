import { brokerageErrorResponse } from "@/lib/server/brokerage/errors";
import { handleGetTradeQuoteProof } from "@/lib/server/brokerage/handlers";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: RouteContext) {
  try {
    const { id } = await context.params;
    return await handleGetTradeQuoteProof(request, id);
  } catch (error) {
    return brokerageErrorResponse(error);
  }
}
