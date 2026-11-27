using System.Globalization;
using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using SmartDock.Bridge.Core;
using Excel = Microsoft.Office.Interop.Excel;

namespace SmartDock.Bridge.Ops;

/// <summary>
/// Phase 5 analysis and audit tools (§7.4 Analyse, Workbook → Health Check / Performance Doctor /
/// External Links, Compare Two Sheets, Data Bars, Validation dropdowns). Read-only tools return a
/// <c>report</c> ({title, columns, rows}) and <c>issues</c> the UI renders as a table.
/// </summary>
public static partial class AnalysisOps
{
    public static void Register()
    {
        Registry.Add("analysis.summary", false, Summary);
        Registry.Add("analysis.compare", false, Compare);
        Registry.Add("audit.health", false, Health);
        Registry.Add("analysis.pivot", true, Pivot);
        Registry.Add("analysis.chart", true, Chart);
        Registry.Add("format.dataBars", true, DataBars);
        Registry.Add("format.validation", true, Validation);
    }

    internal static JsonObject Report(string title, string[] columns, IEnumerable<object?[]> rows) => new()
    {
        ["title"] = title,
        ["columns"] = new JsonArray(columns.Select(c => (JsonNode)JsonValue.Create(c)).ToArray()),
        ["rows"] = new JsonArray(rows.Select(r => (JsonNode)new JsonArray(r.Select(JsonExt.FromCom).ToArray())).ToArray()),
    };

    private static Excel.Range Data(OpContext c, string key = "range")
    {
        var r = c.Range(key);
        var used = ((Excel.Worksheet)r.Worksheet).UsedRange;
        return c.App.Intersect(r, used) ?? throw new BridgeException("empty_range", $"{Cells.Addr(r)} has no data.");
    }

    private static string HeaderText(object? v, int col) =>
        v is null ? Cells.ColumnLetter(col) : JsonExt.FromCom(v)?.ToString() ?? Cells.ColumnLetter(col);

    // ---------- quick summary ----------

    private static JsonNode Summary(OpContext c)
    {
        var r = Data(c);
        if (Cells.CellCount(r) > 2_000_000) throw new BridgeException("too_large", "Summarise at most 2,000,000 cells.");
        var hasHeaders = c.P.Bool("hasHeaders") ?? true;
        var v = Cells.Values(r);
        var start = hasHeaders ? 1 : 0;
        var rows = new List<object?[]>();
        for (var j = 0; j < v.GetLength(1); j++)
        {
            var nums = new List<double>();
            var distinct = new HashSet<string>();
            var counts = new Dictionary<string, int>();
            int filled = 0, blanks = 0, errors = 0;
            for (var i = start; i < v.GetLength(0); i++)
            {
                switch (v[i, j])
                {
                    case null: blanks++; continue;
                    case string s when s.Trim().Length == 0: blanks++; continue;
                    case double d: nums.Add(d); distinct.Add(d.ToString("R")); break;
                    case int: errors++; break;
                    case var o:
                        var key = o.ToString()!;
                        distinct.Add(key.ToUpperInvariant());
                        counts[key] = counts.GetValueOrDefault(key) + 1;
                        break;
                }
                filled++;
            }
            KeyValuePair<string, int>? top = counts.Count == 0 ? null : counts.MaxBy(kv => kv.Value);
            rows.Add([
                HeaderText(hasHeaders ? v[0, j] : null, r.Column + j),
                nums.Count > filled / 2 && nums.Count > 0 ? "number" : filled == 0 ? "empty" : "text",
                (double)filled, (double)blanks, (double)distinct.Count,
                nums.Count > 0 ? nums.Sum() : null,
                nums.Count > 0 ? Math.Round(nums.Average(), 4) : null,
                nums.Count > 0 ? nums.Min() : null,
                nums.Count > 0 ? nums.Max() : null,
                top is { } t ? $"{t.Key} ({t.Value})" : null,
                errors > 0 ? (double)errors : null,
            ]);
        }
        var res = new JsonObject
        {
            ["address"] = Cells.Addr(r),
            ["note"] = $"{v.GetLength(0) - start} row(s), {v.GetLength(1)} column(s)",
            ["report"] = Report("Quick summary",
                ["Column", "Type", "Filled", "Blank", "Distinct", "Sum", "Average", "Min", "Max", "Most common", "Errors"], rows),
        };
        return res;
    }

    // ---------- compare ----------

