import { jsonError, jsonOk } from "@/lib/server/http";
import { getReview } from "@/lib/server/review-service";
import { buildReviewOpenUiProgram } from "@/lib/openui/program";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

async function respond(id: string) {
  try {
    const review = getReview(id);
    return jsonOk(buildReviewOpenUiProgram(review));
  } catch (err) {
    return jsonError(err);
  }
}

export async function GET(_request: Request, context: RouteContext) {
  const { id } = await context.params;
  return respond(id);
}

export async function POST(_request: Request, context: RouteContext) {
  const { id } = await context.params;
  return respond(id);
}
