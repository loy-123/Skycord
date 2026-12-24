using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net.Http;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace SkycordDesktop;

internal sealed partial class SkycordHost
{
    private const string RepoZipUrl = "https://github.com/loy-123/Skycord/archive/refs/heads/main.zip";
    private const string DefaultRanksServer = "https://beecord-ranks.stxrdy123.workers.dev";
    private const string DesktopVersion = "2.4.0";

    private readonly MainForm _form;
    private readonly HttpClient _http;
    private readonly string _ipcNonce;
    private readonly object _logLock = new();
    private readonly object _diskLock = new();
    private readonly object _cacheLock = new();

    // In-memory startup caches (pre-warmed in parallel with WebView2 init for Phoenix-fast boot)
    private string? _cachedRendererCode;
    private string? _cachedFontB64;
    private Dictionary<string, string>? _cachedPluginCode;

    // Built-in native C# Auto-Updater (no Node.js required; obeys Updates tab ON/OFF toggle)
    private System.Threading.Timer? _autoUpdateTimer;
    private string? _lastCommitEtag;
    private bool _autoUpdateBusy;

    public string SkycordDir { get; }
    public string DataDir { get; }
    public string PluginsDir { get; }
    public string ThemesDir { get; }
    public string ThemesRemoteDir { get; }
    public string LogsDir { get; }
    public string AssetsDir { get; }

    private string ConfigFile => Path.Combine(SkycordDir, "config.json");
    private string FoldersFile => Path.Combine(DataDir, "folders.json");
    private string RanksFile => Path.Combine(DataDir, "ranks.json");
    private string ResourcesFile => Path.Combine(DataDir, "resources.json");
    private string UpdateConfigFile => Path.Combine(DataDir, "update.json");
    private string UpdateStateFile => Path.Combine(LogsDir, "update-state.json");
    private string SafeFile => Path.Combine(SkycordDir, "safe-mode.flag");
    private string MainLogFile => Path.Combine(LogsDir, "log.txt");
    private string PclVaultFile => Path.Combine(DataDir, "pcl-vault-desktop.json");

    private string? _safeModeReason;
    private bool _pageHidden;
    private int _scanGen;
    private FileSystemWatcher? _pluginWatcher;
    private FileSystemWatcher? _themeWatcher;
    private System.Threading.Timer? _pluginReloadTimer;
    private System.Threading.Timer? _themeReloadTimer;
    private readonly HashSet<string> _changedThemes = new(StringComparer.OrdinalIgnoreCase);

    // Debounced disk persistence caches
    private JsonNode? _pendingConfig;
    private JsonNode? _pendingFolders;
    private System.Threading.Timer? _configWriteTimer;
    private System.Threading.Timer? _foldersWriteTimer;
    private readonly Dictionary<string, List<JsonObject>> _logsCache = new(StringComparer.OrdinalIgnoreCase);
    private readonly Dictionary<string, System.Threading.Timer> _logWriteTimers = new(StringComparer.OrdinalIgnoreCase);

    // Media bridge (Spotify Controls via data/media.ps1)
    private Process? _mediaProc;
    private bool _mediaActive;
    private string _mediaArt = "";
    private string? _mediaArtKey;
    private int _mediaArtVer;
    private int _mediaSentArtVer = -1;
    private string? _mediaLastLine;

    // Resources config
    private JsonObject _bootResources = DefaultResources();
    private JsonObject _activeResources = DefaultResources();

    public SkycordHost(MainForm form)
    {
        _form = form;
        var appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
        SkycordDir = Path.Combine(appData, "skycord");
        DataDir = Path.Combine(SkycordDir, "data");
        PluginsDir = Path.Combine(SkycordDir, "plugins");
        ThemesDir = Path.Combine(SkycordDir, "themes");
        ThemesRemoteDir = Path.Combine(ThemesDir, "remote");
        LogsDir = Path.Combine(SkycordDir, "logs");
        AssetsDir = Path.Combine(SkycordDir, "assets");

        Directory.CreateDirectory(SkycordDir);
        Directory.CreateDirectory(DataDir);
        Directory.CreateDirectory(PluginsDir);
        Directory.CreateDirectory(ThemesDir);
        Directory.CreateDirectory(ThemesRemoteDir);
        Directory.CreateDirectory(LogsDir);
        Directory.CreateDirectory(AssetsDir);

        _ipcNonce = Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant();
        _http = new HttpClient { Timeout = TimeSpan.FromSeconds(15) };
        _http.DefaultRequestHeaders.UserAgent.ParseAdd("SkycordDesktop/2.0 (Windows NT 10.0; Win64; x64)");

        _safeModeReason = File.Exists(SafeFile) ? "manual" : null;
        _bootResources = LoadResources();
        _activeResources = JsonNode.Parse(_bootResources.ToJsonString())?.AsObject() ?? DefaultResources();

        InitSyncMeta();
    }

    public Task StartFastInitAsync(Action<string> setStatus) => Task.Run(() => InitializeAsync(setStatus));

    public async Task InitializeAsync(Action<string> setStatus)
    {
        Log("=== Skycord Standalone Desktop v" + DesktopVersion + " (WebView2) starting ===");

        // First-run bootstrap if %APPDATA%\skycord\ is missing renderer.js or plugins
        var rendererPath = Path.Combine(DataDir, "renderer.js");
        bool hasPlugins = Directory.Exists(PluginsDir) && Directory.GetFiles(PluginsDir, "*.js").Length > 5;
        if (!File.Exists(rendererPath) || !hasPlugins)
        {
            setStatus("First run: downloading Skycord plugins & themes from GitHub...");
            await DownloadAndExtractRepoAsync();
        }

        // Apply configured CPU priority immediately
        var prio = _activeResources["cpuPriority"]?.GetValue<string>() ?? "normal";
        if (prio != "normal") ApplyCpuPriorityLive(prio);

        // Pre-warm renderer.js, font & all plugins into memory in parallel with WebView2 environment creation
        await PrewarmCodeCacheAsync();

        StartWatchers();
        _ = SyncRanksAsync(false);
        StartAutoUpdateLoop();
    }

    private async Task PrewarmCodeCacheAsync()
    {
        try
        {
            var rendererPath = Path.Combine(DataDir, "renderer.js");
            var rendererTask = File.Exists(rendererPath)
                ? File.ReadAllTextAsync(rendererPath, Encoding.UTF8)
                : Task.FromResult<string?>(null);

            var fontTask = Task.Run(() => LoadFontBase64FromDisk());

            var files = ListPluginFiles();
            var pluginTasks = files.Select(async fn =>
            {
                try
                {
                    var code = await File.ReadAllTextAsync(Path.Combine(PluginsDir, fn), Encoding.UTF8);
                    return (fn, code);
                }
                catch { return (fn, (string?)null); }
            }).ToArray();

            await Task.WhenAll(rendererTask, fontTask, Task.WhenAll(pluginTasks));

            var map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            foreach (var t in pluginTasks)
            {
                if (t.Result.Item2 != null) map[t.Result.fn] = t.Result.Item2;
            }

            lock (_cacheLock)
            {
                _cachedRendererCode = rendererTask.Result;
                _cachedFontB64 = fontTask.Result;
                _cachedPluginCode = map;
            }
        }
        catch { }
    }

    private void InvalidateCodeCache()
    {
        lock (_cacheLock)
        {
            _cachedRendererCode = null;
            _cachedPluginCode = null;
        }
    }

