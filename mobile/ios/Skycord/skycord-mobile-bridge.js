// Skycord Mobile Bridge & Native-Style Shell v2 (Android + iOS WebView)
// Runs inside https://discord.com/app:
// - Native CORS-free HTTP bridge (Kotlin / Swift) replacing Electron loader.js
// - Loads real Skycord renderer.js + mobile-compatible plugins (auto-synced from GitHub)
// - Native mobile UX: full-screen Browse (Servers + Channels/DMs) <-> full-screen Chat,
//   clean 4-tab Bottom Navigation Bar, Quick Tools sheet, header Back button, edge swipe,
//   keyboard-aware layout, and mobile-optimized Skycord Settings panel (zero floating clutter).

(() => {
    if (window.__skycordMobileInit) return;
    window.__skycordMobileInit = true;

    const RANKS_API = "https://beecord-ranks.stxrdy123.workers.dev";
    const RAW_BASE = "https://raw.githubusercontent.com/loy-123/Skycord/main";
    const MOBILE_VERSION = "2.0.0";
    const PLATFORM = /iPhone|iPad|iPod/i.test(navigator.userAgent || "") || !!(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.skycord)
        ? "ios"
        : "android";

    const MOBILE_PLUGINS = [
        "auto-translator.js",
        "read-receipts.js",
        "message-logger.js",
        "custom-profile.js",
        "chess.js",
        "dm-folders.js",
        "quick-delete.js",
        "friendship-notifier.js",
        "media-save-alerts.js",
        "show-usernames.js",
        "full-timestamps.js",
        "clear-urls.js",
        "fix-embeds.js",
        "link-safety.js",
        "no-track.js",
        "no-dm-vc-timeout.js",
        "rich-presence.js",
        "quote-card.js",
        "scroll-tools.js",
        "char-counter.js",
        "accent-color.js",
        "mark-all-read.js",
        "status-switcher.js",
        "custom-css.js"
    ];

    const CFG_KEY = "skycord_mobile_disk_config_v1";
    const FLD_KEY = "skycord_mobile_disk_folders_v1";
    const LOG_KEY = "skycord_mobile_disk_logs_v1";
    const TOK_KEY = "skycord_mobile_auth_tokens_v1";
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

    // ---------- Native CORS-free HTTP Bridge (Android Kotlin + iOS Swift) ----------
    let httpSeq = 0;
    const httpPending = new Map();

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

    // ---------- Auth Tokens & Device HWID ----------
    const authTokens = safeJson(safeGet(TOK_KEY), {});
    const getAuthToken = uid => (uid && authTokens[String(uid)]) || "";
    const saveAuthToken = (uid, tok) => {
        if (!uid || !tok) return;
        authTokens[String(uid)] = String(tok);
        safeSet(TOK_KEY, JSON.stringify(authTokens));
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
    window.__skycordInfo = { version: "Mobile " + MOBILE_VERSION, mobile: true, platform: PLATFORM, safeMode: null };
    window.__skycordDiskConfig = safeJson(safeGet(CFG_KEY), null);
    window.__skycordDiskFolders = safeJson(safeGet(FLD_KEY), null);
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
        const tok = getAuthToken(body.userId);
        if (tok) body.authToken = tok;
        const res = await nativeHttp(RANKS_API + "/profile/save", {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
        });
        const d = safeJson(res.text, {});
        if (res.ok && d && d.ok) {
            if (d.customProfiles) {
                window.__skycordRanks = Object.assign({}, window.__skycordRanks, { customProfiles: d.customProfiles });
                emitEvent("skycord-ranks");
            }
            emitEvent("skycord-profile-save-res", { reqId, ok: true, profile: d.profile || null });
        } else {
            emitEvent("skycord-profile-save-res", { reqId, ok: false, status: res.status, error: (d && d.error) || ("HTTP " + res.status) });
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
            if (bodyObj.userId) { const tok = getAuthToken(bodyObj.userId); if (tok) bodyObj.authToken = tok; }
            opts.headers = { "Content-Type": "application/json" };
            opts.body = JSON.stringify(bodyObj);
        }
        const res = await nativeHttp(RANKS_API + p, opts);
        const data = safeJson(res.text, {});
        emitEvent(eventName, {
            reqId, ok: res.ok && !!(data && data.ok !== false), status: res.status,
            data: data || {}, error: (data && data.error) || (res.ok ? "" : ("HTTP " + res.status))
        });
    }

    async function handleRanksSeen(rawPayload) {
        const info = safeJson(rawPayload, null);
        if (!info || !info.userId) return;
        const body = Object.assign({}, info, {
            hwid: getMobileHwid(),
            version: "Mobile " + MOBILE_VERSION + " (" + PLATFORM + ")",
            authToken: getAuthToken(info.userId) || undefined
        });
        const res = await nativeHttp(RANKS_API + "/seen", {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), timeoutMs: 6000
        });
        const d = safeJson(res.text, {});
        if (d && d.authToken) saveAuthToken(info.userId, d.authToken);
        if (d && (d.ranks || d.users || d.customProfiles)) {
            window.__skycordRanks = Object.assign({}, window.__skycordRanks, d);
            emitEvent("skycord-ranks");
        }
    }

    function dispatchMobileCommand(cmd) {
        try {
            if (cmd.startsWith("cmd:bc:translate:")) { const p = safeJson(cmd.slice(17).trim(), null); if (p) handleTranslate(p); return true; }
            if (cmd.startsWith("cmd:bc:profile-save:")) { const p = safeJson(cmd.slice(20).trim(), null); if (p) handleProfileSave(p); return true; }
            if (cmd.startsWith("cmd:bc:handle-check:")) { const p = safeJson(cmd.slice(20).trim(), null); if (p) handleHandleCheck(p); return true; }
            if (cmd.startsWith("cmd:bc:chess:")) { const p = safeJson(cmd.slice(13).trim(), null); if (p) handleWorkerProxy("skycord-chess-res", "/chess/", p); return true; }
            if (cmd.startsWith("cmd:bc:social:")) { const p = safeJson(cmd.slice(14).trim(), null); if (p) handleWorkerProxy("skycord-social-res", "/social/", p); return true; }
            if (cmd.startsWith("cmd:ranks:seen:")) { handleRanksSeen(cmd.slice(15).trim()); return true; }
            if (cmd.startsWith("cmd:bc:vote:")) { const p = safeJson(cmd.slice(12).trim(), null); if (p) nativeHttp(RANKS_API + "/poll/vote", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(p) }); return true; }
            if (cmd.startsWith("cmd:bc:join:")) { const p = safeJson(cmd.slice(12).trim(), null); if (p) nativeHttp(RANKS_API + "/giveaway/join", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(p) }); return true; }
            if (cmd.startsWith("cmd:save-config:")) { const raw = cmd.slice(16).trim(); const parsed = safeJson(raw, null); if (parsed) { window.__skycordDiskConfig = parsed; safeSet(CFG_KEY, raw); } return true; }
            if (cmd.startsWith("cmd:save-folders:")) { const raw = cmd.slice(17).trim(); const parsed = safeJson(raw, null); if (parsed) { window.__skycordDiskFolders = parsed; safeSet(FLD_KEY, raw); } return true; }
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
    async function syncRanks() {
        const res = await nativeHttp(RANKS_API + "/ranks", { timeoutMs: 6000 });
        if (!res.ok || !res.text || res.text === lastRanksStr) return;
        const data = safeJson(res.text, null);
        if (data && typeof data === "object") {
            lastRanksStr = res.text;
            window.__skycordRanks = Object.assign({}, window.__skycordRanks, data, { server: RANKS_API });
            emitEvent("skycord-ranks");
        }
    }

    // ---------- Native-Style Mobile Shell CSS ----------
    function injectMobileStyles() {
        if (document.getElementById("skycord-mobile-css")) return;
        const st = document.createElement("style");
        st.id = "skycord-mobile-css";
        st.textContent = `
:root {
    --sc-safe-top: env(safe-area-inset-top, 0px);
    --sc-safe-bot: env(safe-area-inset-bottom, 0px);
    --sc-tabbar-h: 56px;
    --custom-app-top-bar-height: 0px !important;
}
html, body {
    overscroll-behavior: none !important;
    -webkit-tap-highlight-color: transparent !important;
    background: #080a0f !important;
    overflow: hidden !important;
}

/* Reserve exact space for top safe-area & bottom native tab bar */
#app-mount {
    position: fixed !important;
    top: var(--sc-safe-top) !important;
    left: 0 !important;
    right: 0 !important;
    bottom: calc(var(--sc-tabbar-h) + var(--sc-safe-bot)) !important;
    height: auto !important;
    width: 100vw !important;
    overflow: hidden !important;
}
body.sc-mob-kb #app-mount {
    bottom: 0px !important;
}

/* Kill Discord's desktop top titlebar completely (fixes Direct Messages/Friends overlapping RPC, Cloud, Inbox, ?) */
div[class*="base_"] > div[class*="bar_"],
div[class*="bar_"][class*="systemBar_"],
div[class*="titleBar_"],
#bc-topbar-plugins-btn,
#sc-rpc-topbar-btn {
    display: none !important;
    height: 0 !important;
    min-height: 0 !important;
    overflow: hidden !important;
}
div[class*="base_"] {
    grid-template-rows: 0px 1fr !important;
}

/* Always hide desktop-only right sidebars on phones */
@media (max-width: 900px) {
    div[class*="membersWrap_"],
    div[class*="nowPlayingColumn_"],
    div[class*="profilePanel_"],
    aside[class*="profilePanel_"] {
        display: none !important;
    }

    /* Clean layout container */
    div[class*="base_"] > div[class*="content_"] {
        display: flex !important;
        width: 100vw !important;
        max-width: 100vw !important;
        height: 100% !important;
        min-height: 0 !important;
        overflow: hidden !important;
    }

    /* ================= MODE 1: BROWSE (Full-screen Servers + Channels/DMs, ZERO chat bleed!) ================= */
    body.sc-mob-browse div[class*="base_"] > div[class*="content_"] > :not([class*="sidebar_"]):not(nav[class*="guilds_"]),
    body.sc-mob-browse div[class*="page_"],
    body.sc-mob-browse div[class*="chat_"],
    body.sc-mob-browse main[class*="chatContent_"],
    body.sc-mob-browse main[class*="container_"],
    body.sc-mob-browse div[class*="sidebarResizeHandle_"] {
        display: none !important;
    }
    body.sc-mob-browse div[class*="sidebar_"] {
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
        background: var(--background-base-lower, #090c12) !important;
        z-index: 2 !important;
        overflow: hidden !important;
    }
    body.sc-mob-browse nav[class*="guilds_"] {
        display: flex !important;
        position: relative !important;
        inset: auto !important;
        top: 0 !important;
        align-self: stretch !important;
        width: 68px !important;
        min-width: 68px !important;
        max-width: 68px !important;
        flex: 0 0 68px !important;
        height: 100% !important;
        box-sizing: border-box !important;
        padding-bottom: 64px !important;
        background: var(--background-base-lowest, #06080d) !important;
        border-right: 1px solid rgba(255,255,255,.06) !important;
    }
    body.sc-mob-browse div[class*="sidebarList_"],
    body.sc-mob-browse div[class*="sidebar_"] > div[class*="container_"],
    body.sc-mob-browse nav[class*="privateChannels_"] {
        display: flex !important;
        flex-direction: column !important;
        justify-content: flex-start !important;
        align-items: stretch !important;
        align-self: stretch !important;
        position: relative !important;
        inset: auto !important;
        top: 0 !important;
        margin-top: 0 !important;
        padding-top: 0 !important;
        flex: 1 1 0% !important;
        width: auto !important;
        min-width: 0 !important;
        min-height: 0 !important;
        max-width: none !important;
        height: 100% !important;
        box-sizing: border-box !important;
        padding-bottom: 64px !important;
        background: var(--background-base-lower, #090c12) !important;
    }
    /* Dock Discord's bottom user/voice bar cleanly at the bottom of Browse view (above our bottom nav) */
    body.sc-mob-browse section[class*="panels_"] {
        position: fixed !important;
        left: 0 !important;
        right: 0 !important;
        bottom: calc(var(--sc-tabbar-h) + var(--sc-safe-bot)) !important;
        width: 100vw !important;
        max-width: 100vw !important;
        border-radius: 0 !important;
        margin: 0 !important;
        padding: 4px 10px !important;
        background: rgba(10, 13, 20, .98) !important;
        border-top: 1px solid rgba(255,255,255,.08) !important;
        z-index: 50 !important;
    }

    /* ================= MODE 2: CHAT / FRIENDS (Full-screen Content, ZERO sidebar clutter!) ================= */
    body.sc-mob-chat div[class*="sidebar_"],
    body.sc-mob-chat nav[class*="guilds_"],
    body.sc-mob-chat div[class*="sidebarList_"],
    body.sc-mob-chat div[class*="sidebarResizeHandle_"],
    body.sc-mob-chat section[class*="panels_"] {
        display: none !important;
    }
    body.sc-mob-chat div[class*="base_"] > div[class*="content_"] > :not([class*="sidebar_"]):not(nav[class*="guilds_"]) {
        display: flex !important;
        flex: 1 1 100% !important;
        width: 100vw !important;
        max-width: 100vw !important;
        min-width: 0 !important;
        height: 100% !important;
    }
    body.sc-mob-chat div[class*="page_"],
    body.sc-mob-chat div[class*="chat_"],
    body.sc-mob-chat main[class*="chatContent_"],
    body.sc-mob-chat main[class*="container_"] {
        width: 100vw !important;
        max-width: 100vw !important;
        min-width: 0 !important;
    }
    /* Make Discord's own Settings modal scrollable & single-column on phones */
    div[class*="standardSidebarView_"] {
        flex-direction: column !important;
    }
    div[class*="standardSidebarView_"] div[class*="sidebarRegion_"] {
        flex: 0 0 auto !important;
        max-height: 40vh !important;
        border-bottom: 1px solid rgba(255,255,255,.08) !important;
    }
    div[class*="standardSidebarView_"] div[class*="contentRegion_"] {
        flex: 1 1 auto !important;
        min-width: 0 !important;
    }

    /* Clean compact chat header: hide squished desktop search input & desktop help/inbox clutter */
    section[class*="title_"] div[class*="search_"],
    header[class*="header_"] div[class*="search_"],
    section[class*="title_"] [aria-label="Help"],
    section[class*="title_"] [aria-label="Inbox"],
    section[class*="title_"] [aria-label*="Member List" i],
    section[class*="title_"] [aria-label*="User Profile" i],
    section[class*="title_"] [aria-label*="Hide User Profile" i],
    section[class*="title_"] [aria-label*="Show User Profile" i] {
        display: none !important;
    }
    section[class*="title_"] [class*="children_"] {
        min-width: 0 !important;
        overflow: hidden !important;
        gap: 6px !important;
    }
    section[class*="title_"] [class*="tabBar_"] {
        overflow-x: auto !important;
        scrollbar-width: none !important;
        flex-wrap: nowrap !important;
    }
    section[class*="title_"] [class*="tabBar_"]::-webkit-scrollbar {
        display: none !important;
    }

    /* Clean spacious mobile message composer (hide desktop Gift / Sticker / App-Launcher clutter) */
    form[class*="form_"] {
        padding-left: 8px !important;
        padding-right: 8px !important;
    }
    form[class*="form_"] [aria-label*="Send a gift" i],
    form[class*="form_"] [aria-label*="Wyślij prezent" i],
    form[class*="form_"] [aria-label*="Open sticker picker" i],
    form[class*="form_"] [aria-label*="Apps" i],
    form[class*="form_"] [class*="appLauncher"] {
        display: none !important;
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
    #skycord-panel .ig-shell {
        grid-template-columns: 1fr !important;
        grid-template-rows: auto 1fr !important;
        height: 100% !important;
    }
    #skycord-panel .ig-side {
        flex-direction: row !important;
        align-items: center !important;
        gap: 6px !important;
        padding: 10px 48px 10px 12px !important;
        border-right: 0 !important;
        border-bottom: 1px solid rgba(255,255,255,.09) !important;
        overflow-x: auto !important;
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
        height: 32px !important;
        padding: 0 11px !important;
        margin: 0 !important;
        flex: none !important;
        font-size: 12.5px !important;
        gap: 6px !important;
    }
    #skycord-panel .ig-content {
        padding: 14px 12px 24px !important;
    }
    #skycord-panel .fc-close {
        top: 10px !important;
        right: 10px !important;
    }
    #skycord-panel .sc-grid {
        grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
        gap: 10px !important;
    }
    #skycord-panel .sc-tile-body {
        height: 82px !important;
    }
    #skycord-panel .fc-top {
        padding-right: 0 !important;
    }

    /* Auto-Translator Popover as sleek mobile bottom sheet */
    #bc-at-popover {
        left: 10px !important;
        right: 10px !important;
        top: auto !important;
        bottom: calc(var(--sc-tabbar-h) + var(--sc-safe-bot) + 10px) !important;
        width: auto !important;
        max-width: none !important;
        max-height: 76vh !important;
        z-index: 97000 !important;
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
body.sc-mob-kb #sc-mob-tabbar {
    display: none !important;
}
.sc-mtab {
    all: unset;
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
.sc-mtab:active {
    transform: scale(.93);
}
.sc-mtab svg {
    width: 21px;
    height: 21px;
    display: block;
}
.sc-mtab.on {
    color: #9dbfea;
    background: rgba(157, 191, 234, .1);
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
.sc-mt-card b {
    font-size: 13px;
    font-weight: 700;
    color: #f3f7fc;
}
.sc-mt-card span {
    font-size: 11px;
    color: #8b99b0;
}
`;
        (document.head || document.documentElement).appendChild(st);
    }

    // ---------- Mobile Shell State & Navigation ----------
    let currentMode = "browse"; // "browse" | "chat"
    let tabBtns = null;
    let toolsSheet = null;
    let toolsBg = null;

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
        tabBtns.browse.classList.toggle("on", !panelOpen && !toolsOpen && currentMode === "browse");
        tabBtns.chat.classList.toggle("on", !panelOpen && !toolsOpen && currentMode === "chat");
        tabBtns.tools.classList.toggle("on", !panelOpen && toolsOpen);
        tabBtns.skycord.classList.toggle("on", panelOpen);
    }

    function setMobileMode(mode) {
        currentMode = mode === "chat" ? "chat" : "browse";
        if (document.body) {
            document.body.classList.toggle("sc-mob-browse", currentMode === "browse");
            document.body.classList.toggle("sc-mob-chat", currentMode === "chat");
        }
        closeToolsSheet();
        syncTabHighlights();
        if (currentMode === "chat") ensureHeaderBackBtn();
    }

    window.__scMobSetMode = setMobileMode;
    window.__scMobHandleBack = () => {
        if (toolsSheet && toolsSheet.classList.contains("open")) { closeToolsSheet(); return true; }
        const atPop = document.getElementById("bc-at-popover");
        if (atPop && atPop.isConnected) { atPop.remove(); return true; }
        if (isSkycordPanelOpen()) {
            if (window.Skycord && typeof window.Skycord.close === "function") window.Skycord.close();
            else { const p = document.getElementById("skycord-panel"); if (p) p.remove(); }
            syncTabHighlights();
            return true;
        }
        if (currentMode === "chat") {
            setMobileMode("browse");
            return true;
        }
        return false;
    };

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

    function openToolsSheet() {
        if (!toolsSheet) return;
        if (isSkycordPanelOpen() && window.Skycord && window.Skycord.close) window.Skycord.close();
        const willOpen = !toolsSheet.classList.contains("open");
        if (!willOpen) { closeToolsSheet(); return; }

        const grid = toolsSheet.querySelector(".sc-mt-grid");
        grid.replaceChildren();

        const cfg = safeJson(safeGet("skycord_config_v1"), { settings: {} });
        const atOn = !!(cfg && cfg.settings && cfg.settings["auto-translator"] && cfg.settings["auto-translator"].enabled);
        const rpcOn = !!(cfg && cfg.settings && cfg.settings["rich-presence"] && cfg.settings["rich-presence"].active);

        const mkCard = (title, sub, active, onClick) => {
            const b = document.createElement("button");
            b.type = "button";
            b.className = "sc-mt-card" + (active ? " on" : "");
            b.innerHTML = `<b>${title}</b><span>${sub}</span>`;
            b.addEventListener("click", () => { closeToolsSheet(); onClick(); });
            return b;
        };

        grid.append(
            mkCard("Auto-Translator", atOn ? "Active · Tap for options" : "Off · Languages & Tagalog", atOn, () => {
                setMobileMode("chat");
                setTimeout(() => {
                    const btn = document.querySelector(".bc-at-chatbtn");
                    if (btn) btn.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
                    else if (window.Skycord && window.Skycord.open) window.Skycord.open("plugins");
                }, 120);
            }),
            mkCard("Rich Presence", rpcOn ? "Active · Open Studio" : "Custom Status & GIF RPC", rpcOn, () => {
                const rpc = window.Skycord && window.Skycord._plugins && window.Skycord._plugins.get && window.Skycord._plugins.get("rich-presence");
                if (rpc && rpc.def && typeof rpc.def.__openStudio === "function") rpc.def.__openStudio();
                else if (window.Skycord && window.Skycord.open) window.Skycord.open("plugins");
            }),
            mkCard("Sky Chess", "Play friends or bots + ELO", false, () => {
                const ch = document.querySelector("[data-sky-chess-btn], #sky-chess-btn");
                if (ch) ch.click();
                else if (window.Skycord && window.Skycord.open) window.Skycord.open("plugins");
            }),
            mkCard("Custom Profile", "Badges, Decos & @Handle", false, () => {
                if (window.Skycord && window.Skycord.open) window.Skycord.open("profile");
            }),
            mkCard("Deleted Logs", "View saved deleted messages", false, () => {
                if (window.Skycord && window.Skycord.open) window.Skycord.open("logs");
            }),
            mkCard("Sync Updates", "Pull latest Skycord plugins", false, () => {
                safeSet(META_KEY, "0");
                for (const f of MOBILE_PLUGINS) { try { localStorage.removeItem(CACHE_PREFIX + "plugins/" + f); } catch { } }
                try { localStorage.removeItem(CACHE_PREFIX + "data/renderer.js"); } catch { }
                location.reload();
            })
        );

        toolsBg.classList.add("open");
        toolsSheet.classList.add("open");
        syncTabHighlights();
    }

    function mountMobileShell() {
        if (!document.body || document.getElementById("sc-mob-tabbar")) return;

        // Pick initial view based on URL: if already inside a specific DM/channel, show Chat; otherwise show Browse
        const inChannel = /^\/channels\/(?:@me\/\d+|\d+\/\d+)/.test(location.pathname || "");
        setMobileMode(inChannel ? "chat" : "browse");

        // Build bottom tab bar
        const bar = document.createElement("nav");
        bar.id = "sc-mob-tabbar";
        bar.setAttribute("aria-label", "Skycord Mobile Navigation");

        const mkTab = (label, svgPath) => {
            const b = document.createElement("button");
            b.type = "button";
            b.className = "sc-mtab";
            b.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${svgPath}</svg><span>${label}</span>`;
            return b;
        };

        const bBrowse = mkTab("Servers", `<rect x="3" y="4" width="5" height="16" rx="1.5"/><path d="M12 6h9M12 12h9M12 18h6"/>`);
        const bChat = mkTab("Chat", `<path d="M21 12a8.5 8.5 0 0 1-8.5 8.5c-1.4 0-2.7-.3-3.9-.9L3 21l1.4-5.1A8.5 8.5 0 1 1 21 12Z"/>`);
        const bTools = mkTab("Tools", `<path d="M12 3l1.9 4.6L19 9.5l-4.2 3.2 1.3 5L12 15l-4.1 2.7 1.3-5L5 9.5l5.1-1.9L12 3Z"/>`);
        const bSky = mkTab("Skycord", `<path d="M7.2 18.2h9.8a4.2 4.2 0 0 0 .8-8.32A5.6 5.6 0 0 0 7.1 7.6a4.4 4.4 0 0 0 .1 10.6Z" fill="currentColor" stroke="none"/>`);

        tabBtns = { browse: bBrowse, chat: bChat, tools: bTools, skycord: bSky };

        bBrowse.addEventListener("click", () => {
            if (isSkycordPanelOpen() && window.Skycord && window.Skycord.close) window.Skycord.close();
            setMobileMode("browse");
        });
        bChat.addEventListener("click", () => {
            if (isSkycordPanelOpen() && window.Skycord && window.Skycord.close) window.Skycord.close();
            setMobileMode("chat");
        });
        bTools.addEventListener("click", () => openToolsSheet());
        bSky.addEventListener("click", () => {
            closeToolsSheet();
            if (isSkycordPanelOpen()) {
                if (window.Skycord && window.Skycord.close) window.Skycord.close();
            } else if (window.Skycord && window.Skycord.open) {
                window.Skycord.open();
            }
            setTimeout(syncTabHighlights, 40);
        });

        bar.append(bBrowse, bChat, bTools, bSky);
        document.body.appendChild(bar);

        // Quick Tools bottom sheet
        toolsBg = document.createElement("div");
        toolsBg.id = "sc-mob-tools-bg";
        toolsBg.addEventListener("click", closeToolsSheet);

        toolsSheet = document.createElement("div");
        toolsSheet.id = "sc-mob-tools";
        toolsSheet.innerHTML = `<div class="sc-mt-hdr"><b>Skycord Quick Tools</b><small>v${MOBILE_VERSION}</small></div><div class="sc-mt-grid"></div>`;
        document.body.append(toolsBg, toolsSheet);

        // Clicking any DM row, channel link, or Friends link inside Browse smoothly enters Chat view!
        document.addEventListener("click", e => {
            if (currentMode !== "browse") return;
            const t = e.target;
            if (!t || !t.closest) return;
            // Tapping a guild icon keeps you in Browse so you can pick a channel in that server
            if (t.closest('nav[class*="guilds_"]')) return;
            if (t.closest('a[href^="/channels/"], .bdf-dm-item, [data-list-item-id^="channels___"], [data-list-item-id^="private-channels-"]')) {
                setTimeout(() => setMobileMode("chat"), 70);
            }
        }, true);

        // Edge swipe right from left edge in Chat -> go back to Servers/DMs; swipe left in Browse -> go to Chat
        let sx = -1, sy = -1;
        document.addEventListener("touchstart", e => {
            if (!e.touches || e.touches.length !== 1 || isSkycordPanelOpen()) { sx = -1; return; }
            const t = e.touches[0];
            if ((currentMode === "chat" && t.clientX < 34) || (currentMode === "browse" && t.clientX > window.innerWidth - 38)) {
                sx = t.clientX;
                sy = t.clientY;
            } else {
                sx = -1;
            }
        }, { passive: true });
        document.addEventListener("touchend", e => {
            if (sx < 0 || !e.changedTouches || !e.changedTouches.length) return;
            const t = e.changedTouches[0];
            const dx = t.clientX - sx, dy = Math.abs(t.clientY - sy);
            sx = -1;
            if (dy > 70) return;
            if (currentMode === "chat" && dx > 60) setMobileMode("browse");
            else if (currentMode === "browse" && dx < -60) setMobileMode("chat");
        }, { passive: true });

        // Hide bottom tab bar when virtual keyboard opens (clean typing!)
        const isTypingTarget = el => !!(el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.getAttribute("role") === "textbox" || el.isContentEditable));
        document.addEventListener("focusin", e => {
            if (isTypingTarget(e.target) && document.body) document.body.classList.add("sc-mob-kb");
        }, true);
        document.addEventListener("focusout", () => {
            setTimeout(() => {
                if (document.body && !isTypingTarget(document.activeElement)) {
                    document.body.classList.remove("sc-mob-kb");
                }
            }, 120);
        }, true);

        // Keep Back button mounted when Discord re-renders the chat header + keep tab highlight synced
        let uiTimer = 0;
        const obs = new MutationObserver(() => {
            if (uiTimer) return;
            uiTimer = setTimeout(() => {
                uiTimer = 0;
                if (currentMode === "chat") ensureHeaderBackBtn();
                syncTabHighlights();
            }, 180);
        });
        obs.observe(document.body, { childList: true, subtree: true });

        syncTabHighlights();
    }

    // ---------- Fetch, Cache & Execute Real Skycord Renderer + Mobile Plugins ----------
    async function fetchTextCached(relPath, forceRefresh) {
        const key = CACHE_PREFIX + relPath;
        const cached = safeGet(key);
        if (cached && !forceRefresh) return cached;
        const res = await nativeHttp(`${RAW_BASE}/${relPath}`, { timeoutMs: 9000 });
        if (res.ok && res.text && res.text.length > 40) {
            safeSet(key, res.text);
            return res.text;
        }
        return cached || "";
    }

    function runScript(code, label) {
        if (!code) return false;
        try {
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

        const lastSync = Number(safeGet(META_KEY) || 0);
        const stale = (Date.now() - lastSync) > 1000 * 60 * 30;

        const rendererCode = await fetchTextCached("data/renderer.js", false);
        if (rendererCode && !window.Skycord) {
            runScript(rendererCode, "renderer.js");
        }

        for (let i = 0; i < 20 && !(window.Skycord && window.Skycord.definePlugin); i++) {
            await new Promise(r => setTimeout(r, 150));
        }
        if (!(window.Skycord && window.Skycord.definePlugin)) return;

        for (let i = 0; i < MOBILE_PLUGINS.length; i += 6) {
            const batch = MOBILE_PLUGINS.slice(i, i + 6);
            const codes = await Promise.all(batch.map(f => fetchTextCached("plugins/" + f, false)));
            codes.forEach((code, idx) => {
                if (code) runScript(code, batch[idx]);
            });
        }

        if (stale) {
            safeSet(META_KEY, String(Date.now()));
            (async () => {
                await fetchTextCached("data/renderer.js", true);
                for (let i = 0; i < MOBILE_PLUGINS.length; i += 4) {
                    await Promise.all(MOBILE_PLUGINS.slice(i, i + 4).map(f => fetchTextCached("plugins/" + f, true)));
                }
            })().catch(() => { });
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
