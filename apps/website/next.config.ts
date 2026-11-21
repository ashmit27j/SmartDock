import type { NextConfig } from "next";

const config: NextConfig = {
  // Shared workspace package ships TypeScript source.
  transpilePackages: ["@autoexcel/ui"],
  reactStrictMode: true,
};

export default config;
