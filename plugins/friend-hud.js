// Friend Timezones, Birthdays & Squad HUD: shows each friend's live local time (with late-night warning),
// birthday countdown + celebration alerts, passive "last seen" timestamp, and quick IGN/notes right in the DM header (Alt+Shift+F).
window.Skycord.definePlugin({
    id: "friend-hud",
    name: "Friend Timezones & Birthdays",
    description: "Shows each friend's live local time, birthday countdowns & alerts, passive Last Seen, and IGN/notes right inside every DM header (Alt+Shift+F).",
    author: "Skycord",
    version: "1.0.0",
    category: "Tools",
    enabledByDefault: true,
    webpack: true,

    start(api) {
        const DATA_KEY = "skycord_fhud_friends_v1";
        const SEEN_KEY = "skycord_fhud_seen_v1";
        const BDAY_NOTIFY_KEY = "skycord_fhud_bday_day";

        const TIMEZONES = [
            ["", "Not set"],
            ["UTC", "UTC (GMT+0)"],
            ["Europe/London", "London (UK)"],
            ["Europe/Warsaw", "Warsaw / Berlin / Paris (CET)"],
            ["Europe/Kyiv", "Kyiv / Bucharest / Athens (EET)"],
            ["Europe/Moscow", "Moscow / Istanbul (UTC+3)"],
            ["Asia/Dubai", "Dubai (UTC+4)"],
            ["Asia/Kolkata", "India (IST)"],
            ["Asia/Bangkok", "Bangkok / Jakarta (UTC+7)"],
            ["Asia/Singapore", "Singapore / Hong Kong / Beijing"],
            ["Asia/Tokyo", "Tokyo (JST)"],
            ["Asia/Seoul", "Seoul (KST)"],
            ["Australia/Sydney", "Sydney (AEST)"],
            ["Pacific/Auckland", "Auckland (NZST)"],
            ["America/New_York", "New York / Toronto (EST)"],
            ["America/Chicago", "Chicago / Mexico City (CST)"],
            ["America/Denver", "Denver (MST)"],
            ["America/Los_Angeles", "Los Angeles / Vancouver (PST)"],
            ["America/Sao_Paulo", "São Paulo / Buenos Aires (BRT)"],
            ["Pacific/Honolulu", "Honolulu (HST)"]
        ];

        const loadMap = key => {
            try {
                const raw = localStorage.getItem(key);
                const obj = raw ? JSON.parse(raw) : {};
                return obj && typeof obj === "object" && !Array.isArray(obj) ? obj : {};
            } catch { return {}; }
        };
        const saveMap = (key, obj) => {
            try { localStorage.setItem(key, JSON.stringify(obj)); } catch { }
        };

        let friends = loadMap(DATA_KEY);
        let seenMap = loadMap(SEEN_KEY);
        let seenFlushT = null;
        const markSeen = uid => {
            if (!uid) return;
            const id = String(uid);
            const now = Date.now();
            if (seenMap[id] && now - seenMap[id] < 60000) return;
            seenMap[id] = now;
            // Keep bounded to 500 most recent users
            const keys = Object.keys(seenMap);
            if (keys.length > 500) {
                keys.sort((a, b) => seenMap[a] - seenMap[b]);
                for (let i = 0; i < keys.length - 450; i++) delete seenMap[keys[i]];
            }
            clearTimeout(seenFlushT);
            seenFlushT = setTimeout(() => saveMap(SEEN_KEY, seenMap), 3000);
        };

        const getStore = n => { try { return api.stores && api.stores.get(n); } catch { return null; } };

        const getCurrentDmPeer = () => {
            try {
                const SC = getStore("SelectedChannelStore");
                const CS = getStore("ChannelStore");
                const US = getStore("UserStore");
                const cid = SC && SC.getChannelId && SC.getChannelId();
                if (!cid) return null;
                const ch = CS && CS.getChannel && CS.getChannel(cid);
                if (!ch || ch.type !== 1 || !Array.isArray(ch.recipients) || !ch.recipients.length) return null;
                const uid = String(ch.recipients[0]);
                const u = US && US.getUser && US.getUser(uid);
                return {
                    id: uid,
                    name: u ? (u.globalName || u.username) : "Friend",
                    username: u ? u.username : ""
                };
            } catch { return null; }
        };

        const formatTimeInTz = tz => {
            if (!tz) return null;
            try {
                const now = new Date();
                const use24 = api.settings.get("use24h", true) !== false;
                const str = new Intl.DateTimeFormat(undefined, {
                    timeZone: tz,
                    hour: "2-digit",
                    minute: "2-digit",
                    hour12: !use24
                }).format(now);
                const hr24 = Number(new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", hour12: false }).format(now));
                const isNight = hr24 >= 23 || hr24 < 7;
                return { str, hr24, isNight };
            } catch { return null; }
        };

        const parseBday = raw => {
            const m = /^(\d{1,2})-(\d{1,2})(?:-(\d{4}))?$/.exec(String(raw || "").trim());
            if (!m) return null;
            const month = Number(m[1]), day = Number(m[2]), year = m[3] ? Number(m[3]) : null;
            if (month < 1 || month > 12 || day < 1 || day > 31) return null;
            const now = new Date();
            const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
            let next = new Date(now.getFullYear(), month - 1, day);
            if (next < today) next = new Date(now.getFullYear() + 1, month - 1, day);
            const days = Math.round((next.getTime() - today.getTime()) / 86400000);
            const turning = year ? (next.getFullYear() - year) : null;
            return { month, day, year, days, turning, label: next.toLocaleDateString([], { month: "short", day: "numeric" }) };
        };

        const fmtAgo = ts => {
            if (!ts) return "Unknown";
            const s = Math.max(0, Math.floor((Date.now() - ts) / 1000));
            if (s < 90) return "Just now";
            if (s < 3600) return Math.floor(s / 60) + "m ago";
            if (s < 86400) return Math.floor(s / 3600) + "h ago";
            return Math.floor(s / 86400) + "d ago";
        };

        // Passive presence & message tracking for "Last Seen"
        api.flux.subscribe("PRESENCE_UPDATES", payload => {
            try {
                const list = payload && Array.isArray(payload.updates) ? payload.updates : [];
                for (const u of list) {
                    if (u && u.user && u.user.id && u.status && u.status !== "offline") markSeen(u.user.id);
                }
            } catch { }
        });
        api.flux.subscribe("MESSAGE_CREATE", payload => {
            try {
                const msg = payload && payload.message;
                if (msg && msg.author && msg.author.id) markSeen(msg.author.id);
            } catch { }
        });

        // Daily birthday celebration toast
        const checkBirthdaysToday = () => {
            const todayKey = new Date().toISOString().slice(0, 10);
            try { if (localStorage.getItem(BDAY_NOTIFY_KEY) === todayKey) return; } catch { }
            const todayHits = [];
            const soonHits = [];
            for (const [uid, info] of Object.entries(friends)) {
                if (!info || !info.bday) continue;
                const b = parseBday(info.bday);
                if (!b) continue;
                const US = getStore("UserStore");
                const u = US && US.getUser && US.getUser(uid);
                const nm = (u && (u.globalName || u.username)) || info.name || "Friend";
                if (b.days === 0) todayHits.push(nm + (b.turning ? ` (turns ${b.turning}!)` : ""));
                else if (b.days <= 3) soonHits.push(`${nm} (in ${b.days}d)`);
            }
            if (todayHits.length || soonHits.length) {
                try { localStorage.setItem(BDAY_NOTIFY_KEY, todayKey); } catch { }
                if (todayHits.length) api.toast("🎂 Happy Birthday today: " + todayHits.join(", "), "#facc15", 8000);
                else if (soonHits.length) api.toast("🎂 Upcoming birthdays: " + soonHits.join(", "), "#9dbfea", 6000);
            }
        };
        const bootBdayT = setTimeout(checkBirthdaysToday, 4000);

        api.addStyle(`
            .sc-fh-pill {
                all: unset; box-sizing: border-box;
                display: inline-flex; align-items: center; gap: 7px;
                height: 24px; padding: 0 9px; margin-left: 10px; border-radius: 999px; cursor: pointer;
                background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.11);
                font: 600 11px ui-monospace, "Cascadia Mono", Consolas, monospace; color: #d4d4d8;
                white-space: nowrap; flex: none; transition: background .14s, border-color .14s, color .14s;
            }
            .sc-fh-pill:hover { background: rgba(255,255,255,.14); border-color: rgba(255,255,255,.28); color: #fff; }
            .sc-fh-pill.night { border-color: rgba(250,204,21,.35); color: #fde68a; background: rgba(250,204,21,.08); }
            .sc-fh-pill.bday { border-color: rgba(74,222,128,.55); color: #86efac; background: rgba(74,222,128,.14); }
            .sc-fh-sep { opacity: .35; }

            .sc-fh-bg {
                position: fixed; inset: 0; z-index: 100066; background: rgba(5,5,8,.76);
                display: flex; align-items: center; justify-content: center; padding: 18px;
                animation: sc-fh-in .15s cubic-bezier(.22,1,.36,1) both;
            }
            @keyframes sc-fh-in { from { opacity: 0; } to { opacity: 1; } }
            .sc-fh-box {
                width: min(560px, calc(100vw - 32px)); max-height: min(650px, 85vh);
                display: flex; flex-direction: column; border-radius: 16px; overflow: hidden;
                background: #0d0d11; border: 1px solid rgba(255,255,255,.15);
                box-shadow: 0 28px 80px rgba(0,0,0,.85); color: #f4f4f5;
                font-family: "gg sans", "Inter", "Segoe UI", system-ui, sans-serif;
            }
            .sc-fh-head {
                display: flex; align-items: center; justify-content: space-between; gap: 10px;
                padding: 14px 18px; border-bottom: 1px solid rgba(255,255,255,.08); background: rgba(255,255,255,.02);
            }
            .sc-fh-head h3 { margin: 0; font: 700 15.5px "gg sans", "Inter", system-ui, sans-serif; color: #fff; }
            .sc-fh-tabs { display: flex; gap: 6px; padding: 10px 18px 0; }
            .sc-fh-body { flex: 1; overflow-y: auto; padding: 14px 18px 18px; display: flex; flex-direction: column; gap: 10px; }
            .sc-fh-field { display: flex; flex-direction: column; gap: 4px; }
            .sc-fh-field label { font-size: 11px; font-weight: 600; color: #a1a1aa; }
            .sc-fh-in {
                height: 33px; padding: 0 10px; border-radius: 8px;
                background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.11); color: #fff;
                font: 500 12.5px "gg sans", "Inter", system-ui, sans-serif; outline: none; width: 100%; box-sizing: border-box;
            }
            .sc-fh-in:focus { border-color: rgba(255,255,255,.6); }
            .sc-fh-in option { background: #121218; color: #fff; }
            .sc-fh-card {
                display: flex; align-items: center; justify-content: space-between; gap: 10px;
                padding: 10px 12px; border-radius: 11px; background: rgba(255,255,255,.035);
                border: 1px solid rgba(255,255,255,.085);
            }
            .sc-fh-card b { font-size: 13px; color: #fff; display: block; }
            .sc-fh-card small { font: 500 11px ui-monospace, Consolas, monospace; color: #a1a1aa; display: block; margin-top: 2px; }
            .sc-fh-btn {
                all: unset; box-sizing: border-box; height: 29px; padding: 0 12px; border-radius: 8px; cursor: pointer;
                font: 700 11.5px "gg sans", "Inter", system-ui, sans-serif; color: #e4e4e7;
                background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.12);
                display: inline-flex; align-items: center; justify-content: center;
            }
            .sc-fh-btn:hover { background: rgba(255,255,255,.14); color: #fff; }
            .sc-fh-btn.pri { background: #ffffff; color: #09090b; border-color: #ffffff; }
            .sc-fh-btn.pri:hover { background: #e4e4e7; }
        `);

        // ---------- DM Header Pill ----------
        let headerPill = null;
        const removePill = () => {
            if (headerPill) { headerPill.remove(); headerPill = null; }
            for (const el of document.querySelectorAll(".sc-fh-pill")) el.remove();
        };

        const renderHeaderPill = () => {
            if (document.hidden) return;
            const peer = getCurrentDmPeer();
            if (!peer) { removePill(); return; }
            const titleArea = document.querySelector('section[class*="title_"] [class*="children_"]');
            if (!titleArea || titleArea.closest("#skycord-panel")) { removePill(); return; }

            const info = friends[peer.id] || null;
            const tzInfo = info && info.tz ? formatTimeInTz(info.tz) : null;
            const bday = info && info.bday ? parseBday(info.bday) : null;
            const seenTs = seenMap[peer.id];

            if (!headerPill || headerPill.parentElement !== titleArea) {
                removePill();
                headerPill = document.createElement("button");
                headerPill.type = "button";
                headerPill.className = "sc-fh-pill";
                headerPill.addEventListener("click", e => {
                    e.preventDefault(); e.stopPropagation();
                    const p = getCurrentDmPeer();
                    openModal(p ? p.id : null);
                });
                titleArea.append(headerPill);
            }

            const parts = [];
            if (tzInfo) parts.push((tzInfo.isNight ? "🌙 " : "🕒 ") + tzInfo.str);
            if (bday) {
                if (bday.days === 0) parts.push("🎂 TODAY!");
                else if (bday.days <= 14) parts.push("🎂 " + bday.days + "d");
                else if (!tzInfo) parts.push("🎂 " + bday.label);
            }
            if (info && info.ign) parts.push("🎮 " + info.ign.slice(0, 18));
            if (!parts.length) {
                if (api.settings.get("showEmptyBtn", true) === false) {
                    headerPill.style.display = "none";
                    return;
                }
                parts.push("+ Timezone / Bday");
            }

            headerPill.style.display = "";
            headerPill.className = "sc-fh-pill" + (bday && bday.days === 0 ? " bday" : tzInfo && tzInfo.isNight ? " night" : "");
            headerPill.textContent = parts.join("  ·  ");

            const tips = [peer.name];
            if (info && info.tz && tzInfo) tips.push(`Local time (${info.tz}): ${tzInfo.str}${tzInfo.isNight ? " (Late night)" : ""}`);
            if (bday) tips.push(`Birthday: ${bday.label} (${bday.days === 0 ? "Today!" : "in " + bday.days + " days"}${bday.turning ? ", turning " + bday.turning : ""})`);
            if (info && info.ign) tips.push(`IGN / Handles: ${info.ign}`);
            if (info && info.note) tips.push(`Note: ${info.note}`);
            if (seenTs) tips.push(`Last seen active: ${fmtAgo(seenTs)}`);
            tips.push("Click to edit Friend Card");
            headerPill.title = tips.join("\n");
        };

        // ---------- Friend Editor & Directory Modal ----------
        let modal = null;
        const closeModal = () => { if (modal) { modal.remove(); modal = null; } };

        const openModal = focusUid => {
            if (modal && !focusUid) { closeModal(); return; }
            closeModal();
            const activePeer = getCurrentDmPeer();
            let editId = focusUid || (activePeer && activePeer.id) || "";
            let tab = editId ? "edit" : "list";

            const body = api.ui.h("div", { class: "sc-fh-body" });
            const tabEdit = api.ui.h("button", { type: "button", class: "sc-fh-btn" }, "Friend Card");
            const tabList = api.ui.h("button", { type: "button", class: "sc-fh-btn" }, "All Friends & Birthdays");
            const closeBtn = api.ui.h("button", { type: "button", class: "sc-fh-btn" }, "Close");
            closeBtn.addEventListener("click", closeModal);

            const drawTabs = () => {
                tabEdit.className = "sc-fh-btn" + (tab === "edit" ? " pri" : "");
                tabList.className = "sc-fh-btn" + (tab === "list" ? " pri" : "");
            };

            const renderEdit = () => {
                body.textContent = "";
                const US = getStore("UserStore");
                const u = editId && US && US.getUser ? US.getUser(editId) : null;
                const existing = (editId && friends[editId]) || {};
                const displayName = (u && (u.globalName || u.username)) || existing.name || (activePeer && activePeer.id === editId ? activePeer.name : "");

                const uidIn = api.ui.h("input", { class: "sc-fh-in", value: editId, placeholder: "Friend's Discord User ID (auto-filled in DMs)", spellcheck: "false" });
                const nameIn = api.ui.h("input", { class: "sc-fh-in", value: displayName, placeholder: "Display name / nickname", spellcheck: "false" });
                const tzSel = api.ui.h("select", { class: "sc-fh-in" },
                    ...TIMEZONES.map(([val, lbl]) => {
                        const o = api.ui.h("option", { value: val }, lbl);
                        if (val === (existing.tz || "")) o.selected = true;
                        return o;
                    }));
                const bdayIn = api.ui.h("input", { class: "sc-fh-in", value: existing.bday || "", placeholder: "MM-DD or MM-DD-YYYY (e.g. 07-24 or 07-24-2004)", spellcheck: "false" });
                const ignIn = api.ui.h("input", { class: "sc-fh-in", value: existing.ign || "", placeholder: "Steam / Riot / Epic / Roblox IGN", spellcheck: "false" });
                const noteIn = api.ui.h("input", { class: "sc-fh-in", value: existing.note || "", placeholder: "Personal note (e.g. met in ranked, lives in Berlin)", spellcheck: "false" });

                [uidIn, nameIn, bdayIn, ignIn, noteIn].forEach(el => el.addEventListener("keydown", e => e.stopPropagation()));

                const preview = api.ui.h("div", { style: "font:600 11.5px ui-monospace,Consolas,monospace;color:#9dbfea;padding:4px 0" });
                const updateLivePreview = () => {
                    const t = formatTimeInTz(tzSel.value);
                    const b = parseBday(bdayIn.value);
                    const parts = [];
                    if (t) parts.push("Local time now: " + t.str + (t.isNight ? " (Night)" : ""));
                    if (b) parts.push("Birthday: " + b.label + (b.days === 0 ? " (TODAY!)" : " (in " + b.days + " days)") + (b.turning ? " · turning " + b.turning : ""));
                    if (editId && seenMap[editId]) parts.push("Last seen: " + fmtAgo(seenMap[editId]));
                    preview.textContent = parts.join("  ·  ") || "Pick a timezone or birthday to see a live preview.";
                };
                tzSel.addEventListener("change", updateLivePreview);
                bdayIn.addEventListener("input", updateLivePreview);
                updateLivePreview();

                const saveBtn = api.ui.h("button", { type: "button", class: "sc-fh-btn pri" }, "Save Friend Card");
                saveBtn.addEventListener("click", () => {
                    const id = (uidIn.value || "").trim();
                    if (!/^\d{15,20}$/.test(id)) { api.toast("Enter a valid Discord User ID (or open their DM)", "#e8c478", 2200); return; }
                    const bd = (bdayIn.value || "").trim();
                    if (bd && !parseBday(bd)) { api.toast("Use MM-DD or MM-DD-YYYY for birthday (e.g. 08-19)", "#e8c478", 2400); return; }
                    friends[id] = {
                        name: (nameIn.value || "").trim() || displayName || ("User " + id.slice(-4)),
                        tz: tzSel.value || "",
                        bday: bd,
                        ign: (ignIn.value || "").trim(),
                        note: (noteIn.value || "").trim()
                    };
                    saveMap(DATA_KEY, friends);
                    renderHeaderPill();
                    api.toast("Saved card for " + friends[id].name + "!", "#4ade80", 1800);
                    editId = id;
                    tab = "list";
                    drawTabs();
                    renderList();
                });

                const delBtn = api.ui.h("button", { type: "button", class: "sc-fh-btn" }, "Remove");
                delBtn.addEventListener("click", () => {
                    if (editId && friends[editId]) {
                        delete friends[editId];
                        saveMap(DATA_KEY, friends);
                        renderHeaderPill();
                        api.toast("Friend card removed", "#a1a1aa", 1600);
                        tab = "list";
                        drawTabs();
                        renderList();
                    }
                });

                const field = (lbl, el) => api.ui.h("div", { class: "sc-fh-field" }, api.ui.h("label", null, lbl), el);
                body.append(
                    preview,
                    field("Discord User ID", uidIn),
                    field("Name", nameIn),
                    field("Timezone", tzSel),
                    field("Birthday (MM-DD or MM-DD-YYYY)", bdayIn),
                    field("Gaming IGN / Handles", ignIn),
                    field("Note", noteIn),
                    api.ui.h("div", { style: "display:flex;gap:8px;justify-content:flex-end;margin-top:4px" },
                        existing && Object.keys(existing).length ? delBtn : api.ui.h("span"),
                        saveBtn)
                );
            };

            const renderList = () => {
                body.textContent = "";
                const entries = Object.entries(friends).map(([uid, info]) => {
                    const b = info.bday ? parseBday(info.bday) : null;
                    const t = info.tz ? formatTimeInTz(info.tz) : null;
                    return { uid, info, b, t, sortDays: b ? b.days : 9999 };
                }).sort((a, b) => a.sortDays - b.sortDays);

                if (!entries.length) {
                    body.append(api.ui.h("div", { style: "padding:28px 10px;text-align:center;color:#71717a;font-size:12.5px" },
                        "No friend cards yet. Open any DM and click '+ Timezone / Bday' in the header, or switch to the Friend Card tab."));
                    return;
                }
                for (const item of entries) {
                    const US = getStore("UserStore");
                    const u = US && US.getUser && US.getUser(item.uid);
                    const name = (u && (u.globalName || u.username)) || item.info.name || item.uid;
                    const meta = [];
                    if (item.t) meta.push((item.t.isNight ? "🌙 " : "🕒 ") + item.t.str);
                    if (item.b) meta.push("🎂 " + item.b.label + (item.b.days === 0 ? " (TODAY!)" : " (in " + item.b.days + "d)"));
                    if (item.info.ign) meta.push("🎮 " + item.info.ign);
                    if (seenMap[item.uid]) meta.push("Seen " + fmtAgo(seenMap[item.uid]));
                    const editBtn = api.ui.h("button", { type: "button", class: "sc-fh-btn", style: "height:26px" }, "Edit");
                    editBtn.addEventListener("click", () => { editId = item.uid; tab = "edit"; drawTabs(); renderEdit(); });
                    body.append(api.ui.h("div", { class: "sc-fh-card" },
                        api.ui.h("div", { style: "min-width:0;flex:1" },
                            api.ui.h("b", null, name),
                            api.ui.h("small", null, meta.join("  ·  ") || "No details"),
                            item.info.note ? api.ui.h("small", { style: "color:#d4d4d8" }, item.info.note) : api.ui.h("span")),
                        editBtn));
                }
            };

            tabEdit.addEventListener("click", () => { tab = "edit"; drawTabs(); renderEdit(); });
            tabList.addEventListener("click", () => { tab = "list"; drawTabs(); renderList(); });

            const box = api.ui.h("div", { class: "sc-fh-box", role: "dialog", "aria-label": "Friend Timezones & Birthdays" },
                api.ui.h("div", { class: "sc-fh-head" }, api.ui.h("h3", null, "Friend Timezones & Birthdays"), closeBtn),
                api.ui.h("div", { class: "sc-fh-tabs" }, tabEdit, tabList),
                body);

            modal = api.ui.h("div", { class: "sc-fh-bg" }, box);
            modal.addEventListener("mousedown", e => { if (e.target === modal) closeModal(); });
            document.body.append(modal);
            drawTabs();
            if (tab === "edit") renderEdit(); else renderList();
        };

        let fhChTimer = 0;
        api.flux.subscribe("CHANNEL_SELECT", () => {
            clearTimeout(fhChTimer);
            fhChTimer = setTimeout(() => { fhChTimer = 0; renderHeaderPill(); }, 340);
        });
        api.dom.observe(renderHeaderPill, { throttle: 1600 });
        const clockIv = setInterval(() => { if (!document.hidden) renderHeaderPill(); }, 30000);
        renderHeaderPill();

        api.on(window, "keydown", e => {
            if (e.repeat) return;
            if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "f") {
                e.preventDefault(); e.stopPropagation();
                openModal();
            } else if (e.key === "Escape" && modal) {
                e.preventDefault(); e.stopPropagation();
                closeModal();
            }
        }, true);

        this.__openModal = () => openModal();
        this.__refresh = renderHeaderPill;

        api.cleanup(() => {
            clearTimeout(bootBdayT);
            clearTimeout(seenFlushT);
            clearTimeout(fhChTimer);
            clearInterval(clockIv);
            this.__openModal = null;
            this.__refresh = null;
            removePill();
            closeModal();
        });
        return true;
    },

    options(api) {
        const self = this;
        const openBtn = api.ui.h("button", { type: "button", class: "fc-btn" }, "Open Friends & Birthdays (Alt+Shift+F)");
        openBtn.addEventListener("click", () => {
            if (self.__openModal) self.__openModal();
            else api.toast("Enable Friend Timezones & Birthdays first", "#e8c478", 1800);
        });
        return [
            api.ui.note("Shows live local times (with late-night warnings), birthday countdowns, IGNs & passive Last Seen right in every DM header."),
            api.ui.row("Friend Directory", openBtn),
            api.ui.row("Use 24-hour clock", api.ui.toggle(api.settings.get("use24h", true) !== false, v => { api.settings.set("use24h", v); if (self.__refresh) self.__refresh(); })),
            api.ui.row("Show '+ Timezone / Bday' button on DMs without saved info", api.ui.toggle(api.settings.get("showEmptyBtn", true) !== false, v => { api.settings.set("showEmptyBtn", v); if (self.__refresh) self.__refresh(); }))
        ];
    }
});
