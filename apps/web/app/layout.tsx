import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import "./globals.css";
import { getLocale, getT } from "@/lib/i18n/server";
import { PresenceTracker } from "@/components/members/PresenceTracker";
import { LocaleProvider } from "@/lib/i18n/context";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return {
    title: t("appName"),
    description: t("appDescription"),
  };
}

// No maximumScale/userScalable here on purpose: pinch-magnify must keep
// working for accessibility. iOS's zoom-on-focus is prevented the correct
// way instead — every input renders at 16px on small screens (globals.css).
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Lets the app paint under the iPhone notch/home indicator; without it
  // env(safe-area-inset-*) is always 0 and the pt-safe/pb-safe utilities
  // in globals.css do nothing.
  viewportFit: "cover",
  themeColor: "#fafafa",
  // Android: the on-screen keyboard shrinks the layout viewport, so dvh
  // sizing keeps bottom-anchored inputs (AI chat) visible. iOS ignores it.
  interactiveWidget: "resizes-content",
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const locale = await getLocale();
  // Per-request CSP nonce from middleware — required for the inline
  // speculation-rules script below under the production nonce-based CSP.
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  // Resource hints — avatars, the payload route, and session refresh
  // all hit the Supabase host. Preconnecting shaves the DNS + TLS round
  // trip off the first request (~100–300ms on cold visits). React 19
  // hoists <link> tags to <head> automatically.
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  return (
    <html lang={locale}>
      <body className="min-h-dvh bg-neutral-50 text-neutral-900 antialiased">
        {supabaseUrl ? (
          <>
            <link rel="preconnect" href={supabaseUrl} crossOrigin="anonymous" />
            <link rel="dns-prefetch" href={supabaseUrl} />
          </>
        ) : null}
        {/* Speculation Rules — Chrome prerenders /t/* links on hover so
            the heavy tree page (payload fetch, worker boot, IDB warm-up)
            is already live by the time the user clicks. `moderate`
            eagerness gates on ~200ms hover and Chrome caps concurrent
            moderate prerenders to 2, so it's bounded. Other engines
            ignore the tag; Link prefetch still covers them. Signout is
            a POST form action so prerender never targets it. */}
        <script
          type="speculationrules"
          nonce={nonce}
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              prerender: [
                {
                  source: "document",
                  where: { href_matches: "/t/*" },
                  eagerness: "moderate",
                },
              ],
            }),
          }}
        />
        <LocaleProvider initialLocale={locale}><PresenceTracker />{children}</LocaleProvider>
      </body>
    </html>
  );
}
