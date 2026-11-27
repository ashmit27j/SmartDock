import { Download as DownloadIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHead, Section } from "@/components/Page";
import { latestRelease } from "@/lib/releases";
import { REPO_URL, WINGET_ID } from "@/site";

export const metadata: Metadata = {
  title: "Download",
  description:
    "Download Smart Dock for Windows 10 and 11. Signed installer, winget, checksums and release notes.",
};

// Rebuilt hourly so a new GitHub release shows up without a redeploy.
export const revalidate = 3600;

const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;

const requirements = [
  ["Windows", "Windows 10 (1809 or later) or Windows 11, 64-bit"],
  ["Excel", "Desktop Excel 2016, 2019, 2021, 2024 or Microsoft 365"],
  ["Disk", "About 60 MB, plus about 670 MB for the optional speech model"],
  ["Memory", "4 GB; 16 GB if you want to run an 8B model on this PC"],
  ["Other", "WebView2 (built into Windows 11; the installer adds it on Windows 10)"],
] as const;

export default async function Download() {
  const release = await latestRelease();
  return (
    <>
      <PageHead
        eyebrow="Download"
        title="Smart Dock for Windows"
        lead="Free. Installs for your user only — no admin rights, no account. Updates itself when a new version is out (you can turn that off)."
      />
      <Section id="get">
        {release?.installer ? (
          <div className="rounded-panel border border-border bg-surface p-6">
            <p className="text-sm text-muted">
              Version {release.version} · released{" "}
              {new Date(release.date).toLocaleDateString("en-GB", {
                day: "numeric",
                month: "long",
                year: "numeric",
              })}
            </p>
            <a
              href={release.installer.url}
              className="mt-4 inline-flex h-11 items-center gap-2 rounded-control bg-accent px-5 text-sm font-medium text-on-accent hover:bg-accent-hover"
            >
              <DownloadIcon className="size-4" aria-hidden />
              Download {release.installer.name} ({mb(release.installer.size)})
            </a>
            {release.installer.sha256 && (
              <p className="mt-3 break-all font-mono text-xs text-muted">
                SHA-256 {release.installer.sha256}
              </p>
            )}
            <p className="mt-3 text-sm">
              <a href={release.notesUrl} className="text-fg underline underline-offset-2">
                Release notes and all files
              </a>{" "}
              ·{" "}
              <Link href="/changelog" className="text-fg underline underline-offset-2">
                Changelog
              </Link>
            </p>
          </div>
        ) : (
          <div className="rounded-panel border border-border bg-surface p-6">
            <p className="text-base font-medium text-fg">No public release yet.</p>
            <p className="mt-1 text-sm text-muted">
              The first signed build will appear here as soon as it's published on{" "}
              <a href={`${REPO_URL}/releases`} className="text-fg underline underline-offset-2">
                GitHub Releases
              </a>
              . Until then you can build it from source — see the README.
            </p>
          </div>
        )}
      </Section>

      <Section id="winget" title="Or with winget">
        <pre className="overflow-x-auto rounded-card border border-border bg-surface px-4 py-3 font-mono text-sm text-fg">
          <code>winget install {WINGET_ID}</code>
        </pre>
      </Section>

      <Section id="requirements" title="System requirements">
        <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[140px_1fr]">
          {requirements.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="font-medium text-fg">{k}</dt>
              <dd className="text-muted">{v}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-sm text-muted">
          Not supported: Excel for the web, Excel for Mac, Windows on ARM.
        </p>
      </Section>

      {release && release.assets.length > 1 && (
        <Section id="files" title="All files">
          <ul className="space-y-1.5 text-sm">
            {release.assets.map((a) => (
              <li key={a.name} className="flex flex-wrap items-baseline gap-x-3">
                <a href={a.url} className="text-fg underline underline-offset-2">
                  {a.name}
                </a>
                <span className="text-muted">{mb(a.size)}</span>
                {a.sha256 && (
                  <span className="break-all font-mono text-xs text-muted">{a.sha256}</span>
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section id="verify" title="Verify and uninstall">
        <div className="prose-ae">
          <p>
            Check a download in PowerShell with{" "}
            <code>Get-FileHash .\SmartDock_x64-setup.exe -Algorithm SHA256</code> and compare it to
            the checksum above. Release builds are Authenticode-signed; right-click → Properties →
            Digital Signatures shows the signer.
          </p>
          <p>
            Uninstall from Windows Settings → Apps. The uninstaller closes Smart Dock and its Excel
            bridge first; tick “Delete app data” to remove settings and history too.
          </p>
        </div>
      </Section>
    </>
  );
}
