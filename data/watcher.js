// Skycord background watcher & auto-updater (runs silently via Windows Startup).
// 1. Auto-update from the project's GitHub repo (configured in data\update.json). No git needed on the client:
//    it checks the repo's latest commit, and on a change downloads the branch zip, extracts it with tar.exe,
//    and refreshes plugins/data/assets in %APPDATA%\skycord. Plugin changes apply live; core (loader/renderer)
//    changes re-patch + restart Discord. User settings, logs and personal themes are never overwritten.
// 2. Checks Discord every 10 seconds: if Discord updates to a new app-x.y.z, re-applies the patch & restarts.

const fs = require("fs");
const path = require("path");
const { execFileSync, spawn } = require("child_process");
const os = require("os");

const MARKER = "/*SKYCORD*/";
const LEGACY_MARKERS = ["/*BEECORD*/", "/*BLXSTNCORD*/", "/*FAKECORD*/"];
const isPatched = s => s.startsWith(MARKER) || LEGACY_MARKERS.some(m => s.startsWith(m));
const discordDir = path.join(process.env.LOCALAPPDATA || "", "Discord");
const skycordDir = path.join(process.env.APPDATA || "", "skycord");
const dataDir = path.join(skycordDir, "data");
const logsDir = path.join(skycordDir, "logs");
const pluginsDir = path.join(skycordDir, "plugins");
const loaderPath = path.join(dataDir, "loader.js");
const pidFile = path.join(logsDir, "watcher.pid");
const logFile = path.join(logsDir, "updater.log");
const versionFile = path.join(logsDir, "version.json");
try { fs.mkdirSync(logsDir, { recursive: true }); } catch { }

const DISCORD_CHECK_INTERVAL = 30000;
const updateConfigFile = path.join(dataDir, "update.json");
const updateStateFile = path.join(logsDir, "update-state.json");

function log(m) {
    try {
        let old = "";
        try { old = fs.readFileSync(logFile, "utf8"); } catch { }
        const lines = old.split("\n").filter(Boolean).slice(-200);
        lines.push(new Date().toLocaleString() + "  " + m);
        fs.writeFileSync(logFile, lines.join("\n") + "\n");
    } catch { }
}

function cmpVersion(a, b) {
    const pa = a.replace("app-", "").split(".").map(Number);
    const pb = b.replace("app-", "").split(".").map(Number);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
        const d = (pa[i] || 0) - (pb[i] || 0);
        if (d) return d;
    }
    return 0;
}

function cmpCoreDir(a, b) {
    const na = parseInt((/-(\d+)$/.exec(a) || [])[1] || "0", 10);
    const nb = parseInt((/-(\d+)$/.exec(b) || [])[1] || "0", 10);
    return nb - na;
}
function findCoreFiles() {
    if (!fs.existsSync(discordDir)) return [];
    const apps = fs.readdirSync(discordDir).filter(d => /^app-\d/.test(d)).sort((a, b) => cmpVersion(b, a));
    const found = [];
    for (const app of apps) {
        const modDir = path.join(discordDir, app, "modules");
        if (!fs.existsSync(modDir)) continue;
        for (const m of fs.readdirSync(modDir).filter(d => d.startsWith("discord_desktop_core")).sort(cmpCoreDir)) {
            const file = path.join(modDir, m, "discord_desktop_core", "index.js");
            if (fs.existsSync(file)) found.push(file);
        }
    }
    return found;
}

function findDiscordExe() {
    try {
        const apps = fs.readdirSync(discordDir).filter(d => /^app-/.test(d)).sort(cmpVersion).reverse();
        for (const app of apps) {
            const p = path.join(discordDir, app, "Discord.exe");
            if (fs.existsSync(p)) return p;
        }
    } catch { }
    return null;
}

function isDiscordRunning() {
    try {
        return /Discord\.exe/i.test(execFileSync("tasklist", ["/fi", "imagename eq Discord.exe", "/fo", "csv", "/nh"], { encoding: "utf8", windowsHide: true }));
    } catch { return false; }
}

