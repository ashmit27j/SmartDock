using System.Globalization;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using AutoExcel.Bridge.Core;
using Excel = Microsoft.Office.Interop.Excel;

namespace AutoExcel.Bridge.Ops;

/// <summary>
/// Phase 5 cleaning tools (§7.4 Clean + Formulas → values + Transpose). Deterministic: the model
/// (or a toolbar button) decides what, these do how. Every change journals an inverse.
/// </summary>
public static partial class CleanOps
{
    public const long MaxCells = 250_000;

    public static void Register()
    {
        Registry.Add("clean.textToNumber", true, TextToNumber);
        Registry.Add("clean.normaliseDates", true, NormaliseDates);
        Registry.Add("clean.fixLeadingZeros", true, FixLeadingZeros);
        Registry.Add("clean.unmergeFill", true, UnmergeFill);
        Registry.Add("clean.split", true, Split);
        Registry.Add("clean.join", true, Join);
        Registry.Add("clean.case", true, ChangeCase);
        Registry.Add("clean.removeBlankRows", true, RemoveBlankRows);
        Registry.Add("clean.findReplace", true, FindReplace);
        Registry.Add("formula.toValues", true, ToValues);
        Registry.Add("structure.transpose", true, Transpose);
    }

    private static Excel.Range Bounded(OpContext c, string key = "range")
    {
        var r = c.Range(key);
        // Whole columns/rows: clip to the used range so we never walk a million empty cells.
        var used = ((Excel.Worksheet)r.Worksheet).UsedRange;
        var clipped = c.App.Intersect(r, used);
        if (clipped is null) throw new BridgeException("empty_range", $"{Cells.Addr(r)} has no data.");
        if (Cells.CellCount(clipped) > MaxCells)
            throw new BridgeException("too_large", $"Work on at most {MaxCells:N0} cells at a time.");
        return clipped;
    }

    /// <summary>Apply <paramref name="map"/> to every text constant (literal "'…"); returns changed count.</summary>
    private static JsonNode MapText(OpContext c, Excel.Range r, Func<string, object?> map, string what)
    {
        var lit = Cells.Literals(r);
        var after = (object?[,])lit.Clone();
        var changed = 0;
        for (var i = 0; i < lit.GetLength(0); i++)
            for (var j = 0; j < lit.GetLength(1); j++)
                if (lit[i, j] is string s && s.StartsWith('\''))
                {
                    var v = map(s[1..]);
                    if (v is null) continue;
                    var next = v is string t ? "'" + t : v;
                    if (!Equals(next, lit[i, j])) { after[i, j] = next; changed++; }
                }
        return Commit(c, r, lit, after, changed, what);
    }

    /// <summary>Preview (dry run) or write <paramref name="after"/> over <paramref name="r"/> with undo.</summary>
    internal static JsonNode Commit(OpContext c, Excel.Range r, object?[,] lit, object?[,] after, int changed, string what)
    {
        if (c.DryRun) return WriteOps.Diff(r, Display(after), $"{changed} cell(s) will change ({what})");
        if (changed == 0) return new JsonObject { ["changed"] = 0, ["note"] = $"Nothing to change ({what})." };
        c.Inverse(new JsonObject
        {
            ["kind"] = "restoreCells", ["sheet"] = Cells.SheetOf(r), ["address"] = Cells.Addr(r), ["cells"] = Cells.ToJson(lit),
        });
        Cells.WriteLiterals(r, after);
        return new JsonObject { ["changed"] = changed, ["address"] = Cells.Addr(r) };
    }

    /// <summary>Literals → what the cell will show (drop the text marker) for preview grids.</summary>
    internal static object?[,] Display(object?[,] lit)
    {
        var rows = Math.Min(lit.GetLength(0), WriteOps.PreviewRows);
        var d = new object?[rows, lit.GetLength(1)];
        for (var i = 0; i < rows; i++)
            for (var j = 0; j < lit.GetLength(1); j++)
                d[i, j] = lit[i, j] is string s && s.StartsWith('\'') ? s[1..] : lit[i, j];
        return d;
    }

