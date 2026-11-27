using System.Globalization;
using System.Text.Json.Nodes;
using Microsoft.CSharp.RuntimeBinder;
using Excel = Microsoft.Office.Interop.Excel;

namespace AutoExcel.Bridge.Core;

/// <summary>Range/cell helpers: addressing, 2-D array conversion, lossless snapshots.</summary>
public static class Cells
{
    private static bool? _formula2;

    public static string Addr(Excel.Range r) => (string)r.get_Address(false, false, Excel.XlReferenceStyle.xlA1);

    public static string SheetOf(Excel.Range r) => ((Excel.Worksheet)r.Worksheet).Name;

    public static long CellCount(Excel.Range r) => (long)r.Rows.Count * r.Columns.Count;

    /// <summary>
    /// Sub-block of <paramref name="r"/> starting rowOffset/colOffset cells in (0-based).
    /// Anchors on a cell first: Range.Offset shifts the *whole* range, which fails for full
    /// columns/rows that would move off the sheet.
    /// </summary>
    public static Excel.Range Sub(Excel.Range r, int rowOffset, int colOffset, int rows, int cols) =>
        ((Excel.Range)r.Cells[rowOffset + 1, colOffset + 1]).get_Resize(rows, cols);

    public static string ErrorText(int cverr) => (cverr & 0xFFFF) switch
    {
        2000 => "#NULL!", 2007 => "#DIV/0!", 2015 => "#VALUE!", 2023 => "#REF!", 2029 => "#NAME?",
        2036 => "#NUM!", 2042 => "#N/A", 2043 => "#GETTING_DATA", 2045 => "#SPILL!", 2046 => "#CONNECT!",
        2047 => "#BLOCKED!", 2048 => "#UNKNOWN!", 2049 => "#FIELD!", 2050 => "#CALC!", _ => "#ERROR",
    };

    /// <summary>Normalise a COM range read (scalar or 1-based object[,]) to a 0-based 2-D array.</summary>
    public static object?[,] To2D(object? v)
    {
        if (v is object[,] a)
        {
            int rows = a.GetLength(0), cols = a.GetLength(1);
            var lr = a.GetLowerBound(0);
            var lc = a.GetLowerBound(1);
            var res = new object?[rows, cols];
            for (var i = 0; i < rows; i++)
                for (var j = 0; j < cols; j++)
                    res[i, j] = a[i + lr, j + lc];
            return res;
        }
        return new[,] { { v } };
    }

    /// <summary>Range.Value2 as a 0-based 2-D array (static typing: Value2 itself is dynamic).</summary>
    public static object?[,] Values(Excel.Range r) => To2D((object?)r.Value2);

    /// <summary>0-based 2-D array → 1-based object[,] for COM setters.</summary>
    public static object?[,] ToComArray(object?[,] a)
    {
        int rows = a.GetLength(0), cols = a.GetLength(1);
        var res = (object?[,])Array.CreateInstance(typeof(object), [rows, cols], [1, 1]);
        for (var i = 0; i < rows; i++)
            for (var j = 0; j < cols; j++)
                res[i + 1, j + 1] = a[i, j];
        return res;
    }

    public static JsonArray ToJson(object?[,] a, int maxRows = int.MaxValue)
    {
        var rows = new JsonArray();
        for (var i = 0; i < Math.Min(a.GetLength(0), maxRows); i++)
        {
            var row = new JsonArray();
            for (var j = 0; j < a.GetLength(1); j++) row.Add(JsonExt.FromCom(a[i, j]));
            rows.Add(row);
        }
        return rows;
    }

    public static object?[,] FromJson(JsonArray rows)
    {
        var height = rows.Count;
        var width = rows.Max(r => (r as JsonArray)?.Count ?? 1);
        var a = new object?[height, width];
        for (var i = 0; i < height; i++)
        {
            if (rows[i] is JsonArray row)
                for (var j = 0; j < row.Count; j++) a[i, j] = JsonExt.ToCom(row[j]);
            else
                a[i, 0] = JsonExt.ToCom(rows[i]);
        }
        return a;
    }

    /// <summary>Formula2 (dynamic-array aware) when available, else Formula. Both are English/invariant.</summary>
    public static object? GetFormulas(Excel.Range r)
    {
        if (_formula2 != false)
        {
            try { var v = ((dynamic)r).Formula2; _formula2 = true; return v; }
            catch (RuntimeBinderException) { _formula2 = false; }
            // Only "unknown name" (Excel 2016 has no Formula2) means unsupported; busy/rejected calls must propagate.
            catch (System.Runtime.InteropServices.COMException ex) when ((uint)ex.HResult is 0x80020006 or 0x80020003) { _formula2 = false; }
        }
        return r.Formula;
    }

    public static void SetFormulas(Excel.Range r, object? value)
    {
        if (_formula2 != false)
        {
            try { ((dynamic)r).Formula2 = value; _formula2 = true; return; }
            catch (RuntimeBinderException) { _formula2 = false; }
        }
        r.Formula = value;
    }

    /// <summary>
    /// Lossless cell contents: formulas as "=…", text as "'…" (so "00123" or "1-2" stay text),
    /// numbers/booleans as-is, error constants as "#N/A". Writing this back via Formula2 restores
    /// exactly what was there (dates come back as their serial numbers).
    /// </summary>
    public static object?[,] Literals(Excel.Range r)
    {
        var formulas = To2D(GetFormulas(r));
        var values = To2D(r.Value2);
        int rows = values.GetLength(0), cols = values.GetLength(1);
        var lit = new object?[rows, cols];
        for (var i = 0; i < rows; i++)
            for (var j = 0; j < cols; j++)
            {
                var f = formulas[i, j] as string;
                var v = values[i, j];
                lit[i, j] = f is { Length: > 0 } && f[0] == '=' ? f
                    : v switch
                    {
                        string s => "'" + s,
                        int e => ErrorText(e),
                        _ => v,
                    };
            }
        return lit;
    }

    public static JsonObject Snapshot(Excel.Range r) => new()
    {
        ["kind"] = "restoreCells",
        ["sheet"] = SheetOf(r),
        ["address"] = Addr(r),
        ["cells"] = ToJson(Literals(r)),
    };

    public static void WriteLiterals(Excel.Range r, object?[,] lit) => SetFormulas(r, ToComArray(lit));

    public static bool IsMixed(object? v) => v is null or DBNull;

    public static int ParseColor(string hex)
    {
        var s = hex.Trim().TrimStart('#');
        if (s.Length == 3) s = string.Concat(s.Select(c => $"{c}{c}"));
        if (s.Length != 6 || !int.TryParse(s, NumberStyles.HexNumber, null, out var rgb))
            throw BridgeException.BadParams($"'{hex}' is not a #RRGGBB colour");
        // Excel colours are BGR.
        return ((rgb & 0xFF) << 16) | (rgb & 0xFF00) | ((rgb >> 16) & 0xFF);
    }

    public static string ColumnLetter(int col)
    {
        var s = "";
        while (col > 0) { var m = (col - 1) % 26; s = (char)('A' + m) + s; col = (col - 1) / 26; }
        return s;
    }

    public static int ColumnNumber(string letters)
    {
        var n = 0;
        foreach (var c in letters.Trim().ToUpperInvariant())
        {
            if (c is < 'A' or > 'Z') throw BridgeException.BadParams($"'{letters}' is not a column letter");
            n = n * 26 + (c - 'A' + 1);
        }
        return n;
    }
}
