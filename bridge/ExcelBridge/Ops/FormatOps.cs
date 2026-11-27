using System.Globalization;
using System.Text.Json.Nodes;
using SmartDock.Bridge.Core;
using Excel = Microsoft.Office.Interop.Excel;

namespace SmartDock.Bridge.Ops;

public static class FormatOps
{
    public static void Register()
    {
        Registry.Add("format.font", true, Font);
        Registry.Add("format.fill", true, Fill);
        Registry.Add("format.numberFormat", true, NumberFormat);
        Registry.Add("format.alignment", true, Alignment);
        Registry.Add("format.autofit", true, Autofit);
        Registry.Add("format.conditional", true, Conditional);
    }

    private static JsonNode Describe(Excel.Range r, string what) =>
        new JsonObject { ["sheet"] = Cells.SheetOf(r), ["address"] = Cells.Addr(r), ["note"] = what };

    private static JsonNode Font(OpContext c)
    {
        var r = c.Range();
        var changes = new List<(string prop, object value)>();
        if (c.P.Bool("bold") is { } b) changes.Add(("Font.Bold", b));
        if (c.P.Bool("italic") is { } i) changes.Add(("Font.Italic", i));
        if (c.P.Bool("underline") is { } u)
            changes.Add(("Font.Underline", u ? (int)Excel.XlUnderlineStyle.xlUnderlineStyleSingle : (int)Excel.XlUnderlineStyle.xlUnderlineStyleNone));
        if (c.P.Str("color") is { } color) changes.Add(("Font.Color", Cells.ParseColor(color)));
        if (c.P.Num("size") is { } size) changes.Add(("Font.Size", size));
        if (changes.Count == 0) throw BridgeException.BadParams("Give at least one of bold, italic, underline, color, size.");

        if (c.DryRun)
            return Describe(r, string.Join(", ", changes.Select(x => x.prop switch
            {
                "Font.Bold" => (bool)x.value ? "bold on" : "bold off",
                "Font.Italic" => (bool)x.value ? "italic on" : "italic off",
                "Font.Underline" => (int)x.value == (int)Excel.XlUnderlineStyle.xlUnderlineStyleNone ? "underline off" : "underline on",
                "Font.Color" => $"font colour {c.P.Str("color")}",
                "Font.Size" => $"{x.value}pt",
                _ => x.prop,
            })) + $" on {Cells.Addr(r)}");
        foreach (var (prop, value) in changes)
        {
            c.SnapshotProp(r, prop);
            Props.Set(r, prop, value);
        }
        return new JsonObject { ["address"] = Cells.Addr(r) };
    }

    private static JsonNode Fill(OpContext c)
    {
        var r = c.Range();
        var color = c.P.Str("color");
        if (c.DryRun) return Describe(r, color is null ? "Remove fill" : $"Fill {color}");
        c.SnapshotProp(r, "Interior.Pattern");
        c.SnapshotProp(r, "Interior.Color");
        if (color is null || color == "none")
            r.Interior.Pattern = Excel.XlPattern.xlPatternNone;
        else
            r.Interior.Color = Cells.ParseColor(color);
        return new JsonObject { ["address"] = Cells.Addr(r) };
    }

    public static string FormatFor(string preset, string? symbol, int? decimals) => preset switch
    {
        "currency" => $"{symbol ?? "$"}#,##0{Decimals(decimals ?? 2)};-{symbol ?? "$"}#,##0{Decimals(decimals ?? 2)}",
        "accounting" => $"_({symbol ?? "$"}* #,##0{Decimals(decimals ?? 2)}_);_({symbol ?? "$"}* (#,##0{Decimals(decimals ?? 2)});_({symbol ?? "$"}* \"-\"??_);_(@_)",
        "number" => $"#,##0{Decimals(decimals ?? 2)}",
        "integer" => "#,##0",
        "percent" => $"0{Decimals(decimals ?? 1)}%",
        "date" => "yyyy-mm-dd",
        "datetime" => "yyyy-mm-dd hh:mm",
        "text" => "@",
        "general" => "General",
        // Finance presets: negatives in parentheses, a dash for zero, scaled by thousands/millions.
        "financial" => $"#,##0{Decimals(decimals ?? 0)}_);(#,##0{Decimals(decimals ?? 0)});\"–\"_)",
        "thousands" => $"#,##0{Decimals(decimals ?? 0)},_);(#,##0{Decimals(decimals ?? 0)},);\"–\"_)",
        "millions" => $"#,##0{Decimals(decimals ?? 1)},,_);(#,##0{Decimals(decimals ?? 1)},,);\"–\"_)",
        "billions" => $"#,##0{Decimals(decimals ?? 1)},,,_);(#,##0{Decimals(decimals ?? 1)},,,);\"–\"_)",
        "multiple" => $"0{Decimals(decimals ?? 1)}\"x\"",
        "bps" => "#,##0\" bps\";-#,##0\" bps\"",
        "scientific" => $"0{Decimals(decimals ?? 2)}E+00",
        _ => throw BridgeException.BadParams($"Unknown number format preset '{preset}'."),
    };

