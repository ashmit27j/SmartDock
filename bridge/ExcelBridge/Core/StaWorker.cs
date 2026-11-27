using System.Collections.Concurrent;

namespace SmartDock.Bridge.Core;

/// <summary>Single STA thread that owns every Excel COM call (COM objects are apartment-bound).</summary>
public sealed class StaWorker : IDisposable
{
    private readonly BlockingCollection<Action> _queue = new();
    private readonly Thread _thread;

    public StaWorker()
    {
        _thread = new Thread(Run) { IsBackground = true, Name = "excel-sta" };
        _thread.SetApartmentState(ApartmentState.STA);
        _thread.Start();
    }

    private void Run()
    {
        MessageFilter.Register();
        try
        {
            foreach (var work in _queue.GetConsumingEnumerable()) work();
        }
        finally
        {
            MessageFilter.Revoke();
        }
    }

    public Task<T> Invoke<T>(Func<T> func)
    {
        var tcs = new TaskCompletionSource<T>(TaskCreationOptions.RunContinuationsAsynchronously);
        _queue.Add(() =>
        {
            try { tcs.SetResult(func()); }
            catch (Exception ex) { tcs.SetException(ex); }
        });
        return tcs.Task;
    }

    public void Dispose() => _queue.CompleteAdding();
}
