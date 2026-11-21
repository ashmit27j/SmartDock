import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "./globals.css";

import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "AutoExcel — Talk to Excel",
  description:
    "The free, private, voice-first Excel copilot that works with any model — including ones on your own PC.",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#1a1b1c" },
  ],
};

// White is the site default (§9); a stored choice from the toggle wins. Runs before paint.
const themeScript = `(function(){var t;try{t=localStorage.getItem("ae-theme")}catch(e){}document.documentElement.dataset.theme=t==="dark"?"dark":"light"})()`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-theme="light" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-dvh">{children}</body>
    </html>
  );
}
