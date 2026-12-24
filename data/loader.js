// Skycord loader: runs in Discord's main process.
// It reads files from its own folder (renderer.js + plugins/*.js) and runs them in Discord's window.
// Writes log.txt next to itself so you can see what happened.
// Runs media.ps1 for the "Spotify Controls" plugin to bridge Windows media controls.

const electron = require("electron");
const { app, shell, nativeImage, Tray, safeStorage } = electron;
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const os = require("os");
const dns = require("dns");
const net = require("net");

const IPC_NONCE = crypto.randomBytes(16).toString("hex");

const skycordDir = path.join(__dirname, "..");
const logsDir = path.join(skycordDir, "logs");
try { fs.mkdirSync(logsDir, { recursive: true }); } catch { }
const logFile = fs.existsSync(logsDir) ? path.join(logsDir, "log.txt") : path.join(__dirname, "log.txt");
const pluginsDir = fs.existsSync(path.join(skycordDir, "plugins"))
    ? path.join(skycordDir, "plugins")
    : path.join(__dirname, "plugins");
try { fs.writeFileSync(logFile, ""); } catch { }
let logStream = null;
try {
    logStream = fs.createWriteStream(logFile, { flags: "a" });
    logStream.on("error", () => { try { logStream.destroy(); } catch { } logStream = null; });
} catch { }
const log = m => {
    const line = new Date().toLocaleTimeString() + "  " + m + "\n";
    try { if (logStream && !logStream.destroyed) logStream.write(line); else fs.appendFile(logFile, line, () => { }); } catch { }
};

// Serialized atomic file writes (write .tmp then rename so crashes/taskkill never corrupt JSON files)
const atomicQueues = new Map();
function atomicWriteFile(filePath, content) {
    const prev = atomicQueues.get(filePath) || Promise.resolve();
    const next = prev.catch(() => { }).then(async () => {
        const tmp = filePath + ".tmp." + process.pid + "." + Math.random().toString(36).slice(2, 7);
        try {
            await fs.promises.writeFile(tmp, content, "utf8");
            await fs.promises.rename(tmp, filePath);
        } catch (e) {
            try { await fs.promises.unlink(tmp); } catch { }
            await fs.promises.writeFile(filePath, content, "utf8");
        }
    });
    atomicQueues.set(filePath, next);
    next.finally(() => { if (atomicQueues.get(filePath) === next) atomicQueues.delete(filePath); });
    return next;
}
function atomicWriteFileSync(filePath, content) {
    const tmp = filePath + ".tmp." + process.pid;
    try {
        fs.writeFileSync(tmp, content, "utf8");
        fs.renameSync(tmp, filePath);
    } catch {
        try { fs.unlinkSync(tmp); } catch { }
        fs.writeFileSync(filePath, content, "utf8");
    }
}
try { fs.mkdirSync(pluginsDir, { recursive: true }); } catch { }
log("loader started");

// ---------- hardware detection & Discord resource allocator (RAM / CPU / GPU / cache) ----------
const resourcesFile = path.join(skycordDir, "resources.json");
const CPU_PRIORITY_MAP = {
    low: (os.constants && os.constants.priority && os.constants.priority.PRIORITY_LOW) ?? 19,
    below_normal: (os.constants && os.constants.priority && os.constants.priority.PRIORITY_BELOW_NORMAL) ?? 10,
    normal: (os.constants && os.constants.priority && os.constants.priority.PRIORITY_NORMAL) ?? 0,
    above_normal: (os.constants && os.constants.priority && os.constants.priority.PRIORITY_ABOVE_NORMAL) ?? -7,
    high: (os.constants && os.constants.priority && os.constants.priority.PRIORITY_HIGH) ?? -14
};
const VALID_GPU_MODES = new Set(["auto", "boost", "low_end", "disable"]);
const VALID_PRESETS = new Set(["potato", "gaming", "balanced", "performance", "max", "custom"]);

function getHardwareInfo() {
    try {
        const cpus = os.cpus() || [];
        const cpuThreads = Math.max(1, cpus.length || 1);
        const cpuModel = (cpus[0] && cpus[0].model ? String(cpus[0].model) : "Unknown CPU").replace(/\s+/g, " ").trim();
        const totalRamMb = Math.max(1024, Math.round((os.totalmem() || 4 * 1024 ** 3) / (1024 * 1024)));
        const totalRamGb = Math.max(1, Math.round(totalRamMb / 1024));
        const maxSafeRamMb = Math.min(16384, Math.max(1024, Math.floor((totalRamMb * 0.75) / 256) * 256));
        return { cpuModel, cpuThreads, totalRamMb, totalRamGb, maxSafeRamMb };
    } catch {
        return { cpuModel: "Unknown CPU", cpuThreads: 4, totalRamMb: 8192, totalRamGb: 8, maxSafeRamMb: 4096 };
    }
}
const HW_INFO = getHardwareInfo();

function normalizeResources(raw) {
    const r = raw && typeof raw === "object" ? raw : {};
    const preset = VALID_PRESETS.has(r.preset) ? r.preset : "balanced";
    let ramMb = Number(r.ramMb) || 0;
    if (ramMb > 0) ramMb = Math.min(HW_INFO.maxSafeRamMb, Math.max(512, Math.round(ramMb / 128) * 128));
    const cpuPriority = Object.prototype.hasOwnProperty.call(CPU_PRIORITY_MAP, r.cpuPriority) ? r.cpuPriority : "normal";
    let rasterThreads = Number(r.rasterThreads) || 0;
    if (rasterThreads > 0) rasterThreads = Math.min(Math.min(8, HW_INFO.cpuThreads), Math.max(1, Math.round(rasterThreads)));
    const gpuMode = VALID_GPU_MODES.has(r.gpuMode) ? r.gpuMode : "auto";
    let diskCacheMb = Number(r.diskCacheMb) || 0;
    if (diskCacheMb > 0) diskCacheMb = Math.min(2048, Math.max(64, Math.round(diskCacheMb)));
    return {
        preset,
        ramMb,
        cpuPriority,
        rasterThreads,
        gpuMode,
        diskCacheMb,
        noBgThrottle: !!r.noBgThrottle,
        v8OptimizeSize: !!r.v8OptimizeSize
    };
}

function loadResources() {
    try {
        if (fs.existsSync(resourcesFile)) return normalizeResources(JSON.parse(fs.readFileSync(resourcesFile, "utf8")));
    } catch { }
    return normalizeResources({});
}

function saveResources(cfg) {
    const clean = normalizeResources(cfg);
    try { atomicWriteFileSync(resourcesFile, JSON.stringify(clean, null, 2)); }
    catch (e) { log("resources save error: " + e.message); }
    return clean;
}

function buildResourceSwitches(cfg) {
    const switches = [];
    const jsFlags = [];
    if (cfg.ramMb > 0) jsFlags.push("--max-old-space-size=" + cfg.ramMb);
    if (cfg.v8OptimizeSize) jsFlags.push("--optimize-for-size");
    if (jsFlags.length) switches.push(["js-flags", jsFlags.join(" ")]);
    if (cfg.rasterThreads > 0) switches.push(["num-raster-threads", String(cfg.rasterThreads)]);
    if (cfg.diskCacheMb > 0) switches.push(["disk-cache-size", String(cfg.diskCacheMb * 1024 * 1024)]);
    if (cfg.gpuMode === "disable") {
        switches.push(["disable-gpu", null]);
    } else if (cfg.gpuMode === "low_end") {
        switches.push(["disable-frame-rate-limit", null]);
        switches.push(["disable-gpu-vsync", null]);
        switches.push(["disable-gpu-rasterization", null]);
        switches.push(["disable-smooth-scrolling", null]);
    } else {
        // Unlocked 240-700+ FPS GPU pipeline (Direct3D 11 ANGLE + zero-MSAA GPU rasterization + zero-copy)
        switches.push(["disable-frame-rate-limit", null]);
        switches.push(["disable-gpu-vsync", null]);
        switches.push(["use-angle", "d3d11"]);
        switches.push(["gpu-rasterization-msaa-sample-count", "0"]);
        switches.push(["disable-software-rasterizer", null]);
        switches.push(["enable-gpu-rasterization", null]);
        switches.push(["enable-zero-copy", null]);
        switches.push(["ignore-gpu-blocklist", null]);
        switches.push(["disable-features", "UseEcoQoSForBackgroundProcess"]);
    }
    if (cfg.noBgThrottle) {
        switches.push(["disable-renderer-backgrounding", null]);
        switches.push(["disable-background-timer-throttling", null]);
        switches.push(["disable-backgrounding-occluded-windows", null]);
        switches.push(["disable-features", "UseEcoQoSForBackgroundProcess"]);
    }
    return switches;
}

let activeResources = loadResources();
const bootResources = Object.assign({}, activeResources);

function applyBootResourceSwitches(cfg) {
    try {
        if (!app || !app.commandLine) return;
        const sw = buildResourceSwitches(cfg);
        if (!sw.length) return;
        for (const [name, val] of sw) {
            if (name === "js-flags" && val) {
                const existing = app.commandLine.getSwitchValue("js-flags") || "";
                const cleaned = existing.replace(/--max-old-space-size=\d+/g, "").replace(/--optimize-for-size/g, "").trim();
                const merged = (cleaned ? cleaned + " " : "") + val;
                app.commandLine.appendSwitch("js-flags", merged);
            } else if (name === "disable-features" && val) {
                const existing = app.commandLine.getSwitchValue("disable-features") || "";
                const parts = existing.split(",").map(s => s.trim()).filter(Boolean);
                if (!parts.includes(val)) parts.push(val);
                app.commandLine.appendSwitch("disable-features", parts.join(","));
            } else if (val != null) {
                app.commandLine.appendSwitch(name, val);
            } else {
                app.commandLine.appendSwitch(name);
            }
        }
        log("resources: applied boot switches (" + sw.map(([k, v]) => v ? k + "=" + v : k).join(", ") + ")");
    } catch (e) {
        log("resources: switch error: " + (e && e.message || e));
    }
}

function applyCpuPriorityLive(priorityName) {
    const prio = Object.prototype.hasOwnProperty.call(CPU_PRIORITY_MAP, priorityName)
        ? CPU_PRIORITY_MAP[priorityName] : CPU_PRIORITY_MAP.normal;
    let applied = 0, failed = 0;
    const pids = new Set([process.pid]);
    try {
        if (app && typeof app.getAppMetrics === "function") {
            for (const m of app.getAppMetrics()) if (m && m.pid) pids.add(m.pid);
        }
    } catch { }
    for (const pid of pids) {
        try { os.setPriority(pid, prio); applied++; }
        catch { failed++; }
    }
    return { priority: priorityName, applied, failed };
}

function getLiveMetrics() {
    let totalKb = 0, procCount = 0, cpuPct = 0;
    try {
        if (app && typeof app.getAppMetrics === "function") {
            const list = app.getAppMetrics() || [];
            procCount = list.length;
            for (const m of list) {
                if (m && m.memory) totalKb += (m.memory.workingSetSize || 0);
                if (m && m.cpu && typeof m.cpu.percentCPUUsage === "number") cpuPct += m.cpu.percentCPUUsage;
            }
        }
    } catch { }
    if (!totalKb) {
        try { totalKb = Math.round((process.memoryUsage().rss || 0) / 1024); procCount = Math.max(1, procCount); } catch { }
    }
    return {
        ramUsedMb: Math.round(totalKb / 1024),
        procCount,
        cpuPct: Math.round(cpuPct * 10) / 10
    };
}

function resourcesNeedRestart(a, b) {
    return a.ramMb !== b.ramMb || a.rasterThreads !== b.rasterThreads || a.gpuMode !== b.gpuMode
        || a.diskCacheMb !== b.diskCacheMb || a.noBgThrottle !== b.noBgThrottle || a.v8OptimizeSize !== b.v8OptimizeSize;
}

const MANAGED_CLI_RE = /^--(?:js-flags|num-raster-threads|disk-cache-size|disable-frame-rate-limit|disable-gpu-vsync|use-angle|gpu-rasterization-msaa-sample-count|disable-software-rasterizer|enable-gpu-rasterization|disable-gpu-rasterization|enable-zero-copy|ignore-gpu-blocklist|disable-smooth-scrolling|disable-gpu|disable-renderer-backgrounding|disable-background-timer-throttling|disable-backgrounding-occluded-windows)(?:=|$)/i;

function relaunchDiscordWithResources(cfg) {
    try {
        const clean = saveResources(cfg || activeResources);
        activeResources = clean;
        const kept = [];
        const extraDisabledFeatures = new Set();
        for (const rawArg of process.argv.slice(1)) {
            const a = String(rawArg || "");
            if (MANAGED_CLI_RE.test(a)) continue;
            if (/^--disable-features=/i.test(a)) {
                for (const f of a.slice("--disable-features=".length).split(",").map(s => s.trim()).filter(Boolean)) {
                    if (f !== "UseEcoQoSForBackgroundProcess") extraDisabledFeatures.add(f);
                }
                continue;
            }
            kept.push(a);
        }
        const extra = [];
        for (const [k, v] of buildResourceSwitches(clean)) {
            if (k === "disable-features" && v) { extraDisabledFeatures.add(v); continue; }
            extra.push(v != null ? "--" + k + "=" + v : "--" + k);
        }
        if (extraDisabledFeatures.size) extra.push("--disable-features=" + [...extraDisabledFeatures].join(","));
        const args = kept.concat(extra);
        log("resources: relaunching Discord with args: " + (extra.join(" ") || "(default)"));
        mediaStopProc();
        flushPendingDiskWrites();
        app.relaunch({ args });
        if (logStream && !logStream.destroyed) {
            try { logStream.end(() => app.exit(0)); setTimeout(() => app.exit(0), 250); return; } catch { }
        }
        app.exit(0);
    } catch (e) {
        log("resources: relaunch failed: " + (e && e.message || e));
    }
}

// Apply configured switches & CPU priority immediately on loader startup
applyBootResourceSwitches(activeResources);
if (activeResources.cpuPriority !== "normal") {
    applyCpuPriorityLive(activeResources.cpuPriority);
    setTimeout(() => applyCpuPriorityLive(activeResources.cpuPriority), 3500);
}

function listPlugins(dir = pluginsDir, prefix = "") {
    try {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        const list = [];
        for (const e of entries) {
            if (e.name.startsWith("_") || e.name.startsWith(".")) continue;
            if (e.isFile() && /\.js$/i.test(e.name)) {
                list.push(prefix ? path.join(prefix, e.name).replace(/\\/g, "/") : e.name);
            } else if (e.isDirectory()) {
                const sub = listPlugins(path.join(dir, e.name), prefix ? path.join(prefix, e.name) : e.name);
                list.push(...sub);
            }
        }
        return list.sort();
    } catch (e) {
        log("cannot read plugins folder: " + e);
        return [];
    }
}

// Runs every plugin file inside the page in parallel-read batches. Per-wc cancel tokens prevent fast reloads from dropping plugins.
const scanGen = new WeakMap();
const scanActive = new WeakSet();
function wrapPluginCode(f, code) {
    const name = JSON.stringify(f);
    return `(function(){\n` +
        `const Skycord = window.Skycord || window.skycord;\n` +
        `if (!Skycord) return;\n` +
        `Skycord.__file = ${name};\n` +
        `try {\n${code}\n} catch(e) {\n` +
        `  Skycord.__pluginError(${name}, e);\n` +
        `} finally {\n` +
        `  Skycord.__file = null;\n` +
        `}\n` +
        `})();`;
}
async function injectPlugins(wc) {
    if (!wc || wc.isDestroyed()) return;
    const gen = (scanGen.get(wc) || 0) + 1;
    scanGen.set(wc, gen);
    scanActive.add(wc);
    const stale = () => wc.isDestroyed() || scanGen.get(wc) !== gen;
    try {
        const files = listPlugins();
        log("plugin files found: " + (files.join(", ") || "none"));
        const entries = await Promise.all(files.map(async f => {
            try { return { f, code: await fs.promises.readFile(path.join(pluginsDir, f), "utf8") }; }
            catch (e) { log("cannot read " + f + ": " + e); return null; }
        }));
        if (stale()) return;
        const valid = entries.filter(Boolean);
        const BATCH = 10;
        for (let i = 0; i < valid.length; i += BATCH) {
            if (stale()) return;
            const chunk = valid.slice(i, i + BATCH);
            const joined = chunk.map(x => wrapPluginCode(x.f, x.code)).join("\n");
            try {
                await wc.executeJavaScript(joined);
            } catch {
                // fallback to per-file execution if one file in the batch has a parse error
                for (const item of chunk) {
                    if (stale()) return;
                    try {
                        await wc.executeJavaScript(wrapPluginCode(item.f, item.code));
                    } catch (e) {
                        log("plugin " + item.f + " failed to parse/run: " + e);
                        await wc.executeJavaScript(`(window.Skycord||window.skycord)&&(window.Skycord||window.skycord).__pluginError(${JSON.stringify(item.f)},${JSON.stringify(String(e && e.message || e))})`).catch(() => { });
                    }
                }
            }
            if (i + BATCH < valid.length) await new Promise(r => setTimeout(r, 16));
        }
        if (!stale()) {
            await wc.executeJavaScript(`(window.Skycord||window.skycord)&&(window.Skycord||window.skycord).__finishScan(${JSON.stringify(files)},${JSON.stringify(pluginsDir)})`);
        }
    } catch (e) {
        log("plugin injection error: " + e);
    } finally {
        if (scanGen.get(wc) === gen) scanActive.delete(wc);
    }
}

// ---------- live reload of the plugins folder ----------
const pages = new Set();
let hotTimer = null;
function hotReload() {
    if (safeModeReason) return; // safe mode: plugin files are not loaded at all
    clearTimeout(hotTimer);
    hotTimer = setTimeout(async () => {
        for (const wc of [...pages]) {
            if (wc.isDestroyed()) { pages.delete(wc); continue; }
            await injectPlugins(wc);
        }
    }, 800);
}
let pluginWatcher = null;
try {
    pluginWatcher = fs.watch(pluginsDir, { recursive: true }, () => hotReload());
    log("watching the plugins folder for changes (recursive)");
} catch (e) {
    try {
        pluginWatcher = fs.watch(pluginsDir, () => hotReload());
        log("watching the plugins folder for changes");
    } catch (err) {
        log("cannot watch the plugins folder: " + err.message);
    }
}

// ---------- media bridge (Spotify Controls plugin) ----------
const mediaScript = path.join(__dirname, "media.ps1");
const mediaClients = new Set();     // webContents that asked for media updates
const mediaArtSeen = new WeakMap(); // webContents -> version of the album cover it already has
let mediaProc = null, mediaBuf = "", mediaLast = null;
let mediaArt = "", mediaArtKey = null, mediaArtVer = 0;
let mediaCmdN = 0, mediaRestarts = 0;

