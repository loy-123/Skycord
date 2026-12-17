// Slash Macros: type // in any Discord chat box for a sleek monochrome autocomplete menu
// with built-in dynamic variables (//time, //date, //ts, //specs, //shrug, //divider) + custom macros.
window.Skycord.definePlugin({
    id: "chat-polish",
    name: "Slash Macros (//)",
    description: "Type // in any Discord chat box for an instant monochrome macro & dynamic variable autocomplete menu (//time, //ts, //specs, custom).",
    author: "Skycord",
    version: "1.0.0",
    category: "Chat",
    enabledByDefault: true,
    webpack: false,

    start(api) {
        const BUILTIN = [
            { key: "time", desc: "Current local time", val: () => new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) },
            { key: "date", desc: "Today's date", val: () => new Date().toLocaleDateString() },
            { key: "ts", desc: "Live Discord timestamp (now)", val: () => "<t:" + Math.floor(Date.now() / 1000) + ":R>" },
            {
                key: "specs", desc: "Your detected PC specs", val: () => {
                    const hw = (window.__skycordInfo && window.__skycordInfo.hardware) || {};
                    const cpu = (hw.cpuModel || "CPU").replace(/\(R\)|\(TM\)|Processor/gi, "").replace(/\s+/g, " ").trim();
                    return `CPU: ${cpu} (${hw.cpuThreads || navigator.hardwareConcurrency || "?"} threads) · RAM: ${hw.totalRamGb || navigator.deviceMemory || "?"} GB`;
                }
            },
            { key: "shrug", desc: "¯\\_(ツ)_/¯", val: () => "¯\\_(ツ)_/¯" },
            { key: "tableflip", desc: "(╯°□°)╯︵ ┻━┻", val: () => "(╯°□°)╯︵ ┻━┻" },
            { key: "unflip", desc: "┬─┬ノ( º _ ºノ)", val: () => "┬─┬ノ( º _ ºノ)" },
            { key: "divider", desc: "Clean horizontal separator", val: () => "────────────────────" },
            { key: "code", desc: "Fenced code block", val: () => "```\n\n```" }
        ];

        const getCustom = () => {
            const raw = String(api.settings.get("custom", "gg=Good game everyone!\nbrb=Be right back in a few mins") || "");
            return raw.split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(l => {
                const i = l.indexOf("=");
                if (i <= 0) return null;
                return { key: l.slice(0, i).trim().toLowerCase(), desc: l.slice(i + 1).trim(), val: () => l.slice(i + 1).trim() };
            }).filter(Boolean);
        };

        const allMacros = () => [...getCustom(), ...BUILTIN];

        api.addStyle(`
            #sc-macro-pop {
                position: fixed; z-index: 100055; min-width: 280px; max-width: 380px; max-height: 250px;
                overflow-y: auto; padding: 5px; border-radius: 12px;
                background: #101014; border: 1px solid rgba(255,255,255,.15);
                box-shadow: 0 18px 46px rgba(0,0,0,.8); color: #f4f4f5;
                font-family: "gg sans", "Inter", system-ui, sans-serif;
                animation: sc-m-in .12s cubic-bezier(.22,1,.36,1) both;
            }
            @keyframes sc-m-in { from { opacity: 0; transform: translate3d(0, 6px, 0); } to { opacity: 1; transform: none; } }
            .sc-m-item {
                all: unset; box-sizing: border-box; width: 100%; display: flex; align-items: center; justify-content: space-between;
                gap: 10px; padding: 7px 10px; border-radius: 8px; cursor: pointer;
                transition: background-color .1s, color .1s;
            }
            .sc-m-item:hover, .sc-m-item.sel { background: #ffffff; color: #09090b; }
            .sc-m-item b { font: 700 12.5px ui-monospace, Consolas, monospace; color: #ffffff; flex: none; }
            .sc-m-item span { font-size: 11.5px; color: #a1a1aa; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
            .sc-m-item:hover b, .sc-m-item.sel b { color: #09090b; }
            .sc-m-item:hover span, .sc-m-item.sel span { color: #3f3f46; }
        `);

        let pop = null, items = [], sel = 0, activeBox = null, curTriggerLen = 0;

        const closePop = () => {
            if (pop) { pop.remove(); pop = null; }
            items = []; sel = 0; activeBox = null; curTriggerLen = 0;
        };

        const insertMacro = macro => {
            const box = activeBox;
            const delLen = curTriggerLen;
            closePop();
            if (!box || !box.isConnected) return;
            const out = typeof macro.val === "function" ? macro.val() : String(macro.val || "");
            try {
                box.focus();
                const selObj = window.getSelection();
                if (selObj && selObj.rangeCount && selObj.isCollapsed) {
                    const r = selObj.getRangeAt(0);
                    if (r.startContainer && r.startContainer.nodeType === 3 && r.startOffset >= delLen) {
                        r.setStart(r.startContainer, r.startOffset - delLen);
                        selObj.removeAllRanges();
                        selObj.addRange(r);
                        try {
                            const dt = new DataTransfer();
                            dt.setData("text/plain", out);
                            if (box.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }))) {
                                document.execCommand("insertText", false, out);
                            }
                            return;
                        } catch { }
                    }
                }
                for (let i = 0; i < delLen; i++) document.execCommand("delete", false);
                document.execCommand("insertText", false, out);
            } catch { }
        };

        const renderPop = (box, query, triggerLen) => {
            const q = query.toLowerCase();
            items = allMacros().filter(m => !q || m.key.includes(q) || m.desc.toLowerCase().includes(q)).slice(0, 8);
            if (!items.length) { closePop(); return; }
            activeBox = box;
            curTriggerLen = triggerLen;
            if (sel >= items.length) sel = 0;

            if (!pop) {
                pop = document.createElement("div");
                pop.id = "sc-macro-pop";
                document.body.append(pop);
            }
            const r = box.getBoundingClientRect();
            pop.style.left = Math.max(12, Math.min(window.innerWidth - 360, r.left)) + "px";
            pop.style.bottom = Math.max(12, window.innerHeight - r.top + 8) + "px";

            pop.textContent = "";
            items.forEach((m, idx) => {
                const b = api.ui.h("button", { type: "button", class: "sc-m-item" + (idx === sel ? " sel" : "") },
                    api.ui.h("b", null, "//" + m.key),
                    api.ui.h("span", null, m.desc));
                b.addEventListener("mousedown", e => { e.preventDefault(); e.stopPropagation(); insertMacro(m); });
                b.addEventListener("mouseenter", () => {
                    sel = idx;
                    for (const x of pop.querySelectorAll(".sc-m-item.sel")) x.classList.remove("sel");
                    b.classList.add("sel");
                });
                pop.append(b);
            });
        };

        api.on(document, "keyup", e => {
            if (["ArrowDown", "ArrowUp", "Enter", "Tab", "Escape"].includes(e.key)) return;
            const t = e.target;
            const box = t && t.closest ? t.closest('[role="textbox"][contenteditable="true"]') : null;
            if (!box || box.closest("#skycord-panel")) { closePop(); return; }
            const txt = (box.textContent || "").replace(/[\uFEFF\u200B]/g, "");
            const m = /(?:^|\s)\/\/([a-z0-9_-]{0,20})$/i.exec(txt);
            if (!m) { closePop(); return; }
            renderPop(box, m[1], m[1].length + 2);
        }, true);

        api.on(document, "keydown", e => {
            if (!pop || !items.length) return;
            if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closePop(); return; }
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault(); e.stopPropagation();
                sel = e.key === "ArrowDown" ? (sel + 1) % items.length : (sel - 1 + items.length) % items.length;
                const rows = [...pop.querySelectorAll(".sc-m-item")];
                rows.forEach((r, i) => r.classList.toggle("sel", i === sel));
                return;
            }
            if (e.key === "Tab" || e.key === "Enter") {
                e.preventDefault(); e.stopPropagation();
                insertMacro(items[sel]);
            }
        }, true);

        api.on(document, "mousedown", e => {
            if (pop && !pop.contains(e.target)) closePop();
        }, true);
        api.on(window, "popstate", closePop);
        try { if (api.flux && api.flux.subscribe) api.flux.subscribe("CHANNEL_SELECT", closePop); } catch { }

        api.cleanup(() => closePop());
    },

    options(api) {
        const raw = String(api.settings.get("custom", "gg=Good game everyone!\nbrb=Be right back in a few mins") || "");
        const pairs = raw.split(/\r?\n/).map(l => l.trim()).filter(l => l.includes("="))
            .map(l => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; });
        const builder = api.ui.pairList(pairs, next => {
            api.settings.set("custom", next.map(([k, v]) => `${k}=${v}`).join("\n"));
        }, {
            prefix: "//",
            stripPrefixRe: /^\/+/,
            leftPlaceholder: "shortcut (e.g. gg)",
            rightPlaceholder: "Text to insert…",
            emptyText: "No custom macros yet — add one above."
        });
        return [
            api.ui.note("Type // in any chat box and press Tab or Enter. Built-ins always available: //time, //date, //ts, //specs, //shrug, //tableflip, //divider, //code."),
            builder
        ];
    }
});
