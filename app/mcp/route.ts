import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { buildPatokMcpServer } from "@/lib/server/mcp-server";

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

function methodNotAllowed(): Response {
  return new Response(JSON.stringify(METHOD_NOT_ALLOWED), {
    status: 405,
    headers: { "content-type": "application/json", allow: "POST" },
  });
}

export async function POST(request: Request): Promise<Response> {
  const server = buildPatokMcpServer((process.env.PATOK_ORIGIN ?? new URL(request.url).origin).replace(/\/$/, ""));
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  try {
    return await transport.handleRequest(request);
  } finally {
    // Stateless: close the per-request server when the response stream ends.
    void server.close().catch(() => undefined);
  }
}

export async function GET(): Promise<Response> {
  return methodNotAllowed();
}

export async function DELETE(): Promise<Response> {
  return methodNotAllowed();
}