function mediaSend(wc, o) {
    if (wc.isDestroyed()) { mediaClients.delete(wc); return; }
    const out = Object.assign({}, o);
    delete out.art;
    if (mediaArtKey !== null && mediaArtSeen.get(wc) !== mediaArtVer) {
        out.art = mediaArt;
        mediaArtSeen.set(wc, mediaArtVer);
    }
    out.artKey = mediaArtKey;
    wc.executeJavaScript(
        `window.dispatchEvent(new CustomEvent("skycord-media",{detail:${JSON.stringify(out)}}));`
    ).catch(() => { });
}

function mediaOnLine(line) {
    line = line.trim();
    if (!line) return;
    let o;
    try { o = JSON.parse(line); } catch { log("media: unreadable output: " + line.slice(0, 120)); return; }
    mediaRestarts = 0;
    if (o.error) log("media: " + o.error);
    if (!o.title && !o.playing) {
        if (mediaArt || mediaArtKey !== null) { mediaArt = ""; mediaArtKey = null; mediaArtVer++; }
    } else if (typeof o.art === "string") {
        mediaArt = o.art;
        mediaArtKey = o.key || null;
        mediaArtVer++;
    } else if (o.key && mediaArtKey && o.key !== mediaArtKey) {
        // Track changed and new art hasn't arrived yet: clear stale cover art
        mediaArt = "";
        mediaArtKey = null;
        mediaArtVer++;
    }
    mediaLast = o;
    for (const wc of mediaClients) mediaSend(wc, o);
}

function mediaStart() {
    if (mediaProc) return;
    if (!fs.existsSync(mediaScript)) { log("media: media.ps1 is missing in " + __dirname); return; }
    try { for (const f of fs.readdirSync(__dirname).filter(f => /^media-.*\.cmd(\.tmp)?$/.test(f))) fs.unlinkSync(path.join(__dirname, f)); } catch { }
    mediaBuf = "";
    let p;
    try {
        p = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", mediaScript,
            "-CmdDir", __dirname, "-ParentPid", String(process.pid)], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    } catch (e) { log("media: cannot start PowerShell: " + e.message); return; }
    mediaProc = p;
    if (p.stdin) p.stdin.on("error", () => { });
    p.stdout.setEncoding("utf8");
    p.stdout.on("data", d => {
        mediaBuf += d;
        let i;
        while ((i = mediaBuf.indexOf("\n")) >= 0) { const l = mediaBuf.slice(0, i); mediaBuf = mediaBuf.slice(i + 1); mediaOnLine(l); }
    });
    p.stderr.on("data", d => log("media helper: " + String(d).trim().slice(0, 300)));
    p.on("error", e => { log("media: cannot start PowerShell: " + e.message); if (mediaProc === p) mediaProc = null; });
    p.on("exit", code => {
        const unexpected = mediaProc === p;
        if (unexpected) mediaProc = null;
        log("media: helper exited (" + code + ")");
        if (unexpected && mediaClients.size && mediaRestarts++ < 5) setTimeout(mediaStart, 3000);
    });
    log("media: helper started");
}

function mediaStopProc() {
    const p = mediaProc;
    mediaProc = null;
    if (p) { try { p.kill(); } catch { } }
}

function mediaCommand(wc, msg) {
    const m = /cmd:media:([a-z]+(?::(?:\d{1,9}|[a-z]{2,5}))?)(?![\w:])/.exec(msg);
    if (!m) return;
    const c = m[1];
    if (c === "start") {
        mediaClients.add(wc);
        mediaArtSeen.delete(wc);
        mediaStart();
        if (mediaLast) mediaSend(wc, mediaLast);
        return;
    }
    if (c === "stop") {
        mediaClients.delete(wc);
        if (!mediaClients.size) mediaStopProc();
        return;
    }
    if (!mediaClients.has(wc) || !/^(toggle|next|prev|seek:\d{1,9}|shuffle:(on|off)|repeat:(none|track|list)|volume:\d{1,3}|mute:(on|off))$/.test(c)) return;
    if (mediaProc && mediaProc.stdin && !mediaProc.stdin.destroyed && mediaProc.stdin.writable) {
        try { mediaProc.stdin.write(c + "\n"); return; } catch { }
    }
    try {
        const base = path.join(__dirname, "media-" + Date.now() + "-" + String(mediaCmdN++ % 1000).padStart(3, "0"));
        fs.writeFileSync(base + ".cmd.tmp", c);
        fs.renameSync(base + ".cmd.tmp", base + ".cmd");
    } catch (e) { log("media: cannot write command: " + e.message); }
}

// ---------- disk log persistence (cached + debounced async writes) ----------
const logsCache = {};
const logWriteTimers = new Map();
const logTextQueues = new Map();
const logTextTimers = new Map();

function getCategoryFiles(cat) {
    cat = (cat || "").toLowerCase();
    if (cat.includes("server") || cat === "servers") cat = "servers";
    else if (cat.includes("dm") || cat === "dms") cat = "dms";
    else if (cat.includes("friend") || cat === "friends") cat = "friends";
    else cat = "general";

    const jsonFile = path.join(logsDir, cat + ".json");
    const humanLogFile = path.join(logsDir, cat + ".log");
    return { category: cat, jsonFile, humanLogFile };
}

function getCategoryList(category) {
    if (Array.isArray(logsCache[category])) return logsCache[category];
    const { jsonFile } = getCategoryFiles(category);
    let list = [];
    try {
        if (fs.existsSync(jsonFile)) {
            const parsed = JSON.parse(fs.readFileSync(jsonFile, "utf8"));
            if (Array.isArray(parsed)) list = parsed;
        }
    } catch { list = []; }
    logsCache[category] = list;
    return list;
}

const MAX_HUMAN_LOG_BYTES = 512 * 1024;
function scheduleLogJsonWrite(category) {
    const prev = logWriteTimers.get(category);
    if (prev) clearTimeout(prev);
    logWriteTimers.set(category, setTimeout(() => {
        logWriteTimers.delete(category);
        const { jsonFile } = getCategoryFiles(category);
        const list = logsCache[category] || [];
        atomicWriteFile(jsonFile, JSON.stringify(list)).catch(e => log("disk log json error: " + e.message));
    }, 500));
}

function queueLogTextAppend(category, text) {
    logTextQueues.set(category, (logTextQueues.get(category) || "") + text);
    if (logTextTimers.has(category)) return;
    logTextTimers.set(category, setTimeout(async () => {
        logTextTimers.delete(category);
        const buf = logTextQueues.get(category);
        logTextQueues.delete(category);
        if (!buf) return;
        const { humanLogFile } = getCategoryFiles(category);
        try {
            await fs.promises.appendFile(humanLogFile, buf, "utf8");
            const st = await fs.promises.stat(humanLogFile).catch(() => null);
            if (st && st.size > MAX_HUMAN_LOG_BYTES) {
                const raw = await fs.promises.readFile(humanLogFile, "utf8");
                const trimmed = raw.slice(-Math.floor(MAX_HUMAN_LOG_BYTES / 2));
                const nl = trimmed.indexOf("\n");
                await atomicWriteFile(humanLogFile, nl >= 0 ? trimmed.slice(nl + 1) : trimmed);
            }
        } catch (e) { log("disk log text error: " + e.message); }
    }, 400));
}

function loadAllLogsFromDisk() {
    const cats = ["servers", "dms", "friends"];
    const out = {};
    for (const c of cats) out[c] = getCategoryList(c).slice();
    return out;
}

function saveLogEntryToDisk(item) {
    if (!item || !item.id) return;
    const { category } = getCategoryFiles(item.category || (item.guild ? "servers" : (item.kind ? "friends" : "dms")));
    item.category = category;

    // 1. JSON database (in-memory update + debounced atomic async write)
    let isNew = false;
    try {
        const list = getCategoryList(category);
        const idx = list.findIndex(x => x.id === item.id);
        if (idx >= 0) {
            list[idx] = Object.assign({}, list[idx], item);
        } else {
            isNew = true;
            list.unshift(item);
            if (list.length > 2500) list.pop();
        }
        scheduleLogJsonWrite(category);
    } catch (e) {
        log("disk log json error: " + e.message);
    }

    // 2. Human-readable text log (only append genuinely new entries — prevents replay bloat)
    if (!isNew) return;
    try {
        const timeStr = new Date(item.deleted || item.ts || Date.now()).toLocaleString();
        let text = "";
        if (category === "friends") {
            text = `[${timeStr}] [${item.tag || "FRIEND ACTIVITY"}] User: ${item.name || "Unknown"} (${item.where || ""})\n  ${item.text || item.content || ""}${item.note ? " | " + item.note : ""}\n`;
        } else {
            const where = item.where || (item.guild ? "Server channel" : "DM");
            text = `[${timeStr}] [DELETED MESSAGE] ${where} | Author: ${item.name || "Unknown"} (ID: ${item.author || "?"})\n  Content: ${item.content || "[no text]"}`;
            if (item.attachments && item.attachments.length) {
                text += `\n  Attachments: ` + item.attachments.map(a => a.name + (a.url ? ` (${a.url})` : "")).join(", ");
            }
            if (item.links && item.links.length) {
                text += `\n  Links: ` + item.links.join(", ");
            }
            text += "\n";
        }
        text += "--------------------------------------------------------------------------------\n";
        queueLogTextAppend(category, text);
    } catch (e) {
        log("disk log text error: " + e.message);
    }
}

function removeLogEntryFromDisk(category, id) {
    if (!id) return;
    const cats = category && category !== "all" ? [category] : ["servers", "dms", "friends"];
    for (const c of cats) {
        try {
            const list = getCategoryList(c);
            const next = list.filter(x => x.id !== id);
            if (next.length !== list.length) {
                logsCache[c] = next;
                scheduleLogJsonWrite(c);
            }
        } catch (e) {
            log("disk remove error: " + e.message);
        }
    }
}

function clearCategoryFromDisk(category) {
    const cats = (!category || category === "all") ? ["servers", "dms", "friends"] : [category];
    const timestamp = new Date().toLocaleString();
    for (const c of cats) {
        try {
            logsCache[c] = [];
            scheduleLogJsonWrite(c);
            queueLogTextAppend(c, `\n[${timestamp}] --- LOG CATEGORY CLEARED: ${c.toUpperCase()} ---\n\n`);
            log("cleared disk logs for " + c);
        } catch (e) {
            log("disk clear error for " + c + ": " + e.message);
        }
    }
}

// ---------- disk config & folders persistence (debounced async writes + DPAPI secret protection) ----------
const configFile = path.join(skycordDir, "config.json");
const foldersFile = path.join(skycordDir, "data", "folders.json");
const clientAuthFile = path.join(skycordDir, "data", "client-auth.bin");
let pendingConfigData = null, configWriteTimer = null;
let pendingFoldersData = null, foldersWriteTimer = null;

function canUseSafeStorage() {
    try { return !!(safeStorage && typeof safeStorage.isEncryptionAvailable === "function" && safeStorage.isEncryptionAvailable()); }
    catch { return false; }
}
function dpapiProtect(plain) {
    if (!plain || typeof plain !== "string" || plain.startsWith("dpapi:")) return plain;
    if (!canUseSafeStorage()) return plain;
    try { return "dpapi:" + safeStorage.encryptString(plain).toString("base64"); } catch { return plain; }
}
function dpapiUnprotect(val) {
    if (!val || typeof val !== "string" || !val.startsWith("dpapi:")) return val;
    if (!canUseSafeStorage()) return "";
    try { return safeStorage.decryptString(Buffer.from(val.slice(6), "base64")); } catch { return ""; }
}
function cloneWithProtectedSecrets(cfg, protect) {
    if (!cfg || typeof cfg !== "object") return cfg;
    const out = Object.assign({}, cfg);
    if (cfg.settings && typeof cfg.settings === "object") {
        out.settings = Object.assign({}, cfg.settings);
        const ec = cfg.settings["encrypt-chat"];
        if (ec && typeof ec === "object" && typeof ec.password === "string" && ec.password) {
            out.settings["encrypt-chat"] = Object.assign({}, ec, {
                password: protect ? dpapiProtect(ec.password) : dpapiUnprotect(ec.password)
            });
        }
    }
    return out;
}
function scrubExportConfig(cfg) {
    if (!cfg || typeof cfg !== "object") return { enabled: {}, settings: {}, themes: [], flags: {} };
    const out = JSON.parse(JSON.stringify(cfg));
    if (out.settings && typeof out.settings === "object") {
        if (out.settings["encrypt-chat"]) delete out.settings["encrypt-chat"].password;
        if (out.settings["passcode-lock"]) delete out.settings["passcode-lock"].data;
        if (out.settings["leak-guard"]) delete out.settings["leak-guard"].words;
    }
    return out;
}

let cachedClientSecret = null;
function getClientSecret() {
    if (cachedClientSecret) return cachedClientSecret;
    try {
        if (fs.existsSync(clientAuthFile)) {
            const raw = fs.readFileSync(clientAuthFile, "utf8").trim();
            const dec = raw.startsWith("dpapi:") ? dpapiUnprotect(raw) : raw;
            if (/^[a-f0-9]{64}$/i.test(dec)) { cachedClientSecret = dec; return dec; }
        }
    } catch { }
    const fresh = crypto.randomBytes(32).toString("hex");
    cachedClientSecret = fresh;
    try { atomicWriteFileSync(clientAuthFile, dpapiProtect(fresh)); } catch { }
    return fresh;
}
function clientAuthTokenFor(userId) {
    const uid = String(userId || "").trim();
    if (!/^\d{15,22}$/.test(uid)) return "";
    try { return crypto.createHmac("sha256", getClientSecret()).update("skycord-user:" + uid).digest("hex"); }
    catch { return ""; }
}

function loadDiskConfig() {
    if (pendingConfigData) return pendingConfigData;
    try {
        if (fs.existsSync(configFile)) return cloneWithProtectedSecrets(JSON.parse(fs.readFileSync(configFile, "utf8")), false);
    } catch (e) { log("cannot read config.json: " + e); }
    return null;
}

function saveDiskConfig(data) {
    if (!data || typeof data !== "object" || Array.isArray(data)) return;
    pendingConfigData = data;
    if (configWriteTimer) clearTimeout(configWriteTimer);
    configWriteTimer = setTimeout(() => {
        configWriteTimer = null;
        const snap = pendingConfigData;
        if (snap) atomicWriteFile(configFile, JSON.stringify(cloneWithProtectedSecrets(snap, true), null, 2)).catch(e => log("cannot write config.json: " + e));
    }, 200);
}

function loadDiskFolders() {
    if (pendingFoldersData) return pendingFoldersData;
    try {
        if (fs.existsSync(foldersFile)) return JSON.parse(fs.readFileSync(foldersFile, "utf8"));
    } catch (e) { log("cannot read folders.json: " + e); }
    return null;
}

function saveDiskFolders(data) {
    if (!data || typeof data !== "object") return;
    pendingFoldersData = data;
    if (foldersWriteTimer) clearTimeout(foldersWriteTimer);
    foldersWriteTimer = setTimeout(() => {
        foldersWriteTimer = null;
        const snap = pendingFoldersData;
        if (snap) atomicWriteFile(foldersFile, JSON.stringify(snap, null, 2)).catch(e => log("cannot write folders.json: " + e));
    }, 200);
}

function flushPendingDiskWrites() {
    for (const [cat, t] of logWriteTimers) {
        clearTimeout(t);
        try { atomicWriteFileSync(getCategoryFiles(cat).jsonFile, JSON.stringify(logsCache[cat] || [])); } catch { }
    }
    logWriteTimers.clear();
    for (const [cat, t] of logTextTimers) {
        clearTimeout(t);
        const buf = logTextQueues.get(cat);
        if (buf) { try { fs.appendFileSync(getCategoryFiles(cat).humanLogFile, buf, "utf8"); } catch { } }
    }
    logTextTimers.clear();
    logTextQueues.clear();
    if (configWriteTimer && pendingConfigData) {
        clearTimeout(configWriteTimer); configWriteTimer = null;
        try { atomicWriteFileSync(configFile, JSON.stringify(cloneWithProtectedSecrets(pendingConfigData, true), null, 2)); } catch { }
    }
    if (foldersWriteTimer && pendingFoldersData) {
        clearTimeout(foldersWriteTimer); foldersWriteTimer = null;
        try { atomicWriteFileSync(foldersFile, JSON.stringify(pendingFoldersData, null, 2)); } catch { }
    }
}

// the shared ranks registry (distributed by the repo auto-updater; read-only on clients)
const ranksFile = path.join(skycordDir, "data", "ranks.json");
function loadDiskRanks() {
    try {
        if (fs.existsSync(ranksFile)) return JSON.parse(fs.readFileSync(ranksFile, "utf8").replace(/^﻿/, ""));
    } catch (e) { log("cannot read ranks.json: " + e); }
    return null;
}

