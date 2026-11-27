import { Mic } from "lucide-react";
import Link from "next/link";
import { ThemeToggle } from "@/app/ThemeToggle";
import { NAV } from "@/site";

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-20 border-b border-border/70 bg-bg/90 backdrop-blur">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-3 focus:rounded-control focus:bg-surface-2 focus:px-3 focus:py-1.5 focus:text-sm focus:text-fg"
      >
        Skip to content
      </a>
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
        <Link href="/" className="flex items-center gap-2 font-semibold text-fg">
          <span className="inline-flex size-7 items-center justify-center rounded-control bg-accent text-on-accent">
            <Mic className="size-4" aria-hidden />
          </span>
          AutoExcel
        </Link>
        <nav aria-label="Primary" className="flex items-center gap-0.5 text-sm text-muted">
          {NAV.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              className="hidden rounded-control px-2.5 py-1.5 hover:text-fg md:block"
            >
              {n.label}
            </Link>
          ))}
          <Link
            href="/download"
            className="ml-1 inline-flex h-8 items-center rounded-control bg-accent px-3 text-sm font-medium text-on-accent hover:bg-accent-hover"
          >
            Download
          </Link>
          <ThemeToggle />
        </nav>
      </div>
      <nav
        aria-label="Sections"
        className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-3 pb-2 text-sm text-muted md:hidden"
      >
        {NAV.map((n) => (
          <Link
            key={n.href}
            href={n.href}
            className="shrink-0 rounded-control px-2 py-1 hover:text-fg"
          >
            {n.label}
          </Link>
        ))}
      </nav>
    </header>
  );
}
