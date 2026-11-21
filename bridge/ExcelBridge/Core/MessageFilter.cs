using System.Runtime.InteropServices;

namespace AutoExcel.Bridge.Core;

[ComImport]
[Guid("00000016-0000-0000-C000-000000000046")]
[InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
internal interface IOleMessageFilter
{
    [PreserveSig] int HandleInComingCall(int dwCallType, IntPtr hTaskCaller, int dwTickCount, IntPtr lpInterfaceInfo);
    [PreserveSig] int RetryRejectedCall(IntPtr hTaskCallee, int dwTickCount, int dwRejectType);
    [PreserveSig] int MessagePending(IntPtr hTaskCallee, int dwTickCount, int dwPendingType);
}

/// <summary>
/// Retries calls Excel rejects while busy (RPC_E_CALL_REJECTED / SERVERCALL_RETRYLATER),
/// e.g. while recalculating or showing a dialog. After <see cref="TimeoutMs"/> the call fails
/// and surfaces as <c>excel_busy</c>.
/// </summary>
[ComVisible(true)]
internal sealed class MessageFilter : IOleMessageFilter
{
    private const int SERVERCALL_ISHANDLED = 0;
    private const int SERVERCALL_RETRYLATER = 2;
    private const int PENDINGMSG_WAITDEFPROCESS = 2;

    public static int TimeoutMs { get; set; } = 4000;

    [DllImport("ole32.dll")]
    private static extern int CoRegisterMessageFilter(IOleMessageFilter? newFilter, out IOleMessageFilter? oldFilter);

    public static void Register() => CoRegisterMessageFilter(new MessageFilter(), out _);

    /// <summary>Run <paramref name="action"/> with a shorter retry budget (for quick probes).</summary>
    public static T WithTimeout<T>(int ms, Func<T> action)
    {
        var previous = TimeoutMs;
        TimeoutMs = ms;
        try { return action(); }
        finally { TimeoutMs = previous; }
    }
    public static void Revoke() => CoRegisterMessageFilter(null, out _);

    public int HandleInComingCall(int dwCallType, IntPtr hTaskCaller, int dwTickCount, IntPtr lpInterfaceInfo) =>
        SERVERCALL_ISHANDLED;

    public int RetryRejectedCall(IntPtr hTaskCallee, int dwTickCount, int dwRejectType) =>
        dwRejectType == SERVERCALL_RETRYLATER && dwTickCount < TimeoutMs ? 150 : -1;

    public int MessagePending(IntPtr hTaskCallee, int dwTickCount, int dwPendingType) =>
        PENDINGMSG_WAITDEFPROCESS;
}