function ensureElectronDistribution() {
    try {
        const lsPath = path.join(discordDir, "launcher_settings.toml");
        if (!fs.existsSync(lsPath) || !findCoreFiles().length) return false;
        const txt = fs.readFileSync(lsPath, "utf8");
        if (!/distribution\s*=\s*"phoenix"/i.test(txt)) return false;
        const bak = lsPath + ".skycord.bak";
        if (!fs.existsSync(bak)) fs.writeFileSync(bak, txt, "utf8");
        const next = txt
            .replace(/distribution\s*=\s*"phoenix"/ig, 'distribution = "app"')
            .replace(/^\s*phoenix_retry\s*=.*\r?\n?/mg, "")
            .trimEnd() + "\r\n";
        fs.writeFileSync(lsPath, next, "utf8");
        log('Detected Discord Phoenix switch in launcher_settings.toml — restored Classic Electron ("app") so Skycord stays loaded.');
        return true;
    } catch { return false; }
}

function restartDiscord() {
    log("Restarting Discord to apply update...");
    ensureElectronDistribution();
    try {
        execFileSync("taskkill", ["/f", "/im", "Discord.exe"], { windowsHide: true, stdio: "ignore" });
    } catch { }

    return new Promise(resolve => {
        setTimeout(() => {
            const rootExe = path.join(discordDir, "Discord.exe");
            const lsPath = path.join(discordDir, "launcher_settings.toml");
            const updateExe = path.join(discordDir, "Update.exe");
            let started = false;
            if (fs.existsSync(rootExe) && fs.existsSync(lsPath)) {
                try {
                    spawn(rootExe, ["--distribution=app"], { detached: true, stdio: "ignore", windowsHide: true }).unref();
                    started = true;
                } catch (e) {
                    log("Root Discord.exe error: " + e.message);
                }
            }
            if (!started && fs.existsSync(updateExe)) {
                try {
                    spawn(updateExe, ["--processStart", "Discord.exe"], { detached: true, stdio: "ignore", windowsHide: true }).unref();
                    started = true;
                } catch (e) {
                    log("Update.exe error: " + e.message);
                }
            }
            if (!started) {
                const exe = findDiscordExe();
                if (exe) {
                    try {
                        spawn(exe, [], { detached: true, stdio: "ignore", windowsHide: true }).unref();
                        started = true;
                    } catch (e) {
                        log("Direct Discord.exe error: " + e.message);
                    }
                }
            }
            log(started ? "Discord restarted successfully." : "Could not relaunch Discord automatically.");
            resolve(started);
        }, 2000);
    });
}

const iconCache = { srcMtime: -1, buf: null, seen: new Map() };
function checkDiscordIcon() {
    const srcIco = path.join(skycordDir, "assets", "skycord.ico");
    if (!fs.existsSync(srcIco) || !fs.existsSync(discordDir)) return;
    let srcSt;
    try { srcSt = fs.statSync(srcIco); } catch { return; }
    if (iconCache.srcMtime !== srcSt.mtimeMs || !iconCache.buf) {
        try {
            iconCache.buf = fs.readFileSync(srcIco);
            iconCache.srcMtime = srcSt.mtimeMs;
            iconCache.seen.clear();
        } catch { return; }
    }
    const buf = iconCache.buf;
    try {
        const targets = [path.join(discordDir, "app.ico")];
        for (const d of fs.readdirSync(discordDir)) {
            if (/^(app|phoenix)-/i.test(d)) targets.push(path.join(discordDir, d, "app.ico"));
        }
        for (const ico of targets) {
            let st; try { st = fs.statSync(ico); } catch { continue; }
            const prev = iconCache.seen.get(ico);
            if (prev && prev.mtime === st.mtimeMs && prev.size === st.size) continue;
            let cur; try { cur = fs.readFileSync(ico); } catch { continue; }
            if (cur.equals(buf)) {
                iconCache.seen.set(ico, { mtime: st.mtimeMs, size: st.size });
                continue;
            }
            const bak = ico + ".skycord.bak";
            if (!fs.existsSync(bak)) { try { fs.writeFileSync(bak, cur); } catch { } }
            try {
                fs.writeFileSync(ico, buf);
                const ns = fs.statSync(ico);
                iconCache.seen.set(ico, { mtime: ns.mtimeMs, size: ns.size });
            } catch { }
        }
    } catch { }
}

