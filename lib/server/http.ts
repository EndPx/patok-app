import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { ProviderError } from "@/lib/providers/http";
import { ReviewNotFoundError } from "@/lib/server/review-service";

export type ApiErrorBody = {
  error: { code: string; message: string; issues?: unknown };
  traceId: string;
};

export function traceId(): string {
  return `tr_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export function jsonOk<T>(data: T, status = 200): NextResponse {
  return NextResponse.json(data, {
    status,
    headers: { "cache-control": "no-store", "x-patok-mode": "read-only" },
  });
}

export function jsonError(err: unknown, fallbackMessage = "Internal server error."): NextResponse {
  const trace = traceId();
  let status = 500;
  let code = "INTERNAL_ERROR";
  let message = fallbackMessage;
  let issues: unknown;
  if (err instanceof ZodError) {
    status = 400;
    code = "INVALID_INPUT";
    message = "Invalid input.";
    issues = err.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
  } else if (err instanceof ReviewNotFoundError) {
    status = 404;
    code = "REVIEW_NOT_FOUND";
    message = err.message;
  } else if (err instanceof ProviderError) {
    status = 503;
    code = "PROVIDER_UNAVAILABLE";
    message = err.message;
  } else if (err instanceof SyntaxError) {
    status = 400;
    code = "INVALID_JSON";
    message = "Invalid JSON body.";
  }
  const body: ApiErrorBody = { error: { code, message, ...(issues ? { issues } : {}) }, traceId: trace };
  return NextResponse.json(body, {
    status,
    headers: { "cache-control": "no-store", "x-patok-mode": "read-only" },
  });
}

export async function readJsonBody(request: Request): Promise<unknown> {
  const text = await request.text();
  if (!text.trim()) return {};
  return JSON.parse(text) as unknown;
}
