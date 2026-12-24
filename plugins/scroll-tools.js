// Scroll Tools: a floating button to jump to the newest message, and a key (Home-like) to jump to the top.
window.Skycord.definePlugin({
    id: "scroll-tools",
    name: "Scroll Tools",
    description: "A “jump to newest” button when you scroll up, and Alt+Home to jump to the very start of a chat.",
    author: "Skycord",
    version: "1.0.0",
    category: "Tools",
    enabledByDefault: false,
    webpack: false,

    start(api) {
        const { h } = api.ui;
        let cachedSc = null;
        const scroller = () => {
            if (cachedSc && cachedSc.isConnected) return cachedSc;
            const list = document.querySelector('[data-list-id="chat-messages"]');
            const wrap = list && list.closest('[class*="scroller_"], [class*="scrollerBase_"]');
            cachedSc = wrap || document.querySelector('main [class*="messagesWrapper"] [class*="scroller_"], [class*="messagesWrapper"] [class*="scroller_"]') || null;
            return cachedSc;
        };
        const NS = "http://www.w3.org/2000/svg";
        const svg = document.createElementNS(NS, "svg");
        svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("width", "18"); svg.setAttribute("height", "18");
        const p = document.createElementNS(NS, "path");
        p.setAttribute("fill", "currentColor"); p.setAttribute("d", "M12 16 6 10l1.4-1.4L12 13.2l4.6-4.6L18 10z");
        svg.appendChild(p);
        const btn = h("div", { id: "skycord-scrolltools", title: "Jump to newest" }, svg);
        btn.style.cssText = "position:fixed;right:28px;bottom:92px;z-index:1000;width:38px;height:38px;border-radius:50%;display:none;align-items:center;justify-content:center;cursor:pointer;contain:layout style paint;" +
            "background:var(--ig-input,#181818);border:1px solid var(--ig-input-border,#262626);color:var(--ig-accent,#9dbfea);box-shadow:0 4px 16px rgba(0,0,0,.4)";
        document.body.append(btn);

        btn.addEventListener("click", () => {
            const jumpBarBtn = document.querySelector('[class*="jumpToPresentBar_"] button, [class*="jumpToPresentBar_"] [role="button"]');
            if (jumpBarBtn) { try { jumpBarBtn.click(); } catch { } }
            const sc = scroller(); if (!sc) return;
            sc.scrollTo({ top: sc.scrollHeight, behavior: "smooth" });
        });

        let lastVis = false;
        let scrollTimer = 0;
        const setVis = v => {
            if (v === lastVis) return;
            lastVis = v;
            btn.style.display = v ? "flex" : "none";
        };
        const update = () => {
            if (document.hidden) return;
            const sc = scroller();
            if (!sc) { setVis(false); return; }
            const atBottom = sc.scrollHeight - sc.scrollTop - sc.clientHeight < 200;
            const hasJumpBar = !atBottom || !!document.querySelector('[class*="jumpToPresentBar_"]');
            setVis(hasJumpBar);
        };
        const scheduleUpdate = () => {
            if (scrollTimer) return;
            scrollTimer = setTimeout(() => {
                scrollTimer = 0;
                update();
            }, 180);
        };
        // Passive capture + target filter: scrolling DM folders, servers or members does ZERO work!
        api.on(document, "scroll", e => {
            if (!e || !e.target) return;
            if (cachedSc && cachedSc.isConnected) {
                if (e.target !== cachedSc) return;
            } else {
                const t = e.target;
                if (t === document || t.nodeType !== 1 || !t.querySelector || !t.querySelector('[data-list-id="chat-messages"]')) return;
                cachedSc = t;
            }
            scheduleUpdate();
        }, { passive: true, capture: true });
        api.dom.observe(() => {
            if (cachedSc && !cachedSc.isConnected) cachedSc = null;
            update();
        }, { throttle: 1500 });
        api.cleanup(() => { clearTimeout(scrollTimer); cachedSc = null; btn.remove(); });

        api.on(window, "keydown", e => {
            if (e.repeat) return;
            if (e.altKey && (e.key === "Home" || (e.key === "ArrowUp" && e.ctrlKey))) {
                const sc = scroller(); if (!sc) return;
                e.preventDefault(); e.stopPropagation();
                sc.scrollTo({ top: 0, behavior: "smooth" });
                api.toast("Scrolling to the start… (keep waiting as older messages load)", "#4e5058", 2500);
            }
        }, true);
    },

    options(api) {
        return [api.ui.note("A round button appears bottom-right when you scroll up; click it to jump to the newest message. Alt+Home scrolls toward the very start of the chat.")];
    }
});
