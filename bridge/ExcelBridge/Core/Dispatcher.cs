using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using SmartDock.Bridge.Ops;
using Excel = Microsoft.Office.Interop.Excel;

namespace SmartDock.Bridge.Core;

/// <summary>
/// Routes JSON-RPC methods. Every Excel call runs on the STA worker. Mutating ops journal
/// inverses into a run (<c>runId</c> param, or a fresh single-op run) and return
/// <c>{ok, result, journalId}</c>.
/// </summary>
public sealed class Dispatcher(Journal journal)
{
    private StaWorker _sta = new();
    private Excel.Application? _app;

    /// <summary>Per-call ceiling. Excel can block a COM call indefinitely (e.g. a modal dialog).</summary>
    public static TimeSpan CallTimeout { get; set; } = TimeSpan.FromSeconds(30);

    private Excel.Application App()
    {
        if (_app is not null)
        {
            try { _ = _app.Ready; return _app; }
            catch (COMException) { _app = null; }
            catch (InvalidComObjectException) { _app = null; }
        }
        return _app = ExcelLocator.Find()
            ?? throw new BridgeException("excel_not_running", "Excel isn't running. Open a workbook in Excel and try again.");
    }

    public static readonly string[] BridgeMethods =
        ["bridge.ping", "bridge.methods", "bridge.status", "journal.beginRun", "journal.undo", "journal.list", "journal.checkpoint"];

    public async Task<JsonNode?> Handle(string method, JsonObject p)
    {
        switch (method)
        {
            case "bridge.ping":
                return new JsonObject { ["pong"] = true, ["version"] = Program.Version };
            case "bridge.methods":
                return new JsonArray(BridgeMethods.Concat(Registry.All.Keys).Select(m => (JsonNode)JsonValue.Create(m)).ToArray());
        }
        var sta = _sta;
        var work = sta.Invoke(() => Run(method, p));
        var timeout = p.Num("timeoutMs") is { } ms ? TimeSpan.FromMilliseconds(ms) : CallTimeout;
        if (await Task.WhenAny(work, Task.Delay(timeout)) == work) return await work;

        // The STA thread is stuck inside Excel. Abandon it (it finishes or dies with Excel) and
        // serve later calls from a fresh thread so the bridge stays responsive.
        if (ReferenceEquals(_sta, sta))
        {
            _sta = new StaWorker();
            _app = null;
            sta.Dispose();
        }
        throw new BridgeException("excel_unresponsive",
            "Excel isn't responding. Close any open dialog in Excel (or press Esc), then try again. " +
            "If it was making a change, check the sheet before retrying.");
    }

    private JsonNode? Run(string method, JsonObject p)
    {
        try
        {
            return RunOnce(method, p);
        }
        catch (COMException ex) when (BridgeException.IsDisconnect(ex))
        {
            _app = null; // Excel restarted: reattach once.
            return RunOnce(method, p);
        }
        finally
        {
            // Release RCWs promptly so Excel can close normally when the user quits it.
            GC.Collect();
            GC.WaitForPendingFinalizers();
        }
    }

    private JsonNode? RunOnce(string method, JsonObject p)
    {
        try
        {
            return method switch
            {
                "bridge.status" => Status(),
                "journal.beginRun" => BeginRun(p),
                "journal.undo" => UndoRun(p),
                "journal.list" => ListRuns(p),
                "journal.checkpoint" => Checkpoint(p),
                _ => RunOp(method, p),
            };
        }
        catch (COMException ex) when (!BridgeException.IsDisconnect(ex))
        {
            throw BridgeException.FromCom(ex);
        }
    }

    private JsonNode Status()
    {
        var app = ExcelLocator.Find();
        if (app is null)
        {
            journal.ForgetClosed([]);
            return new JsonObject { ["excel"] = "not_running" };
        }
        _app = app;
        var open = new List<string>();
        foreach (Excel.Workbook w in app.Workbooks) open.Add(w.Name);
        journal.ForgetClosed(open);
        return new JsonObject
        {
            ["excel"] = "running",
            ["version"] = app.Version,
            ["features"] = ExcelFeatures.For(app),
            ["workbook"] = app.ActiveWorkbook?.Name,
            ["hwnd"] = app.Hwnd,
        };
    }

    private JsonNode? RunOp(string method, JsonObject p)
    {
        if (!Registry.All.TryGetValue(method, out var op))
            throw new BridgeException("unknown_method", $"Unknown method '{method}'.");

        var dryRun = p.Bool("dryRun") ?? false;
        var ctx = new OpContext(App(), p, dryRun);
        if (!op.Mutating || dryRun) return Wrap(op.Handler(ctx), null);
        EnsureNotEditing(ctx.App);

        var runId = p.Str("runId");
        var run = runId is null ? journal.Begin(ctx.Workbook.Name, method) : journal.Get(runId);
        if (run.Undone) throw new BridgeException("conflict", "That run was already undone.");
        if (run.Workbook != ctx.Workbook.Name)
            throw new BridgeException("conflict", $"Run belongs to workbook '{run.Workbook}' but '{ctx.Workbook.Name}' is active.");

        try
        {
            var result = op.Handler(ctx);
            return Wrap(result, run.Id);
        }
        finally
        {
            // Journal whatever was captured, even if the op failed half-way, so undo can repair it.
            if (ctx.Inverses.Count > 0) journal.Record(run, method, ctx.Inverses);
        }
    }

