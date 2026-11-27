using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json.Nodes;
using SmartDock.Bridge.Core;
using Excel = Microsoft.Office.Interop.Excel;

namespace SmartDock.Bridge.Ops;

/// <summary>
/// Phase 5 workbook tools: Safe Import (lossless CSV), Combine Files from Folder, Append Sheets,
/// Unhide All, Protect/Unprotect, Export to CSV/PDF.
/// </summary>
public static class WorkbookOps
{
    public const int MaxRows = 1_048_575;

    public static void Register()
    {
        Registry.Add("data.importCsv", true, ImportCsv);
        Registry.Add("data.combineCsv", true, CombineCsv);
        Registry.Add("structure.appendSheets", true, AppendSheets);
        Registry.Add("workbook.unhide", true, Unhide);
        Registry.Add("workbook.protectSheet", true, ProtectSheet);
        Registry.Add("export.csv", false, ExportCsv);
        Registry.Add("export.pdf", false, ExportPdf);
        Registry.Add("workbook.sample", false, Sample);
    }

    // ---------- first-run demo (Phase 6 onboarding) ----------

    private static readonly string[] SampleHeaders = ["InvoiceID", "Customer", "Email", "Amount", "DueDate", "Status"];

    /// <summary>
    /// Open a new, unsaved workbook with a small messy invoice list for the first-run tour: stray
    /// spaces, a duplicate customer, numbers stored as text and IDs with leading zeros. Never
    /// touches the user's workbooks.
    /// </summary>
    private static JsonNode? Sample(OpContext c)
    {
        var wb = c.App.Workbooks.Add();
        var ws = (Excel.Worksheet)wb.Worksheets[1];
        try { ws.Name = "Invoices"; } catch (COMException) { }
        var today = DateTime.Today;
        object?[,] rows =
        {
            { "00101", "  Acme Ltd", "billing@acme.example", "1250", today.AddDays(-12).ToOADate(), "Open" },
            { "00102", "Birch & Co ", "ap@birch.example", 830.5, today.AddDays(5).ToOADate(), "Paid" },
            { "00103", "Cobalt Inc", "finance@cobalt.example", "  2400", today.AddDays(-3).ToOADate(), "Open" },
            { "00104", "Delta  Foods", "accounts@delta.example", 415, today.AddDays(20).ToOADate(), "Open" },
            { "00102", "Birch & Co ", "ap@birch.example", 830.5, today.AddDays(5).ToOADate(), "Paid" },
            { "00105", "echo traders", "pay@echo.example", "990", today.AddDays(-30).ToOADate(), "Open" },
            { "00106", "Foxglove", "hello@foxglove.example", 1780, today.AddDays(2).ToOADate(), "Paid" },
            { "00107", "Granite LLP", "ar@granite.example", "3100", today.AddDays(-1).ToOADate(), "Open" },
        };
        int n = rows.GetLength(0), cols = SampleHeaders.Length;
        // IDs as text first, so Excel keeps the leading zeros.
        ws.Range[ws.Cells[2, 1], ws.Cells[n + 1, 1]].NumberFormat = "@";
        var header = new object?[1, cols];
        for (var j = 0; j < cols; j++) header[0, j] = SampleHeaders[j];
        ws.Range[ws.Cells[1, 1], ws.Cells[1, cols]].Value2 = header;
        var body = ws.Range[ws.Cells[2, 1], ws.Cells[n + 1, cols]];
        // Text amounts go in as text (the mess Text → Number fixes).
        ws.Range[ws.Cells[2, 4], ws.Cells[n + 1, 4]].NumberFormat = "@";
        body.Value2 = rows;
        ws.Range[ws.Cells[2, 5], ws.Cells[n + 1, 5]].NumberFormat = "yyyy-mm-dd";
        ws.Range[ws.Cells[2, 4], ws.Cells[n + 1, 4]].NumberFormat = "General";
        ((Excel.Range)ws.Columns["A:F"]).AutoFit();
        ws.Activate();
        ((Excel.Range)ws.Cells[1, 1]).Select();
        return new JsonObject { ["workbook"] = wb.Name, ["sheet"] = ws.Name, ["range"] = $"A1:F{n + 1}" };
    }