// Sprawdza czy Discord jest spatchowany. Zwraca true jesli dokonal zmian.
function checkDiscordPatch(prefetched) {
    if (!fs.existsSync(loaderPath)) return false;
    let file, original;
    if (prefetched && prefetched.file) {
        file = prefetched.file;
        original = prefetched.content;
    } else {
        const files = findCoreFiles();
        if (!files.length) return false;
        file = files[0];
        try { original = fs.readFileSync(file, "utf8"); } catch { return false; }
    }
    if (typeof original !== "string") return false;
    const normOrig = original.replace(/\\\\/g, "/").replace(/\\/g, "/");
    const normLoader = loaderPath.replace(/\\/g, "/");
    const normRootLoader = path.join(skycordDir, "loader.js").replace(/\\/g, "/");
    if (original.startsWith(MARKER) && (normOrig.includes(normLoader) || normOrig.includes(normRootLoader))) return false;

    let clean = original;
    if (isPatched(original)) {
        for (const suffix of [".skycord.bak", ".beecord.bak", ".blxstncord.bak", ".fakecord.bak"]) {
            const bak = file + suffix;
            if (fs.existsSync(bak)) { clean = fs.readFileSync(bak, "utf8"); break; }
        }
        if (isPatched(clean)) {
            clean = "module.exports = require('./core.asar');\n";
        }
    } else {
        fs.writeFileSync(file + ".skycord.bak", clean);
    }
    fs.writeFileSync(file, `${MARKER}\nrequire(${JSON.stringify(loaderPath)});\n${clean}`);
    log("Patched Discord core: " + file);
    return true;
}

// ---------- auto-update from the project's GitHub repo (no git needed on the client) ----------
const readJsonFile = f => JSON.parse(fs.readFileSync(f, "utf8").replace(/^﻿/, ""));   // tolerate a UTF-8 BOM (e.g. update.json edited in Notepad)
function readUpdateConfig() {
    try { return readJsonFile(updateConfigFile); } catch { return null; }
}
function readUpdateState() {
    try { return readJsonFile(updateStateFile); } catch { return {}; }
}
function writeUpdateState(s) {
    try { fs.writeFileSync(updateStateFile, JSON.stringify(s)); } catch { }
}
// copy every file from srcDir into dstDir (recursive), only writing files whose bytes changed.
// onlyExt (e.g. [".css"]) limits which files are considered. Returns the list of files actually written.
function copyDirInto(srcDir, dstDir, onlyExt, skipNames) {
    const changed = [];
    if (!fs.existsSync(srcDir)) return changed;
    try { fs.mkdirSync(dstDir, { recursive: true }); } catch { }
    for (const name of fs.readdirSync(srcDir)) {
        if (name === "." || name === ".." || (skipNames && skipNames.has(name.toLowerCase()))) continue;
        const s = path.join(srcDir, name), d = path.join(dstDir, name);
        let st; try { st = fs.lstatSync(s); } catch { continue; }
        if (st.isSymbolicLink()) continue; // never follow symlinks from extracted archives
        if (st.isDirectory()) { changed.push(...copyDirInto(s, d, onlyExt, skipNames)); continue; }
        if (!st.isFile()) continue;
        if (onlyExt && !onlyExt.some(e => name.toLowerCase().endsWith(e))) continue;
        let buf; try { buf = fs.readFileSync(s); } catch { continue; }
        let old = null; try { old = fs.readFileSync(d); } catch { }
        if (!old || !old.equals(buf)) { try { fs.writeFileSync(d, buf); changed.push(d); } catch (e) { log("[Update] could not write " + name + ": " + e.message); } }
    }
    return changed;
}
// Safe Zip-Slip-proof archive extractor: validates every entry resolves strictly inside `dir` before writing.
function extractZip(zip, dir) {
    const ps = [
        "Add-Type -AssemblyName System.IO.Compression.FileSystem;",
        "$zipPath = $env:SC_ZIP;",
        "$dest = [System.IO.Path]::GetFullPath($env:SC_DEST);",
        "if (-not $dest.EndsWith([System.IO.Path]::DirectorySeparatorChar)) { $dest += [System.IO.Path]::DirectorySeparatorChar };",
        "$arc = [System.IO.Compression.ZipFile]::OpenRead($zipPath);",
        "try {",
        "  foreach ($e in $arc.Entries) {",
        "    $name = $e.FullName -replace '/', '\\';",
        "    if ([string]::IsNullOrWhiteSpace($name) -or $name.StartsWith('\\') -or $name -match '^[A-Za-z]:') { throw ('Unsafe zip path: ' + $e.FullName) };",
        "    $out = [System.IO.Path]::GetFullPath([System.IO.Path]::Combine($dest, $name));",
        "    if (-not $out.StartsWith($dest, [System.StringComparison]::OrdinalIgnoreCase)) { throw ('Zip Slip blocked: ' + $e.FullName) };",
        "    if ($e.FullName.EndsWith('/')) { [System.IO.Directory]::CreateDirectory($out) | Out-Null; continue };",
        "    $parent = [System.IO.Path]::GetDirectoryName($out);",
        "    if ($parent) { [System.IO.Directory]::CreateDirectory($parent) | Out-Null };",
        "    [System.IO.Compression.ZipFileExtensions]::ExtractToFile($e, $out, $true);",
        "  }",
        "} finally { $arc.Dispose() }"
    ].join(" ");
    execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], {
        windowsHide: true,
        env: Object.assign({}, process.env, { SC_ZIP: path.resolve(zip), SC_DEST: path.resolve(dir) })
    });
}
let lastCommitEtag = null;
async function ghFetch(url, token, asBuffer, etag) {
    if (typeof fetch !== "function") throw new Error("this Node is too old (needs built-in fetch, Node 18+)");
    const headers = { "User-Agent": "skycord-updater", "Accept": asBuffer ? "application/octet-stream" : "application/vnd.github+json" };
    if (token) headers.Authorization = "Bearer " + token;
    if (etag) headers["If-None-Match"] = etag;
    const opts = { headers, redirect: "follow" };
    try { if (typeof AbortSignal !== "undefined" && AbortSignal.timeout) opts.signal = AbortSignal.timeout(asBuffer ? 45000 : 15000); } catch { }
    const res = await fetch(url, opts);
    if (res.status === 304) return { notModified: true, etag: res.headers.get("etag") || etag };
    if (!res.ok) throw new Error("HTTP " + res.status);
    if (asBuffer) return Buffer.from(await res.arrayBuffer());
    const data = await res.json();
    if (!asBuffer && etag !== undefined) return { data, etag: res.headers.get("etag") || null };
    return data;
}