// ---- live ranks sync from the server (Cloudflare Worker); falls back to the bundled ranks.json offline ----
// Done in the main process so Discord's page CSP can't block it; results are injected + an event fired.
let ranksSyncWC = null, ranksSyncTimer = null, liveRanksCache = null, ranksRetryTimer = null, ranksRetryCount = 0;
let cachedRanksServer = { mtime: -1, url: null };
function ranksServerUrl() {
    try {
        const st = fs.existsSync(ranksFile) ? fs.statSync(ranksFile) : null;
        const mt = st ? st.mtimeMs : 0;
        if (cachedRanksServer.mtime === mt) return cachedRanksServer.url;
        const r = mt ? loadDiskRanks() : null;
        const u = (r && typeof r.server === "string" && /^https?:\/\//.test(r.server)) ? r.server.replace(/\/+$/, "") : null;
        cachedRanksServer = { mtime: mt, url: u };
        return u;
    } catch { }
    return cachedRanksServer.url || null;
}

// ---- HWID (per-machine access control for the owner's own mod) ----
// A stable, hashed id for this machine. Seeded from the Windows MachineGuid (falls back to
// hostname + non-internal MAC addresses). Only the SHA-256 hash ever leaves the machine — the raw
// MachineGuid is never sent or stored — so it bans a device without being a reversible fingerprint.
let cachedHwid = null, hwidPromise = null, banCheckPromise = null;
function hwidFromSeed(seed) {
    if (!seed) {
        try {
            const ifs = os.networkInterfaces(); const macs = [];
            for (const k of Object.keys(ifs || {})) for (const ni of (ifs[k] || [])) if (ni.mac && ni.mac !== "00:00:00:00:00:00" && !ni.internal) macs.push(ni.mac);
            seed = os.hostname() + "|" + macs.sort().join(",");
        } catch { }
    }
    if (!seed) seed = "unknown";
    try { return crypto.createHash("sha256").update("skycord-hwid:" + seed).digest("hex").slice(0, 32); } catch { return ""; }
}
function machineHwidAsync() {
    if (cachedHwid) return Promise.resolve(cachedHwid);
    if (hwidPromise) return hwidPromise;
    hwidPromise = new Promise(resolve => {
        try {
            require("child_process").execFile("reg", ["query", "HKLM\\SOFTWARE\\Microsoft\\Cryptography", "/v", "MachineGuid"],
                { windowsHide: true, timeout: 4000 }, (_err, stdout) => {
                    let seed = "";
                    try {
                        const m = String(stdout || "").match(/MachineGuid\s+REG_SZ\s+([A-Fa-f0-9-]+)/i);
                        if (m) seed = m[1];
                    } catch { }
                    cachedHwid = hwidFromSeed(seed);
                    resolve(cachedHwid);
                });
        } catch {
            cachedHwid = hwidFromSeed("");
            resolve(cachedHwid);
        }
    });
    return hwidPromise;
}
function machineHwid() {
    if (cachedHwid) return cachedHwid;
    machineHwidAsync();
    return hwidFromSeed("");
}
// Ask the server whether THIS machine's HWID is banned. Cached per Electron process; fail-open on error/timeout.
function checkHwidBan() {
    if (banCheckPromise) return banCheckPromise;
    banCheckPromise = (async () => {
        const base = ranksServerUrl();
        const hwid = await machineHwidAsync();
        if (!base || !hwid || typeof fetch !== "function") return null;
        try {
            const opts = { cache: "no-store" };
            try { opts.signal = AbortSignal.timeout(5000); } catch { }
            const res = await fetch(base + "/banned?hwid=" + encodeURIComponent(hwid), opts);
            if (!res.ok) return null;
            const d = await res.json();
            return (d && d.banned) ? { banned: true, reason: String(d.reason || "") } : null;
        } catch { return null; }
    })();
    return banCheckPromise;
}
// Full-screen "access blocked" screen with a live countdown, injected into the page. After it
// finishes the loader closes Discord (see dom-ready). secs = countdown length; reason = owner's note.
function banScreenJs(secs, reason) {
    const msg = reason ? reason : "Twoje urządzenie zostało zbanowane w Skycord.";
    return `(function(){try{
        if(document.getElementById('skycord-banned-screen'))return;
        var left=${secs|0};
        var ov=document.createElement('div');ov.id='skycord-banned-screen';
        ov.style.cssText='position:fixed;inset:0;z-index:2147483646;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;background:radial-gradient(circle at 50% 34%,#2a0e12,#0b0608 72%);color:#f3d6da;font-family:gg sans,sans-serif;padding:6vw;-webkit-app-region:no-drag;user-select:none';
        var h=document.createElement('div');h.textContent='⛔ Dostęp zablokowany';h.style.cssText='font:900 clamp(26px,6vw,64px) gg sans,sans-serif;color:#fff;letter-spacing:-1px;text-shadow:0 8px 40px #b0313f';ov.appendChild(h);
        var p=document.createElement('div');p.textContent=${JSON.stringify(msg)};p.style.cssText='margin-top:14px;font:600 clamp(13px,2.2vw,20px) gg sans,sans-serif;max-width:720px;color:#e7b9c0;line-height:1.45';ov.appendChild(p);
        var lbl=document.createElement('div');lbl.textContent='Discord zostanie zamknięty za…';lbl.style.cssText='margin-top:30px;font:800 14px gg sans,sans-serif;color:#f3d6da;text-transform:uppercase;letter-spacing:.08em';ov.appendChild(lbl);
        var n=document.createElement('div');n.style.cssText='font:900 clamp(48px,11vw,120px) gg sans,sans-serif;color:#ff5b6e;font-variant-numeric:tabular-nums;text-shadow:0 0 34px #ff5b6e66;margin-top:4px';ov.appendChild(n);
        n.textContent=left;
        (document.body||document.documentElement).appendChild(ov);
        var t=setInterval(function(){left--;if(left<=0){clearInterval(t);n.textContent='0';lbl.textContent='Zamykanie…';}else{n.textContent=left;}},1000);
    }catch(e){}})();`;
}
function livePages(extraWc) {
    const out = new Set();
    for (const wc of [...pages]) {
        if (!wc || wc.isDestroyed()) pages.delete(wc);
        else out.add(wc);
    }
    if (extraWc && !extraWc.isDestroyed()) out.add(extraWc);
    return out;
}
function broadcastJs(js, extraWc) {
    const targets = livePages(extraWc);
    return Promise.all([...targets].map(t => t.executeJavaScript(js).catch(() => { })));
}
function fetchOpts(extra) {
    const o = Object.assign({ cache: "no-store" }, extra || {});
    try { if (!o.signal && typeof AbortSignal !== "undefined" && AbortSignal.timeout) o.signal = AbortSignal.timeout(10000); } catch { }
    return o;
}
async function syncRanksFromServer(wc) {
    const base = ranksServerUrl();
    if (!base || typeof fetch !== "function") return;
    if (!livePages(wc).size) return;
    try {
        const res = await fetch(base + "/ranks", fetchOpts());
        if (!res.ok) throw new Error("HTTP " + res.status);
        const data = await res.json();
        if (!data || typeof data !== "object" || !data.ranks) return;
        data.__synced = true;
        liveRanksCache = data;
        ranksRetryCount = 0;
        if (ranksRetryTimer) { clearTimeout(ranksRetryTimer); ranksRetryTimer = null; }
        const payload = JSON.stringify(data);
        const js = `window.__skycordRanks = Object.assign({}, window.__skycordRanks, ${payload}); window.dispatchEvent(new CustomEvent("skycord-ranks"));`;
        await broadcastJs(js, wc);
    } catch (e) {
        if (ranksRetryCount < 4) {
            const delay = [4000, 8000, 15000, 30000][ranksRetryCount++];
            log("ranks sync failed (" + (e && e.message || e) + "), retrying in " + (delay / 1000) + "s");
            if (ranksRetryTimer) clearTimeout(ranksRetryTimer);
            ranksRetryTimer = setTimeout(() => { ranksRetryTimer = null; syncRanksFromServer(null); }, delay);
        }
    }
}
function startRanksSync(wc) {
    ranksSyncWC = wc;
    syncRanksFromServer(wc);
    if (!ranksSyncTimer) ranksSyncTimer = setInterval(() => syncRanksFromServer(null), 3 * 60 * 1000);
}

// ---- live broadcast events (confetti / announcements / …) pushed by the owner via the server ----
// Polled adaptively (30s active, 120s when hidden) across all live windows to protect Cloudflare KV quota.
let eventPollWC = null, eventPollTimer = null, lastEventId = 0, lastEventPollAt = 0;
function hasVisiblePage() {
    for (const wc of livePages()) {
        try {
            const w = electron.BrowserWindow.fromWebContents(wc);
            if (w && !w.isDestroyed() && w.isVisible() && !w.isMinimized()) return true;
        } catch { }
    }
    return false;
}
async function pollEvent(wc) {
    const base = ranksServerUrl();
    if (!base || typeof fetch !== "function" || !livePages(wc).size) return;
    try {
        const res = await fetch(base + "/event?_=" + Date.now(), fetchOpts());
        if (!res.ok) return;
        const e = await res.json();
        if (!e || !e.id || e.id === lastEventId) return;
        lastEventId = e.id;
        await broadcastJs(`window.dispatchEvent(new CustomEvent("skycord-event",{detail:${JSON.stringify(e)}}));`, wc);
    } catch { /* offline / no event endpoint yet: ignore */ }
}
// persistent owner-controlled state (message of the day, poll, giveaway, countdown, accent) — polled
// alongside events and injected as window.__skycordState with a "skycord-state" event when it changes.
let lastStateJson = "", pollSeq = 0, lastVotedPoll = null;
async function pollState(wc) {
    const base = ranksServerUrl();
    if (!base || typeof fetch !== "function" || !livePages(wc).size) return;
    const seqAtStart = pollSeq;
    try {
        const res = await fetch(base + "/state?_=" + Date.now(), fetchOpts());
        if (!res.ok) return;
        const data = (await res.json()) || {};
        if (seqAtStart !== pollSeq) return; // a newer POST /poll/vote just completed while GET /state was in flight
        if (data.poll && lastVotedPoll && data.poll.id === lastVotedPoll.id && data.poll.open !== false && Number(data.poll.rev || 0) < Number(lastVotedPoll.rev || 0)) {
            data.poll = lastVotedPoll; // never revert to an older edge-cached KV poll revision
        } else if (!data.poll && lastVotedPoll) {
            lastVotedPoll = null;
        }
        const js = JSON.stringify(data);
        if (js === lastStateJson) return;
        lastStateJson = js;
        await broadcastJs(`window.__skycordState=${js};window.dispatchEvent(new CustomEvent("skycord-state"));`, wc);
    } catch { /* offline / no /state endpoint yet: ignore */ }
}
let voteChain = Promise.resolve();
// client -> server POST for a poll vote / giveaway entry (page can't fetch the 3rd-party origin under CSP)
function skycordInteract(path, payload) {
    const base = ranksServerUrl();
    if (!base || typeof fetch !== "function") return;
    if (path === "/poll/vote") pollSeq++;
    const run = async () => {
        try {
            const signed = Object.assign({}, payload);
            const tok = clientAuthTokenFor(signed.userId);
            if (tok) signed.authToken = tok;
            const res = await fetch(base + path, fetchOpts({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(signed) }));
            let d = null;
            try { d = await res.json(); } catch { }
            if (res.ok && d && d.poll && livePages().size) {
                pollSeq++;
                lastVotedPoll = d.poll;
                const pJs = JSON.stringify(d.poll);
                try {
                    const prev = lastStateJson ? JSON.parse(lastStateJson) : {};
                    prev.poll = d.poll;
                    lastStateJson = JSON.stringify(prev);
                } catch { lastStateJson = ""; }
                await broadcastJs(`window.__skycordState=Object.assign({},window.__skycordState||{},{poll:${pJs}});window.dispatchEvent(new CustomEvent("skycord-state"));`);
                return;
            }
            lastStateJson = "";
            pollState(null);
        } catch { }
    };
    if (path === "/poll/vote") voteChain = voteChain.then(run, run);
    else run();
}
function skycordProfileSave(payload, targetWc) {
    const base = ranksServerUrl();
    const wc = (targetWc && !targetWc.isDestroyed()) ? targetWc : ([...livePages()][0] || null);
    const reqId = payload && payload.reqId ? String(payload.reqId) : "";
    const emit = detail => {
        if (wc && !wc.isDestroyed()) {
            wc.executeJavaScript(`window.dispatchEvent(new CustomEvent("skycord-profile-save-res",{detail:${JSON.stringify(detail)}}));`).catch(() => { });
        }
    };
    if (!base || typeof fetch !== "function") { emit({ reqId, ok: false, error: "Ranks server not configured" }); return; }
    (async () => {
        try {
            const signed = Object.assign({}, payload);
            const tok = clientAuthTokenFor(signed.userId);
            if (tok) signed.authToken = tok;
            const res = await fetch(base + "/profile/save", fetchOpts({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(signed) }));
            let d = {};
            try { d = await res.json(); } catch { }
            if (res.ok && d && d.ok) {
                if (d.customProfiles) {
                    if (liveRanksCache) liveRanksCache = Object.assign({}, liveRanksCache, { customProfiles: d.customProfiles });
                    await broadcastJs(`window.__skycordRanks=Object.assign({},window.__skycordRanks,{customProfiles:${JSON.stringify(d.customProfiles)}});window.dispatchEvent(new CustomEvent("skycord-ranks"));`, wc);
                }
                emit({ reqId, ok: true, profile: d.profile || null });
            } else {
                emit({ reqId, ok: false, status: res.status, error: (d && d.error) || ("HTTP " + res.status) });
            }
        } catch (e) { emit({ reqId, ok: false, error: (e && e.message) || "Network error" }); }
    })();
}
function skycordHandleCheck(payload, targetWc) {
    const base = ranksServerUrl();
    const wc = (targetWc && !targetWc.isDestroyed()) ? targetWc : ([...livePages()][0] || null);
    const reqId = payload && payload.reqId ? String(payload.reqId) : "";
    const emit = detail => {
        if (wc && !wc.isDestroyed()) {
            wc.executeJavaScript(`window.dispatchEvent(new CustomEvent("skycord-handle-check-res",{detail:${JSON.stringify(detail)}}));`).catch(() => { });
        }
    };
    if (!base || typeof fetch !== "function") { emit({ reqId, ok: false, error: "Offline" }); return; }
    (async () => {
        try {
            const qs = "handle=" + encodeURIComponent(String(payload.handle || "")) + "&userId=" + encodeURIComponent(String(payload.userId || ""));
            const res = await fetch(base + "/handle/check?" + qs, fetchOpts());
            let d = {};
            try { d = await res.json(); } catch { }
            emit(Object.assign({ reqId, ok: res.ok, status: res.status }, d));
        } catch (e) { emit({ reqId, ok: false, error: (e && e.message) || "Network error" }); }
    })();
}

// ---- Cross-Device Cloud Sync (PC <-> Mobile: Folders, Config & Logs, Full Two-Way + Deletions) ----
const syncMetaFile = path.join(__dirname, "sync-meta.json");
let cloudSyncUid = "", cloudPushTimer = null, cloudPullTimer = null, cloudPullBusy = false;
let cloudDirty = { config: false, folders: false, logs: false, removeLogIds: [], clearLogCat: "" };

function loadSyncMeta() {
    try {
        if (fs.existsSync(syncMetaFile)) {
            const parsed = JSON.parse(fs.readFileSync(syncMetaFile, "utf8"));
            if (parsed && typeof parsed === "object" && parsed.deviceId) return parsed;
        }
    } catch { }
    const fresh = {
        deviceId: "pc_" + crypto.randomBytes(8).toString("hex"),
        configAt: 0,
        foldersAt: 0,
        logsAt: 0
    };
    saveSyncMeta(fresh);
    return fresh;
}
function saveSyncMeta(meta) {
    try { fs.writeFileSync(syncMetaFile, JSON.stringify(meta)); } catch { }
}
const syncMeta = loadSyncMeta();

function getPcDeviceName() {
    try {
        const hn = String(os.hostname() || "").trim();
        return hn ? ("Windows PC (" + hn.slice(0, 28) + ")") : "Windows PC";
    } catch { return "Windows PC"; }
}

function buildCloudSyncPayload(uid, sections) {
    const tok = clientAuthTokenFor(uid);
    if (!tok) return null;
    const sec = sections || { config: true, folders: true, logs: true };
    const out = {
        userId: uid,
        authToken: tok,
        deviceId: syncMeta.deviceId,
        deviceName: getPcDeviceName(),
        platform: "windows",
        isMobile: false
    };
    if (sec.config) {
        const cfg = loadDiskConfig();
        if (cfg) out.config = cfg;
    }
    if (sec.folders) {
        const folders = loadDiskFolders();
        if (folders) out.folders = folders;
    }
    if (sec.logs) {
        const logs = loadAllLogsFromDisk();
        out.logs = {
            servers: (logs.servers || []).slice(0, 200),
            dms: (logs.dms || []).slice(0, 200),
            friends: (logs.friends || []).slice(0, 200)
        };
    }
    if (Array.isArray(sec.removeLogIds) && sec.removeLogIds.length) out.removeLogIds = sec.removeLogIds.slice(0, 100);
    if (sec.removeLogId) out.removeLogId = String(sec.removeLogId);
    if (sec.clearLogCat) out.clearLogCat = String(sec.clearLogCat);
    return out;
}

async function pushCloudSyncNow(uid, sections) {
    const base = ranksServerUrl();
    const targetUid = String(uid || cloudSyncUid || "").trim();
    if (!base || !/^\d{15,22}$/.test(targetUid) || typeof fetch !== "function") return false;
    const body = buildCloudSyncPayload(targetUid, sections);
    if (!body) return false;
    try {
        const res = await fetch(base + "/sync/push", fetchOpts({
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body)
        }));
        if (!res.ok) return false;
        const d = await res.json().catch(() => null);
        if (d && d.ok) {
            if (d.configAt && body.config !== undefined) syncMeta.configAt = Math.max(syncMeta.configAt || 0, Number(d.configAt));
            if (d.foldersAt && body.folders !== undefined) syncMeta.foldersAt = Math.max(syncMeta.foldersAt || 0, Number(d.foldersAt));
            if (d.logsAt && (body.logs !== undefined || body.removeLogId || body.removeLogIds || body.clearLogCat)) {
                syncMeta.logsAt = Math.max(syncMeta.logsAt || 0, Number(d.logsAt));
            }
            saveSyncMeta(syncMeta);
            return true;
        }
        return false;
    } catch { return false; }
}

function scheduleCloudSyncPush(dirty) {
    if (!cloudSyncUid) return;
    if (dirty && typeof dirty === "object") {
        if (dirty.config) cloudDirty.config = true;
        if (dirty.folders) cloudDirty.folders = true;
        if (dirty.logs) cloudDirty.logs = true;
        if (dirty.removeLogId) {
            cloudDirty.logs = true;
            cloudDirty.removeLogIds.push(String(dirty.removeLogId));
        }
        if (dirty.clearLogCat) {
            cloudDirty.logs = true;
            cloudDirty.clearLogCat = String(dirty.clearLogCat);
        }
    } else {
        cloudDirty.config = true;
        cloudDirty.folders = true;
        cloudDirty.logs = true;
    }
    clearTimeout(cloudPushTimer);
    cloudPushTimer = setTimeout(() => {
        cloudPushTimer = null;
        const batch = {
            config: cloudDirty.config,
            folders: cloudDirty.folders,
            logs: cloudDirty.logs,
            removeLogIds: cloudDirty.removeLogIds.slice(),
            clearLogCat: cloudDirty.clearLogCat
        };
        cloudDirty = { config: false, folders: false, logs: false, removeLogIds: [], clearLogCat: "" };
        if (batch.config || batch.folders || batch.logs) {
            pushCloudSyncNow(cloudSyncUid, batch);
        }
    }, 1200);
}

function mergeRemoteConfigIntoDisk(remoteCfg) {
    const local = loadDiskConfig() || { enabled: {}, settings: {}, themes: [], favorites: [], flags: {} };
    const nextEnabled = Object.assign({}, local.enabled || {}, remoteCfg.enabled || {});
    if (local.enabled && Object.prototype.hasOwnProperty.call(local.enabled, "spotify")) {
        nextEnabled.spotify = local.enabled.spotify;
    }
    const nextSettings = Object.assign({}, local.settings || {});
    if (remoteCfg.settings && typeof remoteCfg.settings === "object") {
        for (const [k, v] of Object.entries(remoteCfg.settings)) {
            if (k === "passcode-lock" || k === "spotify") continue;
            if (k === "encrypt-chat" && v && typeof v === "object") {
                const prevPwd = local.settings && local.settings["encrypt-chat"] && local.settings["encrypt-chat"].password;
                nextSettings[k] = Object.assign({}, v, prevPwd ? { password: prevPwd } : {});
            } else if (k === "dm-folders" && v && typeof v === "object") {
                const prevDmf = (local.settings && local.settings["dm-folders"] && typeof local.settings["dm-folders"] === "object") ? local.settings["dm-folders"] : {};
                nextSettings[k] = Object.assign({}, prevDmf, v);
            } else {
                nextSettings[k] = v;
            }
        }
    }
    const merged = Object.assign({}, local, {
        enabled: nextEnabled,
        settings: nextSettings,
        themes: Array.isArray(remoteCfg.themes) ? remoteCfg.themes : (local.themes || []),
        favorites: Array.isArray(remoteCfg.favorites) ? remoteCfg.favorites : (local.favorites || []),
        flags: Object.assign({}, local.flags || {}, remoteCfg.flags || {})
    });
    saveDiskConfig(merged);
    return merged;
}

