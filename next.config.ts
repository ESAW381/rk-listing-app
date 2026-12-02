import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    // batch docs embed a reference photo per SKU and can be 30+ MB
    serverActions: { bodySizeLimit: "100mb" },
  },
  serverExternalPackages: ["sharp"],
  // ship the Apps Script source with the serverless function that serves it
  outputFileTracingIncludes: { "/api/bridge-script": ["./drive-bridge/Code.gs"], "/api/ext/download": ["./extension/**/*"] },
};

export default nextConfig;
