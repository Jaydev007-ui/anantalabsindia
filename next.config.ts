import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false,
  images: {
    unoptimized: true,
  },
  typescript: {
    ignoreBuildErrors: true,
  },
  async redirects() {
    return [
      {
        source: "/chetak",
        has: [
          {
            type: "host",
            value: "anantalabsindia.org",
          },
        ],
        destination: "https://chetak.anantalabsindia.org/",
        statusCode: 301,
      },
      {
        source: "/chetak",
        has: [
          {
            type: "host",
            value: "www.anantalabsindia.org",
          },
        ],
        destination: "https://chetak.anantalabsindia.org/",
        statusCode: 301,
      },
    ];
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
        {
          source: "/robots.txt",
          has: [
            {
              type: "host",
              value: "chetak.anantalabsindia.org",
            },
          ],
          destination: "/chetak/robots.txt",
        },
        {
          source: "/sitemap.xml",
          has: [
            {
              type: "host",
              value: "chetak.anantalabsindia.org",
            },
          ],
          destination: "/chetak/sitemap.xml",
        },
        {
          source: "/favicon.ico",
          has: [
            {
              type: "host",
              value: "chetak.anantalabsindia.org",
            },
          ],
          destination: "/chetak/favicon.ico",
        },
        {
          source: "/google5b1e7843f162666e.html",
          has: [
            {
              type: "host",
              value: "chetak.anantalabsindia.org",
            },
          ],
          destination: "/chetak/google5b1e7843f162666e.html",
        },
      ],
    };
  },
};

export default nextConfig;
