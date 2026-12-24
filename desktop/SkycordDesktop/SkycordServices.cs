using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.NetworkInformation;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

namespace SkycordDesktop;

internal sealed partial class SkycordHost
{
    private string DesktopAuthFile => Path.Combine(DataDir, "desktop-auth.bin");
    private string PairedTokensFile => Path.Combine(DataDir, "desktop-paired-tokens.bin");
    private string SyncMetaFile => Path.Combine(DataDir, "sync-meta.json");

    private string? _cachedSecret;
    private Dictionary<string, string>? _pairedTokens;
    private string? _cachedHwid;
    private JsonObject? _liveRanksCache;
    private string _lastStateJson = "";
    private long _lastEventId;

    // Two-way Cloud Sync state
    private string _cloudSyncUid = "";
    private string _syncDeviceId = "";
    private long _syncConfigAt;
    private long _syncFoldersAt;
    private long _syncLogsAt;
    private bool _cloudPullBusy;
    private bool _dirtyConfig, _dirtyFolders, _dirtyLogs;
    private readonly List<string> _dirtyRemoveLogIds = new();
    private string _dirtyClearLogCat = "";
    private System.Threading.Timer? _cloudPushTimer;
    private System.Threading.Timer? _cloudPullTimer;
    private System.Threading.Timer? _ranksPollTimer;
    private System.Threading.Timer? _eventPollTimer;