async function pullCloudSyncFromServer(uid, wc, opts) {
    const base = ranksServerUrl();
    const targetUid = String(uid || cloudSyncUid || "").trim();
    if (!base || !/^\d{15,22}$/.test(targetUid) || typeof fetch !== "function" || cloudPullBusy) return;
    const tok = clientAuthTokenFor(targetUid);
    if (!tok) return;
    cloudPullBusy = true;
    try {
        const res = await fetch(base + "/sync/pull", fetchOpts({
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ userId: targetUid, authToken: tok })
        }));
        if (!res.ok) return;
        const d = await res.json().catch(() => null);
        if (!d || !d.ok) return;

        // First-time cloud seed: if cloud has never been populated yet, upload PC state once
        if (opts && opts.seedIfEmpty && (!d.updatedAt || (!d.folders && !d.config))) {
            const needSeed = {
                config: !d.config,
                folders: !d.folders,
                logs: !d.updatedAt
            };
            if (needSeed.config || needSeed.folders || needSeed.logs) {
                await pushCloudSyncNow(targetUid, needSeed);
            }
            if (!d.updatedAt) return;
        }

        let foldersChanged = false, configChanged = false, logsChanged = false;
        const remoteFoldersAt = Number(d.foldersAt || 0);
        const remoteConfigAt = Number(d.configAt || 0);
        const remoteLogsAt = Number(d.logsAt || 0);

        // 1. Apply newer DM Folders from another device (including removals or empty folders!)
        if (d.folders && typeof d.folders === "object" && remoteFoldersAt > (syncMeta.foldersAt || 0) && d.foldersBy !== syncMeta.deviceId) {
            saveDiskFolders(d.folders);
            syncMeta.foldersAt = remoteFoldersAt;
            foldersChanged = true;
        } else if (remoteFoldersAt > (syncMeta.foldersAt || 0)) {
            syncMeta.foldersAt = remoteFoldersAt;
        }

        // 2. Apply newer Config (enabled plugins & settings) from another device
        let mergedConfig = null;
        if (d.config && typeof d.config === "object" && remoteConfigAt > (syncMeta.configAt || 0) && d.configBy !== syncMeta.deviceId) {
            mergedConfig = mergeRemoteConfigIntoDisk(d.config);
            syncMeta.configAt = remoteConfigAt;
            configChanged = true;
        } else if (remoteConfigAt > (syncMeta.configAt || 0)) {
            syncMeta.configAt = remoteConfigAt;
        }

        // 3. Apply newer Logs (both additions AND deletions/clears) from another device
        const deletedLogIds = Array.isArray(d.deletedLogIds) ? d.deletedLogIds.map(String) : [];
        const clearedLogAt = (d.clearedLogAt && typeof d.clearedLogAt === "object") ? d.clearedLogAt : {};
        if (remoteLogsAt > (syncMeta.logsAt || 0) && d.logsBy !== syncMeta.deviceId) {
            const delSet = new Set(deletedLogIds);
            for (const cat of ["servers", "dms", "friends"]) {
                let cur = getCategoryList(cat);
                const beforeLen = cur.length;
                const minTs = Number(clearedLogAt[cat] || 0);
                if (delSet.size > 0 || minTs > 0) {
                    cur = cur.filter(x => {
                        if (!x || !x.id) return false;
                        if (delSet.has(String(x.id))) return false;
                        const ts = Number(x.deleted || x.ts || x.at || 0);
                        if (minTs > 0 && ts > 0 && ts < minTs) return false;
                        return true;
                    });
                }
                let catChanged = cur.length !== beforeLen;
                const incoming = (d.logs && Array.isArray(d.logs[cat])) ? d.logs[cat] : [];
                const have = new Set(cur.map(x => String(x && x.id)));
                for (const item of incoming) {
                    if (!item || !item.id) continue;
                    const sid = String(item.id);
                    if (delSet.has(sid) || have.has(sid)) continue;
                    cur.unshift(item);
                    have.add(sid);
                    catChanged = true;
                }
                if (catChanged) {
                    logsCache[cat] = cur.slice(0, 2500);
                    scheduleLogJsonWrite(cat);
                    logsChanged = true;
                }
            }
            syncMeta.logsAt = remoteLogsAt;
        } else if (remoteLogsAt > (syncMeta.logsAt || 0)) {
            syncMeta.logsAt = remoteLogsAt;
        }

        saveSyncMeta(syncMeta);

        if (foldersChanged || configChanged || logsChanged) {
            const diskLogs = loadAllLogsFromDisk();
            const diskFolders = loadDiskFolders();
            const diskConfig = mergedConfig || loadDiskConfig();
            const detail = {
                folders: diskFolders || null,
                config: configChanged ? diskConfig : null,
                logs: diskLogs,
                deletedLogIds,
                clearedLogAt,
                foldersChanged,
                configChanged,
                logsChanged
            };
            await broadcastJs(
                (logsChanged ? `window.__skycordDiskLogs=${JSON.stringify(diskLogs)};` : "") +
                (foldersChanged && diskFolders ? `window.__skycordDiskFolders=${JSON.stringify(diskFolders)};` : "") +
                (configChanged && diskConfig ? `window.__skycordDiskConfig=${JSON.stringify(diskConfig)};` : "") +
                `window.dispatchEvent(new CustomEvent("skycord-cloud-sync",{detail:${JSON.stringify(detail)}}));`,
                wc
            );
        }
    } catch { } finally {
        cloudPullBusy = false;
    }
}

function skycordPairCreate(payload, targetWc) {
    const base = ranksServerUrl();
    const wc = (targetWc && !targetWc.isDestroyed()) ? targetWc : ([...livePages()][0] || null);
    const reqId = payload && payload.reqId ? String(payload.reqId) : "";
    const uid = String((payload && payload.userId) || cloudSyncUid || "").trim();
    const emit = detail => {
        if (wc && !wc.isDestroyed()) {
            wc.executeJavaScript(`window.dispatchEvent(new CustomEvent("skycord-pair-res",{detail:${JSON.stringify(detail)}}));`).catch(() => { });
        }
    };
    if (!base || !/^\d{15,22}$/.test(uid) || typeof fetch !== "function") {
        emit({ reqId, ok: false, error: "Sign in to Discord first" });
        return;
    }
    cloudSyncUid = uid;
    const tok = clientAuthTokenFor(uid);
    if (!tok) { emit({ reqId, ok: false, error: "Auth token unavailable" }); return; }
    (async () => {
        try {
            // Pull latest first (in case another device already pushed), then ensure PC state is uploaded
            await pullCloudSyncFromServer(uid, wc, { seedIfEmpty: true });
            await pushCloudSyncNow(uid, { config: true, folders: true, logs: true });
            const res = await fetch(base + "/sync/pair-create", fetchOpts({
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ userId: uid, authToken: tok })
            }));
            let d = {};
            try { d = await res.json(); } catch { }
            emit(Object.assign({ reqId, ok: res.ok && !!(d && d.ok), currentDeviceId: syncMeta.deviceId }, d));
        } catch (e) {
            emit({ reqId, ok: false, error: (e && e.message) || "Network error" });
        }
    })();
}

function skycordSyncDevices(payload, targetWc) {
    const base = ranksServerUrl();
    const wc = (targetWc && !targetWc.isDestroyed()) ? targetWc : ([...livePages()][0] || null);
    const reqId = payload && payload.reqId ? String(payload.reqId) : "";
    const uid = String((payload && payload.userId) || cloudSyncUid || "").trim();
    const emit = detail => {
        if (wc && !wc.isDestroyed()) {
            wc.executeJavaScript(`window.dispatchEvent(new CustomEvent("skycord-sync-devices-res",{detail:${JSON.stringify(detail)}}));`).catch(() => { });
        }
    };
    if (!base || !/^\d{15,22}$/.test(uid) || typeof fetch !== "function") {
        emit({ reqId, ok: false, error: "Sign in to Discord first", devices: [] });
        return;
    }
    const tok = clientAuthTokenFor(uid);
    if (!tok) { emit({ reqId, ok: false, error: "Auth token unavailable", devices: [] }); return; }
    (async () => {
        try {
            const body = { userId: uid, authToken: tok };
            if (payload && payload.removeDeviceId) body.removeDeviceId = String(payload.removeDeviceId);
            const res = await fetch(base + "/sync/devices", fetchOpts({
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body)
            }));
            let d = {};
            try { d = await res.json(); } catch { }
            emit(Object.assign({ reqId, ok: res.ok && !!(d && d.ok), currentDeviceId: syncMeta.deviceId, devices: Array.isArray(d.devices) ? d.devices : [] }, d));
        } catch (e) {
            emit({ reqId, ok: false, error: (e && e.message) || "Network error", devices: [] });
        }
    })();
}

function skycordMaskSpellTags(rawText, spellHtml) {
    if (!spellHtml || !spellHtml.includes("<b><i>")) return null;
    // Parse Google's <b><i>corrected</i></b> HTML into tagged tokens while keeping non-whitespace word tokens
    const rawParts = String(rawText || "").split(/(\s+)/);
    const qWordIdx = [];
    for (let i = 0; i < rawParts.length; i++) {
        if (rawParts[i] && !/^\s+$/.test(rawParts[i])) qWordIdx.push(i);
    }
    const decodeHtml = s => String(s || "").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    const cleanWord = w => decodeHtml(w).toLowerCase().replace(/^[^\p{L}\p{N}_]+|[^\p{L}\p{N}_]+$/gu, "");
    const corrTokens = [];
    const tagRe = /<b><i>([\s\S]*?)<\/i><\/b>|([^<\s]+)/gi;
    let m;
    while ((m = tagRe.exec(spellHtml)) !== null) {
        if (m[1] !== undefined) {
            for (const sub of m[1].trim().split(/\s+/)) {
                if (sub) corrTokens.push({ w: cleanWord(sub), b: true });
            }
        } else if (m[2]) {
            const cleaned = m[2].replace(/<\/?[^>]+>/g, "");
            if (cleaned) corrTokens.push({ w: cleanWord(cleaned), b: false });
        }
    }
    if (!corrTokens.length || !qWordIdx.length) return null;

    const maskMap = new Map();
    let qi = 0;
    let ci = 0;
    let maskN = 0;
    const addMask = rawIdx => {
        const tok = rawParts[rawIdx];
        if (/^__[A-Z]+\d+__$/i.test(tok)) return;
        const mTok = /^([^\p{L}\p{N}]*)(.+?)([^\p{L}\p{N}]*)$/u.exec(tok);
        const core = mTok ? mTok[2] : tok;
        if (!core || !/\p{L}/u.test(core)) return;
        const key = `__SP${maskN++}__`;
        maskMap.set(key, core);
        rawParts[rawIdx] = (mTok ? mTok[1] : "") + key + (mTok ? mTok[3] : "");
    };

    while (qi < qWordIdx.length && ci < corrTokens.length) {
        if (!corrTokens[ci].b) {
            const qw = cleanWord(rawParts[qWordIdx[qi]]);
            if (qw === corrTokens[ci].w) {
                qi++; ci++; continue;
            }
            // Also catch unbolded subtle case/char rewrites within 1-2 tokens
            let nextAnchor = -1;
            for (let k = ci + 1; k < corrTokens.length; k++) {
                if (!corrTokens[k].b && corrTokens[k].w) { nextAnchor = k; break; }
            }
            if (nextAnchor !== -1) {
                const anchorW = corrTokens[nextAnchor].w;
                let foundQ = -1;
                for (let qk = qi + 1; qk < qWordIdx.length; qk++) {
                    if (cleanWord(rawParts[qWordIdx[qk]]) === anchorW) { foundQ = qk; break; }
                }
                if (foundQ !== -1) {
                    for (let k = qi; k < foundQ; k++) addMask(qWordIdx[k]);
                    qi = foundQ; ci = nextAnchor; continue;
                }
            }
            qi++; ci++;
        } else {
            // Inside <b><i>...</i></b> span: advance ci to next non-bold token, mask raw words up to that anchor
            let nextNonBold = ci;
            while (nextNonBold < corrTokens.length && corrTokens[nextNonBold].b) nextNonBold++;
            if (nextNonBold >= corrTokens.length) {
                for (let k = qi; k < qWordIdx.length; k++) addMask(qWordIdx[k]);
                break;
            }
            const anchorW = corrTokens[nextNonBold].w;
            let foundQ = -1;
            for (let qk = qi; qk < qWordIdx.length; qk++) {
                if (cleanWord(rawParts[qWordIdx[qk]]) === anchorW) { foundQ = qk; break; }
            }
            if (foundQ !== -1 && foundQ > qi) {
                for (let k = qi; k < foundQ; k++) addMask(qWordIdx[k]);
                qi = foundQ; ci = nextNonBold;
            } else {
                addMask(qWordIdx[qi]);
                qi++; ci = nextNonBold;
            }
        }
    }
    if (!maskMap.size) return null;
    return { masked: rawParts.join(""), maskMap };
}

function skycordTranslate(payload, targetWc) {
    const wc = (targetWc && !targetWc.isDestroyed()) ? targetWc : (eventPollWC || ranksSyncWC);
    const reqId = payload && payload.reqId ? String(payload.reqId) : "";
    const q = String((payload && payload.q) || "");
    const sl = String((payload && payload.sl) || "auto").toLowerCase().replace(/[^a-z-]/g, "") || "auto";
    const tl = String((payload && payload.tl) || "en").toLowerCase().replace(/[^a-z-]/g, "") || "en";
    const skipMisspelled = !payload || payload.skipMisspelled !== false;
    const detectOnly = !!(payload && payload.detectOnly);
    const emit = detail => {
        if (wc && !wc.isDestroyed()) {
            wc.executeJavaScript(`window.dispatchEvent(new CustomEvent("skycord-translate-res",{detail:${JSON.stringify(detail)}}));`).catch(() => { });
        }
    };
    const fetchGoogleSingle = async (text, src, dst, client = "dict-chrome-ex", timeoutMs = 2600) => {
        const extra = client === "dict-chrome-ex" ? "&dt=t&dt=qca" : "&dt=t";
        const url = `https://translate.googleapis.com/translate_a/single?client=${encodeURIComponent(client)}&sl=${encodeURIComponent(src)}&tl=${encodeURIComponent(dst)}${extra}&q=${encodeURIComponent(text)}`;
        const res = await fetch(url, {
            cache: "no-store",
            headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36" },
            signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(timeoutMs) : undefined
        });
        if (!res.ok) return null;
        return await res.json();
    };
    if (payload && payload.ping) {
        emit({ reqId, ok: true, pong: true });
        if (typeof fetch === "function") {
            fetchGoogleSingle("ok", "en", "pl", "dict-chrome-ex", 1800).catch(() => { });
        }
        return;
    }
    if (!q || typeof fetch !== "function") { emit({ reqId, ok: false, error: "Invalid request" }); return; }
    (async () => {
        try {
            const data = await fetchGoogleSingle(q, sl, tl, "dict-chrome-ex", 2600);
            if (Array.isArray(data) && Array.isArray(data[0])) {
                let text = data[0].map(s => (s && s[0]) || "").join("");
                const detectedSrc = (data[2] && String(data[2])) || sl;
                if (detectOnly) {
                    emit({ reqId, ok: true, text: text || q, detectedSrc, engine: "google-dce" });
                    return;
                }
                const spellHtml = data[7] && typeof data[7][0] === "string" ? data[7][0] : "";
                if (skipMisspelled && spellHtml && spellHtml.includes("<b><i>") && detectedSrc !== tl) {
                    const maskedObj = skycordMaskSpellTags(q, spellHtml);
                    if (maskedObj && maskedObj.maskMap.size) {
                        const effectiveSrc = (detectedSrc && detectedSrc !== "auto") ? detectedSrc : sl;
                        try {
                            const data2 = await fetchGoogleSingle(maskedObj.masked, effectiveSrc, tl, "dict-chrome-ex", 2200);
                            if (Array.isArray(data2) && Array.isArray(data2[0])) {
                                let t2 = data2[0].map(s => (s && s[0]) || "").join("");
                                for (const [k, orig] of maskedObj.maskMap.entries()) {
                                    t2 = t2.replace(new RegExp(k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), orig);
                                }
                                if (t2) { emit({ reqId, ok: true, text: t2, detectedSrc, preservedSpell: maskedObj.maskMap.size, engine: "google-dce" }); return; }
                            }
                        } catch { /* fall back to already-valid primary translation */ }
                    }
                }
                if (text) { emit({ reqId, ok: true, text, detectedSrc, engine: "google-dce" }); return; }
            }
        } catch { }
        try {
            const dataGtx = await fetchGoogleSingle(q, sl, tl, "gtx", 2200);
            if (Array.isArray(dataGtx) && Array.isArray(dataGtx[0])) {
                const text = dataGtx[0].map(s => (s && s[0]) || "").join("");
                const detectedSrc = (dataGtx[2] && String(dataGtx[2])) || sl;
                if (text || detectOnly) { emit({ reqId, ok: true, text: text || q, detectedSrc, engine: "google-gtx" }); return; }
            }
        } catch { }
        try {
            const c5Url = `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(tl)}&q=${encodeURIComponent(q)}`;
            const res = await fetch(c5Url, {
                cache: "no-store",
                headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36" },
                signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(2200) : undefined
            });
            if (res.ok) {
                const data = await res.json();
                if (Array.isArray(data) && data.length) {
                    let text = "";
                    let detectedSrc = sl;
                    if (typeof data[0] === "string") {
                        text = data.join("");
                    } else if (Array.isArray(data[0])) {
                        text = String(data[0][0] || "");
                        if (data[0][1]) detectedSrc = String(data[0][1]);
                    }
                    if (text) { emit({ reqId, ok: true, text, detectedSrc, engine: "google-c5" }); return; }
                }
            }
        } catch { }
        emit({ reqId, ok: false, error: "Translation unavailable" });
    })();
}