    private static string Key(object? v) => v switch
    {
        null => "",
        double d => d.ToString("R"),
        string s => s.Trim().ToUpperInvariant(),
        var o => o.ToString()!.ToUpperInvariant(),
    };

    private static JsonNode Compare(OpContext c)
    {
        var a = Data(c, "range");
        var b = Data(c, "other");
        if (Cells.CellCount(a) + Cells.CellCount(b) > 1_000_000) throw new BridgeException("too_large", "Compare at most 1,000,000 cells.");
        var hasHeaders = c.P.Bool("hasHeaders") ?? true;
        var va = Cells.Values(a);
        var vb = Cells.Values(b);
        var diffs = new List<object?[]>();
        int changed = 0, onlyA = 0, onlyB = 0;
        var keyName = c.P.Str("key");
        var nameA = $"{Cells.SheetOf(a)}";
        var nameB = $"{Cells.SheetOf(b)}";
        if (nameA == nameB) { nameA = Cells.Addr(a); nameB = Cells.Addr(b); }

        if (keyName is not null)
        {
            int Find(object?[,] v, Excel.Range r)
            {
                for (var j = 0; j < v.GetLength(1); j++)
                    if (hasHeaders && v[0, j] is string h && string.Equals(h.Trim(), keyName.Trim(), StringComparison.OrdinalIgnoreCase)) return j;
                if (Regex.IsMatch(keyName, "^[A-Za-z]{1,3}$")) return Cells.ColumnNumber(keyName) - r.Column;
                throw BridgeException.BadParams($"Key column '{keyName}' is not in {Cells.Addr(r)}.");
            }
            var ka = Find(va, a);
            var kb = Find(vb, b);
            var start = hasHeaders ? 1 : 0;
            var mapB = new Dictionary<string, int>();
            for (var i = start; i < vb.GetLength(0); i++) mapB.TryAdd(Key(vb[i, kb]), i);
            // Columns are matched by header name when both sides have headers.
            var colMap = new List<(int ja, int jb, string name)>();
            for (var ja = 0; ja < va.GetLength(1); ja++)
            {
                var name = HeaderText(hasHeaders ? va[0, ja] : null, a.Column + ja);
                var jb = -1;
                for (var x = 0; x < vb.GetLength(1); x++)
                    if (hasHeaders ? Key(vb[0, x]) == Key(va[0, ja]) : x == ja) { jb = x; break; }
                if (jb >= 0) colMap.Add((ja, jb, name));
            }
            var seenB = new HashSet<int>();
            for (var i = start; i < va.GetLength(0); i++)
            {
                var k = Key(va[i, ka]);
                if (k.Length == 0) continue;
                if (!mapB.TryGetValue(k, out var ib)) { onlyA++; if (diffs.Count < 200) diffs.Add([JsonExt.FromCom(va[i, ka])?.ToString(), "", $"only in {nameA}", null, null]); continue; }
                seenB.Add(ib);
                foreach (var (ja, jb, name) in colMap)
                    if (Key(va[i, ja]) != Key(vb[ib, jb]))
                    {
                        changed++;
                        if (diffs.Count < 200) diffs.Add([JsonExt.FromCom(va[i, ka])?.ToString(), name, "changed", va[i, ja], vb[ib, jb]]);
                    }
            }
            for (var i = start; i < vb.GetLength(0); i++)
                if (!seenB.Contains(i) && Key(vb[i, kb]).Length > 0)
                {
                    onlyB++;
                    if (diffs.Count < 200) diffs.Add([JsonExt.FromCom(vb[i, kb])?.ToString(), "", $"only in {nameB}", null, null]);
                }
        }
        else
        {
            var rows = Math.Max(va.GetLength(0), vb.GetLength(0));
            var cols = Math.Max(va.GetLength(1), vb.GetLength(1));
            for (var i = 0; i < rows; i++)
                for (var j = 0; j < cols; j++)
                {
                    var x = i < va.GetLength(0) && j < va.GetLength(1) ? va[i, j] : null;
                    var y = i < vb.GetLength(0) && j < vb.GetLength(1) ? vb[i, j] : null;
                    if (Key(x) == Key(y)) continue;
                    changed++;
                    if (diffs.Count < 200)
                        diffs.Add([$"{Cells.ColumnLetter(a.Column + j)}{a.Row + i}", "", "changed", x, y]);
                }
        }
        var summary = keyName is null
            ? $"{changed} cell(s) differ"
            : $"{changed} changed cell(s), {onlyA} row(s) only in {nameA}, {onlyB} only in {nameB}";
        return new JsonObject
        {
            ["note"] = summary,
            ["changed"] = changed, ["onlyInFirst"] = onlyA, ["onlyInSecond"] = onlyB,
            ["report"] = Report($"Differences ({Math.Min(diffs.Count, 200)} shown)",
                [keyName is null ? "Cell" : keyName, "Column", "Difference", nameA, nameB], diffs),
        };
    }

