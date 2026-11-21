// Tiny CLI for poking ExcelBridge over stdio. Each argument is method or method=JSONparams.
//   node bridge/tests/rpc.mjs bridge.status "read.range={\"range\":\"A1:B2\"}"
// Prints each response; gives up on a call after --timeout ms (default 10000).
import { spawn } from "node:child_process";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const exe = path.join(here, "..", "out", "ExcelBridge.exe");
let timeout = 10_000;
const calls = [];
for (const a of process.argv.slice(2)) {
  if (a.startsWith("--timeout=")) timeout = Number(a.slice(10));
  else {
    const eq = a.indexOf("=");
    calls.push(eq < 0 ? [a, {}] : [a.slice(0, eq), JSON.parse(a.slice(eq + 1))]);
  }
}

const bridge = spawn(exe, ["--parent-pid", String(process.pid)], {
  stdio: ["pipe", "pipe", "inherit"],
});
const lines = readline.createInterface({ input: bridge.stdout });
const waiting = new Map();
lines.on("line", (l) => {
  const msg = JSON.parse(l);
  waiting.get(msg.id)?.(msg);
});

let id = 0;
for (const [method, params] of calls) {
  const myId = ++id;
  const started = Date.now();
  const reply = new Promise((r) => waiting.set(myId, r));
  bridge.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: myId, method, params })}\n`);
  const res = await Promise.race([
    reply,
    new Promise((r) => setTimeout(() => r({ timeout: true }), timeout)),
  ]);
  console.log(
    `${method} (${Date.now() - started} ms):`,
    JSON.stringify(res.timeout ? "TIMEOUT" : (res.error ?? res.result)).slice(0, 600),
  );
  if (res.timeout) break;
  void myId;
}
bridge.kill();
process.exit(0);
