# ADR 0002 — .NET 8 sidecar ("ExcelBridge") for Excel automation

- Status: Accepted
- Date: 2026-11-21

## Context
We must edit the user's *live* workbook with Excel's own features (tables, pivots, Power Query, VBA) on Excel 2016+. Excel's COM object model is the only interface that covers all of this on desktop. COM from Rust (`windows` crate) is possible but slow to build out; the most complete open-source reference (sbroenne/mcp-server-excel, MIT) is .NET.

## Decision
Ship a self-contained **.NET 8 `ExcelBridge.exe`** sidecar, spawned and supervised by the Rust core, speaking **JSON-RPC 2.0 over a named pipe** (`\\.\pipe\autoexcel-bridge`).
- Live mode: attach to the running Excel via the Running Object Table, on a dedicated STA thread with an `IMessageFilter` that retries `RPC_E_CALL_REJECTED` (Excel busy / edit mode).
- File mode: ClosedXML when Excel is not running.
- Every mutating op journals its before-state so `journal.undo` works even though Excel's own undo stack is wiped by automation.
- Formulas are always written with `Range.Formula2` (locale-invariant).

## Consequences
- Adds a second runtime to the installer (~self-contained .NET); acceptable for coverage and speed of delivery.
- Bridge crashes are isolated from the UI; the Rust client health-checks and restarts it.
- The same operations can be exposed as an MCP server (`ExcelBridge.exe --mcp`) later.
- Code derived from sbroenne/mcp-server-excel keeps its MIT notice in `THIRD_PARTY_NOTICES.md`.
