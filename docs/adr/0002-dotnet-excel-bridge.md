# ADR 0002 — .NET sidecar ("ExcelBridge") for Excel automation

- Status: Accepted (amended 2026-11-21 during Phase 1)
- Date: 2026-11-21

## Context
We must edit the user's *live* workbook with Excel's own features (tables, pivots, Power Query, VBA) on Excel 2016+. Excel's COM object model is the only interface that covers all of this on desktop. COM from Rust (`windows` crate) is possible but slow to build out; the most complete open-source reference (sbroenne/mcp-server-excel, MIT) is .NET.

## Decision
Ship a self-contained **.NET `ExcelBridge.exe`** sidecar, spawned and supervised by the Rust core, speaking **JSON-RPC 2.0 as newline-delimited JSON**.
- **Runtime: .NET 10 (LTS)**, not .NET 8 as first planned — .NET 8 left support in November 2026. `global.json` pins the stable SDK. Excel interop types are embedded (NoPIA), so no Office PIA or `office.dll` is needed at runtime.
- **Transport: stdio** for the desktop app (the bridge dies with its parent; no pipe-name collisions), plus `--pipe NAME` (`\\.\pipe\NAME`) for tools and tests. `--parent-pid` makes the bridge exit with its owner.
- **Attach**: the most recently active Excel window (top-most `XLMAIN`) via `AccessibleObjectFromWindow`, which handles several Excel instances; Running Object Table as fallback.
- **Threading**: all COM calls on one STA thread with an `IOleMessageFilter` that retries busy rejections for 4 s. Each call has a 30 s ceiling; if Excel blocks (e.g. a modal dialog) the stuck thread is abandoned and a fresh STA thread serves later calls.
- **Edit mode**: before any change the bridge probes `CommandBars.GetEnabledMso("FileNewDefault")` (false while a cell is being edited) and fails fast with `excel_busy` + "Press Esc in Excel". Without the probe, Excel accepts writes after ~4 s of rejections, racing the user's edit.
- **Journal**: every mutating op records inverse steps (plain JSON) *before* changing anything, grouped into runs, persisted under `%LOCALAPPDATA%\Smart Dock\journal`. `journal.undo` replays them in reverse. Cell contents are captured losslessly (formulas as `=…`, text as `'…` so `00123` stays text, numbers/dates as values, error constants as `#N/A`). Format properties are captured by bisecting mixed ranges, so whole columns stay cheap.
- Formulas are written with `Range.Formula2` (falls back to `Formula` on Excel 2016); both are locale-invariant.

## Consequences
- Adds a self-contained .NET runtime (~70 MB) to the installer; acceptable for coverage and speed of delivery. Trimming/ReadyToRun is a Phase 6 packaging task.
- Bridge crashes are isolated from the UI; the Rust client health-checks, restarts and retries once.
- Phase 1 keeps the journal in JSON files owned by the bridge; the SQLite journal in Rust (§7.6) is deferred until history needs querying.
- Not yet covered: file mode (ClosedXML when Excel is closed), `SaveCopyAs` checkpoints triggered automatically for >250k-cell ops (manual `journal.checkpoint` exists), MCP mode.
- Code derived from sbroenne/mcp-server-excel must keep its MIT notice in `THIRD_PARTY_NOTICES.md` (none copied so far).
