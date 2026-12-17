import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  skipTrailingSlashRedirect: true,
  // Omit the responsive image index entirely on proof-only builds.
  turbopack: {
    resolveAlias: process.env.PRINT_ATOM_BASE ? {} : {
      "@/components/print/atoms.css": "./components/print/widths.css",
    },
  },
  async redirects() {
    return [
      {
        source: "/about/:path*",
        destination: "https://assets.alexya.ng/about/:path*",
        permanent: true,
      },
    ];
  },
};

export default nextConfig;
