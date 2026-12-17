// Persistent Drafts Vault: automatically remembers unsent messages per channel across reloads & crashes,
// and lets you view, jump to, or copy every unfinished draft in one clean drawer (Ctrl+Shift+M).
window.Skycord.definePlugin({
    id: "draft-vault",
    name: "Persistent Drafts",
    description: "Auto-saves unfinished chat drafts per channel across reloads/crashes with a searchable Drafts Manager (Ctrl+Shift+M).",
    author: "Skycord",
    version: "1.0.0",
    category: "Chat",
    enabledByDefault: true,
    webpack: false,

    start(api) {
        const loadMap = () => {
            const o = api.settings.get("drafts", {});
            return (o && typeof o === "object" && !Array.isArray(o)) ? Object.assign({}, o) : {};
        };
        const saveMap = o => {
            const entries = Object.entries(o).sort((a, b) => (b[1].at || 0) - (a[1].at || 0)).slice(0, 60);
            api.settings.set("drafts", Object.fromEntries(entries));
        };

        const currentRoute = () => {
            const p = location.pathname.split("/");
            if (p[1] !== "channels" || !p[3]) return null;
            const h1 = document.querySelector('h1[class*="title_"], [class*="titleWrapper_"] h1');
            return { guildId: p[2], channelId: p[3], url: "/channels/" + p[2] + "/" + p[3], where: (h1 && h1.textContent.trim()) || ("Channel " + p[3].slice(-4)) };
        };

        let saveTimer = 0;
        const captureDraft = box => {
            const r = currentRoute();
            if (!r) return;
            const text = (box.innerText || box.textContent || "").replace(/\uFEFF/g, "").trim();
            const map = loadMap();
            if (!text) {
                if (map[r.channelId]) { delete map[r.channelId]; saveMap(map); }
            } else {
                map[r.channelId] = { url: r.url, where: r.where, text: text.slice(0, 4000), at: Date.now() };
                saveMap(map);
            }
        };

        api.on(document, "input", e => {
            const t = e.target;
            const box = t && t.closest ? t.closest('[role="textbox"][contenteditable="true"]') : null;
            if (!box || box.closest("#skycord-panel")) return;
            clearTimeout(saveTimer);
            saveTimer = setTimeout(() => captureDraft(box), 350);
        }, true);

        // Clear channel draft cleanly when a message is sent
        api.messages.onSend((msg, ctx) => {
            if (!ctx || ctx.edit || !ctx.channelId) return;
            const map = loadMap();
            if (map[ctx.channelId]) {
                delete map[ctx.channelId];
                saveMap(map);
            }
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

        const jumpTo = url => {
            try {
                const nav = api.webpack.findByProps(["transitionTo"], "transitionTo");
                if (nav && typeof nav.transitionTo === "function") { nav.transitionTo(url); return; }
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
                    const jumpBtn = api.ui.h("button", { type: "button", class: "sc-dv-btn pri" }, "Jump & Copy");
                    jumpBtn.addEventListener("click", () => {
                        try { navigator.clipboard.writeText(it.text); } catch { }
                        closeModal();
                        jumpTo(it.url);
                        api.toast("Jumped to #" + it.where + " — draft copied to clipboard (Ctrl+V to paste)", "#4ade80");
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
                            api.ui.h("b", null, "#" + it.where),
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
            if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === "m") {
                e.preventDefault(); e.stopPropagation();
                openModal();
            } else if (e.key === "Escape" && modal) {
                e.preventDefault(); e.stopPropagation();
                closeModal();
            }
        }, true);

        this.__openModal = openModal;
        api.cleanup(() => {
            clearTimeout(saveTimer);
            closeModal();
        });
    },

    options(api) {
        const self = this;
        const cnt = Object.keys(api.settings.get("drafts", {}) || {}).length;
        const b = api.ui.h("button", { type: "button", class: "fc-btn" }, "Open Drafts Vault (Ctrl+Shift+M)");
        b.addEventListener("click", () => { if (self.__openModal) self.__openModal(); });
        return [
            api.ui.note("Never lose a half-written message after a reload or crash. Press Ctrl+Shift+M anytime to view all unfinished drafts across your servers and DMs."),
            api.ui.row("Unfinished drafts (" + cnt + ")", b)
        ];
    }
});
