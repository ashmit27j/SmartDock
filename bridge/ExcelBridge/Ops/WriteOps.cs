using System.Text.Json.Nodes;
using AutoExcel.Bridge.Core;
using Excel = Microsoft.Office.Interop.Excel;

namespace AutoExcel.Bridge.Ops;

public static class WriteOps
{
    public const int PreviewRows = 8;

    public static void Register()
    {
        Registry.Add("write.values", true, Values);
        Registry.Add("write.formula", true, Formula);
        Registry.Add("write.fillDown", true, FillDown);
    }

    /// <summary>Before/after preview grid (first rows) for the Plan/Preview DiffGrid.</summary>
    public static JsonObject Diff(Excel.Range r, object?[,]? after, string? note = null)
    {
        var rows = Math.Min(r.Rows.Count, PreviewRows);
        var head = r.get_Resize(rows, Math.Min(r.Columns.Count, 12));
        var res = new JsonObject
        {
            ["sheet"] = Cells.SheetOf(r),
            ["address"] = Cells.Addr(r),
            ["startRow"] = r.Row,
            ["startColumn"] = Cells.ColumnLetter(r.Column),
            ["before"] = Cells.ToJson(Cells.To2D(head.Value2)),
            ["totalRows"] = r.Rows.Count,
        };
        if (after is not null)
        {
            var trimmed = new object?[Math.Min(after.GetLength(0), PreviewRows), Math.Min(after.GetLength(1), 12)];
            for (var i = 0; i < trimmed.GetLength(0); i++)
                for (var j = 0; j < trimmed.GetLength(1); j++) trimmed[i, j] = after[i, j];
            res["after"] = Cells.ToJson(trimmed);
        }
        if (note is not null) res["note"] = note;
        return res;
    }

    /// <summary>Write a 2-D block of values starting at the range's top-left cell, as if typed.</summary>
    private static JsonNode Values(OpContext c)
    {
        var values = Cells.FromJson(c.P.Arr("values") ?? throw BridgeException.BadParams("'values' is required"));
        var start = (Excel.Range)c.Range().Cells[1, 1];
        var target = start.get_Resize(values.GetLength(0), values.GetLength(1));
        if (c.DryRun) return Diff(target, values);
        c.SnapshotCells(target);
        Cells.SetFormulas(target, Cells.ToComArray(values));
        return new JsonObject { ["address"] = $"{Cells.SheetOf(target)}!{Cells.Addr(target)}" };
    }

    /// <summary>
    /// Put one formula into every cell of the range. Relative references adjust per cell,
    /// exactly like filling: "=C2*D2" on E2:E100 yields =C3*D3 in E3, and so on.
    /// </summary>
    private static JsonNode Formula(OpContext c)
    {
        var r = c.Range();
        var formula = c.P.ReqStr("formula");
        if (!formula.StartsWith('=')) formula = "=" + formula;
        if (c.DryRun)
        {
            var after = new object?[Math.Min(r.Rows.Count, PreviewRows), 1];
            after[0, 0] = formula;
            return Diff(r, after, $"Formula {formula} in {Cells.Addr(r)} (references adjust per row)");
        }
        c.SnapshotCells(r);
        Cells.SetFormulas(r, formula);
        var errors = 0;
        foreach (var v in Cells.To2D(r.Value2)) if (v is int) errors++;
        return new JsonObject { ["address"] = Cells.Addr(r), ["errorCells"] = errors };
    }

    private static JsonNode FillDown(OpContext c)
    {
        var r = c.Range();
        if (c.DryRun) return Diff(r, null, $"Copy row {r.Row} down through {Cells.Addr(r)}");
        c.SnapshotCells(r);
        r.FillDown();
        return new JsonObject { ["address"] = Cells.Addr(r) };
    }
}
