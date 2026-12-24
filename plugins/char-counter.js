// Character Counter: live counter anchored above the top-right corner of the message box,
// styled dynamically from the active Skycord / Discord theme variables.
window.Skycord.definePlugin({
    id: "char-counter",
    name: "Character Counter",
    description: "Shows a live character counter above your message box while typing (adapts to your active theme).",
    author: "Skycord",
    version: "1.1.0",
    webpack: false,

    start(api) {
        api.addStyle(`
        .bcc-pill{
            position:fixed;z-index:1000;pointer-events:none;opacity:0;visibility:hidden;contain:layout style paint;
            padding:2px 8px;white-space:nowrap;
            border-radius:var(--radius-md,6px);
            font-family:var(--font-primary,"gg sans","Noto Sans",sans-serif);
            font-size:11px;font-weight:600;line-height:16px;font-variant-numeric:tabular-nums;
            color:var(--header-primary,var(--text-default,var(--text-normal,#dbdee1)));
            background:var(--background-surface-higher,var(--channeltextarea-background,var(--background-floating,var(--background-secondary-alt,#141414))));
            border:1px solid color-mix(in srgb,var(--brand-500,#9dbfea) 35%,var(--border-normal,var(--border-subtle,rgba(255,255,255,.14))));
            box-shadow:0 2px 8px rgba(0,0,0,.28);
        }
        .bcc-pill.vis{opacity:1;visibility:visible}
        .bcc-pill.warn{
            color:var(--status-warning,var(--text-warning,#f4ca6c));
            border-color:color-mix(in srgb,var(--status-warning,#f4ca6c) 60%,var(--border-normal,rgba(255,255,255,.16)))
        }
        .bcc-pill.over{
            color:#fff;
            background:var(--status-danger,#da373c);
            border-color:var(--status-danger,#da373c)
        }`);

        const el = document.createElement("div");
        el.className = "bcc-pill";
        const getHost = () => document.querySelector("#app-mount .theme-dark, #app-mount .theme-light, #app-mount") || document.body;
        getHost().append(el);

        let lastN = -1;
        let lastLimit = -1;
        let lastState = "";
        let lastRight = "";
        let lastBottom = "";
        let cachedBox = null;
        let cachedAnchor = null;
        let observedAnchor = null;

        const ro = typeof ResizeObserver === "function"
            ? new ResizeObserver(() => { if (lastN > 0) position(true); })
            : null;

        const observeAnchor = anchor => {
            if (!ro || observedAnchor === anchor) return;
            ro.disconnect();
            observedAnchor = anchor;
            if (anchor) ro.observe(anchor);
        };

        const isComposerBox = el => !!(el && el.matches && el.matches('[role="textbox"][data-slate-editor="true"]') &&
            el.closest('[class*="channelTextArea"]') &&
            !el.closest('#skycord-panel, [role="dialog"], [aria-modal="true"], li[id^="chat-messages-"]'));

        const getBoxAndAnchor = () => {
            if (cachedBox && cachedBox.isConnected && isComposerBox(cachedBox) && cachedAnchor && cachedAnchor.isConnected) {
                return { box: cachedBox, anchor: cachedAnchor };
            }
            const act = document.activeElement;
            const box = isComposerBox(act)
                ? act
                : [...document.querySelectorAll('[class*="channelTextArea"] [role="textbox"][data-slate-editor="true"]')].find(isComposerBox) || null;
            if (!box) { cachedBox = null; cachedAnchor = null; return { box: null, anchor: null }; }
            const anchor = (box.closest && (box.closest('[class*="channelTextArea"]') || box.closest('[class*="scrollableContainer"]'))) || box;
            cachedBox = box;
            cachedAnchor = anchor;
            return { box, anchor };
        };

        function position(forceRect) {
            if (!el.isConnected) getHost().append(el);
            const { box, anchor } = getBoxAndAnchor();
            if (!box || !anchor || !anchor.isConnected) {
                el.classList.remove("vis");
                lastN = 0;
                return false;
            }
            const anchorChanged = observedAnchor !== anchor;
            if (anchorChanged) observeAnchor(anchor);
            if (!forceRect && !anchorChanged && lastRight && lastBottom) return true;
            const r = anchor.getBoundingClientRect();
            if (r.width < 1 || r.height < 1) {
                el.classList.remove("vis");
                lastN = 0;
                return false;
            }
            const right = Math.max(8, Math.round(window.innerWidth - r.right)) + "px";
            const bottom = Math.max(8, Math.round(window.innerHeight - r.top + 6)) + "px";
            if (right !== lastRight) { lastRight = right; el.style.right = right; }
            if (bottom !== lastBottom) { lastBottom = bottom; el.style.bottom = bottom; }
            return true;
        }

        let updateTimer = 0;
        let updateRaf = 0;
        const scheduleUpdate = () => {
            if (updateTimer) return;
            updateTimer = setTimeout(() => {
                updateTimer = 0;
                update();
            }, 90);
        };

        const countComposerChars = box => {
            if (!box) return 0;
            const raw = box.textContent || "";
            let n = 0;
            for (let i = 0; i < raw.length; i++) {
                const c = raw.charCodeAt(i);
                if (c !== 0xFEFF && c !== 0x200B && c !== 10) n++;
            }
            // Fast path: only scan Slate blocks / emoji imgs when actually present
            if (box.childElementCount > 1) {
                const blocks = box.querySelectorAll('[data-slate-node="element"]').length;
                if (blocks > 1) n += blocks - 1;
            }
            const imgs = box.getElementsByTagName("img");
            if (imgs.length) {
                for (let i = 0; i < imgs.length; i++) {
                    const em = imgs[i];
                    const nm = em.getAttribute("data-name") || em.getAttribute("alt") || "";
                    const id = em.getAttribute("data-id") || "";
                    if (id) n += nm.replace(/:/g, "").length + id.length + 4;
                    else if (nm) n += nm.length;
                }
            }
            return n;
        };

        const update = () => {
            if (document.hidden) return;
            const { box } = getBoxAndAnchor();
            const n = countComposerChars(box);
            if (!n) {
                if (lastN !== 0) {
                    lastN = 0;
                    el.classList.remove("vis");
                }
                return;
            }

            if (lastN <= 0 || !lastRight) {
                if (!position(false)) return;
            }

            const limit = api.settings.get("limit", 2000);
            const state = n > limit ? "over" : n >= limit * 0.9 ? "warn" : "";

            if (lastN <= 0) el.classList.add("vis");
            if (n !== lastN || limit !== lastLimit) {
                lastN = n;
                lastLimit = limit;
                el.textContent = n + " / " + limit;
            }
            if (state !== lastState) {
                lastState = state;
                el.classList.toggle("warn", state === "warn");
                el.classList.toggle("over", state === "over");
            }
        };

        let postEnterTimer = 0;
        api.on(document, "input", scheduleUpdate, true);
        api.on(document, "keydown", e => {
            if (e.key === "Enter" && !e.shiftKey && lastN > 0) {
                clearTimeout(postEnterTimer);
                postEnterTimer = setTimeout(scheduleUpdate, 90);
            }
        }, true);
        api.on(document, "focusin", () => { cachedBox = null; cachedAnchor = null; scheduleUpdate(); }, true);
        api.on(window, "resize", () => { if (lastN > 0) position(true); });
        const t = setInterval(() => { if (lastN > 0 && !document.hidden && document.hasFocus()) scheduleUpdate(); }, 2500);

        api.cleanup(() => {
            clearInterval(t);
            clearTimeout(updateTimer);
            clearTimeout(postEnterTimer);
            if (updateRaf) cancelAnimationFrame(updateRaf);
            if (ro) ro.disconnect();
            el.remove();
        });
    },

    options(api) {
        return [
            api.ui.row("Nitro limit (4000 characters)",
                api.ui.toggle(api.settings.get("limit", 2000) === 4000, v => api.settings.set("limit", v ? 4000 : 2000)))
        ];
    }
});