    private async Task DownloadAndExtractRepoAsync()
    {
        try
        {
            using var resp = await _http.GetAsync(RepoZipUrl);
            resp.EnsureSuccessStatusCode();
            using var ms = new MemoryStream(await resp.Content.ReadAsByteArrayAsync());
            using var zip = new ZipArchive(ms, ZipArchiveMode.Read);

            foreach (var entry in zip.Entries)
            {
                if (string.IsNullOrEmpty(entry.Name)) continue;
                var parts = entry.FullName.Split('/', 2);
                if (parts.Length < 2) continue;
                var rel = parts[1].Replace('/', Path.DirectorySeparatorChar);

                bool keep = rel.StartsWith("data" + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)
                    || rel.StartsWith("plugins" + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)
                    || rel.StartsWith("themes" + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)
                    || rel.StartsWith("assets" + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase);
                if (!keep) continue;

                // Never overwrite per-user runtime files
                if (rel.Equals("config.json", StringComparison.OrdinalIgnoreCase)
                    || rel.Equals(Path.Combine("data", "folders.json"), StringComparison.OrdinalIgnoreCase)
                    || (rel.Equals(Path.Combine("data", "update.json"), StringComparison.OrdinalIgnoreCase) && File.Exists(Path.Combine(SkycordDir, rel)))
                    || rel.Equals(Path.Combine("themes", "urls.json"), StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }

                var dest = Path.Combine(SkycordDir, rel);
                Directory.CreateDirectory(Path.GetDirectoryName(dest)!);
                using var src = entry.Open();
                using var dst = File.Create(dest);
                await src.CopyToAsync(dst);
            }
            Log("Bootstrapped Skycord files from GitHub main.");
        }
        catch (Exception ex)
        {
            Log("Bootstrap download error: " + ex.Message);
        }
    }

    public string BuildBrowserArgs()
    {
        var args = new List<string>
        {
            "--autoplay-policy=no-user-gesture-required",
            "--disable-background-timer-throttling",
            "--disable-renderer-backgrounding",
            "--disable-backgrounding-occluded-windows",
            "--enable-smooth-scrolling",
            "--renderer-process-limit=2",
            "--disable-metrics",
            "--disable-metrics-reporting",
            "--no-pings",
            "--disable-features=CalculateNativeWinOcclusion,Translate,InterestFeedContentSuggestions,OptimizationHints,MediaRouter,DialMediaRouteProvider,UseEcoQoSForBackgroundProcess"
        };

        var gpu = _bootResources["gpuMode"]?.GetValue<string>() ?? "auto";
        if (gpu == "software")
        {
            args.Add("--disable-gpu");
        }
        else
        {
            args.Add("--disable-frame-rate-limit");
            args.Add("--disable-gpu-vsync");
            args.Add("--use-angle=d3d11");
            args.Add("--gpu-rasterization-msaa-sample-count=0");
            args.Add("--force-gpu-mem-available-mb=1024");
            args.Add("--disable-software-rasterizer");
            args.Add("--ignore-gpu-blocklist");
            args.Add("--enable-gpu-rasterization");
            args.Add("--enable-zero-copy");
            args.Add("--enable-accelerated-video-decode");
            args.Add("--enable-accelerated-video-encode");
            args.Add("--enable-accelerated-mjpeg-decode");
            args.Add("--enable-features=CanvasOopRasterization,ParallelDownloading,BackForwardCache");
        }

        int ramMb = _bootResources["ramMb"]?.GetValue<int>() ?? 0;
        int effRamMb = (ramMb >= 256 && ramMb <= 8192) ? ramMb : 640;
        args.Add($"--js-flags=--max-old-space-size={effRamMb}");

        int threads = _bootResources["rasterThreads"]?.GetValue<int>() ?? 0;
        int effThreads = (threads >= 1 && threads <= 8) ? threads : Math.Clamp(Environment.ProcessorCount / 2, 2, 4);
        args.Add($"--num-raster-threads={effThreads}");

        int cacheMb = _bootResources["diskCacheMb"]?.GetValue<int>() ?? 0;
        if (cacheMb >= 32 && cacheMb <= 2048)
        {
            args.Add($"--disk-cache-size={cacheMb * 1024L * 1024L}");
        }

        return string.Join(" ", args);
    }

    public string BuildPreloadScript()
    {
        try
        {
            var asm = Assembly.GetExecutingAssembly();
            using var s = asm.GetManifestResourceStream("SkycordDesktop.preload.js");
            if (s != null)
            {
                using var sr = new StreamReader(s, Encoding.UTF8);
                return sr.ReadToEnd();
            }
        }
        catch { }
        return "";
    }

    private async Task EnforceHwidBanAsync()
    {
        try
        {
            var ban = await CheckHwidBanAsync();
            if (ban == null) return;
            var reason = string.IsNullOrWhiteSpace(ban.Value.Reason)
                ? "Your device has been banned from Skycord."
                : ban.Value.Reason;
            await _form.EvalJsAsync($@"
                (() => {{
                    const d = document.createElement('div');
                    d.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:#07090f;color:#eef3fa;display:flex;flex-direction:column;align-items:center;justify-content:center;font-family:Segoe UI,sans-serif;text-align:center;padding:24px';
                    d.innerHTML = '<h1 style=""color:#f25f66;margin:0 0 10px"">Skycord Access Blocked</h1><p style=""max-width:460px;color:#9aa7bd"">' + {JsonSerializer.Serialize(reason)} + '</p>';
                    document.body.appendChild(d);
                }})();
            ");
            await Task.Delay(4000);
            _form.ExitCompletely();
        }
        catch { }
    }

    public async Task OnDiscordPageReadyAsync()
    {
        try
        {
            // Non-blocking HWID check so zero network wait ever slows down startup
            _ = EnforceHwidBanAsync();

            // Inject initial globals expected by renderer.js & all plugins
            var fontB64 = LoadFontBase64();
            var diskCfg = LoadDiskConfig();
            var diskFld = LoadDiskFolders();
            var diskLogs = LoadAllLogsFromDisk();
            var ranks = _liveRanksCache ?? LoadDiskRanks() ?? DefaultRanksObject();
            var au = ReadAutoUpdateConfig();
            var stSha = ReadUpdateStateSha();
            var info = new JsonObject
            {
                ["version"] = string.IsNullOrEmpty(stSha) ? ("Desktop " + DesktopVersion) : stSha,
                ["discord"] = "Web (Phoenix-Grade)",
                ["electron"] = "WebView2 GPU",
                ["repo"] = (au["owner"]?.GetValue<string>() ?? "loy-123") + "/" + (au["repo"]?.GetValue<string>() ?? "skycord"),
                ["branch"] = au["branch"]?.GetValue<string>() ?? "main",
                ["standalone"] = true,
                ["mobile"] = false,
                ["safeMode"] = _safeModeReason,
                ["autoUpdate"] = new JsonObject
                {
                    ["enabled"] = au["enabled"]?.GetValue<bool>() ?? true,
                    ["restartOnCodeChange"] = au["restartOnCodeChange"]?.GetValue<bool>() ?? true,
                    ["intervalMinutes"] = au["intervalMinutes"]?.GetValue<int>() ?? 5
                },
                ["resources"] = JsonNode.Parse(_activeResources.ToJsonString()),
                ["bootResources"] = JsonNode.Parse(_bootResources.ToJsonString())
            };

            var sb = new StringBuilder();
            sb.Append("window.__skycordIpcNonce=").Append(JsonSerializer.Serialize(_ipcNonce)).Append(';');
            sb.Append("window.__skycordInfo=").Append(info.ToJsonString()).Append(';');
            if (!string.IsNullOrEmpty(fontB64))
                sb.Append("window.__skycordFont=").Append(JsonSerializer.Serialize(fontB64)).Append(';');
            if (diskCfg != null)
                sb.Append("window.__skycordDiskConfig=").Append(diskCfg.ToJsonString()).Append(';');
            if (diskFld != null)
                sb.Append("window.__skycordDiskFolders=").Append(diskFld.ToJsonString()).Append(';');
            sb.Append("window.__skycordDiskLogs=").Append(diskLogs.ToJsonString()).Append(';');
            sb.Append("window.__skycordRanks=").Append(ranks.ToJsonString()).Append(';');
            sb.Append("window.__skycordPclState=").Append(PclPublicState().ToJsonString()).Append(';');

            // Inject globals + renderer.js in ONE single COM round-trip for instant cold boot
            string? rendererCode;
            lock (_cacheLock) { rendererCode = _cachedRendererCode; }
            if (string.IsNullOrEmpty(rendererCode))
            {
                var rendererPath = Path.Combine(DataDir, "renderer.js");
                if (!File.Exists(rendererPath))
                {
                    Log("renderer.js missing at " + rendererPath);
                    return;
                }
                rendererCode = await File.ReadAllTextAsync(rendererPath, Encoding.UTF8);
            }
            sb.Append('\n').Append(rendererCode).Append("\n//# sourceURL=skycord-desktop/renderer.js");
            await _form.EvalJsAsync(sb.ToString());

            // Push initial theme list
            await SendThemesAsync(new JsonObject
            {
                ["type"] = "list",
                ["themes"] = ListThemesJson(),
                ["dir"] = ThemesDir
            });

            // Inject all plugins (unless Safe Mode)
            if (string.IsNullOrEmpty(_safeModeReason))
            {
                await InjectAllPluginsAsync();
            }
            else
            {
                await _form.EvalJsAsync($"(window.Skycord||window.skycord)&&(window.Skycord||window.skycord).__finishScan([],{JsonSerializer.Serialize(PluginsDir)});");
            }

            StartBackgroundPolls();

            // Release startup C# string buffers & compact host working set (~25-35 MB host RAM!)
            _ = Task.Run(async () =>
            {
                await Task.Delay(1500);
                lock (_cacheLock)
                {
                    _cachedRendererCode = null;
                    _cachedPluginCode = null;
                    _cachedFontB64 = null;
                }
                GC.Collect(GC.MaxGeneration, GCCollectionMode.Optimized, false);
                MainForm.TrimHostWorkingSet();
            });
        }
        catch (Exception ex)
        {
            Log("OnDiscordPageReady error: " + ex.Message);
        }
    }

    private static string WrapPluginCode(string fileName, string code)
    {
        var nameJson = JsonSerializer.Serialize(fileName);
        return "(function(){\n"
            + "const Skycord = window.Skycord || window.skycord;\n"
            + "if (!Skycord) return;\n"
            + $"Skycord.__file = {nameJson};\n"
            + "try {\n" + code + "\n} catch(e) {\n"
            + $"  Skycord.__pluginError({nameJson}, e);\n"
            + "} finally {\n"
            + "  Skycord.__file = null;\n"
            + "}\n"
            + $"//# sourceURL=skycord-plugins/{fileName}\n"
            + "})();";
    }

    private List<string> ListPluginFiles()
    {
        var list = new List<string>();
        try
        {
            if (!Directory.Exists(PluginsDir)) return list;
            foreach (var f in Directory.GetFiles(PluginsDir, "*.js", SearchOption.TopDirectoryOnly))
            {
                var name = Path.GetFileName(f);
                if (name.StartsWith("_") || name.EndsWith(".disabled.js", StringComparison.OrdinalIgnoreCase)) continue;
                list.Add(name);
            }
            list.Sort(StringComparer.OrdinalIgnoreCase);
        }
        catch (Exception ex) { Log("ListPluginFiles error: " + ex.Message); }
        return list;
    }

    public async Task InjectAllPluginsAsync()
    {
        int gen = Interlocked.Increment(ref _scanGen);
        var files = ListPluginFiles();
        Log("plugin files found: " + (files.Count > 0 ? string.Join(", ", files) : "none"));

        Dictionary<string, string>? cache;
        lock (_cacheLock) { cache = _cachedPluginCode != null ? new Dictionary<string, string>(_cachedPluginCode, StringComparer.OrdinalIgnoreCase) : null; }

        // Read any uncached plugins in parallel instead of sequentially
        var missing = files.Where(fn => cache == null || !cache.ContainsKey(fn)).ToList();
        if (missing.Count > 0)
        {
            var reads = await Task.WhenAll(missing.Select(async fn =>
            {
                try { return (fn, await File.ReadAllTextAsync(Path.Combine(PluginsDir, fn), Encoding.UTF8)); }
                catch (Exception ex) { Log("cannot read " + fn + ": " + ex.Message); return (fn, (string?)null); }
            }));
            cache ??= new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            foreach (var r in reads) if (r.Item2 != null) cache[r.fn] = r.Item2;
            lock (_cacheLock) { _cachedPluginCode = new Dictionary<string, string>(cache, StringComparer.OrdinalIgnoreCase); }
        }

        // Single pre-concatenated V8 injection bundle + __finishScan -> 1 COM IPC pass, <20ms total!
        var sb = new StringBuilder(512 * 1024);
        foreach (var fn in files)
        {
            if (cache != null && cache.TryGetValue(fn, out var code))
                sb.AppendLine(WrapPluginCode(fn, code));
        }
        if (_scanGen != gen) return;
        var filesJson = JsonSerializer.Serialize(files);
        sb.AppendLine($"(window.Skycord||window.skycord)&&(window.Skycord||window.skycord).__finishScan({filesJson},{JsonSerializer.Serialize(PluginsDir)});");
        await _form.EvalJsAsync(sb.ToString());
    }

    public void HandleWebMessage(string rawJson)
    {
        try
        {
            var node = JsonNode.Parse(rawJson)?.AsObject();
            if (node == null) return;
            var type = node["type"]?.GetValue<string>() ?? "";
            if (type == "visibility")
            {
                _pageHidden = node["hidden"]?.GetValue<bool>() ?? false;
                return;
            }
            if (type == "log")
            {
                var line = node["line"]?.GetValue<string>();
                if (!string.IsNullOrEmpty(line)) Log(line);
                return;
            }
            if (type != "cmd") return;

            var nonce = node["nonce"]?.GetValue<string>() ?? "";
            if (!string.Equals(nonce, _ipcNonce, StringComparison.Ordinal)) return;

            var cmd = node["cmd"]?.GetValue<string>() ?? "";
            if (string.IsNullOrEmpty(cmd)) return;

            _ = Task.Run(() => DispatchCommandAsync(cmd));
        }
        catch (Exception ex) { Log("WebMessage error: " + ex.Message); }
    }

    private async Task DispatchCommandAsync(string cmd)
    {
        try
        {
            if (cmd.StartsWith("cmd:pcl:")) { await HandlePclCommandAsync(cmd); return; }
            if (IsPclLocked() && (cmd.StartsWith("cmd:safe-mode:") || cmd.StartsWith("cmd:updater:") || cmd.StartsWith("cmd:open-") || cmd is "cmd:settings:import" or "cmd:settings:export" or "cmd:rescan" or "cmd:resources:restart"))
                return;

            if (cmd.StartsWith("cmd:updater:")) { await HandleUpdaterCommandAsync(cmd); return; }

            if (cmd.StartsWith("cmd:themes:")) { await HandleThemesCommandAsync(cmd); return; }
            if (cmd == "cmd:boot-ok") return;

            if (cmd.StartsWith("cmd:safe-mode:"))
            {
                bool on = cmd.StartsWith("cmd:safe-mode:on");
                try
                {
                    if (on) File.WriteAllText(SafeFile, "delete this file to leave safe mode\r\n");
                    else if (File.Exists(SafeFile)) File.Delete(SafeFile);
                }
                catch { }
                _safeModeReason = on ? "manual" : null;
                _form.ReloadWebView();
                return;
            }

            if (cmd == "cmd:settings:export") { await ExportSettingsAsync(); return; }
            if (cmd == "cmd:settings:import") { await ImportSettingsAsync(); return; }
            if (cmd.StartsWith("cmd:resources:")) { await HandleResourcesCommandAsync(cmd); return; }

            if (cmd == "cmd:open-root-folder") { OpenFolder(SkycordDir); return; }
            if (cmd == "cmd:open-folder") { OpenFolder(PluginsDir); return; }
            if (cmd == "cmd:open-logs-folder") { OpenFolder(LogsDir); return; }
            if (cmd == "cmd:rescan") { if (string.IsNullOrEmpty(_safeModeReason)) await InjectAllPluginsAsync(); return; }

            if (cmd.StartsWith("cmd:window:"))
            {
                var rest = cmd.Substring(11).Trim();
                if (rest == "minimize") _form.MinimizeWindow();
                else if (rest.StartsWith("top:")) _form.SetAlwaysOnTop(rest == "top:on");
                else if (rest.StartsWith("opacity:") && int.TryParse(rest.Substring(8), out int pct))
                    _form.SetWindowOpacity(Math.Clamp(pct, 20, 100) / 100.0);
                return;
            }

            if (cmd.StartsWith("cmd:media:")) { HandleMediaCommand(cmd); return; }

            if (cmd.StartsWith("cmd:save-config:"))
            {
                var raw = cmd.Substring(16).Trim();
                if (raw.Length <= 2 * 1024 * 1024)
                {
                    var parsed = JsonNode.Parse(raw);
                    if (parsed is JsonObject)
                    {
                        SaveDiskConfig(parsed);
                        ScheduleCloudSyncPush(config: true);
                    }
                }
                return;
            }

            if (cmd.StartsWith("cmd:save-folders:"))
            {
                var raw = cmd.Substring(17).Trim();
                if (raw.Length <= 512 * 1024)
                {
                    var parsed = JsonNode.Parse(raw);
                    if (parsed is JsonObject or JsonArray)
                    {
                        SaveDiskFolders(parsed);
                        ScheduleCloudSyncPush(folders: true);
                    }
                }
                return;
            }

            if (cmd.StartsWith("cmd:sync:pair-create:")) { await HandlePairCreateAsync(cmd.Substring(21).Trim()); return; }
            if (cmd.StartsWith("cmd:sync:pair-claim:")) { await HandlePairClaimAsync(cmd.Substring(20).Trim()); return; }
            if (cmd.StartsWith("cmd:sync:devices:")) { await HandleSyncDevicesAsync(cmd.Substring(17).Trim()); return; }
            if (cmd == "cmd:sync:now")
            {
                if (!string.IsNullOrEmpty(_cloudSyncUid)) await PullCloudSyncAsync(_cloudSyncUid, seedIfEmpty: true);
                return;
            }

            if (cmd == "cmd:ranks:refresh") { await SyncRanksAsync(true); return; }
            if (cmd.StartsWith("cmd:ranks:seen:")) { await HandleRanksSeenAsync(cmd.Substring(15).Trim()); return; }

            if (cmd.StartsWith("cmd:bc:vote:")) { await PostWorkerJsonSimpleAsync("/poll/vote", cmd.Substring(12).Trim()); return; }
            if (cmd.StartsWith("cmd:bc:join:")) { await PostWorkerJsonSimpleAsync("/giveaway/join", cmd.Substring(12).Trim()); return; }
            if (cmd.StartsWith("cmd:bc:profile-save:")) { await HandleProfileSaveAsync(cmd.Substring(20).Trim()); return; }
            if (cmd.StartsWith("cmd:bc:handle-check:")) { await HandleHandleCheckAsync(cmd.Substring(20).Trim()); return; }
            if (cmd.StartsWith("cmd:bc:translate:")) { await HandleTranslateAsync(cmd.Substring(17).Trim()); return; }
            if (cmd.StartsWith("cmd:bc:chess:")) { await HandleWorkerProxyAsync("skycord-chess-res", "/chess/", cmd.Substring(13).Trim()); return; }
            if (cmd.StartsWith("cmd:bc:social:")) { await HandleWorkerProxyAsync("skycord-social-res", "/social/", cmd.Substring(14).Trim()); return; }
            if (cmd.StartsWith("cmd:bc:rpc-upload:")) { await HandleRpcUploadAsync(cmd.Substring(18).Trim()); return; }

            if (cmd.StartsWith("cmd:log-entry:"))
            {
                var raw = cmd.Substring(14).Trim();
                if (raw.Length <= 64 * 1024 && JsonNode.Parse(raw) is JsonObject entry)
                {
                    SaveLogEntryToDisk(entry);
                    ScheduleCloudSyncPush(logs: true);
                }
                return;
            }
            if (cmd.StartsWith("cmd:log-remove:"))
            {
                if (JsonNode.Parse(cmd.Substring(15).Trim()) is JsonObject obj)
                {
                    var cat = obj["category"]?.GetValue<string>() ?? "";
                    var id = obj["id"]?.GetValue<string>() ?? "";
                    RemoveLogEntryFromDisk(cat, id);
                    if (!string.IsNullOrEmpty(id)) ScheduleCloudSyncPush(logs: true, removeLogId: id);
                }
                return;
            }
            if (cmd.StartsWith("cmd:log-clear:"))
            {
                var cat = cmd.Substring(14).Trim();
                ClearLogCategoryFromDisk(cat);
                ScheduleCloudSyncPush(logs: true, clearLogCat: string.IsNullOrEmpty(cat) ? "all" : cat);
                return;
            }
        }
        catch (Exception ex)
        {
            Log("DispatchCommand error (" + cmd.Split(':')[0] + "): " + ex.Message);
        }
    }

    // ---------- File Watchers (Hot Reload Plugins & Themes) ----------
    private void StartWatchers()
    {
        try
        {
            _pluginWatcher = new FileSystemWatcher(PluginsDir, "*.js")
            {
                NotifyFilter = NotifyFilters.LastWrite | NotifyFilters.FileName | NotifyFilters.CreationTime,
                EnableRaisingEvents = true
            };
            FileSystemEventHandler onPlug = (_, _) =>
            {
                if (!string.IsNullOrEmpty(_safeModeReason)) return;
                InvalidateCodeCache();
                _pluginReloadTimer?.Dispose();
                _pluginReloadTimer = new System.Threading.Timer(_ => _ = InjectAllPluginsAsync(), null, 800, Timeout.Infinite);
            };
            _pluginWatcher.Changed += onPlug;
            _pluginWatcher.Created += onPlug;
            _pluginWatcher.Deleted += onPlug;
            _pluginWatcher.Renamed += (_, _) => onPlug(null!, null!);
        }
        catch { }

        try
        {
            _themeWatcher = new FileSystemWatcher(ThemesDir)
            {
                NotifyFilter = NotifyFilters.LastWrite | NotifyFilters.FileName | NotifyFilters.CreationTime,
                EnableRaisingEvents = true
            };
            FileSystemEventHandler onTheme = (_, e) =>
            {
                var name = e?.Name ?? "";
                if (name.StartsWith(".") || name.Equals("urls.json", StringComparison.OrdinalIgnoreCase)) return;
                lock (_changedThemes) { if (!string.IsNullOrEmpty(name)) _changedThemes.Add(name); }
                _themeReloadTimer?.Dispose();
                _themeReloadTimer = new System.Threading.Timer(async _ =>
                {
                    List<string> batch;
                    lock (_changedThemes) { batch = _changedThemes.ToList(); _changedThemes.Clear(); }
                    await SendThemesAsync(new JsonObject { ["type"] = "list", ["themes"] = ListThemesJson(), ["dir"] = ThemesDir });
                    foreach (var fn in batch)
                        await SendThemesAsync(new JsonObject { ["type"] = "css-changed", ["id"] = "file:" + fn });
                }, null, 300, Timeout.Infinite);
            };
            _themeWatcher.Changed += onTheme;
            _themeWatcher.Created += onTheme;
            _themeWatcher.Deleted += onTheme;
            _themeWatcher.Renamed += (_, e) => onTheme(null!, e);
        }
        catch { }
    }

    // ---------- Media Bridge (Spotify Controls via data/media.ps1) ----------
    private void HandleMediaCommand(string cmd)
    {
        var m = Regex.Match(cmd, @"cmd:media:([a-z]+(?::(?:\d{1,9}|[a-z]{2,5}))?)(?![\w:])");
        if (!m.Success) return;
        var c = m.Groups[1].Value;

        if (c == "start")
        {
            _mediaActive = true;
            _mediaSentArtVer = -1;
            StartMediaProc();
            if (!string.IsNullOrEmpty(_mediaLastLine)) DispatchMediaLine(_mediaLastLine);
            return;
        }
        if (c == "stop")
        {
            _mediaActive = false;
            StopMediaProc();
            return;
        }
        if (!_mediaActive) return;
        if (!Regex.IsMatch(c, @"^(toggle|next|prev|seek:\d{1,9}|shuffle:(on|off)|repeat:(none|track|list)|volume:\d{1,3}|mute:(on|off))$")) return;
        try
        {
            if (_mediaProc != null && !_mediaProc.HasExited)
            {
                _mediaProc.StandardInput.WriteLine(c);
                _mediaProc.StandardInput.Flush();
            }
        }
        catch { }
    }

    private void StartMediaProc()
    {
        if (_mediaProc != null && !_mediaProc.HasExited) return;
        var ps1 = Path.Combine(DataDir, "media.ps1");
        if (!File.Exists(ps1)) return;
        try
        {
            var psi = new ProcessStartInfo
            {
                FileName = "powershell.exe",
                Arguments = $"-NoProfile -NonInteractive -ExecutionPolicy Bypass -File \"{ps1}\" -CmdDir \"{DataDir}\" -ParentPid {Environment.ProcessId}",
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardInput = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8
            };
            var p = new Process { StartInfo = psi, EnableRaisingEvents = true };
            p.OutputDataReceived += (_, e) =>
            {
                if (!string.IsNullOrWhiteSpace(e.Data)) DispatchMediaLine(e.Data.Trim());
            };
            p.Start();
            p.BeginOutputReadLine();
            _mediaProc = p;
            Log("media: helper started");
        }
        catch (Exception ex) { Log("media start error: " + ex.Message); }
    }

    private void StopMediaProc()
    {
        try
        {
            if (_mediaProc != null && !_mediaProc.HasExited) _mediaProc.Kill(true);
            _mediaProc?.Dispose();
        }
        catch { }
        _mediaProc = null;
    }

    private void DispatchMediaLine(string line)
    {
        try
        {
            var obj = JsonNode.Parse(line)?.AsObject();
            if (obj == null) return;
            _mediaLastLine = line;
            var title = obj["title"]?.GetValue<string>() ?? "";
            bool playing = obj["playing"]?.GetValue<bool>() ?? false;
            var key = obj["key"]?.GetValue<string>();

            if (string.IsNullOrEmpty(title) && !playing)
            {
                if (!string.IsNullOrEmpty(_mediaArt) || _mediaArtKey != null) { _mediaArt = ""; _mediaArtKey = null; _mediaArtVer++; }
            }
            else if (obj["art"] is JsonValue artVal && artVal.TryGetValue<string>(out var artStr))
            {
                _mediaArt = artStr;
                _mediaArtKey = key;
                _mediaArtVer++;
            }
            else if (!string.IsNullOrEmpty(key) && _mediaArtKey != null && key != _mediaArtKey)
            {
                _mediaArt = "";
                _mediaArtKey = null;
                _mediaArtVer++;
            }

            obj.Remove("art");
            if (_mediaArtKey != null && _mediaSentArtVer != _mediaArtVer)
            {
                obj["art"] = _mediaArt;
                _mediaSentArtVer = _mediaArtVer;
            }
            obj["artKey"] = _mediaArtKey;
            _ = _form.EvalJsAsync($"window.dispatchEvent(new CustomEvent(\"skycord-media\",{{detail:{obj.ToJsonString()}}}));");
        }
        catch { }
    }

    // ---------- Themes Engine ----------
    private Task SendThemesAsync(JsonObject detail) =>
        _form.EvalJsAsync($"window.dispatchEvent(new CustomEvent(\"skycord-themes\",{{detail:{detail.ToJsonString()}}}));");

    private JsonArray ListThemesJson()
    {
        var arr = new JsonArray();
        try
        {
            if (Directory.Exists(ThemesDir))
            {
                foreach (var f in Directory.GetFiles(ThemesDir, "*.css", SearchOption.TopDirectoryOnly).OrderBy(x => x))
                {
                    var fn = Path.GetFileName(f);
                    if (fn.StartsWith(".")) continue;
                    var fi = new FileInfo(f);
                    var name = Regex.Replace(fn, @"\.theme\.css$|\.css$", "", RegexOptions.IgnoreCase);
                    arr.Add(new JsonObject
                    {
                        ["id"] = "file:" + fn,
                        ["name"] = name,
                        ["source"] = "file",
                        ["file"] = fn,
                        ["mtime"] = new DateTimeOffset(fi.LastWriteTimeUtc).ToUnixTimeMilliseconds()
                    });
                }
            }
            foreach (var u in ReadUrlThemes())
            {
                arr.Add(new JsonObject
                {
                    ["id"] = "url:" + (u["key"]?.GetValue<string>() ?? ""),
                    ["name"] = u["name"]?.GetValue<string>() ?? "Theme",
                    ["source"] = "url",
                    ["url"] = u["url"]?.GetValue<string>() ?? "",
                    ["mtime"] = u["updatedAt"]?.GetValue<long>() ?? 0
                });
            }
        }
        catch { }
        return arr;
    }

    private List<JsonObject> ReadUrlThemes()
    {
        var p = Path.Combine(ThemesDir, "urls.json");
        try
        {
            if (File.Exists(p) && JsonNode.Parse(File.ReadAllText(p)) is JsonArray arr)
                return arr.OfType<JsonObject>().ToList();
        }
        catch { }
        return new List<JsonObject>();
    }

    private void WriteUrlThemes(List<JsonObject> list)
    {
        var arr = new JsonArray();
        foreach (var item in list) arr.Add(JsonNode.Parse(item.ToJsonString()));
        AtomicWrite(Path.Combine(ThemesDir, "urls.json"), arr.ToJsonString(new JsonSerializerOptions { WriteIndented = true }));
    }

    private async Task HandleThemesCommandAsync(string cmd)
    {
        var idx = cmd.IndexOf("cmd:themes:", StringComparison.Ordinal);
        var rest = cmd.Substring(idx + 11);
        var sep = rest.IndexOf(':');
        var op = sep < 0 ? rest.Trim() : rest.Substring(0, sep);
        JsonObject arg = new();
        if (sep >= 0) { try { arg = JsonNode.Parse(rest.Substring(sep + 1))?.AsObject() ?? new JsonObject(); } catch { } }

        try
        {
            if (op == "list")
            {
                await SendThemesAsync(new JsonObject { ["type"] = "list", ["themes"] = ListThemesJson(), ["dir"] = ThemesDir });
                return;
            }
            if (op == "open-folder") { OpenFolder(ThemesDir); return; }
            if (op == "get")
            {
                var id = arg["id"]?.GetValue<string>() ?? "";
                string css = "";
                if (id.StartsWith("file:"))
                {
                    var fn = Path.GetFileName(id.Substring(5));
                    var fp = Path.Combine(ThemesDir, fn);
                    if (!File.Exists(fp)) throw new FileNotFoundException("Theme not found");
                    css = await File.ReadAllTextAsync(fp, Encoding.UTF8);
                }
                else if (id.StartsWith("url:"))
                {
                    var key = Regex.Replace(id.Substring(4), @"[^a-zA-Z0-9_-]", "");
                    var fp = Path.Combine(ThemesRemoteDir, key + ".css");
                    if (!File.Exists(fp)) throw new FileNotFoundException("Theme cache missing");
                    css = await File.ReadAllTextAsync(fp, Encoding.UTF8);
                }
                await SendThemesAsync(new JsonObject { ["type"] = "css", ["id"] = id, ["css"] = css });
                return;
            }
            if (op is "add-url" or "update")
            {
                var url = (arg["url"]?.GetValue<string>() ?? "").Trim();
                var list = ReadUrlThemes();
                if (op == "update")
                {
                    var id = arg["id"]?.GetValue<string>() ?? "";
                    var hit = list.FirstOrDefault(x => "url:" + (x["key"]?.GetValue<string>() ?? "") == id);
                    if (hit == null) throw new Exception("Theme not found");
                    url = hit["url"]?.GetValue<string>() ?? "";
                }
                var gh = Regex.Match(url, @"^https://github\.com/([^/]+)/([^/]+)/blob/(.+)$", RegexOptions.IgnoreCase);
                if (gh.Success) url = $"https://raw.githubusercontent.com/{gh.Groups[1].Value}/{gh.Groups[2].Value}/{gh.Groups[3].Value}";
                if (!url.StartsWith("https://", StringComparison.OrdinalIgnoreCase)) throw new Exception("Only HTTPS URLs allowed");

                await SendThemesAsync(new JsonObject { ["type"] = "status", ["busy"] = true, ["msg"] = "Downloading " + url + " ..." });
                var cssText = await _http.GetStringAsync(url);
                var key = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(url))).ToLowerInvariant().Substring(0, 16);
                var name = Path.GetFileNameWithoutExtension(new Uri(url).AbsolutePath);
                if (string.IsNullOrWhiteSpace(name)) name = "Theme " + key.Substring(0, 6);
                AtomicWrite(Path.Combine(ThemesRemoteDir, key + ".css"), cssText);

                list.RemoveAll(x => (x["key"]?.GetValue<string>() ?? "") == key);
                list.Add(new JsonObject { ["key"] = key, ["name"] = name, ["url"] = url, ["updatedAt"] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() });
                WriteUrlThemes(list);

                await SendThemesAsync(new JsonObject { ["type"] = "list", ["themes"] = ListThemesJson(), ["dir"] = ThemesDir });
                await SendThemesAsync(new JsonObject { ["type"] = "css-changed", ["id"] = "url:" + key });
                await SendThemesAsync(new JsonObject { ["type"] = "status", ["ok"] = true, ["added"] = op == "add-url" ? "url:" + key : null, ["msg"] = (op == "add-url" ? "Added: " : "Updated: ") + name });
                return;
            }
            if (op == "remove")
            {
                var id = arg["id"]?.GetValue<string>() ?? "";
                if (id.StartsWith("url:"))
                {
                    var key = Regex.Replace(id.Substring(4), @"[^a-zA-Z0-9_-]", "");
                    var list = ReadUrlThemes();
                    list.RemoveAll(x => (x["key"]?.GetValue<string>() ?? "") == key);
                    WriteUrlThemes(list);
                    var fp = Path.Combine(ThemesRemoteDir, key + ".css");
                    if (File.Exists(fp)) File.Delete(fp);
                }
                else if (id.StartsWith("file:"))
                {
                    var fn = Path.GetFileName(id.Substring(5));
                    var src = Path.Combine(ThemesDir, fn);
                    if (File.Exists(src))
                    {
                        var trash = Path.Combine(ThemesDir, ".trash");
                        Directory.CreateDirectory(trash);
                        File.Move(src, Path.Combine(trash, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + "-" + fn), true);
                    }
                }
                await SendThemesAsync(new JsonObject { ["type"] = "list", ["themes"] = ListThemesJson(), ["dir"] = ThemesDir });
                await SendThemesAsync(new JsonObject { ["type"] = "status", ["ok"] = true, ["msg"] = "Removed." });
                return;
            }
            if (op == "import-file")
            {
                var files = await RunOnUiThreadAsync(() =>
                {
                    using var dlg = new OpenFileDialog { Title = "Import CSS Theme", Filter = "CSS Themes (*.css)|*.css", Multiselect = true };
                    return dlg.ShowDialog(_form) == DialogResult.OK ? dlg.FileNames : Array.Empty<string>();
                });
                if (files.Length == 0) return;
                var added = new JsonArray();
                foreach (var src in files)
                {
                    var fn = Path.GetFileName(src);
                    File.Copy(src, Path.Combine(ThemesDir, fn), true);
                    added.Add("file:" + fn);
                }
                await SendThemesAsync(new JsonObject { ["type"] = "list", ["themes"] = ListThemesJson(), ["dir"] = ThemesDir });
                foreach (var item in added) await SendThemesAsync(new JsonObject { ["type"] = "css-changed", ["id"] = item!.GetValue<string>() });
                await SendThemesAsync(new JsonObject { ["type"] = "status", ["ok"] = true, ["addedMany"] = added, ["msg"] = $"Imported {files.Length} file(s)." });
            }
        }
        catch (Exception ex)
        {
            await SendThemesAsync(new JsonObject { ["type"] = "status", ["error"] = true, ["msg"] = "Error: " + ex.Message });
        }
    }

