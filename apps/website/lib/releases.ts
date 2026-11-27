import { REPO } from "@/site";

export interface ReleaseAsset {
  name: string;
  url: string;
  size: number;
  sha256?: string;
}

export interface Release {
  version: string;
  name: string;
  date: string;
  notesUrl: string;
  installer?: ReleaseAsset;
  assets: ReleaseAsset[];
}

interface GhAsset {
  name: string;
  browser_download_url: string;
  size: number;
}

interface GhRelease {
  tag_name: string;
  name: string | null;
  published_at: string;
  html_url: string;
  draft: boolean;
  prerelease: boolean;
  assets: GhAsset[];
}

/** SHA256SUMS.txt lines: "<hex>  <file>". */
export function parseSums(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const m = /^([0-9a-f]{64})\s+\*?(.+)$/i.exec(line.trim());
    if (m?.[1] && m[2]) out.set(m[2].trim(), m[1].toLowerCase());
  }
  return out;
}

/**
 * The newest published release from GitHub Releases, refreshed hourly. Returns null when there
 * is none yet or GitHub can't be reached at build time; the page then says so.
 */
export async function latestRelease(): Promise<Release | null> {
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
      headers: { accept: "application/vnd.github+json" },
      next: { revalidate: 3600 },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const r = (await res.json()) as GhRelease;
    if (r.draft) return null;
    let sums = new Map<string, string>();
    const sumsAsset = r.assets.find((a) => a.name === "SHA256SUMS.txt");
    if (sumsAsset) {
      const s = await fetch(sumsAsset.browser_download_url, {
        next: { revalidate: 3600 },
        signal: AbortSignal.timeout(8000),
      });
      if (s.ok) sums = parseSums(await s.text());
    }
    const assets: ReleaseAsset[] = r.assets
      .filter(
        (a) => a.name !== "SHA256SUMS.txt" && !a.name.endsWith(".sig") && a.name !== "latest.json",
      )
      .map((a) => ({
        name: a.name,
        url: a.browser_download_url,
        size: a.size,
        sha256: sums.get(a.name),
      }));
    return {
      version: r.tag_name.replace(/^v/, ""),
      name: r.name ?? r.tag_name,
      date: r.published_at,
      notesUrl: r.html_url,
      installer: assets.find((a) => /-setup\.exe$/i.test(a.name)),
      assets,
    };
  } catch {
    return null;
  }
}
