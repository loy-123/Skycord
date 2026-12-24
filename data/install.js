// Skycord installer (Windows). Usage:
//   node install.js            -> install
//   node install.js uninstall  -> remove (also stops background auto-updater)
//   node install.js log        -> show log.txt

const fs = require("fs");
const path = require("path");
const { execFileSync, spawn } = require("child_process");

const MARKER = "/*SKYCORD*/";
const LEGACY_MARKERS = ["/*BEECORD*/", "/*BLXSTNCORD*/", "/*FAKECORD*/"];
const discordDir = path.join(process.env.LOCALAPPDATA || "", "Discord");

// Target directories (%APPDATA%\skycord and organized subdirectories)
const targetRootDir = path.join(process.env.APPDATA || "", "skycord");
const targetDataDir = path.join(targetRootDir, "data");
const targetPluginsDir = path.join(targetRootDir, "plugins");
const targetAssetsDir = path.join(targetRootDir, "assets");
const targetLogsDir = path.join(targetRootDir, "logs");
const legacyBeecordDir = path.join(process.env.APPDATA || "", "beecord");
const legacyDataDir = path.join(process.env.APPDATA || "", "blxstncord");

// Source directories (where installer is being run from)
const sourceRootDir = fs.existsSync(path.join(__dirname, "install.js")) && path.basename(__dirname).toLowerCase() === "data"
    ? path.resolve(__dirname, "..")
    : __dirname;
const sourceDataDir = path.join(sourceRootDir, "data");
const sourcePluginsDir = path.join(sourceRootDir, "plugins");
const sourceAssetsDir = path.join(sourceRootDir, "assets");

// Startup files
const startupDir = path.join(process.env.APPDATA || "", "Microsoft", "Windows", "Start Menu", "Programs", "Startup");
const startupFile = path.join(startupDir, "skycord-updater.vbs");
const legacyStartupFile = path.join(startupDir, "beecord-updater.vbs");
const legacyStartupFiles = [
    legacyStartupFile,
    path.join(startupDir, "blxstncord-updater.vbs"),
    path.join(startupDir, "fakecord-updater.vbs")
];
const pidFile = path.join(targetLogsDir, "watcher.pid");

function stopWatcher() {
    const pidsToCheck = [
        pidFile,
        path.join(targetRootDir, "watcher.pid"),
        path.join(legacyBeecordDir, "logs", "watcher.pid"),
        path.join(legacyBeecordDir, "watcher.pid"),
        path.join(legacyDataDir, "watcher.pid")
    ];
    // Find actual Skycord/legacy watcher processes by command line (safe against PID reuse)
    try {
        const ps = "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | " +
            "Where-Object { $_.CommandLine -match '\\\\(skycord|beecord|blxstncord|fakecord)\\\\.*watcher\\.js' } | " +
            "ForEach-Object { $_.ProcessId }";
        const out = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], { encoding: "utf8", windowsHide: true });
        for (const pid of out.split(/\s+/).map(Number).filter(Boolean)) {
            if (pid === process.pid) continue;
            try { process.kill(pid); console.log("  Stopped old watcher (PID " + pid + ")"); } catch { }
        }
    } catch { }
    for (const pf of pidsToCheck) {
        try { fs.rmSync(pf, { force: true }); } catch { }
    }
}

function installWatcher() {
    stopWatcher();
    const watcher = path.join(targetDataDir, "watcher.js");
    if (!fs.existsSync(watcher)) {
        console.log("  [WARN] watcher.js does not exist in " + targetDataDir);
        return;
    }
    const cmd = `"${process.execPath}" "${watcher}"`;
    fs.mkdirSync(startupDir, { recursive: true });
    for (const f of legacyStartupFiles) { try { fs.rmSync(f, { force: true }); } catch { } }
    fs.writeFileSync(startupFile, `CreateObject("WScript.Shell").Run "${cmd.replace(/"/g, '""')}", 0, False\r\n`);
    spawn(process.execPath, [watcher], { detached: true, stdio: "ignore", windowsHide: true }).unref();
    console.log("Watcher active: re-patches Discord after Discord updates, and auto-updates Skycord from your repo once data\\update.json is set.");
}

