using System.Diagnostics;
using System.IO.Pipes;
using SmartDock.Bridge.Core;

namespace SmartDock.Bridge;

/// <summary>
/// ExcelBridge — drives the user's live Excel over COM for Smart Dock.
///   ExcelBridge.exe                         JSON-RPC over stdin/stdout (used by the desktop app)
///   ExcelBridge.exe --pipe smartdock-bridge JSON-RPC over \\.\pipe\NAME (tools, tests)
///   --parent-pid N                          exit when process N exits (no orphan bridges)
/// Logs go to stderr; stdout carries protocol only.
/// </summary>
public static class Program
{
    public const string Version = "0.1.0";

    public static async Task<int> Main(string[] args)
    {
        string? pipe = null;
        int? parentPid = null;
        for (var i = 0; i < args.Length; i++)
        {
            switch (args[i])
            {
                case "--pipe" when i + 1 < args.Length: pipe = args[++i]; break;
                case "--parent-pid" when i + 1 < args.Length && int.TryParse(args[i + 1], out var pid): parentPid = pid; i++; break;
                case "--version": Console.WriteLine(Version); return 0;
            }
        }

        if (parentPid is { } ppid)
            _ = Task.Run(async () =>
            {
                try { await Process.GetProcessById(ppid).WaitForExitAsync(); }
                catch (ArgumentException) { /* already gone */ }
                Environment.Exit(0);
            });

        var server = new RpcServer(new Dispatcher(new Journal()));
        Console.Error.WriteLine($"ExcelBridge {Version} ready ({(pipe is null ? "stdio" : @"\\.\pipe\" + pipe)})");

        if (pipe is null)
        {
            await server.Serve(Console.OpenStandardInput(), Console.OpenStandardOutput());
            return 0;
        }

        while (true)
        {
            var stream = new NamedPipeServerStream(pipe, PipeDirection.InOut, NamedPipeServerStream.MaxAllowedServerInstances,
                PipeTransmissionMode.Byte, PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly);
            await stream.WaitForConnectionAsync();
            _ = Task.Run(async () =>
            {
                await using (stream)
                {
                    try { await server.Serve(stream, stream); }
                    catch (IOException) { /* client went away */ }
                }
            });
        }
    }
}
