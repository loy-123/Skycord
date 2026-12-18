# Skycord media helper (started by loader.js only while the "Spotify Controls" plugin is on).
# Talks to the Windows media controls (the same ones behind the volume flyout) for the Spotify desktop app.
#  - every second it prints one JSON line with the current song / state to stdout
#  - commands arrive as small files "media-*.cmd" in -CmdDir (toggle | next | prev | seek:<milliseconds> | shuffle:on|off | repeat:none|track|list | volume:0-100 | mute:on|off)
# No network access. It exits by itself when Discord closes.

param([string]$CmdDir, [int]$ParentPid = 0)

$ErrorActionPreference = "SilentlyContinue"
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.IInputStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime]
$null = [Windows.Media.MediaPlaybackAutoRepeatMode, Windows.Media, ContentType = WindowsRuntime]
# PowerShell cannot cast the COM object to IInputStream itself, so call AsStreamForRead through reflection
$script:asStreamForRead = [System.IO.WindowsRuntimeStreamExtensions].GetMethod('AsStreamForRead', [Type[]]@([Windows.Storage.Streams.IInputStream]))

# --- await helper for WinRT async operations (works in Windows PowerShell 5.1) ---
# --- Spotify volume through the Windows audio mixer (the per-app slider in the volume flyout) ---
# Windows media controls have no volume, so a tiny C# helper talks to the Core Audio sessions of Spotify.exe.
$volCode = @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;

public static class BlxVol
{
    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    private class MMDeviceEnumerator { }

