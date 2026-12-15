import { jsonError, jsonOk, readJsonBody } from "@/lib/server/http";
import { createReview } from "@/lib/server/review-service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const body = await readJsonBody(request);
    const review = await createReview(body);
    return jsonOk(review, 201);
  } catch (err) {
    return jsonError(err);
  }
}
