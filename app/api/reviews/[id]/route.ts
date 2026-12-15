import { jsonError, jsonOk, readJsonBody } from "@/lib/server/http";
import { getReview, refreshReviewQuote } from "@/lib/server/review-service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_request: Request, context: RouteContext) {
  try {
    const { id } = await context.params;
    return jsonOk(getReview(id));
  } catch (err) {
    return jsonError(err);
  }
}

/**
 * Explicit instruction change. The minimum is replaced and a fresh quote is
 * fetched as a new revision; earlier revisions remain readable.
 */
export async function PATCH(request: Request, context: RouteContext) {
  try {
    const { id } = await context.params;
    const body = (await readJsonBody(request)) as { minOutAtomic?: unknown };
    const review = await refreshReviewQuote(id, { minOutAtomic: body.minOutAtomic as string });
    return jsonOk(review);
  } catch (err) {
    return jsonError(err);
  }
}
