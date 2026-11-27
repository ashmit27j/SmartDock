using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using SmartDock.Bridge.Core;
using Excel = Microsoft.Office.Interop.Excel;

namespace SmartDock.Bridge.Ops;

/// <summary>
/// Modelling and analysis ops for finance users: unpivot, trace precedents/dependents, refresh,
/// input/formula/link colour coding, a model audit (hard-codes, inconsistent formulas, circular
/// references), sensitivity data tables, goal seek, formula wrapping and anchoring, scaling
/// constants, names from headers and a contents sheet. Everything mutating journals an inverse.
/// </summary>
public static partial class FinanceOps
{
    public static void Register()
    {
        Registry.Add("structure.unpivot", true, Unpivot);
        Registry.Add("audit.trace", false, Trace);
        Registry.Add("audit.model", false, ModelAudit);
        Registry.Add("workbook.refreshAll", false, RefreshAll);
        Registry.Add("format.colorCode", true, ColorCode);
        Registry.Add("analysis.dataTable", true, DataTable);
        Registry.Add("analysis.goalSeek", true, GoalSeek);
        Registry.Add("formula.wrap", true, Wrap);
        Registry.Add("formula.anchor", true, Anchor);
        Registry.Add("write.scale", true, Scale);
        Registry.Add("names.fromHeaders", true, NamesFromHeaders);
        Registry.Add("workbook.contents", true, Contents);
    }

    private static JsonObject Note(Excel.Range r, string note) =>
        new() { ["sheet"] = Cells.SheetOf(r), ["address"] = Cells.Addr(r), ["note"] = note };

    private static Excel.Range Used(OpContext c, Excel.Range r) =>
        c.App.Intersect(r, ((Excel.Worksheet)r.Worksheet).UsedRange)
        ?? throw new BridgeException("empty_range", $"{Cells.Addr(r)} has no data.");

    private static Excel.Range? Special(Excel.Range r, Excel.XlCellType type, object? value = null)
    {
        try { return value is null ? r.SpecialCells(type) : r.SpecialCells(type, value); }
        catch (COMException) { return null; }
    }

    private static string UniqueSheetName(Excel.Workbook wb, string wanted)
    {
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (Excel.Worksheet s in wb.Worksheets) names.Add(s.Name);
        var baseName = wanted.Length > 28 ? wanted[..28] : wanted;
        var name = baseName;
        for (var i = 2; names.Contains(name); i++) name = $"{baseName} {i}";
        return name;
    }

    private static Excel.Worksheet NewSheet(OpContext c, string name, bool first = false)
    {
        var wb = c.Workbook;
        var ws = first
            ? (Excel.Worksheet)wb.Worksheets.Add(Before: wb.Worksheets[1])
            : (Excel.Worksheet)wb.Worksheets.Add(After: wb.Worksheets[wb.Worksheets.Count]);
        ws.Name = UniqueSheetName(wb, name);
        c.Inverse(new JsonObject { ["kind"] = "deleteSheet", ["name"] = ws.Name });
        return ws;
    }

    // ---------- structure.unpivot ----------

