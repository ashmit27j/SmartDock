using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;

namespace SmartDock.Bridge.Core;

/// <summary>
/// Lossless CSV reading for Safe Import (§3: "CSV ate your zeros"). Columns are typed by looking
/// at every value: IDs with leading zeros, numbers longer than 15 digits and mixed columns stay
/// text; only columns where every value is a plain number become numbers; ISO dates become dates.
/// </summary>
public static partial class Csv
{
    public enum ColType { Empty, Text, Number, Date }

    public static List<string[]> Parse(string text, char delimiter)
    {
        var rows = new List<string[]>();
        var row = new List<string>();
        var field = new StringBuilder();
        var quoted = false;
        for (var i = 0; i < text.Length; i++)
        {
            var ch = text[i];
            if (quoted)
            {
                if (ch == '"')
                {
                    if (i + 1 < text.Length && text[i + 1] == '"') { field.Append('"'); i++; }
                    else quoted = false;
                }
                else field.Append(ch);
                continue;
            }
            if (ch == '"' && field.Length == 0) quoted = true;
            else if (ch == delimiter) { row.Add(field.ToString()); field.Clear(); }
            else if (ch is '\r' or '\n')
            {
                if (ch == '\r' && i + 1 < text.Length && text[i + 1] == '\n') i++;
                row.Add(field.ToString());
                field.Clear();
                rows.Add([.. row]);
                row.Clear();
            }
            else field.Append(ch);
        }
        if (field.Length > 0 || row.Count > 0)
        {
            row.Add(field.ToString());
            rows.Add([.. row]);
        }
        // Drop trailing blank lines.
        while (rows.Count > 0 && rows[^1].All(f => f.Length == 0)) rows.RemoveAt(rows.Count - 1);
        return rows;
    }

    /// <summary>The delimiter that splits the first lines most consistently.</summary>
    public static char Detect(string text)
    {
        var lines = text.Split('\n', 6).Take(5).Where(l => l.Trim().Length > 0).ToList();
        if (lines.Count == 0) return ',';
        char best = ',';
        var bestScore = -1;
        foreach (var d in new[] { ',', ';', '\t', '|' })
        {
            var counts = lines.Select(l => l.Count(ch => ch == d)).ToList();
            var score = counts.All(n => n == counts[0]) ? counts[0] * 10 : counts.Min();
            if (score > bestScore) { bestScore = score; best = d; }
        }
        return best;
    }

    public static string ReadText(string path)
    {
        var bytes = File.ReadAllBytes(path);
        // UTF-8 (with or without BOM) unless it isn't valid UTF-8, then Windows-1252/Latin-1.
        try
        {
            return new UTF8Encoding(false, true).GetString(bytes).TrimStart('﻿');
        }
        catch (DecoderFallbackException)
        {
            return Encoding.Latin1.GetString(bytes);
        }
    }

    [GeneratedRegex(@"^-?\d+(\.\d+)?([eE][-+]?\d+)?$")]
    private static partial Regex PlainNumber();

    [GeneratedRegex(@"^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2})?)?$")]
    private static partial Regex IsoDate();

    /// <summary>Text Excel would mangle if typed: leading zeros, &gt;15 digits, "1-2", "1E5", "+44…".</summary>
    public static bool MustStayText(string s)
    {
        var t = s.Trim();
        if (t.Length == 0) return false;
        var digits = t.Count(char.IsDigit);
        if (digits > 15) return true;
        if (t.Length > 1 && t[0] == '0' && char.IsDigit(t[1])) return true;
        if (t.StartsWith('+')) return true;
        if (!PlainNumber().IsMatch(t)) return true;
        return t.Contains('e') || t.Contains('E');
    }

    public static ColType Classify(IEnumerable<string> values)
    {
        var any = false;
        var allNumber = true;
        var allDate = true;
        foreach (var raw in values)
        {
            var v = raw.Trim();
            if (v.Length == 0) continue;
            any = true;
            if (allNumber && (MustStayText(v) || !double.TryParse(v, NumberStyles.Float, CultureInfo.InvariantCulture, out _)))
                allNumber = false;
            if (allDate && !IsoDate().IsMatch(v)) allDate = false;
            if (!allNumber && !allDate) return ColType.Text;
        }
        if (!any) return ColType.Empty;
        return allDate ? ColType.Date : allNumber ? ColType.Number : ColType.Text;
    }

    public static object? Convert(string raw, ColType type)
    {
        if (raw.Length == 0) return null;
        return type switch
        {
            ColType.Number => double.Parse(raw.Trim(), NumberStyles.Float, CultureInfo.InvariantCulture),
            ColType.Date => DateTime.Parse(raw.Trim(), CultureInfo.InvariantCulture).ToOADate(),
            _ => raw,
        };
    }

    public static string Escape(string s, char delimiter) =>
        s.IndexOfAny([delimiter, '"', '\n', '\r']) >= 0 || s.StartsWith(' ') || s.EndsWith(' ')
            ? "\"" + s.Replace("\"", "\"\"") + "\""
            : s;
}