    // ---------- health check / performance doctor / external links ----------

    [GeneratedRegex(@"\b(NOW|TODAY|RAND|RANDBETWEEN|OFFSET|INDIRECT|CELL|INFO)\s*\(", RegexOptions.IgnoreCase)]
    private static partial Regex Volatile();

    [GeneratedRegex(@"(?<![A-Za-z0-9_\]])\$?[A-Z]{1,3}:\$?[A-Z]{1,3}(?![0-9])")]
    private static partial Regex WholeColumn();

    private static Excel.Range? Special(Excel.Range r, Excel.XlCellType type, object? value = null)
    {
        try { return value is null ? r.SpecialCells(type) : r.SpecialCells(type, value); }
        catch (COMException) { return null; } // "No cells were found."
    }

    private static long CountOf(Excel.Range? r)
    {
        if (r is null) return 0;
        long n = 0;
        foreach (Excel.Range area in r.Areas) n += Cells.CellCount(area);
        return n;
    }

    private static JsonNode Health(OpContext c)
    {
        var wb = c.Workbook;
        var focus = c.P.Str("focus") ?? "all";
        var issues = new List<object?[]>();
        var fixes = new JsonArray();
        void Issue(string severity, string sheet, string message, string? where = null, JsonObject? fix = null)
        {
            issues.Add([severity, sheet, message, where]);
            if (fix is not null) { fix["issue"] = message; fixes.Add(fix); }
        }

        // Workbook-level: external links, hidden sheets, broken names.
        if (wb.LinkSources(Excel.XlLink.xlExcelLinks) is Array links)
            foreach (var l in links) Issue("warning", "", $"External link to {l}", null);
        if (focus == "links")
            return new JsonObject
            {
                ["note"] = issues.Count == 0 ? "No external links." : $"{issues.Count} external link(s)",
                ["report"] = Report("External links", ["Severity", "Sheet", "Issue", "Where"], issues),
            };
        foreach (Excel.Name n in wb.Names)
            if (n.RefersTo?.ToString()?.Contains("#REF!") == true) Issue("error", "", $"Name {n.Name} refers to #REF!");

        foreach (Excel.Worksheet ws in wb.Worksheets)
        {
            if (ws.Visible != Excel.XlSheetVisibility.xlSheetVisible)
                Issue("info", ws.Name, ws.Visible == Excel.XlSheetVisibility.xlSheetVeryHidden ? "Sheet is very hidden" : "Sheet is hidden",
                    null, new JsonObject { ["op"] = "workbook.unhide", ["args"] = new JsonObject { ["sheets"] = true, ["rows"] = false, ["columns"] = false } });
            var used = ws.UsedRange;
            if (CountOf(used) <= 1 && used.Value2 is null) continue;

            // Used range bigger than the real data (leftover formatting bloats file size and slows Excel).
            var last = used.Find("*", Type.Missing, Excel.XlFindLookIn.xlFormulas, Excel.XlLookAt.xlPart,
                Excel.XlSearchOrder.xlByRows, Excel.XlSearchDirection.xlPrevious);
            var lastCol = used.Find("*", Type.Missing, Excel.XlFindLookIn.xlFormulas, Excel.XlLookAt.xlPart,
                Excel.XlSearchOrder.xlByColumns, Excel.XlSearchDirection.xlPrevious);
            if (last is not null && lastCol is not null)
            {
                long usedCells = Cells.CellCount(used);
                long dataCells = (long)(last.Row - used.Row + 1) * (lastCol.Column - used.Column + 1);
                if (usedCells > 10_000 && usedCells > dataCells * 3)
                    Issue("warning", ws.Name,
                        $"Used range {Cells.Addr(used)} is much larger than the data (ends at {Cells.ColumnLetter(lastCol.Column)}{last.Row}); leftover formatting slows Excel",
                        Cells.Addr(used));
            }

            if (focus != "performance")
            {
                var errs = CountOf(Special(used, Excel.XlCellType.xlCellTypeFormulas, 16)) + CountOf(Special(used, Excel.XlCellType.xlCellTypeConstants, 16));
                if (errs > 0) Issue("error", ws.Name, $"{errs} cell(s) show an error (#N/A, #DIV/0!, #REF!…)");

                // Numbers stored as text (scan text constants).
                var textCells = Special(used, Excel.XlCellType.xlCellTypeConstants, 2);
                if (textCells is not null && CountOf(textCells) <= 200_000)
                {
                    long numText = 0;
                    string? firstAddr = null;
                    var cols = new HashSet<int>();
                    foreach (Excel.Range area in textCells.Areas)
                    {
                        var vals = Cells.Values(area);
                        for (var i = 0; i < vals.GetLength(0); i++)
                            for (var j = 0; j < vals.GetLength(1); j++)
                                if (vals[i, j] is string s && CleanOps.ParseLooseNumber(s) is not null)
                                {
                                    numText++;
                                    cols.Add(area.Column + j);
                                    firstAddr ??= $"{Cells.ColumnLetter(area.Column + j)}{area.Row + i}";
                                }
                    }
                    if (numText > 0)
                    {
                        var colLetters = cols.Order().Select(Cells.ColumnLetter).ToList();
                        var target = colLetters.Count == 1 ? $"{colLetters[0]}:{colLetters[0]}" : Cells.Addr(used);
                        Issue("warning", ws.Name, $"{numText} number(s) stored as text (they won't add up)", firstAddr,
                            new JsonObject { ["op"] = "clean.textToNumber", ["args"] = new JsonObject { ["range"] = $"{SheetRef(ws.Name)}!{target}" } });
                    }
                }

                if (used.MergeCells is not false)
                    Issue("info", ws.Name, "Merged cells (they break sorting, filtering and copy/paste)", null,
                        new JsonObject { ["op"] = "clean.unmergeFill", ["args"] = new JsonObject { ["range"] = $"{SheetRef(ws.Name)}!{Cells.Addr(used)}" } });
            }

            // Formula scan: volatile functions and whole-column references.
            var formulas = Special(used, Excel.XlCellType.xlCellTypeFormulas);
            if (formulas is not null && CountOf(formulas) <= 200_000)
            {
                long vol = 0, whole = 0;
                foreach (Excel.Range area in formulas.Areas)
                    foreach (var f in Cells.To2D(Cells.GetFormulas(area)))
                        if (f is string s)
                        {
                            if (Volatile().IsMatch(s)) vol++;
                            if (WholeColumn().IsMatch(s)) whole++;
                        }
                if (vol > 50) Issue("warning", ws.Name, $"{vol} formulas use volatile functions (NOW, TODAY, OFFSET, INDIRECT…) that recalculate on every change");
                else if (vol > 0 && focus == "performance") Issue("info", ws.Name, $"{vol} formula(s) use volatile functions");
                if (whole > 100) Issue("warning", ws.Name, $"{whole} formulas reference whole columns (A:A); bounded ranges calculate faster");
            }
            var cf = used.FormatConditions.Count;
            if (cf > 50) Issue("warning", ws.Name, $"{cf} conditional-format rules (often duplicated by copy/paste) slow scrolling");
        }

        var errors = issues.Count(i => (string?)i[0] == "error");
        var warnings = issues.Count(i => (string?)i[0] == "warning");
        return new JsonObject
        {
            ["note"] = issues.Count == 0 ? "No problems found." : $"{errors} error(s), {warnings} warning(s), {issues.Count - errors - warnings} note(s)",
            ["issues"] = issues.Count,
            ["fixes"] = fixes,
            ["report"] = Report(focus == "performance" ? "Performance doctor" : "Health check", ["Severity", "Sheet", "Issue", "Where"], issues),
        };
    }

