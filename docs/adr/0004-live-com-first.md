# ADR 0004 — Live COM first, Office.js add-in later

- Status: Accepted
- Date: 2026-11-21

## Context
Office.js add-ins run on web/Mac/Windows but cannot run VBA, have limited Power Query support, cannot track the Excel window for an overlay, and need Excel 2016+ with a recent API set. Our differentiators (voice overlay, macros, works on Excel 2016/2019) need desktop access.

## Decision
Build on **live COM** via ExcelBridge first. Defer an Office.js companion add-in (Excel for web/Mac) to Phase 9.

## Consequences
- Windows desktop Excel only at launch.
- Full feature coverage: VBA, Power Query, pivots, charts, window tracking.
- The agent/tool layer is transport-agnostic so an Office.js transport can be added later.
