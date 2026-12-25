// Smart Bookmarks Vault: bookmark ANY Discord message with 1 click on hover,
// organize by tags, search instantly, jump straight back to the original message, and export to Markdown (Alt+Shift+B).
window.Skycord.definePlugin({
    id: "smart-bookmarks",
    name: "Smart Bookmarks",
    description: "Bookmark any Discord message into a searchable monochrome vault with tags, Markdown export, and one-click Jump to Message (Alt+Shift+B).",
    author: "Skycord",
    version: "1.1.0",
    category: "Tools",
    enabledByDefault: true,
    webpack: false,

    start(api) {
        const TAGS = ["All", "Important", "Ideas", "Links", "Media"];
        const BM_LS_KEY = "skycord_bookmarks_v1";

        // Seamless one-time migration out of config.json into dedicated localStorage key
        const load = () => {
            try {
                const rawLs = localStorage.getItem(BM_LS_KEY);
                if (rawLs !== null) {
                    const parsed = JSON.parse(rawLs);
                    if (Array.isArray(parsed)) return parsed;
                }
            } catch { }
            const legacy = api.settings.get("items", []);
            const arr = Array.isArray(legacy) ? legacy : [];
            if (arr.length) {
                try {
                    localStorage.setItem(BM_LS_KEY, JSON.stringify(arr.slice(0, 300)));
                    api.settings.set("items", null);
                } catch { }
            }
            return arr;
        };
        let savedIdsCache = new Set(load().map(x => x && x.id).filter(Boolean));
        const save = list => {
            const clean = (Array.isArray(list) ? list : []).slice(0, 300);
            savedIdsCache = new Set(clean.map(x => x && x.id).filter(Boolean));
            try { localStorage.setItem(BM_LS_KEY, JSON.stringify(clean)); }
            catch { api.settings.set("items", clean); }
        };

        api.addStyle(`
            .sc-bm-float {
                position: fixed; left: 0; top: 0; z-index: 99985;
                width: 26px; height: 26px; border-radius: 7px; border: 1px solid rgba(255,255,255,.14);
                background: rgba(13,13,17,.94); color: #a1a1aa; cursor: pointer;
                display: none; align-items: center; justify-content: center;
                box-shadow: 0 4px 12px rgba(0,0,0,.45);
                contain: layout style paint; will-change: transform;
            }
            .sc-bm-float.show { display: inline-flex; }
            .sc-bm-float:hover { background: #ffffff; color: #09090b; border-color: #ffffff; }
            .sc-bm-float.saved { background: #ffffff; color: #09090b; border-color: #ffffff; }
            .sc-bm-float svg { width: 13px; height: 13px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
            .sc-bm-float.saved svg { fill: #09090b; }

            .sc-bm-bg {
                position: fixed; inset: 0; z-index: 100065; background: rgba(5,5,8,.74);
                display: flex; align-items: center; justify-content: center; padding: 18px;
                animation: sc-bm-fade .15s cubic-bezier(.22,1,.36,1) both;
            }
            @keyframes sc-bm-fade { from { opacity: 0; } to { opacity: 1; } }
            .sc-bm-modal {
                width: min(680px, calc(100vw - 32px)); max-height: min(620px, 82vh);
                display: flex; flex-direction: column; border-radius: 16px; overflow: hidden;
                background: #0d0d11; border: 1px solid rgba(255,255,255,.15);
                box-shadow: 0 28px 80px rgba(0,0,0,.85); color: #f4f4f5;
                font-family: "gg sans", "Inter", "Segoe UI", system-ui, sans-serif;
            }
            .sc-bm-head {
                display: flex; align-items: center; justify-content: space-between; gap: 10px;
                padding: 14px 18px; border-bottom: 1px solid rgba(255,255,255,.08); background: rgba(255,255,255,.02);
            }
            .sc-bm-head h3 { margin: 0; font: 700 16px "gg sans", "Inter", system-ui, sans-serif; color: #ffffff; display: flex; align-items: center; gap: 8px; }
            .sc-bm-head small { font: 600 11px ui-monospace, Consolas, monospace; color: #71717a; }
            .sc-bm-tools { display: flex; align-items: center; gap: 8px; padding: 10px 16px; border-bottom: 1px solid rgba(255,255,255,.07); flex-wrap: wrap; }
            .sc-bm-search {
                flex: 1 1 200px; height: 32px; padding: 0 11px; border-radius: 8px;
                background: rgba(255,255,255,.045); border: 1px solid rgba(255,255,255,.11); color: #ffffff;
                font: 500 12.5px "gg sans", "Inter", system-ui, sans-serif; outline: none;
            }
            .sc-bm-search:focus { border-color: rgba(255,255,255,.6); }
            .sc-bm-tags { display: flex; gap: 5px; flex-wrap: wrap; }
            .sc-bm-tag {
                all: unset; box-sizing: border-box; height: 26px; padding: 0 10px; border-radius: 8px; cursor: pointer;
                font: 600 11.5px "gg sans", "Inter", system-ui, sans-serif; color: #a1a1aa;
                background: rgba(255,255,255,.045); border: 1px solid rgba(255,255,255,.09);
            }
            .sc-bm-tag:hover { color: #ffffff; background: rgba(255,255,255,.1); }
            .sc-bm-tag.on { background: #ffffff; color: #09090b; border-color: #ffffff; font-weight: 700; }
            .sc-bm-list { flex: 1; overflow-y: auto; padding: 12px 16px; display: flex; flex-direction: column; gap: 8px; scrollbar-width: thin; }
            .sc-bm-card {
                padding: 12px 14px; border-radius: 12px; background: rgba(255,255,255,.03);
                border: 1px solid rgba(255,255,255,.085); display: flex; flex-direction: column; gap: 6px;
            }
            .sc-bm-card:hover { border-color: rgba(255,255,255,.22); background: rgba(255,255,255,.05); }
            .sc-bm-meta { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 11.5px; color: #71717a; }
            .sc-bm-meta b { color: #ffffff; font-size: 13px; }
            .sc-bm-text { font-size: 13px; line-height: 1.45; color: #e4e4e7; white-space: pre-wrap; word-break: break-word; max-height: 120px; overflow: hidden; }
            .sc-bm-acts { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 4px; }
            .sc-bm-act {
                all: unset; box-sizing: border-box; height: 26px; padding: 0 10px; border-radius: 7px; cursor: pointer;
                font: 600 11.5px "gg sans", "Inter", system-ui, sans-serif; color: #e4e4e7;
                background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.1);
            }
            .sc-bm-act:hover { background: rgba(255,255,255,.14); color: #ffffff; }
            .sc-bm-act.pri { background: #ffffff; color: #09090b; border-color: #ffffff; font-weight: 700; }
            .sc-bm-act.pri:hover { background: #e4e4e7; }
            .sc-bm-act.del:hover { background: rgba(242,95,102,.2); border-color: rgba(242,95,102,.5); color: #f25f66; }
        `);

        const mkIcon = () => {
            const ns = "http://www.w3.org/2000/svg";
            const s = document.createElementNS(ns, "svg");
            s.setAttribute("viewBox", "0 0 24 24");
            const p = document.createElementNS(ns, "path");
            p.setAttribute("d", "M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z");
            s.append(p);
            return s;
        };

        const getStore = name => { try { return api.stores && api.stores.get(name); } catch { return null; } };

        const keyOfRow = row => {
            const m = /chat-messages-(?:(\d+)-)?(\d+)/.exec(row && row.id || "");
            if (!m) return null;
            let chId = m[1];
            if (!chId) {
                try { const sc = getStore("SelectedChannelStore"); chId = sc && sc.getChannelId && sc.getChannelId(); } catch { }
            }
            if (!chId) chId = location.pathname.split("/")[3] || "";
            return { channelId: String(chId), messageId: m[2], id: String(chId) + ":" + m[2] };
        };

        const extractMsg = row => {
            const k = keyOfRow(row);
            if (!k) return null;
            const { channelId, messageId } = k;
            let guildId = location.pathname.split("/")[2] || "@me";
            let author = "";
            let text = "";
            let where = "";
            let isDm = guildId === "@me";
            try {
                const cs = getStore("ChannelStore");
                const ch = cs && cs.getChannel && cs.getChannel(channelId);
                if (ch) {
                    const gid = ch.guild_id || ch.guildId;
                    guildId = gid ? String(gid) : "@me";
                    isDm = !gid;
                    if (ch.name) where = isDm ? ch.name : ("#" + ch.name);
                    else if (isDm && Array.isArray(ch.recipients) && ch.recipients.length) {
                        const us = getStore("UserStore");
                        const u = us && us.getUser && us.getUser(ch.recipients[0]);
                        where = u ? ("@" + (u.globalName || u.username)) : "Direct Message";
                    }
                }
                const ms = getStore("MessageStore");
                const msg = ms && ms.getMessage && ms.getMessage(channelId, messageId);
                if (msg) {
                    if (msg.author) author = msg.author.globalName || msg.author.global_name || msg.author.username || "";
                    if (typeof msg.content === "string" && msg.content.trim()) text = msg.content.trim();
                }
            } catch { }
            if (!text) {
                const contentEl = row.querySelector('[id^="message-content-"]');
                text = (contentEl ? contentEl.textContent : row.textContent || "").trim();
            }
            if (!author) {
                let cur = row;
                for (let i = 0; i < 20 && cur; i++, cur = cur.previousElementSibling) {
                    const u = cur.querySelector && cur.querySelector('[class*="username_"]');
                    if (u && u.textContent.trim()) { author = u.textContent.trim(); break; }
                }
                if (!author) author = "Unknown";
            }
            if (!where) {
                const h1 = document.querySelector('h1[class*="title_"], [class*="titleWrapper_"] h1');
                const t = h1 && h1.textContent.trim();
                where = t ? (isDm ? t : ("#" + t.replace(/^#/, ""))) : (isDm ? "Direct Message" : "Channel");
            }
            const hasLink = /https?:\/\//i.test(text);
            const hasMedia = !!row.querySelector("img[class*='lazyImg'], video, [class*='imageWrapper']");
            const tag = hasLink ? "Links" : hasMedia ? "Media" : "Important";
            return {
                id: k.id,
                guildId, channelId, messageId,
                url: "/channels/" + guildId + "/" + channelId + "/" + messageId,
                author, where,
                text: text || (hasMedia ? "[Media / Attachment]" : "[Empty message]"),
                tag, savedAt: Date.now()
            };
        };

        // Single delegated hover bookmark button (zero DOM mutation inside Discord's virtualized chat list!)
        let hoveredRow = null;
        let hideFloatTimer = 0;
        const floatBtn = document.createElement("button");
        floatBtn.type = "button";
        floatBtn.className = "sc-bm-float";
        floatBtn.title = "Bookmark message (Smart Bookmarks · Alt+Shift+B)";
        floatBtn.append(mkIcon());
        document.body.append(floatBtn);

        let hoverIntentTimer = 0, isShown = false;
        const hideFloat = () => {
            clearTimeout(hideFloatTimer);
            clearTimeout(hoverIntentTimer);
            hoverIntentTimer = 0;
            if (!hoveredRow && !isShown) return;
            hoveredRow = null;
            if (isShown) {
                isShown = false;
                floatBtn.classList.remove("show");
            }
        };
        const syncFloatState = () => {
            if (!hoveredRow || !hoveredRow.isConnected) { hideFloat(); return; }
            const k = keyOfRow(hoveredRow);
            if (!k) { hideFloat(); return; }
            floatBtn.classList.toggle("saved", savedIdsCache.has(k.id));
        };
        const positionFloat = row => {
            if (!row || !row.isConnected) { hideFloat(); return; }
            const rect = row.getBoundingClientRect();
            if (rect.width < 40 || rect.bottom < 0 || rect.top > window.innerHeight) { hideFloat(); return; }
            hoveredRow = row;
            syncFloatState();
            // Position left of Discord's hover action bar & away from message-logger's .blx-x
            const left = Math.max(8, Math.min(window.innerWidth - 36, rect.right - 178));
            const top = Math.max(8, Math.min(window.innerHeight - 36, rect.top + 2));
            floatBtn.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
            if (!isShown) {
                isShown = true;
                floatBtn.classList.add("show");
            }
        };

        const toggleBookmark = row => {
            const item = extractMsg(row);
            if (!item) return;
            const list = load();
            const idx = list.findIndex(x => x.id === item.id);
            if (idx >= 0) {
                list.splice(idx, 1);
                save(list);
                api.toast("Removed bookmark", "#a1a1aa");
            } else {
                list.unshift(item);
                save(list);
                api.toast("Bookmarked message from " + item.author + " (Alt+Shift+B)", "#4ade80");
            }
            syncFloatState();
        };

        floatBtn.addEventListener("click", e => {
            e.stopPropagation();
            e.preventDefault();
            if (hoveredRow && hoveredRow.isConnected) toggleBookmark(hoveredRow);
        });
        floatBtn.addEventListener("mouseenter", () => clearTimeout(hideFloatTimer));
        floatBtn.addEventListener("mouseleave", () => {
            clearTimeout(hideFloatTimer);
            hideFloatTimer = setTimeout(hideFloat, 140);
        });

        // 70ms hover-intent debounce + scroll quiet bypass: scrolling folders/chat triggers ZERO DOM walks!
        api.on(document, "mouseover", e => {
            if (document.hidden || modal || performance.now() < (window.__skycordScrollUntil || 0)) return;
            const t = e.target;
            if (!t || !t.closest) return;
            if (t === floatBtn || floatBtn.contains(t)) { clearTimeout(hideFloatTimer); return; }
            const row = t.closest('li[id^="chat-messages-"]');
            if (row && !row.classList.contains("blx-del")) {
                clearTimeout(hideFloatTimer);
                if (row !== hoveredRow) {
                    hoveredRow = row;
                    clearTimeout(hoverIntentTimer);
                    hoverIntentTimer = setTimeout(() => {
                        hoverIntentTimer = 0;
                        if (hoveredRow === row && !modal) positionFloat(row);
                    }, 70);
                }
            } else if (hoveredRow || hoverIntentTimer) {
                clearTimeout(hoverIntentTimer);
                hoverIntentTimer = 0;
                clearTimeout(hideFloatTimer);
                hideFloatTimer = setTimeout(hideFloat, 120);
            }
        }, { passive: true });
        api.on(document, "scroll", hideFloat, { passive: true, capture: true });

        let cachedNav = undefined;
        const jumpTo = item => {
            try {
                if (cachedNav === undefined) cachedNav = api.webpack.findByProps(["transitionTo"], "transitionTo") || null;
                if (cachedNav && typeof cachedNav.transitionTo === "function") {
                    cachedNav.transitionTo(item.url);
                    return;
                }
            } catch { }
            try { history.pushState({}, "", item.url); window.dispatchEvent(new PopStateEvent("popstate")); } catch { }
        };

        let modal = null;
        const closeVault = () => { if (modal) { modal.remove(); modal = null; } };
        const openVault = () => {
            if (modal) { closeVault(); return; }
            let curTag = "All";
            let q = "";
            const search = api.ui.h("input", { class: "sc-bm-search", type: "text", placeholder: "Search bookmarks by text, author, or channel…", spellcheck: "false" });
            const listBox = api.ui.h("div", { class: "sc-bm-list" });
            const countLbl = api.ui.h("small", null, "");
            const tagBtns = TAGS.map(t => {
                const b = api.ui.h("button", { type: "button", class: "sc-bm-tag" + (t === curTag ? " on" : "") }, t);
                b.addEventListener("click", () => {
                    curTag = t;
                    tagBtns.forEach(x => x.classList.toggle("on", x === b));
                    render();
                });
                return b;
            });

            const render = () => {
                const all = load();
                countLbl.textContent = all.length + " saved";
                const needle = q.trim().toLowerCase();
                const items = all.filter(it => (curTag === "All" || it.tag === curTag)
                    && (!needle || (it.text + " " + it.author + " " + it.where + " " + it.tag).toLowerCase().includes(needle)));
                listBox.textContent = "";
                if (!items.length) {
                    listBox.append(api.ui.h("div", { style: "padding:36px 14px;text-align:center;color:#71717a;font-size:12.5px" },
                        all.length ? "No bookmarks match your filter." : "No bookmarks yet — hover any message in chat and click the bookmark icon."));
                    return;
                }
                const frag = document.createDocumentFragment();
                for (const it of items) {
                    const jumpBtn = api.ui.h("button", { type: "button", class: "sc-bm-act pri" }, "Jump");
                    jumpBtn.addEventListener("click", () => { closeVault(); jumpTo(it); });
                    const copyBtn = api.ui.h("button", { type: "button", class: "sc-bm-act" }, "Copy");
                    copyBtn.addEventListener("click", () => {
                        try { navigator.clipboard.writeText(it.text); api.toast("Copied bookmark text", "#4ade80"); } catch { }
                    });
                    const tagBtn = api.ui.h("button", { type: "button", class: "sc-bm-act" }, "Tag: " + it.tag);
                    tagBtn.addEventListener("click", () => {
                        const cycle = TAGS.slice(1);
                        const next = cycle[(cycle.indexOf(it.tag) + 1) % cycle.length];
                        const full = load();
                        const hit = full.find(x => x.id === it.id);
                        if (hit) { hit.tag = next; save(full); render(); }
                    });
                    const delBtn = api.ui.h("button", { type: "button", class: "sc-bm-act del" }, "Remove");
                    delBtn.addEventListener("click", () => {
                        save(load().filter(x => x.id !== it.id));
                        syncFloatState();
                        render();
                    });
                    const whereLbl = it.where && (it.where.startsWith("#") || it.where.startsWith("@") || it.guildId === "@me")
                        ? ("in " + it.where)
                        : ("in #" + (it.where || "channel"));
                    frag.append(api.ui.h("div", { class: "sc-bm-card" },
                        api.ui.h("div", { class: "sc-bm-meta" },
                            api.ui.h("b", null, it.author),
                            api.ui.h("span", null, whereLbl),
                            api.ui.h("span", null, "· " + new Date(it.savedAt).toLocaleString())),
                        api.ui.h("div", { class: "sc-bm-text" }, it.text),
                        api.ui.h("div", { class: "sc-bm-acts" }, jumpBtn, copyBtn, tagBtn, delBtn)));
                }
                listBox.append(frag);
            };

            search.addEventListener("input", () => { q = search.value; render(); });
            search.addEventListener("keydown", e => { e.stopPropagation(); if (e.key === "Escape") closeVault(); });

            const exportBtn = api.ui.h("button", { type: "button", class: "sc-bm-act" }, "Export MD");
            exportBtn.addEventListener("click", () => {
                const md = load().map(it => `### ${it.author} (${it.where}) [${it.tag}]\n> ${it.text.replace(/\n/g, "\n> ")}\n`).join("\n");
                try { navigator.clipboard.writeText(md || "# Skycord Bookmarks\n(empty)"); api.toast("Copied Markdown export to clipboard!", "#4ade80"); } catch { }
            });
            const closeBtn = api.ui.h("button", { type: "button", class: "sc-bm-act" }, "Close");
            closeBtn.addEventListener("click", closeVault);

            const box = api.ui.h("div", { class: "sc-bm-modal", role: "dialog", "aria-label": "Smart Bookmarks Vault" },
                api.ui.h("div", { class: "sc-bm-head" },
                    api.ui.h("h3", null, "Smart Bookmarks Vault", countLbl),
                    api.ui.h("div", { style: "display:flex;gap:6px" }, exportBtn, closeBtn)),
                api.ui.h("div", { class: "sc-bm-tools" }, search, api.ui.h("div", { class: "sc-bm-tags" }, ...tagBtns)),
                listBox);
            modal = api.ui.h("div", { class: "sc-bm-bg" }, box);
            modal.addEventListener("mousedown", e => { if (e.target === modal) closeVault(); });
            document.body.append(modal);
            render();
            search.focus();
        };

        api.on(window, "keydown", e => {
            if (e.repeat) return;
            if (e.key === "Escape" && modal) {
                e.preventDefault(); e.stopPropagation();
                closeVault();
                return;
            }
            if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "b") {
                const ae = document.activeElement;
                if (ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.isContentEditable)) return;
                e.preventDefault(); e.stopPropagation();
                openVault();
            }
        }, true);

        this.__openVault = openVault;
        api.cleanup(() => {
            clearTimeout(hideFloatTimer);
            clearTimeout(hoverIntentTimer);
            closeVault();
            floatBtn.remove();
            this.__openVault = null;
        });
    },

    options(api) {
        const self = this;
        const openBtn = api.ui.h("button", { type: "button", class: "fc-btn" }, "Open Bookmarks Vault (Alt+Shift+B)");
        openBtn.addEventListener("click", () => { if (self.__openVault) self.__openVault(); else api.toast("Enable Smart Bookmarks first", "#e8c478"); });
        let cnt = 0;
        try {
            const raw = localStorage.getItem("skycord_bookmarks_v1");
            cnt = raw ? (JSON.parse(raw) || []).length : (api.settings.get("items", []) || []).length;
        } catch { cnt = (api.settings.get("items", []) || []).length; }
        return [
            api.ui.note("Hover any message in chat and click the bookmark icon to save it forever. Press Alt+Shift+B anytime to open your searchable Vault."),
            api.ui.row("Saved bookmarks (" + cnt + ")", openBtn)
        ];
    }
});
