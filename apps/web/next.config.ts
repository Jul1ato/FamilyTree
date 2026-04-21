import type { NextConfig } from "next";

// Next.js reads .env.local from the app root. We keep env at the repo root
// (shared with the importer), so tell Next to look one level up.
const config: NextConfig = {
  reactStrictMode: true,
  eslint: { ignoreDuringBuilds: true },
  experimental: {
    // Makes it easier to reference server-only code without accidentally
    // bundling it for the browser.
    // .hzb uploads can be several MB; the demo file is ~6 MB.
    serverActions: { bodySizeLimit: "20mb" },
  },
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "*.supabase.co",
        pathname: "/storage/v1/object/public/**",
      },
    ],
  },
};

export default config;
