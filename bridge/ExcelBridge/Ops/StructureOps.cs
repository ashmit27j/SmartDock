using System.Text.Json.Nodes;
using AutoExcel.Bridge.Core;
using Excel = Microsoft.Office.Interop.Excel;

namespace AutoExcel.Bridge.Ops;

public static class StructureOps
{
    public static void Register()
    {
        Registry.Add("structure.insertColumns", true, InsertColumns);
        Registry.Add("structure.insertRows", true, InsertRows);
        Registry.Add("structure.deleteRows", true, DeleteRows);
        Registry.Add("structure.addSheet", true, AddSheet);
        Registry.Add("structure.renameSheet", true, RenameSheet);
        Registry.Add("view.freezePanes", true, FreezePanes);
        Registry.Add("table.create", true, CreateTable);
    }

    private static JsonObject Note(string sheet, string address, string note) =>
        new() { ["sheet"] = sheet, ["address"] = address, ["note"] = note };

    private static JsonNode InsertColumns(OpContext c)
    {
        var ws = c.Sheet();
        var before = Cells.ColumnNumber(c.P.ReqStr("before"));
        var count = Math.Clamp(c.P.Int("count") ?? 1, 1, 100);
        var first = Cells.ColumnLetter(before);
        var last = Cells.ColumnLetter(before + count - 1);
        var headers = c.P.Arr("headers");
        var headerRow = c.P.Int("headerRow") ?? 1;
        if (c.DryRun)
            return Note(ws.Name, $"{first}:{last}", $"Insert {count} column(s) before {first}" +
                (headers is null ? "" : $" with header(s) {headers.ToJsonString()}"));

        ws.Range[$"{first}:{last}"].EntireColumn.Insert(Excel.XlInsertShiftDirection.xlShiftToRight);
        c.Inverse(new JsonObject { ["kind"] = "deleteColumns", ["sheet"] = ws.Name, ["address"] = $"{first}:{last}" });
        if (headers is not null)
            for (var i = 0; i < Math.Min(headers.Count, count); i++)
                ((Excel.Range)ws.Cells[headerRow, before + i]).Value2 = JsonExt.ToCom(headers[i]);
        return new JsonObject { ["columns"] = $"{first}:{last}" };
    }

    private static JsonNode InsertRows(OpContext c)
    {
        var ws = c.Sheet();
        var before = c.P.Int("before") ?? throw BridgeException.BadParams("'before' (row number) is required");
        var count = Math.Clamp(c.P.Int("count") ?? 1, 1, 10_000);
        var addr = $"{before}:{before + count - 1}";
        if (c.DryRun) return Note(ws.Name, addr, $"Insert {count} row(s) before row {before}");
        ws.Range[addr].EntireRow.Insert(Excel.XlInsertShiftDirection.xlShiftDown);
        c.Inverse(new JsonObject { ["kind"] = "deleteRows", ["sheet"] = ws.Name, ["address"] = addr });
        return new JsonObject { ["rows"] = addr };
    }

    private static JsonNode DeleteRows(OpContext c)
    {
        var r = c.Range();
        var ws = (Excel.Worksheet)r.Worksheet;
        var rows = r.EntireRow;
        var used = ws.UsedRange;
        var lastCol = used.Column + used.Columns.Count - 1;
        // Only the used columns of the deleted rows need saving.
        var content = ws.Range[ws.Cells[r.Row, 1], ws.Cells[r.Row + r.Rows.Count - 1, Math.Max(1, lastCol)]];
        var addr = $"{r.Row}:{r.Row + r.Rows.Count - 1}";
        if (c.DryRun) return WriteOps.Diff(content, null, $"Delete rows {addr} ({r.Rows.Count} rows)");

        c.SnapshotCells(content);
        c.Inverse(new JsonObject { ["kind"] = "insertRows", ["sheet"] = ws.Name, ["address"] = addr });
        rows.Delete(Excel.XlDeleteShiftDirection.xlShiftUp);
        return new JsonObject { ["deleted"] = addr };
    }

    private static JsonNode AddSheet(OpContext c)
    {
        var wb = c.Workbook;
        var name = c.P.Str("name");
        if (c.DryRun) return Note(name ?? "(new)", "", $"Add sheet {name}");
        var last = (Excel.Worksheet)wb.Worksheets[wb.Worksheets.Count];
        var ws = (Excel.Worksheet)wb.Worksheets.Add(After: last);
        if (name is not null) ws.Name = name;
        c.Inverse(new JsonObject { ["kind"] = "deleteSheet", ["name"] = ws.Name });
        return new JsonObject { ["sheet"] = ws.Name };
    }

