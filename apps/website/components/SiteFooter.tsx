import Link from "next/link";
import { REPO_URL } from "@/site";

const COLS = [
  {
    title: "Product",
    links: [
      ["/features", "Features"],
      ["/models", "Models"],
      ["/gallery", "Gallery"],
      ["/download", "Download"],
    ],
  },
  {
    title: "Learn",
    links: [
      ["/docs", "Getting started"],
      ["/docs/commands", "Commands"],
      ["/docs/troubleshooting", "Troubleshooting"],
      ["/changelog", "Changelog"],
    ],
  },
  {
    title: "Trust",
    links: [
      ["/privacy", "Privacy"],
      ["/terms", "Terms"],
      ["/open-source", "Open-source notices"],
      [REPO_URL, "Source code"],
    ],
  },
] as const;

export function SiteFooter() {
  return (
    <footer className="border-t border-border">
      <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 sm:grid-cols-4 sm:px-6">
        <div className="text-xs leading-relaxed text-muted">
          <p className="text-sm font-semibold text-fg">Smart Dock</p>
          <p className="mt-2">Working name. Free and MIT-licensed.</p>
          <p className="mt-1">
            Not affiliated with Microsoft. Microsoft Excel is a trademark of Microsoft Corporation.
          </p>
        </div>
        {COLS.map((c) => (
          <nav key={c.title} aria-label={c.title} className="text-sm">
            <p className="mb-2 font-medium text-fg">{c.title}</p>
            <ul className="space-y-1.5">
              {c.links.map(([href, label]) => (
                <li key={href}>
                  <Link href={href} className="text-muted hover:text-fg">
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
    </footer>
  );
}
