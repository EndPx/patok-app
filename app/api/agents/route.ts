import { getOAuthConfig, verifyPrivyBearer } from "@/lib/server/agent-oauth-claims";
import { listConnections, revokeConnection } from "@/lib/server/agent-oauth-store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

export async function GET(request: Request): Promise<Response> {
  const config = getOAuthConfig();

  if (!request.headers.has("authorization")) {
    return json({ enabled: Boolean(config), connections: [] });
  }

  if (!config) {
    return json({ error: "Agent access is not configured." }, 503);
  }

  let ownerSub: string | null = null;
  try {
    ownerSub = await verifyPrivyBearer(request, config);
  } catch {
    ownerSub = null;
  }
  if (!ownerSub) {
    return json({ error: "Sign in required." }, 401);
  }

  try {
    const connections = await listConnections(config, ownerSub);
    return json({ enabled: true, connections });
  } catch {
    return json({ error: "Connections are temporarily unavailable." }, 503);
  }
}

export async function DELETE(request: Request): Promise<Response> {
  const config = getOAuthConfig();
  if (!config) {
    return json({ error: "Agent access is not configured." }, 503);
  }

  if (request.headers.get("origin") !== config.origin) {
    return json({ error: "Request origin is not allowed." }, 403);
  }

  let ownerSub: string | null = null;
  try {
    ownerSub = await verifyPrivyBearer(request, config);
  } catch {
    ownerSub = null;
  }
  if (!ownerSub) {
    return json({ error: "Sign in required." }, 401);
  }

  const id = new URL(request.url).searchParams.get("id");
  if (!id || !UUID_RE.test(id)) {
    return json({ error: "A valid connection id is required." }, 400);
  }

  try {
    const revoked = await revokeConnection(config, ownerSub, id);
    if (!revoked) {
      return json({ error: "Connection not found." }, 404);
    }
    return json({ revoked: true });
  } catch {
    return json({ error: "Connections are temporarily unavailable." }, 503);
  }
}
