import type { NextConfig } from "next";

const configuredProxyTarget = process.env.LIYIELD_API_PROXY_TARGET?.trim();
const backendOrigin = configuredProxyTarget ? configuredProxyTarget.replace(/\/+$/g, "") : "";

const nextConfig: NextConfig = {
  allowedDevOrigins: ["127.0.0.1", "www.liyield.xyz"],
  async rewrites() {
    if (!backendOrigin) {
      return [];
    }

    return [
      {
        source: "/api/:path*",
        destination: `${backendOrigin}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
