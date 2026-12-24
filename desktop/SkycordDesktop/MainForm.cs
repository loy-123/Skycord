using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace SkycordDesktop;

internal sealed class MainForm : Form
{
    private const string DiscordUrl = "https://discord.com/app";

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    private readonly WebView2 _webView;
    private readonly Panel _splash;
    private readonly Label _splashStatus;
    private readonly NotifyIcon _tray;
    private readonly SkycordHost _host;

    private bool _reallyExit;
    private bool _initialized;
    private volatile bool _webViewReady;
    private bool _devToolsAllowed = true;
    private readonly string _winStateFile;

    public MainForm()
    {
        Text = "Skycord";
        BackColor = Color.FromArgb(8, 10, 15);
        MinimumSize = new Size(760, 520);
        Size = new Size(1280, 820);
        StartPosition = FormStartPosition.CenterScreen;

        var appIcon = LoadEmbeddedIcon();
        if (appIcon != null) Icon = appIcon;

        _host = new SkycordHost(this);
        _winStateFile = Path.Combine(_host.DataDir, "desktop-window.json");
        RestoreWindowBounds();

        _webView = new WebView2
        {
            Dock = DockStyle.Fill,
            DefaultBackgroundColor = Color.FromArgb(8, 10, 15)
        };

        _splashStatus = new Label
        {
            Text = "Starting Skycord Desktop (WebView2)...",
            ForeColor = Color.FromArgb(148, 163, 184),
            Font = new Font("Segoe UI", 10f, FontStyle.Regular),
            AutoSize = true,
            TextAlign = ContentAlignment.MiddleCenter
        };

        _splash = BuildSplashOverlay(_splashStatus);

        Controls.Add(_webView);
        Controls.Add(_splash);
        _splash.BringToFront();

        // System tray icon + native menu
        var trayMenu = new ContextMenuStrip();
        trayMenu.Items.Add("Open Skycord", null, (_, _) => BringToFrontFromTray());
        trayMenu.Items.Add("Reload (Ctrl+R)", null, (_, _) => ReloadWebView());
        trayMenu.Items.Add("Open Skycord Folder", null, (_, _) => _host.OpenFolder(_host.SkycordDir));
        trayMenu.Items.Add(new ToolStripSeparator());
        trayMenu.Items.Add("Quit Skycord", null, (_, _) => ExitCompletely());

        _tray = new NotifyIcon
        {
            Icon = appIcon ?? SystemIcons.Application,
            Text = "Skycord Desktop",
            Visible = true,
            ContextMenuStrip = trayMenu
        };
        _tray.DoubleClick += (_, _) => BringToFrontFromTray();

        HandleCreated += (_, _) => ApplyDarkTitleBar();
        Shown += async (_, _) => await InitAsync();
        FormClosing += OnMainFormClosing;
        ResizeEnd += (_, _) => SaveWindowBounds();
    }

    private static Panel BuildSplashOverlay(Label statusLabel)
    {
        var p = new Panel
        {
            Dock = DockStyle.Fill,
            BackColor = Color.FromArgb(8, 10, 15)
        };

        var box = new TableLayoutPanel
        {
            AutoSize = true,
            ColumnCount = 1,
            RowCount = 3,
            BackColor = Color.Transparent
        };
        var title = new Label
        {
            Text = "SKYCORD",
            ForeColor = Color.FromArgb(157, 191, 234),
            Font = new Font("Segoe UI", 24f, FontStyle.Bold),
            AutoSize = true,
            Anchor = AnchorStyles.None,
            Margin = new Padding(0, 0, 0, 8)
        };
        var sub = new Label
        {
            Text = "Standalone Desktop · Phoenix-Proof",
            ForeColor = Color.FromArgb(100, 116, 139),
            Font = new Font("Segoe UI", 9.5f, FontStyle.Bold),
            AutoSize = true,
            Anchor = AnchorStyles.None,
            Margin = new Padding(0, 0, 0, 18)
        };
        statusLabel.Anchor = AnchorStyles.None;

        box.Controls.Add(title, 0, 0);
        box.Controls.Add(sub, 0, 1);
        box.Controls.Add(statusLabel, 0, 2);

        p.Controls.Add(box);
        p.Resize += (_, _) =>
        {
            box.Left = Math.Max(0, (p.ClientSize.Width - box.Width) / 2);
            box.Top = Math.Max(0, (p.ClientSize.Height - box.Height) / 2);
        };
        return p;
    }

