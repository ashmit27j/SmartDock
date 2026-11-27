import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Metadata } from "next";
import { PageHead } from "@/components/Page";

export const metadata: Metadata = {
  title: "Open-source notices",
  description: "Licences and attributions for the open-source software and models Smart Dock uses.",
};

/** THIRD_PARTY_NOTICES.md from the repo root, read at build time. */
function notices(): string {
  try {
    return readFileSync(join(process.cwd(), "..", "..", "THIRD_PARTY_NOTICES.md"), "utf8");
  } catch {
    return "See THIRD_PARTY_NOTICES.md in the source repository.";
  }
}

export default function OpenSource() {
  return (
    <>
      <PageHead
        eyebrow="Open source"
        title="Built on open source"
        lead="Smart Dock is MIT-licensed and stands on other people's work. Their licences and attributions are below, exactly as shipped with the app."
      />
      <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
        <pre className="whitespace-pre-wrap break-words rounded-card border border-border bg-surface p-5 font-mono text-[13px] leading-relaxed text-fg">
          {notices()}
        </pre>
      </div>
    </>
  );
}
