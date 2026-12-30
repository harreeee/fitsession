import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Old URLs that were merged or removed keep working for staff bookmarks.
  async redirects() {
    return [
      { source: "/client/feedback", destination: "/feedback", permanent: false },
      { source: "/admin/nutrition", destination: "/nutrition", permanent: false },
      { source: "/admin/check-in", destination: "/admin/surveys?tab=checkin", permanent: false },
      { source: "/admin/marketing", destination: "/admin/leads", permanent: false },
      { source: "/admin/import-clients", destination: "/admin/clients", permanent: false },
    ];
  },
};

export default nextConfig;
