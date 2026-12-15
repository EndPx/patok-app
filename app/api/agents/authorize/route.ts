import {
  getOAuthConfig,
  verifyPrivyBearer,
  verifyPrivyEmail,
} from "@/lib/server/agent-oauth-claims";
import { approveGrant, reserveGrant } from "@/lib/server/agent-oauth-store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_BODY_BYTES = 1024;
const EXTERNAL_AUTH_ID_RE = /^[A-Za-z0-9._:-]{16,128}$/;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function isAllowedRedirectUri(uri: string, issuer: string): boolean {
  if (uri.includes("#")) return false;

  let parsed: URL;
  let issuerUrl: URL;
  try {
    parsed = new URL(uri);
    issuerUrl = new URL(issuer);
  } catch {
    return false;
  }

  if (parsed.protocol !== "https:" || issuerUrl.protocol !== "https:") {
    return false;
  }
  if (parsed.username !== "" || parsed.password !== "") {
    return false;
  }
  if (parsed.hash !== "") {
    return false;
  }
  return parsed.origin === issuerUrl.origin;
}

export async function POST(request: Request): Promise<Response> {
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

  let email: string | null = null;
  try {
    email = await verifyPrivyEmail(request, config, ownerSub);
  } catch {
    email = null;
  }
  if (!email) {
    return json({ error: "A verified email is required." }, 401);
  }

  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    const length = Number(contentLength);
    if (!Number.isFinite(length) || length < 0) {
      return json({ error: "Invalid request body." }, 400);
    }
    if (length > MAX_BODY_BYTES) {
      return json({ error: "Request body is too large." }, 413);
    }
  }

  let text: string;
  try {
    text = await request.text();
  } catch {
    return json({ error: "Invalid request body." }, 400);
  }
  if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) {
    return json({ error: "Request body is too large." }, 413);
  }

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(text);
  } catch {
    return json({ error: "Invalid request body." }, 400);
  }
  if (!parsedBody || typeof parsedBody !== "object" || Array.isArray(parsedBody)) {
    return json({ error: "Invalid request body." }, 400);
  }
  const body = parsedBody as Record<string, unknown>;
  const keys = Object.keys(body);
  if (
    keys.length !== 1 ||
    keys[0] !== "externalAuthId" ||
    typeof body.externalAuthId !== "string" ||
    !EXTERNAL_AUTH_ID_RE.test(body.externalAuthId)
  ) {
    return json({ error: "A valid external auth id is required." }, 400);
  }
  const externalAuthId = body.externalAuthId;

  let grantId: string | null = null;
  try {
    grantId = await reserveGrant(config, ownerSub, externalAuthId);
  } catch {
    grantId = null;
  }
  if (typeof grantId !== "string" || grantId.length === 0) {
    return json({ error: "Authorization is temporarily unavailable." }, 503);
  }

  let workosResponse: Response;
  try {
    workosResponse = await fetch("https://api.workos.com/authkit/oauth2/complete", {
      method: "POST",
      headers: {
        authorization: `Bearer ${config.workosKey}`,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        external_auth_id: externalAuthId,
        user: {
          id: ownerSub,
          email,
        },
        user_consent_options: [
          {
            claim: "urn:patok:grant",
            type: "enum",
            label: "Patok access",
            choices: [
              {
                value: grantId,
                label: "Read market data and review quotes",
              },
            ],
          },
        ],
      }),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return json({ error: "Authorization service is unavailable." }, 502);
  }

  if (!workosResponse.ok) {
    return json({ error: "Authorization service is unavailable." }, 502);
  }

  let workosBody: unknown;
  try {
    workosBody = await workosResponse.json();
  } catch {
    return json({ error: "Authorization service returned an invalid response." }, 502);
  }

  const redirectUri =
    workosBody && typeof workosBody === "object" && !Array.isArray(workosBody)
      ? (workosBody as Record<string, unknown>).redirect_uri
      : undefined;

  if (
    typeof redirectUri !== "string" ||
    redirectUri.length === 0 ||
    redirectUri.length > 4096 ||
    !isAllowedRedirectUri(redirectUri, config.issuer)
  ) {
    return json({ error: "Authorization redirect was not valid." }, 502);
  }

  try {
    await approveGrant(config, grantId, ownerSub);
  } catch {
    return json({ error: "Authorization could not be saved." }, 503);
  }

  return json({ redirectUri });
}
