using System.Text.Json.Nodes;
using Excel = Microsoft.Office.Interop.Excel;

namespace AutoExcel.Bridge.Core;

/// <summary>
/// Formatting properties we can snapshot and restore. Capture collapses uniform blocks:
/// if a property is mixed over a range (Excel returns null) we split by areas → rows → cells.
/// </summary>
public static class Props
{
    public static readonly string[] Known =
    [
        "Font.Bold", "Font.Italic", "Font.Underline", "Font.Color", "Font.Size",
        "Interior.Pattern", "Interior.Color", "NumberFormat", "HorizontalAlignment", "WrapText",
    ];

    /// <summary>Property value → JSON. Unlike cell values, an int here is an enum/number, not an error.</summary>
    public static JsonNode? ToJson(object? v) => v is int i ? JsonValue.Create(i) : JsonExt.FromCom(v);

    public static object? Get(Excel.Range r, string prop) => prop switch
    {
        "Font.Bold" => r.Font.Bold,
        "Font.Italic" => r.Font.Italic,
        "Font.Underline" => r.Font.Underline,
        "Font.Color" => r.Font.Color,
        "Font.Size" => r.Font.Size,
        "Interior.Pattern" => r.Interior.Pattern,
        "Interior.Color" => r.Interior.Color,
        "NumberFormat" => r.NumberFormat,
        "HorizontalAlignment" => r.HorizontalAlignment,
        "WrapText" => r.WrapText,
        _ => throw new BridgeException("bad_params", $"Unknown property {prop}"),
    };

    public static void Set(Excel.Range r, string prop, object? v)
    {
        switch (prop)
        {
            case "Font.Bold": r.Font.Bold = v; break;
            case "Font.Italic": r.Font.Italic = v; break;
            case "Font.Underline": r.Font.Underline = v; break;
            case "Font.Color": r.Font.Color = v; break;
            case "Font.Size": r.Font.Size = v; break;
            case "Interior.Pattern": r.Interior.Pattern = v; break;
            case "Interior.Color": r.Interior.Color = v; break;
            case "NumberFormat": r.NumberFormat = v; break;
            case "HorizontalAlignment": r.HorizontalAlignment = v; break;
            case "WrapText": r.WrapText = v; break;
            default: throw new BridgeException("bad_params", $"Unknown property {prop}");
        }
    }

    public static void Capture(Excel.Range r, string prop, JsonArray blocks, ref int budget)
    {
        var v = Get(r, prop);
        if (!Cells.IsMixed(v))
        {
            blocks.Add(new JsonObject { ["address"] = Cells.Addr(r), ["value"] = ToJson(v) });
            return;
        }
        if (--budget < 0)
            throw new BridgeException("too_large", "Too many differently formatted cells to snapshot; save a checkpoint first.");

        if (r.Areas.Count > 1)
        {
            foreach (Excel.Range area in r.Areas) Capture(area, prop, blocks, ref budget);
            return;
        }
        // Bisect (rows first, then columns): uniform stretches collapse into one block, so a
        // whole column with a few differently formatted cells costs O(changes · log rows) calls.
        int rows = r.Rows.Count, cols = r.Columns.Count;
        if (rows > 1)
        {
            var top = rows / 2;
            Capture(Cells.Sub(r, 0, 0, top, cols), prop, blocks, ref budget);
            Capture(Cells.Sub(r, top, 0, rows - top, cols), prop, blocks, ref budget);
        }
        else if (cols > 1)
        {
            var left = cols / 2;
            Capture(Cells.Sub(r, 0, 0, 1, left), prop, blocks, ref budget);
            Capture(Cells.Sub(r, 0, left, 1, cols - left), prop, blocks, ref budget);
        }
        // A single cell that still reads as mixed (e.g. partially bold rich text): leave as-is.
    }
}
