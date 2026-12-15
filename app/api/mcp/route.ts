import { getOAuthConfig, verifyWorkosBearer } from "@/lib/server/agent-oauth-claims";
import { authorizeUse } from "@/lib/server/agent-oauth-store";
import { POST as publicMcpPost } from "../../mcp/route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

const METHOD_NOT_ALLOWED = {
  jsonrpc: "2.0",
  error: {
    code: -32000,
    message: "Stateless Streamable HTTP endpoint. Use POST /mcp for JSON-RPC.",
  },
  id: null,
};

function json(
  body: unknown,
  status = 200,
  headers?: Record<string, string>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
    },
  });
}

function unauthorized(config: { origin: string }): Response {
  const metadata = `${config.origin.replace(/\/$/, "")}/.well-known/oauth-protected-resource/api/mcp`;
  return json(
    { error: "Unauthorized." },
    401,
    { "www-authenticate": `Bearer resource_metadata="${metadata}"` }
  );
}

function unavailable(): Response {
  return json({ error: "Authorization is temporarily unavailable." }, 503);
}

async function resolveOwner(
  subject: string,
  config: { workosKey: string }
): Promise<string | null> {
  if (subject.startsWith("did:privy:")) {
    return subject;
  }

  let response: Response;
  try {
    response = await fetch(
      `https://api.workos.com/user_management/users/${encodeURIComponent(subject)}`,
      {
        method: "GET",
        headers: {
          authorization: `Bearer ${config.workosKey}`,
          accept: "application/json",
        },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
      }
    );
  } catch {
    return null;
  }

  if (!response.ok) {
    return null;
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return null;
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return null;
  }
  const user = body as Record<string, unknown>;
  if (user.id !== subject) {
    return null;
  }
  if (typeof user.external_id !== "string" || !user.external_id.startsWith("did:privy:")) {
    return null;
  }
  return user.external_id;
}

function containsToolCall(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some(containsToolCall);
  }
  if (!value || typeof value !== "object") {
    return false;
  }
  return (value as Record<string, unknown>).method === "tools/call";
}

export async function GET(request: Request): Promise<Response> {
  const config = getOAuthConfig();
  if (!config) {
    return json({ error: "Agent access is not configured." }, 503);
  }

  let claims: Awaited<ReturnType<typeof verifyWorkosBearer>> = null;
  try {
    claims = await verifyWorkosBearer(request, config);
  } catch {
    claims = null;
  }
  if (!claims) {
    return unauthorized(config);
  }

  const ownerSub = await resolveOwner(claims.subject, config);
  if (!ownerSub) {
    return unauthorized(config);
  }

  let allowed = false;
  try {
    allowed = await authorizeUse(config, {
      grantId: claims.grantId,
      ownerSub,
      clientId: claims.clientId,
      sessionId: claims.sessionId,
      name: claims.name,
      expiresAt: claims.expiresAt,
      issuedAt: claims.issuedAt,
      toolCall: false,
    });
  } catch {
    return unavailable();
  }
  if (!allowed) {
    return json({ error: "This connection is not authorized." }, 403);
  }

  return json(METHOD_NOT_ALLOWED, 405, { allow: "POST" });
}

export async function POST(request: Request): Promise<Response> {
  const config = getOAuthConfig();
  if (!config) {
    return json({ error: "Agent access is not configured." }, 503);
  }

  let claims: Awaited<ReturnType<typeof verifyWorkosBearer>> = null;
  try {
    claims = await verifyWorkosBearer(request, config);
  } catch {
    claims = null;
  }
  if (!claims) {
    return unauthorized(config);
  }

  const ownerSub = await resolveOwner(claims.subject, config);
  if (!ownerSub) {
    return unauthorized(config);
  }

  let bodyText: string;
  try {
    bodyText = await request.text();
  } catch {
    return json({ error: "Invalid request body." }, 400);
  }

  let toolCall = false;
  try {
    const parsed = JSON.parse(bodyText);
    toolCall = containsToolCall(parsed);
  } catch {
    toolCall = false;
  }

  let allowed = false;
  try {
    allowed = await authorizeUse(config, {
      grantId: claims.grantId,
      ownerSub,
      clientId: claims.clientId,
      sessionId: claims.sessionId,
      name: claims.name,
      expiresAt: claims.expiresAt,
      issuedAt: claims.issuedAt,
      toolCall,
    });
  } catch {
    return unavailable();
  }
  if (!allowed) {
    return json({ error: "This connection is not authorized." }, 403);
  }

  const headers = new Headers(request.headers);
  headers.delete("authorization");
  headers.delete("content-length");

  const forwarded = new Request(request.url, {
    method: "POST",
    headers,
    body: bodyText,
  });

  return publicMcpPost(forwarded);
}
