using System.Text.Json.Nodes;
using SmartDock.Bridge.Core;

namespace SmartDock.Bridge.Ops;

public delegate JsonNode? OpHandler(OpContext ctx);

/// <param name="Mutating">Mutating ops journal inverses and support <c>dryRun</c> previews.</param>
public sealed record OpDef(string Name, bool Mutating, OpHandler Handler);

public static class Registry
{
    public static readonly Dictionary<string, OpDef> All = new(StringComparer.Ordinal);

    static Registry()
    {
        ReadOps.Register();
        WriteOps.Register();
        FormatOps.Register();
        StructureOps.Register();
        DataOps.Register();
        CleanOps.Register();
        AnalysisOps.Register();
        WorkbookOps.Register();
        VbaOps.Register();
        FinanceOps.Register();
    }

    internal static void Add(string name, bool mutating, OpHandler handler) =>
        All[name] = new OpDef(name, mutating, handler);
}