    // ---------- Hardware ID (100% identical to loader.js) & DPAPI Auth ----------
    private string GetMachineHwid()
    {
        if (!string.IsNullOrEmpty(_cachedHwid)) return _cachedHwid;
        string seed = "";
        try
        {
            using var key = Registry.LocalMachine.OpenSubKey(@"SOFTWARE\Microsoft\Cryptography");
            var mg = key?.GetValue("MachineGuid")?.ToString();
            if (!string.IsNullOrWhiteSpace(mg)) seed = mg.Trim();
        }
        catch { }

        if (string.IsNullOrEmpty(seed))
        {
            try
            {
                var macs = NetworkInterface.GetAllNetworkInterfaces()
                    .Where(ni => ni.NetworkInterfaceType != NetworkInterfaceType.Loopback)
                    .Select(ni => BitConverter.ToString(ni.GetPhysicalAddress().GetAddressBytes()).Replace('-', ':').ToLowerInvariant())
                    .Where(m => !string.IsNullOrEmpty(m) && m != "00:00:00:00:00:00")
                    .OrderBy(m => m)
                    .ToList();
                seed = Environment.MachineName + "|" + string.Join(",", macs);
            }
            catch { seed = "unknown"; }
        }

        var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes("skycord-hwid:" + seed))).ToLowerInvariant();
        _cachedHwid = hash.Substring(0, 32);
        return _cachedHwid;
    }

    private static string DpapiProtectString(string plain)
    {
        try
        {
            var enc = ProtectedData.Protect(Encoding.UTF8.GetBytes(plain), null, DataProtectionScope.CurrentUser);
            return "wdpapi:" + Convert.ToBase64String(enc);
        }
        catch { return plain; }
    }

    private static string DpapiUnprotectString(string val)
    {
        if (!val.StartsWith("wdpapi:")) return val;
        try
        {
            var dec = ProtectedData.Unprotect(Convert.FromBase64String(val.Substring(7)), null, DataProtectionScope.CurrentUser);
            return Encoding.UTF8.GetString(dec);
        }
        catch { return ""; }
    }

    private string GetDesktopSecret()
    {
        if (!string.IsNullOrEmpty(_cachedSecret)) return _cachedSecret;
        try
        {
            if (File.Exists(DesktopAuthFile))
            {
                var dec = DpapiUnprotectString(File.ReadAllText(DesktopAuthFile, Encoding.UTF8).Trim());
                if (Regex.IsMatch(dec, "^[a-f0-9]{64}$", RegexOptions.IgnoreCase))
                {
                    _cachedSecret = dec;
                    return dec;
                }
            }
        }
        catch { }
        var fresh = Convert.ToHexString(RandomNumberGenerator.GetBytes(32)).ToLowerInvariant();
        _cachedSecret = fresh;
        AtomicWrite(DesktopAuthFile, DpapiProtectString(fresh));
        return fresh;
    }

    private Dictionary<string, string> LoadPairedTokens()
    {
        if (_pairedTokens != null) return _pairedTokens;
        _pairedTokens = new Dictionary<string, string>();
        try
        {
            if (File.Exists(PairedTokensFile))
            {
                var raw = DpapiUnprotectString(File.ReadAllText(PairedTokensFile, Encoding.UTF8).Trim());
                if (JsonNode.Parse(raw) is JsonObject obj)
                    foreach (var kv in obj)
                        if (kv.Value != null) _pairedTokens[kv.Key] = kv.Value.GetValue<string>();
            }
        }
        catch { }
        return _pairedTokens;
    }

    private void SavePairedToken(string uid, string token)
    {
        var map = LoadPairedTokens();
        map[uid] = token;
        var obj = new JsonObject();
        foreach (var kv in map) obj[kv.Key] = kv.Value;
        AtomicWrite(PairedTokensFile, DpapiProtectString(obj.ToJsonString()));
    }

    private string ClientAuthTokenFor(string userId)
    {
        var uid = (userId ?? "").Trim();
        if (!Regex.IsMatch(uid, @"^\d{15,22}$")) return "";
        var paired = LoadPairedTokens();
        if (paired.TryGetValue(uid, out var tok) && !string.IsNullOrWhiteSpace(tok)) return tok;
        using var hmac = new HMACSHA256(Encoding.UTF8.GetBytes(GetDesktopSecret()));
        return Convert.ToHexString(hmac.ComputeHash(Encoding.UTF8.GetBytes("skycord-user:" + uid))).ToLowerInvariant();
    }

    private string GetPcDeviceName()
    {
        try
        {
            var hn = (Environment.MachineName ?? "").Trim();
            return string.IsNullOrEmpty(hn) ? "Skycord Desktop" : $"Skycord Desktop ({hn[..Math.Min(hn.Length, 24)]})";
        }
        catch { return "Skycord Desktop"; }
    }

    // ---------- Ranks Server URL & Polling ----------
    private JsonObject? LoadDiskRanks()
    {
        try
        {
            if (File.Exists(RanksFile))
                return JsonNode.Parse(File.ReadAllText(RanksFile, Encoding.UTF8).TrimStart('\uFEFF'))?.AsObject();
        }
        catch { }
        return null;
    }

    private static JsonObject DefaultRanksObject() => new()
    {
        ["server"] = DefaultRanksServer,
        ["ranks"] = new JsonObject
        {
            ["owner"] = new JsonObject { ["label"] = "OWNER", ["color"] = "#f0888a", ["glow"] = true, ["priority"] = 100 },
            ["dev"] = new JsonObject { ["label"] = "DEV", ["color"] = "#f2a9bc", ["glow"] = true, ["priority"] = 95 },
            ["admin"] = new JsonObject { ["label"] = "ADMIN", ["color"] = "#e8c478", ["glow"] = true, ["priority"] = 90 },
            ["premium"] = new JsonObject { ["label"] = "PREMIUM", ["color"] = "#b69cf0", ["glow"] = true, ["priority"] = 60 },
            ["supporter"] = new JsonObject { ["label"] = "SUPPORTER", ["color"] = "#80d09c", ["glow"] = false, ["priority"] = 40 },
            ["member"] = new JsonObject { ["label"] = "SKY MEMBER", ["color"] = "#9dbfea", ["glow"] = false, ["priority"] = 10 }
        },
        ["users"] = new JsonObject(),
        ["customProfiles"] = new JsonObject()
    };

    private string RanksServerUrl()
    {
        var r = LoadDiskRanks();
        var s = r?["server"]?.GetValue<string>();
        if (!string.IsNullOrWhiteSpace(s) && s.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
            return s.TrimEnd('/');
        return DefaultRanksServer;
    }

    private async Task<(bool Banned, string Reason)?> CheckHwidBanAsync()
    {
        try
        {
            var url = RanksServerUrl() + "/banned?hwid=" + Uri.EscapeDataString(GetMachineHwid());
            using var cts = new CancellationTokenSource(4000);
            var text = await _http.GetStringAsync(url, cts.Token);
            var obj = JsonNode.Parse(text)?.AsObject();
            if (obj != null && (obj["banned"]?.GetValue<bool>() ?? false))
                return (true, obj["reason"]?.GetValue<string>() ?? "");
        }
        catch { }
        return null;
    }

    private void StartBackgroundPolls()
    {
        _ranksPollTimer?.Dispose();
        _ranksPollTimer = new System.Threading.Timer(_ => { if (!_pageHidden) _ = SyncRanksAsync(true); }, null, TimeSpan.FromSeconds(4), TimeSpan.FromMinutes(3));

        _eventPollTimer?.Dispose();
        _eventPollTimer = new System.Threading.Timer(_ =>
        {
            if (!_pageHidden) { _ = PollStateAsync(); _ = PollEventAsync(); }
        }, null, TimeSpan.FromSeconds(5), TimeSpan.FromSeconds(35));
    }

    private void StopBackgroundPolls()
    {
        _ranksPollTimer?.Dispose();
        _eventPollTimer?.Dispose();
        _cloudPullTimer?.Dispose();
        _cloudPushTimer?.Dispose();
    }

    private async Task SyncRanksAsync(bool broadcast)
    {
        try
        {
            var text = await _http.GetStringAsync(RanksServerUrl() + "/ranks");
            var obj = JsonNode.Parse(text)?.AsObject();
            if (obj == null) return;
            obj["server"] = RanksServerUrl();
            obj["__synced"] = true;
            _liveRanksCache = obj;
            if (broadcast)
                await _form.EvalJsAsync($"window.__skycordRanks={obj.ToJsonString()};window.dispatchEvent(new CustomEvent(\"skycord-ranks\"));");
        }
        catch { }
    }

    private async Task PollStateAsync()
    {
        try
        {
            var text = await _http.GetStringAsync(RanksServerUrl() + "/state");
            if (text == _lastStateJson) return;
            _lastStateJson = text;
            await _form.EvalJsAsync($"window.__skycordState={text};window.dispatchEvent(new CustomEvent(\"skycord-state\",{{detail:{text}}}));");
        }
        catch { }
    }

    private async Task PollEventAsync()
    {
        try
        {
            var text = await _http.GetStringAsync(RanksServerUrl() + "/event");
            var obj = JsonNode.Parse(text)?.AsObject();
            var ev = obj?["event"]?.AsObject();
            if (ev == null) return;
            var id = ev["id"]?.GetValue<long>() ?? 0;
            if (id <= _lastEventId) return;
            _lastEventId = id;
            await _form.EvalJsAsync($"window.dispatchEvent(new CustomEvent(\"skycord-event\",{{detail:{ev.ToJsonString()}}}));");
        }
        catch { }
    }

    private async Task HandleRanksSeenAsync(string raw)
    {
        try
        {
            JsonObject? payload = null;
            try { payload = JsonNode.Parse(raw)?.AsObject(); } catch { }
            if (payload == null && Regex.IsMatch(raw, @"^\d{15,22}$"))
                payload = new JsonObject { ["userId"] = raw };
            var uid = payload?["userId"]?.GetValue<string>() ?? "";
            if (!Regex.IsMatch(uid, @"^\d{15,22}$")) return;

            payload!["authToken"] = ClientAuthTokenFor(uid);
            payload["hwid"] = GetMachineHwid();
            payload["version"] = "Desktop " + DesktopVersion + " (WebView2)";

            if (uid != _cloudSyncUid)
            {
                _cloudSyncUid = uid;
                _ = Task.Run(async () =>
                {
                    await Task.Delay(1200);
                    await PullCloudSyncAsync(uid, seedIfEmpty: true);
                });
                _cloudPullTimer?.Dispose();
                _cloudPullTimer = new System.Threading.Timer(_ =>
                {
                    if (!_pageHidden && !string.IsNullOrEmpty(_cloudSyncUid))
                        _ = PullCloudSyncAsync(_cloudSyncUid, seedIfEmpty: false);
                }, null, TimeSpan.FromSeconds(20), TimeSpan.FromSeconds(20));
            }

            using var content = new StringContent(payload.ToJsonString(), Encoding.UTF8, "application/json");
            using var res = await _http.PostAsync(RanksServerUrl() + "/seen", content);
            if (!res.IsSuccessStatusCode) return;
            var body = await res.Content.ReadAsStringAsync();
            var d = JsonNode.Parse(body)?.AsObject();
            var cc = d?["country"]?.GetValue<string>() ?? "";
            if (Regex.IsMatch(cc, "^[A-Z]{2}$"))
            {
                await _form.EvalJsAsync($"window.__skycordRanks=window.__skycordRanks||{{}};window.__skycordRanks.countries=Object.assign({{}},window.__skycordRanks.countries||{{}},{{{JsonSerializer.Serialize(uid)}:{JsonSerializer.Serialize(cc)}}});window.dispatchEvent(new CustomEvent(\"skycord-ranks\"));");
            }
        }
        catch { }
    }

    // ---------- Worker Proxies (Profile, Handle, Chess, Social, Vote, Join) ----------
    private async Task PostWorkerJsonSimpleAsync(string path, string rawJson)
    {
        try
        {
            using var content = new StringContent(rawJson, Encoding.UTF8, "application/json");
            await _http.PostAsync(RanksServerUrl() + path, content);
        }
        catch { }
    }

    private async Task HandleProfileSaveAsync(string raw)
    {
        var p = JsonNode.Parse(raw)?.AsObject();
        if (p == null) return;
        var reqId = p["reqId"]?.GetValue<string>() ?? "";
        var uid = p["userId"]?.GetValue<string>() ?? "";
        if (Regex.IsMatch(uid, @"^\d{15,22}$")) p["authToken"] = ClientAuthTokenFor(uid);

        try
        {
            using var content = new StringContent(p.ToJsonString(), Encoding.UTF8, "application/json");
            using var res = await _http.PostAsync(RanksServerUrl() + "/profile/save", content);
            var text = await res.Content.ReadAsStringAsync();
            var d = JsonNode.Parse(text)?.AsObject() ?? new JsonObject();
            if (res.IsSuccessStatusCode && (d["ok"]?.GetValue<bool>() ?? false))
            {
                if (d["customProfiles"] != null)
                {
                    await _form.EvalJsAsync($"window.__skycordRanks=Object.assign({{}},window.__skycordRanks||{{}},{{customProfiles:{d["customProfiles"]!.ToJsonString()}}});window.dispatchEvent(new CustomEvent(\"skycord-ranks\"));");
                }
                await _form.EvalJsAsync($"window.dispatchEvent(new CustomEvent(\"skycord-profile-save-res\",{{detail:{new JsonObject { ["reqId"] = reqId, ["ok"] = true, ["profile"] = d["profile"] != null ? JsonNode.Parse(d["profile"]!.ToJsonString()) : null }.ToJsonString()}}}));");
            }
            else
            {
                var err = (int)res.StatusCode == 403
                    ? "Account is bound to another Skycord install. Use Link Mobile -> Enter 6-Digit Code to link this PC."
                    : (d["error"]?.GetValue<string>() ?? ("HTTP " + (int)res.StatusCode));
                await _form.EvalJsAsync($"window.dispatchEvent(new CustomEvent(\"skycord-profile-save-res\",{{detail:{new JsonObject { ["reqId"] = reqId, ["ok"] = false, ["status"] = (int)res.StatusCode, ["error"] = err }.ToJsonString()}}}));");
            }
        }
        catch (Exception ex)
        {
            await _form.EvalJsAsync($"window.dispatchEvent(new CustomEvent(\"skycord-profile-save-res\",{{detail:{new JsonObject { ["reqId"] = reqId, ["ok"] = false, ["error"] = ex.Message }.ToJsonString()}}}));");
        }
    }

    private async Task HandleHandleCheckAsync(string raw)
    {
        var p = JsonNode.Parse(raw)?.AsObject();
        if (p == null) return;
        var reqId = p["reqId"]?.GetValue<string>() ?? "";
        var handle = p["handle"]?.GetValue<string>() ?? "";
        var uid = p["userId"]?.GetValue<string>() ?? "";
        try
        {
            var url = RanksServerUrl() + "/handle/check?handle=" + Uri.EscapeDataString(handle) + "&userId=" + Uri.EscapeDataString(uid);
            using var res = await _http.GetAsync(url);
            var text = await res.Content.ReadAsStringAsync();
            var d = JsonNode.Parse(text)?.AsObject() ?? new JsonObject();
            d["reqId"] = reqId;
            d["ok"] = res.IsSuccessStatusCode;
            d["status"] = (int)res.StatusCode;
            await _form.EvalJsAsync($"window.dispatchEvent(new CustomEvent(\"skycord-handle-check-res\",{{detail:{d.ToJsonString()}}}));");
        }
        catch (Exception ex)
        {
            await _form.EvalJsAsync($"window.dispatchEvent(new CustomEvent(\"skycord-handle-check-res\",{{detail:{new JsonObject { ["reqId"] = reqId, ["ok"] = false, ["error"] = ex.Message }.ToJsonString()}}}));");
        }
    }

    private async Task HandleWorkerProxyAsync(string eventName, string prefix, string raw)
    {
        var p = JsonNode.Parse(raw)?.AsObject();
        if (p == null) return;
        var reqId = p["reqId"]?.GetValue<string>() ?? "";
        var path = p["path"]?.GetValue<string>() ?? "";
        var method = (p["method"]?.GetValue<string>() ?? "GET").ToUpperInvariant() == "POST" ? "POST" : "GET";
        if (!path.StartsWith(prefix, StringComparison.Ordinal))
        {
            await _form.EvalJsAsync($"window.dispatchEvent(new CustomEvent({JsonSerializer.Serialize(eventName)},{{detail:{new JsonObject { ["reqId"] = reqId, ["ok"] = false, ["error"] = "Invalid path" }.ToJsonString()}}}));");
            return;
        }
        try
        {
            HttpResponseMessage res;
            if (method == "POST")
            {
                var body = p["body"] is JsonObject bo ? (JsonNode.Parse(bo.ToJsonString())?.AsObject() ?? new JsonObject()) : new JsonObject();
                var uid = body["userId"]?.GetValue<string>() ?? "";
                if (Regex.IsMatch(uid, @"^\d{15,22}$")) body["authToken"] = ClientAuthTokenFor(uid);
                using var content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json");
                res = await _http.PostAsync(RanksServerUrl() + path, content);
            }
            else
            {
                res = await _http.GetAsync(RanksServerUrl() + path);
            }
            using (res)
            {
                var text = await res.Content.ReadAsStringAsync();
                var data = JsonNode.Parse(text)?.AsObject() ?? new JsonObject();
                bool ok = res.IsSuccessStatusCode && (data["ok"]?.GetValue<bool>() ?? true);
                var detail = new JsonObject
                {
                    ["reqId"] = reqId,
                    ["ok"] = ok,
                    ["status"] = (int)res.StatusCode,
                    ["data"] = data,
                    ["error"] = data["error"]?.GetValue<string>() ?? (res.IsSuccessStatusCode ? "" : ("HTTP " + (int)res.StatusCode))
                };
                await _form.EvalJsAsync($"window.dispatchEvent(new CustomEvent({JsonSerializer.Serialize(eventName)},{{detail:{detail.ToJsonString()}}}));");
            }
        }
        catch (Exception ex)
        {
            await _form.EvalJsAsync($"window.dispatchEvent(new CustomEvent({JsonSerializer.Serialize(eventName)},{{detail:{new JsonObject { ["reqId"] = reqId, ["ok"] = false, ["error"] = ex.Message }.ToJsonString()}}}));");
        }
    }

    // ---------- Google Translate (CORS-free native HttpClient) ----------
    private async Task HandleTranslateAsync(string raw)
    {
        var p = JsonNode.Parse(raw)?.AsObject();
        if (p == null) return;
        var reqId = p["reqId"]?.GetValue<string>() ?? "";
        Task Emit(JsonObject o)
        {
            o["reqId"] = reqId;
            return _form.EvalJsAsync($"window.dispatchEvent(new CustomEvent(\"skycord-translate-res\",{{detail:{o.ToJsonString()}}}));");
        }

        if (p["ping"]?.GetValue<bool>() ?? false) { await Emit(new JsonObject { ["ok"] = true, ["pong"] = true }); return; }
        var q = p["q"]?.GetValue<string>() ?? "";
        var sl = Regex.Replace((p["sl"]?.GetValue<string>() ?? "auto").ToLowerInvariant(), @"[^a-z-]", "");
        var tl = Regex.Replace((p["tl"]?.GetValue<string>() ?? "en").ToLowerInvariant(), @"[^a-z-]", "");
        if (string.IsNullOrEmpty(sl)) sl = "auto";
        if (string.IsNullOrEmpty(tl)) tl = "en";
        bool detectOnly = p["detectOnly"]?.GetValue<bool>() ?? false;
        if (string.IsNullOrEmpty(q)) { await Emit(new JsonObject { ["ok"] = false, ["error"] = "Empty" }); return; }

        async Task<JsonObject?> TrySingle(string client)
        {
            try
            {
                var url = $"https://translate.googleapis.com/translate_a/single?client={Uri.EscapeDataString(client)}&sl={Uri.EscapeDataString(sl)}&tl={Uri.EscapeDataString(tl)}&dt=t&q={Uri.EscapeDataString(q)}";
                using var cts = new CancellationTokenSource(3200);
                var json = await _http.GetStringAsync(url, cts.Token);
                var arr = JsonNode.Parse(json)?.AsArray();
                if (arr != null && arr.Count > 0 && arr[0] is JsonArray segs)
                {
                    var sb = new StringBuilder();
                    foreach (var s in segs)
                        if (s is JsonArray sa && sa.Count > 0) sb.Append(sa[0]?.GetValue<string>() ?? "");
                    var text = sb.ToString();
                    var det = (arr.Count > 2 ? arr[2]?.GetValue<string>() : null) ?? sl;
                    if (!string.IsNullOrEmpty(text) || detectOnly)
                        return new JsonObject { ["ok"] = true, ["text"] = string.IsNullOrEmpty(text) ? q : text, ["detectedSrc"] = det, ["engine"] = "google-" + client };
                }
            }
            catch { }
            return null;
        }

        var res = await TrySingle("dict-chrome-ex") ?? await TrySingle("gtx");
        if (res != null) { await Emit(res); return; }

        try
        {
            var url = $"https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl={Uri.EscapeDataString(sl)}&tl={Uri.EscapeDataString(tl)}&q={Uri.EscapeDataString(q)}";
            using var cts = new CancellationTokenSource(2600);
            var json = await _http.GetStringAsync(url, cts.Token);
            var arr = JsonNode.Parse(json)?.AsArray();
            if (arr != null && arr.Count > 0)
            {
                string text = "";
                string det = sl;
                if (arr[0] is JsonValue) text = string.Concat(arr.Select(x => x?.GetValue<string>() ?? ""));
                else if (arr[0] is JsonArray a0 && a0.Count > 0)
                {
                    text = a0[0]?.GetValue<string>() ?? "";
                    if (a0.Count > 1 && a0[1] != null) det = a0[1]!.GetValue<string>();
                }
                if (!string.IsNullOrEmpty(text))
                {
                    await Emit(new JsonObject { ["ok"] = true, ["text"] = text, ["detectedSrc"] = det, ["engine"] = "google-c5" });
                    return;
                }
            }
        }
        catch { }

        await Emit(new JsonObject { ["ok"] = false, ["error"] = "Translation unavailable" });
    }

    // ---------- Rich Presence Native File / GIF Uploader ----------
    private async Task HandleRpcUploadAsync(string raw)
    {
        var p = JsonNode.Parse(raw)?.AsObject();
        var reqId = p?["reqId"]?.GetValue<string>() ?? "";
        Task Emit(JsonObject o)
        {
            o["reqId"] = reqId;
            return _form.EvalJsAsync($"window.dispatchEvent(new CustomEvent(\"skycord-rpc-upload-res\",{{detail:{o.ToJsonString()}}}));");
        }

        await Emit(new JsonObject { ["ack"] = true });

        var filePath = await RunOnUiThreadAsync(() =>
        {
            using var dlg = new OpenFileDialog
            {
                Title = "Choose Image or GIF for Rich Presence",
                Filter = "Images & GIFs (*.png;*.jpg;*.jpeg;*.gif;*.webp)|*.png;*.jpg;*.jpeg;*.gif;*.webp"
            };
            return dlg.ShowDialog(_form) == DialogResult.OK ? dlg.FileName : null;
        });

        if (string.IsNullOrEmpty(filePath) || !File.Exists(filePath))
        {
            await Emit(new JsonObject { ["ok"] = false, ["canceled"] = true });
            return;
        }

        try
        {
            var bytes = await File.ReadAllBytesAsync(filePath);
            if (bytes.Length > 20 * 1024 * 1024) { await Emit(new JsonObject { ["ok"] = false, ["error"] = "File too large (max 20 MB)" }); return; }
            var fileName = Path.GetFileName(filePath);
            var ext = Path.GetExtension(fileName).ToLowerInvariant();
            var mime = ext switch { ".gif" => "image/gif", ".webp" => "image/webp", ".jpg" or ".jpeg" => "image/jpeg", _ => "image/png" };
            var preview = bytes.Length <= 8 * 1024 * 1024 ? ("data:" + mime + ";base64," + Convert.ToBase64String(bytes)) : "";

            string hostedUrl = "";
            string lastErr = "";

            if (bytes.Length <= 10 * 1024 * 1024)
            {
                try
                {
                    using var bc = new ByteArrayContent(bytes);
                    bc.Headers.ContentType = new MediaTypeHeaderValue(mime);
                    using var r = await _http.PostAsync(RanksServerUrl() + "/rpc/upload", bc);
                    var j = JsonNode.Parse(await r.Content.ReadAsStringAsync())?.AsObject();
                    if (r.IsSuccessStatusCode && j != null && (j["ok"]?.GetValue<bool>() ?? false))
                        hostedUrl = j["url"]?.GetValue<string>() ?? "";
                    else
                        lastErr = j?["error"]?.GetValue<string>() ?? ("HTTP " + (int)r.StatusCode);
                }
                catch (Exception ex) { lastErr = ex.Message; }
            }

            if (string.IsNullOrEmpty(hostedUrl))
            {
                try
                {
                    using var form = new MultipartFormDataContent();
                    var fc = new ByteArrayContent(bytes);
                    fc.Headers.ContentType = new MediaTypeHeaderValue(mime);
                    form.Add(fc, "file", fileName);
                    using var r = await _http.PostAsync("https://tmpfiles.org/api/v1/upload", form);
                    var j = JsonNode.Parse(await r.Content.ReadAsStringAsync())?.AsObject();
                    var u = j?["data"]?["url"]?.GetValue<string>() ?? "";
                    if (!string.IsNullOrEmpty(u))
                        hostedUrl = Regex.Replace(u, "^http://", "https://", RegexOptions.IgnoreCase).Replace("tmpfiles.org/", "tmpfiles.org/dl/");
                }
                catch (Exception ex) { lastErr = string.IsNullOrEmpty(lastErr) ? ex.Message : lastErr; }
            }

            if (!string.IsNullOrEmpty(hostedUrl))
                await Emit(new JsonObject { ["ok"] = true, ["url"] = hostedUrl, ["fileName"] = fileName, ["previewDataUrl"] = preview });
            else
                await Emit(new JsonObject { ["ok"] = false, ["error"] = "Upload failed: " + lastErr });
        }
        catch (Exception ex)
        {
            await Emit(new JsonObject { ["ok"] = false, ["error"] = ex.Message });
        }
    }

    // ---------- Two-Way Cloud Sync (PC <-> Mobile) ----------
    private void InitSyncMeta()
    {
        try
        {
            if (File.Exists(SyncMetaFile) && JsonNode.Parse(File.ReadAllText(SyncMetaFile)) is JsonObject o)
            {
                _syncDeviceId = o["deviceId"]?.GetValue<string>() ?? "";
                _syncConfigAt = o["configAt"]?.GetValue<long>() ?? 0;
                _syncFoldersAt = o["foldersAt"]?.GetValue<long>() ?? 0;
                _syncLogsAt = o["logsAt"]?.GetValue<long>() ?? 0;
            }
        }
        catch { }
        if (string.IsNullOrEmpty(_syncDeviceId))
        {
            _syncDeviceId = "pc_" + Convert.ToHexString(RandomNumberGenerator.GetBytes(8)).ToLowerInvariant();
            SaveSyncMeta();
        }
    }

    private void SaveSyncMeta()
    {
        var obj = new JsonObject
        {
            ["deviceId"] = _syncDeviceId,
            ["configAt"] = _syncConfigAt,
            ["foldersAt"] = _syncFoldersAt,
            ["logsAt"] = _syncLogsAt
        };
        AtomicWrite(SyncMetaFile, obj.ToJsonString());
    }

    private void ScheduleCloudSyncPush(bool config = false, bool folders = false, bool logs = false, string? removeLogId = null, string? clearLogCat = null)
    {
        if (string.IsNullOrEmpty(_cloudSyncUid)) return;
        lock (_diskLock)
        {
            if (config) _dirtyConfig = true;
            if (folders) _dirtyFolders = true;
            if (logs) _dirtyLogs = true;
            if (!string.IsNullOrEmpty(removeLogId)) { _dirtyLogs = true; _dirtyRemoveLogIds.Add(removeLogId); }
            if (!string.IsNullOrEmpty(clearLogCat)) { _dirtyLogs = true; _dirtyClearLogCat = clearLogCat; }
            _cloudPushTimer?.Dispose();
            _cloudPushTimer = new System.Threading.Timer(_ =>
            {
                bool c, f, l;
                List<string> rm;
                string clr;
                lock (_diskLock)
                {
                    c = _dirtyConfig; f = _dirtyFolders; l = _dirtyLogs;
                    rm = _dirtyRemoveLogIds.ToList();
                    clr = _dirtyClearLogCat;
                    _dirtyConfig = _dirtyFolders = _dirtyLogs = false;
                    _dirtyRemoveLogIds.Clear();
                    _dirtyClearLogCat = "";
                }
                if (c || f || l) _ = PushCloudSyncNowAsync(_cloudSyncUid, c, f, l, rm, clr);
            }, null, 1200, Timeout.Infinite);
        }
    }

    private async Task<bool> PushCloudSyncNowAsync(string uid, bool sendConfig, bool sendFolders, bool sendLogs, List<string>? removeLogIds = null, string? clearLogCat = null)
    {
        if (!Regex.IsMatch(uid, @"^\d{15,22}$")) return false;
        var tok = ClientAuthTokenFor(uid);
        if (string.IsNullOrEmpty(tok)) return false;

        var payload = new JsonObject
        {
            ["userId"] = uid,
            ["authToken"] = tok,
            ["deviceId"] = _syncDeviceId,
            ["deviceName"] = GetPcDeviceName(),
            ["platform"] = "windows",
            ["isMobile"] = false
        };
        if (sendConfig) { var cfg = LoadDiskConfig(); if (cfg != null) payload["config"] = cfg; }
        if (sendFolders) { var fld = LoadDiskFolders(); if (fld != null) payload["folders"] = fld; }
        if (sendLogs) payload["logs"] = LoadAllLogsFromDisk();
        if (removeLogIds != null && removeLogIds.Count > 0)
        {
            var a = new JsonArray();
            foreach (var id in removeLogIds.Take(100)) a.Add(id);
            payload["removeLogIds"] = a;
        }
        if (!string.IsNullOrEmpty(clearLogCat)) payload["clearLogCat"] = clearLogCat;

        try
        {
            using var content = new StringContent(payload.ToJsonString(), Encoding.UTF8, "application/json");
            using var res = await _http.PostAsync(RanksServerUrl() + "/sync/push", content);
            if (!res.IsSuccessStatusCode) return false;
            var d = JsonNode.Parse(await res.Content.ReadAsStringAsync())?.AsObject();
            if (d != null && (d["ok"]?.GetValue<bool>() ?? false))
            {
                if (sendConfig && d["configAt"] != null) _syncConfigAt = Math.Max(_syncConfigAt, d["configAt"]!.GetValue<long>());
                if (sendFolders && d["foldersAt"] != null) _syncFoldersAt = Math.Max(_syncFoldersAt, d["foldersAt"]!.GetValue<long>());
                if (sendLogs && d["logsAt"] != null) _syncLogsAt = Math.Max(_syncLogsAt, d["logsAt"]!.GetValue<long>());
                SaveSyncMeta();
                return true;
            }
        }
        catch { }
        return false;
    }

    private async Task PullCloudSyncAsync(string uid, bool seedIfEmpty)
    {
        if (_cloudPullBusy || !Regex.IsMatch(uid, @"^\d{15,22}$")) return;
        var tok = ClientAuthTokenFor(uid);
        if (string.IsNullOrEmpty(tok)) return;
        _cloudPullBusy = true;
        try
        {
            var req = new JsonObject { ["userId"] = uid, ["authToken"] = tok };
            using var content = new StringContent(req.ToJsonString(), Encoding.UTF8, "application/json");
            using var res = await _http.PostAsync(RanksServerUrl() + "/sync/pull", content);
            if (!res.IsSuccessStatusCode) return;
            var d = JsonNode.Parse(await res.Content.ReadAsStringAsync())?.AsObject();
            if (d == null || !(d["ok"]?.GetValue<bool>() ?? false)) return;

            long upd = d["updatedAt"]?.GetValue<long>() ?? 0;
            if (seedIfEmpty && (upd == 0 || (d["folders"] == null && d["config"] == null)))
            {
                await PushCloudSyncNowAsync(uid, d["config"] == null, d["folders"] == null, upd == 0);
                if (upd == 0) return;
            }

            bool foldersChanged = false, configChanged = false, logsChanged = false;
            long rFoldersAt = d["foldersAt"]?.GetValue<long>() ?? 0;
            long rConfigAt = d["configAt"]?.GetValue<long>() ?? 0;
            long rLogsAt = d["logsAt"]?.GetValue<long>() ?? 0;

            if (d["folders"] != null && rFoldersAt > _syncFoldersAt && (d["foldersBy"]?.GetValue<string>() ?? "") != _syncDeviceId)
            {
                SaveDiskFolders(JsonNode.Parse(d["folders"]!.ToJsonString())!);
                _syncFoldersAt = rFoldersAt;
                foldersChanged = true;
            }
            else if (rFoldersAt > _syncFoldersAt) _syncFoldersAt = rFoldersAt;

            JsonObject? mergedCfg = null;
            if (d["config"] is JsonObject rc && rConfigAt > _syncConfigAt && (d["configBy"]?.GetValue<string>() ?? "") != _syncDeviceId)
            {
                mergedCfg = MergeRemoteConfigIntoDisk(rc);
                _syncConfigAt = rConfigAt;
                configChanged = true;
            }
            else if (rConfigAt > _syncConfigAt) _syncConfigAt = rConfigAt;

            var deletedIds = d["deletedLogIds"] is JsonArray da ? da.Select(x => x?.GetValue<string>() ?? "").Where(x => x != "").ToHashSet() : new HashSet<string>();
            var clearedAt = d["clearedLogAt"] as JsonObject ?? new JsonObject();
            if (rLogsAt > _syncLogsAt && (d["logsBy"]?.GetValue<string>() ?? "") != _syncDeviceId)
            {
                var rLogs = d["logs"] as JsonObject;
                lock (_diskLock)
                {
                    foreach (var cat in new[] { "servers", "dms", "friends" })
                    {
                        var cur = GetLogCategoryList(cat);
                        int before = cur.Count;
                        long minTs = clearedAt[cat]?.GetValue<long>() ?? 0;
                        if (deletedIds.Count > 0 || minTs > 0)
                        {
                            cur.RemoveAll(x =>
                            {
                                var id = x["id"]?.GetValue<string>() ?? "";
                                if (deletedIds.Contains(id)) return true;
                                long ts = x["deleted"]?.GetValue<long>() ?? x["ts"]?.GetValue<long>() ?? 0;
                                return minTs > 0 && ts > 0 && ts < minTs;
                            });
                        }
                        bool changed = cur.Count != before;
                        if (rLogs?[cat] is JsonArray inc)
                        {
                            var have = cur.Select(x => x["id"]?.GetValue<string>() ?? "").ToHashSet();
                            foreach (var item in inc.OfType<JsonObject>())
                            {
                                var id = item["id"]?.GetValue<string>() ?? "";
                                if (string.IsNullOrEmpty(id) || deletedIds.Contains(id) || have.Contains(id)) continue;
                                cur.Insert(0, JsonNode.Parse(item.ToJsonString())!.AsObject());
                                have.Add(id);
                                changed = true;
                            }
                        }
                        if (changed)
                        {
                            if (cur.Count > 2500) cur.RemoveRange(2500, cur.Count - 2500);
                            ScheduleLogWrite(cat);
                            logsChanged = true;
                        }
                    }
                }
                _syncLogsAt = rLogsAt;
            }
            else if (rLogsAt > _syncLogsAt) _syncLogsAt = rLogsAt;

            SaveSyncMeta();

            if (foldersChanged || configChanged || logsChanged)
            {
                var diskLogs = LoadAllLogsFromDisk();
                var diskFolders = LoadDiskFolders();
                var diskConfig = mergedCfg ?? LoadDiskConfig();
                var delArr = new JsonArray();
                foreach (var id in deletedIds) delArr.Add(id);

                var detail = new JsonObject
                {
                    ["folders"] = diskFolders != null ? JsonNode.Parse(diskFolders.ToJsonString()) : null,
                    ["config"] = configChanged && diskConfig != null ? JsonNode.Parse(diskConfig.ToJsonString()) : null,
                    ["logs"] = JsonNode.Parse(diskLogs.ToJsonString()),
                    ["deletedLogIds"] = delArr,
                    ["clearedLogAt"] = JsonNode.Parse(clearedAt.ToJsonString()),
                    ["foldersChanged"] = foldersChanged,
                    ["configChanged"] = configChanged,
                    ["logsChanged"] = logsChanged
                };

                var js = new StringBuilder();
                if (logsChanged) js.Append("window.__skycordDiskLogs=").Append(diskLogs.ToJsonString()).Append(';');
                if (foldersChanged && diskFolders != null) js.Append("window.__skycordDiskFolders=").Append(diskFolders.ToJsonString()).Append(';');
                if (configChanged && diskConfig != null) js.Append("window.__skycordDiskConfig=").Append(diskConfig.ToJsonString()).Append(';');
                js.Append("window.dispatchEvent(new CustomEvent(\"skycord-cloud-sync\",{detail:").Append(detail.ToJsonString()).Append("}));");
                await _form.EvalJsAsync(js.ToString());
            }
        }
        catch { }
        finally { _cloudPullBusy = false; }
    }

    private JsonObject MergeRemoteConfigIntoDisk(JsonObject remote)
    {
        var local = LoadDiskConfig() as JsonObject ?? new JsonObject();
        var lEn = local["enabled"] as JsonObject ?? new JsonObject();
        var rEn = remote["enabled"] as JsonObject ?? new JsonObject();
        var nextEn = JsonNode.Parse(lEn.ToJsonString())!.AsObject();
        foreach (var kv in rEn)
        {
            if (kv.Key == "spotify" && lEn["spotify"] != null) continue;
            nextEn[kv.Key] = kv.Value != null ? JsonNode.Parse(kv.Value.ToJsonString()) : null;
        }
        local["enabled"] = nextEn;

        var lSet = local["settings"] as JsonObject ?? new JsonObject();
        var rSet = remote["settings"] as JsonObject ?? new JsonObject();
        var nextSet = JsonNode.Parse(lSet.ToJsonString())!.AsObject();
        foreach (var kv in rSet)
        {
            if (kv.Key is "passcode-lock" or "spotify") continue;
            nextSet[kv.Key] = kv.Value != null ? JsonNode.Parse(kv.Value.ToJsonString()) : null;
        }
        local["settings"] = nextSet;

        if (remote["themes"] is JsonArray rt) local["themes"] = JsonNode.Parse(rt.ToJsonString());
        if (remote["favorites"] is JsonArray rf) local["favorites"] = JsonNode.Parse(rf.ToJsonString());
        SaveDiskConfig(local);
        return local;
    }

    private async Task HandlePairCreateAsync(string raw)
    {
        var p = JsonNode.Parse(raw)?.AsObject() ?? new JsonObject();
        var reqId = p["reqId"]?.GetValue<string>() ?? "";
        var uid = (p["userId"]?.GetValue<string>() ?? _cloudSyncUid).Trim();
        Task Emit(JsonObject o)
        {
            o["reqId"] = reqId;
            o["currentDeviceId"] = _syncDeviceId;
            return _form.EvalJsAsync($"window.dispatchEvent(new CustomEvent(\"skycord-pair-res\",{{detail:{o.ToJsonString()}}}));");
        }
        if (!Regex.IsMatch(uid, @"^\d{15,22}$")) { await Emit(new JsonObject { ["ok"] = false, ["error"] = "Sign in to Discord first" }); return; }
        _cloudSyncUid = uid;
        try
        {
            await PullCloudSyncAsync(uid, seedIfEmpty: true);
            await PushCloudSyncNowAsync(uid, true, true, true);
            var req = new JsonObject { ["userId"] = uid, ["authToken"] = ClientAuthTokenFor(uid) };
            using var content = new StringContent(req.ToJsonString(), Encoding.UTF8, "application/json");
            using var res = await _http.PostAsync(RanksServerUrl() + "/sync/pair-create", content);
            var d = JsonNode.Parse(await res.Content.ReadAsStringAsync())?.AsObject() ?? new JsonObject();
            d["ok"] = res.IsSuccessStatusCode && (d["ok"]?.GetValue<bool>() ?? false);
            await Emit(d);
        }
        catch (Exception ex) { await Emit(new JsonObject { ["ok"] = false, ["error"] = ex.Message }); }
    }

    private async Task HandlePairClaimAsync(string raw)
    {
        var p = JsonNode.Parse(raw)?.AsObject() ?? new JsonObject();
        var reqId = p["reqId"]?.GetValue<string>() ?? "";
        var code = Regex.Replace(p["code"]?.GetValue<string>() ?? "", @"\D", "");
        var uid = (p["userId"]?.GetValue<string>() ?? _cloudSyncUid).Trim();
        Task Emit(JsonObject o)
        {
            o["reqId"] = reqId;
            return _form.EvalJsAsync($"window.dispatchEvent(new CustomEvent(\"skycord-pair-claim-res\",{{detail:{o.ToJsonString()}}}));");
        }
        if (code.Length != 6) { await Emit(new JsonObject { ["ok"] = false, ["error"] = "Enter the 6-digit code" }); return; }
        try
        {
            var req = new JsonObject
            {
                ["code"] = code,
                ["deviceId"] = _syncDeviceId,
                ["deviceName"] = GetPcDeviceName(),
                ["platform"] = "windows"
            };
            if (Regex.IsMatch(uid, @"^\d{15,22}$")) req["userId"] = uid;
            using var content = new StringContent(req.ToJsonString(), Encoding.UTF8, "application/json");
            using var res = await _http.PostAsync(RanksServerUrl() + "/sync/pair-claim", content);
            var d = JsonNode.Parse(await res.Content.ReadAsStringAsync())?.AsObject() ?? new JsonObject();
            if (res.IsSuccessStatusCode && (d["ok"]?.GetValue<bool>() ?? false))
            {
                var claimedUid = d["userId"]?.GetValue<string>() ?? "";
                var claimedTok = d["authToken"]?.GetValue<string>() ?? "";
                if (!string.IsNullOrEmpty(claimedUid) && !string.IsNullOrEmpty(claimedTok))
                {
                    SavePairedToken(claimedUid, claimedTok);
                    _cloudSyncUid = claimedUid;
                    _syncConfigAt = _syncFoldersAt = _syncLogsAt = 0;
                    await PullCloudSyncAsync(claimedUid, seedIfEmpty: false);
                }
                await Emit(new JsonObject { ["ok"] = true, ["userId"] = claimedUid });
            }
            else
            {
                await Emit(new JsonObject { ["ok"] = false, ["error"] = d["error"]?.GetValue<string>() ?? ("HTTP " + (int)res.StatusCode) });
            }
        }
        catch (Exception ex) { await Emit(new JsonObject { ["ok"] = false, ["error"] = ex.Message }); }
    }

    private async Task HandleSyncDevicesAsync(string raw)
    {
        var p = JsonNode.Parse(raw)?.AsObject() ?? new JsonObject();
        var reqId = p["reqId"]?.GetValue<string>() ?? "";
        var uid = (p["userId"]?.GetValue<string>() ?? _cloudSyncUid).Trim();
        Task Emit(JsonObject o)
        {
            o["reqId"] = reqId;
            o["currentDeviceId"] = _syncDeviceId;
            return _form.EvalJsAsync($"window.dispatchEvent(new CustomEvent(\"skycord-sync-devices-res\",{{detail:{o.ToJsonString()}}}));");
        }
        if (!Regex.IsMatch(uid, @"^\d{15,22}$")) { await Emit(new JsonObject { ["ok"] = false, ["devices"] = new JsonArray() }); return; }
        try
        {
            var req = new JsonObject { ["userId"] = uid, ["authToken"] = ClientAuthTokenFor(uid) };
            var rm = p["removeDeviceId"]?.GetValue<string>();
            if (!string.IsNullOrEmpty(rm)) req["removeDeviceId"] = rm;
            using var content = new StringContent(req.ToJsonString(), Encoding.UTF8, "application/json");
            using var res = await _http.PostAsync(RanksServerUrl() + "/sync/devices", content);
            var d = JsonNode.Parse(await res.Content.ReadAsStringAsync())?.AsObject() ?? new JsonObject();
            d["ok"] = res.IsSuccessStatusCode && (d["ok"]?.GetValue<bool>() ?? false);
            await Emit(d);
        }
        catch (Exception ex) { await Emit(new JsonObject { ["ok"] = false, ["error"] = ex.Message, ["devices"] = new JsonArray() }); }
    }
}
