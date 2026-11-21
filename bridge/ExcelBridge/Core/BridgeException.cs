using System.Runtime.InteropServices;
using System.Text.Json.Nodes;

namespace AutoExcel.Bridge.Core;

/// <summary>Error surfaced to the client as a JSON-RPC error with a stable <c>kind</c>.</summary>
public sealed class BridgeException(string kind, string message, JsonNode? data = null) : Exception(message)
{
    public string Kind { get; } = kind;
    public JsonNode? Detail { get; } = data;

    public static BridgeException BadParams(string message) => new("bad_params", message);

    /// <summary>Translate COM failures into user-meaningful errors.</summary>
    public static BridgeException FromCom(COMException ex) => (uint)ex.HResult switch
    {
        0x80010001 or 0x8001010A or 0x800AC472 => new(
            "excel_busy",
            "Excel is busy or a cell is being edited. Press Esc in Excel, close any open dialog, and try again."),
        0x800706BA or 0x80010108 or 0x800706BE => new(
            "excel_disconnected",
            "Lost the connection to Excel (it may have closed)."),
        _ => new("excel_error", $"Excel rejected the operation: {ex.Message.Trim()}"),
    };

    public static bool IsDisconnect(COMException ex) =>
        (uint)ex.HResult is 0x800706BA or 0x80010108 or 0x800706BE;
}