    /// <summary>A literal for typed-in text that must stay exactly as written (IDs, zip codes).</summary>
    internal static object? TypedLiteral(string s)
    {
        if (s.Length == 0) return null;
        if (Csv.MustStayText(s)) return "'" + s;
        if (double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out var d) && !double.IsInfinity(d)) return d;
        return "'" + s;
    }

    // ---------- text → number ----------

    [GeneratedRegex(@"^\(?[-+]?[$€£¥₹]?\s*[-+]?(\d{1,3}(,\d{3})+|\d+)?(\.\d+)?\s*%?\)?-?$")]
    private static partial Regex NumberLike();

    /// <summary>"1,234.50", "$12", "(45)", "12-", "7.5%" → number. Null when it isn't a number.</summary>
    public static double? ParseLooseNumber(string raw, bool keepLeadingZeros = true)
    {
        var s = raw.Trim().Replace(' ', ' ').Replace(" ", "");
        if (s.Length == 0 || !NumberLike().IsMatch(s) || !s.Any(char.IsDigit)) return null;
        var digits = s.Where(char.IsDigit).ToArray();
        if (digits.Length > 15) return null; // Excel keeps 15 significant digits: stays text.
        var negative = (s.StartsWith('(') && s.EndsWith(')')) || s.EndsWith('-') || s.Contains("-");
        var percent = s.Contains('%');
        var core = new string(s.Where(ch => char.IsDigit(ch) || ch == '.').ToArray());
        if (keepLeadingZeros && core.Length > 1 && core[0] == '0' && core[1] != '.') return null;
        if (!double.TryParse(core, NumberStyles.Float, CultureInfo.InvariantCulture, out var v)) return null;
        if (negative) v = -v;
        if (percent) v /= 100;
        return v;
    }

    private static JsonNode TextToNumber(OpContext c)
    {
        var r = Bounded(c);
        var keep = c.P.Bool("keepLeadingZeros") ?? true;
        var lit = Cells.Literals(r);
        var after = (object?[,])lit.Clone();
        var changed = new List<(int i, int j)>();
        for (var i = 0; i < lit.GetLength(0); i++)
            for (var j = 0; j < lit.GetLength(1); j++)
                if (lit[i, j] is string s && s.StartsWith('\'') && ParseLooseNumber(s[1..], keep) is { } v)
                {
                    after[i, j] = v;
                    changed.Add((i, j));
                }
        if (c.DryRun || changed.Count == 0) return Commit(c, r, lit, after, changed.Count, "text to numbers");

        // A cell formatted as Text would take the number back as text: switch those to General.
        var fmt = r.NumberFormat;
        if (fmt is not string f || f == "@")
        {
            c.SnapshotProp(r, "NumberFormat");
            foreach (var (i, j) in changed.Take(20_000))
            {
                var cell = (Excel.Range)r.Cells[i + 1, j + 1];
                if (cell.NumberFormat as string == "@") cell.NumberFormat = "General";
            }
        }
        return Commit(c, r, lit, after, changed.Count, "text to numbers");
    }

    // ---------- dates ----------

    private static readonly string[] Dmy =
        ["d/M/yyyy", "d-M-yyyy", "d.M.yyyy", "d/M/yy", "d-M-yy", "d.M.yy", "d MMM yyyy", "d-MMM-yyyy", "d MMMM yyyy", "d-MMM-yy"];
    private static readonly string[] Mdy =
        ["M/d/yyyy", "M-d-yyyy", "M.d.yyyy", "M/d/yy", "M-d-yy", "MMM d yyyy", "MMM d, yyyy", "MMMM d, yyyy", "MMMM d yyyy"];
    private static readonly string[] Ymd =
        ["yyyy-M-d", "yyyy/M/d", "yyyy.M.d", "yyyyMMdd", "yyyy-MM-ddTHH:mm:ss", "yyyy-MM-dd HH:mm:ss", "yyyy-MM-dd HH:mm"];

    [GeneratedRegex(@"^\s*(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})\s*$")]
    private static partial Regex NumericDate();

    /// <summary>Guess day-first vs month-first from values like 13/02/2024 (only one order fits).</summary>
    public static string GuessOrder(IEnumerable<string> samples)
    {
        int dayFirst = 0, monthFirst = 0;
        foreach (var s in samples)
        {
            var m = NumericDate().Match(s);
            if (!m.Success) continue;
            var a = int.Parse(m.Groups[1].Value);
            var b = int.Parse(m.Groups[2].Value);
            if (a > 12 && b <= 12) dayFirst++;
            else if (b > 12 && a <= 12) monthFirst++;
        }
        return dayFirst > monthFirst ? "dmy" : monthFirst > dayFirst ? "mdy"
            : CultureInfo.CurrentCulture.DateTimeFormat.ShortDatePattern.StartsWith("d", StringComparison.OrdinalIgnoreCase) ? "dmy" : "mdy";
    }

    public static DateTime? ParseDate(string raw, string order)
    {
        var s = raw.Trim();
        if (s.Length < 6) return null;
        var primary = order switch { "dmy" => Dmy, "ymd" => Ymd, _ => Mdy };
        var formats = primary.Concat(Ymd).ToArray();
        if (DateTime.TryParseExact(s, formats, CultureInfo.InvariantCulture, DateTimeStyles.AllowWhiteSpaces, out var d)) return d;
        return null;
    }

    private static JsonNode NormaliseDates(OpContext c)
    {
        var r = Bounded(c);
        var format = c.P.Str("format") ?? "yyyy-mm-dd";
        var lit = Cells.Literals(r);
        var texts = new List<string>();
        foreach (var v in lit) if (v is string s && s.StartsWith('\'')) texts.Add(s[1..]);
        var order = c.P.Str("order") is { } o && o != "auto" ? o : GuessOrder(texts);
        var after = (object?[,])lit.Clone();
        int changed = 0, failed = 0;
        for (var i = 0; i < lit.GetLength(0); i++)
            for (var j = 0; j < lit.GetLength(1); j++)
                if (lit[i, j] is string s && s.StartsWith('\'') && s.Length > 1)
                {
                    if (ParseDate(s[1..], order) is { } d) { after[i, j] = d.ToOADate(); changed++; }
                    else failed++;
                }
        var what = $"text dates read as {order.ToUpperInvariant()}{(failed > 0 ? $", {failed} not recognised" : "")}";
        if (c.DryRun)
        {
            var display = Display(after);
            for (var i = 0; i < display.GetLength(0); i++)
                for (var j = 0; j < display.GetLength(1); j++)
                    if (display[i, j] is double d && !Equals(lit[i, j], after[i, j]))
                        display[i, j] = DateTime.FromOADate(d).ToString("yyyy-MM-dd");
            return WriteOps.Diff(r, display, $"{changed} cell(s) will change ({what}); format {format}");
        }
        c.SnapshotProp(r, "NumberFormat");
        var res = (JsonObject)Commit(c, r, lit, after, changed, what);
        r.NumberFormat = format;
        res["order"] = order;
        res["unrecognised"] = failed;
        return res;
    }

    // ---------- leading zeros ----------

    private static JsonNode FixLeadingZeros(OpContext c)
    {
        var r = Bounded(c);
        var lit = Cells.Literals(r);
        var width = c.P.Int("width");
        if (width is null)
        {
            // The widest ID already in the column (text or number) sets the width.
            var w = 0;
            foreach (var v in lit)
                w = Math.Max(w, v switch
                {
                    string s when s.StartsWith('\'') && s[1..].All(char.IsDigit) => s.Length - 1,
                    double d when d >= 0 && d == Math.Floor(d) => d.ToString("0", CultureInfo.InvariantCulture).Length,
                    _ => 0,
                });
            width = w;
        }
        if (width is < 1 or > 30) throw BridgeException.BadParams("Give a width of 1–30 digits.");
        var after = (object?[,])lit.Clone();
        var changed = 0;
        for (var i = 0; i < lit.GetLength(0); i++)
            for (var j = 0; j < lit.GetLength(1); j++)
            {
                string? digits = lit[i, j] switch
                {
                    double d when d >= 0 && d == Math.Floor(d) && d < 1e15 => d.ToString("0", CultureInfo.InvariantCulture),
                    string s when s.StartsWith('\'') && s.Length > 1 && s[1..].All(char.IsDigit) => s[1..],
                    _ => null,
                };
                if (digits is null) continue;
                var padded = "'" + digits.PadLeft(width.Value, '0');
                if (!Equals(padded, lit[i, j])) { after[i, j] = padded; changed++; }
            }
        if (c.DryRun) return Commit(c, r, lit, after, changed, $"pad IDs to {width} digits");
        c.SnapshotProp(r, "NumberFormat");
        r.NumberFormat = "@";
        return Commit(c, r, lit, after, changed, $"pad IDs to {width} digits");
    }

    // ---------- unmerge & fill ----------

    private static JsonNode UnmergeFill(OpContext c)
    {
        var r = Bounded(c);
        var areas = new List<string>();
        if (r.MergeCells is not false)
        {
            var seen = new HashSet<string>();
            var rows = r.Rows.Count;
            var cols = r.Columns.Count;
            if ((long)rows * cols > 100_000) throw new BridgeException("too_large", "Unmerge at most 100,000 cells at a time.");
            for (var j = 1; j <= cols; j++)
                for (var i = 1; i <= rows; i++)
                {
                    var cell = (Excel.Range)r.Cells[i, j];
                    if (cell.MergeCells is not true) continue;
                    var area = cell.MergeArea;
                    var addr = Cells.Addr(area);
                    if (seen.Add(addr)) areas.Add(addr);
                    i = area.Row + area.Rows.Count - r.Row; // skip to the row below this area
                }
        }
        if (c.DryRun)
            return WriteOps.Diff(r, null, areas.Count == 0
                ? "No merged cells here."
                : $"Unmerge {areas.Count} block(s) and fill each with its value: {string.Join(", ", areas.Take(6))}{(areas.Count > 6 ? "…" : "")}");
        if (areas.Count == 0) return new JsonObject { ["unmerged"] = 0 };

        var ws = (Excel.Worksheet)r.Worksheet;
        // Undo order (reverse of recording): restore contents first, then merge back.
        c.Inverse(new JsonObject
        {
            ["kind"] = "merge", ["sheet"] = ws.Name,
            ["areas"] = new JsonArray(areas.Select(a => (JsonNode)JsonValue.Create(a)).ToArray()),
        });
        c.SnapshotCells(r);
        foreach (var addr in areas)
        {
            var area = ws.Range[addr];
            var top = Cells.Literals((Excel.Range)area.Cells[1, 1])[0, 0];
            area.UnMerge();
            var fill = new object?[area.Rows.Count, area.Columns.Count];
            for (var i = 0; i < fill.GetLength(0); i++)
                for (var j = 0; j < fill.GetLength(1); j++) fill[i, j] = top;
            Cells.WriteLiterals(area, fill);
        }
        return new JsonObject { ["unmerged"] = areas.Count };
    }

    // ---------- split / join ----------

    private static string Delimiter(string? d) => d switch
    {
        null or "comma" => ",",
        "space" => " ",
        "tab" => "\t",
        "semicolon" => ";",
        "newline" => "\n",
        _ => d,
    };

    private static JsonNode Split(OpContext c)
    {
        var r = Bounded(c);
        var col = (Excel.Range)r.Columns[1];
        var ws = (Excel.Worksheet)r.Worksheet;
        var delim = Delimiter(c.P.Str("delimiter"));
        var hasHeaders = c.P.Bool("hasHeaders") ?? true;
        var maxParts = Math.Clamp(c.P.Int("maxParts") ?? 10, 2, 50);
        var lit = Cells.Literals(col);
        var start = hasHeaders ? 1 : 0;
        var parts = new List<string[]>();
        var width = 1;
        for (var i = start; i < lit.GetLength(0); i++)
        {
            var text = lit[i, 0] switch { string s when s.StartsWith('\'') => s[1..], null => "", var v => null };
            var p = text is null ? null
                : delim == " " ? text.Split(' ', maxParts, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                : text.Split(delim, maxParts, StringSplitOptions.TrimEntries);
            parts.Add(p ?? []);
            if (p is not null) width = Math.Max(width, p.Length);
        }
        if (width < 2)
            return c.DryRun ? WriteOps.Diff(col, null, $"No values contain \"{delim}\"; nothing to split.")
                : new JsonObject { ["columns"] = 0 };

        var header = hasHeaders && lit[0, 0] is string h ? h.TrimStart('\'') : null;
        var after = new object?[lit.GetLength(0), width];
        if (hasHeaders)
        {
            after[0, 0] = lit[0, 0];
            for (var k = 1; k < width; k++) after[0, k] = "'" + $"{header ?? "Part"} {k + 1}";
        }
        for (var i = 0; i < parts.Count; i++)
        {
            var row = i + start;
            if (parts[i].Length == 0) { after[row, 0] = lit[row, 0]; continue; }
            for (var k = 0; k < width; k++)
                after[row, k] = k < parts[i].Length ? TypedLiteral(parts[i][k]) : null;
        }
        var newCols = width - 1;
        var first = Cells.ColumnLetter(col.Column + 1);
        var last = Cells.ColumnLetter(col.Column + newCols);
        if (c.DryRun)
            return WriteOps.Diff(col.get_Resize(col.Rows.Count, width), Display(after),
                $"Split into {width} columns: inserts {newCols} column(s) {first}:{last}");

        c.SnapshotCells(col);
        ws.Range[$"{first}:{last}"].EntireColumn.Insert(Excel.XlInsertShiftDirection.xlShiftToRight);
        c.Inverse(new JsonObject { ["kind"] = "deleteColumns", ["sheet"] = ws.Name, ["address"] = $"{first}:{last}" });
        Cells.WriteLiterals(col.get_Resize(col.Rows.Count, width), after);
        return new JsonObject { ["columns"] = width, ["inserted"] = $"{first}:{last}" };
    }

    private static JsonNode Join(OpContext c)
    {
        var r = Bounded(c);
        var ws = (Excel.Worksheet)r.Worksheet;
        var sep = c.P.Str("separator") ?? " ";
        var hasHeaders = c.P.Bool("hasHeaders") ?? true;
        var header = c.P.Str("header") ?? "Joined";
        var values = Cells.Values(r);
        var rows = values.GetLength(0);
        var outCol = new object?[rows, 1];
        for (var i = 0; i < rows; i++)
        {
            if (hasHeaders && i == 0) { outCol[0, 0] = "'" + header; continue; }
            var pieces = new List<string>();
            for (var j = 0; j < values.GetLength(1); j++)
                if (values[i, j] is { } v && JsonExt.FromCom(v)?.ToString() is { Length: > 0 } t)
                    pieces.Add(v is double d ? d.ToString(CultureInfo.InvariantCulture) : t);
            outCol[i, 0] = pieces.Count == 0 ? null : "'" + string.Join(sep, pieces);
        }
        var colNum = r.Column + r.Columns.Count;
        var letter = Cells.ColumnLetter(colNum);
        var target = ((Excel.Range)ws.Cells[r.Row, colNum]).get_Resize(rows, 1);
        if (c.DryRun) return WriteOps.Diff(target, Display(outCol), $"Insert column {letter} with the joined text");
        ws.Range[$"{letter}:{letter}"].EntireColumn.Insert(Excel.XlInsertShiftDirection.xlShiftToRight);
        c.Inverse(new JsonObject { ["kind"] = "deleteColumns", ["sheet"] = ws.Name, ["address"] = $"{letter}:{letter}" });
        target = ((Excel.Range)ws.Cells[r.Row, colNum]).get_Resize(rows, 1);
        Cells.WriteLiterals(target, outCol);
        return new JsonObject { ["column"] = letter };
    }

    // ---------- case ----------

    public static string SentenceCase(string s)
    {
        var lower = s.ToLower(CultureInfo.InvariantCulture);
        var sb = new StringBuilder(lower.Length);
        var capNext = true;
        foreach (var ch in lower)
        {
            if (capNext && char.IsLetter(ch)) { sb.Append(char.ToUpperInvariant(ch)); capNext = false; }
            else sb.Append(ch);
            if (ch is '.' or '!' or '?') capNext = true;
        }
        return sb.ToString();
    }

    private static JsonNode ChangeCase(OpContext c)
    {
        var mode = c.P.Str("mode") ?? "proper";
        Func<string, string> f = mode switch
        {
            "upper" => s => s.ToUpperInvariant(),
            "lower" => s => s.ToLowerInvariant(),
            "proper" => s => CultureInfo.InvariantCulture.TextInfo.ToTitleCase(s.ToLowerInvariant()),
            "sentence" => SentenceCase,
            _ => throw BridgeException.BadParams("mode must be upper, lower, proper or sentence"),
        };
        return MapText(c, Bounded(c), s => f(s), $"{mode} case");
    }

    // ---------- blank rows ----------

    private static JsonNode RemoveBlankRows(OpContext c)
    {
        var r = Bounded(c);
        var ws = (Excel.Worksheet)r.Worksheet;
        var values = Cells.Values(r);
        var blanks = new List<int>(); // 0-based rows within r
        for (var i = 0; i < values.GetLength(0); i++)
        {
            var empty = true;
            for (var j = 0; j < values.GetLength(1) && empty; j++)
                if (values[i, j] is not null && !(values[i, j] is string s && s.Trim().Length == 0)) empty = false;
            if (empty) blanks.Add(i);
        }
        if (c.DryRun)
        {
            var res = WriteOps.Diff(r, null, $"{blanks.Count} blank row(s) will be removed (cells below move up, only in columns {Cells.ColumnLetter(r.Column)}–{Cells.ColumnLetter(r.Column + r.Columns.Count - 1)})");
            res["blankRows"] = new JsonArray(blanks.Take(20).Select(b => (JsonNode)JsonValue.Create(r.Row + b)).ToArray());
            return res;
        }
        if (blanks.Count == 0) return new JsonObject { ["removed"] = 0 };

        c.SnapshotCells(r);
        // Contiguous runs, deleted bottom-up so earlier row numbers stay valid; undo re-inserts top-down.
        var runs = new List<(int start, int count)>();
        foreach (var b in blanks)
            if (runs.Count > 0 && runs[^1].start + runs[^1].count == b) runs[^1] = (runs[^1].start, runs[^1].count + 1);
            else runs.Add((b, 1));
        for (var k = runs.Count - 1; k >= 0; k--)
        {
            var block = Cells.Sub(r, runs[k].start, 0, runs[k].count, r.Columns.Count);
            var addr = Cells.Addr(block);
            block.Delete(Excel.XlDeleteShiftDirection.xlShiftUp);
            c.Inverse(new JsonObject { ["kind"] = "insertCells", ["sheet"] = ws.Name, ["address"] = addr });
        }
        return new JsonObject { ["removed"] = blanks.Count };
    }

    // ---------- find & replace ----------

    private static JsonNode FindReplace(OpContext c)
    {
        var r = Bounded(c);
        var find = c.P.Str("find") ?? throw BridgeException.BadParams("'find' is required");
        if (find.Length == 0) throw BridgeException.BadParams("'find' is empty");
        var replace = c.P.Str("replace") ?? "";
        var useRegex = c.P.Bool("regex") ?? false;
        var matchCase = c.P.Bool("matchCase") ?? false;
        var wholeCell = c.P.Bool("wholeCell") ?? false;
        Regex rx;
        try
        {
            var pattern = useRegex ? find : Regex.Escape(find);
            if (wholeCell) pattern = $"^(?:{pattern})$";
            rx = new Regex(pattern, (matchCase ? RegexOptions.None : RegexOptions.IgnoreCase) | RegexOptions.CultureInvariant,
                TimeSpan.FromMilliseconds(200));
        }
        catch (ArgumentException ex)
        {
            throw BridgeException.BadParams($"Invalid pattern: {ex.Message}");
        }
        var repl = useRegex ? replace : replace.Replace("$", "$$");
        try
        {
            return MapText(c, r, s => rx.IsMatch(s) ? rx.Replace(s, repl) : null, $"replace \"{find}\"");
        }
        catch (RegexMatchTimeoutException)
        {
            throw BridgeException.BadParams("That pattern is too slow; simplify it.");
        }
    }

    // ---------- formulas → values, transpose ----------

    /// <summary>Literal for the *value* a cell shows (formulas evaluated).</summary>
    internal static object?[,] ValueLiterals(Excel.Range r)
    {
        var values = Cells.Values(r);
        var lit = new object?[values.GetLength(0), values.GetLength(1)];
        for (var i = 0; i < values.GetLength(0); i++)
            for (var j = 0; j < values.GetLength(1); j++)
                lit[i, j] = values[i, j] switch
                {
                    string s => "'" + s,
                    int e => Cells.ErrorText(e),
                    var v => v,
                };
        return lit;
    }

    private static JsonNode ToValues(OpContext c)
    {
        var r = Bounded(c);
        var lit = Cells.Literals(r);
        var vals = ValueLiterals(r);
        var after = (object?[,])lit.Clone();
        var changed = 0;
        for (var i = 0; i < lit.GetLength(0); i++)
            for (var j = 0; j < lit.GetLength(1); j++)
                if (lit[i, j] is string f && f.StartsWith('=')) { after[i, j] = vals[i, j]; changed++; }
        return Commit(c, r, lit, after, changed, "formulas replaced by their values");
    }

    private static JsonNode Transpose(OpContext c)
    {
        var src = Bounded(c);
        var vals = ValueLiterals(src);
        var t = new object?[vals.GetLength(1), vals.GetLength(0)];
        for (var i = 0; i < vals.GetLength(0); i++)
            for (var j = 0; j < vals.GetLength(1); j++) t[j, i] = vals[i, j];
        var dest = ((Excel.Range)c.Range("destination").Cells[1, 1]).get_Resize(t.GetLength(0), t.GetLength(1));
        if (c.App.Intersect(src, dest) is not null && Cells.SheetOf(src) == Cells.SheetOf(dest))
            throw BridgeException.BadParams("The destination overlaps the source; pick an empty area or a new sheet.");
        if (c.DryRun) return WriteOps.Diff(dest, Display(t), $"Transpose {Cells.Addr(src)} ({vals.GetLength(0)}×{vals.GetLength(1)}) to {Cells.Addr(dest)} as values");
        c.SnapshotCells(dest);
        Cells.WriteLiterals(dest, t);
        return new JsonObject { ["address"] = $"{Cells.SheetOf(dest)}!{Cells.Addr(dest)}" };
    }
}