    private static string Decimals(int n) => n <= 0 ? "" : "." + new string('0', Math.Min(n, 10));

    private static JsonNode NumberFormat(OpContext c)
    {
        var r = c.Range();
        var format = c.P.Str("format")
            ?? FormatFor(c.P.ReqStr("preset"), c.P.Str("symbol"), c.P.Int("decimals"));
        if (c.DryRun) return Describe(r, $"Number format {format}");
        c.SnapshotProp(r, "NumberFormat");
        r.NumberFormat = format;
        return new JsonObject { ["address"] = Cells.Addr(r), ["format"] = format };
    }

    private static JsonNode Alignment(OpContext c)
    {
        var r = c.Range();
        var h = c.P.Str("horizontal");
        var wrap = c.P.Bool("wrap");
        if (c.DryRun) return Describe(r, $"Align {h ?? "-"}, wrap {wrap?.ToString() ?? "-"}");
        if (h is not null)
        {
            c.SnapshotProp(r, "HorizontalAlignment");
            r.HorizontalAlignment = h switch
            {
                "left" => Excel.XlHAlign.xlHAlignLeft,
                "center" => Excel.XlHAlign.xlHAlignCenter,
                "right" => Excel.XlHAlign.xlHAlignRight,
                "general" => Excel.XlHAlign.xlHAlignGeneral,
                _ => throw BridgeException.BadParams("horizontal must be left, center, right or general"),
            };
        }
        if (wrap is { } w)
        {
            c.SnapshotProp(r, "WrapText");
            r.WrapText = w;
        }
        return new JsonObject { ["address"] = Cells.Addr(r) };
    }

    private static JsonNode Autofit(OpContext c)
    {
        var r = c.P.Str("range") is null ? c.Sheet().UsedRange : c.Range();
        if (c.DryRun) return Describe(r, "Autofit column widths");
        if (!c.DryRun)
        {
            var widths = new JsonArray();
            foreach (Excel.Range col in r.Columns)
                widths.Add(new JsonObject
                {
                    ["column"] = Cells.ColumnLetter(col.Column),
                    ["width"] = Convert.ToDouble(col.EntireColumn.ColumnWidth, CultureInfo.InvariantCulture),
                });
            c.Inverse(new JsonObject { ["kind"] = "restoreColumnWidths", ["sheet"] = Cells.SheetOf(r), ["widths"] = widths });
        }
        r.Columns.AutoFit();
        return new JsonObject { ["address"] = Cells.Addr(r) };
    }

    /// <summary>
    /// Conditional formats. FormatConditions interpret relative references relative to the
    /// *active cell*, so we re-anchor formulas written relative to the range's top-left cell.
    /// </summary>
    private static string Anchor(Excel.Application app, Excel.Range r, string formula)
    {
        if (!formula.StartsWith('=')) return formula;
        var topLeft = (Excel.Range)r.Cells[1, 1];
        var active = app.ActiveCell;
        if (active is null) return formula;
        var r1c1 = (string)app.ConvertFormula(formula, Excel.XlReferenceStyle.xlA1, Excel.XlReferenceStyle.xlR1C1, Type.Missing, topLeft);
        return (string)app.ConvertFormula(r1c1, Excel.XlReferenceStyle.xlR1C1, Excel.XlReferenceStyle.xlA1, Type.Missing, active);
    }

