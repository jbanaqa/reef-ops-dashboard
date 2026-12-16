import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Leave space for the multipart fields above a full 10 MiB permit.
  experimental: { proxyClientMaxBodySize: 10 * 1024 * 1024 + 65536 },
  outputFileTracingIncludes: {
    "/api/marketing": ["./shopify/reef-marketing-custom-pixel.js"],
    "/api/marketing/black-friday-assets/*": ["./public/reef-black-friday/*"],
    "/api/marketing/reefmas-assets/*": ["./public/reefmas/*"],
    "/api/marketing/macro-holiday-assets/*": ["./public/macro-holiday/*"],
  },
};

export default nextConfig;
