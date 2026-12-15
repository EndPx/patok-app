import { build } from "esbuild";
import { mkdir, readFile, writeFile } from "node:fs/promises";

const result = await build({
  entryPoints: ["components/openui/patok-mcp-app.tsx"],
  bundle: true,
  define: { "process.env.NODE_ENV": '"production"' },
  format: "iife",
  minify: true,
  target: "es2022",
  write: false,
});
const css = await readFile("components/openui/patok-mcp-app.css", "utf8");
const javascript = result.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
await mkdir("dist", { recursive: true });
await writeFile(
  "dist/patok-mcp-app.html",
  "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\">" +
    "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">" +
    "<title>Patok</title><style>" + css + "</style></head><body>" +
    "<div id=\"root\"></div><script>" + javascript + "</script></body></html>",
);
