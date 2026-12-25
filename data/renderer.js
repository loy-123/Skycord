// Skycord renderer (core): runs inside Discord's web page.
// It provides the plugin system and the Skycord window.
// Plugins are separate files in %APPDATA%\skycord\plugins\*.js (detected by loader.js).
// Console helpers (Ctrl+Shift+I): Skycord.plugins(), Skycord.status(), Skycord.open(), Skycord.rescan()

(() => {
    if (window.Skycord || window.skycord) return;
    const IPC_NONCE = typeof window.__skycordIpcNonce === "string" ? window.__skycordIpcNonce : "";
    try { delete window.__skycordIpcNonce; } catch { }
    const emitIpc = cmd => { try { console.log((IPC_NONCE ? "[skycord:" + IPC_NONCE + "] " : "[skycord] ") + cmd); } catch { } };
    // never run in Discord's in-game overlay (Skycord HUDs & themes would cover the game you're playing)
    let overlayDisabled = false;
    const isOverlayRuntime = () => {
        if (overlayDisabled) return true;
        try {
            const wname = String(window.name || ""), dtitle = String(document.title || "");
            if (window.__OVERLAY__ === true
                || /(^|\/|\.|_)overlay(\/|$|\?|#|_|\.)/i.test(location.pathname + location.search + location.hash)
                || /overlay/i.test(wname)
                || /discord overlay/i.test(dtitle)
                || document.querySelector("#overlay-mount, .platform-overlay, [class*='overlayBackground']")) {
                overlayDisabled = true;
                return true;
            }
        } catch { }
        return false;
    };
    if (isOverlayRuntime()) return;

    // ---------- config ----------
    const KEY = "skycord_config_v1";
    const LEGACY_KEY = "beecord_config_v1";
    const OLD_KEY = "blxstncord_config_v2";

    function loadConfig() {
        let saved = window.__skycordDiskConfig || null;
        if (!saved) {
            try { saved = JSON.parse(localStorage.getItem(KEY) || "null"); } catch { }
        }
        if (!saved) { try { saved = JSON.parse(localStorage.getItem(LEGACY_KEY) || "null"); } catch { } }
        if (!saved) { try { saved = JSON.parse(localStorage.getItem(OLD_KEY) || "null"); } catch { } }
        if (!saved) {
            let old = {};
            try { old = JSON.parse(localStorage.getItem("fakecord_config") || "{}"); } catch { }
            saved = { enabled: { ...(old.enabled || {}) }, settings: {} };
            if (old.silentTyping === false) saved.enabled.typing = false;
            const v = {};
            if (old.fakeMute !== undefined) v.fakeMute = old.fakeMute;
            if (old.fakeDeafen !== undefined) v.fakeDeafen = old.fakeDeafen;
            if (Object.keys(v).length) saved.settings.voice = v;
            if (Array.isArray(old.badges)) saved.settings.badges = { badges: old.badges };
        }
        const settings = saved.settings || {};
        // themes used to be a plugin ("themes" plugin settings) -> now a core feature with its own list
        let themes = Array.isArray(saved.themes) ? saved.themes
            : (settings.themes && Array.isArray(settings.themes.enabled) ? settings.themes.enabled : []);
        // Celestial ImGui is the default theme: switched on once; Christmas ImGui activates once for the festive season
        const flags = saved.flags && typeof saved.flags === "object" ? saved.flags : {};
        let migrated = false;
        if (!flags.imguiDefault) { themes = [DEFAULT_THEME]; flags.imguiDefault = 1; migrated = true; }
        if (!flags.xmasTheme) {
            if (!themes.length || (themes.length === 1 && themes[0] === DEFAULT_THEME)) themes = [XMAS_THEME];
            flags.xmasTheme = 1;
            migrated = true;
        }
        return { enabled: saved.enabled || {}, settings, themes: themes.filter(x => typeof x === "string"), flags, migrated };
    }
    const DEFAULT_THEME = "file:Celestial ImGui.theme.css";
    const XMAS_THEME = "file:Christmas ImGui.theme.css";
    const config = loadConfig();
    const wasMigrated = !!config.migrated;
    delete config.migrated;
    if (wasMigrated) setTimeout(() => save(), 0);
    const configForLocalStorage = () => {
        try {
            if (config && config.settings && config.settings["encrypt-chat"] && config.settings["encrypt-chat"].password) {
                const clone = Object.assign({}, config, {
                    settings: Object.assign({}, config.settings, {
                        "encrypt-chat": Object.assign({}, config.settings["encrypt-chat"], { password: "" })
                    })
                });
                return JSON.stringify(clone);
            }
            return JSON.stringify(config);
        } catch { return ""; }
    };
    let lsSaveTimer = 0, saveTimer = 0, lsDirty = false, ipcDirty = false;
    const flushSave = () => {
        if (lsSaveTimer) { clearTimeout(lsSaveTimer); lsSaveTimer = 0; }
        if (saveTimer) { clearTimeout(saveTimer); saveTimer = 0; }
        if (!lsDirty && !ipcDirty) return;
        let json = "";
        try { json = JSON.stringify(config); } catch { return; }
        if (lsDirty) {
            lsDirty = false;
            try { const lsJson = configForLocalStorage(); if (lsJson) localStorage.setItem(KEY, lsJson); } catch { }
        }
        if (ipcDirty) {
            ipcDirty = false;
            emitIpc("cmd:save-config:" + json);
        }
    };
    const save = () => {
        lsDirty = true;
        ipcDirty = true;
        if (!lsSaveTimer) {
            lsSaveTimer = setTimeout(() => {
                lsSaveTimer = 0;
                if (!lsDirty) return;
                lsDirty = false;
                try { const lsJson = configForLocalStorage(); if (lsJson) localStorage.setItem(KEY, lsJson); } catch { }
            }, 60);
        }
        clearTimeout(saveTimer);
        saveTimer = setTimeout(() => {
            saveTimer = 0;
            if (!ipcDirty) return;
            ipcDirty = false;
            try { emitIpc("cmd:save-config:" + JSON.stringify(config)); } catch { }
        }, 250);
    };
    try {
        window.addEventListener("beforeunload", flushSave);
        window.addEventListener("pagehide", flushSave);
    } catch { }

    // problems (errors, failures, missing modules) are also kept here for the Status tab
    const problems = [];
    const PROBLEM_RE = /\b(error|errors?:|failed|failure|not found|cannot|could not|couldn't|gave up|exception)\b/i;
    const log = (...a) => {
        const line = a.map(x => typeof x === "string" ? x : JSON.stringify(x)).join(" ");
        if (/^cmd:/.test(line)) { emitIpc(line); return; }
        console.log("[skycord] " + line);
        if (PROBLEM_RE.test(line) && !/errors=0\b|0 load error/.test(line)) {
            problems.push({ t: Date.now(), line: line.slice(0, 400) });
            if (problems.length > 60) problems.shift();
        }
    };
    const INFO = window.__skycordInfo || {};
    const SAFE_MODE = INFO.safeMode || null; // "manual" | "crash" | null
    log("renderer injected" + (SAFE_MODE ? " in SAFE MODE (" + SAFE_MODE + ")" : "") + ", waiting for Discord to finish loading");

    // ---------- motion preference ----------
    // Skycord's own UI animations are short and purposeful. By default we keep them smooth even when the
    // OS "reduce motion" setting is on (that setting otherwise flattens every transition to an instant snap).
    // "on" = always animate Skycord's UI; "system" = obey the OS reduce-motion setting. Stored per device.
    let coreReady = false;
    const MOTION_KEY = "skycord_motion";
    const getMotionPref = () => { try { return localStorage.getItem(MOTION_KEY) === "system" ? "system" : "on"; } catch { return "on"; } };
    function applyMotion(pref) {
        const p = pref || getMotionPref();
        try { localStorage.setItem(MOTION_KEY, p); } catch { }
        try { document.documentElement.setAttribute("data-bc-motion", p === "system" ? "system" : "on"); } catch { }
        if (coreReady) try { syncGlobalXmas(); } catch { }
    }
    // true when Skycord should animate right now (forced on, or the OS isn't asking to reduce motion)
    const motionOK = () => getMotionPref() === "on" || !(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    applyMotion();

    // ---------- adaptive low-spec / Lite mode ----------
    // Auto-enables lighter rendering on low-core / low-RAM machines so Skycord runs smoothly everywhere.
    // "auto" = enable automatically on <=4 CPU threads or <=4 GB RAM; "on" = always Lite; "off" = full effects.
    const LITE_KEY = "skycord_lite_mode";
    const LOW_SPEC_HW = (() => {
        try {
            const cores = Number(navigator.hardwareConcurrency || 0);
            const mem = Number(navigator.deviceMemory || 0);
            return (cores > 0 && cores <= 4) || (mem > 0 && mem <= 4);
        } catch { return false; }
    })();
    const getLitePref = () => {
        try {
            const v = localStorage.getItem(LITE_KEY);
            return v === "on" || v === "off" ? v : "auto";
        } catch { return "auto"; }
    };
    const isLiteMode = () => {
        const p = getLitePref();
        return p === "on" || (p === "auto" && LOW_SPEC_HW);
    };
    function applyLiteMode(pref) {
        const p = pref || getLitePref();
        try { localStorage.setItem(LITE_KEY, p); } catch { }
        try { document.documentElement.setAttribute("data-bc-lite", isLiteMode() ? "on" : "off"); } catch { }
        if (coreReady) {
            try { invalidatePanelCache(); } catch { }
            try { syncGlobalXmas(); } catch { }
        }
    }
    applyLiteMode();

    // ---------- festive Christmas mode (default OFF for max smoothness; toggleable in System) ----------
    const isXmasOn = () => config.flags.xmasUi === true;
    function applyXmasMode(on) {
        if (typeof on === "boolean") { config.flags.xmasUi = on; save(); }
        try { document.documentElement.setAttribute("data-bc-xmas", isXmasOn() ? "on" : "off"); } catch { }
        if (coreReady) {
            try { invalidatePanelCache(); } catch { }
            try { syncGlobalXmas(); } catch { }
        }
    }
    applyXmasMode();

    // ---------- webpack access ----------
    let req = null; // set once Discord has finished loading its modules
    // Discord runs several webpack runtimes on the same chunk list (4 in 2026). Each one calls our
    // chunk's runtime callback with its own require, and only the main app runtime holds the real
    // module cache (stores, dispatcher). Before this fix the last (small, secondary) one was kept,
    // which is why stores and the Flux dispatcher were "not found". Pick the one with the biggest cache.
    function getRequire() {
        const chunk = window.webpackChunkdiscord_app;
        if (!Array.isArray(chunk)) return null;
        const all = [];
        try { chunk.push([[Symbol("skycord")], {}, x => { if (x && x.m) all.push(x); }]); chunk.pop(); } catch { }
        const size = r => { try { return r.c ? Object.keys(r.c).length : 0; } catch { return 0; } };
        all.sort((a, b) => size(b) - size(a));
        if (all[0]) all[0].__bcRuntimes = all.length;
        return all[0] || null;
    }

    // req.m = every module definition (even ones that have not run yet). req.c = only the ones that ran.
    // So we search definitions by source text and load only the few matches.
    const idCache = {};
    let idCacheModCount = 0, idCacheCheckedAt = 0;
    function candidateIds(cacheKey, needles) {
        if (!req || !req.m) return [];
        const now = Date.now();
        if (cacheKey in idCache && idCache[cacheKey].length && now - idCacheCheckedAt < 10000) return idCache[cacheKey];
        const list = Array.isArray(needles) ? needles : [needles];
        const modKeys = Object.keys(req.m);
        idCacheCheckedAt = now;
        if (modKeys.length !== idCacheModCount) {
            for (const k of Object.keys(idCache)) if (idCache[k].length < 80) delete idCache[k];
            idCacheModCount = modKeys.length;
        }
        if (cacheKey in idCache) return idCache[cacheKey];
        const out = [];
        for (const id of modKeys) {
            let s;
            try { s = req.m[id].toString(); } catch { continue; }
            if (list.every(n => s.includes(n))) out.push(id);
        }
        const limited = out.slice(0, 80);
        idCache[cacheKey] = limited;
        return limited;
    }

    function* exportsOf(id) {
        let m;
        const cached = req.c && req.c[id];
        if (cached) m = cached.exports;
        else { try { m = req(id); } catch { return; } }
        if (!m) return;
        yield m;
        let keys = [];
        try { keys = Object.keys(m); } catch { }
        for (const k of keys) {
            let v;
            try { v = m[k]; } catch { continue; }
            yield v;
        }
    }

    function findByProps(needles, ...props) {
        const list = Array.isArray(needles) ? needles : [needles];
        const wanted = props.length ? props : list;
        for (const id of candidateIds("props:" + list.join("|") + ":" + wanted.join(","), list)) {
            for (const e of exportsOf(id)) {
                try {
                    if (e && (typeof e === "object" || typeof e === "function") && wanted.every(p => e[p] !== undefined)) return e;
                } catch { }
            }
        }
    }

    function findByPrototype(needles, name) {
        const list = Array.isArray(needles) ? needles : [needles];
        for (const id of candidateIds("proto:" + list.join("|") + ":" + name, list)) {
            for (const e of exportsOf(id)) {
                try {
                    if (typeof e === "function" && e.prototype && typeof e.prototype[name] === "function") return e;
                } catch { }
            }
        }
    }

    // Source-based search with your own test: loads only modules whose source contains all needles,
    // then returns the first export (or direct property of an export) for which pred(obj) is true.
    function findBy(key, needles, pred) {
        const list = Array.isArray(needles) ? needles : [needles];
        for (const id of candidateIds("by:" + key + ":" + list.join("|"), list)) {
            for (const e of exportsOf(id)) {
                try { if (e && (typeof e === "object" || typeof e === "function") && pred(e)) return e; } catch { }
            }
        }
    }
    // How many module definitions contain all the needles (for diagnostics)
    function countModules(needles) {
        if (!req || !req.m) return -1;
        let n = 0;
        for (const id of Object.keys(req.m)) {
            let s;
            try { s = req.m[id].toString(); } catch { continue; }
            if (needles.every(x => s.includes(x))) n++;
        }
        return n;
    }

    // Search every module that has already run (req.c) for objects matching pred(obj).
    // depth 1 = the module's exports and their direct properties; higher goes deeper (slower).
    function scan(pred, depth, limit) {
        const out = [];
        if (!req || !req.c) return out;
        const seen = new Set();
        const walk = (obj, d) => {
            if (out.length >= limit) return;
            if (!obj || (typeof obj !== "object" && typeof obj !== "function") || obj.nodeType || seen.has(obj)) return;
            seen.add(obj);
            try { if (pred(obj)) { out.push(obj); return; } } catch { }
            if (d <= 0) return;
            let keys = [];
            try { keys = Object.keys(obj); } catch { return; }
            const maxK = Math.min(keys.length, 120);
            for (let ki = 0; ki < maxK; ki++) {
                if (out.length >= limit) return;
                let v;
                try { v = obj[keys[ki]]; } catch { continue; }
                walk(v, d - 1);
            }
        };
        for (const id of Object.keys(req.c)) {
            if (out.length >= limit) break;
            let ex;
            try { ex = req.c[id] && req.c[id].exports; } catch { continue; }
            walk(ex, depth);
        }
        return out;
    }
    const find = (pred, depth = 1) => scan(pred, depth, 1)[0];
    const findAll = (pred, limit = 10, depth = 1) => scan(pred, depth, limit);
    const stats = () => ({
        defined: req && req.m ? Object.keys(req.m).length : -1,
        loaded: req && req.c ? Object.keys(req.c).length : -1,
        runtimes: req ? req.__bcRuntimes || 1 : 0
    });

    // ---------- Flux stores by name (api.stores) ----------
    // Every Discord store answers getName() with its name ("ReadStateStore", "UserStore", ...).
    // One walk over the module cache indexes all of them; later lookups are a Map hit.
    const storeIndex = new Map();
    let storeIndexAt = 0, storeIndexSize = 0;
    function indexStores(force) {
        if (!req || !req.c) return;
        const size = Object.keys(req.c).length;
        if (!force && storeIndex.size > 40 && Date.now() - storeIndexAt < 30000) return;
        if (!force && size === storeIndexSize && Date.now() - storeIndexAt < 60000) return;
        storeIndexAt = Date.now(); storeIndexSize = size;
        const seen = new Set();
        const look = (o, d) => {
            if (!o || (typeof o !== "object" && typeof o !== "function") || seen.has(o) || o.nodeType) return;
            seen.add(o);
            try {
                if (typeof o.getName === "function" && o.constructor && o.constructor !== Object) {
                    const n = o.getName();
                    const storeLike = typeof o.addChangeListener === "function" || typeof o.emitChange === "function" || /Store$/.test(String(n));
                    if (typeof n === "string" && n && storeLike) { if (!storeIndex.has(n)) storeIndex.set(n, o); return; }
                }
            } catch { }
            if (d <= 0) return;
            let ks = []; try { ks = Object.keys(o); } catch { return; }
            for (const k of ks.length > 80 ? ks.slice(0, 80) : ks) { let v; try { v = o[k]; } catch { continue; } look(v, d - 1); }
        };
        for (const id of Object.keys(req.c)) { let ex; try { ex = req.c[id] && req.c[id].exports; } catch { continue; } look(ex, 2); }
    }
    let lastStoreForce = 0;
    function getStore(name) {
        if (!req) return null;
        if (storeIndex.has(name)) return storeIndex.get(name);
        indexStores(false);
        // Only force a full re-walk when new webpack modules actually loaded since the last scan
        if (!storeIndex.has(name) && req.c && Date.now() - lastStoreForce > 8000) {
            lastStoreForce = Date.now();
            if (Object.keys(req.c).length !== storeIndexSize) indexStores(true);
        }
        return storeIndex.get(name) || null;
    }

    // ---------- the Flux dispatcher (api.flux) ----------
    let fluxMain = null;
    function getFluxMain() {
        if (fluxMain) return fluxMain;
        if (!req) return null;
        const isDisp = o => !!o && typeof o.dispatch === "function" && typeof o.subscribe === "function" && typeof o.unsubscribe === "function";
        const probe = c => { const t = "SKYCORD_PROBE_" + Math.random().toString(36).slice(2); let hit = false; const f = () => { hit = true; };
            try { c.subscribe(t, f); c.dispatch({ type: t }); } catch { } try { c.unsubscribe(t, f); } catch { } return hit; };
        // stores keep a reference to the real dispatcher; that is the most reliable way to find it
        for (const n of ["UserStore", "ChannelStore", "GuildStore", "RelationshipStore"]) {
            const s = getStore(n);
            if (!s) continue;
            for (const k of ["_dispatcher", "dispatcher"]) { let d; try { d = s[k]; } catch { } if (isDisp(d) && probe(d)) return (fluxMain = d); }
        }
        let list = [];
        try { list = scan(isDisp, 2, 10); } catch { }
        // the main dispatcher has the action-handler registry
        list.sort((a, b) => (b._actionHandlers ? 1 : 0) - (a._actionHandlers ? 1 : 0));
        fluxMain = list.find(probe) || null;
        return fluxMain;
    }

    // Override obj[name] using a single removable dispatch chain per (obj, name) so hot-reloading
    // plugins cleanly unlinks middle wrappers instead of accumulating permanent pass-through layers.
    const patchChains = new WeakMap();
    function patch(obj, name, make) {
        let byName = patchChains.get(obj);
        if (!byName) { byName = new Map(); patchChains.set(obj, byName); }
        let state = byName.get(name);
        if (!state || obj[name] !== state.dispatcher) {
            const orig = obj[name];
            state = { orig, entries: [], dispatcher: null };
            const dispatcher = function (...args) {
                for (let i = state.entries.length - 1; i >= 0; i--) {
                    const e = state.entries[i];
                    if (e.active) return e.fn.apply(this, args);
                }
                return state.orig.apply(this, args);
            };
            state.dispatcher = dispatcher;
            try { obj[name] = dispatcher; } catch { }
            if (obj[name] !== dispatcher) {
                Object.defineProperty(obj, name, { value: dispatcher, writable: true, configurable: true });
            }
            if (obj[name] !== dispatcher) throw new Error("could not override " + name);
            byName.set(name, state);
        }
        const entry = { active: true, fn: null };
        const next = function (...args) {
            const idx = state.entries.indexOf(entry);
            for (let i = idx - 1; i >= 0; i--) {
                const e = state.entries[i];
                if (e.active) return e.fn.apply(this, args);
            }
            return state.orig.apply(this, args);
        };
        entry.fn = make(next);
        state.entries.push(entry);
        return () => {
            if (!entry.active) return;
            entry.active = false;
            const idx = state.entries.indexOf(entry);
            if (idx >= 0) state.entries.splice(idx, 1);
            if (!state.entries.length) {
                byName.delete(name);
                try { if (obj[name] === state.dispatcher) obj[name] = state.orig; } catch { }
                if (obj[name] === state.dispatcher) {
                    try { Object.defineProperty(obj, name, { value: state.orig, writable: true, configurable: true }); } catch { }
                }
            }
        };
    }

    // ---------- plugin registry ----------
    // Plugin files call Skycord.definePlugin({ id, name, description, author, version, enabledByDefault,
    //   webpack (default true), start(api), stop(api), options(api) }).
    // start() returns false when the Discord module it needs was not found yet (it is retried automatically).
    // Everything registered through api.patch / api.addStyle / api.on / api.cleanup is undone on stop.
    const plugins = new Map(); // id -> record
    const logSources = new Map(); // plugin id -> { title, list(), remove(id), clear() }  (shown in the Logs tab)
    const loadErrors = {};     // file name -> error text
    let pluginsDir = "";
    const lastLogged = {};

    const isRequired = rec => !!(rec && (rec.def.required || rec.id === "custom-profile"));
    const isSeparateTab = rec => !!(rec && (rec.def.separateTab || rec.id === "custom-profile"));
    const listedPlugins = () => [...plugins.values()].filter(p => !isSeparateTab(p));
    const isEnabled = rec => {
        if (isRequired(rec)) return true;
        const v = config.enabled[rec.id];
        return v === undefined ? !!rec.def.enabledByDefault : !!v;
    };

    function runCleanups(rec) {
        while (rec.cleanups.length) {
            const fn = rec.cleanups.pop();
            try { fn(); } catch (e) { log("cleanup error in " + rec.name + ": " + (e && e.message || e)); }
        }
    }

    function makeApi(rec) {
        const id = rec.id;
        return {
            id,
            log: (...a) => log(rec.name + ":", ...a),
            settings: {
                get: (k, d) => { const s = config.settings[id]; return s && k in s ? s[k] : d; },
                set: (k, v) => { (config.settings[id] = config.settings[id] || {})[k] = v; save(); }
            },
            webpack: { findByProps, findByPrototype, findBy, count: countModules, find, findAll, stats },
            // Discord's Flux stores by name, e.g. api.stores.get("ReadStateStore") (null until Discord has loaded)
            stores: { get: getStore, names: () => { indexStores(true); return [...storeIndex.keys()].sort(); } },
            // the real Flux dispatcher; subscriptions are removed automatically when the plugin stops
            flux: {
                get: getFluxMain,
                subscribe(type, fn) {
                    const d = getFluxMain();
                    if (!d) return false;
                    d.subscribe(type, fn);
                    rec.cleanups.push(() => { try { d.unsubscribe(type, fn); } catch { } });
                    return true;
                },
                dispatch(action) { const d = getFluxMain(); return d ? d.dispatch(action) : undefined; }
            },
            // run fn after the page changes (batched per frame); opts: { throttle: ms, interval: ms }
            dom: {
                observe(fn, opts) {
                    const w = addDomWatcher(fn, opts, rec.name);
                    rec.cleanups.push(() => removeDomWatcher(w));
                    return () => removeDomWatcher(w);
                }
            },
            patch(obj, name, make) { const un = patch(obj, name, make); rec.cleanups.push(un); return un; },
            cleanup(fn) { rec.cleanups.push(fn); },
            addStyle(css) {
                const s = h("style", { "data-skycord-plugin": id });
                s.textContent = css;
                (document.head || document.documentElement).append(s);
                rec.cleanups.push(() => s.remove());
                return s;
            },
            on(target, ev, fn, opts) {
                target.addEventListener(ev, fn, opts);
                rec.cleanups.push(() => target.removeEventListener(ev, fn, opts));
            },
            logs: {
                register(src) {
                    logSources.set(id, src);
                    rec.cleanups.push(() => { logSources.delete(id); if (panel && panelView === "logs") refreshPanel(); });
                    if (panel && panelView === "logs") refreshPanel();
                },
                refresh() { if (panel && panelView === "logs") scheduleLogsRefresh(); }
            },
            messages: {
                // fn(msg, ctx) -> msg | false | Promise; ctx = { channelId, messageId, edit }
                onSend(fn, order = 50) {
                    ensureSendPatch();
                    const hk = { fn, order, name: rec.name };
                    sendHooks.push(hk);
                    sendHooks.sort((a, b) => a.order - b.order);
                    rec.cleanups.push(() => { const i = sendHooks.indexOf(hk); if (i >= 0) sendHooks.splice(i, 1); });
                }
            },
            // send a command to loader.js (main process), e.g. api.command("window:top:on")
            command: c => log("cmd:" + c),
            toast: (msg, color, ms) => toast(msg, color, ms),
            ui: { h, toggle, row, note, chips, textarea, input, select, tagList, pairList, confirm: confirmDialog }
        };
    }

    // A plugin whose start() fails is retried with a growing delay (2s, 4s, 8s, then every 15s). Before, it was retried
    // every 0.5s for 6 minutes, and each retry of a module search scans thousands of Discord modules, which could freeze the UI.
    function tryStart(rec, force) {
        if (!isEnabled(rec)) { rec.status = "off"; return; }
        if (rec.status === "ok") return;
        if (rec.def.webpack !== false && !req) { rec.status = "waiting"; return; }
        if (!force && rec.nextTry && Date.now() < rec.nextTry) return;
        runCleanups(rec);
        try {
            const r = rec.def.start(rec.api);
            if (r === false) { runCleanups(rec); rec.status = "NOT FOUND"; }
            else rec.status = "ok";
        } catch (e) {
            runCleanups(rec);
            rec.status = "FAILED: " + (e && e.message || e);
        }
        if (rec.status === "ok") { rec.fails = 0; rec.nextTry = 0; }
        else {
            rec.fails = (rec.fails || 0) + 1;
            rec.nextTry = Date.now() + Math.min(1000 * Math.pow(2, Math.min(rec.fails, 4)), 15000);
            if (typeof ensureRetryLoop === "function") ensureRetryLoop(true);
        }
    }

    function stopPlugin(rec) {
        try { if (rec.status === "ok" && typeof rec.def.stop === "function") rec.def.stop(rec.api); }
        catch (e) { log("stop error in " + rec.name + ": " + (e && e.message || e)); }
        runCleanups(rec);
        rec.status = "off";
    }

    function setEnabled(rec, value) {
        if (isRequired(rec) && !value) {
            toast(rec.name + " is required by Skycord and cannot be disabled", "#e8c478", 2200);
            return;
        }
        config.enabled[rec.id] = !!value;
        save();
        if (value) tryStart(rec, true); else stopPlugin(rec);
        logChanges();
        log("plugin " + rec.name + (value ? " enabled" : " disabled"));
    }

    function definePlugin(def) {
        if (!def || typeof def !== "object" || !def.id || typeof def.start !== "function") {
            throw new Error("definePlugin needs an object with { id, start() }");
        }
        const id = String(def.id);
        const file = (window.Skycord && window.Skycord.__file) || "?";
        const old = plugins.get(id);
        if (old) stopPlugin(old); // same id again = hot reload
        const rec = {
            id, def, file,
            name: String(def.name || id),
            description: String(def.description || ""),
            author: def.author ? String(def.author) : "",
            version: def.version ? String(def.version) : "",
            status: "off",
            cleanups: []
        };
        rec.api = makeApi(rec);
        plugins.set(id, rec);
        delete loadErrors[file];
        tryStart(rec, true);
        logChanges();
        return rec.id;
    }

    function logChanges() {
        for (const p of plugins.values()) {
            const s = p.status;
            if (s === "waiting" || lastLogged[p.id] === s) continue;
            lastLogged[p.id] = s;
            log("plugin " + p.name + ": " + (s === "ok" ? "WORKING" : s === "off" ? "off" : s));
        }
    }

    function logSummary() {
        const list = [...plugins.values()].filter(isEnabled);
        const works = list.filter(p => p.status === "ok").map(p => p.name);
        const broken = list.filter(p => p.status !== "ok").map(p => p.name + " (" + p.status + ")");
        log("PLUGINS WORKING: " + (works.join(", ") || "none"));
        if (broken.length) log("PLUGINS NOT WORKING: " + broken.join(", "));
    }

    let lastSig = "";
    const sig = () => [...plugins.values()].map(r => r.id + ":" + r.status).join("|") + "#" + Object.keys(loadErrors).join(",");
    function refreshIfChanged() {
        const s = sig();
        if (s === lastSig) return;
        lastSig = s;
        if (!panel || !panel.isConnected) return;
        if (panelView === "plugins") {
            let patched = false;
            for (const tile of panel.querySelectorAll(".sc-tile[data-pid]")) {
                const rec = plugins.get(tile.getAttribute("data-pid"));
                if (!rec) continue;
                const on = isEnabled(rec);
                tile.classList.toggle("on", on);
                tile.classList.toggle("ok", rec.status === "ok");
                tile.classList.toggle("wait", rec.status === "waiting");
                tile.classList.toggle("bad", on && rec.status !== "ok" && rec.status !== "waiting");
                const dot = tile.querySelector(".sc-tile-dot");
                if (dot) dot.title = on ? (rec.status === "ok" ? "Running" : rec.status) : "Disabled";
                patched = true;
            }
            if (patched) { updatePluginSummary(); return; }
        }
        if (panelView === "plugins" || panelView === "status" || panelView === "profile") refreshPanel();
        else updateSidebarCounts();
    }

    // ---------- tiny DOM helpers ----------
    function h(tag, attrs, ...kids) {
        const el = document.createElement(tag);
        for (const [k, v] of Object.entries(attrs || {})) {
            if (k === "class") el.className = v;
            else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
            else el.setAttribute(k, v);
        }
        for (const kid of kids.flat()) if (kid != null) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
        return el;
    }

    function toggle(checked, onChange) {
        const el = h("div", { class: "fc-switch" + (checked ? " on" : ""), role: "switch", "aria-checked": String(checked), tabindex: "0" }, h("div", { class: "fc-knob" }));
        el.addEventListener("keydown", e => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); el.click(); } });
        el.addEventListener("click", () => {
            checked = !checked;
            el.classList.toggle("on", checked);
            el.setAttribute("aria-checked", String(checked));
            onChange(checked);
        });
        return el;
    }

    function chips(items, selected, onChange) {
        const wrap = h("div", { class: "fc-chips" });
        for (const it of items) {
            const chip = h("div", { class: "fc-chip" + (selected.includes(it) ? " on" : "") }, String(it).replace(/_/g, " ").toLowerCase());
            chip.addEventListener("click", () => {
                const i = selected.indexOf(it);
                if (i >= 0) selected.splice(i, 1); else selected.push(it);
                chip.classList.toggle("on", selected.includes(it));
                onChange(selected.slice());
            });
            wrap.append(chip);
        }
        return wrap;
    }

    function textarea(value, onInput, placeholder) {
        const el = h("textarea", { class: "fc-textarea", spellcheck: "false", placeholder: placeholder || "" });
        el.value = value || "";
        el.addEventListener("input", () => onInput(el.value));
        el.addEventListener("keydown", e => e.stopPropagation());
        return el;
    }

    const row = (label, control) => h("div", { class: "fc-row" }, h("span", null, label), control);
    const note = text => h("div", { class: "fc-note" }, text);

    // small option controls for plugins
    function input(value, onInput, placeholder, type) {
        const el = h("input", { class: "fc-input", type: type || "text", spellcheck: "false", placeholder: placeholder || "" });
        el.value = value == null ? "" : String(value);
        el.style.cssText = "width:120px;height:32px;padding:0 10px;border-radius:8px;border:1px solid var(--bc-line);background:rgba(0,0,0,.25);color:inherit;font:inherit;outline:none";
        el.addEventListener("input", () => onInput(type === "number" ? Number(el.value) : el.value));
        el.addEventListener("keydown", e => e.stopPropagation());
        return el;
    }
    let activeDropdown = null;
    function closeActiveDropdown() {
        if (activeDropdown) { try { activeDropdown.close(); } catch { } activeDropdown = null; }
    }
    function select(options, value, onChange) {
        ensureStyle();
        let opts = Array.isArray(options) ? options.slice() : [];
        let curVal = value == null ? "" : String(value);
        const labelFor = v => {
            const hit = opts.find(([ov]) => String(ov) === String(v));
            return hit ? String(hit[1]) : (opts[0] ? String(opts[0][1]) : String(v || ""));
        };

        const ns = "http://www.w3.org/2000/svg";
        const mkStrokeSvg = (d, cls) => {
            const s = document.createElementNS(ns, "svg");
            s.setAttribute("viewBox", "0 0 24 24");
            if (cls) s.setAttribute("class", cls);
            const p = document.createElementNS(ns, "path");
            p.setAttribute("d", d);
            s.append(p);
            return s;
        };

        const lbl = h("span", { class: "sc-dd-lbl" }, labelFor(curVal));
        const chev = mkStrokeSvg("M6 9l6 6 6-6", "sc-dd-chev");
        const btnEl = h("button", { type: "button", class: "sc-dd-btn", "aria-haspopup": "listbox", "aria-expanded": "false" }, lbl, chev);
        const wrap = h("div", { class: "sc-dd" }, btnEl);

        let menu = null, onDocDown = null, onDocKey = null, onScroll = null, onResize = null;

        const close = () => {
            if (menu) { menu.remove(); menu = null; }
            wrap.classList.remove("open");
            btnEl.setAttribute("aria-expanded", "false");
            if (onDocDown) { document.removeEventListener("pointerdown", onDocDown, true); onDocDown = null; }
            if (onDocKey) { document.removeEventListener("keydown", onDocKey, true); onDocKey = null; }
            if (onScroll) { window.removeEventListener("scroll", onScroll, true); onScroll = null; }
            if (onResize) { window.removeEventListener("resize", onResize); onResize = null; }
            if (activeDropdown && activeDropdown.wrap === wrap) activeDropdown = null;
        };

        const setVal = (v, fire) => {
            curVal = v == null ? "" : String(v);
            lbl.textContent = labelFor(curVal);
            if (fire && typeof onChange === "function") onChange(curVal);
        };

        const open = () => {
            if (menu) { close(); return; }
            closeActiveDropdown();
            const r = btnEl.getBoundingClientRect();
            const w = Math.min(window.innerWidth - 24, Math.max(r.width, 168));
            const left = Math.max(12, Math.min(window.innerWidth - w - 12, r.left));
            const spaceBelow = window.innerHeight - r.bottom - 12;
            const spaceAbove = r.top - 12;
            const estH = Math.min(280, opts.length * 34 + 14);
            const flip = spaceBelow < Math.min(estH, 160) && spaceAbove > spaceBelow;

            menu = h("div", { class: "sc-dd-menu" + (flip ? " flip" : ""), role: "listbox" });
            menu.style.width = Math.round(w) + "px";
            menu.style.left = Math.round(left) + "px";
            if (flip) {
                menu.style.bottom = Math.round(window.innerHeight - r.top + 6) + "px";
                menu.style.maxHeight = Math.max(110, Math.min(280, spaceAbove - 6)) + "px";
            } else {
                menu.style.top = Math.round(r.bottom + 6) + "px";
                menu.style.maxHeight = Math.max(110, Math.min(280, spaceBelow - 6)) + "px";
            }

            let activeOptEl = null;
            for (const [ov, olabel] of opts) {
                const sv = String(ov);
                if (sv === "-") {
                    menu.append(h("div", { class: "sc-dd-sep" }, String(olabel)));
                    continue;
                }
                const isOn = sv === curVal;
                const optBtn = h("button", { type: "button", class: "sc-dd-opt" + (isOn ? " on" : ""), role: "option", "aria-selected": String(isOn) },
                    h("span", { class: "sc-dd-opt-txt" }, String(olabel)),
                    isOn ? mkStrokeSvg("M20 6L9 17l-5-5", "sc-dd-chk") : null);
                optBtn.addEventListener("click", e => {
                    e.stopPropagation();
                    const changed = sv !== curVal;
                    close();
                    setVal(sv, changed);
                });
                if (isOn) activeOptEl = optBtn;
                menu.append(optBtn);
            }

            document.body.append(menu);
            if (activeOptEl && activeOptEl.scrollIntoView) {
                try { activeOptEl.scrollIntoView({ block: "nearest" }); } catch { }
            }
            wrap.classList.add("open");
            btnEl.setAttribute("aria-expanded", "true");
            activeDropdown = { wrap, close };

            onDocDown = e => {
                if (menu && menu.contains(e.target)) return;
                if (wrap.contains(e.target)) return;
                close();
            };
            onDocKey = e => {
                if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); btnEl.focus(); return; }
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                    const items = menu ? [...menu.querySelectorAll(".sc-dd-opt")] : [];
                    if (!items.length) return;
                    e.preventDefault(); e.stopPropagation();
                    const curIdx = items.indexOf(document.activeElement);
                    const base = curIdx >= 0 ? curIdx : items.findIndex(x => x.classList.contains("on"));
                    const nextIdx = e.key === "ArrowDown"
                        ? (base + 1 + items.length) % items.length
                        : (base - 1 + items.length) % items.length;
                    items[nextIdx].focus();
                }
            };
            onScroll = e => {
                if (menu && e && e.target && (e.target === menu || (menu.contains && menu.contains(e.target)))) return;
                close();
            };
            onResize = () => close();

            document.addEventListener("pointerdown", onDocDown, true);
            document.addEventListener("keydown", onDocKey, true);
            window.addEventListener("scroll", onScroll, { passive: true, capture: true });
            window.addEventListener("resize", onResize, { passive: true });
        };

        btnEl.addEventListener("click", e => { e.stopPropagation(); open(); });
        btnEl.addEventListener("keydown", e => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") {
                e.preventDefault(); e.stopPropagation();
                open();
            }
        });

        Object.defineProperty(wrap, "value", {
            configurable: true,
            get: () => curVal,
            set: v => setVal(v, false)
        });
        wrap.setOptions = (newOpts, newVal) => {
            opts = Array.isArray(newOpts) ? newOpts.slice() : [];
            setVal(newVal !== undefined ? newVal : curVal, false);
        };
        return wrap;
    }

    // Visual 1-click word/tag chip builder (replaces raw multi-line textareas)
    function tagList(valueStr, onChange, placeholder) {
        const parse = s => String(s || "").split(/[\r\n,]+/).map(x => x.trim()).filter(Boolean);
        let items = parse(valueStr);
        const emit = () => { if (typeof onChange === "function") onChange(items.join("\n")); };
        const inEl = h("input", { class: "fc-input", type: "text", placeholder: placeholder || "Type a word and press Enter…", spellcheck: "false" });
        inEl.style.flex = "1";
        inEl.addEventListener("keydown", e => { e.stopPropagation(); if (e.key === "Enter") { e.preventDefault(); addOne(); } });
        const chipsBox = h("div", { class: "sc-tag-chips" });
        const render = () => {
            chipsBox.textContent = "";
            if (!items.length) {
                chipsBox.append(h("span", { class: "sc-tag-empty" }, "None added yet — type above and click Add."));
                return;
            }
            items.forEach((w, idx) => {
                const rm = h("button", { type: "button", class: "sc-tag-x", title: "Remove" }, "×");
                rm.addEventListener("click", () => { items.splice(idx, 1); emit(); render(); });
                chipsBox.append(h("span", { class: "sc-tag-chip" }, h("span", null, w), rm));
            });
        };
        const addOne = () => {
            const v = inEl.value.trim();
            if (!v) return;
            for (const part of parse(v)) {
                if (!items.some(x => x.toLowerCase() === part.toLowerCase())) items.push(part);
            }
            inEl.value = "";
            emit();
            render();
        };
        const addBtn = h("button", { type: "button", class: "fc-btn", style: "height:32px!important;padding:0 12px!important" }, "+ Add");
        addBtn.addEventListener("click", addOne);
        render();
        return h("div", { class: "sc-tag-editor" }, h("div", { class: "sc-tag-bar" }, inEl, addBtn), chipsBox);
    }

    // Visual 1-click key -> value rule builder (replaces raw "a=b" or "a => b" textareas)
    function pairList(pairs, onChange, opts) {
        const o = opts || {};
        let list = Array.isArray(pairs) ? pairs.map(p => [String(p[0] || ""), String(p[1] || "")]) : [];
        const emit = () => { if (typeof onChange === "function") onChange(list.map(p => p.slice())); };
        const leftIn = h("input", { class: "fc-input", type: "text", placeholder: o.leftPlaceholder || "Trigger", spellcheck: "false" });
        leftIn.style.width = o.leftWidth || "140px";
        const rightIn = h("input", { class: "fc-input", type: "text", placeholder: o.rightPlaceholder || "Result", spellcheck: "false" });
        rightIn.style.flex = "1";
        leftIn.addEventListener("keydown", e => { e.stopPropagation(); if (e.key === "Enter") { e.preventDefault(); rightIn.focus(); } });
        rightIn.addEventListener("keydown", e => { e.stopPropagation(); if (e.key === "Enter") { e.preventDefault(); addPair(); } });
        const rowsBox = h("div", { class: "sc-pair-rows" });
        const render = () => {
            rowsBox.textContent = "";
            if (!list.length) {
                rowsBox.append(h("span", { class: "sc-tag-empty" }, o.emptyText || "No rules yet — add one above."));
                return;
            }
            list.forEach(([k, v], idx) => {
                const rm = h("button", { type: "button", class: "sc-tag-x", title: "Remove" }, "×");
                rm.addEventListener("click", () => { list.splice(idx, 1); emit(); render(); });
                rowsBox.append(h("div", { class: "sc-pair-row" },
                    h("code", null, (o.prefix || "") + k),
                    h("span", { class: "sc-pair-arr" }, "→"),
                    h("span", { class: "sc-pair-val" }, v),
                    rm));
            });
        };
        const addPair = () => {
            const k = leftIn.value.trim().replace(o.stripPrefixRe || /^$/, "");
            const v = rightIn.value.trim();
            if (!k || !v) return;
            const i = list.findIndex(p => p[0].toLowerCase() === k.toLowerCase());
            if (i >= 0) list[i][1] = v; else list.unshift([k, v]);
            leftIn.value = ""; rightIn.value = "";
            emit();
            render();
            leftIn.focus();
        };
        const addBtn = h("button", { type: "button", class: "fc-btn", style: "height:32px!important;padding:0 12px!important" }, "+ Add");
        addBtn.addEventListener("click", addPair);
        render();
        return h("div", { class: "sc-pair-editor" }, h("div", { class: "sc-tag-bar" }, leftIn, h("span", { class: "sc-pair-arr" }, "→"), rightIn, addBtn), rowsBox);
    }

    // ---------- confirm dialog (api.ui.confirm) ----------
    function confirmDialog(title, text, okLabel, cancelLabel) {
        ensureStyle();
        return new Promise(resolve => {
            const done = v => { wrap.remove(); document.removeEventListener("keydown", onKey, true); resolve(v); };
            const b = (label, primary, v) => {
                const el = h("button", { type: "button" }, label);
                el.style.cssText = "height:28px;padding:0 14px;border:0;border-radius:4px;font:600 12px var(--ig-font,monospace);cursor:pointer;" +
                    (primary ? "background:var(--ig-accent,#9dbfea);color:#0f1216" : "background:var(--ig-input,#181818);color:var(--ig-feature,#aab1bd);box-shadow:inset 0 0 0 1px var(--ig-input-border,#262626)");
                el.addEventListener("click", () => done(v));
                return el;
            };
            const cancelBtn = b(cancelLabel || "Cancel", false, false);
            const ok = b(okLabel || "Send anyway", true, true);
            const onKey = e => {
                if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(false); }
                else if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); done(document.activeElement !== cancelBtn); }
            };
            const box = h("div", { role: "dialog", "aria-modal": "true" },
                h("div", { style: "height:30px;margin:-14px -14px 12px;padding:0 12px;display:flex;align-items:center;gap:8px;background:rgba(250,250,250,.035);border-bottom:1px solid var(--ig-child-border,#161616);border-radius:8px 8px 0 0;font:600 12.5px var(--ig-font,monospace);color:var(--ig-title,#c8ced8)" },
                    h("i", { style: "width:6px;height:6px;border-radius:2px;background:var(--ig-pink,#f2a9bc);box-shadow:0 0 8px var(--ig-pink,#f2a9bc)" }), title),
                h("div", { style: "font:12px/1.55 var(--ig-font,monospace);color:var(--ig-feature,#aab1bd);white-space:pre-wrap;word-break:break-word" }, text),
                h("div", { style: "display:flex;justify-content:flex-end;gap:7px;margin-top:16px" }, cancelBtn, ok));
            box.style.cssText = "width:min(460px,calc(100vw - 32px));padding:14px;border-radius:8px;background:var(--ig-child,#0f0f0f);border:1px solid var(--ig-border,#202020);box-shadow:0 2px 12px rgba(0,0,0,.3),0 20px 60px rgba(0,0,0,.5);animation:ig-open .25s cubic-bezier(.2,1.2,.4,1) both";
            const wrap = h("div", null, box);
            wrap.style.cssText = "position:fixed;inset:0;z-index:100001;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.55)";
            wrap.addEventListener("mousedown", e => { if (e.target === wrap) done(false); });
            document.addEventListener("keydown", onKey, true);
            document.body.append(wrap);
            ok.focus();
        });
    }

    // ---------- outgoing message hook (api.messages.onSend) ----------
    // One shared hook on fetch + XMLHttpRequest for "send message" (POST /channels/<id>/messages) and
    // "edit message" (PATCH /channels/<id>/messages/<id>). Plugins register fn(msg, ctx) which may change msg
    // (msg.content, msg.flags, msg.allowed_mentions, ...) and return it, return false to cancel the send,
    // or return a Promise of either. Hooks run in ascending `order`.
    const sendHooks = [];
    const MSG_URL = /\/channels\/(\d+)\/messages(?:\/(\d+))?(?:[?#]|$)/;
    let sendPatched = false;

    function msgCtx(method, url) {
        method = String(method || "GET").toUpperCase();
        const m = MSG_URL.exec(String(url || ""));
        if (!m) return null;
        let ctx = null;
        if (method === "POST" && !m[2]) ctx = { method, channelId: m[1], messageId: null, edit: false };
        if (method === "PATCH" && m[2]) ctx = { method, channelId: m[1], messageId: m[2], edit: true };
        if (ctx) {
            // hooks can call ctx.onSent(fn) to get Discord's reply (the created/edited message, with its id)
            ctx.after = [];
            ctx.onSent = fn => { if (typeof fn === "function") ctx.after.push(fn); };
        }
        return ctx;
    }
    function runAfter(ctx, text) {
        if (!ctx || !ctx.after.length) return;
        let msg = null;
        try { msg = typeof text === "string" ? JSON.parse(text) : text; } catch { return; }
        if (!msg || !msg.id) return;
        for (const fn of ctx.after) { try { fn(msg); } catch (e) { log("onSent error: " + (e && e.message || e)); } }
    }
    function decodeBody(body) {
        if (typeof body === "string") { try { const o = JSON.parse(body); return o && typeof o === "object" ? { kind: "json", msg: o } : null; } catch { return null; } }
        if (typeof FormData !== "undefined" && body instanceof FormData && typeof body.get("payload_json") === "string") {
            try { return { kind: "form", msg: JSON.parse(body.get("payload_json")), form: body }; } catch { return null; }
        }
        return null;
    }
    function encodeBody(d) {
        if (d.kind === "json") return JSON.stringify(d.msg);
        d.form.set("payload_json", JSON.stringify(d.msg));
        return d.form;
    }
    // Cancelled messages: Discord retries a send after a network error, so a cancel must
    //  1. answer with an HTTP 400 (not retried), and
    //  2. remember the message nonce, so any retry of the same message is dropped at once.
    // Then the local "failed" copy is removed from the chat (best effort, through Discord's dispatcher).
    const cancelledNonces = new Map(); // nonce -> time
    const CANCEL_BODY = JSON.stringify({ message: "Cancelled by Skycord", code: 0 });
    const getFlux = () => getFluxMain();

    // ---------- one shared DOM watcher for all plugins (api.dom.observe) ----------
    // One observer collects real mutations, marks watchers pending, and runs only pending watchers
    // within a per-frame time budget (stopping completely when Discord is idle).
    const domWatchers = new Set();
    let domQueued = false, domMO = null, domFlushes = 0, deferredFlushTimer = 0, domCursor = 0;
    let cachedSettingsOpen = false;
    const queueDomFlush = () => {
        if (domQueued || document.hidden || !domWatchers.size) return;
        domQueued = true;
        if (typeof requestIdleCallback === "function") {
            requestIdleCallback(domFlush, { timeout: 450 });
        } else {
            setTimeout(domFlush, 32);
        }
    };
    function scheduleDeferredFlush(waitMs) {
        if (deferredFlushTimer) return;
        deferredFlushTimer = setTimeout(() => {
            deferredFlushTimer = 0;
            if (!domQueued && !document.hidden && domWatchers.size) {
                let anyPending = false;
                for (const w of domWatchers) { if (w.pending) { anyPending = true; break; } }
                if (!anyPending) return;
                queueDomFlush();
            }
        }, Math.max(110, waitMs));
    }
    let mobileTouching = false, mobileScrollUntil = 0, desktopScrollUntil = 0, lastSettingsCheckAt = 0;
    if (INFO.mobile) {
        const markMobScroll = () => { mobileScrollUntil = performance.now() + 260; };
        window.addEventListener("touchstart", () => { mobileTouching = true; markMobScroll(); }, { passive: true, capture: true });
        window.addEventListener("touchmove", markMobScroll, { passive: true, capture: true });
        window.addEventListener("touchend", () => { mobileTouching = false; markMobScroll(); }, { passive: true, capture: true });
        window.addEventListener("touchcancel", () => { mobileTouching = false; }, { passive: true, capture: true });
        window.addEventListener("scroll", markMobScroll, { passive: true, capture: true });
    } else {
        let chatScrollOl = null, chatScrollTimer = 0;
        const clearChatScroll = () => {
            if (chatScrollTimer) { clearTimeout(chatScrollTimer); chatScrollTimer = 0; }
            if (chatScrollOl) {
                chatScrollOl.classList.remove("sc-chat-scrolling");
                chatScrollOl = null;
            }
        };
        const markDeskScroll = e => {
            const until = Math.max(desktopScrollUntil, performance.now() + 240);
            desktopScrollUntil = until;
            window.__skycordScrollUntil = until;
            // Suppress chat message :hover / React hover-bar mount churn while actively wheel-scrolling messages
            if (e && e.type === "wheel" && e.target && e.target.closest) {
                const sc = e.target.closest('[class*="messagesWrapper_"] [class*="scroller_"], [class*="chatContent_"] [class*="scroller_"]');
                if (sc) {
                    const ol = (chatScrollOl && chatScrollOl.isConnected) ? chatScrollOl : sc.querySelector('ol[data-list-id="chat-messages"]');
                    if (ol) {
                        if (chatScrollOl !== ol) {
                            clearChatScroll();
                            chatScrollOl = ol;
                            ol.classList.add("sc-chat-scrolling");
                        }
                        if (chatScrollTimer) clearTimeout(chatScrollTimer);
                        chatScrollTimer = setTimeout(clearChatScroll, 110);
                    }
                }
            }
        };
        const markDeskKey = () => { desktopScrollUntil = Math.max(desktopScrollUntil, performance.now() + 200); };
        const markNavQuiet = () => {
            clearChatScroll();
            desktopScrollUntil = Math.max(desktopScrollUntil, performance.now() + 300);
        };
        window.addEventListener("wheel", markDeskScroll, { passive: true, capture: true });
        window.addEventListener("scroll", markDeskScroll, { passive: true, capture: true });
        window.addEventListener("keydown", markDeskKey, { passive: true, capture: true });
        window.addEventListener("pointerdown", markNavQuiet, { passive: true, capture: true });
        window.addEventListener("popstate", markNavQuiet, { passive: true });
    }
    function domFlush(deadline) {
        domQueued = false;
        domFlushes++;
        const list = [...domWatchers];
        const n = list.length;
        if (!n) return;
        const tNow = performance.now();
        // Never run background plugin DOM scans during channel clicks, typing, or active scrolling -> locked high FPS!
        if (INFO.mobile && (mobileTouching || tNow < mobileScrollUntil)) {
            scheduleDeferredFlush(260);
            return;
        }
        if (!INFO.mobile && tNow < desktopScrollUntil) {
            scheduleDeferredFlush(Math.min(300, Math.max(110, Math.ceil(desktopScrollUntil - tNow))));
            return;
        }
        if (deadline && typeof deadline.timeRemaining === "function" && !deadline.didTimeout && deadline.timeRemaining() < 2.5) {
            scheduleDeferredFlush(120);
            return;
        }
        const lite = isLiteMode();
        const panelCovering = !!(panel && panel.isConnected);
        let hasPendingNonCore = false;
        for (let i = 0; i < n; i++) {
            if (list[i].pending && list[i].owner !== "core-ui") { hasPendingNonCore = true; break; }
        }
        if (tNow - lastSettingsCheckAt > 600) {
            lastSettingsCheckAt = tNow;
            cachedSettingsOpen = !panelCovering && hasPendingNonCore
                && !!document.querySelector('[class*="navScroller"], [class*="standardSidebarView"]');
        }
        const settingsOpen = !panelCovering && cachedSettingsOpen;
        const budgetMs = INFO.mobile ? 1.6 : (lite ? 0.45 : 0.6);
        const minFloor = INFO.mobile ? 1600 : (lite ? 1400 : 1100);
        const maxPerSlice = INFO.mobile ? 2 : 2;
        const start = tNow;
        let minWait = Infinity;
        let startIdx = domCursor % n;
        let idx = startIdx;
        let ran = 0;
        for (let step = 0; step < n; step++) {
            idx = (startIdx + step) % n;
            const w = list[idx];
            if (!w.pending) continue;
            const now = performance.now();
            if (ran >= maxPerSlice || (ran > 0 && now - start > budgetMs)) {
                domCursor = idx;
                minWait = Math.min(minWait, lite ? 110 : 72);
                break;
            }
            // While Skycord's own panel or Discord Settings is open, throttle background chat watchers
            // so scrolling and transitions stay locked at high FPS.
            let effThrottle = Math.max(minFloor, w.throttle || 0);
            if ((panelCovering || settingsOpen) && w.owner !== "core-ui") effThrottle = Math.max(effThrottle, panelCovering ? 2500 : 2000);
            if (effThrottle && now - w.last < effThrottle) {
                const rem = effThrottle - (now - w.last);
                if (rem < minWait) minWait = rem;
                continue;
            }
            const tBefore = performance.now();
            runWatcher(w);
            const took = performance.now() - tBefore;
            ran++;
            domCursor = (idx + 1) % n;
            // If a single watcher took >1.5ms, immediately yield so we never stall consecutive frames
            if (took > 1.5) {
                minWait = Math.min(minWait, 72);
                break;
            }
        }
        if (minWait < Infinity && !document.hidden) scheduleDeferredFlush(minWait);
    }
    function runWatcher(w) {
        if (!domWatchers.has(w)) return;
        w.pending = false;
        w.last = performance.now();
        const t0 = w.last;
        try { w.fn(); } catch (e) { w.errors++; if (w.errors <= 3) log("dom watcher error in " + w.owner + ": " + (e && e.message || e)); }
        w.cost += performance.now() - t0; w.runs++;
    }
    // Discord mutates the DOM continuously, so a watcher with no throttle would run on every animation
    // frame (~60/s). Default to 550ms (850ms on low-spec hardware) unless a plugin asks for higher.
    const DEFAULT_DOM_THROTTLE = 1100;
    const isIgnoredDomTarget = t => {
        if (!t) return false;
        if (t.nodeType === 3) return !!(t.parentElement && t.parentElement.closest('[role="textbox"], #skycord-panel, #bdf-folders-container, .bcc-pill, [class*="typing_"], #skycord-clock, #skycord-calltimer, #sc-tel-hud, #sc-net-hud'));
        if (t.nodeType !== 1) return false;
        if (t.isContentEditable || t.hasAttribute("data-slate-string") || t.hasAttribute("data-slate-leaf") || t.hasAttribute("data-slate-node")) return true;
        if (t.id === "skycord-panel" || t.id === "bdf-folders-container" || t.id === "skycord-scrolltools"
            || t.id === "skycord-clock" || t.id === "skycord-calltimer" || t.id === "sc-tel-hud" || t.id === "sc-net-hud"
            || t.classList?.contains("bcc-pill") || t.classList?.contains("bc-rank-badge") || t.classList?.contains("sc-qt-float")
            || t.classList?.contains("bdf-managed-ul") || t.classList?.contains("bdf-frozen-scroller") || t.classList?.contains("bdf-dm-item") || t.classList?.contains("bdf-folder-block")
            || t.classList?.contains("bc-sfa") || t.classList?.contains("bc-sfa-tag") || t.classList?.contains("bc-enc-dec")) return true;
        return !!(t.closest && t.closest('[role="textbox"], #skycord-panel, #bdf-folders-container, ul.bdf-managed-ul, .bdf-frozen-scroller, #bc-at-popover, #bc-ac-popover, #skycord-spotify, #sc-tel-hud, #sc-net-hud, #skycord-clock, #skycord-calltimer, #sc-zen-pill, #sc-macro-pop, .sc-island, .sc-cmdk-backdrop, .sc-dd-menu, .sc-bm-btn, .sc-qt-float, .sc-mc-bar, .sc-real-uname, .bc-sfa, .bc-sfa-tag, .bc-enc-dec, .bc-cd, .bc-motd, .bc-st-host, .skycord-toast, .bsp-card, .bsp-anim-stage, [data-blx-svg], [class*="typing_"], [class*="tooltip_"], [class*="reactions_"], [class*="buttonContainer_"], [class*="slateTextArea_"]'));
    };
    function addDomWatcher(fn, opts, owner) {
        const throttle = opts && opts.throttle != null ? Math.max(0, Number(opts.throttle) || 0) : DEFAULT_DOM_THROTTLE;
        const w = { fn, throttle, last: 0, pending: false, owner: owner || "?", errors: 0, cost: 0, runs: 0 };
        domWatchers.add(w);
        if (!domMO && document.documentElement) {
            domMO = new MutationObserver(recs => {
                if (document.hidden || !domWatchers.size) return;
                if (recs && recs.length && recs.length <= 80) {
                    let dirty = false;
                    for (let i = 0; i < recs.length; i++) {
                        if (!isIgnoredDomTarget(recs[i].target)) { dirty = true; break; }
                    }
                    if (!dirty) return;
                }
                for (const item of domWatchers) item.pending = true;
                queueDomFlush();
            });
            domMO.observe(document.documentElement, { childList: true, subtree: true });
            document.addEventListener("visibilitychange", () => {
                if (document.hidden) {
                    if (deferredFlushTimer) { clearTimeout(deferredFlushTimer); deferredFlushTimer = 0; }
                    return;
                }
                if (domWatchers.size) {
                    for (const item of domWatchers) item.pending = true;
                    queueDomFlush();
                }
            });
        }
        if (opts && opts.interval) w.timer = setInterval(() => { if (!document.hidden) runWatcher(w); }, Math.max(400, opts.interval));
        runWatcher(w);
        return w;
    }
    function removeDomWatcher(w) { if (w) w.pending = false; domWatchers.delete(w); if (w && w.timer) clearInterval(w.timer); }
    function removeLocalMessage(channelId, nonce) {
        if (!channelId || !nonce) return;
        setTimeout(() => {
            try {
                const f = getFlux();
                if (f) f.dispatch({ type: "MESSAGE_DELETE", id: String(nonce), channelId: String(channelId), mlDeleted: true, skycord: true });
            } catch (e) { log("could not remove cancelled message: " + (e && e.message || e)); }
        }, 350);
    }
    function runSendHooks(body, ctx) {
        const d = decodeBody(body);
        if (!d) return body;
        const nonce = d.msg && d.msg.nonce ? String(d.msg.nonce) : null;
        if (cancelledNonces.size) {
            const now = Date.now();
            for (const [n, t] of cancelledNonces) if (now - t > 30 * 60 * 1000) cancelledNonces.delete(n);
            if (nonce && cancelledNonces.has(nonce)) { removeLocalMessage(ctx.channelId, nonce); return false; }
        }
        ctx.originalContent = typeof d.msg.content === "string" ? d.msg.content : "";
        let beforeJson = "";
        try { beforeJson = JSON.stringify(d.msg); } catch { }
        let modified = false;
        const step = idx => {
            for (let i = idx; i < sendHooks.length; i++) {
                const hk = sendHooks[i];
                let r;
                try { r = hk.fn(d.msg, ctx); }
                catch (e) { log("send hook error in " + hk.name + ": " + (e && e.message || e)); continue; }
                if (r && typeof r.then === "function") {
                    return r.then(resolved => {
                        if (resolved === false) {
                            log(hk.name + " cancelled a message");
                            if (nonce) { cancelledNonces.set(nonce, Date.now()); if (!ctx.edit) removeLocalMessage(ctx.channelId, nonce); }
                            return false;
                        }
                        if (resolved && typeof resolved === "object") { d.msg = resolved; modified = true; }
                        return step(i + 1);
                    }, e => {
                        log("send hook error in " + hk.name + ": " + (e && e.message || e));
                        return step(i + 1);
                    });
                }
                if (r === false) {
                    log(hk.name + " cancelled a message");
                    if (nonce) { cancelledNonces.set(nonce, Date.now()); if (!ctx.edit) removeLocalMessage(ctx.channelId, nonce); }
                    return false;
                }
                if (r && typeof r === "object") { d.msg = r; modified = true; }
            }
            if (!modified) {
                try { if (JSON.stringify(d.msg) === beforeJson) return body; } catch { if (d.msg.content === ctx.originalContent) return body; }
            }
            return encodeBody(d);
        };
        return step(0);
    }
    // finish a not-yet-sent XHR with a local "400 Cancelled" answer (Discord does not retry 4xx)
    function failXhr(xhr) {
        const def = (k, v) => { try { Object.defineProperty(xhr, k, { configurable: true, get: () => v }); } catch { } };
        def("readyState", 4); def("status", 400); def("statusText", "Bad Request");
        def("responseText", CANCEL_BODY); def("response", xhr.responseType === "json" ? JSON.parse(CANCEL_BODY) : CANCEL_BODY);
        try { xhr.getAllResponseHeaders = () => "content-type: application/json\r\n"; xhr.getResponseHeader = h => /content-type/i.test(h) ? "application/json" : null; } catch { }
        setTimeout(() => { for (const ev of ["readystatechange", "load", "loadend"]) { try { xhr.dispatchEvent(new ProgressEvent(ev)); } catch { } } }, 0);
    }
    function ensureSendPatch() {
        if (sendPatched) return;
        sendPatched = true;
        patch(window, "fetch", of => function (input, init) {
            let ctx = null;
            const isReq = typeof Request !== "undefined" && input instanceof Request;
            try {
                if (sendHooks.length) {
                    const hasBody = (init && init.body != null) || isReq;
                    if (hasBody) ctx = msgCtx((init && init.method) || (input && input.method), typeof input === "string" ? input : (input && input.url) || String(input));
                }
            } catch { }
            if (!ctx) return of.call(this, input, init);
            const runWithBody = rawBody => {
                if (rawBody == null) return of.call(this, input, init);
                const r = runSendHooks(rawBody, ctx);
                const sendFinal = finalBody => {
                    if (finalBody === false) return new Response(CANCEL_BODY, { status: 400, statusText: "Bad Request", headers: { "content-type": "application/json" } });
                    let p;
                    if (isReq && (!init || init.body == null)) {
                        p = finalBody === rawBody ? of.call(this, input, init) : of.call(this, new Request(input, Object.assign({}, init || {}, { body: finalBody })));
                    } else {
                        p = of.call(this, input, finalBody === rawBody ? init : Object.assign({}, init, { body: finalBody }));
                    }
                    return p.then(res => {
                        if (ctx.after.length && res && res.ok) res.clone().text().then(t => runAfter(ctx, t), () => { });
                        return res;
                    });
                };
                if (r && typeof r.then === "function") return r.then(sendFinal);
                if (r === false) return Promise.resolve(sendFinal(false));
                return sendFinal(r);
            };
            if (init && init.body != null) return runWithBody(init.body);
            if (isReq) {
                return input.clone().text().then(txt => runWithBody(txt), () => of.call(this, input, init));
            }
            return of.call(this, input, init);
        });
        patch(XMLHttpRequest.prototype, "open", xo => function (method, url, ...rest) {
            this.__bcAborted = false;
            try { this.__bcSend = msgCtx(method, url); } catch { this.__bcSend = null; }
            return xo.call(this, method, url, ...rest);
        });
        patch(XMLHttpRequest.prototype, "abort", xa => function (...rest) {
            this.__bcAborted = true;
            return xa.apply(this, rest);
        });
        patch(XMLHttpRequest.prototype, "send", xs => function (body) {
            const ctx = this.__bcSend;
            if (!ctx || !sendHooks.length || body == null) return xs.call(this, body);
            const xhr = this;
            const attachAfter = () => {
                if (!ctx.after.length) return;
                xhr.addEventListener("load", () => {
                    if (xhr.status < 200 || xhr.status >= 300) return;
                    try { runAfter(ctx, xhr.responseType === "json" ? xhr.response : xhr.responseText); } catch { }
                });
            };
            let r;
            try { r = runSendHooks(body, ctx); } catch { return xs.call(xhr, body); }
            if (r && typeof r.then === "function") {
                r.then(b => {
                    if (xhr.__bcAborted) return;
                    if (b === false) failXhr(xhr);
                    else { attachAfter(); xs.call(xhr, b); }
                }, () => { if (!xhr.__bcAborted) xs.call(xhr, body); });
            } else {
                if (xhr.__bcAborted) return;
                if (r === false) failXhr(xhr);
                else { attachAfter(); xs.call(xhr, r); }
            }
        });
        log("message send hook installed");
    }


    // ---------- settings panel ----------
    const CSS = `
    #skycord-panel{--bc-accent:#5865f2;--bc-line:rgba(255,255,255,.08);--bc-surface:rgba(255,255,255,.035);--bc-surface-2:rgba(255,255,255,.07);--bc-inset:rgba(0,0,0,.3);
        --bc-dim:var(--text-muted,#949ba4);--bc-text:var(--text-default,var(--text-normal,#dbdee1));--bc-head:var(--header-primary,#f2f3f5);
        position:fixed;top:0;right:0;bottom:0;z-index:99990;overflow-y:auto;padding:64px 40px 72px;box-sizing:border-box;
        background:var(--background-base-low,var(--background-primary,#313338));color:var(--bc-text);scrollbar-width:thin;
        font-family:var(--font-primary,"gg sans","Noto Sans",sans-serif);font-size:14px;line-height:1.4}
    #skycord-panel[data-light]{--bc-line:rgba(0,0,0,.1);--bc-surface:rgba(0,0,0,.03);--bc-surface-2:rgba(0,0,0,.06);--bc-inset:rgba(0,0,0,.05)}
    #skycord-panel *{box-sizing:border-box}
    #skycord-panel button{all:unset;box-sizing:border-box;cursor:pointer}
    #skycord-panel :focus-visible{outline:2px solid var(--bc-accent);outline-offset:2px}
    #skycord-panel .fc-wrap{max-width:720px;margin:0 auto}
    #skycord-panel .fc-close{position:fixed;top:22px;right:30px;width:36px;height:36px;border-radius:50%;display:flex;align-items:center;justify-content:center;
        color:var(--bc-dim);border:2px solid var(--bc-line);transition:color .15s,background .15s}
    #skycord-panel .fc-close:hover{color:var(--bc-head);background:var(--bc-surface-2)}
    #skycord-panel svg{width:18px;height:18px;fill:currentColor;flex:none}

    /* plugins page */
    #skycord-panel .fc-top h1{margin:0;font:800 30px/1.1 var(--font-display,var(--font-primary,sans-serif));letter-spacing:-.025em;color:var(--bc-head)}
    #skycord-panel .fc-sub{margin:6px 0 22px;color:var(--bc-dim);font-size:14px}
    #skycord-panel .fc-toolbar{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
    #skycord-panel .fc-searchwrap{position:relative;flex:1 1 220px;color:var(--bc-dim)}
    #skycord-panel .fc-searchwrap svg{position:absolute;left:13px;top:11px}
    #skycord-panel .fc-search{width:100%;height:40px;padding:0 14px 0 40px;border-radius:10px;border:1px solid var(--bc-line);background:var(--bc-surface);
        color:var(--bc-text);font:inherit;outline:none;transition:border-color .15s,box-shadow .15s}
    #skycord-panel .fc-search:focus{border-color:var(--bc-accent);box-shadow:0 0 0 3px rgba(88,101,242,.28)}
    #skycord-panel .fc-btn{display:inline-flex;align-items:center;gap:8px;height:40px;padding:0 16px;border-radius:10px;font-weight:600;
        background:var(--bc-accent);color:#fff;transition:filter .15s,background .15s}
    #skycord-panel .fc-btn:hover{filter:brightness(1.12)}
    #skycord-panel .fc-btn.sec{background:var(--bc-surface-2);color:var(--bc-text)}
    #skycord-panel .fc-btn.sec:hover{filter:none;background:var(--bc-line);color:var(--bc-head)}
    #skycord-panel .fc-path{display:flex;align-items:center;gap:8px;margin:12px 0 22px;color:var(--bc-dim);font:12px Consolas,monospace;word-break:break-all}
    #skycord-panel .fc-list{border:1px solid var(--bc-line);border-radius:14px;overflow:hidden;background:var(--bc-surface)}
    #skycord-panel .fc-item{padding:16px 18px 14px;border-top:1px solid var(--bc-line);transition:background .15s}
    #skycord-panel .fc-item:first-child{border-top:0}
    #skycord-panel .fc-item:hover{background:var(--bc-surface)}
    #skycord-panel .fc-item.fc-err{box-shadow:inset 3px 0 0 #f23f42}
    #skycord-panel .fc-head{display:flex;align-items:flex-start;gap:14px}
    #skycord-panel .fc-tile{flex:none;width:44px;height:44px;border-radius:12px;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:16px;
        letter-spacing:-.02em;background:hsl(var(--h,235) 55% 50% / .2);color:hsl(var(--h,235) 85% 74%)}
    #skycord-panel .fc-tile.bad{background:rgba(242,63,66,.18);color:#f87578}
    #skycord-panel .fc-title{flex:1;min-width:0}
    #skycord-panel .fc-line{display:flex;align-items:center;flex-wrap:wrap;gap:4px 10px;min-height:24px}
    #skycord-panel .fc-name{font-size:16px;font-weight:700;color:var(--bc-head)}
    #skycord-panel .fc-ver{font-size:12px;color:var(--bc-dim)}
    #skycord-panel .fc-status{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:600;color:var(--bc-dim)}
    #skycord-panel .fc-status i{width:8px;height:8px;border-radius:50%;background:#80848e}
    #skycord-panel .fc-status.ok{color:#2dc770}
    #skycord-panel .fc-status.ok i{background:#23a559;box-shadow:0 0 0 3px rgba(35,165,89,.22)}
    #skycord-panel .fc-status.wait i{background:#f0b232}
    #skycord-panel .fc-status.bad{color:#f23f42}
    #skycord-panel .fc-status.bad i{background:#f23f42}
    #skycord-panel .fc-desc{margin-top:3px;color:var(--bc-dim);font-size:13.5px;max-width:60ch}
    #skycord-panel .fc-foot{display:flex;align-items:center;flex-wrap:wrap;gap:6px 14px;margin:10px 0 0 58px;font-size:12px;color:var(--bc-dim)}
    #skycord-panel .fc-foot code{font:12px Consolas,monospace;padding:1px 6px;border-radius:5px;background:var(--bc-surface-2)}
    #skycord-panel .fc-morebtn{display:inline-flex;align-items:center;gap:2px;padding:2px 6px 2px 8px;margin-left:-8px;border-radius:7px;font-weight:600;color:var(--bc-dim)}
    #skycord-panel .fc-morebtn:hover{color:var(--bc-head);background:var(--bc-surface-2)}
    #skycord-panel .fc-morebtn svg{width:20px;height:20px;transition:transform .2s}
    #skycord-panel .fc-item.open .fc-morebtn svg{transform:rotate(180deg)}
    #skycord-panel .fc-optwrap{display:grid;grid-template-rows:0fr;margin-left:58px;transition:grid-template-rows .22s ease}
    #skycord-panel .fc-item.open .fc-optwrap{grid-template-rows:1fr}
    #skycord-panel .fc-optin{overflow:hidden;min-height:0}
    #skycord-panel .fc-opts{margin-top:12px;padding:4px 16px 10px;border-radius:10px;background:var(--bc-inset)}
    #skycord-panel .fc-row{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:11px 0;border-bottom:1px solid var(--bc-line)}
    #skycord-panel .fc-row:last-of-type{border-bottom:0}
    #skycord-panel .fc-note{margin-top:8px;font-size:12px;line-height:1.5;color:var(--bc-dim)}
    #skycord-panel .fc-empty{padding:48px 0;text-align:center;color:var(--bc-dim)}
    #skycord-panel .fc-switch{width:42px;height:26px;border-radius:13px;background:rgba(128,132,142,.5);position:relative;cursor:pointer;flex:none;transition:background .2s}
    #skycord-panel .fc-switch.on{background:#23a559}
    #skycord-panel .fc-knob{position:absolute;top:3px;left:3px;width:20px;height:20px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.35);transition:left .2s cubic-bezier(.4,0,.2,1)}
    #skycord-panel .fc-switch.on .fc-knob{left:19px}
    #skycord-panel .fc-chips{display:flex;flex-wrap:wrap;gap:6px}
    #skycord-panel .fc-chip{cursor:pointer;padding:5px 13px;border-radius:999px;font-size:12.5px;font-weight:600;border:1px solid var(--bc-line);color:var(--bc-dim);user-select:none;transition:background .15s,color .15s}
    #skycord-panel .fc-chip:hover{color:var(--bc-head)}
    #skycord-panel .fc-chip.on{background:var(--bc-accent);border-color:var(--bc-accent);color:#fff}
    #skycord-panel .fc-textarea{width:100%;min-height:150px;resize:vertical;padding:10px 12px;border-radius:8px;border:1px solid var(--bc-line);background:rgba(0,0,0,.25);color:inherit;
        font:13px Consolas,monospace;outline:none}
    #skycord-panel .fc-textarea:focus{border-color:var(--bc-accent)}
    #skycord-panel a{color:inherit;text-decoration:none}
    @keyframes bc-fade{from{opacity:0}to{opacity:1}}
    @keyframes bc-pulse{0%{box-shadow:0 0 0 0 rgba(35,165,89,.55)}70%,100%{box-shadow:0 0 0 7px rgba(35,165,89,0)}}
    @keyframes bc-spin{to{transform:rotate(360deg)}}
    @keyframes bc-rise{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}
    #bc-topbar-plugins-btn{display:inline-flex;align-items:center;justify-content:center;width:30px;height:26px;border-radius:7px;border:0;padding:0;margin:0 2px;background:transparent;color:var(--interactive-normal,#b5bac1);cursor:pointer;-webkit-app-region:no-drag;flex:none;transition:color .18s cubic-bezier(.22,1,.36,1),background-color .18s cubic-bezier(.22,1,.36,1),transform .16s cubic-bezier(.22,1,.36,1)}
    #bc-topbar-plugins-btn:hover{color:#ffffff;background:rgba(255,255,255,.09);transform:translateY(-1px)}
    #bc-topbar-plugins-btn:active{transform:scale(.93)}
    #bc-topbar-plugins-btn.on{color:#ffffff;background:rgba(255,255,255,.15);box-shadow:0 0 12px rgba(255,255,255,.16)}
    #bc-topbar-plugins-btn.sc-fixed{position:fixed!important;top:4px!important;right:144px!important;z-index:99998!important}
    #bc-topbar-plugins-btn svg{width:19px;height:19px;fill:currentColor;display:block;transition:filter .18s}
    #bc-topbar-plugins-btn:hover svg,#bc-topbar-plugins-btn.on svg{filter:drop-shadow(0 0 6px rgba(255,255,255,.45))}
    section[class*="panels_"]{background:var(--background-secondary,var(--background-base-lower,#0a0f18))!important;border:none!important;border-radius:10px!important;outline:none!important;box-shadow:0 -10px 24px rgba(0,0,0,.32)!important}
    section[class*="panels_"]::before,section[class*="panels_"]::after,
    section[class*="panels_"]>*:not(.bsp-card)::before,section[class*="panels_"]>*:not(.bsp-card)::after{display:none!important}
    section[class*="panels_"]>:not(.bsp-card),
    section[class*="panels_"]>:not(.bsp-card) [class*="container_"],
    section[class*="panels_"] [class*="avatarWrapper_"],
    section[class*="panels_"] [class*="micButtonParent_"],
    section[class*="panels_"]>:not(.bsp-card) [class*="buttons_"]>div{background:transparent!important;border:none!important;outline:none!important;box-shadow:none!important}
    section[class*="panels_"] [class*="actionButtons_"] button{border:none!important;outline:none!important;box-shadow:none!important;background:rgba(255,255,255,.045)!important;transition:background .15s ease!important}
    section[class*="panels_"] [class*="actionButtons_"] button:hover{background:rgba(255,255,255,.1)!important}
    section[class*="panels_"] [class*="nameplate"],
    section[class*="panels_"]>:not(.bsp-card):last-child>[class*="background"],
    section[class*="panels_"]>:not(.bsp-card):last-child>div[style*="background"]{
        opacity:.44!important;
        -webkit-mask-image:linear-gradient(90deg,transparent 0%,rgba(0,0,0,.3) 44%,#000 88%),linear-gradient(180deg,transparent 0%,#000 38%);
        -webkit-mask-composite:source-in;
        mask-image:linear-gradient(90deg,transparent 0%,rgba(0,0,0,.3) 44%,#000 88%),linear-gradient(180deg,transparent 0%,#000 38%);
        mask-composite:intersect
    }
    @media (prefers-reduced-motion:reduce){:root:not([data-bc-motion="on"]) #skycord-panel *{animation:none!important;transition:none!important}}`;

    function ensureStyle() {
        if (document.getElementById("skycord-style")) return;
        const s = h("style", { id: "skycord-style" });
        s.textContent = CSS + LOGS_CSS + THEMES_CSS + IMGUI_CSS + XMAS_CSS;
        (document.head || document.documentElement).append(s);
    }

    // ---------- UI font: JetBrains Mono (OFL), bytes come from loader.js ----------
    (function loadUiFont() {
        const b64 = window.__skycordFont;
        if (!b64 || !window.FontFace || !document.fonts) return;
        try {
            const bin = atob(b64), buf = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
            const face = new FontFace("BC Mono", buf.buffer, { weight: "100 800", style: "normal" });
            document.fonts.add(face);
            face.load().catch(e => log("ui font failed: " + (e && e.message || e)));
        } catch (e) { log("ui font failed: " + (e && e.message || e)); }
        delete window.__skycordFont;
    })();

    // ---------- Skycord Monochrome (Black & White) OneClient Mods UI ----------
    // Deep matte black canvas (#09090b), crisp pure-white accents (#ffffff with #09090b ink),
    // left navigation rail, underlined category tabs, 4-column mod tiles with solid bottom state bars,
    // and GPU-only silky cubic-bezier(.22,1,.36,1) transitions throughout.
    const IMGUI_CSS = `
    :root{
        --ig-bg:#09090b;--ig-side:#0c0c0f;--ig-panel:#111114;--ig-child:#131317;--ig-child-border:rgba(255,255,255,.085);
        --ig-popup:#15151a;--ig-border:rgba(255,255,255,.085);--ig-hover-border:rgba(255,255,255,.28);
        --ig-input:rgba(255,255,255,.045);--ig-input-hover:rgba(255,255,255,.08);--ig-input-border:rgba(255,255,255,.11);
        --ig-bright:#ffffff;--ig-title:#f4f4f5;--ig-feature:#d4d4d8;--ig-feature2:#a1a1aa;--ig-secondary:#71717a;--ig-subtle:#52525b;
        --ig-accent:#ffffff;--ig-accent-rgb:255,255,255;--ig-accent-ink:#09090b;--ig-accent-hover:#e4e4e7;--ig-accent-active:#d4d4d8;
        --ig-pink:#d4d4d8;--ig-danger:#f25f66;--ig-success:#4ade80;--ig-caution:#facc15;
        --ig-r-s:8px;--ig-r:10px;--ig-r-p:13px;--ig-r-card:15px;
        --ig-ease:cubic-bezier(.22,1,.36,1);
        --ig-font:"gg sans","Inter","Segoe UI Variable","Segoe UI",system-ui,-apple-system,sans-serif;
        --ig-mono:"BC Mono","JetBrains Mono",ui-monospace,"Cascadia Mono",Consolas,monospace
    }
    #skycord-panel{--bc-accent:var(--ig-accent);--bc-line:var(--ig-child-border);--bc-surface:var(--ig-child);--bc-surface-2:var(--ig-input);--bc-inset:#0c0c0f;
        --bc-dim:var(--ig-secondary);--bc-text:var(--ig-feature);--bc-head:var(--ig-bright);
        padding:0!important;overflow:hidden!important;animation:none!important;background:transparent!important;
        font-family:var(--ig-font)!important;font-size:13px!important;line-height:1.45;color:var(--ig-feature);-webkit-font-smoothing:antialiased}
    #skycord-panel[data-light]{--bc-line:var(--ig-child-border)}
    #skycord-panel.bc-anim .ig-window{animation:ig-open .17s var(--ig-ease) both}
    @keyframes ig-open{from{opacity:0;transform:translate3d(0,6px,0) scale(.992)}to{opacity:1;transform:none}}
    @keyframes ig-page-in{from{opacity:0;transform:translate3d(0,4px,0)}to{opacity:1;transform:none}}
    [data-bc-lite="on"] #skycord-panel .sc-tile:hover{box-shadow:none!important}
    [data-bc-lite="on"] #skycord-panel .sc-tile.on .sc-tile-dot,
    [data-bc-lite="on"] #skycord-panel .ig-tab.on,
    [data-bc-lite="on"] #skycord-panel .fc-btn,
    [data-bc-lite="on"] #skycord-panel .fc-switch.on{box-shadow:none!important}
    [data-bc-lite="on"] #skycord-panel .ig-brand svg,
    [data-bc-lite="on"] #bc-home-cloud,
    [data-bc-lite="on"] #bc-title-cloud{filter:none!important}
    [data-bc-lite="on"] #skycord-panel .ig-xmas-bulb i,
    [data-bc-lite="on"] #bc-global-lights .ig-xmas-bulb i{animation:none!important;box-shadow:none!important}
    :root[data-bc-lite="on"][data-bc-xmas="on"] *::after{animation:none!important}

    /* global zero-stutter compositor containment across Discord lists & chrome (Classic + Standalone) */
    li[id^="chat-messages-"],div[class*="messageListItem_"],div[class*="member_"],li[class*="channel_"],div[class*="privateChannels_"] li{contain:layout style}
    ol[data-list-id="chat-messages"].sc-chat-scrolling>li{pointer-events:none!important}
    #app-mount [class*="title_"],#app-mount [class*="header_"],#app-mount [class*="sidebar_"],#app-mount [class*="panels_"],#app-mount [class*="searchBar_"]{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}

    /* main 2-column OneClient Mods shell: left rail + right workspace */
    #skycord-panel .ig-window{position:relative;display:grid;grid-template-columns:218px 1fr;height:100%;width:100%;max-width:none;margin:0;
        border:0;border-left:1px solid var(--ig-border);border-radius:0;overflow:hidden;contain:strict;
        background:radial-gradient(56% 42% at 12% 0%,rgba(255,255,255,.045),transparent 62%),
            radial-gradient(48% 44% at 92% 98%,rgba(255,255,255,.035),transparent 64%),
            var(--ig-bg)}
    #skycord-panel .ig-stars{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:0;opacity:.45}

    /* left navigation sidebar (matches Screenshot 2) */
    #skycord-panel .ig-side{position:relative;z-index:2;display:flex;flex-direction:column;padding:18px 12px 12px;
        border-right:1px solid rgba(255,255,255,.075);background:rgba(11,11,14,.92);min-height:0;user-select:none}
    #skycord-panel .ig-brand{display:flex;align-items:center;gap:9px;padding:0 8px;margin:0 0 14px;height:30px;color:#ffffff;
        font:800 15.5px var(--ig-font);letter-spacing:.17em;text-transform:uppercase}
    #skycord-panel .ig-brand svg{width:20px;height:20px;color:#ffffff;flex:none;filter:drop-shadow(0 0 8px rgba(255,255,255,.35))}
    #skycord-panel .ig-brand em{font-style:normal;color:#a1a1aa;font-weight:700}

    #skycord-panel .ig-side-search{display:flex;align-items:center;gap:9px;height:36px;padding:0 11px;margin:0 0 14px;border-radius:10px;
        background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.08);color:var(--ig-feature2);font-size:13px;font-weight:500;cursor:pointer;
        transition:background-color .18s var(--ig-ease),border-color .18s var(--ig-ease),color .18s var(--ig-ease)}
    #skycord-panel .ig-side-search:hover{background:rgba(255,255,255,.08);border-color:rgba(255,255,255,.18);color:#ffffff}
    #skycord-panel .ig-side-search svg{width:15px;height:15px;opacity:.75;flex:none}
    #skycord-panel .ig-side-search kbd{margin-left:auto;font:600 10.5px var(--ig-mono);padding:2px 6px;border-radius:6px;
        background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.1);color:var(--ig-feature2)}

    #skycord-panel .ig-sec{height:24px;padding:0 8px 4px;display:flex;align-items:flex-end;justify-content:space-between;
        color:var(--ig-secondary);font-size:10.5px;font-weight:700;letter-spacing:.09em;text-transform:uppercase}
    #skycord-panel .ig-gap{height:12px}
    #skycord-panel .ig-tab{position:relative;display:flex;align-items:center;gap:10px;height:36px;padding:0 11px;margin-bottom:3px;border-radius:10px;
        border:1px solid transparent;color:var(--ig-feature2);font-size:13.5px;font-weight:500;cursor:pointer;white-space:nowrap;
        transition:background-color .2s var(--ig-ease),color .2s var(--ig-ease),transform .16s var(--ig-ease),box-shadow .2s var(--ig-ease)}
    #skycord-panel .ig-tab svg{width:16px;height:16px;opacity:.8;flex:none;transition:opacity .18s var(--ig-ease),transform .18s var(--ig-ease)}
    #skycord-panel .ig-tab:hover{color:#ffffff;background:rgba(255,255,255,.06)}
    #skycord-panel .ig-tab:hover svg{opacity:1}
    #skycord-panel .ig-tab:active{transform:scale(.98)}
    #skycord-panel .ig-tab.on{background:#ffffff;color:#09090b;font-weight:700;box-shadow:0 6px 20px rgba(255,255,255,.14)}
    #skycord-panel .ig-tab.on svg{opacity:1;color:#09090b}
    #skycord-panel .ig-tab .ig-count{margin-left:auto;font-size:11px;font-weight:600;color:var(--ig-secondary)}
    #skycord-panel .ig-tab.on .ig-count{color:#3f3f46}
    #skycord-panel .ig-tab .ig-count:empty{display:none}

    /* bottom user card inside left rail */
    #skycord-panel .ig-side-foot{margin-top:auto;padding-top:10px;border-top:1px solid rgba(255,255,255,.07);display:flex;flex-direction:column;gap:6px}
    #skycord-panel .ig-discord-btn{display:flex;align-items:center;justify-content:center;gap:8px;padding:8px 10px;border-radius:10px;text-decoration:none;cursor:pointer;
        font:600 12.5px/1 var(--ig-font);color:#eef2ff;background:linear-gradient(135deg,rgba(88,101,242,.28),rgba(88,101,242,.14));
        border:1px solid rgba(114,137,218,.38);transition:background .18s var(--ig-ease),border-color .18s var(--ig-ease),transform .15s var(--ig-ease)}
    #skycord-panel .ig-discord-btn:hover{background:linear-gradient(135deg,rgba(88,101,242,.44),rgba(88,101,242,.24));border-color:rgba(138,158,248,.68);color:#fff;transform:translateY(-1px)}
    #skycord-panel .ig-discord-btn svg{width:15px;height:15px;fill:currentColor;flex:none}
    #skycord-panel .ig-user{display:flex;align-items:center;gap:10px;padding:7px 8px;border-radius:11px;cursor:pointer;
        background:rgba(255,255,255,.035);border:1px solid rgba(255,255,255,.075);
        transition:background-color .18s var(--ig-ease),border-color .18s var(--ig-ease)}
    #skycord-panel .ig-user:hover{background:rgba(255,255,255,.075);border-color:rgba(255,255,255,.2)}
    #skycord-panel .ig-ava{width:30px;height:30px;border-radius:8px;flex:none;display:flex;align-items:center;justify-content:center;overflow:hidden;
        background:rgba(255,255,255,.1);color:#ffffff;font-weight:700;font-size:12px}
    #skycord-panel .ig-ava img{width:100%;height:100%;object-fit:cover;display:block}
    #skycord-panel .ig-utxt{min-width:0;display:flex;flex-direction:column;line-height:1.25}
    #skycord-panel .ig-utxt b{color:#ffffff;font-weight:600;font-size:12.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    #skycord-panel .ig-utxt small{font-size:10.5px;color:var(--ig-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--ig-mono)}
    #skycord-panel .ig-utxt small em{font-style:normal;color:#e4e4e7;font-weight:600}
    #skycord-panel .ig-ver{display:flex;align-items:center;gap:7px;padding:4px 8px;border-radius:8px;cursor:pointer;
        font:600 10.5px var(--ig-mono);color:var(--ig-secondary);background:transparent;border:1px solid transparent;
        transition:background-color .16s var(--ig-ease),color .16s var(--ig-ease),border-color .16s var(--ig-ease)}
    #skycord-panel .ig-ver:hover{background:rgba(255,255,255,.05);color:#ffffff;border-color:rgba(255,255,255,.1)}
    #skycord-panel .ig-ver i{width:6px;height:6px;border-radius:50%;flex:none;background:#ffffff;box-shadow:0 0 8px rgba(255,255,255,.75)}
    #skycord-panel .ig-ver.dev i{background:var(--ig-caution);box-shadow:0 0 8px rgba(250,204,21,.7)}
    #skycord-panel .ig-ver span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}

    /* right main scroll area */
    #skycord-panel .ig-content{position:relative;z-index:1;min-height:0;overflow-y:auto;padding:18px 24px 28px;
        scrollbar-width:thin;scrollbar-color:rgba(255,255,255,.16) transparent;overscroll-behavior:contain;scrollbar-gutter:stable}
    #skycord-panel .ig-content>.fc-wrap{max-width:1280px;margin:0 auto;padding:0;min-height:100%;background:transparent;border:0;border-radius:0;box-shadow:none;
        animation:ig-page-in .18s var(--ig-ease) both}

    /* close button */
    #skycord-panel .fc-close{position:absolute!important;top:16px!important;right:20px!important;z-index:5;width:32px!important;height:32px!important;border-radius:9px!important;
        border:1px solid rgba(255,255,255,.09)!important;background:rgba(255,255,255,.04)!important;color:var(--ig-feature2)!important;
        transition:background-color .18s var(--ig-ease),border-color .18s var(--ig-ease),color .18s var(--ig-ease),transform .16s var(--ig-ease)!important}
    #skycord-panel .fc-close:hover{transform:none!important;border-color:rgba(255,255,255,.32)!important;color:#ffffff!important;background:rgba(255,255,255,.12)!important}
    #skycord-panel .fc-close:active{transform:scale(.93)!important}
    #skycord-panel .fc-close svg{width:15px;height:15px}
    #skycord-panel svg{width:15px;height:15px}

    /* top page header (matches Screenshot 2 header bar: ← → Title  [Filter] [Sort] [Actions]) */
    #skycord-panel .fc-top{margin:0 0 14px;padding:0 44px 0 0;min-height:38px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px 14px;
        background:transparent;border:0;border-radius:0}
    #skycord-panel .fc-top-left{display:flex;align-items:center;gap:10px;min-width:0}
    #skycord-panel .fc-top-right{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-left:auto}
    #skycord-panel .fc-top h1{font:700 20px var(--ig-font)!important;letter-spacing:-.02em!important;color:#ffffff!important;margin:0}
    #skycord-panel .fc-top .fc-sub{margin:0!important;font-size:12px!important;color:var(--ig-secondary)!important}
    #skycord-panel .fc-sub{font-size:12px;color:var(--ig-secondary)}
    #skycord-panel .sc-navbtn{display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;border-radius:8px;
        background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.08);color:var(--ig-feature2);cursor:pointer;
        transition:background-color .16s var(--ig-ease),color .16s var(--ig-ease),border-color .16s var(--ig-ease),transform .14s var(--ig-ease)}
    #skycord-panel .sc-navbtn:hover:not(:disabled){background:rgba(255,255,255,.1);border-color:rgba(255,255,255,.22);color:#ffffff}
    #skycord-panel .sc-navbtn:active:not(:disabled){transform:scale(.93)}
    #skycord-panel .sc-navbtn:disabled{opacity:.3;cursor:default}

    /* inputs & buttons (pure monochrome B&W) */
    #skycord-panel .fc-search,#skycord-panel .bt-input,#skycord-panel .fc-input,#skycord-panel .fc-select,#skycord-panel .fc-textarea{
        height:34px;border-radius:9px!important;border:1px solid var(--ig-input-border)!important;background:var(--ig-input)!important;color:#ffffff!important;
        font:500 13px var(--ig-font)!important;box-shadow:none!important;
        transition:border-color .18s var(--ig-ease),background-color .18s var(--ig-ease),box-shadow .18s var(--ig-ease)}
    #skycord-panel .fc-search{height:34px;padding-left:34px;min-width:160px}
    #skycord-panel .fc-searchwrap{flex:0 1 200px;min-width:150px}
    #skycord-panel .fc-searchwrap svg{left:11px;top:9px;width:15px;height:15px;color:var(--ig-secondary)}
    #skycord-panel .fc-select{padding:0 10px;cursor:pointer;background-color:#131317!important;color:#f4f4f5!important;color-scheme:dark}
    #skycord-panel .fc-select option{background:#111115;color:#f4f4f5}
    /* custom monochrome Skycord dropdown menu (replaces native OS <select> everywhere) */
    .sc-dd{position:relative;display:inline-flex;min-width:140px;flex:none;font-family:var(--ig-font,"gg sans","Inter","Segoe UI",system-ui,sans-serif)}
    .sc-dd-btn{all:unset;box-sizing:border-box;width:100%;height:34px;padding:0 11px 0 12px;border-radius:9px;
        display:inline-flex;align-items:center;justify-content:space-between;gap:10px;cursor:pointer;user-select:none;
        background:#131317;border:1px solid rgba(255,255,255,.11);color:#f4f4f5;font:600 12.5px var(--ig-font,"gg sans","Inter",system-ui,sans-serif);
        transition:background-color .16s cubic-bezier(.22,1,.36,1),border-color .16s cubic-bezier(.22,1,.36,1),color .16s cubic-bezier(.22,1,.36,1)}
    .sc-dd-btn:hover{background:#1a1a20;border-color:rgba(255,255,255,.24);color:#ffffff}
    .sc-dd.open .sc-dd-btn,.sc-dd-btn:focus-visible{background:#18181e;border-color:rgba(255,255,255,.65);color:#ffffff;box-shadow:0 0 0 3px rgba(255,255,255,.09)}
    .sc-dd-lbl{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left;color:inherit}
    .sc-dd-chev{width:14px!important;height:14px!important;flex:none;fill:none!important;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;
        color:#a1a1aa;transition:transform .18s cubic-bezier(.22,1,.36,1),color .16s cubic-bezier(.22,1,.36,1)}
    .sc-dd.open .sc-dd-chev{transform:rotate(180deg);color:#ffffff}
    .sc-dd-menu{position:fixed;z-index:100060;padding:5px;border-radius:11px;background:#111115;border:1px solid rgba(255,255,255,.15);
        box-shadow:0 18px 44px rgba(0,0,0,.78),0 0 0 1px rgba(0,0,0,.45);display:flex;flex-direction:column;gap:2px;
        overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:rgba(255,255,255,.18) transparent;
        font-family:var(--ig-font,"gg sans","Inter","Segoe UI",system-ui,sans-serif);
        animation:sc-dd-in .14s cubic-bezier(.22,1,.36,1) both;transform-origin:top center}
    .sc-dd-menu.flip{transform-origin:bottom center;animation-name:sc-dd-in-up}
    @keyframes sc-dd-in{from{opacity:0;transform:translate3d(0,-4px,0) scale(.985)}to{opacity:1;transform:none}}
    @keyframes sc-dd-in-up{from{opacity:0;transform:translate3d(0,4px,0) scale(.985)}to{opacity:1;transform:none}}
    .sc-dd-opt{all:unset;box-sizing:border-box;width:100%;min-height:31px;padding:6px 10px;border-radius:8px;
        display:flex;align-items:center;justify-content:space-between;gap:8px;cursor:pointer;user-select:none;
        font:500 12.5px var(--ig-font,"gg sans","Inter",system-ui,sans-serif);color:#e4e4e7;background:transparent;
        transition:background-color .13s cubic-bezier(.22,1,.36,1),color .13s cubic-bezier(.22,1,.36,1)}
    .sc-dd-opt:hover,.sc-dd-opt:focus-visible{background:rgba(255,255,255,.09);color:#ffffff;outline:none}
    .sc-dd-opt.on{background:#ffffff;color:#09090b;font-weight:700}
    .sc-dd-opt.on:hover,.sc-dd-opt.on:focus-visible{background:#e4e4e7;color:#09090b}
    .sc-dd-opt-txt{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left;color:inherit}
    .sc-dd-chk{width:14px!important;height:14px!important;flex:none;fill:none!important;stroke:#09090b;stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round}
    .sc-dd-sep{padding:5px 10px 3px;font:700 10px var(--ig-mono,monospace);letter-spacing:.06em;text-transform:uppercase;color:#71717a;user-select:none;pointer-events:none}
    #skycord-panel .fc-textarea{height:auto;min-height:110px;padding:10px 12px;font-family:var(--ig-mono)!important;font-size:12px!important}
    #skycord-panel .fc-search:hover,#skycord-panel .bt-input:hover,#skycord-panel .fc-input:hover,#skycord-panel .fc-select:hover,#skycord-panel .fc-textarea:hover{
        background:var(--ig-input-hover)!important;border-color:rgba(255,255,255,.22)!important}
    #skycord-panel .fc-search:focus,#skycord-panel .bt-input:focus,#skycord-panel .fc-input:focus,#skycord-panel .fc-select:focus,#skycord-panel .fc-textarea:focus{
        border-color:rgba(255,255,255,.72)!important;box-shadow:0 0 0 3px rgba(255,255,255,.1)!important}
    #skycord-panel input[type=range]{accent-color:#ffffff}
    #skycord-panel .fc-btn{height:34px!important;padding:0 14px!important;gap:7px!important;border-radius:9px!important;font:700 12.5px var(--ig-font)!important;
        background:#ffffff!important;color:#09090b!important;transform:none!important;filter:none!important;
        box-shadow:0 4px 14px rgba(255,255,255,.12);transition:box-shadow .18s var(--ig-ease),background-color .18s var(--ig-ease),transform .14s var(--ig-ease)!important}
    #skycord-panel .fc-btn:not(.sec):not(.danger),#skycord-panel .fc-btn:not(.sec):not(.danger) span,#skycord-panel .fc-btn:not(.sec):not(.danger) svg{color:#09090b!important;fill:currentColor}
    #skycord-panel .fc-btn:hover{background:#e4e4e7!important;box-shadow:0 6px 20px rgba(255,255,255,.2);transform:translateY(-1px)!important}
    #skycord-panel .fc-btn:active{background:#d4d4d8!important;transform:scale(.97)!important}
    #skycord-panel .fc-btn.sec{background:rgba(255,255,255,.05)!important;color:#e4e4e7!important;box-shadow:inset 0 0 0 1px rgba(255,255,255,.11)}
    #skycord-panel .fc-btn.sec span,#skycord-panel .fc-btn.sec svg{color:#e4e4e7!important}
    #skycord-panel .fc-btn.sec:hover{background:rgba(255,255,255,.1)!important;color:#ffffff!important;box-shadow:inset 0 0 0 1px rgba(255,255,255,.22);transform:none!important}
    #skycord-panel .fc-btn.sec:hover span,#skycord-panel .fc-btn.sec:hover svg{color:#ffffff!important}
    #skycord-panel .fc-btn:disabled{opacity:.4;box-shadow:none}
    #skycord-panel .fc-btn svg{width:14px;height:14px}
    #skycord-panel .fc-btn.danger{background:var(--ig-danger)!important;color:#ffffff!important;box-shadow:0 4px 14px rgba(242,95,102,.28)}
    #skycord-panel .fc-toolbar{gap:8px}
    #skycord-panel .fc-path{margin:8px 0 12px;font:11px var(--ig-mono);color:var(--ig-secondary)}
    #skycord-panel .fc-path svg{width:12px;height:12px}

    /* sleek monochrome pill toggle switch */
    #skycord-panel .fc-switch{width:40px!important;height:22px!important;border-radius:999px!important;background:rgba(255,255,255,.12)!important;
        box-shadow:inset 0 0 0 1px rgba(255,255,255,.14);transition:background-color .2s var(--ig-ease),box-shadow .2s var(--ig-ease)}
    #skycord-panel .fc-switch:hover{background:rgba(255,255,255,.18)!important}
    #skycord-panel .fc-switch.on{background:#ffffff!important;box-shadow:0 0 14px rgba(255,255,255,.28);animation:none}
    #skycord-panel .fc-switch.on:hover{background:#e4e4e7!important}
    #skycord-panel .fc-knob{position:absolute;top:3px;left:3px;width:16px!important;height:16px!important;border:0!important;border-radius:50%!important;
        background:#a1a1aa!important;box-shadow:0 1px 4px rgba(0,0,0,.45)!important;transform:none!important;
        transition:left .2s var(--ig-ease),background-color .2s var(--ig-ease)!important}
    #skycord-panel .fc-switch.on .fc-knob{left:21px!important;background:#09090b!important;transform:none!important}
    #skycord-panel .fc-switch:active .fc-knob{width:18px!important}
    #skycord-panel .fc-switch.on:active .fc-knob{left:19px!important}

    /* underlined category tab bar (exact Screenshot 2 look: All 71  Privacy & Safety  Chat  Tools ...) */
    #skycord-panel .fc-cats{display:flex;align-items:center;flex-wrap:wrap;gap:4px 18px;margin:2px 0 18px;padding:0 2px;
        border-bottom:1px solid rgba(255,255,255,.08)}
    #skycord-panel .fc-cat{position:relative;display:inline-flex;align-items:center;gap:6px;height:34px;padding:0 2px 8px;border:0;border-radius:0;
        background:transparent;font:600 13px var(--ig-font);color:var(--ig-secondary);cursor:pointer;
        transition:color .18s var(--ig-ease)}
    #skycord-panel .fc-cat i{font-style:normal;font-size:11.5px;font-weight:500;padding:0;background:transparent;color:var(--ig-subtle);transition:color .18s var(--ig-ease)}
    #skycord-panel .fc-cat:hover{color:#e4e4e7;background:transparent;border-color:transparent}
    #skycord-panel .fc-cat:hover i{color:var(--ig-feature2)}
    #skycord-panel .fc-cat.on{color:#ffffff;background:transparent;border-color:transparent;box-shadow:none}
    #skycord-panel .fc-cat.on i{color:#d4d4d8;background:transparent}
    #skycord-panel .fc-cat::after{content:"";position:absolute;left:0;right:0;bottom:-1px;height:2px;border-radius:2px;background:#ffffff;
        transform:scaleX(0);opacity:0;transition:transform .22s var(--ig-ease),opacity .18s var(--ig-ease)}
    #skycord-panel .fc-cat.on::after{transform:scaleX(1);opacity:1;box-shadow:0 0 10px rgba(255,255,255,.55)}

    /* 4-column OneClient Mods tile grid (matches Screenshot 2) */
    #skycord-panel .sc-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(188px,1fr));gap:14px}
    #skycord-panel .sc-tile{position:relative;display:flex;flex-direction:column;border-radius:13px;overflow:hidden;
        background:linear-gradient(180deg,rgba(255,255,255,.052),rgba(255,255,255,.02));
        border:1px solid rgba(255,255,255,.085);cursor:pointer;user-select:none;
        transition:transform .18s var(--ig-ease),border-color .18s var(--ig-ease);
        content-visibility:auto;contain-intrinsic-size:auto 144px;contain:layout style paint}
    #skycord-panel .sc-tile:hover{transform:translate3d(0,-2px,0);border-color:rgba(255,255,255,.28)}
    #skycord-panel .sc-tile:active{transform:translate3d(0,-1px,0) scale(.99)}
    #skycord-panel .sc-tile.on{border-color:rgba(255,255,255,.22)}
    #skycord-panel .sc-tile.on:hover{border-color:rgba(255,255,255,.46)}
    #skycord-panel .sc-tile.err{border-color:rgba(242,95,102,.45)}

    #skycord-panel .sc-tile-body{position:relative;height:106px;display:flex;align-items:center;justify-content:center;padding:12px}
    #skycord-panel .sc-tile:hover .sc-tile-body{background:rgba(255,255,255,.025)}
    #skycord-panel .sc-tile-ico{width:34px;height:34px;color:rgba(255,255,255,.76);fill:none!important;stroke:currentColor;stroke-width:1.75;
        stroke-linecap:round;stroke-linejoin:round;opacity:1;transform:scale(1);
        transition:opacity .16s var(--ig-ease),transform .18s var(--ig-ease),color .18s var(--ig-ease)}
    #skycord-panel .sc-tile.on .sc-tile-ico{color:#ffffff}
    #skycord-panel .sc-tile:hover .sc-tile-ico{opacity:0;transform:scale(.82)}
    #skycord-panel .sc-tile-desc{position:absolute;inset:0;z-index:1;display:flex;align-items:center;justify-content:center;padding:28px 13px 10px;
        text-align:center;opacity:0;transform:translate3d(0,5px,0);pointer-events:none;
        transition:opacity .16s var(--ig-ease),transform .18s var(--ig-ease)}
    #skycord-panel .sc-tile-desc span{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;
        font-size:11.5px;line-height:1.38;font-weight:500;letter-spacing:-.005em;color:#e4e4e7}
    #skycord-panel .sc-tile:hover .sc-tile-desc{opacity:1;transform:translate3d(0,0,0)}
    #skycord-panel .sc-tile-dot{position:absolute;top:11px;right:11px;z-index:2;width:7px;height:7px;border-radius:50%;background:rgba(255,255,255,.18);
        transition:background-color .22s var(--ig-ease),box-shadow .22s var(--ig-ease),transform .22s var(--ig-ease)}
    #skycord-panel .sc-tile.on .sc-tile-dot{background:#ffffff;box-shadow:0 0 10px rgba(255,255,255,.95),0 0 3px #ffffff;transform:scale(1.1)}
    #skycord-panel .sc-tile.bad .sc-tile-dot{background:var(--ig-danger);box-shadow:0 0 10px rgba(242,95,102,.9)}
    #skycord-panel .sc-tile.wait .sc-tile-dot{background:var(--ig-caution);box-shadow:0 0 10px rgba(250,204,21,.8)}
    #skycord-panel .sc-tile-gear{position:absolute;top:7px;left:7px;z-index:2;width:24px;height:24px;border-radius:7px;display:inline-flex;align-items:center;justify-content:center;
        background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.09);color:#a1a1aa;opacity:.48;transform:scale(.95);
        transition:opacity .16s var(--ig-ease),transform .16s var(--ig-ease),background-color .15s var(--ig-ease),color .15s var(--ig-ease)}
    #skycord-panel .sc-tile:hover .sc-tile-gear{opacity:1;transform:scale(1);color:#e4e4e7;background:rgba(255,255,255,.09);border-color:rgba(255,255,255,.16)}
    #skycord-panel .sc-tile-gear:hover{background:#ffffff!important;color:#09090b!important;border-color:#ffffff!important}
    #skycord-panel .sc-tile-gear svg{width:13px;height:13px}
    #skycord-panel .sc-tile-desc{flex-direction:column;gap:5px}
    #skycord-panel .sc-tile-kbd{padding:1px 7px;border-radius:999px;font:700 9.5px var(--ig-mono);letter-spacing:.03em;
        background:rgba(255,255,255,.11);color:#ffffff;border:1px solid rgba(255,255,255,.16)}

    /* visual tagList & pairList builders + plugin How-to guide + Quick Tools menu */
    #skycord-panel .sc-tag-editor,#skycord-panel .sc-pair-editor{display:flex;flex-direction:column;gap:8px;width:100%;padding:6px 0}
    #skycord-panel .sc-tag-bar{display:flex;align-items:center;gap:7px;flex-wrap:wrap}
    #skycord-panel .sc-tag-chips{display:flex;flex-wrap:wrap;gap:6px}
    #skycord-panel .sc-tag-chip{display:inline-flex;align-items:center;gap:6px;padding:4px 8px 4px 10px;border-radius:8px;
        background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.12);color:#f4f4f5;font-size:12px;font-weight:600}
    #skycord-panel .sc-tag-x{all:unset;box-sizing:border-box;width:18px;height:18px;border-radius:5px;display:inline-flex;align-items:center;justify-content:center;
        cursor:pointer;color:#a1a1aa;font:700 13px/1 sans-serif;transition:background-color .13s,color .13s}
    #skycord-panel .sc-tag-x:hover{background:rgba(242,95,102,.22);color:#f25f66}
    #skycord-panel .sc-tag-empty{font-size:11.5px;color:var(--ig-secondary);padding:2px 0}
    #skycord-panel .sc-pair-rows{display:flex;flex-direction:column;gap:5px}
    #skycord-panel .sc-pair-row{display:flex;align-items:center;gap:8px;padding:7px 10px;border-radius:9px;
        background:rgba(255,255,255,.035);border:1px solid rgba(255,255,255,.085);font-size:12px}
    #skycord-panel .sc-pair-row code{font:700 11.5px var(--ig-mono);color:#ffffff;background:rgba(255,255,255,.08);padding:2px 7px;border-radius:6px;flex:none}
    #skycord-panel .sc-pair-arr{color:var(--ig-secondary);font-weight:700;flex:none}
    #skycord-panel .sc-pair-val{flex:1;min-width:0;color:var(--ig-feature);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    #skycord-panel .sc-howto{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-top:10px;padding:9px 12px;border-radius:10px;
        background:rgba(255,255,255,.045);border:1px solid rgba(255,255,255,.1);font-size:12px;color:#e4e4e7}
    #skycord-panel .sc-howto b{color:#ffffff;font-weight:700;margin-right:6px}
    #skycord-panel .sc-howto kbd{padding:2px 7px;border-radius:6px;font:700 10.5px var(--ig-mono);background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.16);color:#ffffff;margin:0 3px}

    /* Quick Tools 1-click floating launcher (right-click Cloud icon or click Quick Tools in sidebar) */
    .sc-qt-menu{position:fixed;z-index:100075;width:330px;padding:10px;border-radius:14px;background:#0e0e13;border:1px solid rgba(255,255,255,.16);
        box-shadow:0 24px 64px rgba(0,0,0,.85);font-family:var(--ig-font,"gg sans","Inter",system-ui,sans-serif);color:#f4f4f5;
        animation:sc-dd-in .14s cubic-bezier(.22,1,.36,1) both}
    .sc-qt-head{display:flex;align-items:center;justify-content:space-between;padding:2px 4px 9px;margin-bottom:8px;border-bottom:1px solid rgba(255,255,255,.08)}
    .sc-qt-head b{font:800 11.5px var(--ig-font,system-ui,sans-serif);letter-spacing:.12em;text-transform:uppercase;color:#ffffff}
    .sc-qt-head small{font:600 10px var(--ig-mono,monospace);color:#71717a}
    .sc-qt-grid{display:grid;grid-template-columns:1fr 1fr;gap:6px}
    .sc-qt-btn{all:unset;box-sizing:border-box;display:flex;flex-direction:column;gap:2px;padding:9px 10px;border-radius:10px;cursor:pointer;
        background:rgba(255,255,255,.038);border:1px solid rgba(255,255,255,.085);color:#e4e4e7;
        transition:background-color .14s,border-color .14s,color .14s}
    .sc-qt-btn:hover{background:#ffffff;border-color:#ffffff;color:#09090b}
    .sc-qt-btn b{font:700 12px var(--ig-font,system-ui,sans-serif);color:inherit}
    .sc-qt-btn small{font-size:10.5px;color:#71717a}
    .sc-qt-btn:hover small{color:#3f3f46}

    /* bottom full-width bar: solid white when ON, matte dark gray when OFF (exact B&W mirror of Screenshot 2) */
    #skycord-panel .sc-tile-bar{height:36px;padding:0 12px;display:flex;align-items:center;justify-content:center;gap:6px;
        background:rgba(255,255,255,.075);color:#a1a1aa;font-size:13px;font-weight:600;letter-spacing:-.01em;
        border-top:1px solid rgba(255,255,255,.06);
        transition:background-color .22s var(--ig-ease),color .22s var(--ig-ease),border-color .22s var(--ig-ease)}
    #skycord-panel .sc-tile-bar span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    #skycord-panel .sc-tile:hover .sc-tile-bar{background:rgba(255,255,255,.12);color:#e4e4e7}
    #skycord-panel .sc-tile.on .sc-tile-bar{background:#ffffff;color:#09090b;font-weight:700;border-top-color:#ffffff}
    #skycord-panel .sc-tile.on:hover .sc-tile-bar{background:#f4f4f5;color:#09090b}

    /* plugin detail / settings sub-view */
    #skycord-panel .sc-detail{display:flex;flex-direction:column;gap:14px;animation:ig-page-in .18s var(--ig-ease) both}
    #skycord-panel .sc-detail-hero{display:flex;align-items:center;gap:14px;padding:16px 18px;border-radius:14px;
        background:rgba(255,255,255,.035);border:1px solid rgba(255,255,255,.09)}
    #skycord-panel .sc-detail-ico{width:44px;height:44px;border-radius:11px;flex:none;display:flex;align-items:center;justify-content:center;
        background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.12);color:#ffffff}
    #skycord-panel .sc-detail-ico svg{width:22px;height:22px;fill:none!important;stroke:currentColor;stroke-width:1.85;stroke-linecap:round;stroke-linejoin:round}
    #skycord-panel .sc-detail-meta{flex:1;min-width:0}
    #skycord-panel .sc-detail-meta h2{margin:0;font:700 17px var(--ig-font);color:#ffffff;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
    #skycord-panel .sc-detail-meta p{margin:4px 0 0;font-size:12.5px;color:var(--ig-feature2)}
    #skycord-panel .sc-detail-tags{display:flex;align-items:center;gap:8px;margin-top:8px;font-size:11px;color:var(--ig-secondary)}
    #skycord-panel .sc-detail-tags code{font:11px var(--ig-mono);padding:2px 7px;border-radius:6px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.08);color:var(--ig-feature)}
    #skycord-panel .sc-detail-card{padding:10px 18px 14px;border-radius:14px;background:rgba(255,255,255,.028);border:1px solid rgba(255,255,255,.08)}

    /* shared plugin options / status / chips */
    #skycord-panel .fc-ver{font-size:10.5px;font-family:var(--ig-mono);color:var(--ig-feature2);background:rgba(255,255,255,.06);padding:2px 7px;border-radius:6px;font-weight:600}
    #skycord-panel .fc-status{font-size:11px;font-weight:700;color:var(--ig-secondary);padding:2px 8px;border-radius:999px;background:rgba(255,255,255,.05)}
    #skycord-panel .fc-status i{width:6px;height:6px;border-radius:50%;background:var(--ig-subtle);animation:none!important;box-shadow:none!important}
    #skycord-panel .fc-status.ok{color:#ffffff;background:rgba(255,255,255,.12)} #skycord-panel .fc-status.ok i{background:var(--ig-success);box-shadow:0 0 7px rgba(74,222,128,.8)!important}
    #skycord-panel .fc-status.wait{color:var(--ig-caution);background:rgba(250,204,21,.12)} #skycord-panel .fc-status.wait i{background:var(--ig-caution)}
    #skycord-panel .fc-status.bad{color:var(--ig-danger);background:rgba(242,95,102,.14)} #skycord-panel .fc-status.bad i{background:var(--ig-danger)}
    #skycord-panel .fc-row{padding:10px 0;gap:14px;border-bottom:1px solid rgba(255,255,255,.065);color:var(--ig-title);font-size:13px}
    #skycord-panel .fc-note{font-size:12px;color:var(--ig-feature2)}
    #skycord-panel .fc-chip{border-radius:8px;padding:4px 11px;font-size:12px;background:rgba(255,255,255,.045);border-color:rgba(255,255,255,.1);color:var(--ig-feature2);
        transition:background-color .16s var(--ig-ease),color .16s var(--ig-ease),border-color .16s var(--ig-ease)}
    #skycord-panel .fc-chip.on{background:#ffffff;border-color:#ffffff;color:#09090b;font-weight:700}
    #skycord-panel .fc-empty{color:var(--ig-feature2)}

    /* logs */
    #skycord-panel .bl-cats{margin:4px 0 12px;gap:6px}
    #skycord-panel .bl-cat-pill{height:32px;padding:0 13px;gap:7px;border-radius:9px;font-size:12.5px;font-weight:600;transform:none!important;animation:none!important;
        background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.08);color:var(--ig-feature2);
        transition:background-color .18s var(--ig-ease),color .18s var(--ig-ease),border-color .18s var(--ig-ease)}
    #skycord-panel .bl-cat-pill svg{width:14px;height:14px}
    #skycord-panel .bl-cat-pill:hover{background:rgba(255,255,255,.09);border-color:rgba(255,255,255,.18);color:#ffffff}
    #skycord-panel .bl-cat-pill.active{background:#ffffff;border-color:#ffffff;color:#09090b;font-weight:700;box-shadow:0 4px 14px rgba(255,255,255,.16)}
    #skycord-panel .bl-cat-count{padding:1px 6px;border-radius:999px;font-size:10.5px;background:rgba(255,255,255,.08);border:0;color:var(--ig-feature2)}
    #skycord-panel .bl-cat-pill.active .bl-cat-count{background:rgba(9,9,11,.14);color:#09090b}
    #skycord-panel .bl-srv-dd{position:relative;margin-left:auto;flex:none}
    #skycord-panel .bl-srv-btn{display:inline-flex;align-items:center;gap:7px;height:32px;max-width:240px;padding:0 11px;border-radius:9px;
        font:600 12px var(--ig-font);color:var(--ig-title);background:rgba(255,255,255,.045);border:1px solid rgba(255,255,255,.1);cursor:pointer;
        transition:border-color .16s var(--ig-ease),background-color .16s var(--ig-ease),color .16s var(--ig-ease)}
    #skycord-panel .bl-srv-btn:hover,#skycord-panel .bl-srv-dd.open .bl-srv-btn{background:rgba(255,255,255,.09);border-color:rgba(255,255,255,.22);color:#fff}
    #skycord-panel .bl-srv-dd.filtered .bl-srv-btn{border-color:rgba(255,255,255,.45);background:rgba(255,255,255,.12);color:#ffffff}
    #skycord-panel .bl-srv-btn svg.bl-srv-chev{width:14px;height:14px;margin-left:2px;transition:transform .2s var(--ig-ease)}
    #skycord-panel .bl-srv-dd.open .bl-srv-btn svg.bl-srv-chev{transform:rotate(180deg)}
    #skycord-panel .bl-srv-menu{position:absolute;top:calc(100% + 6px);right:0;z-index:30;min-width:240px;max-width:300px;max-height:270px;
        overflow-y:auto;padding:6px;border-radius:12px;background:var(--ig-popup);border:1px solid rgba(255,255,255,.12);
        box-shadow:0 16px 40px rgba(0,0,0,.7);display:none;flex-direction:column;gap:2px;scrollbar-width:thin}
    #skycord-panel .bl-srv-dd.open .bl-srv-menu{display:flex}
    #skycord-panel .bl-srv-opt{display:flex;align-items:center;gap:8px;width:100%;height:30px;padding:0 9px;border-radius:8px;
        font:500 12px var(--ig-font);color:var(--ig-feature);cursor:pointer;text-align:left;transition:background-color .14s,color .14s}
    #skycord-panel .bl-srv-opt:hover{background:rgba(255,255,255,.08);color:#ffffff}
    #skycord-panel .bl-srv-opt.active{background:#ffffff;color:#09090b;font-weight:700}
    #skycord-panel .bl-srv-opt .bl-cat-count{margin-left:auto;flex:none}
    #skycord-panel .bl-srv-opt.active .bl-cat-count{background:rgba(9,9,11,.14);color:#09090b}
    #skycord-panel .bl-srv-ico{width:16px;height:16px;border-radius:5px;flex:none;object-fit:cover}
    #skycord-panel .bl-srv-txt{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    #skycord-panel .bl-where.click{cursor:pointer;transition:border-color .15s,color .15s}
    #skycord-panel .bl-where.click:hover{border-color:rgba(255,255,255,.4);color:#ffffff}
    #skycord-panel .bl-list{margin-top:10px;gap:6px;border:0;background:none;border-radius:0;overflow:visible}
    #skycord-panel .bl-item{padding:11px 48px 11px 14px;gap:12px;border:1px solid rgba(255,255,255,.08)!important;border-radius:12px;
        background:rgba(255,255,255,.028);box-shadow:inset 3px 0 0 var(--ig-danger);content-visibility:auto;contain-intrinsic-size:auto 48px;
        transition:background-color .16s var(--ig-ease)}
    #skycord-panel .bl-item:hover{background:rgba(255,255,255,.055);transform:none}
    #skycord-panel .bl-av{width:32px;height:32px;border-radius:9px;opacity:1}
    #skycord-panel .bl-name{font-size:13px;font-weight:700;color:#ffffff}
    #skycord-panel .bl-where,#skycord-panel .bl-cat-tag{font-size:10.5px;border-radius:6px;padding:1px 7px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.09);color:var(--ig-feature2)}
    #skycord-panel .bl-tag{border-radius:6px;font-size:10px;background:rgba(242,95,102,.18);color:var(--ig-danger)}
    #skycord-panel .bl-text{font-size:12.5px;color:var(--ig-title)}
    #skycord-panel .bl-time,#skycord-panel .bl-note{font-size:11px;color:var(--ig-secondary);font-family:var(--ig-mono)}
    #skycord-panel .bl-att a{color:#ffffff;text-decoration:underline}
    #skycord-panel .bl-x{top:10px;right:10px;width:28px;height:28px;border-radius:8px}
    #skycord-panel .bl-x:hover{background:rgba(242,95,102,.18);color:var(--ig-danger);transform:none}
    #skycord-panel .fc-empty-wrap{margin-top:12px;padding:42px 20px;border-radius:14px;border:1px dashed rgba(255,255,255,.14);background:rgba(255,255,255,.02)}
    #skycord-panel .fc-empty-title{font-size:14px;font-weight:700;color:#ffffff}
    #skycord-panel .fc-empty-desc{font-size:12.5px;color:var(--ig-feature2)}

    /* themes */
    #skycord-panel .bt-add{margin-top:2px;gap:8px}
    #skycord-panel .bt-input{height:34px}
    #skycord-panel .bt-bar{gap:8px;margin-top:8px}
    #skycord-panel .bt-list{gap:8px;margin-top:14px}
    #skycord-panel .bt-item{padding:12px 14px;gap:12px;border-radius:12px;border:1px solid rgba(255,255,255,.08);background:rgba(255,255,255,.028);
        transition:background-color .18s var(--ig-ease),border-color .18s var(--ig-ease)}
    #skycord-panel .bt-item:hover{border-color:rgba(255,255,255,.26);background:rgba(255,255,255,.05)}
    #skycord-panel .bt-item.on{border-color:rgba(255,255,255,.55);background:rgba(255,255,255,.075);box-shadow:inset 3px 0 0 #ffffff}
    #skycord-panel .bt-name{font-size:14px;font-weight:700;color:#ffffff}
    #skycord-panel .bt-tag{font-size:10px;border-radius:6px;background:rgba(255,255,255,.07);color:var(--ig-feature2)}
    #skycord-panel .bt-desc{font-size:12px;color:var(--ig-feature2)}
    #skycord-panel .bt-sub{font-size:11px;color:var(--ig-secondary);font-family:var(--ig-mono)}
    #skycord-panel .bt-sm{height:28px!important;padding:0 11px!important;font-size:11.5px!important}
    #skycord-panel .bt-del.armed{background:rgba(242,95,102,.22)!important;color:#fff!important;box-shadow:inset 0 0 0 1px rgba(242,95,102,.65)!important}
    #skycord-panel .bt-status{font-size:12px}
    #skycord-panel .bt-status.ok{color:var(--ig-success)} #skycord-panel .bt-status.err{color:var(--ig-danger)}
    #skycord-panel .bt-empty{border-radius:13px;border-color:rgba(255,255,255,.14);background:rgba(255,255,255,.02);font-size:12.5px}

    /* banners */
    #skycord-panel .fc-banner{display:flex;align-items:center;gap:12px;margin:0 0 12px;padding:10px 12px 10px 14px;border-radius:12px;
        border:1px solid rgba(255,255,255,.09);background:rgba(255,255,255,.035);font-size:12.5px;color:var(--ig-title)}
    #skycord-panel .fc-banner b{flex:none;font-weight:700}
    #skycord-panel .fc-banner span{flex:1;min-width:0;color:var(--ig-feature2)}
    #skycord-panel .fc-banner .fc-btn{height:28px!important;padding:0 11px!important;font-size:12px!important;flex:none}
    #skycord-panel .fc-banner.warn{box-shadow:inset 3px 0 0 var(--ig-caution)} #skycord-panel .fc-banner.warn b{color:var(--ig-caution)}
    #skycord-panel .fc-banner.bad{box-shadow:inset 3px 0 0 var(--ig-danger)} #skycord-panel .fc-banner.bad b{color:var(--ig-danger)}
    #skycord-panel .fc-banner.info{box-shadow:inset 3px 0 0 #ffffff} #skycord-panel .fc-banner.info b{color:#ffffff}

    /* status tab */
    #skycord-panel .st-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:10px;margin-bottom:10px}
    #skycord-panel .st-card{border:1px solid rgba(255,255,255,.085);border-radius:13px;background:rgba(255,255,255,.028);min-width:0}
    #skycord-panel .st-card>header{height:36px;display:flex;align-items:center;padding:0 14px;font-weight:700;font-size:12.5px;color:#ffffff;
        background:rgba(255,255,255,.035);border-bottom:1px solid rgba(255,255,255,.07);border-radius:13px 13px 0 0}
    #skycord-panel .st-body{padding:8px 14px 12px}
    #skycord-panel .st-kv{display:flex;justify-content:space-between;gap:12px;padding:6px 0;border-bottom:1px solid rgba(255,255,255,.06);font-size:12px}
    #skycord-panel .st-kv span{color:var(--ig-feature2)}
    #skycord-panel .st-kv b{font-weight:600;color:#ffffff;text-align:right;word-break:break-all;font-family:var(--ig-mono);font-size:11.5px}
    #skycord-panel .st-kv b.ok{color:var(--ig-success)} #skycord-panel .st-kv b.bad{color:var(--ig-danger)} #skycord-panel .st-kv b.warn{color:var(--ig-caution)}

    /* performance / resource allocator tab */
    #skycord-panel .sc-perf-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:10px;margin-bottom:14px}
    #skycord-panel .sc-perf-stat{padding:12px 14px;border-radius:12px;background:rgba(255,255,255,.032);border:1px solid rgba(255,255,255,.085);
        display:flex;flex-direction:column;gap:3px;min-width:0}
    #skycord-panel .sc-perf-stat small{font-size:10.5px;font-weight:700;letter-spacing:.07em;text-transform:uppercase;color:var(--ig-secondary)}
    #skycord-panel .sc-perf-stat b{font:700 18px var(--ig-font);color:#ffffff;letter-spacing:-.015em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    #skycord-panel .sc-perf-stat span{font:500 11px var(--ig-mono);color:var(--ig-feature2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    #skycord-panel .sc-perf-presets{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:9px;margin-bottom:14px}
    #skycord-panel .sc-perf-preset{display:flex;flex-direction:column;align-items:flex-start;gap:4px;padding:11px 13px;border-radius:12px;text-align:left;
        background:rgba(255,255,255,.03);border:1px solid rgba(255,255,255,.09);color:var(--ig-feature);cursor:pointer;
        transition:background-color .16s var(--ig-ease),border-color .16s var(--ig-ease),transform .14s var(--ig-ease)}
    #skycord-panel .sc-perf-preset:hover{background:rgba(255,255,255,.07);border-color:rgba(255,255,255,.24);color:#ffffff}
    #skycord-panel .sc-perf-preset:active{transform:scale(.985)}
    #skycord-panel .sc-perf-preset.on{background:#ffffff;border-color:#ffffff;color:#09090b}
    #skycord-panel .sc-perf-preset b{font-size:13px;font-weight:700;color:inherit}
    #skycord-panel .sc-perf-preset span{font-size:11px;line-height:1.35;color:var(--ig-secondary)}
    #skycord-panel .sc-perf-preset.on span{color:#3f3f46}
    #skycord-panel .sc-perf-seg{display:inline-flex;flex-wrap:wrap;gap:5px}
    #skycord-panel .sc-perf-seg button{height:28px;padding:0 10px;border-radius:8px;font:600 11.5px var(--ig-font);
        background:rgba(255,255,255,.045);border:1px solid rgba(255,255,255,.1);color:var(--ig-feature2);cursor:pointer;
        transition:background-color .15s var(--ig-ease),color .15s var(--ig-ease),border-color .15s var(--ig-ease)}
    #skycord-panel .sc-perf-seg button:hover{background:rgba(255,255,255,.1);color:#ffffff;border-color:rgba(255,255,255,.22)}
    #skycord-panel .sc-perf-seg button.on{background:#ffffff;border-color:#ffffff;color:#09090b;font-weight:700}
    #skycord-panel .sc-perf-rowmeta{display:flex;flex-direction:column;gap:2px;min-width:0}
    #skycord-panel .sc-perf-rowmeta small{font-size:11.5px;color:var(--ig-secondary);font-weight:400}
    #skycord-panel .sc-perf-tag{display:inline-block;margin-left:6px;padding:1px 6px;border-radius:999px;font:700 9.5px var(--ig-mono);
        letter-spacing:.04em;text-transform:uppercase;background:rgba(255,255,255,.08);color:#e4e4e7;vertical-align:1px}
    #skycord-panel .sc-perf-tag.live{background:rgba(74,222,128,.16);color:var(--ig-success)}
    #skycord-panel .sc-perf-foot{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-top:14px;padding-top:12px;
        border-top:1px solid rgba(255,255,255,.075)}
    #skycord-panel .sc-perf-bar{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px 16px;padding:11px 15px;margin-bottom:14px;
        border-radius:12px;background:rgba(255,255,255,.03);border:1px solid rgba(255,255,255,.08)}
    #skycord-panel .sc-perf-bar-items{display:flex;align-items:center;flex-wrap:wrap;gap:8px 18px;font-size:12.5px;color:var(--ig-feature2)}
    #skycord-panel .sc-perf-bar-items b{color:#ffffff;font-weight:700;margin-left:5px}
    #skycord-panel .sc-adv-btn{display:flex;align-items:center;justify-content:space-between;width:100%;padding:10px 2px;margin-top:4px;
        border:0;border-top:1px solid rgba(255,255,255,.07);background:transparent;color:var(--ig-secondary);font:600 12.5px var(--ig-font);cursor:pointer;
        transition:color .15s var(--ig-ease)}
    #skycord-panel .sc-adv-btn:hover{color:#ffffff}
    #skycord-panel .sc-adv-btn span{font:600 11px var(--ig-mono);opacity:.8}
    #skycord-panel .sc-adv-body{display:none;padding-top:2px}
    #skycord-panel .sc-adv-body.open{display:block}
    #skycord-panel .sc-sys-hero{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;padding:14px 16px;margin-bottom:14px;
        border-radius:13px;background:rgba(255,255,255,.035);border:1px solid rgba(255,255,255,.09)}
    #skycord-panel .sc-sys-state{display:flex;align-items:center;gap:10px}
    #skycord-panel .sc-sys-dot{width:9px;height:9px;border-radius:50%;background:var(--ig-success);box-shadow:0 0 10px rgba(74,222,128,.75);flex:none}
    #skycord-panel .sc-sys-dot.warn{background:var(--ig-caution);box-shadow:0 0 10px rgba(250,204,21,.7)}
    #skycord-panel .sc-sys-dot.bad{background:var(--ig-danger);box-shadow:0 0 10px rgba(242,95,102,.8)}
    #skycord-panel .sc-sys-state b{display:block;font:700 14px var(--ig-font);color:#ffffff}
    #skycord-panel .sc-sys-state small{display:block;font-size:12px;color:var(--ig-secondary);margin-top:1px}
    #skycord-panel .sc-sys-about{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px 16px;padding:13px 16px;margin-top:12px;
        border-radius:13px;background:rgba(255,255,255,.025);border:1px solid rgba(255,255,255,.075);font-size:12px;color:var(--ig-secondary)}
    #skycord-panel .sc-sys-about b{color:#ffffff;font-weight:700}

    /* plugin favorites star button on tile */
    #skycord-panel .sc-tile-star{position:absolute;top:7px;right:24px;z-index:2;width:24px;height:24px;border-radius:7px;display:inline-flex;align-items:center;justify-content:center;
        background:transparent;border:1px solid transparent;color:#a1a1aa;opacity:0;transform:scale(.9);
        transition:opacity .16s var(--ig-ease),transform .16s var(--ig-ease),color .16s var(--ig-ease),background-color .16s var(--ig-ease)}
    #skycord-panel .sc-tile:hover .sc-tile-star,#skycord-panel .sc-tile-star.on{opacity:1;transform:scale(1)}
    #skycord-panel .sc-tile-star:hover{background:rgba(255,255,255,.1);color:#ffffff}
    #skycord-panel .sc-tile-star.on{color:#ffffff}
    #skycord-panel .sc-tile-star svg{width:13px!important;height:13px!important;fill:none!important;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
    #skycord-panel .sc-tile-star.on svg{fill:#ffffff!important}

    /* Mod Profiles tab (OneClient Profiles mirror) */
    #skycord-panel .sc-prof-create{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:2px 0 16px;padding:12px 14px;border-radius:13px;
        background:rgba(255,255,255,.03);border:1px solid rgba(255,255,255,.085)}
    #skycord-panel .sc-prof-create .fc-input{flex:1 1 220px;min-width:180px;height:34px!important;padding:0 12px!important}
    #skycord-panel .sc-prof-sec{margin:16px 0 10px;font:700 11px var(--ig-mono);letter-spacing:.09em;text-transform:uppercase;color:var(--ig-secondary)}
    #skycord-panel .sc-prof-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(270px,1fr));gap:12px}
    #skycord-panel .sc-prof-card{display:flex;flex-direction:column;gap:10px;padding:15px 16px;border-radius:14px;
        background:rgba(255,255,255,.03);border:1px solid rgba(255,255,255,.085);
        transition:border-color .18s var(--ig-ease),background-color .18s var(--ig-ease),transform .18s var(--ig-ease)}
    #skycord-panel .sc-prof-card:hover{border-color:rgba(255,255,255,.26);background:rgba(255,255,255,.05);transform:translate3d(0,-2px,0)}
    #skycord-panel .sc-prof-card.active{border-color:#ffffff;background:rgba(255,255,255,.065)}
    #skycord-panel .sc-prof-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
    #skycord-panel .sc-prof-head b{font:700 14.5px var(--ig-font);color:#ffffff;letter-spacing:-.01em}
    #skycord-panel .sc-prof-badge{padding:2px 8px;border-radius:999px;font:700 10px var(--ig-mono);letter-spacing:.04em;text-transform:uppercase;
        background:rgba(255,255,255,.08);color:#d4d4d8}
    #skycord-panel .sc-prof-card.active .sc-prof-badge{background:#ffffff;color:#09090b}
    #skycord-panel .sc-prof-desc{font-size:12px;line-height:1.45;color:var(--ig-feature2);margin:0}
    #skycord-panel .sc-prof-tags{display:flex;flex-wrap:wrap;gap:5px}
    #skycord-panel .sc-prof-tags span{padding:2px 7px;border-radius:6px;font:600 10.5px var(--ig-mono);
        background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.08);color:#a1a1aa}
    #skycord-panel .sc-prof-actions{display:flex;align-items:center;gap:7px;margin-top:auto;padding-top:6px}
    #skycord-panel .sc-prof-actions .fc-btn{height:30px!important;padding:0 12px!important;font-size:12px!important}

    /* Global Spotlight Command Palette (Alt+K / Ctrl+Shift+P anywhere, Ctrl+K in Skycord) */
    .sc-cmdk-backdrop{position:fixed;inset:0;z-index:100080;background:rgba(5,5,8,.72);display:flex;align-items:flex-start;justify-content:center;
        padding-top:min(14vh,120px);animation:sc-cmdk-fade .14s cubic-bezier(.22,1,.36,1) both}
    @keyframes sc-cmdk-fade{from{opacity:0}to{opacity:1}}
    .sc-cmdk{width:min(620px,calc(100vw - 28px));max-height:min(520px,74vh);display:flex;flex-direction:column;border-radius:16px;overflow:hidden;
        background:#0d0d11;border:1px solid rgba(255,255,255,.16);box-shadow:0 28px 80px rgba(0,0,0,.85),0 0 0 1px rgba(0,0,0,.5);
        font-family:var(--ig-font,"gg sans","Inter","Segoe UI",system-ui,sans-serif);color:#f4f4f5;
        animation:sc-cmdk-pop .17s cubic-bezier(.22,1,.36,1) both}
    @keyframes sc-cmdk-pop{from{opacity:0;transform:translate3d(0,-10px,0) scale(.98)}to{opacity:1;transform:none}}
    .sc-cmdk-head{display:flex;align-items:center;gap:11px;padding:13px 16px;border-bottom:1px solid rgba(255,255,255,.09);background:rgba(255,255,255,.02)}
    .sc-cmdk-head svg{width:17px;height:17px;color:#a1a1aa;fill:currentColor;flex:none}
    .sc-cmdk-in{flex:1;background:transparent;border:0;outline:none;color:#ffffff;font:600 14.5px var(--ig-font,system-ui,sans-serif)}
    .sc-cmdk-in::placeholder{color:#71717a;font-weight:500}
    .sc-cmdk-kbd{padding:2px 7px;border-radius:6px;font:600 10.5px var(--ig-mono,monospace);background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.1);color:#a1a1aa}
    .sc-cmdk-list{flex:1;overflow-y:auto;padding:7px;display:flex;flex-direction:column;gap:2px;scrollbar-width:thin;scrollbar-color:rgba(255,255,255,.18) transparent}
    .sc-cmdk-sec{padding:7px 10px 4px;font:700 10px var(--ig-mono,monospace);letter-spacing:.09em;text-transform:uppercase;color:#71717a}
    .sc-cmdk-item{all:unset;box-sizing:border-box;width:100%;display:flex;align-items:center;gap:11px;padding:9px 11px;border-radius:10px;cursor:pointer;
        color:#e4e4e7;transition:background-color .12s cubic-bezier(.22,1,.36,1),color .12s cubic-bezier(.22,1,.36,1)}
    .sc-cmdk-item:hover,.sc-cmdk-item.sel{background:rgba(255,255,255,.09);color:#ffffff}
    .sc-cmdk-item.sel{box-shadow:inset 2px 0 0 #ffffff}
    .sc-cmdk-ico{width:28px;height:28px;border-radius:8px;flex:none;display:flex;align-items:center;justify-content:center;
        background:rgba(255,255,255,.055);border:1px solid rgba(255,255,255,.09);color:#d4d4d8}
    .sc-cmdk-ico svg{width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:1.85;stroke-linecap:round;stroke-linejoin:round}
    .sc-cmdk-ico.filled svg{fill:currentColor;stroke:none}
    .sc-cmdk-meta{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px}
    .sc-cmdk-meta b{font:600 13px var(--ig-font,system-ui,sans-serif);color:#ffffff;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .sc-cmdk-meta small{font-size:11.5px;color:#71717a;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .sc-cmdk-pill{padding:2px 8px;border-radius:999px;font:700 10px var(--ig-mono,monospace);letter-spacing:.04em;text-transform:uppercase;
        background:rgba(255,255,255,.06);color:#a1a1aa;flex:none}
    .sc-cmdk-pill.on{background:#ffffff;color:#09090b}
    .sc-cmdk-foot{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 14px;border-top:1px solid rgba(255,255,255,.075);
        background:rgba(255,255,255,.018);font:500 11px var(--ig-mono,monospace);color:#71717a}

    /* Cinematic Skycord Launch Island (unforgettable startup banner) */
    .sc-island{position:fixed;top:16px;left:50%;transform:translate3d(-50%,0,0);z-index:100070;
        display:flex;align-items:center;gap:12px;padding:10px 14px 12px 14px;border-radius:16px;cursor:pointer;user-select:none;overflow:hidden;
        background:rgba(10,10,14,.96);border:1px solid rgba(255,255,255,.18);
        box-shadow:0 22px 54px rgba(0,0,0,.78),0 0 0 1px rgba(0,0,0,.5);
        font-family:var(--ig-font,"gg sans","Inter","Segoe UI",system-ui,sans-serif);color:#ffffff;
        animation:sc-island-in .32s cubic-bezier(.22,1,.36,1) both}
    .sc-island.out{animation:sc-island-out .22s cubic-bezier(.4,0,1,1) forwards}
    @keyframes sc-island-in{from{opacity:0;transform:translate3d(-50%,-18px,0) scale(.95)}to{opacity:1;transform:translate3d(-50%,0,0) scale(1)}}
    @keyframes sc-island-out{to{opacity:0;transform:translate3d(-50%,-14px,0) scale(.96)}}
    .sc-island-ico{width:34px;height:34px;border-radius:10px;flex:none;display:flex;align-items:center;justify-content:center;
        background:#ffffff;color:#09090b}
    .sc-island-ico svg{width:19px;height:19px;fill:currentColor}
    .sc-island-txt{display:flex;flex-direction:column;gap:1px;min-width:0}
    .sc-island-txt b{font:800 12.5px var(--ig-font,system-ui,sans-serif);letter-spacing:.12em;text-transform:uppercase;color:#ffffff;display:flex;align-items:center;gap:7px}
    .sc-island-txt b em{font-style:normal;padding:1px 6px;border-radius:999px;font:700 9.5px var(--ig-mono,monospace);letter-spacing:.04em;background:rgba(255,255,255,.12);color:#e4e4e7}
    .sc-island-txt small{font-size:11.5px;color:#a1a1aa;white-space:nowrap}
    .sc-island-btn{all:unset;box-sizing:border-box;height:28px;padding:0 11px;border-radius:8px;margin-left:6px;
        background:#ffffff;color:#09090b;font:700 11.5px var(--ig-font,system-ui,sans-serif);display:inline-flex;align-items:center;cursor:pointer;flex:none}
    .sc-island-btn:hover{background:#e4e4e7}
    .sc-island-bar{position:absolute;left:0;right:0;bottom:0;height:2px;background:rgba(255,255,255,.12)}
    .sc-island-bar i{display:block;height:100%;width:100%;background:#ffffff;transform-origin:left center;animation:sc-island-prog var(--sc-dur,4.4s) linear forwards}
    .sc-island:hover .sc-island-bar i{animation-play-state:paused}
    @keyframes sc-island-prog{from{transform:scaleX(1)}to{transform:scaleX(0)}}

    /* First-launch Skycord Setup Wizard */
    .sc-onboard-bg{position:fixed;inset:0;z-index:100090;background:rgba(5,5,8,.82);display:flex;align-items:center;justify-content:center;padding:18px;
        animation:sc-cmdk-fade .18s cubic-bezier(.22,1,.36,1) both}
    .sc-onboard{width:min(660px,calc(100vw - 32px));max-height:calc(100vh - 36px);overflow-y:auto;padding:24px 26px;border-radius:18px;
        background:#0d0d11;border:1px solid rgba(255,255,255,.16);box-shadow:0 30px 90px rgba(0,0,0,.88);
        font-family:var(--ig-font,"gg sans","Inter","Segoe UI",system-ui,sans-serif);color:#f4f4f5;
        animation:sc-cmdk-pop .22s cubic-bezier(.22,1,.36,1) both}
    .sc-onboard-hero{display:flex;align-items:center;gap:14px;margin-bottom:18px}
    .sc-onboard-logo{width:46px;height:46px;border-radius:13px;background:#ffffff;color:#09090b;display:flex;align-items:center;justify-content:center;flex:none}
    .sc-onboard-logo svg{width:26px;height:26px;fill:currentColor}
    .sc-onboard-hero h2{margin:0;font:800 20px var(--ig-font,system-ui,sans-serif);color:#ffffff;letter-spacing:-.02em}
    .sc-onboard-hero p{margin:3px 0 0;font-size:12.5px;color:#a1a1aa}
    .sc-onboard-sec{margin:16px 0 8px;font:700 10.5px var(--ig-mono,monospace);letter-spacing:.09em;text-transform:uppercase;color:#71717a}
    .sc-onboard-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px}
    .sc-onboard-opt{all:unset;box-sizing:border-box;display:flex;flex-direction:column;gap:4px;padding:11px 13px;border-radius:12px;cursor:pointer;
        background:rgba(255,255,255,.035);border:1px solid rgba(255,255,255,.1);color:#e4e4e7;
        transition:background-color .15s,border-color .15s}
    .sc-onboard-opt:hover{background:rgba(255,255,255,.07);border-color:rgba(255,255,255,.24);color:#ffffff}
    .sc-onboard-opt.on{background:#ffffff;border-color:#ffffff;color:#09090b}
    .sc-onboard-opt b{font-size:13px;font-weight:700;color:inherit}
    .sc-onboard-opt small{font-size:11px;line-height:1.35;color:#71717a}
    .sc-onboard-opt.on small{color:#3f3f46}
    .sc-onboard-keys{display:flex;flex-wrap:wrap;gap:8px;margin-top:16px;padding:10px 12px;border-radius:11px;background:rgba(255,255,255,.03);border:1px solid rgba(255,255,255,.075);font-size:11.5px;color:#a1a1aa}
    .sc-onboard-keys span{display:inline-flex;align-items:center;gap:6px}
    .sc-onboard-foot{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:20px;padding-top:14px;border-top:1px solid rgba(255,255,255,.08)}
    .sc-onboard-btn{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:8px;height:36px;padding:0 16px;
        border-radius:10px;cursor:pointer;user-select:none;font:700 12.5px var(--ig-font,"gg sans","Inter",system-ui,sans-serif);
        background:#ffffff;color:#09090b;box-shadow:0 4px 16px rgba(255,255,255,.14);
        transition:background-color .16s cubic-bezier(.22,1,.36,1),transform .14s cubic-bezier(.22,1,.36,1),border-color .16s}
    .sc-onboard-btn:hover{background:#e4e4e7;transform:translate3d(0,-1px,0)}
    .sc-onboard-btn:active{transform:scale(.97)}
    .sc-onboard-btn svg{width:14px!important;height:14px!important;fill:currentColor;flex:none}
    .sc-onboard-btn.sec{background:rgba(255,255,255,.055);color:#e4e4e7;border:1px solid rgba(255,255,255,.12);box-shadow:none}
    .sc-onboard-btn.sec:hover{background:rgba(255,255,255,.11);border-color:rgba(255,255,255,.24);color:#ffffff;transform:none}

    /* Cinematic Full-Screen Skycord Startup Intro Animation (100% GPU transform/opacity) */
    #sc-intro{position:fixed;inset:0;z-index:2147483640;display:flex;flex-direction:column;align-items:center;justify-content:center;
        background:#060609;color:#ffffff;overflow:hidden;user-select:none;cursor:pointer;
        font-family:var(--ig-font,"gg sans","Inter","Segoe UI",system-ui,sans-serif);
        animation:sc-intro-bg-in .22s cubic-bezier(.22,1,.36,1) both}
    #sc-intro.out{animation:sc-intro-out .42s cubic-bezier(.22,1,.36,1) forwards;pointer-events:none}
    @keyframes sc-intro-bg-in{from{opacity:0}to{opacity:1}}
    @keyframes sc-intro-out{to{opacity:0;transform:scale(1.035)}}
    #sc-intro .sc-intro-glow{position:absolute;width:460px;height:460px;border-radius:50%;pointer-events:none;
        background:radial-gradient(circle,rgba(255,255,255,.14) 0%,rgba(255,255,255,.04) 36%,transparent 70%);
        animation:sc-intro-glow 1.8s cubic-bezier(.22,1,.36,1) both}
    @keyframes sc-intro-glow{0%{opacity:0;transform:scale(.5)}45%{opacity:1;transform:scale(1.08)}100%{opacity:.78;transform:scale(1)}}
    #sc-intro .sc-intro-mark{position:relative;display:flex;align-items:center;justify-content:center;width:84px;height:84px;margin-bottom:24px}
    #sc-intro .sc-intro-ring,#sc-intro .sc-intro-ring2{position:absolute;inset:-6px;border-radius:26px;border:1px solid rgba(255,255,255,.35);pointer-events:none;
        animation:sc-intro-ring 1.35s cubic-bezier(.16,1,.3,1) .12s both}
    #sc-intro .sc-intro-ring2{border-color:rgba(255,255,255,.18);animation-delay:.32s}
    @keyframes sc-intro-ring{0%{opacity:0;transform:scale(.72)}30%{opacity:.9}100%{opacity:0;transform:scale(1.72)}}
    #sc-intro .sc-intro-emblem{position:relative;z-index:2;width:78px;height:78px;border-radius:22px;display:flex;align-items:center;justify-content:center;
        background:#ffffff;color:#060609;box-shadow:0 0 46px rgba(255,255,255,.26),0 18px 50px rgba(0,0,0,.75);
        animation:sc-intro-emblem .62s cubic-bezier(.16,1,.3,1) .06s both}
    #sc-intro .sc-intro-emblem svg{width:44px;height:44px;fill:currentColor}
    @keyframes sc-intro-emblem{0%{opacity:0;transform:translate3d(0,18px,0) scale(.7)}100%{opacity:1;transform:translate3d(0,0,0) scale(1)}}
    #sc-intro .sc-intro-title{position:relative;z-index:2;margin:0;font:800 32px/1 var(--ig-font,"gg sans","Inter",system-ui,sans-serif);
        letter-spacing:.3em;text-indent:.3em;text-transform:uppercase;
        background:linear-gradient(105deg,#a1a1aa 0%,#ffffff 42%,#ffffff 58%,#71717a 100%);background-size:220% 100%;
        -webkit-background-clip:text;background-clip:text;color:transparent;
        animation:sc-intro-word .72s cubic-bezier(.16,1,.3,1) .24s both,sc-intro-sheen 1.4s ease-in-out .35s both}
    @keyframes sc-intro-word{0%{opacity:0;transform:translate3d(0,14px,0) scale(.96)}100%{opacity:1;transform:none}}
    @keyframes sc-intro-sheen{0%{background-position:100% 0}100%{background-position:0% 0}}
    #sc-intro .sc-intro-sub{position:relative;z-index:2;margin:10px 0 24px;font:600 11px var(--ig-mono,ui-monospace,Consolas,monospace);
        letter-spacing:.18em;text-transform:uppercase;color:#71717a;
        animation:sc-intro-sub .55s cubic-bezier(.22,1,.36,1) .44s both}
    @keyframes sc-intro-sub{from{opacity:0;transform:translate3d(0,8px,0)}to{opacity:1;transform:none}}
    #sc-intro .sc-intro-track{position:relative;z-index:2;width:210px;height:2px;border-radius:999px;background:rgba(255,255,255,.12);overflow:hidden;
        animation:sc-intro-sub .4s ease .42s both}
    #sc-intro .sc-intro-fill{height:100%;width:100%;background:#ffffff;transform-origin:left center;
        animation:sc-intro-bar 1.38s cubic-bezier(.22,1,.36,1) .36s both}
    @keyframes sc-intro-bar{from{transform:scaleX(0)}to{transform:scaleX(1)}}
    #sc-intro .sc-intro-hint{position:absolute;bottom:26px;font:500 10.5px var(--ig-mono,monospace);letter-spacing:.1em;text-transform:uppercase;
        color:rgba(255,255,255,.28);animation:sc-intro-sub .5s ease .65s both}
    #sc-intro.has-notes{cursor:default;padding:24px 18px}
    #sc-intro.has-notes .sc-intro-mark{width:64px;height:64px;margin-bottom:16px}
    #sc-intro.has-notes .sc-intro-emblem{width:60px;height:60px;border-radius:17px}
    #sc-intro.has-notes .sc-intro-emblem svg{width:34px;height:34px}
    #sc-intro.has-notes .sc-intro-title{font-size:24px}
    #sc-intro.has-notes .sc-intro-sub{margin:8px 0 18px;color:#a1a1aa}
    #sc-intro .sc-intro-card{position:relative;z-index:2;width:min(560px,calc(100vw - 36px));max-height:min(440px,calc(100vh - 220px));
        display:flex;flex-direction:column;border-radius:16px;overflow:hidden;
        background:#0d0d11;border:1px solid rgba(255,255,255,.15);box-shadow:0 28px 80px rgba(0,0,0,.85);
        text-align:left;user-select:text;animation:sc-intro-card-in .48s cubic-bezier(.16,1,.3,1) .3s both}
    @keyframes sc-intro-card-in{0%{opacity:0;transform:translate3d(0,18px,0) scale(.97)}100%{opacity:1;transform:none}}
    #sc-intro .sc-intro-chead{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 16px;
        border-bottom:1px solid rgba(255,255,255,.085);background:rgba(255,255,255,.02)}
    #sc-intro .sc-intro-chead-l{display:flex;align-items:center;gap:9px;min-width:0}
    #sc-intro .sc-intro-chead b{font:800 14.5px var(--ig-font,system-ui,sans-serif);color:#ffffff;letter-spacing:-.01em}
    #sc-intro .sc-intro-ver{padding:2px 8px;border-radius:999px;font:700 10px var(--ig-mono,monospace);letter-spacing:.05em;text-transform:uppercase;
        background:#ffffff;color:#09090b;flex:none}
    #sc-intro .sc-intro-x{all:unset;box-sizing:border-box;width:28px;height:28px;border-radius:8px;display:inline-flex;align-items:center;justify-content:center;
        cursor:pointer;color:#a1a1aa;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.09);flex:none;
        transition:background-color .15s,color .15s,border-color .15s}
    #sc-intro .sc-intro-x:hover{background:rgba(255,255,255,.14);color:#ffffff;border-color:rgba(255,255,255,.24)}
    #sc-intro .sc-intro-x svg{width:14px;height:14px;fill:currentColor}
    #sc-intro .sc-intro-list{flex:1;overflow-y:auto;padding:12px 16px;display:flex;flex-direction:column;gap:9px;
        scrollbar-width:thin;scrollbar-color:rgba(255,255,255,.18) transparent}
    #sc-intro .sc-intro-item{display:flex;align-items:flex-start;gap:10px;padding:9px 11px;border-radius:10px;
        background:rgba(255,255,255,.03);border:1px solid rgba(255,255,255,.065)}
    #sc-intro .sc-intro-tag{flex:none;min-width:62px;text-align:center;padding:2px 7px;margin-top:1px;border-radius:6px;
        font:700 9.5px/1.4 var(--ig-mono,monospace);letter-spacing:.05em;text-transform:uppercase;
        background:rgba(255,255,255,.12);color:#e4e4e7}
    #sc-intro .sc-intro-tag.new{background:#ffffff;color:#09090b}
    #sc-intro .sc-intro-tag.fix{background:rgba(255,255,255,.06);color:#a1a1aa;border:1px solid rgba(255,255,255,.12)}
    #sc-intro .sc-intro-tag.removed{background:rgba(242,95,102,.18);color:#fda4af;border:1px solid rgba(242,95,102,.32)}
    #sc-intro .sc-intro-txt{flex:1;min-width:0;font:500 12.5px/1.45 var(--ig-font,system-ui,sans-serif);color:#e4e4e7}
    #sc-intro .sc-intro-cfoot{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:11px 16px;
        border-top:1px solid rgba(255,255,255,.085);background:rgba(255,255,255,.018)}
    #sc-intro .sc-intro-cfoot small{font:500 11px var(--ig-mono,monospace);color:#71717a}
    #sc-intro .sc-intro-go{all:unset;box-sizing:border-box;height:33px;padding:0 18px;border-radius:9px;cursor:pointer;
        background:#ffffff;color:#09090b;font:700 12.5px var(--ig-font,system-ui,sans-serif);display:inline-flex;align-items:center;gap:7px;
        transition:background-color .15s,transform .14s}
    #sc-intro .sc-intro-go:hover{background:#e4e4e7;transform:translate3d(0,-1px,0)}
    #sc-intro .sc-intro-go:active{transform:scale(.97)}
    #skycord-panel .st-list{display:flex;flex-direction:column;gap:4px;margin-top:8px}
    #skycord-panel .st-plug{display:flex;align-items:center;gap:8px;font-size:12px;min-width:0}
    #skycord-panel .st-plug span{flex:none;color:var(--ig-title);font-weight:600}
    #skycord-panel .st-plug em{flex:1;min-width:0;font-style:normal;color:var(--ig-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    #skycord-panel .st-none{margin-top:8px;font-size:12px;color:var(--ig-secondary)}
    #skycord-panel .st-none.ok{color:var(--ig-success)} #skycord-panel .st-none.bad{color:var(--ig-danger)}
    #skycord-panel .st-log{max-height:240px;overflow:auto;font:11px/1.55 var(--ig-mono);margin-top:6px}
    #skycord-panel .st-log div{display:flex;gap:10px;padding:3px 0;border-bottom:1px solid rgba(255,255,255,.05)}
    #skycord-panel .st-log time{flex:none;color:var(--ig-secondary)}
    #skycord-panel .st-log span{color:var(--ig-feature);word-break:break-word}
    #skycord-panel .st-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}
    #skycord-panel .st-sm{height:28px!important;padding:0 11px!important;font-size:12px!important}

    /* responsive sidebar for narrower Discord Settings pane */
    @media (max-width: 920px){
        #skycord-panel .ig-window{grid-template-columns:182px 1fr}
        #skycord-panel .ig-content{padding:14px 16px 24px}
        #skycord-panel .sc-grid{grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:10px}
    }

    /* monochrome dark-glass toast */
    .skycord-toast{font-family:var(--ig-font)!important;font-size:12.5px!important;font-weight:600!important;border-radius:12px!important;
        border:1px solid rgba(255,255,255,.14)!important;box-shadow:0 14px 36px rgba(0,0,0,.6)!important;color:#ffffff!important}
    `;

    // ---------- festive winter accent layer (stays clean monochrome black & white inside #skycord-panel) ----------
    const XMAS_CSS = `
    :root[data-bc-xmas="on"]{--ig-frost:#e4e4e7}
    [data-bc-xmas="on"] #skycord-panel .ig-window{
        background:
            radial-gradient(56% 42% at 12% 0%,rgba(255,255,255,.06),transparent 62%),
            radial-gradient(48% 44% at 92% 98%,rgba(255,255,255,.04),transparent 64%),
            var(--ig-bg)
    }
    [data-bc-xmas="on"] #skycord-panel .ig-snow{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:2}
    [data-bc-xmas="on"] #skycord-panel .ig-xmas-hat{width:17px;height:14px;flex:none;margin:-5px -4px 0 -2px;filter:drop-shadow(0 1px 3px rgba(0,0,0,.45))}
    [data-bc-xmas="on"] #skycord-panel .fc-parts{display:block!important}
    [data-bc-xmas="on"] #skycord-panel .fc-parts i{background:radial-gradient(circle,#fff,rgba(255,255,255,.45) 70%,transparent);box-shadow:0 0 6px rgba(255,255,255,.35)}

    /* Christmas string lights along top edge (both inside the panel and across Discord's top frame) */
    #skycord-panel .ig-xmas-lights,#bc-global-lights{position:absolute;top:0;left:0;right:0;height:24px;pointer-events:none;z-index:3;overflow:hidden}
    #bc-global-lights{position:fixed;top:0;left:72px;right:148px;height:22px;z-index:9991;contain:strict}
    #bc-global-snow,#bc-hover-snow{position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:9990;display:block;contain:strict}
    #bc-hover-snow{z-index:9992}
    #bc-home-cloud{width:32px;height:24px;display:block;pointer-events:none;object-fit:contain;filter:drop-shadow(0 1px 3px rgba(0,0,0,.45));transition:filter .18s ease,transform .16s cubic-bezier(.22,1,.36,1)}
    #bc-title-cloud{width:19px;height:14px;display:block;flex:none;pointer-events:none;object-fit:contain;filter:drop-shadow(0 0 6px color-mix(in srgb,var(--bc-user-accent,var(--brand-500,#9dbfea)) 40%,transparent))}
    nav[class*="guilds_"] [class*="listItem_"]:has([data-list-item-id="guildsnav___home"]) > [class*="wrapper_"][class*="overlay_"],nav[class*="guilds_"] [class*="listItem_"]:has([data-list-item-id="guildsnav___home"]) > [class*="pill_"],nav[class*="guilds_"] [class*="listItem_"]:has([data-list-item-id="guildsnav___home"]) [class*="pill_"] span{display:none!important}
    nav[class*="guilds_"] [class*="listItem_"]:has([data-list-item-id="guildsnav___home"]):hover #bc-home-cloud{transform:scale(1.06);filter:drop-shadow(0 0 8px rgba(255,255,255,.55)) drop-shadow(0 0 14px color-mix(in srgb,var(--bc-user-accent,var(--brand-500,#9dbfea)) 60%,transparent))}
    [data-list-item-id="guildsnav___home"][class*="selected_"] #bc-home-cloud,nav[class*="guilds_"] [class*="listItem_"]:has([data-list-item-id="guildsnav___home"] [class*="selected_"]) #bc-home-cloud{filter:drop-shadow(0 0 10px rgba(255,255,255,.72)) drop-shadow(0 0 20px color-mix(in srgb,var(--bc-user-accent,var(--brand-500,#9dbfea)) 82%,transparent))}
    [data-list-item-id="guildsnav___home"]:active #bc-home-cloud,nav[class*="guilds_"] [class*="listItem_"]:has([data-list-item-id="guildsnav___home"]):active #bc-home-cloud{transform:scale(.95);filter:drop-shadow(0 0 14px rgba(255,255,255,.95)) drop-shadow(0 0 26px var(--bc-user-accent,var(--brand-500,#9dbfea)))!important}
    [data-list-item-id="guildsnav___home"],[data-list-item-id="guildsnav___home"]:hover,[data-list-item-id="guildsnav___home"] [class*="childWrapper"],[data-list-item-id="guildsnav___home"]:hover [class*="childWrapper"],[data-list-item-id="guildsnav___home"] [class*="wrapper"],nav[class*="guilds_"] [class*="listItem_"]:has([data-list-item-id="guildsnav___home"]) [class*="childWrapper"]{background:transparent!important;background-color:transparent!important;box-shadow:none!important}
    #bc-home-santa-hat{position:absolute;top:2px;left:50%;margin-left:-3px;width:18px;height:15px;pointer-events:none;z-index:4;transform:rotate(15deg);filter:drop-shadow(0 1px 2px rgba(0,0,0,.45))}
    [data-bc-xmas="off"] #bc-global-lights,[data-bc-xmas="off"] #bc-global-snow,[data-bc-xmas="off"] #bc-hover-snow,[data-bc-xmas="off"] #bc-home-santa-hat{display:none!important}
    @keyframes bc-snow-gather{from{opacity:0;transform:scaleY(.15)}to{opacity:1;transform:scaleY(1)}}
    :is([data-bc-xmas="on"] [class*="tile_"],
        [data-bc-xmas="on"] [class*="privateChannels_"] [class*="interactive_"],
        [data-bc-xmas="on"] .bdf-folder-header,
        [data-bc-xmas="on"] [class*="channelTextArea_"] > [class*="scrollableContainer_"],
        [data-bc-xmas="on"] [class*="embedWrapper_"],
        [data-bc-xmas="on"] [class*="invite_"],
        [data-bc-xmas="on"] .bc-poll-card,
        [data-bc-xmas="on"] [class*="searchBarComponent_"],
        [data-bc-xmas="on"] #skycord-panel .fc-item,
        [data-bc-xmas="on"] #skycord-panel .bt-item,
        [data-bc-xmas="on"] #skycord-panel .st-card):not(.bdf-drop-combine){position:relative}
    :is([data-bc-xmas="on"] [class*="tile_"],
        [data-bc-xmas="on"] .bdf-folder-header,
        [data-bc-xmas="on"] [class*="channelTextArea_"] > [class*="scrollableContainer_"],
        [data-bc-xmas="on"] [class*="embedWrapper_"],
        [data-bc-xmas="on"] [class*="invite_"],
        [data-bc-xmas="on"] .bc-poll-card,
        [data-bc-xmas="on"] [class*="searchBarComponent_"],
        [data-bc-xmas="on"] [class*="userPopoutOuter_"],
        [data-bc-xmas="on"] [class*="userProfileModalOuter_"],
        [data-bc-xmas="on"] [class*="accountProfilePopoutWrapper_"],
        [data-bc-xmas="on"] #skycord-panel .fc-item,
        [data-bc-xmas="on"] #skycord-panel .bt-item,
        [data-bc-xmas="on"] #skycord-panel .st-card):not(.bdf-drop-combine):not(.bc-snow-shed)::after{
        content:"";position:absolute;top:0;left:8px;right:8px;height:3px;pointer-events:none;z-index:6;
        border-radius:3px 3px 2px 2px;transform-origin:top center;
        background-image:
            radial-gradient(28px 2.8px at 26px 0px,rgba(232,244,255,.44) 30%,rgba(195,226,255,.12) 72%,transparent 100%),
            radial-gradient(38px 2.6px at 105px 0px,rgba(238,247,255,.38) 28%,rgba(195,226,255,.1) 70%,transparent 100%),
            linear-gradient(to bottom,rgba(225,241,255,.22),rgba(195,226,255,.04) 65%,transparent 100%);
        background-size:137px 3px,193px 3px,100% 3px;background-repeat:repeat-x;
        animation:bc-snow-gather 4.4s ease-out both
    }
    [data-bc-xmas="on"] [class*="privateChannels_"] [class*="interactive_"]:not(.bc-snow-shed)::after{
        content:"";position:absolute;top:0;left:10px;right:10px;height:2px;pointer-events:none;z-index:6;
        border-radius:2px;transform-origin:top center;
        background-image:
            radial-gradient(32px 2px at 42px 0px,rgba(228,242,255,.22) 25%,transparent 100%),
            linear-gradient(to bottom,rgba(220,238,255,.11),transparent 100%);
        background-size:173px 2px,100% 2px;background-repeat:repeat-x;
        animation:bc-snow-gather 4.4s ease-out both
    }
    :is([data-bc-xmas="on"] [class*="tile_"],
        [data-bc-xmas="on"] [class*="privateChannels_"] [class*="interactive_"],
        [data-bc-xmas="on"] .bdf-folder-header,
        [data-bc-xmas="on"] [class*="channelTextArea_"] > [class*="scrollableContainer_"],
        [data-bc-xmas="on"] [class*="embedWrapper_"],
        [data-bc-xmas="on"] [class*="invite_"],
        [data-bc-xmas="on"] .bc-poll-card,
        [data-bc-xmas="on"] [class*="searchBarComponent_"],
        [data-bc-xmas="on"] [class*="userPopoutOuter_"],
        [data-bc-xmas="on"] [class*="userProfileModalOuter_"],
        [data-bc-xmas="on"] [class*="accountProfilePopoutWrapper_"],
        [data-bc-xmas="on"] #skycord-panel .fc-item,
        [data-bc-xmas="on"] #skycord-panel .bt-item,
        [data-bc-xmas="on"] #skycord-panel .st-card):not(.bdf-drop-combine).bc-snow-shed::after{
        content:"";position:absolute;top:0;left:8px;right:8px;height:3px;pointer-events:none;z-index:6;
        opacity:0;transform:translateY(4px) scaleY(.35);
        background-image:linear-gradient(to bottom,rgba(225,241,255,.18),transparent);
        transition:opacity .26s ease-out,transform .26s ease-out
    }
    .bsp-anim-wrap .bsp-card::after{display:none!important}
    #skycord-panel .ig-xmas-wire,#bc-global-lights .ig-xmas-wire{position:absolute;top:0;left:0;width:100%;height:18px;display:block}
    #skycord-panel .ig-xmas-bulb,#bc-global-lights .ig-xmas-bulb{position:absolute;transform:translateX(-50%);width:7px;height:11px;display:flex;flex-direction:column;align-items:center}
    #bc-global-lights .ig-xmas-bulb{transform:translateX(-50%) scale(.88)}
    #skycord-panel .ig-xmas-bulb::before,#bc-global-lights .ig-xmas-bulb::before{content:"";width:5px;height:3px;border-radius:1px 1px 0 0;background:#263241;border:1px solid rgba(255,255,255,.14);border-bottom:0;flex:none}
    #skycord-panel .ig-xmas-bulb i{display:block;width:6px;height:8px;border-radius:3px 3px 4px 4px;background:var(--c,#ffd166);
        box-shadow:0 0 5px var(--c,#ffd166);
        animation:xmas-twinkle var(--d,2.8s) var(--dl,0s) ease-in-out infinite}
    #bc-global-lights .ig-xmas-bulb i{display:block;width:6px;height:8px;border-radius:3px 3px 4px 4px;background:var(--c,#ffd166);opacity:.9}
    @keyframes xmas-twinkle{0%,100%{opacity:.48}50%{opacity:1}}

    @media (prefers-reduced-motion:reduce){
        :root:not([data-bc-motion="on"]) #skycord-panel .ig-xmas-bulb i,
        :root:not([data-bc-motion="on"]) #bc-global-lights .ig-xmas-bulb i{animation:none!important}
    }
    `;

    // ---------- celestial-style window: own sidebar + starfield ----------
    const IG_TABS = [
        ["Mods", "plugins", "Plugins", () => ICON_PLUGINS, () => listedPlugins().length],
        ["Mods", "profiles", "Profiles", () => ICON_PROFILES, () => getCustomProfiles().length + BUILTIN_PROFILES.length],
        ["Mods", "profile", "Custom Profile", () => ICON_PROFILE, () => ""],
        ["Mods", "themes", "Themes", () => ICON_THEMES, () => themeState.list.length],
        ["Skycord", "performance", "Performance", () => ICON_PERF, () => (resState && resState.needsRestart) ? "!" : ""],
        ["Skycord", "updates", "Updates", () => ICON_UPDATES, () => autoUpdateState.enabled ? "" : "off"],
        ["Skycord", "logs", "Logs", () => ICON_LOGS, () => { let n = 0; for (const s of logSources.values()) { try { n += (s.list() || []).length; } catch { } } return n; }],
        ["Skycord", "status", "System", () => ICON_STATUS, () => {
            const n = [...plugins.values()].filter(p => isEnabled(p) && p.status !== "ok" && p.status !== "waiting").length + Object.keys(loadErrors).length;
            return SAFE_MODE ? "safe" : n ? n + " !" : "";
        }]
    ];
    const ICON_CLOUD = "M19.35 10.04A7.49 7.49 0 0 0 12 4C9.11 4 6.6 5.64 5.35 8.04A5.994 5.994 0 0 0 0 14c0 3.31 2.69 6 6 6h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96z";
    const ICON_PROFILES = "M12 2L2 7l10 5 10-5-10-5zm0 11.18L4.26 9.31 2 10.5l10 5 10-5-2.26-1.19L12 13.18zm0 4L4.26 13.31 2 14.5l10 5 10-5-2.26-1.19L12 17.18z";
    const ICON_STATUS = "M3 13h4l3-8 4 14 3-6h4v-2h-5.2l-1.6 3.2L10 1 6.3 11H3z";
    const ICON_PERF = "M12 3a9 9 0 0 0-9 9c0 2.75 1.24 5.21 3.19 6.86l1.42-1.42A7 7 0 1 1 19 12c0 1.93-.78 3.68-2.05 4.95l1.42 1.42A8.96 8.96 0 0 0 21 12a9 9 0 0 0-9-9zm0 6a3 3 0 0 0-1 5.82V15h2v-.18A3 3 0 0 0 12 9zm3.54-1.54-3.18 3.18 1.41 1.41 3.18-3.18-1.41-1.41z";
    const ICON_UPDATES = "M12 4V1L8 5l4 4V6c3.31 0 6 2.69 6 6 0 1.01-.25 1.97-.7 2.8l1.46 1.46A7.93 7.93 0 0 0 20 12c0-4.42-3.58-8-8-8zm0 14c-3.31 0-6-2.69-6-6 0-1.01.25-1.97.7-2.8L5.24 7.74A7.93 7.93 0 0 0 4 12c0 4.42 3.58 8 8 8v3l4-4-4-4v3z";
    // small version badge in the sidebar: shows the commit the auto-updater last installed.
    // Hover for the repo + install time; click to copy the full SHA.
    function buildVersionBadge() {
        const sha = INFO.version ? String(INFO.version) : "";
        const short = sha ? sha.slice(0, 7) : "dev";
        const when = INFO.versionAt ? new Date(INFO.versionAt) : null;
        const updating = !sha && !!INFO.repo;   // configured for updates but not synced yet (fresh install)
        const title = sha
            ? "Skycord @ " + short
                + (INFO.repo ? "\nrepo: " + INFO.repo + (INFO.branch ? " (" + INFO.branch + ")" : "") : "")
                + (when ? "\nupdated: " + when.toLocaleString() : "")
                + "\n\nclick to copy the full commit"
            : updating
                ? "Skycord is doing its first update from " + INFO.repo + "…\nthe version shows once the updater runs (it may restart Discord once). If this stays, the updater isn't running — reinstall from a current build."
                : "Running from a local/dev copy (no tracked commit yet)";
        const label = h("span", null, sha ? "v·" + short : updating ? "updating…" : "dev build");
        const badge = h("div", { class: "ig-ver" + (sha ? "" : " dev"), role: "button", tabindex: "0", title }, h("i"), label);
        const copy = () => {
            if (!sha) return;
            const prev = label.textContent;
            try { navigator.clipboard.writeText(sha); } catch { }
            label.textContent = "copied ✓";
            setTimeout(() => { label.textContent = prev; }, 1200);
        };
        badge.addEventListener("click", copy);
        badge.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); copy(); } });
        return badge;
    }

    function buildXmasLights(opts) {
        const o = opts || {};
        const ns = "http://www.w3.org/2000/svg";
        const wire = document.createElementNS(ns, "svg");
        wire.setAttribute("class", "ig-xmas-wire");
        wire.setAttribute("viewBox", "0 0 1000 18");
        wire.setAttribute("preserveAspectRatio", "none");
        let d = "M0,2";
        const loops = o.loops || 10, step = 1000 / loops;
        for (let i = 0; i < loops; i++) {
            const x1 = i * step + step * 0.5, x2 = (i + 1) * step;
            d += " Q" + x1.toFixed(0) + ",11 " + x2.toFixed(0) + ",2";
        }
        const path = document.createElementNS(ns, "path");
        path.setAttribute("d", d);
        path.setAttribute("fill", "none");
        path.setAttribute("stroke", "#1e2c3a");
        path.setAttribute("stroke-width", "1.4");
        wire.append(path);

        const colors = ["#ff5c6c", "#ffd166", "#5ce08d", "#7ec8ff", "#ff9ebb"];
        const bulbs = [];
        const count = o.count || 24;
        for (let i = 0; i < count; i++) {
            const pct = 2.5 + (i * (95 / (count - 1)));
            // follow the wire sag (loops across 0..100%)
            const phase = ((pct / 100) * loops) % 1;
            const sag = 2 + 4.5 * Math.sin(phase * Math.PI);
            const b = h("span", {
                class: "ig-xmas-bulb",
                style: "left:" + pct.toFixed(2) + "%;top:" + sag.toFixed(1) + "px;--c:" + colors[i % colors.length] +
                    ";--d:" + (2.4 + (i % 4) * 0.35).toFixed(2) + "s;--dl:" + (-((i * 0.45) % 2.8)).toFixed(2) + "s"
            }, h("i"));
            bulbs.push(b);
        }
        const wrap = h("div", { class: "ig-xmas-lights", "aria-hidden": "true" }, wire, ...bulbs);
        if (o.id) wrap.id = o.id;
        return wrap;
    }

    function buildSantaHat() {
        const ns = "http://www.w3.org/2000/svg";
        const svg = document.createElementNS(ns, "svg");
        svg.setAttribute("class", "ig-xmas-hat");
        svg.setAttribute("viewBox", "0 0 24 20");
        svg.setAttribute("aria-hidden", "true");
        const mk = (tag, attrs) => {
            const el = document.createElementNS(ns, tag);
            for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
            return el;
        };
        svg.append(
            mk("path", { d: "M3 14 C5 5, 13 2, 20 7 L16 14 Z", fill: "#e86472" }),
            mk("path", { d: "M2 13.5 C7 12, 13 12, 17.5 13.5", fill: "none", stroke: "#f1f6ff", "stroke-width": "3.2", "stroke-linecap": "round" }),
            mk("circle", { cx: "20.2", cy: "7.5", r: "2.3", fill: "#f1f6ff" })
        );
        return svg;
    }

    let sidebarTabEls = new Map();
    let sidebarUserEls = null;
    let lastRanksRefreshAt = 0;

    function requestRanksRefresh(force) {
        const now = Date.now();
        const synced = !!(window.__skycordRanks && window.__skycordRanks.__synced);
        const minGap = synced ? 30000 : 5000;
        if (!force && now - lastRanksRefreshAt < minGap) return;
        lastRanksRefreshAt = now;
        emitIpc("cmd:ranks:refresh");
    }

    function getSidebarUserInfo() {
        let me = null;
        try {
            const US = getStore("UserStore");
            me = US && US.getCurrentUser && US.getCurrentUser();
        } catch { }

        const ranks = window.__skycordRanks || {};
        const meId = (me && me.id) ? String(me.id) : "";
        const rankEntry = meId && ranks.users ? ranks.users[meId] : null;
        const remoteProf = meId && ranks.customProfiles ? ranks.customProfiles[meId] : null;

        let localProf = null;
        try {
            const raw = localStorage.getItem("skycord_custom_profile_self");
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && typeof parsed === "object") localProf = parsed;
            }
        } catch { }

        const cleanHandle = s => String(s || "").trim().replace(/^@+/, "");
        let uname = cleanHandle(remoteProf && remoteProf.handle)
            || cleanHandle(localProf && localProf.handle)
            || String((me && (me.username || me.globalName)) || "").trim();
        if (!uname) {
            try {
                const n = document.querySelector('[class*="panels_"] [class*="nameTag_"] [class*="title_"], [class*="panels"] [class*="nameTag"] [class*="title"], [class*="panelTitleContainer"]');
                if (n && n.textContent.trim()) uname = n.textContent.trim();
            } catch { }
        }
        if (!uname) uname = "Skycord";

        let avatarUrl = "";
        let fallbackAvatarUrl = "";
        try {
            if (me) {
                if (me.id && me.avatar) {
                    const ext = String(me.avatar).startsWith("a_") ? "gif" : "png";
                    fallbackAvatarUrl = `https://cdn.discordapp.com/avatars/${me.id}/${me.avatar}.${ext}?size=80`;
                }
                if (typeof me.getAvatarURL === "function") {
                    avatarUrl = me.getAvatarURL(null, 80, true) || "";
                }
                if (!avatarUrl && fallbackAvatarUrl) avatarUrl = fallbackAvatarUrl;
                if (!avatarUrl && me.id) {
                    const idx = (me.discriminator && me.discriminator !== "0")
                        ? (Number(me.discriminator) % 5)
                        : Number((BigInt(me.id) >> 22n) % 6n);
                    avatarUrl = `https://cdn.discordapp.com/embed/avatars/${idx}.png`;
                }
            }
        } catch { }
        if (!avatarUrl) {
            try {
                const img = document.querySelector('section[class*="panels_"] img[src*="/avatars/"], section[class*="panels_"] [class*="avatar_"] img, [class*="panels"] [class*="avatar"] img, section[aria-label] [class*="avatar"] img');
                if (img && img.src) avatarUrl = img.src;
            } catch { }
        }

        let uidVal = "";
        if (rankEntry && rankEntry.uid !== undefined && rankEntry.uid !== null) {
            const rawUid = String(rankEntry.uid).trim().replace(/^uid\s*/i, "");
            if (rawUid !== "") uidVal = rawUid;
        }
        if (!uidVal && !(ranks && ranks.__synced)) {
            requestRanksRefresh(false);
        }

        return { uname, avatarUrl, fallbackAvatarUrl, uidVal };
    }

    function updateSidebarUser() {
        if (!sidebarUserEls) return;
        const { chip, ava, name, uid } = sidebarUserEls;
        const { uname, avatarUrl, fallbackAvatarUrl, uidVal } = getSidebarUserInfo();

        if (name.textContent !== uname) name.textContent = uname;

        if (uidVal !== "") {
            uid.style.display = "";
            if (uid.dataset.uid !== uidVal) {
                uid.dataset.uid = uidVal;
                uid.replaceChildren("UID ", h("em", null, uidVal));
            }
        } else {
            uid.style.display = "none";
            if (uid.dataset.uid !== "") {
                uid.dataset.uid = "";
                uid.textContent = "";
            }
        }

        const wantSrc = avatarUrl || "";
        const wantLetter = (uname[0] || "S").toUpperCase();
        const wantKey = wantSrc ? ("img:" + wantSrc) : ("txt:" + wantLetter);
        if (ava.dataset.key !== wantKey || !ava.firstChild) {
            ava.dataset.key = wantKey;
            if (wantSrc) {
                const img = h("img", { src: wantSrc, alt: "" });
                let triedFallback = false;
                img.addEventListener("error", () => {
                    if (!triedFallback && fallbackAvatarUrl && img.src !== fallbackAvatarUrl) {
                        triedFallback = true;
                        img.src = fallbackAvatarUrl;
                        return;
                    }
                    ava.dataset.key = "txt:" + wantLetter;
                    ava.replaceChildren(wantLetter);
                });
                ava.replaceChildren(img);
            } else {
                ava.replaceChildren(wantLetter);
            }
        }

        chip.title = "Open Custom Profile · " + uname + (uidVal ? " · UID " + uidVal : "");
    }

    window.addEventListener("skycord-ranks", updateSidebarUser);
    window.addEventListener("skycord-profile-save-res", updateSidebarUser);
    window.addEventListener("skycord-profile-updated", updateSidebarUser);
    window.addEventListener("skycord-state", updateSidebarUser);

    // Live apply remote Cloud Sync config changes (from Mobile <-> PC) without triggering an echo push!
    window.addEventListener("skycord-cloud-sync", ev => {
        try {
            const d = ev && ev.detail;
            if (!d || !d.configChanged || !d.config || typeof d.config !== "object") return;
            const rc = d.config;
            let anyPluginChange = false;
            if (rc.enabled && typeof rc.enabled === "object") {
                for (const [pid, val] of Object.entries(rc.enabled)) {
                    if (pid === "spotify" && !INFO.mobile) continue;
                    const want = !!val;
                    const rec = plugins.get(pid);
                    const was = rec ? isEnabled(rec) : !!config.enabled[pid];
                    if (rec && isRequired(rec) && !want) continue;
                    config.enabled[pid] = want;
                    if (rec && was !== want) {
                        anyPluginChange = true;
                        if (want) tryStart(rec, true); else stopPlugin(rec);
                    }
                }
            }
            if (rc.settings && typeof rc.settings === "object") {
                config.settings = config.settings || {};
                for (const [pid, sval] of Object.entries(rc.settings)) {
                    if (pid === "passcode-lock" || (pid === "spotify" && !INFO.mobile)) continue;
                    if (pid === "encrypt-chat" && sval && typeof sval === "object") {
                        const prevPwd = config.settings["encrypt-chat"] && config.settings["encrypt-chat"].password;
                        config.settings[pid] = Object.assign({}, sval, prevPwd ? { password: prevPwd } : {});
                    } else if (pid === "dm-folders" && sval && typeof sval === "object") {
                        const prevDmf = (config.settings["dm-folders"] && typeof config.settings["dm-folders"] === "object") ? config.settings["dm-folders"] : {};
                        config.settings[pid] = Object.assign({}, prevDmf, sval);
                    } else {
                        config.settings[pid] = sval;
                    }
                }
            }
            if (Array.isArray(rc.favorites)) config.favorites = rc.favorites.slice();
            if (Array.isArray(rc.themes)) config.themes = rc.themes.slice();
            try {
                const lsJson = configForLocalStorage();
                if (lsJson) localStorage.setItem(KEY, lsJson);
            } catch { }
            if (anyPluginChange) invalidatePanelCache(true);
            refreshPanel();
        } catch { }
    });

    const PHONE_ICON_PATH = "M17 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2zm-5 18a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5zm5-5H7V5h10v10z";

    const DESKTOP_ICON_PATH = "M4 5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-5v2h3a1 1 0 1 1 0 2H8a1 1 0 1 1 0-2h3v-2H6a2 2 0 0 1-2-2V5zm2 0v9h12V5H6z";

    function openLinkMobileModal() {
        const old = document.getElementById("sc-pair-modal");
        if (old) old.remove();
        let uid = "";
        try {
            const US = getStore("UserStore");
            const me = US && US.getCurrentUser && US.getCurrentUser();
            if (me && me.id) uid = String(me.id);
        } catch { }
        const reqId = "pr_" + Date.now();
        let rawCode = "";
        let linkedDevices = [];
        let currentDevId = "";
        let activeTab = "code";

        const fmtAgo = ts => {
            const diff = Math.max(0, Date.now() - Number(ts || 0));
            if (!ts) return "Never";
            if (diff < 60000) return "Just now";
            if (diff < 3600000) return Math.floor(diff / 60000) + "m ago";
            if (diff < 86400000) return Math.floor(diff / 3600000) + "h ago";
            return Math.floor(diff / 86400000) + "d ago";
        };

        const bg = h("div", {
            id: "sc-pair-modal",
            style: "position:fixed;inset:0;z-index:100200;background:rgba(0,0,0,.74);display:flex;align-items:center;justify-content:center;padding:16px"
        });
        const box = h("div", {
            style: "width:420px;max-width:94vw;background:#0e121b;border:1px solid rgba(157,191,234,.28);border-radius:16px;padding:20px;color:#eef3fa;font-family:var(--ig-font,Inter,sans-serif);box-shadow:0 24px 64px rgba(0,0,0,.78);text-align:center"
        });

        // Two clean tabs: Pair Code | Linked Devices
        const tabRow = h("div", {
            style: "display:grid;grid-template-columns:1fr 1fr;gap:6px;margin:12px 0 14px;padding:4px;border-radius:11px;background:#070a10;border:1px solid rgba(255,255,255,.07)"
        });
        const mkTabBtn = (key, label) => {
            const b = h("button", {
                type: "button",
                style: "height:32px;border-radius:8px;border:0;font-size:12.5px;font-weight:700;cursor:pointer;transition:all .14s"
            }, label);
            b.addEventListener("click", () => switchTab(key));
            return b;
        };
        const tabCodeBtn = mkTabBtn("code", "Pair Code");
        const tabDevBtn = mkTabBtn("devices", "Linked Devices");
        tabRow.append(tabCodeBtn, tabDevBtn);

        // Tab 1: Pair Code pane
        const codeEl = h("div", {
            style: "margin:4px 0 10px;padding:16px;border-radius:12px;background:#070a10;border:1px solid rgba(157,191,234,.32);font:800 32px/1 var(--ig-mono,Consolas,monospace);letter-spacing:.22em;color:#9dbfea;user-select:text"
        }, "······");
        const msgEl = h("div", { style: "font-size:12.5px;color:#8a97ad;margin-bottom:14px;line-height:1.5" },
            "Syncing your DM folders, enabled plugins & logs to the cloud and generating a 6-digit code...");
        const copyBtn = h("button", {
            type: "button",
            style: "display:none;padding:9px 18px;border-radius:10px;border:0;background:#9dbfea;color:#080a0f;font-weight:800;font-size:13px;cursor:pointer"
        }, "Copy Code");
        copyBtn.addEventListener("click", () => {
            if (!rawCode) return;
            try { navigator.clipboard.writeText(rawCode); copyBtn.textContent = "Copied!"; setTimeout(() => { if (copyBtn.isConnected) copyBtn.textContent = "Copy Code"; }, 1600); } catch { }
        });
        const codePane = h("div", null, codeEl, msgEl);

        // Standalone Desktop: allow claiming an existing bound Skycord account via 6-digit code
        let claimReqId = "";
        let claimStatusEl = null;
        let claimBtn = null;
        if (INFO && INFO.standalone) {
            const claimBox = h("div", {
                style: "margin-top:4px;margin-bottom:14px;padding:12px;border-radius:11px;background:#070a10;border:1px solid rgba(157,191,234,.2);text-align:left"
            });
            const claimLbl = h("div", { style: "font-size:11.5px;font-weight:700;color:#b8c7df;margin-bottom:8px" },
                "Already have Skycord on another PC or phone? Enter 6-digit code:");
            const claimRow = h("div", { style: "display:flex;gap:7px" });
            const claimInp = h("input", {
                type: "text",
                maxlength: "7",
                placeholder: "123 456",
                style: "flex:1;min-width:0;height:34px;padding:0 10px;border-radius:8px;border:1px solid rgba(157,191,234,.28);background:#0e121b;color:#fff;font:700 14px/1 var(--ig-mono,Consolas,monospace);letter-spacing:.14em;text-align:center;outline:none"
            });
            claimBtn = h("button", {
                type: "button",
                style: "flex:none;height:34px;padding:0 13px;border-radius:8px;border:0;background:#9dbfea;color:#080a0f;font-weight:800;font-size:12px;cursor:pointer"
            }, "Link PC");
            claimStatusEl = h("div", { style: "font-size:11.5px;color:#808ea6;margin-top:7px;min-height:14px" }, "");
            const submitClaim = () => {
                const digits = String(claimInp.value || "").replace(/\D/g, "");
                if (digits.length !== 6) {
                    claimStatusEl.style.color = "#f25f66";
                    claimStatusEl.textContent = "Enter all 6 digits from your other Skycord device.";
                    return;
                }
                claimReqId = "pc_" + Date.now();
                claimBtn.disabled = true;
                claimBtn.textContent = "Linking...";
                claimStatusEl.style.color = "#9dbfea";
                claimStatusEl.textContent = "Verifying code & syncing your folders, plugins and logs...";
                emitIpc("cmd:sync:pair-claim:" + JSON.stringify({ reqId: claimReqId, code: digits, userId: uid }));
            };
            claimBtn.addEventListener("click", submitClaim);
            claimInp.addEventListener("keydown", e => { if (e.key === "Enter") submitClaim(); });
            claimRow.append(claimInp, claimBtn);
            claimBox.append(claimLbl, claimRow, claimStatusEl);
            codePane.append(claimBox);
        }

        // Tab 2: Linked Devices pane (Device name + platform + last active — ZERO IP!)
        const devListEl = h("div", {
            style: "display:flex;flex-direction:column;gap:8px;max-height:230px;overflow-y:auto;text-align:left;margin-bottom:12px"
        });
        const devNoteEl = h("div", { style: "font-size:11.5px;color:#728098;margin-bottom:12px" },
            "Linked devices stay connected permanently, even when your PC is turned off.");
        const refreshDevBtn = h("button", {
            type: "button",
            style: "display:none;padding:9px 16px;border-radius:10px;border:1px solid rgba(157,191,234,.3);background:rgba(157,191,234,.12);color:#dceaff;font-weight:700;font-size:12.5px;cursor:pointer"
        }, "Refresh");
        const devPane = h("div", { style: "display:none" }, devListEl, devNoteEl);

        const renderDevices = () => {
            const phones = linkedDevices.filter(d => d && d.id);
            tabDevBtn.textContent = "Linked Devices" + (phones.length ? " (" + phones.length + ")" : "");
            devListEl.replaceChildren();
            if (!phones.length) {
                devListEl.append(h("div", {
                    style: "padding:18px 12px;border-radius:11px;background:#070a10;border:1px solid rgba(255,255,255,.06);color:#808ea6;font-size:12.5px;text-align:center"
                }, "No linked devices yet. Pair your phone with the 6-digit code to see it here."));
                return;
            }
            for (const d of phones) {
                const isMob = d.platform === "android" || d.platform === "ios";
                const isThis = currentDevId && String(d.id) === String(currentDevId);
                const platLabel = d.platform === "android" ? "Android" : (d.platform === "ios" ? "iOS" : "Desktop");
                const rmBtn = !isThis ? h("button", {
                    type: "button",
                    title: "Remove from linked devices list",
                    style: "flex:none;padding:5px 9px;border-radius:7px;border:1px solid rgba(242,95,102,.32);background:rgba(242,95,102,.1);color:#f89095;font-size:11px;font-weight:700;cursor:pointer"
                }, "Remove") : h("span", {
                    style: "flex:none;padding:4px 8px;border-radius:7px;background:rgba(74,222,128,.12);color:#86efac;font-size:10.5px;font-weight:700"
                }, "This PC");
                if (!isThis) {
                    rmBtn.addEventListener("click", () => {
                        rmBtn.disabled = true;
                        rmBtn.textContent = "…";
                        const rid = "dr_" + Date.now();
                        emitIpc("cmd:sync:devices:" + JSON.stringify({ reqId: rid, userId: uid, removeDeviceId: d.id }));
                    });
                }
                const row = h("div", {
                    style: "display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:11px;background:#070a10;border:1px solid rgba(255,255,255,.08)"
                },
                    h("div", {
                        style: "width:32px;height:32px;border-radius:9px;background:rgba(157,191,234,.12);color:#9dbfea;display:flex;align-items:center;justify-content:center;flex:none"
                    }, svgIcon(isMob ? PHONE_ICON_PATH : DESKTOP_ICON_PATH)),
                    h("div", { style: "min-width:0;flex:1" },
                        h("div", { style: "font-size:13px;font-weight:700;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" }, d.name || "Device"),
                        h("div", { style: "font-size:11px;color:#808ea6" }, platLabel + " · Active " + fmtAgo(d.lastSeen))),
                    rmBtn
                );
                devListEl.append(row);
            }
        };

        const switchTab = key => {
            activeTab = key;
            const isCode = key === "code";
            tabCodeBtn.style.background = isCode ? "rgba(157,191,234,.18)" : "transparent";
            tabCodeBtn.style.color = isCode ? "#fff" : "#808ea6";
            tabDevBtn.style.background = !isCode ? "rgba(157,191,234,.18)" : "transparent";
            tabDevBtn.style.color = !isCode ? "#fff" : "#808ea6";
            codePane.style.display = isCode ? "" : "none";
            devPane.style.display = isCode ? "none" : "";
            copyBtn.style.display = (isCode && rawCode) ? "" : "none";
            refreshDevBtn.style.display = !isCode ? "" : "none";
            if (!isCode) {
                renderDevices();
                emitIpc("cmd:sync:devices:" + JSON.stringify({ reqId: "dl_" + Date.now(), userId: uid }));
            }
        };

        refreshDevBtn.addEventListener("click", () => {
            emitIpc("cmd:sync:devices:" + JSON.stringify({ reqId: "dl_" + Date.now(), userId: uid }));
        });

        const closeBtn = h("button", {
            type: "button",
            style: "padding:9px 18px;border-radius:10px;border:1px solid rgba(255,255,255,.14);background:rgba(255,255,255,.07);color:#fff;font-weight:700;font-size:13px;cursor:pointer"
        }, "Close");

        let respTimer = 0;
        const onDevRes = ev => {
            const d = ev && ev.detail;
            if (!d || !d.ok) return;
            if (d.currentDeviceId) currentDevId = String(d.currentDeviceId);
            if (Array.isArray(d.devices)) {
                linkedDevices = d.devices;
                renderDevices();
            }
        };
        const onClaimRes = ev => {
            const d = ev && ev.detail;
            if (!d || !claimReqId || d.reqId !== claimReqId) return;
            if (claimBtn) { claimBtn.disabled = false; claimBtn.textContent = "Link PC"; }
            if (d.ok) {
                if (claimStatusEl) {
                    claimStatusEl.style.color = "#86efac";
                    claimStatusEl.textContent = "Linked & synced! Reloading Skycord...";
                }
                setTimeout(() => { try { location.reload(); } catch { } }, 700);
            } else if (claimStatusEl) {
                claimStatusEl.style.color = "#f25f66";
                claimStatusEl.textContent = String((d && d.error) || "Invalid or expired 6-digit code.");
            }
        };
        const cleanup = () => {
            if (respTimer) { clearTimeout(respTimer); respTimer = 0; }
            window.removeEventListener("skycord-pair-res", onRes);
            window.removeEventListener("skycord-sync-devices-res", onDevRes);
            window.removeEventListener("skycord-pair-claim-res", onClaimRes);
            bg.remove();
        };
        closeBtn.addEventListener("click", cleanup);
        bg.addEventListener("click", e => { if (e.target === bg) cleanup(); });
        const onRes = ev => {
            const d = ev && ev.detail;
            if (!d || d.reqId !== reqId) return;
            if (respTimer) { clearTimeout(respTimer); respTimer = 0; }
            window.removeEventListener("skycord-pair-res", onRes);
            if (d.currentDeviceId) currentDevId = String(d.currentDeviceId);
            if (Array.isArray(d.devices)) {
                linkedDevices = d.devices;
                renderDevices();
            }
            if (d.ok && d.code) {
                rawCode = String(d.code);
                codeEl.textContent = rawCode.replace(/^(\d{3})(\d{3})$/, "$1 $2");
                codeEl.style.color = "#86efac";
                if (activeTab === "code") copyBtn.style.display = "";
                msgEl.innerHTML = "Open <b>Skycord Mobile &rarr; Tools &rarr; Link PC</b> and enter this code (valid for 10 min). Changes on either PC or Mobile will stay synced automatically!";
            } else {
                codeEl.textContent = "ERROR";
                codeEl.style.color = "#f25f66";
                const errStr = String((d && d.error) || "");
                if (INFO && INFO.standalone && /403|bound|another/i.test(errStr)) {
                    codeEl.textContent = "LINK PC";
                    codeEl.style.color = "#f0b232";
                    msgEl.textContent = "This account is already bound to another Skycord install. Generate a 6-digit code on your other PC/phone and enter it below.";
                } else {
                    msgEl.textContent = /401|404|unauthorized/i.test(errStr)
                        ? "Deploy the updated server/ranks-worker.js in Cloudflare Workers Dashboard (Edit code → Deploy) and try again."
                        : (errStr || "Could not generate code. Fully restart Skycord from the system tray and try again.");
                }
            }
        };
        window.addEventListener("skycord-pair-res", onRes);
        window.addEventListener("skycord-sync-devices-res", onDevRes);
        window.addEventListener("skycord-pair-claim-res", onClaimRes);
        respTimer = setTimeout(() => {
            respTimer = 0;
            window.removeEventListener("skycord-pair-res", onRes);
            codeEl.textContent = "RESTART";
            codeEl.style.color = "#f0b232";
            msgEl.textContent = "Fully restart Discord (right-click Discord in the taskbar tray → Quit Discord, then reopen) to activate Cloud Sync.";
        }, 6000);
        box.append(
            h("div", { style: "font-size:17px;font-weight:800;color:#fff" }, "Link Skycord Mobile"),
            tabRow,
            codePane,
            devPane,
            h("div", { style: "display:flex;justify-content:center;gap:8px" }, copyBtn, refreshDevBtn, closeBtn)
        );
        switchTab("code");
        bg.append(box);
        document.body.append(bg);
        emitIpc("cmd:sync:pair-create:" + JSON.stringify({ reqId, userId: uid }));
    }

    function updateSidebarCounts() {
        if (!panel || !panel.isConnected) return;
        for (const [, view, , , count] of IG_TABS) {
            const tab = sidebarTabEls.get(view);
            if (!tab) continue;
            tab.classList.toggle("on", panelView === view || (view === "status" && panelView === "credits"));
            const cntEl = tab.querySelector(".ig-count");
            if (cntEl) {
                let n = ""; try { n = count(); } catch { }
                cntEl.textContent = n !== "" ? String(n) : "";
            }
        }
        updateSidebarUser();
    }

    function igWindow(content, closeEl) {
        const xmas = isXmasOn();
        const brand = h("div", { class: "ig-brand" },
            svgIcon(ICON_CLOUD),
            h("span", null, "SKY", h("em", null, "CORD")));

        const searchBtn = h("div", { class: "ig-side-search", role: "button", tabindex: "0", title: "Search everything (Ctrl+K here · Alt+K anywhere)" },
            svgIcon(ICO.search), h("span", null, "Search"), h("kbd", null, "Ctrl K"));
        const triggerPalette = () => openCommandPalette();
        searchBtn.addEventListener("click", triggerPalette);
        searchBtn.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); triggerPalette(); } });

        const side = h("div", { class: "ig-side" }, brand, searchBtn);
        sidebarTabEls = new Map();
        let sec = null;
        for (const [section, view, label, icon, count] of IG_TABS) {
            if (section !== sec) {
                if (sec) side.append(h("div", { class: "ig-gap" }));
                side.append(h("div", { class: "ig-sec" }, section));
                sec = section;
            }
            let n = ""; try { n = count(); } catch { }
            const tab = h("div", { class: "ig-tab" + (panelView === view ? " on" : ""), role: "button", tabindex: "0" },
                svgIcon(icon()), h("span", null, label), h("span", { class: "ig-count" }, n !== "" ? String(n) : ""));
            tab.addEventListener("click", () => {
                if (view === "plugins" && activePluginId) { activePluginId = null; animateNext = false; openPanel(panelLeft, "plugins"); return; }
                if (panelView !== view) { animateNext = false; openPanel(panelLeft, view); }
            });
            tab.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); tab.click(); } });
            sidebarTabEls.set(view, tab);
            side.append(tab);
        }

        const ava = h("div", { class: "ig-ava" });
        const nameEl = h("b", null, "");
        const uidEl = h("small", null, "");
        const userChip = h("div", { class: "ig-user", role: "button", tabindex: "0", title: "Open Custom Profile" },
            ava, h("div", { class: "ig-utxt" }, nameEl, uidEl));
        sidebarUserEls = { chip: userChip, ava, name: nameEl, uid: uidEl };
        updateSidebarUser();
        userChip.addEventListener("click", () => { if (panelView !== "profile") { animateNext = false; openPanel(panelLeft, "profile"); } });
        userChip.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); userChip.click(); } });

        const DISCORD_LOGO_PATH = "M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z";
        const joinServerBtn = h("a", {
            class: "ig-discord-btn",
            href: "https://discord.gg/23BuUMgxtP",
            target: "_blank",
            rel: "noreferrer noopener",
            title: "Join the official Skycord Discord server"
        }, svgIcon(DISCORD_LOGO_PATH), h("span", null, "Join Skycord Server"));

        side.append(h("div", { class: "ig-side-foot" }, joinServerBtn, userChip, buildVersionBadge()));

        const stars = INFO.mobile ? null : h("canvas", { class: "ig-stars" });
        const kids = stars ? [stars, side, h("div", { class: "ig-content" }, content)] : [side, h("div", { class: "ig-content" }, content)];
        if (closeEl) kids.push(closeEl);
        let snowCanvas = null;
        if (!INFO.mobile && xmas && !isLiteMode()) {
            snowCanvas = h("canvas", { class: "ig-snow" });
            kids.push(snowCanvas, buildXmasLights());
        } else if (!INFO.mobile && xmas) {
            kids.push(buildXmasLights());
        }
        const win = h("div", { class: "ig-window" }, ...kids);
        let startTimer = 0;
        let canvasesInit = false;
        win.__pauseCanvases = () => {
            if (startTimer) { clearTimeout(startTimer); startTimer = 0; }
            try { if (stars && stars.__pauseStars) stars.__pauseStars(); } catch { }
            try { if (snowCanvas && snowCanvas.__pauseSnow) snowCanvas.__pauseSnow(); } catch { }
        };
        win.__resumeCanvases = delayMs => {
            if (startTimer) { clearTimeout(startTimer); startTimer = 0; }
            const go = () => {
                startTimer = 0;
                if (!win.isConnected) return;
                if (!canvasesInit) {
                    canvasesInit = true;
                    startStars(stars);
                    if (snowCanvas) startSnow(snowCanvas, { maxDpr: 1, frameMs: 45, count: 26 });
                } else {
                    try { if (stars.__resumeStars) stars.__resumeStars(); } catch { }
                    try { if (snowCanvas && snowCanvas.__resumeSnow) snowCanvas.__resumeSnow(); } catch { }
                }
            };
            if (delayMs > 0) startTimer = setTimeout(go, delayMs);
            else go();
        };
        return win;
    }

    // gentle falling snow across the panel or the full Discord window (capped ~22-30fps, pauses when hidden/closed)
    function startSnow(canvas, opts) {
        const o = opts || {};
        const maxDpr = o.maxDpr || (o.fullViewport ? 0.75 : 1);
        const alphaMin = o.alphaMin != null ? o.alphaMin : 0.14;
        const alphaSpan = o.alphaSpan != null ? o.alphaSpan : 0.30;
        const pauseWhenPanel = !!o.pauseWhenPanel;
        const buckets = [[], [], []];
        const crystals = [];
        const flakes = Array.from({ length: o.count || 42 }, (_, i) => {
            const bIdx = i % 3;
            const a = alphaMin + (bIdx / 2) * alphaSpan;
            const f = {
                x: Math.random(),
                y: Math.random(),
                r: i % 6 === 0 ? (2.5 + Math.random() * 1.3) : (1.0 + Math.random() * 1.6),
                vy: (o.speedMin || 14) + Math.random() * (o.speedSpan || 20),
                sway: 0.5 + Math.random() * 1.1,
                drift: 8 + Math.random() * 14,
                ph: Math.random() * 6.283,
                rot: Math.random() * 6.283,
                vr: (Math.random() - 0.5) * 0.6,
                a,
                crystal: i % 6 === 0
            };
            if (f.crystal) crystals.push(f); else buckets[bIdx].push(f);
            return f;
        });
        const bucketColors = buckets.map((_, idx) => "rgba(235,245,255," + (alphaMin + (idx / 2) * alphaSpan).toFixed(2) + ")");
        let last = performance.now(), raf = 0, sleepTimer = 0, stopped = false, paused = false, resizeTimer = 0;
        let cw = 0, ch = 0, cdpr = 1, ro = null, focused = document.hasFocus ? document.hasFocus() : true;
        const ctx = canvas.getContext("2d", { alpha: true });
        const syncBounds = () => {
            if (stopped || !canvas.isConnected) return;
            cdpr = Math.min(maxDpr, window.devicePixelRatio || 1);
            const nw = o.fullViewport ? window.innerWidth : canvas.clientWidth;
            const nh = o.fullViewport ? window.innerHeight : canvas.clientHeight;
            if (!nw || !nh) return;
            if (nw !== cw || nh !== ch || canvas.width !== Math.round(nw * cdpr) || canvas.height !== Math.round(nh * cdpr)) {
                cw = nw; ch = nh;
                canvas.width = Math.round(cw * cdpr);
                canvas.height = Math.round(ch * cdpr);
            }
        };
        const drawCrystal = (x, y, r, rot, alpha) => {
            ctx.save();
            ctx.translate(x, y);
            ctx.rotate(rot);
            ctx.strokeStyle = "rgba(225,242,255," + alpha + ")";
            ctx.lineWidth = 0.85;
            for (let k = 0; k < 3; k++) {
                ctx.rotate(Math.PI / 3);
                ctx.beginPath();
                ctx.moveTo(-r, 0);
                ctx.lineTo(r, 0);
                ctx.stroke();
            }
            ctx.restore();
        };
        const renderStatic = () => {
            if (stopped || !canvas.isConnected) return;
            syncBounds();
            if (!cw || !ch) return;
            ctx.setTransform(cdpr, 0, 0, cdpr, 0, 0);
            ctx.clearRect(0, 0, cw, ch);
            for (let b = 0; b < buckets.length; b++) {
                const list = buckets[b];
                if (!list.length) continue;
                ctx.fillStyle = bucketColors[b];
                ctx.beginPath();
                for (const f of list) {
                    const px = f.x * cw, py = f.y * ch;
                    ctx.moveTo(px + f.r, py);
                    ctx.arc(px, py, f.r, 0, 6.283);
                }
                ctx.fill();
            }
            for (const f of crystals) drawCrystal(f.x * cw, f.y * ch, f.r, f.rot, f.a * 0.9);
        };
        const wake = () => {
            if (stopped || paused || !canvas.isConnected || document.hidden || !focused || !motionOK() || isLiteMode()) return;
            if (!raf && !sleepTimer) {
                last = performance.now();
                raf = requestAnimationFrame(frame);
            }
        };
        const scheduleNext = ms => {
            if (stopped || paused || document.hidden || !focused) return;
            if (sleepTimer) return;
            sleepTimer = setTimeout(() => {
                sleepTimer = 0;
                if (!stopped && !paused && !document.hidden && focused && canvas.isConnected && !raf) {
                    raf = requestAnimationFrame(frame);
                }
            }, Math.max(16, ms));
        };
        const onVis = () => {
            if (!document.hidden) wake();
            else {
                if (raf) { cancelAnimationFrame(raf); raf = 0; }
                if (sleepTimer) { clearTimeout(sleepTimer); sleepTimer = 0; }
            }
        };
        const onFocus = () => { focused = true; wake(); };
        const onBlur = () => {
            focused = false;
            if (raf) { cancelAnimationFrame(raf); raf = 0; }
            if (sleepTimer) { clearTimeout(sleepTimer); sleepTimer = 0; }
        };
        const onResize = () => {
            clearTimeout(resizeTimer);
            resizeTimer = setTimeout((motionOK() && !isLiteMode()) ? syncBounds : renderStatic, 180);
        };
        try {
            if (!o.fullViewport && typeof ResizeObserver === "function") {
                ro = new ResizeObserver(onResize);
                ro.observe(canvas);
            }
        } catch { }
        window.addEventListener("resize", onResize, { passive: true });
        document.addEventListener("visibilitychange", onVis);
        window.addEventListener("focus", onFocus, { passive: true });
        window.addEventListener("blur", onBlur, { passive: true });
        canvas.__pauseSnow = () => {
            paused = true;
            if (raf) { cancelAnimationFrame(raf); raf = 0; }
            if (sleepTimer) { clearTimeout(sleepTimer); sleepTimer = 0; }
        };
        canvas.__resumeSnow = () => {
            if (stopped) return;
            paused = false;
            if (motionOK() && !isLiteMode()) { syncBounds(); wake(); }
            else renderStatic();
        };
        canvas.__stopSnow = () => {
            stopped = true;
            paused = true;
            if (raf) { cancelAnimationFrame(raf); raf = 0; }
            if (sleepTimer) { clearTimeout(sleepTimer); sleepTimer = 0; }
            clearTimeout(resizeTimer);
            window.removeEventListener("resize", onResize);
            document.removeEventListener("visibilitychange", onVis);
            window.removeEventListener("focus", onFocus);
            window.removeEventListener("blur", onBlur);
            if (ro) { try { ro.disconnect(); } catch { } ro = null; }
        };
        const frame = now => {
            raf = 0;
            if (stopped || paused || !canvas.isConnected) return;
            if (document.hidden || !focused || isLiteMode()) { last = now; return; }
            if (pauseWhenPanel && ((panel && panel.isConnected) || cachedSettingsOpen)) {
                last = now;
                scheduleNext(650);
                return;
            }
            const stepMs = o.frameMs || 45;
            const dt = Math.min(0.08, Math.max(0.008, (now - last) / 1000)); last = now;
            if (!cw || !ch) syncBounds();
            if (cw && ch) {
                ctx.setTransform(cdpr, 0, 0, cdpr, 0, 0);
                ctx.clearRect(0, 0, cw, ch);
                const t = now / 1000;
                const invH = 1 / Math.max(1, ch);
                for (let b = 0; b < buckets.length; b++) {
                    const list = buckets[b];
                    if (!list.length) continue;
                    ctx.fillStyle = bucketColors[b];
                    ctx.beginPath();
                    for (const f of list) {
                        f.y += f.vy * dt * invH;
                        if (f.y > 1.03) { f.y = -0.03; f.x = Math.random(); }
                        const px = (f.x * cw) + Math.sin(t * f.sway + f.ph) * f.drift;
                        const py = f.y * ch;
                        ctx.moveTo(px + f.r, py);
                        ctx.arc(px, py, f.r, 0, 6.283);
                    }
                    ctx.fill();
                }
                for (const f of crystals) {
                    f.y += f.vy * dt * invH;
                    f.rot += f.vr * dt;
                    if (f.y > 1.03) { f.y = -0.03; f.x = Math.random(); }
                    const px = (f.x * cw) + Math.sin(t * f.sway + f.ph) * f.drift;
                    drawCrystal(px, f.y * ch, f.r, f.rot, f.a);
                }
            }
            scheduleNext(stepMs);
        };
        if (motionOK() && !isLiteMode()) { syncBounds(); wake(); }
        else setTimeout(renderStatic, 0);
    }

    const HOME_CLOUD_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAIAAAABXCAYAAADMBU1cAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAABL0SURBVHhe7V0LzC1JUV4gKAhZIq8Yo4ZEXuEZTHxk1ajBR2KCIobHhg0oClEUFqJiQJI1rgaCiibrI5uQ+AhCkFUgoLyESCBA4K7rhqsL4i53lyxX4wLrffz/OWeqakz36Z7T8/VXPXPO/9/rhXsq+f4zXVVd3V3V09PT0zP/FVdcBmRmjxORq1X1D0TkPSp6QkVvF5HTIvpfqvolETklKreq6vu00xtE5JeWy+V39X3/ALS3p0uc+r6/r5n9kKr+oaqGoHb9jqSqt6vqX3Rd99Nm9iAsa0+XEJ09e/aRIvLrKvoZEkhrQtREZMQjNk6p6usXi8VjsOw9/T/Svffe+1BV/W1V/W8IWB3oIuAVL8EYzzb9QVUPVPWGg4OD78C67Okik4j8gqreNQQHA4vpGcCRAJHLMrMvi8hv9H1/P6zXni4wHRwcfLuqvrM4KzfB9oJeypkO8jy9hKFs048vl8unYh33dIGo67qni8qX0lm4GeobwZqUo2yqM2WZrDuCqp5bLuX5WNc9HTOJyC8H5w9n/RaweHmv+RGtQJc6jl4eDbquex3WeU/HRCLym8Ow652hmJ4DmqfRWRwMdVP9Y6z7no5IIvLqKvgDyKRtpEPkRwGWX6Tz3ULXdTdgG/a0I4nIi4qzqw7IVIAxYExW6jBeKUM56OU7RhF5LbZlT1vSarX6flVdJYeOgxAWb7zgbIMZwXdvDYu6lPzcYZeyvBrbtKeZZGaPUNUvjoJfBccPjGTZUToF5mVp5CV+GrEOF4vF47Fte5pBqvq26MQqGBD0Sj4DTJfZYXqMj+mE1Ak+gm3b0wR1i+4ZwXnxPp8FpsDo0oByxpvCRHmRjzJMJ+RZ4Wq1ehm2cU8O9X3/Dar62WrSNxWYKVkll3rdv5DT6/6cOoA8tePLZvZIbOueCK1Wq1dVwR/gzAXwOMIJYCN4NOil/SJvXFgiTxEZQnu6rnsjtnVPQGb2QBG5e+gAw/C+/o1nLASweQkgiPot3ZbM0xk6HddJ7fnfMLHFNu+pIDO7Jl37KydWDofjcqm3uexbYLhTQJskXZ3pVR3aI0G6m3kVtnlPBanqP2/O/tqJlIfAMxFRyOZ2lArZBgu8U3bqAP++f3zskJl9Z170Qee1HDsLLC/jRX4joF4e7EjQCcNIk5cIV6vVD2Db97Re8v2VOPxPOJMGAtNz4eUbneFbyNglpdBLnfv12PY9rYf/d0UHYcDB0aPr9hGRbQkN5vEizCFSB/gUtv2yp7D9WmW9tSs67KgB2Sm/c3dAzuRKryUrkNp3GHY0oQ8ua1oul08pHFQ7kzkVeThyAKpLC7Pj5ffu9z19R1Y8Lv4x9MFlTWb2Myn423WAxKdrAZinZSsiB5hMAt08HPEppZMn3g2s5KXog8uaRCyu/iFZn/b8Oc4cgMEF/XitR1n8JWc1otSfqgfLB8ehXeGlFfTBZU1m9t1hA4Wq/r6qvsXMPob7/KPjRgEgwWMBYoGTtKrIgLoM0JncSSR2uk0H+Bv0wZ6AzOyhZnZVWD0zsw+Y6tncEcKl1HNwxSs2jqyD7swFWN6S78m2ROoA78b2fl2TmT1suVw+qe/7H7bOfspEnmtmzzGz8M7dj5jZU8LTstYqWd8fPsrMrg2jwzAk5MfFZYASqkkbpkcywkNZqxOwtKOfOsD7sX1fV7RYLMIbuS9W1b9U1ZtF5J7ceI9E5Ktmepuq/p2ZvdLMntr3/X3QdiAz+3FTfW/OWwWNgQSjiZYeyCw+WW7oQQcws/dhm77m6fDw8FEi8muq+gkzi0u6SOE2aHiZI16HAwO11hQda3armV1vZk/E8gKZWdg4cmKTJ032MHhlGmWo15Kjjbn6BUI9zfQmbMvXLJnZ96nqm8PbMRhA6rQpXuGoTKbhHLN/6Pv+R7H8+Dq4SLg0nB+XG4Z8sjTrpZHnHQ+TPt8+W63M6xBpl9Mt8U1m1Teo6p+r2l+pasCNYak4nEgi8rzlcvm0vu+/Cdt8SZCZPVlVbyoDlR3hLroQZ80BlPH+cNeA9UmLSZ8IOqNXxlIw8qyfBWd2fYYzv1h3SLww0aznHcTGxKUQKbz8Gt6DFJOXXxIbTE+fPv0gVX2dqi6KSlaNbGJwpMOvsO5QuTyLV137077vH1LWLW0ne9NQL28Fz+sIjXqwjSS1jbpjTMLRK19JH9qjtgongJg838y+sWz7RaG0T//kpkKhtq3NG2MH0RU7Jmco8uTyTfWz4S4C6ylirxnqGIPBh+pqpNomcBHz6jsXw0YYB7lNsV2qt4nIS0+cOHF/bP8FIRF5uZnFz61gxbxr4XDMeAxMnyAtvGjsBDGM9gpS31cUzoo26zN2S8yu35bloL10Ga06aIIVfUFVbwmfsMH2Hyup6p+MnOlUevO7mwOmRghEfsSa6vVnWO9whlT1Rswsq85D2hj4czs7g6fvd7zcvNC+N5nZleiDI1G4D1fVt6YC6mf1o8rND96wDAv2Rh1ghp2sm6+XbIlVVX+n2QGmgHVE+aBHOsQctNqZZNXIBXmKTnDy2D5Wcd11191XVf92CH6jAiW2Gv5KO2gT0wNfxg93Ei/8prreiG3JbxlVjizL8sprYW4eppd55S8+o2j5hyC1/2y36H4WfbA1dV13YzAYrje0cMKbfB+v1SBMz8KovDgnTU54Q2hDXkns+/7B45dNSEeYLL8cnUj+rWw1dJA/lQZZHg1E5BqM6WwSkWtj8ItVuw1446szP1cUg57S1fUe87fsEKTOp8XK4rNDW3InsJVdNVqJREzYL+uR6162edT559rC41a6lQdQdIKfw9hO0mq1usrU4uwCDVcFBwdUvHG6GnbnNoTJGI8g1f2rfd/HT7nlTpAns6g/u05RTtrMwHRYMFl6Lhr1zu3suu4nMMYuhWVHVf3c4KTJijln7VygfUy3ZJgukO8OVPWfwlJxbt9XvtI/JHwaNsq8EWfCNs1H9Ecdn8jHvKyb5jeo68Dd05CQT4TDw8NHjyPtUNfp700Gfy4f0+iUhl7m0ftgor8ZijfDcHzQtB4Gfz60LY8CIvKrdBRwbDcR9ScCHUHajfpe3jk6HtKCgYjcHFZJMd4jWiwWj43Lu3mzRSxw5nWNVZLx8NizwdKTso2T85mRAv2fd9111wNzO+MO5PRxyXFe51JFy0KZ3wnWnX7mZYPkd9HSA1lqa/t9hK7r8v1+ZaAJpou8XTrALoCgFaNAfCevGAVeO+oAOCH1APaxXcMaQWWn7GBQFrukzEHIX5VTyIrf1NawYEIfq4ez/wnxAUvYhIlGU0F5OHZv9TA9V9aSg4MreUtWNN7UwhvHD87tNbNvDffL2OFHdzLlZA/rwcpjdWF6I95E8NEW2sO0p7fpBO8aRz5R13Xr2THJuDWmKu3psjQD02G8BJwLZBo+QTORv5KVbUKZh9HoMBF0NvdBn3qyAnhbHjdSrt9JeHrph3A2XKmq/+N2AMJjj0ZpHk+ndCIi8dm3ADbpsnGhLnwnUB6tUqBH+/Cs654VRwf83KxbpsOPv86oOIXBBtS/tDOy6fid8QiYH64wseekYZLPjFsFxXRjpo76U7LId86QwkHNuwliN7XvXBj6c7v7vv/m8OmWqVGgLGv9hI6Ux8p27I30PZ53PAcN/TTB17BBd+gAo8kf3lt6FWkUsjkbYNLD8jbtECT90T58PEabKZ0uA6OVMVX9gDvyoW1ElqEOppHnHU9hy3x4CchIl4HfjQ5It0R3lh1ghBkFNeHlZ4HaBVvYSG18a9kBzKxa94idC4Nb/nqTQ0RLp+Sx41gGD+Cgl+uLfKZbpNOJ8C/xjihsOszbcqtMzBjqtPRRjjyUpWP6uJXla8jH6/KbeYCI3FFupRKR9eUvjOxTbWA8lGPa45V8lGN6Bn9zWXLmIkU6xbozs0cP3+EdlDBj4tPhBBxRXiurazSzW8pa8jI/6FbXYy9PbrjoKix4FSPAE1RVqhOghVyHUZnY3jJNfMeAbcA0Q0tnkI0njsVd0TXhGvjGqcZPBh/BZIwHstBp6Po55i3TZY/39BNCZ4nXP7Nh+1TYVKqqpzc+mGhrOh62eBMdg/KjLtZpoq6juyymw2LiotaNfgifrRORt091AIbqDEeUlScOrI49tJzAUOmN6hmfcIrIK4sOEHY83Up9MKeuHr+Uow+2AWu/dxzT824T16OhvCeMAB+kjWdghh3EDsL0iUPyCFPtLm411OMBYPTKj7hHH2zU9IoZ5sV6Vti1fvlyGe1PnEgRxShXyRr8BtbtlZvDCPDJ0fDXaFS1gQPh8T209JkMAjIMtV6vR1ubR8Q3hQ9Shn8EGRbB0htHmw4wNfyiXTgeLyeTfDCC0lfLI2+tQ2f5TtlNFHppJPx86ADhMWHjc+wk7fGOA17DwjErE3nMQQmFow/DrW/4FL2Khn8fu6A2ch5iq+I1yl0DznRXb4Y95HmT9AZSzO8MHSC+SjUyzH6RV4Lx5si2wVw7qIfp1Hgk1Dk2kPJr1MvAQ2ct83vHOyC1+VToAB8aHFBWAgH8bXvcsWFm/VzermjZ8gIDQa3ylfyRnFzS8PLbihUD6IeYi8rnwgToLbEDtCrr8RmPVaxMg+yoHWnybqQFrCcD02E8D422u3qUB/MSpu/mrfOlk/6TV2in1w8doJWZGBmlGX8q74XGxSwrgM2jHJ8MbyrjmT3K63RuZpsg22YnWeoA7wiXgKtDYvLr3BFsaEKdRqAZD2Wow2wxHsvr8QDooKmNlmu075gmsa3+gFzXYt6Atkga25g6wPVhJ9Djt14KRaNYYKGTZdU9Ph4jD393xVT+OQ6MPO/srs+ujK0vT6zcKcT6e3XjKD5W+cz4dQ1V/UyrAwybGomMolH4bL2RzOloZGjzMDcYeKaMwJxb1YnkY2W3ymkhBtwrp1gzcOQBKdaL4XO1qvpHcVY4VIo43Dtu8Tx4DWC8ucD6eWUcBdSeE0iqW/BR3kpjW9BGKy9BivVHh6XQ8NGHNA/gowAa9Hpvpeccs/RctPK1ZNvCc+4csDyM5/EZr4WWn2vk5yHXDh0gPBARkVuqywAzVjoGC8b0nCHVKwNtleUyfeDRcoleE1P628oxzYDtnuKhr1AfkGJ8cP78+W8bOkAaBV4yuhuIWDuxWiZmBXg8r6JEP5ZD+DR/ZYcEfC6Y3aPKp3ijes+tO+iVvq10CTb/zfTNo+AHuvvuu8M7gaeqUWAKU4VjJaf0ESwf2phKI4I8Y44+5sU8xTHeQtKR6LhRtiWnUSfN/sMf9wMSy+XyhfUoMANYYErTzR1Ezwd33nhEmihjK2xGoLKMao/+bDRGtAyUs/SM4LaQ6++e/SVV+wOwQEzvym9hl0ZnHczr6Yz4pKOhDstP65hssfweWnVmYLqMVyDF9N7z588P2+IpLRaLx+Tv/6GRY4VT4Wq+QXQqO6iH6Tm8XC52BhpktDM+0+nzfcyPOjj/QTmzg794nJAXfkTkFzHelPJGUdoJsFBSIOVtgdGOXiLflN3QY7w5wHwt55Y+aPmjhUHfuVy07DIZ0Qtx7LrubRjnJnVdFxeH6BIuQWuy48qITXfeQHQrHqYBdHOmB09vGz4GaAudzZaxsT7dMh+x9huOPukkviXsgMIYT5KI/H01KWSNYPyy8ihDPeR5fMZD+UjH2WXM0JIhPF1sb1UfB1THGREKTE1OU/C/0B+sP5OzNfV9f//wkeLUCerLQcZERUc66BTMW26YRBsIZoflQ9mgM6NzIB/TCCwDf/MxfrU08cLxej1kpg8cpOCfmv1pGI/Cf/DI7w7SOQGiaMgaM5yMmNDLl5Th7WHm5MGWM6kjutWDFKJT2ULdVF61pau0lfM59t1L5gwUH8y8LUzoMZ47U/7a5qxOEOA1HPTcp3TMuShHHqJ0NKtH5G/KH+++dSaYzE7OP6QbbWqld0Fho4jPu8+cOfNwjOGRqeu6nxSR+G2dyY6wa+OcfPSygGl0vBfEzGN8hlIXf5kOkyM8Xe/dyAbydxHDvg4RuQ7jdqx05syZR4Rv7cWCvY7AhrCWQ9Cp5B9OVOsDgy4pi4E5vFUnL+8UmG2Sf3OrO7P+BOX/ExCRD69Wq+/FeF0wWq1W32Nm7xhqwDpCCxMO2hll52AAGV5vMT3K49kddcgJXcyHPIZCL7/YWfj830SWL8D4XDQys/APJP46f2kDKlc3xsHse3QMMDse2cHLQm2TBr2hf7GweQF1FPM+1kr1w+Ht3pMnT7a//Xex6Ny5c99iZi8ys5tU1l/i3NPxUfiHXKr6cRF5zXK55J96u1TonnvuuXK1Wv2giLxs/R+x9B9V9dMi8h8qeiosTgSEV5NU9Y7w0QYVCbw7EoIs60SeiJ5K+neG3ywv0qdUJeoUiGXF35Q/TGJ1bSeWLyJfDDzRUC+JurGcZCPcS2d7KvF1ssyLSHZzOVFWtC/Zi3X8gorcrqJ3JB9k+4Mvkr3Pi8i/quqHwsgqK/mtruuecXBwsNtizgT9Hz7Zj1Lem/xCAAAAAElFTkSuQmCC";
    let lastFaviconAt = 0;
    function ensureFavicon() {
        if (SAFE_MODE) return;
        const now = Date.now();
        if (lastFaviconAt && now - lastFaviconAt < 30000) return;
        lastFaviconAt = now;
        try {
            const head = document.head || document.documentElement;
            if (!head) return;
            const links = [...document.querySelectorAll('link[rel*="icon"]')];
            if (!links.length) {
                const l = document.createElement("link");
                l.rel = "icon";
                l.type = "image/png";
                l.href = HOME_CLOUD_PNG;
                head.append(l);
            } else {
                for (const l of links) {
                    if (l.href !== HOME_CLOUD_PNG) { l.type = "image/png"; l.href = HOME_CLOUD_PNG; }
                }
            }
        } catch { }
    }
    let lastTitlePath = "";
    function ensureTitleCloud() {
        const cur = document.getElementById("bc-title-cloud");
        if (SAFE_MODE) { if (cur) cur.remove(); return; }
        const pathNow = location.pathname;
        if (cur && cur.isConnected && pathNow === lastTitlePath) return;
        lastTitlePath = pathNow;
        const inbox = document.querySelector('[aria-label="Inbox"], [aria-label="Odebrane"], [aria-label*="Inbox" i]');
        const bars = [...document.querySelectorAll('[class*="bar_"]')];
        const bar = (inbox && inbox.closest('[class*="bar_"]')) || bars.find(b => b.querySelector('[class*="title_"]')) || document.querySelector('[class*="titleBar_"]');
        const titleBox = bar && [...bar.querySelectorAll('[class*="title_"]')].find(el => !el.closest('[class*="trailing_"]') && !el.closest('[class*="leading_"]'));
        if (!titleBox || titleBox.querySelector('img:not(#bc-title-cloud), [class*="acronym_"]')) {
            if (cur) cur.remove();
            return;
        }
        const clyde = titleBox.querySelector('svg:not([data-bc-cloud])');
        if (!clyde) { if (cur) cur.remove(); return; }
        let isClyde = clyde.__bcIsClyde;
        if (isClyde === undefined) {
            const homeSvg = document.querySelector('[data-list-item-id="guildsnav___home"] svg:not(#bc-home-santa-hat)');
            const homePath = homeSvg && homeSvg.querySelector("path");
            const homeHead = homePath ? (homePath.getAttribute("d") || "").slice(0, 12) : "";
            const txt = (titleBox.textContent || "").trim();
            const svgHtml = clyde.innerHTML || "";
            isClyde = /^(Direct Messages|Wiadomości prywatne|Discord)$/i.test(txt)
                || (homeHead && svgHtml.includes(homeHead))
                || /(M19\.73|M20\.66|M22\.2|M23\.02|M18\.9|M21\.1|M14\.8)/i.test(svgHtml);
            clyde.__bcIsClyde = !!isClyde;
        }
        if (!isClyde) {
            if (clyde.style.display === "none") clyde.style.display = "";
            if (cur) cur.remove();
            return;
        }
        if (clyde.style.display !== "none") clyde.style.display = "none";
        const host = clyde.parentElement || titleBox;
        if (cur && cur.parentElement === host) return;
        if (cur) cur.remove();
        host.insertBefore(h("img", { id: "bc-title-cloud", src: HOME_CLOUD_PNG, alt: "" }), clyde);
    }
    function ensureHomeCloud() {
        if (SAFE_MODE) return;
        ensureFavicon();
        ensureTitleCloud();
        const cur = document.getElementById("bc-home-cloud");
        if (cur && cur.isConnected) return;
        const home = document.querySelector('[data-list-item-id="guildsnav___home"]');
        if (!home) return;
        const wrap = home.querySelector('[class*="childWrapper_"]') || home;
        const clyde = wrap.querySelector('svg:not(#bc-home-santa-hat)');
        if (clyde && clyde.style.display !== "none") clyde.style.display = "none";
        const host = clyde ? clyde.parentElement : wrap;
        if (!host) return;
        if (cur) cur.remove();
        host.append(h("img", { id: "bc-home-cloud", src: HOME_CLOUD_PNG, alt: "" }));
    }

    function ensureHomeSantaHat() {
        const active = !SAFE_MODE && isXmasOn();
        const existing = document.getElementById("bc-home-santa-hat");
        if (!active) { if (existing) existing.remove(); return; }
        const home = document.querySelector('[data-list-item-id="guildsnav___home"]');
        if (!home) { if (existing && !existing.isConnected) existing.remove(); return; }
        const row = home.closest('[class*="listItem_"]') || home;
        if (existing && existing.parentElement === row) return;
        if (existing) existing.remove();
        if (getComputedStyle(row).position === "static") row.style.position = "relative";
        const hat = buildSantaHat();
        hat.id = "bc-home-santa-hat";
        row.append(hat);
    }

    const HOVER_SNOW_SEL = [
        '[class*="tile_"]',
        '[class*="privateChannels_"] [class*="interactive_"]',
        '.bdf-folder-header',
        '[class*="channelTextArea_"] > [class*="scrollableContainer_"]',
        '[class*="embedWrapper_"]',
        '[class*="invite_"]',
        '.bc-poll-card',
        '[class*="searchBarComponent_"]',
        '[class*="userPopoutOuter_"]',
        '[class*="userProfileModalOuter_"]',
        '[class*="accountProfilePopoutWrapper_"]',
        '#skycord-panel .fc-item',
        '#skycord-panel .bt-item',
        '#skycord-panel .st-card'
    ].join(",");
    let hoverSnowBound = false;
    let hoverSnowCanvas = null;
    let hoverSnowCtx = null;
    let hoverSnowRaf = 0;
    let hoverSnowTimer = 0;
    let hoverSnowLast = 0;
    let hoverSnowCw = 0, hoverSnowCh = 0, hoverSnowDpr = 1;
    let hoverOnOver = null, hoverOnOut = null;
    const hoverFlakes = [];
    const hoverRegrowTimers = new WeakMap();
    const HOVER_BUCKETS = [[], [], [], []];
    const HOVER_STYLES = ["rgba(232,244,255,.12)", "rgba(232,244,255,.26)", "rgba(232,244,255,.42)", "rgba(232,244,255,.58)"];

    function syncHoverSnowCanvas() {
        if (!hoverSnowCanvas) return;
        hoverSnowDpr = Math.min(1.25, window.devicePixelRatio || 1);
        hoverSnowCw = window.innerWidth;
        hoverSnowCh = window.innerHeight;
        hoverSnowCanvas.width = Math.max(1, Math.round(hoverSnowCw * hoverSnowDpr));
        hoverSnowCanvas.height = Math.max(1, Math.round(hoverSnowCh * hoverSnowDpr));
    }

    function stepHoverSnow(now) {
        hoverSnowRaf = 0;
        if (!hoverSnowCanvas || !hoverSnowCanvas.isConnected || !hoverFlakes.length || !isXmasOn()) {
            if (hoverSnowCtx && hoverSnowCw && hoverSnowCh) {
                hoverSnowCtx.setTransform(hoverSnowDpr, 0, 0, hoverSnowDpr, 0, 0);
                hoverSnowCtx.clearRect(0, 0, hoverSnowCw, hoverSnowCh);
            }
            hoverFlakes.length = 0;
            return;
        }
        if (document.hidden) {
            hoverFlakes.length = 0;
            if (hoverSnowCtx && hoverSnowCw && hoverSnowCh) {
                hoverSnowCtx.setTransform(hoverSnowDpr, 0, 0, hoverSnowDpr, 0, 0);
                hoverSnowCtx.clearRect(0, 0, hoverSnowCw, hoverSnowCh);
            }
            return;
        }
        const dt = Math.min(0.06, Math.max(0.008, (now - hoverSnowLast) / 1000));
        hoverSnowLast = now;
        const ctx = hoverSnowCtx;
        ctx.setTransform(hoverSnowDpr, 0, 0, hoverSnowDpr, 0, 0);
        ctx.clearRect(0, 0, hoverSnowCw, hoverSnowCh);
        HOVER_BUCKETS[0].length = 0; HOVER_BUCKETS[1].length = 0; HOVER_BUCKETS[2].length = 0; HOVER_BUCKETS[3].length = 0;

        for (let i = hoverFlakes.length - 1; i >= 0; i--) {
            const f = hoverFlakes[i];
            f.age += dt;
            if (f.age >= f.life) { hoverFlakes.splice(i, 1); continue; }
            f.vy += 56 * dt;
            f.x += (f.vx + Math.sin(f.age * f.sway + f.ph) * 10) * dt;
            f.y += f.vy * dt;
            const k = 1 - f.age / f.life;
            const a = f.alpha * Math.pow(k, 1.45);
            if (a <= 0.02) continue;
            const bi = a < 0.16 ? 0 : a < 0.30 ? 1 : a < 0.45 ? 2 : 3;
            HOVER_BUCKETS[bi].push(f);
        }
        for (let b = 0; b < 4; b++) {
            const list = HOVER_BUCKETS[b];
            if (!list.length) continue;
            ctx.fillStyle = HOVER_STYLES[b];
            ctx.beginPath();
            for (let i = 0; i < list.length; i++) {
                const f = list[i];
                ctx.moveTo(f.x + f.r, f.y);
                ctx.arc(f.x, f.y, f.r, 0, 6.283);
            }
            ctx.fill();
        }
        if (hoverFlakes.length) {
            hoverSnowTimer = setTimeout(() => {
                hoverSnowTimer = 0;
                if (hoverFlakes.length && hoverSnowCanvas && hoverSnowCanvas.isConnected && !hoverSnowRaf) {
                    hoverSnowRaf = requestAnimationFrame(stepHoverSnow);
                }
            }, 32);
        } else { ctx.clearRect(0, 0, hoverSnowCw, hoverSnowCh); }
    }

    function spawnHoverBurst(box, rect) {
        if (!isXmasOn() || !motionOK() || !hoverSnowCanvas) return;
        const r = rect || box.getBoundingClientRect();
        if (r.width < 24 || r.height < 16 || r.bottom <= 0 || r.top >= window.innerHeight) return;
        if (!hoverSnowCw || !hoverSnowCh) syncHoverSnowCanvas();
        const span = Math.max(12, r.width - 16);
        const count = Math.min(18, Math.max(4, Math.round(r.width / 46)));
        const maxFlakes = 110;
        if (hoverFlakes.length > maxFlakes) hoverFlakes.splice(0, hoverFlakes.length - maxFlakes);
        for (let i = 0; i < count; i++) {
            hoverFlakes.push({
                x: r.left + 8 + Math.random() * span,
                y: r.top + 1 + Math.random() * 2,
                vx: (Math.random() - 0.5) * 18,
                vy: 16 + Math.random() * 24,
                r: 0.9 + Math.random() * 0.95,
                alpha: 0.34 + Math.random() * 0.24,
                sway: 3.5 + Math.random() * 4,
                ph: Math.random() * 6.283,
                age: 0,
                life: 0.5 + Math.random() * 0.38
            });
        }
        if (!hoverSnowRaf && !hoverSnowTimer) {
            hoverSnowLast = performance.now();
            hoverSnowRaf = requestAnimationFrame(stepHoverSnow);
        }
    }

    function shedSnowBox(box) {
        const t = hoverRegrowTimers.get(box);
        if (t) { clearTimeout(t); hoverRegrowTimers.delete(box); }
        if (box.classList.contains("bc-snow-shed")) return;
        // Read rect BEFORE writing classList so we don't trigger forced synchronous layout thrash
        const rect = (isXmasOn() && motionOK() && hoverSnowCanvas) ? box.getBoundingClientRect() : null;
        box.classList.add("bc-snow-shed");
        if (rect) spawnHoverBurst(box, rect);
    }

    function scheduleSnowRegrow(box) {
        const prev = hoverRegrowTimers.get(box);
        if (prev) clearTimeout(prev);
        hoverRegrowTimers.set(box, setTimeout(() => {
            hoverRegrowTimers.delete(box);
            if (box.isConnected) box.classList.remove("bc-snow-shed");
        }, 1400));
    }

    function ensureHoverSnow() {
        const active = !SAFE_MODE && isXmasOn() && !isLiteMode();
        const cur = document.getElementById("bc-hover-snow");
        if (!active) {
            hoverFlakes.length = 0;
            if (hoverSnowRaf) { cancelAnimationFrame(hoverSnowRaf); hoverSnowRaf = 0; }
            if (hoverSnowTimer) { clearTimeout(hoverSnowTimer); hoverSnowTimer = 0; }
            if (hoverSnowBound) {
                hoverSnowBound = false;
                window.removeEventListener("resize", syncHoverSnowCanvas);
                if (hoverOnOver) document.removeEventListener("pointerover", hoverOnOver);
                if (hoverOnOut) document.removeEventListener("pointerout", hoverOnOut);
                hoverOnOver = null;
                hoverOnOut = null;
            }
            if (cur) cur.remove();
            hoverSnowCanvas = null;
            hoverSnowCtx = null;
            for (const el of document.querySelectorAll(".bc-snow-shed")) el.classList.remove("bc-snow-shed");
            return;
        }
        if (!cur) {
            hoverSnowCanvas = h("canvas", { id: "bc-hover-snow", "aria-hidden": "true" });
            hoverSnowCtx = hoverSnowCanvas.getContext("2d");
            document.documentElement.append(hoverSnowCanvas);
            syncHoverSnowCanvas();
        } else if (!hoverSnowCanvas) {
            hoverSnowCanvas = cur;
            hoverSnowCtx = cur.getContext("2d");
            syncHoverSnowCanvas();
        }
        if (hoverSnowBound) return;
        hoverSnowBound = true;
        let lastHoverCheck = 0;
        hoverOnOver = e => {
            if (!isXmasOn() || isLiteMode() || !hoverSnowCanvas) return;
            const now = performance.now();
            if (now - lastHoverCheck < 55) return;
            lastHoverCheck = now;
            const t = e.target;
            if (!t || t.nodeType !== 1 || (panel && panel.contains(t))) return;
            const box = t.closest ? t.closest(HOVER_SNOW_SEL) : null;
            if (!box || box.classList.contains("bdf-drop-combine")) return;
            if (e.relatedTarget && box.contains(e.relatedTarget)) return;
            shedSnowBox(box);
        };
        hoverOnOut = e => {
            if (!isXmasOn() || isLiteMode() || !hoverSnowCanvas) return;
            const t = e.target;
            if (!t || t.nodeType !== 1 || (panel && panel.contains(t))) return;
            const box = t.closest ? t.closest(HOVER_SNOW_SEL) : null;
            if (!box) return;
            if (e.relatedTarget && box.contains(e.relatedTarget)) return;
            scheduleSnowRegrow(box);
        };
        window.addEventListener("resize", syncHoverSnowCanvas, { passive: true });
        document.addEventListener("pointerover", hoverOnOver, { passive: true });
        document.addEventListener("pointerout", hoverOnOut, { passive: true });
    }

    function syncGlobalXmas() {
        if (typeof isOverlayRuntime === "function" && isOverlayRuntime()) return;
        ensureHomeCloud();
        const active = !SAFE_MODE && isXmasOn();
        const lite = isLiteMode();
        const lightsEl = document.getElementById("bc-global-lights");
        const snowEl = document.getElementById("bc-global-snow");
        if (!active) {
            if (lightsEl) lightsEl.remove();
            if (snowEl) {
                try { if (snowEl.__stopSnow) snowEl.__stopSnow(); } catch { }
                snowEl.remove();
            }
            ensureHoverSnow();
            ensureHomeSantaHat();
            return;
        }
        ensureStyle();
        if (lite) {
            if (snowEl) {
                try { if (snowEl.__stopSnow) snowEl.__stopSnow(); } catch { }
                snowEl.remove();
            }
        } else {
            const wantMotion = motionOK() ? "1" : "0";
            if (!snowEl || snowEl.dataset.motion !== wantMotion) {
                if (snowEl) {
                    try { if (snowEl.__stopSnow) snowEl.__stopSnow(); } catch { }
                    snowEl.remove();
                }
                const c = h("canvas", { id: "bc-global-snow", "aria-hidden": "true" });
                c.dataset.motion = wantMotion;
                document.documentElement.append(c);
                startSnow(c, { count: 20, maxDpr: 0.75, frameMs: 55, fullViewport: true, alphaMin: 0.09, alphaSpan: 0.14, pauseWhenPanel: true });
            }
        }
        if (!lightsEl) {
            document.documentElement.append(buildXmasLights({ id: "bc-global-lights", loops: 12, count: 18 }));
        }
        ensureHoverSnow();
        ensureHomeSantaHat();
    }

    // ultra-lightweight twinkling stars + occasional meteor (batched into 3 fill calls, 0 per-frame layout reads,
    // stops rAF completely when hidden/blurred/closed, static 1-frame render in Lite Mode)
    function startStars(canvas) {
        const rnd = (() => { let s = 0x5EED; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); })();
        const stars = Array.from({ length: 46 }, () => ({ x: rnd(), y: rnd(), r: 0.6 + rnd() * 0.7, sp: 0.6 + rnd() * 1.6, ph: rnd() * 6.283, tint: rnd() < 0.35 }));
        const bucketStyles = ["rgba(255,255,255,.16)", "rgba(255,255,255,.30)", "rgba(255,255,255,.48)"];
        const buckets = [[], [], []];
        let meteor = null, nextMeteor = 2.5, last = performance.now(), raf = 0, sleepTimer = 0, paused = false, resizeTimer = 0;
        let cw = 0, ch = 0, cdpr = 1, focused = document.hasFocus ? document.hasFocus() : true;
        const ctx = canvas.getContext("2d", { alpha: true });

        const syncSize = () => {
            if (!canvas.isConnected) return false;
            const nw = canvas.clientWidth, nh = canvas.clientHeight;
            if (!nw || !nh) return false;
            const ndpr = isLiteMode() ? 0.75 : 1;
            if (nw !== cw || nh !== ch || ndpr !== cdpr || canvas.width !== Math.round(nw * ndpr) || canvas.height !== Math.round(nh * ndpr)) {
                cw = nw; ch = nh; cdpr = ndpr;
                canvas.width = Math.round(cw * cdpr);
                canvas.height = Math.round(ch * cdpr);
            }
            return true;
        };

        const drawFrame = (t, dt, allowMeteor) => {
            if (!cw || !ch) return;
            ctx.setTransform(cdpr, 0, 0, cdpr, 0, 0);
            ctx.clearRect(0, 0, cw, ch);
            buckets[0].length = 0; buckets[1].length = 0; buckets[2].length = 0;
            for (let i = 0; i < stars.length; i++) {
                const s = stars[i];
                const tw = 0.5 + 0.5 * Math.sin(t * s.sp + s.ph);
                const b = s.tint ? (tw > 0.6 ? 2 : 1) : (tw > 0.65 ? 1 : 0);
                buckets[b].push(s);
            }
            for (let b = 0; b < 3; b++) {
                const list = buckets[b];
                if (!list.length) continue;
                ctx.fillStyle = bucketStyles[b];
                ctx.beginPath();
                for (let i = 0; i < list.length; i++) {
                    const s = list[i], px = s.x * cw, py = s.y * ch;
                    ctx.moveTo(px + s.r, py);
                    ctx.arc(px, py, s.r, 0, 6.283);
                }
                ctx.fill();
            }
            if (!allowMeteor) return;
            nextMeteor -= dt;
            if (!meteor && nextMeteor <= 0) {
                const left = Math.random() < 0.5;
                let dx = (left ? -1 : 1) * (0.45 + Math.random() * 0.35), dy = 0.78;
                const l = Math.hypot(dx, dy); dx /= l; dy /= l;
                meteor = {
                    x: left ? Math.random() * (cw + ch * 0.6) : cw - Math.random() * (cw + ch * 0.6),
                    y: -10 - Math.random() * 20, dx, dy,
                    len: 60 + Math.random() * 75, sp: 400 + Math.random() * 240, life: 0.7 + Math.random() * 0.35, age: 0
                };
                nextMeteor = 5 + Math.random() * 7;
            }
            if (meteor) {
                meteor.age += dt; meteor.x += meteor.dx * meteor.sp * dt; meteor.y += meteor.dy * meteor.sp * dt;
                const a = Math.sin(Math.min(1, meteor.age / meteor.life) * Math.PI);
                ctx.strokeStyle = "rgba(255,255,255," + (0.55 * a).toFixed(2) + ")";
                ctx.lineWidth = 1.1;
                ctx.beginPath();
                ctx.moveTo(meteor.x, meteor.y);
                ctx.lineTo(meteor.x - meteor.dx * meteor.len, meteor.y - meteor.dy * meteor.len);
                ctx.stroke();
                if (meteor.age >= meteor.life) meteor = null;
            }
        };

        const renderStatic = () => { if (syncSize()) drawFrame(1.2, 0, false); };
        const clearLoop = () => {
            if (raf) { cancelAnimationFrame(raf); raf = 0; }
            if (sleepTimer) { clearTimeout(sleepTimer); sleepTimer = 0; }
        };
        const wake = () => {
            if (paused || !canvas.isConnected || document.hidden || !focused) return;
            if (!motionOK() || isLiteMode()) { renderStatic(); return; }
            if (!raf && !sleepTimer) { last = performance.now(); raf = requestAnimationFrame(frame); }
        };
        const frame = now => {
            raf = 0;
            if (paused || !canvas.isConnected || document.hidden || !focused) return;
            if (!motionOK() || isLiteMode()) { renderStatic(); return; }
            const dt = Math.min(0.09, Math.max(0.01, (now - last) / 1000)); last = now;
            if (!cw || !ch) syncSize();
            drawFrame(now / 1000, dt, true);
            sleepTimer = setTimeout(() => {
                sleepTimer = 0;
                if (!paused && canvas.isConnected && !document.hidden && focused && !raf) raf = requestAnimationFrame(frame);
            }, 55);
        };

        const onVis = () => { if (!document.hidden) wake(); else clearLoop(); };
        const onFocus = () => { focused = true; wake(); };
        const onBlur = () => { focused = false; clearLoop(); };
        const onResize = () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { syncSize(); if (!motionOK() || isLiteMode()) renderStatic(); }, 180); };

        let ro = null;
        try { if (typeof ResizeObserver === "function") { ro = new ResizeObserver(onResize); ro.observe(canvas); } } catch { }
        window.addEventListener("resize", onResize, { passive: true });
        document.addEventListener("visibilitychange", onVis);
        window.addEventListener("focus", onFocus, { passive: true });
        window.addEventListener("blur", onBlur, { passive: true });

        canvas.__pauseStars = () => {
            paused = true;
            clearLoop();
        };
        canvas.__resumeStars = () => {
            paused = false;
            syncSize();
            wake();
        };
        canvas.__stopStars = () => {
            paused = true;
            clearLoop();
            clearTimeout(resizeTimer);
            window.removeEventListener("resize", onResize);
            document.removeEventListener("visibilitychange", onVis);
            window.removeEventListener("focus", onFocus);
            window.removeEventListener("blur", onBlur);
            if (ro) { try { ro.disconnect(); } catch { } ro = null; }
        };
        syncSize();
        wake();
    }

    let toasted = false;
    let panel = null;
    let panelLeft = 0;
    let panelView = "plugins";   // "plugins" | "themes" | "logs" | "credits"
    const ourTabs = {};          // view -> sidebar tab element
    const tabOrigClass = {};     // view -> its normal (not selected) class

    // ---------- panel content ----------
    const ICO = {
        refresh: "M17.65 6.35A7.96 7.96 0 0 0 12 4a8 8 0 1 0 7.73 10h-2.08A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z",
        folder: "M10 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-8l-2-2z",
        search: "M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z",
        chevron: "M7.41 8.59 12 13.17l4.59-4.58L18 10l-6 6-6-6z",
        close: "M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z",
        trash: "M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z",
        copy: "M16 1H4a2 2 0 0 0-2 2v14h2V3h12V1zm3 4H8a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2zm0 16H8V7h11v14z",
        server: "M4 4h16v4H4zm0 6h16v4H4zm0 6h16v4H4z",
        chat: "M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-2 12H6v-2h12v2zm0-3H6V9h12v2zm0-3H6V6h12v2z",
        friends: "M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5c-1.66 0-3 1.34-3 3s1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5C6.34 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z",
        download: "M5 20h14v-2H5v2zm7-18v10.17l3.59-3.58L17 10l-5 5-5-5 1.41-1.41L11 12.17V2h2z",
        sparkles: "M12 2L9.5 8.5 3 11l6.5 2.5L12 20l2.5-6.5L21 11l-6.5-2.5L12 2z"
    };
    function svgIcon(d) {
        const ns = "http://www.w3.org/2000/svg";
        const el = document.createElementNS(ns, "svg");
        el.setAttribute("viewBox", "0 0 24 24");
        const p = document.createElementNS(ns, "path");
        p.setAttribute("d", d);
        el.append(p);
        return el;
    }
    const hueOf = id => { let x = 0; for (const c of String(id)) x = (x * 31 + c.charCodeAt(0)) % 360; return x; };
    const isLight = () => !!(document.documentElement.classList.contains("theme-light") || (document.body && document.body.classList.contains("theme-light")));
    const panelAttrs = () => ({ id: "skycord-panel", ...(isLight() ? { "data-light": "1" } : {}) });
    const openRows = new Set();   // plugin ids whose "Settings" are expanded
    let searchText = "";
    let animateNext = true;

    function closeBtn() {
        return h("button", { type: "button", class: "fc-close", title: "Close (Esc)", "aria-label": "Close", onclick: () => closePanel() }, svgIcon(ICO.close));
    }
    function btn(label, icon, onclick, secondary) {
        const lbl = h("span", null, label);
        const b = h("button", { type: "button", class: "fc-btn" + (secondary ? " sec" : "") }, svgIcon(icon), lbl);
        b.addEventListener("click", () => onclick(lbl));
        return b;
    }
    function statusEl(rec) {
        const st = rec.status;
        const cls = st === "ok" ? "ok" : st === "off" ? "off" : st === "waiting" ? "wait" : "bad";
        const txt = st === "ok" ? "Running" : st === "off" ? "Off" : st === "waiting" ? "Starting…" : st.startsWith("FAILED") ? "Failed" : "Not found";
        return h("span", { class: "fc-status " + cls, title: cls === "bad" ? st : "" }, h("i"), txt);
    }

    function updatePluginSummary() {
        if (!panel || panelView !== "plugins") return;
        const list = listedPlugins();
        const running = list.filter(p => p.status === "ok").length;
        const sub = panel.querySelector(".fc-top .fc-sub");
        if (sub) sub.textContent = list.length ? running + " active · click any tile to toggle" : "Empty";
        const catStats = new Map();
        for (const p of list) {
            const c = categoryOf(p);
            const cur = catStats.get(c) || { on: 0, total: 0 };
            cur.total++;
            if (isEnabled(p)) cur.on++;
            catStats.set(c, cur);
        }
        for (const g of panel.querySelectorAll(".fc-group[data-cat]")) {
            const em = g.querySelector("em");
            const st = catStats.get(g.getAttribute("data-cat"));
            if (em && st) em.textContent = st.on + "/" + st.total + " on";
        }
        updateSidebarCounts();
    }

    function pluginRow(rec) {
        const hasOpts = typeof rec.def.options === "function";
        const initials = rec.name.split(/\s+/).filter(w => /[a-z0-9]/i.test(w)).slice(0, 2).map(w => w[0].toUpperCase()).join("") || "?";
        const row = h("div", { class: "fc-item", "data-pid": rec.id, "data-q": (rec.name + " " + rec.description + " " + rec.file).toLowerCase() },
            h("div", { class: "fc-head" },
                h("div", { class: "fc-tile", style: "--h:" + hueOf(rec.id) }, initials),
                h("div", { class: "fc-title" },
                    h("div", { class: "fc-line" },
                        h("span", { class: "fc-name" }, rec.name),
                        rec.version ? h("span", { class: "fc-ver" }, "v" + rec.version) : null,
                        statusEl(rec)),
                    h("div", { class: "fc-desc" }, rec.description)),
                toggle(isEnabled(rec), v => {
                    setEnabled(rec, v);
                    lastSig = sig();
                    const st = row.querySelector(".fc-status");
                    if (st) st.replaceWith(statusEl(rec));
                    updatePluginSummary();
                }))
        );
        const foot = h("div", { class: "fc-foot" },
            rec.author ? h("span", null, "by " + rec.author) : null,
            h("code", null, rec.file));
        let more = null, optWrap = null, optsBox = null, optsBuilt = false, keepOptWrap = hasOpts;
        const mountOpts = () => {
            if (optsBuilt) return true;
            optsBuilt = true;
            let opts = [];
            try { opts = rec.def.options(rec.api) || []; }
            catch (e) { opts = [note("Options error: " + (e && e.message || e))]; }
            if (!opts.length) {
                keepOptWrap = false;
                if (more) more.remove();
                if (optWrap) optWrap.remove();
                row.classList.remove("open");
                openRows.delete(rec.id);
                return false;
            }
            optsBox.replaceChildren(...opts);
            return true;
        };
        if (hasOpts) {
            const wantOpen = openRows.has(rec.id);
            more = h("button", { type: "button", class: "fc-morebtn", "aria-expanded": String(wantOpen) }, "Settings", svgIcon(ICO.chevron));
            optsBox = h("div", { class: "fc-opts" });
            optWrap = h("div", { class: "fc-optwrap" }, h("div", { class: "fc-optin" }, optsBox));
            if (wantOpen && mountOpts()) row.classList.add("open");
            more.addEventListener("click", () => {
                if (!optsBuilt && !mountOpts()) return;
                const o = row.classList.toggle("open");
                more.setAttribute("aria-expanded", String(o));
                if (o) openRows.add(rec.id); else openRows.delete(rec.id);
            });
            foot.append(more);
        }
        row.append(foot);
        if (keepOptWrap && optWrap) row.append(optWrap);
        return row;
    }

    function errorRow(file, msg) {
        return h("div", { class: "fc-item fc-err", "data-q": (file + " " + msg).toLowerCase() },
            h("div", { class: "fc-head" },
                h("div", { class: "fc-tile bad" }, "!"),
                h("div", { class: "fc-title" },
                    h("div", { class: "fc-line" }, h("span", { class: "fc-name" }, file), h("span", { class: "fc-status bad" }, h("i"), "Couldn't load")),
                    h("div", { class: "fc-desc" }, msg))));
    }

    // plugin categories: a plugin can set `category` itself; these are the defaults for the bundled ones
    const CATEGORIES = ["Privacy & Safety", "Chat", "Tools", "Look", "Other"];
    const CATEGORY_OF = {
        "no-track": 0, "clear-urls": 0, "leak-guard": 0, "link-safety": 0, "metadata-stripper": 0, "privacy-blur": 0,
        "invisible-text-guard": 0, "burn-after": 0, "typing": 0,
        "send-timestamps": 1, "text-replace": 1, "mention-guard": 1, "undo-send": 1, "no-reply-mention": 1, "silent-send": 1,
        "no-embeds": 1, "char-counter": 1, "copy-code": 1, "full-timestamps": 1, "message-logger": 1,
        "mark-all-read": 2, "spotify": 2, "media-volume": 2, "window-tools": 2, "typing-sounds": 2, "dm-folders": 2,
        "friendship-notifier": 2, "device-detector": 2,
        "custom-css": 3
    };
    const categoryOf = rec => {
        const c = rec.def.category;
        if (typeof c === "string" && c.trim()) return c.trim();
        return CATEGORIES[CATEGORY_OF[rec.id] !== undefined ? CATEGORY_OF[rec.id] : 4];
    };
    let catFilter = "Essentials";
    try { catFilter = localStorage.getItem("skycord_plugin_cat") || "Essentials"; } catch { }

    // "what changed": new plugins and new versions since the panel was last opened
    function pluginChanges() {
        const seen = config.flags.seen;
        const now = {};
        for (const p of plugins.values()) now[p.id] = p.version || "";
        if (!seen || typeof seen !== "object") { config.flags.seen = now; save(); return null; } // first run: remember silently
        const added = [], updated = [];
        for (const p of plugins.values()) {
            if (!(p.id in seen)) added.push(p.name);
            else if ((p.version || "") !== seen[p.id]) updated.push(p.name + " " + (seen[p.id] ? seen[p.id] + " → " : "") + (p.version || "?"));
        }
        return added.length || updated.length ? { added, updated, now } : null;
    }

    function buildCustomProfile() {
        const rec = plugins.get("custom-profile");
        let bodyNodes;
        if (!rec) {
            bodyNodes = [
                h("div", { class: "fc-banner warn" },
                    h("b", null, "Custom Profile"),
                    h("span", null, SAFE_MODE
                        ? "Custom Profile is paused while Safe Mode is active."
                        : "Custom Profile module is loading or missing from the plugins folder."),
                    SAFE_MODE
                        ? btn("Leave safe mode", ICO.refresh, () => log("cmd:safe-mode:off"))
                        : btn("Rescan", ICO.refresh, () => log("cmd:rescan")))
            ];
        } else if (rec.status !== "ok") {
            bodyNodes = [
                h("div", { class: "fc-banner info" },
                    h("b", null, rec.status === "waiting" ? "Loading…" : "Status: " + rec.status),
                    h("span", null, rec.status === "waiting"
                        ? "Waiting for Discord modules to finish loading…"
                        : "Custom Profile encountered an issue while starting."))
            ];
        } else {
            try {
                const opts = typeof rec.def.options === "function" ? (rec.def.options(rec.api) || []) : [];
                bodyNodes = opts.length ? opts : [note("Custom Profile options unavailable.")];
            } catch (e) {
                bodyNodes = [note("Custom Profile UI error: " + (e && e.message || e))];
            }
        }

        const pill = h("span", { class: "fc-status " + (rec && rec.status === "ok" ? "ok" : "wait") },
            h("i"), rec && rec.status === "ok" ? "Required · Active" : (SAFE_MODE ? "Safe Mode" : "Loading"));

        return h("div", panelAttrs(), closeBtn(),
            h("div", { class: "fc-wrap" },
                h("div", { class: "fc-top" },
                    h("div", { style: "display:flex;align-items:center;gap:10px;flex-wrap:wrap" },
                        h("h1", null, "Custom Profile"), pill),
                    h("p", { class: "fc-sub" }, "Built-in Skycord feature — always enabled. Claim a unique @handle, equip Discord badges, avatar decorations, nameplates, profile effects & themes.")),
                h("div", { style: "margin-top:6px;display:flex;flex-direction:column;gap:12px" }, ...bodyNodes)));
    }

    let activePluginId = null;
    let sortMode = "recommended";
    try { sortMode = localStorage.getItem("skycord_plugin_sort") || "recommended"; } catch { }

    // Crisp Lucide-style outline SVG icons tailored 1-to-1 to every plugin
    const PLUGIN_ICON_MAP = {
        "accent-color": "M12 2a10 10 0 0 0 0 20h1.5a2.5 2.5 0 0 0 0-5H13a2 2 0 0 1 0-4h4a5 5 0 0 0 5-5c0-3.3-4.5-6-10-6z M7.5 11.5h.01 M10.5 7.5h.01 M15.5 7.5h.01",
        "auto-command": "M12 8V4H8 M4 8h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2z M2 14h2 M20 14h2 M9 13v2 M15 13v2",
        "auto-reply": "M9 17l-5-5 5-5 M4 12h10.5a5.5 5.5 0 0 1 5.5 5.5V19",
        "auto-translator": "M5 8l6 6 M4 14l6-6 2-3 M2 5h12 M7 2h1 M22 22l-5-10-5 10 M14 18h6",
        "beebadge": "M12 2a6 6 0 1 0 0 12 6 6 0 0 0 0-12z M8.21 13.89L7 23l5-3 5 3-1.21-9.12",
        "burn-after": "M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.07-2.14-.22-4.05 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.15.43-2.29 1-3a2.5 2.5 0 0 0 2.5 2.5z",
        "call-timer": "M10 2h4 M12 14l3-3 M12 6a8 8 0 1 0 0 16 8 8 0 0 0 0-16z",
        "char-counter": "M4 9h16 M4 15h16 M10 3L8 21 M16 3l-2 18",
        "clear-urls": "M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71 M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71",
        "clock": "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z M12 6v6l4 2",
        "confetti": "M5.8 11.3L2 22l10.7-3.79 M4 3h.01 M22 8h.01 M15 2h.01 M22 20h.01 M22 2l-2.24.75a2.9 2.9 0 0 0-1.96 3.12c.1.86-.57 1.63-1.45 1.63h-.38c-.86 0-1.6.6-1.76 1.44L14 10 M22 13l-.82-.33c-.86-.34-1.82.2-1.98 1.11-.11.7-.72 1.22-1.43 1.22H17 M11 2l.33.82c.34.86-.2 1.82-1.11 1.98-.7.1-1.22.72-1.22 1.43V7 M11 13c1.93 1.93 2.83 4.17 2 5-.83.83-3.07-.07-5-2-1.93-1.93-2.83-4.17-2-5 .83-.83 3.07.07 5 2z",
        "copy-code": "M16 18l6-6-6-6 M8 6l-6 6 6 6 M14.5 4l-5 16",
        "copy-ids": "M3 5h18a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z M8 11a2 2 0 1 0 0-4 2 2 0 0 0 0 4z M5 16c0-1.5 1.3-2.5 3-2.5s3 1 3 2.5 M14 10h5 M14 14h4",
        "copy-message": "M9 9h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V11a2 2 0 0 1 2-2z M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1",
        "custom-app-title": "M3 4h18a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M2 9h20 M6 6.5h.01 M9 6.5h.01 M13 6.5h5",
        "custom-css": "M8 3H7a2 2 0 0 0-2 2v5a2 2 0 0 1-2 2 2 2 0 0 1 2 2v5a2 2 0 0 0 2 2h1 M16 21h1a2 2 0 0 0 2-2v-5a2 2 0 0 1 2-2 2 2 0 0 1-2-2V5a2 2 0 0 0-2-2h-1",
        "custom-cursor": "M4 4l7.07 17 2.51-7.39L21 11.07 4 4z M13 13l6 6",
        "custom-profile": "M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2 M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
        "device-detector": "M18 8V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h8 M10 19v-4 M7 19h5 M16 12h4a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2z",
        "dm-folders": "M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h16z",
        "emoji-zoom": "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z M8 14s1.5 2 4 2 4-2 4-2 M9 9h.01 M15 9h.01",
        "encrypt-chat": "M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.78 7.78 5.5 5.5 0 0 1 7.78-7.78zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4",
        "voice": "M2 2l20 20 M18.89 13.23A7.12 7.12 0 0 0 19 12v-2 M5 10v2a7 7 0 0 0 12 5 M15 9.34V5a3 3 0 0 0-5.68-1.33 M9 9v3a3 3 0 0 0 5.12 2.12 M12 19v3",
        "fancy-fonts": "M4 7V4h16v3 M9 20h6 M12 4v16",
        "friendship-notifier": "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M19 8v6 M22 11h-6",
        "full-timestamps": "M8 2v4 M16 2v4 M3 10h18 M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M12 14v3l2 1",
        "hide-blocked": "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M17 8l5 5 M22 8l-5 5",
        "highlight-mentions": "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8",
        "hotkeys": "M15 6v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3V6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3z",
        "image-tools": "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z M9 11a2 2 0 1 0 0-4 2 2 0 0 0 0 4z M21 15l-3.09-3.09a2 2 0 0 0-2.82 0L6 21",
        "invisible-text-guard": "M9 10h.01 M15 10h.01 M12 2a8 8 0 0 0-8 8v12l3-3 2.5 2.5L12 19l2.5 2.5L17 19l3 3V10a8 8 0 0 0-8-8z",
        "kaomoji": "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z M8 14s1.5 2 4 2 4-2 4-2 M8 9.5L9.5 8 11 9.5 M13 9.5L14.5 8 16 9.5",
        "keyword-censor": "M9.88 9.88a3 3 0 1 0 4.24 4.24 M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68 M6.61 6.61A13.53 13.53 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61 M2 2l20 20",
        "keyword-tracker": "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z M12 6a6 6 0 1 0 0 12 6 6 0 0 0 0-12z M12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4z",
        "leak-guard": "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z M12 8v4 M12 16h.01",
        "link-safety": "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z M9 12l2 2 4-4",
        "mark-all-read": "M18 6L7 17l-5-5 M22 10l-7.5 7.5L13 16",
        "media-volume": "M11 5L6 9H2v6h4l5 4V5z M15.54 8.46a5 5 0 0 1 0 7.07 M19.07 4.93a10 10 0 0 1 0 14.14",
        "mention-guard": "M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z M12 9v4 M12 17h.01",
        "message-logger": "M21 8v13H3V8 M1 3h22v5H1z M10 12h4",
        "metadata-stripper": "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z M14 2v6h6 M9.5 12.5l5 5 M14.5 12.5l-5 5",
        "mini-2048": "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
        "mute-ring": "M8.7 3A6 6 0 0 1 18 8a21.3 21.3 0 0 0 .6 5 M17 17H3s3-2 3-9a4.67 4.67 0 0 1 .3-1.7 M10.3 21a1.94 1.94 0 0 0 3.4 0 M2 2l20 20",
        "my-plugin": "M12 2l2.4 7.2L22 12l-7.6 2.8L12 22l-2.4-7.2L2 12l7.6-2.8L12 2z",
        "no-caps": "M3 16l4 4 4-4 M7 20V4 M14 20l3.5-10L21 20 M15.2 17h4.6",
        "no-embeds": "M3 5h18a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z M2 2l20 20",
        "no-reply-mention": "M9 17l-5-5 5-5 M4 12h10.5a5.5 5.5 0 0 1 5.5 5.5V19 M2 2l20 20",
        "no-track": "M19.69 14a6.9 6.9 0 0 0 .31-2V5l-8-3-3.16 1.18 M4.73 4.73L4 5v7c0 6 8 10 8 10a20.29 20.29 0 0 0 5.62-4.38 M2 2l20 20",
        "notebook": "M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20 M8 7h8 M8 11h6",
        "passcode-lock": "M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2z M7 11V7a5 5 0 0 1 10 0v4 M12 16v2",
        "pause-gifs": "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z M10 15V9 M14 15V9",
        "performance-mode": "M12 14l4-4 M3.34 19a10 10 0 1 1 17.32 0",
        "privacy-blur": "M3 7V5a2 2 0 0 1 2-2h2 M17 3h2a2 2 0 0 1 2 2v2 M21 17v2a2 2 0 0 1-2 2h-2 M7 21H5a2 2 0 0 1-2-2v-2 M7 12h10 M9 8h6 M9 16h6",
        "quick-delete": "M3 6h18 M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6 M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2 M10 11v6 M14 11v6",
        "quick-messages": "M22 2L11 13 M22 2l-7 20-4-9-9-4 20-7z",
        "quick-reactions": "M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z",
        "read-aloud": "M3 18v-6a9 9 0 0 1 18 0v6 M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3z M3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z",
        "reminder": "M12 5a8 8 0 1 0 0 16 8 8 0 0 0 0-16z M12 9v4l2 2 M5 3L2 6 M22 6l-3-3 M6.38 18.7L4 21 M17.64 18.67L20 21",
        "reveal-spoilers": "M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
        "scroll-tools": "M7 15l5 5 5-5 M7 9l5-5 5 5",
        "send-timestamps": "M12 2a10 10 0 1 0 10 10 M12 6v6l4 2 M16 4h5v5 M21 4l-6 6",
        "server-rail": "M4 3h16a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z M9 3v18 M5.5 7.5h.01 M5.5 11.5h.01 M5.5 15.5h.01",
        "session-stats": "M18 20V10 M12 20V4 M6 20v-6",
        "silent-send": "M11 5L6 9H2v6h4l5 4V5z M22 9l-6 6 M16 9l6 6",
        "typing": "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z M8 10h.01 M12 10h.01 M16 10h.01",
        "snowflake-age": "M12 2v20 M2 12h20 M4.93 4.93l14.14 14.14 M19.07 4.93L4.93 19.07 M10 4l2 2 2-2 M10 20l2-2 2 2 M4 10l2 2-2 2 M20 10l-2 2 2 2",
        "spoiler-send": "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z M7 10h10",
        "spotify": "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z M8 14.5c2.5-1 5.5-1 8 .5 M7.5 11.5c3-1.2 6.5-1.2 9.5.5 M7 8.5c3.5-1.4 7.5-1.4 11 .6",
        "status-switcher": "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z M12 2v2 M12 20v2 M2 12h2 M20 12h2",
        "text-replace": "M16 3l4 4-4 4 M20 7H4 M8 21l-4-4 4-4 M4 17h16",
        "typing-sounds": "M3 6h18a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z M6 10h.01 M10 10h.01 M14 10h.01 M18 10h.01 M7 14h10",
        "undo-send": "M3 7v6h6 M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13",
        "view-icons": "M15 3h6v6 M9 21H3v-6 M21 3l-7 7 M3 21l7-7",
        "volume-mixer": "M4 21v-7 M4 10V3 M12 21v-9 M12 8V3 M20 21v-5 M20 12V3 M1 14h6 M9 8h6 M17 16h6",
        "window-tools": "M12 17v5 M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z",
        "zen-mode": "M8 3H5a2 2 0 0 0-2 2v3 M21 8V5a2 2 0 0 0-2-2h-3 M3 16v3a2 2 0 0 0 2 2h3 M16 21h3a2 2 0 0 0 2-2v-3 M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
        "smart-bookmarks": "M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z",
        "message-scheduler": "M12 2a10 10 0 1 0 10 10 M12 6v6l4 2 M22 2l-5 5 M17 2h5v5",
        "voice-fx": "M2 12h2 M6 8v8 M10 5v14 M14 9v6 M18 7v10 M22 12h-2",
        "chat-polish": "M13 2L3 14h9l-1 8 10-12h-9l1-8z",
        "network-hud": "M2 12h4l3-7 4 14 3-7h6",
        "split-large-messages": "M6 6a3 3 0 1 0 0 6 3 3 0 0 0 0-6z M6 18a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M20 4L8.12 15.88 M14.47 14.48L20 20 M8.12 8.12L12 12",
        "fake-nitro": "M6 3h12l4 6-10 13L2 9l4-6z M11 3L8 9l4 13 4-13-3-6 M2 9h20",
        "member-count": "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M22 21v-2a4 4 0 0 0-3-3.87 M16 3.13a4 4 0 0 1 0 7.75",
        "voice-double-click": "M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z M19 10v2a7 7 0 0 1-14 0v-2 M12 19v3 M8 22h8",
        "fix-embeds": "M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M10 9l5 3-5 3V9z",
        "custom-sounds": "M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9 M13.73 21a2 2 0 0 1-3.46 0 M2 8c0-2.2.7-4.3 2-6 M22 8a10 10 0 0 0-2-6",
        "draft-vault": "M12 20h9 M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z",
        "show-usernames": "M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M17 5l2 2 4-4",
        "quote-card": "M3 21c3 0 7-1 7-8V5c0-1.25-.756-2.017-2-2H4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2 1 0 1 0 1 1v1c0 1-1 2-2 2s-1 .008-1 1.031V20c0 1 0 1 1 1z M15 21c3 0 7-1 7-8V5c0-1.25-.757-2.017-2-2h-4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2h.75c0 2.25.25 4-2.75 4v3c0 1 0 1 1 1z",
        "soundboard": "M11 5L6 9H2v6h4l5 4V5z M15.54 8.46a5 5 0 0 1 0 7.07 M19.07 4.93a10 10 0 0 1 0 14.14",
        "rich-presence": "M6 12h4 M8 10v4 M15 13h.01 M18 11h.01 M17.32 5H6.68a4 4 0 0 0-3.978 3.59c-.006.052-.01.101-.017.152C2.604 9.416 2 14.456 2 16a3 3 0 0 0 3 3c1 0 1.5-.5 2-1l1.414-1.414A2 2 0 0 1 9.828 16h4.344a2 2 0 0 1 1.414.586L17 18c.5.5 1 1 2 1a3 3 0 0 0 3-3c0-1.545-.604-6.584-.685-7.258-.007-.05-.011-.1-.017-.151A4 4 0 0 0 17.32 5z",
        "dm-wrapped": "M18 20V10 M12 20V4 M6 20v-6",
        "friend-hud": "M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2z M12 6v6l4 2 M2 12h2 M20 12h2",
        "autotune": "M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z M19 10v2a7 7 0 0 1-14 0v-2 M12 19v3 M8 22h8 M3 6h2 M19 6h2 M4 3l1 1 M20 3l-1 1",
        "chat-flags": "M4 22V4 M4 4h11l-1.5 4.5L15 13H4",
        "chess": "M12 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6z M9 11h6l2 7H7l2-7z M5 21h14v-3H5v3z",
        "no-dm-vc-timeout": "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z M9 12l2 2 4-4",
        "read-receipts": "M1.5 12.5L6 17L15 7 M8.5 13.5L12 17L22 6",
        "media-save-alerts": "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4 M7 10l5 5 5-5 M12 15V3"
    };
    const PLUGIN_ICONS = {
        "Privacy & Safety": "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z",
        "Chat": "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z",
        "Tools": "M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z",
        "Look": "M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
        "Fun": "M12 2l2.4 7.2L22 12l-7.6 2.8L12 22l-2.4-7.2L2 12l7.6-2.8L12 2z",
        "Other": "M12 2l2.4 7.2L22 12l-7.6 2.8L12 22l-2.4-7.2L2 12l7.6-2.8L12 2z"
    };
    const PLUGIN_ICON_BY_ID = [
        [/\bbadge\b|beebadge|\brank\b/, PLUGIN_ICON_MAP["beebadge"]],
        [/spotify/, PLUGIN_ICON_MAP["spotify"]],
        [/\b(music|audio|volume|sound)\b/, PLUGIN_ICON_MAP["media-volume"]],
        [/\b(voice|mic|mute|deafen)\b/, PLUGIN_ICON_MAP["voice"]],
        [/translat|lang/, PLUGIN_ICON_MAP["auto-translator"]],
        [/\b(bot|auto-command|macro|clicker)\b/, PLUGIN_ICON_MAP["auto-command"]],
        [/\b(hotkey|shortcut|keybind)\b/, PLUGIN_ICON_MAP["hotkeys"]],
        [/\b(folder|rail)\b/, PLUGIN_ICON_MAP["dm-folders"]],
        [/\b(passcode|lock)\b/, PLUGIN_ICON_MAP["passcode-lock"]],
        [/\b(guard|shield|safe|safety|privacy)\b/, PLUGIN_ICON_MAP["link-safety"]],
        [/\b(notif|alert|bell|ring)\b/, "M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9 M13.73 21a2 2 0 0 1-3.46 0"],
        [/\b(remind|alarm)\b/, PLUGIN_ICON_MAP["reminder"]],
        [/\b(clock|time|timer|stamp)\b/, PLUGIN_ICON_MAP["clock"]],
        [/\b(burn|fire)\b/, PLUGIN_ICON_MAP["burn-after"]],
        [/\b(delete|trash|clear)\b/, PLUGIN_ICON_MAP["quick-delete"]],
        [/\b(link|url)\b/, PLUGIN_ICON_MAP["clear-urls"]],
        [/\b(color|accent|paint|theme)\b/, PLUGIN_ICON_MAP["accent-color"]],
        [/\b(css|code)\b/, PLUGIN_ICON_MAP["copy-code"]],
        [/\b(image|photo|avatar|icon)\b/, PLUGIN_ICON_MAP["image-tools"]],
        [/\b(game|2048|play)\b/, PLUGIN_ICON_MAP["mini-2048"]]
    ];
    const iconForPlugin = rec => {
        const id = String(rec.id || "").toLowerCase();
        if (PLUGIN_ICON_MAP[id]) return PLUGIN_ICON_MAP[id];
        const key = (id + " " + String(rec.name || "")).toLowerCase();
        for (const [re, path] of PLUGIN_ICON_BY_ID) if (re.test(key)) return path;
        return PLUGIN_ICONS[categoryOf(rec)] || PLUGIN_ICONS.Other;
    };
    const PLUGIN_SHORT_DESC = {
        "accent-color": "Recolor Skycord, server rail, themes & HUDs with presets or custom hex.",
        "auto-command": "Auto-sends commands and clicks bot popup buttons on a locked channel.",
        "auto-reply": "Sends an automatic away reply to incoming DMs while Away mode is on.",
        "auto-translator": "Two-way inline chat translator for your sent and received messages.",
        "beebadge": "Displays custom Skycord badges next to user profiles.",
        "burn-after": "Auto-deletes your messages after a timer with !burn or global expiry.",
        "call-timer": "Displays how long you've been in your current voice call.",
        "char-counter": "Shows a live character counter above the chat box while typing.",
        "clear-urls": "Strips tracking params (utm, fbclid, si) from links before sending.",
        "clock": "Compact corner clock with optional seconds and a second time zone.",
        "confetti": "Triggers a confetti burst on 'gg', 'congrats', or via Ctrl+Alt+C.",
        "copy-code": "Hover any code block in chat for a one-click Copy button.",
        "copy-ids": "Alt+Shift+Click messages or avatars to copy IDs without Dev Mode.",
        "copy-message": "Alt+Click any message to instantly copy its full text.",
        "custom-app-title": "Customize Discord's window title with live {unread} and {time} tags.",
        "custom-css": "Write custom CSS to restyle Discord live as you type.",
        "custom-cursor": "Replace Discord's cursor with static, animated, or custom image cursors.",
        "custom-profile": "Claim a Skycord @handle, badges, avatar frames, effects & themes.",
        "device-detector": "Shows each user's device (PC, mobile, web, console) on their avatar.",
        "dm-folders": "Organize Direct Messages into custom folders with drag & drop.",
        "emoji-zoom": "Hover custom emojis, stickers, or reactions for a large preview.",
        "encrypt-chat": "End-to-end encrypt messages (AES-256-GCM) with a shared password.",
        "voice": "Appear muted or deafened in voice while your mic and audio still work.",
        "fancy-fonts": "Send styled Unicode text using ;bold, ;italic, ;mono, or ;cursive.",
        "friendship-notifier": "Notifies and logs when someone adds, removes, or blocks you.",
        "full-timestamps": "Shows full 24h dates and seconds on messages instead of 'Today at'.",
        "hide-blocked": "Completely hides messages and dividers from blocked or ignored users.",
        "highlight-mentions": "Adds a clearer accent bar and glow to messages that mention you.",
        "hotkeys": "Assign custom keyboard shortcuts to mute, deafen, invisible, or Skycord.",
        "image-tools": "Right-click any image, avatar, or banner for Copy/Save/Open Full Size, and scroll to zoom.",
        "invisible-text-guard": "Strips hidden zero-width and invisible watermark characters from text.",
        "kaomoji": "Drop kaomojis like ;;shrug or ;;flip right into chat.",
        "keyword-censor": "Blurs or hides messages with sensitive keywords (hover to reveal).",
        "keyword-tracker": "Alerts and logs whenever your watched keywords appear in any channel.",
        "leak-guard": "Warns before sending tokens, passwords, IPs, emails, or card numbers.",
        "link-safety": "Flags phishing, IP-grabber, and masked links before you open them.",
        "mark-all-read": "Marks every unread server channel and DM as read in one click.",
        "media-volume": "Starts chat videos and audio at your set volume and pauses others.",
        "mention-guard": "Asks for confirmation before sending @everyone, @here, or mass pings.",
        "message-logger": "Keeps deleted messages and media visible in chat and saved in Logs.",
        "metadata-stripper": "Removes hidden EXIF/GPS metadata from images before uploading.",
        "mini-2048": "Play a compact 2048 puzzle game inside Discord (Ctrl+Shift+G).",
        "mute-ring": "Mute incoming call ringing sound without declining or hanging up.",
        "no-caps": "Automatically converts mostly UPPERCASE messages to normal case.",
        "no-embeds": "Sends links without preview cards (start with @embed to keep one).",
        "no-reply-mention": "Turns off ping mentions on replies by default (@ping to notify).",
        "no-track": "Blocks Discord analytics, telemetry, and Sentry tracking requests.",
        "notebook": "Personal notes, checklists, and saved snippets popup (Ctrl+Shift+N).",
        "passcode-lock": "Protect Discord with a passcode manually (Ctrl+L) or when idle.",
        "pause-gifs": "Freezes animated GIFs and avatars until hovered to save CPU.",
        "performance-mode": "Cuts heavy Discord animations and blurs for smoother performance.",
        "privacy-blur": "Blurs messages, names, and avatars for screen sharing (Ctrl+Shift+B).",
        "quick-delete": "Ctrl+Left Click any deletable message (yours, bots, or others where you have permission) to delete instantly.",
        "quick-messages": "Insert saved canned replies quickly via Ctrl+Shift+Q.",
        "quick-reactions": "Hover any message for one-click buttons of your favorite reactions.",
        "read-aloud": "Alt+Click any message to hear it read via offline text-to-speech.",
        "reminder": "Set personal reminders with ;remind 10m text that survive reloads.",
        "reveal-spoilers": "Reveal spoiler text and media on hover instead of clicking.",
        "scroll-tools": "Jump-to-newest button when scrolled up, plus Alt+Home to chat start.",
        "send-timestamps": "Convert {18:30} or {in 2h} into synced Discord timestamps automatically.",
        "server-rail": "Restyle the server list and folders with dock presets & frosted capsules.",
        "session-stats": "Compact HUD tracking session time, sent messages, and opened channels.",
        "silent-send": "Sends messages silently (@silent) without triggering notifications.",
        "typing": "Hides your 'is typing...' indicator from other people while typing.",
        "snowflake-age": "Hover any Discord ID in chat to see its exact creation date locally.",
        "spoiler-send": "Prefix messages with ;spoiler or ;sp to send them hidden behind spoilers.",
        "spotify": "Compact Spotify now-playing card with playback, shuffle, and volume.",
        "status-switcher": "Quickly switch Online, Idle, DND, or Invisible status (Ctrl+Shift+S).",
        "text-replace": "Apply custom text or regex find-and-replace rules before sending.",
        "typing-sounds": "Plays soft keyboard sounds while typing in the chat box.",
        "undo-send": "Delays sending briefly with an Undo button (Esc / Ctrl+Z) to cancel.",
        "view-icons": "Click avatars, profile banners, or server icons to view & download full-size.",
        "volume-mixer": "Adjust individual voice users' volume past Discord's 200% limit.",
        "window-tools": "Toggle Always-on-Top (Ctrl+Alt+T) and transparency for Discord's window.",
        "zen-mode": "Distraction-free cinema chat with collapsible sidebars & Pomodoro timer (Alt+Shift+Z).",
        "smart-bookmarks": "Bookmark any message into a searchable vault with tags & instant jump (Alt+Shift+B).",
        "message-scheduler": "Schedule messages with ;at 10m or the queue picker — sends in background (Ctrl+Shift+L).",
        "voice-fx": "Procedural Web Audio ambient studio (rain, brown noise, lo-fi, wind) with call auto-ducking.",
        "chat-polish": "Type // in chat for an instant macro & dynamic variable autocomplete menu.",
        "network-hud": "Draggable monochrome mini-HUD showing live UI FPS, Discord ping & RAM usage.",
        "split-large-messages": "Auto-splits messages over 2000 chars cleanly (keeping code blocks intact) without Nitro.",
        "fake-nitro": "Send external & animated emojis as inline images and unlock high-res stream presets.",
        "member-count": "Displays live Online and Total server member counts at the top of the member list.",
        "voice-double-click": "Require double-click to join voice channels + live Join/Leave call toast & chimes.",
        "fix-embeds": "Rewrites X/Twitter, TikTok, Instagram, Reddit & Bluesky links so videos actually embed.",
        "custom-sounds": "Assign unique notification chimes to specific close friends so you know who DM'd you.",
        "draft-vault": "Auto-saves unfinished message drafts per channel across reloads (Alt+Shift+D).",
        "show-usernames": "Shows real @usernames next to server nicknames & hides Nitro Gift/Shop/Quest clutter.",
        "quote-card": "Hover any message → click Quote to generate & copy/attach a studio PNG quote card.",
        "soundboard": "Unlimited soundboard (Alt+Shift+S) with built-in SFX, custom MP3/WAV uploads & hotkeys.",
        "rich-presence": "Broadcast custom Playing/Listening/Watching activities with GIF & image file upload + 1-click top-bar RPC toggle (Alt+Shift+R).",
        "dm-wrapped": "Generate a Spotify-Wrapped stats poster for any DM or chat & export PNG (Alt+Shift+W).",
        "friend-hud": "Live friend local timezones, birthday countdowns & alerts, IGNs & Last Seen in DM headers (Alt+Shift+F).",
        "autotune": "15ms Antares-style rap autotune & vocal chain (Travis, T-Pain, Carti, Juice, Yeat) + custom presets (Alt+Shift+A).",
        "chat-flags": "Automatic opt-in Skycord region flags next to usernames in server & DM chats only (never on profiles).",
        "chess": "Chess.com-style chess minigame: play friends via chat invites, 14 AI bots (200–3000 ELO, starts at 400) & Worldwide Leaderboard (Alt+Shift+C).",
        "no-dm-vc-timeout": "Prevents Discord from kicking you out of DM & Group DM voice calls after waiting alone for 3+ minutes.",
        "read-receipts": "Shows Seen checkmarks on your messages when other Skycord users read them (Skycord-to-Skycord).",
        "media-save-alerts": "Alerts & logs when other Skycord users save, download, copy, or open your pictures, videos, avatar, or banner (Alt+Shift+M)."
    };
    const shortDescForPlugin = rec => {
        const id = String(rec.id || "").toLowerCase();
        if (PLUGIN_SHORT_DESC[id]) return PLUGIN_SHORT_DESC[id];
        const raw = String(rec.description || "").replace(/\s+/g, " ").trim();
        return raw || ("Toggle " + rec.name + " in Skycord.");
    };
    const ICON_SLIDERS = "M3 17v2h6v-2H3zM3 5v2h10V5H3zm10 16v-2h8v-2h-8v-2h-2v6h2zM7 9v2H3v2h4v2h2V9H7zm14 4v-2H11v2h10zm-6-4h2V7h4V5h-4V3h-2v6z";
    const ICON_BACK = "M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z";

    // Curated "Essentials" set so new users immediately see the most useful plugins without digging through 90 tiles
    const ESSENTIAL_PLUGINS = new Set([
        "split-large-messages", "fake-nitro", "fix-embeds", "member-count", "voice-double-click",
        "draft-vault", "smart-bookmarks", "message-scheduler", "zen-mode", "show-usernames",
        "auto-translator", "dm-folders", "mute-ring", "spotify", "chat-polish", "clear-urls", "link-safety",
        "quote-card", "soundboard", "rich-presence", "dm-wrapped", "friend-hud", "autotune", "chat-flags", "chess", "no-dm-vc-timeout", "read-receipts", "media-save-alerts"
    ]);
    // Simple 1-line "How to use" & shortcut hints + optional 1-click launcher for interactive plugins
    const PLUGIN_HOWTO = {
        "zen-mode": { key: "Alt+Shift+Z", tip: "Hide sidebars & open Pomodoro timer", launch: rec => rec.def.__toggleZen && rec.def.__toggleZen(), btn: "Toggle Zen Mode" },
        "smart-bookmarks": { key: "Alt+Shift+B", tip: "Hover any message → click Bookmark icon, or open Vault", launch: rec => rec.def.__openVault && rec.def.__openVault(), btn: "Open Bookmarks Vault" },
        "message-scheduler": { key: "Ctrl+Shift+L", tip: "Type ;at 10m hello in chat, or open Queue Manager", launch: rec => rec.def.__openModal && rec.def.__openModal(), btn: "Open Scheduler" },
        "voice-fx": { key: "Ctrl+Shift+A", tip: "Mix Rain, Brown Noise, Wind & Lo-Fi live", launch: rec => rec.def.__openModal && rec.def.__openModal(), btn: "Open Soundscape Mixer" },
        "draft-vault": { key: "Alt+Shift+D", tip: "Drafts save automatically — open Saved Drafts anytime", launch: rec => rec.def.__openModal && rec.def.__openModal(), btn: "Open Saved Drafts" },
        "quote-card": { key: "Hover Quote", tip: "Hover any message → click Quote (“) to make a PNG quote card" },
        "soundboard": { key: "Alt+Shift+S", tip: "Play built-in SFX or upload custom MP3/WAV clips with hotkeys", launch: rec => rec.def.__openModal && rec.def.__openModal(), btn: "Open Soundboard" },
        "rich-presence": { key: "Alt+Shift+R", tip: "Set custom Playing/Watching/Listening activity on your profile", launch: rec => rec.def.__openModal && rec.def.__openModal(), btn: "Open RPC Studio" },
        "dm-wrapped": { key: "Alt+Shift+W", tip: "Click '✦ Wrapped' in any DM header or press Alt+Shift+W", launch: rec => rec.def.__openModal && rec.def.__openModal(), btn: "Open Wrapped" },
        "friend-hud": { key: "Alt+Shift+F", tip: "Click the timezone/birthday pill in any DM header to edit", launch: rec => rec.def.__openModal && rec.def.__openModal(), btn: "Open Friends & Birthdays" },
        "autotune": { key: "Alt+Shift+A", tip: "15ms Antares-style rap autotune & FX studio (Alt+Shift+P to Bypass mid-call)", launch: rec => rec.def.__openModal && rec.def.__openModal(), btn: "Open Autotune Studio" },
        "chat-flags": { key: "Automatic", tip: "Shows automatic opt-in Skycord region flags next to chat usernames only (toggle off anytime)" },
        "chess": { key: "Alt+Shift+C", tip: "Play friends (1-click chat invite) or 14 AI bots (200–3000 ELO) & climb the Worldwide Leaderboard", launch: rec => rec.def.__openModal && rec.def.__openModal(), btn: "Open Skycord Chess" },
        "no-dm-vc-timeout": { key: "Automatic", tip: "Blocks the 3-minute alone-in-DM/Group call disconnect & silently rejoins if kicked by server" },
        "read-receipts": { key: "Automatic", tip: "Shows ✓✓ Seen checkmarks on your messages when another Skycord user reads them" },
        "media-save-alerts": { key: "Alt+Shift+M", tip: "Alerts & logs when another Skycord user saves, downloads, or copies your media or avatar", launch: rec => rec.def.__openLogs && rec.def.__openLogs(), btn: "Open Save Logs" },
        "chat-polish": { key: "//macro", tip: "Type // in any chat box and press Tab or Enter" },
        "split-large-messages": { key: "Automatic", tip: "Just send messages over 2000 chars (@nosplit to bypass once)" },
        "fix-embeds": { key: "Automatic", tip: "Send any X, TikTok, Instagram or Reddit link (@raw to skip)" },
        "fake-nitro": { key: "Emoji Picker", tip: "Pick any external or animated emoji in Discord's normal picker" },
        "member-count": { key: "Automatic", tip: "Shows Online / Total count at the top of the right member list" },
        "voice-double-click": { key: "Double-Click", tip: "Double-click voice channels to join; watch join/leave toasts" },
        "custom-sounds": { key: "DM Alerts", tip: "Add close friends below and test each chime with ▶" },
        "show-usernames": { key: "Automatic", tip: "Shows @username next to nicknames & removes Nitro clutter" },
        "notebook": { key: "Alt+Shift+N", tip: "Open notes & checklist popup (Ctrl+Shift+Y saves selection)" },
        "quick-messages": { key: "Ctrl+Shift+Q", tip: "Open canned reply picker and press 1–9" },
        "privacy-blur": { key: "Ctrl+Shift+B", tip: "Blur chat & DMs for screen sharing (Ctrl+Shift+X panic key)" },
        "passcode-lock": { key: "Ctrl+L", tip: "Lock Discord immediately with your passcode" },
        "status-switcher": { key: "Ctrl+Shift+S", tip: "Cycle Online / Idle / DND / Invisible instantly" },
        "mini-2048": { key: "Ctrl+Shift+G", tip: "Play 2048 with arrow keys or WASD" },
        "window-tools": { key: "Ctrl+Alt+T", tip: "Pin Discord Always-on-Top or adjust window opacity" },
        "confetti": { key: "Ctrl+Alt+C", tip: "Fires on 'gg', 'congrats', or anytime with Ctrl+Alt+C" },
        "auto-command": { key: "Right-Click 🤖", tip: "Right-click the robot icon in chat to configure auto-send" },
        "auto-translator": { key: "Ctrl+Shift+T", tip: "Click the translate icon in chat bar or press Ctrl+Shift+T" },
        "burn-after": { key: "!burn 5m", tip: "Start a message with !burn 5m to auto-delete it after 5 minutes" },
        "reminder": { key: ";remind 10m", tip: "Type ;remind 10m take a break in any chat" },
        "send-timestamps": { key: "{18:30}", tip: "Type {18:30} or {in 2h} — auto-converts to Discord timestamps" },
        "fancy-fonts": { key: ";bold text", tip: "Start with ;bold, ;italic, ;mono, ;cursive, or ;flip" },
        "kaomoji": { key: ";;shrug", tip: "Type ;;shrug, ;;flip, or ;;happy in chat" },
        "spoiler-send": { key: ";sp text", tip: "Start a message with ;sp to wrap it in a spoiler" },
        "quick-delete": { key: "Ctrl+Click", tip: "Hold Ctrl and left-click any deletable message (yours, bots, or others with Manage Messages)" },
        "copy-message": { key: "Alt+Click", tip: "Hold Alt and click any message to copy its full text" },
        "copy-ids": { key: "Alt+Shift+Click", tip: "Alt+Shift+Click a message or avatar to copy its ID" },
        "read-aloud": { key: "Alt+Click", tip: "Hold Alt and click any message to hear it read aloud" }
    };

    function launchPluginTool(id) {
        const rec = plugins.get(id);
        if (!rec) { toast("Plugin not installed", "#f25f66", 1800); return; }
        if (!isEnabled(rec)) {
            setEnabled(rec, true);
            lastSig = sig();
            updateSidebarCounts();
        }
        const hw = PLUGIN_HOWTO[id];
        if (hw && typeof hw.launch === "function") {
            closePanel();
            setTimeout(() => { try { hw.launch(rec); } catch { } }, 40);
            return;
        }
        activePluginId = id;
        openPanel(0, "plugins");
    }

    let qtMenuEl = null, qtDownHandler = null;
    function closeQuickTools() {
        if (qtDownHandler) { document.removeEventListener("pointerdown", qtDownHandler, true); qtDownHandler = null; }
        if (qtMenuEl) { qtMenuEl.remove(); qtMenuEl = null; }
    }
    function openQuickTools(anchorEl) {
        if (qtMenuEl) { closeQuickTools(); return; }
        ensureStyle();
        closeActiveDropdown();
        const tools = [
            { title: "Zen Focus Mode", sub: "Cinema chat + Pomodoro", run: () => launchPluginTool("zen-mode") },
            { title: "Bookmarks Vault", sub: "Saved chat messages", run: () => launchPluginTool("smart-bookmarks") },
            { title: "Message Scheduler", sub: "Timed auto-send queue", run: () => launchPluginTool("message-scheduler") },
            { title: "Saved Drafts", sub: "Unfinished messages", run: () => launchPluginTool("draft-vault") },
            { title: "Soundscape Studio", sub: "Rain · Lo-Fi · Focus", run: () => launchPluginTool("voice-fx") },
            { title: "Command Palette", sub: "Search anything (Alt+K)", run: () => openCommandPalette() },
            { title: "Performance & RAM", sub: "CPU / RAM allocator", run: () => openPanel(0, "performance") },
            { title: "Mod Profiles", sub: "1-click bundles", run: () => openPanel(0, "profiles") }
        ];
        const menu = h("div", { class: "sc-qt-menu", role: "menu" },
            h("div", { class: "sc-qt-head" }, h("b", null, "Quick Tools"), h("small", null, "No shortcuts needed")),
            h("div", { class: "sc-qt-grid" }, ...tools.map(t => {
                const b = h("button", { type: "button", class: "sc-qt-btn" }, h("b", null, t.title), h("small", null, t.sub));
                b.addEventListener("click", e => { e.stopPropagation(); closeQuickTools(); t.run(); });
                return b;
            })));
        const r = anchorEl && anchorEl.getBoundingClientRect ? anchorEl.getBoundingClientRect() : { right: window.innerWidth - 16, bottom: 42, left: window.innerWidth - 346 };
        menu.style.left = Math.max(12, Math.min(window.innerWidth - 342, r.right - 330)) + "px";
        menu.style.top = Math.min(window.innerHeight - 280, Math.max(12, r.bottom + 8)) + "px";
        document.body.append(menu);
        qtMenuEl = menu;
        qtDownHandler = e => {
            if (!qtMenuEl) { closeQuickTools(); return; }
            if (qtMenuEl.contains(e.target) || (anchorEl && anchorEl.contains && anchorEl.contains(e.target))) return;
            closeQuickTools();
        };
        document.addEventListener("pointerdown", qtDownHandler, true);
    }

    function buildPluginDetail(rec) {
        const hasOpts = typeof rec.def.options === "function";
        let opts = [];
        if (hasOpts) {
            try { opts = rec.def.options(rec.api) || []; }
            catch (e) { opts = [note("Options error: " + (e && e.message || e))]; }
        }
        const stWrap = h("span", null, statusEl(rec));
        const swLbl = h("span", { style: "font:700 12px var(--ig-font);color:" + (isEnabled(rec) ? "#ffffff" : "var(--ig-secondary)") }, isEnabled(rec) ? "Enabled" : "Disabled");
        const sw = toggle(isEnabled(rec), v => {
            setEnabled(rec, v);
            lastSig = sig();
            stWrap.replaceChildren(statusEl(rec));
            swLbl.textContent = v ? "Enabled" : "Disabled";
            swLbl.style.color = v ? "#ffffff" : "var(--ig-secondary)";
            updateSidebarCounts();
        });
        const backBtn = h("button", { type: "button", class: "sc-navbtn", title: "Back to Plugins (Esc)" }, svgIcon(ICON_BACK));
        backBtn.addEventListener("click", () => {
            activePluginId = null;
            animateNext = false;
            openPanel(panelLeft, "plugins");
        });
        const resetBtn = hasOpts ? btn("Reset defaults", ICO.refresh, () => {
            delete config.settings[rec.id];
            save();
            if (isEnabled(rec)) { stopPlugin(rec); tryStart(rec, true); }
            toast("Reset " + rec.name + " to default settings", "#4ade80", 2200);
            refreshPanel();
        }, true) : null;

        const hw = PLUGIN_HOWTO[String(rec.id || "").toLowerCase()];
        const howtoBar = hw
            ? h("div", { class: "sc-howto" },
                h("div", null, h("b", null, "How to use:"), hw.key ? h("kbd", null, hw.key) : null, " ", hw.tip),
                hw.launch ? btn(hw.btn || "Open Now", ICO.sparkles, () => launchPluginTool(rec.id)) : null)
            : null;

        return h("div", panelAttrs(), closeBtn(),
            h("div", { class: "fc-wrap" },
                h("div", { class: "fc-top" },
                    h("div", { class: "fc-top-left" },
                        backBtn,
                        h("h1", null, rec.name),
                        stWrap),
                    h("div", { class: "fc-top-right" }, resetBtn, swLbl, sw)),
                h("div", { class: "sc-detail" },
                    h("div", { class: "sc-detail-hero" },
                        h("div", { class: "sc-detail-ico" }, svgIcon(iconForPlugin(rec))),
                        h("div", { class: "sc-detail-meta" },
                            h("h2", null, rec.name, rec.version ? h("span", { class: "fc-ver" }, "v" + rec.version) : null),
                            h("p", null, rec.description || "No description provided."),
                            howtoBar)),
                    h("div", { class: "sc-detail-card" },
                        ...(opts.length ? opts : [note("No setup needed — just toggle it ON above and it works automatically!")])))));
    }

    const ICON_STAR_OUTLINE = "M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z";
    const getFavoritesSet = () => new Set(Array.isArray(config.flags.favorites) ? config.flags.favorites : []);
    function toggleFavorite(id) {
        const s = getFavoritesSet();
        if (s.has(id)) s.delete(id); else s.add(id);
        config.flags.favorites = [...s];
        save();
        return s.has(id);
    }

    function pluginTile(rec, onFavChange, onToggleChange) {
        const hasOpts = typeof rec.def.options === "function";
        const on = isEnabled(rec);
        const fav = getFavoritesSet().has(rec.id);
        const isEss = ESSENTIAL_PLUGINS.has(String(rec.id || "").toLowerCase());
        const hw = PLUGIN_HOWTO[String(rec.id || "").toLowerCase()];
        const stCls = rec.status === "ok" ? " ok" : rec.status === "waiting" ? " wait" : (on && rec.status !== "off" ? " bad" : "");
        const tile = h("div", {
            class: "sc-tile" + (on ? " on" : "") + stCls,
            "data-pid": rec.id,
            "data-cat": categoryOf(rec),
            "data-fav": fav ? "1" : "0",
            "data-ess": isEss ? "1" : "0",
            "data-on": on ? "1" : "0",
            "data-q": (rec.name + " " + rec.description + " " + rec.file + (hw && hw.key ? " " + hw.key : "")).toLowerCase()
        });

        const ico = svgIcon(iconForPlugin(rec));
        ico.setAttribute("class", "sc-tile-ico");
        const descOverlay = h("div", { class: "sc-tile-desc" },
            h("span", null, shortDescForPlugin(rec)),
            hw && hw.key && hw.key !== "Automatic" ? h("em", { class: "sc-tile-kbd" }, hw.key) : null);
        const dot = h("i", { class: "sc-tile-dot", title: on ? (rec.status === "ok" ? "Running" : rec.status) : "Disabled" });
        const starBtn = h("button", { type: "button", class: "sc-tile-star" + (fav ? " on" : ""), title: fav ? "Remove from Favorites" : "Add to Favorites" }, svgIcon(ICON_STAR_OUTLINE));
        starBtn.addEventListener("click", e => {
            e.stopPropagation();
            const nowFav = toggleFavorite(rec.id);
            starBtn.classList.toggle("on", nowFav);
            starBtn.title = nowFav ? "Remove from Favorites" : "Add to Favorites";
            tile.setAttribute("data-fav", nowFav ? "1" : "0");
            if (typeof onFavChange === "function") onFavChange();
        });
        const body = h("div", { class: "sc-tile-body" }, ico, descOverlay, starBtn, dot);

        if (hasOpts) {
            const gear = h("button", { type: "button", class: "sc-tile-gear", title: "Open Settings" }, svgIcon(ICON_SLIDERS));
            gear.addEventListener("click", e => {
                e.stopPropagation();
                activePluginId = rec.id;
                animateNext = false;
                openPanel(panelLeft, "plugins");
            });
            body.append(gear);
        }

        const bar = h("div", { class: "sc-tile-bar", title: "Click to toggle ON / OFF · Right-click for settings" }, h("span", null, rec.name));

        const doToggle = () => {
            const next = !isEnabled(rec);
            setEnabled(rec, next);
            lastSig = sig();
            tile.classList.toggle("on", next);
            tile.classList.toggle("ok", rec.status === "ok");
            tile.classList.toggle("wait", rec.status === "waiting");
            tile.classList.toggle("bad", next && rec.status !== "ok" && rec.status !== "waiting");
            tile.setAttribute("data-on", next ? "1" : "0");
            dot.title = next ? (rec.status === "ok" ? "Running" : rec.status) : "Disabled";
            updatePluginSummary();
            if (typeof onToggleChange === "function") onToggleChange();
        };

        const openSettings = () => {
            activePluginId = rec.id;
            animateNext = false;
            openPanel(panelLeft, "plugins");
        };

        tile.addEventListener("click", () => doToggle());
        tile.addEventListener("contextmenu", e => {
            e.preventDefault();
            e.stopPropagation();
            openSettings();
        });

        tile.append(body, bar);
        return tile;
    }

    function buildPanel() {
        if (activePluginId && plugins.has(activePluginId)) {
            return buildPluginDetail(plugins.get(activePluginId));
        }
        activePluginId = null;

        const rawList = listedPlugins();
        const list = rawList.slice().sort((a, b) => {
            if (sortMode === "enabled") {
                const d = (isEnabled(b) ? 1 : 0) - (isEnabled(a) ? 1 : 0);
                if (d) return d;
            } else if (sortMode === "category") {
                const ra = CATEGORIES.indexOf(categoryOf(a)), rb = CATEGORIES.indexOf(categoryOf(b));
                const d = (ra < 0 ? 99 : ra) - (rb < 0 ? 99 : rb);
                if (d) return d;
            }
            return a.name.localeCompare(b.name);
        });
        const errs = Object.entries(loadErrors);
        const running = list.filter(p => p.status === "ok").length;
        const broken = list.filter(p => isEnabled(p) && p.status !== "ok" && p.status !== "waiting");

        const search = h("input", { class: "fc-search", type: "text", placeholder: "Filter plugins", spellcheck: "false", "aria-label": "Filter plugins" });
        search.value = searchText;
        search.addEventListener("keydown", e => { e.stopPropagation(); if (e.key === "Escape" && search.value) { e.preventDefault(); search.value = ""; applyFilter(); } });

        const sortSel = select([
            ["recommended", "A–Z order"],
            ["enabled", "Enabled first"],
            ["category", "By category"]
        ], sortMode, v => {
            sortMode = v;
            try { localStorage.setItem("skycord_plugin_sort", v); } catch { }
            animateNext = false;
            openPanel(panelLeft, "plugins");
        });

        const groups = new Map();
        for (const p of list) { const c = categoryOf(p); if (!groups.has(c)) groups.set(c, []); groups.get(c).push(p); }
        const rank = c => CATEGORIES.indexOf(c) < 0 ? 99 : CATEGORIES.indexOf(c);
        const order = [...groups.keys()].sort((a, b) => rank(a) - rank(b));

        let favCountEl = null, onCountEl = null;
        const updateFavCount = () => {
            const favSet = getFavoritesSet();
            const cnt = list.filter(p => favSet.has(p.id)).length;
            if (favCountEl) favCountEl.textContent = String(cnt);
            if (catFilter === "Favorites") applyFilter();
        };
        const updateEnabledCount = () => {
            const cnt = list.filter(isEnabled).length;
            if (onCountEl) onCountEl.textContent = String(cnt);
            if (catFilter === "Enabled") applyFilter();
        };

        const grid = h("div", { class: "sc-grid" });
        const frag = document.createDocumentFragment();
        for (const p of list) frag.append(pluginTile(p, updateFavCount, updateEnabledCount));
        for (const [f, m] of errs) {
            const errCard = h("div", { class: "sc-tile err bad", "data-cat": "Other", "data-fav": "0", "data-ess": "0", "data-on": "0", "data-q": (f + " " + m).toLowerCase(), title: m },
                h("div", { class: "sc-tile-body" }, h("span", { style: "font:800 22px var(--ig-mono);color:var(--ig-danger)" }, "!"), h("i", { class: "sc-tile-dot" })),
                h("div", { class: "sc-tile-bar" }, h("span", null, f)));
            frag.append(errCard);
        }
        grid.append(frag);

        const SPECIAL_CATS = ["Essentials", "Enabled", "Favorites", "All"];
        const CAT_LABELS = { "Enabled": "Active", "Privacy & Safety": "Privacy" };
        if (!SPECIAL_CATS.includes(catFilter) && !groups.has(catFilter)) catFilter = "Essentials";
        const initFavCount = list.filter(p => getFavoritesSet().has(p.id)).length;
        const initEssCount = list.filter(p => ESSENTIAL_PLUGINS.has(String(p.id || "").toLowerCase())).length;
        const initOnCount = list.filter(isEnabled).length;
        const chips = [...SPECIAL_CATS, ...order].map(c => {
            const cntNum = c === "All" ? list.length : c === "Essentials" ? initEssCount : c === "Enabled" ? initOnCount : c === "Favorites" ? initFavCount : groups.get(c).length;
            const cntNode = h("i", null, String(cntNum));
            if (c === "Favorites") favCountEl = cntNode;
            if (c === "Enabled") onCountEl = cntNode;
            const chip = h("button", { type: "button", class: "fc-cat" + (catFilter === c ? " on" : "") }, CAT_LABELS[c] || c, cntNode);
            chip.addEventListener("click", () => {
                catFilter = c;
                try { localStorage.setItem("skycord_plugin_cat", c); } catch { }
                chips.forEach(x => x.classList.toggle("on", x === chip));
                applyFilter();
            });
            return chip;
        });
        const chipBar = h("div", { class: "fc-cats" }, chips);
        const empty = h("div", { class: "fc-empty" });
        const applyFilter = () => {
            searchText = search.value;
            const q = searchText.trim().toLowerCase();
            let shown = 0;
            for (const r of grid.querySelectorAll(".sc-tile[data-q]")) {
                const cat = r.getAttribute("data-cat");
                const catOk = catFilter === "All"
                    || (catFilter === "Essentials" && r.getAttribute("data-ess") === "1")
                    || (catFilter === "Enabled" && r.getAttribute("data-on") === "1")
                    || (catFilter === "Favorites" && r.getAttribute("data-fav") === "1")
                    || cat === catFilter;
                const hit = (!q || r.getAttribute("data-q").includes(q)) && catOk;
                r.style.display = hit ? "" : "none";
                if (hit) shown++;
            }
            empty.textContent = shown ? "" : catFilter === "Favorites" && !q
                ? "No favorites yet — click ★ on any plugin tile to pin it here."
                : catFilter === "Enabled" && !q
                    ? "No active plugins yet — click any plugin tile to turn it on."
                    : (list.length + errs.length)
                        ? "No plugins match \u201c" + searchText.trim() + "\u201d."
                        : "No plugins found. Open System → Rescan after adding .js files.";
            empty.style.display = shown ? "none" : "";
            grid.style.display = shown ? "" : "none";
        };
        search.addEventListener("input", applyFilter);

        const banners = [];
        if (SAFE_MODE) banners.push(h("div", { class: "fc-banner warn" }, h("b", null, "Safe mode"),
            h("span", null, "Plugins and themes are paused" + (SAFE_MODE === "crash" ? " after 3 startup crashes." : ".")),
            btn("Leave safe mode", ICO.refresh, () => log("cmd:safe-mode:off"))));
        if (broken.length) banners.push(h("div", { class: "fc-banner bad" }, h("b", null, broken.length + " not working"),
            h("span", null, broken.map(p => p.name).join(", ")), btn("Fix", ICO.chevron, () => openPanel(panelLeft, "status"), true)));
        const ch = pluginChanges();
        if (ch) {
            const parts = [];
            if (ch.added.length) parts.push("New: " + ch.added.join(", "));
            if (ch.updated.length) parts.push("Updated: " + ch.updated.join(", "));
            const b = h("div", { class: "fc-banner info" }, h("b", null, "What's new"), h("span", null, parts.join("  ·  ")),
                btn("Got it", ICO.close, () => { config.flags.seen = ch.now; save(); b.remove(); }, true));
            banners.push(b);
        }

        const linkMobTopBtn = !INFO.mobile ? h("button", {
            type: "button",
            class: "fc-btn",
            style: "flex:none;white-space:nowrap;display:inline-flex;align-items:center;gap:6px;height:34px;padding:0 11px;border-radius:9px;background:rgba(157,191,234,.14);border:1px solid rgba(157,191,234,.36);color:#dceaff;font-weight:700;font-size:12px;cursor:pointer",
            title: "Sync DM Folders, Enabled Plugins & Logs with Skycord Mobile"
        }, svgIcon(PHONE_ICON_PATH), h("span", null, "Link Mobile")) : null;
        if (linkMobTopBtn) linkMobTopBtn.addEventListener("click", openLinkMobileModal);

        const wrapEl = h("div", { class: "fc-wrap" },
            h("div", { class: "fc-top" },
                h("div", { class: "fc-top-left" },
                    h("h1", null, "Plugins"),
                    h("p", { class: "fc-sub" }, list.length ? running + " active · click any tile to toggle" : "Empty")),
                h("div", { class: "fc-top-right" },
                    linkMobTopBtn,
                    h("div", { class: "fc-searchwrap" }, svgIcon(ICO.search), search),
                    sortSel)),
            ...banners,
            chipBar,
            grid, empty);
        wrapEl.__syncPanel = () => {
            const favSet = getFavoritesSet();
            if (favCountEl) favCountEl.textContent = String(list.filter(p => favSet.has(p.id)).length);
            if (onCountEl) onCountEl.textContent = String(list.filter(isEnabled).length);
            applyFilter();
        };
        const el = h("div", panelAttrs(), closeBtn(), wrapEl);
        applyFilter();
        return el;
    }

    const LOGS_CSS = `
    #skycord-panel .fc-btn.danger{background:#da373c;transition:transform .15s ease,background .15s ease,box-shadow .15s ease}
    #skycord-panel .fc-btn.danger.armed{animation:bl-armed-pulse 1.3s ease-in-out infinite}
    @keyframes bl-armed-pulse{0%,100%{transform:scale(1)}50%{transform:scale(1.04);box-shadow:0 0 16px rgba(218,55,60,.4)}}

    #skycord-panel .bl-cats{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:18px 0 14px;user-select:none}
    #skycord-panel .bl-cat-pill{display:inline-flex;align-items:center;gap:8px;padding:7px 14px;border-radius:10px;font-size:13px;
        font-weight:600;cursor:pointer;background:var(--bc-surface-2);border:1px solid var(--bc-line);color:var(--bc-dim);
        transition:transform .2s cubic-bezier(.2,.8,.2,1),background .15s ease,color .15s ease,border-color .15s ease}
    #skycord-panel .bl-cat-pill svg{width:15px;height:15px;fill:currentColor;flex:none;opacity:.8;transition:transform .2s ease}
    #skycord-panel .bl-cat-pill:hover{background:var(--bc-surface);color:var(--bc-head);border-color:rgba(255,255,255,.2);transform:translateY(-2px)}
    #skycord-panel .bl-cat-pill:hover svg{transform:scale(1.1)}
    #skycord-panel .bl-cat-pill:active{transform:scale(.95)}
    #skycord-panel .bl-cat-pill.active{background:var(--bc-accent);border-color:var(--bc-accent);color:#fff;animation:bl-pop .25s cubic-bezier(.3,1.4,.5,1) both}
    #skycord-panel .bl-cat-pill.active svg{opacity:1}
    #skycord-panel .bl-cat-count{padding:2px 7px;border-radius:999px;font-size:11px;background:rgba(0,0,0,.25);
        border:1px solid rgba(255,255,255,.1);transition:background .2s ease,border-color .2s ease,color .2s ease}
    #skycord-panel .bl-cat-pill.active .bl-cat-count{background:rgba(0,0,0,.3);border-color:rgba(255,255,255,.3);color:#fff}
    @keyframes bl-pop{0%{transform:scale(.94)}100%{transform:scale(1)}}

    #skycord-panel .bl-list{border:1px solid var(--bc-line);border-radius:14px;overflow:hidden;background:var(--bc-surface);margin-top:14px;
        display:flex;flex-direction:column}
    #skycord-panel .bl-item{position:relative;display:flex;gap:14px;padding:14px 58px 14px 18px;border-top:1px solid var(--bc-line);
        box-shadow:inset 3px 0 0 #da373c;background:rgba(218,55,60,.06);
        animation:bl-rise .35s calc(var(--i,0) * .035s) cubic-bezier(.2,.7,.2,1) backwards;
        transition:background .15s ease,transform .2s cubic-bezier(.2,.7,.2,1)}
    #skycord-panel .bl-item:first-child{border-top:0}
    #skycord-panel .bl-item:hover{background:rgba(218,55,60,.11);transform:translateX(3px)}
    @keyframes bl-rise{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}

    @keyframes bl-item-out{0%{opacity:1;transform:none;max-height:220px}50%{opacity:0;transform:translateX(35px);max-height:220px}100%{opacity:0;transform:translateX(35px);max-height:0;padding-top:0;padding-bottom:0;border-width:0;margin-bottom:0}}
    #skycord-panel .bl-item.bl-deleting{animation:bl-item-out .28s cubic-bezier(.4,0,.2,1) forwards!important;pointer-events:none}

    #skycord-panel .bl-av{width:40px;height:40px;border-radius:50%;flex:none;opacity:.85;object-fit:cover;transition:transform .2s ease}
    #skycord-panel .bl-item:hover .bl-av{transform:scale(1.05)}
    #skycord-panel .bl-body{min-width:0;flex:1}
    #skycord-panel .bl-head{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px}
    #skycord-panel .bl-name{font-weight:700;color:var(--bc-head)}
    #skycord-panel .bl-where{font-size:11.5px;padding:1px 9px;border-radius:999px;background:var(--bc-surface-2);color:var(--bc-dim)}
    #skycord-panel .bl-cat-tag{font-size:10px;font-weight:700;letter-spacing:.04em;padding:1px 7px;border-radius:4px;text-transform:uppercase;background:var(--bc-surface-2);color:var(--bc-dim);border:1px solid var(--bc-line)}
    #skycord-panel .bl-tag{font-size:10px;font-weight:700;letter-spacing:.04em;padding:0 6px;border-radius:4px;line-height:16px;color:#fff;background:#da373c}
    #skycord-panel .bl-note{font-size:11.5px;color:var(--bc-dim);font-style:italic}
    #skycord-panel .bl-text{margin-top:4px;white-space:pre-wrap;word-break:break-word;color:var(--bc-text);line-height:1.4}
    #skycord-panel .bl-text.none{font-style:italic;opacity:.7}
    #skycord-panel .bl-att{margin-top:6px;display:flex;flex-wrap:wrap;gap:6px 12px;font-size:13px}
    #skycord-panel .bl-att a{color:#00a8fc;word-break:break-all}
    #skycord-panel .bl-att img{max-width:240px;max-height:160px;border-radius:8px;display:block;transition:transform .2s ease}
    #skycord-panel .bl-att img:hover{transform:scale(1.03)}
    #skycord-panel .bl-time{margin-top:6px;font-size:11.5px;color:var(--bc-dim)}

    #skycord-panel .bl-x{position:absolute;top:12px;right:14px;width:32px;height:32px;border-radius:8px;display:flex;align-items:center;justify-content:center;
        cursor:pointer;color:var(--bc-dim);transition:background .15s ease,color .15s ease,transform .2s cubic-bezier(.3,1.5,.5,1)}
    #skycord-panel .bl-x svg{width:16px;height:16px;fill:currentColor}
    #skycord-panel .bl-x:hover{background:#da373c;color:#fff;transform:scale(1.15) rotate(4deg)}
    #skycord-panel .bl-x:active{transform:scale(.9)}

    #skycord-panel .fc-empty-wrap{display:flex;flex-direction:column;align-items:center;justify-content:center;padding:52px 24px;text-align:center;
        border-radius:14px;border:1px dashed var(--bc-line);margin-top:18px;background:var(--bc-surface-2)}
    #skycord-panel .fc-empty-icon{width:40px;height:40px;margin-bottom:12px;color:var(--bc-dim);opacity:.75;animation:bl-float 4s ease-in-out infinite}
    #skycord-panel .fc-empty-icon svg{width:100%;height:100%;fill:currentColor}
    #skycord-panel .fc-empty-title{font-size:15px;font-weight:700;color:var(--bc-head);margin-bottom:6px}
    #skycord-panel .fc-empty-desc{font-size:13px;color:var(--bc-dim);max-width:440px;line-height:1.45}
    @keyframes bl-float{0%,100%{transform:translateY(0)}50%{transform:translateY(-6px)}}
    `;

    let logsRefreshTimer = null;
    function scheduleLogsRefresh() {
        if (logsRefreshTimer) return;
        logsRefreshTimer = setTimeout(() => { logsRefreshTimer = null; if (panel && panelView === "logs") refreshPanel(); }, 250);
    }

    let activeLogsCategory = "all";
    try { activeLogsCategory = localStorage.getItem("skycord_logs_cat") || "all"; } catch { }
    let activeLogsServer = "all";
    try { activeLogsServer = localStorage.getItem("skycord_logs_server") || "all"; } catch { }

    function buildLogs() {
        const guildStore = getStore("GuildStore");
        const resolveServerMeta = e => {
            const gid = e.guild ? String(e.guild) : "";
            let gObj = null;
            if (gid && guildStore && typeof guildStore.getGuild === "function") {
                try { gObj = guildStore.getGuild(gid); } catch { }
            }
            let name = typeof e.guildName === "string" ? e.guildName.trim() : "";
            if (!name && gObj && gObj.name) name = String(gObj.name).trim();
            if (!name && typeof e.where === "string" && e.where.includes(" · ")) {
                name = e.where.slice(e.where.lastIndexOf(" · ") + 3).trim();
            }
            if (!name) name = gid ? ("Server " + gid.slice(-4)) : "Unknown server";
            const key = gid ? ("id:" + gid) : ("name:" + name.toLowerCase());
            const iconUrl = (gid && gObj && gObj.icon)
                ? ("https://cdn.discordapp.com/icons/" + gid + "/" + gObj.icon + ".png?size=32")
                : "";
            return { key, id: gid, name, iconUrl };
        };

        const allItems = [];
        const serverMap = new Map();
        for (const src of logSources.values()) {
            let list = [];
            try { list = src.list() || []; } catch (e) { log("logs source error: " + (e && e.message || e)); }
            for (const e of list) {
                const category = e.category || (e.guild ? "servers" : (e.kind ? "friends" : "dms"));
                const item = { e: Object.assign({}, e, { category }), src, srvKey: "", srvName: "" };
                if (category === "servers") {
                    const meta = resolveServerMeta(e);
                    item.srvKey = meta.key;
                    item.srvName = meta.name;
                    const t = e.deleted || e.ts || 0;
                    let srv = serverMap.get(meta.key);
                    if (!srv) {
                        srv = { key: meta.key, id: meta.id, name: meta.name, iconUrl: meta.iconUrl, count: 0, latest: 0 };
                        serverMap.set(meta.key, srv);
                    } else if (!srv.iconUrl && meta.iconUrl) {
                        srv.iconUrl = meta.iconUrl;
                    }
                    srv.count++;
                    if (t > srv.latest) srv.latest = t;
                }
                allItems.push(item);
            }
        }
        allItems.sort((a, b) => (b.e.deleted || b.e.ts || 0) - (a.e.deleted || a.e.ts || 0));
        const serversList = [...serverMap.values()].sort((a, b) => (b.latest - a.latest) || (b.count - a.count));
        if (activeLogsServer !== "all" && !serverMap.has(activeLogsServer)) activeLogsServer = "all";
        if (activeLogsCategory !== "servers" && activeLogsServer !== "all") activeLogsServer = "all";

        let totalCount = allItems.length;
        let serversCount = allItems.filter(x => x.e.category === "servers").length;
        let dmsCount = allItems.filter(x => x.e.category === "dms").length;
        let friendsCount = allItems.filter(x => x.e.category === "friends").length;
        let downloadsCount = allItems.filter(x => x.e.category === "downloads").length;

        const sub = h("p", { class: "fc-sub" }, "");
        const updateSub = () => {
            if (activeLogsCategory === "servers" && activeLogsServer !== "all") {
                const srv = serverMap.get(activeLogsServer);
                const n = srv ? srv.count : 0;
                const sname = srv ? srv.name : "selected server";
                sub.textContent = n
                    ? `${n} log${n === 1 ? "" : "s"} in ${sname}`
                    : `No logs left in ${sname}`;
                return;
            }
            const curCount = activeLogsCategory === "servers" ? serversCount
                : activeLogsCategory === "dms" ? dmsCount
                : activeLogsCategory === "friends" ? friendsCount
                : activeLogsCategory === "downloads" ? downloadsCount : totalCount;
            const catName = activeLogsCategory === "servers" ? "server"
                : activeLogsCategory === "dms" ? "DM"
                : activeLogsCategory === "friends" ? "friend activity"
                : activeLogsCategory === "downloads" ? "media download" : "total";
            sub.textContent = curCount
                ? `${curCount} ${catName} log${curCount === 1 ? "" : "s"} saved`
                : "No logs recorded yet";
        };

        const search = h("input", { class: "fc-search", type: "text", placeholder: "Search logs", spellcheck: "false", "aria-label": "Search logs" });
        search.addEventListener("keydown", e => e.stopPropagation());

        const rows = h("div", { class: "bl-list" });
        const emptyWrap = h("div", { class: "fc-empty-wrap" });
        const emptyIcon = h("div", { class: "fc-empty-icon" }, svgIcon(ICO.sparkles));
        const emptyTitle = h("div", { class: "fc-empty-title" }, "No logs recorded");
        const emptyDesc = h("div", { class: "fc-empty-desc" }, "");
        emptyWrap.append(emptyIcon, emptyTitle, emptyDesc);

        // Category pills
        const catsWrap = h("div", { class: "bl-cats" });
        const pillEls = {};
        const countEls = {};
        const catDefs = [
            { id: "all", label: "All Logs", icon: ICO.sparkles, getCount: () => totalCount },
            { id: "servers", label: "Servers", icon: ICO.server, getCount: () => serversCount },
            { id: "dms", label: "Direct Messages", icon: ICO.chat, getCount: () => dmsCount },
            { id: "friends", label: "Friend Activity", icon: ICO.friends, getCount: () => friendsCount },
            { id: "downloads", label: "Media Downloads", icon: ICO.download, getCount: () => downloadsCount }
        ];

        // Server filter dropdown menu (compact single control inside category bar)
        const srvDd = h("div", { class: "bl-srv-dd" });
        const srvBtnIcoSlot = h("span", { style: "display:inline-flex;align-items:center;flex:none" });
        const srvBtnTxt = h("span", { class: "bl-srv-txt" }, "All servers");
        const srvBtnCnt = h("span", { class: "bl-cat-count" }, String(serversCount));
        const srvChev = svgIcon(ICO.chevron);
        srvChev.classList.add("bl-srv-chev");
        const srvBtn = h("button", { type: "button", class: "bl-srv-btn", "aria-haspopup": "listbox", "aria-expanded": "false", title: "Filter by server" },
            srvBtnIcoSlot, srvBtnTxt, srvBtnCnt, srvChev);
        const srvMenu = h("div", { class: "bl-srv-menu", role: "listbox", "aria-label": "Choose server" });
        const srvOptEls = new Map();
        const srvCountEls = new Map();

        const setDdOpen = open => {
            srvDd.classList.toggle("open", open);
            srvBtn.setAttribute("aria-expanded", String(open));
        };

        function syncServerControls() {
            const showDd = serversList.length > 0 && (activeLogsCategory === "servers" || activeLogsCategory === "all");
            srvDd.style.display = showDd ? "" : "none";
            if (!showDd) setDdOpen(false);
            const curSrv = (activeLogsCategory === "servers" && activeLogsServer !== "all") ? serverMap.get(activeLogsServer) : null;
            srvDd.classList.toggle("filtered", !!curSrv);
            srvBtnTxt.textContent = curSrv ? curSrv.name : "All servers";
            srvBtnCnt.textContent = String(curSrv ? curSrv.count : serversCount);
            srvBtnIcoSlot.replaceChildren();
            if (curSrv && curSrv.iconUrl) {
                const img = h("img", { class: "bl-srv-ico", src: curSrv.iconUrl, alt: "" });
                img.addEventListener("error", () => img.replaceWith(svgIcon(ICO.server)));
                srvBtnIcoSlot.append(img);
            } else {
                srvBtnIcoSlot.append(svgIcon(ICO.server));
            }
            for (const [k, opt] of srvOptEls) {
                const on = k === "all"
                    ? (activeLogsCategory === "servers" ? activeLogsServer === "all" : activeLogsCategory === "all")
                    : (activeLogsCategory === "servers" && activeLogsServer === k);
                opt.classList.toggle("active", on);
            }
        }

        function selectServer(srvKey) {
            activeLogsServer = srvKey || "all";
            try { localStorage.setItem("skycord_logs_server", activeLogsServer); } catch { }
            if (activeLogsCategory !== "servers") {
                activeLogsCategory = "servers";
                try { localStorage.setItem("skycord_logs_cat", "servers"); } catch { }
                Object.values(pillEls).forEach(p => p.classList.remove("active"));
                if (pillEls.servers) pillEls.servers.classList.add("active");
            }
            setDdOpen(false);
            syncServerControls();
            updateClearBtnLabel();
            updateSub();
            render();
        }

        if (serversList.length > 0) {
            const allSrvCount = h("span", { class: "bl-cat-count" }, String(serversCount));
            srvCountEls.set("all", allSrvCount);
            const allOpt = h("button", { type: "button", class: "bl-srv-opt", role: "option" },
                svgIcon(ICO.server),
                h("span", { class: "bl-srv-txt" }, "All servers"),
                allSrvCount);
            allOpt.addEventListener("click", () => selectServer("all"));
            srvOptEls.set("all", allOpt);
            srvMenu.append(allOpt);

            for (const srv of serversList) {
                const cSpan = h("span", { class: "bl-cat-count" }, String(srv.count));
                srvCountEls.set(srv.key, cSpan);
                let ico = null;
                if (srv.iconUrl) {
                    ico = h("img", { class: "bl-srv-ico", src: srv.iconUrl, alt: "", loading: "lazy" });
                    ico.addEventListener("error", () => ico.replaceWith(svgIcon(ICO.server)));
                } else {
                    ico = svgIcon(ICO.server);
                }
                const opt = h("button", { type: "button", class: "bl-srv-opt", role: "option", title: srv.name + " (" + srv.count + ")" },
                    ico,
                    h("span", { class: "bl-srv-txt" }, srv.name),
                    cSpan);
                opt.addEventListener("click", () => selectServer(srv.key));
                srvOptEls.set(srv.key, opt);
                srvMenu.append(opt);
            }
            srvBtn.addEventListener("click", e => { e.stopPropagation(); setDdOpen(!srvDd.classList.contains("open")); });
            const onDocDown = e => {
                if (!srvDd.isConnected) { document.removeEventListener("mousedown", onDocDown, true); return; }
                if (!srvDd.contains(e.target)) setDdOpen(false);
            };
            document.addEventListener("mousedown", onDocDown, true);
            srvDd.append(srvBtn, srvMenu);
        }

        function updatePillCounts() {
            for (const def of catDefs) {
                if (countEls[def.id]) countEls[def.id].textContent = String(def.getCount());
            }
            if (srvCountEls.get("all")) srvCountEls.get("all").textContent = String(serversCount);
            for (const srv of serversList) {
                if (srvCountEls.get(srv.key)) srvCountEls.get(srv.key).textContent = String(srv.count);
            }
            syncServerControls();
        }

        catDefs.forEach(def => {
            const countSpan = h("span", { class: "bl-cat-count" }, String(def.getCount()));
            countEls[def.id] = countSpan;
            const pill = h("div", { class: "bl-cat-pill" + (activeLogsCategory === def.id ? " active" : ""), role: "button" },
                svgIcon(def.icon),
                h("span", null, def.label),
                countSpan
            );
            pill.addEventListener("click", () => {
                if (activeLogsCategory === def.id && (def.id !== "servers" || activeLogsServer === "all")) return;
                activeLogsCategory = def.id;
                if (def.id !== "servers") {
                    activeLogsServer = "all";
                    try { localStorage.setItem("skycord_logs_server", "all"); } catch { }
                }
                try { localStorage.setItem("skycord_logs_cat", activeLogsCategory); } catch { }
                Object.values(pillEls).forEach(p => p.classList.remove("active"));
                pill.classList.add("active");
                syncServerControls();
                updateClearBtnLabel();
                updateSub();
                render();
            });
            pillEls[def.id] = pill;
            catsWrap.append(pill);
        });
        if (serversList.length > 0) catsWrap.append(srvDd);
        syncServerControls();

        // Clear button with dynamic label per active category
        let armed = false, timer = null;
        function getClearBtnLabel() {
            if (activeLogsCategory === "servers") return activeLogsServer !== "all" ? "Clear all server logs" : "Clear server logs";
            if (activeLogsCategory === "dms") return "Clear DM logs";
            if (activeLogsCategory === "friends") return "Clear friend activity";
            if (activeLogsCategory === "downloads") return "Clear download logs";
            return "Clear all logs";
        }

        const clearBtn = btn(getClearBtnLabel(), ICO.trash, lbl => {
            if (!armed) {
                armed = true;
                clearBtn.classList.add("armed");
                lbl.textContent = "Click again to confirm";
                timer = setTimeout(() => { armed = false; clearBtn.classList.remove("armed"); lbl.textContent = getClearBtnLabel(); }, 3500);
                return;
            }
            clearTimeout(timer);
            armed = false;
            clearBtn.classList.remove("armed");
            let diskCleared = false;
            for (const src of logSources.values()) {
                try { if (typeof src.clear === "function" && src.clear(activeLogsCategory) === true) diskCleared = true; } catch { }
            }
            if (!diskCleared) try { log("cmd:log-clear:" + activeLogsCategory); } catch { }
            animateNext = false;
            refreshPanel();
        });
        clearBtn.classList.add("danger");

        function updateClearBtnLabel() {
            if (!armed) {
                const span = clearBtn.querySelector("span:last-child");
                if (span) span.textContent = getClearBtnLabel();
            }
        }

        const openFolderBtn = btn("Open folder", ICO.folder, () => {
            try { log("cmd:open-logs-folder"); } catch { }
        }, true);

        const fmt = ms => new Date(ms || Date.now()).toLocaleString();

        function entryRow(item, idx = 0) {
            const { e, src } = item;
            const cat = e.category || "servers";
            const isFriend = cat === "friends";
            const isDownload = cat === "downloads";

            const catLabel = cat === "servers" ? "Server" : cat === "dms" ? "DM" : isDownload ? "Download" : "Friend";

            let whereBadge = null;
            if (e.where) {
                whereBadge = h("span", {
                    class: "bl-where" + (cat === "servers" && item.srvKey ? " click" : ""),
                    title: cat === "servers" && item.srvKey ? "Filter logs to " + item.srvName : ""
                }, e.where);
                if (cat === "servers" && item.srvKey) {
                    whereBadge.addEventListener("click", ev => { ev.stopPropagation(); selectServer(item.srvKey); });
                }
            }
            const head = h("div", { class: "bl-head" },
                h("span", { class: "bl-cat-tag" }, catLabel),
                h("span", { class: "bl-name" }, e.name || "Unknown"),
                whereBadge,
                h("span", { class: "bl-tag", style: (isFriend || isDownload) && e.color ? "background:" + e.color : "" }, e.tag || (isDownload ? "SAVED" : isFriend ? "FRIEND" : "DELETED"))
            );
            if (e.note) head.append(h("span", { class: "bl-note" }, "(" + e.note + ")"));

            const body = h("div", { class: "bl-body" }, head);

            if (e.content) body.append(h("div", { class: "bl-text" }, e.content));
            else if (!isFriend && !isDownload && !(e.attachments || []).length && !(e.links || []).length) {
                body.append(h("div", { class: "bl-text none" }, e.stickers ? "[sticker]" : "[no text]"));
            }

            const atts = e.attachments || [];
            if (atts.length || (e.links || []).length) {
                const box = h("div", { class: "bl-att" });
                for (const a of atts) {
                    if (/^image\//.test(a.type || "") || /\.(png|jpe?g|gif|webp|avif)(\?|$)/i.test(a.url)) {
                        const img = h("img", { src: a.url, alt: a.name || "image", loading: "lazy" });
                        img.addEventListener("error", () => img.replaceWith(h("span", null, "[image no longer available: " + (a.name || "image") + "]")));
                        box.append(img);
                    } else box.append(h("a", { href: a.url, target: "_blank", rel: "noreferrer noopener" }, a.name || a.url));
                }
                for (const l of e.links || []) box.append(h("a", { href: l, target: "_blank", rel: "noreferrer noopener" }, l));
                body.append(box);
            }

            let timeTxt;
            if (isFriend) {
                const tagUp = String(e.tag || "").toUpperCase();
                const lbl = (e.kind === "lost" || tagUp.includes("REMOVED") || tagUp.includes("BLOCKED"))
                    ? "Unfriended / Blocked"
                    : (e.kind === "request" || tagUp.includes("FRIEND REQUEST"))
                        ? "Friend request received"
                        : (e.kind === "cancel" || tagUp.includes("WITHDRAWN"))
                            ? "Request withdrawn"
                            : "Recorded";
                timeTxt = lbl + "  \u00b7  " + fmt(e.ts);
            } else if (isDownload) {
                timeTxt = "Downloaded / Saved  \u00b7  " + fmt(e.ts);
            } else {
                timeTxt = "Sent " + fmt(e.ts) + "  \u00b7  deleted " + fmt(e.deleted || e.ts);
            }
            body.append(h("div", { class: "bl-time" }, timeTxt));

            const x = h("div", { class: "bl-x", role: "button", title: "Delete this log permanently from PC", "aria-label": "Delete log" }, svgIcon(ICO.trash));
            const mkMono = () => h("div", { class: "bl-av", style: "display:flex;align-items:center;justify-content:center;font:700 14px var(--ig-font,sans-serif);color:#fff;background:rgba(255,255,255,.12)" }, String(e.name || "?").trim().charAt(0).toUpperCase() || "?");
            let avEl;
            if (e.avatar) {
                avEl = h("img", { class: "bl-av", src: e.avatar, alt: "", loading: "lazy" });
                avEl.addEventListener("error", () => avEl.replaceWith(mkMono()), { once: true });
            } else avEl = mkMono();
            const row = h("div", {
                class: "bl-item",
                style: `--i:${Math.min(idx, 25)}`,
                "data-q": ((e.name || "") + " " + (e.where || "") + " " + (e.content || "") + " " + (e.note || "") + " " + (e.tag || "")).toLowerCase()
            }, avEl, body, x);

            x.addEventListener("click", ev => {
                ev.stopPropagation();
                row.classList.add("bl-deleting");
                setTimeout(() => {
                    let diskRemoved = false;
                    try { if (typeof src.remove === "function" && src.remove(e.id, cat) === true) diskRemoved = true; } catch { }
                    if (!diskRemoved) try { log("cmd:log-remove:" + JSON.stringify({ category: cat, id: e.id })); } catch { }
                    const idxAll = allItems.indexOf(item);
                    if (idxAll >= 0) allItems.splice(idxAll, 1);
                    row.remove();
                    totalCount = Math.max(0, totalCount - 1);
                    if (cat === "servers") {
                        serversCount = Math.max(0, serversCount - 1);
                        if (item.srvKey && serverMap.has(item.srvKey)) {
                            const s = serverMap.get(item.srvKey);
                            s.count = Math.max(0, s.count - 1);
                        }
                    }
                    else if (cat === "dms") dmsCount = Math.max(0, dmsCount - 1);
                    else if (cat === "friends") friendsCount = Math.max(0, friendsCount - 1);
                    else if (cat === "downloads") downloadsCount = Math.max(0, downloadsCount - 1);
                    updatePillCounts();
                    updateSub();
                    checkEmpty();
                }, 260);
            });
            return row;
        }

        const q = () => search.value.trim().toLowerCase();

        function checkEmpty() {
            const hasVisible = rows.children.length > 0;
            emptyWrap.style.display = hasVisible ? "none" : "";
            rows.style.display = hasVisible ? "" : "none";
        }

        function render() {
            rows.replaceChildren();
            const needle = q();
            const matched = [];

            for (const item of allItems) {
                const e = item.e;
                if (activeLogsCategory !== "all" && e.category !== activeLogsCategory) continue;
                if (activeLogsCategory === "servers" && activeLogsServer !== "all" && item.srvKey !== activeLogsServer) continue;
                if (needle) {
                    const haystack = ((e.name || "") + " " + (e.where || "") + " " + (item.srvName || "") + " " + (e.content || "") + " " + (e.note || "") + " " + (e.tag || "")).toLowerCase();
                    if (!haystack.includes(needle)) continue;
                }
                matched.push(item);
                if (matched.length >= 500) break;
            }

            const BATCH = 40;
            let cursor = 0;
            let moreBtn = null;
            const appendBatch = () => {
                if (moreBtn) { moreBtn.remove(); moreBtn = null; }
                const frag = document.createDocumentFragment();
                const end = Math.min(matched.length, cursor + BATCH);
                for (; cursor < end; cursor++) frag.append(entryRow(matched[cursor], Math.min(cursor, 12)));
                rows.append(frag);
                if (cursor < matched.length) {
                    moreBtn = btn("Load " + Math.min(BATCH, matched.length - cursor) + " more (" + (matched.length - cursor) + " left)", ICO.chevron, appendBatch, true);
                    moreBtn.style.cssText = "margin:8px auto 4px;align-self:center";
                    rows.append(moreBtn);
                }
            };
            appendBatch();

            const none = !matched.length;
            if (none) {
                const srv = activeLogsServer !== "all" ? serverMap.get(activeLogsServer) : null;
                if (needle) {
                    emptyTitle.textContent = "No matching logs";
                    emptyDesc.textContent = srv
                        ? "No logs match \u201c" + search.value.trim() + "\u201d in " + srv.name + "."
                        : "No logs match \u201c" + search.value.trim() + "\u201d in this category.";
                } else if (srv) {
                    emptyTitle.textContent = "No logs in " + srv.name;
                    emptyDesc.textContent = "All recorded logs for this server have been removed.";
                } else if (activeLogsCategory === "servers") {
                    emptyTitle.textContent = "No server deleted messages";
                    emptyDesc.textContent = "When a message is deleted in any server channel, it will be automatically recorded here and saved on your PC.";
                } else if (activeLogsCategory === "dms") {
                    emptyTitle.textContent = "No DM deleted messages";
                    emptyDesc.textContent = "When someone deletes a direct message or group DM, it will be automatically recorded here and saved on your PC.";
                } else if (activeLogsCategory === "friends") {
                    emptyTitle.textContent = "No friend activity";
                    emptyDesc.textContent = "When someone sends you a friend request, removes you, blocks you, or withdraws a request, it will be recorded here.";
                } else if (activeLogsCategory === "downloads") {
                    emptyTitle.textContent = "No media downloads logged";
                    emptyDesc.textContent = "When another Skycord user saves, downloads, copies, or opens the original of your picture, video, avatar, or banner, it will be recorded here.";
                } else {
                    emptyTitle.textContent = "No logs recorded yet";
                    emptyDesc.textContent = "All deleted messages from servers, DMs, and friend activity will be automatically saved here and safely stored on your PC.";
                }
            }
            emptyWrap.style.display = none ? "" : "none";
            rows.style.display = none ? "none" : "";
        }

        search.addEventListener("input", render);

        updateSub();
        render();

        return h("div", panelAttrs(), closeBtn(),
            h("div", { class: "fc-wrap" },
                h("div", { class: "fc-top" }, h("h1", null, "Logs"), sub),
                catsWrap,
                h("div", { class: "fc-toolbar" },
                    h("div", { class: "fc-searchwrap" }, svgIcon(ICO.search), search),
                    clearBtn,
                    openFolderBtn
                ),
                rows,
                emptyWrap
            )
        );
    }

    // ---------- themes (core feature, separate from plugins) ----------
    // loader.js owns the files (themes folder, downloads, bundling); we keep the on/off list in config.themes
    // and put one <style> per enabled theme inside <skycord-themes>, which stays the last child of <html>
    // so themes win over Discord's own stylesheets.
    const themeState = { list: [], dir: "", css: new Map(), cssVer: {}, styles: new Map(), status: null, busy: false, loaded: false };
    let themesView = null; // { body, addBtn } of the open Themes panel
    const themeCmd = (op, arg) => log("cmd:themes:" + op + (arg ? ":" + JSON.stringify(arg) : ""));
    const themesOn = () => config.themes.filter(id => themeState.list.some(t => t.id === id));

    const themeHost = document.createElement("skycord-themes");
    themeHost.id = "skycord-themes";
    themeHost.style.display = "none";
    const tearDownForOverlay = () => {
        for (const [id, el] of themeState.styles) { try { el.remove(); } catch { } themeState.styles.delete(id); }
        try { themeHost.remove(); } catch { }
        for (const id of ["skycord-style", "skycord-panel", "bc-topbar-plugins-btn", "sc-intro", "bc-home-cloud", "bc-title-cloud", "bc-global-lights", "bc-global-snow", "bc-hover-snow", "bc-home-santa-hat"]) {
            try { const n = document.getElementById(id); if (n) { if (n.__stopSnow) n.__stopSnow(); n.remove(); } } catch { }
        }
        try {
            for (const el of document.querySelectorAll('[data-skycord="ranks"], [data-skycord="fx"], [data-skycord="state"], .sc-island, .bc-st-host, .bc-motd, .bc-cd, .skycord-toast')) el.remove();
        } catch { }
        try { document.documentElement.removeAttribute("data-bc-xmas"); } catch { }
    };
    const keepThemesLast = () => {
        if (isOverlayRuntime()) { tearDownForOverlay(); return; }
        const customCss = document.querySelector('style[data-skycord-custom-css="1"]');
        if (customCss) {
            if (themeHost.nextElementSibling !== customCss || document.documentElement.lastElementChild !== customCss) {
                document.documentElement.append(themeHost, customCss);
            }
        } else if (document.documentElement.lastElementChild !== themeHost) {
            document.documentElement.append(themeHost);
        }
    };
    keepThemesLast();
    new MutationObserver(keepThemesLast).observe(document.documentElement, { childList: true });

    function applyThemes() {
        if (isOverlayRuntime() || INFO.mobile) { tearDownForOverlay(); return; }
        const on = SAFE_MODE ? [] : themesOn(); // safe mode: no themes
        for (const [id, el] of themeState.styles) if (!on.includes(id)) { el.remove(); themeState.styles.delete(id); }
        for (const id of on) {
            if (!themeState.css.has(id)) { if (!themeState.cssVer[id + ":pending"]) { themeState.cssVer[id + ":pending"] = 1; themeCmd("get", { id }); } continue; }
            let el = themeState.styles.get(id);
            if (!el) { el = document.createElement("style"); el.setAttribute("data-skycord-theme", id); themeState.styles.set(id, el); }
            const css = themeState.css.get(id);
            if (el.textContent !== css) el.textContent = css;
            themeHost.append(el); // keeps the enable order
        }
    }

    function setThemeOn(id, value) {
        config.themes = config.themes.filter(x => x !== id);
        if (value) config.themes.push(id);
        if (id === XMAS_THEME) applyXmasMode(!!value);
        save();
        applyThemes();
        drawThemes();
    }

    window.addEventListener("skycord-themes", e => {
        const d = e.detail || {};
        if (d.type === "list") {
            themeState.list = d.themes || [];
            themeState.dir = d.dir || themeState.dir;
            themeState.loaded = true;
            for (const t of themeState.list) if (themeState.css.has(t.id) && themeState.cssVer[t.id] !== t.mtime) themeState.css.delete(t.id);
            applyThemes();
        } else if (d.type === "css") {
            delete themeState.cssVer[d.id + ":pending"];
            if (d.error) { log("theme " + d.id + " could not be loaded: " + d.error); themeState.status = { msg: "Could not load " + d.id + ": " + d.error, error: true }; }
            else {
                const t = themeState.list.find(x => x.id === d.id);
                themeState.cssVer[d.id] = t ? t.mtime : 0;
                themeState.css.set(d.id, d.css || "");
                applyThemes();
                if (themeState.styles.has(d.id)) log("theme applied: " + d.id + " (" + Math.round((d.css || "").length / 1024) + " KB)");
            }
        } else if (d.type === "css-changed") {
            themeState.css.delete(d.id);
            delete themeState.cssVer[d.id + ":pending"];
            applyThemes();
        } else if (d.type === "status") {
            themeState.busy = !!d.busy;
            themeState.status = { msg: d.msg, error: !!d.error, ok: !!d.ok };
            const added = d.added ? [d.added] : (d.addedMany || []);
            if (added.length) { config.themes = config.themes.filter(x => !added.includes(x)).concat(added); save(); applyThemes(); }
        }
        drawThemes();
    });
    themeCmd("list");

    const THEMES_CSS = `
    #skycord-panel .bt-add{display:flex;gap:10px;margin-top:18px}
    #skycord-panel .bt-input{flex:1;min-width:0;height:40px;padding:0 14px;border-radius:10px;border:1px solid var(--bc-line);background:var(--bc-surface);color:inherit;font:inherit;font-size:14px;outline:none}
    #skycord-panel .bt-input:focus{border-color:var(--bc-accent);box-shadow:0 0 0 3px rgba(88,101,242,.28)}
    #skycord-panel .fc-btn:disabled{opacity:.55;cursor:default;transform:none}
    #skycord-panel .bt-bar{display:flex;gap:10px;flex-wrap:wrap;margin-top:10px}
    #skycord-panel .bt-status{font-size:13px;margin-top:12px;color:var(--bc-dim);word-break:break-word}
    #skycord-panel .bt-status.err{color:#f23f43}
    #skycord-panel .bt-status.ok{color:#23a559}
    #skycord-panel .bt-list{margin-top:18px;display:flex;flex-direction:column;gap:10px}
    #skycord-panel .bt-item{display:flex;align-items:center;gap:14px;padding:14px 16px;border-radius:12px;border:1px solid var(--bc-line);background:var(--bc-surface)}
    #skycord-panel .bt-item.on{border-color:var(--bc-accent);box-shadow:inset 3px 0 0 var(--bc-accent)}
    #skycord-panel .bt-meta{flex:1;min-width:0}
    #skycord-panel .bt-name{font-weight:700;color:var(--bc-head)}
    #skycord-panel .bt-tag{font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;padding:1px 6px;border-radius:4px;margin-left:8px;background:var(--bc-surface-2);color:var(--bc-dim);vertical-align:1px}
    #skycord-panel .bt-desc{font-size:13px;color:var(--bc-text);margin-top:3px}
    #skycord-panel .bt-sub{font-size:12px;color:var(--bc-dim);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    #skycord-panel .bt-sm{height:30px;padding:0 11px;font-size:12.5px}
    #skycord-panel .bt-sm svg{width:15px;height:15px}
    #skycord-panel .bt-del.armed{background:#da373c;color:#fff}
    #skycord-panel .bt-empty{padding:40px 20px;text-align:center;border:1px dashed var(--bc-line);border-radius:14px;color:var(--bc-dim);font-size:13.5px;background:var(--bc-surface-2)}
    `;

    function themeRow(t, on) {
        const sub = t.source === "url" ? t.url : t.file + (t.author ? " · by " + t.author : "");
        const kids = [
            h("div", { class: "bt-meta" },
                h("div", null, h("span", { class: "bt-name" }, t.name),
                    h("span", { class: "bt-tag" }, t.source === "url" ? "link" : "file"),
                    t.version ? h("span", { class: "bt-tag" }, "v" + t.version) : null,
                    t.missing ? h("span", { class: "bt-tag", style: "color:#f23f43" }, "not downloaded") : null),
                t.description ? h("div", { class: "bt-desc" }, t.description) : null,
                h("div", { class: "bt-sub", title: sub }, sub))
        ];
        if (t.source === "url") {
            kids.push(btn("Update", ICO.refresh, lbl => {
                lbl.textContent = "Updating…";
                themeState.busy = true;
                themeState.status = { msg: "Updating " + t.name + "…" };
                themeCmd("update", { id: t.id });
            }, true));
        }
        let armed = false;
        const del = btn("Remove", ICO.trash, lbl => {
            if (!armed) {
                armed = true; lbl.textContent = "Sure?"; del.classList.add("armed");
                setTimeout(() => { armed = false; if (del.isConnected) { lbl.textContent = "Remove"; del.classList.remove("armed"); } }, 3000);
                return;
            }
            if (config.themes.includes(t.id)) { config.themes = config.themes.filter(x => x !== t.id); save(); applyThemes(); }
            themeCmd("remove", { id: t.id });
        }, true);
        del.classList.add("bt-del");
        del.title = t.source === "file" ? "Moves the file to themes\\.trash" : "Remove this theme";
        kids.push(del, toggle(on, v => setThemeOn(t.id, v)));
        for (const b of kids.slice(1, -1)) b.classList.add("bt-sm");
        return h("div", { class: "bt-item" + (on ? " on" : "") }, kids);
    }

    function drawThemes() {
        if (!themesView || !themesView.body.isConnected) { themesView = null; return; }
        const on = themesOn();
        const { body, addBtn, sub, offBtn } = themesView;
        addBtn.disabled = themeState.busy;
        addBtn.querySelector("span").textContent = themeState.busy ? "Downloading…" : "Add from link";
        offBtn.disabled = !on.length;
        sub.textContent = !themeState.loaded ? "Loading…"
            : themeState.list.length ? themeState.list.length + " installed, " + on.length + " on" : "No themes yet";
        const st = themeState.status;
        body.replaceChildren(
            st ? h("div", { class: "bt-status" + (st.error ? " err" : st.ok ? " ok" : "") }, st.msg) : null,
            h("div", { class: "bt-list" }, themeState.list.length
                ? themeState.list.map(t => themeRow(t, on.includes(t.id)))
                : h("div", { class: "bt-empty" }, "Paste a link to a .css theme above (BetterDiscord .theme.css works), or import a .css file.")));
    }

    function buildThemes() {
        const input = h("input", { class: "bt-input", type: "text", spellcheck: "false", placeholder: "Theme link, e.g. https://…/MyTheme.theme.css  (Ctrl+V or the Paste button)", "aria-label": "Theme link" });
        const add = () => {
            const url = input.value.trim();
            if (!/^https?:\/\/\S+$/i.test(url)) { themeState.status = { msg: "Enter a full http(s) link to a .css file.", error: true }; drawThemes(); return; }
            themeState.busy = true;
            themeState.status = { msg: "Downloading…" };
            themeCmd("add-url", { url });
            input.value = "";
            drawThemes();
        };
        // Discord disables the native right-click "Paste" menu and can swallow Ctrl+V, so paste is made explicit.
        const readClipboard = async () => {
            let text = "";
            try { text = await navigator.clipboard.readText(); } catch { }
            if (!text) { try { const dn = window.DiscordNative; text = dn && dn.clipboard && dn.clipboard.read ? dn.clipboard.read() : ""; } catch { } }
            return (text || "").trim();
        };
        const pasteInto = async () => {
            const t = await readClipboard();
            if (t) { input.value = t; themeState.status = null; }
            else { themeState.status = { msg: "Couldn't read the clipboard. Type the link, press Ctrl+V with the field focused, or drag the link onto the field.", error: true }; }
            drawThemes();
            setTimeout(() => { if (input.isConnected) input.focus(); }, 0);
        };
        input.addEventListener("keydown", e => {
            // let clipboard / select-all shortcuts reach the browser; stop other keys from firing Discord hotkeys
            const combo = (e.ctrlKey || e.metaKey) && ["v", "c", "x", "a", "z"].includes(e.key.toLowerCase());
            if (!combo) e.stopPropagation();
            if (e.key === "Enter") { e.preventDefault(); add(); }
        });
        input.addEventListener("paste", e => {
            e.stopPropagation(); // don't let other plugins see it
            try { const t = e.clipboardData && e.clipboardData.getData("text"); if (t) { e.preventDefault(); input.value = t.trim(); } } catch { }
        });
        input.addEventListener("drop", e => {
            try { const t = e.dataTransfer && (e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text")); if (t) { e.preventDefault(); e.stopPropagation(); input.value = t.trim(); input.focus(); } } catch { }
        });
        const pasteBtn = btn("Paste", ICO.copy, pasteInto, true);
        const addBtn = btn("Add from link", ICO.sparkles, add);
        const offBtn = btn("Turn all off", ICO.close, () => { config.themes = []; save(); applyThemes(); drawThemes(); }, true);
        const sub = h("p", { class: "fc-sub" });
        const body = h("div");
        const el = h("div", panelAttrs(), closeBtn(),
            h("div", { class: "fc-wrap" },
                h("div", { class: "fc-top" }, h("h1", null, "Themes"), sub),
                h("div", { class: "bt-add" }, input, pasteBtn, addBtn),
                h("div", { class: "bt-bar" },
                    btn("Import .css file", ICO.folder, () => themeCmd("import-file"), true),
                    btn("Open themes folder", ICO.folder, () => themeCmd("open-folder"), true),
                    offBtn),
                themeState.dir ? h("div", { class: "fc-path", title: "Themes folder" }, svgIcon(ICO.folder), themeState.dir) : null,
                body,
                h("p", { class: "fc-fine" }, "Files saved in the themes folder reload live. If a theme breaks Discord, switch it off here or press Ctrl+R.")));
        themesView = { body, addBtn, sub, offBtn };
        // drawThemes needs the panel in the document; openPanel appends it right after this returns
        setTimeout(() => { drawThemes(); if (input.isConnected) input.focus({ preventScroll: true }); }, 0);
        if (!themeState.loaded) themeCmd("list");
        return el;
    }

    // ---------- Performance & Resource Allocator (RAM / CPU / GPU / Cache) ----------
    const HW = INFO.hardware || {
        cpuModel: "Unknown CPU",
        cpuThreads: Number(navigator.hardwareConcurrency || 4),
        totalRamMb: Math.round((Number(navigator.deviceMemory || 8)) * 1024),
        totalRamGb: Number(navigator.deviceMemory || 8),
        maxSafeRamMb: Math.min(16384, Math.max(1024, Math.floor((Number(navigator.deviceMemory || 8) * 1024 * 0.75) / 256) * 256))
    };
    const resState = {
        cfg: Object.assign({
            preset: "balanced", ramMb: 0, cpuPriority: "normal", rasterThreads: 0,
            gpuMode: "auto", diskCacheMb: 0, noBgThrottle: false, v8OptimizeSize: false
        }, INFO.resources || {}),
        boot: Object.assign({}, INFO.bootResources || INFO.resources || {}),
        metrics: Object.assign({ ramUsedMb: 0, procCount: 0, cpuPct: 0 }, INFO.metrics || {}),
        needsRestart: !!INFO.resourcesNeedsRestart
    };
    const PRIO_LABELS = {
        low: "Low (Eco)",
        below_normal: "Below Normal",
        normal: "Normal",
        above_normal: "Above Normal",
        high: "High"
    };
    const clampRam = mb => Math.min(HW.maxSafeRamMb, Math.max(512, Math.round(mb / 128) * 128));
    const clampThreads = n => Math.min(Math.min(8, Math.max(1, HW.cpuThreads)), Math.max(1, n));
    const PERF_PRESETS = [
        {
            id: "potato", name: "Potato / Low-Spec", desc: "1 GB RAM · Low CPU · 1 thread · Lite UI",
            make: () => ({ preset: "potato", ramMb: clampRam(1024), cpuPriority: "below_normal", rasterThreads: 1, gpuMode: "low_end", diskCacheMb: 128, noBgThrottle: false, v8OptimizeSize: true }),
            lite: "on"
        },
        {
            id: "gaming", name: "Gaming", desc: "2 GB RAM · Below Normal CPU · Keeps game FPS",
            make: () => ({ preset: "gaming", ramMb: clampRam(2048), cpuPriority: "below_normal", rasterThreads: clampThreads(2), gpuMode: "auto", diskCacheMb: 256, noBgThrottle: false, v8OptimizeSize: false }),
            lite: "auto"
        },
        {
            id: "balanced", name: "Balanced", desc: "Discord defaults · Auto RAM, threads & GPU",
            make: () => ({ preset: "balanced", ramMb: 0, cpuPriority: "normal", rasterThreads: 0, gpuMode: "auto", diskCacheMb: 0, noBgThrottle: false, v8OptimizeSize: false }),
            lite: "auto"
        },
        {
            id: "performance", name: "Performance", desc: "4 GB RAM · Above Normal CPU · GPU Boost",
            make: () => ({ preset: "performance", ramMb: clampRam(4096), cpuPriority: "above_normal", rasterThreads: clampThreads(4), gpuMode: "boost", diskCacheMb: 512, noBgThrottle: true, v8OptimizeSize: false }),
            lite: "off"
        },
        {
            id: "max", name: "Max Power", desc: "Up to 8 GB RAM · High CPU · Max threads & 1 GB cache",
            make: () => ({ preset: "max", ramMb: clampRam(8192), cpuPriority: "high", rasterThreads: clampThreads(8), gpuMode: "boost", diskCacheMb: 1024, noBgThrottle: true, v8OptimizeSize: false }),
            lite: "off"
        }
    ];
    function saveResourcesNow(nextCfg, silent) {
        resState.cfg = Object.assign({}, resState.cfg, nextCfg);
        log("cmd:resources:save:" + JSON.stringify(resState.cfg));
        if (!silent) toast("Applying Discord resource settings…", "#ffffff", 1800);
    }

    // ---------- Auto-Update state & Updates tab ----------
    const _initAu = (INFO && INFO.autoUpdate && typeof INFO.autoUpdate === "object") ? INFO.autoUpdate : {};
    const autoUpdateState = {
        enabled: _initAu.enabled !== false,
        restartOnCodeChange: _initAu.restartOnCodeChange !== false,
        intervalMinutes: Number(_initAu.intervalMinutes) || 5,
        checking: false,
        lastMsg: ""
    };
    function saveAutoUpdate(patch) {
        Object.assign(autoUpdateState, patch);
        log("cmd:updater:set:" + JSON.stringify({
            enabled: !!autoUpdateState.enabled,
            restartOnCodeChange: !!autoUpdateState.restartOnCodeChange,
            intervalMinutes: autoUpdateState.intervalMinutes
        }));
        updateSidebarCounts();
        if (panel && panelView === "updates") refreshPanel();
    }

    // ---------- Status tab: health check, problems, performance, tools ----------
    let lastCoreMsg = null;
    window.addEventListener("skycord-core", e => {
        const d = e.detail || {};
        if (d.type === "updater") {
            if (d.ok && d.autoUpdate) {
                autoUpdateState.enabled = d.autoUpdate.enabled !== false;
                autoUpdateState.restartOnCodeChange = d.autoUpdate.restartOnCodeChange !== false;
                autoUpdateState.intervalMinutes = Number(d.autoUpdate.intervalMinutes) || 5;
                toast(autoUpdateState.enabled ? "Auto-Update enabled" : "Auto-Update disabled", autoUpdateState.enabled ? "#4ade80" : "#f0b232", 2400);
            } else if (!d.ok) {
                toast(d.msg || "Could not update auto-update settings", "#f25f66", 3200);
            }
            updateSidebarCounts();
            if (panel && panelView === "updates") refreshPanel();
            return;
        }
        if (d.type === "updater-check") {
            autoUpdateState.checking = false;
            autoUpdateState.lastMsg = d.msg || (d.ok ? "Update check finished." : "Update check failed.");
            toast(autoUpdateState.lastMsg, d.ok ? "#4ade80" : "#f25f66", 3200);
            if (panel && panelView === "updates") refreshPanel();
            return;
        }
        if (d.type === "settings") {
            lastCoreMsg = { msg: d.msg, ok: !!d.ok, t: Date.now() };
            toast(d.msg, d.ok ? "#80d09c" : "#e88080", 3500);
            if (panel && panelView === "status") refreshPanel();
            return;
        }
        if (d.type === "resources") {
            lastMetricsPull = Date.now();
            if (d.ok) {
                if (d.resources) resState.cfg = d.resources;
                if (d.bootResources) resState.boot = d.bootResources;
                if (d.metrics) resState.metrics = d.metrics;
                resState.needsRestart = !!d.needsRestart;
                toast(d.needsRestart
                    ? "Saved! CPU priority applied live (" + (d.appliedPids || 1) + " procs). Restart Discord for RAM/GPU/thread limits."
                    : "Applied live to " + (d.appliedPids || 1) + " Discord process(es)!", "#4ade80", 3600);
                updateSidebarCounts();
                if (panel && panelView === "performance") refreshPanel();
            } else {
                toast(d.msg || "Failed to save resource settings", "#f25f66", 3500);
            }
            return;
        }
        if (d.type === "resources-metrics") {
            lastMetricsPull = Date.now();
            if (d.resources) resState.cfg = d.resources;
            if (d.bootResources) resState.boot = d.bootResources;
            if (d.metrics) resState.metrics = d.metrics;
            if (typeof d.needsRestart === "boolean") resState.needsRestart = d.needsRestart;
            if (panel && panelView === "performance") refreshPanel();
            return;
        }
        if (d.type === "resources-trim") {
            lastMetricsPull = Date.now();
            if (d.metrics) resState.metrics = d.metrics;
            toast("Discord cache cleared (live RAM: " + (resState.metrics.ramUsedMb || "?") + " MB)", "#4ade80", 2800);
            if (panel && panelView === "performance") refreshPanel();
        }
    });
    let lastMetricsPull = 0;
    let perfAdvOpen = false;
    let sysDiagOpen = false;
    const fmtTime = t => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

    function buildPerformance() {
        const cfg = resState.cfg;
        const m = resState.metrics || {};
        const fmtRam = mb => !mb ? "Auto" : (mb >= 1024 ? (mb % 1024 === 0 ? (mb / 1024) + " GB" : (mb / 1024).toFixed(1) + " GB") : mb + " MB");
        const shortCpu = String(HW.cpuModel || "CPU").replace(/\(R\)|\(TM\)|CPU|Processor|with Radeon.*|@\s*[\d.]+\s*GHz/gi, "").replace(/\s+/g, " ").trim();

        const ramChoices = [["0", "Auto (Default)"]];
        for (const mb of [512, 1024, 2048, 4096, 6144, 8192, 12288, 16384]) {
            if (mb <= HW.maxSafeRamMb) ramChoices.push([String(mb), fmtRam(mb)]);
        }
        if (cfg.ramMb > 0 && !ramChoices.some(([v]) => Number(v) === cfg.ramMb)) {
            ramChoices.push([String(cfg.ramMb), fmtRam(cfg.ramMb)]);
        }

        const threadChoices = [["0", "Auto"]];
        const maxThreads = Math.min(8, Math.max(1, HW.cpuThreads));
        for (let i = 1; i <= maxThreads; i++) threadChoices.push([String(i), i + (i === 1 ? " thread" : " threads")]);

        const gpuChoices = [
            ["auto", "Standard (Default)"],
            ["boost", "GPU Boost (Faster)"],
            ["low_end", "Low-VRAM Safe"],
            ["disable", "CPU Only (No GPU)"]
        ];
        const cacheChoices = [
            ["0", "Auto"],
            ["128", "128 MB"],
            ["256", "256 MB"],
            ["512", "512 MB"],
            ["1024", "1 GB"],
            ["2048", "2 GB"]
        ];
        const liteChoices = [
            ["auto", "Auto (" + (LOW_SPEC_HW ? "Lite" : "Standard") + ")"],
            ["on", "Lite (Fastest UI)"],
            ["off", "Standard (Full effects)"]
        ];

        const summaryBar = h("div", { class: "sc-perf-bar" },
            h("div", { class: "sc-perf-bar-items" },
                h("span", { title: HW.cpuModel }, shortCpu, h("b", null, HW.cpuThreads + "T")),
                h("span", null, "PC RAM", h("b", null, HW.totalRamGb + " GB")),
                h("span", null, "Discord Now", h("b", null, m.ramUsedMb ? m.ramUsedMb + " MB" : "…"))),
            h("div", { style: "display:flex;gap:6px" },
                btn("Refresh", ICO.refresh, () => { lastMetricsPull = Date.now(); log("cmd:resources:metrics"); }, true),
                btn("Clear Cache", ICO.trash || ICO.close, () => { lastMetricsPull = Date.now(); log("cmd:resources:trim"); }, true)));

        const SIMPLE_MODES = [
            { id: "potato", name: "Low-End PC", desc: "1 GB RAM · Lite UI · Zero lag" },
            { id: "gaming", name: "Gaming", desc: "2 GB RAM · Keeps game FPS high" },
            { id: "balanced", name: "Balanced", desc: "Smooth Discord defaults" },
            { id: "max", name: "Max Speed", desc: "Up to 8 GB RAM · High CPU · GPU Boost" }
        ];
        const presetsGrid = h("div", { class: "sc-perf-presets" }, ...SIMPLE_MODES.map(sm => {
            const pr = PERF_PRESETS.find(x => x.id === sm.id);
            const isAct = cfg.preset === sm.id || (sm.id === "max" && cfg.preset === "performance");
            const b = h("button", { type: "button", class: "sc-perf-preset" + (isAct ? " on" : "") },
                h("b", null, sm.name),
                h("span", null, sm.desc));
            b.addEventListener("click", () => {
                if (pr && pr.lite) applyLiteMode(pr.lite);
                if (pr) saveResourcesNow(pr.make(), false);
            });
            return b;
        }));

        const simplePrios = [
            ["below_normal", "Low", cfg.cpuPriority === "low" || cfg.cpuPriority === "below_normal"],
            ["normal", "Normal", cfg.cpuPriority === "normal"],
            ["high", "High", cfg.cpuPriority === "above_normal" || cfg.cpuPriority === "high"]
        ];
        const prioSeg = h("div", { class: "sc-perf-seg" }, ...simplePrios.map(([key, label, on]) => {
            const b = h("button", { type: "button", class: on ? "on" : "" }, label);
            b.addEventListener("click", () => {
                saveResourcesNow({ preset: "custom", cpuPriority: key }, false);
            });
            return b;
        }));

        const labelWith = (title, desc, tagText, isLive) => h("div", { class: "sc-perf-rowmeta" },
            h("span", null, title, tagText ? h("span", { class: "sc-perf-tag" + (isLive ? " live" : "") }, tagText) : null),
            h("small", null, desc));

        const ramSel = select(ramChoices, String(cfg.ramMb || 0), v => {
            saveResourcesNow({ preset: "custom", ramMb: Number(v) || 0 }, false);
        });
        ramSel.style.minWidth = "175px";
        const thrSel = select(threadChoices, String(cfg.rasterThreads || 0), v => {
            saveResourcesNow({ preset: "custom", rasterThreads: Number(v) || 0 }, false);
        });
        thrSel.style.minWidth = "175px";
        const gpuSel = select(gpuChoices, cfg.gpuMode || "auto", v => {
            saveResourcesNow({ preset: "custom", gpuMode: v }, false);
        });
        gpuSel.style.minWidth = "195px";
        const cacheSel = select(cacheChoices, String(cfg.diskCacheMb || 0), v => {
            saveResourcesNow({ preset: "custom", diskCacheMb: Number(v) || 0 }, false);
        });
        cacheSel.style.minWidth = "175px";
        const liteSel = select(liteChoices, getLitePref(), v => {
            applyLiteMode(v);
            toast("Skycord UI: " + (isLiteMode() ? "Lite" : "Standard"), "#4ade80", 2000);
            refreshPanel();
        });
        liteSel.style.minWidth = "195px";

        const advBody = h("div", { class: "sc-adv-body" + (perfAdvOpen ? " open" : "") },
            row(labelWith("Render Threads", "CPU worker threads used to draw images and UI.", "Restart"), thrSel),
            row(labelWith("GPU Mode", "Hardware acceleration behavior.", "Restart"), gpuSel),
            row(labelWith("Media Cache", "Disk cache for images and avatars.", "Restart"), cacheSel),
            row(labelWith("Prevent Background Slowdown", "Stop Windows from throttling Discord while minimized.", "Restart"),
                toggle(!!cfg.noBgThrottle, v => saveResourcesNow({ preset: "custom", noBgThrottle: v }, false))),
            row(labelWith("Low-Memory Mode", "Extra RAM savings for 2–4 GB PCs.", "Restart"),
                toggle(!!cfg.v8OptimizeSize, v => saveResourcesNow({ preset: "custom", v8OptimizeSize: v }, false))));
        const advArrow = h("span", null, perfAdvOpen ? "Hide ▲" : "Show ▾");
        const advToggle = h("button", { type: "button", class: "sc-adv-btn" }, "Advanced Settings (Threads, GPU, Cache)", advArrow);
        advToggle.addEventListener("click", () => {
            perfAdvOpen = !perfAdvOpen;
            advBody.classList.toggle("open", perfAdvOpen);
            advArrow.textContent = perfAdvOpen ? "Hide ▲" : "Show ▾";
        });

        const controlsCard = h("div", { class: "sc-detail-card" },
            row(labelWith("RAM Limit", "Max memory Discord can use (safe cap: " + fmtRam(HW.maxSafeRamMb) + ").", "Restart"), ramSel),
            row(labelWith("CPU Priority", "How much CPU priority Windows gives Discord.", "Live", true), prioSeg),
            row(labelWith("Skycord UI Mode", "Lite mode removes shadows & animations for zero lag.", "Live", true), liteSel),
            advToggle,
            advBody,
            h("div", { class: "sc-perf-foot" },
                h("span", { class: "fc-note" }, resState.needsRestart
                    ? "Restart Discord to apply RAM / GPU / cache changes."
                    : "All settings are active."),
                h("div", { style: "display:flex;gap:8px;flex-wrap:wrap" },
                    btn("Reset", ICO.close, () => {
                        applyLiteMode("auto");
                        saveResourcesNow(PERF_PRESETS[2].make(), false);
                    }, true),
                    btn("Restart Discord", ICO.refresh, () => {
                        toast("Restarting Discord…", "#ffffff", 4000);
                        setTimeout(() => log("cmd:resources:restart"), 220);
                    }, !resState.needsRestart))));

        const restartBanner = resState.needsRestart
            ? h("div", { class: "fc-banner info" },
                h("b", null, "Restart needed"),
                h("span", null, "Click Restart Discord to apply your new memory & hardware limits."),
                btn("Restart Now", ICO.refresh, () => {
                    toast("Restarting Discord…", "#ffffff", 4000);
                    setTimeout(() => log("cmd:resources:restart"), 220);
                }))
            : null;

        if (Date.now() - lastMetricsPull > 3000) {
            lastMetricsPull = Date.now();
            setTimeout(() => { if (panel && panelView === "performance") log("cmd:resources:metrics"); }, 120);
        }

        return h("div", panelAttrs(), closeBtn(),
            h("div", { class: "fc-wrap" },
                h("div", { class: "fc-top" },
                    h("div", { class: "fc-top-left" },
                        h("h1", null, "Performance"),
                        h("p", { class: "fc-sub" }, "Pick a preset or tune Discord's RAM & CPU"))),
                restartBanner,
                summaryBar,
                presetsGrid,
                controlsCard));
    }

    function buildUpdates() {
        const tool = (label, icon, fn, sec) => { const b = btn(label, icon, fn, sec); b.classList.add("st-sm"); return b; };
        const auOn = !!autoUpdateState.enabled;
        const sha = INFO.version ? String(INFO.version).slice(0, 7) : "dev";
        const repoStr = INFO.repo ? (INFO.repo + (INFO.branch ? " (" + INFO.branch + ")" : "")) : "loy-123/skycord (main)";
        const updatedStr = INFO.versionAt ? new Date(INFO.versionAt).toLocaleString() : "Local / latest install";

        const hero = h("div", { class: "sc-sys-hero" },
            h("div", { class: "sc-sys-state" },
                h("span", { class: "sc-sys-dot " + (auOn ? "" : "warn") }),
                h("div", null,
                    h("b", null, auOn ? "Auto-Update Enabled" : "Auto-Update Disabled"),
                    h("small", null, auOn
                        ? ("Checking GitHub every " + autoUpdateState.intervalMinutes + " min · build " + sha)
                        : ("Automatic updates are paused · staying on build " + sha)))),
            h("div", { style: "display:flex;gap:7px;flex-wrap:wrap" },
                tool(autoUpdateState.checking ? "Checking…" : "Check Now", ICO.refresh, () => {
                    if (autoUpdateState.checking) return;
                    autoUpdateState.checking = true;
                    autoUpdateState.lastMsg = "Checking GitHub for updates…";
                    log("cmd:updater:check");
                    refreshPanel();
                }, false),
                tool("What's New", ICO.sparkles, () => playSkycordIntro(true, true), true)));

        const intervalChoices = [5, 15, 30, 60];
        const intervalWrap = h("div", { style: "display:flex;gap:6px;flex-wrap:wrap" },
            intervalChoices.map(mins => {
                const active = autoUpdateState.intervalMinutes === mins;
                return h("button", {
                    type: "button",
                    style: "height:30px;padding:0 11px;border-radius:8px;border:1px solid " + (active ? "rgba(157,191,234,.55)" : "rgba(255,255,255,.1)")
                        + ";background:" + (active ? "rgba(157,191,234,.2)" : "rgba(255,255,255,.04)")
                        + ";color:" + (active ? "#fff" : "#9aa8be") + ";font-size:12px;font-weight:700;cursor:pointer",
                    onclick: () => saveAutoUpdate({ intervalMinutes: mins })
                }, mins + " min");
            })
        );

        const controlsCard = h("div", { class: "sc-detail-card" },
            row(h("div", { class: "sc-perf-rowmeta" },
                h("span", null, "Automatic Updates"),
                h("small", null, "Turn off to stop Skycord from automatically downloading new commits from GitHub.")),
                toggle(auOn, v => saveAutoUpdate({ enabled: !!v }))),
            row(h("div", { class: "sc-perf-rowmeta" },
                h("span", null, "Auto-Restart on Core Update"),
                h("small", null, "Automatically restart Discord when core files (loader/renderer) change.")),
                toggle(!!autoUpdateState.restartOnCodeChange, v => saveAutoUpdate({ restartOnCodeChange: !!v }))),
            row(h("div", { class: "sc-perf-rowmeta" },
                h("span", null, "Check Interval"),
                h("small", null, "How often the background updater checks for new updates when enabled.")),
                intervalWrap),
            autoUpdateState.lastMsg ? h("div", { class: "st-none", style: "margin-top:8px;color:#9dbfea" }, autoUpdateState.lastMsg) : null);

        const infoStrip = h("div", { class: "sc-sys-about" },
            h("span", null, h("b", null, "Source: "), repoStr),
            h("span", null, h("b", null, "Build: "), sha, " · ", updatedStr));

        return h("div", panelAttrs(), closeBtn(),
            h("div", { class: "fc-wrap" },
                h("div", { class: "fc-top" },
                    h("div", { class: "fc-top-left" },
                        h("h1", null, "Updates"),
                        h("p", { class: "fc-sub" }, "Control Skycord auto-updates, restart behavior & manual checks"))),
                hero,
                controlsCard,
                infoStrip));
    }

    function buildStatus() {
        const list = [...plugins.values()];
        const enabled = list.filter(isEnabled);
        const running = enabled.filter(p => p.status === "ok");
        const bad = enabled.filter(p => p.status !== "ok");
        const loadErrEntries = Object.entries(loadErrors);
        const st = stats();
        const disp = req ? !!getFluxMain() : false;
        if (req) indexStores(false);

        const issueCount = bad.length + loadErrEntries.length;
        const allGood = !SAFE_MODE && !issueCount && (!req || (disp && storeIndex.size > 0));
        const dotCls = SAFE_MODE ? "warn" : allGood ? "" : "bad";
        const stateTitle = SAFE_MODE ? "Safe Mode Active" : allGood ? "Everything is running smoothly" : (issueCount + " plugin issue" + (issueCount === 1 ? "" : "s"));
        const stateSub = running.length + " of " + enabled.length + " enabled plugins running · " + list.length + " installed";

        const tool = (label, icon, fn, sec) => { const b = btn(label, icon, fn, sec); b.classList.add("st-sm"); return b; };

        const hero = h("div", { class: "sc-sys-hero" },
            h("div", { class: "sc-sys-state" },
                h("span", { class: "sc-sys-dot " + dotCls }),
                h("div", null, h("b", null, stateTitle), h("small", null, stateSub))),
            h("div", { style: "display:flex;gap:7px;flex-wrap:wrap" },
                tool("Rescan Plugins", ICO.refresh, () => { log("cmd:rescan"); toast("Rescanning plugins…", "#ffffff", 1800); setTimeout(() => { animateNext = false; refreshPanel(); }, 2000); }, true),
                tool("Open Folder", ICO.folder, () => log("cmd:open-root-folder"), true),
                tool("Reload Discord", ICO.refresh, () => location.reload(), true)));

        const xmasOn = isXmasOn();
        const liteOn = isLiteMode();
        const quickCard = h("div", { class: "sc-detail-card" },
            row(h("div", { class: "sc-perf-rowmeta" }, h("span", null, "Lite UI Mode"), h("small", null, "Turns off background animations and shadows for maximum smoothness.")),
                toggle(liteOn, v => { applyLiteMode(v ? "on" : "off"); refreshPanel(); })),
            row(h("div", { class: "sc-perf-rowmeta" }, h("span", null, "Christmas Effects"), h("small", null, "Festive string lights and snow overlay.")),
                toggle(xmasOn, v => { applyXmasMode(v); refreshPanel(); })),
            h("div", { class: "st-actions", style: "padding-top:10px;border-top:1px solid rgba(255,255,255,.07)" },
                tool("Quick Setup Wizard", ICO.sparkles, () => openOnboarding(true), true),
                tool("What's New", ICO.sparkles, () => playSkycordIntro(true, true), true),
                tool("Replay Intro", ICO.sparkles, () => playSkycordIntro(true, false), true),
                tool("Export Settings", ICO.copy, () => { flushSave(); setTimeout(() => log("cmd:settings:export"), 50); }, true),
                tool("Import Settings", ICO.folder, () => log("cmd:settings:import"), true),
                SAFE_MODE
                    ? tool("Leave Safe Mode", ICO.refresh, () => log("cmd:safe-mode:off"))
                    : tool("Safe Mode", ICO.close, () => log("cmd:safe-mode:on"), true)),
            lastCoreMsg ? h("div", { class: "st-none " + (lastCoreMsg.ok ? "ok" : "bad") }, lastCoreMsg.msg) : null);

        const card = (title, ...kids) => h("section", { class: "st-card" }, h("header", null, title), h("div", { class: "st-body" }, kids));
        const kv = (k, v, cls) => h("div", { class: "st-kv" }, h("span", null, k), h("b", { class: cls || "" }, v));
        const okv = (k, good, txtGood, txtBad) => kv(k, good ? txtGood : txtBad, good ? "ok" : "bad");

        const internals = card("Discord Internals",
            okv("webpack", !!req, "ready (" + st.runtimes + " runtime" + (st.runtimes === 1 ? "" : "s") + ")", "waiting…"),
            kv("modules", req ? st.loaded + " / " + st.defined : "-"),
            okv("stores", storeIndex.size > 0, storeIndex.size + " indexed", req ? "none" : "-"),
            okv("dispatcher", disp, "ready", req ? "missing" : "-"));

        const pluginRows = bad.map(p => {
            const retry = tool("Retry", ICO.refresh, () => { tryStart(p, true); logChanges(); refreshPanel(); }, true);
            return h("div", { class: "st-plug" }, h("span", null, p.name), h("em", { title: p.status }, p.status), retry);
        });
        for (const [f, m] of loadErrEntries) pluginRows.push(h("div", { class: "st-plug" }, h("span", null, f), h("em", { title: m }, m)));
        const pluginsCard = card("Plugin Issues",
            pluginRows.length ? h("div", { class: "st-list" }, pluginRows) : h("div", { class: "st-none" }, "No plugin errors."));

        const probs = problems.slice(-12).reverse();
        const copyBtn = tool("Copy Report", ICO.copy, async lbl => {
            const rep = ["Skycord status report " + new Date().toISOString(),
                "Discord " + (INFO.discord || "?") + ", Electron " + (INFO.electron || "?") + ", safe mode: " + (SAFE_MODE || "off"),
                "webpack: " + JSON.stringify(st) + ", stores " + storeIndex.size + ", dispatcher " + (disp ? "found" : "not found"),
                "plugins: " + running.length + "/" + enabled.length + " running; issues: " + (bad.map(p => p.name + " (" + p.status + ")").join(", ") || "none"),
                "problems:", ...problems.map(p => "  " + fmtTime(p.t) + "  " + p.line)].join("\n");
            try { await navigator.clipboard.writeText(rep); lbl.textContent = "Copied!"; } catch { lbl.textContent = "Couldn't copy"; }
            setTimeout(() => { if (lbl.isConnected) lbl.textContent = "Copy Report"; }, 1500);
        }, true);
        const problemsCard = card("Recent Logs",
            probs.length ? h("div", { class: "st-log" }, probs.map(p => h("div", null, h("time", null, fmtTime(p.t)), h("span", null, p.line))))
                : h("div", { class: "st-none" }, "Nothing logged."),
            h("div", { class: "st-actions" }, copyBtn, tool("Open Log Folder", ICO.folder, () => log("cmd:open-logs-folder"), true)));

        const showDiagInit = sysDiagOpen || issueCount > 0;
        const diagBody = h("div", { class: "sc-adv-body" + (showDiagInit ? " open" : "") },
            h("div", { class: "st-grid", style: "margin-top:8px" }, internals, pluginsCard),
            problemsCard);
        const diagArrow = h("span", null, showDiagInit ? "Hide ▲" : "Show ▾");
        const diagToggle = h("button", { type: "button", class: "sc-adv-btn", style: "margin-top:12px" },
            "Advanced Diagnostics" + (issueCount ? " (" + issueCount + " issue" + (issueCount === 1 ? "" : "s") + ")" : ""), diagArrow);
        diagToggle.addEventListener("click", () => {
            sysDiagOpen = !diagBody.classList.contains("open");
            diagBody.classList.toggle("open", sysDiagOpen);
            diagArrow.textContent = sysDiagOpen ? "Hide ▲" : "Show ▾";
        });

        const sha = INFO.version ? String(INFO.version).slice(0, 7) : "dev";
        const aboutStrip = h("div", { class: "sc-sys-about" },
            h("span", null, h("b", null, "Skycord"), " · Made by ", h("b", null, "otw"), " · build ", h("b", null, sha)),
            h("span", null, "Discord ", INFO.discord || "?", " · Electron ", INFO.electron || "?"));

        const sysMobileCard = !INFO.mobile ? h("div", {
            class: "sc-card",
            style: "display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 16px;margin-bottom:12px;border-radius:12px;background:linear-gradient(135deg,rgba(157,191,234,.12),rgba(157,191,234,.04));border:1px solid rgba(157,191,234,.28)"
        },
            h("div", { style: "min-width:0" },
                h("div", { style: "font-size:14px;font-weight:800;color:#fff;margin-bottom:2px" }, "Skycord Mobile Cloud Sync"),
                h("div", { style: "font-size:12px;color:#95a3ba" }, "Keep your DM folders, enabled plugins, settings & logs synced two-way between PC and Mobile.")),
            h("button", {
                type: "button",
                class: "fc-btn",
                style: "flex:none;display:inline-flex;align-items:center;gap:7px;height:36px;padding:0 14px;border-radius:10px;background:#9dbfea;color:#080a0f;border:0;font-weight:800;font-size:12.5px;cursor:pointer",
                onclick: openLinkMobileModal
            }, svgIcon(PHONE_ICON_PATH), h("span", null, "Link Mobile"))) : null;

        return h("div", panelAttrs(), closeBtn(),
            h("div", { class: "fc-wrap" },
                h("div", { class: "fc-top" },
                    h("div", { class: "fc-top-left" },
                        h("h1", null, "System"),
                        h("p", { class: "fc-sub" }, "Health, backups, settings & about Skycord"))),
                SAFE_MODE ? h("div", { class: "fc-banner warn" }, h("b", null, "Safe mode"),
                    h("span", null, SAFE_MODE === "crash" ? "Plugins were paused after 3 startup crashes." : "Plugins and themes are paused."),
                    btn("Leave Safe Mode", ICO.refresh, () => log("cmd:safe-mode:off"))) : null,
                sysMobileCard,
                hero,
                quickCard,
                aboutStrip,
                diagToggle,
                diagBody));
    }

    // Measure Discord's settings content box (the area right of its category sidebar) as insets from each
    // window edge. We prefer Discord's own content-region element so the panel lands exactly where the
    // native settings page does — flush to the sidebar, no native content peeking on the left.
    // Discord's settings dropped the old "standardSidebarView" class, so find the content area structurally:
    // walk up from the nav (which holds Skycord's tabs); the content is a large sibling branch to its right.
    function findContentRegion() {
        try {
            const nav = (sidebarEl && sidebarEl.closest && sidebarEl.closest('[class*="sidebar"]'));
            if (!nav) return null;
            const navR = nav.getBoundingClientRect();
            let node = nav;
            for (let i = 0; i < 5 && node && node.parentElement; i++) {
                const sibs = [...node.parentElement.children].filter(c => c.nodeType === 1 && !c.contains(nav));
                const hit = sibs.filter(c => { const r = c.getBoundingClientRect(); return r.left >= navR.right - 8 && r.width > 150 && r.height > 150; })
                    .sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width)[0];
                if (hit) return hit;
                node = node.parentElement;
            }
        } catch { }
        return null;
    }

    // The element that position:fixed resolves against. Discord's settings modal has a transform, which
    // makes it (not the viewport) the containing block for our fixed panel, so we must offset against it.
    function fixedContainingBlock(el) {
        try {
            for (let n = el && el.parentElement; n && n.nodeType === 1 && n !== document.documentElement; n = n.parentElement) {
                const s = getComputedStyle(n);
                if ((s.transform && s.transform !== "none") || (s.perspective && s.perspective !== "none") ||
                    (s.filter && s.filter !== "none") || /transform|filter|perspective/.test(s.willChange || "") ||
                    /paint|layout|strict|content/.test(s.contain || "") || (s.backdropFilter && s.backdropFilter !== "none")) return n;
            }
        } catch { }
        return null;
    }

    // Viewport rect (edge coords) of the settings content region, or a nav-flush fallback.
    function settingsRegion() {
        try {
            const content = findContentRegion();
            if (content) { const b = content.getBoundingClientRect(); return { left: b.left, top: b.top, right: b.right, bottom: b.bottom }; }
            const nav = (sidebarEl && sidebarEl.closest && sidebarEl.closest('[class*="sidebar"]'));
            if (nav) { const r = nav.getBoundingClientRect(); return { left: r.right, top: r.top, right: window.innerWidth, bottom: r.bottom }; }
        } catch { }
        return null;
    }

    let lastPosSig = "";
    let cachedTopbarPx = -1;
    function positionPanel(force) {
        if (!panel) return;
        const winSig = window.innerWidth + "x" + window.innerHeight + ":" + (panelLeft > 0 ? 1 : 0) + ":" + (sidebarEl && sidebarEl.isConnected ? 1 : 0);
        if (!force && winSig === lastPosSig && panel.style.left) return;
        const g = panelLeft > 0 ? settingsRegion() : null;
        if (!g) {
            // Opened directly via the top-bar button: fill cleanly below Discord's titlebar (cached height avoids forced reflow)
            if (cachedTopbarPx < 0 || force) {
                const bar = document.querySelector('[class*="bar_"] [class*="trailing_"], [class*="titleBar_"], [class*="typeWindows_"]');
                const barBox = bar ? bar.closest('[class*="bar_"], [class*="titleBar_"], [class*="typeWindows_"]') || bar : null;
                cachedTopbarPx = barBox ? Math.min(48, Math.max(0, Math.round(barBox.getBoundingClientRect().bottom))) : 0;
            }
            panelLeft = 0;
            panel.style.left = "0px";
            panel.style.top = cachedTopbarPx + "px";
            panel.style.right = "0px";
            panel.style.bottom = "0px";
            lastPosSig = winSig;
            return;
        }
        lastPosSig = winSig;
        panelLeft = Math.round(g.left);   // viewport left, for close/resize logic
        // position:fixed is resolved against the nearest transformed ancestor (Discord's settings modal),
        // not the viewport — so convert our viewport target rect into offsets from that containing block.
        const cb = fixedContainingBlock(panel);
        const c = cb ? cb.getBoundingClientRect() : { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
        panel.style.left = Math.round(g.left - c.left) + "px";
        panel.style.top = Math.round(g.top - c.top) + "px";
        panel.style.right = Math.round(c.right - g.right) + "px";
        panel.style.bottom = Math.round(c.bottom - g.bottom) + "px";
    }

    // our sidebar tabs look selected only while their panel is open
    function markTabs() {
        const sel = [...document.querySelectorAll('[role="tab"][aria-selected="true"], [class*="navScroller"] [role="link"][class*="selected"]')].find(t => !t.hasAttribute("data-skycord-tab"));
        for (const [view, el] of Object.entries(ourTabs)) {
            if (!el || !el.isConnected) continue;
            el.className = (panel && view === panelView && sel) ? sel.className : tabOrigClass[view];
        }
        try {
            const tb = document.getElementById("bc-topbar-plugins-btn");
            if (tb) tb.classList.toggle("on", !!(panel && panel.isConnected));
        } catch { }
    }

    // Append the panel inside Discord's settings content region — it's inside the modal's focus-trap (so our
    // inputs keep focus) and is wide enough not to clip the panel. Falls back to the old settings-view anchor.
    function panelHost() {
        if (!panelLeft) return document.body || document.documentElement;
        try {
            const content = findContentRegion();
            if (content) return content;
            const anchor = (sidebarEl && sidebarEl.isConnected ? sidebarEl : null) || document.querySelector('[class*="standardSidebarView"]');
            return (anchor && anchor.closest && anchor.closest('[class*="standardSidebarView"]')) || (anchor && anchor.parentElement) || document.body;
        } catch { return document.body; }
    }

    // ---------- Mod Profiles (OneClient-style workspace & modpack switching) ----------
    const BUILTIN_PROFILES = [
        {
            id: "builtin-daily", builtin: true, name: "Daily Driver",
            desc: "Clean everyday Discord with essential QoL tools, link protection, and smooth UI.",
            tags: ["QoL", "Balanced", "Clean"],
            enable: ["clear-urls", "link-safety", "no-track", "copy-code", "image-tools", "scroll-tools", "full-timestamps", "char-counter", "mute-ring", "smart-bookmarks", "chat-polish", "split-large-messages", "fix-embeds", "member-count", "voice-double-click", "draft-vault", "show-usernames"],
            perfPreset: "balanced"
        },
        {
            id: "builtin-streamer", builtin: true, name: "Streamer / Screen-Share Safe",
            desc: "Instant privacy fortress: blurs sensitive chat & DMs, hides blocked users, blocks leaks & phishing.",
            tags: ["Privacy", "Screen-Share", "Safe"],
            enable: ["privacy-blur", "keyword-censor", "hide-blocked", "leak-guard", "link-safety", "no-track", "typing", "mute-ring", "clear-urls", "metadata-stripper", "invisible-text-guard"],
            perfPreset: "gaming"
        },
        {
            id: "builtin-gaming", builtin: true, name: "Gaming Ultra-Light",
            desc: "Strips heavy animations & freezes GIFs, lowers Discord CPU priority so games keep max FPS.",
            tags: ["Max FPS", "Low RAM", "Lite UI"],
            enable: ["performance-mode", "pause-gifs", "no-track", "mute-ring", "clear-urls", "call-timer", "network-hud"],
            perfPreset: "gaming", lite: "on"
        },
        {
            id: "builtin-power", builtin: true, name: "Power User Studio",
            desc: "Full flagship suite: Zen Mode, Bookmarks Vault, Scheduler, Macros, Soundscape, Translator & DM Folders.",
            tags: ["All-In", "Productivity", "Studio"],
            enable: ["zen-mode", "smart-bookmarks", "message-scheduler", "voice-fx", "chat-polish", "network-hud", "dm-folders", "auto-translator", "notebook", "quick-messages", "copy-code", "image-tools", "scroll-tools", "full-timestamps", "link-safety", "clear-urls", "no-track", "mute-ring", "undo-send", "split-large-messages", "fake-nitro", "member-count", "voice-double-click", "fix-embeds", "draft-vault", "show-usernames"],
            perfPreset: "performance"
        }
    ];
    const getCustomProfiles = () => Array.isArray(config.flags.profiles) ? config.flags.profiles : [];
    const getActiveProfileId = () => String(config.flags.activeProfile || "");

    function applyModProfile(prof) {
        if (!prof) return;
        const enableSet = new Set(Array.isArray(prof.enable) ? prof.enable : []);
        for (const rec of listedPlugins()) {
            const want = prof.enabledMap
                ? !!prof.enabledMap[rec.id]
                : enableSet.has(rec.id);
            if (isEnabled(rec) !== want) setEnabled(rec, want);
        }
        if (prof.lite) applyLiteMode(prof.lite);
        if (prof.perfPreset) {
            const pr = PERF_PRESETS.find(x => x.id === prof.perfPreset);
            if (pr) saveResourcesNow(pr.make(), true);
        }
        config.flags.activeProfile = prof.id;
        save();
        lastSig = sig();
        invalidatePanelCache(true);
        updateSidebarCounts();
        toast("Switched profile: " + prof.name, "#4ade80", 2600);
        if (panel && (panelView === "profiles" || panelView === "plugins")) refreshPanel();
    }

    function saveCurrentAsProfile(name) {
        const clean = String(name || "").trim().slice(0, 36);
        if (!clean) { toast("Enter a profile name first", "#facc15", 2000); return false; }
        const enabledMap = {};
        let onCount = 0;
        for (const rec of listedPlugins()) {
            const on = isEnabled(rec);
            enabledMap[rec.id] = on;
            if (on) onCount++;
        }
        const list = getCustomProfiles().slice();
        const existingIdx = list.findIndex(p => p.name.toLowerCase() === clean.toLowerCase());
        const entry = {
            id: existingIdx >= 0 ? list[existingIdx].id : ("user-" + Date.now()),
            name: clean,
            desc: onCount + " active plugins · Saved " + new Date().toLocaleDateString(),
            enabledMap,
            perfPreset: (resState.cfg && resState.cfg.preset) || "balanced",
            lite: getLitePref(),
            updatedAt: Date.now()
        };
        if (existingIdx >= 0) list[existingIdx] = entry;
        else list.unshift(entry);
        config.flags.profiles = list;
        config.flags.activeProfile = entry.id;
        save();
        updateSidebarCounts();
        toast("Saved profile \u201c" + clean + "\u201d (" + onCount + " active plugins)", "#4ade80", 2600);
        if (panel && panelView === "profiles") refreshPanel();
        return true;
    }

    function buildProfiles() {
        const activeId = getActiveProfileId();
        const custom = getCustomProfiles();
        const curOn = listedPlugins().filter(isEnabled).length;

        const nameIn = h("input", { class: "fc-input", type: "text", placeholder: "New profile name (e.g. Late Night, Work, Raid)…", spellcheck: "false" });
        nameIn.addEventListener("keydown", e => {
            e.stopPropagation();
            if (e.key === "Enter") { e.preventDefault(); if (saveCurrentAsProfile(nameIn.value)) nameIn.value = ""; }
        });
        const saveBtn = btn("Save current setup (" + curOn + " on)", ICO.sparkles, () => {
            if (saveCurrentAsProfile(nameIn.value)) nameIn.value = "";
        });
        const createBar = h("div", { class: "sc-prof-create" }, nameIn, saveBtn);

        const renderCard = (p, isCustom) => {
            const isAct = activeId === p.id;
            const cnt = isCustom
                ? Object.values(p.enabledMap || {}).filter(Boolean).length
                : (p.enable ? p.enable.filter(id => plugins.has(id)).length : 0);
            const tags = isCustom
                ? [cnt + " mods", p.perfPreset ? ("perf: " + p.perfPreset) : "custom"]
                : [...(p.tags || []), cnt + " mods"];
            const actBtn = btn(isAct ? "Active" : "Switch to profile", isAct ? ICO.sparkles : ICO.refresh, () => applyModProfile(p), isAct);
            const actions = [actBtn];
            if (isCustom) {
                actions.push(btn("Update", ICO.copy, () => saveCurrentAsProfile(p.name), true));
                const delBtn = btn("Delete", ICO.close, () => {
                    config.flags.profiles = getCustomProfiles().filter(x => x.id !== p.id);
                    if (config.flags.activeProfile === p.id) config.flags.activeProfile = "";
                    save();
                    updateSidebarCounts();
                    toast("Deleted profile \u201c" + p.name + "\u201d", "#a1a1aa", 2000);
                    refreshPanel();
                }, true);
                actions.push(delBtn);
            }
            return h("div", { class: "sc-prof-card" + (isAct ? " active" : "") },
                h("div", { class: "sc-prof-head" },
                    h("b", null, p.name),
                    h("span", { class: "sc-prof-badge" }, isAct ? "ACTIVE" : (isCustom ? "CUSTOM" : "PRESET"))),
                h("p", { class: "sc-prof-desc" }, p.desc),
                h("div", { class: "sc-prof-tags" }, ...tags.map(t => h("span", null, t))),
                h("div", { class: "sc-prof-actions" }, ...actions));
        };

        return h("div", panelAttrs(), closeBtn(),
            h("div", { class: "fc-wrap" },
                h("div", { class: "fc-top" },
                    h("div", { class: "fc-top-left" },
                        h("h1", null, "Profiles"),
                        h("p", { class: "fc-sub" }, "Switch entire modpacks & performance presets in one click")),
                    h("div", { class: "fc-top-right" },
                        btn("Run Setup Wizard", ICO.sparkles, () => openOnboarding(true), true))),
                createBar,
                custom.length ? h("div", { class: "sc-prof-sec" }, "Your Saved Profiles") : null,
                custom.length ? h("div", { class: "sc-prof-grid" }, ...custom.map(p => renderCard(p, true))) : null,
                h("div", { class: "sc-prof-sec" }, "Curated Skycord Profiles"),
                h("div", { class: "sc-prof-grid" }, ...BUILTIN_PROFILES.map(p => renderCard(p, false)))));
    }

    // ---------- Global Spotlight Command Palette (Alt+K / Ctrl+Shift+P anywhere · Ctrl+K in Skycord) ----------
    let cmdkEl = null;
    function closeCommandPalette() {
        if (cmdkEl) { cmdkEl.remove(); cmdkEl = null; }
    }
    function openCommandPalette() {
        if (cmdkEl) { closeCommandPalette(); return; }
        ensureStyle();
        closeActiveDropdown();

        const actions = [
            { group: "Pages", id: "nav:plugins", title: "Open Plugins", sub: "Browse & configure all " + listedPlugins().length + " mods", icon: ICON_PLUGINS, filled: true, run: () => { activePluginId = null; openPanel(0, "plugins"); } },
            { group: "Pages", id: "nav:profiles", title: "Open Mod Profiles", sub: "Switch between Daily, Gaming, Streamer & custom profiles", icon: ICON_PROFILES, filled: true, run: () => openPanel(0, "profiles") },
            { group: "Pages", id: "nav:profile", title: "Open Custom Profile", sub: "Skycord @handle, badges, decorations, effects & themes", icon: ICON_PROFILE, filled: true, run: () => openPanel(0, "profile") },
            { group: "Pages", id: "nav:performance", title: "Open Performance & Resources", sub: "Allocate Discord RAM, CPU priority, threads & GPU mode", icon: ICON_PERF, filled: true, run: () => openPanel(0, "performance") },
            { group: "Pages", id: "nav:themes", title: "Open Themes", sub: "Manage custom CSS themes", icon: ICON_THEMES, filled: true, run: () => openPanel(0, "themes") },
            { group: "Pages", id: "nav:logs", title: "Open Logs", sub: "Deleted messages, friendship alerts & tracked keywords", icon: ICON_LOGS, filled: true, run: () => openPanel(0, "logs") },
            { group: "Pages", id: "nav:status", title: "Open System & Health", sub: "Quick settings, backups, diagnostics & about", icon: ICON_STATUS, filled: true, run: () => openPanel(0, "status") },
            { group: "Quick Actions", id: "act:qt", title: "Open Quick Tools Menu", sub: "1-click Zen Mode, Bookmarks, Scheduler, Drafts & Soundscape", icon: ICO.sparkles, filled: true, run: () => openQuickTools() },
            { group: "Quick Actions", id: "act:lite", title: isLiteMode() ? "Switch Skycord UI to Standard Mode" : "Switch Skycord UI to Lite Mode (Low-Spec)", sub: "Toggle zero-lag UI mode live", icon: ICON_PERF, filled: true, run: () => { applyLiteMode(isLiteMode() ? "off" : "on"); toast("Skycord UI: " + (isLiteMode() ? "Lite Mode" : "Standard Mode"), "#4ade80", 2200); } },
            { group: "Quick Actions", id: "act:trim", title: "Clear Discord Cache", sub: "Free cached media & check live RAM usage", icon: ICO.refresh, filled: true, run: () => log("cmd:resources:trim") },
            { group: "Quick Actions", id: "act:xmas", title: isXmasOn() ? "Turn Off Christmas Effects" : "Turn On Christmas Effects", sub: "Toggle festive snow & lights", icon: ICO.sparkles, filled: true, run: () => { applyXmasMode(!isXmasOn()); toast("Christmas mode " + (isXmasOn() ? "ON" : "OFF"), "#ffffff", 2000); } },
            { group: "Quick Actions", id: "act:whatsnew", title: "Show What's New (Latest Update)", sub: "View the latest Skycord update changelog on the loading screen", icon: ICO.sparkles, filled: true, run: () => playSkycordIntro(true, true) },
            { group: "Quick Actions", id: "act:intro", title: "Replay Skycord Startup Intro", sub: "Play the full-screen Skycord boot animation", icon: ICON_CLOUD, filled: true, run: () => playSkycordIntro(true, false) },
            { group: "Quick Actions", id: "act:wizard", title: "Run Skycord Quick Setup Wizard", sub: "Pick hardware profile & starter mod bundle", icon: ICON_CLOUD, filled: true, run: () => openOnboarding(true) },
            { group: "Quick Actions", id: "act:rescan", title: "Rescan Plugins Folder", sub: "Reload new or edited plugin files", icon: ICO.refresh, filled: true, run: () => { log("cmd:rescan"); toast("Rescanning plugins…", "#ffffff", 1800); } },
            { group: "Quick Actions", id: "act:reload", title: "Reload Discord UI (Ctrl+R)", sub: "Soft reload renderer without full restart", icon: ICO.refresh, filled: true, run: () => location.reload() },
            { group: "Quick Actions", id: "act:restart", title: "Restart Discord with Resource Limits", sub: "Full relaunch applying RAM/CPU/GPU switches", icon: ICO.refresh, filled: true, run: () => log("cmd:resources:restart") }
        ];

        for (const p of [...getCustomProfiles(), ...BUILTIN_PROFILES]) {
            actions.push({
                group: "Mod Profiles",
                id: "prof:" + p.id,
                title: "Switch Profile → " + p.name,
                sub: p.desc,
                icon: ICON_PROFILES,
                filled: true,
                pill: getActiveProfileId() === p.id ? "ACTIVE" : "",
                pillOn: getActiveProfileId() === p.id,
                run: () => applyModProfile(p)
            });
        }

        for (const rec of listedPlugins().sort((a, b) => a.name.localeCompare(b.name))) {
            const on = isEnabled(rec);
            actions.push({
                group: "Plugins",
                id: "mod:" + rec.id,
                rec,
                title: rec.name,
                sub: shortDescForPlugin(rec),
                icon: iconForPlugin(rec),
                filled: false,
                pill: on ? "ON" : "OFF",
                pillOn: on,
                run: shift => {
                    if (shift && typeof rec.def.options === "function") {
                        activePluginId = rec.id;
                        openPanel(0, "plugins");
                        return;
                    }
                    const next = !isEnabled(rec);
                    setEnabled(rec, next);
                    lastSig = sig();
                    if (panel && panel.isConnected) syncVisibleTiles(panel);
                    updateSidebarCounts();
                    toast(rec.name + ": " + (next ? "ON" : "OFF"), next ? "#4ade80" : "#a1a1aa", 1800);
                }
            });
        }

        const inp = h("input", { class: "sc-cmdk-in", type: "text", placeholder: "Search plugins, profiles, or actions…", spellcheck: "false" });
        const listEl = h("div", { class: "sc-cmdk-list" });
        let filtered = [];
        let selIdx = 0;

        const render = () => {
            const q = inp.value.trim().toLowerCase();
            filtered = q
                ? actions.filter(a => (a.title + " " + a.sub + " " + a.group).toLowerCase().includes(q)).slice(0, 32)
                : [
                    ...actions.filter(a => a.group === "Pages").slice(0, 5),
                    ...actions.filter(a => a.group === "Quick Actions").slice(0, 5),
                    ...actions.filter(a => a.group === "Mod Profiles").slice(0, 4),
                    ...actions.filter(a => a.group === "Plugins" && getFavoritesSet().has(a.rec.id)).slice(0, 6)
                ];
            if (selIdx >= filtered.length) selIdx = 0;
            listEl.textContent = "";
            if (!filtered.length) {
                listEl.append(h("div", { style: "padding:28px 14px;text-align:center;color:#71717a;font-size:12.5px" }, "No matches for \u201c" + inp.value.trim() + "\u201d"));
                return;
            }
            const frag = document.createDocumentFragment();
            let lastGrp = "";
            filtered.forEach((item, idx) => {
                if (item.group !== lastGrp) {
                    lastGrp = item.group;
                    frag.append(h("div", { class: "sc-cmdk-sec" }, lastGrp));
                }
                const icoBox = h("div", { class: "sc-cmdk-ico" + (item.filled ? " filled" : "") }, svgIcon(item.icon));
                const rowBtn = h("button", { type: "button", class: "sc-cmdk-item" + (idx === selIdx ? " sel" : "") },
                    icoBox,
                    h("div", { class: "sc-cmdk-meta" }, h("b", null, item.title), h("small", null, item.sub)),
                    item.pill ? h("span", { class: "sc-cmdk-pill" + (item.pillOn ? " on" : "") }, item.pill) : null);
                rowBtn.addEventListener("mouseenter", () => {
                    selIdx = idx;
                    for (const el of listEl.querySelectorAll(".sc-cmdk-item.sel")) el.classList.remove("sel");
                    rowBtn.classList.add("sel");
                });
                rowBtn.addEventListener("click", e => {
                    e.stopPropagation();
                    closeCommandPalette();
                    item.run(e.shiftKey);
                });
                frag.append(rowBtn);
            });
            listEl.append(frag);
        };

        const box = h("div", { class: "sc-cmdk", role: "dialog", "aria-label": "Skycord Command Palette" },
            h("div", { class: "sc-cmdk-head" }, svgIcon(ICO.search), inp, h("span", { class: "sc-cmdk-kbd" }, "ESC")),
            listEl,
            h("div", { class: "sc-cmdk-foot" },
                h("span", null, "↑↓ Navigate · Enter Toggle/Open · Shift+Enter Plugin Settings"),
                h("span", null, "Alt+K anywhere")));
        const bg = h("div", { class: "sc-cmdk-backdrop" }, box);
        bg.addEventListener("mousedown", e => { if (e.target === bg) closeCommandPalette(); });
        inp.addEventListener("input", () => { selIdx = 0; render(); });
        inp.addEventListener("keydown", e => {
            e.stopPropagation();
            if (e.key === "Escape") { e.preventDefault(); closeCommandPalette(); return; }
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                if (!filtered.length) return;
                e.preventDefault();
                selIdx = e.key === "ArrowDown" ? (selIdx + 1) % filtered.length : (selIdx - 1 + filtered.length) % filtered.length;
                const rows = [...listEl.querySelectorAll(".sc-cmdk-item")];
                rows.forEach((r, i) => r.classList.toggle("sel", i === selIdx));
                if (rows[selIdx]) rows[selIdx].scrollIntoView({ block: "nearest" });
                return;
            }
            if (e.key === "Enter" && filtered[selIdx]) {
                e.preventDefault();
                const hit = filtered[selIdx];
                closeCommandPalette();
                hit.run(e.shiftKey);
            }
        });
        cmdkEl = bg;
        document.body.append(bg);
        render();
        inp.focus();
    }

    // ---------- Minimal Startup Launch Island ----------
    function showLaunchIsland(pluginCount) {
        if (!document.body) return;
        ensureStyle();
        for (const old of document.querySelectorAll(".sc-island")) old.remove();
        const durMs = 2800;
        const bar = h("div", { class: "sc-island-bar" }, h("i", { style: "--sc-dur:" + (durMs / 1000) + "s" }));
        const openBtn = h("button", { type: "button", class: "sc-island-btn" }, "Open");
        const island = h("div", { class: "sc-island", role: "status" },
            h("div", { class: "sc-island-ico" }, svgIcon(ICON_CLOUD)),
            h("div", { class: "sc-island-txt" },
                h("b", null, "SKYCORD", h("em", null, "READY")),
                h("small", null, pluginCount + " plugins · Press Alt+K to search")),
            openBtn,
            bar);
        let hovered = false, closed = false, timer = 0;
        const dismiss = () => {
            if (closed) return;
            closed = true;
            clearTimeout(timer);
            island.classList.add("out");
            setTimeout(() => island.remove(), 220);
        };
        const arm = ms => { clearTimeout(timer); timer = setTimeout(() => { if (!hovered) dismiss(); }, ms); };
        island.addEventListener("mouseenter", () => { hovered = true; clearTimeout(timer); });
        island.addEventListener("mouseleave", () => { hovered = false; arm(1200); });
        island.addEventListener("click", () => { dismiss(); openPanel(0, "plugins"); });
        openBtn.addEventListener("click", e => { e.stopPropagation(); dismiss(); openPanel(0, "plugins"); });
        document.body.append(island);
        arm(durMs);
    }

    // ---------- Crisp Full-Screen Skycord Startup Intro (+ Once-Per-Update Changelog) ----------
    let introPlayed = false;
    let introActive = false;
    const afterIntroQueue = [];
    function runAfterIntro(fn, delayMs) {
        if (introActive) {
            afterIntroQueue.push(() => setTimeout(fn, delayMs || 0));
        } else {
            setTimeout(fn, delayMs || 0);
        }
    }
    function getUpdateNotes() {
        const n = INFO && INFO.updateNotes;
        return (n && n.key && Array.isArray(n.items) && n.items.length) ? n : null;
    }
    function isUpdateUnseen(notes) {
        if (!notes) return false;
        let lsKey = "", lsBundled = "";
        try {
            lsKey = localStorage.getItem("skycord_seen_update") || "";
            lsBundled = localStorage.getItem("skycord_seen_bundled") || "";
        } catch { }
        const cfgKey = String(config.flags.seenUpdateKey || "");
        const cfgBundled = String(config.flags.seenBundledId || "");
        if (cfgKey === notes.key || lsKey === notes.key) return false;
        if (notes.key.startsWith("rel:") && notes.bundledId && (cfgBundled === notes.bundledId || lsBundled === notes.bundledId)) return false;
        return true;
    }
    function markUpdateSeen(notes) {
        if (!notes) return;
        config.flags.seenUpdateKey = notes.key;
        if (notes.bundledId) config.flags.seenBundledId = notes.bundledId;
        try {
            localStorage.setItem("skycord_seen_update", notes.key);
            if (notes.bundledId) localStorage.setItem("skycord_seen_bundled", notes.bundledId);
        } catch { }
        save();
        flushSave();
    }

    function playSkycordIntro(force, forceShowNotes) {
        if (!force && (introPlayed || SAFE_MODE || (typeof isOverlayRuntime === "function" && isOverlayRuntime()))) return;
        if (!document.body && !document.documentElement) return;
        introPlayed = true;
        ensureStyle();
        for (const old of document.querySelectorAll("#sc-intro")) old.remove();

        const notes = getUpdateNotes();
        const showNotes = !!(notes && (forceShowNotes === true || (!force && isUpdateUnseen(notes))));

        let done = false, t1 = 0, t2 = 0;
        let splash = null;
        const finish = () => {
            if (done) return;
            done = true;
            clearTimeout(t1);
            document.removeEventListener("keydown", onKey, true);
            if (showNotes && notes) markUpdateSeen(notes);
            if (splash) splash.classList.add("out");
            t2 = setTimeout(() => {
                if (splash) splash.remove();
                introActive = false;
                while (afterIntroQueue.length) {
                    const cb = afterIntroQueue.shift();
                    try { cb(); } catch { }
                }
            }, 380);
        };
        const onKey = e => {
            if (e.key === "Escape" || e.key === "Enter" || (!showNotes && e.key === " ")) {
                e.preventDefault(); e.stopPropagation();
                finish();
            }
        };

        if (showNotes) {
            const xBtn = h("button", { type: "button", class: "sc-intro-x", title: "Close (Esc)", "aria-label": "Close" }, svgIcon(ICO.close));
            xBtn.addEventListener("click", e => { e.stopPropagation(); finish(); });
            const goBtn = h("button", { type: "button", class: "sc-intro-go" }, "Continue");
            goBtn.addEventListener("click", e => { e.stopPropagation(); finish(); });

            const verBadge = notes.version ? h("span", { class: "sc-intro-ver" }, "v" + String(notes.version).replace(/^v/i, "")) : null;
            const listEl = h("div", { class: "sc-intro-list" }, ...notes.items.map(it => {
                const rawTag = String(it.tag || "NEW").toUpperCase();
                const cls = rawTag === "NEW" ? " new" : rawTag === "FIX" ? " fix" : rawTag === "REMOVED" ? " removed" : "";
                return h("div", { class: "sc-intro-item" },
                    h("span", { class: "sc-intro-tag" + cls }, rawTag),
                    h("div", { class: "sc-intro-txt" }, String(it.text || "")));
            }));
            const card = h("div", { class: "sc-intro-card", role: "dialog", "aria-modal": "true", "aria-label": notes.title || "What's New in Skycord" },
                h("div", { class: "sc-intro-chead" },
                    h("div", { class: "sc-intro-chead-l" },
                        h("b", null, notes.title || "What's New in Skycord"),
                        verBadge),
                    xBtn),
                listEl,
                h("div", { class: "sc-intro-cfoot" },
                    h("small", null, "Shown once per update · Esc to close"),
                    goBtn));
            card.addEventListener("click", e => e.stopPropagation());

            splash = h("div", { id: "sc-intro", class: "has-notes", role: "presentation" },
                h("div", { class: "sc-intro-glow" }),
                h("div", { class: "sc-intro-mark" },
                    h("div", { class: "sc-intro-ring" }),
                    h("div", { class: "sc-intro-ring2" }),
                    h("div", { class: "sc-intro-emblem" }, svgIcon(ICON_CLOUD))),
                h("h1", { class: "sc-intro-title" }, "SKYCORD"),
                h("div", { class: "sc-intro-sub" }, "NEW UPDATE INSTALLED"),
                card);
            splash.addEventListener("click", e => { if (e.target === splash) finish(); });
        } else {
            splash = h("div", { id: "sc-intro", role: "presentation" },
                h("div", { class: "sc-intro-glow" }),
                h("div", { class: "sc-intro-mark" },
                    h("div", { class: "sc-intro-ring" }),
                    h("div", { class: "sc-intro-ring2" }),
                    h("div", { class: "sc-intro-emblem" }, svgIcon(ICON_CLOUD))),
                h("h1", { class: "sc-intro-title" }, "SKYCORD"),
                h("div", { class: "sc-intro-sub" }, "CLEAN · FAST · SIMPLE"),
                h("div", { class: "sc-intro-track" }, h("div", { class: "sc-intro-fill" })),
                h("div", { class: "sc-intro-hint" }, "Click or Esc to skip"));
            splash.addEventListener("click", finish);
            t1 = setTimeout(finish, 1450);
        }

        introActive = true;
        document.addEventListener("keydown", onKey, true);
        (document.body || document.documentElement).append(splash);
    }

    // ---------- Simple 1-Step First-Launch Setup ----------
    function openOnboarding(force) {
        if (!force && (SAFE_MODE || config.flags.onboarded)) return;
        if (!document.body) return;
        ensureStyle();
        for (const old of document.querySelectorAll(".sc-onboard-bg")) old.remove();

        const MODES = [
            { id: "light", name: "Light & Fast", desc: "Best for gaming or older PCs · Low RAM & Lite UI", perf: LOW_SPEC_HW ? "potato" : "gaming", bundle: "builtin-gaming" },
            { id: "balanced", name: "Balanced (Recommended)", desc: "Best everyday plugins & smooth default speed", perf: "balanced", bundle: "builtin-daily" },
            { id: "studio", name: "All-In Studio", desc: "Full power · Extra RAM, productivity & customization", perf: "max", bundle: "builtin-power" }
        ];
        let pick = LOW_SPEC_HW ? "light" : "balanced";

        const grid = h("div", { class: "sc-onboard-grid" });
        const renderModes = () => {
            grid.textContent = "";
            for (const m of MODES) {
                const b = h("button", { type: "button", class: "sc-onboard-opt" + (pick === m.id ? " on" : "") },
                    h("b", null, m.name),
                    h("small", null, m.desc));
                b.addEventListener("click", () => { pick = m.id; renderModes(); });
                grid.append(b);
            }
        };
        renderModes();

        const bg = h("div", { class: "sc-onboard-bg" });
        const onWizKey = e => {
            if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeWizard(true); }
        };
        const closeWizard = markDone => {
            document.removeEventListener("keydown", onWizKey, true);
            if (markDone) { config.flags.onboarded = true; save(); }
            bg.remove();
        };
        document.addEventListener("keydown", onWizKey, true);
        const mkWizBtn = (label, iconPath, fn, sec) => {
            const b = h("button", { type: "button", class: "sc-onboard-btn" + (sec ? " sec" : "") }, svgIcon(iconPath), h("span", null, label));
            b.addEventListener("click", fn);
            return b;
        };
        const launchBtn = mkWizBtn("Start Skycord", ICO.sparkles, () => {
            config.flags.onboarded = true;
            const m = MODES.find(x => x.id === pick) || MODES[1];
            const prof = BUILTIN_PROFILES.find(x => x.id === m.bundle);
            const pr = PERF_PRESETS.find(x => x.id === m.perf);
            if (prof) applyModProfile(Object.assign({}, prof, { perfPreset: null }));
            if (pr) {
                if (pr.lite) applyLiteMode(pr.lite);
                saveResourcesNow(pr.make(), true);
            }
            closeWizard(true);
            openPanel(0, "plugins");
            toast("Skycord is ready! Press Alt+K anytime to search.", "#4ade80", 3200);
        }, false);
        const skipBtn = mkWizBtn("Skip", ICO.close, () => closeWizard(true), true);

        const card = h("div", { class: "sc-onboard", role: "dialog", "aria-modal": "true" },
            h("div", { class: "sc-onboard-hero" },
                h("div", { class: "sc-onboard-logo" }, svgIcon(ICON_CLOUD)),
                h("div", null,
                    h("h2", null, "Welcome to Skycord"),
                    h("p", null, "Pick a mode to start — you can change anything later."))),
            grid,
            h("div", { class: "sc-onboard-keys" },
                h("span", null, h("kbd", { class: "sc-cmdk-kbd" }, "Alt+K"), "Search everything"),
                h("span", null, "Right-click the Cloud icon for Quick Tools")),
            h("div", { class: "sc-onboard-foot" }, skipBtn, launchBtn));
        bg.append(card);
        bg.addEventListener("mousedown", e => { if (e.target === bg) closeWizard(true); });
        document.body.append(bg);
    }

    function buildViewEl() {
        return (panelView === "status" || panelView === "credits") ? buildStatus() : panelView === "logs" ? buildLogs() : panelView === "themes" ? buildThemes()
            : panelView === "profile" ? buildCustomProfile() : panelView === "profiles" ? buildProfiles()
            : panelView === "performance" ? buildPerformance() : panelView === "updates" ? buildUpdates() : buildPanel();
    }

    // Warm shell & Plugins grid cache: makes reopening Skycord and switching back to Plugins instant (<1ms)
    // instead of recreating 700+ DOM nodes and 75 SVGs on every open.
    let cachedShell = null;   // { el, win, contentBox, xmas, lite }
    let cachedPlugins = null; // { page, key, sort }
    const pluginsCacheKey = () => listedPlugins().map(p => p.id + "@" + (p.version || "")).join("|")
        + "#" + Object.keys(loadErrors).join(",") + "#" + (SAFE_MODE || "") + "#" + (config.flags.seen ? 1 : 0);

    function invalidatePanelCache(onlyPlugins) {
        cachedPlugins = null;
        if (!onlyPlugins && cachedShell) {
            try {
                const sc = cachedShell.win.querySelector(".ig-stars");
                if (sc && sc.__stopStars) sc.__stopStars();
                const sn = cachedShell.win.querySelector(".ig-snow");
                if (sn && sn.__stopSnow) sn.__stopSnow();
            } catch { }
            cachedShell = null;
        }
    }

    function syncVisibleTiles(root) {
        if (!root) return;
        const favSet = getFavoritesSet();
        for (const tile of root.querySelectorAll(".sc-tile[data-pid]")) {
            const pid = tile.getAttribute("data-pid");
            const rec = plugins.get(pid);
            if (!rec) continue;
            const on = isEnabled(rec);
            const fav = favSet.has(pid);
            tile.classList.toggle("on", on);
            tile.classList.toggle("ok", rec.status === "ok");
            tile.classList.toggle("wait", rec.status === "waiting");
            tile.classList.toggle("bad", on && rec.status !== "ok" && rec.status !== "waiting");
            tile.setAttribute("data-fav", fav ? "1" : "0");
            tile.setAttribute("data-on", on ? "1" : "0");
            const star = tile.querySelector(".sc-tile-star");
            if (star) star.classList.toggle("on", fav);
            const dot = tile.querySelector(".sc-tile-dot");
            if (dot) dot.title = on ? (rec.status === "ok" ? "Running" : rec.status) : "Disabled";
        }
        if (typeof root.__syncPanel === "function") root.__syncPanel();
        updatePluginSummary();
    }

    function openPanel(left, view) {
        ensureStyle();
        const wasOpen = !!(panel && panel.isConnected);
        panelLeft = typeof left === "number" ? left : 0;
        if (view) panelView = view;
        const xmasNow = isXmasOn();
        const liteNow = isLiteMode();

        // Build or reuse the requested page (.fc-wrap)
        let page = null;
        let builtRoot = null;
        if (panelView === "plugins" && !activePluginId) {
            const k = pluginsCacheKey();
            if (cachedPlugins && cachedPlugins.key === k && cachedPlugins.sort === sortMode) {
                page = cachedPlugins.page;
            } else {
                builtRoot = buildPanel();
                page = builtRoot.querySelector(":scope > .fc-wrap");
                if (page) cachedPlugins = { page, key: k, sort: sortMode };
            }
        } else {
            builtRoot = buildViewEl();
            page = builtRoot.querySelector(":scope > .fc-wrap");
        }

        const shellValid = !!(cachedShell && cachedShell.xmas === xmasNow && cachedShell.lite === liteNow);
        if (shellValid && page) {
            panel = cachedShell.el;
            const contentBox = cachedShell.contentBox;
            if (contentBox.firstElementChild !== page) {
                contentBox.replaceChildren(page);
                contentBox.scrollTop = 0;
            }
            if (panelView === "plugins" && !activePluginId) syncVisibleTiles(page);
            const host = panelHost();
            const needAttach = panel.parentElement !== host;
            if (animateNext && !wasOpen) {
                panel.classList.remove("bc-anim");
                panel.classList.add("bc-anim");
            } else if (!animateNext) {
                panel.classList.remove("bc-anim");
            }
            if (needAttach) host.append(panel);
            positionPanel(!wasOpen || panelLeft > 0);
            requestRanksRefresh(false);
            updateSidebarCounts();
            markTabs();
            if (cachedShell.win.__resumeCanvases) cachedShell.win.__resumeCanvases(wasOpen ? 0 : 210);
            animateNext = true;
            return;
        }

        // First open or shell settings (xmas/lite) changed: build shell once and cache it
        closePanel(true);
        invalidatePanelCache(false);
        if (!builtRoot) {
            builtRoot = buildViewEl();
            page = builtRoot.querySelector(":scope > .fc-wrap");
            if (panelView === "plugins" && !activePluginId && page) {
                cachedPlugins = { page, key: pluginsCacheKey(), sort: sortMode };
            }
        }
        panel = builtRoot;
        if (page) {
            const close = panel.querySelector(":scope > .fc-close");
            const win = igWindow(page, close);
            panel.append(win);
            cachedShell = { el: panel, win, contentBox: win.querySelector(".ig-content"), xmas: xmasNow, lite: liteNow };
        }
        if (animateNext) panel.classList.add("bc-anim");
        animateNext = true;
        panelHost().append(panel);   // inside Discord's settings view, so its focus-trap doesn't steal focus from our inputs
        markTabs();
        positionPanel(true);
        if (panelLeft > 0) requestAnimationFrame(() => { if (panel) positionPanel(true); });
        if (cachedShell && cachedShell.win.__resumeCanvases) cachedShell.win.__resumeCanvases(220);
    }

    function closePanel(keepTab) {
        closeActiveDropdown();
        closeQuickTools();
        lastPosSig = "";
        if (panel) {
            try {
                const win = panel.querySelector(".ig-window");
                if (win && win.__pauseCanvases) win.__pauseCanvases();
            } catch { }
            panel.classList.remove("bc-anim");
            panel.remove();
            panel = null;
        }
        if (!keepTab) markTabs();
    }

    // The panel is rebuilt whenever a plugin's status changes (constant during startup). Rebuilding while
    // you're typing destroys the field mid-keystroke, which made every text box in the panel unusable.
    // So: if any text field in the panel is focused, DON'T rebuild now — wait until you click away.
    let deferRefresh = false, blurHooked = false;
    function refreshPanel() {
        if (!panel) return;
        const act = document.activeElement;
        if (act && panel.contains(act) && act.matches && act.matches('input, textarea, [contenteditable="true"]')) {
            deferRefresh = true;
            if (!blurHooked) {
                blurHooked = true;
                act.addEventListener("blur", () => { blurHooked = false; if (deferRefresh) { deferRefresh = false; refreshPanel(); } }, { once: true });
            }
            return;
        }
        deferRefresh = false;
        const left = panelLeft;
        const sc = el => el && (el.querySelector(".ig-content") || el);
        const scroll = sc(panel).scrollTop;
        animateNext = false;
        openPanel(left);
        sc(panel).scrollTop = scroll;
    }

    // ---------- settings sidebar tab ----------
    function commonAncestor(a, b) {
        const seen = new Set();
        for (let n = a; n; n = n.parentElement) seen.add(n);
        for (let n = b; n; n = n.parentElement) if (seen.has(n)) return n;
        return null;
    }

    function finish(container, tabs, mode) {
        const usable = tabs.filter(t => !/danger/i.test(t.className));
        if (!usable.length) return null;
        const last = usable[usable.length - 1];
        const template = usable.find(t => t.getAttribute("aria-selected") !== "true") || last;
        return { container, tabs, anchor: last, template, mode };
    }

    function isUserSettingsContainer(container) {
        if (!container) return false;
        const root = container.closest('[class*="standardSidebarView"], [class*="layers_"] > [class*="layer_"], [role="dialog"]') || container;
        // Reject Server Settings and Channel Settings sidebars
        if (root.querySelector('[data-list-item-id*="DELETE_GUILD"], [data-list-item-id*="DELETE_CHANNEL"], [data-list-item-id*="GUILD_SETTINGS"], [data-list-item-id*="CHANNEL_SETTINGS"], [data-list-item-id*="GUILD_ROLES"], [data-list-item-id*="AUDIT_LOG"]')) return false;
        const dest = container.querySelector('[class*="destructive"], [class*="danger"]');
        if (dest && /\b(delete\s+(server|channel|category|thread)|usuń\s+(serwer|kanał|kategorię|wątek)|leave\s+server|opuść\s+serwer)\b/i.test(dest.textContent || "")) return false;
        return true;
    }

    // Strategy 1: elements with role="tab"
    function findByRole() {
        const tabs = [...document.querySelectorAll('[role="tab"]')].filter(t => !t.hasAttribute("data-skycord-tab"));
        if (tabs.length < 8) return null;
        const list = tabs[0].closest('[role="tablist"]');
        const container = list && list.querySelectorAll('[role="tab"]').length >= 8
            ? list : commonAncestor(tabs[0], tabs[tabs.length - 1]);
        return (container && isUserSettingsContainer(container)) ? finish(container, tabs, "role=tab") : null;
    }

    // Strategy 2: elements with a data-list-item-id that looks like a settings item
    function findByListItemId() {
        const groups = new Map();
        for (const e of document.querySelectorAll("[data-list-item-id]")) {
            if (e.hasAttribute("data-skycord-tab")) continue;
            if (!/sidebar|settings/i.test(e.getAttribute("data-list-item-id") || "")) continue;
            const p = e.parentElement;
            if (!p) continue;
            if (!groups.has(p)) groups.set(p, []);
            groups.get(p).push(e);
        }
        for (const [p, list] of groups) if (list.length >= 8 && isUserSettingsContainer(p)) return finish(p, list, "data-list-item-id");
        return null;
    }

    // Strategy 3: find the "Log Out" entry inside an open Discord Settings layer ONLY (never walks all of document.body)
    let lastC = 0, cacheC = null, diagLogged = false;
    function findByLogout() {
        if (cacheC && cacheC.container.isConnected) return cacheC;
        cacheC = null;
        const now = Date.now();
        if (now - lastC < 2000 || !document.body) return null;
        const root = document.querySelector('[class*="standardSidebarView"], [class*="layers_"] > [class*="layer_"]:nth-child(n+2), [aria-label*="Settings" i][role="dialog"]');
        if (!root) return null;
        lastC = now;
        const re = /^(log out|wyloguj się|wyloguj)$/i;
        const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let node, hit = null;
        while ((node = w.nextNode())) {
            const v = node.nodeValue;
            if (v && v.length < 20 && re.test(v.trim())) { hit = node.parentElement; break; }
        }
        if (!hit) return null;
        let item = hit, depth = 0;
        while (item.parentElement && item.parentElement.children.length < 8 && depth++ < 12) item = item.parentElement;
        const container = item.parentElement;
        const kids = container ? [...container.children].filter(c => !c.hasAttribute("data-skycord-tab") && c.textContent.trim()) : [];
        if (!container || kids.length < 5) {
            if (!diagLogged) {
                diagLogged = true;
                const chain = [];
                for (let n = hit, i = 0; n && i < 8; n = n.parentElement, i++) {
                    chain.push(n.tagName.toLowerCase() + "[role=" + (n.getAttribute("role") || "") + ",kids=" + n.children.length + ",class=" + String(n.className).slice(0, 40) + "]");
                }
                log("diag: Log Out found but sidebar not recognized: " + chain.join(" < "));
            }
            return null;
        }
        let anchor = item.previousElementSibling;
        while (anchor && !anchor.textContent.trim()) anchor = anchor.previousElementSibling;
        if (!anchor) return null;
        let template = anchor;
        if (template.getAttribute("aria-selected") === "true") {
            template = kids.find(k => k !== item && k.getAttribute("aria-selected") !== "true" && !/danger/i.test(k.className)) || anchor;
        }
        cacheC = { container, tabs: kids, anchor, template, mode: "logout" };
        return cacheC;
    }

    function findSettingsSidebar() {
        return findNavSections() || findByRole() || findByListItemId() || findByLogout();
    }

    // Current Discord layout: nav.navScroller > ul.sublist > li.section > [header, ul.sectionList > li.itemContainer > div[role=link].item]
    function findNavSections() {
        const nav = document.querySelector('[class*="navScroller"]');
        if (!nav || !nav.querySelector('[class*="destructive"]') || !isUserSettingsContainer(nav)) return null;
        const sublist = nav.querySelector('ul[class*="sublist"]');
        if (!sublist) return null;
        const sections = [...sublist.children].filter(c => c.tagName === "LI");
        if (sections.length < 3) return null;
        return { container: nav, sublist, sections, mode: "nav-sections" };
    }

    function sidebarEdge() {
        const sb = findSettingsSidebar();
        return sb ? Math.round((sb.container.closest('[class*="sidebar"]') || sb.container).getBoundingClientRect().right) : 0;
    }

    function swapIcon(root, iconPath) {
        const svg = root.querySelector("svg");
        if (!svg) return;
        const ns = "http://www.w3.org/2000/svg";
        const icon = document.createElementNS(ns, "svg");
        icon.setAttribute("viewBox", "0 0 24 24");
        icon.setAttribute("width", svg.getAttribute("width") || "24");
        icon.setAttribute("height", svg.getAttribute("height") || "24");
        if (svg.getAttribute("class")) icon.setAttribute("class", svg.getAttribute("class"));
        const path = document.createElementNS(ns, "path");
        path.setAttribute("fill", "currentColor");
        path.setAttribute("d", iconPath);
        icon.append(path);
        svg.replaceWith(icon);
    }

    // Adds a "Billing"-style section: clone a real section (header + items), fill it with our two items,
    // and put it just above the section that holds "Log Out".
    function placeNavSection(nav) {
        const { sublist, sections } = nav;
        const itemsOf = sec => [...sec.querySelectorAll('li[class*="itemContainer"]')];
        const headerOf = sec => [...sec.children].find(c => c.tagName !== "UL");
        const listOf = sec => [...sec.children].find(c => c.tagName === "UL");
        const plain = li => {
            const l = li.querySelector('[role="link"]');
            return !!l && !/destructive/i.test(l.className) && !l.querySelector('[class*="badge"], [class*="pill"]');
        };

        const headed = sections.filter(sec => !sec.hasAttribute("data-skycord-sec") && headerOf(sec) && headerOf(sec).textContent.trim() && listOf(sec) && itemsOf(sec).length >= 2);
        const secTpl = headed.find(sec => /^(billing|rozliczenia)$/i.test(headerOf(sec).textContent.trim())) || headed[0];
        if (!secTpl) return false;
        const itemTpl = itemsOf(secTpl).find(plain) || sections.flatMap(itemsOf).find(plain);
        if (!itemTpl) return false;

        document.querySelectorAll("[data-skycord-sec]").forEach(e => e.remove());
        const sec = secTpl.cloneNode(true);
        sec.removeAttribute("id");
        sec.setAttribute("data-skycord-sec", "section");
        setLabel(headerOf(sec), "Skycord");
        const ul = listOf(sec);
        ul.replaceChildren();

        const mk = (view, label, iconPath) => {
            const li = itemTpl.cloneNode(true);
            li.removeAttribute("id");
            const link = li.querySelector('[role="link"]');
            for (const a of ["id", "data-list-item-id", "aria-selected", "aria-controls", "href", "aria-label", "aria-current"]) link.removeAttribute(a);
            link.className = link.className.split(/\s+/).filter(c => c && !/selected|destructive/i.test(c)).join(" ");
            link.setAttribute("data-skycord-tab", view);
            swapIcon(link, iconPath);
            setLabel(link, label);
            link.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); openPanel(sidebarEdge(), view); });
            ourTabs[view] = link;
            tabOrigClass[view] = link.className;
            return li;
        };
        ul.append(
            mk("plugins", "Plugins", ICON_PLUGINS),
            mk("profiles", "Profiles", ICON_PROFILES),
            mk("profile", "Custom Profile", ICON_PROFILE),
            mk("themes", "Themes", ICON_THEMES),
            mk("performance", "Performance", ICON_PERF),
            mk("logs", "Logs", ICON_LOGS),
            mk("status", "System", ICON_STATUS)
        );

        const logoutSec = sections.find(c => c.querySelector('[class*="destructive"]')) || null;
        sublist.insertBefore(sec, logoutSec);
        return true;
    }

    const ICON_PLUGINS = "M20.5 11H19V7a2 2 0 0 0-2-2h-4V3.5a2.5 2.5 0 0 0-5 0V5H4a2 2 0 0 0-2 2v3.8h1.5a2.7 2.7 0 0 1 0 5.4H2V20a2 2 0 0 0 2 2h3.8v-1.5a2.7 2.7 0 0 1 5.4 0V22H17a2 2 0 0 0 2-2v-4h1.5a2.5 2.5 0 0 0 0-5z";
    const ICON_PROFILE = "M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z";
    const ICON_THEMES = "M12 3a9 9 0 0 0 0 18c.83 0 1.5-.67 1.5-1.5 0-.39-.15-.74-.39-1.01-.23-.26-.38-.61-.38-.99 0-.83.67-1.5 1.5-1.5H16a5 5 0 0 0 5-5c0-4.42-4.03-8-9-8zm-5.5 9a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zm3-4a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zm5 0a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zm3 4a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3z";
    const ICON_LOGS = "M3 13h2v-2H3v2zm0 4h2v-2H3v2zm0-8h2V7H3v2zm4 4h14v-2H7v2zm0 4h14v-2H7v2zM7 7v2h14V7H7z";

    // replace the visible label of a cloned sidebar element
    function setLabel(clone, text) {
        const walker = document.createTreeWalker(clone, NodeFilter.SHOW_TEXT);
        const texts = [];
        while (walker.nextNode()) if (walker.currentNode.nodeValue.trim()) texts.push(walker.currentNode);
        if (texts.length) texts.forEach((n, i) => { n.nodeValue = i === 0 ? text : ""; });
        else clone.append(text);
    }

    function makeTab(template, view, label, iconPath) {
        const clone = template.cloneNode(true);
        for (const a of ["id", "data-list-item-id", "aria-selected", "aria-controls", "href", "aria-label"]) clone.removeAttribute(a);
        clone.setAttribute("data-skycord-tab", view);
        clone.setAttribute("aria-selected", "false");
        // swap the icon for our own
        const svg = clone.querySelector("svg");
        if (svg) {
            const ns = "http://www.w3.org/2000/svg";
            const icon = document.createElementNS(ns, "svg");
            icon.setAttribute("viewBox", "0 0 24 24");
            icon.setAttribute("width", svg.getAttribute("width") || "24");
            icon.setAttribute("height", svg.getAttribute("height") || "24");
            if (svg.getAttribute("class")) icon.setAttribute("class", svg.getAttribute("class"));
            const path = document.createElementNS(ns, "path");
            path.setAttribute("fill", "currentColor");
            path.setAttribute("d", iconPath);
            icon.append(path);
            svg.replaceWith(icon);
        }
        setLabel(clone, label);
        clone.addEventListener("click", e => {
            e.preventDefault();
            e.stopPropagation();
            const sidebar = findSettingsSidebar();
            const edge = sidebar ? (sidebar.container.closest('[class*="sidebar"]') || sidebar.container).getBoundingClientRect().right : 0;
            openPanel(Math.round(edge), view);
        });
        return clone;
    }

    // section header ("Billing"-style): clone an existing one, else draw a plain one
    function makeHeader(container, text) {
        const cands = [...container.querySelectorAll('[role="heading"], [class*="header"], [class*="Header"]')].filter(e =>
            !e.closest("[data-skycord-sec]") && !e.closest('[role="tab"]') && !e.querySelector('[role="tab"]') &&
            e.textContent.trim() && e.textContent.trim().length < 40 && e.children.length <= 3);
        const tpl = cands[0];
        let el;
        if (tpl) { el = tpl.cloneNode(true); el.removeAttribute("id"); setLabel(el, text); }
        else {
            el = h("div", { style: "padding:6px 10px;font-size:12px;font-weight:700;color:var(--channels-default,#949ba4);user-select:none" }, text);
        }
        el.setAttribute("data-skycord-sec", "header");
        return el;
    }

    function makeSeparator(container) {
        const tpl = container.querySelector('[role="separator"]');
        const el = tpl ? tpl.cloneNode(true) :
            h("div", { style: "height:1px;margin:8px 10px;background:var(--background-modifier-accent,rgba(128,128,128,.3))" });
        el.removeAttribute("id");
        el.setAttribute("data-skycord-sec", "sep");
        return el;
    }

    let tabLogged = false;
    let sidebarEl = null;
    let sidebarDiag = false;
    function ensureTab() {
        if (INFO.mobile) return;
        if (ourTabs.plugins && ourTabs.plugins.isConnected) return;
        // Fast O(1) bailout when Discord Settings is closed (avoids full DOM scans while chatting)
        if (!document.querySelector('[class*="navScroller"], [class*="standardSidebarView"], [class*="layers_"] > [class*="layer_"]:nth-child(n+2), [aria-label*="Settings" i][role="dialog"]')) {
            sidebarEl = null;
            if (panel && panelLeft > 0) closePanel();
            return;
        }
        const nav = findNavSections();
        if (nav) {
            sidebarEl = nav.container;
            if (nav.container.querySelector("[data-skycord-tab]")) return;
            ensureStyle();
            if (placeNavSection(nav)) { if (!tabLogged) { tabLogged = true; log("settings section added (found via nav-sections)"); } }
            else if (!sidebarDiag) { sidebarDiag = true; log("diag: settings nav found but no section/item template (sections=" + nav.sections.length + ")"); }
            return;
        }
        const found = findByRole() || findByListItemId() || findByLogout();
        if (!found) {
            sidebarEl = null;
            if (panel && panelLeft > 0) closePanel();
            return;
        }
        sidebarEl = found.container;
        if (found.container.querySelector("[data-skycord-tab]")) return;
        ensureStyle();
        document.querySelectorAll("[data-skycord-sec]").forEach(e => e.remove());
        const parent = found.anchor.parentElement;
        const ref = found.anchor.nextSibling;
        ourTabs.plugins = makeTab(found.template, "plugins", "Plugins", ICON_PLUGINS);
        ourTabs.profiles = makeTab(found.template, "profiles", "Profiles", ICON_PROFILES);
        ourTabs.profile = makeTab(found.template, "profile", "Custom Profile", ICON_PROFILE);
        ourTabs.themes = makeTab(found.template, "themes", "Themes", ICON_THEMES);
        ourTabs.performance = makeTab(found.template, "performance", "Performance", ICON_PERF);
        ourTabs.logs = makeTab(found.template, "logs", "Logs", ICON_LOGS);
        ourTabs.status = makeTab(found.template, "status", "System", ICON_STATUS);
        for (const v of ["plugins", "profiles", "profile", "themes", "performance", "logs", "status"]) tabOrigClass[v] = ourTabs[v].className;
        for (const el of [makeSeparator(found.container), makeHeader(found.container, "Skycord"), ourTabs.plugins, ourTabs.profiles, ourTabs.profile, ourTabs.themes, ourTabs.performance, ourTabs.logs, ourTabs.status]) {
            parent.insertBefore(el, ref);
        }
        if (!tabLogged) { tabLogged = true; log("settings section added (found via " + found.mode + ")"); }
    }

    // ---------- entry points ----------
    function togglePanel() { if (panel) closePanel(); else openPanel(0, "plugins"); }

    function toast(msg, color, ms) {
        if (!document.body) return;
        ensureStyle();
        const bar = color === "#4e5058" ? "#71717a" : (color || "#ffffff");
        const t = h("div", { class: "skycord-toast" }, msg);
        t.style.cssText = "position:fixed;right:20px;bottom:20px;z-index:100000;padding:11px 16px 13px;max-width:min(400px,90vw);" +
            "border-radius:12px;background:rgba(15,15,19,.96);border:1px solid rgba(255,255,255,.14);" +
            "box-shadow:0 14px 36px rgba(0,0,0,.6),inset 0 -2px 0 " + bar + ";color:#ffffff;" +
            "font:600 12.5px var(--ig-font,sans-serif);pointer-events:none";
        document.querySelectorAll(".skycord-toast").forEach(o => o.remove());
        document.body.append(t);
        setTimeout(() => t.remove(), ms || (color ? 2500 : 6000));
    }

    function ensureTopbarPluginsBtn() {
        const isTopVisible = el => {
            if (!el || !el.isConnected) return false;
            const r = el.getBoundingClientRect();
            return r.width >= 12 && r.height >= 12 && r.top >= -4 && r.top < 72 && r.right > 0 && r.left < window.innerWidth;
        };
        const existing = document.getElementById("bc-topbar-plugins-btn");
        if (existing && isTopVisible(existing) && !existing.classList.contains("sc-fixed")) {
            existing.classList.toggle("on", !!(panel && panel.isConnected));
            return;
        }

        // Priority 1: visible Inbox / Recents icon in the top bar
        let anchor = null;
        for (const el of document.querySelectorAll('[aria-label="Inbox"], [aria-label="Odebrane"], [aria-label*="Inbox" i], [aria-label*="Skrzynk" i], [class*="recentsIcon"]')) {
            if (isTopVisible(el)) { anchor = el; break; }
        }

        // Priority 2: visible top-right titleBar / trailing bar (insert before first icon button or before Minimize)
        if (!anchor) {
            const bars = [...document.querySelectorAll('[class*="bar_"] [class*="trailing_"], [class*="titleBar_"], [class*="typeWindows_"], [class*="trailing_"]')]
                .filter(el => {
                    const r = el.getBoundingClientRect();
                    return r.width >= 40 && r.height >= 16 && r.top >= -4 && r.top < 68 && r.right > window.innerWidth - 420;
                })
                .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
            for (const bar of bars) {
                const btns = [...bar.querySelectorAll('button, [role="button"], a[href]')].filter(el => el.id !== "bc-topbar-plugins-btn" && isTopVisible(el));
                if (!btns.length) continue;
                const nonWin = btns.find(el => {
                    const al = (el.getAttribute("aria-label") || "").toLowerCase();
                    return !/\b(minimi|maximi|close|zamknij|minimalizuj|maksymalizuj)\b/.test(al) && !!el.querySelector("svg");
                });
                anchor = nonWin || btns[0];
                if (anchor) break;
            }
        }

        if (anchor) {
            while (anchor.parentElement && anchor.parentElement.children.length === 1 && anchor.parentElement !== document.body) {
                anchor = anchor.parentElement;
            }
        }
        const host = anchor && anchor.parentElement;

        // If we already mounted a fixed fallback and still found no real topbar host, keep it
        if (!host && existing && existing.isConnected && existing.classList.contains("sc-fixed")) {
            existing.classList.toggle("on", !!(panel && panel.isConnected));
            return;
        }
        if (existing) existing.remove();

        ensureStyle();
        const b = document.createElement("button");
        b.id = "bc-topbar-plugins-btn";
        b.type = "button";
        b.title = "Skycord · Left-click: Open · Right-click: Quick Tools";
        b.setAttribute("aria-label", "Skycord");
        b.append(svgIcon(ICON_CLOUD));
        b.classList.toggle("on", !!(panel && panel.isConnected));
        b.addEventListener("click", e => {
            e.preventDefault();
            e.stopPropagation();
            closeQuickTools();
            if (panel && panel.isConnected && panelView === "plugins") { closePanel(); return; }
            animateNext = true;
            openPanel(0, "plugins");
        });
        b.addEventListener("contextmenu", e => {
            e.preventDefault();
            e.stopPropagation();
            openQuickTools(b);
        });
        if (host && anchor) {
            host.insertBefore(b, anchor);
        } else if (document.body) {
            // Priority 3 failsafe: always visible in top-right next to window controls
            b.classList.add("sc-fixed");
            document.body.append(b);
        }
    }

    function tick() {
        if (document.hidden) return;
        try { syncGlobalXmas(); } catch { }
        try { ensureTopbarPluginsBtn(); } catch { }
        try { ensureTab(); } catch { }
        // if Discord re-rendered the settings view and dropped our panel, put it back
        try { if (panel && !panel.isConnected) { panelHost().append(panel); markTabs(); positionPanel(true); } } catch { }
    }

    try { addDomWatcher(tick, { throttle: 1500 }, "core-ui"); } catch { }

    // clicking another settings entry, pressing Esc, or resizing
    document.addEventListener("click", e => {
        if (!panel) return;
        const t = e.target;
        if (!t || !t.closest || t.closest("#skycord-panel") || t.closest(".sc-dd-menu") || t.closest(".sc-qt-menu") || t.closest("[data-skycord-tab]") || t.closest("#bc-topbar-plugins-btn")) return;
        if (t.closest('[role="tab"]') || (panelLeft > 0 && sidebarEl && sidebarEl.contains(t)) || (panelLeft === 0 && t.closest('[aria-label*="Settings" i], [aria-label*="Ustawienia" i]'))) closePanel();
    }, true);
    document.addEventListener("keydown", e => {
        // Global Spotlight Command Palette hotkey anywhere in Discord: Alt+K or Ctrl+Shift+P
        if (!e.repeat && ((e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key.toLowerCase() === "k")
            || ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === "p"))) {
            e.preventDefault(); e.stopPropagation();
            openCommandPalette();
            return;
        }
        if (cmdkEl) return;
        if (!panel) return;
        if (e.key === "Escape") {
            if (qtMenuEl) {
                e.stopPropagation(); e.preventDefault();
                closeQuickTools();
                return;
            }
            if (activeDropdown) {
                e.stopPropagation(); e.preventDefault();
                closeActiveDropdown();
                return;
            }
            const openDd = panel.querySelector(".bl-srv-dd.open");
            if (openDd) {
                e.stopPropagation(); e.preventDefault();
                openDd.classList.remove("open");
                const b = openDd.querySelector(".bl-srv-btn");
                if (b) b.setAttribute("aria-expanded", "false");
                return;
            }
            if (panelView === "plugins" && activePluginId) {
                e.stopPropagation(); e.preventDefault();
                activePluginId = null;
                animateNext = false;
                openPanel(panelLeft, "plugins");
                return;
            }
            e.stopPropagation(); e.preventDefault(); closePanel(); return;
        }
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "k") {
            e.preventDefault(); e.stopPropagation();
            openCommandPalette();
            return;
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
            if (panelView !== "plugins" || activePluginId) {
                e.preventDefault(); e.stopPropagation();
                activePluginId = null;
                animateNext = false;
                openPanel(panelLeft, "plugins");
                setTimeout(() => { const s = panel && panel.querySelector(".fc-search"); if (s) { s.focus(); s.select(); } }, 30);
                return;
            }
            const search = panel.querySelector(".fc-search");
            if (search) { e.preventDefault(); e.stopPropagation(); search.focus(); search.select(); }
        }
    }, true);
    window.addEventListener("resize", () => { cachedTopbarPx = -1; if (panel) positionPanel(true); }, { passive: true });

    // ---------- public API ----------
    window.Skycord = {
        definePlugin,
        config: () => config,
        plugins: () => [...plugins.values()].map(p => ({ id: p.id, name: p.name, file: p.file, enabled: isEnabled(p), status: p.status })),
        status: () => Object.fromEntries([...plugins.values()].map(p => [p.id, p.status])),
        enable(id, value = true) { const p = plugins.get(id); if (p) { setEnabled(p, value); refreshPanel(); } return !!p; },
        open: (view = "plugins") => openPanel(0, view || "plugins"),
        close: () => closePanel(),
        openLinkMobile: () => openLinkMobileModal(),
        openPluginModal(id) {
            const p = plugins.get(id);
            if (!p) return false;
            if (!isEnabled(p)) { setEnabled(p, true); refreshPanel(); }
            if (p.def && typeof p.def.__openModal === "function") { p.def.__openModal(); return true; }
            return false;
        },
        togglePluginRpc() {
            const p = plugins.get("rich-presence");
            if (p && p.def && typeof p.def.__toggleRpc === "function") { p.def.__toggleRpc(); return true; }
            return false;
        },
        sendComposerMessage(channelId, text) {
            try {
                const ma = findByProps(["sendMessage", "editMessage"], "sendMessage");
                if (ma && typeof ma.sendMessage === "function" && /^\d{15,22}$/.test(String(channelId || ""))) {
                    ma.sendMessage(String(channelId), {
                        content: String(text || ""),
                        tts: false,
                        invalidEmojis: [],
                        validNonShortcutEmojis: []
                    }, undefined, {});
                    try {
                        const da = findByProps(["clearDraft"], "clearDraft");
                        if (da && typeof da.clearDraft === "function") da.clearDraft(String(channelId), 0);
                    } catch { }
                    return true;
                }
            } catch { }
            return false;
        },
        openProfiles: () => openPanel(0, "profiles"),
        openProfile: () => openPanel(0, "profile"),
        openPerformance: () => openPanel(0, "performance"),
        openCommandPalette: () => openCommandPalette(),
        openOnboarding: () => openOnboarding(true),
        playIntro: () => playSkycordIntro(true, false),
        showWhatsNew: () => playSkycordIntro(true, true),
        openLogs: (view = "logs") => openPanel(0, view),
        openThemes: () => openPanel(0, "themes"),
        isCancelled: id => cancelledNonces.has(String(id)),
        themes: () => themeState.list.map(t => ({ id: t.id, name: t.name, on: config.themes.includes(t.id) })),
        setTheme: (id, value = true) => setThemeOn(id, value),
        rescan: () => log("cmd:rescan"),
        // used by loader.js:
        __file: null,
        __pluginError(file, err) {
            const msg = String(err && err.message || err);
            loadErrors[file] = msg;
            log("plugin file " + file + " failed: " + msg);
        },
        __finishScan(files, dir) {
            if (dir) pluginsDir = dir;
            for (const rec of [...plugins.values()]) {
                if (!files.includes(rec.file)) {
                    stopPlugin(rec);
                    plugins.delete(rec.id);
                    log("plugin removed: " + rec.name);
                }
            }
            for (const f of Object.keys(loadErrors)) if (!files.includes(f)) delete loadErrors[f];
            if (!toasted) {
                toasted = true;
                if (SAFE_MODE) toast(SAFE_MODE === "crash" ? "Skycord safe mode: Discord didn't start properly 3 times, so plugins and themes are off. Click the Cloud icon > System"
                    : "Skycord safe mode: plugins and themes are off. Click the Cloud icon > System", "#e8c478", 9000);
                else {
                    if (!config.flags.onboarded) runAfterIntro(() => openOnboarding(false), 260);
                    else runAfterIntro(() => showLaunchIsland(listedPlugins().length), 200);
                    // the start counts as good once the plugins ran for 20 s without freezing Discord
                    setTimeout(() => log("cmd:boot-ok"), 20000);
                }
            }
            log("scan finished: " + plugins.size + " plugin(s) detected, " + Object.keys(loadErrors).length + " load error(s)");
            invalidatePanelCache(true);
            if ([...plugins.values()].some(rec => isEnabled(rec) && rec.status !== "ok")) ensureRetryLoop(true);
            logChanges();
            lastSig = sig();
            refreshPanel();
        }
    };
    window.skycord = window.Skycord;
    try { playSkycordIntro(false); } catch { }

    // ---------- wait for Discord, then start plugins that need its modules (retrying until each one works) ----------
    let tries = 0;
    const MAX_TRIES = 720; // 720 x 0.5s = 6 minutes
    const READY_LOADED = 1000; // wait until Discord's main runtime has actually RUN this many modules (not just defined them)

    // Time-sliced startup so enabling 40+ plugins never freezes Discord on weak CPUs
    let startQueue = null, startSlicing = false, retryTimer = 0;
    function pumpStartQueue() {
        if (!startQueue || !startQueue.length) {
            startSlicing = false;
            logChanges();
            refreshIfChanged();
            return;
        }
        startSlicing = true;
        const t0 = performance.now();
        while (startQueue.length && (performance.now() - t0) < 8) {
            const rec = startQueue.shift();
            if (rec && isEnabled(rec) && rec.status !== "ok") tryStart(rec);
        }
        if (startQueue.length) setTimeout(pumpStartQueue, 16);
        else {
            startSlicing = false;
            logChanges();
            refreshIfChanged();
        }
    }

    function stopRetryLoop() {
        if (retryTimer) { clearInterval(retryTimer); retryTimer = 0; }
    }
    function retryTick() {
        tries++;
        try {
            if (!req) {
                const r = getRequire();
                const loadedNow = r && r.c ? Object.keys(r.c).length : 0;
                if (!r || !r.m || Object.keys(r.m).length < 5000 || (loadedNow < READY_LOADED && tries < 240)) {
                    if (tries >= MAX_TRIES) { stopRetryLoop(); log("gave up waiting for Discord's modules"); }
                    return;
                }
                req = r;
                indexStores(true);
                try { window.dispatchEvent(new CustomEvent("skycord-state")); } catch { }
                log("webpack ready (" + Object.keys(req.m).length + " modules defined, " + Object.keys(req.c || {}).length + " loaded, " +
                    (req.__bcRuntimes || 1) + " runtimes, " + storeIndex.size + " stores, dispatcher " + (getFluxMain() ? "found" : "NOT found") + ")");
            }
            if (!startSlicing) {
                const due = [...plugins.values()].filter(rec => isEnabled(rec) && rec.status !== "ok");
                if (due.length) {
                    startQueue = due;
                    pumpStartQueue();
                } else {
                    stopRetryLoop();
                    logSummary();
                    return;
                }
            }
            if (tries >= MAX_TRIES) {
                stopRetryLoop();
                logSummary();
            }
        } catch (e) {
            if (tries >= MAX_TRIES) { stopRetryLoop(); log("gave up:", String(e && e.message || e)); }
        }
    }
    function ensureRetryLoop(resetTries) {
        if (resetTries) tries = 0;
        if (retryTimer) return;
        retryTimer = setInterval(retryTick, 550);
    }
    ensureRetryLoop(false);

    // ---------- rank badges (built into the core; data comes from the loader via window.__skycordRanks,
    // kept in sync with the ranks server). A badge shows ONLY next to people who actually use Skycord
    // (each client self-registers via /seen; window.__skycordRanks.skycord is the active set). Skycord
    // users with a rank show their rank; the rest show a generic "Skycord" badge. No admin code here. ----------
    (function startRanksBadges() {
        const DEF = { owner: { label: "OWNER", color: "#f0888a", glow: true }, dev: { label: "DEV", color: "#f2a9bc", glow: true }, admin: { label: "ADMIN", color: "#e8c478", glow: true }, premium: { label: "PREMIUM", color: "#b69cf0", glow: true }, supporter: { label: "SUPPORTER", color: "#80d09c", glow: false }, member: { label: "MEMBER", color: "#9dbfea", glow: false } };
        const GENERIC = { label: "Skycord", color: "#9dbfea", glow: false };
        const reg = () => { const d = (window.__skycordRanks) || {}; return { ranks: Object.assign({}, DEF, d.ranks || {}), users: d.users || {} }; };
        const myId = () => { try { const US = getStore("UserStore"); const me = US && US.getCurrentUser && US.getCurrentUser(); return (me && me.id) || null; } catch { return null; } };
        let beeSrc = null, beeSet = new Set();
        const skycordUsers = () => {
            const d = (window.__skycordRanks) || {}; const arr = Array.isArray(d.skycord) ? d.skycord : (Array.isArray(d.beecord) ? d.beecord : []);
            if (arr !== beeSrc) { beeSrc = arr; beeSet = new Set(arr); }
            const id = myId(); if (id) beeSet.add(id);   // you obviously use Skycord — show your own badge right away
            return beeSet;
        };
        try {
            const st = document.createElement("style"); st.setAttribute("data-skycord", "ranks");
            st.textContent = ".bc-rank-badge{display:inline-flex;flex:none;align-items:center;margin-left:6px;padding:0 6px;height:15px;border-radius:5px;vertical-align:middle;font:800 9.5px/15px var(--ig-font,ui-monospace,monospace);letter-spacing:.04em;white-space:nowrap;text-shadow:none;position:relative;top:-1px;color:var(--rc,#9dbfea);background:color-mix(in srgb,var(--rc,#9dbfea) 15%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--rc,#9dbfea) 45%,transparent)}.bc-rank-badge.bc-glow{box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--rc) 55%,transparent),0 0 7px color-mix(in srgb,var(--rc) 38%,transparent)}[class*='repliedMessage_'] .bc-rank-badge{margin-right:5px}";
            (document.head || document.documentElement).append(st);
        } catch { }

        // presence: tell the server this account uses Skycord (so its badge shows for others). Retry until
        // Discord's stores are ready, re-report immediately on account switch, and keep it fresh every 10m.
        let lastSeenUid = "";
        let lastSeenAt = 0;
        const reportSeen = force => {
            try {
                const US = getStore("UserStore"); const me = US && US.getCurrentUser && US.getCurrentUser();
                if (me && me.id) {
                    const uid = String(me.id);
                    const now = Date.now();
                    if (!force && uid === lastSeenUid && (now - lastSeenAt) < 9 * 60 * 1000) return;
                    const flagsOff = (config && config.enabled && config.enabled["chat-flags"] === false)
                        || (config && config.settings && config.settings["chat-flags"] && config.settings["chat-flags"].shareMyFlag === false);
                    const p = { userId: uid, username: me.username || null, globalName: me.globalName || null, avatar: me.avatar || null, shareCountry: !flagsOff };
                    emitIpc("cmd:ranks:seen:" + JSON.stringify(p));
                    lastSeenUid = uid;
                    lastSeenAt = now;
                }
            } catch { }
        };
        const kick = setInterval(() => {
            reportSeen(false);
            if (lastSeenUid) clearInterval(kick);
        }, 4000);
        setInterval(() => reportSeen(false), 15000);
        setInterval(() => reportSeen(true), 10 * 60 * 1000);

        let MS = null, SC = null;
        const authorId = el => {
            try {
                const rep = el.closest && el.closest('[class*="repliedMessage_"], [class*="threadMessageAccessory_"]');
                const row = el.closest && el.closest('[id^="chat-messages-"]'); if (!row) return null;
                const m = /chat-messages-(?:(\d+)-)?(\d+)/.exec(row.id); if (!m) return null;
                MS = MS || getStore("MessageStore"); SC = SC || getStore("SelectedChannelStore");
                const cid = m[1] || (SC && SC.getChannelId && SC.getChannelId());
                const msg = MS && MS.getMessage && MS.getMessage(cid, m[2]);
                if (rep) {
                    const oid = profileUserId(el);
                    if (oid) return oid;
                    const ref = msg && msg.messageReference;
                    const rmsg = (msg && msg.referenced_message) || (ref && MS && MS.getMessage && MS.getMessage(ref.channel_id || cid, ref.message_id));
                    return (rmsg && rmsg.author && rmsg.author.id) || null;
                }
                return (msg && msg.author && msg.author.id) || null;
            } catch { return null; }
        };
        const SNOW = /^\d{17,20}$/;
        const PROF_SEL = '[class*="accountProfilePopout"], [class*="accountProfileCard"], [class*="userPopoutOuter"], [class*="userPopoutInner"], [class*="userProfileOuter"], [class*="userProfileModalOuter"], [class*="profilePanel"], [class*="profileCard"]';
        const fiberOf = el => { try { for (const k of Object.keys(el)) if (k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$")) return el[k]; } catch { } return null; };
        const profileUserId = el => {
            try {
                let f = fiberOf(el);
                for (let i = 0; f && i < 65; i++, f = f.return) {
                    const p = f.memoizedProps;
                    if (!p || typeof p !== "object") continue;
                    for (const x of [p.user && p.user.id, p.currentUser && p.currentUser.id, p.userId, p.user_id,
                                     p.profileUser && p.profileUser.id, p.targetUser && p.targetUser.id,
                                     p.member && p.member.userId, p.profile && p.profile.userId, p.displayProfile && p.displayProfile.userId]) {
                        if (typeof x === "string" && SNOW.test(x)) return x;
                    }
                }
                if (el.closest && el.closest('[class*="accountProfilePopout"], [class*="accountProfileCard"]')) return myId();
            } catch { }
            return null;
        };
        const buildBadge = (uid, r, bee) => {
            if (!uid) return null;
            const u = r.users[uid];
            // an assigned rank shows to EVERYONE (not gated on presence, so it never
            // becomes "only visible to yourself"); a generic Skycord badge still needs
            // the user to be a confirmed Skycord user (presence set).
            if (!u && !bee.has(uid)) return null;
            const rank = (u && u.rank && r.ranks[u.rank]) || GENERIC;
            const b = document.createElement("span");
            b.className = "bc-rank-badge" + (rank.glow ? " bc-glow" : "");
            b.textContent = rank.label || "";
            const safeRc = /^#[0-9a-fA-F]{3,8}$/.test(String(rank.color || "")) ? rank.color : "#9dbfea";
            b.style.setProperty("--rc", safeRc);
            b.title = (u && u.uid !== undefined && u.uid !== null && String(u.uid).trim() !== "")
                ? (rank.label + " · UID " + String(u.uid).trim())
                : rank.label;
            return b;
        };
        const attachBadge = (el, uid, r, bee, prop, allowInsideBlock) => {
            if (el[prop] === uid && el.__bcChecked && (!el.__bcBadge || el.__bcBadge.isConnected)) return;
            el[prop] = uid;
            el.__bcChecked = true;
            const b = buildBadge(uid, r, bee);
            const inside = !!(b && allowInsideBlock && /^(H[1-6]|DIV|P)$/.test(el.tagName)
                && !(el.parentElement && /nicknameIcons_/i.test(String(el.parentElement.className || ""))));
            if (el.__bcBadge && el.__bcBadge.parentNode) el.__bcBadge.remove();
            el.__bcBadge = null;
            if (!b) return;
            el.__bcBadge = b;
            try {
                if (inside) { el.append(b); return; }
                el.insertAdjacentElement("afterend", b);
            } catch { }
        };
        const scan = () => {
            if (document.hidden || (panel && panel.isConnected)) return;
            const r = reg(); const bee = skycordUsers();
            const chatOl = document.querySelector('ol[data-list-id="chat-messages"]');
            if (chatOl) {
                for (const el of chatOl.querySelectorAll('[id^="chat-messages-"] [class*="username_"]')) {
                    const row = el.closest && el.closest('[id^="chat-messages-"]');
                    const rowId = row ? row.id : "";
                    if (el.__bcChecked && el.__bcRowId === rowId && (!el.__bcBadge || el.__bcBadge.isConnected)) continue;
                    el.__bcRowId = rowId;
                    attachBadge(el, authorId(el), r, bee, "__bcAuthor", false);
                }
            }
            // Scope profile popout/modal scans strictly to Discord's active layer & profile panel containers (0ms when closed!)
            const profHosts = [];
            for (const lc of document.querySelectorAll('div[class*="layerContainer_"], aside[class*="profilePanel_"]')) {
                if (lc.childElementCount > 0) profHosts.push(lc);
            }
            if (!profHosts.length) return;
            const profs = [];
            for (const hst of profHosts) {
                if (hst.matches && hst.matches(PROF_SEL)) profs.push(hst);
                for (const p of hst.querySelectorAll(PROF_SEL)) profs.push(p);
            }
            if (!profs.length) return;
            const innerProfs = profs.filter(p => !profs.some(o => o !== p && p.contains(o)));
            for (const prof of innerProfs) {
                const nameEl = prof.querySelector('[class*="userText_"] [class*="nickname_"], [class*="nicknameIcons_"] [class*="nickname_"], [class*="nicknameIcons_"] > span, [class*="nicknameIcons_"] > h1, [class*="nicknameIcons_"] > h2, [class*="nickname_"], [class*="displayName_"], [class*="userTagUsername_"]');
                if (!nameEl) continue;
                const profKey = (nameEl.textContent || "").trim();
                if (nameEl.__bcChecked && nameEl.__bcProfKey === profKey && (!nameEl.__bcBadge || nameEl.__bcBadge.isConnected)) continue;
                nameEl.__bcProfKey = profKey;
                const uid = profileUserId(nameEl) || profileUserId(prof);
                attachBadge(nameEl, uid, r, bee, "__bcProfileUid", true);
            }
        };
        try { addDomWatcher(scan, { throttle: 750 }, "ranks"); } catch { }
        window.addEventListener("skycord-ranks", () => {
            try {
                for (const el of document.querySelectorAll('[class*="username_"], [class*="nickname_"], [class*="nicknameIcons_"] > span, [class*="nicknameIcons_"] > h1, [class*="nicknameIcons_"] > h2, [class*="displayName_"], [class*="userTagUsername_"]')) {
                    el.__bcAuthor = undefined;
                    el.__bcProfileUid = undefined;
                    el.__bcRowId = undefined;
                    el.__bcProfKey = undefined;
                    el.__bcChecked = false;
                }
                scan();
            } catch { }
        });
    })();

    // ---- broadcast events: the owner can push an on-screen effect to every Skycord client ----
    // The loader polls the server's /event and fires a "skycord-event"; we de-dupe per machine so it
    // plays once. Full-screen announcement is bold; plus confetti, snow, fireworks, emoji/heart/star
    // rain, matrix, flash, rainbow, invert, pulse, shake, marquee and big text.
    (function skycordEvents() {
        const SEEN = "bc_events_seen";
        const seen = () => { try { return JSON.parse(localStorage.getItem(SEEN) || "[]"); } catch { return []; } };
        const markSeen = id => { try { const a = seen(); if (a.indexOf(id) >= 0) return false; a.push(id); while (a.length > 40) a.shift(); localStorage.setItem(SEEN, JSON.stringify(a)); return true; } catch { return true; } };
        const myId = () => { try { const US = getStore("UserStore"); const me = US && US.getCurrentUser && US.getCurrentUser(); return (me && me.id) || null; } catch { return null; } };
        const Z = 2147483000;
        const appRoot = () => document.querySelector('#app-mount, [class*="app_"]') || document.body;
        const accent = c => (c && /^#?[0-9a-fA-F]{3,8}$/.test(c)) ? c.replace(/^#?/, "#") : "#9dbfea";
        const hexA = (hex, a) => { try { let h = accent(hex).replace("#", ""); if (h.length === 3) h = h.split("").map(x => x + x).join(""); const n = parseInt(h.slice(0, 6), 16); return "rgba(" + ((n >> 16) & 255) + "," + ((n >> 8) & 255) + "," + (n & 255) + "," + a + ")"; } catch { return "rgba(157,191,234," + a + ")"; } };

        let styled = false;
        const ensureFx = () => {
            if (styled) return; styled = true;
            const s = document.createElement("style");
            s.setAttribute("data-skycord", "fx");
            s.textContent =
                "@keyframes bcShake{10%,90%{transform:translate3d(-3px,0,0)}20%,80%{transform:translate3d(5px,0,0)}30%,50%,70%{transform:translate3d(-10px,0,0)}40%,60%{transform:translate3d(10px,0,0)}}" +
                ".bc-shake{animation:bcShake .6s cubic-bezier(.36,.07,.19,.97) both}" +
                "@keyframes bcPulse{0%,100%{transform:scale(1)}40%{transform:scale(1.04)}}" +
                ".bc-pulse{animation:bcPulse .7s ease both}" +
                "@keyframes bcFall{to{transform:translateY(112vh) rotate(var(--r,360deg));opacity:.85}}" +
                "@keyframes bcRise{to{transform:translateY(-115vh) rotate(var(--r,15deg));opacity:0}}" +
                "@keyframes bcTwinkle{0%,100%{opacity:0;transform:scale(.4)}50%{opacity:1;transform:scale(1)}}" +
                "@keyframes bcPop{from{transform:scale(.55);opacity:0}to{transform:scale(1);opacity:1}}" +
                "@keyframes bcSpin{to{transform:rotate(360deg)}}" +
                "@keyframes bcFsIn{from{opacity:0}to{opacity:1}}" +
                "@keyframes bcMarquee{from{transform:translateX(100vw)}to{transform:translateX(calc(-100% - 100vw))}}" +
                // backdrop is non-blocking (pointer-events:none) so Discord stays usable; only the card catches clicks
                ".bc-fs{position:fixed;inset:0;z-index:" + Z + ";display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;overflow:hidden;animation:bcFsIn .3s ease both;pointer-events:none}" +
                ".bc-fs-card{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;max-width:94vw;pointer-events:auto;-webkit-app-region:no-drag;cursor:pointer}" +
                ".bc-fs-sub{font:800 clamp(14px,2.4vw,26px)/1.2 var(--ig-font,'gg sans',sans-serif);color:var(--bcc,#9dbfea);text-transform:uppercase;letter-spacing:.14em;margin-bottom:16px}" +
                ".bc-fs-big{font:900 clamp(32px,8.5vw,104px)/1.03 var(--ig-font,'gg sans',sans-serif);color:#fff;letter-spacing:-1.5px;margin:0;text-shadow:0 8px 54px var(--bcc,#9dbfea);padding:0 4vw;max-width:94vw;word-break:break-word}" +
                ".bc-fs-x{position:fixed;top:18px;right:20px;width:40px;height:40px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.55);color:#fff;font:700 18px var(--ig-font,sans-serif);cursor:pointer;pointer-events:auto;-webkit-app-region:no-drag;border:1px solid rgba(255,255,255,.18);transition:background .15s}" +
                ".bc-fs-x:hover{background:rgba(255,255,255,.2)}" +
                ".bc-fs-hint{position:absolute;bottom:34px;left:0;right:0;text-align:center;font:600 12px var(--ig-font,sans-serif);color:rgba(255,255,255,.45)}" +
                ".bc-marquee{position:fixed;left:0;right:0;top:44%;z-index:" + Z + ";pointer-events:none;white-space:nowrap;overflow:hidden;background:linear-gradient(90deg,transparent,var(--bcc,#9dbfea) 12%,var(--bcc,#9dbfea) 88%,transparent);padding:12px 0;box-shadow:0 0 40px var(--bcc,#9dbfea)}" +
                ".bc-marquee span{display:inline-block;font:900 clamp(24px,5.5vw,60px) var(--ig-font,sans-serif);color:#07101c;animation:bcMarquee var(--d,8s) linear forwards}" +
                ".bc-rainbow{position:fixed;inset:-25%;z-index:" + Z + ";pointer-events:none;opacity:.32;mix-blend-mode:screen;background:conic-gradient(from 0deg,#ff004c,#ff8a00,#ffe600,#00e676,#00b0ff,#8a2be2,#ff004c);animation:bcSpin 3.5s linear infinite;transition:opacity .4s}";
            (document.head || document.documentElement).append(s);
        };

        const fsLayer = () => { const el = document.createElement("div"); el.style.cssText = "position:fixed;inset:0;z-index:" + Z + ";pointer-events:none;overflow:hidden"; (document.body || document.documentElement).append(el); return el; };
        const mkCanvas = () => { const el = document.createElement("canvas"); el.style.cssText = "position:fixed;inset:0;z-index:" + Z + ";pointer-events:none"; const dpr = Math.min(window.devicePixelRatio || 1, 2); const W = innerWidth, H = innerHeight; el.width = W * dpr; el.height = H * dpr; el.style.width = W + "px"; el.style.height = H + "px"; (document.body || document.documentElement).append(el); const ctx = el.getContext("2d"); ctx.scale(dpr, dpr); return { el, ctx, W, H }; };

        const particles = (opts) => {
            const { el, ctx, W, H } = mkCanvas();
            const P = opts.make(W, H);
            const start = performance.now(); let prev = start;
            (function frame(now) {
                const dt = Math.min(40, now - prev); prev = now; ctx.clearRect(0, 0, W, H);
                let alive = 0;
                for (const p of P) { opts.step(p, dt, W, H); if (p.y < H + 40) alive++; opts.draw(ctx, p); }
                if (now - start < opts.dur && (alive > 0 || now - start < opts.spawnFor)) requestAnimationFrame(frame);
                else el.remove();
            })(start);
        };
        const CONFO = ["#f0888a", "#e8c478", "#80d09c", "#9dbfea", "#b69cf0", "#f2a9bc", "#ffffff"];
        const confetti = () => particles({
            dur: 6000, spawnFor: 0,
            make: (W, H) => { const a = []; for (let i = 0; i < 200; i++) a.push({ x: Math.random() * W, y: -20 - Math.random() * H * .4, w: 6 + Math.random() * 6, h: 8 + Math.random() * 8, vx: -2.5 + Math.random() * 5, vy: 2 + Math.random() * 4, rot: Math.random() * 6.28, vr: -.2 + Math.random() * .4, c: CONFO[i % CONFO.length] }); return a; },
            step: (p, dt) => { const k = dt / 16; p.x += p.vx * k; p.y += p.vy * k; p.vy += .03 * k; p.rot += p.vr * k; },
            draw: (ctx, p) => { ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.fillStyle = p.c; ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); ctx.restore(); }
        });
        const snow = () => particles({
            dur: 9000, spawnFor: 7000,
            make: (W, H) => { const a = []; for (let i = 0; i < 150; i++) a.push({ x: Math.random() * W, y: Math.random() * H - H, r: 1.5 + Math.random() * 3, vy: .6 + Math.random() * 1.6, drift: Math.random() * 6.28, ds: .01 + Math.random() * .03, o: .4 + Math.random() * .5 }); return a; },
            step: (p, dt, W, H) => { const k = dt / 16; p.y += p.vy * k; p.drift += p.ds * k; p.x += Math.sin(p.drift) * .6 * k; if (p.y > H + 5) { p.y = -5; p.x = Math.random() * W; } },
            draw: (ctx, p) => { ctx.globalAlpha = p.o; ctx.fillStyle = "#eaf2ff"; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.28); ctx.fill(); ctx.globalAlpha = 1; }
        });
        const fireworks = () => {
            if (!motionOK()) return;
            const { el, ctx, W, H } = mkCanvas(); const parts = [];
            const scale = isLiteMode() ? 0.5 : 1;
            const burst = (x, y) => { const col = CONFO[Math.floor(Math.random() * CONFO.length)]; const n = Math.round((55 + Math.floor(Math.random() * 35)) * scale); for (let i = 0; i < n; i++) { const a = Math.random() * 6.28, s = 1 + Math.random() * 4.5; parts.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 1, c: col }); } };
            const start = performance.now(); let prev = start, nextB = start;
            (function frame(now) { const dt = Math.min(40, now - prev); prev = now; ctx.clearRect(0, 0, W, H);
                if (now > nextB && now - start < 4800) { burst(W * (.18 + Math.random() * .64), H * (.18 + Math.random() * .4)); nextB = now + 280 + Math.random() * 420; }
                const k = dt / 16;
                for (let i = parts.length - 1; i >= 0; i--) {
                    const p = parts[i];
                    p.x += p.vx * k; p.y += p.vy * k; p.vy += .04 * k; p.vx *= .99; p.life -= .012 * k;
                    if (p.life <= 0) { parts.splice(i, 1); continue; }
                    ctx.globalAlpha = Math.max(0, p.life); ctx.fillStyle = p.c; ctx.beginPath(); ctx.arc(p.x, p.y, 2.4, 0, 6.28); ctx.fill();
                }
                ctx.globalAlpha = 1;
                if (now - start < 6200) requestAnimationFrame(frame); else el.remove();
            })(start);
        };
        const matrix = () => {
            if (!motionOK()) return;
            const { el, ctx, W, H } = mkCanvas(); const cols = Math.floor(W / 14); const y = new Array(cols).fill(0).map(() => Math.random() * H);
            const chars = "ｱｲｳｴｵｶｷｸ0123456789Skycord$#*"; const start = performance.now(); let lastStep = 0;
            (function frame(now) {
                if (now - lastStep >= 33) {
                    lastStep = now;
                    ctx.fillStyle = "rgba(0,0,0,.09)"; ctx.fillRect(0, 0, W, H); ctx.fillStyle = "#39ff6a"; ctx.font = "14px monospace";
                    for (let i = 0; i < cols; i++) { ctx.fillText(chars[Math.floor(Math.random() * chars.length)], i * 14, y[i]); y[i] += 14; if (y[i] > H && Math.random() > .975) y[i] = 0; }
                }
                if (now - start < 6000) requestAnimationFrame(frame); else { el.style.transition = "opacity .5s"; el.style.opacity = "0"; setTimeout(() => el.remove(), 520); }
            })(start);
        };
        const rainGlyph = (glyphs, up, cssColor) => {
            ensureFx(); const host = fsLayer();
            for (let i = 0; i < 44; i++) {
                const s = document.createElement("span"); s.textContent = glyphs[i % glyphs.length];
                const size = 18 + Math.random() * 28, dur = 3 + Math.random() * 3, delay = Math.random() * 2.2;
                s.style.cssText = "position:absolute;" + (up ? "bottom:-50px" : "top:-50px") + ";left:" + (Math.random() * 100) + "vw;font-size:" + size + "px;--r:" + (Math.floor(Math.random() * 720) - 360) + "deg;" +
                    (cssColor ? "color:" + cssColor + ";" : "") + "animation:" + (up ? "bcRise" : "bcFall") + " " + dur + "s " + (up ? "ease-in" : "linear") + " " + delay + "s forwards;will-change:transform,opacity";
                host.append(s);
            }
            setTimeout(() => host.remove(), 9000);
        };
        const emojiRain = em => { const g = Array.from(String(em || "🎉").trim()).filter(c => c.trim()).slice(0, 6); rainGlyph(g.length ? g : ["🎉"], false); };
        const hearts = () => rainGlyph(["❤", "💛", "💚", "💙", "💜", "🧡"], true);
        const stars = () => {
            ensureFx(); const host = fsLayer();
            for (let i = 0; i < 70; i++) { const d = document.createElement("div"); const sz = 2 + Math.random() * 4; d.style.cssText = "position:absolute;top:" + (Math.random() * 100) + "vh;left:" + (Math.random() * 100) + "vw;width:" + sz + "px;height:" + sz + "px;border-radius:50%;background:#fff;box-shadow:0 0 " + (4 + Math.random() * 10) + "px #fff;animation:bcTwinkle " + (1 + Math.random() * 2) + "s ease " + (Math.random() * 2) + "s infinite"; host.append(d); }
            setTimeout(() => host.remove(), 6000);
        };
        const flash = color => {
            const c = accent(color); const d = document.createElement("div");
            d.style.cssText = "position:fixed;inset:0;z-index:" + Z + ";pointer-events:none;background:" + c + ";opacity:0;transition:opacity .11s";
            (document.body || document.documentElement).append(d);
            let n = 0; (function pulse() { n++; d.style.opacity = (n % 2) ? ".6" : "0"; if (n < 6) setTimeout(pulse, 115); else { d.style.opacity = "0"; setTimeout(() => d.remove(), 200); } })();
        };
        const rainbow = dur => { ensureFx(); const d = document.createElement("div"); d.className = "bc-rainbow"; (document.body || document.documentElement).append(d); setTimeout(() => { d.style.opacity = "0"; setTimeout(() => d.remove(), 420); }, (dur || 4) * 1000); };
        const invert = () => { const t = appRoot(); if (!t) return; const old = t.style.filter; let n = 0; (function go() { n++; t.style.filter = (n % 2) ? "invert(1) hue-rotate(180deg)" : old; if (n < 6) setTimeout(go, 130); else t.style.filter = old; })(); };
        const pulse = () => { const t = appRoot(); if (!t) return; ensureFx(); t.classList.remove("bc-pulse"); void t.offsetWidth; t.classList.add("bc-pulse"); setTimeout(() => t.classList.remove("bc-pulse"), 720); };
        const shake = () => { const t = appRoot(); if (!t) return; ensureFx(); t.classList.remove("bc-shake"); void t.offsetWidth; t.classList.add("bc-shake"); setTimeout(() => t.classList.remove("bc-shake"), 700); };

        // in-app takeover: a NON-BLOCKING dim backdrop (clicks pass through to Discord) + a pressable
        // card that catches clicks, carries -webkit-app-region:no-drag (so clicks over Discord's title bar
        // aren't eaten as window-drags) and has a real ✕. Fades in, click-card / ✕ / auto-close dismisses.
        const fsHost = (bgCss, ms) => {
            ensureFx(); const el = document.createElement("div"); el.className = "bc-fs"; el.style.cssText += ";" + bgCss;
            const card = document.createElement("div"); card.className = "bc-fs-card"; el.append(card);
            const x = document.createElement("div"); x.className = "bc-fs-x"; x.textContent = "✕"; x.title = "Close"; el.append(x);
            (document.body || document.documentElement).append(el);
            let done = false;
            const kill = () => { if (done || !el.parentNode) return; done = true; el.style.transition = "opacity .35s"; el.style.opacity = "0"; setTimeout(() => el.remove(), 360); };
            card.addEventListener("click", kill); x.addEventListener("click", e => { e.stopPropagation(); kill(); }); if (ms) setTimeout(kill, ms);
            return { el, card, kill };
        };
        const announce = (title, text, color, dur) => {
            const c = accent(color);
            const { card } = fsHost("background:radial-gradient(circle at 50% 42%," + hexA(c, .22) + ",rgba(4,6,10,.52) 72%),rgba(6,8,12,.42);backdrop-filter:blur(2px);-webkit-backdrop-filter:blur(2px);padding:6vw", (dur || 7) * 1000);
            card.style.setProperty("--bcc", c);
            if (title) { const sub = document.createElement("div"); sub.className = "bc-fs-sub"; sub.textContent = title; card.append(sub); }
            const big = document.createElement("div"); big.className = "bc-fs-big"; big.textContent = text || ""; card.append(big);
            const hint = document.createElement("div"); hint.className = "bc-fs-hint"; hint.textContent = "Click to dismiss"; card.append(hint);
        };
        const bigtext = (text, color, dur) => {
            const c = accent(color);
            const { card } = fsHost("background:rgba(6,8,12,.34);backdrop-filter:blur(2px);-webkit-backdrop-filter:blur(2px)", (dur || 4) * 1000);
            card.style.setProperty("--bcc", c);
            const big = document.createElement("div"); big.className = "bc-fs-big"; big.style.animation = "bcPop .5s cubic-bezier(.2,1.4,.3,1) both"; big.textContent = text || "Skycord"; card.append(big);
        };
        const marquee = (text, color, dur) => {
            ensureFx(); const band = document.createElement("div"); band.className = "bc-marquee"; band.style.setProperty("--bcc", accent(color)); band.style.setProperty("--d", (dur || 8) + "s");
            const span = document.createElement("span"); span.textContent = "   " + (text || "Skycord") + "   "; band.append(span);
            (document.body || document.documentElement).append(band);
            setTimeout(() => band.remove(), (dur || 8) * 1000 + 400);
        };
        const image = (url, dur) => {
            if (!/^https:\/\//i.test(url || "")) return;
            const { el, card } = fsHost("background:rgba(6,8,12,.62);padding:4vh", (dur || 6) * 1000);
            const img = document.createElement("img"); img.src = url; img.referrerPolicy = "no-referrer";
            img.style.cssText = "max-width:92vw;max-height:84vh;border-radius:14px;box-shadow:0 24px 90px rgba(0,0,0,.7);object-fit:contain";
            img.onerror = () => el.remove(); card.append(img);
            const hint = document.createElement("div"); hint.className = "bc-fs-hint"; hint.textContent = "Click to dismiss"; card.append(hint);
        };

        const run = (e) => {
            if (!e || !e.id) return;
            if (e.target && e.target !== myId()) return;   // aimed at a specific person, not me
            if (!markSeen(e.id)) return;                    // already played on this machine
            const d = e.data || {};
            try {
                switch (e.type) {
                    case "confetti": confetti(); break;
                    case "snow": snow(); break;
                    case "fireworks": fireworks(); break;
                    case "matrix": matrix(); break;
                    case "emoji": emojiRain(d.emoji); break;
                    case "hearts": hearts(); break;
                    case "stars": stars(); break;
                    case "flash": flash(d.color); break;
                    case "rainbow": rainbow(d.dur); break;
                    case "invert": invert(); break;
                    case "pulse": pulse(); break;
                    case "shake": shake(); break;
                    case "announce": announce(d.title, d.text, d.color, d.dur); break;
                    case "bigtext": bigtext(d.text, d.color, d.dur); break;
                    case "marquee": marquee(d.text, d.color, d.dur); break;
                    case "image": image(d.url, d.dur); break;
                    case "toast": toast(d.text || "Skycord", d.color || "#9dbfea", 5000); break;
                }
            } catch (err) { try { console.log("[skycord] event error " + (err && err.message)); } catch { } }
        };
        window.addEventListener("skycord-event", ev => { try { run(ev.detail); } catch { } });
    })();

    // ---- persistent community state: message of the day, live countdown, pushed accent colour,
    //      live polls and giveaways. Rendered from window.__skycordState (refreshed by the loader). ----
    (function skycordState() {
        const Z = 2147482000;
        const mem = new Map();
        const uiBag = () => (config.flags && config.flags.uiState && typeof config.flags.uiState === "object")
            ? config.flags.uiState
            : (config.flags.uiState = {});
        const safeLS = () => {
            try { if (window.localStorage) return window.localStorage; } catch { }
            try {
                const fr = document.createElement("iframe");
                fr.style.display = "none";
                (document.body || document.documentElement).append(fr);
                const s = fr.contentWindow && fr.contentWindow.localStorage;
                setTimeout(() => { try { fr.remove(); } catch { } }, 0);
                return s || null;
            } catch { return null; }
        };
        const myId = () => {
            try { const US = getStore("UserStore"); const me = US && US.getCurrentUser && US.getCurrentUser(); if (me && me.id) return String(me.id); } catch { }
            try {
                const s = safeLS();
                const raw = s && s.getItem("user_id_cache");
                const m = raw && String(raw).match(/\d{15,22}/);
                if (m) return m[0];
            } catch { }
            return null;
        };
        const LSget = (k, d) => {
            if (mem.has(k)) return mem.get(k);
            const bag = uiBag();
            if (Object.prototype.hasOwnProperty.call(bag, k)) return bag[k];
            try { const v = window.localStorage && window.localStorage.getItem(k); if (v != null) return v; } catch { }
            return d;
        };
        const LSset = (k, v) => {
            const val = String(v);
            mem.set(k, val);
            const bag = uiBag();
            bag[k] = val;
            const ks = Object.keys(bag);
            if (ks.length > 40) delete bag[ks[0]];
            save();
            try { if (window.localStorage) window.localStorage.setItem(k, val); } catch { }
        };
        const accent = c => (c && /^#?[0-9a-fA-F]{6}$/.test(c)) ? c.replace(/^#?/, "#") : null;
        const emit = (marker, obj) => { try { emitIpc(marker + JSON.stringify(obj)); } catch { } };

        let styled = false;
        const ensure = () => {
            if (styled) return; styled = true;
            const s = document.createElement("style");
            s.setAttribute("data-skycord", "state");
            s.textContent =
                ".bc-motd{position:fixed;top:8px;left:50%;transform:translateX(-50%);z-index:" + Z + ";-webkit-app-region:no-drag;display:flex;align-items:center;gap:10px;max-width:min(680px,92vw);padding:7px 12px 7px 14px;border-radius:999px;background:rgba(16,17,21,.96);box-shadow:0 8px 30px rgba(0,0,0,.5);border:1px solid var(--ig-border,rgba(255,255,255,.08));border-left:3px solid var(--bcc,var(--ig-accent,#9dbfea));color:#eef0f3;font:600 12.5px var(--ig-font,'gg sans',sans-serif)}" +
                ".bc-motd-em{font-size:15px;flex:none}.bc-motd-tx{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
                ".bc-motd-link{color:var(--bcc,var(--ig-accent,#9dbfea));text-decoration:none;font-weight:700;flex:none}.bc-motd-link:hover{text-decoration:underline}" +
                ".bc-motd-x{cursor:pointer;color:#8a8f98;flex:none;margin-left:2px}.bc-motd-x:hover{color:#fff}" +
                ".bc-cd{position:fixed;left:16px;bottom:16px;z-index:" + Z + ";padding:9px 14px;border-radius:12px;background:rgba(16,17,21,.96);box-shadow:0 10px 34px rgba(0,0,0,.5);border:1px solid var(--ig-border,rgba(255,255,255,.08));border-top:2px solid var(--bcc,var(--ig-accent,#9dbfea));font-family:var(--ig-font,'gg sans',sans-serif);pointer-events:none}" +
                ".bc-cd-lab{font-size:10px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--bcc,var(--ig-accent,#9dbfea))}" +
                ".bc-cd-num{font-size:20px;font-weight:800;color:#fff;font-variant-numeric:tabular-nums;margin-top:2px}" +
                ".bc-st-host{position:fixed;right:16px;bottom:16px;z-index:" + Z + ";pointer-events:auto;-webkit-app-region:no-drag;display:flex;flex-direction:column;gap:10px;width:260px;max-width:88vw}" +
                ".bc-card{background:rgba(16,17,21,.97);border:1px solid var(--ig-border,rgba(255,255,255,.08));border-radius:12px;padding:12px;box-shadow:0 12px 40px rgba(0,0,0,.5);font-family:var(--ig-font,'gg sans',sans-serif);color:#eef0f3;-webkit-app-region:no-drag}" +
                ".bc-card-top{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;margin-bottom:10px}" +
                ".bc-card-h{font-size:13px;font-weight:800;line-height:1.3;min-width:0;word-break:break-word}" +
                ".bc-card-x{flex:none;width:20px;height:20px;margin:-2px -3px 0 0;padding:0;border:0;border-radius:6px;background:transparent;color:#8a8f98;font:700 12px/20px var(--ig-font,'gg sans',sans-serif);text-align:center;cursor:pointer;-webkit-app-region:no-drag;transition:background .12s,color .12s}" +
                ".bc-card-x:hover{background:rgba(255,255,255,.08);color:#fff}" +
                ".bc-card-f{font-size:10.5px;color:#9298a0;margin-top:8px}" +
                ".bc-opt{display:block;width:100%;text-align:left;margin:5px 0;padding:8px 10px;border:0;border-radius:8px;background:#23252b;color:#eef0f3;font:600 12px var(--ig-font,'gg sans',sans-serif);cursor:pointer;-webkit-app-region:no-drag;transition:background .12s}" +
                ".bc-opt:hover{background:var(--bcc,var(--ig-accent,#9dbfea));color:#07101c}.bc-opt.join{text-align:center;background:var(--ig-accent,#9dbfea);color:#07101c;font-weight:800}" +
                ".bc-res{position:relative;margin:5px 0;height:26px;border-radius:7px;background:#1c1e23;overflow:hidden}" +
                ".bc-res.me{box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--ig-accent,#9dbfea) 65%,transparent)}" +
                ".bc-res-bar{position:absolute;top:0;bottom:0;left:0;background:color-mix(in srgb,var(--ig-accent,#9dbfea) 42%,transparent);transition:width .4s}" +
                ".bc-res-tx{position:absolute;inset:0;display:flex;align-items:center;padding:0 9px;font-size:11px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
                ".bc-acts{display:flex;gap:6px;margin-top:8px}" +
                ".bc-act{flex:1;padding:6px 8px;border:1px solid rgba(255,255,255,.1);border-radius:7px;background:rgba(255,255,255,.05);color:#dfe5ee;font:600 11px var(--ig-font,'gg sans',sans-serif);cursor:pointer;-webkit-app-region:no-drag;transition:background .12s,border-color .12s}" +
                ".bc-act:hover{background:rgba(255,255,255,.11);border-color:var(--ig-accent,#9dbfea);color:#fff}" +
                ".bc-act.dim{color:#9aa3b0}" +
                ".bc-win{text-align:center;padding:9px;border-radius:8px;background:#23252b;font-weight:800;font-size:13px}.bc-win.me{background:var(--ig-accent,#9dbfea);color:#07101c}";
            (document.head || document.documentElement).append(s);
        };

        let motdEl = null, cdEl = null, cdTimer = null, cdId = null, pollTimer = null, host = null, appliedAccent = false, lastState = {};
        const getHost = () => { if (!host) { ensure(); host = document.createElement("div"); host.className = "bc-st-host"; (document.body || document.documentElement).append(host); } return host; };

        const renderMotd = (m) => {
            if (motdEl) { motdEl.remove(); motdEl = null; }
            if (!m || !m.text || LSget("bc_motd_" + m.id) === "1") return;
            ensure();
            motdEl = document.createElement("div"); motdEl.className = "bc-motd";
            const c = accent(m.color); if (c) motdEl.style.setProperty("--bcc", c);
            if (m.emoji) { const e = document.createElement("span"); e.className = "bc-motd-em"; e.textContent = m.emoji; motdEl.append(e); }
            const t = document.createElement("span"); t.className = "bc-motd-tx"; t.textContent = m.text; motdEl.append(t);
            if (m.link && /^https?:\/\//i.test(String(m.link))) { const a = document.createElement("a"); a.className = "bc-motd-link"; a.textContent = "Open"; a.href = m.link; a.target = "_blank"; a.rel = "noopener noreferrer"; motdEl.append(a); }
            const x = document.createElement("span"); x.className = "bc-motd-x"; x.textContent = "✕"; x.title = "Hide"; x.onclick = () => { LSset("bc_motd_" + m.id, "1"); if (motdEl) { motdEl.remove(); motdEl = null; } }; motdEl.append(x);
            (document.body || document.documentElement).append(motdEl);
        };

        const fmtDur = ms => { if (ms < 0) ms = 0; const s = Math.floor(ms / 1000); const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60), ss = s % 60; const p = n => String(n).padStart(2, "0"); return (d ? d + "d " : "") + p(h) + ":" + p(m) + ":" + p(ss); };
        const renderCountdown = (cd) => {
            if (!cd || !cd.target || (cd.target <= Date.now() && LSget("bc_cd_done_" + cd.id) === "1")) {
                if (cdTimer) { clearInterval(cdTimer); cdTimer = null; }
                if (cdEl) { cdEl.remove(); cdEl = null; }
                cdId = null;
                return;
            }
            if (cd.id === cdId && cdEl) return;   // same countdown already ticking
            cdId = cd.id; if (cdTimer) { clearInterval(cdTimer); cdTimer = null; } if (cdEl) cdEl.remove();
            ensure(); cdEl = document.createElement("div"); cdEl.className = "bc-cd"; const c = accent(cd.color); if (c) cdEl.style.setProperty("--bcc", c);
            const lab = document.createElement("div"); lab.className = "bc-cd-lab"; lab.textContent = cd.label || "Countdown";
            const num = document.createElement("div"); num.className = "bc-cd-num";
            cdEl.append(lab, num); (document.body || document.documentElement).append(cdEl);
            const tick = () => {
                const left = cd.target - Date.now();
                if (left <= 0) {
                    num.textContent = "Now! 🎉"; clearInterval(cdTimer); cdTimer = null;
                    LSset("bc_cd_done_" + cd.id, "1");
                    if (cd.confetti && LSget("bc_cd_fired_" + cd.id) !== "1") { LSset("bc_cd_fired_" + cd.id, "1"); try { window.dispatchEvent(new CustomEvent("skycord-event", { detail: { id: "cd-" + cd.id, type: "confetti" } })); } catch { } }
                    setTimeout(() => { if (cdEl) { cdEl.remove(); cdEl = null; } cdId = null; }, 8000); return;
                }
                num.textContent = fmtDur(left);
            };
            tick(); cdTimer = setInterval(tick, 1000);
        };

        const cardHead = (title, onClose) => {
            const top = document.createElement("div"); top.className = "bc-card-top";
            const hd = document.createElement("div"); hd.className = "bc-card-h"; hd.textContent = title;
            const x = document.createElement("button"); x.type = "button"; x.className = "bc-card-x"; x.textContent = "✕"; x.title = "Close"; x.setAttribute("aria-label", "Close");
            x.onclick = onClose;
            top.append(hd, x);
            return top;
        };

        const MAX_POLL_RESETS = 3;
        const renderPoll = (wrap, p) => {
            if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
            const endsAt = p && p.endsAt ? Number(p.endsAt) : 0;
            if (!p || !p.q || !p.open || (endsAt > 0 && Date.now() >= endsAt) || LSget("bc_poll_hide_" + p.id) === "1") return;
            const voted = LSget("bc_voted_" + p.id) === "1";
            const optRaw = LSget("bc_vote_opt_" + p.id, "");
            const chosenOpt = optRaw !== "" && Number.isInteger(Number(optRaw)) ? Number(optRaw) : null;
            const prevRaw = LSget("bc_vote_prev_" + p.id, "");
            const prevOpt = prevRaw !== "" && Number.isInteger(Number(prevRaw)) ? Number(prevRaw) : null;
            const resetsUsed = Math.max(0, Math.min(MAX_POLL_RESETS, Number(LSget("bc_vote_resets_" + p.id, "0")) || 0));
            const resetsLeft = Math.max(0, MAX_POLL_RESETS - resetsUsed);
            const total = p.opts.reduce((a, o) => a + (o.n || 0), 0);
            const closePoll = () => { LSset("bc_poll_hide_" + p.id, "1"); renderAll(lastState); };
            const card = document.createElement("div"); card.className = "bc-card";
            card.append(cardHead("📊 " + p.q, closePoll));
            p.opts.forEach((o, i) => {
                if (!voted) {
                    const b = document.createElement("button"); b.type = "button"; b.className = "bc-opt"; b.textContent = o.t;
                    b.onclick = () => {
                        const uid = myId();
                        if (!uid) { toast("Wait a moment for Discord to finish loading before voting.", "#e8c478", 2500); return; }
                        if (prevOpt !== null) {
                            if (prevOpt !== i) {
                                if (p.opts[prevOpt]) p.opts[prevOpt].n = Math.max(0, (p.opts[prevOpt].n || 0) - 1);
                                o.n = (o.n || 0) + 1;
                                LSset("bc_vote_resets_" + p.id, String(Math.min(MAX_POLL_RESETS, resetsUsed + 1)));
                            }
                            LSset("bc_vote_prev_" + p.id, "");
                        } else {
                            o.n = (o.n || 0) + 1;
                        }
                        LSset("bc_voted_" + p.id, "1");
                        LSset("bc_vote_opt_" + p.id, String(i));
                        emit("cmd:bc:vote:", { pollId: p.id, userId: uid, opt: i });
                        renderAll(lastState);
                    };
                    card.append(b);
                } else {
                    const pct = total ? Math.round((o.n || 0) * 100 / total) : 0;
                    const isMine = chosenOpt === i;
                    const row = document.createElement("div"); row.className = "bc-res" + (isMine ? " me" : "");
                    const bar = document.createElement("div"); bar.className = "bc-res-bar"; bar.style.width = pct + "%";
                    const tx = document.createElement("div"); tx.className = "bc-res-tx";
                    tx.textContent = (isMine ? "✓ " : "") + o.t + " · " + pct + "% (" + (o.n || 0) + ")";
                    row.append(bar, tx); card.append(row);
                }
            });
            const f = document.createElement("div"); f.className = "bc-card-f";
            const statusSpan = document.createElement("span");
            if (voted) {
                const chosenLabel = chosenOpt !== null && p.opts[chosenOpt] ? p.opts[chosenOpt].t : null;
                statusSpan.textContent = (chosenLabel ? "Selected: " + chosenLabel + " · " : "Voted · ") + total + " votes" + (resetsLeft === 0 ? " (changes used)" : "");
            }
            const timerSpan = document.createElement("span");
            if (voted || endsAt > 0) {
                if (voted) f.append(statusSpan);
                if (endsAt > 0) {
                    if (voted) f.append(document.createTextNode(" · "));
                    f.append(timerSpan);
                    const tickPoll = () => {
                        if (!card.isConnected) { clearInterval(pollTimer); pollTimer = null; return; }
                        const left = endsAt - Date.now();
                        if (left <= 0) {
                            clearInterval(pollTimer); pollTimer = null;
                            p.open = false;
                            renderAll(lastState);
                            return;
                        }
                        timerSpan.textContent = "⏱ " + fmtDur(left);
                    };
                    tickPoll();
                    pollTimer = setInterval(tickPoll, 1000);
                }
                card.append(f);
            }
            if (voted && resetsLeft > 0) {
                const acts = document.createElement("div"); acts.className = "bc-acts";
                const rst = document.createElement("button"); rst.type = "button"; rst.className = "bc-act";
                rst.textContent = "Change vote (" + resetsLeft + "/" + MAX_POLL_RESETS + ")";
                rst.onclick = () => {
                    if (chosenOpt !== null) LSset("bc_vote_prev_" + p.id, String(chosenOpt));
                    LSset("bc_voted_" + p.id, "0");
                    LSset("bc_vote_opt_" + p.id, "");
                    renderAll(lastState);
                };
                acts.append(rst);
                card.append(acts);
            }
            wrap.append(card);
        };

        const renderGiveaway = (wrap, g) => {
            const hideKey = g && g.id ? ("bc_gw_hide_" + g.id + (g.winner ? "_w" : "")) : "";
            if (!g || !g.prize || (!g.open && !g.winner) || (hideKey && LSget(hideKey) === "1")) return;
            const me = myId();
            const card = document.createElement("div"); card.className = "bc-card";
            card.append(cardHead("🎁 " + g.prize, () => { if (hideKey) LSset(hideKey, "1"); renderAll(lastState); }));
            if (g.winner) {
                const win = document.createElement("div"); win.className = "bc-win" + (g.winner === me ? " me" : ""); win.textContent = g.winner === me ? "🏆 YOU WON!" : "🏆 Winner picked"; card.append(win);
            } else if (g.open) {
                const joined = LSget("bc_joined_" + g.id) === "1";
                if (!joined) { const b = document.createElement("button"); b.type = "button"; b.className = "bc-opt join"; b.textContent = "🎉 Join giveaway"; b.onclick = () => { const uid = myId(); if (!uid) { toast("Wait a moment for Discord to finish loading.", "#e8c478", 2500); return; } LSset("bc_joined_" + g.id, "1"); emit("cmd:bc:join:", { gid: g.id, userId: uid }); renderAll(lastState); }; card.append(b); }
                else { const f = document.createElement("div"); f.className = "bc-card-f"; f.textContent = "Entered ✓ (" + (g.entries || 0) + " entries)"; card.append(f); }
            }
            wrap.append(card);
        };

        const renderAll = (st) => {
            lastState = st || {};
            ensure();
            const ac = st && st.accent && accent(st.accent.color);
            try { if (ac) { document.documentElement.style.setProperty("--ig-accent", ac); appliedAccent = true; } else if (appliedAccent) { document.documentElement.style.removeProperty("--ig-accent"); appliedAccent = false; } } catch { }
            renderMotd(st && st.motd);
            renderCountdown(st && st.countdown);
            const wrap = getHost(); wrap.innerHTML = "";
            renderPoll(wrap, st && st.poll);
            renderGiveaway(wrap, st && st.giveaway);
        };

        window.addEventListener("skycord-state", () => { try { renderAll(window.__skycordState || {}); } catch { } });
        try { if (window.__skycordState) renderAll(window.__skycordState); } catch { }
    })();

    coreReady = true;
    tick();
    setTimeout(() => { try { ensureTopbarPluginsBtn(); } catch { } }, 400);
    setTimeout(() => { try { ensureTopbarPluginsBtn(); } catch { } }, 1800);
})();
