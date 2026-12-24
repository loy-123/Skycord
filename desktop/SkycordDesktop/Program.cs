using System;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Linq;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

namespace SkycordDesktop;

internal static class Program
{
    private const string MutexName = "Local\\SkycordDesktopStandaloneMutex_v2";
    private const string PipeName = "SkycordDesktopWakePipe_v2";

    [STAThread]
    private static void Main(string[] args)
    {
        bool startMinimized = args.Any(a =>
            a.Equals("--minimized", StringComparison.OrdinalIgnoreCase) ||
            a.Equals("--tray", StringComparison.OrdinalIgnoreCase));

        Mutex? mutex = new Mutex(true, MutexName, out bool isFirst);
        if (!isFirst)
        {
            // If this exe is a NEWER version than the running Skycord tray instance, cleanly replace it!
            if (!startMinimized && TryReplaceOlderInstance())
            {
                mutex.Dispose();
                mutex = null;
                for (int i = 0; i < 20; i++)
                {
                    mutex = new Mutex(true, MutexName, out isFirst);
                    if (isFirst) break;
                    mutex.Dispose();
                    mutex = null;
                    Thread.Sleep(120);
                }
            }

            if (!isFirst)
            {
                // Same version already running -> sub-millisecond wake-up of pre-warmed window
                if (!startMinimized) SendPipeCommand("SHOW");
                mutex?.Dispose();
                return;
            }
        }

        using (mutex!)
        {
            ApplicationConfiguration.Initialize();

            try
            {
                var ver = CoreWebView2Environment.GetAvailableBrowserVersionString();
                if (string.IsNullOrWhiteSpace(ver)) throw new Exception("WebView2 missing");
            }
            catch
            {
                var res = MessageBox.Show(
                    "Skycord Desktop needs the free Microsoft Edge WebView2 Runtime.\n\nClick OK to open Microsoft's download page, install it, and relaunch Skycord.exe.",
                    "Skycord Desktop — WebView2 Runtime Required",
                    MessageBoxButtons.OKCancel,
                    MessageBoxIcon.Information);
                if (res == DialogResult.OK)
                {
                    try { Process.Start(new ProcessStartInfo("https://go.microsoft.com/fwlink/p/?LinkId=2124703") { UseShellExecute = true }); }
                    catch { }
                }
                return;
            }

            using var cts = new CancellationTokenSource();
            var form = new MainForm(startMinimized);
            StartWakeListener(form, cts.Token);

            try
            {
                Application.Run(form);
            }
            finally
            {
                cts.Cancel();
            }
        }
    }

    private static bool SendPipeCommand(string cmd)
    {
        try
        {
            using var client = new NamedPipeClientStream(".", PipeName, PipeDirection.Out);
            client.Connect(350);
            using var sw = new StreamWriter(client);
            sw.WriteLine(cmd);
            sw.Flush();
            return true;
        }
        catch { return false; }
    }

    private static bool TryReplaceOlderInstance()
    {
        try
        {
            var myVer = Assembly.GetExecutingAssembly().GetName().Version ?? new Version(2, 0, 0, 0);
            int selfPid = Environment.ProcessId;
            bool foundOlder = false;

            foreach (var p in Process.GetProcesses())
            {
                try
                {
                    if (p.Id == selfPid) continue;
                    var name = p.ProcessName;
                    bool isSkycordApp = name.Equals("Skycord", StringComparison.OrdinalIgnoreCase)
                        || name.StartsWith("Skycord (", StringComparison.OrdinalIgnoreCase);
                    if (!isSkycordApp) continue;

                    Version? otherVer = null;
                    try
                    {
                        var fv = p.MainModule?.FileVersionInfo?.FileVersion;
                        if (!string.IsNullOrWhiteSpace(fv)) Version.TryParse(fv.Split('+')[0].Split('-')[0], out otherVer);
                    }
                    catch { }

                    if (otherVer == null || myVer > otherVer)
                    {
                        foundOlder = true;
                        SendPipeCommand("QUIT");
                        if (!p.WaitForExit(600) && !p.HasExited)
                        {
                            try { p.Kill(); p.WaitForExit(1500); } catch { }
                        }
                    }
                }
                catch { }
                finally { try { p.Dispose(); } catch { } }
            }
            return foundOlder;
        }
        catch { return false; }
    }

    private static void StartWakeListener(MainForm form, CancellationToken ct)
    {
        _ = Task.Run(async () =>
        {
            while (!ct.IsCancellationRequested)
            {
                try
                {
                    using var server = new NamedPipeServerStream(PipeName, PipeDirection.In, 1, PipeTransmissionMode.Byte, PipeOptions.Asynchronous);
                    await server.WaitForConnectionAsync(ct);
                    using var sr = new StreamReader(server);
                    var line = await sr.ReadLineAsync(ct);
                    if (form.IsDisposed) break;
                    if (line == "SHOW")
                        form.BeginInvoke(new Action(() => form.BringToFrontFromTray()));
                    else if (line == "QUIT")
                        form.BeginInvoke(new Action(() => form.ExitCompletely()));
                }
                catch (OperationCanceledException) { break; }
                catch { await Task.Delay(200, ct); }
            }
        }, ct);
    }
}