    private static string SheetRef(string name) =>
        Regex.IsMatch(name, "^[A-Za-z_][A-Za-z0-9_.]*$") ? name : "'" + name.Replace("'", "''") + "'";

    // ---------- pivot ----------

    private static string ResolveHeader(object?[,] header, Excel.Range r, string key)
    {
        for (var j = 0; j < header.GetLength(1); j++)
            if (header[0, j] is string h && string.Equals(h.Trim(), key.Trim(), StringComparison.OrdinalIgnoreCase)) return h;
        if (Regex.IsMatch(key, "^[A-Za-z]{1,3}$"))
        {
            var j = Cells.ColumnNumber(key) - r.Column;
            if (j >= 0 && j < header.GetLength(1) && header[0, j] is string h) return h;
        }
        throw BridgeException.BadParams($"Column '{key}' is not a header in {Cells.Addr(r)}.");
    }

    private static Excel.XlConsolidationFunction Fn(string? fn) => fn?.ToLowerInvariant() switch
    {
        null or "sum" => Excel.XlConsolidationFunction.xlSum,
        "count" => Excel.XlConsolidationFunction.xlCount,
        "average" or "avg" or "mean" => Excel.XlConsolidationFunction.xlAverage,
        "max" => Excel.XlConsolidationFunction.xlMax,
        "min" => Excel.XlConsolidationFunction.xlMin,
        _ => throw BridgeException.BadParams("fn must be sum, count, average, max or min"),
    };