function skycordChess(payload, targetWc) {
    const wc = (targetWc && !targetWc.isDestroyed()) ? targetWc : (eventPollWC || ranksSyncWC);
    const reqId = payload && payload.reqId ? String(payload.reqId) : "";
    const emit = detail => {
        if (wc && !wc.isDestroyed()) {
            wc.executeJavaScript(`window.dispatchEvent(new CustomEvent("skycord-chess-res",{detail:${JSON.stringify(detail)}}));`).catch(() => { });
        }
    };
    const base = ranksServerUrl();
    const p = String((payload && payload.path) || "");
    const method = String((payload && payload.method) || "GET").toUpperCase() === "POST" ? "POST" : "GET";
    if (!base || !p.startsWith("/chess/") || typeof fetch !== "function") {
        emit({ reqId, ok: false, error: "Chess server unavailable" });
        return;
    }
    (async () => {
        try {
            const opts = {
                method,
                cache: "no-store",
                signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(7000) : undefined
            };
            if (method === "POST") {
                const bodyObj = Object.assign({}, (payload && payload.body && typeof payload.body === "object") ? payload.body : {});
                if (bodyObj.userId && /^\d{15,22}$/.test(String(bodyObj.userId))) {
                    const tok = clientAuthTokenFor(String(bodyObj.userId));
                    if (tok) bodyObj.authToken = tok;
                }
                opts.headers = { "Content-Type": "application/json" };
                opts.body = JSON.stringify(bodyObj);
            }
            const res = await fetch(base + p, opts);
            let data = null;
            try { data = await res.json(); } catch { }
            emit({ reqId, ok: res.ok && !!(data && data.ok !== false), status: res.status, data: data || {}, error: (data && data.error) || (res.ok ? "" : ("HTTP " + res.status)) });
        } catch (e) {
            emit({ reqId, ok: false, error: (e && e.message) || "Network error" });
        }
    })();
}

function skycordSocial(payload, targetWc) {
    const wc = (targetWc && !targetWc.isDestroyed()) ? targetWc : (eventPollWC || ranksSyncWC);
    const reqId = payload && payload.reqId ? String(payload.reqId) : "";
    const emit = detail => {
        if (wc && !wc.isDestroyed()) {
            wc.executeJavaScript(`window.dispatchEvent(new CustomEvent("skycord-social-res",{detail:${JSON.stringify(detail)}}));`).catch(() => { });
        }
    };
    const base = ranksServerUrl();
    const p = String((payload && payload.path) || "");
    const method = String((payload && payload.method) || "GET").toUpperCase() === "POST" ? "POST" : "GET";
    if (!base || !p.startsWith("/social/") || typeof fetch !== "function") {
        emit({ reqId, ok: false, error: "Social server unavailable" });
        return;
    }
    (async () => {
        try {
            const opts = {
                method,
                cache: "no-store",
                signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(7000) : undefined
            };
            if (method === "POST") {
                const bodyObj = Object.assign({}, (payload && payload.body && typeof payload.body === "object") ? payload.body : {});
                if (bodyObj.userId && /^\d{15,22}$/.test(String(bodyObj.userId))) {
                    const tok = clientAuthTokenFor(String(bodyObj.userId));
                    if (tok) bodyObj.authToken = tok;
                }
                opts.headers = { "Content-Type": "application/json" };
                opts.body = JSON.stringify(bodyObj);
            }
            const res = await fetch(base + p, opts);
            let data = null;
            try { data = await res.json(); } catch { }
            emit({ reqId, ok: res.ok && !!(data && data.ok !== false), status: res.status, data: data || {}, error: (data && data.error) || (res.ok ? "" : ("HTTP " + res.status)) });
        } catch (e) {
            emit({ reqId, ok: false, error: (e && e.message) || "Network error" });
        }
    })();
}

function skycordRpcUpload(payload, targetWc) {
    const wc = (targetWc && !targetWc.isDestroyed()) ? targetWc : (eventPollWC || ranksSyncWC);
    const reqId = payload && payload.reqId ? String(payload.reqId) : "";
    const emit = detail => {
        if (wc && !wc.isDestroyed()) {
            wc.executeJavaScript(`window.dispatchEvent(new CustomEvent("skycord-rpc-upload-res",{detail:${JSON.stringify(detail)}}));`).catch(() => { });
        }
    };
    (async () => {
        try {
            const elec = require("electron");
            const win = (wc && elec.BrowserWindow && elec.BrowserWindow.fromWebContents) ? elec.BrowserWindow.fromWebContents(wc) : null;
            emit({ reqId, ack: true });
            const res = await elec.dialog.showOpenDialog(win || undefined, {
                title: "Choose Image or GIF for Rich Presence",
                properties: ["openFile"],
                filters: [
                    { name: "Images & GIFs", extensions: ["png", "jpg", "jpeg", "gif", "webp"] }
                ]
            });
            if (!res || res.canceled || !res.filePaths || !res.filePaths[0]) {
                emit({ reqId, ok: false, canceled: true });
                return;
            }
            const filePath = res.filePaths[0];
            const stat = fs.statSync(filePath);
            if (stat.size > 20 * 1024 * 1024) {
                emit({ reqId, ok: false, error: "File too large (max 20 MB)" });
                return;
            }
            const buf = fs.readFileSync(filePath);
            const fileName = path.basename(filePath);
            const ext = path.extname(fileName).toLowerCase();
            const mime = ext === ".gif" ? "image/gif" : ext === ".webp" ? "image/webp" : (ext === ".jpg" || ext === ".jpeg") ? "image/jpeg" : "image/png";
            const previewDataUrl = buf.length <= 8 * 1024 * 1024 ? ("data:" + mime + ";base64," + buf.toString("base64")) : "";

            let hostedUrl = "";
            let lastErr = "";

            // Primary: upload directly to Skycord's own Cloudflare Worker (/rpc/upload -> /rpc/img/<id>.<ext>)
            // Discord's media proxy ALWAYS accepts Cloudflare Workers with HTTP 200 (unlike Catbox which returns 502).
            const base = ranksServerUrl();
            if (base && buf.length <= 10 * 1024 * 1024) {
                try {
                    const r = await fetch(base + "/rpc/upload", {
                        method: "POST",
                        headers: { "Content-Type": mime },
                        body: buf,
                        signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(25000) : undefined
                    });
                    const j = await r.json().catch(() => null);
                    if (r.ok && j && j.ok && j.url) {
                        hostedUrl = String(j.url);
                    } else if (r.status === 404) {
                        lastErr = "Zredeployuj server/ranks-worker.js na Cloudflare (brak /rpc/upload)";
                    } else {
                        lastErr = (j && j.error) || ("Worker HTTP " + r.status);
                    }
                } catch (e0) {
                    lastErr = String(e0 && e0.message || e0);
                }
            }

            // Fallback: tmpfiles.org direct link (if Worker doesn't have /rpc/upload yet)
            if (!hostedUrl) {
                try {
                    const fd = new FormData();
                    fd.append("file", new Blob([buf], { type: mime }), fileName);
                    const r = await fetch("https://tmpfiles.org/api/v1/upload", {
                        method: "POST",
                        body: fd,
                        signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined
                    });
                    const j = await r.json().catch(() => null);
                    const rawUrl = j && j.data && j.data.url ? String(j.data.url) : "";
                    if (rawUrl) hostedUrl = rawUrl.replace(/^http:\/\//i, "https://").replace("tmpfiles.org/", "tmpfiles.org/dl/");
                } catch (e3) {
                    lastErr = lastErr || String(e3 && e3.message || e3);
                }
            }

            if (hostedUrl) {
                emit({ reqId, ok: true, url: hostedUrl, fileName, previewDataUrl });
            } else {
                emit({ reqId, ok: false, error: "Upload failed: " + (lastErr || "network error") });
            }
        } catch (e) {
            emit({ reqId, ok: false, error: (e && e.message) || "Upload error" });
        }
    })();
}

function startEventPoll(wc) {
    eventPollWC = wc;
    lastEventId = 0;
    lastStateJson = "";
    lastVotedPoll = null;
    lastEventPollAt = Date.now();
    pollEvent(wc); pollState(wc);
    if (!eventPollTimer) {
        eventPollTimer = setInterval(() => {
            if (!livePages().size) return;
            const gap = hasVisiblePage() ? 30 * 1000 : 120 * 1000;
            const now = Date.now();
            if (now - lastEventPollAt < gap) return;
            lastEventPollAt = now;
            pollEvent(null);
            pollState(null);
        }, 15 * 1000);
    }
}

// ---------- themes (Themes plugin) ----------
// Local themes: %APPDATA%\skycord\themes\*.css (BetterDiscord *.theme.css works too).
// URL themes: list in themes\urls.json, downloaded copy in themes\.remote\<id>.css.
// Downloads are done here (main process) and @import / url(http...) assets are inlined as data: URIs,
// so they work under Discord's Content-Security-Policy.
const themesDir = path.join(skycordDir, "themes");
const remoteDir = path.join(themesDir, ".remote");
const urlsFile = path.join(themesDir, "urls.json");
try { fs.mkdirSync(remoteDir, { recursive: true }); } catch { }

const MAX_CSS = 8 * 1024 * 1024, MAX_ASSET = 4 * 1024 * 1024, MAX_TOTAL_ASSETS = 24 * 1024 * 1024;

function themeMeta(css, fallback) {
    const head = String(css).slice(0, 4000);
    const tag = t => { const m = new RegExp("@" + t + "[ \\t]+([^\\r\\n*]+)").exec(head); return m ? m[1].trim() : ""; };
    return { name: tag("name") || fallback, author: tag("author"), version: tag("version"), description: tag("description") };
}

function readUrlThemes() {
    try { const v = JSON.parse(fs.readFileSync(urlsFile, "utf8")); return Array.isArray(v) ? v : []; } catch { return []; }
}
function writeUrlThemes(list) {
    try { atomicWriteFileSync(urlsFile, JSON.stringify(list, null, 2)); } catch (e) { log("themes: cannot write urls.json: " + e.message); }
}

function readHeadUtf8(filePath, maxBytes = 4096) {
    let fd = null;
    try {
        fd = fs.openSync(filePath, "r");
        const buf = Buffer.allocUnsafe(maxBytes);
        const n = fs.readSync(fd, buf, 0, maxBytes, 0);
        return buf.subarray(0, n).toString("utf8");
    } finally {
        if (fd !== null) { try { fs.closeSync(fd); } catch { } }
    }
}

function listThemes() {
    const out = [];
    try {
        for (const f of fs.readdirSync(themesDir).sort()) {
            if (!/\.css$/i.test(f) || f.startsWith(".") || f.startsWith("_")) continue;
            const p = path.join(themesDir, f);
            let st, css = "";
            try { st = fs.statSync(p); if (!st.isFile()) continue; css = readHeadUtf8(p, 4096); } catch { continue; }
            out.push(Object.assign({ id: "file:" + f, source: "file", file: f, mtime: st.mtimeMs, size: st.size },
                themeMeta(css, f.replace(/(\.theme)?\.css$/i, ""))));
        }
    } catch (e) { log("themes: cannot read folder: " + e.message); }
    for (const t of readUrlThemes()) {
        const p = path.join(remoteDir, t.key + ".css");
        let st = null; try { st = fs.statSync(p); } catch { }
        out.push({ id: "url:" + t.key, source: "url", url: t.url, name: t.name || t.url, author: t.author || "", version: t.version || "",
            description: t.description || "", mtime: st ? st.mtimeMs : 0, size: st ? st.size : 0, updated: t.updated || 0, missing: !st });
    }
    return out;
}

function isPrivateIp(addr) {
    const ip = String(addr || "").replace(/^::ffff:/i, "");
    const v = net.isIP(ip);
    if (v === 4) {
        const p = ip.split(".").map(Number);
        if (p[0] === 0 || p[0] === 10 || p[0] === 127) return true;
        if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return true;
        if (p[0] === 169 && p[1] === 254) return true;
        if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
        if (p[0] === 192 && p[1] === 168) return true;
        if (p[0] >= 224) return true;
        return false;
    }
    if (v === 6) {
        const low = ip.toLowerCase();
        if (low === "::1" || low === "::" || low.startsWith("fc") || low.startsWith("fd") || low.startsWith("fe8") || low.startsWith("fe9") || low.startsWith("fea") || low.startsWith("feb") || low.startsWith("ff")) return true;
        return false;
    }
    return true;
}
async function assertSafePublicHttpsUrl(rawUrl) {
    let u;
    try { u = new URL(rawUrl); } catch { throw new Error("invalid URL"); }
    if (u.protocol !== "https:") throw new Error("only https:// links are allowed");
    if (u.username || u.password) throw new Error("credentials in URL are not allowed");
    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
    if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".arpa")) {
        throw new Error("local/private hosts are blocked");
    }
    if (net.isIP(host)) {
        if (isPrivateIp(host)) throw new Error("private IP addresses are blocked");
        return u.href;
    }
    let addrs = [];
    try { addrs = await dns.promises.lookup(host, { all: true }); }
    catch { throw new Error("could not resolve host"); }
    if (!addrs.length || addrs.some(a => isPrivateIp(a.address))) {
        throw new Error("host resolved to a private/local IP");
    }
    return u.href;
}
async function httpGet(url, maxBytes, asText) {
    let cur = await assertSafePublicHttpsUrl(url);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);
    try {
        for (let hops = 0; hops < 5; hops++) {
            const res = await fetch(cur, { signal: ctrl.signal, redirect: "manual", cache: "no-store", headers: { "User-Agent": "Skycord/1.0" } });
            if (res.status >= 300 && res.status < 400) {
                const loc = res.headers.get("location");
                if (!loc) throw new Error("HTTP " + res.status);
                cur = await assertSafePublicHttpsUrl(new URL(loc, cur).href);
                continue;
            }
            if (!res.ok) throw new Error("HTTP " + res.status);
            const cl = Number(res.headers.get("content-length") || 0);
            if (cl > maxBytes) throw new Error("file too large (" + Math.round(cl / 1024) + " KB)");
            const buf = Buffer.from(await res.arrayBuffer());
            if (buf.length > maxBytes) throw new Error("file too large (" + Math.round(buf.length / 1024) + " KB)");
            return asText ? buf.toString("utf8") : { buf, type: (res.headers.get("content-type") || "").split(";")[0].trim() };
        }
        throw new Error("too many redirects");
    } finally { clearTimeout(timer); }
}

const MIME = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml",
    avif: "image/avif", woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf", eot: "application/vnd.ms-fontobject", mp4: "video/mp4", webm: "video/webm" };

