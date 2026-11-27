#!/usr/bin/env node
// Writes winget manifests (singleton-free, schema 1.10) for a release:
//
//   node packaging/winget/make-manifest.mjs <version> <installer-url> <path-to-installer.exe> [outDir]
//
// The SHA-256 comes from the installer file itself. Submit the output folder to
// microsoft/winget-pkgs (e.g. with `wingetcreate submit <outDir>`).

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ID = process.env.WINGET_ID ?? "SmartDock.Smart Dock";
const PUBLISHER = "Smart Dock";
const SCHEMA = "1.10.0";

const [version, url, installer, outArg] = process.argv.slice(2);
if (!version || !url || !installer) {
  console.error("usage: make-manifest.mjs <version> <installer-url> <installer.exe> [outDir]");
  process.exit(2);
}
if (!/^https:\/\//.test(url)) throw new Error("The installer URL must be https.");
const sha = createHash("sha256").update(readFileSync(installer)).digest("hex").toUpperCase();
const out = outArg ?? join("packaging", "winget", "out", version);
mkdirSync(out, { recursive: true });

const head = (type) =>
  `# yaml-language-server: $schema=https://aka.ms/winget-manifest.${type}.${SCHEMA}.schema.json\n`;

writeFileSync(
  join(out, `${ID}.yaml`),
  `${head("version")}PackageIdentifier: ${ID}
PackageVersion: ${version}
DefaultLocale: en-US
ManifestType: version
ManifestVersion: ${SCHEMA}
`,
);

writeFileSync(
  join(out, `${ID}.installer.yaml`),
  `${head("installer")}PackageIdentifier: ${ID}
PackageVersion: ${version}
InstallerType: nullsoft
Scope: user
InstallModes:
  - interactive
  - silent
UpgradeBehavior: install
Protocols:
  - smartdock
Dependencies:
  PackageDependencies:
    - PackageIdentifier: Microsoft.EdgeWebView2Runtime
Installers:
  - Architecture: x64
    InstallerUrl: ${url}
    InstallerSha256: ${sha}
ManifestType: installer
ManifestVersion: ${SCHEMA}
`,
);

writeFileSync(
  join(out, `${ID}.locale.en-US.yaml`),
  `${head("defaultLocale")}PackageIdentifier: ${ID}
PackageVersion: ${version}
PackageLocale: en-US
Publisher: ${PUBLISHER}
PackageName: Smart Dock
License: MIT
ShortDescription: Free, private, voice-first AI overlay for Microsoft Excel.
Description: Type or speak what you want done in Excel. Smart Dock previews the plan, applies it to your live workbook and keeps a one-click undo. Works with local models (Ollama, LM Studio), free cloud tiers or your own API keys.
Tags:
  - excel
  - spreadsheet
  - ai
  - voice
  - productivity
ManifestType: defaultLocale
ManifestVersion: ${SCHEMA}
`,
);
console.log(`winget manifests for ${ID} ${version} → ${out} (sha256 ${sha})`);
