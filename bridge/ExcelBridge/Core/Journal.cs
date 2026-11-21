using System.Text.Json;
using System.Text.Json.Nodes;

namespace AutoExcel.Bridge.Core;

/// <summary>
/// AI Undo journal. A run groups the ops of one agent action; each op records inverse
/// entries (plain JSON data) captured *before* it mutates the workbook. Undo replays a run's
/// inverses in reverse order. Runs persist to %LOCALAPPDATA%\AutoExcel\journal so undo
/// survives a bridge restart (Excel's own undo stack is wiped by automation).
/// </summary>
public sealed class Journal
{
    public sealed class Run
    {
        public required string Id { get; init; }
        public required string Workbook { get; init; }
        public string? Label { get; set; }
        public DateTime Created { get; init; } = DateTime.UtcNow;
        public bool Undone { get; set; }
        public List<JsonObject> Inverses { get; init; } = [];
        public List<string> Ops { get; init; } = [];
    }

    private static readonly JsonSerializerOptions Json = new() { WriteIndented = false };
    private readonly Dictionary<string, Run> _runs = new();
    private readonly string _dir;
    private const int Retain = 50;

    public Journal(string? dir = null)
    {
        _dir = dir ?? Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "AutoExcel", "journal");
        Directory.CreateDirectory(_dir);
        foreach (var file in Directory.EnumerateFiles(_dir, "*.json"))
        {
            try
            {
                var run = JsonSerializer.Deserialize<Run>(File.ReadAllText(file), Json);
                if (run is not null) _runs[run.Id] = run;
            }
            catch { /* corrupt entry: ignore */ }
        }
    }

    public string Dir => _dir;

    public Run Begin(string workbook, string? label)
    {
        var id = $"{DateTime.UtcNow:yyyyMMddHHmmssfff}-{Guid.NewGuid().ToString("N")[..6]}";
        var run = new Run { Id = id, Workbook = workbook, Label = label };
        _runs[id] = run;
        Save(run);
        Prune();
        return run;
    }

    public Run Get(string id) =>
        _runs.TryGetValue(id, out var r) ? r : throw new BridgeException("not_found", $"No journal run '{id}'.");

    public Run? Latest(string? workbook = null) => _runs.Values
        .Where(r => !r.Undone && r.Inverses.Count > 0 && (workbook is null || r.Workbook == workbook))
        .OrderByDescending(r => r.Created)
        .FirstOrDefault();

    public void Record(Run run, string op, IEnumerable<JsonObject> inverses)
    {
        run.Ops.Add(op);
        run.Inverses.AddRange(inverses);
        Save(run);
    }

    public void MarkUndone(Run run)
    {
        run.Undone = true;
        Save(run);
    }

    public IEnumerable<Run> List() => _runs.Values.OrderByDescending(r => r.Created);

    private void Save(Run run) =>
        File.WriteAllText(Path.Combine(_dir, run.Id + ".json"), JsonSerializer.Serialize(run, Json));

    private void Prune()
    {
        foreach (var old in _runs.Values.OrderByDescending(r => r.Created).Skip(Retain).ToList())
        {
            _runs.Remove(old.Id);
            try { File.Delete(Path.Combine(_dir, old.Id + ".json")); } catch { }
        }
    }
}
