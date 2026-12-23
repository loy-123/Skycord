// Skycord Mobile Bridge & Runtime (Android + iOS WebView)
// Runs inside https://discord.com/app before Discord finishes booting.
// Replaces Electron's loader.js with a CORS-free native HTTP bridge (Kotlin/Swift),
// injects real Skycord renderer.js + mobile-compatible plugins, and adapts Discord's UI for phones.

(() => {
    if (window.__skycordMobileInit) return;
    window.__skycordMobileInit = true;

    const RANKS_API = "https://beecord-ranks.stxrdy123.workers.dev";
    const RAW_BASE = "https://raw.githubusercontent.com/loy-123/Skycord/main";
    const MOBILE_VERSION = "1.0.0";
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
    const FAB_POS_KEY = "skycord_mobile_fab_pos";

    const safeGet = k => { try { return localStorage.getItem(k); } catch { return null; } };
    const safeSet = (k, v) => { try { localStorage.setItem(k, v); } catch { } };
    const safeJson = (s, fb) => { try { const v = s ? JSON.parse(s) : null; return v !== null && v !== undefined ? v : fb; } catch { return fb; } };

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

        // Android WebView JavascriptInterface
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

        // iOS WKWebView WKScriptMessageHandler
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
                        type: "http",
                        reqId,
                        url: String(url),
                        method,
                        headers,
                        body
                    });
                } catch (e) {
                    clearTimeout(timer);
                    httpPending.delete(reqId);
                    resolve({ ok: false, status: 0, text: "", error: (e && e.message) || "iOS bridge error" });
                }
            });
        }

        // Fallback to standard fetch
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

    // ---------- Auth Tokens per Discord User ----------
    const authTokens = safeJson(safeGet(TOK_KEY), {});
    const getAuthToken = uid => (uid && authTokens[String(uid)]) || "";
    const saveAuthToken = (uid, tok) => {
        if (!uid || !tok) return;
        authTokens[String(uid)] = String(tok);
        safeSet(TOK_KEY, JSON.stringify(authTokens));
    };

    // Stable mobile device HWID (anonymous hash stored in localStorage)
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

    // ---------- Preload Globals Expected by renderer.js & Plugins ----------
    window.__skycordInfo = {
        version: "Mobile " + MOBILE_VERSION,
        mobile: true,
        platform: PLATFORM,
        safeMode: null
    };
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

    // Default Lite mode ON for buttery mobile performance (unless user explicitly changed it)
    if (!safeGet("skycord_lite_mode")) safeSet("skycord_lite_mode", "on");

    const emitEvent = (name, detail) => {
        try { window.dispatchEvent(new CustomEvent(name, { detail })); } catch { }
    };

    // ---------- Skycord Cloud Bridge Handlers (replaces Electron loader.js) ----------
    async function handleTranslate(payload) {
        const reqId = payload && payload.reqId ? String(payload.reqId) : "";
        if (payload && payload.ping) {
            emitEvent("skycord-translate-res", { reqId, ok: true, pong: true });
            return;
        }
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
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body)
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
        const d = safeJson(res.text, {});
        emitEvent("skycord-handle-check-res", Object.assign({ reqId, ok: res.ok, status: res.status }, d));
    }

    async function handleWorkerProxy(eventName, prefix, payload) {
        const reqId = payload && payload.reqId ? String(payload.reqId) : "";
        const p = String((payload && payload.path) || "");
        const method = String((payload && payload.method) || "GET").toUpperCase() === "POST" ? "POST" : "GET";
        if (!p.startsWith(prefix)) {
            emitEvent(eventName, { reqId, ok: false, error: "Invalid path" });
            return;
        }
        const opts = { method, timeoutMs: 7000 };
        if (method === "POST") {
            const bodyObj = Object.assign({}, (payload && payload.body && typeof payload.body === "object") ? payload.body : {});
            if (bodyObj.userId) {
                const tok = getAuthToken(bodyObj.userId);
                if (tok) bodyObj.authToken = tok;
            }
            opts.headers = { "Content-Type": "application/json" };
            opts.body = JSON.stringify(bodyObj);
        }
        const res = await nativeHttp(RANKS_API + p, opts);
        const data = safeJson(res.text, {});
        emitEvent(eventName, {
            reqId,
            ok: res.ok && !!(data && data.ok !== false),
            status: res.status,
            data: data || {},
            error: (data && data.error) || (res.ok ? "" : ("HTTP " + res.status))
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
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            timeoutMs: 6000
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
            if (cmd.startsWith("cmd:bc:translate:")) {
                const p = safeJson(cmd.slice(17).trim(), null);
                if (p) handleTranslate(p);
                return true;
            }
            if (cmd.startsWith("cmd:bc:profile-save:")) {
                const p = safeJson(cmd.slice(20).trim(), null);
                if (p) handleProfileSave(p);
                return true;
            }
            if (cmd.startsWith("cmd:bc:handle-check:")) {
                const p = safeJson(cmd.slice(20).trim(), null);
                if (p) handleHandleCheck(p);
                return true;
            }
            if (cmd.startsWith("cmd:bc:chess:")) {
                const p = safeJson(cmd.slice(13).trim(), null);
                if (p) handleWorkerProxy("skycord-chess-res", "/chess/", p);
                return true;
            }
            if (cmd.startsWith("cmd:bc:social:")) {
                const p = safeJson(cmd.slice(14).trim(), null);
                if (p) handleWorkerProxy("skycord-social-res", "/social/", p);
                return true;
            }
            if (cmd.startsWith("cmd:ranks:seen:")) {
                handleRanksSeen(cmd.slice(15).trim());
                return true;
            }
            if (cmd.startsWith("cmd:bc:vote:")) {
                const p = safeJson(cmd.slice(12).trim(), null);
                if (p) nativeHttp(RANKS_API + "/poll/vote", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(p) });
                return true;
            }
            if (cmd.startsWith("cmd:bc:join:")) {
                const p = safeJson(cmd.slice(12).trim(), null);
                if (p) nativeHttp(RANKS_API + "/giveaway/join", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(p) });
                return true;
            }
            if (cmd.startsWith("cmd:save-config:")) {
                const raw = cmd.slice(16).trim();
                const parsed = safeJson(raw, null);
                if (parsed) {
                    window.__skycordDiskConfig = parsed;
                    safeSet(CFG_KEY, raw);
                }
                return true;
            }
            if (cmd.startsWith("cmd:save-folders:")) {
                const raw = cmd.slice(17).trim();
                const parsed = safeJson(raw, null);
                if (parsed) {
                    window.__skycordDiskFolders = parsed;
                    safeSet(FLD_KEY, raw);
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
                    }
                }
                return true;
            }
            if (cmd.startsWith("cmd:log-remove:")) {
                const p = safeJson(cmd.slice(15).trim(), null);
                if (p && p.id && window.__skycordDiskLogs) {
                    for (const k of ["servers", "dms", "friends"]) {
                        if (Array.isArray(window.__skycordDiskLogs[k])) {
                            window.__skycordDiskLogs[k] = window.__skycordDiskLogs[k].filter(x => String(x && x.id) !== String(p.id));
                        }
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

    // Hook console.log so every [skycord] cmd:... from renderer.js or plugins routes directly to mobile bridge
    const origConsoleLog = console.log;
    console.log = function (...args) {
        if (args.length && typeof args[0] === "string") {
            const m = /^\[skycord(?::[a-zA-Z0-9_-]+)?\]\s*(cmd:[\s\S]+)$/.exec(args[0]);
            if (m && dispatchMobileCommand(m[1])) return;
        }
        return origConsoleLog.apply(this, args);
    };

    // ---------- Sync Ranks from Worker ----------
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

    // ---------- Mobile Responsive CSS & 1-Tap Controls ----------
    function injectMobileStyles() {
        if (document.getElementById("skycord-mobile-css")) return;
        const st = document.createElement("style");
        st.id = "skycord-mobile-css";
        st.textContent = `
:root {
    --sc-safe-top: env(safe-area-inset-top, 0px);
    --sc-safe-bot: env(safe-area-inset-bottom, 0px);
}
html, body {
    overscroll-behavior: none !important;
    -webkit-tap-highlight-color: transparent !important;
}
#app-mount {
    padding-top: var(--sc-safe-top) !important;
    padding-bottom: var(--sc-safe-bot) !important;
    box-sizing: border-box !important;
}

/* Mobile collapsible sidebar on phones (< 840px) */
@media (max-width: 840px) {
    /* Hide guilds + channels sidebar by default until toggled open */
    body:not(.sc-mob-nav-open) nav[class*="guilds_"],
    body:not(.sc-mob-nav-open) div[class*="sidebar_"],
    body:not(.sc-mob-nav-open) div[class*="sidebarList_"] {
        display: none !important;
    }
    body.sc-mob-nav-open nav[class*="guilds_"] {
        position: fixed !important;
        left: 0 !important;
        top: var(--sc-safe-top) !important;
        bottom: var(--sc-safe-bot) !important;
        z-index: 9000 !important;
        box-shadow: 0 0 36px rgba(0,0,0,.78) !important;
    }
    body.sc-mob-nav-open div[class*="sidebar_"] {
        position: fixed !important;
        left: 72px !important;
        top: var(--sc-safe-top) !important;
        bottom: var(--sc-safe-bot) !important;
        width: min(268px, calc(100vw - 84px)) !important;
        z-index: 9000 !important;
        box-shadow: 12px 0 40px rgba(0,0,0,.72) !important;
    }
    div[class*="chat_"], main[class*="chatContent_"] {
        min-width: 100vw !important;
        width: 100vw !important;
    }
    /* Hide right member list on narrow phone screens unless explicitly open */
    div[class*="membersWrap_"] {
        display: none !important;
    }
    /* Fullscreen Skycord panel on mobile */
    #skycord-panel {
        width: 100vw !important;
        height: 100dvh !important;
        max-width: 100vw !important;
        max-height: 100dvh !important;
        border-radius: 0 !important;
        inset: 0 !important;
        transform: none !important;
    }
    #skycord-panel .sc-side {
        width: 100% !important;
        max-height: 52px !important;
        flex-direction: row !important;
        overflow-x: auto !important;
    }
    #bc-at-popover {
        width: min(336px, calc(100vw - 16px)) !important;
        left: 8px !important;
        right: 8px !important;
    }
}

/* Mobile backdrop when sidebar drawer is open */
#sc-mob-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, .55);
    z-index: 8990;
    display: none;
}
body.sc-mob-nav-open #sc-mob-backdrop {
    display: block;
}

/* One-tap floating controls */
#sc-mob-dock {
    position: fixed;
    right: 14px;
    bottom: calc(82px + var(--sc-safe-bot));
    z-index: 98000;
    display: flex;
    flex-direction: column;
    gap: 8px;
    touch-action: none;
}
.sc-mob-fab {
    width: 46px;
    height: 46px;
    border-radius: 15px;
    border: 1px solid rgba(157, 191, 234, .34);
    background: rgba(11, 15, 24, .92);
    color: #eef3fa;
    box-shadow: 0 10px 28px rgba(0, 0, 0, .6), 0 0 18px rgba(157, 191, 234, .22);
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    padding: 0;
    font-family: system-ui, -apple-system, sans-serif;
    transition: transform .12s ease, background .15s ease;
}
.sc-mob-fab:active {
    transform: scale(.92);
}
.sc-mob-fab.nav-btn {
    display: none;
    width: 42px;
    height: 42px;
    border-radius: 13px;
    border-color: rgba(255, 255, 255, .14);
    font-size: 18px;
}
@media (max-width: 840px) {
    .sc-mob-fab.nav-btn {
        display: flex;
    }
}
`;
        (document.head || document.documentElement).appendChild(st);
    }

    function mountMobileControls() {
        if (!document.body || document.getElementById("sc-mob-dock")) return;

        // Drawer backdrop
        const backdrop = document.createElement("div");
        backdrop.id = "sc-mob-backdrop";
        backdrop.addEventListener("click", () => document.body.classList.remove("sc-mob-nav-open"));
        document.body.appendChild(backdrop);

        // Close drawer automatically when user taps a channel link
        document.addEventListener("click", e => {
            if (!document.body.classList.contains("sc-mob-nav-open")) return;
            const a = e.target && e.target.closest && e.target.closest('a[href^="/channels/"]');
            if (a) setTimeout(() => document.body.classList.remove("sc-mob-nav-open"), 90);
        }, true);

        // Edge swipe gesture from left edge to open channels drawer
        let swipeX = -1, swipeY = -1;
        document.addEventListener("touchstart", e => {
            if (!e.touches || e.touches.length !== 1) return;
            const t = e.touches[0];
            if (t.clientX < 26 || document.body.classList.contains("sc-mob-nav-open")) {
                swipeX = t.clientX;
                swipeY = t.clientY;
            } else {
                swipeX = -1;
            }
        }, { passive: true });
        document.addEventListener("touchend", e => {
            if (swipeX < 0 || !e.changedTouches || !e.changedTouches.length) return;
            const t = e.changedTouches[0];
            const dx = t.clientX - swipeX;
            const dy = Math.abs(t.clientY - swipeY);
            swipeX = -1;
            if (dy > 70) return;
            if (dx > 55) document.body.classList.add("sc-mob-nav-open");
            else if (dx < -55) document.body.classList.remove("sc-mob-nav-open");
        }, { passive: true });

        // Floating dock (Sidebar toggle + One-Tap Skycord Cloud button)
        const dock = document.createElement("div");
        dock.id = "sc-mob-dock";

        const savedPos = safeJson(safeGet(FAB_POS_KEY), null);
        if (savedPos && typeof savedPos.x === "number" && typeof savedPos.y === "number") {
            dock.style.left = Math.max(8, Math.min(window.innerWidth - 58, savedPos.x)) + "px";
            dock.style.top = Math.max(48, Math.min(window.innerHeight - 110, savedPos.y)) + "px";
            dock.style.right = "auto";
            dock.style.bottom = "auto";
        }

        const navBtn = document.createElement("button");
        navBtn.type = "button";
        navBtn.className = "sc-mob-fab nav-btn";
        navBtn.title = "Toggle Servers & Channels";
        navBtn.setAttribute("aria-label", "Toggle Servers & Channels");
        navBtn.textContent = "\u2630";
        navBtn.addEventListener("click", () => {
            document.body.classList.toggle("sc-mob-nav-open");
        });

        const skyBtn = document.createElement("button");
        skyBtn.type = "button";
        skyBtn.className = "sc-mob-fab";
        skyBtn.title = "Open Skycord";
        skyBtn.setAttribute("aria-label", "Open Skycord");
        skyBtn.innerHTML = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none"><path d="M7.2 18.2h9.8a4.2 4.2 0 0 0 .8-8.32A5.6 5.6 0 0 0 7.1 7.6a4.4 4.4 0 0 0 .1 10.6Z" fill="#9dbfea"/></svg>`;

        let drag = null, dragged = false;
        dock.addEventListener("pointerdown", e => {
            const r = dock.getBoundingClientRect();
            drag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ol: r.left, ot: r.top };
            dragged = false;
        });
        window.addEventListener("pointermove", e => {
            if (!drag || e.pointerId !== drag.id) return;
            const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
            if (!dragged && Math.hypot(dx, dy) < 8) return;
            dragged = true;
            const nx = Math.max(8, Math.min(window.innerWidth - dock.offsetWidth - 8, drag.ol + dx));
            const ny = Math.max(40, Math.min(window.innerHeight - dock.offsetHeight - 16, drag.ot + dy));
            dock.style.left = nx + "px";
            dock.style.top = ny + "px";
            dock.style.right = "auto";
            dock.style.bottom = "auto";
        });
        window.addEventListener("pointerup", e => {
            if (!drag || e.pointerId !== drag.id) return;
            if (dragged) {
                const r = dock.getBoundingClientRect();
                safeSet(FAB_POS_KEY, JSON.stringify({ x: Math.round(r.left), y: Math.round(r.top) }));
            }
            drag = null;
            setTimeout(() => { dragged = false; }, 60);
        });

        skyBtn.addEventListener("click", () => {
            if (dragged) return;
            if (window.Skycord && typeof window.Skycord.open === "function") {
                window.Skycord.open();
            }
        });

        dock.append(navBtn, skyBtn);
        document.body.appendChild(dock);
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
        injectMobileStyles();
        if (document.body) mountMobileControls();
        else document.addEventListener("DOMContentLoaded", mountMobileControls, { once: true });

        // Sync live ranks right away
        syncRanks().catch(() => { });
        setInterval(() => { if (!document.hidden) syncRanks().catch(() => { }); }, 180000);

        const lastSync = Number(safeGet(META_KEY) || 0);
        const stale = (Date.now() - lastSync) > 1000 * 60 * 30; // refresh cache in background every 30 min

        // 1. Load & execute real Skycord core renderer.js
        const rendererCode = await fetchTextCached("data/renderer.js", false);
        if (rendererCode && !window.Skycord) {
            runScript(rendererCode, "renderer.js");
        }

        // Wait briefly for window.Skycord.definePlugin
        for (let i = 0; i < 20 && !(window.Skycord && window.Skycord.definePlugin); i++) {
            await new Promise(r => setTimeout(r, 150));
        }
        if (!(window.Skycord && window.Skycord.definePlugin)) return;

        // 2. Load mobile-compatible Skycord plugins in parallel batches of 6
        for (let i = 0; i < MOBILE_PLUGINS.length; i += 6) {
            const batch = MOBILE_PLUGINS.slice(i, i + 6);
            const codes = await Promise.all(batch.map(f => fetchTextCached("plugins/" + f, false)));
            codes.forEach((code, idx) => {
                if (code) runScript(code, batch[idx]);
            });
        }

        // 3. Silent background refresh so next open gets any new GitHub pushes automatically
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

    // Boot only on Discord pages
    if (/discord\.com$/i.test(location.hostname || "")) {
        if (document.readyState === "loading") {
            document.addEventListener("DOMContentLoaded", () => { bootSkycordMobile().catch(() => { }); }, { once: true });
        } else {
            bootSkycordMobile().catch(() => { });
        }
    }
})();