    [ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDeviceCollection
    {
        [PreserveSig] int GetCount(out uint count);
        [PreserveSig] int Item(uint index, out IMMDevice device);
    }

    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDeviceEnumerator
    {
        [PreserveSig] int EnumAudioEndpoints(int dataFlow, int stateMask, out IMMDeviceCollection devices);
        [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice device);
        [PreserveSig] int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string id, out IMMDevice device);
        [PreserveSig] int RegisterEndpointNotificationCallback(IntPtr client);
        [PreserveSig] int UnregisterEndpointNotificationCallback(IntPtr client);
    }

    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDevice
    {
        [PreserveSig] int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
        [PreserveSig] int OpenPropertyStore(int access, out IntPtr properties);
        [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
        [PreserveSig] int GetState(out int state);
    }

    [ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioSessionManager2
    {
        [PreserveSig] int GetAudioSessionControl(IntPtr audioSessionGuid, int streamFlags, out IAudioSessionControl sessionControl);
        [PreserveSig] int GetSimpleAudioVolume(IntPtr audioSessionGuid, int streamFlags, out ISimpleAudioVolume audioVolume);
        [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator sessionEnum);
        [PreserveSig] int RegisterSessionNotification(IntPtr notification);
        [PreserveSig] int UnregisterSessionNotification(IntPtr notification);
        [PreserveSig] int RegisterDuckNotification([MarshalAs(UnmanagedType.LPWStr)] string sessionId, IntPtr notification);
        [PreserveSig] int UnregisterDuckNotification(IntPtr notification);
    }

    [ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioSessionEnumerator
    {
        [PreserveSig] int GetCount(out int count);
        [PreserveSig] int GetSession(int index, out IAudioSessionControl session);
    }

    [ComImport, Guid("F4B1A599-7266-4319-A8CA-E70ACB11E8CD"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioSessionControl
    {
        [PreserveSig] int GetState(out int state);
        [PreserveSig] int GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string name);
        [PreserveSig] int SetDisplayName([MarshalAs(UnmanagedType.LPWStr)] string value, ref Guid context);
        [PreserveSig] int GetIconPath([MarshalAs(UnmanagedType.LPWStr)] out string path);
        [PreserveSig] int SetIconPath([MarshalAs(UnmanagedType.LPWStr)] string value, ref Guid context);
        [PreserveSig] int GetGroupingParam(out Guid group);
        [PreserveSig] int SetGroupingParam(ref Guid group, ref Guid context);
        [PreserveSig] int RegisterAudioSessionNotification(IntPtr notification);
        [PreserveSig] int UnregisterAudioSessionNotification(IntPtr notification);
    }

    [ComImport, Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioSessionControl2
    {
        [PreserveSig] int GetState(out int state);
        [PreserveSig] int GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string name);
        [PreserveSig] int SetDisplayName([MarshalAs(UnmanagedType.LPWStr)] string value, ref Guid context);
        [PreserveSig] int GetIconPath([MarshalAs(UnmanagedType.LPWStr)] out string path);
        [PreserveSig] int SetIconPath([MarshalAs(UnmanagedType.LPWStr)] string value, ref Guid context);
        [PreserveSig] int GetGroupingParam(out Guid group);
        [PreserveSig] int SetGroupingParam(ref Guid group, ref Guid context);
        [PreserveSig] int RegisterAudioSessionNotification(IntPtr notification);
        [PreserveSig] int UnregisterAudioSessionNotification(IntPtr notification);
        [PreserveSig] int GetSessionIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string id);
        [PreserveSig] int GetSessionInstanceIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string id);
        [PreserveSig] int GetProcessId(out uint pid);
        [PreserveSig] int IsSystemSoundsSession();
        [PreserveSig] int SetDuckingPreference([MarshalAs(UnmanagedType.Bool)] bool optOut);
    }

    [ComImport, Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface ISimpleAudioVolume
    {
        [PreserveSig] int SetMasterVolume(float level, ref Guid context);
        [PreserveSig] int GetMasterVolume(out float level);
        [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid context);
        [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
    }

    private static void SafeRelease(object o)
    {
        if (o != null) { try { Marshal.FinalReleaseComObject(o); } catch { } }
    }

    private static Dictionary<uint, bool> _pidIsSpotify = new Dictionary<uint, bool>();
    private static DateTime _pidCacheAt = DateTime.MinValue;

    private static bool IsSpotifyPid(uint pid)
    {
        if (pid == 0) return false;
        DateTime now = DateTime.UtcNow;
        if ((now - _pidCacheAt).TotalSeconds > 30 || _pidIsSpotify.Count > 256)
        {
            _pidIsSpotify.Clear();
            _pidCacheAt = now;
        }
        bool hit;
        if (_pidIsSpotify.TryGetValue(pid, out hit)) return hit;
        bool isSp = false;
        try
        {
            using (Process proc = Process.GetProcessById((int)pid))
            {
                isSp = proc.ProcessName.IndexOf("spotify", StringComparison.OrdinalIgnoreCase) >= 0;
            }
        }
        catch { isSp = false; }
        _pidIsSpotify[pid] = isSp;
        return isSp;
    }

    private static void ScanDevice(IMMDevice dev, List<ISimpleAudioVolume> list)
    {
        IAudioSessionManager2 mgr = null;
        IAudioSessionEnumerator se = null;
        try
        {
            Guid iid = typeof(IAudioSessionManager2).GUID;
            object o;
            if (dev.Activate(ref iid, 23, IntPtr.Zero, out o) != 0 || o == null) return;
            mgr = (IAudioSessionManager2)o;
            if (mgr.GetSessionEnumerator(out se) != 0 || se == null) return;
            int n;
            se.GetCount(out n);
            for (int i = 0; i < n; i++)
            {
                IAudioSessionControl c;
                if (se.GetSession(i, out c) != 0 || c == null) continue;
                bool kept = false;
                try
                {
                    IAudioSessionControl2 c2 = (IAudioSessionControl2)c;
                    uint pid;
                    c2.GetProcessId(out pid);
                    if (!IsSpotifyPid(pid)) continue;
                    list.Add((ISimpleAudioVolume)c);
                    kept = true;
                }
                catch { }
                finally { if (!kept) SafeRelease(c); }
            }
        }
        catch { }
        finally
        {
            SafeRelease(se);
            SafeRelease(mgr);
        }
    }

    // All audio sessions of Spotify.exe across active playback endpoints (supports Voicemeeter/Sonar/per-app routing)
    private static List<ISimpleAudioVolume> FindSpotify()
    {
        List<ISimpleAudioVolume> list = new List<ISimpleAudioVolume>();
        IMMDeviceEnumerator enumerator = null;
        IMMDeviceCollection col = null;
        try
        {
            enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumerator());
            if (enumerator.EnumAudioEndpoints(0, 1, out col) == 0 && col != null)
            {
                uint count;
                col.GetCount(out count);
                for (uint i = 0; i < count; i++)
                {
                    IMMDevice dev = null;
                    try
                    {
                        if (col.Item(i, out dev) == 0 && dev != null) ScanDevice(dev, list);
                    }
                    finally { SafeRelease(dev); }
                }
            }
            if (list.Count == 0)
            {
                IMMDevice def = null;
                try
                {
                    if (enumerator.GetDefaultAudioEndpoint(0, 1, out def) == 0 && def != null) ScanDevice(def, list);
                }
                finally { SafeRelease(def); }
            }
            return list;
        }
        finally
        {
            SafeRelease(col);
            SafeRelease(enumerator);
        }
    }

    // { volume 0..1, muted 0|1 } or null when Spotify has no audio session (not playing yet)
    public static float[] State()
    {
        List<ISimpleAudioVolume> v = FindSpotify();
        try
        {
            if (v.Count == 0) return null;
            float level;
            bool mute;
            v[0].GetMasterVolume(out level);
            v[0].GetMute(out mute);
            return new float[] { level, mute ? 1f : 0f };
        }
        finally { foreach (ISimpleAudioVolume s in v) SafeRelease(s); }
    }

    public static int SetVolume(float level)
    {
        if (level < 0f) level = 0f;
        if (level > 1f) level = 1f;
        Guid g = Guid.Empty;
        int n = 0;
        List<ISimpleAudioVolume> v = FindSpotify();
        try
        {
            foreach (ISimpleAudioVolume s in v)
            {
                s.SetMasterVolume(level, ref g);
                if (level > 0f) s.SetMute(false, ref g);
                n++;
            }
            return n;
        }
        finally { foreach (ISimpleAudioVolume s in v) SafeRelease(s); }
    }

    public static int SetMute(bool mute)
    {
        Guid g = Guid.Empty;
        int n = 0;
        List<ISimpleAudioVolume> v = FindSpotify();
        try
        {
            foreach (ISimpleAudioVolume s in v) { s.SetMute(mute, ref g); n++; }
            return n;
        }
        finally { foreach (ISimpleAudioVolume s in v) SafeRelease(s); }
    }
}
'@
$script:volOk = $false
$script:volErrLogged = $false
try {
    $dllPath = if ($CmdDir) { Join-Path $CmdDir "BlxVol.v2.dll" } else { $null }
    if ($dllPath -and (Test-Path $dllPath)) {
        Add-Type -Path $dllPath -ErrorAction Stop
        $script:volOk = $true
    } elseif ($dllPath) {
        try {
            Add-Type -TypeDefinition $volCode -Language CSharp -OutputAssembly $dllPath -ErrorAction Stop
            Add-Type -Path $dllPath -ErrorAction Stop
            $script:volOk = $true
        } catch {
            Add-Type -TypeDefinition $volCode -Language CSharp -ErrorAction Stop
            $script:volOk = $true
        }
    } else {
        Add-Type -TypeDefinition $volCode -Language CSharp -ErrorAction Stop
        $script:volOk = $true
    }
} catch { [Console]::Error.WriteLine("vol: cannot compile the volume helper: " + $_.Exception.Message) }

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function Await($op, $type) {
    try {
        $task = $asTaskGeneric.MakeGenericMethod($type).Invoke($null, @($op))
        $null = $task.Wait(5000)
        if ($task.Status -eq [System.Threading.Tasks.TaskStatus]::RanToCompletion) { return $task.Result }
    } catch { }
    return $null
}

function Send($o) {
    [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress -Depth 4))
    [Console]::Out.Flush()
}

$mgrType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]
$propsType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]
$streamType = [Windows.Storage.Streams.IRandomAccessStreamWithContentType]

