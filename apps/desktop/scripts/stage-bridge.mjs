#!/usr/bin/env node
// Publishes ExcelBridge as one self-contained, compressed exe and stages it where the release
// config (src-tauri/tauri.release.conf.json) bundles it: src-tauri/resources/bridge/ExcelBridge.exe.
// Signs it with scripts/sign.ps1 when a certificate is configured (Tauri's signCommand only signs
// the app binary and the installer, not resources).
//
//   node apps/desktop/scripts/stage-bridge.mjs
//
// Not trimmed: the bridge talks to Excel through COM (dynamic dispatch), which the trimmer
// can't see, so trimming would remove code it needs.

import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..", "..");
const project = join(root, "bridge", "ExcelBridge", "ExcelBridge.csproj");
const destDir = join(here, "..", "src-tauri", "resources", "bridge");
const dest = join(destDir, "ExcelBridge.exe");
const version = process.env.SMARTDOCK_VERSION ?? "0.1.0";

const work = mkdtempSync(join(tmpdir(), "smartdock-bridge-"));
try {
  const out = join(work, "publish");
  execFileSync(
    "dotnet",
    [
      "publish",
      project,
      "-c",
      "Release",
      "-r",
      "win-x64",
      "--self-contained",
      "-p:PublishSingleFile=true",
      "-p:IncludeNativeLibrariesForSelfExtract=true",
      "-p:EnableCompressionInSingleFile=true",
      "-p:DebugType=none",
      `-p:Version=${version}`,
      // The project builds into bridge/out for dev; keep release intermediates out of it.
      `-p:OutDir=${join(work, "build")}${"\\"}`,
      "-o",
      out,
    ],
    { stdio: "inherit" },
  );
  mkdirSync(destDir, { recursive: true });
  copyFileSync(join(out, "ExcelBridge.exe"), dest);
} finally {
  rmSync(work, { recursive: true, force: true });
}

execFileSync(
  "powershell",
  ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(here, "sign.ps1"), dest],
  { stdio: "inherit" },
);
console.log(`staged ${dest} (${(statSync(dest).size / 1e6).toFixed(1)} MB)`);
