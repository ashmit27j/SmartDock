"use client";

import { cn } from "@smartdock/ui";
import Link from "next/link";
import { usePathname } from "next/navigation";

export const DOCS = [
  { href: "/docs", label: "Getting started" },
  { href: "/docs/commands", label: "Commands" },
  { href: "/docs/recipes", label: "Recipes & variables" },
  { href: "/docs/macros", label: "Macro safety" },
  { href: "/docs/troubleshooting", label: "Troubleshooting" },
  { href: "/privacy", label: "Privacy" },
] as const;

export function DocsNav() {
  const path = usePathname();
  return (
    <nav aria-label="Docs" className="text-sm md:sticky md:top-20 md:self-start">
      <ul className="flex flex-wrap gap-1 md:flex-col">
        {DOCS.map((d) => (
          <li key={d.href}>
            <Link
              href={d.href}
              aria-current={path === d.href ? "page" : undefined}
              className={cn(
                "block rounded-control px-2.5 py-1.5",
                path === d.href
                  ? "bg-accent-subtle font-medium text-fg"
                  : "text-muted hover:text-fg",
              )}
            >
              {d.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