$mgr = Await ($mgrType::RequestAsync()) $mgrType
if ($null -eq $mgr) {
    Send @{ running = $false; error = "Windows media controls are not available" }
    exit 1
}

function Get-Spotify {
    foreach ($s in $mgr.GetSessions()) {
        if ($s.SourceAppUserModelId -match 'spotify') { return $s }
    }
    return $null
}

# --- album cover as a data: URI ("" when the track has none) ---
# Problems are reported on stderr (loader.js copies them to log.txt as "media helper: art: ...").
$script:artErr = ""
function Get-Art($props) {
    $script:artErr = ""
    $net = $null
    $ms = $null
    $reader = $null
    $stream = $null
    try {
        if ($null -eq $props) { $script:artErr = "no media properties"; return "" }
        if ($null -eq $props.Thumbnail) { $script:artErr = "Spotify exposes no thumbnail"; return "" }
        $stream = Await ($props.Thumbnail.OpenReadAsync()) $streamType
        if ($null -eq $stream) { $script:artErr = "OpenReadAsync returned nothing (timeout?)"; return "" }
        $bytes = $null

        # method 1: .NET stream wrapper (via reflection)
        try {
            $net = $script:asStreamForRead.Invoke($null, @($stream))
            $ms = New-Object System.IO.MemoryStream
            $net.CopyTo($ms)
            if ($ms.Length -gt 0) { $bytes = $ms.ToArray() }
        } catch { $script:artErr = "AsStreamForRead failed: " + $_.Exception.Message }

        # method 2: WinRT DataReader
        if ($null -eq $bytes) {
            try {
                $size = [uint32][Windows.Storage.Streams.IRandomAccessStream].GetProperty('Size').GetValue($stream)
                if ($size -gt 0) {
                    $reader = [Activator]::CreateInstance([Windows.Storage.Streams.DataReader], @($stream))
                    $null = Await ($reader.LoadAsync($size)) ([uint32])
                    $buf = New-Object byte[] ([int]$size)
                    $reader.ReadBytes($buf)
                    $bytes = $buf
                    $script:artErr = ""
                } else { $script:artErr += " | stream size is 0" }
            } catch { $script:artErr += " | DataReader failed: " + $_.Exception.Message }
        }

        if ($null -eq $bytes -or $bytes.Length -eq 0) { if (-not $script:artErr) { $script:artErr = "thumbnail stream is empty" }; return "" }
        $mime = "image/jpeg"
        if ($bytes.Length -ge 4 -and $bytes[0] -eq 0x89 -and $bytes[1] -eq 0x50) { $mime = "image/png" }
        return ("data:" + $mime + ";base64," + [Convert]::ToBase64String($bytes))
    } catch { $script:artErr = "Get-Art: " + $_.Exception.Message; return "" }
    finally {
        try { if ($ms) { $ms.Dispose() } } catch { }
        try { if ($net) { $net.Dispose() } } catch { }
        try { if ($reader) { $reader.Dispose() } } catch { }
        try { if ($stream) { $stream.Dispose() } } catch { }
    }
}

