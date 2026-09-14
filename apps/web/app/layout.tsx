import type { Metadata, Viewport } from "next";
import { SessionCacheBoundary } from "@/lib/query/provider";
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
        <LocaleProvider initialLocale={locale}><SessionCacheBoundary /><PresenceTracker />{children}</LocaleProvider>
      </body>
    </html>
  );
}