function removeWatcher() {
    stopWatcher();
    try { fs.rmSync(startupFile, { force: true }); } catch { }
    for (const f of legacyStartupFiles) { try { fs.rmSync(f, { force: true }); } catch { } }
}

function safeCopyFile(src, dst) {
    try {
        if (path.resolve(src) === path.resolve(dst)) return false;
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        fs.copyFileSync(src, dst);
        return true;
    } catch (e) {
        console.error(`  [WARN] Could not copy ${path.basename(src)}: ${e.message}`);
        return false;
    }
}

function copyDirRecursive(srcDir, dstDir, skipNames) {
    if (!fs.existsSync(srcDir)) return [];
    fs.mkdirSync(dstDir, { recursive: true });
    const copied = [];
    const entries = fs.readdirSync(srcDir, { withFileTypes: true });
    for (const entry of entries) {
        if (skipNames && skipNames.has(entry.name.toLowerCase())) continue;
        const srcPath = path.join(srcDir, entry.name);
        const dstPath = path.join(dstDir, entry.name);
        if (path.resolve(srcPath) === path.resolve(dstPath)) continue;
        if (entry.isDirectory()) {
            copied.push(...copyDirRecursive(srcPath, dstPath, skipNames));
        } else if (entry.isFile()) {
            if (safeCopyFile(srcPath, dstPath)) copied.push(dstPath);
        }
    }
    return copied;
}

