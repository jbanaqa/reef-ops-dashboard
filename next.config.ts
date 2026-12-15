import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  outputFileTracingIncludes: {
    "/api/marketing": ["./shopify/reef-marketing-custom-pixel.js"],
    "/api/marketing/black-friday-assets/*": ["./public/reef-black-friday/*"],
    "/api/marketing/reefmas-assets/*": ["./public/reefmas/*"],
    "/api/marketing/macro-holiday-assets/*": ["./public/macro-holiday/*"],
  },
};

export default nextConfig;
