using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using Excel = Microsoft.Office.Interop.Excel;

namespace SmartDock.Bridge.Core;

/// <summary>
/// Which worksheet functions this Excel has. 2016, 2019, 2021 and 365 all report version
/// "16.0", so we ask Excel to evaluate one probe formula per feature instead. An unknown
/// function evaluates to #NAME? (a COM error int). Cached per Excel window.
/// </summary>
public static class ExcelFeatures
{
    private static readonly (string Key, string Probe, object Expect)[] Probes =
    [
        ("textjoin", "TEXTJOIN(\",\",TRUE,\"a\",\"b\")", "a,b"),        // 2019: TEXTJOIN, CONCAT, IFS, SWITCH, MAXIFS, MINIFS
        ("ifs", "IFS(TRUE,1)", 1.0),
        ("dynamicArrays", "ROWS(SEQUENCE(3))", 3.0),                   // 2021/365: FILTER, SORT, UNIQUE, SEQUENCE, RANDARRAY
        ("xlookup", "XLOOKUP(2,{1,2},{5,6})", 6.0),                   // 2021/365: XLOOKUP, XMATCH
        ("let", "LET(x,2,x*3)", 6.0),                                 // 2021/365
        ("lambda", "LAMBDA(x,x*2)(3)", 6.0),                          // 365: LAMBDA, MAP, REDUCE, BYROW
        ("textsplit", "COLUMNS(TEXTSPLIT(\"a,b\",\",\"))", 2.0),      // 365: TEXTSPLIT, VSTACK, HSTACK, TAKE, DROP
    ];

    private static int _hwnd;
    private static JsonObject? _cached;

    public static JsonObject For(Excel.Application app)
    {
        int hwnd;
        try { hwnd = app.Hwnd; } catch (COMException) { hwnd = 0; }
        if (_cached is not null && hwnd == _hwnd) return (JsonObject)_cached.DeepClone();
        var f = new JsonObject();
        foreach (var (key, probe, expect) in Probes)
        {
            bool ok;
            try
            {
                var v = app.Evaluate(probe);
                ok = v switch
                {
                    string s => expect is string e && s == e,
                    double d => expect is double e2 && Math.Abs(d - e2) < 1e-9,
                    _ => false,
                };
            }
            catch (COMException) { ok = false; }
            f[key] = ok;
        }
        var tier = f["lambda"]!.GetValue<bool>() || f["textsplit"]!.GetValue<bool>() ? "365"
            : f["dynamicArrays"]!.GetValue<bool>() || f["xlookup"]!.GetValue<bool>() ? "2021"
            : f["textjoin"]!.GetValue<bool>() ? "2019"
            : "2016";
        var result = new JsonObject { ["tier"] = tier, ["functions"] = f };
        try { result["build"] = app.Build; } catch (COMException) { }
        _hwnd = hwnd;
        _cached = result;
        return (JsonObject)result.DeepClone();
    }
}
