import type { NextConfig } from "next";

const backendOrigin = (
  process.env.LIYIELD_API_PROXY_TARGET?.trim() ||
  process.env.NEXT_PUBLIC_API_BASE?.trim() ||
  "http://127.0.0.1:8787"
).replace(/\/+$/g, "");

const nextConfig: NextConfig = {
  allowedDevOrigins: ["127.0.0.1", "www.liyield.xyz"],
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${backendOrigin}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