    private static JsonNode Pivot(OpContext c)
    {
        var r = Data(c);
        var header = Cells.Values(((Excel.Range)r.Rows[1]));
        var rows = c.P.Arr("rows")?.Select(n => ResolveHeader(header, r, n!.GetValue<string>())).ToList() ?? [];
        var cols = c.P.Arr("columns")?.Select(n => ResolveHeader(header, r, n!.GetValue<string>())).ToList() ?? [];
        var values = c.P.Arr("values")?.OfType<JsonObject>()
            .Select(v => (field: ResolveHeader(header, r, v.ReqStr("column")), fn: Fn(v.Str("fn")), name: v.Str("fn") ?? "sum")).ToList() ?? [];
        if (rows.Count == 0 && cols.Count == 0) throw BridgeException.BadParams("Give at least one 'rows' or 'columns' field.");
        if (values.Count == 0) throw BridgeException.BadParams("Give at least one value: [{column, fn}]");
        var sheetName = c.P.Str("sheet") ?? "Pivot";
        var describe = $"Pivot of {Cells.Addr(r)}: rows {string.Join(", ", rows)}{(cols.Count > 0 ? $", columns {string.Join(", ", cols)}" : "")}, values {string.Join(", ", values.Select(v => $"{v.name} of {v.field}"))} on a new sheet";
        if (c.DryRun) return new JsonObject { ["note"] = describe, ["sheet"] = sheetName };

        var wb = c.Workbook;
        var ws = (Excel.Worksheet)wb.Worksheets.Add(After: wb.Worksheets[wb.Worksheets.Count]);
        try { ws.Name = UniqueSheetName(wb, sheetName); } catch (COMException) { }
        c.Inverse(new JsonObject { ["kind"] = "deleteSheet", ["name"] = ws.Name });
        var cache = wb.PivotCaches().Create(Excel.XlPivotTableSourceType.xlDatabase, r);
        var pt = cache.CreatePivotTable(ws.Range["A3"], UniqueTableName(wb, "AutoPivot"));
        foreach (var f in rows) ((Excel.PivotField)pt.PivotFields(f)).Orientation = Excel.XlPivotFieldOrientation.xlRowField;
        foreach (var f in cols) ((Excel.PivotField)pt.PivotFields(f)).Orientation = Excel.XlPivotFieldOrientation.xlColumnField;
        foreach (var (field, fn, name) in values)
            pt.AddDataField(pt.PivotFields(field), $"{char.ToUpperInvariant(name[0])}{name[1..]} of {field}", fn);
        ws.Activate();
        return new JsonObject { ["sheet"] = ws.Name, ["pivot"] = pt.Name };
    }

    internal static string UniqueSheetName(Excel.Workbook wb, string name)
    {
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (Excel.Worksheet s in wb.Worksheets) names.Add(s.Name);
        var baseName = name.Length > 28 ? name[..28] : name;
        if (!names.Contains(baseName)) return baseName;
        for (var i = 2; ; i++)
            if (!names.Contains($"{baseName} {i}")) return $"{baseName} {i}";
    }

    private static string UniqueTableName(Excel.Workbook wb, string name)
    {
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (Excel.Worksheet s in wb.Worksheets)
            foreach (Excel.PivotTable p in (Excel.PivotTables)s.PivotTables()) names.Add(p.Name);
        for (var i = 1; ; i++)
            if (!names.Contains($"{name}{i}")) return $"{name}{i}";
    }

    // ---------- chart ----------

