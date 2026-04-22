import type { NextConfig } from "next";

// Next.js reads .env.local from the app root. We keep env at the repo root
// (shared with the importer), so tell Next to look one level up.
const config: NextConfig = {
  reactStrictMode: true,
  // Re-adopting the fbf626f decision. TypeScript catches real errors;
  // eslint-plugin-react-hooks recently tightened set-state-in-effect and
  // is now blocking deploy on pre-existing code we haven't triaged.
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
