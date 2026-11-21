using System.Runtime.InteropServices;
using System.Text;
using Excel = Microsoft.Office.Interop.Excel;

namespace AutoExcel.Bridge.Core;

/// <summary>
/// Attaches to the user's running Excel. Prefers the most recently active Excel window
/// (top-most XLMAIN in z-order) via AccessibleObjectFromWindow, which works with multiple
/// Excel instances; falls back to the Running Object Table.
/// </summary>
public static class ExcelLocator
{
    private const uint OBJID_NATIVEOM = 0xFFFFFFF0;
    private static readonly Guid IID_IDispatch = new("00020400-0000-0000-C000-000000000046");

    private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr hWnd, StringBuilder sb, int max);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string? cls, string? title);
    [DllImport("oleacc.dll")] private static extern int AccessibleObjectFromWindow(IntPtr hwnd, uint id, ref Guid iid, [MarshalAs(UnmanagedType.IDispatch)] out object? ppv);
    [DllImport("ole32.dll", CharSet = CharSet.Unicode)] private static extern int CLSIDFromProgID(string progId, out Guid clsid);
    [DllImport("oleaut32.dll")] private static extern int GetActiveObject(ref Guid clsid, IntPtr reserved, [MarshalAs(UnmanagedType.IUnknown)] out object? ppunk);

    public static List<IntPtr> ExcelMainWindows()
    {
        var found = new List<IntPtr>();
        var sb = new StringBuilder(64);
        EnumWindows((h, _) =>
        {
            sb.Clear();
            GetClassName(h, sb, sb.Capacity);
            if (sb.ToString() == "XLMAIN") found.Add(h);
            return true;
        }, IntPtr.Zero);
        return found; // z-order: most recently active first
    }

    public static Excel.Application? Find()
    {
        foreach (var main in ExcelMainWindows())
        {
            var desk = FindWindowEx(main, IntPtr.Zero, "XLDESK", null);
            if (desk == IntPtr.Zero) continue;
            var book = FindWindowEx(desk, IntPtr.Zero, "EXCEL7", null);
            if (book == IntPtr.Zero) continue;
            var iid = IID_IDispatch;
            if (AccessibleObjectFromWindow(book, OBJID_NATIVEOM, ref iid, out var obj) == 0 && obj is Excel.Window w)
                return w.Application;
        }

        if (CLSIDFromProgID("Excel.Application", out var clsid) == 0 &&
            GetActiveObject(ref clsid, IntPtr.Zero, out var app) == 0)
            return app as Excel.Application;

        return null;
    }
}