// Inlines @import (recursively, depth 4; skips CSS comments) and http(s) url() assets with bounded 6x concurrency.
async function bundleCss(css, baseUrl, state, depth) {
    state = state || { total: 0, cache: new Map(), failed: 0 };
    depth = depth || 0;
    const abs = u => { try { return new URL(u, baseUrl).href; } catch { return null; } };
    // 1. @import url("x") / @import "x"; skipping commented-out rules
    const importRe = /(\/\*[\s\S]*?\*\/)|@import\s+(?:url\(\s*(['"]?)([^'")]+)\2\s*\)|(['"])([^'"]+)\4)\s*([^;]*);/gi;
    let out = "", last = 0, m;
    while ((m = importRe.exec(css))) {
        out += css.slice(last, m.index);
        last = importRe.lastIndex;
        if (m[1]) { out += m[1]; continue; }
        const target = abs(m[3] || m[5]);
        const media = (m[6] || "").trim();
        if (!target || depth >= 4 || !/^https?:/i.test(target)) { out += m[0]; continue; }
        try {
            let sub = await httpGet(target, MAX_CSS, true);
            sub = await bundleCss(sub, target, state, depth + 1);
            out += "\n/* @import " + target + " */\n" + (media ? "@media " + media + "{\n" + sub + "\n}" : sub) + "\n";
        } catch (e) { state.failed++; log("themes: @import failed " + target + ": " + e.message); out += m[0]; }
    }
    out += css.slice(last);
    css = out;
    // 2. url(...) assets keyed by resolved absolute URL (prevents relative-path cache collisions)
    const urlRe = /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi;
    const resolvedTargets = new Set();
    while ((m = urlRe.exec(css))) {
        const raw = m[2].trim();
        if (/^(data:|#|blob:)/i.test(raw)) continue;
        const t = abs(raw);
        if (t && /^https?:/i.test(t) && !state.cache.has(t)) resolvedTargets.add(t);
    }
    const queue = [...resolvedTargets];
    const worker = async () => {
        while (queue.length) {
            const t = queue.shift();
            if (!t || state.cache.has(t)) continue;
            if (state.total >= MAX_TOTAL_ASSETS) { state.cache.set(t, t); continue; }
            try {
                const { buf, type } = await httpGet(t, MAX_ASSET, false);
                const ext = (/\.([a-z0-9]{2,5})(?:[?#]|$)/i.exec(t) || [])[1];
                const mime = (type && type !== "application/octet-stream" && type !== "text/plain") ? type : (MIME[(ext || "").toLowerCase()] || "application/octet-stream");
                state.total += buf.length;
                state.cache.set(t, "data:" + mime + ";base64," + buf.toString("base64"));
            } catch (e) { state.failed++; state.cache.set(t, t); log("themes: asset failed " + t + ": " + e.message); }
        }
    };
    await Promise.all(Array.from({ length: Math.min(6, queue.length) }, worker));
    return css.replace(urlRe, (all, q, raw) => {
        const t = abs(raw.trim());
        const v = t ? state.cache.get(t) : null;
        return v ? 'url("' + v + '")' : all;
    });
}

async function downloadUrlTheme(url) {
    const key = crypto.createHash("sha1").update(url).digest("hex").slice(0, 12);
    const raw = await httpGet(url, MAX_CSS, true);
    if (/^\s*<(!doctype|html)/i.test(raw)) throw new Error("this link is a web page, not a .css file (use the raw link)");
    const state = { total: 0, cache: new Map(), failed: 0 };
    const css = await bundleCss(raw, url, state, 0);
    atomicWriteFileSync(path.join(remoteDir, key + ".css"), css);
    const rawName = url.split(/[?#]/)[0].split("/").pop() || url;
    let decodedName = rawName;
    try { decodedName = decodeURIComponent(rawName); } catch { }
    const meta = themeMeta(raw, decodedName.replace(/(\.theme)?\.css$/i, ""));
    const list = readUrlThemes().filter(t => t.key !== key && t.url !== url);
    list.push(Object.assign({ key, url, updated: Date.now() }, meta));
    writeUrlThemes(list);
    return { id: "url:" + key, name: meta.name, failed: state.failed };
}

// Local files often are BetterDiscord "loader" stubs: a few variables + @import url(https://...real theme...).
// Discord's CSP blocks remote @import/url() inside the page, so local files are bundled too (cached by name+mtime+size).
const cacheDir = path.join(themesDir, ".cache");
const bundling = new Map();
const needsBundle = css => /@import\s+(url\()?\s*['"]?\s*(https?:)?\/\//i.test(css) || /url\(\s*['"]?\s*https?:\/\//i.test(css);
function validateThemeFileName(raw) {
    const f = path.basename(String(raw || ""));
    if (!f || f.startsWith(".") || f.startsWith("_") || !/\.css$/i.test(f)) throw new Error("invalid theme filename");
    return f;
}
function validateThemeUrlKey(raw) {
    const k = path.basename(String(raw || ""));
    if (!/^[a-f0-9]{12}$/i.test(k)) throw new Error("invalid theme key");
    return k;
}
async function themeCss(id) {
    if (id.startsWith("url:")) return fs.readFileSync(path.join(remoteDir, validateThemeUrlKey(id.slice(4)) + ".css"), "utf8");
    if (!id.startsWith("file:")) throw new Error("unknown theme");
    const f = validateThemeFileName(id.slice(5));
    const p = path.join(themesDir, f);
    const st = fs.statSync(p);
    const raw = fs.readFileSync(p, "utf8");
    if (!needsBundle(raw)) return raw;
    const prefix = f.replace(/[^\w.+-]/g, "_") + "-";
    const key = prefix + crypto.createHash("sha1").update(f + "|" + st.mtimeMs + "|" + st.size).digest("hex").slice(0, 12) + ".css";
    const cached = path.join(cacheDir, key);
    try { return fs.readFileSync(cached, "utf8"); } catch { }
    if (bundling.has(key)) return bundling.get(key);
    const job = (async () => {
        const state = { total: 0, cache: new Map(), failed: 0 };
        const css = await bundleCss(raw, undefined, state, 0); // no base: relative paths stay as they are
        try {
            fs.mkdirSync(cacheDir, { recursive: true });
            for (const old of fs.readdirSync(cacheDir)) if (old.startsWith(prefix) && old !== key) fs.rmSync(path.join(cacheDir, old), { force: true });
            // keep the bundle only if every download worked, so a temporary network error is retried next time
            if (!state.failed) fs.writeFileSync(cached, css, "utf8");
        } catch (e) { log("themes: cannot write cache: " + e.message); }
        log("themes: bundled local " + f + " (" + Math.round(css.length / 1024) + " KB" + (state.failed ? ", " + state.failed + " download(s) failed" : "") + ")");
        return css;
    })();
    bundling.set(key, job);
    try { return await job; } finally { bundling.delete(key); }
}

function themesSend(wc, detail) {
    if (!wc || wc.isDestroyed()) return;
    wc.executeJavaScript(`window.dispatchEvent(new CustomEvent("skycord-themes",{detail:${JSON.stringify(detail)}}));`).catch(() => { });
}
function themesBroadcastList() { for (const wc of pages) themesSend(wc, { type: "list", themes: listThemes(), dir: themesDir }); }

async function themesCommand(wc, msg) {
    const i = msg.indexOf("cmd:themes:");
    const rest = msg.slice(i + 11);
    const sep = rest.indexOf(":");
    const op = sep < 0 ? rest.trim() : rest.slice(0, sep);
    let arg = {};
    if (sep >= 0) { try { arg = JSON.parse(rest.slice(sep + 1)); } catch { arg = {}; } }
    try {
        if (op === "list") return themesSend(wc, { type: "list", themes: listThemes(), dir: themesDir });
        if (op === "open-folder") { shell.openPath(themesDir); return; }
        if (op === "get") {
            let css = "";
            try { css = await themeCss(String(arg.id || "")); } catch (e) { return themesSend(wc, { type: "css", id: arg.id, error: e.message }); }
            return themesSend(wc, { type: "css", id: arg.id, css });
        }
        if (op === "add-url" || op === "update") {
            let url = String(arg.url || "").trim();
            if (op === "update") { const t = readUrlThemes().find(x => "url:" + x.key === arg.id); if (!t) throw new Error("theme not found"); url = t.url; }
            // GitHub "blob" page -> raw file
            const gh = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/(.+)$/i.exec(url);
            if (gh) url = "https://raw.githubusercontent.com/" + gh[1] + "/" + gh[2] + "/" + gh[3];
            themesSend(wc, { type: "status", busy: true, msg: "Downloading " + url + " …" });
            const r = await downloadUrlTheme(url);
            log("themes: downloaded " + url + " -> " + r.id);
            themesBroadcastList();
            for (const p of pages) themesSend(p, { type: "css-changed", id: r.id });
            return themesSend(wc, { type: "status", ok: true, added: op === "add-url" ? r.id : null,
                msg: (op === "add-url" ? "Added: " : "Updated: ") + r.name + (r.failed ? " (" + r.failed + " asset(s) could not be downloaded)" : "") });
        }
        if (op === "remove") {
            const id = String(arg.id || "");
            if (id.startsWith("url:")) {
                const key = validateThemeUrlKey(id.slice(4));
                writeUrlThemes(readUrlThemes().filter(t => t.key !== key));
                try { fs.rmSync(path.join(remoteDir, key + ".css"), { force: true }); } catch { }
            } else if (id.startsWith("file:")) {
                // local files are moved to themes\.trash instead of being deleted
                const f = validateThemeFileName(id.slice(5));
                const trash = path.join(themesDir, ".trash");
                fs.mkdirSync(trash, { recursive: true });
                fs.renameSync(path.join(themesDir, f), path.join(trash, Date.now() + "-" + f));
            }
            themesBroadcastList();
            return themesSend(wc, { type: "status", ok: true, msg: "Removed." });
        }
        if (op === "import-file") {
            const win = electron.BrowserWindow.fromWebContents(wc);
            const res = await electron.dialog.showOpenDialog(win, { title: "Import theme (.css)", properties: ["openFile", "multiSelections"],
                filters: [{ name: "CSS themes", extensions: ["css"] }] });
            if (res.canceled || !res.filePaths.length) return;
            const added = [];
            for (const src of res.filePaths) {
                const name = path.basename(src);
                fs.copyFileSync(src, path.join(themesDir, name));
                added.push("file:" + name);
            }
            themesBroadcastList();
            for (const p of pages) for (const id of added) themesSend(p, { type: "css-changed", id });
            return themesSend(wc, { type: "status", ok: true, addedMany: added, msg: "Imported " + added.length + " file(s)." });
        }
    } catch (e) {
        log("themes: " + op + " failed: " + e.message);
        themesSend(wc, { type: "status", error: true, msg: "Error: " + e.message });
    }
}

let themesTimer = null;
const themesChangedFiles = new Set();
try {
    fs.watch(themesDir, (ev, f) => {
        const name = f ? String(f) : "";
        if (name && (name.startsWith(".") || name === "urls.json")) return;
        if (name) themesChangedFiles.add(name);
        clearTimeout(themesTimer);
        themesTimer = setTimeout(() => {
            const batch = [...themesChangedFiles];
            themesChangedFiles.clear();
            themesBroadcastList();
            for (const fn of batch) for (const p of pages) themesSend(p, { type: "css-changed", id: "file:" + fn });
        }, 300);
    });
} catch (e) { log("themes: cannot watch folder: " + e.message); }

let fontB64 = null;
const safeCall = f => { try { return f(); } catch { return null; } };

// deployed Skycord version: the commit the auto-updater last installed (written by watcher.js),
// plus the configured repo it tracks, so the panel can show what you're running.
function prettyPluginFile(name) {
    return String(name || "")
        .replace(/\.js$/i, "")
        .replace(/[-_]+/g, " ")
        .replace(/\b\w/g, c => c.toUpperCase())
        .trim();
}
function classifyCommitLine(line) {
    const raw = String(line || "").trim();
    if (!raw) return null;
    let tag = "IMPROVED";
    let text = raw;
    const conv = /^(feat|fix|refactor|perf|chore|style|docs|remove|revert)(?:\(([^)]+)\))?:\s*(.+)$/i.exec(raw);
    if (conv) {
        const kind = conv[1].toLowerCase();
        const scope = conv[2] ? conv[2].trim() : "";
        tag = kind === "feat" ? "NEW" : kind === "fix" ? "FIX" : (kind === "remove" || kind === "revert") ? "REMOVED" : "IMPROVED";
        const body = conv[3].trim();
        text = scope ? (scope.charAt(0).toUpperCase() + scope.slice(1) + ": " + body) : (body.charAt(0).toUpperCase() + body.slice(1));
    } else if (/^(add|added|new|introduce|create)\b/i.test(raw)) {
        tag = "NEW";
    } else if (/^(fix|fixed|patch|resolve|prevent|repair)\b/i.test(raw)) {
        tag = "FIX";
    } else if (/^(remove|removed|delete|drop|purge)\b/i.test(raw)) {
        tag = "REMOVED";
    }
    if (text.length > 140) text = text.slice(0, 137) + "…";
    return { tag, text };
}

const updateConfigFile = path.join(skycordDir, "data", "update.json");
function readAutoUpdateConfig() {
    const def = { enabled: true, owner: "loy-123", repo: "skycord", branch: "main", intervalMinutes: 5, restartOnCodeChange: true, token: "" };
    try {
        if (fs.existsSync(updateConfigFile)) {
            const c = JSON.parse(fs.readFileSync(updateConfigFile, "utf8").replace(/^\uFEFF/, ""));
            if (c && typeof c === "object") {
                return Object.assign({}, def, c, {
                    enabled: c.enabled !== false,
                    restartOnCodeChange: c.restartOnCodeChange !== false,
                    intervalMinutes: Math.max(2, Math.min(1440, Number(c.intervalMinutes) || 5))
                });
            }
        }
    } catch { }
    return def;
}
function saveAutoUpdateConfig(patch) {
    const cur = readAutoUpdateConfig();
    const next = Object.assign({}, cur);
    if (typeof patch.enabled === "boolean") next.enabled = patch.enabled;
    if (typeof patch.restartOnCodeChange === "boolean") next.restartOnCodeChange = patch.restartOnCodeChange;
    if (patch.intervalMinutes !== undefined) {
        const m = Number(patch.intervalMinutes);
        if (Number.isFinite(m) && m >= 2 && m <= 1440) next.intervalMinutes = Math.round(m);
    }
    const tmp = updateConfigFile + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + "\r\n", "utf8");
    fs.renameSync(tmp, updateConfigFile);
    log("auto-update config saved: enabled=" + next.enabled + " restartOnCodeChange=" + next.restartOnCodeChange + " interval=" + next.intervalMinutes + "m");
    return next;
}

function readSkycordVersion() {
    const out = { sha: null, at: null, repo: null, branch: null, updateNotes: null };
    const readJson = f => JSON.parse(fs.readFileSync(f, "utf8").replace(/^﻿/, ""));   // tolerate a UTF-8 BOM
    let stateLog = null;
    try {
        const s = readJson(path.join(logsDir, "update-state.json"));
        out.sha = s.sha || null;
        out.at = s.at || null;
        if (s.changelog && typeof s.changelog === "object") stateLog = s.changelog;
    } catch { }
    try { const c = readJson(path.join(skycordDir, "data", "update.json")); if (c && c.owner && c.repo) { out.repo = c.owner + "/" + c.repo; out.branch = c.branch || "main"; } } catch { }
    let bundled = null;
    try {
        const b = readJson(path.join(skycordDir, "data", "changelog.json"));
        if (b && typeof b === "object" && b.id && Array.isArray(b.items) && b.items.length) bundled = b;
    } catch { }

    // Build once-per-update changelog notes for the startup loading screen
    if (stateLog && out.sha && stateLog.id === out.sha) {
        const items = [];
        if (bundled && bundled.forSha && String(out.sha).startsWith(String(bundled.forSha))) {
            for (const it of bundled.items.slice(0, 10)) {
                if (it && it.text) items.push({ tag: String(it.tag || "NEW").toUpperCase(), text: String(it.text) });
            }
        } else {
            const commits = Array.isArray(stateLog.commits) ? stateLog.commits : [];
            for (const line of commits.slice(0, 8)) {
                const parsed = classifyCommitLine(line);
                if (parsed) items.push(parsed);
            }
            const added = Array.isArray(stateLog.addedPlugins) ? stateLog.addedPlugins : [];
            const removed = Array.isArray(stateLog.removedPlugins) ? stateLog.removedPlugins : [];
            const updated = Array.isArray(stateLog.updatedPlugins) ? stateLog.updatedPlugins : [];
            if (added.length && items.length < 9) {
                items.push({ tag: "NEW", text: "New plugin" + (added.length > 1 ? "s" : "") + ": " + added.slice(0, 5).map(prettyPluginFile).join(", ") + (added.length > 5 ? " +" + (added.length - 5) + " more" : "") });
            }
            if (removed.length && items.length < 10) {
                items.push({ tag: "REMOVED", text: "Removed: " + removed.slice(0, 4).map(prettyPluginFile).join(", ") });
            }
            if (!items.length && updated.length) {
                items.push({ tag: "IMPROVED", text: "Updated plugins: " + updated.slice(0, 6).map(prettyPluginFile).join(", ") + (updated.length > 6 ? " +" + (updated.length - 6) + " more" : "") });
            }
            if (!items.length && stateLog.coreChanged) {
                items.push({ tag: "IMPROVED", text: "Core Skycord engine & UI updated." });
            }
        }
        if (items.length) {
            out.updateNotes = {
                key: "sha:" + String(out.sha).slice(0, 12),
                bundledId: bundled ? String(bundled.id) : null,
                version: String(out.sha).slice(0, 7),
                title: "What's New in Skycord",
                date: stateLog.at || out.at || Date.now(),
                items
            };
        }
    }
    if (!out.updateNotes && bundled) {
        out.updateNotes = {
            key: "rel:" + String(bundled.id),
            bundledId: String(bundled.id),
            version: bundled.version || (out.sha ? String(out.sha).slice(0, 7) : String(bundled.id)),
            title: bundled.title || "What's New in Skycord",
            date: bundled.date || out.at || null,
            items: bundled.items.slice(0, 10).map(it => ({ tag: String(it.tag || "NEW").toUpperCase(), text: String(it.text || "") })).filter(it => it.text)
        };
    }
    return out;
}

// ---- watcher safety net: guarantee the auto-updater is actually running ----
// The Windows Startup entry launches watcher.js with the ABSOLUTE path of the `node` that existed at
// install time. If the user's system Node is later removed, moved, or upgraded to a new versioned path
// (nvm, a reinstall), that entry points at a missing exe — the watcher never runs, the client silently
// stops auto-updating, and the version badge shows "dev build". On every Discord launch the loader now
// re-discovers a working node.exe (PATH, then common install dirs) and starts the watcher if it isn't
// already running, so a changed Node path self-heals. (Discord's own Electron can't stand in as the Node
// runtime: Discord ships with the runAsNode fuse disabled, so ELECTRON_RUN_AS_NODE is ignored.)
let watcherEnsured = false;
function findNodeExeAsync() {
    return new Promise(resolve => {
        const fallback = [
            "C:\\Program Files\\nodejs\\node.exe",
            "C:\\Program Files (x86)\\nodejs\\node.exe"
        ];
        try { const pf = process.env.ProgramW6432; if (pf) fallback.push(path.join(pf, "nodejs", "node.exe")); } catch { }
        try {
            require("child_process").execFile("where", ["node"], { encoding: "utf8", windowsHide: true, timeout: 3000 }, (_err, stdout) => {
                const found = String(stdout || "").split(/\r?\n/).map(l => l.trim()).filter(Boolean).concat(fallback);
                for (const c of found) { try { if (c && fs.existsSync(c)) { resolve(c); return; } } catch { } }
                resolve(null);
            });
        } catch {
            for (const c of fallback) { try { if (c && fs.existsSync(c)) { resolve(c); return; } } catch { } }
            resolve(null);
        }
    });
}
function isWatcherPidAlive(pid) {
    return new Promise(resolve => {
        if (!pid || !Number.isInteger(pid) || pid <= 0) { resolve(false); return; }
        let exists = false;
        try { process.kill(pid, 0); exists = true; } catch (e) { exists = !!(e && e.code === "EPERM"); }
        if (!exists) { resolve(false); return; }
        // Verify the PID is actually running watcher.js (prevents Windows PID reuse false positives)
        try {
            require("child_process").execFile("powershell.exe", [
                "-NoProfile", "-NonInteractive", "-Command",
                `$p = Get-CimInstance Win32_Process -Filter "ProcessId=${pid}" -ErrorAction SilentlyContinue; if ($p -and $p.CommandLine -match 'watcher\\.js') { 'YES' }`
            ], { windowsHide: true, timeout: 4000 }, (err, stdout) => {
                if (err) { resolve(true); return; } // fail-safe: don't spawn duplicate if CIM unavailable
                resolve(String(stdout || "").includes("YES"));
            });
        } catch { resolve(true); }
    });
}
async function ensureWatcher() {
    if (watcherEnsured) return; watcherEnsured = true;
    try {
        const watcherPath = path.join(skycordDir, "data", "watcher.js");
        if (!fs.existsSync(watcherPath)) return;
        let pid = 0;
        try { pid = parseInt(fs.readFileSync(path.join(logsDir, "watcher.pid"), "utf8"), 10) || 0; } catch { }
        if (pid && await isWatcherPidAlive(pid)) return;
        const node = await findNodeExeAsync();
        if (!node) { log("ensureWatcher: no node.exe found — auto-update depends on the Startup entry / system Node"); return; }
        spawn(node, [watcherPath], { detached: true, stdio: "ignore", windowsHide: true }).unref();
        log("watcher ensured via " + node);
    } catch (e) { log("ensureWatcher error: " + (e && e.message || e)); }
}

// ---------- safe mode ----------
// Starts Discord with Skycord's panel only (no plugins, no themes) when
//  - the file %APPDATA%\skycord\safe-mode exists (data\safe-mode.bat creates it), or
//  - the last 3 starts never reached "boot-ok" (a plugin froze or crashed Discord).
const safeFile = path.join(skycordDir, "safe-mode");
const bootFile = path.join(logsDir, "boot.json");
const readBoot = () => { try { return JSON.parse(fs.readFileSync(bootFile, "utf8")) || {}; } catch { return {}; } };
const writeBoot = o => { try { atomicWriteFileSync(bootFile, JSON.stringify(o)); } catch { } };
let safeModeReason = null, bootCountedThisProcess = false;
function checkSafeMode() {
    if (fs.existsSync(safeFile)) return (safeModeReason = "manual");
    if ((readBoot().pending || 0) >= 3) { writeBoot({ pending: 0, at: Date.now() }); return (safeModeReason = "crash"); }
    return (safeModeReason = null);
}

// ---------- settings export / import ----------
async function exportSettings(wc) {
    flushPendingDiskWrites();
    const win = electron.BrowserWindow.fromWebContents(wc);
    const stamp = new Date().toISOString().slice(0, 10);
    const res = await electron.dialog.showSaveDialog(win, { title: "Export Skycord settings", defaultPath: "skycord-settings-" + stamp + ".json",
        filters: [{ name: "Skycord settings", extensions: ["json"] }] });
    if (res.canceled || !res.filePath) return { ok: false, msg: "Cancelled." };
    const cfg = scrubExportConfig(loadDiskConfig() || { enabled: {}, settings: {}, themes: [], flags: {} });
    const data = { skycord: 1, exported: new Date().toISOString(), config: cfg, folders: loadDiskFolders(), urlThemes: readUrlThemes() };
    atomicWriteFileSync(res.filePath, JSON.stringify(data, null, 2));
    return { ok: true, msg: "Exported to " + res.filePath + " (passwords & private words excluded)" };
}
function sanitizeImportedFolders(raw) {
    if (!Array.isArray(raw)) return null;
    const out = [];
    for (const f of raw.slice(0, 200)) {
        if (!f || typeof f !== "object" || !Array.isArray(f.channelIds)) continue;
        const c = String(f.color || "#9bd0ff").trim();
        out.push({
            id: String(f.id || "").slice(0, 48),
            name: String(f.name || "Folder").slice(0, 32),
            color: /^#[0-9a-fA-F]{6}$/.test(c) ? c : "#9bd0ff",
            collapsed: !!f.collapsed,
            channelIds: f.channelIds.map(x => String(x || "")).filter(x => /^\d{15,22}$/.test(x)).slice(0, 200)
        });
    }
    return out;
}
async function importSettings(wc) {
    const win = electron.BrowserWindow.fromWebContents(wc);
    const res = await electron.dialog.showOpenDialog(win, { title: "Import Skycord settings", properties: ["openFile"],
        filters: [{ name: "Skycord settings", extensions: ["json"] }] });
    if (res.canceled || !res.filePaths.length) return { ok: false, msg: "Cancelled." };
    let data;
    try { data = JSON.parse(fs.readFileSync(res.filePaths[0], "utf8")); } catch (e) { return { ok: false, msg: "Not a valid JSON file: " + e.message }; }
    const c = data && data.config;
    if (!data || (data.skycord !== 1 && data.beecord !== 1) || !c || typeof c !== "object" || typeof (c.enabled || {}) !== "object" || typeof (c.settings || {}) !== "object") {
        return { ok: false, msg: "This is not a Skycord settings export." };
    }
    flushPendingDiskWrites();
    // keep a backup of the current settings next to config.json
    try { if (fs.existsSync(configFile)) fs.copyFileSync(configFile, path.join(skycordDir, "config.backup-" + Date.now() + ".json")); } catch { }
    const importedCfg = { enabled: c.enabled || {}, settings: c.settings || {}, themes: Array.isArray(c.themes) ? c.themes : [], flags: c.flags || {} };
    pendingConfigData = importedCfg;
    if (configWriteTimer) { clearTimeout(configWriteTimer); configWriteTimer = null; }
    atomicWriteFileSync(configFile, JSON.stringify(cloneWithProtectedSecrets(importedCfg, true), null, 2));
    const cleanFolders = sanitizeImportedFolders(data.folders);
    if (cleanFolders) {
        pendingFoldersData = cleanFolders;
        if (foldersWriteTimer) { clearTimeout(foldersWriteTimer); foldersWriteTimer = null; }
        atomicWriteFileSync(foldersFile, JSON.stringify(cleanFolders, null, 2));
    }
    if (Array.isArray(data.urlThemes)) {
        const have = readUrlThemes();
        for (const t of data.urlThemes) if (t && /^[a-f0-9]{12}$/i.test(String(t.key || "")) && /^https:\/\//i.test(String(t.url || "")) && !have.some(x => x.key === t.key)) have.push(t);
        writeUrlThemes(have);
    }
    setTimeout(() => { if (!wc.isDestroyed()) wc.reload(); }, 250);
    return { ok: true, msg: "Imported. Reloading Discord…" };
}
// ---------- Hardened Main-Process Passcode Lock Vault (scrypt + per-machine pepper + Windows DPAPI) ----------
const pclVaultFile = path.join(skycordDir, "data", "pcl-vault.bin");
let pclVaultCache = undefined;
const PCL_SCRYPT_OPTS = { N: 65536, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };
const PCL_BACKOFF_SEC = [0, 0, 5, 15, 30, 60, 120];

function pclLoadVault() {
    if (pclVaultCache !== undefined) return pclVaultCache;
    try {
        if (fs.existsSync(pclVaultFile)) {
            const raw = fs.readFileSync(pclVaultFile, "utf8").trim();
            const dec = raw.startsWith("dpapi:") ? dpapiUnprotect(raw) : raw;
            if (dec) {
                const parsed = JSON.parse(dec);
                if (parsed && typeof parsed === "object" && parsed.hash && parsed.salt && parsed.pepper) {
                    pclVaultCache = parsed;
                    return pclVaultCache;
                }
            }
        }
    } catch (e) { log("pcl vault read err: " + (e && e.message || e)); }
    pclVaultCache = null;
    return null;
}
function pclSaveVault(v) {
    pclVaultCache = v;
    if (!v) {
        try { fs.rmSync(pclVaultFile, { force: true }); } catch { }
        return;
    }
    try {
        const serialized = JSON.stringify(v);
        atomicWriteFileSync(pclVaultFile, dpapiProtect(serialized));
    } catch (e) { log("pcl vault save err: " + (e && e.message || e)); }
}
function pclPublicState() {
    const v = pclLoadVault();
    if (!v) return { configured: false, locked: false, attempts: 0, delayUntil: 0 };
    return { configured: true, locked: !!v.locked, attempts: Number(v.attempts) || 0, delayUntil: Number(v.delayUntil) || 0 };
}
function isPclLocked() {
    const v = pclLoadVault();
    return !!(v && v.locked);
}
function pclScryptHash(secret, saltHex, pepperHex) {
    return new Promise((resolve, reject) => {
        const input = Buffer.from(String(pepperHex) + ":" + String(secret), "utf8");
        const salt = Buffer.from(String(saltHex), "hex");
        crypto.scrypt(input, salt, 64, PCL_SCRYPT_OPTS, (err, dk) => {
            if (err) reject(err);
            else resolve(dk.toString("hex"));
        });
    });
}
function pclTimingSafeHex(a, b) {
    try {
        const ba = Buffer.from(String(a || ""), "hex");
        const bb = Buffer.from(String(b || ""), "hex");
        if (!ba.length || ba.length !== bb.length) return false;
        return crypto.timingSafeEqual(ba, bb);
    } catch { return false; }
}
function pclGenerateRecoveryKey() {
    // 80 bits of entropy formatted as SC-XXXX-XXXX-XXXX-XXXX (unambiguous Crockford-like alphabet)
    const alpha = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const bytes = crypto.randomBytes(16);
    let chars = "";
    for (let i = 0; i < 16; i++) chars += alpha[bytes[i] & 31];
    return "SC-" + chars.slice(0, 4) + "-" + chars.slice(4, 8) + "-" + chars.slice(8, 12) + "-" + chars.slice(12, 16);
}
function pclNormRecovery(s) {
    return String(s || "").trim().toUpperCase().replace(/\s+/g, "");
}
async function pclVerifyAgainstVault(v, candidate, forceRecovery) {
    if (!v || !candidate) return { ok: false, usedRecovery: false };
    const normRec = pclNormRecovery(candidate);
    if ((forceRecovery || /^SC-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(normRec)) && v.recHash && v.recSalt) {
        const rh = await pclScryptHash(normRec, v.recSalt, v.pepper);
        if (pclTimingSafeHex(rh, v.recHash)) return { ok: true, usedRecovery: true };
        if (forceRecovery) return { ok: false, usedRecovery: false };
    }
    const h = await pclScryptHash(String(candidate), v.salt, v.pepper);
    return { ok: pclTimingSafeHex(h, v.hash), usedRecovery: false };
}
function pclCloseAllDevTools() {
    for (const p of livePages()) {
        try { if (typeof p.isDevToolsOpened === "function" && p.isDevToolsOpened()) p.closeDevTools(); } catch { }
    }
}
function pclReply(wc, detail) {
    if (!wc || wc.isDestroyed()) return;
    wc.executeJavaScript(`window.dispatchEvent(new CustomEvent("skycord-pcl-res",{detail:${JSON.stringify(detail)}}));`).catch(() => { });
}
async function pclCommand(wc, cmd) {
    const rest = cmd.slice(8); // after "cmd:pcl:"
    const sep = rest.indexOf(":");
    const op = sep < 0 ? rest.trim() : rest.slice(0, sep);
    let arg = {};
    if (sep >= 0) { try { arg = JSON.parse(rest.slice(sep + 1)); } catch { arg = {}; } }
    const reqId = String(arg.reqId || "");
    try {
        if (op === "status") {
            return pclReply(wc, { reqId, ok: true, state: pclPublicState() });
        }
        if (op === "lock") {
            const v = pclLoadVault();
            if (!v) return pclReply(wc, { reqId, ok: false, error: "No passcode set", state: pclPublicState() });
            v.locked = true;
            pclSaveVault(v);
            pclCloseAllDevTools();
            return pclReply(wc, { reqId, ok: true, state: pclPublicState() });
        }
        if (op === "setup") {
            const code = String(arg.code || "");
            if (code.length < 4 || code.length > 64) return pclReply(wc, { reqId, ok: false, error: "Passcode must be 4–64 characters" });
            const existing = pclLoadVault();
            if (existing) {
                if (existing.delayUntil && Date.now() < existing.delayUntil) {
                    return pclReply(wc, { reqId, ok: false, error: "Locked out — wait before trying again", state: pclPublicState() });
                }
                const check = await pclVerifyAgainstVault(existing, String(arg.currentCode || ""), false);
                if (!check.ok) {
                    existing.attempts = (Number(existing.attempts) || 0) + 1;
                    const waitSec = PCL_BACKOFF_SEC[Math.min(PCL_BACKOFF_SEC.length - 1, existing.attempts - 1)];
                    if (waitSec > 0) existing.delayUntil = Date.now() + waitSec * 1000;
                    pclSaveVault(existing);
                    return pclReply(wc, { reqId, ok: false, error: "Current passcode is incorrect", state: pclPublicState() });
                }
            }
            const pepper = crypto.randomBytes(32).toString("hex");
            const salt = crypto.randomBytes(32).toString("hex");
            const recSalt = crypto.randomBytes(32).toString("hex");
            const recoveryKey = pclGenerateRecoveryKey();
            const [hash, recHash] = await Promise.all([
                pclScryptHash(code, salt, pepper),
                pclScryptHash(recoveryKey, recSalt, pepper)
            ]);
            pclSaveVault({ pepper, salt, hash, recSalt, recHash, locked: false, attempts: 0, delayUntil: 0, updatedAt: Date.now() });
            return pclReply(wc, { reqId, ok: true, recoveryKey, state: pclPublicState() });
        }
        if (op === "clear") {
            const existing = pclLoadVault();
            if (!existing) return pclReply(wc, { reqId, ok: true, state: pclPublicState() });
            if (existing.delayUntil && Date.now() < existing.delayUntil) {
                return pclReply(wc, { reqId, ok: false, error: "Locked out — wait before trying again", state: pclPublicState() });
            }
            const check = await pclVerifyAgainstVault(existing, String(arg.currentCode || ""), false);
            if (!check.ok) {
                existing.attempts = (Number(existing.attempts) || 0) + 1;
                const waitSec = PCL_BACKOFF_SEC[Math.min(PCL_BACKOFF_SEC.length - 1, existing.attempts - 1)];
                if (waitSec > 0) existing.delayUntil = Date.now() + waitSec * 1000;
                pclSaveVault(existing);
                return pclReply(wc, { reqId, ok: false, error: "Current passcode is incorrect", state: pclPublicState() });
            }
            pclSaveVault(null);
            return pclReply(wc, { reqId, ok: true, state: pclPublicState() });
        }
        if (op === "unlock") {
            const v = pclLoadVault();
            if (!v) return pclReply(wc, { reqId, ok: true, unlocked: true, state: pclPublicState() });
            if (v.delayUntil && Date.now() < v.delayUntil) {
                return pclReply(wc, { reqId, ok: true, unlocked: false, rateLimited: true, state: pclPublicState() });
            }
            const check = await pclVerifyAgainstVault(v, String(arg.code || ""), !!arg.isRecovery);
            if (check.ok) {
                v.locked = false;
                v.attempts = 0;
                v.delayUntil = 0;
                pclSaveVault(v);
                return pclReply(wc, { reqId, ok: true, unlocked: true, usedRecovery: check.usedRecovery, state: pclPublicState() });
            }
            v.attempts = (Number(v.attempts) || 0) + 1;
            const waitSec = PCL_BACKOFF_SEC[Math.min(PCL_BACKOFF_SEC.length - 1, v.attempts - 1)];
            if (waitSec > 0) v.delayUntil = Date.now() + waitSec * 1000;
            pclSaveVault(v);
            return pclReply(wc, { reqId, ok: true, unlocked: false, state: pclPublicState() });
        }
        if (op === "logout-reset") {
            const v = pclLoadVault();
            if (v && Number(v.attempts) >= 1) {
                v.locked = false;
                v.attempts = 0;
                v.delayUntil = 0;
                pclSaveVault(v);
            }
            return pclReply(wc, { reqId, ok: true, state: pclPublicState() });
        }
    } catch (e) {
        log("pcl err (" + op + "): " + (e && e.message || e));
        pclReply(wc, { reqId, ok: false, error: (e && e.message) || "Vault error", state: pclPublicState() });
    }
}

function replyTo(wc, detail) {
    if (!wc || wc.isDestroyed()) return;
    wc.executeJavaScript(`window.dispatchEvent(new CustomEvent("skycord-core",{detail:${JSON.stringify(detail)}}));`).catch(() => { });
}

app.on("will-quit", () => { mediaStopProc(); flushPendingDiskWrites(); try { if (logStream) logStream.end(); } catch { } });

const overlayWindows = new WeakSet();
const overlayWebContents = new WeakSet();

function isOverlayWindowDetails(details) {
    if (!details || typeof details !== "object") return false;
    const frame = String(details.frameName || "");
    const features = String(details.features || "");
    const url = String(details.url || "");
    const opts = details.options && typeof details.options === "object" ? details.options : null;
    if (/overlay/i.test(frame) || /outOfProcessOverlay/i.test(features)) return true;
    if (/(^|\/|\.|_)overlay(\/|$|\?|#|_|\.)/i.test(url)) return true;
    if (opts && (opts.outOfProcessOverlay === true || /overlay/i.test(String(opts.title || "")) || opts.transparent === true)) return true;
    return false;
}

const skycordIconPath = fs.existsSync(path.join(skycordDir, "assets", "skycord.ico"))
    ? path.join(skycordDir, "assets", "skycord.ico")
    : path.join(skycordDir, "assets", "skycord.png");
let cachedSkycordIcon = null;
function getSkycordIcon() {
    if (cachedSkycordIcon !== null) return cachedSkycordIcon;
    try {
        if (nativeImage && fs.existsSync(skycordIconPath)) {
            const img = nativeImage.createFromPath(skycordIconPath);
            if (img && !img.isEmpty()) { cachedSkycordIcon = img; return img; }
        }
    } catch { }
    cachedSkycordIcon = false;
    return false;
}
function applyWindowIcon(win) {
    try {
        if (!win || win.isDestroyed() || overlayWindows.has(win)) return;
        const img = getSkycordIcon();
        if (img && typeof win.setIcon === "function") win.setIcon(img);
    } catch { }
}
// Override Discord's system tray icon with Skycord's icon (safe fallback if Electron exports are frozen)
(function hookTrayIcon() {
    try {
        if (!Tray || !Tray.prototype) return;
        const origSetImage = Tray.prototype.setImage;
        if (typeof origSetImage === "function") {
            Tray.prototype.setImage = function (image) {
                if (typeof image === "string" && /(unread|muted|deaf|speaking|ping|badge|dot)/i.test(image)) {
                    return origSetImage.call(this, image);
                }
                const sky = getSkycordIcon();
                return origSetImage.call(this, sky || image);
            };
        }
        const desc = Object.getOwnPropertyDescriptor(electron, "Tray");
        if (desc && desc.configurable) {
            const OrigTray = Tray;
            function SkycordTray(image, guid) {
                const sky = getSkycordIcon();
                return guid !== undefined ? new OrigTray(sky || image, guid) : new OrigTray(sky || image);
            }
            SkycordTray.prototype = OrigTray.prototype;
            Object.setPrototypeOf(SkycordTray, OrigTray);
            Object.defineProperty(electron, "Tray", { configurable: true, enumerable: true, get: () => SkycordTray });
        }
    } catch (e) { log("tray hook skipped: " + (e && e.message || e)); }
})();

let cachedRenderer = { mtime: 0, code: "" };
function readRendererCode() {
    const p = path.join(__dirname, "renderer.js");
    const st = fs.statSync(p);
    if (cachedRenderer.mtime === st.mtimeMs && cachedRenderer.code) return cachedRenderer.code;
    const code = fs.readFileSync(p, "utf8");
    cachedRenderer = { mtime: st.mtimeMs, code };
    return code;
}

app.on("browser-window-created", (_event, win) => {
    const wc = safeCall(() => win && win.webContents);
    if (!wc) return;
    const initialTitle = safeCall(() => win.getTitle()) || "";
    if (/overlay/i.test(initialTitle)) {
        overlayWindows.add(win);
        overlayWebContents.add(wc);
    } else {
        applyWindowIcon(win);
        win.once("ready-to-show", () => {
            applyWindowIcon(win);
            if (activeResources.cpuPriority !== "normal") applyCpuPriorityLive(activeResources.cpuPriority);
        });
    }

    wc.on("did-create-window", (child, details) => {
        try {
            if (!child || child.isDestroyed() || !isOverlayWindowDetails(details)) return;
            overlayWindows.add(child);
            if (child.webContents) overlayWebContents.add(child.webContents);
        } catch { }
    });

    wc.on("devtools-opened", () => {
        if (isPclLocked()) {
            try { wc.closeDevTools(); } catch { }
        }
    });
    wc.on("before-input-event", (event, input) => {
        if (!isPclLocked() || input.type !== "keyDown") return;
        const k = String(input.key || "").toLowerCase();
        const ctrl = !!(input.control || input.meta);
        const shift = !!input.shift;
        const alt = !!input.alt;
        if (k === "f12" || k === "f5"
            || (ctrl && shift && (k === "i" || k === "j" || k === "c" || k === "r"))
            || (ctrl && !shift && (k === "r" || k === "k"))
            || (alt && k === "k")) {
            event.preventDefault();
        }
    });

    wc.on("console-message", (...args) => {
        const msg = typeof args[2] === "string" ? args[2] : (args[0] && args[0].message);
        if (typeof msg !== "string") return;
        const mAuthCmd = /^\[skycord:([a-f0-9]{32})\]\s+(cmd:.*)$/s.exec(msg);
        if (mAuthCmd) {
            if (mAuthCmd[1] !== IPC_NONCE) return;
        } else {
            if (!msg.includes("[skycord]") && !msg.includes("[beecord]") && !msg.includes("[blxstncord]")) return;
            // Reject unauthenticated cmd: messages (requires per-boot IPC_NONCE)
            if (/^\[(?:skycord|beecord|blxstncord)\]\s+cmd:/s.test(msg)) return;
            log(msg);
            return;
        }
        const cmd = mAuthCmd[2];
        if (cmd.startsWith("cmd:pcl:")) { pclCommand(wc, cmd); return; }
        if (isPclLocked() && (cmd.startsWith("cmd:safe-mode:") || cmd.startsWith("cmd:updater:") || cmd.startsWith("cmd:open-") || cmd === "cmd:settings:import" || cmd === "cmd:settings:export" || cmd === "cmd:rescan" || cmd === "cmd:resources:restart")) {
            return;
        }
        if (cmd.startsWith("cmd:updater:")) {
            const sub = cmd.slice(12);
            if (sub.startsWith("set:")) {
                try {
                    const next = saveAutoUpdateConfig(JSON.parse(sub.slice(4)));
                    replyTo(wc, {
                        type: "updater", ok: true,
                        autoUpdate: { enabled: next.enabled, restartOnCodeChange: next.restartOnCodeChange, intervalMinutes: next.intervalMinutes }
                    });
                } catch (e) {
                    replyTo(wc, { type: "updater", ok: false, msg: "Failed to save update settings: " + (e && e.message || e) });
                }
                return;
            }
            if (sub === "check") {
                (async () => {
                    try {
                        const watcherPath = path.join(skycordDir, "data", "watcher.js");
                        const node = await findNodeExeAsync();
                        if (!node || !fs.existsSync(watcherPath)) {
                            replyTo(wc, { type: "updater-check", ok: false, msg: "Node.js or watcher.js not found on this PC." });
                            return;
                        }
                        const beforeSha = readSkycordVersion().sha || "";
                        require("child_process").execFile(node, [watcherPath, "--once", "--force"], { windowsHide: true, timeout: 60000 }, (err) => {
                            if (err) {
                                replyTo(wc, { type: "updater-check", ok: false, msg: "Update check failed: " + err.message });
                                return;
                            }
                            const afterSha = readSkycordVersion().sha || "";
                            replyTo(wc, {
                                type: "updater-check", ok: true,
                                msg: (afterSha && afterSha !== beforeSha)
                                    ? ("Updated to " + afterSha.slice(0, 7) + "! Plugins reload live.")
                                    : "You are already on the latest version."
                            });
                        });
                    } catch (e) {
                        replyTo(wc, { type: "updater-check", ok: false, msg: "Update check failed: " + (e && e.message || e) });
                    }
                })();
                return;
            }
            return;
        }
        if (cmd.startsWith("cmd:themes:")) { themesCommand(wc, cmd); return; }
        if (cmd === "cmd:boot-ok") { writeBoot({ pending: 0, at: Date.now() }); return; }
        if (cmd.startsWith("cmd:safe-mode:")) {
            const on = /^cmd:safe-mode:on\b/.test(cmd);
            try { if (on) fs.writeFileSync(safeFile, "delete this file (or use the button in Skycord > Status) to leave safe mode\r\n"); else fs.rmSync(safeFile, { force: true }); } catch (e) { log("safe-mode: " + e.message); }
            writeBoot({ pending: 0, at: Date.now() });
            log("safe mode " + (on ? "ON" : "OFF") + " (requested from the page), reloading");
            setTimeout(() => { if (!wc.isDestroyed()) wc.reload(); }, 200);
            return;
        }
        if (cmd === "cmd:settings:export" || cmd === "cmd:settings:import") {
            const fn = cmd === "cmd:settings:export" ? exportSettings : importSettings;
            fn(wc).then(r => replyTo(wc, Object.assign({ type: "settings" }, r)),
                e => replyTo(wc, { type: "settings", ok: false, msg: "Failed: " + e.message }));
            return;
        }
        if (cmd.startsWith("cmd:resources:")) {
            const sub = cmd.slice(14);
            if (sub.startsWith("save:")) {
                try {
                    const next = saveResources(JSON.parse(sub.slice(5)));
                    activeResources = next;
                    const pr = applyCpuPriorityLive(next.cpuPriority);
                    const needsRestart = resourcesNeedRestart(next, bootResources);
                    log("resources saved: preset=" + next.preset + " ram=" + (next.ramMb || "auto") + "MB cpu=" + next.cpuPriority + " (" + pr.applied + " procs) threads=" + (next.rasterThreads || "auto") + " gpu=" + next.gpuMode + " cache=" + (next.diskCacheMb || "auto") + "MB");
                    replyTo(wc, {
                        type: "resources", ok: true, resources: next, bootResources,
                        metrics: getLiveMetrics(), appliedPids: pr.applied, needsRestart
                    });
                } catch (e) {
                    replyTo(wc, { type: "resources", ok: false, msg: "Failed to save: " + (e && e.message || e) });
                }
                return;
            }
            if (sub === "metrics") {
                replyTo(wc, {
                    type: "resources-metrics", ok: true,
                    resources: activeResources, bootResources,
                    metrics: getLiveMetrics(), needsRestart: resourcesNeedRestart(activeResources, bootResources)
                });
                return;
            }
            if (sub === "trim") {
                (async () => {
                    try {
                        if (!wc.isDestroyed() && wc.session) {
                            await wc.session.clearCache().catch(() => { });
                        }
                    } catch { }
                    const m = getLiveMetrics();
                    log("resources: cache cleared (live RAM ~" + m.ramUsedMb + " MB across " + m.procCount + " procs)");
                    replyTo(wc, { type: "resources-trim", ok: true, metrics: m });
                })();
                return;
            }
            if (sub === "restart") {
                relaunchDiscordWithResources(activeResources);
                return;
            }
            return;
        }
        if (cmd === "cmd:open-root-folder") { shell.openPath(skycordDir); return; }
        if (cmd.startsWith("cmd:window:")) {
            const m = /^cmd:window:(top:(?:on|off)|opacity:\d{1,3}|minimize)(?![\w:])/.exec(cmd);
            if (m && !win.isDestroyed()) {
                const [op, v] = m[1].split(":");
                try {
                    if (op === "minimize") win.minimize();
                    else if (op === "top") win.setAlwaysOnTop(v === "on", "floating");
                    else win.setOpacity(Math.min(100, Math.max(20, Number(v))) / 100);
                } catch (e) { log("window cmd failed: " + e.message); }
            }
            return;
        }
        if (cmd === "cmd:rescan") { if (!safeModeReason) injectPlugins(wc); return; }
        if (cmd === "cmd:open-folder") { shell.openPath(pluginsDir); return; }
        if (cmd === "cmd:open-logs-folder") { shell.openPath(logsDir); return; }
        if (cmd.startsWith("cmd:media:")) { mediaCommand(wc, cmd); return; }
        if (cmd.startsWith("cmd:save-config:")) {
            try {
                const raw = cmd.slice(16);
                if (raw.length > 2 * 1024 * 1024) { log("save-config rejected: payload too large"); return; }
                saveDiskConfig(JSON.parse(raw));
                scheduleCloudSyncPush({ config: true });
            } catch (e) { log("save-config err: " + e.message); }
            return;
        }
        if (cmd.startsWith("cmd:save-folders:")) {
            try {
                const raw = cmd.slice(17);
                if (raw.length > 512 * 1024) { log("save-folders rejected: payload too large"); return; }
                saveDiskFolders(JSON.parse(raw));
                scheduleCloudSyncPush({ folders: true });
            } catch (e) { log("save-folders err: " + e.message); }
            return;
        }
        if (cmd.startsWith("cmd:sync:pair-create:")) {
            try { skycordPairCreate(JSON.parse(cmd.slice(21).trim() || "{}"), wc); } catch { skycordPairCreate({}, wc); }
            return;
        }
        if (cmd.startsWith("cmd:sync:devices:")) {
            try { skycordSyncDevices(JSON.parse(cmd.slice(17).trim() || "{}"), wc); } catch { skycordSyncDevices({}, wc); }
            return;
        }
        if (cmd === "cmd:sync:now") {
            if (cloudSyncUid) { pullCloudSyncFromServer(cloudSyncUid, wc, { seedIfEmpty: true }); }
            return;
        }
        if (cmd === "cmd:ranks:refresh") { syncRanksFromServer(wc); return; }
        if (cmd.startsWith("cmd:ranks:seen:")) {
            // a Skycord client registering its OWN user id + profile as an active Skycord user (no admin key)
            try {
                const raw = cmd.slice(15).trim();
                let payload; try { payload = JSON.parse(raw); } catch { payload = /^\d{15,22}$/.test(raw) ? { userId: raw } : null; }
                const base = ranksServerUrl();
                if (base && payload && /^\d{15,22}$/.test(String(payload.userId || "")) && typeof fetch === "function") {
                    const tok = clientAuthTokenFor(payload.userId);
                    if (tok) payload.authToken = tok;
                    const uidStr = String(payload.userId);
                    if (uidStr !== cloudSyncUid) {
                        cloudSyncUid = uidStr;
                        // Pull FIRST so changes made on Mobile while PC was closed are NEVER overwritten!
                        setTimeout(() => pullCloudSyncFromServer(uidStr, wc, { seedIfEmpty: true }), 1200);
                        if (!cloudPullTimer) cloudPullTimer = setInterval(() => { if (cloudSyncUid) pullCloudSyncFromServer(cloudSyncUid, null); }, 20000);
                    }
                    // Wait for MachineGuid HWID so every Discord account on this PC always reports the exact same HWID
                    machineHwidAsync().then(hw => {
                        if (hw) payload.hwid = hw;
                        return fetch(base + "/seen", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
                    })
                        .then(r => r.ok ? r.json() : null)
                        .then(d => {
                            if (!d || typeof d.country !== "string") return;
                            const cc = /^[A-Z]{2}$/.test(d.country) ? d.country : "";
                            if (liveRanksCache) {
                                const nextC = Object.assign({}, liveRanksCache.countries || {});
                                if (cc) nextC[uidStr] = cc; else delete nextC[uidStr];
                                liveRanksCache = Object.assign({}, liveRanksCache, { countries: nextC });
                            }
                            broadcastJs(
                                `window.__skycordRanks = window.__skycordRanks || {}; window.__skycordRanks.countries = Object.assign({}, window.__skycordRanks.countries || {}); ` +
                                (cc ? `window.__skycordRanks.countries[${JSON.stringify(uidStr)}] = ${JSON.stringify(cc)};` : `delete window.__skycordRanks.countries[${JSON.stringify(uidStr)}];`) +
                                ` window.dispatchEvent(new CustomEvent("skycord-ranks"));`,
                                wc
                            ).catch(() => { });
                        })
                        .catch(() => { });
                }
            } catch { }
            return;
        }
        if (cmd.startsWith("cmd:bc:vote:")) {
            try { const p = JSON.parse(cmd.slice(12).trim()); if (p && /^\d{15,22}$/.test(String(p.userId || ""))) skycordInteract("/poll/vote", p); } catch { }
            return;
        }
        if (cmd.startsWith("cmd:bc:join:")) {
            try { const p = JSON.parse(cmd.slice(12).trim()); if (p && /^\d{15,22}$/.test(String(p.userId || ""))) skycordInteract("/giveaway/join", p); } catch { }
            return;
        }
        if (cmd.startsWith("cmd:bc:profile-save:")) {
            try { const p = JSON.parse(cmd.slice(20).trim()); if (p && /^\d{15,22}$/.test(String(p.userId || ""))) skycordProfileSave(p, wc); } catch { }
            return;
        }
        if (cmd.startsWith("cmd:bc:translate:")) {
            try { const p = JSON.parse(cmd.slice(17).trim()); if (p) skycordTranslate(p, wc); } catch { }
            return;
        }
        if (cmd.startsWith("cmd:bc:chess:")) {
            try { const p = JSON.parse(cmd.slice(13).trim()); if (p) skycordChess(p, wc); } catch { }
            return;
        }
        if (cmd.startsWith("cmd:bc:social:")) {
            try { const p = JSON.parse(cmd.slice(14).trim()); if (p) skycordSocial(p, wc); } catch { }
            return;
        }
        if (cmd.startsWith("cmd:bc:rpc-upload:")) {
            try { const p = JSON.parse(cmd.slice(18).trim()); if (p) skycordRpcUpload(p, wc); } catch { }
            return;
        }
        if (cmd.startsWith("cmd:bc:handle-check:")) {
            try { const p = JSON.parse(cmd.slice(20).trim()); if (p) skycordHandleCheck(p, wc); } catch { }
            return;
        }
        if (cmd.startsWith("cmd:log-entry:")) {
            try {
                const raw = cmd.slice(14);
                if (raw.length > 64 * 1024) return;
                saveLogEntryToDisk(JSON.parse(raw));
                scheduleCloudSyncPush({ logs: true });
            } catch (e) { log("log-entry parse err: " + e.message); }
            return;
        }
        if (cmd.startsWith("cmd:log-remove:")) {
            try {
                const data = JSON.parse(cmd.slice(15));
                removeLogEntryFromDisk(data.category, data.id);
                scheduleCloudSyncPush({ logs: true, removeLogId: data.id });
            } catch (e) { log("log-remove parse err: " + e.message); }
            return;
        }
        if (cmd.startsWith("cmd:log-clear:")) {
            try {
                const cat = cmd.slice(14).trim();
                clearCategoryFromDisk(cat);
                scheduleCloudSyncPush({ logs: true, clearLogCat: cat || "all" });
            } catch (e) { log("log-clear err: " + e.message); }
            return;
        }
        log(msg);
    });

    wc.on("destroyed", () => {
        try {
            const hadMedia = mediaClients.delete(wc);
            if (hadMedia && mediaClients.size === 0) mediaStopProc();
            mediaArtSeen.delete(wc);
            pages.delete(wc);
        } catch { }
    });

    wc.on("dom-ready", async () => {
        try {
            if (wc.isDestroyed()) return;
            mediaArtSeen.delete(wc);
            const url = wc.getURL();
            if (!/discord\.com/.test(url)) return;
            // Discord's in-game overlay (legacy /overlay and Overlay v3 DISCORD_OutOfProcessOverlay on /popout)
            // runs inside its own transparent discord.com webContents. Never inject Skycord or themes there,
            // or theme backgrounds and HUDs paint over the game screen.
            const winTitle = safeCall(() => win.getTitle()) || "";
            const winKey = safeCall(() => win.windowKey) || "";
            if (overlayWindows.has(win) || overlayWebContents.has(wc)
                || /(^|\/|\.|_)overlay(\/|$|\?|#|_|\.)/i.test(url)
                || /\/popout(\/|$|\?|#)/i.test(url)
                || /overlay/i.test(initialTitle) || /overlay/i.test(winTitle) || /overlay/i.test(winKey)) {
                if (!/\/popout(\/|$|\?|#)/i.test(url)) {
                    overlayWindows.add(win);
                    overlayWebContents.add(wc);
                }
                log("skipping secondary/overlay window: " + url + (winKey ? " [" + winKey + "]" : ""));
                return;
            }
            const overlayProbe = await wc.executeJavaScript(
                `(() => { try { return { overlay: window.__OVERLAY__ === true, name: String(window.name || ""), title: String(document.title || ""), dom: !!document.querySelector("#overlay-mount, .platform-overlay") }; } catch { return {}; } })()`
            ).catch(() => ({}));
            if (win.isDestroyed() || wc.isDestroyed()) return;
            if (overlayProbe && (overlayProbe.overlay || /overlay/i.test(overlayProbe.name) || /discord overlay/i.test(overlayProbe.title) || overlayProbe.dom)) {
                overlayWindows.add(win);
                overlayWebContents.add(wc);
                pages.delete(wc);
                log("skipping Discord overlay (probe): " + url + (overlayProbe.name ? " [" + overlayProbe.name + "]" : ""));
                return;
            }
            pages.add(wc);
            ensureWatcher().catch(() => { });   // make sure the auto-updater is running (non-blocking)
            // Start HWID ban check in parallel with injection (never blocks startup for 5s!)
            const banPending = checkHwidBan();
            banPending.then(ban => {
                if (!ban || !ban.banned) return;
                const secs = 10;
                log("HWID banned — showing countdown, Discord will close in " + secs + "s");
                broadcastJs(banScreenJs(secs, ban.reason), wc);
                setTimeout(() => {
                    try { app.quit(); } catch { }
                    setTimeout(() => { try { app.exit(0); } catch { } }, 1500);
                }, secs * 1000 + 700);
            }).catch(() => { });
            log("injecting into " + url);
            // UI font (JetBrains Mono, OFL) is handed over as base64 and loaded with the FontFace API
            // (binary source -> not affected by Discord's font-src CSP)
            try {
                if (fontB64 === null) {
                    const fp = path.join(skycordDir, "assets", "fonts", "JetBrainsMono.ttf");
                    fontB64 = fs.existsSync(fp) ? fs.readFileSync(fp).toString("base64") : "";
                }
                if (fontB64 && !wc.isDestroyed()) await wc.executeJavaScript(`window.__skycordFont = ${JSON.stringify(fontB64)};`).catch(() => { });
            } catch (e) { log("font: " + e.message); }
            if (wc.isDestroyed()) return;
            const diskLogs = loadAllLogsFromDisk();
            const diskConfig = loadDiskConfig();
            const diskFolders = loadDiskFolders();
            const diskRanks = liveRanksCache || loadDiskRanks();
            const safe = checkSafeMode();
            const ver = readSkycordVersion();
            const auCfg = readAutoUpdateConfig();
            const info = { discord: safeCall(() => app.getVersion()), electron: process.versions.electron, chrome: process.versions.chrome,
                dir: skycordDir, safeMode: safe, bootFailures: readBoot().pending || 0,
                version: ver.sha, versionAt: ver.at, repo: ver.repo, branch: ver.branch,
                autoUpdate: { enabled: auCfg.enabled, restartOnCodeChange: auCfg.restartOnCodeChange, intervalMinutes: auCfg.intervalMinutes },
                updateNotes: ver.updateNotes,
                pcl: pclPublicState(),
                hardware: HW_INFO, resources: activeResources, bootResources,
                metrics: getLiveMetrics(), resourcesNeedsRestart: resourcesNeedRestart(activeResources, bootResources) };
            if (isPclLocked()) pclCloseAllDevTools();
            await wc.executeJavaScript(
                `window.__skycordIpcNonce = ${JSON.stringify(IPC_NONCE)};\n` +
                `window.__skycordDiskLogs = ${JSON.stringify(diskLogs)};\n` +
                `window.__skycordDiskConfig = ${JSON.stringify(diskConfig)};\n` +
                `window.__skycordDiskFolders = ${JSON.stringify(diskFolders)};\n` +
                `window.__skycordRanks = ${JSON.stringify(diskRanks)};\n` +
                `window.__skycordInfo = ${JSON.stringify(info)};`
            ).catch(() => {});
            if (wc.isDestroyed()) return;
            startRanksSync(wc);   // pull live ranks from the server + keep them fresh
            startEventPoll(wc);   // pull live broadcast events (confetti / announcements / …)
            applyWindowIcon(win);
            const code = readRendererCode();
            await wc.executeJavaScript(code);
            if (wc.isDestroyed()) return;
            if (safe) {
                log("SAFE MODE (" + safe + "): plugins and themes are not loaded");
                await wc.executeJavaScript(`(window.Skycord||window.skycord)&&(window.Skycord||window.skycord).__finishScan([],${JSON.stringify(pluginsDir)})`).catch(() => { });
            } else {
                // Count at most once per Electron process boot so fast Ctrl+R reloads never falsely trip Crash Safe Mode
                if (!bootCountedThisProcess) {
                    bootCountedThisProcess = true;
                    writeBoot({ pending: (readBoot().pending || 0) + 1, at: Date.now() });
                }
                await injectPlugins(wc);
            }
        } catch (e) {
            log("loader error: " + e);
        }
    });
});
