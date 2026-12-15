import { jsonError, jsonOk, readJsonBody } from "@/lib/server/http";
import { refreshReviewQuote } from "@/lib/server/review-service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

/** Refresh with the same pair, amount and policy. Creates a comparable revision. */
export async function POST(request: Request, context: RouteContext) {
  try {
    const { id } = await context.params;
    const body = (await readJsonBody(request)) as { minOutAtomic?: unknown };
    const review = await refreshReviewQuote(id, {
      ...(typeof body.minOutAtomic === "string" ? { minOutAtomic: body.minOutAtomic } : {}),
    });
    return jsonOk(review, 201);
  } catch (err) {
    return jsonError(err);
  }
}
