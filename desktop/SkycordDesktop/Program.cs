using System;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Linq;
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

        using var mutex = new Mutex(true, MutexName, out bool isFirst);
        if (!isFirst)
        {
            // Sub-millisecond wake-up of already pre-warmed Skycord window
            if (!startMinimized)
            {
                try
                {
                    using var client = new NamedPipeClientStream(".", PipeName, PipeDirection.Out);
                    client.Connect(400);
                    using var sw = new StreamWriter(client);
                    sw.WriteLine("SHOW");
                    sw.Flush();
                }
                catch { }
            }
            return;
        }

        ApplicationConfiguration.Initialize();

        // Verify Microsoft Edge WebView2 Runtime is installed (built into Windows 10/11)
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
                try
                {
                    Process.Start(new ProcessStartInfo("https://go.microsoft.com/fwlink/p/?LinkId=2124703") { UseShellExecute = true });
                }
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
                    if (line == "SHOW" && !form.IsDisposed)
                    {
                        form.BeginInvoke(new Action(() => form.BringToFrontFromTray()));
                    }
                }
                catch (OperationCanceledException) { break; }
                catch { await Task.Delay(200, ct); }
            }
        }, ct);
    }
}
