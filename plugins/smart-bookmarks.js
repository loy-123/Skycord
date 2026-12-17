// Smart Bookmarks Vault: bookmark ANY Discord message with 1 click on hover or Alt+B,
// organize by tags, search instantly, jump straight back to the original message, and export to Markdown (Ctrl+Shift+D).
window.Skycord.definePlugin({
    id: "smart-bookmarks",
    name: "Smart Bookmarks",
    description: "Bookmark any Discord message into a searchable monochrome vault with tags, Markdown export, and one-click Jump to Message (Ctrl+Shift+D).",
    author: "Skycord",
    version: "1.0.0",
    category: "Tools",
    enabledByDefault: true,
    webpack: false,

    start(api) {
        const TAGS = ["All", "Important", "Ideas", "Links", "Media"];
        const load = () => {
            const raw = api.settings.get("items", []);
            return Array.isArray(raw) ? raw : [];
        };
        const save = list => api.settings.set("items", list.slice(0, 300));

        api.addStyle(`
            .sc-bm-btn {
                position: absolute; top: 4px; right: 14px; z-index: 4;
                width: 26px; height: 26px; border-radius: 7px; border: 1px solid rgba(255,255,255,.12);
                background: rgba(13,13,17,.92); color: #a1a1aa; cursor: pointer;
                display: inline-flex; align-items: center; justify-content: center;
                opacity: 0; pointer-events: none; transform: scale(.92);
                transition: opacity .14s cubic-bezier(.22,1,.36,1), transform .14s cubic-bezier(.22,1,.36,1), background-color .14s, color .14s;
            }
            [id^="chat-messages-"]:hover > .sc-bm-btn,
            [id^="chat-messages-"] .sc-bm-btn.saved { opacity: 1; pointer-events: auto; transform: scale(1); }
            .sc-bm-btn:hover { background: #ffffff; color: #09090b; border-color: #ffffff; }
            .sc-bm-btn.saved { background: #ffffff; color: #09090b; border-color: #ffffff; }
            .sc-bm-btn svg { width: 13px; height: 13px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
            .sc-bm-btn.saved svg { fill: #09090b; }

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

        const extractMsg = row => {
            const m = /chat-messages-(?:(\d+)-)?(\d+)/.exec(row.id || "");
            if (!m) return null;
            const channelId = m[1] || (location.pathname.split("/")[3] || "");
            const messageId = m[2];
            const guildId = location.pathname.split("/")[2] || "@me";
            const contentEl = row.querySelector('[id^="message-content-"]');
            const text = (contentEl ? contentEl.innerText : row.innerText || "").trim();
            let author = "Unknown";
            let cur = row;
            for (let i = 0; i < 8 && cur; i++, cur = cur.previousElementSibling) {
                const u = cur.querySelector && cur.querySelector('[class*="username_"]');
                if (u && u.textContent.trim()) { author = u.textContent.trim(); break; }
            }
            const h1 = document.querySelector('h1[class*="title_"], [class*="titleWrapper_"] h1');
            const where = (h1 && h1.textContent.trim()) || (guildId === "@me" ? "Direct Message" : "Channel");
            const hasLink = /https?:\/\//i.test(text);
            const hasMedia = !!row.querySelector("img[class*='lazyImg'], video, [class*='imageWrapper']");
            const tag = hasLink ? "Links" : hasMedia ? "Media" : "Important";
            return {
                id: channelId + ":" + messageId,
                guildId, channelId, messageId,
                url: "/channels/" + guildId + "/" + channelId + "/" + messageId,
                author, where,
                text: text || (hasMedia ? "[Media / Attachment]" : "[Empty message]"),
                tag, savedAt: Date.now()
            };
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
                api.toast("Bookmarked message from " + item.author + " (Ctrl+Shift+D)", "#4ade80");
            }
            paintButtons();
        };

        const paintButtons = () => {
            if (document.hidden) return;
            const savedIds = new Set(load().map(x => x.id));
            for (const row of document.querySelectorAll('li[id^="chat-messages-"]')) {
                const m = /chat-messages-(?:(\d+)-)?(\d+)/.exec(row.id || "");
                if (!m) continue;
                const key = (m[1] || (location.pathname.split("/")[3] || "")) + ":" + m[2];
                let b = row.querySelector(":scope > .sc-bm-btn");
                if (!b) {
                    if (getComputedStyle(row).position === "static") row.style.position = "relative";
                    b = document.createElement("button");
                    b.type = "button";
                    b.className = "sc-bm-btn";
                    b.title = "Bookmark message (Smart Bookmarks)";
                    b.append(mkIcon());
                    b.addEventListener("click", e => { e.stopPropagation(); e.preventDefault(); toggleBookmark(row); });
                    row.append(b);
                }
                b.classList.toggle("saved", savedIds.has(key));
            }
        };

        const jumpTo = item => {
            try {
                const nav = api.webpack.findByProps(["transitionTo"], "transitionTo");
                if (nav && typeof nav.transitionTo === "function") {
                    nav.transitionTo(item.url);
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
                        paintButtons();
                        render();
                    });
                    frag.append(api.ui.h("div", { class: "sc-bm-card" },
                        api.ui.h("div", { class: "sc-bm-meta" },
                            api.ui.h("b", null, it.author),
                            api.ui.h("span", null, "in #" + it.where),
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

        api.dom.observe(paintButtons, { throttle: 750 });
        api.on(window, "keydown", e => {
            if (e.repeat) return;
            if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === "d") {
                e.preventDefault(); e.stopPropagation();
                openVault();
            } else if (e.key === "Escape" && modal) {
                e.preventDefault(); e.stopPropagation();
                closeVault();
            }
        }, true);

        this.__openVault = openVault;
        api.cleanup(() => {
            closeVault();
            for (const b of document.querySelectorAll(".sc-bm-btn")) b.remove();
        });
    },

    options(api) {
        const self = this;
        const openBtn = api.ui.h("button", { type: "button", class: "fc-btn" }, "Open Bookmarks Vault (Ctrl+Shift+D)");
        openBtn.addEventListener("click", () => { if (self.__openVault) self.__openVault(); });
        const cnt = (api.settings.get("items", []) || []).length;
        return [
            api.ui.note("Hover any message in chat and click the bookmark icon to save it forever. Press Ctrl+Shift+D anytime to open your searchable Vault."),
            api.ui.row("Saved bookmarks (" + cnt + ")", openBtn)
        ];
    }
});
