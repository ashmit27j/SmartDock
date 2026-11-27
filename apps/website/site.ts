/** One place for the site's links. Set SMARTDOCK_REPO (owner/name) when the repo is public. */
export const REPO = process.env.SMARTDOCK_REPO ?? "ashmit27j/SmartDock";
export const REPO_URL = `https://github.com/${REPO}`;
export const RECIPES_REPO_URL = `${REPO_URL}/tree/main/apps/website/gallery`;
export const WINGET_ID = "SmartDock.SmartDock";
export const SITE_URL = process.env.SITE_URL ?? "https://smartdock.vercel.app";

export const NAV = [
  { href: "/features", label: "Features" },
  { href: "/models", label: "Models" },
  { href: "/gallery", label: "Gallery" },
  { href: "/docs", label: "Docs" },
  { href: "/changelog", label: "Changelog" },
] as const;