    /// <summary>
    /// Wide → long: keep the first <c>idColumns</c> columns, turn every other column header into an
    /// "Attribute" value next to its cell value. Output goes to a new sheet (one row per non-empty cell).
    /// </summary>
    private static JsonNode Unpivot(OpContext c)
    {
        var r = Used(c, c.Range());
        var ids = Math.Max(1, c.P.Int("idColumns") ?? 1);
        var keepBlanks = c.P.Bool("keepBlanks") ?? false;
        var attr = c.P.Str("attributeHeader") ?? "Attribute";
        var valueHeader = c.P.Str("valueHeader") ?? "Value";
        var v = Cells.Values(r);
        int rows = v.GetLength(0), cols = v.GetLength(1);
        if (rows < 2 || cols <= ids)
            throw BridgeException.BadParams($"Unpivot needs a header row and more than {ids} column(s).");
        var outRows = new List<object?[]>();
        var header = new object?[ids + 2];
        for (var j = 0; j < ids; j++) header[j] = v[0, j];
        header[ids] = attr;
        header[ids + 1] = valueHeader;
        outRows.Add(header);
        for (var i = 1; i < rows; i++)
            for (var j = ids; j < cols; j++)
            {
                if (!keepBlanks && (v[i, j] is null || v[i, j] is string { Length: 0 })) continue;
                var row = new object?[ids + 2];
                for (var k = 0; k < ids; k++) row[k] = v[i, k];
                row[ids] = v[0, j];
                row[ids + 1] = v[i, j];
                outRows.Add(row);
            }
        if (outRows.Count > 1_000_000) throw new BridgeException("too_large", "The long table would have more than 1,000,000 rows.");
        var data = new object?[outRows.Count, ids + 2];
        for (var i = 0; i < outRows.Count; i++)
            for (var j = 0; j < ids + 2; j++) data[i, j] = outRows[i][j];
        if (c.DryRun)
            return WriteOps.Diff(r, data, $"Unpivot {Cells.Addr(r)} into {outRows.Count - 1:N0} rows on a new sheet");
        var ws = NewSheet(c, c.P.Str("sheetName") ?? $"{Cells.SheetOf(r)} long");
        var target = ws.Range["A1"].get_Resize(outRows.Count, ids + 2);
        target.Value2 = data; // values, not formulas: text such as "=x" or "00123" stays as it was read
        ((Excel.Range)target.Rows[1]).Font.Bold = true;
        target.Columns.AutoFit();
        return new JsonObject { ["sheet"] = ws.Name, ["address"] = Cells.Addr(target), ["rows"] = outRows.Count - 1 };
    }

    // ---------- audit.trace ----------

    [GeneratedRegex(@"(?:'((?:[^']|'')+)'|([A-Za-z_][A-Za-z0-9_.]*))!(\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?|\$?[A-Z]{1,3}:\$?[A-Z]{1,3}|\$?\d+:\$?\d+)")]
    private static partial Regex SheetRef();

