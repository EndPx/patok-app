import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  return NextResponse.json(
    { ok: true, service: "patok", mode: "read-only", now: new Date().toISOString() },
    { headers: { "cache-control": "no-store" } },
  );
}