    // ---------- Resources & Performance Engine ----------
    private static JsonObject DefaultResources() => new()
    {
        ["preset"] = "balanced",
        ["ramMb"] = 0,
        ["cpuPriority"] = "normal",
        ["rasterThreads"] = 0,
        ["gpuMode"] = "auto",
        ["diskCacheMb"] = 0
    };

    private JsonObject LoadResources()
    {
        try
        {
            if (File.Exists(ResourcesFile) && JsonNode.Parse(File.ReadAllText(ResourcesFile)) is JsonObject o)
                return o;
        }
        catch { }
        return DefaultResources();
    }

    private JsonObject GetLiveMetrics()
    {
        long totalBytes = 0;
        int procs = 0;
        try
        {
            using var me = Process.GetCurrentProcess();
            totalBytes += me.WorkingSet64;
            procs++;
            foreach (var p in Process.GetProcessesByName("msedgewebview2"))
            {
                try { totalBytes += p.WorkingSet64; procs++; } catch { }
                finally { p.Dispose(); }
            }
        }
        catch { }
        int sysRamMb = 16384;
        try
        {
            long avail = GC.GetGCMemoryInfo().TotalAvailableMemoryBytes;
            if (avail > 0) sysRamMb = (int)Math.Round(avail / (1024.0 * 1024.0));
        }
        catch { }
        return new JsonObject
        {
            ["ramUsedMb"] = (int)Math.Round(totalBytes / (1024.0 * 1024.0)),
            ["procCount"] = procs,
            ["cpuCores"] = Environment.ProcessorCount,
            ["totalSysRamMb"] = sysRamMb
        };
    }