    /// <summary>Precedents and dependents of one cell, including other sheets; optionally draws arrows.</summary>
    private static JsonNode Trace(OpContext c)
    {
        var cell = (Excel.Range)c.Range().Cells[1, 1];
        var ws = (Excel.Worksheet)cell.Worksheet;
        var rows = new List<object?[]>();
        var formula = cell.HasFormula is true ? Cells.GetFormulas(cell) as string : null;

        void Add(string dir, Excel.Range r)
        {
            foreach (Excel.Range area in r.Areas)
            {
                var first = (Excel.Range)area.Cells[1, 1];
                var shown = Cells.CellCount(area) == 1 ? Describe(first) : $"{Cells.CellCount(area):N0} cells";
                rows.Add([dir, Cells.SheetOf(area), Cells.Addr(area), shown]);
            }
        }

        if (formula is not null)
        {
            try { if (cell.DirectPrecedents is Excel.Range p) Add("Precedent", p); } catch (COMException) { }
            foreach (Match m in SheetRef().Matches(formula))
            {
                var sheet = m.Groups[1].Success ? m.Groups[1].Value.Replace("''", "'") : m.Groups[2].Value;
                if (sheet.Equals(ws.Name, StringComparison.OrdinalIgnoreCase)) continue;
                if (sheet.StartsWith('[')) { rows.Add(["Precedent", sheet, m.Groups[3].Value, "external workbook"]); continue; }
                try { Add("Precedent", c.ResolveRange($"'{sheet.Replace("'", "''")}'!{m.Groups[3].Value}")); }
                catch (BridgeException) { rows.Add(["Precedent", sheet, m.Groups[3].Value, "(not found)"]); }
            }
        }
        try { if (cell.DirectDependents is Excel.Range d) Add("Dependent", d); } catch (COMException) { }

        // Dependents on other sheets: formulas that name this sheet and cover this cell.
        var scanned = 0;
        foreach (Excel.Worksheet other in c.Workbook.Worksheets)
        {
            if (other.Name == ws.Name) continue;
            var f = Special(other.UsedRange, Excel.XlCellType.xlCellTypeFormulas);
            if (f is null) continue;
            foreach (Excel.Range area in f.Areas)
            {
                var forms = Cells.To2D(Cells.GetFormulas(area));
                for (var i = 0; i < forms.GetLength(0); i++)
                    for (var j = 0; j < forms.GetLength(1); j++)
                    {
                        if (++scanned > 200_000) goto done;
                        if (forms[i, j] is not string s || !s.Contains(ws.Name, StringComparison.OrdinalIgnoreCase)) continue;
                        foreach (Match m in SheetRef().Matches(s))
                        {
                            var sheet = m.Groups[1].Success ? m.Groups[1].Value.Replace("''", "'") : m.Groups[2].Value;
                            if (!sheet.Equals(ws.Name, StringComparison.OrdinalIgnoreCase)) continue;
                            try
                            {
                                if (c.App.Intersect(ws.Range[m.Groups[3].Value.Replace("$", "")], cell) is not null)
                                {
                                    Add("Dependent", (Excel.Range)area.Cells[i + 1, j + 1]);
                                    break;
                                }
                            }
                            catch (COMException) { }
                        }
                    }
            }
        }
        done:
        if (c.P.Bool("arrows") == true)
        {
            try { cell.ShowPrecedents(); cell.ShowDependents(); } catch (COMException) { }
        }
        var label = $"{ws.Name}!{Cells.Addr(cell)}";
        return new JsonObject
        {
            ["note"] = rows.Count == 0 ? $"{label} has no precedents or dependents." :
                $"{label}{(formula is null ? "" : $" = {formula}")}: {rows.Count(r => (string)r[0]! == "Precedent")} precedent(s), {rows.Count(r => (string)r[0]! == "Dependent")} dependent(s)",
            ["report"] = AnalysisOps.Report($"Trace {label}", ["Direction", "Sheet", "Range", "Value / formula"], rows),
        };
    }

    private static string Describe(Excel.Range cell)
    {
        if (cell.HasFormula is true) return Cells.GetFormulas(cell) as string ?? "";
        return cell.Value2 switch
        {
            null => "(empty)",
            int e => Cells.ErrorText(e),
            var v => Convert.ToString(v, System.Globalization.CultureInfo.InvariantCulture) ?? "",
        };
    }

    // ---------- audit.model ----------

    [GeneratedRegex(@"""[^""]*""")]
    private static partial Regex QuotedText();

    // A literal number that is not part of a reference, a function name or a sheet name.
    [GeneratedRegex(@"(?<![A-Za-z0-9_.$:!\]])(\d+\.?\d*(?:[eE][+-]?\d+)?%?)(?![A-Za-z0-9_(:!$])")]
    private static partial Regex NumberLiteral();

    private static readonly HashSet<string> HarmlessNumbers = ["0", "1", "2", "100", "12", "365", "52", "4", "7", "24", "60", "1000"];

    /// <summary>
    /// The model review a finance reviewer does by hand: hard-coded numbers inside formulas,
    /// formulas that break the pattern of their row or column, circular references, error cells.
    /// </summary>
    private static JsonNode ModelAudit(OpContext c)
    {
        var rows = new List<object?[]>();
        var only = c.P.Str("sheet");
        var limit = 2_000;
        int hard = 0, inconsistent = 0, circular = 0, errors = 0;
        foreach (Excel.Worksheet ws in c.Workbook.Worksheets)
        {
            if (only is not null && !ws.Name.Equals(only, StringComparison.OrdinalIgnoreCase)) continue;
            if (ws.CircularReference is Excel.Range circ)
            {
                circular++;
                rows.Add(["error", ws.Name, Cells.Addr(circ), "Circular reference", Describe(circ)]);
            }
            var f = Special(ws.UsedRange, Excel.XlCellType.xlCellTypeFormulas);
            if (f is null) continue;
            foreach (Excel.Range area in f.Areas)
            {
                if (Cells.CellCount(area) > 300_000) continue;
                var a1 = Cells.To2D(Cells.GetFormulas(area));
                var vals = Cells.Values(area);
                for (var i = 0; i < a1.GetLength(0); i++)
                    for (var j = 0; j < a1.GetLength(1); j++)
                    {
                        if (a1[i, j] is not string s || s.Length == 0 || s[0] != '=') continue;
                        var addr = $"{Cells.ColumnLetter(area.Column + j)}{area.Row + i}";
                        if (vals[i, j] is int e)
                        {
                            errors++;
                            if (rows.Count < limit) rows.Add(["error", ws.Name, addr, $"Shows {Cells.ErrorText(e)}", s]);
                        }
                        var bare = QuotedText().Replace(s, "\"\"");
                        var nums = NumberLiteral().Matches(bare).Select(m => m.Value).Where(n => !HarmlessNumbers.Contains(n)).Distinct().ToList();
                        if (nums.Count > 0)
                        {
                            hard++;
                            if (rows.Count < limit) rows.Add(["warning", ws.Name, addr, $"Hard-coded {string.Join(", ", nums)} inside a formula", s]);
                        }
                    }
            }
            // Inconsistent formulas: a cell whose R1C1 differs from both neighbours, which agree with each other.
            foreach (Excel.Range area in f.Areas)
            {
                if (Cells.CellCount(area) > 300_000) continue;
                var r1 = Cells.To2D(area.FormulaR1C1);
                var a1 = Cells.To2D(Cells.GetFormulas(area));
                int n = r1.GetLength(0), m = r1.GetLength(1);
                for (var i = 0; i < n; i++)
                    for (var j = 0; j < m; j++)
                    {
                        if (r1[i, j] is not string me || me.Length == 0 || me[0] != '=') continue;
                        bool Odd(object? a, object? b) => a is string x && b is string y && x == y && x != me && x.Length > 0 && x[0] == '=';
                        if ((j > 0 && j < m - 1 && Odd(r1[i, j - 1], r1[i, j + 1])) || (i > 0 && i < n - 1 && Odd(r1[i - 1, j], r1[i + 1, j])))
                        {
                            inconsistent++;
                            var addr = $"{Cells.ColumnLetter(area.Column + j)}{area.Row + i}";
                            if (rows.Count < limit) rows.Add(["warning", ws.Name, addr, "Formula differs from its neighbours", a1[i, j] as string]);
                        }
                    }
            }
        }
        var note = rows.Count == 0 ? "No issues found: no hard-codes in formulas, no broken patterns, no circular references."
            : $"{hard} hard-code(s), {inconsistent} inconsistent formula(s), {circular} circular reference(s), {errors} error cell(s)";
        return new JsonObject
        {
            ["note"] = note,
            ["report"] = AnalysisOps.Report("Model audit", ["Severity", "Sheet", "Cell", "Issue", "Formula"], rows),
        };
    }

    // ---------- workbook.refreshAll ----------

    private static JsonNode RefreshAll(OpContext c)
    {
        var wb = c.Workbook;
        int connections = 0, pivots = 0;
        try { connections = wb.Connections.Count; } catch (COMException) { }
        foreach (Excel.Worksheet ws in wb.Worksheets)
            try { pivots += ((Excel.PivotTables)ws.PivotTables()).Count; } catch (COMException) { }
        if (c.DryRun) return new JsonObject { ["note"] = $"Refresh {connections} connection(s)/queries and {pivots} pivot table(s), then recalculate" };
        wb.RefreshAll();
        try { c.App.CalculateUntilAsyncQueriesDone(); } catch (COMException) { }
        c.App.Calculate();
        return new JsonObject
        {
            ["note"] = $"Refreshed {connections} connection(s)/queries and {pivots} pivot table(s) at {DateTime.Now:HH:mm}",
            ["connections"] = connections, ["pivots"] = pivots,
        };
    }

    // ---------- format.colorCode ----------

    /// <summary>Banker's convention: hard-coded inputs blue, formulas black, links to other sheets green.</summary>
    private static JsonNode ColorCode(OpContext c)
    {
        var r = Used(c, c.Range());
        var input = Cells.ParseColor(c.P.Str("inputs") ?? "#0000FF");
        var calc = Cells.ParseColor(c.P.Str("formulas") ?? "#000000");
        var link = Cells.ParseColor(c.P.Str("links") ?? "#008000");
        var consts = Special(r, Excel.XlCellType.xlCellTypeConstants, 1); // numbers only
        var forms = Special(r, Excel.XlCellType.xlCellTypeFormulas);
        if (c.DryRun)
            return Note(r, $"Colour {Count(consts):N0} input number(s) blue, {Count(forms):N0} formula(s) black or green (links to other sheets)");
        c.SnapshotProp(r, "Font.Color");
        if (consts is not null) consts.Font.Color = input;
        int links = 0;
        if (forms is not null)
        {
            forms.Font.Color = calc;
            foreach (Excel.Range area in forms.Areas)
            {
                var fs = Cells.To2D(Cells.GetFormulas(area));
                for (var i = 0; i < fs.GetLength(0); i++)
                    for (var j = 0; j < fs.GetLength(1); j++)
                        if (fs[i, j] is string s && s.Contains('!'))
                        {
                            ((Excel.Range)area.Cells[i + 1, j + 1]).Font.Color = link;
                            if (++links > 50_000) goto done;
                        }
            }
        }
        done:
        return new JsonObject { ["address"] = Cells.Addr(r), ["inputs"] = Count(consts), ["formulas"] = Count(forms), ["links"] = links };
    }

    private static long Count(Excel.Range? r)
    {
        if (r is null) return 0;
        long n = 0;
        foreach (Excel.Range a in r.Areas) n += Cells.CellCount(a);
        return n;
    }

    // ---------- analysis.dataTable ----------

    /// <summary>
    /// Sensitivity table (What-If → Data Table). Lays out the grid at <c>at</c>: the corner links to
    /// <c>output</c>, row-input values run across, column-input values run down, then Range.Table
    /// fills the body. Excel requires the input cells to be on the same sheet as the table.
    /// </summary>
    private static JsonNode DataTable(OpContext c)
    {
        var output = c.Range("output");
        var at = (Excel.Range)c.Range("at").Cells[1, 1];
        var rowInput = c.P.Str("rowInput") is { } ri ? c.ResolveRange(ri) : null;
        var colInput = c.P.Str("columnInput") is { } ci ? c.ResolveRange(ci) : null;
        if (rowInput is null && colInput is null) throw BridgeException.BadParams("Give rowInput, columnInput or both.");
        var rowVals = c.P.Arr("rowValues")?.Select(JsonExt.ToCom).ToArray() ?? [];
        var colVals = c.P.Arr("columnValues")?.Select(JsonExt.ToCom).ToArray() ?? [];
        if (rowInput is not null && rowVals.Length == 0) throw BridgeException.BadParams("rowValues is required with rowInput.");
        if (colInput is not null && colVals.Length == 0) throw BridgeException.BadParams("columnValues is required with columnInput.");
        var tableSheet = Cells.SheetOf(at);
        foreach (var input in new[] { rowInput, colInput })
            if (input is not null && Cells.SheetOf(input) != tableSheet)
                throw BridgeException.BadParams($"Excel needs the input cell ({Cells.SheetOf(input)}!{Cells.Addr(input)}) on the same sheet as the table ({tableSheet}). Put the table on {Cells.SheetOf(input)}.");

        // One-variable tables: a column of values with the formula to the right of the header row,
        // or a row of values with the formula below. Two-variable: formula in the corner.
        int nRows = Math.Max(1, colVals.Length) + 1, nCols = Math.Max(1, rowVals.Length) + 1;
        var block = at.get_Resize(nRows, nCols);
        var outRef = Cells.SheetOf(output) == tableSheet
            ? (string)output.get_Address(true, true)
            : $"'{Cells.SheetOf(output).Replace("'", "''")}'!{output.get_Address(true, true)}";
        var layout = new object?[nRows, nCols];
        if (rowInput is not null && colInput is not null)
        {
            layout[0, 0] = "=" + outRef;
            for (var j = 0; j < rowVals.Length; j++) layout[0, j + 1] = rowVals[j];
            for (var i = 0; i < colVals.Length; i++) layout[i + 1, 0] = colVals[i];
        }
        else if (colInput is not null)
        {
            layout[0, 1] = "=" + outRef;
            for (var i = 0; i < colVals.Length; i++) layout[i + 1, 0] = colVals[i];
        }
        else
        {
            layout[1, 0] = "=" + outRef;
            for (var j = 0; j < rowVals.Length; j++) layout[0, j + 1] = rowVals[j];
            block = at.get_Resize(2, nCols);
        }
        if (c.DryRun)
            return WriteOps.Diff(block, layout, $"Sensitivity of {Cells.SheetOf(output)}!{Cells.Addr(output)} at {tableSheet}!{Cells.Addr(block)}");
        c.SnapshotCells(block);
        var trimmed = new object?[block.Rows.Count, block.Columns.Count];
        for (var i = 0; i < trimmed.GetLength(0); i++)
            for (var j = 0; j < trimmed.GetLength(1); j++) trimmed[i, j] = layout[i, j];
        Cells.SetFormulas(block, Cells.ToComArray(trimmed));
        if (rowInput is not null && colInput is not null) block.Table(rowInput, colInput);
        else if (colInput is not null) block.Table(Type.Missing, colInput);
        else block.Table(rowInput, Type.Missing);
        ((Excel.Range)block.Rows[1]).Font.Bold = true;
        ((Excel.Range)block.Columns[1]).Font.Bold = true;
        return new JsonObject { ["address"] = $"{tableSheet}!{Cells.Addr(block)}" };
    }

    // ---------- analysis.goalSeek ----------

    private static JsonNode GoalSeek(OpContext c)
    {
        var set = (Excel.Range)c.Range("set").Cells[1, 1];
        var by = (Excel.Range)c.Range("by").Cells[1, 1];
        var to = c.P.Num("to") ?? throw BridgeException.BadParams("'to' (target value) is required.");
        if (set.HasFormula is not true) throw BridgeException.BadParams($"{Cells.Addr(set)} must contain a formula.");
        if (by.HasFormula is true) throw BridgeException.BadParams($"{Cells.Addr(by)} must be a typed value, not a formula.");
        if (c.DryRun) return Note(by, $"Change {Cells.SheetOf(by)}!{Cells.Addr(by)} until {Cells.SheetOf(set)}!{Cells.Addr(set)} = {to}");
        c.SnapshotCells(by);
        var ok = set.GoalSeek(to, by);
        return new JsonObject
        {
            ["note"] = ok
                ? $"{Cells.Addr(by)} = {Convert.ToString(by.Value2, System.Globalization.CultureInfo.InvariantCulture)} makes {Cells.Addr(set)} = {Convert.ToString(set.Value2, System.Globalization.CultureInfo.InvariantCulture)}"
                : "Goal Seek couldn't find a solution; the input was left at Excel's last try (Undo restores it).",
            ["found"] = ok, ["value"] = JsonExt.FromCom(by.Value2),
        };
    }

    // ---------- formula.wrap ----------

    private static JsonNode Wrap(OpContext c)
    {
        var r = Used(c, c.Range());
        var fn = (c.P.Str("fn") ?? "iferror").ToLowerInvariant();
        var digits = c.P.Int("digits") ?? 2;
        var fallback = c.P["fallback"] is { } fb ? FormulaLiteral(JsonExt.ToCom(fb)) : "\"\"";
        string Apply(string body) => fn switch
        {
            "iferror" => $"=IFERROR({body},{fallback})",
            "ifna" => $"=IFNA({body},{fallback})",
            "round" => $"=ROUND({body},{digits})",
            "roundup" => $"=ROUNDUP({body},{digits})",
            "rounddown" => $"=ROUNDDOWN({body},{digits})",
            _ => throw BridgeException.BadParams("fn must be iferror, ifna, round, roundup or rounddown."),
        };
        var prefix = fn.ToUpperInvariant() + "(";
        var forms = Special(r, Excel.XlCellType.xlCellTypeFormulas);
        if (forms is null) throw new BridgeException("empty_range", $"{Cells.Addr(r)} has no formulas.");
        if (c.DryRun)
        {
            var sample = Cells.GetFormulas((Excel.Range)forms.Areas[1].Cells[1, 1]) as string ?? "=";
            return Note(r, $"Wrap {Count(forms):N0} formula(s), e.g. {sample} → {Apply(sample[1..])}");
        }
        var changed = 0;
        foreach (Excel.Range area in forms.Areas)
        {
            c.SnapshotCells(area);
            var fs = Cells.To2D(Cells.GetFormulas(area));
            for (var i = 0; i < fs.GetLength(0); i++)
                for (var j = 0; j < fs.GetLength(1); j++)
                    if (fs[i, j] is string s && s.StartsWith('=') && !s[1..].TrimStart().StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                    {
                        fs[i, j] = Apply(s[1..]);
                        changed++;
                    }
            Cells.SetFormulas(area, Cells.ToComArray(fs));
        }
        return new JsonObject { ["address"] = Cells.Addr(r), ["changed"] = changed };
    }

    private static string FormulaLiteral(object? v) => v switch
    {
        null => "\"\"",
        string s => "\"" + s.Replace("\"", "\"\"") + "\"",
        bool b => b ? "TRUE" : "FALSE",
        IFormattable f => f.ToString(null, System.Globalization.CultureInfo.InvariantCulture),
        _ => "\"\"",
    };

    // ---------- formula.anchor ----------

    /// <summary>F4 for a whole range: make references absolute, relative or mixed.</summary>
    private static JsonNode Anchor(OpContext c)
    {
        var r = Used(c, c.Range());
        var mode = (c.P.Str("mode") ?? "absolute").ToLowerInvariant();
        var to = mode switch
        {
            "absolute" => Excel.XlReferenceType.xlAbsolute,
            "relative" => Excel.XlReferenceType.xlRelative,
            "row" => Excel.XlReferenceType.xlAbsRowRelColumn,
            "column" => Excel.XlReferenceType.xlRelRowAbsColumn,
            _ => throw BridgeException.BadParams("mode must be absolute, relative, row or column."),
        };
        var forms = Special(r, Excel.XlCellType.xlCellTypeFormulas);
        if (forms is null) throw new BridgeException("empty_range", $"{Cells.Addr(r)} has no formulas.");
        if (c.DryRun) return Note(r, $"Make references in {Count(forms):N0} formula(s) {mode}");
        var changed = 0;
        foreach (Excel.Range area in forms.Areas)
        {
            c.SnapshotCells(area);
            var fs = Cells.To2D(Cells.GetFormulas(area));
            for (var i = 0; i < fs.GetLength(0); i++)
                for (var j = 0; j < fs.GetLength(1); j++)
                    if (fs[i, j] is string s && s.StartsWith('=') && s.Length <= 8000)
                    {
                        var conv = c.App.ConvertFormula(s, Excel.XlReferenceStyle.xlA1, Excel.XlReferenceStyle.xlA1, to,
                            area.Cells[i + 1, j + 1]) as string;
                        if (conv is not null && conv != s) { fs[i, j] = conv; changed++; }
                    }
            Cells.SetFormulas(area, Cells.ToComArray(fs));
        }
        return new JsonObject { ["address"] = Cells.Addr(r), ["changed"] = changed };
    }

    // ---------- write.scale ----------

    /// <summary>
    /// Paste-Special arithmetic on typed numbers: × 1000, ÷ 1e6, flip sign, add a constant.
    /// Formulas are left alone unless <c>formulas</c> is true, in which case they are wrapped.
    /// </summary>
    private static JsonNode Scale(OpContext c)
    {
        var r = Used(c, c.Range());
        var op = (c.P.Str("operation") ?? "multiply").ToLowerInvariant();
        var value = c.P.Num("value") ?? (op == "negate" ? -1 : throw BridgeException.BadParams("'value' is required."));
        if (op == "negate") { op = "multiply"; value = -1; }
        if (op == "divide" && value == 0) throw BridgeException.BadParams("Can't divide by zero.");
        double F(double x) => op switch
        {
            "multiply" => x * value,
            "divide" => x / value,
            "add" => x + value,
            "subtract" => x - value,
            _ => throw BridgeException.BadParams("operation must be multiply, divide, add, subtract or negate."),
        };
        var lit = FormulaLiteral(value);
        string FF(string s) => op switch
        {
            "multiply" => $"=({s[1..]})*{lit}",
            "divide" => $"=({s[1..]})/{lit}",
            "add" => $"=({s[1..]})+{lit}",
            _ => $"=({s[1..]})-{lit}",
        };
        var withFormulas = c.P.Bool("formulas") ?? false;
        var lits = Cells.Literals(r);
        var after = (object?[,])lits.Clone();
        var changed = 0;
        for (var i = 0; i < after.GetLength(0); i++)
            for (var j = 0; j < after.GetLength(1); j++)
            {
                if (after[i, j] is double d) { after[i, j] = F(d); changed++; }
                else if (withFormulas && after[i, j] is string s && s.StartsWith('=')) { after[i, j] = FF(s); changed++; }
            }
        if (c.DryRun) return WriteOps.Diff(r, after, $"{op} {changed:N0} number(s) in {Cells.Addr(r)} by {lit}");
        c.SnapshotCells(r);
        Cells.WriteLiterals(r, after);
        return new JsonObject { ["address"] = Cells.Addr(r), ["changed"] = changed };
    }

    // ---------- names.fromHeaders ----------

    private static JsonNode NamesFromHeaders(OpContext c)
    {
        var r = Used(c, c.Range());
        var wb = c.Workbook;
        var before = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (Excel.Name n in wb.Names) before.Add(n.Name);
        var top = c.P.Bool("left") != true;
        if (c.DryRun) return Note(r, $"Create a named range for each {(top ? "column" : "row")} of {Cells.Addr(r)} from its {(top ? "header" : "label")}");
        var alerts = c.App.DisplayAlerts;
        c.App.DisplayAlerts = false; // "replace existing name?" prompts would block COM
        try { r.CreateNames(Top: top, Left: !top, Bottom: false, Right: false); }
        finally { c.App.DisplayAlerts = alerts; }
        var created = new JsonArray();
        foreach (Excel.Name n in wb.Names)
            if (!before.Contains(n.Name)) created.Add(n.Name);
        c.Inverse(new JsonObject { ["kind"] = "deleteNames", ["names"] = created.DeepClone() });
        return new JsonObject { ["created"] = created };
    }

    // ---------- workbook.contents ----------

    /// <summary>A "Contents" sheet at the front with a hyperlink to every visible sheet.</summary>
    private static JsonNode Contents(OpContext c)
    {
        var wb = c.Workbook;
        var sheets = new List<string>();
        foreach (Excel.Worksheet s in wb.Worksheets)
            if (s.Visible == Excel.XlSheetVisibility.xlSheetVisible) sheets.Add(s.Name);
        if (c.DryRun)
            return new JsonObject { ["note"] = $"Add a Contents sheet linking to {sheets.Count} sheet(s)" };
        var ws = NewSheet(c, c.P.Str("name") ?? "Contents", first: true);
        ws.Range["A1"].Value2 = "Contents";
        ws.Range["A1"].Font.Bold = true;
        ws.Range["A1"].Font.Size = 14;
        for (var i = 0; i < sheets.Count; i++)
        {
            var cell = ws.Range[$"A{i + 3}"];
            ws.Hyperlinks.Add(cell, "", $"'{sheets[i].Replace("'", "''")}'!A1", Type.Missing, sheets[i]);
        }
        ws.Columns["A"].AutoFit();
        return new JsonObject { ["sheet"] = ws.Name, ["links"] = sheets.Count };
    }
}