$script:lastKey = ""
$script:artSent = $null
$script:artTries = 0
$script:artLogged = $false
$script:lastSig = ""

function Send-Status([bool]$forceEmit = $false) {
    $s = Get-Spotify
    if ($null -eq $s) {
        $script:lastKey = ""
        $script:artSent = $null
        $script:artTries = 0
        if ($forceEmit -or $script:lastSig -ne "stopped") {
            $script:lastSig = "stopped"
            Send @{ running = $false }
        }
        return
    }
    $props = Await ($s.TryGetMediaPropertiesAsync()) $propsType
    if ($null -eq $props) { return }
    $pb = $s.GetPlaybackInfo()
    $tl = $s.GetTimelineProperties()

    $playing = ($null -ne $pb -and $pb.PlaybackStatus.ToString() -eq "Playing")
    # shuffle / repeat state ($null when Spotify does not report it)
    $shuffle = $null
    if ($null -ne $pb -and $null -ne $pb.IsShuffleActive) { $shuffle = [bool]$pb.IsShuffleActive }
    # Spotify's volume in the Windows mixer ($null until Spotify has an audio session)
    $vol = $null
    $muted = $null
    if ($script:volOk) {
        try {
            $vs = [BlxVol]::State()
            if ($null -ne $vs) { $vol = [int][math]::Round($vs[0] * 100); $muted = ($vs[1] -ge 0.5) }
        } catch { if (-not $script:volErrLogged) { $script:volErrLogged = $true; [Console]::Error.WriteLine("vol: " + $_.Exception.Message) } }
    }
    $rep = $null
    if ($null -ne $pb -and $null -ne $pb.AutoRepeatMode) { $rep = $pb.AutoRepeatMode.ToString().ToLower() }   # none | track | list
    $title = "" + $props.Title
    $artist = "" + $props.Artist
    $album = "" + $props.AlbumTitle
    $key = $title + "|" + $artist + "|" + $album

    $dur = 0.0
    $pos = 0.0
    if ($null -ne $tl) {
        $dur = $tl.EndTime.TotalMilliseconds - $tl.StartTime.TotalMilliseconds
        $pos = $tl.Position.TotalMilliseconds
        if ($playing -and $tl.LastUpdatedTime.Year -gt 2000) {
            $elapsed = ([DateTimeOffset]::UtcNow - $tl.LastUpdatedTime).TotalMilliseconds
            if ($elapsed -gt 0 -and $elapsed -lt 86400000) { $pos += $elapsed }
        }
        if ($dur -lt 0) { $dur = 0.0 }
        if ($pos -lt 0) { $pos = 0.0 }
        if ($dur -gt 0 -and $pos -gt $dur) { $pos = $dur }
    }

    # Fetch album art up to 3 times on track change (avoids 30s re-encoding spam while catching delayed covers)
    if ($key -ne $script:lastKey) {
        $script:lastKey = $key
        $script:artTries = 0
        $script:artLogged = $false
    }
    $art = $null
    if ($script:artTries -lt 3) {
        $script:artTries++
        $a = Get-Art $props
        if ($a -ne "" -and $a -ne $script:artSent) {
            $script:artSent = $a; $art = $a
            $script:artTries = 3
            [Console]::Error.WriteLine("art: ok (" + [math]::Round($a.Length / 1024) + " KB) for " + $title)
        } elseif ($a -eq "" -and -not $script:artLogged -and $script:artTries -ge 3) {
            $script:artLogged = $true
            [Console]::Error.WriteLine("art: none for '" + $title + "': " + $script:artErr)
        }
    }

    $posR = [math]::Round($pos)
    $durR = [math]::Round($dur)
    $sig = "$playing|$key|$durR|$shuffle|$rep|$vol|$muted|" + ($(if ($null -ne $art) { "A" } else { "" }))
    if (-not $forceEmit -and -not $playing -and $sig -eq $script:lastSig) { return }
    $script:lastSig = $sig

    Send @{
        running = $true
        playing = $playing
        title   = $title
        artist  = $artist
        album   = $album
        pos     = $posR
        dur     = $durR
        key     = $key
        art     = $art
        shuffle = $shuffle
        repeat  = $rep
        volume  = $vol
        muted   = $muted
    }
}