    private static int ApplyCpuPriorityLive(string level)
    {
        var cls = level switch
        {
            "low" or "idle" => ProcessPriorityClass.BelowNormal,
            "above" or "high" => ProcessPriorityClass.AboveNormal,
            _ => ProcessPriorityClass.Normal
        };
        int applied = 0;
        try { Process.GetCurrentProcess().PriorityClass = cls; applied++; } catch { }
        return applied;
    }

    private async Task HandleResourcesCommandAsync(string cmd)
    {
        var sub = cmd.Substring(14);
        if (sub.StartsWith("save:"))
        {
            try
            {
                if (JsonNode.Parse(sub.Substring(5)) is JsonObject next)
                {
                    _activeResources = next;
                    AtomicWrite(ResourcesFile, next.ToJsonString(new JsonSerializerOptions { WriteIndented = true }));
                    int n = ApplyCpuPriorityLive(next["cpuPriority"]?.GetValue<string>() ?? "normal");
                    await ReplyCoreAsync(new JsonObject
                    {
                        ["type"] = "resources",
                        ["ok"] = true,
                        ["resources"] = JsonNode.Parse(_activeResources.ToJsonString()),
                        ["bootResources"] = JsonNode.Parse(_bootResources.ToJsonString()),
                        ["metrics"] = GetLiveMetrics(),
                        ["appliedPids"] = n,
                        ["needsRestart"] = _activeResources.ToJsonString() != _bootResources.ToJsonString()
                    });
                }
            }
            catch (Exception ex) { await ReplyCoreAsync(new JsonObject { ["type"] = "resources", ["ok"] = false, ["msg"] = ex.Message }); }
            return;
        }
        if (sub == "metrics")
        {
            await ReplyCoreAsync(new JsonObject
            {
                ["type"] = "resources-metrics",
                ["ok"] = true,
                ["resources"] = JsonNode.Parse(_activeResources.ToJsonString()),
                ["bootResources"] = JsonNode.Parse(_bootResources.ToJsonString()),
                ["metrics"] = GetLiveMetrics(),
                ["needsRestart"] = _activeResources.ToJsonString() != _bootResources.ToJsonString()
            });
            return;
        }
        if (sub == "trim")
        {
            await _form.TrimBrowserCacheAsync();
            await ReplyCoreAsync(new JsonObject { ["type"] = "resources-trim", ["ok"] = true, ["metrics"] = GetLiveMetrics() });
            return;
        }
        if (sub == "restart")
        {
            _form.RestartApp();
        }
    }

