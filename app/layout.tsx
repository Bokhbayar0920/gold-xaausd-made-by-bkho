import type { Metadata, Viewport } from "next";
import { Archivo, IBM_Plex_Mono } from "next/font/google";
import { AuthProvider } from "@/components/auth/AuthProvider";
import { LanguageProvider } from "@/components/i18n/LanguageProvider";
import { ServiceWorkerRegister } from "@/components/pwa/ServiceWorkerRegister";
import { SITE_DESCRIPTION, SITE_NAME, SITE_URL } from "@/lib/site";
import "./globals.css";
import { ResearchShell } from "@/components/ui/ResearchShell";

// Archivo is variable on weight and width; the verdict uses its expanded cut.
const archivo = Archivo({
  subsets: ["latin"],
  axes: ["wdth"],
  variable: "--font-archivo",
  display: "swap",
});

// Every price, percentage and ratio is set in Plex Mono.
const plexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-plex-mono",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  applicationName: SITE_NAME,
  title: "Gold Desk | XAU/USD market-structure analytics",
  description: SITE_DESCRIPTION,
  alternates: { canonical: "/" },
  openGraph: {
    type: "website",
    url: SITE_URL,
    siteName: SITE_NAME,
    title: "Gold Desk | XAU/USD market-structure analytics",
    description: SITE_DESCRIPTION,
    locale: "en_US",
    alternateLocale: ["mn_MN"],
  },
  twitter: { card: "summary", title: "Gold Desk | XAU/USD market-structure analytics", description: SITE_DESCRIPTION },
  // Installed on iPhone ("Add to Home Screen"): full screen, dark status bar over the app.
  appleWebApp: { capable: true, title: "Gold Desk", statusBarStyle: "black-translucent" },
  // iOS would otherwise turn prices like 4,074.90 into tappable phone numbers.
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
    themeColor: "#070A10",
  // Use the whole screen on notched phones; globals.css pads the body by the safe-area insets.
  viewportFit: "cover",
};

/**
 * Development only. Some extensions (Bitdefender) stamp bis_skin_checked onto every
 * element, including Next's own hidden metadata <div>, before React hydrates. The dev
 * build then reports a hydration mismatch we can't suppress on an element we don't
 * render. This strips those attributes as they appear, until shortly after load.
 * Production React doesn't compare attributes, so it isn't needed (or shipped) there.
 */
const STRIP_EXTENSION_ATTRIBUTES = `(function () {
  var names = ["bis_skin_checked", "bis_register"];
  var selector = "[bis_skin_checked],[bis_register]";
  function strip(el) {
    for (var i = 0; i < names.length; i++) if (el.hasAttribute && el.hasAttribute(names[i])) el.removeAttribute(names[i]);
  }
  var observer = new MutationObserver(function (records) {
    for (var i = 0; i < records.length; i++) {
      var r = records[i];
      if (r.type === "attributes") strip(r.target);
      else for (var j = 0; j < r.addedNodes.length; j++) {
        var n = r.addedNodes[j];
        if (n.nodeType === 1) { strip(n); if (n.querySelectorAll) n.querySelectorAll(selector).forEach(strip); }
      }
    }
  });
  observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: names });
  addEventListener("load", function () { setTimeout(function () { observer.disconnect(); }, 5000); });
})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // suppressHydrationWarning: extensions (Grammarly, Bitdefender, dark-mode tools) add
    // attributes to <html> and <body> before React hydrates. It only covers these two
    // elements' own attributes, not their children.
    <html lang="en" className={`${archivo.variable} ${plexMono.variable}`} suppressHydrationWarning>
      {process.env.NODE_ENV === "development" && (
        <head>
          <script dangerouslySetInnerHTML={{ __html: STRIP_EXTENSION_ATTRIBUTES }} />
        </head>
      )}
      <body className="min-h-dvh bg-canvas text-fg antialiased" suppressHydrationWarning>
        <LanguageProvider>
          <AuthProvider>
            <ResearchShell>{children}</ResearchShell>
          </AuthProvider>
        </LanguageProvider>
        <ServiceWorkerRegister />
      </body>
    </html>
  );
}
