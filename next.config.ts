import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  skipTrailingSlashRedirect: true,
  async rewrites() {
    return [
      { source: "/case/emails/charts/Asfta/11/", destination: "/case/emails/charts/Asfta/11/index.html" },
      { source: "/case/emails/charts/OYtBw/9/", destination: "/case/emails/charts/OYtBw/9/index.html" },
      { source: "/case/emails/charts/PzUBC/11/", destination: "/case/emails/charts/PzUBC/11/index.html" },
    ];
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