let isSyncing = false;
async function syncFromRepo(force) {
    if (isSyncing) return;
    const cfg = readUpdateConfig();
    if (!cfg || (!force && cfg.enabled === false) || !cfg.owner || !cfg.repo || /YOUR_GITHUB/i.test(String(cfg.owner))) return; // not configured yet or auto-update disabled
    if (!/^[A-Za-z0-9_.-]{1,100}$/.test(String(cfg.owner)) || !/^[A-Za-z0-9_.-]{1,100}$/.test(String(cfg.repo))) {
        log("[Update] rejected invalid owner/repo in update.json");
        return;
    }
    isSyncing = true;
    const tmpZip = path.join(os.tmpdir(), "skycord-update-" + process.pid + ".zip");
    const tmpDir = path.join(os.tmpdir(), "skycord-update-" + process.pid);
    try {
        const branch = String(cfg.branch || "main");
        if (!/^[A-Za-z0-9_./-]{1,100}$/.test(branch) || branch.includes("..")) throw new Error("invalid branch name");
        let latest, latestMsg = "";
        try {
            const resp = await ghFetch(`https://api.github.com/repos/${cfg.owner}/${cfg.repo}/commits/${encodeURIComponent(branch)}?per_page=1`, cfg.token, false, force ? null : lastCommitEtag);
            if (resp && resp.notModified) return;
            if (resp && resp.etag) lastCommitEtag = resp.etag;
            const commitObj = resp && resp.data ? resp.data : resp;
            latest = commitObj && commitObj.sha;
            latestMsg = String((commitObj && commitObj.commit && commitObj.commit.message) || "").split(/\r?\n/)[0].trim();
        } catch { return; } // offline / rate-limited / repo not found -> stay quiet, retry next tick
        if (!latest || !/^[a-f0-9]{40}$/i.test(latest)) return;
        const prevState = readUpdateState();
        const prevSha = prevState.sha || null;
        if (!force && prevSha === latest) return; // already up to date

        log("[Update] new version " + latest.slice(0, 7) + " on " + cfg.owner + "/" + cfg.repo + " - downloading");
        const buf = await ghFetch(`https://codeload.github.com/${cfg.owner}/${cfg.repo}/zip/${latest}`, cfg.token, true);
        if (cfg.publicKey && typeof cfg.publicKey === "string") {
            const crypto = require("crypto");
            const sigBuf = await ghFetch(`https://raw.githubusercontent.com/${cfg.owner}/${cfg.repo}/${latest}/data/release.sig`, cfg.token, true);
            const sigBytes = Buffer.from(sigBuf.toString("utf8").trim(), "base64");
            const ok = crypto.verify(null, buf, cfg.publicKey, sigBytes);
            if (!ok) throw new Error("update archive signature verification failed");
        }
        fs.writeFileSync(tmpZip, buf);
        try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { }
        fs.mkdirSync(tmpDir, { recursive: true });
        extractZip(tmpZip, tmpDir);
        const top = fs.readdirSync(tmpDir).map(n => path.join(tmpDir, n)).find(p => { try { return fs.statSync(p).isDirectory(); } catch { return false; } });
        if (!top) throw new Error("archive had no folder");

        // refresh only repo-managed parts; config.json, logs, data\update.json, data\folders.json and user themes stay put
        const srcPluginsDir = path.join(top, "plugins");
        const nextRepoPlugins = fs.existsSync(srcPluginsDir)
            ? fs.readdirSync(srcPluginsDir).filter(f => /\.js$/i.test(f))
            : [];
        const prevManagedSet = Array.isArray(prevState.managedPlugins)
            ? new Set(prevState.managedPlugins.map(f => String(f).toLowerCase()))
            : null;
        const addedPlugins = prevManagedSet
            ? nextRepoPlugins.filter(f => !prevManagedSet.has(f.toLowerCase()))
            : [];
        const removedPlugins = [];
        if (prevManagedSet && nextRepoPlugins.length) {
            const nextSet = new Set(nextRepoPlugins.map(f => f.toLowerCase()));
            for (const oldName of prevState.managedPlugins) {
                if (!nextSet.has(String(oldName).toLowerCase())) {
                    try {
                        const victim = path.join(pluginsDir, oldName);
                        if (fs.existsSync(victim)) {
                            fs.rmSync(victim, { force: true });
                            removedPlugins.push(oldName);
                            log("[Update] removed retired plugin: " + oldName);
                        }
                    } catch { }
                }
            }
        }
        const pluginChanges = copyDirInto(srcPluginsDir, pluginsDir);
        const addedLower = new Set(addedPlugins.map(f => f.toLowerCase()));
        const updatedPlugins = pluginChanges
            .map(p => path.basename(p))
            .filter(n => /\.js$/i.test(n) && !addedLower.has(n.toLowerCase()));
        copyDirInto(path.join(top, "assets"), path.join(skycordDir, "assets"));
        const themeChanges = copyDirInto(path.join(top, "themes"), path.join(skycordDir, "themes"), [".css"]);
        const skipData = new Set(["folders.json", "blxvol.dll", "blxvol.v2.dll"]);
        if (fs.existsSync(updateConfigFile)) skipData.add("update.json");
        const codeChanges = copyDirInto(path.join(top, "data"), dataDir, null, skipData);
        const codeChanged = codeChanges.some(p => /[\\/](loader|renderer|media|install)\.(js|ps1)$/i.test(p));
        const watcherChanged = codeChanges.some(p => /[\\/]watcher\.js$/i.test(p));

        // Capture commit summary for the once-per-update loading screen changelog
        let changelog = prevState.changelog || null;
        const isUpgrade = !!(prevSha && prevSha !== latest);
        if (isUpgrade) {
            let commits = [];
            try {
                const cmp = await ghFetch(`https://api.github.com/repos/${cfg.owner}/${cfg.repo}/compare/${prevSha}...${latest}`, cfg.token, false);
                if (cmp && Array.isArray(cmp.commits)) {
                    commits = cmp.commits
                        .map(c => String((c && c.commit && c.commit.message) || "").split(/\r?\n/)[0].trim())
                        .filter(m => m && !/^merge\s+(branch|pull request)\b/i.test(m))
                        .reverse()
                        .slice(0, 12);
                }
            } catch { }
            if (!commits.length && latestMsg && !/^merge\s+(branch|pull request)\b/i.test(latestMsg)) {
                commits = [latestMsg];
            }
            changelog = {
                id: latest,
                version: latest.slice(0, 7),
                at: Date.now(),
                commits,
                addedPlugins: addedPlugins.slice(0, 12),
                updatedPlugins: updatedPlugins.slice(0, 12),
                removedPlugins: removedPlugins.slice(0, 8),
                themesChanged: themeChanges.length > 0,
                coreChanged: codeChanged
            };
        }
        writeUpdateState({ sha: latest, prevSha: prevSha || null, at: Date.now(), managedPlugins: nextRepoPlugins, changelog });
        log("[Update] updated to " + latest.slice(0, 7) + (codeChanged ? " (core changed)" : " (plugins/assets live)"));

        if (codeChanged) {
            checkDiscordPatch();
            if (cfg.restartOnCodeChange !== false && isDiscordRunning()) {
                log("[Update] restarting Discord to apply core changes");
                await restartDiscord();
            }
        }
        if (watcherChanged && process.argv[2] !== "--once") {
            log("[Update] watcher.js changed - relaunching updated watcher");
            try { fs.rmSync(pidFile, { force: true }); } catch { }
            try { spawn(process.execPath, [__filename], { detached: true, stdio: "ignore", windowsHide: true }).unref(); } catch { }
            setTimeout(() => process.exit(0), 250);
        }
        // plugin-only changes apply live: the loader watches the plugins folder and reloads them.
    } catch (e) {
        log("[Update] error: " + (e && e.message || e));
    } finally {
        try { fs.rmSync(tmpZip, { force: true }); } catch { }
        try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { }
        isSyncing = false;
    }
}