function cmpCoreDir(a, b) {
    const na = parseInt((/-(\d+)$/.exec(a) || [])[1] || "0", 10);
    const nb = parseInt((/-(\d+)$/.exec(b) || [])[1] || "0", 10);
    return nb - na;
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

function findCoreFiles() {
    if (!fs.existsSync(discordDir)) throw new Error(`Discord directory not found at ${discordDir}`);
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

function cleanLegacy() {
    try {
        for (const file of findCoreFiles()) {
            for (const suffix of [".fakecord.bak", ".blxstncord.bak", ".beecord.bak"]) {
                const bak = file + suffix;
                if (!fs.existsSync(bak)) continue;
                fs.copyFileSync(bak, file);
                try { fs.unlinkSync(bak); } catch { }
                console.log("Restored original file from backup: " + bak);
            }
        }
    } catch { }
}

function cleanVencord() {
    try {
        const apps = fs.readdirSync(discordDir).filter(d => /^app-\d/.test(d));
        for (const a of apps) {
            const res = path.join(discordDir, a, "resources");
            const asarBak = path.join(res, "_app.asar");
            const appDir = path.join(res, "app");
            const idx = path.join(appDir, "index.js");
            if (!fs.existsSync(asarBak) || !fs.existsSync(idx)) continue;
            try {
                if (!/vencord|patcher\.js/i.test(fs.readFileSync(idx, "utf8"))) continue;
                fs.rmSync(appDir, { recursive: true, force: true });
                if (!fs.existsSync(path.join(res, "app.asar"))) fs.renameSync(asarBak, path.join(res, "app.asar"));
                console.log(`Removed legacy Vencord mod from ${a}`);
            } catch (e) { }
        }
    } catch { }
}

function isDiscordRunning() {
    try {
        return /Discord\.exe/i.test(execFileSync("tasklist", ["/fi", "imagename eq Discord.exe", "/fo", "csv", "/nh"], { encoding: "utf8", windowsHide: true }));
    } catch { return false; }
}

const sleepSync = ms => { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { } };

function discordExePaths() {
    try {
        return fs.readdirSync(discordDir).filter(d => /^app-\d/.test(d)).sort((a, b) => cmpVersion(b, a))
            .map(d => path.join(discordDir, d, "Discord.exe")).filter(p => fs.existsSync(p));
    } catch { return []; }
}

function ensureElectronDistribution() {
    try {
        const lsPath = path.join(discordDir, "launcher_settings.toml");
        if (!fs.existsSync(lsPath)) return false;
        const txt = fs.readFileSync(lsPath, "utf8");
        if (!/distribution\s*=\s*"phoenix"/i.test(txt)) return false;
        const bak = lsPath + ".skycord.bak";
        if (!fs.existsSync(bak)) fs.writeFileSync(bak, txt, "utf8");
        const next = txt
            .replace(/distribution\s*=\s*"phoenix"/ig, 'distribution = "app"')
            .replace(/^\s*phoenix_retry\s*=.*\r?\n?/mg, "")
            .trimEnd() + "\r\n";
        fs.writeFileSync(lsPath, next, "utf8");
        console.log('Switched Discord launcher_settings.toml from "phoenix" -> "app" so Skycord loads natively.');
        return true;
    } catch { return false; }
}

function restoreElectronDistribution() {
    try {
        const lsPath = path.join(discordDir, "launcher_settings.toml");
        const bak = lsPath + ".skycord.bak";
        if (fs.existsSync(bak)) {
            fs.copyFileSync(bak, lsPath);
            try { fs.unlinkSync(bak); } catch { }
            console.log("Restored original launcher_settings.toml.");
        }
    } catch { }
}

function launchDiscord() {
    const rootExe = path.join(discordDir, "Discord.exe");
    const lsPath = path.join(discordDir, "launcher_settings.toml");
    const update = path.join(discordDir, "Update.exe");
    const ways = [];
    if (fs.existsSync(rootExe) && fs.existsSync(lsPath)) {
        ways.push(() => spawn(rootExe, ["--distribution=app"], { detached: true, stdio: "ignore", windowsHide: true }));
    }
    if (fs.existsSync(update)) {
        ways.push(() => spawn(update, ["--processStart", "Discord.exe"], { detached: true, stdio: "ignore", windowsHide: true }));
        ways.push(() => spawn("cmd.exe", ["/c", "start", "", update, "--processStart", "Discord.exe"], { detached: true, stdio: "ignore", windowsHide: true }));
    }
    ways.push(() => { const exe = discordExePaths()[0]; if (!exe) throw new Error("Discord.exe not found"); return spawn(exe, [], { detached: true, stdio: "ignore" }); });
    for (let i = 0; i < ways.length; i++) {
        try {
            const child = ways[i]();
            child.on("error", e => console.log("Discord launch (method " + (i + 1) + ") reported error: " + e.message));
            child.unref();
        } catch (e) {
            console.log("Discord launch (method " + (i + 1) + ") failed: " + e.message);
            continue;
        }
        for (let w = 0; w < 12; w++) {
            sleepSync(1000);
            if (isDiscordRunning()) { console.log("Discord restarted successfully."); return true; }
        }
        console.log("Discord has not started yet (method " + (i + 1) + "), trying alternative...");
    }
    return false;
}

function restartDiscord() {
    console.log("Restarting Discord...");
    try {
        execFileSync("taskkill", ["/f", "/t", "/im", "Discord.exe"], { windowsHide: true, stdio: "ignore" });
    } catch { }
    for (let w = 0; w < 20 && isDiscordRunning(); w++) sleepSync(500);
    sleepSync(1500);
    if (!launchDiscord()) {
        console.log("Could not start Discord automatically. Please launch it manually from the desktop or Start Menu shortcut.");
    }
}

function findDiscordIconFiles() {
    const out = [];
    try {
        const rootIco = path.join(discordDir, "app.ico");
        if (fs.existsSync(rootIco)) out.push(rootIco);
        for (const d of fs.readdirSync(discordDir)) {
            if (!/^(app|phoenix)-/i.test(d)) continue;
            const p = path.join(discordDir, d, "app.ico");
            if (fs.existsSync(p)) out.push(p);
        }
    } catch { }
    return out;
}

function setDiscordShortcutIcons(iconPath) {
    try {
        const ps = [
            "$ws = New-Object -ComObject WScript.Shell;",
            "$dirs = @(",
            "  [Environment]::GetFolderPath('DesktopDirectory'),",
            "  (Join-Path $env:APPDATA 'Microsoft\\Windows\\Start Menu\\Programs\\Discord Inc'),",
            "  (Join-Path $env:APPDATA 'Microsoft\\Internet Explorer\\Quick Launch\\User Pinned\\TaskBar')",
            ");",
            "$ico = '" + String(iconPath).replace(/'/g, "''") + "';",
            "foreach ($d in $dirs) {",
            "  if (-not $d -or -not (Test-Path $d)) { continue }",
            "  Get-ChildItem -LiteralPath $d -Filter '*.lnk' -ErrorAction SilentlyContinue | Where-Object { $_.BaseName -match '^Discord' } | ForEach-Object {",
            "    try { $sc = $ws.CreateShortcut($_.FullName); $sc.IconLocation = $ico; $sc.Save() } catch {}",
            "  }",
            "}"
        ].join(" ");
        execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], { windowsHide: true });
        try { execFileSync("ie4uinit.exe", ["-show"], { windowsHide: true }); } catch { }
    } catch { }
}

function applyDiscordIcons() {
    const srcIco = path.join(targetAssetsDir, "skycord.ico");
    if (!fs.existsSync(srcIco)) return;
    let buf;
    try { buf = fs.readFileSync(srcIco); } catch { return; }
    for (const ico of findDiscordIconFiles()) {
        try {
            const bak = ico + ".skycord.bak";
            if (!fs.existsSync(bak)) {
                const cur = fs.readFileSync(ico);
                if (!cur.equals(buf)) fs.writeFileSync(bak, cur);
            }
            fs.writeFileSync(ico, buf);
        } catch { }
    }
    setDiscordShortcutIcons(srcIco + ",0");
}

function restoreDiscordIcons() {
    for (const ico of findDiscordIconFiles()) {
        try {
            const bak = ico + ".skycord.bak";
            if (fs.existsSync(bak)) {
                fs.copyFileSync(bak, ico);
                fs.unlinkSync(bak);
            }
        } catch { }
    }
    const defaultIco = path.join(discordDir, "app.ico");
    setDiscordShortcutIcons((fs.existsSync(defaultIco) ? defaultIco : path.join(discordDir, "Update.exe")) + ",0");
}

function uninstall() {
    console.log("======================================================");
    console.log("               UNINSTALLING SKYCORD");
    console.log("======================================================");
    removeWatcher();
    cleanLegacy();
    cleanVencord();
    restoreDiscordIcons();
    restoreElectronDistribution();
    let n = 0;
    const isAnyMarker = txt => txt.startsWith(MARKER) || LEGACY_MARKERS.some(m => txt.startsWith(m));
    for (const file of findCoreFiles()) {
        const bak = file + ".skycord.bak";
        if (fs.existsSync(bak)) {
            fs.copyFileSync(bak, file);
            fs.unlinkSync(bak);
            n++;
        } else {
            try {
                const cur = fs.readFileSync(file, "utf8");
                if (isAnyMarker(cur)) {
                    fs.writeFileSync(file, "module.exports = require('./core.asar');\n", "utf8");
                    n++;
                }
            } catch { }
        }
    }
    console.log(n ? `Restored ${n} Discord file(s). Skycord has been uninstalled.` : "No active modifications found to remove.");
    if (isDiscordRunning()) restartDiscord();
}

function migrateLegacyUserData() {
    if (!fs.existsSync(legacyBeecordDir)) return;
    const copyIfMissing = (src, dst) => {
        try {
            if (fs.existsSync(src) && !fs.existsSync(dst)) {
                fs.mkdirSync(path.dirname(dst), { recursive: true });
                fs.copyFileSync(src, dst);
                return true;
            }
        } catch { }
        return false;
    };
    let moved = 0;
    if (copyIfMissing(path.join(legacyBeecordDir, "config.json"), path.join(targetRootDir, "config.json"))) moved++;
    if (copyIfMissing(path.join(legacyBeecordDir, "data", "folders.json"), path.join(targetDataDir, "folders.json"))) moved++;
    try {
        const oldLogs = path.join(legacyBeecordDir, "logs");
        if (fs.existsSync(oldLogs)) {
            for (const f of fs.readdirSync(oldLogs)) {
                if (/\.json$/i.test(f) && copyIfMissing(path.join(oldLogs, f), path.join(targetLogsDir, f))) moved++;
            }
        }
    } catch { }
    try {
        const oldThemes = path.join(legacyBeecordDir, "themes");
        const newThemes = path.join(targetRootDir, "themes");
        if (fs.existsSync(oldThemes)) {
            for (const f of fs.readdirSync(oldThemes)) {
                if ((/\.css$/i.test(f) || f === "urls.json") && copyIfMissing(path.join(oldThemes, f), path.join(newThemes, f))) moved++;
            }
        }
    } catch { }
    if (moved) console.log(`Migrated ${moved} user data file(s) from legacy beecord folder.`);
}

function install() {
    console.log("======================================================");
    console.log("                SKYCORD INSTALLATION");
    console.log("======================================================");

    if (fs.existsSync(discordDir)) cleanVencord();
    cleanLegacy();
    const files = findCoreFiles();
    if (!files.length) throw new Error("Could not find discord_desktop_core module. Launch Discord once, close it, and try again.");

    // Create organized folder structure
    for (const dir of [targetRootDir, targetDataDir, targetPluginsDir, targetAssetsDir, targetLogsDir]) {
        fs.mkdirSync(dir, { recursive: true });
    }
    migrateLegacyUserData();

    // 1. Copy core system files (preserve live user folders.json & compiled DLL cache)
    console.log("[1/5] Installing core system files (data/)...");
    if (fs.existsSync(sourceDataDir)) {
        const skipData = new Set(["folders.json", "blxvol.dll", "blxvol.v2.dll"]);
        if (fs.existsSync(path.join(targetDataDir, "update.json"))) skipData.add("update.json");
        copyDirRecursive(sourceDataDir, targetDataDir, skipData);
    }
    const dataFiles = fs.existsSync(targetDataDir) ? fs.readdirSync(targetDataDir) : [];
    console.log(`      Installed ${dataFiles.length} system file(s).`);

    // 2. Copy assets (icons, wallpapers, logos)
    console.log("[2/5] Installing assets and icons (assets/)...");
    if (fs.existsSync(sourceAssetsDir)) {
        copyDirRecursive(sourceAssetsDir, targetAssetsDir);
    }
    const assetFiles = fs.existsSync(targetAssetsDir) ? fs.readdirSync(targetAssetsDir) : [];
    console.log(`      Installed ${assetFiles.length} asset(s).`);

    // 3. Dynamically copy all plugins
    console.log("[3/5] Installing plugins (plugins/)...");
    if (fs.existsSync(sourcePluginsDir)) {
        copyDirRecursive(sourcePluginsDir, targetPluginsDir);
    }
    const installedPlugins = fs.existsSync(targetPluginsDir)
        ? fs.readdirSync(targetPluginsDir).filter(f => /\.js$/i.test(f) && !f.startsWith("_") && !f.startsWith("."))
        : [];
    console.log(`      Detected and installed plugins (${installedPlugins.length}):`);
    installedPlugins.forEach(p => console.log(`       -> ${p}`));

    // 4. Copy safe root files & built-in themes (never overwrite user config, runtime data, or dev folders)
    if (path.resolve(sourceRootDir) !== path.resolve(targetRootDir)) {
        console.log("[4/5] Synchronizing root files & themes...");
        const ignoredRoot = new Set([
            ".git", ".agents", ".github", "logs", "inbox", "node_modules", "data", "plugins", "assets", "tests",
            "server", "installer", "cursor", "desktop", "mobile", "docs", "config.json", "resources.json", "safe-mode", "agents.md", "watcher.pid"
        ]);
        const themeSkip = new Set(["urls.json", ".remote", ".cache", ".trash"]);
        for (const entry of fs.readdirSync(sourceRootDir, { withFileTypes: true })) {
            const low = entry.name.toLowerCase();
            if (ignoredRoot.has(low) || low.startsWith("config.backup-")) continue;
            if (entry.isFile() && /\.js$/i.test(low)) continue; // never copy stray root .js files
            const src = path.join(sourceRootDir, entry.name);
            const dst = path.join(targetRootDir, entry.name);
            if (entry.isDirectory()) {
                copyDirRecursive(src, dst, low === "themes" ? themeSkip : null);
            } else if (entry.isFile()) {
                safeCopyFile(src, dst);
            }
        }
    } else {
        console.log("[4/5] Synchronizing root files...");
    }

    // 5. Patch Discord core
    console.log("[5/5] Patching Discord core...");
    const loaderPath = path.join(targetDataDir, "loader.js");
    const file = files[0];
    const bak = file + ".skycord.bak";
    let original = fs.readFileSync(file, "utf8");

    const isAnyMarker = txt => txt.startsWith(MARKER) || LEGACY_MARKERS.some(m => txt.startsWith(m));
    if (isAnyMarker(original)) {
        let restored = false;
        for (const suffix of [".skycord.bak", ".beecord.bak", ".blxstncord.bak", ".fakecord.bak"]) {
            const oldBak = file + suffix;
            if (fs.existsSync(oldBak)) { original = fs.readFileSync(oldBak, "utf8"); restored = true; break; }
        }
        if (!restored || isAnyMarker(original)) {
            original = "module.exports = require('./core.asar');\n";
        }
        if (!fs.existsSync(bak)) fs.writeFileSync(bak, original);
    } else {
        fs.writeFileSync(bak, original);
    }

    fs.writeFileSync(file, `${MARKER}\nrequire(${JSON.stringify(loaderPath)});\n${original}`);
    ensureElectronDistribution();
    applyDiscordIcons();
    console.log(`\nSuccess! Skycord has been installed to:`);
    console.log(`  Discord: ${file}`);
    console.log(`  Root: ${targetRootDir}`);
    console.log(`  System: ${targetDataDir}`);
    console.log(`  Plugins: ${targetPluginsDir}`);
    console.log(`  Assets: ${targetAssetsDir}`);
    console.log(`  Logs: ${targetLogsDir}`);

    installWatcher();
    if (isDiscordRunning()) {
        restartDiscord();
    } else {
        console.log("\nLaunch Discord. From now on, the enhancement loads automatically.");
    }
}

function showLog() {
    const candidatePaths = [
        path.join(targetLogsDir, "log.txt"),
        path.join(targetLogsDir, "updater.log"),
        path.join(targetRootDir, "log.txt"),
        path.join(targetDataDir, "log.txt"),
        path.join(legacyBeecordDir, "logs", "log.txt"),
        path.join(legacyDataDir, "log.txt")
    ];
    let lf = candidatePaths.find(p => fs.existsSync(p));
    if (!lf) { console.log("No log.txt file found."); return; }
    console.log(`\n=== LOG CONTENT (${lf}) ===\n`);
    console.log(fs.readFileSync(lf, "utf8"));
}

try {
    const cmd = process.argv[2];
    if (cmd === "uninstall") uninstall();
    else if (cmd === "log") showLog();
    else install();
} catch (e) {
    console.error("Error:", e.message);
    process.exit(1);
}
