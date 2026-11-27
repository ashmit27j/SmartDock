import { Download, TriangleAlert } from "lucide-react";
import type { Metadata } from "next";
import { PageHead, Section } from "@/components/Page";
import { type GalleryPack, galleryPacks } from "@/lib/gallery";
import { RECIPES_REPO_URL } from "@/site";

export const metadata: Metadata = {
  title: "Recipes & toolbars gallery",
  description:
    "Ready-made Smart Dock toolbars and recipes. Install with one click; the app shows what's inside before anything changes.",
};

function PackCard({ p }: { p: GalleryPack }) {
  const headingId = `pack-${p.slug}`;
  return (
    <article
      aria-labelledby={headingId}
      className="flex flex-col rounded-card border border-border bg-surface p-5"
    >
      <div className="flex items-start justify-between gap-2">
        <h3 id={headingId} className="text-base font-semibold text-fg">
          {p.pack.name}
        </h3>
        <span className="shrink-0 rounded-full border border-border px-2 py-0.5 text-[11px] text-muted">
          {p.source === "starter" ? "Built in" : "Community"}
        </span>
      </div>
      {p.pack.description && <p className="mt-1 text-sm text-muted">{p.pack.description}</p>}
      <ul aria-label="Buttons" className="mt-3 flex flex-wrap gap-1.5">
        {p.buttons.map((b, i) => (
          <li
            key={`${b}-${i}`}
            className="rounded-control border border-border bg-bg px-2 py-0.5 text-xs text-fg"
          >
            {b}
          </li>
        ))}
      </ul>
      {p.pack.recipes.length > 0 && (
        <p className="mt-2 text-xs text-muted">
          {p.pack.recipes.length} recipe{p.pack.recipes.length === 1 ? "" : "s"}:{" "}
          {p.pack.recipes.map((r) => `${r.name} (${r.type === "ai" ? "AI" : r.type})`).join(", ")}
        </p>
      )}
      {p.sensitive && (
        <p className="mt-2 flex items-center gap-1.5 text-xs text-fg">
          <TriangleAlert className="size-3.5 text-warning" aria-hidden />
          Contains macros or key sequences. The app shows them before installing.
        </p>
      )}
      <div className="mt-auto flex flex-wrap gap-2 pt-4">
        <a
          href={p.link}
          className="inline-flex h-8 items-center rounded-control bg-accent px-3 text-sm font-medium text-on-accent hover:bg-accent-hover"
        >
          Install in app<span className="sr-only">: {p.pack.name}</span>
        </a>
        <a
          href={`/packs/${p.slug}.sdtoolbar`}
          download
          className="inline-flex h-8 items-center gap-1.5 rounded-control border border-border px-3 text-sm text-fg hover:bg-surface-2"
        >
          <Download className="size-3.5" aria-hidden />
          .sdtoolbar<span className="sr-only"> file for {p.pack.name}</span>
        </a>
      </div>
    </article>
  );
}

export default function Gallery() {
  const packs = galleryPacks();
  const starters = packs.filter((p) => p.source === "starter");
  const community = packs.filter((p) => p.source === "community");
  return (
    <>
      <PageHead
        eyebrow="Gallery"
        title="Toolbars and recipes, ready to install."
        lead="“Install in app” opens Smart Dock, which shows you every button and recipe in the pack before adding it. Nothing runs on install."
      />
      <Section id="community" title="Community packs">
        <div className="grid gap-4 md:grid-cols-2">
          {community.map((p) => (
            <PackCard key={p.slug} p={p} />
          ))}
        </div>
      </Section>
      <Section
        id="starter"
        title="Starter packs"
        lead="These ship with the app (Toolbars & tools → Share). Here for reference and sharing."
      >
        <div className="grid gap-4 md:grid-cols-2">
          {starters.map((p) => (
            <PackCard key={p.slug} p={p} />
          ))}
        </div>
      </Section>
      <Section id="submit" title="Share yours">
        <div className="prose-ae">
          <ol>
            <li>
              In Smart Dock open <strong>Toolbars &amp; tools → Share → Export .sdtoolbar</strong>.
            </li>
            <li>
              Add the file to <a href={RECIPES_REPO_URL}>the gallery folder</a> in a pull request.
            </li>
            <li>
              The site build checks it with the same schema the app uses; once merged it appears
              here.
            </li>
          </ol>
          <p>
            Nothing installs without you seeing it first. If “Install in app” does nothing, Smart
            Dock isn't installed yet (or was installed before version 0.1) — download the{" "}
            <code>.sdtoolbar</code> file and use Import instead.
          </p>
        </div>
      </Section>
    </>
  );
}