    private static string Operand(JsonNode? v) => v switch
    {
        null => throw BridgeException.BadParams("'value' is required for this rule"),
        JsonValue jv when jv.TryGetValue<double>(out var d) => d.ToString(CultureInfo.InvariantCulture),
        JsonValue jv when jv.TryGetValue<string>(out var s) =>
            s.StartsWith('=') ? s
            : double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out _) ? s
            : "=\"" + s.Replace("\"", "\"\"") + "\"",
        _ => v.ToJsonString(),
    };

    private static JsonNode Conditional(OpContext c)
    {
        var r = c.Range();
        var rule = c.P.ReqStr("rule");
        var fill = c.P.Str("fill");
        var fontColor = c.P.Str("fontColor");
        var bold = c.P.Bool("bold");
        if (fill is null && fontColor is null && bold is null) fill = "#FFC7CE";

        if (c.DryRun)
            return Describe(r, $"Highlight when {rule} {c.P.Str("formula") ?? c.P["value"]?.ToJsonString()} → {fill ?? ""} {fontColor ?? ""}".Trim());

        var fcs = r.FormatConditions;
        var before = fcs.Count;
        if (rule == "colorScale")
        {
            // Red (low) → white → green (high): correlation matrices, heat maps.
            var cs = (Excel.ColorScale)fcs.AddColorScale(3);
            ((Excel.ColorScaleCriterion)cs.ColorScaleCriteria[1]).FormatColor.Color = Cells.ParseColor("#F8696B");
            ((Excel.ColorScaleCriterion)cs.ColorScaleCriteria[2]).FormatColor.Color = Cells.ParseColor("#FFFFFF");
            ((Excel.ColorScaleCriterion)cs.ColorScaleCriteria[3]).FormatColor.Color = Cells.ParseColor("#63BE7B");
            c.Inverse(new JsonObject
            {
                ["kind"] = "deleteFormatConditions", ["sheet"] = Cells.SheetOf(r), ["address"] = Cells.Addr(r), ["keep"] = before,
            });
            return new JsonObject { ["address"] = Cells.Addr(r), ["rules"] = fcs.Count };
        }
        object added = rule switch
        {
            "expression" => fcs.Add(Excel.XlFormatConditionType.xlExpression, Type.Missing,
                Anchor(c.App, r, c.P.ReqStr("formula"))),
            "cellValue" => AddCellValue(c, r, fcs),
            "duplicates" => DupeUnique(fcs, Excel.XlDupeUnique.xlDuplicate),
            "unique" => DupeUnique(fcs, Excel.XlDupeUnique.xlUnique),
            "textContains" => fcs.Add(Excel.XlFormatConditionType.xlTextString, Type.Missing, Type.Missing,
                Type.Missing, c.P.ReqStr("text"), Excel.XlContainsOperator.xlContains),
            "blanks" => fcs.Add(Excel.XlFormatConditionType.xlBlanksCondition),
            "top" or "bottom" => TopBottom(c, fcs, rule == "top"),
            _ => throw BridgeException.BadParams("rule must be expression, cellValue, duplicates, unique, textContains, blanks, top or bottom"),
        };
        c.Inverse(new JsonObject
        {
            ["kind"] = "deleteFormatConditions", ["sheet"] = Cells.SheetOf(r), ["address"] = Cells.Addr(r), ["keep"] = before,
        });

        dynamic fc = added;
        if (fill is not null) fc.Interior.Color = Cells.ParseColor(fill);
        if (fontColor is not null) fc.Font.Color = Cells.ParseColor(fontColor);
        if (bold is { } b) fc.Font.Bold = b;
        return new JsonObject { ["address"] = Cells.Addr(r), ["rules"] = fcs.Count };
    }

    private static object TopBottom(OpContext c, Excel.FormatConditions fcs, bool top)
    {
        var t = (Excel.Top10)fcs.AddTop10();
        t.TopBottom = top ? Excel.XlTopBottom.xlTop10Top : Excel.XlTopBottom.xlTop10Bottom;
        t.Rank = Math.Clamp(c.P.Int("rank") ?? 10, 1, 1000);
        t.Percent = c.P.Bool("percent") ?? false;
        return t;
    }

    private static object DupeUnique(Excel.FormatConditions fcs, Excel.XlDupeUnique kind)
    {
        var u = (Excel.UniqueValues)fcs.AddUniqueValues();
        u.DupeUnique = kind;
        return u;
    }

    private static object AddCellValue(OpContext c, Excel.Range r, Excel.FormatConditions fcs)
    {
        var op = c.P.ReqStr("operator") switch
        {
            "gt" => Excel.XlFormatConditionOperator.xlGreater,
            "ge" => Excel.XlFormatConditionOperator.xlGreaterEqual,
            "lt" => Excel.XlFormatConditionOperator.xlLess,
            "le" => Excel.XlFormatConditionOperator.xlLessEqual,
            "eq" => Excel.XlFormatConditionOperator.xlEqual,
            "ne" => Excel.XlFormatConditionOperator.xlNotEqual,
            "between" => Excel.XlFormatConditionOperator.xlBetween,
            "notBetween" => Excel.XlFormatConditionOperator.xlNotBetween,
            _ => throw BridgeException.BadParams("operator must be gt, ge, lt, le, eq, ne, between or notBetween"),
        };
        var v1 = Anchor(c.App, r, Operand(c.P["value"]));
        object v2 = op is Excel.XlFormatConditionOperator.xlBetween or Excel.XlFormatConditionOperator.xlNotBetween
            ? Anchor(c.App, r, Operand(c.P["value2"]))
            : Type.Missing;
        return fcs.Add(Excel.XlFormatConditionType.xlCellValue, op, v1, v2);
    }
}
