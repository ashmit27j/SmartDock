#!/usr/bin/env node
// Fetches the pinned ONNX Runtime DLL that the voice engine loads at runtime (ort `load-dynamic`).
// Source: Microsoft's official NuGet package. Both the package and the extracted DLL are checked
// against SHA-256. Idempotent: exits immediately when the right DLL is already in place.
//
//   node apps/desktop/scripts/fetch-onnxruntime.mjs

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const VERSION = "1.24.4"; // ort 2.0.0-rc.12 targets ONNX Runtime API 24
const PKG_URL = `https://api.nuget.org/v3-flatcontainer/microsoft.ml.onnxruntime/${VERSION}/microsoft.ml.onnxruntime.${VERSION}.nupkg`;
const PKG_SHA256 = "4b978d5065b85e7004b6c6f60ca494bd978fbe6836cbf0a0b52d82b61ab99638";
const DLL_IN_PKG = "runtimes/win-x64/native/onnxruntime.dll";
const DLL_SHA256 = "b95efb2113b603bbbf3f191061c5516a871ed546893c820e4f3b7b6c358dbf2a";

const here = dirname(fileURLToPath(import.meta.url));
const dest = join(here, "..", "src-tauri", "resources", "onnxruntime.dll");

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

if (existsSync(dest) && sha256(readFileSync(dest)) === DLL_SHA256) process.exit(0);

console.log(`Fetching ONNX Runtime ${VERSION} (one time, ~125 MB package)…`);
const res = await fetch(PKG_URL);
if (!res.ok) throw new Error(`Download failed: HTTP ${res.status} for ${PKG_URL}`);
const pkg = Buffer.from(await res.arrayBuffer());
if (sha256(pkg) !== PKG_SHA256)
  throw new Error("ONNX Runtime package checksum mismatch — aborting.");

const work = mkdtempSync(join(tmpdir(), "autoexcel-ort-"));
try {
  const pkgPath = join(work, "ort.zip");
  writeFileSync(pkgPath, pkg);
  // Windows' own bsdtar (10+) reads zip archives; a GNU tar earlier on PATH (Git Bash) doesn't.
  const tar = process.env.SystemRoot ? join(process.env.SystemRoot, "System32", "tar.exe") : "tar";
  execFileSync(tar, ["-xf", "ort.zip", DLL_IN_PKG], { cwd: work, stdio: "inherit" });
  const dll = readFileSync(join(work, DLL_IN_PKG));
  if (sha256(dll) !== DLL_SHA256) throw new Error("onnxruntime.dll checksum mismatch — aborting.");
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(`${dest}.part`, dll);
  renameSync(`${dest}.part`, dest);
  console.log(`ONNX Runtime ${VERSION} → ${dest}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