function Run-Command($c) {
    $s = Get-Spotify
    if ($null -eq $s) { return }
    $c = $c.Trim()
    if ($c -eq "toggle") { $null = Await ($s.TryTogglePlayPauseAsync()) ([bool]) }
    elseif ($c -eq "next") { $null = Await ($s.TrySkipNextAsync()) ([bool]) }
    elseif ($c -eq "prev") { $null = Await ($s.TrySkipPreviousAsync()) ([bool]) }
    elseif ($c -match '^seek:(\d{1,9})$') {
        $ticks = [int64]$Matches[1] * 10000
        $null = Await ($s.TryChangePlaybackPositionAsync($ticks)) ([bool])
    }
    elseif ($c -match '^shuffle:(on|off)$') {
        $ok = Await ($s.TryChangeShuffleActiveAsync(($Matches[1] -eq 'on'))) ([bool])
        if ($ok -ne $true) { [Console]::Error.WriteLine("cmd: Spotify did not accept '" + $c + "'") }
    }
    elseif ($c -match '^repeat:(none|track|list)$') {
        $mode = [Enum]::Parse([Windows.Media.MediaPlaybackAutoRepeatMode], $Matches[1], $true)
        $ok = Await ($s.TryChangeAutoRepeatModeAsync($mode)) ([bool])
        if ($ok -ne $true) { [Console]::Error.WriteLine("cmd: Spotify did not accept '" + $c + "'") }
    }
}

