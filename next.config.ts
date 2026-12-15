import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  outputFileTracingIncludes: { "/mcp": ["./dist/patok-mcp-app.html"], "/api/mcp": ["./dist/patok-mcp-app.html"] },
};

export default nextConfig;
