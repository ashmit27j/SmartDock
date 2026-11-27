using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using SmartDock.Bridge.Core;
using Excel = Microsoft.Office.Interop.Excel;

namespace SmartDock.Bridge.Ops;

public static partial class DataOps
{
    public static void Register()
    {
        Registry.Add("data.sort", true, Sort);
        Registry.Add("data.autoFilter", true, AutoFilter);
        Registry.Add("clean.trim", true, Trim);
        Registry.Add("clean.dedupe", true, Dedupe);
    }

    /// <summary>Resolve a key column given as a letter ("C") or a header name ("Email") → 1-based offset in range.</summary>
    private static int KeyOffset(Excel.Range r, string key, bool hasHeaders)
    {
        if (hasHeaders)
        {
            var headers = Cells.To2D(((Excel.Range)r.Rows[1]).Value2);
            for (var j = 0; j < headers.GetLength(1); j++)
                if (headers[0, j] is string h && string.Equals(h.Trim(), key.Trim(), StringComparison.OrdinalIgnoreCase))
                    return j + 1;
        }
        if (ColumnLetters().IsMatch(key))
        {
            var offset = Cells.ColumnNumber(key) - r.Column + 1;
            if (offset >= 1 && offset <= r.Columns.Count) return offset;
        }
        throw BridgeException.BadParams($"Column '{key}' is not in {Cells.Addr(r)}.");
    }

    [GeneratedRegex("^[A-Za-z]{1,3}$")]
    private static partial Regex ColumnLetters();

    private static Excel.Range DataBody(Excel.Range r, bool hasHeaders) =>
        hasHeaders && r.Rows.Count > 1 ? Cells.Sub(r, 1, 0, r.Rows.Count - 1, r.Columns.Count) : r;

    private static JsonNode Sort(OpContext c)
    {
        var r = c.Range();
        var hasHeaders = c.P.Bool("hasHeaders") ?? true;
        var keys = c.P.Arr("keys")?.OfType<JsonObject>().ToList() ?? [];
        if (keys.Count is 0 or > 3) throw BridgeException.BadParams("Give 1–3 sort keys: [{column, order}]");

        var resolved = keys.Select(k => (
            offset: KeyOffset(r, k.ReqStr("column"), hasHeaders),
            order: k.Str("order") == "desc" ? Excel.XlSortOrder.xlDescending : Excel.XlSortOrder.xlAscending)).ToList();
        if (c.DryRun)
            return WriteOps.Diff(r, null, "Sort by " + string.Join(", ", keys.Select(k => $"{k.Str("column")} {k.Str("order") ?? "asc"}")));

        c.SnapshotCells(DataBody(r, hasHeaders));
        object Key(int i) => i < resolved.Count ? (Excel.Range)r.Cells[1, resolved[i].offset] : Type.Missing;
        Excel.XlSortOrder Order(int i) => i < resolved.Count ? resolved[i].order : Excel.XlSortOrder.xlAscending;
        r.Sort(Key1: Key(0), Order1: Order(0), Key2: Key(1), Order2: Order(1), Key3: Key(2), Order3: Order(2),
            Header: hasHeaders ? Excel.XlYesNoGuess.xlYes : Excel.XlYesNoGuess.xlNo,
            Orientation: Excel.XlSortOrientation.xlSortColumns);
        return new JsonObject { ["address"] = Cells.Addr(r) };
    }

    private static JsonNode AutoFilter(OpContext c)
    {
        var r = c.Range();
        var ws = (Excel.Worksheet)r.Worksheet;
        var on = c.P.Bool("on") ?? true;
        if (r.ListObject is not null)
        {
            if (c.DryRun) return new JsonObject { ["note"] = $"Table filter buttons {(on ? "on" : "off")}" };
            r.ListObject.ShowAutoFilter = on;
            return new JsonObject { ["table"] = r.ListObject.Name };
        }
        if (c.DryRun) return new JsonObject { ["note"] = $"Filters {(on ? "on" : "off")} for {Cells.Addr(r)}" };
        c.Inverse(new JsonObject
        {
            ["kind"] = "restoreAutoFilter", ["sheet"] = ws.Name,
            ["address"] = ws.AutoFilterMode ? Cells.Addr(ws.AutoFilter.Range) : null,
        });
        if (ws.AutoFilterMode) ws.AutoFilterMode = false;
        if (on) r.AutoFilter();
        return new JsonObject { ["address"] = Cells.Addr(r), ["on"] = on };
    }

