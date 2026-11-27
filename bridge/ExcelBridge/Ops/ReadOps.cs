using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using SmartDock.Bridge.Core;
using Excel = Microsoft.Office.Interop.Excel;

namespace SmartDock.Bridge.Ops;

/// <summary>Read-only ops: context for the agent, range reads, error audit.</summary>
public static class ReadOps
{
    public static void Register()
    {
        Registry.Add("context.snapshot", false, Snapshot);
        Registry.Add("context.selection", false, Selection);
        Registry.Add("read.range", false, ReadRange);
        Registry.Add("read.tables", false, c => Tables(c.Workbook));
        Registry.Add("audit.errors", false, Errors);
        Registry.Add("read.format", false, ReadFormat);
    }

    /// <summary>Formatting of a range (null = mixed), plus the sheet's freeze/table state. Used by verify.</summary>
    private static JsonNode ReadFormat(OpContext c)
    {
        var r = c.Range();
        var ws = (Excel.Worksheet)r.Worksheet;
        var props = new JsonObject();
        foreach (var prop in Props.Known)
        {
            var v = Props.Get(r, prop);
            props[prop] = Cells.IsMixed(v) ? null : Props.ToJson(v);
        }
        var res = new JsonObject
        {
            ["sheet"] = ws.Name,
            ["address"] = Cells.Addr(r),
            ["format"] = props,
            ["conditionalFormats"] = r.FormatConditions.Count,
            ["table"] = r.ListObject?.Name,
        };
        if ((c.Workbook.ActiveSheet as Excel.Worksheet)?.Name == ws.Name && c.App.ActiveWindow is { } w)
            res["freeze"] = new JsonObject { ["frozen"] = w.FreezePanes, ["splitRow"] = w.SplitRow, ["splitColumn"] = w.SplitColumn };
        return res;
    }

    private static bool LooksLikeDate(string? fmt) =>
        fmt is not null && fmt != "General" && !fmt.Contains('0') && !fmt.Contains('#') &&
        (fmt.Contains('d') || fmt.Contains('y') || (fmt.Contains('m') && !fmt.Contains('h')));

    private static JsonNode? Display(object? v, string? fmt)
    {
        if (v is double d && LooksLikeDate(fmt) && d is > 0 and < 2958466)
        {
            var dt = DateTime.FromOADate(d);
            return JsonValue.Create(dt.TimeOfDay == TimeSpan.Zero ? dt.ToString("yyyy-MM-dd") : dt.ToString("yyyy-MM-dd HH:mm"));
        }
        return JsonExt.FromCom(v);
    }

    /// <summary>Cheap workbook context for the agent (§5 step 1): never the whole sheet.</summary>
    private static JsonNode Snapshot(OpContext c)
    {
        var app = c.App;
        if (app.ActiveWorkbook is null)
            return new JsonObject { ["excelVersion"] = app.Version, ["workbook"] = null };

        var wb = c.Workbook;
        var sampleRows = Math.Clamp(c.P.Int("sampleRows") ?? 20, 0, 100);
        var maxCols = Math.Clamp(c.P.Int("maxColumns") ?? 30, 1, 100);

        var sheets = new JsonArray();
        foreach (Excel.Worksheet ws in wb.Worksheets)
            sheets.Add(new JsonObject
            {
                ["name"] = ws.Name,
                ["usedRange"] = Cells.Addr(ws.UsedRange),
                ["visible"] = ws.Visible == Excel.XlSheetVisibility.xlSheetVisible,
                ["protected"] = ws.ProtectContents,
            });

        var names = new JsonArray();
        foreach (Excel.Name n in wb.Names)
        {
            if (!n.Visible) continue;
            names.Add(new JsonObject { ["name"] = n.Name, ["refersTo"] = n.RefersTo?.ToString() });
        }

        var result = new JsonObject
        {
            ["excelVersion"] = app.Version,
            ["excel"] = ExcelFeatures.For(app),
            ["workbook"] = wb.Name,
            ["path"] = wb.FullName,
            ["activeSheet"] = (wb.ActiveSheet as Excel.Worksheet)?.Name,
            ["selection"] = SelectionAddress(app),
            ["sheets"] = sheets,
            ["tables"] = Tables(wb),
            ["names"] = names,
        };

        if (wb.ActiveSheet is Excel.Worksheet active)
            result["preview"] = Preview(active, sampleRows, maxCols);
        return result;
    }

