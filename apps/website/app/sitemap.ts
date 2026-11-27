import type { MetadataRoute } from "next";
import { SITE_URL } from "@/site";

const PAGES = [
  "",
  "/features",
  "/models",
  "/gallery",
  "/download",
  "/docs",
  "/docs/commands",
  "/docs/recipes",
  "/docs/macros",
  "/docs/troubleshooting",
  "/changelog",
  "/privacy",
  "/terms",
  "/open-source",
];

export default function sitemap(): MetadataRoute.Sitemap {
  return PAGES.map((p) => ({ url: `${SITE_URL}${p}` }));
}
