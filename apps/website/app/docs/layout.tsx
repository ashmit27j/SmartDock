import type { ReactNode } from "react";
import { DocsNav } from "@/components/DocsNav";

export default function DocsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 sm:px-6 md:grid-cols-[200px_minmax(0,1fr)]">
      <DocsNav />
      <article className="min-w-0">{children}</article>
    </div>
  );
}
