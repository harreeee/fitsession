import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Old URLs that were merged or removed keep working for staff bookmarks.
  async redirects() {
    return [
      { source: "/admin/nutrition", destination: "/nutrition", permanent: false },
    ];
  },
};

export default nextConfig;
