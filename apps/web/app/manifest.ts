import type { MetadataRoute } from "next";

// Add-to-Home-Screen support. Served at /manifest.webmanifest by Next's
// metadata routes (app/icon.png and app/apple-icon.png are picked up
// the same way); the middleware allowlists the manifest path because
// install-time fetches carry no session.
//
// display "standalone": app-like launch on both platforms. The tree
// viewer's focus navigation is history-based (pushState/popstate), so
// on iOS — where standalone has no browser chrome — going back relies
// on the edge-swipe gesture, with the viewer's own BackTrail pill as
// the in-app fallback. If edge-swipe proves unreliable on-device, the
// documented fallback is switching this to "browser".
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Stamboom",
    short_name: "Stamboom",
    description: "Interactieve familie-stamboom",
    start_url: "/trees",
    display: "standalone",
    background_color: "#fafafa",
    theme_color: "#fafafa",
    icons: [
      {
        src: "/icon.png",
        sizes: "512x512",
        type: "image/png",
      },
      {
        src: "/apple-icon.png",
        sizes: "180x180",
        type: "image/png",
      },
    ],
  };
}
