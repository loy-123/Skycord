// Skycord Mobile Bridge & Native-Style Shell v3.0 (Android APK + iOS IPA)
// Runs inside https://discord.com/app:
// - 0ms offline native APK/IPA asset loader + IndexedDB OTA cache (500MB+ quota, zero localStorage overflow)
// - Native CORS-free HTTP, download & device bridge (Kotlin Android + Swift iOS)
// - Loads real Skycord renderer.js + ALL 90 mobile-compatible plugins + bundled CSS themes
// - Bidirectional Cloud Sync with Desktop PC (6-digit pairing code): DM Folders, Plugins, Settings & Logs
// - 100% base Discord options preserved (Search, Inbox, Member List & Profile slide-over drawer,
//   Threads, Pins, Stickers, GIFs, Apps, Voice/Video, full 2-screen User & Server Settings)
// - Desktop-grade scroll & watcher optimizations ported identically to Android & iOS WebViews

(() => {
    if (window.__skycordMobileInit) return;
    window.__skycordMobileInit = true;

    const RANKS_API = "https://beecord-ranks.stxrdy123.workers.dev";
    const RAW_BASE = "https://raw.githubusercontent.com/loy-123/Skycord/main";
    const MOBILE_VERSION = "3.0.1";
    const PLATFORM = /iPhone|iPad|iPod/i.test(navigator.userAgent || "") || !!(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.skycord)
        ? "ios"
        : "android";

    // All 90 WebView-compatible Skycord plugins (excludes only Windows/desktop-only or conflicting modules)
    const MOBILE_PLUGINS = [
        "accent-color.js",
        "auto-command.js",
        "auto-reply.js",
        "auto-translator.js",
        "autotune.js",
        "burn-after.js",
        "call-timer.js",
        "char-counter.js",
        "chat-flags.js",
        "chat-polish.js",
        "chess.js",
        "clear-urls.js",
        "clock.js",
        "confetti.js",
        "copy-code.js",
        "copy-ids.js",
        "copy-message.js",
        "custom-css.js",
        "custom-profile.js",
        "custom-sounds.js",
        "device-detector.js",
        "dm-folders.js",
        "dm-wrapped.js",
        "draft-vault.js",
        "emoji-zoom.js",
        "encrypt-chat.js",
        "fake-nitro.js",
        "fake-voice.js",
        "fancy-fonts.js",
        "fix-embeds.js",
        "friend-hud.js",
        "friendship-notifier.js",
        "full-timestamps.js",
        "hide-blocked.js",
        "highlight-mentions.js",
        "image-tools.js",
        "invisible-text-guard.js",
        "kaomoji.js",
        "keyword-censor.js",
        "keyword-tracker.js",
        "leak-guard.js",
        "link-safety.js",
        "mark-all-read.js",
        "media-save-alerts.js",
        "media-volume.js",
        "member-count.js",
        "mention-guard.js",
        "message-logger.js",
        "message-scheduler.js",
        "metadata-stripper.js",
        "mini-2048.js",
        "mute-ring.js",
        "network-hud.js",
        "no-caps.js",
        "no-dm-vc-timeout.js",
        "no-embeds.js",
        "no-reply-mention.js",
        "no-track.js",
        "notebook.js",
        "pause-gifs.js",
        "performance-mode.js",
        "privacy-blur.js",
        "quick-delete.js",
        "quick-messages.js",
        "quick-reactions.js",
        "quote-card.js",
        "read-aloud.js",
        "read-receipts.js",
        "reminder.js",
        "reveal-spoilers.js",
        "rich-presence.js",
        "scroll-tools.js",
        "send-timestamps.js",
        "session-stats.js",
        "show-usernames.js",
        "silent-send.js",
        "silent-typing.js",
        "smart-bookmarks.js",
        "snowflake-age.js",
        "soundboard.js",
        "split-large-messages.js",
        "spoiler-send.js",
        "status-switcher.js",
        "text-replace.js",
        "typing-sounds.js",
        "undo-send.js",
        "view-icons.js",
        "voice-double-click.js",
        "voice-fx.js",
        "volume-mixer.js"
    ];

    const BUNDLED_THEMES = [
        "Celestial ImGui.theme.css",
        "Christmas ImGui.theme.css"
    ];

    const CFG_KEY = "skycord_mobile_disk_config_v1";
    const FLD_KEY = "skycord_mobile_disk_folders_v1";
    const LOG_KEY = "skycord_mobile_disk_logs_v1";
    const TOK_KEY = "skycord_mobile_auth_tokens_v1";
    const PAIRED_KEY = "skycord_mobile_paired_uids_v1";
    const SYNC_META_KEY = "skycord_mobile_sync_meta_v1";
    const CACHE_PREFIX = "skycord_mobile_code_v1:";
    const META_KEY = "skycord_mobile_sync_ts";

    const safeGet = k => { try { return localStorage.getItem(k); } catch { return null; } };
    const safeSet = (k, v) => { try { localStorage.setItem(k, v); } catch { } };
    const safeJson = (s, fb) => { try { const v = s ? JSON.parse(s) : null; return v !== null && v !== undefined ? v : fb; } catch { return fb; } };

    // Ensure proper mobile viewport scaling
    function ensureViewport() {
        try {
            let vp = document.querySelector('meta[name="viewport"]');
            if (!vp) {
                vp = document.createElement("meta");
                vp.name = "viewport";
                (document.head || document.documentElement).appendChild(vp);
            }
            vp.content = "width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover";
        } catch { }
    }
    ensureViewport();

    // ---------- Native CORS-free HTTP, Asset & Download Bridge (Android Kotlin + iOS Swift) ----------
    let httpSeq = 0;
    const httpPending = new Map();
    const assetPending = new Map();

    // Provide unified SkycordNative download/device API on iOS so every plugin works identically on Android & iOS
    if (PLATFORM === "ios" && !window.SkycordNative && window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.skycord) {
        window.SkycordNative = {
            getDeviceName() {
                return String(window.__skycordIosDeviceName || (/iPad/i.test(navigator.userAgent || "") ? "iPad" : "iPhone"));
            },
            downloadFile(url, filename) {
                try {
                    window.webkit.messageHandlers.skycord.postMessage({
                        type: "download",
                        url: String(url || ""),
                        filename: String(filename || "skycord_media.png")
                    });
                } catch { }
            }
        };
    }

    window.__skycordNativeAssetRes = (reqId, text) => {
        const entry = assetPending.get(String(reqId));
        if (!entry) return;
        clearTimeout(entry.timer);
        assetPending.delete(String(reqId));
        entry.resolve(typeof text === "string" ? text : "");
    };

    function nativeReadAsset(relPath) {
        const clean = String(relPath || "").replace(/\\/g, "/").replace(/^\/+/, "");
        if (!clean || clean.includes("..")) return Promise.resolve("");
        if (window.SkycordNative && typeof window.SkycordNative.readAsset === "function") {
            try { return Promise.resolve(String(window.SkycordNative.readAsset(clean) || "")); }
            catch { return Promise.resolve(""); }
        }
        if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.skycord) {
            return new Promise(resolve => {
                const reqId = "a_" + (++httpSeq) + "_" + Date.now();
                const timer = setTimeout(() => { assetPending.delete(reqId); resolve(""); }, 3000);
                assetPending.set(reqId, { resolve, timer });
                try {
                    window.webkit.messageHandlers.skycord.postMessage({ type: "readAsset", reqId, path: clean });
                } catch {
                    clearTimeout(timer);
                    assetPending.delete(reqId);
                    resolve("");
                }
            });
        }
        return Promise.resolve("");
    }

    // IndexedDB OTA code cache (500MB+ quota -> keeps 5MB localStorage 100% free for Discord & Skycord config)
    let idbPromise = null;
    function openCodeDb() {
        if (idbPromise) return idbPromise;
        if (typeof indexedDB === "undefined") return Promise.resolve(null);
        idbPromise = new Promise(resolve => {
            try {
                const req = indexedDB.open("skycord_mobile_cache_v1", 1);
                req.onupgradeneeded = () => {
                    const db = req.result;
                    if (!db.objectStoreNames.contains("files")) db.createObjectStore("files");
                };
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => resolve(null);
            } catch { resolve(null); }
        });
        return idbPromise;
    }
    async function idbGet(key) {
        const db = await openCodeDb();
        if (!db) return null;
        return new Promise(resolve => {
            try {
                const tx = db.transaction("files", "readonly");
                const r = tx.objectStore("files").get(key);
                r.onsuccess = () => resolve(r.result || null);
                r.onerror = () => resolve(null);
            } catch { resolve(null); }
        });
    }
    async function idbSet(key, val) {
        const db = await openCodeDb();
        if (!db) return;
        return new Promise(resolve => {
            try {
                const tx = db.transaction("files", "readwrite");
                tx.objectStore("files").put(val, key);
                tx.oncomplete = () => resolve();
                tx.onerror = () => resolve();
            } catch { resolve(); }
        });
    }
    async function idbClear() {
        const db = await openCodeDb();
        if (!db) return;
        return new Promise(resolve => {
            try {
                const tx = db.transaction("files", "readwrite");
                tx.objectStore("files").clear();
                tx.oncomplete = () => resolve();
                tx.onerror = () => resolve();
            } catch { resolve(); }
        });
    }

    window.__skycordNativeRes = (reqId, status, bodyText, errorMsg) => {
        const entry = httpPending.get(String(reqId));
        if (!entry) return;
        clearTimeout(entry.timer);
        httpPending.delete(String(reqId));
        if (errorMsg) {
            entry.resolve({ ok: false, status: Number(status) || 0, text: "", error: String(errorMsg) });
        } else {
            const st = Number(status) || 200;
            entry.resolve({ ok: st >= 200 && st < 300, status: st, text: typeof bodyText === "string" ? bodyText : "" });
        }
    };

    function nativeHttp(url, opts = {}) {
        const method = String(opts.method || "GET").toUpperCase();
        const headers = opts.headers && typeof opts.headers === "object" ? opts.headers : {};
        const body = typeof opts.body === "string" ? opts.body : (opts.body ? JSON.stringify(opts.body) : "");
        const timeoutMs = Number(opts.timeoutMs) || 8000;

        if (window.SkycordNative && typeof window.SkycordNative.httpRequest === "function") {
            return new Promise(resolve => {
                const reqId = "m_" + (++httpSeq) + "_" + Date.now();
                const timer = setTimeout(() => {
                    httpPending.delete(reqId);
                    resolve({ ok: false, status: 0, text: "", error: "Timeout" });
                }, timeoutMs);
                httpPending.set(reqId, { resolve, timer });
                try {
                    window.SkycordNative.httpRequest(reqId, String(url), method, JSON.stringify(headers), body);
                } catch (e) {
                    clearTimeout(timer);
                    httpPending.delete(reqId);
                    resolve({ ok: false, status: 0, text: "", error: (e && e.message) || "Native bridge error" });
                }
            });
        }

        if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.skycord) {
            return new Promise(resolve => {
                const reqId = "m_" + (++httpSeq) + "_" + Date.now();
                const timer = setTimeout(() => {
                    httpPending.delete(reqId);
                    resolve({ ok: false, status: 0, text: "", error: "Timeout" });
                }, timeoutMs);
                httpPending.set(reqId, { resolve, timer });
                try {
                    window.webkit.messageHandlers.skycord.postMessage({
                        type: "http", reqId, url: String(url), method, headers, body
                    });
                } catch (e) {
                    clearTimeout(timer);
                    httpPending.delete(reqId);
                    resolve({ ok: false, status: 0, text: "", error: (e && e.message) || "iOS bridge error" });
                }
            });
        }

        const ac = typeof AbortController !== "undefined" ? new AbortController() : null;
        const t = ac ? setTimeout(() => ac.abort(), timeoutMs) : null;
        return fetch(url, {
            method,
            headers,
            body: method === "GET" || method === "HEAD" ? undefined : body,
            cache: "no-store",
            signal: ac ? ac.signal : undefined
        }).then(async r => ({ ok: r.ok, status: r.status, text: await r.text() }))
            .catch(e => ({ ok: false, status: 0, text: "", error: (e && e.message) || "Fetch failed" }))
            .finally(() => { if (t) clearTimeout(t); });
    }

    // ---------- Auth Tokens, Pairing State & Device HWID ----------
    const authTokens = safeJson(safeGet(TOK_KEY), {});
    const pairedUids = safeJson(safeGet(PAIRED_KEY), {});
    let activeUserId = "";
    let needsPair = false;
    let lastCloudSyncAt = 0;

    const getAuthToken = uid => (uid && authTokens[String(uid)]) || "";
    const saveAuthToken = (uid, tok, markPaired = false) => {
        if (!uid || !tok) return;
        const k = String(uid);
        authTokens[k] = String(tok);
        safeSet(TOK_KEY, JSON.stringify(authTokens));
        if (markPaired) {
            pairedUids[k] = Date.now();
            safeSet(PAIRED_KEY, JSON.stringify(pairedUids));
            needsPair = false;
            updateToolsBadge();
        }
    };
    const isPaired = uid => !!(uid && pairedUids[String(uid)]);
    const genHexToken = () => {
        const arr = new Uint8Array(32);
        try { crypto.getRandomValues(arr); } catch { for (let i = 0; i < 32; i++) arr[i] = Math.floor(Math.random() * 256); }
        return [...arr].map(b => b.toString(16).padStart(2, "0")).join("");
    };
    const ensureAuthToken = uid => {
        if (!uid) return "";
        const k = String(uid);
        if (!authTokens[k] || authTokens[k].length < 24) {
            authTokens[k] = genHexToken();
            safeSet(TOK_KEY, JSON.stringify(authTokens));
        }
        return authTokens[k];
    };
    const getMobileHwid = () => {
        let id = safeGet("skycord_mobile_hwid");
        if (!id) {
            const arr = new Uint8Array(16);
            try { crypto.getRandomValues(arr); } catch { for (let i = 0; i < 16; i++) arr[i] = Math.floor(Math.random() * 256); }
            id = "mob_" + PLATFORM + "_" + [...arr].map(b => b.toString(16).padStart(2, "0")).join("");
            safeSet("skycord_mobile_hwid", id);
        }
        return id;
    };

    // ---------- Globals Expected by renderer.js & Plugins ----------
    const AUTO_UPDATE_KEY = "skycord_mobile_autoupdate_v1";
    const CUSTOM_THEMES_KEY = "skycord_mobile_custom_themes_v1";
    const initAutoUpdate = Object.assign(
        { enabled: true, restartOnCodeChange: false, intervalMinutes: 30 },
        safeJson(safeGet(AUTO_UPDATE_KEY), {}) || {}
    );
    window.__skycordInfo = {
        version: "Mobile " + MOBILE_VERSION,
        mobile: true,
        platform: PLATFORM,
        safeMode: null,
        autoUpdate: initAutoUpdate
    };

    // Ensure onboarding wizard doesn't pop up on mobile; keep stored disk config intact
    let initCfg = safeJson(safeGet(CFG_KEY), null);
    if (!initCfg || typeof initCfg !== "object") {
        initCfg = safeJson(safeGet("skycord_config_v1"), null) || { enabled: {}, settings: {}, themes: [], themeUrls: {}, favorites: [], flags: { onboarded: true } };
    }
    initCfg.flags = Object.assign({}, initCfg.flags, { onboarded: true });
    window.__skycordDiskConfig = initCfg;
    window.__skycordDiskFolders = safeJson(safeGet(FLD_KEY), null) || safeJson(safeGet("skycord_dm_folders_v2"), null);
    window.__skycordDiskLogs = safeJson(safeGet(LOG_KEY), { servers: [], dms: [], friends: [] });
    window.__skycordThemes = window.__skycordThemes || [];
    window.__skycordRanks = window.__skycordRanks || {
        server: RANKS_API,
        ranks: {
            owner: { label: "OWNER", color: "#f0888a", glow: true, priority: 100 },
            dev: { label: "DEV", color: "#f2a9bc", glow: true, priority: 95 },
            admin: { label: "ADMIN", color: "#e8c478", glow: true, priority: 90 },
            premium: { label: "PREMIUM", color: "#b69cf0", glow: true, priority: 60 },
            supporter: { label: "SUPPORTER", color: "#80d09c", glow: false, priority: 40 },
            member: { label: "SKY MEMBER", color: "#9dbfea", glow: false, priority: 10 }
        },
        users: {},
        customProfiles: {}
    };
    if (!safeGet("skycord_lite_mode")) safeSet("skycord_lite_mode", "on");

    const emitEvent = (name, detail) => { try { window.dispatchEvent(new CustomEvent(name, { detail })); } catch { } };

    // ---------- Bidirectional Cloud Sync (PC <-> Mobile: Folders, Config & Logs, Full Two-Way + Deletions) ----------
    let cloudPushTimer = 0;
    let cloudPullIv = 0;
    let cloudPullBusy = false;
    let cloudDirty = { config: false, folders: false, logs: false, removeLogIds: [], clearLogCat: "" };

    const loadMobSyncMeta = () => {
        const m = safeJson(safeGet(SYNC_META_KEY), null);
        if (m && typeof m === "object" && m.deviceId) return m;
        const fresh = {
            deviceId: "mob_" + PLATFORM + "_" + genHexToken().slice(0, 14),
            configAt: 0,
            foldersAt: 0,
            logsAt: 0
        };
        safeSet(SYNC_META_KEY, JSON.stringify(fresh));
        return fresh;
    };
    let lastLinkedDevices = [];
    const getMobileDeviceName = () => {
        try {
            if (window.SkycordNative && typeof window.SkycordNative.getDeviceName === "function") {
                const n = String(window.SkycordNative.getDeviceName() || "").trim();
                if (n) return n.slice(0, 48);
            }
            if (window.__skycordIosDeviceName) return String(window.__skycordIosDeviceName).slice(0, 48);
        } catch { }
        return PLATFORM === "ios" ? (/iPad/i.test(navigator.userAgent || "") ? "iPad" : "iPhone") : "Android Phone";
    };
    const mobSyncMeta = loadMobSyncMeta();
    const saveMobSyncMeta = () => safeSet(SYNC_META_KEY, JSON.stringify(mobSyncMeta));

    function mergeLogsById(localArr, remoteArr, cap = 300, delSet = null, minTs = 0) {
        const out = [];
        const seen = new Set();
        const add = list => {
            if (!Array.isArray(list)) return;
            for (const x of list) {
                if (!x || !x.id) continue;
                const id = String(x.id);
                if (seen.has(id) || (delSet && delSet.has(id))) continue;
                const ts = Number(x.deleted || x.ts || x.at || 0);
                if (minTs > 0 && ts > 0 && ts < minTs) continue;
                seen.add(id);
                out.push(x);
            }
        };
        add(localArr);
        add(remoteArr);
        out.sort((a, b) => Number(a.ts || a.deleted || 0) - Number(b.ts || b.deleted || 0));
        return out.slice(-cap);
    }

    function applyCloudSync(syncData, opts = {}) {
        if (!syncData || typeof syncData !== "object") return false;
        const force = !!opts.force;
        const remoteConfigAt = Number(syncData.configAt || syncData.updatedAt || 0);
        const remoteFoldersAt = Number(syncData.foldersAt || syncData.updatedAt || 0);
        const remoteLogsAt = Number(syncData.logsAt || syncData.updatedAt || 0);
        const deletedLogIds = Array.isArray(syncData.deletedLogIds) ? syncData.deletedLogIds.map(String) : [];
        const clearedLogAt = (syncData.clearedLogAt && typeof syncData.clearedLogAt === "object") ? syncData.clearedLogAt : {};

        let configChanged = false;
        let foldersChanged = false;
        let logsChanged = false;

        // 1. Sync Config (enabled plugins + plugin settings, skipping Windows-only Spotify)
        if (syncData.config && typeof syncData.config === "object" &&
            (force || (remoteConfigAt > (mobSyncMeta.configAt || 0) && syncData.configBy !== mobSyncMeta.deviceId))) {
            const localCfg = safeJson(safeGet("skycord_config_v1"), null)
                || safeJson(safeGet(CFG_KEY), null)
                || { enabled: {}, settings: {}, themes: [], themeUrls: {}, favorites: [], flags: { onboarded: true } };
            const mergedEnabled = Object.assign({}, localCfg.enabled || {}, syncData.config.enabled || {});
            delete mergedEnabled.spotify; // Windows WinRT only
            const mergedSettings = Object.assign({}, localCfg.settings || {});
            if (syncData.config.settings && typeof syncData.config.settings === "object") {
                for (const [pid, pval] of Object.entries(syncData.config.settings)) {
                    if (pid === "spotify" || pid === "passcode-lock") continue;
                    if (pid === "dm-folders" && pval && typeof pval === "object") {
                        const prevDmf = (mergedSettings[pid] && typeof mergedSettings[pid] === "object") ? mergedSettings[pid] : {};
                        mergedSettings[pid] = Object.assign({}, prevDmf, pval);
                    } else if (pval && typeof pval === "object" && !Array.isArray(pval)) {
                        mergedSettings[pid] = Object.assign({}, mergedSettings[pid] || {}, pval);
                    } else {
                        mergedSettings[pid] = pval;
                    }
                }
            }
            const nextCfg = Object.assign({}, localCfg, {
                enabled: mergedEnabled,
                settings: mergedSettings,
                themes: Array.isArray(syncData.config.themes) ? syncData.config.themes : (localCfg.themes || []),
                favorites: Array.isArray(syncData.config.favorites) ? syncData.config.favorites : (localCfg.favorites || []),
                flags: Object.assign({}, localCfg.flags || {}, syncData.config.flags || {}, { onboarded: true })
            });
            const nextStr = JSON.stringify(nextCfg);
            window.__skycordDiskConfig = nextCfg;
            safeSet(CFG_KEY, nextStr);
            safeSet("skycord_config_v1", nextStr);
            configChanged = true;
            if (remoteConfigAt > 0) mobSyncMeta.configAt = Math.max(mobSyncMeta.configAt || 0, remoteConfigAt);
        } else if (remoteConfigAt > (mobSyncMeta.configAt || 0)) {
            mobSyncMeta.configAt = remoteConfigAt;
        }

        // 2. Sync Per-Account DM Folders (supports adding, editing, AND removing people or folders!)
        if (syncData.folders && typeof syncData.folders === "object" &&
            (force || (remoteFoldersAt > (mobSyncMeta.foldersAt || 0) && syncData.foldersBy !== mobSyncMeta.deviceId))) {
            const localFld = window.__skycordDiskFolders || safeJson(safeGet(FLD_KEY), null) || { version: 2, byAccount: {} };
            const byAcc = Object.assign({}, (localFld && localFld.byAccount) || {});
            const remAcc = syncData.folders.byAccount && typeof syncData.folders.byAccount === "object"
                ? syncData.folders.byAccount : null;
            if (remAcc) {
                for (const [uid, list] of Object.entries(remAcc)) {
                    if (/^\d{15,22}$/.test(uid) && Array.isArray(list)) {
                        byAcc[uid] = list;
                    }
                }
            } else if (Array.isArray(syncData.folders) && activeUserId) {
                byAcc[activeUserId] = syncData.folders;
            }
            const nextMeta = Object.assign(
                {},
                (localFld && localFld.meta && typeof localFld.meta === "object") ? localFld.meta : {},
                (syncData.folders.meta && typeof syncData.folders.meta === "object") ? syncData.folders.meta : {}
            );
            const nextFld = { version: 2, byAccount: byAcc, meta: nextMeta };
            const nextStr = JSON.stringify(nextFld);
            window.__skycordDiskFolders = nextFld;
            safeSet(FLD_KEY, nextStr);
            safeSet("skycord_dm_folders_v2", nextStr);
            foldersChanged = true;
            if (remoteFoldersAt > 0) mobSyncMeta.foldersAt = Math.max(mobSyncMeta.foldersAt || 0, remoteFoldersAt);
        } else if (remoteFoldersAt > (mobSyncMeta.foldersAt || 0)) {
            mobSyncMeta.foldersAt = remoteFoldersAt;
        }

        // 3. Sync Deleted Message Logs & Friend Activity Logs (additions + removals + clears!)
        if ((syncData.logs && typeof syncData.logs === "object") &&
            (force || (remoteLogsAt > (mobSyncMeta.logsAt || 0) && syncData.logsBy !== mobSyncMeta.deviceId))) {
            const delSet = new Set(deletedLogIds);
            const cur = window.__skycordDiskLogs || { servers: [], dms: [], friends: [] };
            const nextLogs = {
                servers: mergeLogsById(cur.servers, syncData.logs.servers, 300, delSet, Number(clearedLogAt.servers || 0)),
                dms: mergeLogsById(cur.dms, syncData.logs.dms, 300, delSet, Number(clearedLogAt.dms || 0)),
                friends: mergeLogsById(cur.friends, syncData.logs.friends, 300, delSet, Number(clearedLogAt.friends || 0))
            };
            const nextStr = JSON.stringify(nextLogs);
            window.__skycordDiskLogs = nextLogs;
            safeSet(LOG_KEY, nextStr);
            try {
                const existingMsg = safeJson(safeGet("skycord_msglog_v1"), []);
                const filteredLocal = Array.isArray(existingMsg) ? existingMsg.filter(x => {
                    if (!x || !x.id) return false;
                    if (delSet.has(String(x.id))) return false;
                    const minTs = x.guild ? Number(clearedLogAt.servers || 0) : Number(clearedLogAt.dms || 0);
                    const ts = Number(x.deleted || x.ts || 0);
                    return !(minTs > 0 && ts > 0 && ts < minTs);
                }) : [];
                const combinedMsg = mergeLogsById(filteredLocal, [...nextLogs.servers, ...nextLogs.dms], 600, delSet, 0);
                safeSet("skycord_msglog_v1", JSON.stringify(combinedMsg));
            } catch { }
            logsChanged = true;
            if (remoteLogsAt > 0) mobSyncMeta.logsAt = Math.max(mobSyncMeta.logsAt || 0, remoteLogsAt);
        } else if (remoteLogsAt > (mobSyncMeta.logsAt || 0)) {
            mobSyncMeta.logsAt = remoteLogsAt;
        }

        if (Array.isArray(syncData.devices)) lastLinkedDevices = syncData.devices;
        saveMobSyncMeta();
        lastCloudSyncAt = Date.now();

        if (foldersChanged || configChanged || logsChanged) {
            emitEvent("skycord-cloud-sync", {
                folders: window.__skycordDiskFolders,
                logs: window.__skycordDiskLogs,
                config: configChanged ? window.__skycordDiskConfig : null,
                deletedLogIds,
                clearedLogAt,
                foldersChanged,
                configChanged,
                logsChanged
            });
        }

        if (opts.reload) {
            setTimeout(() => location.reload(), 650);
        }
        return foldersChanged || configChanged || logsChanged;
    }

    async function pullCloudSync(uid, opts = {}) {
        const targetUid = String(uid || activeUserId || "");
        if (!/^\d{15,22}$/.test(targetUid)) return { ok: false, error: "Not logged in" };
        if (cloudPullBusy && !opts.force) return { ok: false, error: "Busy" };
        const tok = ensureAuthToken(targetUid);
        cloudPullBusy = true;
        try {
            const res = await nativeHttp(RANKS_API + "/sync/pull", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ userId: targetUid, authToken: tok }),
                timeoutMs: 8000
            });
            if (res.status === 403) {
                needsPair = true;
                updateToolsBadge();
                return { ok: false, status: 403, needsPair: true, error: "Link with PC to sync this account" };
            }
            const d = safeJson(res.text, {});
            if (res.ok && d && d.ok) {
                needsPair = false;
                updateToolsBadge();
                applyCloudSync(d, opts);
                return { ok: true, updatedAt: d.updatedAt || 0 };
            }
            return { ok: false, status: res.status, error: (d && d.error) || ("HTTP " + res.status) };
        } finally {
            cloudPullBusy = false;
        }
    }

    async function pushCloudSyncNow(sections = {}) {
        const uid = String(activeUserId || "");
        if (!/^\d{15,22}$/.test(uid) || needsPair) return false;
        const tok = ensureAuthToken(uid);
        const payload = {
            userId: uid,
            authToken: tok,
            deviceId: mobSyncMeta.deviceId,
            deviceName: getMobileDeviceName(),
            platform: PLATFORM,
            isMobile: true
        };
        if (sections.config) {
            const cfg = window.__skycordDiskConfig || safeJson(safeGet(CFG_KEY), null);
            if (cfg) payload.config = cfg;
        }
        if (sections.folders) {
            const folders = window.__skycordDiskFolders || safeJson(safeGet(FLD_KEY), null);
            if (folders) payload.folders = folders;
        }
        if (sections.logs) {
            const logs = window.__skycordDiskLogs || { servers: [], dms: [], friends: [] };
            payload.logs = {
                servers: Array.isArray(logs.servers) ? logs.servers.slice(-250) : [],
                dms: Array.isArray(logs.dms) ? logs.dms.slice(-250) : [],
                friends: Array.isArray(logs.friends) ? logs.friends.slice(-250) : []
            };
        }
        if (Array.isArray(sections.removeLogIds) && sections.removeLogIds.length) payload.removeLogIds = sections.removeLogIds.slice(0, 100);
        if (sections.removeLogId) payload.removeLogId = String(sections.removeLogId);
        if (sections.clearLogCat) payload.clearLogCat = String(sections.clearLogCat);

        if (payload.config === undefined && payload.folders === undefined && payload.logs === undefined && !payload.removeLogId && !payload.removeLogIds && !payload.clearLogCat) {
            return false;
        }

        const res = await nativeHttp(RANKS_API + "/sync/push", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
            timeoutMs: 9000
        });
        if (res.status === 403) {
            needsPair = true;
            updateToolsBadge();
            return false;
        }
        const d = safeJson(res.text, {});
        if (res.ok && d && d.ok) {
            if (d.configAt && payload.config !== undefined) mobSyncMeta.configAt = Math.max(mobSyncMeta.configAt || 0, Number(d.configAt));
            if (d.foldersAt && payload.folders !== undefined) mobSyncMeta.foldersAt = Math.max(mobSyncMeta.foldersAt || 0, Number(d.foldersAt));
            if (d.logsAt && (payload.logs !== undefined || payload.removeLogId || payload.removeLogIds || payload.clearLogCat)) {
                mobSyncMeta.logsAt = Math.max(mobSyncMeta.logsAt || 0, Number(d.logsAt));
            }
            if (Array.isArray(d.devices)) lastLinkedDevices = d.devices;
            saveMobSyncMeta();
            lastCloudSyncAt = Date.now();
            return true;
        }
        return false;
    }

    function scheduleMobilePush(dirty = {}) {
        if (!activeUserId || needsPair) return;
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
        if (cloudPushTimer) clearTimeout(cloudPushTimer);
        cloudPushTimer = setTimeout(() => {
            cloudPushTimer = 0;
            const batch = {
                config: cloudDirty.config,
                folders: cloudDirty.folders,
                logs: cloudDirty.logs,
                removeLogIds: cloudDirty.removeLogIds.slice(),
                clearLogCat: cloudDirty.clearLogCat
            };
            cloudDirty = { config: false, folders: false, logs: false, removeLogIds: [], clearLogCat: "" };
            if (batch.config || batch.folders || batch.logs) {
                pushCloudSyncNow(batch).catch(() => { });
            }
        }, 1200);
    }

    function ensureCloudSyncLoop(uid) {
        if (!uid || !/^\d{15,22}$/.test(String(uid))) return;
        const firstTime = activeUserId !== String(uid);
        activeUserId = String(uid);
        if (firstTime) {
            pullCloudSync(activeUserId).catch(() => { });
        }
        if (!cloudPullIv) {
            cloudPullIv = setInterval(() => {
                if (!document.hidden && activeUserId && !needsPair) {
                    pullCloudSync(activeUserId).catch(() => { });
                }
            }, 20000);
            document.addEventListener("visibilitychange", () => {
                if (!document.hidden && activeUserId && !needsPair) {
                    pullCloudSync(activeUserId).catch(() => { });
                }
            });
        }
    }

    // ---------- Cloud Bridge Handlers (replaces Electron loader.js) ----------
    async function handleTranslate(payload) {
        const reqId = payload && payload.reqId ? String(payload.reqId) : "";
        if (payload && payload.ping) { emitEvent("skycord-translate-res", { reqId, ok: true, pong: true }); return; }
        const q = String((payload && payload.q) || "");
        const sl = String((payload && payload.sl) || "auto").toLowerCase().replace(/[^a-z-]/g, "") || "auto";
        const tl = String((payload && payload.tl) || "en").toLowerCase().replace(/[^a-z-]/g, "") || "en";
        const detectOnly = !!(payload && payload.detectOnly);
        if (!q) { emitEvent("skycord-translate-res", { reqId, ok: false, error: "Empty" }); return; }

        const trySingle = async client => {
            const url = `https://translate.googleapis.com/translate_a/single?client=${encodeURIComponent(client)}&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(tl)}&dt=t&q=${encodeURIComponent(q)}`;
            const res = await nativeHttp(url, {
                timeoutMs: 3500,
                headers: { "User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/126.0.0.0 Mobile Safari/537.36" }
            });
            if (!res.ok || !res.text) return null;
            const data = safeJson(res.text, null);
            if (Array.isArray(data) && Array.isArray(data[0])) {
                const text = data[0].map(s => (s && s[0]) || "").join("");
                const detectedSrc = (data[2] && String(data[2])) || sl;
                if (text || detectOnly) return { reqId, ok: true, text: text || q, detectedSrc, engine: "google-" + client };
            }
            return null;
        };

        let out = await trySingle("dict-chrome-ex");
        if (!out) out = await trySingle("gtx");
        if (!out) {
            const c5 = await nativeHttp(`https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(tl)}&q=${encodeURIComponent(q)}`, { timeoutMs: 3000 });
            if (c5.ok && c5.text) {
                const d = safeJson(c5.text, null);
                if (Array.isArray(d) && d.length) {
                    const text = typeof d[0] === "string" ? d.join("") : String((d[0] && d[0][0]) || "");
                    const detectedSrc = Array.isArray(d[0]) && d[0][1] ? String(d[0][1]) : sl;
                    if (text) out = { reqId, ok: true, text, detectedSrc, engine: "google-c5" };
                }
            }
        }
        emitEvent("skycord-translate-res", out || { reqId, ok: false, error: "Translation unavailable" });
    }

    async function handleProfileSave(payload) {
        const reqId = payload && payload.reqId ? String(payload.reqId) : "";
        const body = Object.assign({}, payload);
        const tok = ensureAuthToken(body.userId);
        if (tok) body.authToken = tok;
        const res = await nativeHttp(RANKS_API + "/profile/save", {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
        });
        if (res.status === 403) { needsPair = true; updateToolsBadge(); }
        const d = safeJson(res.text, {});
        if (res.ok && d && d.ok) {
            if (d.customProfiles) {
                window.__skycordRanks = Object.assign({}, window.__skycordRanks, { customProfiles: d.customProfiles });
                emitEvent("skycord-ranks");
            }
            emitEvent("skycord-profile-save-res", { reqId, ok: true, profile: d.profile || null });
        } else {
            const errMsg = res.status === 403
                ? "Link your phone with PC in Tools -> Link PC first to edit your profile from mobile"
                : ((d && d.error) || ("HTTP " + res.status));
            emitEvent("skycord-profile-save-res", { reqId, ok: false, status: res.status, error: errMsg });
        }
    }

    async function handleHandleCheck(payload) {
        const reqId = payload && payload.reqId ? String(payload.reqId) : "";
        const qs = "handle=" + encodeURIComponent(String(payload.handle || "")) + "&userId=" + encodeURIComponent(String(payload.userId || ""));
        const res = await nativeHttp(RANKS_API + "/handle/check?" + qs, { timeoutMs: 5000 });
        emitEvent("skycord-handle-check-res", Object.assign({ reqId, ok: res.ok, status: res.status }, safeJson(res.text, {})));
    }

    async function handleWorkerProxy(eventName, prefix, payload) {
        const reqId = payload && payload.reqId ? String(payload.reqId) : "";
        const p = String((payload && payload.path) || "");
        const method = String((payload && payload.method) || "GET").toUpperCase() === "POST" ? "POST" : "GET";
        if (!p.startsWith(prefix)) { emitEvent(eventName, { reqId, ok: false, error: "Invalid path" }); return; }
        const opts = { method, timeoutMs: 7000 };
        if (method === "POST") {
            const bodyObj = Object.assign({}, (payload && payload.body && typeof payload.body === "object") ? payload.body : {});
            if (bodyObj.userId) { const tok = ensureAuthToken(bodyObj.userId); if (tok) bodyObj.authToken = tok; }
            opts.headers = { "Content-Type": "application/json" };
            opts.body = JSON.stringify(bodyObj);
        }
        const res = await nativeHttp(RANKS_API + p, opts);
        if (res.status === 403) { needsPair = true; updateToolsBadge(); }
        const data = safeJson(res.text, {});
        emitEvent(eventName, {
            reqId, ok: res.ok && !!(data && data.ok !== false), status: res.status,
            data: data || {}, error: (data && data.error) || (res.ok ? "" : ("HTTP " + res.status))
        });
    }

    async function handleRanksSeen(rawPayload) {
        const info = safeJson(rawPayload, null);
        if (!info || !info.userId) return;
        const uid = String(info.userId);
        const tok = ensureAuthToken(uid);
        ensureCloudSyncLoop(uid);
        const body = Object.assign({}, info, {
            hwid: getMobileHwid(),
            version: "Mobile " + MOBILE_VERSION + " (" + PLATFORM + ")",
            authToken: tok
        });
        const res = await nativeHttp(RANKS_API + "/seen", {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), timeoutMs: 6000
        });
        if (res.status === 403) {
            needsPair = true;
            updateToolsBadge();
            return;
        }
        const d = safeJson(res.text, {});
        if (d && d.authToken) saveAuthToken(uid, d.authToken);
        if (d && (d.ranks || d.users || d.customProfiles)) {
            window.__skycordRanks = Object.assign({}, window.__skycordRanks, d);
            emitEvent("skycord-ranks");
        }
    }

    function handleRpcUpload(payload) {
        const reqId = payload && payload.reqId ? String(payload.reqId) : "";
        if (!reqId) return;
        // Ack immediately so rich-presence.js doesn't show the desktop restart message
        emitEvent("skycord-rpc-upload-res", { reqId, ack: true });
        const inp = document.createElement("input");
        inp.type = "file";
        inp.accept = "image/png,image/jpeg,image/gif,image/webp,.gif,.png,.jpg,.jpeg,.webp";
        inp.style.display = "none";
        document.body.appendChild(inp);
        let done = false;
        const finish = res => {
            if (done) return;
            done = true;
            try { inp.remove(); } catch { }
            emitEvent("skycord-rpc-upload-res", Object.assign({ reqId }, res));
        };
        inp.addEventListener("change", async () => {
            const file = inp.files && inp.files[0];
            if (!file) { finish({ ok: false, canceled: true }); return; }
            if (file.size > 20 * 1024 * 1024) { finish({ ok: false, error: "File too large (max 20 MB)" }); return; }
            try {
                const fd = new FormData();
                fd.append("file", file, file.name);
                const r = await fetch("https://tmpfiles.org/api/v1/upload", { method: "POST", body: fd });
                const j = await r.json().catch(() => null);
                const rawUrl = j && j.data && j.data.url ? String(j.data.url) : "";
                if (rawUrl) {
                    const url = rawUrl.replace(/^http:\/\//i, "https://").replace("tmpfiles.org/", "tmpfiles.org/dl/");
                    finish({ ok: true, url, fileName: file.name });
                    return;
                }
                finish({ ok: false, error: "Upload server returned no URL" });
            } catch (err) {
                finish({ ok: false, error: (err && err.message) || "Upload failed" });
            }
        });
        inp.addEventListener("cancel", () => finish({ ok: false, canceled: true }));
        inp.click();
    }

    // ---------- Mobile Theme Engine (Bundled APK/IPA Themes + Custom URL / File Import in IndexedDB) ----------
    function parseThemeMeta(css, fallback) {
        const meta = { name: fallback, author: "", version: "", description: "" };
        const head = String(css || "").slice(0, 2000);
        const m = /\/\*\*[\s\S]*?\*\//.exec(head);
        if (m) {
            for (const line of m[0].split(/\r?\n/)) {
                const kv = /@(name|author|version|description)\s+(.+)/i.exec(line);
                if (kv) meta[kv[1].toLowerCase()] = kv[2].replace(/\*\/\s*$/, "").trim();
            }
        }
        return meta;
    }
    const readCustomThemes = () => {
        const list = safeJson(safeGet(CUSTOM_THEMES_KEY), []);
        return Array.isArray(list) ? list : [];
    };
    const writeCustomThemes = list => safeSet(CUSTOM_THEMES_KEY, JSON.stringify(list || []));
    const sendThemesEvent = detail => emitEvent("skycord-themes", detail);

    async function buildMobileThemeList() {
        const out = [];
        for (const f of BUNDLED_THEMES) {
            const css = await loadAssetCached("themes/" + f, false);
            const fallback = f.replace(/(\.theme)?\.css$/i, "");
            const meta = parseThemeMeta(css, fallback);
            out.push(Object.assign({
                id: "file:" + f,
                file: f,
                source: "file",
                mtime: 300,
                missing: !css
            }, meta));
        }
        for (const t of readCustomThemes()) {
            if (!t || !t.id) continue;
            out.push(t);
        }
        return out;
    }

    async function handleThemesCommand(cmd) {
        const rest = cmd.slice(11);
        const sep = rest.indexOf(":");
        const op = sep < 0 ? rest.trim() : rest.slice(0, sep);
        const arg = sep >= 0 ? safeJson(rest.slice(sep + 1), {}) : {};

        if (op === "list") {
            const list = await buildMobileThemeList();
            sendThemesEvent({ type: "list", themes: list, dir: "Bundled + Mobile Themes" });
            return;
        }
        if (op === "get") {
            const id = String(arg.id || "");
            if (id.startsWith("file:")) {
                const fname = id.slice(5);
                if (BUNDLED_THEMES.includes(fname)) {
                    const css = await loadAssetCached("themes/" + fname, false);
                    sendThemesEvent(css ? { type: "css", id, css } : { type: "css", id, error: "Theme asset unavailable" });
                    return;
                }
                const rec = await idbGet("theme:" + id);
                sendThemesEvent(rec && rec.text ? { type: "css", id, css: rec.text } : { type: "css", id, error: "Theme not found" });
                return;
            }
            if (id.startsWith("url:")) {
                const rec = await idbGet("theme:" + id);
                sendThemesEvent(rec && rec.text ? { type: "css", id, css: rec.text } : { type: "css", id, error: "Theme not downloaded" });
                return;
            }
            sendThemesEvent({ type: "css", id, error: "Unknown theme" });
            return;
        }
        if (op === "add-url" || op === "update") {
            let url = String(arg.url || "").trim();
            const custom = readCustomThemes();
            if (op === "update") {
                const found = custom.find(x => x && x.id === arg.id);
                if (!found || !found.url) {
                    sendThemesEvent({ type: "status", error: true, msg: "Theme URL not found." });
                    return;
                }
                url = found.url;
            }
            const gh = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/(.+)$/i.exec(url);
            if (gh) url = "https://raw.githubusercontent.com/" + gh[1] + "/" + gh[2] + "/" + gh[3];
            sendThemesEvent({ type: "status", busy: true, msg: "Downloading theme…" });
            const res = await nativeHttp(url, { timeoutMs: 12000 });
            if (!res.ok || !res.text || res.text.length < 16) {
                sendThemesEvent({ type: "status", error: true, msg: "Download failed (" + (res.error || ("HTTP " + res.status)) + ")" });
                return;
            }
            let h = 2166136261;
            for (let i = 0; i < url.length; i++) { h ^= url.charCodeAt(i); h = Math.imul(h, 16777619); }
            const key = (h >>> 0).toString(16).padStart(8, "0") + String(url.length).padStart(4, "0");
            const id = "url:" + key;
            const rawName = decodeURIComponent((url.split("/").pop() || "Theme").split("?")[0]).replace(/(\.theme)?\.css$/i, "") || "Custom Theme";
            const meta = parseThemeMeta(res.text, rawName);
            await idbSet("theme:" + id, { text: res.text, at: Date.now() });
            const entry = Object.assign({ id, url, file: rawName + ".css", source: "url", mtime: Date.now() }, meta);
            const next = custom.filter(x => x && x.id !== id && x.url !== url);
            next.push(entry);
            writeCustomThemes(next);
            const list = await buildMobileThemeList();
            sendThemesEvent({ type: "list", themes: list, dir: "Bundled + Mobile Themes" });
            sendThemesEvent({ type: "css-changed", id });
            sendThemesEvent({ type: "status", ok: true, added: op === "add-url" ? id : null, msg: (op === "add-url" ? "Added: " : "Updated: ") + entry.name });
            return;
        }
        if (op === "import-file") {
            const inp = document.createElement("input");
            inp.type = "file";
            inp.accept = ".css,text/css";
            inp.style.display = "none";
            document.body.appendChild(inp);
            inp.addEventListener("change", async () => {
                try {
                    const file = inp.files && inp.files[0];
                    if (!file) return;
                    const text = await file.text();
                    if (!text || text.length < 10) return;
                    const safeName = String(file.name || "imported.theme.css").replace(/[^\w.\- ]+/g, "_");
                    const id = "file:" + safeName;
                    const meta = parseThemeMeta(text, safeName.replace(/(\.theme)?\.css$/i, ""));
                    await idbSet("theme:" + id, { text, at: Date.now() });
                    const custom = readCustomThemes().filter(x => x && x.id !== id);
                    custom.push(Object.assign({ id, file: safeName, source: "file", mtime: Date.now() }, meta));
                    writeCustomThemes(custom);
                    const list = await buildMobileThemeList();
                    sendThemesEvent({ type: "list", themes: list, dir: "Bundled + Mobile Themes" });
                    sendThemesEvent({ type: "css-changed", id });
                    sendThemesEvent({ type: "status", ok: true, added: id, msg: "Imported: " + meta.name });
                } catch (e) {
                    sendThemesEvent({ type: "status", error: true, msg: "Import failed: " + ((e && e.message) || "error") });
                } finally {
                    try { inp.remove(); } catch { }
                }
            });
            inp.click();
            return;
        }
        if (op === "remove") {
            const id = String(arg.id || "");
            if (BUNDLED_THEMES.includes(id.replace(/^file:/, ""))) {
                sendThemesEvent({ type: "status", error: true, msg: "Built-in themes can be toggled off, not deleted." });
                return;
            }
            const next = readCustomThemes().filter(x => x && x.id !== id);
            writeCustomThemes(next);
            const list = await buildMobileThemeList();
            sendThemesEvent({ type: "list", themes: list, dir: "Bundled + Mobile Themes" });
            sendThemesEvent({ type: "status", ok: true, msg: "Theme removed." });
            return;
        }
        if (op === "open-folder") {
            sendThemesEvent({ type: "status", msg: "On mobile, use Add from link or Import .css file above." });
        }
    }

    async function handleSyncCommand(cmd) {
        if (cmd.startsWith("cmd:sync:devices:")) {
            const p = safeJson(cmd.slice(17).trim(), {}) || {};
            const uid = String(p.userId || activeUserId || "");
            if (uid && !needsPair) { await pullCloudSync(uid, { force: true }).catch(() => { }); }
            emitEvent("skycord-sync-devices-res", {
                ok: true,
                devices: Array.isArray(lastLinkedDevices) ? lastLinkedDevices : [],
                currentDeviceId: mobSyncMeta.deviceId
            });
            return;
        }
        if (cmd.startsWith("cmd:sync:pair-create:")) {
            const p = safeJson(cmd.slice(21).trim(), {}) || {};
            const reqId = String(p.reqId || "");
            const uid = String(p.userId || activeUserId || "");
            const tok = ensureAuthToken(uid);
            const res = await nativeHttp(RANKS_API + "/sync/pair-create", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    userId: uid,
                    authToken: tok,
                    deviceId: mobSyncMeta.deviceId,
                    deviceName: getMobileDeviceName(),
                    platform: PLATFORM
                }),
                timeoutMs: 9000
            });
            const d = safeJson(res.text, {});
            if (res.ok && d && d.ok && d.code) {
                if (Array.isArray(d.devices)) lastLinkedDevices = d.devices;
                emitEvent("skycord-pair-res", {
                    reqId, ok: true, code: String(d.code),
                    devices: lastLinkedDevices, currentDeviceId: mobSyncMeta.deviceId
                });
            } else {
                emitEvent("skycord-pair-res", {
                    reqId, ok: false, error: (d && d.error) || ("HTTP " + res.status),
                    devices: lastLinkedDevices, currentDeviceId: mobSyncMeta.deviceId
                });
            }
            return;
        }
        if (cmd.startsWith("cmd:sync:pair-claim:")) {
            const p = safeJson(cmd.slice(20).trim(), {}) || {};
            const reqId = String(p.reqId || "");
            const res = await nativeHttp(RANKS_API + "/sync/pair-claim", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    code: String(p.code || "").replace(/\D/g, "").slice(0, 6),
                    userId: String(p.userId || activeUserId || ""),
                    deviceId: mobSyncMeta.deviceId,
                    deviceName: getMobileDeviceName(),
                    platform: PLATFORM
                }),
                timeoutMs: 9000
            });
            const d = safeJson(res.text, {});
            if (res.ok && d && d.ok && d.userId && d.authToken) {
                saveAuthToken(d.userId, d.authToken, true);
                activeUserId = String(d.userId);
                if (d.sync) applyCloudSync(d.sync, { force: true });
                else await pullCloudSync(activeUserId, { force: true });
                emitEvent("skycord-pair-claim-res", { reqId, ok: true });
            } else {
                emitEvent("skycord-pair-claim-res", { reqId, ok: false, error: (d && d.error) || ("HTTP " + res.status) });
            }
        }
    }

    async function handleMobileOtaCheck() {
        let okCount = 0;
        const targets = ["data/renderer.js", ...BUNDLED_THEMES.map(f => "themes/" + f), ...MOBILE_PLUGINS.map(f => "plugins/" + f)];
        for (let i = 0; i < targets.length; i += 6) {
            const resList = await Promise.all(targets.slice(i, i + 6).map(rel => loadAssetCached(rel, true)));
            for (const t of resList) if (t) okCount++;
        }
        safeSet(META_KEY, String(Date.now()));
        emitEvent("skycord-core", {
            type: "updater-check",
            ok: okCount > 0,
            msg: okCount > 0
                ? `Synced ${okCount}/${targets.length} latest Skycord files! Reloading…`
                : "Could not reach GitHub — using offline bundled Mobile v" + MOBILE_VERSION
        });
        if (okCount > 0) setTimeout(() => location.reload(), 950);
    }

    function dispatchMobileCommand(cmd) {
        try {
            if (cmd.startsWith("cmd:themes:")) { handleThemesCommand(cmd).catch(() => { }); return true; }
            if (cmd.startsWith("cmd:sync:")) { handleSyncCommand(cmd).catch(() => { }); return true; }
            if (cmd === "cmd:ranks:refresh") { syncRanks(true).catch(() => { }); return true; }
            if (cmd === "cmd:boot-ok") { return true; }
            if (cmd === "cmd:updater:check") { handleMobileOtaCheck().catch(() => { }); return true; }
            if (cmd.startsWith("cmd:updater:set:")) {
                const p = safeJson(cmd.slice(16).trim(), null);
                if (p && typeof p === "object") {
                    const nextAu = {
                        enabled: p.enabled !== false,
                        restartOnCodeChange: !!p.restartOnCodeChange,
                        intervalMinutes: Math.max(5, Number(p.intervalMinutes) || 30)
                    };
                    safeSet(AUTO_UPDATE_KEY, JSON.stringify(nextAu));
                    window.__skycordInfo.autoUpdate = nextAu;
                    emitEvent("skycord-core", { type: "updater", ok: true, autoUpdate: nextAu });
                }
                return true;
            }
            if (cmd === "cmd:settings:export") {
                const cfg = window.__skycordDiskConfig || safeJson(safeGet(CFG_KEY), {}) || {};
                const txt = JSON.stringify(cfg, null, 2);
                if (navigator.clipboard && navigator.clipboard.writeText) {
                    navigator.clipboard.writeText(txt).catch(() => { });
                }
                emitEvent("skycord-core", { type: "settings", ok: true, msg: "Settings JSON copied to clipboard!" });
                return true;
            }
            if (cmd.startsWith("cmd:bc:translate:")) { const p = safeJson(cmd.slice(17).trim(), null); if (p) handleTranslate(p); return true; }
            if (cmd.startsWith("cmd:bc:profile-save:")) { const p = safeJson(cmd.slice(20).trim(), null); if (p) handleProfileSave(p); return true; }
            if (cmd.startsWith("cmd:bc:handle-check:")) { const p = safeJson(cmd.slice(20).trim(), null); if (p) handleHandleCheck(p); return true; }
            if (cmd.startsWith("cmd:bc:chess:")) { const p = safeJson(cmd.slice(13).trim(), null); if (p) handleWorkerProxy("skycord-chess-res", "/chess/", p); return true; }
            if (cmd.startsWith("cmd:bc:social:")) { const p = safeJson(cmd.slice(14).trim(), null); if (p) handleWorkerProxy("skycord-social-res", "/social/", p); return true; }
            if (cmd.startsWith("cmd:bc:rpc-upload:")) { const p = safeJson(cmd.slice(18).trim(), null); if (p) handleRpcUpload(p); return true; }
            if (cmd.startsWith("cmd:ranks:seen:")) { handleRanksSeen(cmd.slice(15).trim()); return true; }
            if (cmd.startsWith("cmd:bc:vote:")) { const p = safeJson(cmd.slice(12).trim(), null); if (p) nativeHttp(RANKS_API + "/poll/vote", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(p) }); return true; }
            if (cmd.startsWith("cmd:bc:join:")) { const p = safeJson(cmd.slice(12).trim(), null); if (p) nativeHttp(RANKS_API + "/giveaway/join", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(p) }); return true; }
            if (cmd.startsWith("cmd:save-config:")) {
                const raw = cmd.slice(16).trim();
                const parsed = safeJson(raw, null);
                if (parsed) {
                    window.__skycordDiskConfig = parsed;
                    safeSet(CFG_KEY, raw);
                    scheduleMobilePush({ config: true });
                }
                return true;
            }
            if (cmd.startsWith("cmd:save-folders:")) {
                const raw = cmd.slice(17).trim();
                const parsed = safeJson(raw, null);
                if (parsed) {
                    window.__skycordDiskFolders = parsed;
                    safeSet(FLD_KEY, raw);
                    scheduleMobilePush({ folders: true });
                }
                return true;
            }
            if (cmd.startsWith("cmd:log-entry:")) {
                const entry = safeJson(cmd.slice(14).trim(), null);
                if (entry && entry.id) {
                    const cat = entry.category === "servers" ? "servers" : (entry.category === "friends" ? "friends" : "dms");
                    const logs = window.__skycordDiskLogs || { servers: [], dms: [], friends: [] };
                    logs[cat] = Array.isArray(logs[cat]) ? logs[cat] : [];
                    if (!logs[cat].some(x => String(x && x.id) === String(entry.id))) {
                        logs[cat].push(entry);
                        if (logs[cat].length > 300) logs[cat] = logs[cat].slice(-300);
                        window.__skycordDiskLogs = logs;
                        safeSet(LOG_KEY, JSON.stringify(logs));
                        scheduleMobilePush({ logs: true });
                    }
                }
                return true;
            }
            if (cmd.startsWith("cmd:log-remove:")) {
                const p = safeJson(cmd.slice(15).trim(), null);
                if (p && p.id && window.__skycordDiskLogs) {
                    for (const k of ["servers", "dms", "friends"]) {
                        if (Array.isArray(window.__skycordDiskLogs[k])) window.__skycordDiskLogs[k] = window.__skycordDiskLogs[k].filter(x => String(x && x.id) !== String(p.id));
                    }
                    safeSet(LOG_KEY, JSON.stringify(window.__skycordDiskLogs));
                    scheduleMobilePush({ logs: true, removeLogId: String(p.id) });
                }
                return true;
            }
            if (cmd.startsWith("cmd:log-clear:")) {
                const cat = cmd.slice(14).trim();
                const logs = window.__skycordDiskLogs || { servers: [], dms: [], friends: [] };
                if (!cat || cat === "all") { logs.servers = []; logs.dms = []; logs.friends = []; }
                else if (logs[cat]) logs[cat] = [];
                window.__skycordDiskLogs = logs;
                safeSet(LOG_KEY, JSON.stringify(logs));
                scheduleMobilePush({ logs: true, clearLogCat: cat || "all" });
                return true;
            }
        } catch { }
        return false;
    }

    const origConsoleLog = console.log;
    console.log = function (...args) {
        if (args.length && typeof args[0] === "string") {
            const m = /^\[skycord(?::[a-zA-Z0-9_-]+)?\]\s*(cmd:[\s\S]+)$/.exec(args[0]);
            if (m && dispatchMobileCommand(m[1])) return;
        }
        return origConsoleLog.apply(this, args);
    };

    // ---------- Sync Ranks ----------
    let lastRanksStr = "";
    async function syncRanks(force = false) {
        const res = await nativeHttp(RANKS_API + "/ranks", { timeoutMs: 6000 });
        if (!res.ok || !res.text || (!force && res.text === lastRanksStr)) return;
        const data = safeJson(res.text, null);
        if (data && typeof data === "object") {
            lastRanksStr = res.text;
            window.__skycordRanks = Object.assign({}, window.__skycordRanks, data, { server: RANKS_API, __synced: true });
            emitEvent("skycord-ranks");
        }
    }

    // Keep #skycord-mobile-css ALWAYS after any injected desktop .theme.css so mobile layout rules never get clobbered
    function keepMobileStylesOnTop() {
        try {
            const st = document.getElementById("skycord-mobile-css");
            const head = document.head || document.documentElement;
            if (st && head && head.lastElementChild !== st) {
                head.appendChild(st);
            }
        } catch { }
    }

    // ---------- Native-Style Mobile Shell CSS ----------
    function injectMobileStyles() {
        if (document.getElementById("skycord-mobile-css")) { keepMobileStylesOnTop(); return; }
        const st = document.createElement("style");
        st.id = "skycord-mobile-css";
        st.textContent = `
:root {
    --sc-safe-top: env(safe-area-inset-top, 0px);
    --sc-safe-bot: env(safe-area-inset-bottom, 0px);
    --sc-tabbar-h: 56px;
    --sc-panels-h: 58px;
    --custom-app-top-bar-height: 0px !important;
    --custom-app-panels-height: 0px !important;
}
html, body {
    overscroll-behavior: none !important;
    -webkit-tap-highlight-color: transparent !important;
    background: #080a0f !important;
    overflow: hidden !important;
}

/* Reserve exact space for top safe-area & bottom native tab bar */
html body #app-mount {
    position: fixed !important;
    top: var(--sc-safe-top) !important;
    left: 0 !important;
    right: 0 !important;
    bottom: calc(var(--sc-tabbar-h) + var(--sc-safe-bot)) !important;
    height: auto !important;
    width: 100vw !important;
    overflow: hidden !important;
}
html body.sc-mob-kb #app-mount,
html body.sc-mob-auth #app-mount {
    bottom: 0px !important;
}
html body.sc-mob-auth #sc-mob-tabbar,
html body.sc-mob-auth #sc-mob-drawer-close {
    display: none !important;
}
/* Clean centered mobile Login / 2FA / Register screens */
html body.sc-mob-auth [class*="authBox_"],
html body.sc-mob-auth [class*="authBoxExpanded_"] {
    width: calc(100vw - 24px) !important;
    max-width: 440px !important;
    max-height: calc(100dvh - var(--sc-safe-top) - var(--sc-safe-bot) - 24px) !important;
    overflow-y: auto !important;
    padding: 20px 18px !important;
    box-sizing: border-box !important;
}
html body.sc-mob-auth [class*="centeringWrapper_"],
html body.sc-mob-auth [class*="mainLoginContainer_"] {
    flex-direction: column !important;
    gap: 16px !important;
}

/* Kill Discord's desktop top titlebar completely WITHOUT breaking 3-row CSS Grid (titleBar / notice / page) */
html body div[class*="base_"] > div[class*="bar_"],
html body div[class*="bar_"][class*="systemBar_"],
html body div[class*="titleBar_"],
html body #bc-topbar-plugins-btn,
html body #sc-rpc-topbar-btn {
    display: none !important;
    height: 0 !important;
    min-height: 0 !important;
    overflow: hidden !important;
}
html body div[class*="base_"] {
    grid-template-rows: [top] 0px [titleBarEnd] min-content [noticeEnd] 1fr [end] !important;
    height: 100% !important;
    min-height: 0 !important;
}

/* Mobile WebView 60/120fps GPU Turbo: ZERO universal wildcards, clean mobile sans-serif typography, targeted blur removal */
@media (max-width: 900px) {
    /* Keep dark theme colors & accents from Celestial/Christmas ImGui, but use crisp proportional mobile sans-serif
       instead of wide system monospace so labels, tabs, menus & settings never clip or stretch on 360-430px screens */
    html:not(.platform-overlay),
    html:not(.platform-overlay).theme-dark,
    html:not(.platform-overlay).theme-darker,
    html:not(.platform-overlay).theme-midnight,
    html:not(.platform-overlay).visual-refresh {
        --font-primary: "gg sans", "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important;
        --font-display: "gg sans", "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important;
        --font-headline: "gg sans", "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important;
    }

    html body #skycord-panel,
    html body #skycord-panel .ig-window,
    html body section[class*="panels_"],
    html body [class*="layerContainer_"] [class*="popout_"],
    html body [class*="layerContainer_"] [class*="menu_"],
    html body [class*="layerContainer_"] [class*="modal_"],
    html body .bdf-ctxmenu,
    html body #sc-mob-tools,
    html body #sc-mob-sync-box {
        backdrop-filter: none !important;
        -webkit-backdrop-filter: none !important;
    }
    li[id^="chat-messages-"] {
        contain: layout style;
    }
    .bdf-dm-item {
        contain: layout style;
    }
    /* Decoupled GPU DM Folders scroller tuned cleanly for touch screens */
    .bdf-scroll-host {
        min-height: 0 !important;
    }
    .bdf-frozen-scroller {
        max-height: 185px !important;
    }
    #bdf-folders-container.bdf-folders-own-scroller {
        padding: 2px 0 22px 0 !important;
        -webkit-overflow-scrolling: touch !important;
        overscroll-behavior-y: contain !important;
    }

    /* Hide desktop-only inline header pills (accessible cleanly inside Quick Tools sheet so 380px chat header stays spacious!) */
    html body .sc-ch-hdr-btn,
    html body .sc-fh-pill,
    html body .sc-wr-hdrbtn,
    html body .sc-mc-bar {
        display: none !important;
    }
    /* Keep floating desktop plugin widgets out of the way of chat header, back button & bottom nav */
    html body #sc-tel-hud {
        top: calc(var(--sc-safe-top) + 52px) !important;
        right: 8px !important;
        left: auto !important;
        bottom: auto !important;
        font-size: 10px !important;
        padding: 3px 7px !important;
        gap: 5px !important;
        opacity: .84 !important;
        pointer-events: none !important;
        max-width: calc(100vw - 16px) !important;
    }
    html body .bmr-btn.bmr-float {
        top: calc(var(--sc-safe-top) + 54px) !important;
        left: 8px !important;
        z-index: 60 !important;
    }
    html body #skycord-calltimer.bc-ct-float {
        left: 8px !important;
        bottom: calc(var(--sc-tabbar-h) + var(--sc-safe-bot) + 64px) !important;
        width: auto !important;
        max-width: calc(100vw - 16px) !important;
    }

    /* Hide Member List / User Profile / Active Now by default so chat messages get 100% full width;
       when toggled via Discord's native header button (or Tools -> Members/Profile), open cleanly over chat! */
    html body:not(.sc-mob-drawer-open) div[class*="membersWrap_"],
    html body:not(.sc-mob-drawer-open) div[class*="nowPlayingColumn_"],
    html body:not(.sc-mob-drawer-open) div[class*="profilePanel_"],
    html body:not(.sc-mob-drawer-open) aside[class*="profilePanel_"] {
        display: none !important;
    }
    html body.sc-mob-chat.sc-mob-drawer-open main[class*="chatContent_"],
    html body.sc-mob-chat.sc-mob-drawer-open div[class*="peopleColumn_"] {
        opacity: .42 !important;
        transition: opacity .15s ease !important;
    }
    html body.sc-mob-chat.sc-mob-drawer-open div[class*="membersWrap_"],
    html body.sc-mob-chat.sc-mob-drawer-open div[class*="nowPlayingColumn_"],
    html body.sc-mob-chat.sc-mob-drawer-open div[class*="profilePanel_"],
    html body.sc-mob-chat.sc-mob-drawer-open aside[class*="profilePanel_"] {
        display: flex !important;
        flex-direction: column !important;
        position: fixed !important;
        top: calc(var(--sc-safe-top) + 48px) !important;
        right: 0 !important;
        bottom: calc(var(--sc-tabbar-h) + var(--sc-safe-bot)) !important;
        width: min(312px, 86vw) !important;
        min-width: 0 !important;
        max-width: 86vw !important;
        height: auto !important;
        z-index: 96000 !important;
        background: var(--background-base-lower, #0b0e16) !important;
        border-left: 1px solid rgba(157, 191, 234, .22) !important;
        box-shadow: -14px 0 42px rgba(0, 0, 0, .78) !important;
        overflow-y: auto !important;
        overflow-x: hidden !important;
        -webkit-overflow-scrolling: touch !important;
    }
    html body.sc-mob-chat.sc-mob-drawer-open div[class*="membersWrap_"] [class*="members_"],
    html body.sc-mob-chat.sc-mob-drawer-open div[class*="profilePanel_"] > *,
    html body.sc-mob-chat.sc-mob-drawer-open aside[class*="profilePanel_"] > * {
        width: 100% !important;
        max-width: 100% !important;
        min-width: 0 !important;
    }

    /* Clean layout container */
    html body div[class*="base_"] > div[class*="content_"] {
        display: flex !important;
        width: 100vw !important;
        max-width: 100vw !important;
        height: 100% !important;
        min-height: 0 !important;
        overflow: hidden !important;
    }

    /* ================= MODE 1: MAIN / BROWSE (Full-screen Servers + Channels/DMs) ================= */
    html body.sc-mob-browse div[class*="base_"] > div[class*="content_"] > :not([class*="sidebar_"]):not(nav[class*="guilds_"]),
    html body.sc-mob-browse div[class*="page_"],
    html body.sc-mob-browse div[class*="chat_"],
    html body.sc-mob-browse main[class*="chatContent_"],
    html body.sc-mob-browse main[class*="container_"],
    html body.sc-mob-browse div[class*="sidebarResizeHandle_"] {
        display: none !important;
    }
    html body.sc-mob-browse div[class*="sidebar_"] {
        display: flex !important;
        flex-direction: row !important;
        align-items: stretch !important;
        justify-content: flex-start !important;
        position: relative !important;
        inset: auto !important;
        top: 0 !important;
        margin: 0 !important;
        padding: 0 !important;
        flex: 1 1 0% !important;
        width: auto !important;
        max-width: none !important;
        min-width: 0 !important;
        height: 100% !important;
        border-right: 0 !important;
        background: var(--background-base-lower, #090c12) !important;
        z-index: 2 !important;
        overflow: hidden !important;
    }
    html body.sc-mob-browse nav[class*="guilds_"] {
        display: flex !important;
        position: relative !important;
        inset: auto !important;
        top: 0 !important;
        align-self: flex-start !important;
        width: 66px !important;
        min-width: 66px !important;
        max-width: 66px !important;
        flex: 0 0 66px !important;
        height: calc(100% - var(--sc-panels-h)) !important;
        box-sizing: border-box !important;
        padding-bottom: 0 !important;
        margin-bottom: 0 !important;
        background: var(--background-base-lowest, #06080d) !important;
        border-right: 1px solid rgba(255,255,255,.07) !important;
    }
    html body.sc-mob-browse div[class*="sidebarList_"] {
        display: flex !important;
        flex-direction: column !important;
        justify-content: flex-start !important;
        align-items: stretch !important;
        align-self: flex-start !important;
        position: relative !important;
        inset: auto !important;
        top: 0 !important;
        margin: 0 !important;
        padding: 0 !important;
        flex: 1 1 0% !important;
        width: auto !important;
        min-width: 0 !important;
        min-height: 0 !important;
        max-width: none !important;
        height: calc(100% - var(--sc-panels-h)) !important;
        box-sizing: border-box !important;
        background: var(--background-base-lower, #090c12) !important;
        overflow: hidden !important;
    }
    html body.sc-mob-browse div[class*="sidebar_"] > div[class*="container_"],
    html body.sc-mob-browse nav[class*="privateChannels_"] {
        display: flex !important;
        flex-direction: column !important;
        justify-content: flex-start !important;
        align-items: stretch !important;
        position: relative !important;
        inset: auto !important;
        top: 0 !important;
        margin: 0 !important;
        padding: 0 !important;
        flex: 1 1 0% !important;
        width: 100% !important;
        min-width: 0 !important;
        min-height: 0 !important;
        max-width: none !important;
        height: 100% !important;
        box-sizing: border-box !important;
        border-right: 0 !important;
        background: var(--background-base-lower, #090c12) !important;
    }
    html body.sc-mob-browse div[class*="sidebarList_"]::after,
    html body.sc-mob-browse nav[class*="privateChannels_"]::after {
        display: none !important;
    }
    html body.sc-mob-browse div[class*="sidebarList_"] [class*="scroller_"],
    html body.sc-mob-browse nav[class*="privateChannels_"] [class*="scroller_"] {
        padding-bottom: 16px !important;
        margin-bottom: 0 !important;
    }
    /* Dock Discord's bottom user/voice bar cleanly at the bottom of Main view (above our bottom nav) — never clips Settings gear! */
    html body.sc-mob-browse section[class*="panels_"] {
        position: fixed !important;
        left: 0 !important;
        right: 0 !important;
        bottom: calc(var(--sc-tabbar-h) + var(--sc-safe-bot)) !important;
        width: 100vw !important;
        max-width: 100vw !important;
        min-height: var(--sc-panels-h) !important;
        border-radius: 0 !important;
        margin: 0 !important;
        padding: 4px 10px !important;
        background: var(--background-base-lowest, #0a0d14) !important;
        border-top: 1px solid rgba(255,255,255,.09) !important;
        z-index: 50 !important;
        box-sizing: border-box !important;
        overflow: hidden !important;
    }
    html body.sc-mob-browse section[class*="panels_"] > div[class*="container_"] {
        display: flex !important;
        align-items: center !important;
        gap: 4px !important;
        width: 100% !important;
        max-width: 100% !important;
        min-width: 0 !important;
        padding: 0 !important;
    }
    html body.sc-mob-browse section[class*="panels_"] [class*="avatarWrapper_"] {
        flex: 1 1 0% !important;
        min-width: 0 !important;
        overflow: hidden !important;
        margin-right: 4px !important;
    }
    html body.sc-mob-browse section[class*="panels_"] [class*="nameTag_"] {
        min-width: 0 !important;
        overflow: hidden !important;
    }
    html body.sc-mob-browse section[class*="panels_"] [class*="buttons_"] {
        display: flex !important;
        align-items: center !important;
        flex: 0 0 auto !important;
        gap: 1px !important;
    }
    html body.sc-mob-browse section[class*="panels_"] [class*="buttons_"] button,
    html body.sc-mob-browse section[class*="panels_"] [class*="buttons_"] [role="button"] {
        min-width: 28px !important;
        width: auto !important;
        padding-left: 3px !important;
        padding-right: 3px !important;
    }

    /* ================= MODE 2: CHAT / FRIENDS (Full-screen Content, full-height chat messages!) ================= */
    html body.sc-mob-chat div[class*="base_"] {
        grid-template-columns: [start] 0px [guildsEnd] 0px [channelsEnd] 1fr [end] !important;
        grid-template-rows: [top] 0px [titleBarEnd] min-content [noticeEnd] 1fr [end] !important;
    }
    html body.sc-mob-chat div[class*="sidebar_"],
    html body.sc-mob-chat nav[class*="guilds_"],
    html body.sc-mob-chat div[class*="sidebarList_"],
    html body.sc-mob-chat div[class*="sidebarResizeHandle_"],
    html body.sc-mob-chat section[class*="panels_"] {
        display: none !important;
    }
    html body.sc-mob-chat div[class*="base_"] > div[class*="content_"] > :not([class*="sidebar_"]):not(nav[class*="guilds_"]) {
        display: flex !important;
        flex-direction: column !important;
        flex: 1 1 100% !important;
        width: 100vw !important;
        max-width: 100vw !important;
        min-width: 0 !important;
        height: 100% !important;
        min-height: 0 !important;
    }
    html body.sc-mob-chat div[class*="page_"] {
        display: flex !important;
        flex-direction: column !important;
        flex: 1 1 0% !important;
        width: 100vw !important;
        max-width: 100vw !important;
        min-width: 0 !important;
        height: 100% !important;
        min-height: 0 !important;
        grid-column: 1 / -1 !important;
        grid-row: noticeEnd / end !important;
    }
    html body.sc-mob-chat div[class*="chat_"] {
        display: flex !important;
        flex-direction: column !important;
        flex: 1 1 0% !important;
        width: 100vw !important;
        max-width: 100vw !important;
        min-width: 0 !important;
        height: 100% !important;
        min-height: 0 !important;
    }
    html body.sc-mob-chat div[class*="chat_"] > div[class*="content_"] {
        display: flex !important;
        flex: 1 1 0% !important;
        min-height: 0 !important;
        min-width: 0 !important;
        height: auto !important;
    }
    html body.sc-mob-chat main[class*="chatContent_"],
    html body.sc-mob-chat main[class*="container_"] {
        display: flex !important;
        flex-direction: column !important;
        flex: 1 1 0% !important;
        width: 100vw !important;
        max-width: 100vw !important;
        min-width: 0 !important;
        height: 100% !important;
        min-height: 0 !important;
    }
    html body.sc-mob-chat div[class*="messagesWrapper_"] {
        display: flex !important;
        flex: 1 1 0% !important;
        min-height: 0 !important;
    }
    html body.sc-mob-chat div[class*="wrapper_"][class*="minimum_"],
    html body.sc-mob-chat div[class*="subtitleContainer_"] {
        flex: 0 0 auto !important;
    }
    /* Clean full-width Friends list & Add Friend page */
    html body.sc-mob-chat div[class*="tabBody_"],
    html body.sc-mob-chat div[class*="peopleColumn_"] {
        width: 100% !important;
        max-width: 100vw !important;
        min-width: 0 !important;
        flex: 1 1 100% !important;
    }
    html body.sc-mob-chat div[class*="peopleListItem_"] {
        margin-left: 8px !important;
        margin-right: 8px !important;
        padding-left: 8px !important;
        padding-right: 8px !important;
    }
    html body.sc-mob-chat div[class*="addFriendInputWrapper_"] {
        flex-wrap: wrap !important;
        gap: 8px !important;
        padding: 8px 10px !important;
    }

    /* ================= NATIVE 2-SCREEN DISCORD USER & SERVER SETTINGS ON PHONES ================= */
    /* Neutralize desktop modal transform/padding/centering on ancestor layers so Settings fills viewport cleanly */
    html body [data-sc-mob-set-layer="1"] {
        transform: none !important;
        padding: 0 !important;
        margin: 0 !important;
        align-items: stretch !important;
        justify-content: stretch !important;
        max-width: 100vw !important;
    }
    html body [data-sc-mob-set-dialog="1"] {
        position: fixed !important;
        top: var(--sc-safe-top) !important;
        left: 0 !important;
        right: 0 !important;
        bottom: calc(var(--sc-tabbar-h) + var(--sc-safe-bot)) !important;
        width: 100vw !important;
        max-width: 100vw !important;
        min-width: 0 !important;
        height: auto !important;
        max-height: none !important;
        margin: 0 !important;
        padding: 0 !important;
        border-radius: 0 !important;
        border: 0 !important;
        transform: none !important;
        overflow: hidden !important;
        background: var(--background-base-lower, #0a0d14) !important;
        z-index: 90000 !important;
        box-sizing: border-box !important;
    }
    /* Keep Discord's "Save Changes" settings banner clean & reachable above the bottom nav */
    html body [class*="noticeRegion_"] {
        left: 8px !important;
        right: 8px !important;
        bottom: calc(var(--sc-tabbar-h) + var(--sc-safe-bot) + 8px) !important;
        max-width: calc(100vw - 16px) !important;
        padding: 0 !important;
        z-index: 99100 !important;
    }
    html body [class*="noticeRegion_"] [class*="container_"] {
        flex-wrap: wrap !important;
        gap: 8px !important;
        padding: 10px 12px !important;
    }
    html body [data-sc-mob-settings] {
        display: flex !important;
        flex-direction: row !important;
        width: 100vw !important;
        max-width: 100vw !important;
        min-width: 0 !important;
        height: 100% !important;
        min-height: 0 !important;
        padding-top: 50px !important;
        box-sizing: border-box !important;
        overflow: hidden !important;
        background: var(--background-base-lower, #0a0d14) !important;
    }
    html body [data-sc-mob-settings="menu"] > [data-sc-mob-set-side="1"] {
        display: flex !important;
        flex-direction: column !important;
        flex: 1 1 100% !important;
        width: 100vw !important;
        max-width: 100vw !important;
        min-width: 0 !important;
        height: 100% !important;
        min-height: 0 !important;
        padding: 8px 12px 28px !important;
        border-right: 0 !important;
        border: 0 !important;
        box-sizing: border-box !important;
        overflow-y: auto !important;
        overflow-x: hidden !important;
        -webkit-overflow-scrolling: touch !important;
    }
    html body [data-sc-mob-settings="menu"] > [data-sc-mob-set-side="1"] > *,
    html body [data-sc-mob-settings="menu"] > [data-sc-mob-set-side="1"] [class*="sidebar_"],
    html body [data-sc-mob-settings="menu"] > [data-sc-mob-set-side="1"] [class*="sidebarRegionScroller_"],
    html body [data-sc-mob-settings="menu"] > [data-sc-mob-set-side="1"] [class*="navScroller"] {
        width: 100% !important;
        max-width: 100% !important;
        min-width: 0 !important;
        flex: 1 1 auto !important;
        box-sizing: border-box !important;
    }
    html body [data-sc-mob-settings="menu"] > [data-sc-mob-set-content="1"] {
        display: none !important;
    }
    html body [data-sc-mob-settings="page"] > [data-sc-mob-set-side="1"] {
        display: none !important;
    }
    html body [data-sc-mob-settings="page"] > [data-sc-mob-set-content="1"] {
        display: flex !important;
        flex-direction: column !important;
        flex: 1 1 100% !important;
        width: 100vw !important;
        max-width: 100vw !important;
        min-width: 0 !important;
        height: 100% !important;
        min-height: 0 !important;
        border: 0 !important;
        box-sizing: border-box !important;
        overflow-y: auto !important;
        overflow-x: hidden !important;
        -webkit-overflow-scrolling: touch !important;
    }
    html body [data-sc-mob-settings="page"] > [data-sc-mob-set-content="1"] > *,
    html body [data-sc-mob-settings="page"] > [data-sc-mob-set-content="1"] [class*="contentColumn_"],
    html body [data-sc-mob-settings="page"] > [data-sc-mob-set-content="1"] [class*="customColumn_"],
    html body [data-sc-mob-settings="page"] > [data-sc-mob-set-content="1"] [class*="contentRegionScroller_"],
    html body [data-sc-mob-settings="page"] > [data-sc-mob-set-content="1"] [class*="scroller_"] {
        width: 100% !important;
        max-width: 100vw !important;
        min-width: 0 !important;
        padding: 14px 14px 40px !important;
        box-sizing: border-box !important;
        overflow-x: hidden !important;
    }
    /* Hide desktop ESC close overlay inside Discord Settings (replaced by clean #sc-mob-set-bar) */
    html body [data-sc-mob-set-dialog="1"] [class*="toolsContainer_"],
    html body [data-sc-mob-set-dialog="1"] [class*="closeButton_"],
    html body [data-sc-mob-set-dialog="1"] [class*="keybind_"] {
        display: none !important;
    }
    html body [data-sc-mob-settings="page"] > [data-sc-mob-set-content="1"] [class*="field_"],
    html body [data-sc-mob-settings="page"] > [data-sc-mob-set-content="1"] [class*="userInfo_"],
    html body [data-sc-mob-settings="page"] > [data-sc-mob-set-content="1"] [class*="accountProfileCard_"],
    html body [data-sc-mob-settings="page"] > [data-sc-mob-set-content="1"] [class*="background_"],
    html body [data-sc-mob-settings="page"] > [data-sc-mob-set-content="1"] [class*="flex_"],
    html body [data-sc-mob-settings="page"] > [data-sc-mob-set-content="1"] [class*="card_"] {
        max-width: 100% !important;
        min-width: 0 !important;
        box-sizing: border-box !important;
    }
    html body [data-sc-mob-settings="page"] > [data-sc-mob-set-content="1"] [class*="field_"],
    html body [data-sc-mob-settings="page"] > [data-sc-mob-set-content="1"] [class*="userInfo_"],
    html body [data-sc-mob-settings="page"] > [data-sc-mob-set-content="1"] [class*="row_"] {
        flex-wrap: wrap !important;
        gap: 8px !important;
    }
    html body [data-sc-mob-settings="page"] > [data-sc-mob-set-content="1"] img,
    html body [data-sc-mob-settings="page"] > [data-sc-mob-set-content="1"] video,
    html body [data-sc-mob-settings="page"] > [data-sc-mob-set-content="1"] canvas {
        max-width: 100% !important;
    }
    /* Native-style Settings Top Navigation Bar */
    #sc-mob-set-bar {
        position: fixed;
        top: var(--sc-safe-top);
        left: 0;
        right: 0;
        height: 50px;
        z-index: 99200;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 0 12px;
        background: #0d111a;
        border-bottom: 1px solid rgba(157, 191, 234, .14);
        font-family: "gg sans", Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        color: #f3f7fc;
        box-sizing: border-box;
    }
    .sc-msb-left {
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
        flex: 1;
    }
    .sc-msb-back {
        all: unset;
        box-sizing: border-box;
        height: 34px;
        padding: 0 10px 0 6px;
        border-radius: 10px;
        display: inline-flex;
        align-items: center;
        gap: 4px;
        background: rgba(157, 191, 234, .12);
        color: #9dbfea;
        font-size: 13px;
        font-weight: 700;
        cursor: pointer;
        flex: none;
    }
    .sc-msb-back:active { transform: scale(.94); }
    .sc-msb-back svg { width: 17px; height: 17px; display: block; }
    .sc-msb-title {
        font-size: 15.5px;
        font-weight: 800;
        color: #fff;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }
    .sc-msb-close {
        all: unset;
        box-sizing: border-box;
        width: 34px;
        height: 34px;
        border-radius: 10px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        background: rgba(255, 255, 255, .07);
        color: #cbd5e1;
        cursor: pointer;
        flex: none;
    }
    .sc-msb-close:active { transform: scale(.92); background: rgba(242, 95, 102, .22); color: #fff; }
    .sc-msb-close svg { width: 18px; height: 18px; display: block; }

    /* Clean spacious chat header: readable channel/DM title on left, compact scrollable native Discord controls on right */
    html body section[class*="title_"] {
        padding-left: 8px !important;
        padding-right: 8px !important;
        min-height: 48px !important;
    }
    html body section[class*="title_"] [class*="children_"] {
        min-width: 0 !important;
        flex: 1 1 0% !important;
        overflow: hidden !important;
        gap: 6px !important;
    }
    html body section[class*="title_"] [class*="children_"]::after {
        display: none !important;
    }
    html body section[class*="title_"] [class*="toolbar_"],
    html body header[class*="header_"] [class*="toolbar_"] {
        display: flex !important;
        align-items: center !important;
        gap: 2px !important;
        flex: 0 1 auto !important;
        max-width: 52vw !important;
        overflow-x: auto !important;
        overflow-y: hidden !important;
        flex-wrap: nowrap !important;
        scrollbar-width: none !important;
        -webkit-overflow-scrolling: touch !important;
    }
    html body section[class*="title_"] [class*="toolbar_"]::-webkit-scrollbar,
    html body header[class*="header_"] [class*="toolbar_"]::-webkit-scrollbar {
        display: none !important;
    }
    html body section[class*="title_"] [class*="toolbar_"] > *,
    html body header[class*="header_"] [class*="toolbar_"] > * {
        flex: 0 0 auto !important;
    }
    html body section[class*="title_"] [class*="iconWrapper_"] {
        margin: 0 4px !important;
    }
    /* Compact 34px magnifying-glass Search pill that expands smoothly to 168px when tapped */
    html body section[class*="title_"] div[class*="search_"],
    html body header[class*="header_"] div[class*="search_"] {
        margin: 0 2px !important;
    }
    html body section[class*="title_"] div[class*="searchBar_"],
    html body header[class*="header_"] div[class*="searchBar_"] {
        width: 34px !important;
        min-width: 34px !important;
        padding: 0 5px !important;
        border-radius: 8px !important;
        transition: width .16s ease !important;
    }
    html body section[class*="title_"] div[class*="search_"]:focus-within div[class*="searchBar_"],
    html body header[class*="header_"] div[class*="search_"]:focus-within div[class*="searchBar_"] {
        width: 168px !important;
        padding: 0 8px !important;
    }
    /* Responsive Search Results drawer on phones */
    html body div[class*="searchResultsWrap_"] {
        position: fixed !important;
        top: calc(var(--sc-safe-top) + 48px) !important;
        right: 0 !important;
        bottom: calc(var(--sc-tabbar-h) + var(--sc-safe-bot)) !important;
        width: min(340px, 92vw) !important;
        max-width: 92vw !important;
        z-index: 96000 !important;
        background: var(--background-base-lower, #0b0e16) !important;
        border-left: 1px solid rgba(157, 191, 234, .2) !important;
        box-shadow: -12px 0 36px rgba(0, 0, 0, .74) !important;
    }
    html body section[class*="title_"] [class*="tabBar_"] {
        overflow-x: auto !important;
        scrollbar-width: none !important;
        flex-wrap: nowrap !important;
    }
    html body section[class*="title_"] [class*="tabBar_"]::-webkit-scrollbar {
        display: none !important;
    }

    /* Full base Discord message composer: spacious typing box + compact scrollable icons + sticky pinned Send button */
    html body form[class*="form_"] {
        padding-left: 6px !important;
        padding-right: 6px !important;
        margin-top: 0 !important;
    }
    html body form[class*="form_"] div[class*="channelTextArea_"] {
        margin-bottom: 10px !important;
    }
    html body form[class*="form_"] div[class*="channelTextArea_"] [class*="inner_"] {
        align-items: center !important;
    }
    html body form[class*="form_"] [class*="textArea_"] {
        min-width: 118px !important;
        flex: 1 1 auto !important;
    }
    html body form[class*="form_"] [class*="channelTextArea_"] [class*="buttons_"] {
        display: flex !important;
        align-items: center !important;
        gap: 0px !important;
        padding-right: 2px !important;
        max-width: 44vw !important;
        overflow-x: auto !important;
        overflow-y: hidden !important;
        flex-wrap: nowrap !important;
        scrollbar-width: none !important;
        -webkit-overflow-scrolling: touch !important;
    }
    html body form[class*="form_"] [class*="channelTextArea_"] [class*="buttons_"]::-webkit-scrollbar {
        display: none !important;
    }
    html body form[class*="form_"] [class*="channelTextArea_"] [class*="buttons_"] > * {
        flex: 0 0 auto !important;
    }
    html body form[class*="form_"] [class*="channelTextArea_"] [class*="buttonContainer_"] {
        margin: 0 !important;
    }
    html body form[class*="form_"] [class*="channelTextArea_"] [class*="buttons_"] button:not(.sc-mob-send-btn) {
        padding-left: 4px !important;
        padding-right: 4px !important;
        min-width: 28px !important;
    }

    /* ================= FIT ALL DISCORD POPOUTS, PICKERS, MODALS & CALL CONTROLS TO PHONE VIEWPORT ================= */
    html body [class*="layerContainer_"] [role="dialog"]:not([data-sc-mob-set-dialog="1"]),
    html body [class*="layerContainer_"] [class*="root_"][class*="small_"]:not([data-sc-mob-set-dialog="1"]),
    html body [class*="layerContainer_"] [class*="root_"][class*="medium_"]:not([data-sc-mob-set-dialog="1"]),
    html body [class*="layerContainer_"] [class*="root_"][class*="large_"]:not([data-sc-mob-set-dialog="1"]) {
        max-width: calc(100vw - 16px) !important;
        max-height: calc(100dvh - var(--sc-safe-top) - var(--sc-safe-bot) - 24px) !important;
        box-sizing: border-box !important;
    }
    html body [class*="layerContainer_"] [class*="drawerSizingWrapper_"],
    html body [class*="layerContainer_"] [class*="contentWrapper_"][class*="isBurstReactionPicker_"],
    html body [class*="layerContainer_"] [class*="positionContainer_"] > [class*="drawerSizingWrapper_"] {
        width: calc(100vw - 16px) !important;
        max-width: calc(100vw - 16px) !important;
        max-height: 62dvh !important;
        box-sizing: border-box !important;
    }
    html body [class*="layerContainer_"] [class*="recentMentionsPopout_"],
    html body [class*="layerContainer_"] [class*="messagesPopoutWrap_"],
    html body [class*="layerContainer_"] [class*="browser_"] {
        width: calc(100vw - 16px) !important;
        max-width: calc(100vw - 16px) !important;
        max-height: 76dvh !important;
        box-sizing: border-box !important;
    }
    html body [class*="layerContainer_"] [class*="userProfileOuter_"],
    html body [class*="layerContainer_"] [class*="userPopoutOuter_"],
    html body [class*="layerContainer_"] [role="menu"],
    html body [class*="layerContainer_"] [class*="menu_"] {
        max-width: calc(100vw - 16px) !important;
        max-height: 76dvh !important;
        overflow-y: auto !important;
        box-sizing: border-box !important;
    }
    /* Voice & Video call controls wrap cleanly on narrow phone screens */
    html body [class*="callContainer_"] [class*="bottomControls_"],
    html body [class*="callContainer_"] [class*="centerControls_"],
    html body [class*="callContainer_"] [class*="controlSection_"] {
        flex-wrap: wrap !important;
        justify-content: center !important;
        gap: 6px !important;
    }
    html body [class*="callContainer_"] video {
        max-width: 100% !important;
        object-fit: contain !important;
    }

    /* Native-feeling Mobile Send Button pinned sticky at the right end of composer */
    .sc-mob-send-btn {
        all: unset;
        box-sizing: border-box;
        position: sticky !important;
        right: 0 !important;
        z-index: 4 !important;
        width: 34px;
        height: 34px;
        margin: 0 2px 0 4px;
        border-radius: 10px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        align-self: center;
        flex: 0 0 34px !important;
        color: #8f9db3;
        background: #171d29;
        border: 1px solid rgba(255, 255, 255, .09);
        cursor: pointer;
        transition: background .14s ease, color .14s ease, transform .1s ease;
    }
    .sc-mob-send-btn.ready {
        background: #9dbfea;
        color: #080a0f;
        border-color: transparent;
    }
    .sc-mob-send-btn:active {
        transform: scale(.9);
    }
    .sc-mob-send-btn svg {
        width: 18px;
        height: 18px;
        display: block;
        pointer-events: none;
    }

    /* Mobile Back Button inside Discord's header */
    .sc-mob-back-btn {
        all: unset;
        box-sizing: border-box;
        width: 34px;
        height: 34px;
        margin-right: 4px;
        border-radius: 10px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex: none;
        color: #e4ebf7;
        background: rgba(255,255,255,.06);
        cursor: pointer;
    }
    .sc-mob-back-btn:active {
        transform: scale(.92);
        background: rgba(157,191,234,.18);
    }
    .sc-mob-back-btn svg {
        width: 19px;
        height: 19px;
        display: block;
    }

    /* ================= MOBILE SKYCORD PANEL (#skycord-panel) ================= */
    #skycord-panel {
        position: fixed !important;
        top: var(--sc-safe-top) !important;
        left: 0 !important;
        right: 0 !important;
        bottom: calc(var(--sc-tabbar-h) + var(--sc-safe-bot)) !important;
        width: 100vw !important;
        max-width: 100vw !important;
        height: auto !important;
        border-radius: 0 !important;
        padding: 0 !important;
        z-index: 95000 !important;
    }
    #skycord-panel .ig-window {
        display: flex !important;
        flex-direction: column !important;
        width: 100% !important;
        height: 100% !important;
        border: 0 !important;
        background: #090b10 !important;
    }
    #skycord-panel .ig-stars {
        display: none !important;
    }
    #skycord-panel .ig-side {
        display: flex !important;
        flex-direction: row !important;
        align-items: center !important;
        flex: 0 0 auto !important;
        width: 100% !important;
        height: 52px !important;
        gap: 6px !important;
        padding: 8px 48px 8px 12px !important;
        border-right: 0 !important;
        border-bottom: 1px solid rgba(255,255,255,.09) !important;
        background: #0c0f17 !important;
        overflow-x: auto !important;
        overflow-y: hidden !important;
        scrollbar-width: none !important;
    }
    #skycord-panel .ig-side::-webkit-scrollbar { display: none !important; }
    #skycord-panel .ig-brand,
    #skycord-panel .ig-side-search,
    #skycord-panel .ig-sec,
    #skycord-panel .ig-gap,
    #skycord-panel .ig-side-foot {
        display: none !important;
    }
    #skycord-panel .ig-tab {
        height: 34px !important;
        padding: 0 12px !important;
        margin: 0 !important;
        flex: 0 0 auto !important;
        font-size: 12.5px !important;
        gap: 6px !important;
        border-radius: 999px !important;
    }
    #skycord-panel .ig-tab .ig-count {
        margin-left: 2px !important;
        font-size: 10.5px !important;
    }
    #skycord-panel .fc-close {
        position: absolute !important;
        top: 10px !important;
        right: 10px !important;
        z-index: 20 !important;
        width: 32px !important;
        height: 32px !important;
        background: rgba(255,255,255,.08) !important;
    }
    #skycord-panel .ig-content {
        flex: 1 1 0% !important;
        width: 100% !important;
        min-height: 0 !important;
        padding: 14px 12px 24px !important;
        scrollbar-gutter: auto !important;
    }
    #skycord-panel .fc-top {
        padding: 0 !important;
        margin: 0 0 12px !important;
        flex-direction: column !important;
        align-items: stretch !important;
        gap: 10px !important;
    }
    #skycord-panel .fc-top-left {
        display: flex !important;
        align-items: baseline !important;
        justify-content: space-between !important;
        width: 100% !important;
        gap: 8px !important;
    }
    #skycord-panel .fc-top h1 { font-size: 20px !important; }
    #skycord-panel .fc-top .fc-sub { font-size: 11.5px !important; white-space: nowrap !important; }
    #skycord-panel .fc-top-right {
        display: flex !important;
        align-items: center !important;
        width: 100% !important;
        margin-left: 0 !important;
        gap: 8px !important;
        flex-wrap: wrap !important;
    }
    #skycord-panel .fc-searchwrap { flex: 1 1 160px !important; min-width: 0 !important; }
    #skycord-panel .fc-search { min-width: 0 !important; width: 100% !important; height: 36px !important; }
    #skycord-panel .sc-dd { min-width: 106px !important; max-width: 132px !important; }
    #skycord-panel .fc-cats {
        flex-wrap: nowrap !important;
        overflow-x: auto !important;
        overflow-y: hidden !important;
        gap: 14px !important;
        padding: 0 2px !important;
        margin: 2px 0 14px !important;
        scrollbar-width: none !important;
        -webkit-overflow-scrolling: touch !important;
    }
    #skycord-panel .fc-cats::-webkit-scrollbar { display: none !important; }
    #skycord-panel .fc-cat { flex: 0 0 auto !important; white-space: nowrap !important; height: 34px !important; font-size: 13px !important; }
    #skycord-panel .sc-grid { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; gap: 10px !important; }
    #skycord-panel .sc-tile { border-radius: 14px !important; }
    #skycord-panel .sc-tile-body { height: 76px !important; padding: 10px !important; }
    #skycord-panel .sc-tile-ico { width: 28px !important; height: 28px !important; }
    #skycord-panel .sc-tile-gear { opacity: .9 !important; width: 28px !important; height: 28px !important; border-radius: 8px !important; }
    #skycord-panel .sc-tile-star { opacity: .75 !important; width: 26px !important; height: 26px !important; right: 26px !important; }
    #skycord-panel .sc-tile-bar { height: 36px !important; padding: 0 8px !important; font-size: 12.5px !important; }
    #skycord-panel .sc-detail-hero { flex-wrap: wrap !important; padding: 13px !important; }
    #skycord-panel .sc-detail-card { padding: 10px 13px 14px !important; }
    #skycord-panel .fc-row { flex-wrap: wrap !important; gap: 8px !important; }
    #skycord-panel .sc-prof-grid,
    #skycord-panel .st-grid { grid-template-columns: 1fr !important; }
    #skycord-panel .bt-add,
    #skycord-panel .bt-bar,
    #skycord-panel .bt-item {
        flex-wrap: wrap !important;
        gap: 8px !important;
    }
    #skycord-panel .bt-input { min-width: 0 !important; width: 100% !important; }

    /* ================= MOBILE PLUGIN MODALS (ALL 90 PLUGINS RESPONSIVE ON 360-430PX PHONES) ================= */
    #sc-at-modal {
        right: 8px !important;
        left: 8px !important;
        width: auto !important;
        max-width: calc(100vw - 16px) !important;
        bottom: calc(var(--sc-tabbar-h) + var(--sc-safe-bot) + 8px) !important;
        max-height: 78dvh !important;
        overflow-y: auto !important;
    }
    .sc-qt-bg, .sc-wr-bg, .sc-fh-bg, .sc-bm-bg, .sc-dv-bg, .sc-sb-bg, .sc-ms-bg {
        padding: 8px !important;
    }
    .sc-qt-modal, .sc-wr-box, .sc-fh-box, .sc-bm-modal, .sc-dv-box, .sc-sb-box, .sc-ms-box {
        width: calc(100vw - 16px) !important;
        max-width: calc(100vw - 16px) !important;
        max-height: 86dvh !important;
        border-radius: 14px !important;
        box-sizing: border-box !important;
    }
    .sc-qt-bar, .sc-wr-foot, .sc-bm-tools {
        flex-wrap: wrap !important;
        gap: 6px !important;
    }
    #bc-at-popover,
    #bc-ac-popover {
        left: 10px !important;
        right: 10px !important;
        top: auto !important;
        bottom: calc(var(--sc-tabbar-h) + var(--sc-safe-bot) + 10px) !important;
        width: auto !important;
        max-width: none !important;
        max-height: 76vh !important;
        z-index: 97000 !important;
    }

    /* Sky Chess responsive vertical layout */
    #sc-chess-overlay {
        padding: 6px !important;
        align-items: stretch !important;
        justify-content: stretch !important;
    }
    #sc-chess-app {
        width: 100% !important;
        height: 100% !important;
        max-height: calc(100vh - var(--sc-safe-top) - var(--sc-safe-bot) - 12px) !important;
        display: flex !important;
        flex-direction: column !important;
        grid-template-columns: none !important;
        border-radius: 12px !important;
    }
    #sc-chess-app .sc-ch-left {
        flex: 0 0 auto !important;
        padding: 8px 10px !important;
        gap: 5px !important;
    }
    #sc-chess-app .sc-ch-board-wrap {
        width: min(calc(100vw - 32px), 44vh) !important;
        max-width: 390px !important;
    }
    #sc-chess-app .sc-ch-pbar {
        padding: 4px 6px !important;
    }
    #sc-chess-app .sc-ch-right {
        flex: 1 1 0% !important;
        min-height: 0 !important;
        border-left: 0 !important;
        border-top: 1px solid rgba(255,255,255,.08) !important;
    }

    /* Rich Presence Studio responsive single-column */
    .sc-rpc-bg { padding: 8px !important; }
    .sc-rpc-box {
        width: 100% !important;
        max-height: 92vh !important;
        border-radius: 14px !important;
    }
    .sc-rpc-grid { grid-template-columns: 1fr !important; }
    .sc-rpc-head { padding: 12px 14px !important; flex-wrap: wrap !important; }
    .sc-rpc-body { padding: 12px 14px !important; }

    /* DM Folders touch-friendly menus & always-accessible folder actions */
    .bdf-folder-header .bdf-actions { opacity: .68 !important; }
    .bdf-ctxmenu {
        max-width: calc(100vw - 20px) !important;
        max-height: 68vh !important;
        overflow-y: auto !important;
        z-index: 100080 !important;
    }
    .bdf-ctx-item { min-height: 38px !important; padding: 8px 12px !important; }
    .bdf-modal { width: min(360px, calc(100vw - 24px)) !important; }

    /* Image Tools touch-friendly context menu */
    #sc-it-fallback {
        min-width: 215px !important;
        padding: 8px !important;
        border-radius: 12px !important;
    }
    #sc-it-fallback .sc-it-item {
        min-height: 42px !important;
        padding: 10px 12px !important;
        font-size: 14.5px !important;
    }
}

/* ================= NATIVE-STYLE BOTTOM TAB BAR (#sc-mob-tabbar) ================= */
#sc-mob-tabbar {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    height: calc(var(--sc-tabbar-h) + var(--sc-safe-bot));
    padding: 0 6px var(--sc-safe-bot);
    background: #090c12;
    border-top: 1px solid rgba(157, 191, 234, .14);
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    align-items: center;
    z-index: 98500;
    user-select: none;
    box-shadow: 0 -8px 28px rgba(0, 0, 0, .55);
}
body.sc-mob-kb #sc-mob-tabbar { display: none !important; }
.sc-mtab {
    all: unset;
    position: relative;
    box-sizing: border-box;
    height: 48px;
    border-radius: 12px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 3px;
    color: #7c8aa3;
    font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    font-size: 10.5px;
    font-weight: 700;
    letter-spacing: .01em;
    cursor: pointer;
    transition: color .14s ease, background .14s ease, transform .1s ease;
}
.sc-mtab:active { transform: scale(.93); }
.sc-mtab svg { width: 21px; height: 21px; display: block; }
.sc-mtab.on { color: #9dbfea; background: rgba(157, 191, 234, .1); }
.sc-mtab-dot {
    position: absolute;
    top: 6px;
    right: calc(50% - 16px);
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: #60a5fa;
    box-shadow: 0 0 8px #60a5fa;
    display: none;
}
.sc-mtab.has-badge .sc-mtab-dot { display: block; }

/* ================= FLOATING CLOSE PILL FOR OPEN RIGHT DRAWER (NO STACKING-CONTEXT TRAP) ================= */
#sc-mob-drawer-close {
    position: fixed;
    top: calc(var(--sc-safe-top) + 56px);
    left: 10px;
    z-index: 97500;
    height: 34px;
    padding: 0 12px;
    border-radius: 999px;
    border: 1px solid rgba(157, 191, 234, .32);
    background: rgba(11, 14, 22, .94);
    color: #eaf2ff;
    font-family: "gg sans", Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    font-size: 12.5px;
    font-weight: 700;
    display: none;
    align-items: center;
    gap: 5px;
    box-shadow: 0 8px 24px rgba(0, 0, 0, .65);
    cursor: pointer;
}
body.sc-mob-chat.sc-mob-drawer-open #sc-mob-drawer-close {
    display: inline-flex;
}

/* ================= QUICK TOOLS BOTTOM SHEET (#sc-mob-tools) ================= */
#sc-mob-tools-bg {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, .56);
    z-index: 98000;
    display: none;
}
#sc-mob-tools-bg.open { display: block; }
#sc-mob-tools {
    position: fixed;
    left: 10px;
    right: 10px;
    bottom: calc(var(--sc-tabbar-h) + var(--sc-safe-bot) + 10px);
    z-index: 98100;
    background: #0e121b;
    border: 1px solid rgba(157, 191, 234, .22);
    border-radius: 18px;
    padding: 14px;
    box-shadow: 0 20px 56px rgba(0, 0, 0, .78);
    font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    color: #eef3fa;
    display: none;
    max-height: 78vh;
    overflow-y: auto;
}
#sc-mob-tools.open { display: block; }
.sc-mt-hdr {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 11px;
    padding: 0 2px;
}
.sc-mt-hdr b {
    font-size: 13px;
    font-weight: 800;
    letter-spacing: .08em;
    text-transform: uppercase;
    color: #9dbfea;
}
.sc-mt-hdr small {
    font-size: 11px;
    color: #7c8aa3;
    font-family: ui-monospace, Consolas, monospace;
}
.sc-mt-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
}
.sc-mt-card {
    all: unset;
    box-sizing: border-box;
    padding: 12px;
    border-radius: 13px;
    background: rgba(255, 255, 255, .04);
    border: 1px solid rgba(255, 255, 255, .09);
    display: flex;
    flex-direction: column;
    gap: 3px;
    cursor: pointer;
    transition: background .12s ease, border-color .12s ease, transform .1s ease;
}
.sc-mt-card:active {
    transform: scale(.96);
    background: rgba(157, 191, 234, .14);
}
.sc-mt-card.on {
    background: rgba(74, 222, 128, .12);
    border-color: rgba(74, 222, 128, .42);
}
.sc-mt-card.accent {
    grid-column: 1 / -1;
    background: linear-gradient(135deg, rgba(96, 165, 250, .18), rgba(157, 191, 234, .08));
    border-color: rgba(157, 191, 234, .44);
}
.sc-mt-card b { font-size: 13px; font-weight: 700; color: #f3f7fc; }
.sc-mt-card span { font-size: 11px; color: #8b99b0; }

/* ================= CLOUD SYNC / PAIR PC MODAL (#sc-mob-sync-bg) ================= */
#sc-mob-sync-bg {
    position: fixed;
    inset: 0;
    z-index: 100100;
    background: rgba(4, 6, 12, .78);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
    font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
}
#sc-mob-sync-box {
    width: min(370px, 100%);
    background: #0e121b;
    border: 1px solid rgba(157, 191, 234, .26);
    border-radius: 18px;
    padding: 18px;
    color: #eef3fa;
    box-shadow: 0 24px 70px rgba(0, 0, 0, .82);
}
#sc-mob-sync-box h3 {
    margin: 0 0 6px;
    font-size: 16px;
    font-weight: 800;
    color: #fff;
}
#sc-mob-sync-box p {
    margin: 0 0 14px;
    font-size: 12.5px;
    line-height: 1.5;
    color: #9ba8be;
}
.sc-ms-inp {
    width: 100%;
    box-sizing: border-box;
    height: 50px;
    border-radius: 12px;
    border: 1px solid rgba(157, 191, 234, .34);
    background: #080a10;
    color: #fff;
    font-family: ui-monospace, Consolas, monospace;
    font-size: 24px;
    font-weight: 800;
    letter-spacing: .28em;
    text-align: center;
    outline: none;
    margin-bottom: 10px;
}
.sc-ms-inp:focus { border-color: #9dbfea; }
.sc-ms-status {
    min-height: 18px;
    font-size: 12px;
    margin-bottom: 12px;
    color: #9dbfea;
    text-align: center;
}
.sc-ms-status.err { color: #f87171; }
.sc-ms-status.ok { color: #4ade80; }
.sc-ms-row {
    display: flex;
    gap: 8px;
}
.sc-ms-btn {
    flex: 1;
    height: 42px;
    border-radius: 11px;
    border: 1px solid rgba(255, 255, 255, .12);
    background: rgba(255, 255, 255, .06);
    color: #eef3fa;
    font-size: 13px;
    font-weight: 700;
    cursor: pointer;
}
.sc-ms-btn.primary {
    background: #9dbfea;
    color: #080a0f;
    border-color: transparent;
}
.sc-ms-btn:disabled { opacity: .5; }
`;
        (document.head || document.documentElement).appendChild(st);
    }

    // ---------- Mobile Shell State & Navigation ----------
    let currentMode = "browse"; // "browse" | "chat"
    let tabBtns = null;
    let toolsSheet = null;
    let toolsBg = null;
    let drawerBg = null;

    function isAuthRoute() {
        const p = String(location.pathname || "");
        return !/^\/channels(?:\/|$)/i.test(p);
    }

    function syncAuthRoute() {
        if (!document.body) return;
        const auth = isAuthRoute();
        document.body.classList.toggle("sc-mob-auth", auth);
        if (auth) closeRightDrawer();
    }

    function isRightDrawerOpen() {
        return !!(document.body && document.body.classList.contains("sc-mob-drawer-open"));
    }

    function setRightDrawer(open) {
        if (!document.body) return;
        document.body.classList.toggle("sc-mob-drawer-open", !!open && currentMode === "chat");
    }

    function closeRightDrawer() {
        if (document.body) document.body.classList.remove("sc-mob-drawer-open");
    }

    function openNativeDrawer() {
        setMobileMode("chat");
        const hasPanel = () => !!document.querySelector('div[class*="membersWrap_"], div[class*="profilePanel_"], aside[class*="profilePanel_"], div[class*="nowPlayingColumn_"]');
        if (hasPanel()) {
            setRightDrawer(!isRightDrawerOpen());
            return;
        }
        const nativeBtn = document.querySelector(
            'section[class*="title_"] [aria-label*="Member List" i], ' +
            'section[class*="title_"] [aria-label*="User Profile" i], ' +
            'section[class*="title_"] [aria-label*="Lista członków" i], ' +
            'section[class*="title_"] [aria-label*="Profil użytkownika" i]'
        );
        if (nativeBtn) {
            nativeBtn.click();
            setTimeout(() => { if (hasPanel()) setRightDrawer(true); }, 90);
        }
    }

    function updateToolsBadge() {
        if (!tabBtns || !tabBtns.tools) return;
        const show = needsPair || (activeUserId && !isPaired(activeUserId));
        tabBtns.tools.classList.toggle("has-badge", !!show);
    }

    function isSkycordPanelOpen() {
        const p = document.getElementById("skycord-panel");
        return !!(p && p.isConnected);
    }

    function closeToolsSheet() {
        if (toolsSheet) toolsSheet.classList.remove("open");
        if (toolsBg) toolsBg.classList.remove("open");
        syncTabHighlights();
    }

    function syncTabHighlights() {
        if (!tabBtns) return;
        const panelOpen = isSkycordPanelOpen();
        const toolsOpen = !!(toolsSheet && toolsSheet.classList.contains("open"));
        const onFriends = /^\/channels\/@me\/?$/.test(location.pathname || "");
        tabBtns.browse.classList.toggle("on", !panelOpen && !toolsOpen && currentMode === "browse");
        tabBtns.friends.classList.toggle("on", !panelOpen && !toolsOpen && currentMode === "chat" && onFriends);
        tabBtns.tools.classList.toggle("on", !panelOpen && toolsOpen);
        tabBtns.skycord.classList.toggle("on", panelOpen);
    }

    function openFriendsView() {
        if (isSkycordPanelOpen() && window.Skycord && window.Skycord.close) window.Skycord.close();
        closeToolsSheet();
        const friendsLink = document.querySelector('a[href="/channels/@me"], [data-list-item-id="private-channels___friends"]');
        if (friendsLink) {
            friendsLink.click();
        } else {
            const homeBtn = document.querySelector('[data-list-item-id="guildsnav___home"]');
            if (homeBtn) homeBtn.click();
            if (!/^\/channels\/@me\/?$/.test(location.pathname || "")) {
                try {
                    history.pushState(null, "", "/channels/@me");
                    window.dispatchEvent(new PopStateEvent("popstate"));
                } catch { }
            }
        }
        setMobileMode("chat");
        setTimeout(() => {
            const fl = document.querySelector('a[href="/channels/@me"], [data-list-item-id="private-channels___friends"]');
            if (fl && !/^\/channels\/@me\/?$/.test(location.pathname || "")) fl.click();
            syncTabHighlights();
        }, 120);
    }

    function setMobileMode(mode) {
        currentMode = mode === "chat" ? "chat" : "browse";
        if (document.body) {
            document.body.classList.toggle("sc-mob-browse", currentMode === "browse");
            document.body.classList.toggle("sc-mob-chat", currentMode === "chat");
        }
        closeRightDrawer();
        closeToolsSheet();
        syncAuthRoute();
        syncTabHighlights();
        if (currentMode === "chat") {
            ensureHeaderBackBtn();
            ensureComposerSendBtn();
        }
    }

    window.__scMobSetMode = setMobileMode;
    window.__scMobHandleBack = () => {
        const syncModal = document.getElementById("sc-mob-sync-bg");
        if (syncModal && syncModal.isConnected) { syncModal.remove(); return true; }
        for (const sel of [".sc-qt-bg", ".sc-wr-bg", ".sc-fh-bg", ".sc-bm-bg", ".sc-dv-bg", ".sc-sb-bg", ".sc-ms-bg"]) {
            const ov = document.querySelector(sel);
            if (ov && ov.isConnected) { ov.remove(); return true; }
        }
        const chessOv = document.getElementById("sc-chess-overlay");
        if (chessOv && chessOv.isConnected) { chessOv.click(); return true; }
        const rpcOv = document.querySelector(".sc-rpc-bg");
        if (rpcOv && rpcOv.isConnected) { rpcOv.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); return true; }
        const bdfMod = document.querySelector(".bdf-modal-backdrop");
        if (bdfMod && bdfMod.isConnected) { bdfMod.remove(); return true; }
        const bdfCtx = document.querySelector(".bdf-ctxmenu");
        if (bdfCtx && bdfCtx.isConnected) { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); return true; }
        const itMenu = document.getElementById("sc-it-fallback");
        if (itMenu && itMenu.isConnected) { itMenu.remove(); return true; }
        if (isRightDrawerOpen()) { closeRightDrawer(); return true; }
        if (toolsSheet && toolsSheet.classList.contains("open")) { closeToolsSheet(); return true; }
        const atPop = document.getElementById("bc-at-popover");
        if (atPop && atPop.isConnected) { atPop.remove(); return true; }
        if (isSkycordPanelOpen()) {
            if (window.Skycord && typeof window.Skycord.close === "function") window.Skycord.close();
            else { const p = document.getElementById("skycord-panel"); if (p) p.remove(); }
            syncTabHighlights();
            return true;
        }
        if (handleMobileSettingsBack()) return true;
        if (currentMode === "chat") {
            setMobileMode("browse");
            return true;
        }
        return false;
    };

    // ---------- Native 2-Screen Mobile Controller for Discord User & Server Settings ----------
    let mobSetRoot = null;
    let mobSetMode = "menu"; // "menu" | "page"
    let mobSetTitle = "Settings";
    let mobSetBar = null;

    function findDiscordSettingsLayout() {
        const isVis = el => {
            if (!el || el.nodeType !== 1) return false;
            const cs = getComputedStyle(el);
            return cs.display !== "none" && cs.visibility !== "hidden";
        };
        const collectLayers = (startEl, stopEl) => {
            const layers = [];
            let cur = startEl ? startEl.parentElement : null;
            for (let i = 0; i < 8 && cur && cur !== document.body && cur !== document.documentElement && cur !== stopEl; i++) {
                const cls = String(cur.className || "");
                if (/layer|modal|focusLock|root_|backdrop/i.test(cls) || cur.getAttribute("role") === "dialog") {
                    layers.push(cur);
                }
                if (/layerContainer_|layers_/i.test(cls)) break;
                cur = cur.parentElement;
            }
            return layers;
        };
        const resolveFromBranch = (startBranch, boundary) => {
            let branch = startBranch;
            for (let i = 0; i < 8 && branch && branch.parentElement && branch.parentElement !== document.body && branch.parentElement !== boundary; i++) {
                const parent = branch.parentElement;
                const sibs = [...parent.children].filter(c => c.nodeType === 1 && c !== branch && isVis(c));
                const content = sibs.find(c => {
                    const cls = String(c.className || "");
                    if (/content|panel|body|main|page|right|detail|region/i.test(cls)) return true;
                    const r = c.getBoundingClientRect();
                    return r.height > 140 && r.width > 60;
                });
                if (content) {
                    const dialog = parent.closest('[role="dialog"], [class*="modal_"], [class*="root_"], [class*="layer_"]') || parent;
                    return { root: parent, side: branch, content, dialog, layers: collectLayers(dialog, document.getElementById("app-mount")) };
                }
                branch = parent;
            }
            return null;
        };

        // 1. Classic / Server / Channel Settings (standardSidebarView_)
        const std = document.querySelector('div[class*="standardSidebarView_"]');
        if (std) {
            const side = std.querySelector('[class*="sidebarRegion_"]');
            const content = std.querySelector('[class*="contentRegion_"]');
            if (side && content) {
                const dialog = std.closest('[class*="layer_"], [role="dialog"]') || std;
                return { root: std, side, content, dialog, layers: collectLayers(dialog, document.getElementById("app-mount")) };
            }
        }

        // 2. Discord 2026 redesigned User Settings (navScroller)
        const nav = document.querySelector('[class*="navScroller"]');
        if (nav && !nav.closest("#skycord-panel")) {
            const res = resolveFromBranch(nav, null);
            if (res) return res;
        }

        // 3. Universal structural fallback (immune to Discord CSS class renames, EN + PL)
        const SETTINGS_RE = /\b(My Account|Edit Profiles|Data & Privacy|Voice & Video|Appearance|Server Profile|Audit Log|Log Out|Moje konto|Głos i wideo|Wygląd|Prywatność|Wyloguj)\b/i;
        const overlays = document.querySelectorAll('#app-mount [class*="layerContainer_"] [role="dialog"], #app-mount [class*="layers_"] > [class*="layer_"]:not([class*="baseLayer_"])');
        for (const ov of overlays) {
            if (!ov || ov.closest("#skycord-panel") || !isVis(ov)) continue;
            const txt = (ov.textContent || "").slice(0, 3500);
            const matches = txt.match(new RegExp(SETTINGS_RE.source, "gi"));
            if (!matches || matches.length < 2) continue;
            const navCandidate = ov.querySelector('nav, [role="tablist"], [class*="sidebar"], [class*="nav_"]');
            if (navCandidate) {
                const res = resolveFromBranch(navCandidate, ov.parentElement);
                if (res) return res;
            }
        }
        return null;
    }

    function closeDiscordSettings() {
        const root = mobSetRoot || document.querySelector("[data-sc-mob-settings]");
        if (!root) return false;
        const closeBtn = root.querySelector('[aria-label="Close"], [aria-label*="Close" i], [class*="closeButton_"]')
            || document.querySelector('[data-sc-mob-set-dialog="1"] [aria-label="Close"], [data-sc-mob-set-dialog="1"] [class*="closeButton_"]');
        if (closeBtn) {
            try { closeBtn.click(); } catch { }
        } else {
            try {
                document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, which: 27, bubbles: true }));
                window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, which: 27, bubbles: true }));
            } catch { }
        }
        setTimeout(syncDiscordSettingsUI, 80);
        return true;
    }

    function paintMobSetBar() {
        if (!mobSetRoot || !mobSetRoot.isConnected) {
            if (mobSetBar) { mobSetBar.remove(); mobSetBar = null; }
            return;
        }
        if (!mobSetBar || !mobSetBar.isConnected) {
            mobSetBar = document.createElement("div");
            mobSetBar.id = "sc-mob-set-bar";
            mobSetBar.innerHTML = `
                <div class="sc-msb-left">
                    <button type="button" class="sc-msb-back" aria-label="Back to Settings Menu">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>
                        <span>Settings</span>
                    </button>
                    <span class="sc-msb-title">Settings</span>
                </div>
                <button type="button" class="sc-msb-close" aria-label="Close Settings">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6L6 18M6 6l12 12"/></svg>
                </button>
            `;
            mobSetBar.querySelector(".sc-msb-back").addEventListener("click", e => {
                e.preventDefault(); e.stopPropagation();
                setMobSettingsMode("menu", "Settings");
            });
            mobSetBar.querySelector(".sc-msb-close").addEventListener("click", e => {
                e.preventDefault(); e.stopPropagation();
                closeDiscordSettings();
            });
            document.body.appendChild(mobSetBar);
        }
        const backBtn = mobSetBar.querySelector(".sc-msb-back");
        const titleEl = mobSetBar.querySelector(".sc-msb-title");
        const isPage = mobSetMode === "page";
        backBtn.style.display = isPage ? "inline-flex" : "none";
        titleEl.textContent = isPage ? (mobSetTitle || "Settings") : "Settings";
    }

    function setMobSettingsMode(mode, title) {
        mobSetMode = mode === "page" ? "page" : "menu";
        if (title) mobSetTitle = String(title).trim().slice(0, 36);
        if (mobSetRoot && mobSetRoot.isConnected) {
            mobSetRoot.setAttribute("data-sc-mob-settings", mobSetMode);
            if (mobSetMode === "page") {
                const c = mobSetRoot.querySelector('[data-sc-mob-set-content="1"]');
                if (c) c.scrollTop = 0;
            }
        }
        paintMobSetBar();
    }

    function handleMobileSettingsBack() {
        if (!mobSetRoot || !mobSetRoot.isConnected) {
            syncDiscordSettingsUI();
            if (!mobSetRoot || !mobSetRoot.isConnected) return false;
        }
        if (mobSetMode === "page") {
            setMobSettingsMode("menu", "Settings");
            return true;
        }
        closeDiscordSettings();
        return true;
    }

    function syncDiscordSettingsUI() {
        if (window.innerWidth > 900) return;
        const found = findDiscordSettingsLayout();
        if (!found) {
            if (mobSetRoot) {
                mobSetRoot = null;
                mobSetMode = "menu";
                mobSetTitle = "Settings";
            }
            for (const el of document.querySelectorAll('[data-sc-mob-set-layer="1"]')) {
                el.removeAttribute("data-sc-mob-set-layer");
            }
            if (mobSetBar) { mobSetBar.remove(); mobSetBar = null; }
            return;
        }
        const isNew = mobSetRoot !== found.root;
        mobSetRoot = found.root;
        if (isNew) {
            mobSetMode = "menu";
            mobSetTitle = "Settings";
        }
        found.root.setAttribute("data-sc-mob-settings", mobSetMode);
        found.side.setAttribute("data-sc-mob-set-side", "1");
        found.content.setAttribute("data-sc-mob-set-content", "1");
        if (found.dialog && found.dialog !== document.body && found.dialog !== document.getElementById("app-mount")) {
            found.dialog.setAttribute("data-sc-mob-set-dialog", "1");
        }
        if (Array.isArray(found.layers)) {
            for (const ly of found.layers) {
                if (ly && ly !== document.body && ly !== document.getElementById("app-mount")) {
                    ly.setAttribute("data-sc-mob-set-layer", "1");
                }
            }
        }
        paintMobSetBar();
    }

    function ensureHeaderBackBtn() {
        if (window.innerWidth > 900) return;
        const headerChildren = document.querySelector('section[class*="title_"] [class*="children_"]')
            || document.querySelector('header[class*="header_"] [class*="children_"]');
        if (!headerChildren || headerChildren.querySelector(".sc-mob-back-btn")) return;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "sc-mob-back-btn";
        btn.setAttribute("aria-label", "Back to Servers & DMs");
        btn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>`;
        btn.addEventListener("click", e => {
            e.preventDefault();
            e.stopPropagation();
            setMobileMode("browse");
        });
        headerChildren.prepend(btn);
    }

    // Mobile Send Button right next to Emoji & Auto-Translator inside DM / server chat composer
    function getComposerText(form) {
        const tb = form && form.querySelector('[role="textbox"][data-slate-editor="true"], [role="textbox"]');
        if (!tb) return "";
        return String(tb.innerText || tb.textContent || "").replace(/\u200B|\uFEFF/g, "").trim();
    }
    function hasPendingAttach(form) {
        return !!(form && form.querySelector('[class*="channelAttachmentArea_"] [class*="upload_"], [class*="uploadInput_"]'));
    }
    function updateComposerSendState() {
        const btn = document.querySelector(".sc-mob-send-btn");
        if (!btn) return;
        const form = btn.closest('form[class*="form_"], [class*="channelTextArea"]');
        const ready = !!(getComposerText(form) || hasPendingAttach(form));
        btn.classList.toggle("ready", ready);
    }
    function triggerComposerSend(form) {
        if (!form) return;
        const tb = form.querySelector('[role="textbox"][data-slate-editor="true"], [role="textbox"]');
        const beforeText = getComposerText(form);
        const hasAtt = hasPendingAttach(form);
        if (!beforeText && !hasAtt) return;

        // 1. If Discord already mounted its own native submit button, use it
        const nativeSubmit = form.querySelector('button[class*="submitButton"], button[type="submit"][aria-label*="Send" i]');
        if (nativeSubmit && !nativeSubmit.classList.contains("sc-mob-send-btn") && !nativeSubmit.disabled) {
            nativeSubmit.click();
            setTimeout(updateComposerSendState, 80);
            return;
        }

        // 2. Focus Slate editor & fire a real trusted Android Enter key (works with replies, attachments & Auto-Translator!)
        if (tb) {
            try { tb.focus(); } catch { }
            if (window.SkycordNative && typeof window.SkycordNative.sendEnterKey === "function") {
                try { window.SkycordNative.sendEnterKey(); } catch { }
            } else {
                const evInit = { key: "Enter", code: "Enter", keyCode: 13, which: 13, charCode: 13, bubbles: true, cancelable: true };
                try { tb.dispatchEvent(new KeyboardEvent("keydown", evInit)); } catch { }
                try { tb.dispatchEvent(new KeyboardEvent("keypress", evInit)); } catch { }
                try { tb.dispatchEvent(new KeyboardEvent("keyup", evInit)); } catch { }
            }
        }

        // 3. Fallback if Slate didn't clear & send text (e.g. iOS WebView synthetic keydown guard)
        if (beforeText) {
            setTimeout(() => {
                const still = getComposerText(form);
                if (still && still === beforeText) {
                    const m = /\/channels\/(?:@me|\d+)\/(\d+)/.exec(location.pathname || "");
                    const chId = m ? m[1] : "";
                    if (chId && window.Skycord && typeof window.Skycord.sendComposerMessage === "function") {
                        if (window.Skycord.sendComposerMessage(chId, beforeText) && tb) {
                            try {
                                tb.focus();
                                document.execCommand("selectAll", false, null);
                                document.execCommand("delete", false, null);
                            } catch { }
                        }
                    }
                }
                updateComposerSendState();
            }, 130);
        } else {
            setTimeout(updateComposerSendState, 120);
        }
    }
    function ensureComposerSendBtn() {
        if (window.innerWidth > 900) return;
        const area = document.querySelector('form[class*="form_"] [class*="channelTextArea"], [class*="channelTextArea_"]');
        const bar = area && area.querySelector('[class*="buttons_"]');
        if (!bar || bar.closest("#skycord-panel, #bc-at-popover")) return;
        const nativeSend = bar.querySelector('button[class*="submitButton"]:not(.sc-mob-send-btn)');
        if (nativeSend && nativeSend.offsetWidth > 0) return;
        let btn = bar.querySelector(".sc-mob-send-btn");
        if (!btn) {
            btn = document.createElement("button");
            btn.type = "button";
            btn.className = "sc-mob-send-btn";
            btn.setAttribute("aria-label", "Send Message");
            btn.title = "Send Message";
            btn.innerHTML = `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z"/></svg>`;
            btn.addEventListener("pointerdown", e => { e.preventDefault(); e.stopPropagation(); });
            btn.addEventListener("mousedown", e => { e.preventDefault(); e.stopPropagation(); });
            btn.addEventListener("click", e => {
                e.preventDefault();
                e.stopPropagation();
                const form = btn.closest('form[class*="form_"]') || area;
                triggerComposerSend(form);
            });
            bar.appendChild(btn);
        }
        updateComposerSendState();
    }

    // ---------- 6-Digit PC Cloud Sync Pairing Modal ----------
    function openSyncWithPcModal() {
        const prev = document.getElementById("sc-mob-sync-bg");
        if (prev) prev.remove();

        const bg = document.createElement("div");
        bg.id = "sc-mob-sync-bg";
        bg.addEventListener("click", e => { if (e.target === bg) bg.remove(); });

        const linked = activeUserId && isPaired(activeUserId) && !needsPair;
        const devHtml = lastLinkedDevices.length
            ? `<div style="margin:0 0 12px;padding:8px 10px;border-radius:10px;background:#070a10;border:1px solid rgba(255,255,255,.07);text-align:left">` +
              `<div style="font-size:10.5px;font-weight:800;text-transform:uppercase;letter-spacing:.07em;color:#7f8fa8;margin-bottom:5px">Linked Devices (${lastLinkedDevices.length})</div>` +
              lastLinkedDevices.slice(0, 6).map(d => {
                  const isMe = String(d.id || "") === String(mobSyncMeta.deviceId);
                  const nm = String(d.name || "Device").replace(/[<>&"]/g, "");
                  const pl = d.platform === "android" ? "Android" : (d.platform === "ios" ? "iOS" : "PC");
                  return `<div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;padding:3px 0;color:#dce6f7"><span>${nm}</span><span style="font-size:10.5px;color:${isMe ? "#86efac" : "#7c8aa3"}">${isMe ? "This phone" : pl}</span></div>`;
              }).join("") +
              `</div>`
            : "";
        const box = document.createElement("div");
        box.id = "sc-mob-sync-box";
        box.innerHTML = `
            <h3>Cloud Sync with PC</h3>
            <p>${linked
                ? "Your account is linked with PC! DM folders, enabled plugins, settings & logs stay synced two-way automatically — even when your PC is turned off."
                : "On your PC, open <b>Skycord → Link Mobile</b> (top of Plugins or System tab) and enter the 6-digit code below. Your DM folders, plugins, settings & logs will sync both ways!"
            }</p>
            ${devHtml}
            <input class="sc-ms-inp" type="tel" inputmode="numeric" maxlength="6" placeholder="000000" autocomplete="one-time-code" />
            <div class="sc-ms-status">${linked && lastCloudSyncAt ? "Last synced: " + new Date(lastCloudSyncAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : ""}</div>
            <div class="sc-ms-row">
                <button type="button" class="sc-ms-btn" data-act="cancel">Close</button>
                ${linked ? `<button type="button" class="sc-ms-btn" data-act="pull">Sync Now</button>` : ""}
                <button type="button" class="sc-ms-btn primary" data-act="claim">Link & Sync</button>
            </div>
        `;
        bg.appendChild(box);
        document.body.appendChild(bg);

        const inp = box.querySelector(".sc-ms-inp");
        const statusEl = box.querySelector(".sc-ms-status");
        const claimBtn = box.querySelector('[data-act="claim"]');
        const pullBtn = box.querySelector('[data-act="pull"]');
        box.querySelector('[data-act="cancel"]').addEventListener("click", () => bg.remove());

        const setStatus = (msg, cls) => {
            statusEl.textContent = msg;
            statusEl.className = "sc-ms-status" + (cls ? " " + cls : "");
        };

        if (pullBtn) {
            pullBtn.addEventListener("click", async () => {
                pullBtn.disabled = true;
                setStatus("Syncing folders, settings & logs...", "");
                const r = await pullCloudSync(activeUserId, { force: true });
                if (r.ok) {
                    setStatus("Synced! Everything is up to date.", "ok");
                    setTimeout(() => { if (bg.isConnected) bg.remove(); }, 900);
                } else {
                    pullBtn.disabled = false;
                    setStatus(r.error || "Sync failed", "err");
                }
            });
        }

        claimBtn.addEventListener("click", async () => {
            const code = String(inp.value || "").replace(/\D/g, "").slice(0, 6);
            if (code.length !== 6) {
                setStatus("Enter the full 6-digit code from Skycord on PC.", "err");
                return;
            }
            claimBtn.disabled = true;
            setStatus("Connecting to your PC Skycord...", "");
            const body = {
                code,
                deviceId: mobSyncMeta.deviceId,
                deviceName: getMobileDeviceName(),
                platform: PLATFORM
            };
            if (activeUserId) body.userId = activeUserId;
            const res = await nativeHttp(RANKS_API + "/sync/pair-claim", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
                timeoutMs: 9000
            });
            const d = safeJson(res.text, {});
            if (res.ok && d && d.ok && d.userId && d.authToken) {
                saveAuthToken(d.userId, d.authToken, true);
                activeUserId = String(d.userId);
                setStatus("Linked! Syncing folders, plugins & logs...", "ok");
                if (d.sync) {
                    applyCloudSync(d.sync, { force: true, reload: true });
                } else {
                    await pullCloudSync(activeUserId, { force: true, reload: true });
                }
            } else {
                claimBtn.disabled = false;
                if (res.status === 401 || res.status === 404) {
                    setStatus("Deploy the updated server/ranks-worker.js in Cloudflare Workers Dashboard first.", "err");
                } else {
                    setStatus((d && d.error) || ("Invalid or expired code (HTTP " + res.status + ")"), "err");
                }
            }
        });
    }

    function openToolsSheet() {
        if (!toolsSheet) return;
        if (isSkycordPanelOpen() && window.Skycord && window.Skycord.close) window.Skycord.close();
        const willOpen = !toolsSheet.classList.contains("open");
        if (!willOpen) { closeToolsSheet(); return; }

        const grid = toolsSheet.querySelector(".sc-mt-grid");
        grid.replaceChildren();

        const cfg = safeJson(safeGet("skycord_config_v1"), { settings: {} });
        const atOn = !!(cfg && cfg.settings && cfg.settings["auto-translator"] && cfg.settings["auto-translator"].enabled);
        const rpcOn = !!(cfg && cfg.settings && cfg.settings["rich-presence"] && cfg.settings["rich-presence"].rpc && cfg.settings["rich-presence"].rpc.active);
        const linked = activeUserId && isPaired(activeUserId) && !needsPair;

        const mkCard = (title, sub, cls, onClick) => {
            const b = document.createElement("button");
            b.type = "button";
            b.className = "sc-mt-card" + (cls ? " " + cls : "");
            b.innerHTML = `<b>${title}</b><span>${sub}</span>`;
            b.addEventListener("click", () => { closeToolsSheet(); onClick(); });
            return b;
        };

        grid.append(
            mkCard(
                linked ? "PC Cloud Sync · Connected" : "Link PC (Sync Folders & Logs)",
                linked ? "Two-way sync active · Tap to sync now" : "Enter the 6-digit PC code to sync folders, plugins & logs",
                linked ? "on" : "accent",
                () => openSyncWithPcModal()
            ),
            mkCard("Members / Profile", "Slide-over Member List & Info", isRightDrawerOpen() ? "on" : "", () => {
                openNativeDrawer();
            }),
            mkCard("Auto-Translator", atOn ? "Active · Tap for options" : "Off · Languages & Tagalog", atOn ? "on" : "", () => {
                setMobileMode("chat");
                setTimeout(() => {
                    const btn = document.querySelector(".bc-at-chatbtn");
                    if (btn) btn.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
                    else if (window.Skycord && window.Skycord.open) window.Skycord.open("plugins");
                }, 120);
            }),
            mkCard("Rich Presence", rpcOn ? "LIVE · Open Studio" : "Custom Status & GIF RPC", rpcOn ? "on" : "", () => {
                if (!(window.Skycord && window.Skycord.openPluginModal && window.Skycord.openPluginModal("rich-presence"))) {
                    if (window.Skycord && window.Skycord.open) window.Skycord.open("plugins");
                }
            }),
            mkCard("DM Wrapped", "Stats card for current DM", "", () => {
                if (!(window.Skycord && window.Skycord.openPluginModal && window.Skycord.openPluginModal("dm-wrapped"))) {
                    if (window.Skycord && window.Skycord.open) window.Skycord.open("plugins");
                }
            }),
            mkCard("Bookmarks", "Saved messages & notes", "", () => {
                if (!(window.Skycord && window.Skycord.openPluginModal && window.Skycord.openPluginModal("smart-bookmarks"))) {
                    if (window.Skycord && window.Skycord.open) window.Skycord.open("plugins");
                }
            }),
            mkCard("Sky Chess", "Play friends or bots + ELO", "", () => {
                if (!(window.Skycord && window.Skycord.openPluginModal && window.Skycord.openPluginModal("chess"))) {
                    if (window.Skycord && window.Skycord.open) window.Skycord.open("plugins");
                }
            }),
            mkCard("Custom Profile", "Badges, Decos & @Handle", "", () => {
                if (window.Skycord && window.Skycord.open) window.Skycord.open("profile");
            }),
            mkCard("Logs", "Deleted Messages & Friends", "", () => {
                if (window.Skycord && window.Skycord.open) window.Skycord.open("logs");
            }),
            mkCard("Update Plugins", "Pull latest 90 plugins OTA", "", async () => {
                safeSet(META_KEY, "0");
                await idbClear();
                location.reload();
            })
        );

        toolsBg.classList.add("open");
        toolsSheet.classList.add("open");
        syncTabHighlights();
    }

    function mountMobileShell() {
        if (!document.body || document.getElementById("sc-mob-tabbar")) return;

        const inChannel = /^\/channels\/(?:@me\/\d+|\d+\/\d+)/.test(location.pathname || "");
        setMobileMode(inChannel ? "chat" : "browse");

        const bar = document.createElement("nav");
        bar.id = "sc-mob-tabbar";
        bar.setAttribute("aria-label", "Skycord Mobile Navigation");

        const mkTab = (label, svgPath) => {
            const b = document.createElement("button");
            b.type = "button";
            b.className = "sc-mtab";
            b.innerHTML = `<span class="sc-mtab-dot"></span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${svgPath}</svg><span>${label}</span>`;
            return b;
        };

        const bBrowse = mkTab("Main", `<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5.5v-6.5h-5V21H4a1 1 0 0 1-1-1v-9.5Z"/>`);
        const bFriends = mkTab("Friends", `<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>`);
        const bTools = mkTab("Tools", `<path d="M12 3l1.9 4.6L19 9.5l-4.2 3.2 1.3 5L12 15l-4.1 2.7 1.3-5L5 9.5l5.1-1.9L12 3Z"/>`);
        const bSky = mkTab("Skycord", `<path d="M7.2 18.2h9.8a4.2 4.2 0 0 0 .8-8.32A5.6 5.6 0 0 0 7.1 7.6a4.4 4.4 0 0 0 .1 10.6Z" fill="currentColor" stroke="none"/>`);

        tabBtns = { browse: bBrowse, friends: bFriends, tools: bTools, skycord: bSky };

        bBrowse.addEventListener("click", () => {
            closeDiscordSettings();
            if (isSkycordPanelOpen() && window.Skycord && window.Skycord.close) window.Skycord.close();
            setMobileMode("browse");
        });
        bFriends.addEventListener("click", () => { closeDiscordSettings(); openFriendsView(); });
        bTools.addEventListener("click", () => { closeDiscordSettings(); openToolsSheet(); });
        bSky.addEventListener("click", () => {
            closeDiscordSettings();
            closeToolsSheet();
            if (isSkycordPanelOpen()) {
                if (window.Skycord && window.Skycord.close) window.Skycord.close();
            } else if (window.Skycord && window.Skycord.open) {
                window.Skycord.open("plugins");
            }
            setTimeout(syncTabHighlights, 40);
        });

        bar.append(bBrowse, bFriends, bTools, bSky);
        document.body.appendChild(bar);

        drawerBg = document.createElement("button");
        drawerBg.type = "button";
        drawerBg.id = "sc-mob-drawer-close";
        drawerBg.setAttribute("aria-label", "Close Drawer");
        drawerBg.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg><span>Close</span>`;
        drawerBg.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); closeRightDrawer(); });

        toolsBg = document.createElement("div");
        toolsBg.id = "sc-mob-tools-bg";
        toolsBg.addEventListener("click", closeToolsSheet);

        toolsSheet = document.createElement("div");
        toolsSheet.id = "sc-mob-tools";
        toolsSheet.innerHTML = `<div class="sc-mt-hdr"><b>Skycord Quick Tools</b><small>v${MOBILE_VERSION} · ${MOBILE_PLUGINS.length} plugins</small></div><div class="sc-mt-grid"></div>`;
        document.body.append(drawerBg, toolsBg, toolsSheet);

        // Tap outside open right drawer (e.g. dimmed chat area) closes the drawer smoothly without trapping taps inside it
        document.addEventListener("click", e => {
            if (!isRightDrawerOpen()) return;
            const t = e.target;
            if (!t || !t.closest) return;
            if (t.closest('div[class*="membersWrap_"], div[class*="profilePanel_"], aside[class*="profilePanel_"], div[class*="nowPlayingColumn_"], #sc-mob-drawer-close, section[class*="title_"]')) return;
            closeRightDrawer();
        }, true);

        // Keep #skycord-mobile-css ALWAYS winning the CSS cascade after any Skycord theme injects
        window.addEventListener("skycord-themes", () => setTimeout(keepMobileStylesOnTop, 30));

        // Lightweight direct-child observer on Discord's overlay containers so Settings snaps to mobile on Frame 1 (0ms flash!)
        const attachLayerObservers = () => {
            for (const sel of ['[class*="layerContainer_"]', '[class*="layers_"]']) {
                for (const host of document.querySelectorAll(sel)) {
                    if (host.dataset.scMobObs) continue;
                    host.dataset.scMobObs = "1";
                    try {
                        new MutationObserver(() => {
                            syncDiscordSettingsUI();
                            setTimeout(syncDiscordSettingsUI, 60);
                        }).observe(host, { childList: true });
                    } catch { }
                }
            }
        };
        setTimeout(attachLayerObservers, 800);
        setInterval(attachLayerObservers, 6000);

        // Clicking any DM row, channel link, or Friends link inside Main enters Chat view smoothly;
        // clicking Discord's native Member List / User Profile header buttons toggles the slide-over right drawer!
        document.addEventListener("click", e => {
            const t = e.target;
            if (!t || !t.closest) return;

            // Native Member List / User Profile slide-over right drawer toggle in Chat view
            if (currentMode === "chat") {
                const drawerBtn = t.closest(
                    'section[class*="title_"] [aria-label*="Member List" i], ' +
                    'section[class*="title_"] [aria-label*="User Profile" i], ' +
                    'section[class*="title_"] [aria-label*="Lista członków" i], ' +
                    'section[class*="title_"] [aria-label*="Profil użytkownika" i]'
                );
                if (drawerBtn) {
                    const hasPanel = () => !!document.querySelector('div[class*="membersWrap_"], div[class*="profilePanel_"], aside[class*="profilePanel_"], div[class*="nowPlayingColumn_"]');
                    if (isRightDrawerOpen()) {
                        // Close our slide-over drawer cleanly without fighting React state
                        e.preventDefault();
                        e.stopPropagation();
                        closeRightDrawer();
                    } else if (hasPanel()) {
                        // Discord already mounted the panel in DOM -> show it immediately in one tap!
                        e.preventDefault();
                        e.stopPropagation();
                        setRightDrawer(true);
                    } else {
                        // Let Discord mount it, then immediately slide it open
                        setTimeout(() => { if (hasPanel()) setRightDrawer(true); }, 90);
                    }
                    return;
                }
            }

            // Instant trigger when opening Discord Settings via the bottom gear icon
            if (t.closest('[aria-label*="Settings" i], [aria-label*="Ustawienia" i]')) {
                setTimeout(syncDiscordSettingsUI, 70);
                setTimeout(syncDiscordSettingsUI, 240);
            }

            // Inside Mobile Discord Settings Menu: tapping any category smoothly opens its full-screen page
            const setSide = t.closest('[data-sc-mob-set-side="1"]');
            if (setSide && mobSetMode === "menu") {
                if (t.closest('input, textarea, [aria-label*="Clear" i], [class*="destructive"]')) return;
                const item = t.closest('[role="link"], [role="tab"], [role="menuitem"], [role="treeitem"], [tabindex="0"], a, [class*="item_"], [class*="itemContainer"], [class*="accountProfile"], [class*="editProfile"], button');
                if (item && setSide.contains(item)) {
                    const txt = (item.textContent || "").replace(/\s+/g, " ").trim();
                    if (txt && !/^(log\s*out|wyloguj(\s+się)?)$/i.test(txt)) {
                        const label = txt.length > 34 ? txt.split(/\s{2,}|\n/)[0].slice(0, 34) : txt;
                        setTimeout(() => setMobSettingsMode("page", label), 50);
                    }
                }
                return;
            }

            if (currentMode !== "browse") return;
            if (t.closest('nav[class*="guilds_"], .bdf-folder-header, .bdf-ctxmenu, .bdf-modal-backdrop, button')) return;
            if (t.closest('a[href^="/channels/"], .bdf-dm-item, [data-list-item-id^="channels___"], [data-list-item-id^="private-channels-"]')) {
                setTimeout(() => setMobileMode("chat"), 70);
            }
        }, true);

        // Full-screen native Discord-style horizontal swipe:
        // Swipe right ANYWHERE on Chat -> slides smoothly back to DM & Server list (Main)
        // Swipe left ANYWHERE on Main -> slides right back into your open Chat
        let swActive = false, swAxis = "", swKind = "", swX0 = 0, swY0 = 0, swT0 = 0, swEl = null, swDx = 0;
        const SWIPE_BLOCK_SEL = '#skycord-panel, #sc-chess-overlay, .sc-rpc-bg, #sc-mob-sync-bg, #sc-mob-tools, #sc-mob-drawer-close, #bc-at-popover, #bc-ac-popover, #sc-at-modal, .bdf-ctxmenu, .bdf-modal-backdrop, #sc-it-fallback, .sc-qt-bg, .sc-wr-bg, .sc-fh-bg, .sc-bm-bg, .sc-dv-bg, .sc-sb-bg, .sc-ms-bg, div[class*="membersWrap_"], div[class*="profilePanel_"], aside[class*="profilePanel_"], div[class*="searchResultsWrap_"], [role="menu"], input[type="range"], [class*="slider_"], [class*="tabBar_"], .fc-cats';
        const hasHorizontalScrollAncestor = node => {
            let cur = node && node.nodeType === 1 ? node : null;
            for (let i = 0; i < 6 && cur && cur !== document.body; i++) {
                if (cur.tagName === "PRE" || cur.tagName === "CODE") return true;
                try {
                    const ov = getComputedStyle(cur).overflowX;
                    if ((ov === "auto" || ov === "scroll") && cur.scrollWidth > cur.clientWidth + 8) return true;
                } catch { }
                cur = cur.parentElement;
            }
            return false;
        };
        const getSwipeTarget = kind => {
            if (kind === "settings") return mobSetRoot && mobSetRoot.querySelector('[data-sc-mob-set-content="1"]');
            if (currentMode === "chat") {
                return document.querySelector('div[class*="page_"]') || document.querySelector('div[class*="chat_"]');
            }
            return document.querySelector('div[class*="sidebar_"]');
        };
        const clearSwipeStyle = el => {
            if (!el) return;
            el.style.transition = "";
            el.style.transform = "";
            el.style.willChange = "";
        };
        const resetSwipe = animate => {
            const el = swEl;
            swActive = false;
            swAxis = "";
            swKind = "";
            swEl = null;
            swDx = 0;
            if (!el) return;
            if (animate) {
                el.style.transition = "transform 160ms cubic-bezier(.22,1,.36,1)";
                el.style.transform = "translate3d(0px,0,0)";
                setTimeout(() => clearSwipeStyle(el), 175);
            } else {
                clearSwipeStyle(el);
            }
        };

        document.addEventListener("touchstart", e => {
            if (!e.touches || e.touches.length !== 1 || isSkycordPanelOpen() || isAuthRoute() || isRightDrawerOpen()) { swActive = false; return; }
            if (toolsSheet && toolsSheet.classList.contains("open")) { swActive = false; return; }
            const target = e.target;
            if (target && target.closest && target.closest(SWIPE_BLOCK_SEL)) { swActive = false; return; }
            const inMobSetPage = !!(mobSetRoot && mobSetRoot.isConnected && mobSetMode === "page" && target && target.closest && target.closest('[data-sc-mob-set-content="1"]'));
            if (!inMobSetPage && target && target.closest && target.closest('[role="dialog"], [data-sc-mob-settings]')) { swActive = false; return; }
            if (hasHorizontalScrollAncestor(target)) { swActive = false; return; }
            const t = e.touches[0];
            swActive = true;
            swAxis = "";
            swKind = inMobSetPage ? "settings" : "main";
            swX0 = t.clientX;
            swY0 = t.clientY;
            swT0 = Date.now();
            swDx = 0;
            swEl = null;
        }, { passive: true });

        document.addEventListener("touchmove", e => {
            if (!swActive || !e.touches || e.touches.length !== 1) return;
            const t = e.touches[0];
            const dx = t.clientX - swX0;
            const dy = t.clientY - swY0;
            const adx = Math.abs(dx), ady = Math.abs(dy);

            if (!swAxis) {
                if (adx < 12 && ady < 12) return;
                if (ady * 1.15 >= adx) {
                    swAxis = "v";
                    swActive = false;
                    return;
                }
                if ((swKind === "settings" || currentMode === "chat") && dx > 0) {
                    swAxis = "h";
                    swEl = getSwipeTarget(swKind);
                    if (swEl) {
                        swEl.style.transition = "none";
                        swEl.style.willChange = "transform";
                    }
                } else if (swKind === "main" && currentMode === "browse" && dx < 0) {
                    swAxis = "h";
                    swEl = getSwipeTarget(swKind);
                    if (swEl) {
                        swEl.style.transition = "none";
                        swEl.style.willChange = "transform";
                    }
                } else {
                    swAxis = "v";
                    swActive = false;
                    return;
                }
            }

            if (swAxis === "h" && swEl) {
                swDx = dx;
                if (swKind === "settings" || currentMode === "chat") {
                    const clamped = Math.max(0, Math.min(window.innerWidth, dx));
                    swEl.style.transform = `translate3d(${clamped}px,0,0)`;
                } else {
                    const clamped = Math.min(0, Math.max(-window.innerWidth * 0.45, dx * 0.45));
                    swEl.style.transform = `translate3d(${clamped}px,0,0)`;
                }
            }
        }, { passive: true });

        document.addEventListener("touchend", e => {
            if (!swActive) return;
            const wasH = swAxis === "h";
            const kind = swKind;
            const el = swEl;
            const t = (e.changedTouches && e.changedTouches[0]) || null;
            const dx = t ? (t.clientX - swX0) : swDx;
            const dt = Math.max(1, Date.now() - swT0);
            const vel = Math.abs(dx) / dt; // px/ms

            if (!wasH) {
                resetSwipe(false);
                return;
            }

            if (kind === "settings") {
                if (dx > 72 || (dx > 40 && vel > 0.35)) {
                    swActive = false; swAxis = ""; swKind = ""; swEl = null; swDx = 0;
                    clearSwipeStyle(el);
                    setMobSettingsMode("menu", "Settings");
                    return;
                }
                resetSwipe(true);
                return;
            }

            const commitChatToBrowse = currentMode === "chat" && (dx > 72 || (dx > 40 && vel > 0.35));
            const commitBrowseToChat = currentMode === "browse" && (dx < -72 || (dx < -40 && vel > 0.35));

            if (commitChatToBrowse) {
                swActive = false; swAxis = ""; swKind = ""; swEl = null; swDx = 0;
                // Blur keyboard cleanly when sliding back to DM/Server list
                try { if (document.activeElement && typeof document.activeElement.blur === "function") document.activeElement.blur(); } catch { }
                if (document.body) document.body.classList.remove("sc-mob-kb");
                if (el) {
                    el.style.transition = "transform 150ms cubic-bezier(.22,1,.36,1)";
                    el.style.transform = `translate3d(${window.innerWidth}px,0,0)`;
                    setTimeout(() => {
                        setMobileMode("browse");
                        clearSwipeStyle(el);
                    }, 145);
                } else {
                    setMobileMode("browse");
                }
                return;
            }

            if (commitBrowseToChat) {
                swActive = false; swAxis = ""; swKind = ""; swEl = null; swDx = 0;
                clearSwipeStyle(el);
                setMobileMode("chat");
                return;
            }

            resetSwipe(true);
        }, { passive: true });

        document.addEventListener("touchcancel", () => resetSwipe(false), { passive: true });

        // Hide bottom tab bar when virtual keyboard opens
        const isTypingTarget = el => !!(el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.getAttribute("role") === "textbox" || el.isContentEditable));
        document.addEventListener("focusin", e => {
            if (isTypingTarget(e.target) && document.body) {
                document.body.classList.add("sc-mob-kb");
                ensureComposerSendBtn();
            }
        }, true);
        document.addEventListener("input", e => {
            if (e.target && e.target.closest && e.target.closest('form[class*="form_"]')) {
                updateComposerSendState();
            }
        }, true);
        document.addEventListener("focusout", () => {
            setTimeout(() => {
                if (document.body && !isTypingTarget(document.activeElement)) {
                    document.body.classList.remove("sc-mob-kb");
                }
            }, 120);
        }, true);

        // Lightweight UI sync (NO subtree MutationObserver on document.body -> massive FPS win on phones!)
        let lastPanelsH = 58;
        const syncPanelsHeight = () => {
            if (currentMode !== "browse") return;
            const p = document.querySelector('section[class*="panels_"]');
            if (!p) return;
            const h = Math.round(p.getBoundingClientRect().height);
            if (h >= 44 && h <= 220 && h !== lastPanelsH) {
                lastPanelsH = h;
                document.documentElement.style.setProperty("--sc-panels-h", h + "px");
            }
        };
        const refreshMobileChrome = () => {
            if (document.hidden) return;
            keepMobileStylesOnTop();
            syncAuthRoute();
            syncDiscordSettingsUI();
            if (currentMode === "chat") {
                ensureHeaderBackBtn();
                ensureComposerSendBtn();
            } else {
                syncPanelsHeight();
            }
            syncTabHighlights();
        };
        const origPushState = history.pushState;
        history.pushState = function (...a) {
            const ret = origPushState.apply(this, a);
            closeRightDrawer();
            setTimeout(refreshMobileChrome, 90);
            return ret;
        };
        window.addEventListener("popstate", () => { closeRightDrawer(); setTimeout(refreshMobileChrome, 90); });
        setInterval(refreshMobileChrome, 1400);
        setTimeout(refreshMobileChrome, 450);

        syncAuthRoute();
        syncTabHighlights();
        updateToolsBadge();
    }

    // ---------- 0ms Native Asset + IndexedDB OTA Loader for Real Skycord Renderer, Themes & All 90 Plugins ----------
    async function loadAssetCached(relPath, forceNetwork) {
        const clean = String(relPath || "").replace(/\\/g, "/").replace(/^\/+/, "");
        if (!forceNetwork) {
            const rec = await idbGet(clean);
            if (rec && rec.ver === MOBILE_VERSION && typeof rec.text === "string" && rec.text.length > 40) {
                return rec.text;
            }
            const bundled = await nativeReadAsset(clean);
            if (bundled && bundled.length > 40) {
                return bundled;
            }
        }
        const res = await nativeHttp(`${RAW_BASE}/${encodeURI(clean)}`, { timeoutMs: 9000 });
        if (res.ok && res.text && res.text.length > 40) {
            await idbSet(clean, { ver: MOBILE_VERSION, text: res.text, at: Date.now() });
            return res.text;
        }
        // Fallback to bundled copy or any older IndexedDB record if offline
        const bundledFb = await nativeReadAsset(clean);
        if (bundledFb && bundledFb.length > 40) return bundledFb;
        const oldRec = await idbGet(clean);
        return (oldRec && typeof oldRec.text === "string") ? oldRec.text : "";
    }

    function runScript(code, label) {
        if (!code) return false;
        try {
            if (window.Skycord) window.Skycord.__file = label;
            (0, eval)(code + `\n//# sourceURL=skycord-mobile/${label}`);
            return true;
        } catch (e) {
            origConsoleLog.call(console, "[skycord-mobile] load error in " + label + ":", e && e.message || e);
            return false;
        }
    }

    async function bootSkycordMobile() {
        ensureViewport();
        injectMobileStyles();
        if (document.body) mountMobileShell();
        else document.addEventListener("DOMContentLoaded", mountMobileShell, { once: true });

        syncRanks().catch(() => { });
        setInterval(() => { if (!document.hidden) syncRanks().catch(() => { }); }, 180000);

        // One-time migration from legacy v2 localStorage code cache -> IndexedDB + native APK/IPA assets
        const LAST_VER_KEY = "skycord_mobile_ver_v1";
        if (safeGet(LAST_VER_KEY) !== MOBILE_VERSION) {
            safeSet(LAST_VER_KEY, MOBILE_VERSION);
            safeSet(META_KEY, "0");
            try {
                const toRemove = [];
                for (let i = 0; i < localStorage.length; i++) {
                    const k = localStorage.key(i);
                    if (k && k.startsWith(CACHE_PREFIX)) toRemove.push(k);
                }
                for (const k of toRemove) localStorage.removeItem(k);
            } catch { }
            await idbClear();
        }

        const lastSync = Number(safeGet(META_KEY) || 0);
        const au = (window.__skycordInfo && window.__skycordInfo.autoUpdate) || {};
        const auMins = Math.max(5, Number(au.intervalMinutes) || 30);
        const stale = au.enabled !== false && (Date.now() - lastSync) > 1000 * 60 * auMins;

        const rendererCode = await loadAssetCached("data/renderer.js", false);
        if (rendererCode && !window.Skycord) {
            runScript(rendererCode, "renderer.js");
        }

        for (let i = 0; i < 20 && !(window.Skycord && window.Skycord.definePlugin); i++) {
            await new Promise(r => setTimeout(r, 150));
        }
        if (!(window.Skycord && window.Skycord.definePlugin)) return;

        // Load all 90 mobile-compatible plugins in smooth 6-file slices (0ms from bundled APK/IPA assets!)
        const loadedFiles = [];
        for (let i = 0; i < MOBILE_PLUGINS.length; i += 6) {
            const batch = MOBILE_PLUGINS.slice(i, i + 6);
            const codes = await Promise.all(batch.map(f => loadAssetCached("plugins/" + f, false)));
            codes.forEach((code, idx) => {
                if (code && runScript(code, batch[idx])) loadedFiles.push(batch[idx]);
            });
            await new Promise(r => setTimeout(r, 16));
        }

        if (window.Skycord && typeof window.Skycord.__finishScan === "function") {
            try { window.Skycord.__finishScan(loadedFiles, "mobile"); } catch { }
        }

        // Quiet background OTA sync into IndexedDB when stale (never blocks UI or drops frames)
        if (stale) {
            safeSet(META_KEY, String(Date.now()));
            setTimeout(() => {
                (async () => {
                    const targets = [
                        "data/renderer.js",
                        ...BUNDLED_THEMES.map(f => "themes/" + f),
                        ...MOBILE_PLUGINS.map(f => "plugins/" + f)
                    ];
                    for (let i = 0; i < targets.length; i += 4) {
                        if (document.hidden) await new Promise(r => setTimeout(r, 1500));
                        await Promise.all(targets.slice(i, i + 4).map(rel => loadAssetCached(rel, true)));
                        await new Promise(r => setTimeout(r, 60));
                    }
                })().catch(() => { });
            }, 6000);
        }
    }

    if (/discord\.com$/i.test(location.hostname || "")) {
        if (document.readyState === "loading") {
            document.addEventListener("DOMContentLoaded", () => { bootSkycordMobile().catch(() => { }); }, { once: true });
        } else {
            bootSkycordMobile().catch(() => { });
        }
    }
})();