// Safety net against restart loops: if we have to re-patch more than 3 times in 5 minutes,
// something else (another mod's watcher) keeps rewriting index.js. Stop restarting Discord then.
const patchTimes = [];
let loopWarned = false;
function tickDiscord() {
    try {
        checkDiscordIcon();
        ensureElectronDistribution();
        const f = findCoreFiles()[0];
        if (!f) return;
        let current = "";
        try { current = fs.readFileSync(f, "utf8"); } catch { return; }
        if (current && !current.startsWith(MARKER) && LEGACY_MARKERS.some(m => current.startsWith(m))) {
            log("WARNING: index.js was overwritten by another mod (" + current.slice(0, 14) + "). Stop its watcher/autostart.");
        }
        if (checkDiscordPatch({ file: f, content: current })) {
            const now = Date.now();
            patchTimes.push(now);
            while (patchTimes.length && now - patchTimes[0] > 5 * 60 * 1000) patchTimes.shift();
            if (patchTimes.length > 3) {
                if (!loopWarned) { loopWarned = true; log("Patch loop detected (another watcher?). Discord restart paused — patch applies after manual restart."); }
                return;
            }
            loopWarned = false;
            if (isDiscordRunning()) restartDiscord();
        }
    } catch (e) { log("tickDiscord error: " + e.message); }
}

