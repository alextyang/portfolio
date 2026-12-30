import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  distDir: process.env.NEXT_DIST_DIR || ".next",
  skipTrailingSlashRedirect: true,
  // An explicit empty base selects proof-only (and the bake build).
  turbopack: {
    resolveAlias: {
      ...(process.env.PRINT_ATOM_BASE === "" ? Object.fromEntries(
        ["atoms", "atoms-home", "atoms-emails", "atoms-cache"].map(sheet =>
          ["@/components/print/" + sheet + ".css", "./components/print/widths.css"])
      ) : {}),
      ...(process.env.NEXT_PUBLIC_EDIT !== "1" ? {
        "@/components/edit/EditLayer": "./components/edit/noop.ts",
        "@/components/edit/EditorWritingText": "./components/edit/noop.ts",
        "@/components/edit/boot": "./components/edit/noop.ts",
      } : {}),
    },
  },
  async headers() {
    return [
      {
        source: "/:path*",
        has: [{ type: "query", key: "dev", value: "on" }],
        headers: [
          {
            key: "Set-Cookie",
            value: "dev-panel=1; Path=/; Max-Age=34560000; Secure; SameSite=Lax",
          },
        ],
      },
      {
        source: "/:path*",
        has: [{ type: "query", key: "dev", value: "off" }],
        headers: [
          {
            key: "Set-Cookie",
            value: "dev-panel=; Path=/; Max-Age=0; Secure; SameSite=Lax",
          },
        ],
      },
    ];
  },
  async rewrites() {
    return [
      { source: "/portfolio/:code([A-Za-z0-9]{1,2})", destination: "/portfolio" },
      { source: "/portfolio/:code([A-Za-z0-9]{1,2})/", destination: "/portfolio" },
      { source: "/Portfolio/:code([A-Za-z0-9]{1,2})", destination: "/portfolio" },
      { source: "/Portfolio/:code([A-Za-z0-9]{1,2})/", destination: "/portfolio" },
      { source: "/Portfolio", destination: "/portfolio" },
    ];
  },
  async redirects() {
    return [
      {
        source: "/portfolio/",
        destination: "/portfolio",
        permanent: true,
      },
      {
        source: "/about/:path*",
        destination: "https://assets.alexya.ng/about/:path*",
        permanent: true,
      },
    ];
  },
};

export default nextConfig;
