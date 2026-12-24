using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;

namespace SkycordDesktop;

internal sealed class MainForm : Form
{
    private const string DiscordUrl = "https://discord.com/app";
    private const int TitleBarHeight = 28;
    private const int ResizeBorder = 6;
    private const string StartupRegPath = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private const string StartupRegValue = "SkycordDesktop";

    private const int WM_NCCALCSIZE = 0x0083;
    private const int WM_NCHITTEST = 0x0084;
    private const int WM_NCLBUTTONDOWN = 0x00A1;
    private const int HTCAPTION = 2;
    private const int HTLEFT = 10;
    private const int HTRIGHT = 11;
    private const int HTTOP = 12;
    private const int HTTOPLEFT = 13;
    private const int HTTOPRIGHT = 14;
    private const int HTBOTTOM = 15;
    private const int HTBOTTOMLEFT = 16;
    private const int HTBOTTOMRIGHT = 17;
    private const int SM_CXSIZEFRAME = 32;
    private const int SM_CYSIZEFRAME = 33;
    private const int SM_CXPADDEDBORDER = 92;
    private const int SW_RESTORE = 9;

    [StructLayout(LayoutKind.Sequential)]
    private struct RECT { public int Left, Top, Right, Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    private struct NCCALCSIZE_PARAMS
    {
        public RECT rgrc0, rgrc1, rgrc2;
        public IntPtr lppos;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MARGINS { public int Left, Right, Top, Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    private struct PROCESS_POWER_THROTTLING_STATE
    {
        public uint Version;
        public uint ControlMask;
        public uint StateMask;
    }

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    [DllImport("dwmapi.dll")]
    private static extern int DwmExtendFrameIntoClientArea(IntPtr hwnd, ref MARGINS margins);

    [DllImport("user32.dll")]
    private static extern bool ReleaseCapture();

    [DllImport("user32.dll")]
    private static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll")]
    private static extern int GetSystemMetrics(int nIndex);

    [DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [DllImport("kernel32.dll")]
    private static extern bool SetProcessInformation(IntPtr hProcess, int infoClass, ref PROCESS_POWER_THROTTLING_STATE info, int size);

    [DllImport("psapi.dll")]
    private static extern bool EmptyWorkingSet(IntPtr hProcess);

    [DllImport("winmm.dll")]
    private static extern uint timeBeginPeriod(uint uPeriod);

    [DllImport("winmm.dll")]
    private static extern uint timeEndPeriod(uint uPeriod);

    private bool _hiResTimerActive;

    private readonly WebView2 _webView;
    private readonly Panel _titleBar;
    private readonly Label _titleLabel;
    private readonly Label _unreadBadge;
    private readonly Label _updatePill;
    private readonly Panel _splash;
    private readonly Label _splashStatus;
    private readonly NotifyIcon _tray;
    private readonly ToolStripMenuItem _startupMenuItem;
    private readonly SkycordHost _host;
    private readonly Icon? _appIcon;

    private readonly bool _startMinimized;
    private bool _allowShow;
    private bool _reallyExit;
    private bool _initialized;
    private volatile bool _webViewReady;
    private bool _devToolsAllowed = true;
    private ulong _lastInjectedNavId;
    private string? _pendingUpdateUrl;
    private readonly string _winStateFile;
    private System.Threading.Timer? _idleTrimTimer;

    public MainForm(bool startMinimized = false)
    {
        _startMinimized = startMinimized;
        _allowShow = !startMinimized;

        Text = "Skycord";
        BackColor = Color.FromArgb(9, 11, 16);
        MinimumSize = new Size(760, 520);
        Size = new Size(1280, 820);
        StartPosition = FormStartPosition.CenterScreen;
        FormBorderStyle = FormBorderStyle.Sizable;
        Padding = new Padding(1, 0, 1, 1);
        DoubleBuffered = true;

        DisableWindowsEcoQoS();
        try { if (timeBeginPeriod(1) == 0) _hiResTimerActive = true; } catch { }

        _appIcon = LoadEmbeddedIcon();
        if (_appIcon != null) Icon = _appIcon;

        _host = new SkycordHost(this);
        _winStateFile = Path.Combine(_host.DataDir, "desktop-window.json");
        RestoreWindowBounds();

        // Ultra-slim 28px Phoenix-style frameless dark titlebar
        _titleLabel = new Label
        {
            Text = "Skycord",
            ForeColor = Color.FromArgb(182, 194, 214),
            Font = new Font("Segoe UI Semibold", 8.75f, FontStyle.Regular),
            AutoSize = true,
            BackColor = Color.Transparent,
            Margin = new Padding(6, 1, 0, 0)
        };
        _unreadBadge = new Label
        {
            Text = "",
            ForeColor = Color.White,
            BackColor = Color.FromArgb(242, 63, 67),
            Font = new Font("Segoe UI", 7.25f, FontStyle.Bold),
            AutoSize = true,
            Padding = new Padding(5, 0, 5, 1),
            Visible = false,
            Margin = new Padding(7, 1, 0, 0)
        };
        _updatePill = new Label
        {
            Text = "Update Ready",
            ForeColor = Color.FromArgb(8, 12, 18),
            BackColor = Color.FromArgb(157, 191, 234),
            Font = new Font("Segoe UI", 7.25f, FontStyle.Bold),
            AutoSize = true,
            Padding = new Padding(6, 1, 6, 1),
            Cursor = Cursors.Hand,
            Visible = false,
            Margin = new Padding(9, 1, 0, 0)
        };
        _updatePill.Click += (_, _) =>
        {
            if (!string.IsNullOrEmpty(_pendingUpdateUrl))
            {
                try { Process.Start(new ProcessStartInfo(_pendingUpdateUrl) { UseShellExecute = true }); } catch { }
            }
        };

        _titleBar = BuildFramelessTitleBar();

        _webView = new WebView2
        {
            Dock = DockStyle.Fill,
            DefaultBackgroundColor = Color.FromArgb(9, 11, 16)
        };

        _splashStatus = new Label
        {
            Text = "Launching...",
            ForeColor = Color.FromArgb(120, 136, 160),
            Font = new Font("Segoe UI", 9f, FontStyle.Regular),
            AutoSize = true,
            TextAlign = ContentAlignment.MiddleCenter
        };
        _splash = BuildSplashOverlay(_splashStatus);

        var contentHost = new Panel { Dock = DockStyle.Fill, BackColor = Color.FromArgb(9, 11, 16) };
        contentHost.Controls.Add(_webView);
        contentHost.Controls.Add(_splash);
        _splash.BringToFront();

        Controls.Add(contentHost);
        Controls.Add(_titleBar);

        // System tray icon + instant controls
        _startupMenuItem = new ToolStripMenuItem("Start with Windows (Instant Launch)")
        {
            Checked = IsStartupEnabled(),
            CheckOnClick = true
        };
        _startupMenuItem.Click += (_, _) => SetStartupEnabled(_startupMenuItem.Checked);

        var trayMenu = new ContextMenuStrip();
        trayMenu.Items.Add("Open Skycord", null, (_, _) => BringToFrontFromTray());
        trayMenu.Items.Add("Reload (Ctrl+R)", null, (_, _) => ReloadWebView());
        trayMenu.Items.Add("Trim RAM Cache", null, (_, _) => _ = TrimMemoryNowAsync());
        trayMenu.Items.Add(_startupMenuItem);
        trayMenu.Items.Add("Open Skycord Folder", null, (_, _) => _host.OpenFolder(_host.SkycordDir));
        trayMenu.Items.Add(new ToolStripSeparator());
        trayMenu.Items.Add("Quit Skycord", null, (_, _) => ExitCompletely());

        _tray = new NotifyIcon
        {
            Icon = _appIcon ?? SystemIcons.Application,
            Text = "Skycord Desktop",
            Visible = true,
            ContextMenuStrip = trayMenu
        };
        _tray.DoubleClick += (_, _) => BringToFrontFromTray();
        _tray.MouseClick += (_, e) => { if (e.Button == MouseButtons.Left) BringToFrontFromTray(); };

        HandleCreated += (_, _) =>
        {
            ApplyWindowsFrameStyle();
            // Start WebView2 & Discord immediately (even when launched --minimized for 0.001s wake-up!)
            BeginInvoke(new Action(async () => await InitAsync()));
        };
        FormClosing += OnMainFormClosing;
        Resize += (_, _) =>
        {
            Padding = WindowState == FormWindowState.Maximized ? Padding.Empty : new Padding(1, 0, 1, 1);
        };
        ResizeEnd += (_, _) => SaveWindowBounds();
    }

    protected override void SetVisibleCore(bool value)
    {
        if (!_allowShow && _startMinimized)
        {
            value = false;
            if (!IsHandleCreated) CreateHandle();
        }
        base.SetVisibleCore(value);
    }

    private Panel BuildFramelessTitleBar()
    {
        var bar = new Panel
        {
            Dock = DockStyle.Top,
            Height = TitleBarHeight,
            BackColor = Color.FromArgb(9, 11, 16)
        };
        bar.Paint += (_, e) =>
        {
            using var pen = new Pen(Color.FromArgb(20, 24, 34), 1);
            e.Graphics.DrawLine(pen, 0, bar.Height - 1, bar.Width, bar.Height - 1);
        };

        var leftFlow = new FlowLayoutPanel
        {
            Dock = DockStyle.Left,
            AutoSize = true,
            WrapContents = false,
            BackColor = Color.Transparent,
            Padding = new Padding(9, 4, 0, 0)
        };

        if (_appIcon != null)
        {
            var pic = new PictureBox
            {
                Image = _appIcon.ToBitmap(),
                SizeMode = PictureBoxSizeMode.Zoom,
                Width = 15,
                Height = 15,
                Margin = new Padding(0, 2, 0, 0),
                BackColor = Color.Transparent
            };
            WireDrag(pic);
            leftFlow.Controls.Add(pic);
        }

        WireDrag(_titleLabel);
        WireDrag(_unreadBadge);
        WireDrag(leftFlow);
        WireDrag(bar);

        leftFlow.Controls.Add(_titleLabel);
        leftFlow.Controls.Add(_unreadBadge);
        leftFlow.Controls.Add(_updatePill);

        var rightFlow = new FlowLayoutPanel
        {
            Dock = DockStyle.Right,
            AutoSize = true,
            WrapContents = false,
            BackColor = Color.Transparent,
            Margin = Padding.Empty,
            Padding = Padding.Empty
        };

        rightFlow.Controls.Add(MakeCaptionButton("min", false, () => WindowState = FormWindowState.Minimized));
        rightFlow.Controls.Add(MakeCaptionButton("max", false, ToggleMaximize));
        rightFlow.Controls.Add(MakeCaptionButton("close", true, () => Close()));

        bar.Controls.Add(leftFlow);
        bar.Controls.Add(rightFlow);
        return bar;
    }

    private Control MakeCaptionButton(string kind, bool isClose, Action onClick)
    {
        var btn = new Panel
        {
            Width = 42,
            Height = TitleBarHeight - 1,
            BackColor = Color.Transparent,
            Margin = Padding.Empty,
            Cursor = Cursors.Hand
        };
        bool hover = false;
        btn.MouseEnter += (_, _) =>
        {
            hover = true;
            btn.BackColor = isClose ? Color.FromArgb(218, 55, 60) : Color.FromArgb(26, 31, 43);
            btn.Invalidate();
        };
        btn.MouseLeave += (_, _) =>
        {
            hover = false;
            btn.BackColor = Color.Transparent;
            btn.Invalidate();
        };
        btn.MouseClick += (_, e) => { if (e.Button == MouseButtons.Left) onClick(); };
        btn.Paint += (_, e) =>
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            var fg = hover ? Color.White : Color.FromArgb(142, 154, 174);
            using var pen = new Pen(fg, 1.25f);
            int cx = btn.Width / 2;
            int cy = btn.Height / 2;
            if (kind == "min")
            {
                g.DrawLine(pen, cx - 5, cy, cx + 5, cy);
            }
            else if (kind == "max")
            {
                if (WindowState == FormWindowState.Maximized)
                {
                    g.DrawRectangle(pen, cx - 4, cy - 2, 6, 6);
                    g.DrawLine(pen, cx - 2, cy - 4, cx + 4, cy - 4);
                    g.DrawLine(pen, cx + 4, cy - 4, cx + 4, cy + 2);
                }
                else
                {
                    g.DrawRectangle(pen, cx - 4, cy - 4, 8, 8);
                }
            }
            else
            {
                g.DrawLine(pen, cx - 4, cy - 4, cx + 4, cy + 4);
                g.DrawLine(pen, cx + 4, cy - 4, cx - 4, cy + 4);
            }
        };
        Resize += (_, _) => { if (kind == "max") btn.Invalidate(); };
        return btn;
    }

    private void WireDrag(Control c)
    {
        c.MouseDown += (_, e) =>
        {
            if (e.Button == MouseButtons.Left)
            {
                if (e.Clicks == 2) ToggleMaximize();
                else
                {
                    ReleaseCapture();
                    SendMessage(Handle, WM_NCLBUTTONDOWN, (IntPtr)HTCAPTION, IntPtr.Zero);
                }
            }
        };
    }

    private void ToggleMaximize()
    {
        WindowState = WindowState == FormWindowState.Maximized ? FormWindowState.Normal : FormWindowState.Maximized;
    }

    protected override void WndProc(ref Message m)
    {
        if (m.Msg == WM_NCCALCSIZE && m.WParam != IntPtr.Zero)
        {
            if (WindowState == FormWindowState.Maximized)
            {
                var p = Marshal.PtrToStructure<NCCALCSIZE_PARAMS>(m.LParam);
                int pad = GetSystemMetrics(SM_CXPADDEDBORDER);
                int fx = GetSystemMetrics(SM_CXSIZEFRAME) + pad;
                int fy = GetSystemMetrics(SM_CYSIZEFRAME) + pad;
                p.rgrc0.Left += fx;
                p.rgrc0.Top += fy;
                p.rgrc0.Right -= fx;
                p.rgrc0.Bottom -= fy;
                Marshal.StructureToPtr(p, m.LParam, false);
            }
            m.Result = IntPtr.Zero;
            return;
        }

        if (m.Msg == WM_NCHITTEST && WindowState == FormWindowState.Normal)
        {
            base.WndProc(ref m);
            var pt = PointToClient(new Point((int)(m.LParam.ToInt64() & 0xFFFF), (int)((m.LParam.ToInt64() >> 16) & 0xFFFF)));
            bool left = pt.X < ResizeBorder;
            bool right = pt.X >= ClientSize.Width - ResizeBorder;
            bool top = pt.Y < ResizeBorder;
            bool bottom = pt.Y >= ClientSize.Height - ResizeBorder;

            if (top && left) { m.Result = (IntPtr)HTTOPLEFT; return; }
            if (top && right) { m.Result = (IntPtr)HTTOPRIGHT; return; }
            if (bottom && left) { m.Result = (IntPtr)HTBOTTOMLEFT; return; }
            if (bottom && right) { m.Result = (IntPtr)HTBOTTOMRIGHT; return; }
            if (left) { m.Result = (IntPtr)HTLEFT; return; }
            if (right) { m.Result = (IntPtr)HTRIGHT; return; }
            if (top) { m.Result = (IntPtr)HTTOP; return; }
            if (bottom) { m.Result = (IntPtr)HTBOTTOM; return; }
            return;
        }

        base.WndProc(ref m);
    }

    private void ApplyWindowsFrameStyle()
    {
        try
        {
            int dark = 1;
            DwmSetWindowAttribute(Handle, 20, ref dark, sizeof(int));
            DwmSetWindowAttribute(Handle, 19, ref dark, sizeof(int));
            int corner = 2; // Windows 11 native rounded corners
            DwmSetWindowAttribute(Handle, 33, ref corner, sizeof(int));
            var margins = new MARGINS { Left = 0, Right = 0, Top = 1, Bottom = 0 };
            DwmExtendFrameIntoClientArea(Handle, ref margins);
        }
        catch { }
    }

    private static void DisableWindowsEcoQoS()
    {
        try
        {
            var state = new PROCESS_POWER_THROTTLING_STATE { Version = 1, ControlMask = 1, StateMask = 0 };
            SetProcessInformation(Process.GetCurrentProcess().Handle, 4, ref state, Marshal.SizeOf<PROCESS_POWER_THROTTLING_STATE>());
        }
        catch { }
    }

    private static Panel BuildSplashOverlay(Label statusLabel)
    {
        var p = new Panel
        {
            Dock = DockStyle.Fill,
            BackColor = Color.FromArgb(9, 11, 16)
        };

        var box = new TableLayoutPanel
        {
            AutoSize = true,
            ColumnCount = 1,
            RowCount = 2,
            BackColor = Color.Transparent
        };
        var title = new Label
        {
            Text = "SKYCORD",
            ForeColor = Color.FromArgb(157, 191, 234),
            Font = new Font("Segoe UI", 22f, FontStyle.Bold),
            AutoSize = true,
            Anchor = AnchorStyles.None,
            Margin = new Padding(0, 0, 0, 8)
        };
        statusLabel.Anchor = AnchorStyles.None;

        box.Controls.Add(title, 0, 0);
        box.Controls.Add(statusLabel, 0, 1);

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

    private void SetSplashText(string text)
    {
        if (IsDisposed) return;
        if (InvokeRequired) { BeginInvoke(new Action(() => SetSplashText(text))); return; }
        _splashStatus.Text = text;
    }

    public void ShowDesktopUpdateBadge(string versionLabel, string downloadUrl)
    {
        if (IsDisposed) return;
        if (InvokeRequired) { BeginInvoke(new Action(() => ShowDesktopUpdateBadge(versionLabel, downloadUrl))); return; }
        _pendingUpdateUrl = downloadUrl;
        _updatePill.Text = "Update " + versionLabel;
        _updatePill.Visible = true;
    }

    private void SetWebViewMemoryTarget(bool lowMemory)
    {
        if (IsDisposed || !_webViewReady) return;
        if (InvokeRequired) { BeginInvoke(new Action(() => SetWebViewMemoryTarget(lowMemory))); return; }
        try
        {
            if (_webView.CoreWebView2 != null)
            {
                _webView.CoreWebView2.MemoryUsageTargetLevel = lowMemory
                    ? CoreWebView2MemoryUsageTargetLevel.Low
                    : CoreWebView2MemoryUsageTargetLevel.Normal;
            }
        }
        catch { }
    }

    private async Task InitAsync()
    {
        if (_initialized) return;
        _initialized = true;

        try
        {
            // Kick off host bootstrap + parallel disk pre-warm WITHOUT blocking WebView2 navigation start!
            var hostReady = _host.StartFastInitAsync(SetSplashText);

            var profileDir = Path.Combine(_host.SkycordDir, "webview2-profile");
            Directory.CreateDirectory(profileDir);

            var envOpts = new CoreWebView2EnvironmentOptions(_host.BuildBrowserArgs());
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
            core.Settings.IsSwipeNavigationEnabled = false;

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

            // Inject immediately at DOMContentLoaded (overlaps network with disk pre-warm!)
            core.DOMContentLoaded += async (_, e) =>
            {
                var url = core.Source ?? "";
                if (url.Contains("discord.com", StringComparison.OrdinalIgnoreCase) && e.NavigationId != _lastInjectedNavId)
                {
                    _lastInjectedNavId = e.NavigationId;
                    await hostReady;
                    _splash.Visible = false;
                    await _host.OnDiscordPageReadyAsync();
                    if (!Visible) SetWebViewMemoryTarget(true);
                }
            };

            core.NavigationCompleted += async (_, e) =>
            {
                if (!e.IsSuccess) return;
                var url = core.Source ?? "";
                if (url.Contains("discord.com", StringComparison.OrdinalIgnoreCase))
                {
                    _splash.Visible = false;
                    if (e.NavigationId != _lastInjectedNavId)
                    {
                        _lastInjectedNavId = e.NavigationId;
                        await hostReady;
                        await _host.OnDiscordPageReadyAsync();
                        if (!Visible) SetWebViewMemoryTarget(true);
                    }
                }
            };

            core.DocumentTitleChanged += (_, _) =>
            {
                try
                {
                    var raw = core.DocumentTitle ?? "";
                    var clean = string.IsNullOrWhiteSpace(raw) ? "Skycord" : raw.Replace("Discord", "Skycord");
                    Text = clean;
                    _titleLabel.Text = clean;

                    var m = Regex.Match(raw, @"^\((\d+)\)");
                    if (m.Success)
                    {
                        _unreadBadge.Text = m.Groups[1].Value;
                        _unreadBadge.Visible = true;
                        _tray.Text = $"Skycord ({m.Groups[1].Value} unread)";
                    }
                    else if (raw.StartsWith("•"))
                    {
                        _unreadBadge.Text = "•";
                        _unreadBadge.Visible = true;
                        _tray.Text = "Skycord (unread)";
                    }
                    else
                    {
                        _unreadBadge.Visible = false;
                        _tray.Text = "Skycord Desktop";
                    }
                }
                catch { }
            };

            var preloadJs = _host.BuildPreloadScript();
            await core.AddScriptToExecuteOnDocumentCreatedAsync(preloadJs);

            // Navigate IMMEDIATELY without waiting for plugin disk reads!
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
        TrimHostWorkingSet();
    }

    private async Task TrimMemoryNowAsync()
    {
        await TrimBrowserCacheAsync();
        GC.Collect(GC.MaxGeneration, GCCollectionMode.Optimized, false);
        TrimHostWorkingSet();
    }

    public static void TrimHostWorkingSet()
    {
        try { EmptyWorkingSet(Process.GetCurrentProcess().Handle); } catch { }
    }

    private void ScheduleIdleTrim()
    {
        _idleTrimTimer?.Dispose();
        // Compact WebView2 renderer heap & C# host working set cleanly when parked in system tray
        _idleTrimTimer = new System.Threading.Timer(_ =>
        {
            if (!Visible && !IsDisposed)
            {
                SetWebViewMemoryTarget(true);
                GC.Collect(GC.MaxGeneration, GCCollectionMode.Optimized, false);
                TrimHostWorkingSet();
            }
        }, null, TimeSpan.FromSeconds(45), Timeout.InfiniteTimeSpan);
    }

    public void BringToFrontFromTray()
    {
        if (IsDisposed) return;
        if (InvokeRequired) { BeginInvoke(new Action(BringToFrontFromTray)); return; }
        _idleTrimTimer?.Dispose();
        _allowShow = true;
        SetWebViewMemoryTarget(false);
        if (!Visible) Show();
        if (WindowState == FormWindowState.Minimized) ShowWindow(Handle, SW_RESTORE);
        Activate();
        BringToFront();
        SetForegroundWindow(Handle);
    }

    private static bool IsStartupEnabled()
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(StartupRegPath, false);
            return !string.IsNullOrWhiteSpace(key?.GetValue(StartupRegValue)?.ToString());
        }
        catch { return false; }
    }

    private static void SetStartupEnabled(bool enable)
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(StartupRegPath, true);
            if (key == null) return;
            if (enable)
            {
                var exe = Environment.ProcessPath;
                if (!string.IsNullOrEmpty(exe)) key.SetValue(StartupRegValue, $"\"{exe}\" --minimized");
            }
            else
            {
                key.DeleteValue(StartupRegValue, false);
            }
        }
        catch { }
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
        _idleTrimTimer?.Dispose();
        if (_hiResTimerActive) { try { timeEndPeriod(1); } catch { } _hiResTimerActive = false; }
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
            ScheduleIdleTrim();
            return;
        }
        _idleTrimTimer?.Dispose();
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