$stdinReader = $null
$stdinTask = $null
try {
    if ([Console]::IsInputRedirected) {
        # Note: [Console]::In is a SyncTextReader in .NET 4.x whose ReadLineAsync() blocks synchronously!
        # Wrapping OpenStandardInput() in a plain StreamReader provides true non-blocking async reads.
        $stdinReader = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), [System.Text.Encoding]::UTF8, $false, 1024, $true)
        $stdinTask = $stdinReader.ReadLineAsync()
    }
} catch { $stdinReader = $null; $stdinTask = $null }

$lastStatus = [DateTime]::MinValue
$lastParentCheck = [DateTime]::MinValue
while ($true) {
    $force = $false
    $pendingVol = $null   # dragging the slider sends many volume:N commands, only the last one matters
    $rawCmds = New-Object System.Collections.Generic.List[string]

    # 1. Non-blocking stdin pipe commands from loader.js (zero disk polling)
    while ($null -ne $stdinTask -and $stdinTask.IsCompleted) {
        $line = $null
        try { if ($stdinTask.Status -eq [System.Threading.Tasks.TaskStatus]::RanToCompletion) { $line = $stdinTask.Result } } catch { }
        if ($null -eq $line) { $stdinTask = $null; break }
        if ($line.Trim().Length -gt 0) { $rawCmds.Add($line.Trim()) }
        try { $stdinTask = $stdinReader.ReadLineAsync() } catch { $stdinTask = $null; break }
    }

    # 2. Fallback file commands (atomic rename prevents sharing races)
    if ($CmdDir) {
        $cmdFiles = @()
        try { $cmdFiles = [System.IO.Directory]::GetFiles($CmdDir, 'media-*.cmd'); [Array]::Sort($cmdFiles) } catch { }
        foreach ($fp in $cmdFiles) {
            $text = $null
            try { $text = [System.IO.File]::ReadAllText($fp) } catch { continue }
            try { [System.IO.File]::Delete($fp) } catch { }
            if ($text -and $text.Trim().Length -gt 0) { $rawCmds.Add($text.Trim()) }
        }
    }

    foreach ($t in $rawCmds) {
        if ($t -match '^volume:(\d{1,3})$') { $pendingVol = [int]$Matches[1] }
        elseif ($t -match '^mute:(on|off)$') {
            if ($script:volOk) {
                try { if ([BlxVol]::SetMute(($Matches[1] -eq 'on')) -eq 0) { [Console]::Error.WriteLine("vol: no Spotify audio session to mute") } }
                catch { [Console]::Error.WriteLine("vol: mute failed: " + $_.Exception.Message) }
            }
        }
        else { try { Run-Command $t } catch { [Console]::Error.WriteLine("cmd failed: " + $_.Exception.Message) } }
        $force = $true
    }
    if ($null -ne $pendingVol -and $script:volOk) {
        try { if ([BlxVol]::SetVolume([single]([math]::Min(100, $pendingVol) / 100.0)) -eq 0) { [Console]::Error.WriteLine("vol: no Spotify audio session to change") } }
        catch { [Console]::Error.WriteLine("vol: set failed: " + $_.Exception.Message) }
    }
    if ($force) { Start-Sleep -Milliseconds 180 }

    $now = Get-Date
    if ($force -or ($now - $lastStatus).TotalMilliseconds -ge 1000) {
        $lastStatus = $now
        if ($ParentPid -gt 0 -and ($now - $lastParentCheck).TotalSeconds -ge 3) {
            $lastParentCheck = $now
            if (-not (Get-Process -Id $ParentPid -ErrorAction SilentlyContinue)) { break }   # Discord is gone
        }
        try { Send-Status $force } catch { Send @{ running = $false; error = "" + $_ } }
    }
    Start-Sleep -Milliseconds 200
}