    /// <summary>
    /// Refuse to change the workbook while the user is typing in a cell. Excel disables
    /// "New workbook" during cell edit; if it rejects the probe outright it is busy too.
    /// </summary>
    private static void EnsureNotEditing(Excel.Application app)
    {
        bool enabled;
        try
        {
            enabled = MessageFilter.WithTimeout(600, () => (bool)((dynamic)app).CommandBars.GetEnabledMso("FileNewDefault"));
        }
        catch (COMException ex) when ((uint)ex.HResult is 0x80010001 or 0x8001010A or 0x800AC472)
        {
            enabled = false;
        }
        catch (Microsoft.CSharp.RuntimeBinder.RuntimeBinderException)
        {
            return; // CommandBars unavailable (unusual host): skip the probe.
        }
        if (!enabled)
            throw new BridgeException("excel_busy",
                "Excel is in cell-edit mode or showing a dialog. Press Esc (or Enter) in Excel, then try again.");
    }

    private static JsonObject Wrap(JsonNode? result, string? journalId) =>
        new() { ["ok"] = true, ["result"] = result, ["journalId"] = journalId };

    private JsonNode BeginRun(JsonObject p)
    {
        var app = App();
        var wb = app.ActiveWorkbook ?? throw new BridgeException("no_workbook", "No workbook is open in Excel.");
        var run = journal.Begin(p.Str("workbook") ?? wb.Name, p.Str("label"));
        return new JsonObject { ["runId"] = run.Id, ["workbook"] = run.Workbook };
    }

    private JsonNode UndoRun(JsonObject p)
    {
        var app = App();
        var run = p.Str("runId") is { } id ? journal.Get(id)
            : journal.Latest(app.ActiveWorkbook?.Name) ?? throw new BridgeException("not_found", "Nothing to undo.");
        if (run.Undone) throw new BridgeException("conflict", "That run was already undone.");

        Excel.Workbook? wb = null;
        foreach (Excel.Workbook w in app.Workbooks)
            if (w.Name == run.Workbook) wb = w;
        if (wb is null) throw new BridgeException("not_found", $"Open '{run.Workbook}' in Excel to undo this run.");

        var failures = new JsonArray();
        var screen = app.ScreenUpdating;
        app.ScreenUpdating = false;
        try
        {
            for (var i = run.Inverses.Count - 1; i >= 0; i--)
            {
                try { Undo.Apply(app, wb, run.Inverses[i]); }
                catch (Exception ex) when (ex is COMException or BridgeException)
                {
                    failures.Add(new JsonObject { ["step"] = run.Inverses[i]["kind"]?.ToString(), ["error"] = ex.Message });
                }
            }
        }
        finally
        {
            app.ScreenUpdating = screen;
        }
        journal.MarkUndone(run);
        return new JsonObject
        {
            ["runId"] = run.Id, ["undoneSteps"] = run.Inverses.Count - failures.Count, ["failures"] = failures,
        };
    }

    private JsonNode ListRuns(JsonObject p)
    {
        var limit = p.Int("limit") ?? 20;
        return new JsonArray(journal.List().Take(limit).Select(r => (JsonNode)new JsonObject
        {
            ["runId"] = r.Id,
            ["workbook"] = r.Workbook,
            ["label"] = r.Label,
            ["created"] = r.Created.ToString("O"),
            ["ops"] = new JsonArray(r.Ops.Select(o => (JsonNode)JsonValue.Create(o)).ToArray()),
            ["undone"] = r.Undone,
            ["steps"] = r.Inverses.Count,
        }).ToArray());
    }

    /// <summary>Full-file safety copy (SaveCopyAs never changes the open workbook's path or dirty state).</summary>
    private JsonNode Checkpoint(JsonObject p)
    {
        var app = App();
        var wb = app.ActiveWorkbook ?? throw new BridgeException("no_workbook", "No workbook is open in Excel.");
        var hash = Convert.ToHexString(System.Security.Cryptography.SHA1.HashData(
            System.Text.Encoding.UTF8.GetBytes(wb.FullName.ToLowerInvariant())))[..12];
        var dir = Path.Combine(Path.GetDirectoryName(journal.Dir)!, "checkpoints", hash);
        Directory.CreateDirectory(dir);
        var ext = Path.GetExtension(wb.Name) is { Length: > 0 } e ? e : ".xlsx";
        var file = Path.Combine(dir, $"{DateTime.Now:yyyyMMdd-HHmmss}_{Path.GetFileNameWithoutExtension(wb.Name)}{ext}");
        wb.SaveCopyAs(file);
        return new JsonObject { ["path"] = file };
    }
}
