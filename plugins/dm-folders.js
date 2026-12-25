// DM Folders v2.1.0 for Skycord
// Rewritten from scratch for zero-lag rendering, keyed DOM reuse, full theme support (Christmas ImGui & Celestial ImGui),
// strict per-account folder isolation (logout & account-switcher safe), and virtualizer-safe scrolling.
// Author: blxstn (2026)

window.Skycord.definePlugin({
    id: "dm-folders",
    name: "DM Folders",
    description: "Create and organize per-account folders in your Direct Messages sidebar with drag & drop, arrow reordering, custom names, and theme-aware colors.",
    author: "blxstn",
    version: "2.1.0",
    enabledByDefault: true,
    webpack: false,

    start(api) {
        let running = true;
        let reconcileTimer = null;
        let slowReconcileTimer = null;
        let mutationObserver = null;
        let observedUl = null;
        let lastTopHeight = 0;
        let lastUlChildCount = 0;
        let unfiledLimit = 40;
        let lastUnfiledIds = [];
        let justDragged = false;
        let navUtils = null;
        let activeModalBackdrop = null;
        let bdfMenu = null;
        let bdfSubMenu = null;
        let bdfNativeLayers = [];
        let harvestingNative = false;
        let harvestSeq = 0;
        let closePrivateChannelFn = null;
        let saveStateTimer = 0;
        let saveStateDirty = false;
        const wiredStores = new WeakSet();

        const cachedChannels = Object.create(null);
        let cachedFiberOrder = [];
        const cachedStatus = Object.create(null);
        const storeCleanups = [];

        // Keyed DOM pools so existing elements & avatars are never destroyed or reloaded needlessly
        const dmNodes = new Map();     // channelId -> node record
        const folderNodes = new Map(); // folderId -> node record

        const PRESET_COLORS = [
            { name: "Cranberry", hex: "#e86472" },
            { name: "Pine Green", hex: "#67d691" },
            { name: "Fairy Gold", hex: "#f4ca6c" },
            { name: "Winter Frost", hex: "#9bd0ff" },
            { name: "Blurple", hex: "#5865f2" },
            { name: "Bee Gold", hex: "#f0b232" },
            { name: "Emerald", hex: "#23a55a" },
            { name: "Fuchsia", hex: "#eb459e" },
            { name: "Royal Purple", hex: "#9b59b6" },
            { name: "Snow White", hex: "#f1f6ff" }
        ];

        // ==================== Per-Account Multi-Layer Persistence ====================
        const IDB_NAME = "skycord_dm_folders_db";
        const SNOW_RE = /^\d{15,22}$/;
        let activeAccountId = "";
        let saveTargetAccountId = "";

        const sendCmd = c => {
            try {
                if (typeof api.command === "function") api.command(c);
                else console.log("[skycord] cmd:" + c);
            } catch { }
        };

        function saveToIDB(data) {
            try {
                const req = indexedDB.open(IDB_NAME, 1);
                req.onupgradeneeded = () => {
                    if (!req.result.objectStoreNames.contains("store")) req.result.createObjectStore("store");
                };
                req.onsuccess = () => {
                    try {
                        const db = req.result;
                        const tx = db.transaction("store", "readwrite");
                        tx.objectStore("store").put(data, "folders_v2");
                        tx.oncomplete = () => db.close();
                    } catch { }
                };
            } catch { }
        }

        function loadFromIDB(callback) {
            try {
                const req = indexedDB.open(IDB_NAME, 1);
                req.onupgradeneeded = () => {
                    if (!req.result.objectStoreNames.contains("store")) req.result.createObjectStore("store");
                };
                req.onsuccess = () => {
                    try {
                        const db = req.result;
                        const tx = db.transaction("store", "readonly");
                        const stObj = tx.objectStore("store");
                        const rV2 = stObj.get("folders_v2");
                        const rLeg = stObj.get("folders");
                        tx.oncomplete = () => {
                            db.close();
                            if (rV2 && rV2.result) callback(rV2.result);
                            else if (Array.isArray(rLeg && rLeg.result) && rLeg.result.length > 0) callback(rLeg.result);
                        };
                    } catch { }
                };
            } catch { }
        }

        function sanitizeFolders(raw) {
            if (!Array.isArray(raw)) return [];
            const out = [];
            for (const f of raw) {
                if (!f || !Array.isArray(f.channelIds)) continue;
                const seen = new Set();
                const ids = [];
                for (const rawId of f.channelIds) {
                    const id = String(rawId || "");
                    if (id && !seen.has(id)) {
                        seen.add(id);
                        ids.push(id);
                    }
                }
                if (ids.length === 0) continue;
                out.push({
                    id: String(f.id || "dmf_" + Math.random().toString(36).slice(2, 9)),
                    name: String(f.name || "Folder"),
                    color: String(f.color || "#9bd0ff"),
                    collapsed: !!f.collapsed,
                    channelIds: ids
                });
            }
            return out;
        }

        function normalizeFolderStore(raw) {
            const out = { version: 2, byAccount: {}, legacy: [], meta: {} };
            if (!raw) return out;
            if (Array.isArray(raw)) {
                out.legacy = sanitizeFolders(raw);
                return out;
            }
            if (typeof raw === "object") {
                if (raw.byAccount && typeof raw.byAccount === "object") {
                    for (const [uid, list] of Object.entries(raw.byAccount)) {
                        if (SNOW_RE.test(uid)) out.byAccount[uid] = sanitizeFolders(list);
                    }
                }
                if (Array.isArray(raw.legacy) && raw.legacy.length > 0) {
                    out.legacy = sanitizeFolders(raw.legacy);
                }
                if (raw.meta && typeof raw.meta === "object") {
                    for (const [cid, info] of Object.entries(raw.meta)) {
                        if (!SNOW_RE.test(cid) || !info || typeof info !== "object") continue;
                        const name = String(info.name || "").trim().slice(0, 80);
                        const avatar = String(info.avatar || "").slice(0, 260);
                        const recipientId = SNOW_RE.test(String(info.recipientId || "")) ? String(info.recipientId) : "";
                        if (name || recipientId) out.meta[cid] = { name, avatar, recipientId, isGroup: !!info.isGroup };
                    }
                }
            }
            return out;
        }

        function mergeIntoFolderStore(target, incoming, overwriteExisting = false) {
            const norm = normalizeFolderStore(incoming);
            let changed = false;
            target.meta = target.meta || {};
            for (const [cid, info] of Object.entries(norm.meta || {})) {
                if (overwriteExisting || !target.meta[cid] || !target.meta[cid].name || target.meta[cid].name === "Direct Message") {
                    const prevM = JSON.stringify(target.meta[cid] || null);
                    const nextM = JSON.stringify(info);
                    if (prevM !== nextM) {
                        target.meta[cid] = info;
                        changed = true;
                    }
                }
            }
            for (const [uid, list] of Object.entries(norm.byAccount)) {
                if (overwriteExisting || !Object.prototype.hasOwnProperty.call(target.byAccount, uid)) {
                    const prevStr = JSON.stringify(target.byAccount[uid] || null);
                    const nextStr = JSON.stringify(list);
                    if (prevStr !== nextStr) {
                        target.byAccount[uid] = list;
                        changed = true;
                    }
                }
            }
            if (target.legacy.length === 0 && norm.legacy.length > 0 && Object.keys(target.byAccount).length === 0) {
                target.legacy = norm.legacy;
                changed = true;
            }
            return changed;
        }

        function loadFolderStore() {
            const store = { version: 2, byAccount: {}, legacy: [], meta: {} };
            try {
                // 1. Disk folders.json injected by loader.js (highest priority)
                if (window.__skycordDiskFolders) mergeIntoFolderStore(store, window.__skycordDiskFolders);
                // 2. Per-account settings in config.json
                const byAccSetting = api.settings.get("foldersByAccount", null);
                if (byAccSetting && typeof byAccSetting === "object") {
                    mergeIntoFolderStore(store, { version: 2, byAccount: byAccSetting });
                }
                // 3. Per-account localStorage v2
                try {
                    const lsV2 = JSON.parse(localStorage.getItem("skycord_dm_folders_v2") || "null");
                    if (lsV2) mergeIntoFolderStore(store, lsV2);
                } catch { }
                // 4. Legacy flat fallbacks (only kept in `legacy` until claimed by their real owner account)
                if (store.legacy.length === 0 && Object.keys(store.byAccount).length === 0) {
                    const legacySetting = api.settings.get("folders", null);
                    if (Array.isArray(legacySetting) && legacySetting.length > 0) {
                        store.legacy = sanitizeFolders(legacySetting);
                    }
                }
                if (store.legacy.length === 0 && Object.keys(store.byAccount).length === 0) {
                    try {
                        const lsOld = JSON.parse(localStorage.getItem("skycord_dm_folders") || localStorage.getItem("beecord_dm_folders") || "null");
                        if (Array.isArray(lsOld) && lsOld.length > 0) {
                            store.legacy = sanitizeFolders(lsOld);
                        }
                    } catch { }
                }
            } catch (err) {
                api.log("loadFolderStore error:", err && err.message ? err.message : String(err));
            }
            return store;
        }

        let folderStore = loadFolderStore();
        let state = { folders: [] };

        loadFromIDB(raw => {
            if (!running) return;
            if (mergeIntoFolderStore(folderStore, raw)) {
                syncAccountFolders(getDMListUl(), true);
                scheduleReconcile(0);
            }
        });

        api.on(window, "skycord-cloud-sync", e => {
            if (!running) return;
            const d = e && e.detail;
            if (d && d.foldersChanged === false) return;
            const incoming = (d && d.folders) || window.__skycordDiskFolders;
            if (!incoming) return;
            if (saveStateTimer) { clearTimeout(saveStateTimer); saveStateTimer = 0; }
            saveStateDirty = false;
            if (mergeIntoFolderStore(folderStore, incoming, true)) {
                const payload = { version: 2, byAccount: folderStore.byAccount, meta: folderStore.meta || {} };
                if (folderStore.legacy && folderStore.legacy.length > 0) payload.legacy = folderStore.legacy;
                window.__skycordDiskFolders = payload;
                try { localStorage.setItem("skycord_dm_folders_v2", JSON.stringify(payload)); } catch { }
                saveToIDB(payload);
                resetAccountDomAndCaches();
                syncAccountFolders(getDMListUl(), true);
                scheduleReconcile(0);
            }
        });

        function buildFolderMetaSnapshot() {
            const out = Object.assign({}, folderStore.meta || {});
            try {
                for (const list of Object.values(folderStore.byAccount || {})) {
                    if (!Array.isArray(list)) continue;
                    for (const f of list) {
                        for (const cid of (f && f.channelIds) || []) {
                            const id = String(cid);
                            let ch = null;
                            try { ch = stores.channels && stores.channels.getChannel ? stores.channels.getChannel(id) : null; } catch { }
                            if (!ch) ch = cachedChannels[id];
                            if (!ch) continue;
                            const rawRecs = Array.isArray(ch.rawRecipients) ? ch.rawRecipients : [];
                            const recIds = Array.isArray(ch.recipients) ? ch.recipients : rawRecs.map(r => r && r.id).filter(Boolean);
                            const isGroup = ch.type === 3 || recIds.length > 1;
                            if (isGroup) {
                                const recUsers = recIds.map(rid => {
                                    try { return (stores.users && stores.users.getUser && stores.users.getUser(rid)) || rawRecs.find(r => r && String(r.id) === String(rid)); } catch { return null; }
                                }).filter(Boolean);
                                const name = ch.name || recUsers.map(u => u.globalName || u.username).filter(Boolean).join(", ") || "Group DM";
                                const avatar = ch.icon ? `https://cdn.discordapp.com/channel-icons/${ch.id}/${ch.icon}.webp?size=64` : "";
                                out[id] = { name, avatar, recipientId: "", isGroup: true };
                            } else {
                                const rid = String(recIds[0] || (rawRecs[0] && rawRecs[0].id) || "");
                                let user = rawRecs[0] || null;
                                try { if (rid && stores.users && stores.users.getUser) user = stores.users.getUser(rid) || user; } catch { }
                                let nick = null;
                                try { if (rid && stores.relationship && stores.relationship.getNickname) nick = stores.relationship.getNickname(rid); } catch { }
                                const name = ch.name || nick || (user && (user.globalName || user.username)) || "";
                                const avatar = (user && user.avatar) ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.webp?size=64` : "";
                                if (name || rid) out[id] = { name, avatar, recipientId: rid, isGroup: false };
                            }
                        }
                    }
                }
            } catch { }
            folderStore.meta = out;
            return out;
        }

        function persistFolderStore() {
            const meta = buildFolderMetaSnapshot();
            const payload = { version: 2, byAccount: folderStore.byAccount, meta };
            if (folderStore.legacy && folderStore.legacy.length > 0) payload.legacy = folderStore.legacy;
            window.__skycordDiskFolders = payload;
            api.settings.set("foldersByAccount", folderStore.byAccount);
            if (!payload.legacy) {
                // Clear flat legacy keys once migrated so other accounts never inherit them
                if (api.settings.get("folders", null)) api.settings.set("folders", null);
                try { localStorage.removeItem("skycord_dm_folders"); } catch { }
                try { localStorage.removeItem("beecord_dm_folders"); } catch { }
            }
            try { localStorage.setItem("skycord_dm_folders_v2", JSON.stringify(payload)); } catch { }
            saveToIDB(payload);
            sendCmd("save-folders:" + JSON.stringify(payload));
        }

        function flushSaveState() {
            if (saveStateTimer) { clearTimeout(saveStateTimer); saveStateTimer = 0; }
            if (!saveStateDirty) return;
            saveStateDirty = false;
            const uid = saveTargetAccountId || activeAccountId;
            if (!SNOW_RE.test(uid)) return; // Never write folders when logged out
            try {
                const clean = sanitizeFolders(state.folders);
                if (uid === activeAccountId) state.folders = clean;
                folderStore.byAccount[uid] = clean;
                persistFolderStore();
            } catch (err) {
                api.log("saveState error:", err && err.message ? err.message : String(err));
            }
        }

        function saveState(immediate = false) {
            if (!SNOW_RE.test(activeAccountId)) return; // Ignore writes while logged out
            try {
                const clean = sanitizeFolders(state.folders);
                state.folders = clean;
                folderStore.byAccount[activeAccountId] = clean;
                saveTargetAccountId = activeAccountId;
                saveStateDirty = true;
                if (immediate) {
                    flushSaveState();
                    return;
                }
                if (saveStateTimer) clearTimeout(saveStateTimer);
                saveStateTimer = setTimeout(flushSaveState, 250);
            } catch (err) {
                api.log("saveState error:", err && err.message ? err.message : String(err));
            }
        }
        api.on(window, "beforeunload", flushSaveState);
        api.on(window, "pagehide", flushSaveState);

        function getCurrentAccountId() {
            try {
                let uStore = (typeof stores !== "undefined" && stores && stores.users) ? stores.users : null;
                if (!uStore && api.stores && api.stores.get) uStore = api.stores.get("UserStore");
                const me = uStore && typeof uStore.getCurrentUser === "function" ? uStore.getCurrentUser() : null;
                const id = me && me.id ? String(me.id) : "";
                return SNOW_RE.test(id) ? id : "";
            } catch {
                return "";
            }
        }

        function resetAccountDomAndCaches() {
            try { closeBdfMenu(false); } catch { }
            try { closeFolderModal(); } catch { }
            dmNodes.clear();
            folderNodes.clear();
            try { loadMoreBtn = null; } catch { }
            cachedFiberOrder = [];
            lastUnfiledIds = [];
            lastTopHeight = 0;
            lastUlChildCount = 0;
            unfiledLimit = 40;
            for (const k of Object.keys(cachedChannels)) delete cachedChannels[k];
            for (const k of Object.keys(cachedStatus)) delete cachedStatus[k];
            for (const u of document.querySelectorAll("ul.bdf-managed-ul")) {
                u.classList.remove("bdf-managed-ul");
                u.style.removeProperty("--bdf-ul-min-h");
            }
            for (const el of document.querySelectorAll(".bdf-frozen-scroller")) el.classList.remove("bdf-frozen-scroller");
            for (const el of document.querySelectorAll(".bdf-scroll-host")) el.classList.remove("bdf-scroll-host");
            const rootContainer = document.getElementById("bdf-folders-container");
            if (rootContainer) rootContainer.remove();
        }

        function getKnownAccountDmIds(ul) {
            const set = new Set();
            try {
                if (typeof stores !== "undefined" && stores) {
                    if (stores.privateSort && typeof stores.privateSort.getPrivateChannelIds === "function") {
                        for (const id of (stores.privateSort.getPrivateChannelIds() || [])) set.add(String(id));
                    }
                    if (stores.channels && typeof stores.channels.getSortedPrivateChannels === "function") {
                        for (const ch of (stores.channels.getSortedPrivateChannels() || [])) {
                            if (ch && ch.id) set.add(String(ch.id));
                        }
                    }
                }
                if (ul) {
                    for (const a of ul.querySelectorAll('a[href^="/channels/@me/"]')) {
                        const m = /\/channels\/@me\/(\d+)/.exec(a.getAttribute("href") || "");
                        if (m) set.add(m[1]);
                    }
                }
            } catch { }
            return set;
        }

        function syncAccountFolders(ul, forceReload = false) {
            const uid = getCurrentAccountId();
            if (uid !== activeAccountId) {
                // Save pending edits under the PREVIOUS account before swapping!
                if (saveStateDirty && SNOW_RE.test(activeAccountId)) flushSaveState();
                saveStateDirty = false;
                saveTargetAccountId = "";
                activeAccountId = uid;
                resetAccountDomAndCaches();
                if (!uid) {
                    state = { folders: [] };
                    return false;
                }
                forceReload = true;
            }
            if (!uid) {
                if (state.folders.length > 0) state = { folders: [] };
                return false;
            }

            if (Object.prototype.hasOwnProperty.call(folderStore.byAccount, uid)) {
                if (forceReload) {
                    state = { folders: sanitizeFolders(folderStore.byAccount[uid]) };
                }
                return true;
            }

            // Account has no dedicated entry yet: only claim old flat `legacy` folders if they actually match this account's DM channels!
            if (folderStore.legacy && folderStore.legacy.length > 0) {
                const myDms = getKnownAccountDmIds(ul);
                if (myDms.size > 0) {
                    let matched = false;
                    for (const f of folderStore.legacy) {
                        if (f.channelIds && f.channelIds.some(cid => myDms.has(String(cid)))) {
                            matched = true;
                            break;
                        }
                    }
                    if (matched) {
                        const claimed = sanitizeFolders(folderStore.legacy);
                        folderStore.byAccount[uid] = claimed;
                        folderStore.legacy = [];
                        state = { folders: claimed };
                        persistFolderStore();
                        api.log("DM Folders: migrated legacy folders to account " + uid);
                        return true;
                    }
                }
            }

            if (forceReload) state = { folders: [] };
            return true;
        }

        function findFolderOfChannel(channelId) {
            const target = String(channelId);
            for (const f of state.folders) {
                if (f.channelIds.includes(target)) return f;
            }
            return null;
        }

        function findFolderById(folderId) {
            const target = String(folderId);
            return state.folders.find(f => f.id === target) || null;
        }

        // ==================== Icons & CSS (100% Theme Variable Aware) ====================
        const ICONS = {
            folder: (color) =>
                `<svg viewBox="0 0 24 24" class="bdf-icon-svg" style="fill:${color};"><path d="M10 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z"/></svg>`,
            chevron:
                `<svg viewBox="0 0 24 24"><path fill="currentColor" d="M16.59 8.59L12 13.17 7.41 8.59 6 10l6 6 6-6z"/></svg>`,
            arrowUp:
                `<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><path d="M12 4l-6 6 1.41 1.41L11 7.83V20h2V7.83l3.59 3.58L18 10z"/></svg>`,
            arrowDown:
                `<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><path d="M12 20l6-6-1.41-1.41L13 16.17V4h-2v12.17l-3.59-3.58L6 14z"/></svg>`,
            settings:
                `<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58a.49.49 0 0 0 .12-.61l-1.92-3.32a.488.488 0 0 0-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54a.484.484 0 0 0-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58a.49.49 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z"/></svg>`,
            trash:
                `<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M15 4V3H9v1H4v2h1v13c0 1.1.9 2 2 2h10c1.1 0 2-.9 2-2V6h1V4h-5zm2 15H7V6h10v13zM9 8h2v9H9zm4 0h2v9h-2z"/></svg>`,
            close:
                `<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M18.4 4L12 10.4L5.6 4L4 5.6L10.4 12L4 18.4L5.6 20L12 13.6L18.4 20L20 18.4L13.6 12L20 5.6L18.4 4Z"/></svg>`,
            pin:
                `<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><path d="M16 12V4h1V2H7v2h1v8l-2 2v2h5.2v6h1.6v-6H18v-2l-2-2z"/></svg>`,
            mobile:
                `<svg viewBox="0 0 24 24" width="10" height="10" fill="currentColor"><path d="M15.5 1h-8C6.12 1 5 2.12 5 3.5v17C5 21.88 6.12 23 7.5 23h8c1.38 0 2.5-1.12 2.5-2.5v-17C18 2.12 16.88 1 15.5 1zm-4 21c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zm4.5-4H7V4h9v14z"/></svg>`
        };

        api.addStyle(`
            /* Decoupled GPU-composited folder scroller (ZERO Discord React virtualizer onScroll while scrolling folders!) */
            .bdf-scroll-host {
                display: flex !important;
                flex-direction: column !important;
                min-height: 0 !important;
                overflow: hidden !important;
            }
            .bdf-frozen-scroller {
                position: relative !important;
                flex: 0 0 auto !important;
                height: auto !important;
                min-height: 0 !important;
                max-height: 220px !important;
                overflow: hidden !important;
                padding-bottom: 0 !important;
                margin-bottom: 0 !important;
            }
            .bdf-frozen-scroller > ul.bdf-managed-ul {
                height: auto !important;
                min-height: 0 !important;
                padding-bottom: 0 !important;
                margin-bottom: 0 !important;
            }
            .bdf-folders-root {
                display: flex;
                flex-direction: column;
                width: 100%;
                margin: 0;
                padding: 0;
                box-sizing: border-box;
                contain: layout style;
            }
            #bdf-folders-container.bdf-folders-own-scroller {
                display: block !important;
                flex: 1 1 0 !important;
                min-height: 0 !important;
                height: 0;
                overflow-y: auto !important;
                overflow-x: hidden !important;
                overscroll-behavior: contain;
                padding: 2px 0 132px 0 !important;
                contain: strict;
                will-change: scroll-position;
                scrollbar-width: thin;
                scrollbar-color: var(--scrollbar-thin-thumb, #262626) transparent;
            }
            #bdf-folders-container.bdf-folders-own-scroller::-webkit-scrollbar {
                width: 6px;
            }
            #bdf-folders-container.bdf-folders-own-scroller::-webkit-scrollbar-track {
                background: transparent;
            }
            #bdf-folders-container.bdf-folders-own-scroller::-webkit-scrollbar-thumb {
                background: var(--scrollbar-thin-thumb, #262626);
                border-radius: 4px;
            }

            #bdf-folders-container.bdf-scrolling .bdf-folder-block,
            #bdf-folders-container.bdf-scrolling .bdf-unfiled-list {
                pointer-events: none !important;
            }

            .bdf-folder-block {
                display: flex;
                flex-direction: column;
                flex-shrink: 0;
                margin: 4px 8px 8px 8px;
                border-radius: var(--radius-lg, 10px);
                background: color-mix(in srgb, var(--bdf-folder-color, var(--brand-500, #9dbfea)) 4.5%, var(--background-surface-high, rgba(255, 255, 255, 0.025)));
                border: 1px solid color-mix(in srgb, var(--bdf-folder-color, var(--brand-500, #9dbfea)) 20%, var(--border-subtle, #1f242c));
                position: relative;
                contain: layout style;
            }

            /* Theme-aware folder header (rounded top corners -> no full-folder overflow:hidden GPU clip mask!) */
            .bdf-folder-header {
                display: flex;
                align-items: center;
                justify-content: space-between;
                flex-shrink: 0;
                height: 34px;
                padding: 0 8px 0 9px;
                margin: 0;
                border-radius: 9px 9px 0 0;
                border: 0;
                border-bottom: 1px solid color-mix(in srgb, var(--bdf-folder-color, var(--brand-500, #9dbfea)) 14%, rgba(255, 255, 255, 0.04));
                cursor: pointer;
                user-select: none;
                position: relative;
                box-sizing: border-box;
                background: color-mix(in srgb, var(--bdf-folder-color, var(--brand-500, #9dbfea)) 10%, transparent);
                contain: layout style paint;
            }
            .bdf-folder-header.bdf-collapsed {
                border-radius: 9px;
                border-bottom-color: transparent;
            }
            .bdf-folder-header:hover {
                background: color-mix(in srgb, var(--bdf-folder-color, var(--brand-500, #9dbfea)) 17%, transparent);
            }
            .bdf-folder-header.bdf-drop-hover {
                background: color-mix(in srgb, var(--brand-500, #e86472) 22%, transparent) !important;
                box-shadow: inset 0 0 0 1px var(--brand-500, #e86472) !important;
            }

            .bdf-left {
                display: flex;
                align-items: center;
                gap: 7px;
                min-width: 0;
                flex: 1;
            }
            .bdf-chevron {
                display: inline-flex;
                align-items: center;
                justify-content: center;
                width: 14px;
                height: 14px;
                color: var(--channels-default, #7c8ea6);
                transition: transform 0.18s cubic-bezier(0.4, 0, 0.2, 1), color 0.14s ease;
                flex-shrink: 0;
            }
            .bdf-chevron svg {
                width: 14px;
                height: 14px;
                fill: currentColor;
            }
            .bdf-folder-header.bdf-collapsed .bdf-chevron {
                transform: rotate(-90deg);
            }
            .bdf-folder-header:hover .bdf-chevron {
                color: var(--interactive-hover, #f1f6ff);
            }
            .bdf-icon-wrap {
                display: inline-flex;
                align-items: center;
                justify-content: center;
                width: 22px;
                height: 22px;
                border-radius: 6px;
                background: color-mix(in srgb, var(--bdf-folder-color, var(--brand-500, #9dbfea)) 16%, rgba(0, 0, 0, 0.25));
                border: 1px solid color-mix(in srgb, var(--bdf-folder-color, var(--brand-500, #9dbfea)) 34%, transparent);
                flex-shrink: 0;
                transition: transform 0.14s ease;
            }
            .bdf-folder-header:hover .bdf-icon-wrap {
                transform: scale(1.05);
            }
            .bdf-icon-svg {
                width: 13px;
                height: 13px;
            }
            .bdf-name {
                font-family: var(--font-primary, "gg sans", "Noto Sans", sans-serif) !important;
                font-size: 11.5px !important;
                font-weight: 700 !important;
                text-transform: uppercase !important;
                letter-spacing: 0.05em !important;
                color: color-mix(in srgb, var(--bdf-folder-color, var(--brand-500, #9dbfea)) 25%, var(--header-primary, #e8ecf2)) !important;
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
                transition: color 0.14s ease;
            }
            .bdf-folder-header:hover .bdf-name {
                color: var(--interactive-hover, #f1f6ff) !important;
            }
            .bdf-badge {
                font-family: var(--font-primary, "gg sans", sans-serif);
                font-size: 10px;
                font-weight: 700;
                line-height: 14px;
                background: color-mix(in srgb, var(--bdf-folder-color, var(--brand-500, #9dbfea)) 15%, rgba(255, 255, 255, 0.04));
                border: 1px solid color-mix(in srgb, var(--bdf-folder-color, var(--brand-500, #9dbfea)) 30%, transparent);
                color: color-mix(in srgb, var(--bdf-folder-color, var(--brand-500, #9dbfea)) 55%, #e8ecf2);
                padding: 1px 6px;
                border-radius: 999px;
                flex-shrink: 0;
                margin-left: 2px;
            }
            .bdf-unread-dot {
                width: 7px;
                height: 7px;
                border-radius: 50%;
                background: var(--bc-user-accent, var(--brand-500, var(--ig-accent, #ffffff)));
                box-shadow: 0 0 6px color-mix(in srgb, var(--bc-user-accent, var(--brand-500, var(--ig-accent, #ffffff))) 68%, transparent);
                flex-shrink: 0;
                margin-left: 4px;
            }

            .bdf-actions {
                display: flex;
                align-items: center;
                gap: 2px;
                opacity: 0;
                transition: opacity 0.12s ease;
                flex-shrink: 0;
            }
            .bdf-folder-header:hover .bdf-actions,
            .bdf-folder-header:focus-within .bdf-actions {
                opacity: 1;
            }
            .bdf-btn-action {
                background: transparent;
                border: none;
                color: var(--channels-default, #7c8ea6);
                cursor: pointer;
                padding: 3px;
                border-radius: var(--radius-xs, 4px);
                display: inline-flex;
                align-items: center;
                justify-content: center;
                transition: color 0.12s ease, background 0.12s ease;
            }
            .bdf-btn-action:hover {
                color: var(--interactive-active, #f1f6ff);
                background: var(--background-modifier-hover, rgba(255, 255, 255, 0.08));
            }
            .bdf-btn-action:disabled {
                opacity: 0.25;
                cursor: default;
                pointer-events: none;
            }
            .bdf-btn-action.bdf-action-ungroup:hover {
                color: var(--status-danger, #f0757c);
                background: color-mix(in srgb, var(--status-danger, #f0757c) 15%, transparent);
            }

            /* Folder tree spine + member items (no overflow:hidden mask or tall gradient -> pure GPU scroll) */
            .bdf-folder-items {
                display: flex;
                flex-direction: column;
                flex-shrink: 0;
                position: relative;
                margin: 0;
                padding: 4px 4px 5px 12px;
                box-sizing: border-box;
                contain: layout style;
            }
            .bdf-folder-items::before {
                content: "";
                position: absolute;
                left: 19px;
                top: 4px;
                bottom: 14px;
                width: 2px;
                background: color-mix(in srgb, var(--bdf-folder-color, var(--brand-500, #9dbfea)) 42%, transparent);
                border-radius: 2px;
                pointer-events: none;
            }

            /* Shared DM Row Style (Folder members & Unfiled DMs) — pure static GPU-friendly rows, zero per-row layout stalls */
            .bdf-dm-item {
                display: flex;
                align-items: center;
                flex-shrink: 0;
                height: 42px;
                padding: 0 8px;
                margin: 1px 4px 1px 12px;
                border-radius: var(--radius-md, 6px);
                border: 1px solid transparent;
                cursor: pointer;
                user-select: none;
                position: relative;
                box-sizing: border-box;
                background: transparent;
                text-decoration: none;
                color: inherit;
                contain: layout style;
            }
            .bdf-dm-item:hover {
                background: var(--background-modifier-hover, rgba(255, 255, 255, 0.05));
            }
            .bdf-folder-items .bdf-dm-item:hover {
                background: color-mix(in srgb, var(--bdf-item-color, var(--brand-500, #9dbfea)) 10%, rgba(255, 255, 255, 0.03));
                border-color: color-mix(in srgb, var(--bdf-item-color, var(--brand-500, #9dbfea)) 18%, transparent);
            }
            .bdf-dm-item.bdf-selected {
                background: var(--background-modifier-selected, rgba(157, 191, 234, 0.15)) !important;
                border-color: color-mix(in srgb, var(--bdf-item-color, var(--brand-500, #9dbfea)) 34%, transparent) !important;
            }
            .bdf-folder-items .bdf-dm-item.bdf-selected {
                background: color-mix(in srgb, var(--bdf-item-color, var(--brand-500, #9dbfea)) 17%, rgba(255, 255, 255, 0.04)) !important;
                box-shadow: inset 2px 0 0 var(--bdf-item-color, var(--brand-500, #9dbfea));
            }
            .bdf-dm-item::before {
                content: "";
                position: absolute;
                left: -6px;
                top: 20px;
                width: 6px;
                height: 2px;
                background: color-mix(in srgb, var(--bdf-item-color, var(--brand-500, #9dbfea)) 42%, var(--border-subtle, rgba(255, 255, 255, 0.08)));
                border-radius: 1px;
                pointer-events: none;
            }

            .bdf-unfiled-list {
                display: flex;
                flex-direction: column;
                flex-shrink: 0;
                width: 100%;
                margin: 2px 0 8px 0;
                padding: 0;
                box-sizing: border-box;
            }
            .bdf-unfiled-list .bdf-dm-item {
                margin: 1px 8px;
            }
            .bdf-unfiled-list .bdf-dm-item::before {
                display: none;
            }

            /* Avatar & Status Indicator */
            .bdf-dm-avatar-wrap {
                width: 32px;
                height: 32px;
                position: relative;
                flex-shrink: 0;
                margin-right: 12px;
                margin-left: 2px;
            }
            .bdf-dm-avatar {
                width: 32px;
                height: 32px;
                border-radius: 50%;
                object-fit: cover;
                background: var(--background-surface-highest, #131b27);
                display: block;
            }
            .bdf-dm-status-dot {
                position: absolute;
                right: -2px;
                bottom: -2px;
                width: 10px;
                height: 10px;
                border-radius: 50%;
                border: 2px solid var(--background-base-lower, var(--background-secondary, #080c12));
                box-sizing: content-box;
                display: flex;
                align-items: center;
                justify-content: center;
                pointer-events: none;
            }
            .bdf-status-online { background: var(--status-positive, #67d691); }
            .bdf-status-idle { background: var(--status-warning, #f4ca6c); }
            .bdf-status-dnd { background: var(--status-danger, #f0757c); }
            .bdf-status-offline { background: var(--text-muted, #687a92); }
            .bdf-dm-status-dot.bdf-status-mobile {
                width: 11px;
                height: 13px;
                border-radius: 3px;
                background: var(--background-base-lower, var(--background-secondary, #080c12));
                color: var(--status-positive, #67d691);
                border-width: 1.5px;
            }
            .bdf-dnd-minus {
                width: 6px;
                height: 2px;
                background: var(--background-base-lower, var(--background-secondary, #080c12));
                border-radius: 1px;
            }
            .bdf-idle-moon {
                width: 4px;
                height: 4px;
                border-radius: 50%;
                box-shadow: 2px -1px 0 0 var(--background-base-lower, var(--background-secondary, #080c12));
                transform: translate(-1px, 1px);
            }

            .bdf-dm-main {
                display: flex;
                flex-direction: column;
                justify-content: center;
                min-width: 0;
                flex: 1;
                overflow: hidden;
            }
            .bdf-dm-text-wrap {
                display: flex;
                align-items: center;
                min-width: 0;
                width: 100%;
                overflow: hidden;
            }
            .bdf-dm-name {
                font-family: var(--font-primary, "gg sans", "Noto Sans", sans-serif) !important;
                font-size: 16px !important;
                font-weight: 500 !important;
                line-height: 20px !important;
                color: var(--channels-default, #7c8ea6) !important;
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
            }
            .bdf-dm-item:hover .bdf-dm-name {
                color: var(--interactive-hover, #f1f6ff) !important;
            }
            .bdf-dm-item.bdf-selected .bdf-dm-name,
            .bdf-dm-item.bdf-unread .bdf-dm-name {
                color: var(--interactive-active, #f1f6ff) !important;
                font-weight: 600 !important;
            }
            .bdf-dm-subtext {
                font-family: var(--font-primary, "gg sans", "Noto Sans", sans-serif);
                font-size: 12px;
                line-height: 15px;
                color: var(--text-muted, #687a92);
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
            }

            .bdf-clan-tag {
                display: inline-flex;
                align-items: center;
                margin-left: 6px;
                padding: 1px 4px;
                border-radius: var(--radius-xs, 4px);
                background: var(--background-surface-higher, rgba(255, 255, 255, 0.08));
                border: 1px solid var(--border-faint, transparent);
                color: var(--header-secondary, #b6c5d9);
                font-size: 10px;
                font-weight: 700;
                font-family: var(--font-primary, "gg sans", sans-serif);
                letter-spacing: 0.2px;
                flex-shrink: 0;
            }
            .bdf-mention-badge {
                background: var(--status-danger, var(--brand-500, #e86472));
                color: var(--button-filled-brand-text, #ffffff);
                font-family: var(--font-primary, "gg sans", sans-serif);
                font-size: 11px;
                font-weight: 700;
                min-width: 16px;
                height: 16px;
                padding: 0 5px;
                border-radius: 8px;
                display: inline-flex;
                align-items: center;
                justify-content: center;
                margin-left: 6px;
                flex-shrink: 0;
                box-sizing: border-box;
            }
            .bdf-dm-pin {
                display: inline-flex;
                align-items: center;
                justify-content: center;
                color: var(--icon-muted, var(--channels-default, #7c8ea6));
                opacity: 0.78;
                margin-left: 6px;
                flex-shrink: 0;
            }
            .bdf-btn-remove-dm {
                display: none;
                align-items: center;
                justify-content: center;
                width: 18px;
                height: 18px;
                border-radius: 50%;
                background: transparent;
                border: none;
                color: var(--text-muted, #687a92);
                cursor: pointer;
                padding: 0;
                margin-left: 6px;
                flex-shrink: 0;
                transition: color 0.12s ease, background 0.12s ease;
            }
            .bdf-dm-item:hover .bdf-btn-remove-dm {
                display: inline-flex;
            }
            .bdf-btn-remove-dm:hover {
                color: var(--interactive-active, #f1f6ff);
                background: var(--background-modifier-hover, rgba(255, 255, 255, 0.12));
            }

            .bdf-load-more {
                margin: 6px 10px 10px;
                padding: 7px 10px;
                border-radius: var(--radius-sm, 4px);
                border: 1px solid var(--border-subtle, #1c2635);
                background: var(--background-surface-high, rgba(255, 255, 255, 0.04));
                color: var(--channels-default, #7c8ea6);
                font-family: var(--font-primary, "gg sans", sans-serif);
                font-size: 12px;
                font-weight: 600;
                text-align: center;
                cursor: pointer;
                transition: background 0.12s ease, color 0.12s ease, border-color 0.12s ease;
            }
            .bdf-load-more:hover {
                background: var(--background-modifier-hover, rgba(255, 255, 255, 0.08));
                color: var(--interactive-active, #f1f6ff);
                border-color: var(--border-normal, #253447);
            }

            /* Virtualizer-safe ul management — zero :has() selectors so scrolling DM folders hits 500+ FPS */
            ul.bdf-managed-ul {
                height: auto !important;
                min-height: var(--bdf-ul-min-h, 0px) !important;
            }
            ul.bdf-managed-ul > h2 ~ *,
            ul.bdf-managed-ul > [class*="privateChannelsHeaderContainer"] ~ *,
            ul.bdf-managed-ul > [data-bdf-hide="1"],
            ul.bdf-managed-ul > li[style*="height"]:empty {
                display: none !important;
            }

            /* Drag & Drop Visuals (compositor-accelerated) */
            .bdf-drag-ghost {
                position: fixed;
                left: 0;
                top: 0;
                pointer-events: none;
                z-index: 99999;
                display: flex;
                align-items: center;
                gap: 8px;
                padding: 6px 12px;
                background: var(--background-floating, #101722);
                border: 1px solid var(--brand-500, #e86472);
                border-radius: var(--radius-md, 6px);
                box-shadow: 0 8px 24px rgba(0, 0, 0, 0.6);
                color: var(--header-primary, #f1f6ff);
                font-size: 13px;
                font-family: var(--font-primary, "gg sans", sans-serif);
                font-weight: 600;
                will-change: transform;
            }
            .bdf-drag-ghost img {
                width: 22px;
                height: 22px;
                border-radius: 50%;
                object-fit: cover;
            }
            .bdf-drag-ghost svg {
                width: 18px;
                height: 18px;
            }
            .bdf-drop-combine {
                position: relative;
                background: color-mix(in srgb, var(--brand-500, #e86472) 15%, transparent) !important;
                border-radius: var(--radius-sm, 4px);
                box-shadow: inset 0 0 0 1px var(--brand-500, #e86472) !important;
            }
            .bdf-drop-combine::after {
                content: attr(data-bdf-drop-label);
                position: absolute;
                right: 8px;
                top: 50%;
                transform: translateY(-50%);
                font-family: var(--font-primary, "gg sans", sans-serif);
                font-size: 10px;
                font-weight: 700;
                color: var(--brand-500, #e86472);
                background: var(--background-floating, #101722);
                border: 1px solid var(--border-subtle, #1c2635);
                padding: 2px 6px;
                border-radius: var(--radius-xs, 4px);
                pointer-events: none;
            }
            .bdf-insert-indicator {
                position: fixed;
                height: 2px;
                background: var(--brand-500, #e86472);
                box-shadow: 0 0 6px var(--brand-500, #e86472);
                border-radius: 2px;
                pointer-events: none;
                z-index: 99998;
            }

            /* Quick "Add to folder" + Unified DM Context Menu (100% theme-aware) */
            html[data-bdf-harvest="1"] [class*="layer_"]:has([role="menu"]),
            [data-bdf-hidden-native="1"] {
                opacity: 0 !important;
                pointer-events: none !important;
                position: fixed !important;
                left: -99999px !important;
                top: -99999px !important;
            }
            .bdf-ctxmenu {
                position: fixed;
                z-index: 100001;
                min-width: 232px;
                max-width: 295px;
                max-height: min(82vh, 660px);
                overflow-y: auto;
                scrollbar-width: thin;
                padding: 6px;
                border-radius: var(--radius-lg, 8px);
                background: var(--background-floating, #101722);
                border: 1px solid var(--border-subtle, #1c2635);
                box-shadow: 0 10px 30px rgba(0, 0, 0, 0.65);
                font-family: var(--font-primary, "gg sans", "Noto Sans", sans-serif);
                font-size: 13px;
                font-weight: 500;
                color: var(--text-normal, #c7d4e6);
                user-select: none;
            }
            .bdf-ctxmenu-head {
                padding: 5px 8px 5px;
                font-size: 10.5px;
                font-weight: 700;
                letter-spacing: 0.05em;
                color: var(--brand-500, #e86472);
                text-transform: uppercase;
            }
            .bdf-ctxmenu-empty {
                padding: 6px 8px;
                color: var(--text-muted, #687a92);
                font-size: 12px;
            }
            .bdf-ctxmenu-row {
                display: flex;
                align-items: center;
                gap: 9px;
                padding: 6px 8px;
                border-radius: var(--radius-xs, 4px);
                cursor: pointer;
                transition: background 0.1s ease, color 0.1s ease;
            }
            .bdf-ctxmenu-row:hover,
            .bdf-ctxmenu-row.open {
                background: var(--background-modifier-hover, rgba(155, 208, 255, 0.08));
                color: var(--interactive-hover, #f1f6ff);
            }
            .bdf-ctxmenu-row.danger {
                color: var(--text-danger, #e88080);
            }
            .bdf-ctxmenu-row.danger:hover,
            .bdf-ctxmenu-row.danger.open {
                background: rgba(232, 128, 128, 0.14);
                color: #ff9c9c;
            }
            .bdf-ctxmenu-row.disabled {
                opacity: 0.42;
                cursor: default;
                pointer-events: none;
            }
            .bdf-ctxmenu-dot {
                width: 9px;
                height: 9px;
                border-radius: 3px;
                flex: none;
            }
            .bdf-ctxmenu-ico {
                width: 15px;
                height: 15px;
                flex: none;
                display: inline-flex;
                align-items: center;
                justify-content: center;
                opacity: 0.88;
            }
            .bdf-ctxmenu-ico svg {
                width: 15px;
                height: 15px;
                display: block;
            }
            .bdf-ctxmenu-txt {
                flex: 1;
                min-width: 0;
                display: flex;
                flex-direction: column;
                gap: 1px;
            }
            .bdf-ctxmenu-label {
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
            }
            .bdf-ctxmenu-sub {
                font-size: 10.5px;
                font-weight: 400;
                color: var(--text-muted, #7c8390);
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
            }
            .bdf-ctxmenu-check {
                color: var(--brand-500, #e86472);
                font-weight: 700;
                flex: none;
            }
            .bdf-ctxmenu-caret {
                color: var(--text-muted, #7c8390);
                font-size: 14px;
                line-height: 1;
                flex: none;
            }
            .bdf-ctxmenu-sep {
                height: 1px;
                margin: 5px 4px;
                background: var(--border-subtle, #1c2635);
            }

            /* Edit Folder Modal (100% theme-aware) */
            .bdf-modal-backdrop {
                position: fixed;
                inset: 0;
                background: rgba(0, 0, 0, 0.72);
                z-index: 100000;
                display: flex;
                align-items: center;
                justify-content: center;
                animation: bdfFadeIn 0.12s ease;
            }
            @keyframes bdfFadeIn {
                from { opacity: 0; }
                to { opacity: 1; }
            }
            .bdf-modal {
                width: 420px;
                max-width: 90vw;
                background: var(--modal-background, var(--background-primary, #0b1018));
                border-radius: var(--radius-lg, 8px);
                border: 1px solid var(--border-normal, #253447);
                box-shadow: 0 18px 48px rgba(0, 0, 0, 0.68);
                display: flex;
                flex-direction: column;
                overflow: hidden;
                animation: bdfPop 0.14s cubic-bezier(0.22, 1, 0.36, 1);
            }
            @keyframes bdfPop {
                from { transform: scale(0.95); opacity: 0; }
                to { transform: scale(1); opacity: 1; }
            }
            .bdf-modal-header {
                padding: 15px 18px 12px;
                display: flex;
                align-items: center;
                justify-content: space-between;
                border-bottom: 1px solid var(--border-subtle, #1c2635);
            }
            .bdf-modal-title {
                font-size: 15px;
                font-weight: 700;
                color: var(--header-primary, #f1f6ff);
                display: flex;
                align-items: center;
                gap: 8px;
                font-family: var(--font-primary, "gg sans", sans-serif);
            }
            .bdf-modal-title svg {
                width: 18px;
                height: 18px;
            }
            .bdf-btn-close {
                background: transparent;
                border: none;
                color: var(--text-muted, #687a92);
                cursor: pointer;
                padding: 4px;
                border-radius: var(--radius-xs, 4px);
                display: flex;
                align-items: center;
                justify-content: center;
                transition: color 0.12s ease, background 0.12s ease;
            }
            .bdf-btn-close:hover {
                color: var(--interactive-active, #f1f6ff);
                background: var(--background-modifier-hover, rgba(255, 255, 255, 0.08));
            }
            .bdf-modal-body {
                padding: 18px;
                display: flex;
                flex-direction: column;
                gap: 15px;
            }
            .bdf-field {
                display: flex;
                flex-direction: column;
                gap: 7px;
            }
            .bdf-label {
                font-size: 11px;
                font-weight: 700;
                color: var(--header-secondary, #b6c5d9);
                text-transform: uppercase;
                letter-spacing: 0.04em;
                font-family: var(--font-primary, "gg sans", sans-serif);
            }
            .bdf-input-name {
                background: var(--input-background, var(--background-tertiary, #131b27));
                border: 1px solid var(--border-subtle, #1c2635);
                border-radius: var(--radius-xs, 4px);
                padding: 9px 11px;
                font-size: 14px;
                color: var(--text-strong, #f1f6ff);
                font-family: var(--font-primary, "gg sans", sans-serif);
                outline: none;
                transition: border-color 0.14s ease, box-shadow 0.14s ease;
            }
            .bdf-input-name:focus {
                border-color: var(--brand-500, #e86472);
                box-shadow: 0 0 0 2px color-mix(in srgb, var(--brand-500, #e86472) 25%, transparent);
            }
            .bdf-color-grid {
                display: grid;
                grid-template-columns: repeat(5, 1fr);
                gap: 8px;
            }
            .bdf-color-swatch {
                height: 32px;
                border-radius: var(--radius-md, 6px);
                border: 2px solid transparent;
                cursor: pointer;
                transition: transform 0.1s ease, border-color 0.1s ease;
            }
            .bdf-color-swatch:hover {
                transform: scale(1.05);
            }
            .bdf-color-swatch.bdf-selected {
                border-color: #ffffff;
                transform: scale(1.06);
                box-shadow: 0 0 8px rgba(255, 255, 255, 0.35);
            }
            .bdf-custom-color-row {
                display: flex;
                align-items: center;
                gap: 10px;
                margin-top: 2px;
                background: var(--input-background, var(--background-tertiary, #131b27));
                padding: 7px 11px;
                border-radius: var(--radius-xs, 4px);
                border: 1px solid var(--border-subtle, #1c2635);
            }
            .bdf-color-picker-input {
                width: 28px;
                height: 28px;
                border: none;
                border-radius: var(--radius-xs, 4px);
                cursor: pointer;
                background: transparent;
                padding: 0;
            }
            .bdf-hex-display {
                font-family: var(--font-code, monospace);
                font-size: 13px;
                font-weight: 700;
                color: var(--text-normal, #c7d4e6);
            }
            .bdf-modal-footer {
                padding: 12px 18px 15px;
                display: flex;
                align-items: center;
                justify-content: space-between;
                background: var(--modal-footer-background, var(--background-secondary, #080c12));
                border-top: 1px solid var(--border-subtle, #1c2635);
            }
            .bdf-btn {
                padding: 7px 16px;
                border-radius: var(--radius-xs, 4px);
                font-size: 13px;
                font-weight: 600;
                cursor: pointer;
                border: none;
                font-family: var(--font-primary, "gg sans", sans-serif);
                transition: background 0.12s ease, transform 0.1s ease;
            }
            .bdf-btn:active {
                transform: scale(0.97);
            }
            .bdf-btn-cancel {
                background: transparent;
                color: var(--text-normal, #c7d4e6);
            }
            .bdf-btn-cancel:hover {
                text-decoration: underline;
            }
            .bdf-btn-ungroup {
                background: color-mix(in srgb, var(--status-danger, #f0757c) 14%, transparent);
                color: var(--status-danger, #f0757c);
                border: 1px solid color-mix(in srgb, var(--status-danger, #f0757c) 32%, transparent);
            }
            .bdf-btn-ungroup:hover {
                background: var(--status-danger, #f0757c);
                color: #ffffff;
            }
            .bdf-btn-save {
                background: var(--button-filled-brand-background, var(--brand-500, #e86472));
                color: var(--button-filled-brand-text, #ffffff);
            }
            .bdf-btn-save:hover {
                background: var(--button-filled-brand-background-hover, var(--brand-560, #f27e8a));
            }
        `);

        // ==================== Discord Flux Stores & Data Helpers ====================
        const stores = {
            channels: null,
            privateSort: null,
            users: null,
            presence: null,
            readState: null,
            relationship: null,
            selected: null,
            pinned: null
        };

        function wireStore(st, fn) {
            if (!st || wiredStores.has(st) || typeof st.addChangeListener !== "function") return;
            wiredStores.add(st);
            try {
                st.addChangeListener(fn);
                storeCleanups.push(() => {
                    try { st.removeChangeListener(fn); } catch { }
                    wiredStores.delete(st);
                });
            } catch { }
        }

        function resolveStores() {
            const getS = (name, props) => {
                let s = null;
                try { if (api.stores && api.stores.get) s = api.stores.get(name); } catch { }
                if (!s && Array.isArray(props) && api.webpack && api.webpack.findByProps) {
                    try { s = api.webpack.findByProps(props, ...props); } catch { }
                }
                return s || null;
            };

            if (!stores.channels) stores.channels = getS("ChannelStore", ["getChannel", "getDMFromUserId"]);
            if (!stores.privateSort) stores.privateSort = getS("PrivateChannelSortStore", ["getPrivateChannelIds"]);
            if (!stores.users) stores.users = getS("UserStore", ["getCurrentUser", "getUser"]);
            if (!stores.presence) stores.presence = getS("PresenceStore", ["getStatus", "isMobileOnline"]);
            if (!stores.readState) stores.readState = getS("ReadStateStore", ["hasUnread", "getMentionCount"]);
            if (!stores.relationship) stores.relationship = getS("RelationshipStore", ["getNickname", "isFriend"]);
            if (!stores.selected) stores.selected = getS("SelectedChannelStore", ["getChannelId", "getCurrentlySelectedChannelId"]);
            if (!stores.pinned) {
                try { stores.pinned = api.stores && api.stores.get ? api.stores.get("PinnedChannelsStore") : null; } catch { }
            }
            if (!navUtils && api.webpack) {
                try { navUtils = api.webpack.findByProps(["transitionTo", "replaceWith"], "transitionTo") || null; } catch { }
            }

            // Wire each store independently as soon as it becomes available (handles late-loading stores)
            wireStore(stores.channels, () => scheduleReconcile(180));
            wireStore(stores.privateSort, () => scheduleReconcile(140));
            wireStore(stores.selected, () => syncSelectionOnly());
            wireStore(stores.pinned, () => scheduleReconcile(160));
            wireStore(stores.users, () => {
                if (getCurrentAccountId() !== activeAccountId) {
                    syncAccountFolders(getDMListUl(), true);
                    scheduleReconcile(0);
                } else {
                    scheduleSlowReconcile();
                }
            });
            wireStore(stores.presence, () => scheduleSlowReconcile());
            wireStore(stores.readState, () => { if (!document.hidden && getDMListUl()) scheduleReconcile(240); });
            wireStore(stores.relationship, () => scheduleSlowReconcile());
        }
        resolveStores();

        function getDMNav() {
            return document.querySelector('nav[class*="privateChannels_"], nav[aria-label*="Private Channels"], nav[aria-label*="Bezpośrednie"]');
        }

        function getDMListUl() {
            const nav = getDMNav();
            return nav ? (nav.querySelector('ul[class*="content_"]') || nav.querySelector("ul")) : null;
        }

        function getChannelIdFromHref(href) {
            if (!href) return null;
            const m = /\/channels\/@me\/(\d+)/.exec(href);
            return m ? m[1] : null;
        }

        function getActiveChannelId() {
            try {
                if (stores.selected && stores.selected.getChannelId) {
                    const id = stores.selected.getChannelId();
                    if (id) return String(id);
                }
            } catch { }
            const m = /\/channels\/@me\/(\d+)/.exec(window.location.pathname || "");
            return m ? m[1] : "";
        }

        function extractChannelsFromFiber(ul) {
            if (stores.channels && stores.privateSort && stores.presence) return;
            try {
                if (!ul) return;
                const key = Object.keys(ul).find(k => k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$"));
                let cur = key ? ul[key] : null;
                while (cur) {
                    const p = cur.memoizedProps;
                    if (p) {
                        if (p.channels && typeof p.channels === "object") {
                            for (const id of Object.keys(p.channels)) cachedChannels[id] = p.channels[id];
                        }
                        if (Array.isArray(p.privateChannelIds) && p.privateChannelIds.length > 0) {
                            cachedFiberOrder = p.privateChannelIds.map(String);
                        }
                        if (p.channels && Array.isArray(p.privateChannelIds)) break;
                    }
                    cur = cur.return;
                }
                if (!stores.presence) {
                    for (const li of ul.querySelectorAll('li:has(a[href*="/channels/@me/"])')) {
                        const a = li.querySelector('a[href*="/channels/@me/"]');
                        const chId = getChannelIdFromHref(a && a.getAttribute("href"));
                        if (!chId) continue;
                        const lk = Object.keys(li).find(k => k.startsWith("__reactFiber$"));
                        let lc = lk ? li[lk] : null;
                        while (lc) {
                            if (lc.memoizedProps && lc.memoizedProps.status) {
                                cachedStatus[chId] = {
                                    status: String(lc.memoizedProps.status).toLowerCase(),
                                    isMobile: !!lc.memoizedProps.isMobile
                                };
                                break;
                            }
                            lc = lc.return;
                        }
                    }
                }
            } catch { }
        }

        function getAllDMChannelIds(ul) {
            resolveStores();
            const seen = new Set();
            const out = [];
            const push = (id) => {
                if (!id) return;
                const s = String(id);
                if (!/^\d+$/.test(s) || seen.has(s)) return;
                seen.add(s);
                out.push(s);
            };

            try {
                if (stores.privateSort && stores.privateSort.getPrivateChannelIds) {
                    const ids = stores.privateSort.getPrivateChannelIds();
                    if (Array.isArray(ids)) ids.forEach(push);
                }
            } catch { }

            if (out.length === 0) {
                try {
                    if (stores.channels && stores.channels.getSortedPrivateChannels) {
                        const chs = stores.channels.getSortedPrivateChannels();
                        if (Array.isArray(chs)) chs.forEach(c => push(c && c.id));
                    }
                } catch { }
            }

            if (out.length === 0 && cachedFiberOrder.length > 0) {
                cachedFiberOrder.forEach(push);
            }

            if (out.length === 0) {
                try {
                    if (stores.channels && stores.channels.getMutablePrivateChannels) {
                        const map = stores.channels.getMutablePrivateChannels() || {};
                        Object.values(map).sort((a, b) => {
                            const la = a && a.lastMessageId ? BigInt(a.lastMessageId) : 0n;
                            const lb = b && b.lastMessageId ? BigInt(b.lastMessageId) : 0n;
                            return lb > la ? 1 : (lb < la ? -1 : 0);
                        }).forEach(c => push(c && c.id));
                    }
                } catch { }
            }

            if (out.length === 0 && ul) {
                ul.querySelectorAll('a[href*="/channels/@me/"]').forEach(a => push(getChannelIdFromHref(a.getAttribute("href"))));
            }

            if (out.length === 0) {
                Object.keys(cachedChannels).forEach(push);
            }

            return out;
        }

        function getDefaultAvatar(uid, user) {
            try {
                if (user && user.discriminator && user.discriminator !== "0") {
                    return `https://cdn.discordapp.com/embed/avatars/${Number(user.discriminator) % 5}.png`;
                }
                if (uid && /^\d+$/.test(String(uid))) {
                    return `https://cdn.discordapp.com/embed/avatars/${Number((BigInt(uid) >> 22n) % 6n)}.png`;
                }
            } catch { }
            return "https://cdn.discordapp.com/embed/avatars/0.png";
        }

        function formatActivityText(uid) {
            try {
                if (!uid || !stores.presence || typeof stores.presence.getActivities !== "function") return "";
                const acts = stores.presence.getActivities(uid);
                if (!Array.isArray(acts) || acts.length === 0) return "";
                const custom = acts.find(a => a && a.type === 4 && (a.state || (a.emoji && a.emoji.name)));
                if (custom) {
                    const em = custom.emoji && !custom.emoji.id && custom.emoji.name ? custom.emoji.name + " " : "";
                    return (em + (custom.state || "")).trim();
                }
                const act = acts.find(a => a && a.name);
                if (act) {
                    const prefix = act.type === 2 ? "Listening to " : act.type === 3 ? "Watching " : act.type === 1 ? "Streaming " : "Playing ";
                    return prefix + act.name;
                }
            } catch { }
            return "";
        }

        function isChannelUnreadFast(chId, ul, activeChId) {
            if (activeChId && chId === activeChId) return false;
            try {
                if (stores.readState) {
                    if (stores.readState.getMentionCount && Number(stores.readState.getMentionCount(chId)) > 0) return true;
                    if (stores.readState.hasUnread && stores.readState.hasUnread(chId)) return true;
                    return false;
                }
            } catch { }
            if (ul) {
                const a = ul.querySelector(`a[href="/channels/@me/${chId}"]`);
                const li = a && (a.closest("li") || a.parentElement);
                if (li && li.querySelector('[class*="numberBadge_"]')) return true;
            }
            return false;
        }

        // Background DM Channel Hydration: resolves folder DM channels that Discord hasn't loaded into ChannelStore yet
        let restApiMod = null;
        let privActionsMod = null;
        const hydratedTried = new Set();
        const hydrateQueue = [];
        let hydrateBusy = false;

        function getRestMod() {
            if (restApiMod) return restApiMod;
            try {
                if (api.webpack && api.webpack.findByProps) {
                    restApiMod = api.webpack.findByProps(["get", "post", "patch", "del"], "get") || null;
                }
            } catch { }
            return restApiMod;
        }
        function getPrivActionsMod() {
            if (privActionsMod) return privActionsMod;
            try {
                if (api.webpack && api.webpack.findByProps) {
                    privActionsMod = api.webpack.findByProps(["openPrivateChannel"], "openPrivateChannel") || null;
                }
            } catch { }
            return privActionsMod;
        }

        async function hydrateOneChannel(chId) {
            const rest = getRestMod();
            if (!rest || typeof rest.get !== "function") return null;
            try {
                const res = await rest.get({ url: `/channels/${chId}` });
                const ch = res && res.body;
                if (ch && ch.id) {
                    cachedChannels[chId] = ch;
                    // Feed real channel into Discord's Flux store so clicking & messaging works natively!
                    try {
                        if (api.flux && typeof api.flux.dispatch === "function") {
                            api.flux.dispatch({ type: "CHANNEL_CREATE", channel: ch });
                        }
                    } catch { }
                    const recs = Array.isArray(ch.recipients) ? ch.recipients : [];
                    const u0 = recs[0] && typeof recs[0] === "object" ? recs[0] : null;
                    if (u0) {
                        const rid = String(u0.id || "");
                        const name = ch.name || u0.global_name || u0.globalName || u0.username || "";
                        const avatar = u0.avatar ? `https://cdn.discordapp.com/avatars/${rid}/${u0.avatar}.webp?size=64` : "";
                        folderStore.meta = folderStore.meta || {};
                        if (name || rid) folderStore.meta[chId] = { name, avatar, recipientId: rid, isGroup: ch.type === 3 || recs.length > 1 };
                    }
                    return ch;
                }
            } catch { }
            return null;
        }

        function queueHydrateChannel(chId) {
            chId = String(chId);
            if (!SNOW_RE.test(chId) || hydratedTried.has(chId) || hydratedTried.size >= 40) return;
            hydratedTried.add(chId);
            hydrateQueue.push(chId);
            if (hydrateBusy) return;
            hydrateBusy = true;
            const runNext = async () => {
                while (running && hydrateQueue.length > 0) {
                    const nextId = hydrateQueue.shift();
                    const got = await hydrateOneChannel(nextId);
                    if (got && running) scheduleReconcile(120);
                    await new Promise(r => setTimeout(r, 260));
                }
                hydrateBusy = false;
            };
            runNext().catch(() => { hydrateBusy = false; });
        }

        function getChannelInfo(channelId) {
            channelId = String(channelId);
            let ch = null;
            try { if (stores.channels && stores.channels.getChannel) ch = stores.channels.getChannel(channelId); } catch { }
            if (!ch) ch = cachedChannels[channelId];

            const fallbackStatus = cachedStatus[channelId] || { status: "offline", isMobile: false };
            let unreadCount = 0;
            let hasUnread = false;
            let isPinned = false;
            try {
                if (stores.readState) {
                    if (stores.readState.getMentionCount) unreadCount = Number(stores.readState.getMentionCount(channelId)) || 0;
                    hasUnread = unreadCount > 0 || !!(stores.readState.hasUnread && stores.readState.hasUnread(channelId));
                }
                if (stores.pinned && stores.pinned.isPinned) isPinned = !!stores.pinned.isPinned(channelId);
            } catch { }

            if (ch) {
                const rawRecs = Array.isArray(ch.rawRecipients) ? ch.rawRecipients : [];
                const recIds = Array.isArray(ch.recipients) ? ch.recipients : rawRecs.map(r => r && r.id).filter(Boolean);
                const isGroup = ch.type === 3 || recIds.length > 1;

                if (isGroup) {
                    const recUsers = recIds.map(id => {
                        try { return (stores.users && stores.users.getUser && stores.users.getUser(id)) || rawRecs.find(r => r && String(r.id) === String(id)); } catch { return null; }
                    }).filter(Boolean);
                    const name = ch.name || recUsers.map(u => u.globalName || u.username).filter(Boolean).join(", ") || "Group DM";
                    const avatar = ch.icon
                        ? `https://cdn.discordapp.com/channel-icons/${ch.id}/${ch.icon}.webp?size=64`
                        : "https://cdn.discordapp.com/embed/avatars/1.png";
                    return { id: channelId, name, avatar, status: "none", isMobile: false, clan: "", subtext: recIds.length ? `${recIds.length + 1} Members` : "", unreadCount, hasUnread, isPinned, isGroup: true, recipients: recIds };
                }

                const uid = recIds[0] || (rawRecs[0] && rawRecs[0].id);
                let user = rawRecs[0] || null;
                try { if (uid && stores.users && stores.users.getUser) user = stores.users.getUser(uid) || user; } catch { }

                let nick = null;
                try { if (uid && stores.relationship && stores.relationship.getNickname) nick = stores.relationship.getNickname(uid); } catch { }

                const name = ch.name || nick || (user && (user.globalName || user.username)) || "Direct Message";
                const avatar = (user && user.avatar)
                    ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.webp?size=64`
                    : getDefaultAvatar(uid, user);
                const clanObj = user && (user.clan || user.primaryGuild || user.primary_guild);
                const clan = (clanObj && clanObj.tag) ? String(clanObj.tag) : "";

                let status = fallbackStatus.status;
                let isMobile = fallbackStatus.isMobile;
                try {
                    if (uid && stores.presence) {
                        if (stores.presence.getStatus) status = String(stores.presence.getStatus(uid) || "offline").toLowerCase();
                        if (stores.presence.isMobileOnline) isMobile = !!stores.presence.isMobileOnline(uid);
                    }
                } catch { }

                // Keep cached meta fresh for cross-device sync (so Mobile always knows real names/avatars/recipientIds)
                if (name && name !== "Direct Message") {
                    folderStore.meta = folderStore.meta || {};
                    const prev = folderStore.meta[channelId];
                    if (!prev || prev.name !== name || prev.avatar !== avatar || prev.recipientId !== (uid ? String(uid) : "")) {
                        folderStore.meta[channelId] = { name, avatar, recipientId: uid ? String(uid) : "", isGroup: false };
                    }
                }

                return { id: channelId, name, avatar, status, isMobile, clan, subtext: formatActivityText(uid), unreadCount, hasUnread, isPinned, isGroup: false, recipientId: uid ? String(uid) : "", recipients: uid ? [String(uid)] : [] };
            }

            // Channel isn't loaded into ChannelStore yet -> hydrate gently in background & show synced meta!
            queueHydrateChannel(channelId);

            const a = document.querySelector(`a[href*="/channels/@me/${channelId}"]`);
            if (a) {
                const nameEl = a.querySelector('[class*="name_"], [class*="channelName_"], [class*="username_"]');
                const img = a.querySelector('img[class*="avatar_"], img');
                const domName = (nameEl ? nameEl.textContent : "").trim();
                if (domName) {
                    return {
                        id: channelId,
                        name: domName,
                        avatar: img ? img.src : "https://cdn.discordapp.com/embed/avatars/0.png",
                        status: fallbackStatus.status,
                        isMobile: fallbackStatus.isMobile,
                        clan: "",
                        subtext: "",
                        unreadCount,
                        hasUnread,
                        isPinned,
                        isGroup: false
                    };
                }
            }

            const savedMeta = folderStore.meta && folderStore.meta[channelId];
            if (savedMeta && (savedMeta.name || savedMeta.recipientId)) {
                const rid = savedMeta.recipientId ? String(savedMeta.recipientId) : "";
                let mUser = null;
                try { if (rid && stores.users && stores.users.getUser) mUser = stores.users.getUser(rid); } catch { }
                let mStatus = fallbackStatus.status;
                let mMobile = fallbackStatus.isMobile;
                try {
                    if (rid && stores.presence) {
                        if (stores.presence.getStatus) mStatus = String(stores.presence.getStatus(rid) || "offline").toLowerCase();
                        if (stores.presence.isMobileOnline) mMobile = !!stores.presence.isMobileOnline(rid);
                    }
                } catch { }
                const mName = (mUser && (mUser.globalName || mUser.username)) || savedMeta.name || "Direct Message";
                const mAvatar = (mUser && mUser.avatar)
                    ? `https://cdn.discordapp.com/avatars/${mUser.id}/${mUser.avatar}.webp?size=64`
                    : (savedMeta.avatar || getDefaultAvatar(rid, mUser));
                return {
                    id: channelId,
                    name: mName,
                    avatar: mAvatar,
                    status: savedMeta.isGroup ? "none" : mStatus,
                    isMobile: savedMeta.isGroup ? false : mMobile,
                    clan: "",
                    subtext: "",
                    unreadCount,
                    hasUnread,
                    isPinned,
                    isGroup: !!savedMeta.isGroup,
                    recipientId: rid,
                    recipients: rid ? [rid] : []
                };
            }

            return { id: channelId, name: "Direct Message", avatar: "https://cdn.discordapp.com/embed/avatars/0.png", status: "offline", isMobile: false, clan: "", subtext: "", unreadCount, hasUnread, isPinned, isGroup: false };
        }

        // ==================== Modal Dialog ====================
        function closeFolderModal() {
            if (activeModalBackdrop) {
                const b = activeModalBackdrop;
                activeModalBackdrop = null;
                b.remove();
            }
        }

        function showFolderModal(folder, isNew = false) {
            closeFolderModal();
            const backdrop = document.createElement("div");
            backdrop.className = "bdf-modal-backdrop";
            activeModalBackdrop = backdrop;

            let curColor = folder.color || "#e86472";
            backdrop.innerHTML = `
                <div class="bdf-modal">
                    <div class="bdf-modal-header">
                        <div class="bdf-modal-title">
                            ${ICONS.folder(curColor)}
                            <span>${isNew ? "Create DM Folder" : "Edit DM Folder"}</span>
                        </div>
                        <button type="button" class="bdf-btn-close" aria-label="Close">${ICONS.close}</button>
                    </div>
                    <div class="bdf-modal-body">
                        <div class="bdf-field">
                            <label class="bdf-label">Folder Name</label>
                            <input type="text" class="bdf-input-name" placeholder="e.g. Friends, Work, Gaming..." maxlength="32">
                        </div>
                        <div class="bdf-field">
                            <label class="bdf-label">Folder Color</label>
                            <div class="bdf-color-grid"></div>
                            <div class="bdf-custom-color-row">
                                <input type="color" class="bdf-color-picker-input">
                                <span class="bdf-hex-display"></span>
                            </div>
                        </div>
                    </div>
                    <div class="bdf-modal-footer">
                        ${!isNew ? `<button type="button" class="bdf-btn bdf-btn-ungroup">Ungroup</button>` : `<div></div>`}
                        <div style="display:flex;gap:8px;">
                            <button type="button" class="bdf-btn bdf-btn-cancel">Cancel</button>
                            <button type="button" class="bdf-btn bdf-btn-save">Save</button>
                        </div>
                    </div>
                </div>
            `;

            document.body.appendChild(backdrop);

            const modal = backdrop.querySelector(".bdf-modal");
            const inputName = modal.querySelector(".bdf-input-name");
            const grid = modal.querySelector(".bdf-color-grid");
            const colorPicker = modal.querySelector(".bdf-color-picker-input");
            const hexDisplay = modal.querySelector(".bdf-hex-display");
            const titleIcon = modal.querySelector(".bdf-modal-title .bdf-icon-svg");

            inputName.value = folder.name || "Folder";
            colorPicker.value = /^#[0-9a-f]{6}$/i.test(curColor) ? curColor : "#e86472";
            hexDisplay.textContent = curColor.toUpperCase();
            hexDisplay.style.color = curColor;

            function updateColor(hex) {
                curColor = hex;
                colorPicker.value = /^#[0-9a-f]{6}$/i.test(hex) ? hex : "#e86472";
                hexDisplay.textContent = hex.toUpperCase();
                hexDisplay.style.color = hex;
                if (titleIcon) {
                    titleIcon.style.fill = hex;
                }
                for (const sw of grid.children) {
                    sw.classList.toggle("bdf-selected", sw.getAttribute("data-hex").toLowerCase() === hex.toLowerCase());
                }
            }

            for (const c of PRESET_COLORS) {
                const sw = document.createElement("button");
                sw.type = "button";
                sw.className = "bdf-color-swatch" + (c.hex.toLowerCase() === curColor.toLowerCase() ? " bdf-selected" : "");
                sw.style.background = c.hex;
                sw.setAttribute("data-hex", c.hex);
                sw.title = c.name;
                sw.addEventListener("click", () => updateColor(c.hex));
                grid.appendChild(sw);
            }

            colorPicker.addEventListener("input", (e) => updateColor(e.target.value));
            modal.querySelector(".bdf-btn-close").addEventListener("click", closeFolderModal);
            modal.querySelector(".bdf-btn-cancel").addEventListener("click", closeFolderModal);
            backdrop.addEventListener("click", (e) => { if (e.target === backdrop) closeFolderModal(); });

            const ungroupBtn = modal.querySelector(".bdf-btn-ungroup");
            if (ungroupBtn) {
                ungroupBtn.addEventListener("click", () => {
                    state.folders = state.folders.filter(f => f.id !== folder.id);
                    saveState();
                    render();
                    closeFolderModal();
                });
            }

            function handleSave() {
                folder.name = inputName.value.trim() || "Folder";
                folder.color = curColor;
                saveState();
                render();
                closeFolderModal();
            }

            modal.querySelector(".bdf-btn-save").addEventListener("click", handleSave);
            inputName.addEventListener("keydown", (e) => {
                if (e.key === "Enter") handleSave();
                if (e.key === "Escape") closeFolderModal();
            });

            setTimeout(() => { inputName.focus(); inputName.select(); }, 30);
        }

        // ==================== Keyed DOM Node Builders (Zero innerHTML Churn) ====================
        const DM_TEMPLATE = (() => {
            const el = document.createElement("div");
            el.className = "bdf-dm-item";

            const avWrap = document.createElement("div");
            avWrap.className = "bdf-dm-avatar-wrap";
            const img = document.createElement("img");
            img.className = "bdf-dm-avatar";
            img.draggable = false;
            img.loading = "lazy";
            img.decoding = "async";
            img.onerror = function () {
                if (this.src !== "https://cdn.discordapp.com/embed/avatars/0.png") {
                    this.src = "https://cdn.discordapp.com/embed/avatars/0.png";
                }
            };
            const dot = document.createElement("span");
            dot.className = "bdf-dm-status-dot";
            avWrap.append(img, dot);

            const main = document.createElement("div");
            main.className = "bdf-dm-main";
            const textWrap = document.createElement("div");
            textWrap.className = "bdf-dm-text-wrap";
            const nameEl = document.createElement("span");
            nameEl.className = "bdf-dm-name";
            const clanEl = document.createElement("span");
            clanEl.className = "bdf-clan-tag";
            clanEl.style.display = "none";
            textWrap.append(nameEl, clanEl);
            const subEl = document.createElement("div");
            subEl.className = "bdf-dm-subtext";
            subEl.style.display = "none";
            main.append(textWrap, subEl);

            const pinEl = document.createElement("span");
            pinEl.className = "bdf-dm-pin";
            pinEl.title = "Pinned";
            pinEl.innerHTML = ICONS.pin;
            pinEl.style.display = "none";

            const mentionEl = document.createElement("span");
            mentionEl.className = "bdf-mention-badge";
            mentionEl.style.display = "none";

            const removeBtn = document.createElement("button");
            removeBtn.type = "button";
            removeBtn.className = "bdf-btn-remove-dm";
            removeBtn.title = "Remove from folder";
            removeBtn.setAttribute("aria-label", "Remove from folder");
            removeBtn.innerHTML = ICONS.close;
            removeBtn.style.display = "none";

            el.append(avWrap, main, pinEl, mentionEl, removeBtn);
            return el;
        })();

        let scrollLockTop = -1;
        let scrollLockUntil = 0;
        let scrollLockRaf = 0;

        function releaseScrollLock() {
            scrollLockUntil = 0;
            scrollLockTop = -1;
            if (scrollLockRaf) { cancelAnimationFrame(scrollLockRaf); scrollLockRaf = 0; }
        }

        function lockSidebarScroll(scroller) {
            if (!scroller || (window.__skycordInfo && window.__skycordInfo.mobile)) return;
            scrollLockTop = scroller.scrollTop;
            scrollLockUntil = Date.now() + 480;
            if (scrollLockRaf) cancelAnimationFrame(scrollLockRaf);
            const hold = () => {
                if (!running || Date.now() > scrollLockUntil || scrollLockTop < 0) {
                    scrollLockRaf = 0;
                    return;
                }
                if (Math.abs(scroller.scrollTop - scrollLockTop) > 1) {
                    scroller.scrollTop = scrollLockTop;
                }
                scrollLockRaf = requestAnimationFrame(hold);
            };
            scrollLockRaf = requestAnimationFrame(hold);
        }

        async function navigateToDM(chId) {
            chId = String(chId);
            syncSelectionOnly(chId);
            const ul = getDMListUl();
            const scroller = activeScroller || (ul && (ul.closest('[class*="scroller_"]') || ul.parentElement));
            lockSidebarScroll(scroller);

            resolveStores();
            const hasInStore = !!(stores.channels && stores.channels.getChannel && stores.channels.getChannel(chId));
            if (!hasInStore) {
                // Hydrate or open closed DM via recipientId so Discord renders & allows messaging it!
                const meta = folderStore.meta && folderStore.meta[chId];
                const privAct = getPrivActionsMod();
                if (meta && meta.recipientId && !meta.isGroup && privAct && typeof privAct.openPrivateChannel === "function") {
                    try {
                        await privAct.openPrivateChannel(meta.recipientId);
                        if (window.__scMobSetMode) window.__scMobSetMode("chat");
                        return;
                    } catch { }
                }
                await hydrateOneChannel(chId);
            }

            // Prefer Discord's router transitionTo() so clicking doesn't focus/scroll to the hidden native <a> row
            if (navUtils && typeof navUtils.transitionTo === "function") {
                navUtils.transitionTo(`/channels/@me/${chId}`);
            } else {
                const nativeA = ul && ul.querySelector(`a[href*="/channels/@me/${chId}"]`);
                if (nativeA) {
                    nativeA.click();
                } else {
                    history.pushState(null, "", `/channels/@me/${chId}`);
                    window.dispatchEvent(new PopStateEvent("popstate"));
                }
            }
            if (window.__scMobSetMode) window.__scMobSetMode("chat");
            if (scroller && scrollLockTop >= 0 && Math.abs(scroller.scrollTop - scrollLockTop) > 1) {
                scroller.scrollTop = scrollLockTop;
            }
        }

        function getOrCreateDMNode(chId) {
            chId = String(chId);
            let rec = dmNodes.get(chId);
            if (rec) return rec;

            const el = DM_TEMPLATE.cloneNode(true);
            el.setAttribute("data-channel-id", chId);

            const avWrap = el.children[0];
            const img = avWrap.children[0];
            img.onerror = function () {
                if (this.src !== "https://cdn.discordapp.com/embed/avatars/0.png") {
                    this.src = "https://cdn.discordapp.com/embed/avatars/0.png";
                }
            };
            const dot = avWrap.children[1];
            const main = el.children[1];
            const textWrap = main.children[0];
            const nameEl = textWrap.children[0];
            const clanEl = textWrap.children[1];
            const subEl = main.children[1];
            const pinEl = el.children[2];
            const mentionEl = el.children[3];
            const removeBtn = el.children[4];

            rec = { el, img, dot, nameEl, clanEl, subEl, pinEl, mentionEl, removeBtn, folderId: null, prev: {} };

            el.addEventListener("click", () => {
                if (justDragged) return;
                navigateToDM(chId);
            });

            el.addEventListener("contextmenu", (e) => {
                e.preventDefault();
                e.stopPropagation();
                openDMContextMenu(chId, e.clientX, e.clientY);
            });

            removeBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                if (!rec.folderId) return;
                const f = findFolderById(rec.folderId);
                if (f) {
                    f.channelIds = f.channelIds.filter(id => id !== chId);
                    saveState();
                    render();
                }
            });

            dmNodes.set(chId, rec);
            return rec;
        }

        function updateDMNode(chId, folder, activeChId) {
            const rec = getOrCreateDMNode(chId);
            const info = getChannelInfo(chId);
            const isSelected = !!activeChId && chId === activeChId;
            const isUnread = !isSelected && (info.hasUnread || info.unreadCount > 0);
            const fId = folder ? folder.id : null;
            const p = rec.prev;

            rec.folderId = fId;
            if (p.fId !== fId || p.color !== (folder && folder.color)) {
                p.fId = fId;
                p.color = folder ? folder.color : "";
                if (folder) {
                    rec.el.setAttribute("data-folder-id", folder.id);
                    rec.el.classList.remove("bdf-unfiled");
                    rec.el.style.setProperty("--bdf-item-color", folder.color);
                    rec.removeBtn.style.display = "";
                } else {
                    rec.el.removeAttribute("data-folder-id");
                    rec.el.classList.add("bdf-unfiled");
                    rec.el.style.removeProperty("--bdf-item-color");
                    rec.removeBtn.style.display = "none";
                }
            }

            if (p.selected !== isSelected) {
                p.selected = isSelected;
                rec.el.classList.toggle("bdf-selected", isSelected);
            }
            if (p.unread !== isUnread) {
                p.unread = isUnread;
                rec.el.classList.toggle("bdf-unread", isUnread);
            }
            if (p.avatar !== info.avatar) {
                p.avatar = info.avatar;
                rec.img.src = info.avatar;
            }
            if (p.name !== info.name) {
                p.name = info.name;
                rec.nameEl.textContent = info.name;
                rec.nameEl.title = info.name;
            }
            if (p.clan !== info.clan) {
                p.clan = info.clan;
                if (info.clan) {
                    rec.clanEl.textContent = info.clan;
                    rec.clanEl.style.display = "";
                } else {
                    rec.clanEl.style.display = "none";
                }
            }
            if (p.subtext !== info.subtext) {
                p.subtext = info.subtext;
                if (info.subtext) {
                    rec.subEl.textContent = info.subtext;
                    rec.subEl.title = info.subtext;
                    rec.subEl.style.display = "";
                } else {
                    rec.subEl.style.display = "none";
                }
            }

            const showPin = !folder && info.isPinned;
            if (p.pin !== showPin) {
                p.pin = showPin;
                rec.pinEl.style.display = showPin ? "" : "none";
            }

            if (p.mentions !== info.unreadCount) {
                p.mentions = info.unreadCount;
                if (info.unreadCount > 0) {
                    rec.mentionEl.textContent = info.unreadCount > 99 ? "99+" : String(info.unreadCount);
                    rec.mentionEl.style.display = "";
                } else {
                    rec.mentionEl.style.display = "none";
                }
            }

            const statusKey = (info.isGroup || info.status === "none")
                ? "none"
                : `${info.status}:${info.isMobile && info.status === "online" ? 1 : 0}`;
            if (p.statusKey !== statusKey) {
                p.statusKey = statusKey;
                if (statusKey === "none") {
                    rec.dot.style.display = "none";
                } else {
                    rec.dot.style.display = "";
                    const isMob = info.isMobile && info.status === "online";
                    rec.dot.className = "bdf-dm-status-dot " + (isMob ? "bdf-status-mobile" : "bdf-status-" + info.status);
                    rec.dot.title = info.status.toUpperCase() + (isMob ? " (MOBILE)" : "");
                    if (isMob) {
                        rec.dot.innerHTML = ICONS.mobile;
                    } else if (info.status === "dnd") {
                        rec.dot.innerHTML = '<span class="bdf-dnd-minus"></span>';
                    } else if (info.status === "idle") {
                        rec.dot.innerHTML = '<span class="bdf-idle-moon"></span>';
                    } else {
                        rec.dot.innerHTML = "";
                    }
                }
            }

            return { el: rec.el, isUnread };
        }

        function getOrCreateFolderNode(folderId) {
            let rec = folderNodes.get(folderId);
            if (rec) return rec;

            const block = document.createElement("div");
            block.className = "bdf-folder-block";
            block.setAttribute("data-folder-id", folderId);

            const header = document.createElement("div");
            header.className = "bdf-folder-header";
            header.setAttribute("data-folder-id", folderId);

            const left = document.createElement("div");
            left.className = "bdf-left";
            const chevron = document.createElement("span");
            chevron.className = "bdf-chevron";
            chevron.innerHTML = ICONS.chevron;
            const iconWrap = document.createElement("span");
            iconWrap.className = "bdf-icon-wrap";
            iconWrap.innerHTML = ICONS.folder("#9bd0ff");
            const nameEl = document.createElement("span");
            nameEl.className = "bdf-name";
            const badgeEl = document.createElement("span");
            badgeEl.className = "bdf-badge";
            const unreadDot = document.createElement("span");
            unreadDot.className = "bdf-unread-dot";
            unreadDot.title = "New message in folder!";
            unreadDot.style.display = "none";
            left.append(chevron, iconWrap, nameEl, badgeEl, unreadDot);

            const actions = document.createElement("div");
            actions.className = "bdf-actions";

            const mkBtn = (cls, title, svgHtml) => {
                const b = document.createElement("button");
                b.type = "button";
                b.className = "bdf-btn-action " + cls;
                b.title = title;
                b.innerHTML = svgHtml;
                return b;
            };
            const upBtn = mkBtn("bdf-action-up", "Move folder up", ICONS.arrowUp);
            const downBtn = mkBtn("bdf-action-down", "Move folder down", ICONS.arrowDown);
            const editBtn = mkBtn("bdf-action-edit", "Edit folder (name / color)", ICONS.settings);
            const ungroupBtn = mkBtn("bdf-action-ungroup", "Ungroup folder", ICONS.trash);
            actions.append(upBtn, downBtn, editBtn, ungroupBtn);

            header.append(left, actions);

            const itemsWrap = document.createElement("div");
            itemsWrap.className = "bdf-folder-items";

            block.append(header, itemsWrap);

            rec = {
                block, header, iconWrap, nameEl, badgeEl, unreadDot,
                upBtn, downBtn, itemsWrap, prev: {}
            };

            const getF = () => findFolderById(folderId);

            header.addEventListener("click", (e) => {
                if (justDragged || e.target.closest(".bdf-actions") || e.detail > 1) return;
                const f = getF();
                if (!f) return;
                f.collapsed = !f.collapsed;
                saveState();
                render();
            });
            header.addEventListener("contextmenu", (e) => {
                e.preventDefault();
                const f = getF();
                if (f) showFolderModal(f, false);
            });
            header.addEventListener("dblclick", (e) => {
                e.preventDefault();
                const f = getF();
                if (!f) return;
                // Restore collapse state toggled by the first click of the double-click
                f.collapsed = !f.collapsed;
                saveState();
                render();
                showFolderModal(f, false);
            });

            upBtn.addEventListener("click", (e) => { e.stopPropagation(); moveFolder(folderId, -1); });
            downBtn.addEventListener("click", (e) => { e.stopPropagation(); moveFolder(folderId, 1); });
            editBtn.addEventListener("click", (e) => { e.stopPropagation(); const f = getF(); if (f) showFolderModal(f, false); });
            ungroupBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                state.folders = state.folders.filter(f => f.id !== folderId);
                saveState();
                render();
            });

            folderNodes.set(folderId, rec);
            return rec;
        }

        function moveFolder(folderId, delta) {
            const visible = state.folders.filter(f => f.channelIds && f.channelIds.length > 0);
            const visIdx = visible.findIndex(f => f.id === folderId);
            const targetIdx = visIdx + delta;
            if (visIdx === -1 || targetIdx < 0 || targetIdx >= visible.length) return;
            const aIdx = state.folders.indexOf(visible[visIdx]);
            const bIdx = state.folders.indexOf(visible[targetIdx]);
            if (aIdx === -1 || bIdx === -1) return;
            const tmp = state.folders[aIdx];
            state.folders[aIdx] = state.folders[bIdx];
            state.folders[bIdx] = tmp;
            saveState();
            render();
        }

        function syncChildrenOrder(parent, desiredEls) {
            for (let i = 0; i < desiredEls.length; i++) {
                const want = desiredEls[i];
                const cur = parent.children[i];
                if (cur !== want) {
                    parent.insertBefore(want, cur || null);
                }
            }
            while (parent.children.length > desiredEls.length) {
                parent.lastElementChild.remove();
            }
        }

        function syncSelectionOnly(forcedChId) {
            const rootContainer = document.getElementById("bdf-folders-container");
            if (!rootContainer) return;
            const activeChId = forcedChId ? String(forcedChId) : getActiveChannelId();
            for (const el of rootContainer.querySelectorAll(".bdf-dm-item.bdf-selected")) {
                const id = el.getAttribute("data-channel-id");
                if (id !== activeChId) {
                    el.classList.remove("bdf-selected");
                    const rec = dmNodes.get(id);
                    if (rec) rec.prev.selected = false;
                }
            }
            if (activeChId) {
                const rec = dmNodes.get(activeChId);
                if (rec && rec.el.isConnected) {
                    rec.el.classList.add("bdf-selected");
                    rec.el.classList.remove("bdf-unread");
                    rec.prev.selected = true;
                    rec.prev.unread = false;
                }
            }
        }

        // ==================== Scroll Paging for Unfiled DMs ====================
        let loadMoreBtn = null;
        function getLoadMoreBtn(remaining) {
            if (!loadMoreBtn) {
                loadMoreBtn = document.createElement("button");
                loadMoreBtn.type = "button";
                loadMoreBtn.className = "bdf-load-more";
                loadMoreBtn.addEventListener("click", (e) => {
                    e.stopPropagation();
                    appendMoreUnfiled(50);
                });
            }
            loadMoreBtn.textContent = `Show more (${remaining} more)`;
            return loadMoreBtn;
        }

        function appendMoreUnfiled(step = 40) {
            const unfiledSection = document.getElementById("bdf-unfiled-section");
            if (!unfiledSection || unfiledLimit >= lastUnfiledIds.length) return;
            const prevLimit = unfiledLimit;
            unfiledLimit = Math.min(lastUnfiledIds.length, prevLimit + step);
            const activeChId = getActiveChannelId();
            if (loadMoreBtn && loadMoreBtn.parentElement === unfiledSection) loadMoreBtn.remove();

            const frag = document.createDocumentFragment();
            for (let i = prevLimit; i < unfiledLimit; i++) {
                frag.appendChild(updateDMNode(lastUnfiledIds[i], null, activeChId).el);
            }
            if (unfiledLimit < lastUnfiledIds.length) {
                frag.appendChild(getLoadMoreBtn(lastUnfiledIds.length - unfiledLimit));
            }
            unfiledSection.appendChild(frag);
        }

        let activeScroller = null;
        let scrollingUntil = 0;
        let scrollPageTimer = 0;
        let scrollHoverTimer = 0;
        let scrollHoverOff = false;
        let lastHasHeader = null;
        let lastAppliedMinH = "";
        const clearScrollHoverOff = () => {
            if (scrollHoverTimer) { clearTimeout(scrollHoverTimer); scrollHoverTimer = 0; }
            if (scrollHoverOff && activeScroller) {
                scrollHoverOff = false;
                activeScroller.classList.remove("bdf-scrolling");
            }
        };
        const markScrollHoverOff = () => {
            if (!activeScroller || activeScroller.id !== "bdf-folders-container") return;
            if (!scrollHoverOff) {
                scrollHoverOff = true;
                activeScroller.classList.add("bdf-scrolling");
            }
            if (scrollHoverTimer) clearTimeout(scrollHoverTimer);
            scrollHoverTimer = setTimeout(clearScrollHoverOff, 110);
        };
        const onScrollerWheel = () => {
            scrollingUntil = performance.now() + 260;
            markScrollHoverOff();
            releaseScrollLock();
        };
        const onScrollerPointerDown = (e) => {
            // Instantly restore pointer-events on children if user clicks mid-scroll (0 missed clicks)
            if (scrollHoverOff) clearScrollHoverOff();
            // Release lock if user grabs the scrollbar directly
            if (e && activeScroller && e.target === activeScroller) releaseScrollLock();
        };
        const onScrollerScroll = () => {
            if (!running || !activeScroller) return;
            scrollingUntil = performance.now() + 240;
            markScrollHoverOff();
            if (scrollLockTop >= 0 && Date.now() <= scrollLockUntil) {
                if (Math.abs(activeScroller.scrollTop - scrollLockTop) > 1) {
                    activeScroller.scrollTop = scrollLockTop;
                }
                return;
            }
            if (unfiledLimit >= lastUnfiledIds.length) return;
            if (!scrollPageTimer) {
                scrollPageTimer = setTimeout(() => {
                    scrollPageTimer = 0;
                    if (!running || !activeScroller || unfiledLimit >= lastUnfiledIds.length) return;
                    if (activeScroller.scrollTop + activeScroller.clientHeight >= activeScroller.scrollHeight - 450) {
                        appendMoreUnfiled(40);
                    }
                }, 220);
            }
        };
        function ensureScrollPaging(scroller) {
            if (!scroller || scroller === activeScroller) return;
            clearScrollHoverOff();
            if (activeScroller) {
                activeScroller.removeEventListener("scroll", onScrollerScroll);
                activeScroller.removeEventListener("wheel", onScrollerWheel);
                activeScroller.removeEventListener("pointerdown", onScrollerPointerDown);
            }
            activeScroller = scroller;
            activeScroller.addEventListener("scroll", onScrollerScroll, { passive: true });
            activeScroller.addEventListener("wheel", onScrollerWheel, { passive: true });
            activeScroller.addEventListener("pointerdown", onScrollerPointerDown, { passive: true });
        }

        function tagNativeUlChild(ch) {
            if (!ch || ch.nodeType !== 1 || ch.getAttribute("data-bdf-hide") === "1") return;
            if (ch.tagName === "LI") {
                const a = ch.querySelector('a[href^="/channels/@me/"]');
                if (a && /^\/channels\/@me\/\d+/.test(a.getAttribute("href") || "")) {
                    ch.setAttribute("data-bdf-hide", "1");
                }
            } else if (ch.tagName === "DIV" && ch.style && ch.style.height && !ch.querySelector("h2, a, button")) {
                ch.setAttribute("data-bdf-hide", "1");
            }
        }
        function hideNativeUlRows(ul) {
            if (!ul) return;
            const kids = ul.children;
            for (let i = 0; i < kids.length; i++) tagNativeUlChild(kids[i]);
        }

        function syncUlTopHeight(ul, forceMeasure) {
            if (!ul || !ul.classList.contains("bdf-managed-ul")) return;
            const headerAnchor = ul.querySelector('[class*="privateChannelsHeaderContainer"]') || ul.querySelector("h2");
            const hasHeader = !!(headerAnchor && headerAnchor.isConnected);
            if (!forceMeasure && hasHeader === lastHasHeader && (hasHeader || lastAppliedMinH)) return;
            lastHasHeader = hasHeader;
            if (hasHeader) {
                // Header is mounted: clear min-height only if previously set; measure once (ZERO reflow on every scroll!)
                if (lastAppliedMinH) {
                    lastAppliedMinH = "";
                    ul.style.removeProperty("--bdf-ul-min-h");
                }
                if (forceMeasure || lastTopHeight <= 20) {
                    const hRect = headerAnchor.getBoundingClientRect();
                    const uRect = ul.getBoundingClientRect();
                    if (hRect.height > 0) {
                        const topH = Math.ceil(hRect.bottom - uRect.top);
                        if (topH > 20) lastTopHeight = topH;
                    }
                }
            } else if (lastTopHeight > 0) {
                // Header scrolled out and unmounted by virtualizer: preserve exact height so folders don't jump
                const val = lastTopHeight + "px";
                if (lastAppliedMinH !== val) {
                    lastAppliedMinH = val;
                    ul.style.setProperty("--bdf-ul-min-h", val);
                }
            }
        }

        // ==================== Main Incremental Render (0-Lag Keyed Reuse, Decoupled GPU Scroller) ====================
        function restoreNativeScroller(ul, nativeScroller, mountParent) {
            if (ul) {
                ul.classList.remove("bdf-managed-ul");
                ul.style.removeProperty("--bdf-ul-min-h");
            }
            if (nativeScroller) nativeScroller.classList.remove("bdf-frozen-scroller");
            if (mountParent) mountParent.classList.remove("bdf-scroll-host");
        }

        function render() {
            if (!running) return;
            try {
                const ul = getDMListUl();
                if (!ul || !ul.parentElement) return;

                const nativeScroller = ul.closest('[class*="scroller_"], [class*="scrollerBase_"]') || ul.parentElement;
                const mountParent = (nativeScroller && nativeScroller.parentElement) || ul.parentElement;

                resolveStores();
                extractChannelsFromFiber(ul);

                // Strictly bind folders to the currently logged-in Discord account (hide completely when logged out)
                if (!syncAccountFolders(ul, false)) {
                    restoreNativeScroller(ul, nativeScroller, mountParent);
                    lastUnfiledIds = [];
                    const oldRoot = document.getElementById("bdf-folders-container");
                    if (oldRoot) oldRoot.remove();
                    return;
                }

                const visibleFolders = state.folders.filter(f => f.channelIds && f.channelIds.length > 0);
                let rootContainer = document.getElementById("bdf-folders-container");

                // Zero folders: return full control to Discord's native virtualized list
                if (visibleFolders.length === 0) {
                    restoreNativeScroller(ul, nativeScroller, mountParent);
                    lastUnfiledIds = [];
                    if (rootContainer) rootContainer.remove();
                    return;
                }

                // Freeze Discord's virtualized DM scroller at scrollTop=0 (top Friends/Requests/DM header only)
                // and mount #bdf-folders-container as its own decoupled GPU-composited scroll sibling!
                const canDecouple = !!(nativeScroller && mountParent && mountParent !== nativeScroller && nativeScroller !== ul);
                ul.classList.add("bdf-managed-ul");
                hideNativeUlRows(ul);

                if (!rootContainer) {
                    rootContainer = document.createElement("div");
                    rootContainer.id = "bdf-folders-container";
                    rootContainer.className = "bdf-folders-root";
                }

                if (canDecouple) {
                    mountParent.classList.add("bdf-scroll-host");
                    if (!nativeScroller.classList.contains("bdf-frozen-scroller")) {
                        nativeScroller.classList.add("bdf-frozen-scroller");
                        if (nativeScroller.scrollTop !== 0) nativeScroller.scrollTop = 0;
                    }
                    rootContainer.classList.add("bdf-folders-own-scroller");
                    if (rootContainer.parentElement !== mountParent || nativeScroller.nextElementSibling !== rootContainer) {
                        mountParent.insertBefore(rootContainer, nativeScroller.nextSibling);
                    }
                    ensureScrollPaging(rootContainer);
                } else {
                    rootContainer.classList.remove("bdf-folders-own-scroller");
                    syncUlTopHeight(ul);
                    if (rootContainer.parentElement !== ul.parentElement || ul.nextElementSibling !== rootContainer) {
                        ul.parentElement.insertBefore(rootContainer, ul.nextSibling);
                    }
                    ensureScrollPaging(nativeScroller);
                }

                let unfiledSection = rootContainer.querySelector("#bdf-unfiled-section");
                if (!unfiledSection) {
                    unfiledSection = document.createElement("div");
                    unfiledSection.id = "bdf-unfiled-section";
                    unfiledSection.className = "bdf-unfiled-list";
                }

                const activeChId = getActiveChannelId();
                const folderedSet = new Set();
                for (const f of visibleFolders) {
                    for (const id of f.channelIds) folderedSet.add(id);
                }

                const allIds = getAllDMChannelIds(ul);
                const unfiledIds = [];
                for (const id of allIds) {
                    if (!folderedSet.has(id)) unfiledIds.push(id);
                }
                lastUnfiledIds = unfiledIds;

                // Update & order folder blocks in place
                const desiredRootChildren = [];
                const activeFolderIds = new Set();

                for (let i = 0; i < visibleFolders.length; i++) {
                    const f = visibleFolders[i];
                    activeFolderIds.add(f.id);
                    const rec = getOrCreateFolderNode(f.id);
                    const p = rec.prev;

                    if (p.color !== f.color) {
                        p.color = f.color;
                        rec.block.style.setProperty("--bdf-folder-color", f.color);
                        const svg = rec.iconWrap.firstElementChild;
                        if (svg) {
                            svg.style.fill = f.color;
                        }
                    }
                    if (p.name !== f.name) {
                        p.name = f.name;
                        rec.nameEl.textContent = f.name;
                        rec.nameEl.title = f.name;
                    }
                    if (p.count !== f.channelIds.length) {
                        p.count = f.channelIds.length;
                        rec.badgeEl.textContent = String(f.channelIds.length);
                    }

                    const isFirst = i === 0;
                    const isLast = i === visibleFolders.length - 1;
                    if (p.isFirst !== isFirst) { p.isFirst = isFirst; rec.upBtn.disabled = isFirst; }
                    if (p.isLast !== isLast) { p.isLast = isLast; rec.downBtn.disabled = isLast; }
                    const wasCollapsed = p.collapsed;
                    if (wasCollapsed !== f.collapsed) {
                        p.collapsed = f.collapsed;
                        rec.header.classList.toggle("bdf-collapsed", f.collapsed);
                        if (rec.folderAnim) { try { rec.folderAnim.cancel(); } catch { } rec.folderAnim = null; }
                        if (wasCollapsed === undefined) {
                            rec.itemsWrap.style.display = f.collapsed ? "none" : "";
                        } else if (!f.collapsed) {
                            rec.itemsWrap.style.display = "";
                            if (typeof rec.itemsWrap.animate === "function") {
                                const anim = rec.itemsWrap.animate([
                                    { opacity: 0, clipPath: "inset(0 0 100% 0)", transform: "translate3d(0,-6px,0)" },
                                    { opacity: 1, clipPath: "inset(0 0 0% 0)", transform: "translate3d(0,0,0)" }
                                ], { duration: 165, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
                                rec.folderAnim = anim;
                                anim.onfinish = anim.oncancel = () => { if (rec.folderAnim === anim) rec.folderAnim = null; };
                            }
                        } else if (typeof rec.itemsWrap.animate === "function") {
                            const anim = rec.itemsWrap.animate([
                                { opacity: 1, clipPath: "inset(0 0 0% 0)", transform: "translate3d(0,0,0)" },
                                { opacity: 0, clipPath: "inset(0 0 100% 0)", transform: "translate3d(0,-6px,0)" }
                            ], { duration: 135, easing: "cubic-bezier(0.4, 0, 1, 1)" });
                            rec.folderAnim = anim;
                            anim.onfinish = () => {
                                if (rec.folderAnim === anim) {
                                    rec.folderAnim = null;
                                    if (p.collapsed) rec.itemsWrap.style.display = "none";
                                }
                            };
                            anim.oncancel = () => { if (rec.folderAnim === anim) rec.folderAnim = null; };
                        } else {
                            rec.itemsWrap.style.display = "none";
                        }
                    }

                    let hasUnread = false;
                    if (f.collapsed) {
                        for (const chId of f.channelIds) {
                            if (isChannelUnreadFast(chId, ul, activeChId)) { hasUnread = true; break; }
                        }
                    } else {
                        const desiredMembers = [];
                        for (const chId of f.channelIds) {
                            const updated = updateDMNode(chId, f, activeChId);
                            if (updated.isUnread) hasUnread = true;
                            desiredMembers.push(updated.el);
                        }
                        syncChildrenOrder(rec.itemsWrap, desiredMembers);
                    }

                    const showUnreadDot = hasUnread && f.collapsed;
                    if (p.showUnreadDot !== showUnreadDot) {
                        p.showUnreadDot = showUnreadDot;
                        rec.unreadDot.style.display = showUnreadDot ? "" : "none";
                    }

                    desiredRootChildren.push(rec.block);
                }

                // Prune deleted folders & closed DMs from caches so memory never grows unbounded
                for (const id of folderNodes.keys()) {
                    if (!activeFolderIds.has(id)) folderNodes.delete(id);
                }
                if (dmNodes.size > 80) {
                    const liveDmIds = new Set(allIds);
                    for (const id of folderedSet) liveDmIds.add(id);
                    for (const id of dmNodes.keys()) {
                        if (!liveDmIds.has(id)) dmNodes.delete(id);
                    }
                }

                // Update & order windowed unfiled DMs in place
                const limit = Math.min(unfiledIds.length, unfiledLimit);
                const desiredUnfiled = [];
                for (let i = 0; i < limit; i++) {
                    desiredUnfiled.push(updateDMNode(unfiledIds[i], null, activeChId).el);
                }
                if (limit < unfiledIds.length) {
                    desiredUnfiled.push(getLoadMoreBtn(unfiledIds.length - limit));
                }
                syncChildrenOrder(unfiledSection, desiredUnfiled);
                desiredRootChildren.push(unfiledSection);

                syncChildrenOrder(rootContainer, desiredRootChildren);
            } catch (err) {
                api.log("render error:", err && err.message ? err.message : String(err));
            }
        }

        function scheduleReconcile(delay = 120) {
            if (!running) return;
            const now = performance.now();
            const wait = now < scrollingUntil ? Math.max(delay, Math.ceil(scrollingUntil - now) + 40) : delay;
            clearTimeout(reconcileTimer);
            reconcileTimer = setTimeout(() => {
                reconcileTimer = null;
                if (!running) return;
                if (performance.now() < scrollingUntil) { scheduleReconcile(160); return; }
                if (getDMListUl()) render();
            }, wait);
        }

        function scheduleSlowReconcile() {
            if (!running || document.hidden || slowReconcileTimer || !getDMListUl()) return;
            slowReconcileTimer = setTimeout(() => {
                slowReconcileTimer = null;
                if (running && !document.hidden && getDMListUl()) render();
            }, 900);
        }

        // ==================== Compositor-Smooth Drag & Drop Engine ====================
        let dragState = null;
        let ghostEl = null;
        let insertLineEl = null;
        let currentDropTarget = null;
        let currentDropAction = null;
        let dragMoveRaf = 0;
        let lastPointerX = 0;
        let lastPointerY = 0;

        function removeDropVisuals() {
            if (dragMoveRaf) { cancelAnimationFrame(dragMoveRaf); dragMoveRaf = 0; }
            if (ghostEl) { ghostEl.remove(); ghostEl = null; }
            if (insertLineEl) { insertLineEl.remove(); insertLineEl = null; }
            for (const el of document.querySelectorAll(".bdf-drop-combine")) {
                el.classList.remove("bdf-drop-combine");
                el.removeAttribute("data-bdf-drop-label");
            }
            for (const el of document.querySelectorAll(".bdf-folder-header.bdf-drop-hover")) {
                el.classList.remove("bdf-drop-hover");
            }
            currentDropTarget = null;
            currentDropAction = null;
        }

        function findDMItemElement(el) {
            if (!el || !el.closest) return null;
            const custom = el.closest(".bdf-dm-item");
            if (custom) return custom;
            const li = el.closest('li, [role="listitem"]');
            if (li && li.querySelector('a[href^="/channels/@me/"]')) return li;
            return null;
        }

        function getDMChannelIdFromElement(el) {
            if (!el) return null;
            if (el.getAttribute && el.getAttribute("data-channel-id")) return el.getAttribute("data-channel-id");
            const li = findDMItemElement(el) || (el.closest && el.closest('a[href*="/channels/@me/"]'));
            if (!li) return null;
            if (li.getAttribute && li.getAttribute("data-channel-id")) return li.getAttribute("data-channel-id");
            if (li.tagName === "A") return getChannelIdFromHref(li.getAttribute("href"));
            const a = li.querySelector('a[href*="/channels/@me/"]');
            return getChannelIdFromHref(a ? a.getAttribute("href") : null);
        }

        const DM_AREA_SEL = '#bdf-folders-container, nav[class*="privateChannels_"], nav[aria-label*="Private Channels"], nav[aria-label*="Bezpośrednie"]';

        const onDragStart = (e) => {
            if (!running) return;
            const t = e.target;
            if (dragState || (t && t.closest && t.closest(DM_AREA_SEL))) e.preventDefault();
        };

        let dragMoveAttached = false;
        function attachDragMove() {
            if (dragMoveAttached) return;
            dragMoveAttached = true;
            document.addEventListener("mousemove", onDragMouseMove, { passive: true });
            document.addEventListener("mouseup", onDragMouseUp);
        }
        function detachDragMove() {
            if (!dragMoveAttached) return;
            dragMoveAttached = false;
            document.removeEventListener("mousemove", onDragMouseMove);
            document.removeEventListener("mouseup", onDragMouseUp);
        }

        const onDragMouseDown = (e) => {
            if (!running || e.button !== 0) return;
            const t = e.target;
            if (!t || !t.closest || t.closest("button") || t.closest(".bdf-actions")) return;
            if (!t.closest(DM_AREA_SEL)) return;

            const folderHeader = t.closest(".bdf-folder-header");
            if (folderHeader) {
                const fId = folderHeader.getAttribute("data-folder-id");
                const folder = findFolderById(fId);
                if (folder) {
                    dragState = { type: "folder", folderId: fId, folder, sourceEl: folderHeader, startX: e.clientX, startY: e.clientY, isDragging: false };
                    attachDragMove();
                    return;
                }
            }

            const itemLi = findDMItemElement(t) || t.closest('a[href*="/channels/@me/"]');
            if (!itemLi) return;
            const channelId = getDMChannelIdFromElement(itemLi);
            if (!channelId || !/^\d+$/.test(String(channelId))) return;

            const info = getChannelInfo(channelId);
            dragState = {
                type: "dm",
                channelId: String(channelId),
                title: info.name,
                avatar: info.avatar,
                sourceLi: itemLi,
                startX: e.clientX,
                startY: e.clientY,
                isDragging: false
            };
            attachDragMove();
        };

        function performDragHitTest() {
            dragMoveRaf = 0;
            if (!dragState || !dragState.isDragging) return;
            try {
                const x = lastPointerX, y = lastPointerY;
                if (ghostEl) {
                    ghostEl.style.transform = `translate3d(${x + 14}px, ${y + 14}px, 0)`;
                }

                const elementsUnder = document.elementsFromPoint(x, y);
                let hitTarget = null;
                let hitAction = null;

                if (dragState.type === "folder") {
                    for (const el of elementsUnder) {
                        if (el === ghostEl || el === insertLineEl) continue;
                        const targetHeader = el.closest(".bdf-folder-header");
                        if (targetHeader && targetHeader.getAttribute("data-folder-id") !== dragState.folderId) {
                            hitTarget = targetHeader;
                            const rect = targetHeader.getBoundingClientRect();
                            hitAction = (y < rect.top + rect.height / 2) ? "REORDER_FOLDER_BEFORE" : "REORDER_FOLDER_AFTER";
                            break;
                        }
                    }
                } else {
                    for (const el of elementsUnder) {
                        if (el === ghostEl || el === insertLineEl) continue;

                        const folderHeader = el.closest(".bdf-folder-header");
                        if (folderHeader) {
                            const fId = folderHeader.getAttribute("data-folder-id");
                            const folder = findFolderById(fId);
                            if (folder && !folder.channelIds.includes(dragState.channelId)) {
                                hitTarget = folderHeader;
                                hitAction = "ADD_TO_FOLDER";
                            }
                            break;
                        }

                        const dmItem = findDMItemElement(el);
                        if (dmItem && dmItem !== dragState.sourceLi) {
                            const targetChId = getDMChannelIdFromElement(dmItem);
                            if (targetChId && targetChId !== dragState.channelId) {
                                const sourceFolder = findFolderOfChannel(dragState.channelId);
                                const targetFolder = findFolderOfChannel(targetChId);
                                if (targetFolder && sourceFolder && targetFolder.id === sourceFolder.id) {
                                    hitTarget = dmItem;
                                    const rect = dmItem.getBoundingClientRect();
                                    hitAction = (y < rect.top + rect.height / 2) ? "INSERT_BEFORE" : "INSERT_AFTER";
                                } else if (targetFolder) {
                                    hitTarget = targetFolder;
                                    hitAction = "ADD_TO_FOLDER_VIA_ITEM";
                                } else {
                                    hitTarget = dmItem;
                                    hitAction = "CREATE_FOLDER";
                                }
                                break;
                            }
                        }

                        if (!el.closest(".bdf-folder-block")) {
                            const unfiledZone = el.closest('#bdf-unfiled-section, ul[class*="content_"]');
                            if (unfiledZone && findFolderOfChannel(dragState.channelId)) {
                                hitTarget = unfiledZone;
                                hitAction = "MOVE_OUT";
                                break;
                            }
                        }
                    }
                }

                if (currentDropTarget !== hitTarget || currentDropAction !== hitAction) {
                    if (currentDropTarget && currentDropTarget.classList) {
                        currentDropTarget.classList.remove("bdf-drop-combine", "bdf-drop-hover");
                        currentDropTarget.removeAttribute("data-bdf-drop-label");
                    }
                    for (const el of document.querySelectorAll(".bdf-folder-header.bdf-drop-hover")) {
                        el.classList.remove("bdf-drop-hover");
                    }
                    if (insertLineEl) insertLineEl.style.display = "none";

                    currentDropTarget = hitTarget;
                    currentDropAction = hitAction;

                    if (hitAction === "CREATE_FOLDER" && hitTarget) {
                        hitTarget.classList.add("bdf-drop-combine");
                        hitTarget.setAttribute("data-bdf-drop-label", "+ New Folder");
                    } else if (hitAction === "ADD_TO_FOLDER" && hitTarget) {
                        hitTarget.classList.add("bdf-drop-hover");
                    } else if (hitAction === "ADD_TO_FOLDER_VIA_ITEM" && hitTarget) {
                        const fRec = folderNodes.get(hitTarget.id);
                        if (fRec) fRec.header.classList.add("bdf-drop-hover");
                    } else if ((hitAction === "INSERT_BEFORE" || hitAction === "INSERT_AFTER" || hitAction === "REORDER_FOLDER_BEFORE" || hitAction === "REORDER_FOLDER_AFTER") && hitTarget && insertLineEl) {
                        const rect = hitTarget.getBoundingClientRect();
                        insertLineEl.style.display = "block";
                        insertLineEl.style.width = (rect.width - 16) + "px";
                        insertLineEl.style.left = (rect.left + 8) + "px";
                        const isBefore = (hitAction === "INSERT_BEFORE" || hitAction === "REORDER_FOLDER_BEFORE");
                        insertLineEl.style.top = (isBefore ? rect.top - 1 : rect.bottom - 1) + "px";
                    }
                }
            } catch (err) {
                api.log("drag move error:", err && err.message ? err.message : String(err));
            }
        }

        const onDragMouseMove = (e) => {
            if (!dragState) return;
            lastPointerX = e.clientX;
            lastPointerY = e.clientY;

            if (!dragState.isDragging) {
                if (Math.hypot(e.clientX - dragState.startX, e.clientY - dragState.startY) <= 5) return;
                dragState.isDragging = true;
                justDragged = true;

                ghostEl = document.createElement("div");
                ghostEl.className = "bdf-drag-ghost";
                if (dragState.type === "folder") {
                    ghostEl.innerHTML = ICONS.folder(dragState.folder.color);
                    const sp = document.createElement("span");
                    sp.textContent = dragState.folder.name;
                    ghostEl.appendChild(sp);
                } else {
                    const im = document.createElement("img");
                    im.src = dragState.avatar;
                    im.draggable = false;
                    const sp = document.createElement("span");
                    sp.textContent = dragState.title;
                    ghostEl.append(im, sp);
                }
                ghostEl.style.transform = `translate3d(${e.clientX + 14}px, ${e.clientY + 14}px, 0)`;
                document.body.appendChild(ghostEl);

                insertLineEl = document.createElement("div");
                insertLineEl.className = "bdf-insert-indicator";
                insertLineEl.style.display = "none";
                document.body.appendChild(insertLineEl);
            }

            if (!dragMoveRaf) {
                dragMoveRaf = requestAnimationFrame(performDragHitTest);
            }
        };

        const onDragMouseUp = () => {
            detachDragMove();
            if (!dragState) return;
            try {
                if (dragMoveRaf) performDragHitTest();
                const wasDragging = dragState.isDragging;
                const dState = dragState;
                const target = currentDropTarget;
                const action = currentDropAction;

                removeDropVisuals();
                dragState = null;

                if (!wasDragging) return;
                setTimeout(() => { justDragged = false; }, 120);

                if ((action === "REORDER_FOLDER_BEFORE" || action === "REORDER_FOLDER_AFTER") && target) {
                    const targetId = target.getAttribute("data-folder-id");
                    const fromIdx = state.folders.findIndex(f => f.id === dState.folderId);
                    if (fromIdx !== -1 && targetId) {
                        const [moved] = state.folders.splice(fromIdx, 1);
                        let toIdx = state.folders.findIndex(f => f.id === targetId);
                        if (toIdx !== -1) {
                            if (action === "REORDER_FOLDER_AFTER") toIdx++;
                            state.folders.splice(toIdx, 0, moved);
                            saveState();
                            render();
                        }
                    }
                    return;
                }

                const chId = dState.channelId;

                if (action === "CREATE_FOLDER" && target) {
                    const targetChId = getDMChannelIdFromElement(target);
                    if (targetChId && targetChId !== chId) {
                        for (const f of state.folders) {
                            f.channelIds = f.channelIds.filter(id => id !== chId && id !== targetChId);
                        }
                        const nf = {
                            id: "dmf_" + Math.random().toString(36).slice(2, 9),
                            name: "New Folder",
                            color: "#e86472",
                            collapsed: false,
                            channelIds: [chId, targetChId]
                        };
                        state.folders.unshift(nf);
                        saveState();
                        render();
                        showFolderModal(nf, true);
                    }
                } else if (action === "ADD_TO_FOLDER" && target) {
                    const folder = findFolderById(target.getAttribute("data-folder-id"));
                    if (folder) {
                        for (const f of state.folders) f.channelIds = f.channelIds.filter(id => id !== chId);
                        folder.channelIds.push(chId);
                        saveState();
                        render();
                    }
                } else if (action === "ADD_TO_FOLDER_VIA_ITEM" && target) {
                    for (const f of state.folders) f.channelIds = f.channelIds.filter(id => id !== chId);
                    target.channelIds.push(chId);
                    saveState();
                    render();
                } else if (action === "MOVE_OUT") {
                    for (const f of state.folders) f.channelIds = f.channelIds.filter(id => id !== chId);
                    saveState();
                    render();
                } else if ((action === "INSERT_BEFORE" || action === "INSERT_AFTER") && target) {
                    const targetChId = getDMChannelIdFromElement(target);
                    const folder = findFolderOfChannel(targetChId);
                    if (folder) {
                        folder.channelIds = folder.channelIds.filter(id => id !== chId);
                        const tIdx = folder.channelIds.indexOf(targetChId);
                        const insertIdx = action === "INSERT_BEFORE" ? Math.max(0, tIdx) : tIdx + 1;
                        folder.channelIds.splice(insertIdx, 0, chId);
                        saveState();
                        render();
                    }
                }
            } catch (err) {
                removeDropVisuals();
                dragState = null;
                api.log("drag drop error:", err && err.message ? err.message : String(err));
            }
        };

        const onDragClick = (e) => {
            if (!running || !justDragged) return;
            const t = e.target;
            if (t && t.closest && t.closest(DM_AREA_SEL)) {
                e.preventDefault();
                e.stopPropagation();
            }
        };

        document.addEventListener("dragstart", onDragStart, true);
        document.addEventListener("mousedown", onDragMouseDown, true);
        document.addEventListener("click", onDragClick, true);

        // ==================== Unified Pretty Context Menu ====================
        function closeBdfSubMenu() {
            if (bdfSubMenu) {
                bdfSubMenu.remove();
                bdfSubMenu = null;
            }
            if (bdfMenu) {
                bdfMenu.querySelectorAll(".bdf-ctxmenu-row.open").forEach(r => r.classList.remove("open"));
            }
        }

        function releaseNativeLayers(dismissNative) {
            document.documentElement.removeAttribute("data-bdf-harvest");
            for (const layer of bdfNativeLayers) {
                try { layer.removeAttribute("data-bdf-hidden-native"); } catch { }
            }
            bdfNativeLayers = [];
            if (dismissNative && document.querySelector('[role="menu"]')) {
                try { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, which: 27, bubbles: true })); } catch { }
            }
        }

        function closeBdfMenu(keepNativeForClick) {
            harvestSeq++;
            closeBdfSubMenu();
            if (bdfMenu) {
                bdfMenu.remove();
                bdfMenu = null;
            }
            releaseNativeLayers(!keepNativeForClick);
        }

        function addMenuRow(menu, opts, onClick) {
            const cfg = typeof opts === "string"
                ? { label: opts, dotColor: arguments[2], checked: arguments[3], onClick: arguments[1] }
                : opts;
            const fn = typeof opts === "string" ? onClick : cfg.onClick;

            const rowEl = document.createElement("div");
            rowEl.className = "bdf-ctxmenu-row" + (cfg.danger ? " danger" : "") + (cfg.disabled ? " disabled" : "");

            if (cfg.dotColor !== undefined) {
                const dot = document.createElement("i");
                dot.className = "bdf-ctxmenu-dot";
                dot.style.background = cfg.dotColor || "#687a92";
                rowEl.appendChild(dot);
            } else if (cfg.iconSvg) {
                const ico = document.createElement("span");
                ico.className = "bdf-ctxmenu-ico";
                ico.appendChild(cfg.iconSvg);
                rowEl.appendChild(ico);
            }

            const txt = document.createElement("div");
            txt.className = "bdf-ctxmenu-txt";
            const lbl = document.createElement("span");
            lbl.className = "bdf-ctxmenu-label";
            lbl.textContent = cfg.label || "";
            txt.appendChild(lbl);
            if (cfg.subtext) {
                const sub = document.createElement("span");
                sub.className = "bdf-ctxmenu-sub";
                sub.textContent = cfg.subtext;
                txt.appendChild(sub);
            }
            rowEl.appendChild(txt);

            if (cfg.checked) {
                const chk = document.createElement("span");
                chk.className = "bdf-ctxmenu-check";
                chk.textContent = "✓";
                rowEl.appendChild(chk);
            } else if (cfg.hasSub) {
                const caret = document.createElement("span");
                caret.className = "bdf-ctxmenu-caret";
                caret.textContent = "›";
                rowEl.appendChild(caret);
            }

            if (typeof cfg.onHover === "function" && !cfg.disabled) {
                rowEl.addEventListener("mouseenter", () => cfg.onHover(rowEl));
            } else {
                rowEl.addEventListener("mouseenter", () => {
                    if (!menu.classList.contains("bdf-submenu")) closeBdfSubMenu();
                });
            }

            if (typeof fn === "function" && !cfg.disabled) {
                rowEl.addEventListener("click", (ev) => {
                    ev.stopPropagation();
                    fn(rowEl);
                });
            }
            menu.appendChild(rowEl);
            return rowEl;
        }

        function addMenuSep(menu) {
            const sep = document.createElement("div");
            sep.className = "bdf-ctxmenu-sep";
            menu.appendChild(sep);
        }

        function addMenuHead(menu, text) {
            const head = document.createElement("div");
            head.className = "bdf-ctxmenu-head";
            head.textContent = text;
            menu.appendChild(head);
        }

        function markNativeLayerHidden(menuEl) {
            if (!menuEl) return;
            const layer = menuEl.closest('[class*="layer_"]') || menuEl;
            layer.setAttribute("data-bdf-hidden-native", "1");
            if (!bdfNativeLayers.includes(layer)) bdfNativeLayers.push(layer);
        }

        function parseNativeMenuItems(menuEl) {
            const items = [];
            if (!menuEl) return items;
            const walk = (container) => {
                for (const child of container.children) {
                    const role = child.getAttribute && child.getAttribute("role");
                    if (role === "separator") {
                        if (items.length && items[items.length - 1].type !== "sep") items.push({ type: "sep" });
                        continue;
                    }
                    if (role === "menuitem" || role === "menuitemcheckbox" || role === "menuitemradio") {
                        const lblEl = child.querySelector('[class*="label_"]') || child;
                        const subEl = child.querySelector('[class*="subtext_"]');
                        const label = (lblEl.textContent || "").trim();
                        if (!label) continue;
                        const subtext = subEl ? (subEl.textContent || "").trim() : "";
                        let iconSvg = null;
                        for (const svg of child.querySelectorAll("svg")) {
                            if (svg.closest('[class*="caret_"], [class*="checkbox_"], [class*="radio_"]')) continue;
                            if (lblEl !== child && (svg.compareDocumentPosition(lblEl) & Node.DOCUMENT_POSITION_FOLLOWING) === 0) continue;
                            iconSvg = svg.cloneNode(true);
                            iconSvg.removeAttribute("width");
                            iconSvg.removeAttribute("height");
                            break;
                        }
                        const cls = String(child.className || "");
                        items.push({
                            type: "item",
                            el: child,
                            label,
                            subtext,
                            iconSvg,
                            danger: /colorDanger|danger/i.test(cls),
                            disabled: child.getAttribute("aria-disabled") === "true" || /disabled/i.test(cls),
                            checked: child.getAttribute("aria-checked") === "true",
                            hasSub: child.getAttribute("aria-haspopup") === "menu" || !!child.querySelector('[class*="caret_"]')
                        });
                        continue;
                    }
                    if (child.children && child.children.length) walk(child);
                }
            };
            walk(menuEl);
            while (items.length && items[items.length - 1].type === "sep") items.pop();
            return items;
        }

        function openSubMenu(parentRow, nativeItemEl, parentNativeMenu, token) {
            closeBdfSubMenu();
            if (!nativeItemEl || !parentRow || !parentRow.isConnected) return;
            parentRow.classList.add("open");
            const existing = new Set(document.querySelectorAll('[role="menu"]'));
            try {
                nativeItemEl.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
                nativeItemEl.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
            } catch { }
            let tries = 0;
            const poll = () => {
                if (token !== harvestSeq || !bdfMenu || !parentRow.isConnected) return;
                const subNative = [...document.querySelectorAll('[role="menu"]')].find(m => m !== parentNativeMenu && !existing.has(m));
                if (!subNative) {
                    if (++tries < 14) requestAnimationFrame(poll);
                    return;
                }
                markNativeLayerHidden(subNative);
                const subItems = parseNativeMenuItems(subNative);
                if (!subItems.length) {
                    if (++tries < 14) requestAnimationFrame(poll);
                    return;
                }
                const sub = document.createElement("div");
                sub.className = "bdf-ctxmenu bdf-submenu";
                for (const it of subItems) {
                    if (it.type === "sep") { addMenuSep(sub); continue; }
                    addMenuRow(sub, {
                        label: it.label,
                        subtext: it.subtext,
                        iconSvg: it.iconSvg,
                        danger: it.danger,
                        disabled: it.disabled,
                        checked: it.checked,
                        hasSub: it.hasSub,
                        onClick: () => {
                            const target = it.el;
                            closeBdfMenu(true);
                            try { target.click(); } catch { }
                            setTimeout(() => { if (running) scheduleReconcile(120); }, 250);
                        }
                    });
                }
                document.body.appendChild(sub);
                const pr = parentRow.getBoundingClientRect();
                const sr = sub.getBoundingClientRect();
                let left = pr.right + 4;
                if (left + sr.width > window.innerWidth - 8) left = pr.left - sr.width - 4;
                sub.style.left = Math.max(8, Math.min(left, window.innerWidth - sr.width - 8)) + "px";
                sub.style.top = Math.max(8, Math.min(pr.top - 6, window.innerHeight - sr.height - 8)) + "px";
                bdfSubMenu = sub;
            };
            requestAnimationFrame(poll);
        }

        function appendFolderSection(menu, chId) {
            const cur = findFolderOfChannel(chId);
            addMenuHead(menu, "Add to folder");
            if (state.folders.length === 0) {
                const none = document.createElement("div");
                none.className = "bdf-ctxmenu-empty";
                none.textContent = "No folders yet — make one below.";
                menu.appendChild(none);
            } else {
                for (const f of state.folders) {
                    const inHere = f.channelIds.includes(chId);
                    addMenuRow(menu, {
                        label: f.name,
                        dotColor: f.color,
                        checked: inHere,
                        onClick: () => {
                            closeBdfMenu(false);
                            for (const x of state.folders) x.channelIds = x.channelIds.filter(id => id !== chId);
                            if (!inHere) f.channelIds.push(chId);
                            saveState();
                            render();
                        }
                    });
                }
            }
            addMenuSep(menu);
            addMenuRow(menu, {
                label: "＋  New folder…",
                onClick: () => {
                    closeBdfMenu(false);
                    for (const x of state.folders) x.channelIds = x.channelIds.filter(id => id !== chId);
                    const nf = { id: "dmf_" + Math.random().toString(36).slice(2, 9), name: "New Folder", color: "#e86472", collapsed: false, channelIds: [chId] };
                    state.folders.unshift(nf);
                    saveState();
                    render();
                    showFolderModal(nf, true);
                }
            });
            if (cur) {
                addMenuRow(menu, {
                    label: `Remove from “${cur.name}”`,
                    onClick: () => {
                        closeBdfMenu(false);
                        cur.channelIds = cur.channelIds.filter(id => id !== chId);
                        saveState();
                        render();
                    }
                });
            }
        }

        function closeDMFallback(chId) {
            try {
                if (!closePrivateChannelFn && api.webpack) {
                    const mod = api.webpack.findByProps && api.webpack.findByProps(["closePrivateChannel"], "closePrivateChannel");
                    if (mod && typeof mod.closePrivateChannel === "function") closePrivateChannelFn = mod.closePrivateChannel.bind(mod);
                }
                if (closePrivateChannelFn) {
                    closePrivateChannelFn(chId);
                    setTimeout(() => { if (running) scheduleReconcile(120); }, 250);
                    return;
                }
            } catch { }
            navigateToDM(chId);
        }

        function renderUnifiedMenu(chId, x, y, nativeMenu, nativeItems, token) {
            if (token !== harvestSeq) return;
            closeBdfSubMenu();
            if (bdfMenu) { bdfMenu.remove(); bdfMenu = null; }

            const menu = document.createElement("div");
            menu.className = "bdf-ctxmenu";

            appendFolderSection(menu, chId);

            if (nativeItems && nativeItems.length) {
                addMenuSep(menu);
                addMenuHead(menu, "DM Options");
                for (const it of nativeItems) {
                    if (it.type === "sep") { addMenuSep(menu); continue; }
                    addMenuRow(menu, {
                        label: it.label,
                        subtext: it.subtext,
                        iconSvg: it.iconSvg,
                        danger: it.danger,
                        disabled: it.disabled,
                        checked: it.checked,
                        hasSub: it.hasSub,
                        onHover: it.hasSub ? (rowEl) => openSubMenu(rowEl, it.el, nativeMenu, token) : undefined,
                        onClick: it.hasSub
                            ? (rowEl) => openSubMenu(rowEl, it.el, nativeMenu, token)
                            : () => {
                                const target = it.el;
                                closeBdfMenu(true);
                                try { target.click(); } catch { }
                                setTimeout(() => { if (running) scheduleReconcile(120); }, 250);
                            }
                    });
                }
            } else {
                addMenuSep(menu);
                addMenuHead(menu, "DM Options");
                addMenuRow(menu, {
                    label: "Open DM",
                    onClick: () => { closeBdfMenu(false); navigateToDM(chId); }
                });
                const ch = getChannelInfo(chId);
                if (ch && ch.recipients && ch.recipients.length === 1) {
                    const uid = String(ch.recipients[0]);
                    addMenuRow(menu, {
                        label: "Copy User ID",
                        onClick: () => { closeBdfMenu(false); try { navigator.clipboard.writeText(uid); } catch { } }
                    });
                }
                addMenuRow(menu, {
                    label: "Copy Channel ID",
                    onClick: () => { closeBdfMenu(false); try { navigator.clipboard.writeText(String(chId)); } catch { } }
                });
                addMenuRow(menu, {
                    label: "Close DM",
                    danger: true,
                    onClick: () => { closeBdfMenu(false); closeDMFallback(chId); }
                });
            }

            document.body.appendChild(menu);
            const r = menu.getBoundingClientRect();
            menu.style.left = Math.max(8, Math.min(x, window.innerWidth - r.width - 8)) + "px";
            menu.style.top = Math.max(8, Math.min(y, window.innerHeight - r.height - 8)) + "px";
            bdfMenu = menu;
        }

        function openFolderMenu(chId, x, y) {
            closeBdfMenu(false);
            const token = harvestSeq;
            const menu = document.createElement("div");
            menu.className = "bdf-ctxmenu";
            appendFolderSection(menu, chId);
            document.body.appendChild(menu);
            const r = menu.getBoundingClientRect();
            menu.style.left = Math.max(8, Math.min(x, window.innerWidth - r.width - 8)) + "px";
            menu.style.top = Math.max(8, Math.min(y, window.innerHeight - r.height - 8)) + "px";
            bdfMenu = menu;
            return token;
        }

        function openDMContextMenu(chId, x, y) {
            closeBdfMenu(false);
            const token = ++harvestSeq;
            const ul = getDMListUl();
            const nativeA = ul && ul.querySelector(`a[href*="/channels/@me/${chId}"]`);
            if (!nativeA) {
                renderUnifiedMenu(chId, x, y, null, null, token);
                return;
            }
            const existing = new Set(document.querySelectorAll('[role="menu"]'));
            document.documentElement.setAttribute("data-bdf-harvest", "1");
            harvestingNative = true;
            try {
                nativeA.dispatchEvent(new MouseEvent("contextmenu", {
                    bubbles: true,
                    cancelable: true,
                    view: window,
                    clientX: x,
                    clientY: y
                }));
            } finally {
                harvestingNative = false;
            }

            let tries = 0;
            const poll = () => {
                if (token !== harvestSeq || !running) {
                    document.documentElement.removeAttribute("data-bdf-harvest");
                    return;
                }
                const nativeMenu = [...document.querySelectorAll('[role="menu"]')].find(m => !existing.has(m));
                if (nativeMenu) {
                    const items = parseNativeMenuItems(nativeMenu);
                    if (items.length || tries >= 10) {
                        markNativeLayerHidden(nativeMenu);
                        document.documentElement.removeAttribute("data-bdf-harvest");
                        renderUnifiedMenu(chId, x, y, nativeMenu, items, token);
                        return;
                    }
                }
                if (++tries < 14) {
                    requestAnimationFrame(poll);
                } else {
                    document.documentElement.removeAttribute("data-bdf-harvest");
                    renderUnifiedMenu(chId, x, y, null, null, token);
                }
            };
            requestAnimationFrame(poll);
        }

        const onFolderCtx = (e) => {
            if (!running || harvestingNative) return;
            if (e.target && e.target.closest && e.target.closest(".bdf-folder-header")) return;
            const item = findDMItemElement(e.target) || (e.target && e.target.closest && e.target.closest('a[href^="/channels/@me/"]'));
            if (!item) return;
            const chId = getDMChannelIdFromElement(item);
            if (!chId || chId === "@me" || !/^\d+$/.test(String(chId))) return;
            const key = api.settings.get("menuKey", "shift");
            const held = key === "ctrl" ? e.ctrlKey : key === "alt" ? e.altKey : e.shiftKey;
            const unify = api.settings.get("unifiedMenu", true);
            if (!unify && !held) return;
            e.preventDefault();
            e.stopPropagation();
            if (unify) openDMContextMenu(String(chId), e.clientX, e.clientY);
            else openFolderMenu(String(chId), e.clientX, e.clientY);
        };

        const onMenuDocClick = (e) => {
            if (!bdfMenu && !bdfSubMenu) return;
            const t = e.target;
            if (t && ((bdfMenu && bdfMenu.contains(t)) || (bdfSubMenu && bdfSubMenu.contains(t)))) return;
            closeBdfMenu(false);
        };
        const onMenuScroll = (e) => {
            if (!bdfMenu && !bdfSubMenu) return;
            const t = e.target;
            if (t && (t === bdfMenu || t === bdfSubMenu || (bdfMenu && bdfMenu.contains(t)) || (bdfSubMenu && bdfSubMenu.contains(t)))) return;
            closeBdfMenu(false);
        };
        const onMenuKey = (e) => {
            if (e.key === "Escape" && (bdfMenu || bdfSubMenu)) {
                e.stopPropagation();
                closeBdfMenu(false);
            }
        };

        document.addEventListener("contextmenu", onFolderCtx, true);
        document.addEventListener("mousedown", onMenuDocClick, true);
        document.addEventListener("scroll", onMenuScroll, { passive: true, capture: true });
        document.addEventListener("keydown", onMenuKey, true);

        // Mobile touchscreen support: long-press a DM to add/move folders, long-press a folder header to edit/rename
        let mobLpTimer = 0, mobLpFiredAt = 0, mobSx = 0, mobSy = 0;
        const clearMobLp = () => { if (mobLpTimer) { clearTimeout(mobLpTimer); mobLpTimer = 0; } };
        const onMobTouchStart = e => {
            if (!running) return;
            if (bdfMenu || bdfSubMenu) {
                const t0 = e.target;
                if (t0 && !((bdfMenu && bdfMenu.contains(t0)) || (bdfSubMenu && bdfSubMenu.contains(t0)))) closeBdfMenu(false);
            }
            if (!(window.__skycordInfo && window.__skycordInfo.mobile)) return;
            clearMobLp();
            if (!e.touches || e.touches.length !== 1) return;
            const t = e.target;
            if (!t || !t.closest || t.closest("button") || t.closest(".bdf-actions")) return;
            if (!t.closest(DM_AREA_SEL)) return;

            const touch = e.touches[0];
            mobSx = touch.clientX;
            mobSy = touch.clientY;

            const folderHeader = t.closest(".bdf-folder-header");
            if (folderHeader) {
                const fId = folderHeader.getAttribute("data-folder-id");
                const folder = findFolderById(fId);
                if (folder) {
                    mobLpTimer = setTimeout(() => {
                        mobLpTimer = 0;
                        mobLpFiredAt = Date.now();
                        showFolderModal(folder, false);
                    }, 520);
                }
                return;
            }

            const item = findDMItemElement(t) || t.closest('a[href^="/channels/@me/"]');
            if (!item) return;
            const chId = getDMChannelIdFromElement(item);
            if (!chId || chId === "@me" || !/^\d+$/.test(String(chId))) return;
            mobLpTimer = setTimeout(() => {
                mobLpTimer = 0;
                mobLpFiredAt = Date.now();
                openDMContextMenu(String(chId), mobSx, mobSy);
            }, 520);
        };
        const onMobTouchMove = e => {
            if (!mobLpTimer || !e.touches || !e.touches.length) return;
            if (Math.hypot(e.touches[0].clientX - mobSx, e.touches[0].clientY - mobSy) > 10) clearMobLp();
        };
        const onMobLpClickGuard = e => {
            if (Date.now() - mobLpFiredAt < 450) {
                const t = e.target;
                if (t && ((bdfMenu && bdfMenu.contains(t)) || (bdfSubMenu && bdfSubMenu.contains(t)) || t.closest(".bdf-modal-backdrop"))) return;
                e.preventDefault();
                e.stopPropagation();
            }
        };
        document.addEventListener("touchstart", onMobTouchStart, { passive: true, capture: true });
        document.addEventListener("touchmove", onMobTouchMove, { passive: true, capture: true });
        document.addEventListener("touchend", clearMobLp, true);
        document.addEventListener("touchcancel", clearMobLp, true);
        document.addEventListener("click", onMobLpClickGuard, true);

        // ==================== Observers & Lifecycle ====================
        function ensureObserved() {
            resolveStores();
            const curUid = getCurrentAccountId();
            if (curUid !== activeAccountId) {
                syncAccountFolders(getDMListUl(), true);
                scheduleReconcile(0);
            }
            const ul = getDMListUl();
            if (ul) {
                if (ul !== observedUl) {
                    observedUl = ul;
                    lastTopHeight = 0;
                    lastHasHeader = null;
                    lastAppliedMinH = "";
                    lastUlChildCount = 0;
                    unfiledLimit = 40;
                    if (mutationObserver) mutationObserver.disconnect();
                    mutationObserver = new MutationObserver(muts => {
                        for (let i = 0; i < muts.length; i++) {
                            const added = muts[i].addedNodes;
                            for (let j = 0; j < added.length; j++) tagNativeUlChild(added[j]);
                        }
                        if (!stores.privateSort) scheduleReconcile(260);
                    });
                    mutationObserver.observe(ul, { childList: true });
                    requestAnimationFrame(() => { if (running) render(); });
                } else if (ul.parentElement && activeAccountId && state.folders.length > 0) {
                    const rootContainer = document.getElementById("bdf-folders-container");
                    if (!rootContainer || !rootContainer.isConnected) render();
                }
            }
            return !!ul;
        }

        if (api.dom && api.dom.observe) {
            api.dom.observe(() => {
                if (running) ensureObserved();
            }, { throttle: 1500 });
        }
        ensureObserved();

        api.cleanup(() => {
            running = false;
            flushSaveState();
            clearTimeout(reconcileTimer);
            clearTimeout(slowReconcileTimer);
            clearTimeout(scrollPageTimer);
            clearScrollHoverOff();
            if (mutationObserver) mutationObserver.disconnect();
            releaseScrollLock();
            if (activeScroller) {
                activeScroller.removeEventListener("scroll", onScrollerScroll);
                activeScroller.removeEventListener("wheel", onScrollerWheel);
                activeScroller.removeEventListener("pointerdown", onScrollerPointerDown);
                activeScroller = null;
            }

            detachDragMove();
            document.removeEventListener("dragstart", onDragStart, true);
            document.removeEventListener("mousedown", onDragMouseDown, true);
            document.removeEventListener("click", onDragClick, true);
            document.removeEventListener("contextmenu", onFolderCtx, true);
            document.removeEventListener("mousedown", onMenuDocClick, true);
            document.removeEventListener("scroll", onMenuScroll, true);
            document.removeEventListener("keydown", onMenuKey, true);
            clearMobLp();
            document.removeEventListener("touchstart", onMobTouchStart, true);
            document.removeEventListener("touchmove", onMobTouchMove, true);
            document.removeEventListener("touchend", clearMobLp, true);
            document.removeEventListener("touchcancel", clearMobLp, true);
            document.removeEventListener("click", onMobLpClickGuard, true);

            for (const fn of storeCleanups) { try { fn(); } catch { } }
            storeCleanups.length = 0;

            removeDropVisuals();
            closeBdfMenu();
            closeFolderModal();

            dmNodes.clear();
            folderNodes.clear();
            loadMoreBtn = null;

            for (const u of document.querySelectorAll("ul.bdf-managed-ul")) {
                u.classList.remove("bdf-managed-ul");
                u.style.removeProperty("--bdf-ul-min-h");
            }
            for (const el of document.querySelectorAll(".bdf-frozen-scroller")) el.classList.remove("bdf-frozen-scroller");
            for (const el of document.querySelectorAll(".bdf-scroll-host")) el.classList.remove("bdf-scroll-host");
            const rootContainer = document.getElementById("bdf-folders-container");
            if (rootContainer) rootContainer.remove();
        });

        api.log("DM Folders v2.1.0 started cleanly!");
    },

    stop(api) {
        api.log("DM Folders stopped.");
    },

    options(api) {
        const { h, row, note, select, toggle } = api.ui;
        return [
            note("Two ways to organize DMs into folders:\n  1) Drag a DM onto a folder (or onto another DM to make a new folder).\n  2) Right-click any DM for the unified Skycord menu (folders + Close DM, Pin, Profile, etc.). Right-click a folder header to rename / recolor it."),
            toggle ? row("Unified DM right-click menu (folders + Discord options)", toggle(api.settings.get("unifiedMenu", true), v => api.settings.set("unifiedMenu", v))) : null,
            select ? row("Quick “Add to folder” shortcut (when unified menu is off)", select([["shift", "Shift + right-click"], ["ctrl", "Ctrl + right-click"], ["alt", "Alt + right-click"]], api.settings.get("menuKey", "shift"), v => api.settings.set("menuKey", v))) : null,
            note("Drag and drop folders or DMs with left click (or use the up/down arrows on a folder header) to reorder, group, or ungroup them."),
            row("Reset folders (this account)", (() => {
                const b = h("button", {
                    type: "button",
                    style: "padding: 6px 14px; background: #e86472; color: #fff; border: none; border-radius: 4px; cursor: pointer; font-weight: 600;"
                }, "Clear DM Folders");
                b.addEventListener("click", () => {
                    if (confirm("Are you sure you want to remove all DM folders for this Discord account? Other accounts' folders will be kept.")) {
                        let uid = "";
                        try {
                            const US = api.stores && api.stores.get ? api.stores.get("UserStore") : null;
                            const me = US && US.getCurrentUser ? US.getCurrentUser() : null;
                            if (me && me.id) uid = String(me.id);
                        } catch { }
                        const curMap = Object.assign({}, api.settings.get("foldersByAccount", {}) || {});
                        if (uid) curMap[uid] = [];
                        const payload = { version: 2, byAccount: curMap };
                        api.settings.set("foldersByAccount", curMap);
                        api.settings.set("folders", null);
                        window.__skycordDiskFolders = payload;
                        try { localStorage.setItem("skycord_dm_folders_v2", JSON.stringify(payload)); } catch { }
                        try { localStorage.removeItem("skycord_dm_folders"); } catch { }
                        try { localStorage.removeItem("beecord_dm_folders"); } catch { }
                        try {
                            if (typeof api.command === "function") api.command("save-folders:" + JSON.stringify(payload));
                            else console.log("[skycord] cmd:save-folders:" + JSON.stringify(payload));
                        } catch { }
                        setTimeout(() => location.reload(), 160);
                    }
                });
                return b;
            })())
        ];
    }
});