    // ---------- Built-in Native C# Auto-Updater (Obeys Updates Tab ON/OFF) ----------
    private string ReadUpdateStateSha()
    {
        try
        {
            if (File.Exists(UpdateStateFile) && JsonNode.Parse(File.ReadAllText(UpdateStateFile, Encoding.UTF8).TrimStart('\uFEFF')) is JsonObject o)
                return o["sha"]?.GetValue<string>() ?? "";
        }
        catch { }
        return "";
    }

    private void StartAutoUpdateLoop()
    {
        int mins = Math.Clamp(ReadAutoUpdateConfig()["intervalMinutes"]?.GetValue<int>() ?? 5, 2, 1440);
        _autoUpdateTimer?.Dispose();
        _autoUpdateTimer = new System.Threading.Timer(_ =>
        {
            if (!_pageHidden) _ = CheckGitHubUpdatesAsync(force: false);
        }, null, TimeSpan.FromSeconds(18), TimeSpan.FromMinutes(mins));
        _ = CheckDesktopBinaryReleaseAsync();
    }

    private async Task CheckDesktopBinaryReleaseAsync()
    {
        try
        {
            await Task.Delay(8000);
            var au = ReadAutoUpdateConfig();
            if (!(au["enabled"]?.GetValue<bool>() ?? true)) return;
            using var req = new HttpRequestMessage(HttpMethod.Get, "https://api.github.com/repos/loy-123/Skycord/releases/tags/desktop-latest");
            req.Headers.Accept.ParseAdd("application/vnd.github+json");
            using var res = await _http.SendAsync(req);
            if (!res.IsSuccessStatusCode) return;
            var obj = JsonNode.Parse(await res.Content.ReadAsStringAsync())?.AsObject();
            var title = obj?["name"]?.GetValue<string>() ?? "";
            var m = Regex.Match(title, @"v(\d+\.\d+\.\d+)");
            var myVer = Assembly.GetExecutingAssembly().GetName().Version;
            if (m.Success && Version.TryParse(m.Groups[1].Value, out var remoteVer) && myVer != null)
            {
                var cur = new Version(myVer.Major, myVer.Minor, Math.Max(0, myVer.Build));
                if (remoteVer > cur)
                {
                    _form.ShowDesktopUpdateBadge("v" + m.Groups[1].Value, "https://github.com/loy-123/Skycord/releases/download/desktop-latest/Skycord.exe");
                }
            }
        }
        catch { }
    }

