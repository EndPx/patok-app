import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerAppResource, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";

export const patokResourceUris = [
  "ui://patok/openui-v5.html",
  "ui://patok/openui-v4.html",
  "ui://patok/openui-v3.html",
  "ui://patok/openui-v2.html",
] as const;

const resourceUri = patokResourceUris[0];

export const patokAppMeta = {
  ui: { resourceUri },
};

export function registerPatokAppResource(server: McpServer, baseUrl: string) {
  for (const uri of patokResourceUris) {
    registerAppResource(
      server, "Patok dashboard and market cards", uri, { mimeType: RESOURCE_MIME_TYPE },
      async () => ({
        contents: [{
          uri,
          mimeType: RESOURCE_MIME_TYPE,
          _meta: { ui: { domain: baseUrl, prefersBorder: true } },
          text: await readFile(join(process.cwd(), "dist/patok-mcp-app.html"), "utf8"),
        }],
      }),
    );
  }
}
