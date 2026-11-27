using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace SmartDock.Bridge.Core;

/// <summary>
/// JSON-RPC 2.0 over newline-delimited JSON on any stream pair (stdio or a named pipe).
/// Requests may overlap; Excel work is serialised by the STA worker.
/// </summary>
public sealed class RpcServer(Dispatcher dispatcher)
{
    public async Task Serve(Stream input, Stream output, CancellationToken ct = default)
    {
        using var reader = new StreamReader(input, new UTF8Encoding(false));
        await using var writer = new StreamWriter(output, new UTF8Encoding(false)) { AutoFlush = true, NewLine = "\n" };
        var writeLock = new SemaphoreSlim(1, 1);
        var pending = new List<Task>();

        while (!ct.IsCancellationRequested && await reader.ReadLineAsync(ct) is { } line)
        {
            if (string.IsNullOrWhiteSpace(line)) continue;
            pending.RemoveAll(t => t.IsCompleted);
            pending.Add(HandleLine(line, writer, writeLock));
        }
        await Task.WhenAll(pending);
    }

    private async Task HandleLine(string line, StreamWriter writer, SemaphoreSlim writeLock)
    {
        JsonNode? id = null;
        JsonObject response;
        try
        {
            var req = JsonNode.Parse(line) as JsonObject ?? throw new JsonException("Request must be a JSON object");
            id = req["id"]?.DeepClone();
            var method = req["method"]?.GetValue<string>() ?? throw new JsonException("'method' is required");
            var p = req["params"] as JsonObject ?? new JsonObject();
            var result = await dispatcher.Handle(method, p);
            response = new JsonObject { ["jsonrpc"] = "2.0", ["id"] = id, ["result"] = result };
        }
        catch (Exception ex)
        {
            response = new JsonObject { ["jsonrpc"] = "2.0", ["id"] = id, ["error"] = ToError(ex) };
        }

        if (id is null) return; // notification
        await writeLock.WaitAsync();
        try { await writer.WriteLineAsync(response.ToJsonString()); }
        finally { writeLock.Release(); }
    }

    private static JsonObject ToError(Exception ex) => ex switch
    {
        BridgeException b => new JsonObject
        {
            ["code"] = b.Kind == "unknown_method" ? -32601 : b.Kind == "bad_params" ? -32602 : -32000,
            ["message"] = b.Message,
            ["data"] = new JsonObject { ["kind"] = b.Kind, ["detail"] = b.Detail?.DeepClone() },
        },
        JsonException j => new JsonObject { ["code"] = -32700, ["message"] = j.Message, ["data"] = new JsonObject { ["kind"] = "parse_error" } },
        System.Runtime.InteropServices.COMException c => ToError(BridgeException.FromCom(c)),
        InvalidCastException => new JsonObject
        {
            ["code"] = -32000, ["message"] = "Excel returned something unexpected (is the target a chart or a protected object?).",
            ["data"] = new JsonObject { ["kind"] = "excel_error" },
        },
        _ => new JsonObject
        {
            ["code"] = -32603, ["message"] = ex.Message,
            ["data"] = new JsonObject { ["kind"] = "internal", ["type"] = ex.GetType().Name },
        },
    };
}