    /// <summary>TRIM + CLEAN + non-breaking spaces, collapsing inner runs of spaces (like Excel's TRIM).</summary>
    public static string CleanText(string s)
    {
        var sb = new StringBuilder(s.Length);
        var space = false;
        foreach (var ch in s)
        {
            var c = ch is ' ' or ' ' or ' ' or '\t' ? ' ' : ch;
            if (c < 32 || c is '​' or '﻿') continue;
            if (c == ' ')
            {
                if (!space && sb.Length > 0) sb.Append(' ');
                space = true;
                continue;
            }
            space = false;
            sb.Append(c);
        }
        return sb.ToString().TrimEnd();
    }

    /// <summary>Clean text constants only; formulas, numbers and dates are untouched; text stays text.</summary>
    private static JsonNode Trim(OpContext c)
    {
        var r = c.Range();
        if (Cells.CellCount(r) > 250_000) throw new BridgeException("too_large", "Trim at most 250,000 cells at a time.");
        var lit = Cells.Literals(r);
        var changed = 0;
        var after = (object?[,])lit.Clone();
        for (var i = 0; i < lit.GetLength(0); i++)
            for (var j = 0; j < lit.GetLength(1); j++)
                if (lit[i, j] is string s && s.StartsWith('\''))
                {
                    var cleaned = "'" + CleanText(s[1..]);
                    if (cleaned != s) { after[i, j] = cleaned; changed++; }
                }

        if (c.DryRun)
        {
            var display = new object?[Math.Min(after.GetLength(0), WriteOps.PreviewRows), after.GetLength(1)];
            for (var i = 0; i < display.GetLength(0); i++)
                for (var j = 0; j < display.GetLength(1); j++)
                    display[i, j] = after[i, j] is string s && s.StartsWith('\'') ? s[1..] : after[i, j];
            return WriteOps.Diff(r, display, $"{changed} cell(s) will change");
        }
        if (changed == 0) return new JsonObject { ["changed"] = 0 };
        c.Inverse(new JsonObject
        {
            ["kind"] = "restoreCells", ["sheet"] = Cells.SheetOf(r), ["address"] = Cells.Addr(r), ["cells"] = Cells.ToJson(lit),
        });
        Cells.WriteLiterals(r, after);
        return new JsonObject { ["changed"] = changed };
    }

    private static string KeyOf(object?[,] v, int row, IReadOnlyList<int> cols) =>
        string.Join("\u001F", cols.Select(cIdx => v[row, cIdx - 1] switch
        {
            null => "",
            string s => s.ToUpperInvariant(), // RemoveDuplicates: case-insensitive, no trimming

            double d => d.ToString("R"),
            var o => o.ToString()!.ToUpperInvariant(),
        }));

    /// <summary>Remove duplicate rows by key columns, keeping the first occurrence (Excel's RemoveDuplicates).</summary>
    private static JsonNode Dedupe(OpContext c)
    {
        var r = c.Range();
        var hasHeaders = c.P.Bool("hasHeaders") ?? true;
        var keyNames = c.P.Arr("keys")?.Select(n => n!.GetValue<string>()).ToList();
        var cols = keyNames is { Count: > 0 }
            ? keyNames.Select(k => KeyOffset(r, k, hasHeaders)).ToList()
            : Enumerable.Range(1, r.Columns.Count).ToList();

        var body = DataBody(r, hasHeaders);
        var values = Cells.To2D(body.Value2);
        var seen = new HashSet<string>();
        var dupRows = new List<int>();
        for (var i = 0; i < values.GetLength(0); i++)
            if (!seen.Add(KeyOf(values, i, cols))) dupRows.Add(body.Row + i);

        if (c.DryRun)
        {
            var res = WriteOps.Diff(r, null, $"{dupRows.Count} duplicate row(s) will be removed");
            res["duplicateRows"] = new JsonArray(dupRows.Take(20).Select(x => (JsonNode)JsonValue.Create(x)).ToArray());
            res["duplicates"] = dupRows.Count;
            return res;
        }
        if (dupRows.Count == 0) return new JsonObject { ["removed"] = 0 };

        c.SnapshotCells(body);
        object columnsArg = cols.Count == 1 ? cols[0] : cols.Select(x => (object)x).ToArray();
        r.RemoveDuplicates(columnsArg, hasHeaders ? Excel.XlYesNoGuess.xlYes : Excel.XlYesNoGuess.xlNo);
        return new JsonObject { ["removed"] = dupRows.Count };
    }
}