    private static JsonObject Preview(Excel.Worksheet ws, int sampleRows, int maxCols)
    {
        var used = ws.UsedRange;
        var rows = Math.Min(used.Rows.Count, sampleRows + 1);
        var cols = Math.Min(used.Columns.Count, maxCols);
        var area = used.get_Resize(rows, cols);
        var values = Cells.To2D(area.Value2);
        var firstRow = used.Row;
        var firstCol = used.Column;

        var columns = new JsonArray();
        var formats = new string?[cols];
        for (var j = 0; j < cols; j++)
        {
            var dataCell = (Excel.Range)ws.Cells[firstRow + Math.Min(1, rows - 1), firstCol + j];
            formats[j] = dataCell.NumberFormat as string;
            var kinds = new HashSet<string>();
            for (var i = 1; i < rows; i++)
                kinds.Add(values[i, j] switch
                {
                    null => "",
                    double when LooksLikeDate(formats[j]) => "date",
                    double => "number",
                    bool => "boolean",
                    int => "error",
                    _ => "text",
                });
            kinds.Remove("");
            columns.Add(new JsonObject
            {
                ["column"] = Cells.ColumnLetter(firstCol + j),
                ["header"] = JsonExt.FromCom(values[0, j]),
                ["type"] = kinds.Count switch { 0 => "empty", 1 => kinds.First(), _ => "mixed" },
                ["numberFormat"] = formats[j],
            });
        }

        var sample = new JsonArray();
        for (var i = 1; i < rows; i++)
        {
            var row = new JsonArray();
            for (var j = 0; j < cols; j++) row.Add(Display(values[i, j], formats[j]));
            sample.Add(row);
        }

        return new JsonObject
        {
            ["sheet"] = ws.Name,
            ["usedRange"] = Cells.Addr(used),
            ["rowCount"] = used.Rows.Count,
            ["columnCount"] = used.Columns.Count,
            ["headerRow"] = firstRow,
            ["columns"] = columns,
            ["sampleRows"] = sample,
            ["truncatedColumns"] = used.Columns.Count > cols,
        };
    }

    private static string? SelectionAddress(Excel.Application app)
    {
        try
        {
            return app.Selection is Excel.Range r ? $"{Cells.SheetOf(r)}!{Cells.Addr(r)}" : null;
        }
        catch (COMException) { return null; }
    }

    private static JsonNode Selection(OpContext c)
    {
        if (c.App.Selection is not Excel.Range r) return new JsonObject { ["selection"] = null };
        var res = new JsonObject
        {
            ["sheet"] = Cells.SheetOf(r),
            ["address"] = Cells.Addr(r),
            ["rows"] = r.Rows.Count,
            ["columns"] = r.Columns.Count,
        };
        if (Cells.CellCount(r) <= 400) res["values"] = Cells.ToJson(Cells.To2D(r.Value2));
        return res;
    }

    private static JsonArray Tables(Excel.Workbook wb)
    {
        var tables = new JsonArray();
        foreach (Excel.Worksheet ws in wb.Worksheets)
            foreach (Excel.ListObject lo in ws.ListObjects)
            {
                var headers = lo.HeaderRowRange is { } h ? Cells.ToJson(Cells.To2D(h.Value2))[0] : null;
                tables.Add(new JsonObject
                {
                    ["name"] = lo.Name,
                    ["sheet"] = ws.Name,
                    ["range"] = Cells.Addr(lo.Range),
                    ["headers"] = headers?.DeepClone(),
                    ["rows"] = lo.ListRows.Count,
                });
            }
        return tables;
    }

    private static JsonNode ReadRange(OpContext c)
    {
        var r = c.Range();
        var max = c.P.Int("maxCells") ?? 5000;
        if (Cells.CellCount(r) > max)
            throw new BridgeException("too_large", $"{Cells.Addr(r)} has more than {max} cells; read a smaller range.");
        var res = new JsonObject
        {
            ["sheet"] = Cells.SheetOf(r),
            ["address"] = Cells.Addr(r),
            ["values"] = Cells.ToJson(Cells.To2D(r.Value2)),
        };
        if (c.P.Bool("formulas") == true) res["formulas"] = Cells.ToJson(Cells.To2D(Cells.GetFormulas(r)));
        if (c.P.Bool("text") == true)
        {
            var text = new JsonArray();
            foreach (Excel.Range row in r.Rows)
            {
                var line = new JsonArray();
                foreach (Excel.Range cell in row.Cells) line.Add(JsonValue.Create(cell.Text as string));
                text.Add(line);
            }
            res["text"] = text;
        }
        return res;
    }

    /// <summary>Error cells (formula results and constants) in the given ranges, or the used range.</summary>
    private static JsonNode Errors(OpContext c)
    {
        var specs = c.P.Arr("ranges")?.Select(n => n!.GetValue<string>()).ToList() ?? [];
        var ranges = specs.Count > 0 ? specs.Select(c.ResolveRange).ToList() : [c.Sheet().UsedRange];
        var found = new JsonArray();
        foreach (var r in ranges)
            foreach (var type in new[] { Excel.XlCellType.xlCellTypeFormulas, Excel.XlCellType.xlCellTypeConstants })
            {
                Excel.Range? errs;
                try { errs = r.SpecialCells(type, Excel.XlSpecialCellsValue.xlErrors); }
                catch (COMException) { continue; } // "No cells were found."
                foreach (Excel.Range cell in errs.Cells)
                {
                    if (found.Count >= 100) break;
                    found.Add(new JsonObject
                    {
                        ["cell"] = $"{Cells.SheetOf(cell)}!{Cells.Addr(cell)}",
                        ["error"] = cell.Text as string,
                        ["formula"] = cell.HasFormula is true ? Cells.GetFormulas(cell) as string : null,
                    });
                }
            }
        return new JsonObject { ["count"] = found.Count, ["errors"] = found };
    }
}
