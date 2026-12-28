import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  skipTrailingSlashRedirect: true,
  // An explicit empty base selects proof-only (and the bake build).
  turbopack: {
    resolveAlias: process.env.PRINT_ATOM_BASE === "" ? Object.fromEntries(
      ["atoms", "atoms-home", "atoms-emails", "atoms-cache"].map(sheet =>
        ["@/components/print/" + sheet + ".css", "./components/print/widths.css"])
    ) : {},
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
