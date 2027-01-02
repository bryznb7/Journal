import type { NextConfig } from "next";

const config: NextConfig = {
  output: "standalone",
  experimental: { staleTimes: { static: 3600 } },
  turbopack: { root: process.cwd() },
  async redirects() {
    return [
      { source: "/account", destination: "/settings", permanent: false },
      { source: "/account/manage/:path*", destination: "/settings", permanent: false }
    ];
  },
};

export default config;
