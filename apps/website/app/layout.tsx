import "./globals.css";

import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import type { ReactNode } from "react";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { SITE_URL } from "@/site";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: "AutoExcel — Talk to Excel", template: "%s · AutoExcel" },
  description:
    "The free, private, voice-first Excel copilot that works with any model — including ones on your own PC.",
  openGraph: { type: "website", siteName: "AutoExcel" },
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

// White is the site default (§9); a stored choice from the toggle wins. Runs before paint.
const themeScript = `(function(){var t;try{t=localStorage.getItem("ae-theme")}catch(e){}document.documentElement.dataset.theme=t==="dark"?"dark":"light"})()`;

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