    private static JsonNode RenameSheet(OpContext c)
    {
        var ws = c.Sheet();
        var to = c.P.ReqStr("newName");
        var from = ws.Name;
        if (c.DryRun) return Note(from, "", $"Rename '{from}' to '{to}'");
        ws.Name = to;
        c.Inverse(new JsonObject { ["kind"] = "renameSheet", ["from"] = to, ["to"] = from });
        return new JsonObject { ["sheet"] = to };
    }

    /// <summary>Freeze panes. mode: topRow | firstColumn | atCell (freeze above and left of cell) | none.</summary>
    private static JsonNode FreezePanes(OpContext c)
    {
        var ws = c.Sheet();
        var mode = c.P.Str("mode") ?? "topRow";
        var cell = c.P.Str("cell");
        var rows = c.P.Int("rows");
        if (c.DryRun) return Note(ws.Name, cell ?? "", $"Freeze panes: {mode}{(rows is null ? "" : $" ({rows} rows)")}");

        var previousActive = (c.Workbook.ActiveSheet as Excel.Worksheet)?.Name;
        ws.Activate();
        var w = c.App.ActiveWindow;
        c.Inverse(new JsonObject
        {
            ["kind"] = "restoreView",
            ["sheet"] = ws.Name,
            ["freeze"] = w.FreezePanes,
            ["splitRow"] = w.SplitRow,
            ["splitColumn"] = w.SplitColumn,
            ["scrollRow"] = w.ScrollRow,
            ["scrollColumn"] = w.ScrollColumn,
            ["activeSheet"] = previousActive,
        });

        w.FreezePanes = false;
        w.SplitRow = 0;
        w.SplitColumn = 0;
        if (mode == "none") return new JsonObject { ["frozen"] = false };

        w.ScrollRow = 1;
        w.ScrollColumn = 1;
        switch (mode)
        {
            case "topRow": w.SplitRow = rows ?? 1; break;
            case "firstColumn": w.SplitColumn = c.P.Int("columns") ?? 1; break;
            case "atCell":
            {
                var target = ws.Range[cell ?? throw BridgeException.BadParams("'cell' is required for atCell")];
                w.SplitRow = target.Row - 1;
                w.SplitColumn = target.Column - 1;
                break;
            }
            default: throw BridgeException.BadParams("mode must be topRow, firstColumn, atCell or none");
        }
        w.FreezePanes = true;
        return new JsonObject { ["frozen"] = true, ["splitRow"] = w.SplitRow, ["splitColumn"] = w.SplitColumn };
    }

    private static JsonNode CreateTable(OpContext c)
    {
        var r = c.Range();
        var ws = (Excel.Worksheet)r.Worksheet;
        var hasHeaders = c.P.Bool("hasHeaders") ?? true;
        var style = c.P.Str("style") ?? "TableStyleMedium2";
        var name = c.P.Str("name");
        if (r.ListObject is not null)
            throw new BridgeException("conflict", $"{Cells.Addr(r)} is already part of table '{r.ListObject.Name}'.");
        if (c.DryRun) return WriteOps.Diff(r, null, $"Convert {Cells.Addr(r)} to a table ({style})");

        // Excel may rewrite blank/duplicate headers ("Column1"): keep the header row for undo.
        var header = (Excel.Range)r.Rows[1];
        c.SnapshotCells(header);
        if (ws.AutoFilterMode)
        {
            c.Inverse(new JsonObject
            {
                ["kind"] = "restoreAutoFilter", ["sheet"] = ws.Name, ["address"] = Cells.Addr(ws.AutoFilter.Range),
            });
            ws.AutoFilterMode = false;
        }

        var lo = ws.ListObjects.Add(Excel.XlListObjectSourceType.xlSrcRange, r, Type.Missing,
            hasHeaders ? Excel.XlYesNoGuess.xlYes : Excel.XlYesNoGuess.xlNo);
        if (name is not null) lo.Name = name;
        lo.TableStyle = style;
        c.Inverse(new JsonObject { ["kind"] = "unlistTable", ["sheet"] = ws.Name, ["name"] = lo.Name });
        return new JsonObject { ["table"] = lo.Name, ["range"] = Cells.Addr(lo.Range) };
    }
}
