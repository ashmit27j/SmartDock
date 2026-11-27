import type { MDXComponents } from "mdx/types";
import Link from "next/link";

/** MDX pages (docs, changelog, legal) render inside `.prose-ae`; links stay client-side. */
export function useMDXComponents(components: MDXComponents): MDXComponents {
  return {
    a: ({ href = "", ...props }) =>
      href.startsWith("/") ? <Link href={href} {...props} /> : <a href={href} {...props} />,
    ...components,
  };
}