function isWatcherProcess(pid) {
    if (!pid || !Number.isInteger(pid) || pid <= 0) return false;
    try {
        const out = execFileSync("powershell.exe", [
            "-NoProfile", "-NonInteractive", "-Command",
            `$p = Get-CimInstance Win32_Process -Filter "ProcessId=${pid}" -ErrorAction SilentlyContinue; if ($p -and $p.CommandLine -match 'watcher\\.js') { 'YES' }`
        ], { encoding: "utf8", windowsHide: true, timeout: 4000 });
        return out.includes("YES");
    } catch {
        try {
            return new RegExp("node(\\.exe)?", "i").test(execFileSync("tasklist", ["/fi", "PID eq " + pid, "/fo", "csv", "/nh"], { encoding: "utf8", windowsHide: true }));
        } catch { return false; }
    }
}

if (process.argv[2] === "--once") {
    tickDiscord();
    syncFromRepo(process.argv[3] === "--force");
} else {
    try {
        const old = parseInt(fs.readFileSync(pidFile, "utf8"), 10);
        if (old && old !== process.pid && isWatcherProcess(old)) process.exit(0);
    } catch { }
    try { fs.mkdirSync(logsDir, { recursive: true }); fs.writeFileSync(pidFile, String(process.pid)); } catch { }
    const cfg0 = readUpdateConfig();
    const configured = !!(cfg0 && cfg0.enabled !== false && cfg0.owner && !/YOUR_GITHUB/i.test(String(cfg0.owner)));
    log("watcher started (auto-update " + (configured ? "ON -> " + cfg0.owner + "/" + cfg0.repo : "not configured (set data\\update.json)") + ")");

    tickDiscord();
    setInterval(tickDiscord, DISCORD_CHECK_INTERVAL);

    syncFromRepo(false);
    const mins = Math.max(2, Number(cfg0 && cfg0.intervalMinutes) || 5);
    setInterval(() => syncFromRepo(false), mins * 60 * 1000);
}
