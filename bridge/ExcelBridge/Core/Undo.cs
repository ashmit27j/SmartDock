using System.Text.Json.Nodes;
using Excel = Microsoft.Office.Interop.Excel;

namespace SmartDock.Bridge.Core;

/// <summary>Applies inverse entries recorded by operations.</summary>
public static class Undo
{
    public static void Apply(Excel.Application app, Excel.Workbook wb, JsonObject e)
    {
        Excel.Worksheet Ws(string key = "sheet")
        {
            var name = e.ReqStr(key);
            foreach (Excel.Worksheet ws in wb.Worksheets)
                if (ws.Name == name) return ws;
            throw new BridgeException("sheet_not_found", $"Sheet '{name}' no longer exists; cannot undo this step.");
        }

        switch (e.ReqStr("kind"))
        {
            case "restoreCells":
            {
                var r = Ws().Range[e.ReqStr("address")];
                Cells.WriteLiterals(r, Cells.FromJson(e.Arr("cells")!));
                break;
            }
            case "restoreProp":
            {
                var ws = Ws();
                var prop = e.ReqStr("prop");
                foreach (var b in e.Arr("blocks")!.OfType<JsonObject>())
                    Props.Set(ws.Range[b.ReqStr("address")], prop, JsonExt.ToCom(b["value"]));
                break;
            }
            case "deleteColumns":
                Ws().Range[e.ReqStr("address")].EntireColumn.Delete(Excel.XlDeleteShiftDirection.xlShiftToLeft);
                break;
            case "deleteRows":
                Ws().Range[e.ReqStr("address")].EntireRow.Delete(Excel.XlDeleteShiftDirection.xlShiftUp);
                break;
            case "insertRows":
                Ws().Range[e.ReqStr("address")].EntireRow.Insert(Excel.XlInsertShiftDirection.xlShiftDown);
                break;
            case "restoreColumnWidths":
            {
                var ws = Ws();
                foreach (var c in e.Arr("widths")!.OfType<JsonObject>())
                    ws.Range[c.ReqStr("column") + "1"].EntireColumn.ColumnWidth = c.Num("width");
                break;
            }
            case "restoreView":
            {
                var ws = Ws();
                ws.Activate();
                var w = app.ActiveWindow;
                w.FreezePanes = false;
                w.SplitRow = e.Int("splitRow") ?? 0;
                w.SplitColumn = e.Int("splitColumn") ?? 0;
                if (e.Bool("freeze") == true) w.FreezePanes = true;
                w.ScrollRow = Math.Max(1, e.Int("scrollRow") ?? 1);
                w.ScrollColumn = Math.Max(1, e.Int("scrollColumn") ?? 1);
                if (e.Str("activeSheet") is { } active && active != ws.Name)
                    foreach (Excel.Worksheet s in wb.Worksheets)
                        if (s.Name == active) { s.Activate(); break; }
                break;
            }
            case "unlistTable":
            {
                var ws = Ws();
                var lo = ws.ListObjects[e.ReqStr("name")];
                lo.TableStyle = "";
                lo.Unlist();
                break;
            }
            case "deleteFormatConditions":
            {
                var fcs = Ws().Range[e.ReqStr("address")].FormatConditions;
                var keep = e.Int("keep") ?? 0;
                // Top10, Databar, UniqueValues… are not FormatCondition objects: delete late-bound.
                while (fcs.Count > keep) ((dynamic)fcs.Item(fcs.Count)).Delete();
                break;
            }
            case "restoreAutoFilter":
            {
                var ws = Ws();
                if (ws.AutoFilterMode) ws.AutoFilterMode = false;
                if (e.Str("address") is { } addr) ws.Range[addr].AutoFilter();
                break;
            }
            case "deleteSheet":
            {
                var ws = Ws("name");
                var alerts = app.DisplayAlerts;
                app.DisplayAlerts = false;
                try { ws.Delete(); }
                finally { app.DisplayAlerts = alerts; }
                break;
            }
            case "renameSheet":
                Ws("from").Name = e.ReqStr("to");
                break;
            case "insertCells":
                Ws().Range[e.ReqStr("address")].Insert(Excel.XlInsertShiftDirection.xlShiftDown);
                break;
            case "merge":
            {
                var ws = Ws();
                var alerts = app.DisplayAlerts;
                app.DisplayAlerts = false;
                try
                {
                    foreach (var a in e.Arr("areas")!) ws.Range[a!.GetValue<string>()].Merge();
                }
                finally { app.DisplayAlerts = alerts; }
                break;
            }
            case "deleteChart":
                ((Excel.ChartObject)((Excel.ChartObjects)Ws().ChartObjects()).Item(e.ReqStr("name"))).Delete();
                break;
            case "deleteValidation":
                Ws().Range[e.ReqStr("address")].Validation.Delete();
                break;
            case "protect":
                Ws().Protect(AllowFormattingColumns: true, AllowSorting: true, AllowFiltering: true);
                break;
            case "unprotect":
                Ws().Unprotect();
                break;
            case "restoreHidden":
            {
                Excel.Worksheet Named(string n)
                {
                    foreach (Excel.Worksheet ws in wb.Worksheets) if (ws.Name == n) return ws;
                    throw new BridgeException("sheet_not_found", $"Sheet '{n}' no longer exists; cannot undo this step.");
                }
                foreach (var r in e.Arr("rows")!.OfType<JsonObject>())
                    Named(r.ReqStr("sheet")).Range[r.ReqStr("address")].EntireRow.Hidden = true;
                foreach (var col in e.Arr("columns")!.OfType<JsonObject>())
                    Named(col.ReqStr("sheet")).Range[col.ReqStr("address")].EntireColumn.Hidden = true;
                foreach (var s in e.Arr("sheets")!.OfType<JsonObject>())
                    Named(s.ReqStr("name")).Visible = (Excel.XlSheetVisibility)(s.Int("visible") ?? 0);
                break;
            }
            case "deleteNames":
                foreach (var n in e.Arr("names")!)
                    try { wb.Names.Item(n!.GetValue<string>()).Delete(); }
                    catch (System.Runtime.InteropServices.COMException) { /* already gone */ }
                break;
            default:
                throw new BridgeException("bad_journal", $"Unknown undo step '{e.Str("kind")}'.");
        }
    }
}
