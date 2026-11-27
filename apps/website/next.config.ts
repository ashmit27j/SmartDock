import createMDX from "@next/mdx";
import type { NextConfig } from "next";

const config: NextConfig = {
  // Workspace packages ship TypeScript source. commands/recipes power the generated docs and the
  // gallery (pack validation and install links) at build time.
  transpilePackages: [
    "@autoexcel/ui",
    "@autoexcel/commands",
    "@autoexcel/recipes",
    "@autoexcel/agent",
  ],
  pageExtensions: ["ts", "tsx", "mdx"],
  reactStrictMode: true,
  poweredByHeader: false,
};

// Plugins by name (not imported functions) so Turbopack can serialise the MDX options.
export default createMDX({ options: { remarkPlugins: [["remark-gfm"]] } })(config);