    private static Excel.XlChartType ChartType(string? t) => t?.ToLowerInvariant() switch
    {
        null or "column" => Excel.XlChartType.xlColumnClustered,
        "bar" => Excel.XlChartType.xlBarClustered,
        "line" => Excel.XlChartType.xlLine,
        "pie" => Excel.XlChartType.xlPie,
        "scatter" => Excel.XlChartType.xlXYScatter,
        "area" => Excel.XlChartType.xlArea,
        "stacked" => Excel.XlChartType.xlColumnStacked,
        _ => throw BridgeException.BadParams("type must be column, bar, line, pie, scatter, area or stacked"),
    };

    private static JsonNode Chart(OpContext c)
    {
        var r = Data(c);
        var type = ChartType(c.P.Str("type"));
        var title = c.P.Str("title");
        var ws = (Excel.Worksheet)r.Worksheet;
        if (c.DryRun)
            return new JsonObject { ["note"] = $"{c.P.Str("type") ?? "column"} chart of {Cells.Addr(r)}{(title is null ? "" : $" titled \"{title}\"")}, placed beside the data" };
        var used = ws.UsedRange;
        var anchor = (Excel.Range)ws.Cells[used.Row, used.Column + used.Columns.Count + 1];
        var co = ((Excel.ChartObjects)ws.ChartObjects()).Add((double)anchor.Left, (double)anchor.Top, 480, 288);
        var chart = co.Chart;
        chart.SetSourceData(r);
        chart.ChartType = type;
        if (title is not null)
        {
            chart.HasTitle = true;
            chart.ChartTitle.Text = title;
        }
        c.Inverse(new JsonObject { ["kind"] = "deleteChart", ["sheet"] = ws.Name, ["name"] = co.Name });
        return new JsonObject { ["chart"] = co.Name, ["sheet"] = ws.Name };
    }

    // ---------- data bars / validation ----------

    private static JsonNode DataBars(OpContext c)
    {
        var r = c.Range();
        var color = c.P.Str("color") ?? "#638EC6";
        if (c.DryRun) return new JsonObject { ["sheet"] = Cells.SheetOf(r), ["address"] = Cells.Addr(r), ["note"] = $"Data bars ({color}) on {Cells.Addr(r)}" };
        var fcs = r.FormatConditions;
        var before = fcs.Count;
        var bar = (Excel.Databar)fcs.AddDatabar();
        ((dynamic)bar.BarColor).Color = Cells.ParseColor(color);
        c.Inverse(new JsonObject
        {
            ["kind"] = "deleteFormatConditions", ["sheet"] = Cells.SheetOf(r), ["address"] = Cells.Addr(r), ["keep"] = before,
        });
        return new JsonObject { ["address"] = Cells.Addr(r) };
    }

    private static JsonNode Validation(OpContext c)
    {
        var r = c.Range();
        string formula;
        if (c.P.Arr("list") is { Count: > 0 } list)
        {
            var items = list.Select(n => n?.ToString() ?? "").Where(s => s.Length > 0).ToList();
            formula = string.Join(",", items);
            if (formula.Length > 255) throw BridgeException.BadParams("The list is too long for a dropdown (255 characters); put the items in cells and use 'source'.");
        }
        else formula = c.P.Str("source") is { } s ? (s.StartsWith('=') ? s : "=" + s)
            : throw BridgeException.BadParams("Give 'list' (items) or 'source' (a range like =Lists!A1:A5).");
        var hasExisting = Special(r, Excel.XlCellType.xlCellTypeAllValidation) is not null;
        if (c.DryRun)
            return new JsonObject
            {
                ["sheet"] = Cells.SheetOf(r), ["address"] = Cells.Addr(r),
                ["note"] = $"Dropdown on {Cells.Addr(r)}: {formula}{(hasExisting ? " (replaces existing validation)" : "")}",
            };
        c.Inverse(new JsonObject { ["kind"] = "deleteValidation", ["sheet"] = Cells.SheetOf(r), ["address"] = Cells.Addr(r) });
        r.Validation.Delete();
        r.Validation.Add(Excel.XlDVType.xlValidateList, Excel.XlDVAlertStyle.xlValidAlertStop, Excel.XlFormatConditionOperator.xlBetween, formula);
        r.Validation.IgnoreBlank = c.P.Bool("allowBlank") ?? true;
        r.Validation.InCellDropdown = true;
        return new JsonObject { ["address"] = Cells.Addr(r), ["replacedExisting"] = hasExisting };
    }
}
