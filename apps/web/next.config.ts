import type { NextConfig } from "next";

const configuredApiBase = process.env.NEXT_PUBLIC_API_BASE?.trim() ?? "";
const apiProxyOrigin = configuredApiBase
  .replace(/\/+$/g, "")
  .replace(/\/api$/g, "");

const nextConfig: NextConfig = {
  allowedDevOrigins: ["127.0.0.1", "www.liyield.xyz"],
  async rewrites() {
    if (!apiProxyOrigin) {
      return [];
    }

    return [
      {
        source: "/api/:path*",
        destination: `${apiProxyOrigin}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
