// Persistent Drafts Vault: automatically remembers unsent messages per channel across reloads & crashes,
// and lets you view, jump to, or copy every unfinished draft in one clean drawer (Alt+Shift+D).
window.Skycord.definePlugin({
    id: "draft-vault",
    name: "Persistent Drafts",
    description: "Auto-saves unfinished chat drafts per channel across reloads/crashes with a searchable Drafts Manager (Alt+Shift+D).",
    author: "Skycord",
    version: "1.1.0",
    category: "Chat",
    enabledByDefault: true,
    webpack: false,

    start(api) {
        const DRAFT_LS_KEY = "skycord_drafts_v1";
        // Seamless one-time migration out of config.json into dedicated localStorage key
        const loadMap = () => {
            try {
                const raw = localStorage.getItem(DRAFT_LS_KEY);
                if (raw !== null) {
                    const parsed = JSON.parse(raw);
                    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
                }
            } catch { }
            const legacy = api.settings.get("drafts", {});
            const obj = (legacy && typeof legacy === "object" && !Array.isArray(legacy)) ? Object.assign({}, legacy) : {};
            if (Object.keys(obj).length) {
                try {
                    localStorage.setItem(DRAFT_LS_KEY, JSON.stringify(obj));
                    api.settings.set("drafts", null);
                } catch { }
            }
            return obj;
        };
        const saveMap = o => {
            const entries = Object.entries(o).sort((a, b) => (b[1].at || 0) - (a[1].at || 0)).slice(0, 60);
            const clean = Object.fromEntries(entries);
            try { localStorage.setItem(DRAFT_LS_KEY, JSON.stringify(clean)); }
            catch { api.settings.set("drafts", clean); }
        };

        const currentRoute = () => {
            let guildId = "@me", channelId = "", where = "", isDm = true;
            try {
                const sc = api.stores && api.stores.get("SelectedChannelStore");
                const cs = api.stores && api.stores.get("ChannelStore");
                channelId = (sc && sc.getChannelId && sc.getChannelId()) || "";
                if (channelId && cs && cs.getChannel) {
                    const ch = cs.getChannel(channelId);
                    if (ch) {
                        const gid = ch.guild_id || ch.guildId;
                        guildId = gid ? String(gid) : "@me";
                        isDm = !gid;
                        if (ch.name) where = isDm ? ch.name : ("#" + ch.name);
                        else if (isDm && Array.isArray(ch.recipients) && ch.recipients.length) {
                            const us = api.stores.get("UserStore");
                            const u = us && us.getUser && us.getUser(ch.recipients[0]);
                            where = u ? ("@" + (u.globalName || u.username)) : "Direct Message";
                        }
                    }
                }
            } catch { }
            if (!channelId) {
                const p = location.pathname.split("/");
                if (p[1] !== "channels" || !p[3]) return null;
                guildId = p[2]; channelId = p[3]; isDm = guildId === "@me";
            }
            if (!where) {
                const h1 = document.querySelector('h1[class*="title_"], [class*="titleWrapper_"] h1');
                const t = h1 && h1.textContent.trim();
                where = t ? (isDm ? t : ("#" + t.replace(/^#/, ""))) : (isDm ? "Direct Message" : ("Channel " + String(channelId).slice(-4)));
            }
            return { guildId, channelId: String(channelId), isDm, url: "/channels/" + guildId + "/" + channelId, where };
        };

        let saveTimer = 0;
        const captureDraft = box => {
            const r = currentRoute();
            if (!r) return;
            const text = (box.textContent || "").replace(/[\uFEFF\u200B]/g, "").trim();
            const map = loadMap();
            if (!text) {
                if (map[r.channelId]) { delete map[r.channelId]; saveMap(map); }
            } else {
                map[r.channelId] = { url: r.url, where: r.where, isDm: r.isDm, text: text.slice(0, 4000), at: Date.now() };
                saveMap(map);
            }
        };

        api.on(document, "input", e => {
            const t = e.target;
            const box = t && t.closest ? t.closest('[role="textbox"][data-slate-editor="true"]') : null;
            if (!box || !box.closest('[class*="channelTextArea"]') || box.closest('#skycord-panel, [role="dialog"], li[id^="chat-messages-"]')) return;
            clearTimeout(saveTimer);
            saveTimer = setTimeout(() => captureDraft(box), 450);
        }, true);

        // Clear channel draft ONLY after the message is actually sent (preserves draft if undo-send cancels or HTTP fails)
        api.messages.onSend((msg, ctx) => {
            if (!ctx || ctx.edit || !ctx.channelId) return;
            const cid = String(ctx.channelId);
            ctx.onSent(() => {
                const map = loadMap();
                if (map[cid]) {
                    delete map[cid];
                    saveMap(map);
                }
            });
        }, 90);

        api.addStyle(`
            .sc-dv-bg {
                position: fixed; inset: 0; z-index: 100065; background: rgba(5,5,8,.74);
                display: flex; align-items: center; justify-content: center; padding: 18px;
            }
            .sc-dv-box {
                width: min(600px, calc(100vw - 32px)); max-height: min(560px, 82vh);
                display: flex; flex-direction: column; border-radius: 16px; overflow: hidden;
                background: #0d0d11; border: 1px solid rgba(255,255,255,.15);
                box-shadow: 0 28px 80px rgba(0,0,0,.85); color: #f4f4f5;
                font-family: "gg sans", "Inter", system-ui, sans-serif;
            }
            .sc-dv-head { display: flex; align-items: center; justify-content: space-between; padding: 14px 18px; border-bottom: 1px solid rgba(255,255,255,.08); }
            .sc-dv-head h3 { margin: 0; font: 700 16px "gg sans", "Inter", system-ui, sans-serif; color: #ffffff; }
            .sc-dv-list { flex: 1; overflow-y: auto; padding: 12px 16px; display: flex; flex-direction: column; gap: 8px; }
            .sc-dv-card {
                padding: 11px 14px; border-radius: 12px; background: rgba(255,255,255,.03);
                border: 1px solid rgba(255,255,255,.085); display: flex; flex-direction: column; gap: 6px;
            }
            .sc-dv-meta { display: flex; justify-content: space-between; font-size: 11.5px; color: #a1a1aa; }
            .sc-dv-meta b { color: #ffffff; font-size: 13px; }
            .sc-dv-txt { font-size: 12.5px; line-height: 1.45; color: #e4e4e7; white-space: pre-wrap; word-break: break-word; max-height: 100px; overflow: hidden; }
            .sc-dv-acts { display: flex; gap: 6px; margin-top: 2px; }
            .sc-dv-btn {
                all: unset; box-sizing: border-box; height: 26px; padding: 0 10px; border-radius: 7px; cursor: pointer;
                font: 700 11.5px "gg sans", "Inter", system-ui, sans-serif; color: #e4e4e7;
                background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.11);
            }
            .sc-dv-btn:hover { background: rgba(255,255,255,.14); color: #ffffff; }
            .sc-dv-btn.pri { background: #ffffff; color: #09090b; border-color: #ffffff; }
            .sc-dv-btn.pri:hover { background: #e4e4e7; }
        `);

        let cachedNav = undefined;
        const jumpTo = url => {
            try {
                if (cachedNav === undefined) cachedNav = api.webpack.findByProps(["transitionTo"], "transitionTo") || null;
                if (cachedNav && typeof cachedNav.transitionTo === "function") { cachedNav.transitionTo(url); return; }
            } catch { }
            try { history.pushState({}, "", url); window.dispatchEvent(new PopStateEvent("popstate")); } catch { }
        };

        let modal = null;
        const closeModal = () => { if (modal) { modal.remove(); modal = null; } };
        const openModal = () => {
            if (modal) { closeModal(); return; }
            const listEl = api.ui.h("div", { class: "sc-dv-list" });
            const render = () => {
                const map = loadMap();
                const entries = Object.entries(map).sort((a, b) => (b[1].at || 0) - (a[1].at || 0));
                listEl.textContent = "";
                if (!entries.length) {
                    listEl.append(api.ui.h("div", { style: "padding:32px 12px;text-align:center;color:#71717a;font-size:12.5px" },
                        "No unfinished drafts saved right now. Start typing in any channel and leave it unsent — it'll appear here automatically."));
                    return;
                }
                for (const [cid, it] of entries) {
                    const whereLabel = (it.where && (it.where.startsWith("#") || it.where.startsWith("@") || it.isDm || (it.url && it.url.includes("/@me/"))))
                        ? it.where : ("#" + (it.where || "channel"));
                    const jumpBtn = api.ui.h("button", { type: "button", class: "sc-dv-btn pri" }, "Jump & Copy");
                    jumpBtn.addEventListener("click", () => {
                        try { navigator.clipboard.writeText(it.text); } catch { }
                        closeModal();
                        jumpTo(it.url);
                        api.toast("Jumped to " + whereLabel + " — draft copied to clipboard (Ctrl+V to paste)", "#4ade80");
                    });
                    const copyBtn = api.ui.h("button", { type: "button", class: "sc-dv-btn" }, "Copy");
                    copyBtn.addEventListener("click", () => {
                        try { navigator.clipboard.writeText(it.text); api.toast("Draft copied!", "#4ade80"); } catch { }
                    });
                    const delBtn = api.ui.h("button", { type: "button", class: "sc-dv-btn" }, "Discard");
                    delBtn.addEventListener("click", () => {
                        const m2 = loadMap();
                        delete m2[cid];
                        saveMap(m2);
                        render();
                    });
                    listEl.append(api.ui.h("div", { class: "sc-dv-card" },
                        api.ui.h("div", { class: "sc-dv-meta" },
                            api.ui.h("b", null, whereLabel),
                            api.ui.h("span", null, new Date(it.at || Date.now()).toLocaleString())),
                        api.ui.h("div", { class: "sc-dv-txt" }, it.text),
                        api.ui.h("div", { class: "sc-dv-acts" }, jumpBtn, copyBtn, delBtn)));
                }
            };

            const closeBtn = api.ui.h("button", { type: "button", class: "sc-dv-btn" }, "Close");
            closeBtn.addEventListener("click", closeModal);
            const clearAll = api.ui.h("button", { type: "button", class: "sc-dv-btn" }, "Clear all");
            clearAll.addEventListener("click", () => { saveMap({}); render(); });

            const box = api.ui.h("div", { class: "sc-dv-box", role: "dialog", "aria-label": "Persistent Drafts Vault" },
                api.ui.h("div", { class: "sc-dv-head" },
                    api.ui.h("h3", null, "Saved Drafts"),
                    api.ui.h("div", { style: "display:flex;gap:6px" }, clearAll, closeBtn)),
                listEl);
            modal = api.ui.h("div", { class: "sc-dv-bg" }, box);
            modal.addEventListener("mousedown", e => { if (e.target === modal) closeModal(); });
            document.body.append(modal);
            render();
        };

        api.on(window, "keydown", e => {
            if (e.repeat) return;
            if (e.key === "Escape" && modal) {
                e.preventDefault(); e.stopPropagation();
                closeModal();
                return;
            }
            if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "d") {
                const ae = document.activeElement;
                if (ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.isContentEditable)) return;
                e.preventDefault(); e.stopPropagation();
                openModal();
            }
        }, true);

        this.__openModal = openModal;
        api.cleanup(() => {
            clearTimeout(saveTimer);
            closeModal();
            this.__openModal = null;
        });
    },

    options(api) {
        const self = this;
        let cnt = 0;
        try {
            const raw = localStorage.getItem("skycord_drafts_v1");
            cnt = raw ? Object.keys(JSON.parse(raw) || {}).length : Object.keys(api.settings.get("drafts", {}) || {}).length;
        } catch { cnt = Object.keys(api.settings.get("drafts", {}) || {}).length; }
        const b = api.ui.h("button", { type: "button", class: "fc-btn" }, "Open Drafts Vault (Alt+Shift+D)");
        b.addEventListener("click", () => { if (self.__openModal) self.__openModal(); else api.toast("Enable Persistent Drafts first", "#e8c478"); });
        return [
            api.ui.note("Never lose a half-written message after a reload or crash. Press Alt+Shift+D anytime to view all unfinished drafts across your servers and DMs."),
            api.ui.row("Unfinished drafts (" + cnt + ")", b)
        ];
    }
});