    private static Icon? LoadEmbeddedIcon()
    {
        try
        {
            var asm = Assembly.GetExecutingAssembly();
            using var s = asm.GetManifestResourceStream("SkycordDesktop.skycord.ico");
            if (s != null) return new Icon(s);
        }
        catch { }
        try
        {
            var local = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "skycord", "assets", "skycord.ico");
            if (File.Exists(local)) return new Icon(local);
        }
        catch { }
        return null;
    }

    private void ApplyDarkTitleBar()
    {
        try
        {
            int dark = 1;
            DwmSetWindowAttribute(Handle, 20, ref dark, sizeof(int));
            DwmSetWindowAttribute(Handle, 19, ref dark, sizeof(int));
        }
        catch { }
    }

    private void SetSplashText(string text)
    {
        if (IsDisposed) return;
        if (InvokeRequired) { BeginInvoke(new Action(() => SetSplashText(text))); return; }
        _splashStatus.Text = text;
    }

    private async Task InitAsync()
    {
        if (_initialized) return;
        _initialized = true;

        try
        {
            await _host.InitializeAsync(SetSplashText);

            var profileDir = Path.Combine(_host.SkycordDir, "webview2-profile");
            Directory.CreateDirectory(profileDir);

            var browserArgs = _host.BuildBrowserArgs();
            var envOpts = new CoreWebView2EnvironmentOptions(browserArgs);
            var env = await CoreWebView2Environment.CreateAsync(null, profileDir, envOpts);
            await _webView.EnsureCoreWebView2Async(env);
            _webViewReady = true;

            var core = _webView.CoreWebView2;
            core.Settings.IsWebMessageEnabled = true;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.AreDefaultContextMenusEnabled = true;
            core.Settings.AreDevToolsEnabled = _devToolsAllowed;
            core.Settings.IsZoomControlEnabled = true;
            core.Settings.AreBrowserAcceleratorKeysEnabled = true;

            core.WebMessageReceived += (_, e) =>
            {
                try { _host.HandleWebMessage(e.WebMessageAsJson); }
                catch { }
            };

            core.PermissionRequested += (_, e) =>
            {
                try
                {
                    var uri = new Uri(e.Uri);
                    var host = uri.Host.ToLowerInvariant();
                    var isDiscord = host.EndsWith("discord.com") || host.EndsWith("discordapp.com");
                    if (!isDiscord) return;
                    if (e.PermissionKind is CoreWebView2PermissionKind.Microphone
                        or CoreWebView2PermissionKind.Camera
                        or CoreWebView2PermissionKind.Notifications
                        or CoreWebView2PermissionKind.ClipboardRead)
                    {
                        e.State = CoreWebView2PermissionState.Allow;
                        e.SavesInProfile = true;
                    }
                }
                catch { }
            };

            core.NewWindowRequested += (_, e) =>
            {
                try
                {
                    var url = e.Uri ?? "";
                    if (Uri.TryCreate(url, UriKind.Absolute, out var u))
                    {
                        var h = u.Host.ToLowerInvariant();
                        bool keepPopup = h.EndsWith("discord.com") || h.EndsWith("discordapp.com") || h.EndsWith("hcaptcha.com") || h.EndsWith("cloudflare.com");
                        if (!keepPopup && (u.Scheme == "https" || u.Scheme == "http"))
                        {
                            e.Handled = true;
                            Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
                        }
                    }
                }
                catch { }
            };

            core.NavigationStarting += (_, e) =>
            {
                try
                {
                    var url = e.Uri ?? "";
                    if (Uri.TryCreate(url, UriKind.Absolute, out var u))
                    {
                        var h = u.Host.ToLowerInvariant();
                        bool allowed = h.EndsWith("discord.com") || h.EndsWith("discordapp.com")
                            || h.EndsWith("discord.gg") || h.EndsWith("hcaptcha.com")
                            || h.EndsWith("cloudflare.com") || h.EndsWith("accounts.google.com")
                            || u.Scheme == "about" || u.Scheme == "data" || u.Scheme == "blob";
                        if (!allowed && (u.Scheme == "https" || u.Scheme == "http"))
                        {
                            e.Cancel = true;
                            Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
                        }
                    }
                }
                catch { }
            };

            core.NavigationCompleted += async (_, e) =>
            {
                if (!e.IsSuccess) return;
                var url = core.Source ?? "";
                if (url.Contains("discord.com", StringComparison.OrdinalIgnoreCase))
                {
                    _splash.Visible = false;
                    await _host.OnDiscordPageReadyAsync();
                }
            };

            core.DocumentTitleChanged += (_, _) =>
            {
                try
                {
                    var t = core.DocumentTitle ?? "";
                    Text = string.IsNullOrWhiteSpace(t) ? "Skycord" : t.Replace("Discord", "Skycord");
                }
                catch { }
            };

            // Inject preload bridge BEFORE Discord's first script executes
            var preloadJs = _host.BuildPreloadScript();
            await core.AddScriptToExecuteOnDocumentCreatedAsync(preloadJs);

            SetSplashText("Loading Discord + Skycord plugins...");
            core.Navigate(DiscordUrl);
        }
        catch (Exception ex)
        {
            MessageBox.Show(
                "Skycord Desktop failed to initialize WebView2:\n\n" + ex.Message,
                "Skycord Desktop Error",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error);
            ExitCompletely();
        }
    }

    public Task<string?> EvalJsAsync(string js)
    {
        if (IsDisposed || !_webViewReady) return Task.FromResult<string?>(null);
        var tcs = new TaskCompletionSource<string?>(TaskCreationOptions.RunContinuationsAsynchronously);
        try
        {
            BeginInvoke(new Action(async () =>
            {
                try
                {
                    if (IsDisposed || !_webViewReady || _webView.CoreWebView2 == null) { tcs.TrySetResult(null); return; }
                    var res = await _webView.CoreWebView2.ExecuteScriptAsync(js);
                    tcs.TrySetResult(res);
                }
                catch { tcs.TrySetResult(null); }
            }));
        }
        catch { tcs.TrySetResult(null); }
        return tcs.Task;
    }

    public void ReloadWebView()
    {
        if (IsDisposed || !_webViewReady) return;
        if (InvokeRequired) { BeginInvoke(new Action(ReloadWebView)); return; }
        _webView.CoreWebView2?.Reload();
    }

    public void SetAlwaysOnTop(bool on)
    {
        if (IsDisposed) return;
        if (InvokeRequired) { BeginInvoke(new Action(() => SetAlwaysOnTop(on))); return; }
        TopMost = on;
    }

    public void SetWindowOpacity(double opacity)
    {
        if (IsDisposed) return;
        if (InvokeRequired) { BeginInvoke(new Action(() => SetWindowOpacity(opacity))); return; }
        Opacity = Math.Clamp(opacity, 0.2, 1.0);
    }

    public void MinimizeWindow()
    {
        if (IsDisposed) return;
        if (InvokeRequired) { BeginInvoke(new Action(MinimizeWindow)); return; }
        WindowState = FormWindowState.Minimized;
    }

    public void SetDevToolsAllowed(bool allowed)
    {
        _devToolsAllowed = allowed;
        if (IsDisposed || !_webViewReady) return;
        if (InvokeRequired) { BeginInvoke(new Action(() => SetDevToolsAllowed(allowed))); return; }
        if (_webView.CoreWebView2 != null) _webView.CoreWebView2.Settings.AreDevToolsEnabled = allowed;
    }

    public async Task TrimBrowserCacheAsync()
    {
        if (IsDisposed || !_webViewReady) return;
        var tcs = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        try
        {
            BeginInvoke(new Action(async () =>
            {
                try
                {
                    if (_webView.CoreWebView2?.Profile != null)
                    {
                        await _webView.CoreWebView2.Profile.ClearBrowsingDataAsync(CoreWebView2BrowsingDataKinds.DiskCache);
                    }
                }
                catch { }
                finally { tcs.TrySetResult(); }
            }));
        }
        catch { tcs.TrySetResult(); }
        await tcs.Task;
    }

    public void BringToFrontFromTray()
    {
        if (IsDisposed) return;
        if (InvokeRequired) { BeginInvoke(new Action(BringToFrontFromTray)); return; }
        if (!Visible) Show();
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        Activate();
        BringToFront();
    }

    public void RestartApp()
    {
        if (InvokeRequired) { BeginInvoke(new Action(RestartApp)); return; }
        try
        {
            var exe = Environment.ProcessPath;
            if (!string.IsNullOrEmpty(exe))
            {
                Process.Start(new ProcessStartInfo(exe) { UseShellExecute = true });
            }
        }
        catch { }
        ExitCompletely();
    }

    public void ExitCompletely()
    {
        if (InvokeRequired) { BeginInvoke(new Action(ExitCompletely)); return; }
        _reallyExit = true;
        SaveWindowBounds();
        _host.Shutdown();
        _tray.Visible = false;
        _tray.Dispose();
        Close();
        Application.Exit();
    }

    private void OnMainFormClosing(object? sender, FormClosingEventArgs e)
    {
        SaveWindowBounds();
        if (!_reallyExit && e.CloseReason == CloseReason.UserClosing)
        {
            e.Cancel = true;
            Hide();
            return;
        }
        _host.Shutdown();
        _tray.Visible = false;
    }

    private sealed class WinState
    {
        public int X { get; set; }
        public int Y { get; set; }
        public int W { get; set; }
        public int H { get; set; }
        public bool Max { get; set; }
    }

    private void RestoreWindowBounds()
    {
        try
        {
            if (!File.Exists(_winStateFile)) return;
            var s = JsonSerializer.Deserialize<WinState>(File.ReadAllText(_winStateFile));
            if (s == null || s.W < 600 || s.H < 400) return;
            var rect = new Rectangle(s.X, s.Y, s.W, s.H);
            bool onScreen = false;
            foreach (var scr in Screen.AllScreens)
            {
                if (scr.WorkingArea.IntersectsWith(rect)) { onScreen = true; break; }
            }
            if (onScreen)
            {
                StartPosition = FormStartPosition.Manual;
                Bounds = rect;
            }
            if (s.Max) WindowState = FormWindowState.Maximized;
        }
        catch { }
    }

    private void SaveWindowBounds()
    {
        try
        {
            var b = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
            if (b.Width < 400 || b.Height < 300) return;
            Directory.CreateDirectory(Path.GetDirectoryName(_winStateFile)!);
            var st = new WinState { X = b.X, Y = b.Y, W = b.Width, H = b.Height, Max = WindowState == FormWindowState.Maximized };
            File.WriteAllText(_winStateFile, JsonSerializer.Serialize(st));
        }
        catch { }
    }
}
