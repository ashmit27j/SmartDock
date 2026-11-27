using System.Text.Json;
using System.Text.Json.Nodes;

namespace SmartDock.Bridge.Core;

public static class JsonExt
{
    public static string? Str(this JsonObject o, string key) =>
        o[key] is JsonValue v && v.TryGetValue<string>(out var s) ? s : null;

    public static string ReqStr(this JsonObject o, string key) =>
        o.Str(key) is { Length: > 0 } s ? s : throw BridgeException.BadParams($"'{key}' is required");

    public static int? Int(this JsonObject o, string key) => o[key] is JsonValue v
        ? v.TryGetValue<int>(out var i) ? i
        : v.TryGetValue<double>(out var d) ? (int)d
        : v.TryGetValue<string>(out var s) && int.TryParse(s, out var si) ? si : null
        : null;

    public static double? Num(this JsonObject o, string key) => o[key] is JsonValue v
        ? v.TryGetValue<double>(out var d) ? d : v.TryGetValue<int>(out var i) ? i : null
        : null;

    public static bool? Bool(this JsonObject o, string key) =>
        o[key] is JsonValue v && v.TryGetValue<bool>(out var b) ? b : null;

    public static JsonArray? Arr(this JsonObject o, string key) => o[key] as JsonArray;
    public static JsonObject? Obj(this JsonObject o, string key) => o[key] as JsonObject;

    /// <summary>COM value → JSON. Doubles/strings/bools pass through; CVErr ints become "#N/A" etc.</summary>
    public static JsonNode? FromCom(object? v) => v switch
    {
        null or DBNull => null,
        string s => JsonValue.Create(s),
        double d => JsonValue.Create(d),
        bool b => JsonValue.Create(b),
        int i => JsonValue.Create(Cells.ErrorText(i)),
        float f => JsonValue.Create((double)f),
        decimal m => JsonValue.Create((double)m),
        DateTime dt => JsonValue.Create(dt.ToString("yyyy-MM-ddTHH:mm:ss")),
        _ => JsonValue.Create(v.ToString()),
    };

    /// <summary>JSON → value suitable for a COM property setter.</summary>
    public static object? ToCom(JsonNode? n)
    {
        if (n is not JsonValue v) return null;
        return v.GetValueKind() switch
        {
            JsonValueKind.String => v.GetValue<string>(),
            JsonValueKind.Number => v.GetValue<double>(),
            JsonValueKind.True => true,
            JsonValueKind.False => false,
            _ => null,
        };
    }
}
