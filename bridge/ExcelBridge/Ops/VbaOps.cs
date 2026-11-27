using System.Collections.Concurrent;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using AutoExcel.Bridge.Core;
using Excel = Microsoft.Office.Interop.Excel;

namespace AutoExcel.Bridge.Ops;

/// <summary>
/// Macros (§5 security, §7.2 button type 3). Running VBA always needs a one-time
/// <c>confirmToken</c> from <c>vba.prepare</c>, which the desktop UI requests only after the user
/// has seen the code and clicked Run. Tokens are bound to the exact macro/code, expire after two
/// minutes and are single-use. The planner's op catalogue never contains vba.* methods.
/// </summary>
public static partial class VbaOps
{
    private static readonly ConcurrentDictionary<string, (string digest, DateTime expires)> Tokens = new();
    private static readonly TimeSpan TokenLife = TimeSpan.FromMinutes(2);
    public const string TempModule = "AutoExcelTemp";

    public static void Register()
    {
        Registry.Add("vba.list", false, List);
        Registry.Add("vba.prepare", false, Prepare);
        Registry.Add("vba.run", true, Run);
        Registry.Add("vba.runCode", true, RunCode);
    }

    private static string Digest(string kind, string body) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(kind + "\n" + body)));

    private static void Spend(OpContext c, string kind, string body)
    {
        var token = c.P.Str("confirmToken") ?? throw new BridgeException("needs_confirm", "Running a macro needs the user's confirmation first.");
        if (!Tokens.TryRemove(token, out var t) || t.expires < DateTime.UtcNow || t.digest != Digest(kind, body))
            throw new BridgeException("needs_confirm", "The confirmation for this macro expired or doesn't match the code. Review it and confirm again.");
    }

    /// <summary>Issue a single-use token for exactly this macro name or this code.</summary>
    private static JsonNode Prepare(OpContext c)
    {
        string kind, body;
        if (c.P.Str("code") is { Length: > 0 } code) { kind = "code"; body = code; }
        else { kind = "macro"; body = c.P.ReqStr("macro"); }
        foreach (var (k, v) in Tokens) if (v.expires < DateTime.UtcNow) Tokens.TryRemove(k, out _);
        var token = Convert.ToHexString(RandomNumberGenerator.GetBytes(16));
        Tokens[token] = (Digest(kind, body), DateTime.UtcNow + TokenLife);
        return new JsonObject { ["confirmToken"] = token, ["expiresInSeconds"] = (int)TokenLife.TotalSeconds };
    }

    private static BridgeException TrustError() => new("vba_trust",
        "Excel blocks access to macros from other programs. In Excel: File → Options → Trust Center → Trust Center Settings → " +
        "Macro Settings → tick \"Trust access to the VBA project object model\", then try again.");

    private static dynamic VbProject(Excel.Workbook wb)
    {
        try { return ((dynamic)wb).VBProject; }
        catch (COMException) { throw TrustError(); }
        catch (Microsoft.CSharp.RuntimeBinder.RuntimeBinderException) { throw TrustError(); }
    }

    [GeneratedRegex(@"^\s*(?:Public\s+|Private\s+)?(Sub|Function)\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)", RegexOptions.IgnoreCase | RegexOptions.Multiline)]
    private static partial Regex ProcDecl();

    /// <summary>Macros in every open workbook (incl. PERSONAL.XLSB) with their code, for the picker and confirm dialog.</summary>
    private static JsonNode List(OpContext c)
    {
        var macros = new JsonArray();
        var blocked = new JsonArray();
        foreach (Excel.Workbook wb in c.App.Workbooks)
        {
            dynamic project;
            try { project = VbProject(wb); }
            catch (BridgeException) { blocked.Add(wb.Name); continue; }
            try
            {
                foreach (dynamic comp in project.VBComponents)
                {
                    dynamic module = comp.CodeModule;
                    int lines = module.CountOfLines;
                    if (lines == 0) continue;
                    string code = module.Lines(1, lines);
                    foreach (Match m in ProcDecl().Matches(code))
                    {
                        // Only argument-less Subs can run from a button.
                        if (!m.Groups[1].Value.Equals("Sub", StringComparison.OrdinalIgnoreCase) || m.Groups[3].Value.Trim().Length > 0) continue;
                        if (m.Value.TrimStart().StartsWith("Private", StringComparison.OrdinalIgnoreCase)) continue;
                        var name = m.Groups[2].Value;
                        var start = m.Index;
                        var end = code.IndexOf("End Sub", start, StringComparison.OrdinalIgnoreCase);
                        macros.Add(new JsonObject
                        {
                            ["workbook"] = wb.Name,
                            ["module"] = (string)comp.Name,
                            ["name"] = name,
                            ["macro"] = $"'{wb.Name.Replace("'", "''")}'!{(string)comp.Name}.{name}",
                            ["code"] = end > start ? code[start..(end + 7)] : code[start..Math.Min(code.Length, start + 4000)],
                        });
                    }
                }
            }
            catch (COMException) { blocked.Add(wb.Name); }
        }
        if (macros.Count == 0 && blocked.Count > 0 && blocked.Count == c.App.Workbooks.Count) throw TrustError();
        return new JsonObject { ["macros"] = macros, ["blocked"] = blocked };
    }

    private static JsonNode Run(OpContext c)
    {
        var macro = c.P.ReqStr("macro");
        if (c.DryRun) return new JsonObject { ["note"] = $"Run macro {macro} (Excel can't undo macros; a safety copy is saved first)" };
        Spend(c, "macro", macro);
        try { c.App.Run(macro); }
        catch (COMException ex) { throw new BridgeException("macro_failed", $"The macro stopped with an error: {ex.Message.Trim()}"); }
        return new JsonObject { ["ran"] = macro };
    }

    /// <summary>Insert the code into a temporary module of the target workbook, run its first Sub, remove the module.</summary>
    private static JsonNode RunCode(OpContext c)
    {
        var code = c.P.ReqStr("code");
        var decl = ProcDecl().Matches(code).FirstOrDefault(m => m.Groups[1].Value.Equals("Sub", StringComparison.OrdinalIgnoreCase)
            && m.Groups[3].Value.Trim().Length == 0)
            ?? throw BridgeException.BadParams("The code needs a Sub with no arguments to run.");
        var sub = c.P.Str("entry") ?? decl.Groups[2].Value;
        if (c.DryRun) return new JsonObject { ["note"] = $"Run {sub} (Excel can't undo macros; a safety copy is saved first)" };
        Spend(c, "code", code);

        var wb = c.Workbook;
        dynamic project = VbProject(wb);
        dynamic comp;
        try { comp = project.VBComponents.Add(1); } // vbext_ct_StdModule
        catch (COMException) { throw TrustError(); }
        var keep = c.P.Bool("keep") ?? false;
        try
        {
            try { comp.Name = keep ? (c.P.Str("module") ?? "AutoExcelMacros") : TempModule; } catch (COMException) { }
            comp.CodeModule.AddFromString(code);
            try { c.App.Run($"'{wb.Name.Replace("'", "''")}'!{(string)comp.Name}.{sub}"); }
            catch (COMException ex) { throw new BridgeException("macro_failed", $"The macro stopped with an error: {ex.Message.Trim()}"); }
        }
        finally
        {
            if (!keep)
                try { project.VBComponents.Remove(comp); } catch (COMException) { }
        }
        return new JsonObject { ["ran"] = sub, ["kept"] = keep };
    }
}
