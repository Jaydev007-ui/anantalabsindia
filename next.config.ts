import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false,
  typescript: {
    ignoreBuildErrors: true,
  },
  async rewrites() {
    return {
      beforeFiles: [
        {
          source: "/",
          has: [
            {
              type: "host",
              value: "chetak.anantalabsindia.org",
            },
          ],
          destination: "/chetak",
        },
      ],
    };
  },
};

export default nextConfig;