    public static string ExportDir()
    {
        var dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), "Smart Dock", "Exports");
        Directory.CreateDirectory(dir);
        return dir;
    }

    private static string SafeFile(string s) =>
        string.Concat(s.Select(ch => Path.GetInvalidFileNameChars().Contains(ch) ? '_' : ch));

    private static string RequireFile(string? path, string what)
    {
        if (string.IsNullOrWhiteSpace(path)) throw BridgeException.BadParams($"'{what}' is required");
        var full = Path.GetFullPath(Environment.ExpandEnvironmentVariables(path.Trim().Trim('"')));
        if (!File.Exists(full) && !Directory.Exists(full)) throw new BridgeException("not_found", $"'{full}' does not exist.");
        return full;
    }

    // ---------- typed table writer ----------

    /// <summary>A typed block ready for Excel: header row + data rows, a type per column.</summary>
    private sealed record Table(List<string> Headers, List<string[]> Rows, Csv.ColType[] Types);

    private static Table Typed(List<string> headers, List<string[]> rows)
    {
        var types = new Csv.ColType[headers.Count];
        for (var j = 0; j < headers.Count; j++)
        {
            var col = j;
            types[j] = Csv.Classify(rows.Select(r => col < r.Length ? r[col] : ""));
        }
        return new Table(headers, rows, types);
    }

    /// <summary>
    /// Write a typed table to a new sheet: text columns are formatted as Text *before* the values go
    /// in, so Excel never converts "00123" or a 16-digit ID. Returns the new sheet.
    /// </summary>
    private static Excel.Worksheet WriteTable(OpContext c, Table t, string sheetName)
    {
        if (t.Rows.Count > MaxRows) throw new BridgeException("too_large", $"{t.Rows.Count:N0} rows is more than Excel allows on one sheet.");
        var wb = c.Workbook;
        var ws = (Excel.Worksheet)wb.Worksheets.Add(After: wb.Worksheets[wb.Worksheets.Count]);
        try { ws.Name = AnalysisOps.UniqueSheetName(wb, sheetName); } catch (COMException) { }
        c.Inverse(new JsonObject { ["kind"] = "deleteSheet", ["name"] = ws.Name });

        var cols = t.Headers.Count;
        for (var j = 0; j < cols; j++)
        {
            var colRange = ws.Range[ws.Cells[1, j + 1], ws.Cells[t.Rows.Count + 1, j + 1]];
            colRange.NumberFormat = t.Types[j] switch
            {
                Csv.ColType.Text or Csv.ColType.Empty => "@",
                Csv.ColType.Date => "yyyy-mm-dd",
                _ => "General",
            };
        }
        var header = (object?[,])Array.CreateInstance(typeof(object), [1, cols], [1, 1]);
        for (var j = 0; j < cols; j++) header[1, j + 1] = t.Headers[j];
        ws.Range[ws.Cells[1, 1], ws.Cells[1, cols]].Value2 = header;

        const int chunk = 20_000;
        for (var start = 0; start < t.Rows.Count; start += chunk)
        {
            var n = Math.Min(chunk, t.Rows.Count - start);
            var block = (object?[,])Array.CreateInstance(typeof(object), [n, cols], [1, 1]);
            for (var i = 0; i < n; i++)
            {
                var row = t.Rows[start + i];
                for (var j = 0; j < cols; j++)
                    block[i + 1, j + 1] = Csv.Convert(j < row.Length ? row[j] : "", t.Types[j]);
            }
            ws.Range[ws.Cells[start + 2, 1], ws.Cells[start + 1 + n, cols]].Value2 = block;
        }
        ((Excel.Range)ws.Rows[1]).Font.Bold = true;
        ws.Range[ws.Cells[1, 1], ws.Cells[Math.Min(t.Rows.Count + 1, 200), cols]].Columns.AutoFit();
        ws.Activate();
        return ws;
    }

    private static JsonObject Describe(Table t, string note)
    {
        var preview = new object?[Math.Min(t.Rows.Count + 1, WriteOps.PreviewRows), t.Headers.Count];
        for (var j = 0; j < t.Headers.Count; j++) preview[0, j] = t.Headers[j];
        for (var i = 1; i < preview.GetLength(0); i++)
            for (var j = 0; j < t.Headers.Count; j++)
                preview[i, j] = j < t.Rows[i - 1].Length ? t.Rows[i - 1][j] : null;
        return new JsonObject
        {
            ["note"] = note,
            ["startRow"] = 1,
            ["startColumn"] = "A",
            ["after"] = Cells.ToJson(preview),
            ["totalRows"] = t.Rows.Count + 1,
            ["report"] = AnalysisOps.Report("Column types", ["Column", "Header", "Imported as"],
                t.Headers.Select((h, j) => new object?[] { Cells.ColumnLetter(j + 1), h, t.Types[j] switch
                {
                    Csv.ColType.Text => "text (kept exactly)",
                    Csv.ColType.Number => "number",
                    Csv.ColType.Date => "date",
                    _ => "empty",
                } })),
        };
    }

    // ---------- safe import ----------

    private static JsonNode ImportCsv(OpContext c)
    {
        var path = RequireFile(c.P.Str("path"), "path");
        var text = Csv.ReadText(path);
        var delim = c.P.Str("delimiter") is { Length: > 0 } d ? (d == "tab" ? '\t' : d[0]) : Csv.Detect(text);
        var rows = Csv.Parse(text, delim);
        if (rows.Count == 0) throw new BridgeException("empty_range", "The file is empty.");
        var hasHeaders = c.P.Bool("hasHeaders") ?? true;
        var width = rows.Max(r => r.Length);
        var headers = hasHeaders
            ? Enumerable.Range(0, width).Select(j => j < rows[0].Length && rows[0][j].Trim().Length > 0 ? rows[0][j].Trim() : $"Column{j + 1}").ToList()
            : Enumerable.Range(0, width).Select(j => $"Column{j + 1}").ToList();
        var t = Typed(headers, hasHeaders ? rows.Skip(1).ToList() : rows);
        var name = c.P.Str("sheet") ?? Path.GetFileNameWithoutExtension(path);
        var textCols = t.Types.Count(x => x == Csv.ColType.Text);
        if (c.DryRun)
            return Describe(t, $"Import {Path.GetFileName(path)} ({t.Rows.Count:N0} rows × {width} columns, delimiter '{(delim == '\t' ? "tab" : delim)}') to a new sheet; {textCols} column(s) kept as text so IDs and leading zeros survive");
        var ws = WriteTable(c, t, name);
        return new JsonObject { ["sheet"] = ws.Name, ["rows"] = t.Rows.Count, ["columns"] = width, ["textColumns"] = textCols };
    }

    // ---------- combine files ----------

    private static JsonNode CombineCsv(OpContext c)
    {
        var folder = RequireFile(c.P.Str("folder"), "folder");
        if (!Directory.Exists(folder)) throw BridgeException.BadParams($"'{folder}' is not a folder.");
        var pattern = c.P.Str("pattern") ?? "*.csv";
        var files = Directory.GetFiles(folder, pattern).Order(StringComparer.OrdinalIgnoreCase).ToList();
        if (files.Count == 0) throw new BridgeException("not_found", $"No files match {pattern} in {folder}.");
        if (files.Count > 500) throw new BridgeException("too_large", "Combine at most 500 files at a time.");

        // Union of headers in first-seen order; each file's columns are matched by header name.
        var headers = new List<string> { "Source" };
        var index = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase) { ["Source"] = 0 };
        var rows = new List<string[]>();
        foreach (var f in files)
        {
            var text = Csv.ReadText(f);
            var parsed = Csv.Parse(text, Csv.Detect(text));
            if (parsed.Count == 0) continue;
            var map = parsed[0].Select(h =>
            {
                var key = h.Trim().Length == 0 ? $"Column{headers.Count}" : h.Trim();
                if (!index.TryGetValue(key, out var k)) { k = headers.Count; headers.Add(key); index[key] = k; }
                return k;
            }).ToArray();
            foreach (var r in parsed.Skip(1))
            {
                var row = new string[headers.Count];
                row[0] = Path.GetFileName(f);
                for (var j = 0; j < r.Length && j < map.Length; j++) row[map[j]] = r[j];
                rows.Add(row);
            }
        }
        var normalised = rows.Select(r => r.Length == headers.Count ? r : [.. r, .. new string[headers.Count - r.Length]])
            .Select(r => r.Select(v => v ?? "").ToArray()).ToList();
        var t = Typed(headers, normalised);
        if (c.DryRun)
            return Describe(t, $"Combine {files.Count} file(s) ({rows.Count:N0} rows) from {folder} into a new sheet, with a Source column");
        var ws = WriteTable(c, t, c.P.Str("sheet") ?? "Combined");
        return new JsonObject { ["sheet"] = ws.Name, ["files"] = files.Count, ["rows"] = rows.Count };
    }

    // ---------- append sheets ----------

    private static JsonNode AppendSheets(OpContext c)
    {
        var names = c.P.Arr("sheets")?.Select(n => n!.GetValue<string>()).ToList();
        if (names is not { Count: >= 2 }) throw BridgeException.BadParams("Give at least two sheet names in 'sheets'.");
        var headers = new List<string> { "Source" };
        var index = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase) { ["Source"] = 0 };
        var rows = new List<string[]>();
        foreach (var name in names)
        {
            var ws = c.Sheet(name);
            var vals = CleanOps.ValueLiterals(ws.UsedRange);
            if (vals.GetLength(0) == 0) continue;
            var map = new int[vals.GetLength(1)];
            for (var j = 0; j < map.Length; j++)
            {
                var h = vals[0, j] switch { string s => s.TrimStart('\'').Trim(), null => "", var v => Convert.ToString(v, CultureInfo.InvariantCulture)! };
                if (h.Length == 0) h = $"Column{j + 1}";
                if (!index.TryGetValue(h, out var k)) { k = headers.Count; headers.Add(h); index[h] = k; }
                map[j] = k;
            }
            for (var i = 1; i < vals.GetLength(0); i++)
            {
                var row = new string[headers.Count];
                row[0] = ws.Name;
                var any = false;
                for (var j = 0; j < map.Length; j++)
                {
                    var s = vals[i, j] switch
                    {
                        null => "",
                        string str => str.TrimStart('\''),
                        double d => d.ToString("R", CultureInfo.InvariantCulture),
                        bool b => b ? "TRUE" : "FALSE",
                        var o => o.ToString()!,
                    };
                    if (s.Length > 0) any = true;
                    row[map[j]] = s;
                }
                if (any) rows.Add(row);
            }
        }
        var normalised = rows.Select(r => r.Take(headers.Count).Select(v => v ?? "").ToArray()).ToList();
        var t = Typed(headers, normalised);
        if (c.DryRun)
            return Describe(t, $"Stack {names.Count} sheets ({rows.Count:N0} rows) into a new sheet, columns matched by header, with a Source column (values only)");
        var outWs = WriteTable(c, t, c.P.Str("name") ?? "Appended");
        return new JsonObject { ["sheet"] = outWs.Name, ["rows"] = rows.Count };
    }

    // ---------- unhide ----------

    private static List<string> HiddenRuns(Excel.Worksheet ws, bool rows, int limit)
    {
        var used = ws.UsedRange;
        var first = rows ? used.Row : used.Column;
        var count = Math.Min(rows ? used.Rows.Count : used.Columns.Count, limit);
        var runs = new List<string>();
        int? runStart = null;
        for (var k = first; k <= first + count; k++)
        {
            var hidden = k < first + count && (bool)(rows ? ((Excel.Range)ws.Rows[k]).Hidden : ((Excel.Range)ws.Columns[k]).Hidden);
            if (hidden) runStart ??= k;
            else if (runStart is { } s)
            {
                runs.Add(rows ? $"{s}:{k - 1}" : $"{Cells.ColumnLetter(s)}:{Cells.ColumnLetter(k - 1)}");
                runStart = null;
            }
        }
        return runs;
    }

    private static JsonNode Unhide(OpContext c)
    {
        var doSheets = c.P.Bool("sheets") ?? true;
        var doRows = c.P.Bool("rows") ?? true;
        var doCols = c.P.Bool("columns") ?? true;
        var only = c.P.Str("sheet");
        var hiddenSheets = new List<(string name, int vis)>();
        var hiddenRows = new List<(string sheet, string addr)>();
        var hiddenCols = new List<(string sheet, string addr)>();
        foreach (Excel.Worksheet ws in c.Workbook.Worksheets)
        {
            if (only is not null && !string.Equals(ws.Name, only, StringComparison.OrdinalIgnoreCase)) continue;
            if (doSheets && ws.Visible != Excel.XlSheetVisibility.xlSheetVisible) hiddenSheets.Add((ws.Name, (int)ws.Visible));
            if (doRows) hiddenRows.AddRange(HiddenRuns(ws, true, 50_000).Select(a => (ws.Name, a)));
            if (doCols) hiddenCols.AddRange(HiddenRuns(ws, false, 16_384).Select(a => (ws.Name, a)));
        }
        var note = $"Show {hiddenSheets.Count} hidden sheet(s), {hiddenRows.Count} hidden row block(s), {hiddenCols.Count} hidden column block(s)";
        if (c.DryRun) return new JsonObject { ["note"] = note };
        var entry = new JsonObject
        {
            ["kind"] = "restoreHidden",
            ["sheets"] = new JsonArray(hiddenSheets.Select(s => (JsonNode)new JsonObject { ["name"] = s.name, ["visible"] = s.vis }).ToArray()),
            ["rows"] = new JsonArray(hiddenRows.Select(s => (JsonNode)new JsonObject { ["sheet"] = s.sheet, ["address"] = s.addr }).ToArray()),
            ["columns"] = new JsonArray(hiddenCols.Select(s => (JsonNode)new JsonObject { ["sheet"] = s.sheet, ["address"] = s.addr }).ToArray()),
        };
        c.Inverse(entry);
        foreach (var (name, _) in hiddenSheets) c.Sheet(name).Visible = Excel.XlSheetVisibility.xlSheetVisible;
        foreach (var (sheet, addr) in hiddenRows) c.Sheet(sheet).Range[addr].EntireRow.Hidden = false;
        foreach (var (sheet, addr) in hiddenCols) c.Sheet(sheet).Range[addr].EntireColumn.Hidden = false;
        return new JsonObject { ["note"] = note };
    }

    // ---------- protect ----------

    private static JsonNode ProtectSheet(OpContext c)
    {
        var ws = c.Sheet();
        var protect = c.P.Bool("protect") ?? true;
        var was = ws.ProtectContents;
        if (c.DryRun) return new JsonObject { ["note"] = $"{(protect ? "Protect" : "Unprotect")} sheet '{ws.Name}' (no password)" };
        if (was == protect) return new JsonObject { ["sheet"] = ws.Name, ["protected"] = was };
        if (protect)
        {
            ws.Protect(AllowFormattingColumns: true, AllowSorting: true, AllowFiltering: true);
            c.Inverse(new JsonObject { ["kind"] = "unprotect", ["sheet"] = ws.Name });
        }
        else
        {
            try { ws.Unprotect(); }
            catch (COMException)
            {
                throw new BridgeException("protected", $"'{ws.Name}' is protected with a password. Unprotect it in Excel (Review → Unprotect Sheet).");
            }
            c.Inverse(new JsonObject { ["kind"] = "protect", ["sheet"] = ws.Name });
        }
        return new JsonObject { ["sheet"] = ws.Name, ["protected"] = protect };
    }

    // ---------- export ----------

    private static string OutPath(OpContext c, string sheet, string ext)
    {
        if (c.P.Str("path") is { Length: > 0 } p)
        {
            var full = Path.GetFullPath(Environment.ExpandEnvironmentVariables(p));
            Directory.CreateDirectory(Path.GetDirectoryName(full)!);
            return full;
        }
        var wbName = Path.GetFileNameWithoutExtension(c.Workbook.Name);
        return Path.Combine(ExportDir(), SafeFile($"{wbName} - {sheet} {DateTime.Now:yyyyMMdd-HHmmss}{ext}"));
    }

    private static JsonNode ExportCsv(OpContext c)
    {
        var r = c.P.Str("range") is null ? c.Sheet().UsedRange : c.Range();
        var sheet = Cells.SheetOf(r);
        var path = OutPath(c, sheet, ".csv");
        if (c.DryRun) return new JsonObject { ["note"] = $"Save {sheet}!{Cells.Addr(r)} as UTF-8 CSV to {path}" };
        var vals = Cells.Values(r);
        var dateCols = new bool[vals.GetLength(1)];
        for (var j = 0; j < dateCols.Length; j++)
        {
            var fmt = ((Excel.Range)r.Cells[Math.Min(2, r.Rows.Count), j + 1]).NumberFormat as string ?? "";
            dateCols[j] = fmt != "General" && !fmt.Contains('0') && !fmt.Contains('#') && (fmt.Contains('d') || fmt.Contains('y'));
        }
        var sb = new StringBuilder();
        for (var i = 0; i < vals.GetLength(0); i++)
        {
            for (var j = 0; j < vals.GetLength(1); j++)
            {
                if (j > 0) sb.Append(',');
                sb.Append(vals[i, j] switch
                {
                    null => "",
                    double d when dateCols[j] && d is > 0 and < 2958466 => DateTime.FromOADate(d) is var dt && dt.TimeOfDay == TimeSpan.Zero
                        ? dt.ToString("yyyy-MM-dd") : DateTime.FromOADate(d).ToString("yyyy-MM-dd HH:mm:ss"),
                    double d => d.ToString("R", CultureInfo.InvariantCulture),
                    bool b => b ? "TRUE" : "FALSE",
                    int e => Cells.ErrorText(e),
                    var o => Csv.Escape(o.ToString()!, ','),
                });
            }
            sb.Append("\r\n");
        }
        File.WriteAllText(path, sb.ToString(), new UTF8Encoding(true));
        return new JsonObject { ["path"] = path, ["rows"] = vals.GetLength(0), ["note"] = $"Saved {path}" };
    }

    private static JsonNode ExportPdf(OpContext c)
    {
        var ws = c.Sheet();
        var path = OutPath(c, ws.Name, ".pdf");
        if (c.DryRun) return new JsonObject { ["note"] = $"Save sheet '{ws.Name}' as PDF to {path}" };
        ws.ExportAsFixedFormat(Excel.XlFixedFormatType.xlTypePDF, path, Excel.XlFixedFormatQuality.xlQualityStandard,
            IncludeDocProperties: true, IgnorePrintAreas: false, OpenAfterPublish: false);
        return new JsonObject { ["path"] = path, ["note"] = $"Saved {path}" };
    }
}
