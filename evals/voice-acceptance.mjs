// Phase 2 acceptance (§12): hold key, speak a request mentioning a column header, release →
// correct TaskSpec in < 1.5 s on a mid-range CPU for a ~5-second utterance, fully offline.
//
//   node --experimental-strip-types evals/voice-acceptance.mjs [--keep] [a.wav b.wav …]
//
// With no WAVs it synthesises the built-in utterances with Windows' offline text-to-speech
// (System.Speech), so it runs on any Windows box with the speech model downloaded (Settings →
// Voice, or `cargo run --release --example voice_bench -- --download`). Each clip goes through
// the app's real pipeline (resample → Silero VAD → Parakeet, via the voice_bench example), then
// the Prompt Composer grounds the transcript against a fixture workbook snapshot. The time
// checked is what the user waits after releasing the key: transcription + composing.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BUDGET_MS = 1500;

let composer;
try {
  composer = await import(pathToFileURL(path.join(root, "packages/agent/src/composer.ts")).href);
} catch (e) {
  console.error(
    "Couldn't load the composer. Run with: node --experimental-strip-types evals/voice-acceptance.mjs\n",
    e.message,
  );
  process.exit(2);
}
const { composeTask } = composer;

/** The workbook the utterances talk about (same shape as `context.snapshot`). */
const SNAP = {
  workbook: "Invoices.xlsx",
  activeSheet: "Invoices",
  selection: "Invoices!A1",
  sheets: [
    { name: "Invoices", usedRange: "A1:G480" },
    { name: "Summary", usedRange: "A1:C12" },
  ],
  tables: [],
  names: [],
  preview: {
    sheet: "Invoices",
    usedRange: "A1:G480",
    rowCount: 480,
    columnCount: 7,
    headerRow: 1,
    columns: [
      { column: "A", header: "CustomerID", type: "text" },
      { column: "B", header: "Email", type: "text" },
      { column: "C", header: "InvoiceDate", type: "date" },
      { column: "D", header: "Q3_Revenue", type: "number" },
      { column: "E", header: "Amount Due", type: "number" },
      { column: "F", header: "Amount Paid", type: "number" },
      { column: "G", header: "Status", type: "text" },
    ],
    sampleRows: [],
  },
};

const has = (spec, resolved) => spec.references.some((r) => r.resolved === resolved);

const CASES = [
  {
    say: "Um, sort the data by invoice date, newest first, and then make the header row bold.",
    check: (s) =>
      has(s, "Invoices!C2:C480") && s.stepsHint.length === 2 && s.risk === "modifies"
        ? null
        : "expected InvoiceDate (C) grounded, 2 steps, modifies",
  },
  {
    say: "Highlight every amount due above five hundred in red, but don't change the other columns.",
    check: (s) =>
      has(s, "Invoices!E2:E480") && s.constraints.length === 1
        ? null
        : "expected Amount Due (E) grounded and one constraint",
  },
  {
    say: "Remove the duplicate rows by customer ID and keep the latest invoice date.",
    check: (s) =>
      has(s, "Invoices!A2:A480") && has(s, "Invoices!C2:C480") && s.risk === "destructive"
        ? null
        : "expected CustomerID (A) + InvoiceDate (C) and destructive risk",
  },
  {
    say: "Add a total under the Q3 revenue column and format it as currency.",
    check: (s) => (has(s, "Invoices!D2:D480") ? null : "expected Q3_Revenue (D) grounded"),
  },
];

const args = process.argv.slice(2);
const keep = args.includes("--keep");
let wavs = args.filter((a) => a.endsWith(".wav"));
let tmp;
if (!wavs.length) {
  if (process.platform !== "win32") {
    console.error("Synthesising test speech needs Windows; pass WAV files instead.");
    process.exit(2);
  }
  tmp = mkdtempSync(path.join(os.tmpdir(), "ae-voice-"));
  wavs = CASES.map((_, i) => path.join(tmp, `case-${i + 1}.wav`));
  const script = path.join(tmp, "tts.ps1");
  writeFileSync(
    script,
    `Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
$s.Rate = 1
${CASES.map(
  (c, i) => `$s.SetOutputToWaveFile('${wavs[i]}', $fmt); $s.Speak('${c.say.replace(/'/g, "''")}')`,
).join("\n")}
$s.Dispose()
`,
  );
  execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script], {
    stdio: "inherit",
  });
}

console.log(`Transcribing ${wavs.length} clip(s) offline…`);
const bench = spawnSync(
  "cargo",
  ["run", "--quiet", "--release", "--example", "voice_bench", "--", ...wavs],
  { cwd: path.join(root, "apps/desktop/src-tauri"), encoding: "utf8", maxBuffer: 1 << 24 },
);
if (bench.status !== 0) {
  console.error(bench.stderr);
  process.exit(1);
}
const loaded = /model loaded in (\d+) ms/.exec(bench.stderr);
if (loaded) console.log(`(model load ${loaded[1]} ms — the app does this once at startup)`);

const rows = bench.stdout
  .split(/\r?\n/)
  .filter((l) => l.startsWith("{"))
  .map((l) => JSON.parse(l));

let failures = 0;
for (const [i, row] of rows.entries()) {
  const t0 = performance.now();
  const spec = composeTask(row.text, SNAP, { source: "voice" });
  const composeMs = performance.now() - t0;
  const total = row.processMs + composeMs;
  const c = wavs.length === CASES.length && !args.length ? CASES[i] : undefined;
  const problem = c ? c.check(spec) : null;
  const slow = total > BUDGET_MS;
  if (problem || slow) failures++;
  console.log(
    `\n${problem || slow ? "FAIL" : "PASS"}  ${(row.audioMs / 1000).toFixed(1)}s audio → ${Math.round(total)} ms` +
      ` (speech ${row.processMs} ms + compose ${composeMs.toFixed(1)} ms)`,
  );
  if (c) console.log(`  said:  ${c.say}`);
  console.log(`  heard: ${row.text}`);
  console.log(`  goal:  ${spec.goal}`);
  if (spec.stepsHint.length) console.log(`  steps: ${spec.stepsHint.join(" | ")}`);
  if (spec.constraints.length) console.log(`  keep:  ${spec.constraints.join(" | ")}`);
  for (const r of spec.references) console.log(`  ref:   "${r.phrase}" → ${r.resolved}`);
  console.log(
    `  risk:  ${spec.risk}${spec.ambiguities.length ? ` · ${spec.ambiguities.length} question(s)` : ""}`,
  );
  if (problem) console.log(`  ✗ ${problem}`);
  if (slow) console.log(`  ✗ over the ${BUDGET_MS} ms budget`);
}

if (tmp && !keep) rmSync(tmp, { recursive: true, force: true });
else if (tmp) console.log(`\nWAVs kept in ${tmp}`);
console.log(`\n${rows.length - failures}/${rows.length} passed`);
process.exit(failures ? 1 : 0);
