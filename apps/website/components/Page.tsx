import type { ReactNode } from "react";

/** Page title block shared by the content pages. */
export function PageHead({
  eyebrow,
  title,
  lead,
}: {
  eyebrow?: string;
  title: string;
  lead?: ReactNode;
}) {
  return (
    <div className="relative overflow-hidden border-b border-border">
      <div aria-hidden className="grid-backdrop pointer-events-none absolute inset-0" />
      <div className="relative mx-auto max-w-6xl px-4 pb-10 pt-14 sm:px-6">
        {eyebrow && (
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-accent">{eyebrow}</p>
        )}
        <h1 className="text-[28px] font-semibold leading-tight tracking-tight text-fg sm:text-[40px]">
          {title}
        </h1>
        {lead && <p className="mt-3 max-w-2xl text-base text-muted">{lead}</p>}
      </div>
    </div>
  );
}

export function Section({
  id,
  title,
  children,
  lead,
  hideTitle,
}: {
  id?: string;
  title?: string;
  lead?: ReactNode;
  children: ReactNode;
  /** Keep the heading for screen readers (and heading order) without showing it. */
  hideTitle?: boolean;
}) {
  return (
    <section
      id={id}
      aria-labelledby={id && title ? `${id}-h` : undefined}
      className="mx-auto max-w-6xl px-4 py-12 sm:px-6"
    >
      {title && (
        <h2
          id={id ? `${id}-h` : undefined}
          className={hideTitle ? "sr-only" : "text-xl font-semibold text-fg"}
        >
          {title}
        </h2>
      )}
      {lead && <p className="mt-2 max-w-2xl text-sm text-muted">{lead}</p>}
      <div className={(title && !hideTitle) || lead ? "mt-6" : undefined}>{children}</div>
    </section>
  );
}

export function Card({
  title,
  children,
  icon,
}: {
  title: string;
  children: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <article className="rounded-card border border-border bg-surface p-5">
      {icon && (
        <span className="mb-3 inline-flex size-9 items-center justify-center rounded-control bg-accent-subtle text-accent">
          {icon}
        </span>
      )}
      <h3 className="text-base font-semibold text-fg">{title}</h3>
      <div className="mt-1.5 text-sm leading-relaxed text-muted">{children}</div>
    </article>
  );
}
