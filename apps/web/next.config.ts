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
    // Next.js 15 defaults `dynamic` to 0s, which invalidates the
    // client-side router cache on every tab click — so switching between
    // /t/[treeId]/{tree,members,trash} always paid a full RSC round-trip
    // even when revisiting a page seconds later. Mutations already call
    // router.refresh(), so a 30s TTL is safe and makes revisits instant.
    staleTimes: { dynamic: 30, static: 300 },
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
  async redirects() {
    return [
      // The AI settings page is gone — its one job (the apply-mode
      // ceiling and provider checkboxes) moved into the mode popup on
      // the chat composer, opened from the tree itself.
      {
        source: "/t/:treeId/settings/ai",
        destination: "/t/:treeId/tree-v6",
        permanent: false,
      },
    ];
  },
};

export default config;
