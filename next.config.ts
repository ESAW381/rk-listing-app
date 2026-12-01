import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    // batch docs embed a reference photo per SKU and can be 30+ MB
    serverActions: { bodySizeLimit: "100mb" },
  },
  serverExternalPackages: ["sharp"],
};

export default nextConfig;