    private async Task<(bool Updated, string Message)> CheckGitHubUpdatesAsync(bool force)
    {
        if (_autoUpdateBusy) return (false, "Update check already running.");
        var cfg = ReadAutoUpdateConfig();
        if (!force && !(cfg["enabled"]?.GetValue<bool>() ?? true))
            return (false, "Auto-Update is disabled.");

        var owner = cfg["owner"]?.GetValue<string>() ?? "loy-123";
        var repo = cfg["repo"]?.GetValue<string>() ?? "skycord";
        var branch = cfg["branch"]?.GetValue<string>() ?? "main";
        if (!Regex.IsMatch(owner, @"^[A-Za-z0-9_.-]{1,100}$") || !Regex.IsMatch(repo, @"^[A-Za-z0-9_.-]{1,100}$"))
            return (false, "Invalid repo config.");

        _autoUpdateBusy = true;
        try
        {
            var url = $"https://api.github.com/repos/{owner}/{repo}/commits/{Uri.EscapeDataString(branch)}?per_page=1";
            using var req = new HttpRequestMessage(HttpMethod.Get, url);
            req.Headers.Accept.ParseAdd("application/vnd.github+json");
            if (!force && !string.IsNullOrEmpty(_lastCommitEtag))
                req.Headers.TryAddWithoutValidation("If-None-Match", _lastCommitEtag);

            using var res = await _http.SendAsync(req);
            if (res.StatusCode == System.Net.HttpStatusCode.NotModified)
                return (false, "You are already on the latest version.");
            if (!res.IsSuccessStatusCode)
                return (false, "GitHub check returned HTTP " + (int)res.StatusCode);

            if (res.Headers.ETag != null) _lastCommitEtag = res.Headers.ETag.Tag;
            var commit = JsonNode.Parse(await res.Content.ReadAsStringAsync())?.AsObject();
            var latestSha = commit?["sha"]?.GetValue<string>() ?? "";
            if (!Regex.IsMatch(latestSha, @"^[a-f0-9]{40}$", RegexOptions.IgnoreCase))
                return (false, "Could not read commit hash.");

            var prevSha = ReadUpdateStateSha();
            if (!force && string.Equals(prevSha, latestSha, StringComparison.OrdinalIgnoreCase))
                return (false, "You are already on the latest version.");

            Log($"[AutoUpdate] Updating Skycord to {latestSha[..7]}...");
            var rendererPath = Path.Combine(DataDir, "renderer.js");
            string prevRenderer = File.Exists(rendererPath) ? await File.ReadAllTextAsync(rendererPath, Encoding.UTF8) : "";

            await DownloadAndExtractRepoAsync();
            InvalidateCodeCache();
            await PrewarmCodeCacheAsync();

            var stObj = new JsonObject
            {
                ["sha"] = latestSha,
                ["prevSha"] = prevSha,
                ["at"] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
            };
            AtomicWrite(UpdateStateFile, stObj.ToJsonString());

            string nextRenderer = File.Exists(rendererPath) ? await File.ReadAllTextAsync(rendererPath, Encoding.UTF8) : "";
            bool coreChanged = !string.Equals(prevRenderer, nextRenderer, StringComparison.Ordinal);

            if (coreChanged && (force || (cfg["restartOnCodeChange"]?.GetValue<bool>() ?? true)))
            {
                Log($"[AutoUpdate] Core changed ({latestSha[..7]}) — reloading view.");
                _form.ReloadWebView();
                return (true, $"Updated to {latestSha[..7]}! Reloading Skycord...");
            }

            if (string.IsNullOrEmpty(_safeModeReason))
                await InjectAllPluginsAsync();
            return (true, $"Updated to {latestSha[..7]}! Plugins refreshed live.");
        }
        catch (Exception ex)
        {
            Log("[AutoUpdate] Error: " + ex.Message);
            return (false, "Update check failed: " + ex.Message);
        }
        finally
        {
            _autoUpdateBusy = false;
        }
    }

    private JsonObject ReadAutoUpdateConfig()
    {
        var def = new JsonObject
        {
            ["enabled"] = true,
            ["owner"] = "loy-123",
            ["repo"] = "skycord",
            ["branch"] = "main",
            ["intervalMinutes"] = 5,
            ["restartOnCodeChange"] = true,
            ["token"] = ""
        };
        try
        {
            if (File.Exists(UpdateConfigFile) && JsonNode.Parse(File.ReadAllText(UpdateConfigFile, Encoding.UTF8).TrimStart('\uFEFF')) is JsonObject o)
            {
                foreach (var kv in o)
                    if (kv.Value != null) def[kv.Key] = JsonNode.Parse(kv.Value.ToJsonString());
            }
        }
        catch { }
        return def;
    }

