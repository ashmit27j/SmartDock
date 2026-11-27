import "./globals.css";

import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import type { ReactNode } from "react";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { SITE_URL } from "@/site";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "Smart Dock: the free AI dock for Microsoft Excel",
    template: "%s · Smart Dock",
  },
  description:
    "Tired of manual data entry? Type or say what you need and Smart Dock does it in your live workbook, with a preview and one-click undo. Free, private, Excel 2016 and later.",
  openGraph: { type: "website", siteName: "Smart Dock" },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#1a1b1c" },
  ],
};

// Self-hosted, preloaded, with size-adjusted fallbacks (no layout shift when they swap in).
const inter = localFont({
  src: "../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
  weight: "100 900",
  variable: "--font-inter",
  display: "optional",
});
const mono = localFont({
  src: "../node_modules/@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2",
  weight: "100 800",
  variable: "--font-mono",
  display: "optional",
  adjustFontFallback: false,
});

// The site follows the visitor's system theme (no toggle). Runs before paint, then tracks changes.
const themeScript = `(function(){var m=window.matchMedia&&matchMedia("(prefers-color-scheme: dark)");function a(){document.documentElement.dataset.theme=m&&m.matches?"dark":"light"}a();if(m&&m.addEventListener)m.addEventListener("change",a)})()`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      data-theme="light"
      className={`${inter.variable} ${mono.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="flex min-h-dvh flex-col">
        <SiteHeader />
        <main id="main" className="flex-1">
          {children}
        </main>
        <SiteFooter />
      </body>
    </html>
  );
}
