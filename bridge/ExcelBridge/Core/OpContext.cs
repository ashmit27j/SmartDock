using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using Excel = Microsoft.Office.Interop.Excel;

namespace AutoExcel.Bridge.Core;

/// <summary>Per-request state handed to every operation.</summary>
public sealed class OpContext(Excel.Application app, JsonObject p, bool dryRun)
{
    public Excel.Application App { get; } = app;
    public JsonObject P { get; } = p;
    public bool DryRun { get; } = dryRun;
    public List<JsonObject> Inverses { get; } = [];

    private Excel.Workbook? _wb;

    public Excel.Workbook Workbook => _wb ??= ResolveWorkbook();

    private Excel.Workbook ResolveWorkbook()
    {
        var name = P.Str("workbook");
        if (name is null)
            return App.ActiveWorkbook ?? throw new BridgeException("no_workbook", "No workbook is open in Excel.");
        foreach (Excel.Workbook wb in App.Workbooks)
            if (string.Equals(wb.Name, name, StringComparison.OrdinalIgnoreCase)) return wb;
        throw new BridgeException("not_found", $"Workbook '{name}' is not open.");
    }

    public Excel.Worksheet Sheet(string? name = null)
    {
        name ??= P.Str("sheet");
        if (name is null)
            return Workbook.ActiveSheet as Excel.Worksheet
                ?? throw new BridgeException("not_found", "The active sheet is not a worksheet (is a chart selected?).");
        foreach (Excel.Worksheet ws in Workbook.Worksheets)
            if (string.Equals(ws.Name, name, StringComparison.OrdinalIgnoreCase)) return ws;
        throw new BridgeException("sheet_not_found", $"There is no sheet named '{name}'.");
    }

    /// <summary>Resolve "A1:F200", "Sheet 1!A1", "'My Sheet'!B:B", a named range or a table name.</summary>
    public Excel.Range Range(string key = "range") => ResolveRange(P.ReqStr(key));

    public Excel.Range ResolveRange(string spec)
    {
        string? sheet = null;
        var addr = spec.Trim();
        var bang = addr.LastIndexOf('!');
        if (bang > 0)
        {
            sheet = addr[..bang].Trim().Trim('\'').Replace("''", "'");
            addr = addr[(bang + 1)..];
        }
        var ws = Sheet(sheet);
        try
        {
            return ws.Range[addr];
        }
        catch (COMException)
        {
            foreach (Excel.Worksheet s in Workbook.Worksheets)
                foreach (Excel.ListObject lo in s.ListObjects)
                    if (string.Equals(lo.Name, addr, StringComparison.OrdinalIgnoreCase)) return lo.Range;
            throw new BridgeException("bad_range", $"'{spec}' is not a valid range, name or table.");
        }
    }

    public void Inverse(JsonObject entry) => Inverses.Add(entry);

    /// <summary>Snapshot cell contents for undo, refusing very large ranges (use a checkpoint instead).</summary>
    public void SnapshotCells(Excel.Range r, long maxCells = 250_000)
    {
        if (DryRun) return;
        if (Cells.CellCount(r) > maxCells)
            throw new BridgeException("too_large",
                $"{Cells.Addr(r)} has more than {maxCells:N0} cells; save a checkpoint first (journal.checkpoint).");
        Inverse(Cells.Snapshot(r));
    }

    public void SnapshotProp(Excel.Range r, string prop)
    {
        if (DryRun) return;
        var blocks = new JsonArray();
        var budget = 20_000;
        Props.Capture(r, prop, blocks, ref budget);
        Inverse(new JsonObject
        {
            ["kind"] = "restoreProp", ["sheet"] = Cells.SheetOf(r), ["prop"] = prop, ["blocks"] = blocks,
        });
    }
}