    private async Task HandleUpdaterCommandAsync(string cmd)
    {
        var sub = cmd.Substring(12);
        if (sub.StartsWith("set:"))
        {
            try
            {
                var patch = JsonNode.Parse(sub.Substring(4))?.AsObject();
                var cur = ReadAutoUpdateConfig();
                if (patch != null)
                {
                    if (patch["enabled"] != null) cur["enabled"] = patch["enabled"]!.GetValue<bool>();
                    if (patch["restartOnCodeChange"] != null) cur["restartOnCodeChange"] = patch["restartOnCodeChange"]!.GetValue<bool>();
                    if (patch["intervalMinutes"] != null)
                        cur["intervalMinutes"] = Math.Clamp(patch["intervalMinutes"]!.GetValue<int>(), 2, 1440);
                }
                AtomicWrite(UpdateConfigFile, cur.ToJsonString(new JsonSerializerOptions { WriteIndented = true }));
                StartAutoUpdateLoop();
                Log($"auto-update saved: enabled={cur["enabled"]} restart={cur["restartOnCodeChange"]} interval={cur["intervalMinutes"]}m");
                await ReplyCoreAsync(new JsonObject
                {
                    ["type"] = "updater",
                    ["ok"] = true,
                    ["autoUpdate"] = new JsonObject
                    {
                        ["enabled"] = cur["enabled"]?.GetValue<bool>() ?? true,
                        ["restartOnCodeChange"] = cur["restartOnCodeChange"]?.GetValue<bool>() ?? true,
                        ["intervalMinutes"] = cur["intervalMinutes"]?.GetValue<int>() ?? 5
                    }
                });
            }
            catch (Exception ex)
            {
                await ReplyCoreAsync(new JsonObject { ["type"] = "updater", ["ok"] = false, ["msg"] = ex.Message });
            }
            return;
        }
        if (sub == "check")
        {
            var (updated, msg) = await CheckGitHubUpdatesAsync(force: true);
            await ReplyCoreAsync(new JsonObject { ["type"] = "updater-check", ["ok"] = updated || msg.Contains("latest"), ["msg"] = msg });
        }
    }

    // ---------- Passcode Lock Vault ----------
    private static readonly int[] PclBackoffSec = { 0, 0, 0, 5, 15, 30, 60, 120, 300 };

    private JsonObject? PclLoadVault()
    {
        try { if (File.Exists(PclVaultFile)) return JsonNode.Parse(File.ReadAllText(PclVaultFile))?.AsObject(); } catch { }
        return null;
    }

    private void PclSaveVault(JsonObject? v)
    {
        try
        {
            if (v == null) { if (File.Exists(PclVaultFile)) File.Delete(PclVaultFile); }
            else AtomicWrite(PclVaultFile, v.ToJsonString());
        }
        catch { }
    }

    private bool IsPclLocked()
    {
        var v = PclLoadVault();
        return v != null && (v["locked"]?.GetValue<bool>() ?? false);
    }

    private JsonObject PclPublicState()
    {
        var v = PclLoadVault();
        return new JsonObject
        {
            ["configured"] = v != null,
            ["locked"] = v != null && (v["locked"]?.GetValue<bool>() ?? false),
            ["attempts"] = v?["attempts"]?.GetValue<int>() ?? 0,
            ["delayUntil"] = v?["delayUntil"]?.GetValue<long>() ?? 0
        };
    }

    private static string PclHash(string input, string saltHex, string pepperHex)
    {
        var salt = Convert.FromHexString(saltHex);
        var key = Encoding.UTF8.GetBytes(input + ":" + pepperHex);
        return Convert.ToHexString(Rfc2898DeriveBytes.Pbkdf2(key, salt, 100000, HashAlgorithmName.SHA256, 32)).ToLowerInvariant();
    }

    private async Task HandlePclCommandAsync(string cmd)
    {
        var rest = cmd.Substring(8);
        var sep = rest.IndexOf(':');
        var op = sep < 0 ? rest.Trim() : rest.Substring(0, sep);
        var arg = sep >= 0 ? (JsonNode.Parse(rest.Substring(sep + 1))?.AsObject() ?? new JsonObject()) : new JsonObject();
        var reqId = arg["reqId"]?.GetValue<string>() ?? "";

        Task Reply(JsonObject o)
        {
            o["reqId"] = reqId;
            return _form.EvalJsAsync($"window.dispatchEvent(new CustomEvent(\"skycord-pcl-res\",{{detail:{o.ToJsonString()}}}));");
        }

        if (op == "status") { await Reply(new JsonObject { ["ok"] = true, ["state"] = PclPublicState() }); return; }
        if (op == "lock")
        {
            var v = PclLoadVault();
            if (v == null) { await Reply(new JsonObject { ["ok"] = false, ["error"] = "No passcode set", ["state"] = PclPublicState() }); return; }
            v["locked"] = true;
            PclSaveVault(v);
            _form.SetDevToolsAllowed(false);
            await Reply(new JsonObject { ["ok"] = true, ["state"] = PclPublicState() });
            return;
        }
        if (op == "setup")
        {
            var code = arg["code"]?.GetValue<string>() ?? "";
            if (code.Length < 4 || code.Length > 64) { await Reply(new JsonObject { ["ok"] = false, ["error"] = "Passcode must be 4-64 characters" }); return; }
            var pepper = Convert.ToHexString(RandomNumberGenerator.GetBytes(32)).ToLowerInvariant();
            var salt = Convert.ToHexString(RandomNumberGenerator.GetBytes(32)).ToLowerInvariant();
            var recSalt = Convert.ToHexString(RandomNumberGenerator.GetBytes(32)).ToLowerInvariant();
            var recKey = "SKY-" + Convert.ToHexString(RandomNumberGenerator.GetBytes(8)).ToUpperInvariant();
            var v = new JsonObject
            {
                ["pepper"] = pepper,
                ["salt"] = salt,
                ["hash"] = PclHash(code, salt, pepper),
                ["recSalt"] = recSalt,
                ["recHash"] = PclHash(recKey, recSalt, pepper),
                ["locked"] = false,
                ["attempts"] = 0,
                ["delayUntil"] = 0L
            };
            PclSaveVault(v);
            await Reply(new JsonObject { ["ok"] = true, ["recoveryKey"] = recKey, ["state"] = PclPublicState() });
            return;
        }
        if (op == "clear")
        {
            PclSaveVault(null);
            _form.SetDevToolsAllowed(true);
            await Reply(new JsonObject { ["ok"] = true, ["state"] = PclPublicState() });
            return;
        }
        if (op == "unlock")
        {
            var v = PclLoadVault();
            if (v == null) { _form.SetDevToolsAllowed(true); await Reply(new JsonObject { ["ok"] = true, ["unlocked"] = true, ["state"] = PclPublicState() }); return; }
            var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            if ((v["delayUntil"]?.GetValue<long>() ?? 0) > now)
            {
                await Reply(new JsonObject { ["ok"] = true, ["unlocked"] = false, ["rateLimited"] = true, ["state"] = PclPublicState() });
                return;
            }
            var code = arg["code"]?.GetValue<string>() ?? "";
            bool isRec = arg["isRecovery"]?.GetValue<bool>() ?? false;
            var pepper = v["pepper"]?.GetValue<string>() ?? "";
            var expected = (isRec ? v["recHash"] : v["hash"])?.GetValue<string>() ?? "";
            var salt = (isRec ? v["recSalt"] : v["salt"])?.GetValue<string>() ?? "";
            var actual = PclHash(code, salt, pepper);
            if (CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(actual), Encoding.UTF8.GetBytes(expected)))
            {
                v["locked"] = false; v["attempts"] = 0; v["delayUntil"] = 0L;
                PclSaveVault(v);
                _form.SetDevToolsAllowed(true);
                await Reply(new JsonObject { ["ok"] = true, ["unlocked"] = true, ["usedRecovery"] = isRec, ["state"] = PclPublicState() });
            }
            else
            {
                int att = (v["attempts"]?.GetValue<int>() ?? 0) + 1;
                v["attempts"] = att;
                int waitSec = PclBackoffSec[Math.Min(PclBackoffSec.Length - 1, att - 1)];
                if (waitSec > 0) v["delayUntil"] = now + waitSec * 1000L;
                PclSaveVault(v);
                await Reply(new JsonObject { ["ok"] = true, ["unlocked"] = false, ["state"] = PclPublicState() });
            }
        }
    }

    // ---------- Settings Export / Import ----------
    private async Task ExportSettingsAsync()
    {
        var path = await RunOnUiThreadAsync(() =>
        {
            using var dlg = new SaveFileDialog { Title = "Export Skycord Settings", FileName = "skycord-settings.json", Filter = "JSON (*.json)|*.json" };
            return dlg.ShowDialog(_form) == DialogResult.OK ? dlg.FileName : null;
        });
        if (string.IsNullOrEmpty(path)) return;
        var cfg = LoadDiskConfig() ?? new JsonObject();
        AtomicWrite(path, cfg.ToJsonString(new JsonSerializerOptions { WriteIndented = true }));
        await ReplyCoreAsync(new JsonObject { ["type"] = "settings", ["ok"] = true, ["msg"] = "Exported settings to " + Path.GetFileName(path) });
    }

    private async Task ImportSettingsAsync()
    {
        var path = await RunOnUiThreadAsync(() =>
        {
            using var dlg = new OpenFileDialog { Title = "Import Skycord Settings", Filter = "JSON (*.json)|*.json" };
            return dlg.ShowDialog(_form) == DialogResult.OK ? dlg.FileName : null;
        });
        if (string.IsNullOrEmpty(path)) return;
        var parsed = JsonNode.Parse(await File.ReadAllTextAsync(path));
        if (parsed is JsonObject)
        {
            SaveDiskConfig(parsed);
            await ReplyCoreAsync(new JsonObject { ["type"] = "settings", ["ok"] = true, ["msg"] = "Imported settings! Reloading..." });
            await Task.Delay(300);
            _form.ReloadWebView();
        }
    }

    // ---------- Disk Persistence (Config, Folders, Logs, Font) ----------
    private JsonNode? LoadDiskConfig()
    {
        lock (_diskLock)
        {
            if (_pendingConfig != null) return JsonNode.Parse(_pendingConfig.ToJsonString());
            try
            {
                if (File.Exists(ConfigFile)) return JsonNode.Parse(File.ReadAllText(ConfigFile, Encoding.UTF8));
            }
            catch { }
            return null;
        }
    }

    private void SaveDiskConfig(JsonNode data)
    {
        lock (_diskLock)
        {
            _pendingConfig = data;
            _configWriteTimer?.Dispose();
            _configWriteTimer = new System.Threading.Timer(_ =>
            {
                JsonNode? snap;
                lock (_diskLock) { snap = _pendingConfig; }
                if (snap != null) AtomicWrite(ConfigFile, snap.ToJsonString(new JsonSerializerOptions { WriteIndented = true }));
            }, null, 200, Timeout.Infinite);
        }
    }

    private JsonNode? LoadDiskFolders()
    {
        lock (_diskLock)
        {
            if (_pendingFolders != null) return JsonNode.Parse(_pendingFolders.ToJsonString());
            try
            {
                if (File.Exists(FoldersFile)) return JsonNode.Parse(File.ReadAllText(FoldersFile, Encoding.UTF8));
            }
            catch { }
            return null;
        }
    }

    private void SaveDiskFolders(JsonNode data)
    {
        lock (_diskLock)
        {
            _pendingFolders = data;
            _foldersWriteTimer?.Dispose();
            _foldersWriteTimer = new System.Threading.Timer(_ =>
            {
                JsonNode? snap;
                lock (_diskLock) { snap = _pendingFolders; }
                if (snap != null) AtomicWrite(FoldersFile, snap.ToJsonString(new JsonSerializerOptions { WriteIndented = true }));
            }, null, 200, Timeout.Infinite);
        }
    }

    private static string NormalizeLogCat(string cat)
    {
        var c = (cat ?? "").ToLowerInvariant();
        if (c.Contains("server")) return "servers";
        if (c.Contains("friend")) return "friends";
        return "dms";
    }

    private List<JsonObject> GetLogCategoryList(string cat)
    {
        cat = NormalizeLogCat(cat);
        lock (_diskLock)
        {
            if (_logsCache.TryGetValue(cat, out var cached)) return cached;
            var list = new List<JsonObject>();
            var p = Path.Combine(LogsDir, cat + ".json");
            try
            {
                if (File.Exists(p) && JsonNode.Parse(File.ReadAllText(p, Encoding.UTF8)) is JsonArray arr)
                    list = arr.OfType<JsonObject>().ToList();
            }
            catch { }
            _logsCache[cat] = list;
            return list;
        }
    }

    private void ScheduleLogWrite(string cat)
    {
        cat = NormalizeLogCat(cat);
        lock (_diskLock)
        {
            if (_logWriteTimers.TryGetValue(cat, out var old)) old.Dispose();
            _logWriteTimers[cat] = new System.Threading.Timer(_ =>
            {
                JsonArray arr = new();
                lock (_diskLock)
                {
                    if (_logsCache.TryGetValue(cat, out var list))
                        foreach (var item in list) arr.Add(JsonNode.Parse(item.ToJsonString()));
                }
                AtomicWrite(Path.Combine(LogsDir, cat + ".json"), arr.ToJsonString());
            }, null, 350, Timeout.Infinite);
        }
    }

    private void SaveLogEntryToDisk(JsonObject entry)
    {
        var cat = NormalizeLogCat(entry["category"]?.GetValue<string>() ?? "dms");
        var id = entry["id"]?.GetValue<string>() ?? "";
        if (string.IsNullOrEmpty(id)) return;
        lock (_diskLock)
        {
            var list = GetLogCategoryList(cat);
            if (!list.Any(x => (x["id"]?.GetValue<string>() ?? "") == id))
            {
                list.Insert(0, entry);
                if (list.Count > 2500) list.RemoveRange(2500, list.Count - 2500);
                ScheduleLogWrite(cat);
            }
        }
    }

    private void RemoveLogEntryFromDisk(string cat, string id)
    {
        if (string.IsNullOrEmpty(id)) return;
        var cats = string.IsNullOrEmpty(cat) ? new[] { "servers", "dms", "friends" } : new[] { NormalizeLogCat(cat) };
        lock (_diskLock)
        {
            foreach (var c in cats)
            {
                var list = GetLogCategoryList(c);
                if (list.RemoveAll(x => (x["id"]?.GetValue<string>() ?? "") == id) > 0)
                    ScheduleLogWrite(c);
            }
        }
    }

    private void ClearLogCategoryFromDisk(string cat)
    {
        var cats = (string.IsNullOrEmpty(cat) || cat == "all") ? new[] { "servers", "dms", "friends" } : new[] { NormalizeLogCat(cat) };
        lock (_diskLock)
        {
            foreach (var c in cats)
            {
                _logsCache[c] = new List<JsonObject>();
                ScheduleLogWrite(c);
            }
        }
    }

    private JsonObject LoadAllLogsFromDisk()
    {
        var res = new JsonObject();
        foreach (var cat in new[] { "servers", "dms", "friends" })
        {
            var arr = new JsonArray();
            lock (_diskLock)
            {
                foreach (var item in GetLogCategoryList(cat).Take(250))
                    arr.Add(JsonNode.Parse(item.ToJsonString()));
            }
            res[cat] = arr;
        }
        return res;
    }

    private string LoadFontBase64()
    {
        lock (_cacheLock) { if (_cachedFontB64 != null) return _cachedFontB64; }
        var b64 = LoadFontBase64FromDisk();
        lock (_cacheLock) { _cachedFontB64 = b64; }
        return b64;
    }

    private string LoadFontBase64FromDisk()
    {
        try
        {
            var p = Path.Combine(AssetsDir, "fonts", "JetBrainsMono.woff2");
            if (!File.Exists(p)) p = Path.Combine(AssetsDir, "fonts", "JetBrainsMono.ttf");
            if (File.Exists(p)) return Convert.ToBase64String(File.ReadAllBytes(p));
        }
        catch { }
        return "";
    }

    private Task ReplyCoreAsync(JsonObject detail) =>
        _form.EvalJsAsync($"window.dispatchEvent(new CustomEvent(\"skycord-core\",{{detail:{detail.ToJsonString()}}}));");

    private Task<T> RunOnUiThreadAsync<T>(Func<T> fn)
    {
        var tcs = new TaskCompletionSource<T>();
        _form.BeginInvoke(new Action(() =>
        {
            try { tcs.TrySetResult(fn()); }
            catch (Exception ex) { tcs.TrySetException(ex); }
        }));
        return tcs.Task;
    }

    public void OpenFolder(string dir)
    {
        try { Process.Start(new ProcessStartInfo("explorer.exe", $"\"{dir}\"") { UseShellExecute = true }); }
        catch { }
    }

    private static void AtomicWrite(string path, string content)
    {
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            var tmp = path + ".tmp";
            File.WriteAllText(tmp, content, Encoding.UTF8);
            File.Move(tmp, path, true);
        }
        catch { }
    }

    public void Log(string msg)
    {
        try
        {
            lock (_logLock)
            {
                var line = $"{DateTime.Now:HH:mm:ss}  {msg}\r\n";
                File.AppendAllText(MainLogFile, line, Encoding.UTF8);
            }
        }
        catch { }
    }

    public void Shutdown()
    {
        StopMediaProc();
        StopBackgroundPolls();
        _autoUpdateTimer?.Dispose();
        _pluginWatcher?.Dispose();
        _themeWatcher?.Dispose();
        _pluginReloadTimer?.Dispose();
        _themeReloadTimer?.Dispose();

        lock (_diskLock)
        {
            _configWriteTimer?.Dispose();
            if (_pendingConfig != null) AtomicWrite(ConfigFile, _pendingConfig.ToJsonString(new JsonSerializerOptions { WriteIndented = true }));
            _foldersWriteTimer?.Dispose();
            if (_pendingFolders != null) AtomicWrite(FoldersFile, _pendingFolders.ToJsonString(new JsonSerializerOptions { WriteIndented = true }));
            foreach (var kv in _logWriteTimers) kv.Value.Dispose();
            _logWriteTimers.Clear();
            foreach (var kv in _logsCache)
            {
                var arr = new JsonArray();
                foreach (var item in kv.Value) arr.Add(JsonNode.Parse(item.ToJsonString()));
                AtomicWrite(Path.Combine(LogsDir, kv.Key + ".json"), arr.ToJsonString());
            }
        }
    }
}
