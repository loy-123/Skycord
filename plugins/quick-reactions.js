// Quick Reactions: hover a message to get a little row of your favourite emoji; click one to react.
// Uses Discord's native reaction actions or Discord's built-in authenticated RestAPI (zero token handling).
window.Skycord.definePlugin({
    id: "quick-reactions",
    name: "Quick Reactions",
    description: "Hover a message to get one-click buttons for your favourite reactions.",
    author: "Skycord",
    version: "1.1.0",
    category: "Chat",
    enabledByDefault: false,
    webpack: true,

    start(api) {
        let cachedRx = null;
        let cachedRest = null;
        const resolveRx = () => {
            if (cachedRx) return cachedRx;
            try {
                cachedRx = api.webpack.findByProps(["addReaction", "removeReaction"], "addReaction")
                    || api.webpack.findByProps(["addReaction"], "addReaction")
                    || api.webpack.findByProps(["toggleReaction"], "toggleReaction")
                    || null;
            } catch { }
            return cachedRx;
        };
        const resolveRest = () => {
            if (cachedRest) return cachedRest;
            try {
                cachedRest = api.webpack.findByProps(["get", "post", "put", "del"], "put")
                    || api.webpack.findByProps(["put", "del", "patch"], "put")
                    || null;
            } catch { }
            return cachedRest;
        };

        const sendReaction = (cid, mid, emo) => {
            const Rx = resolveRx();
            if (Rx && typeof Rx.addReaction === "function") {
                const res = Rx.addReaction(cid, mid, { id: null, name: emo, animated: false });
                if (res && typeof res.catch === "function") {
                    res.catch(err => api.toast("Couldn't react: " + (err && err.message || "blocked"), "#e88080", 2500));
                }
                return;
            }
            if (Rx && typeof Rx.toggleReaction === "function") {
                const res = Rx.toggleReaction(cid, mid, { id: null, name: emo, animated: false });
                if (res && typeof res.catch === "function") {
                    res.catch(err => api.toast("Couldn't react: " + (err && err.message || "blocked"), "#e88080", 2500));
                }
                return;
            }
            const Rest = resolveRest();
            if (Rest && typeof Rest.put === "function") {
                const url = "/channels/" + encodeURIComponent(cid) + "/messages/" + encodeURIComponent(mid)
                    + "/reactions/" + encodeURIComponent(emo) + "/@me";
                const res = Rest.put({ url, oldFormErrors: true });
                if (res && typeof res.catch === "function") {
                    res.catch(err => api.toast("Couldn't react: " + (err && err.message || "blocked"), "#e88080", 2500));
                }
                return;
            }
            api.toast("Couldn't react: Discord reaction module not loaded yet.", "#e88080", 2500);
        };

        const { h } = api.ui;
        const favs = () => { const v = api.settings.get("favs", "👍 ❤️ 😂 🔥 👀"); return String(v).trim().split(/\s+/).filter(Boolean).slice(0, 8); };

        const bar = h("div", { id: "skycord-quickreact" });
        bar.style.cssText = "position:fixed;z-index:9999;display:none;gap:2px;padding:3px;border-radius:8px;background:var(--ig-popup,#141414);border:1px solid var(--ig-border,#202020);box-shadow:0 4px 16px rgba(0,0,0,.4)";
        document.body.append(bar);
        let cur = null, hideT = null;
        api.cleanup(() => { clearTimeout(hideT); hideT = null; bar.remove(); });

        const render = () => {
            bar.replaceChildren();
            for (const emo of favs()) {
                const b = h("button", { type: "button", title: "React " + emo, style: "all:unset;cursor:pointer;padding:3px 5px;border-radius:6px;font-size:15px;line-height:1" }, emo);
                b.addEventListener("mouseenter", () => b.style.background = "rgba(255,255,255,.08)");
                b.addEventListener("mouseleave", () => b.style.background = "");
                b.addEventListener("click", () => {
                    if (!cur) return;
                    const [cid, mid] = cur;
                    try { sendReaction(cid, mid, emo); }
                    catch (e) { api.toast("Couldn't react: " + (e && e.message || e), "#e88080", 2500); }
                    hide();
                });
                bar.append(b);
            }
        };
        const hide = () => { bar.style.display = "none"; cur = null; };
        const place = li => {
            const m = /chat-messages-(\d+)-(\d+)/.exec(li.id); if (!m) return;
            cur = [m[1], m[2]];
            render();
            const r = li.getBoundingClientRect();
            bar.style.display = "flex";
            const w = bar.offsetWidth || 160;
            // Anchor left of Discord's native message hover toolbar so buttons never overlap
            let rightEdge = r.right - 16;
            const hoverBar = li.querySelector('[class*="buttonsInner_"], [class*="buttonContainer_"] [class*="wrapper_"]');
            if (hoverBar) {
                const hr = hoverBar.getBoundingClientRect();
                if (hr.width > 0 && hr.left > r.left + w + 12) rightEdge = hr.left - 8;
            }
            const bmFloat = document.querySelector(".sc-bm-float");
            if (bmFloat && bmFloat.style.display !== "none") {
                const br = bmFloat.getBoundingClientRect();
                if (br.width > 0 && Math.abs(br.top - r.top) < 40 && br.left > r.left + w + 12) rightEdge = Math.min(rightEdge, br.left - 6);
            }
            bar.style.left = Math.max(8, Math.min(innerWidth - w - 8, rightEdge - w)) + "px";
            bar.style.top = Math.max(6, r.top - 16) + "px";
        };
        api.on(document, "mouseover", e => {
            const t = e.target;
            if (t === bar || (t.closest && t.closest("#skycord-quickreact"))) { clearTimeout(hideT); return; }
            const li = t.closest && t.closest('li[id^="chat-messages-"]');
            if (li) { clearTimeout(hideT); place(li); }
            else if (cur) { clearTimeout(hideT); hideT = setTimeout(hide, 200); }
        }, { passive: true, capture: true });
        api.on(document, "scroll", () => { if (cur) hide(); }, { passive: true, capture: true });
        return true;
    },

    options(api) {
        return [
            api.ui.note("Favourite emoji (space separated). Use standard emoji here:"),
            api.ui.textarea(api.settings.get("favs", "👍 ❤️ 😂 🔥 👀"), v => api.settings.set("favs", v), "👍 ❤️ 😂 🔥 👀"),
            api.ui.note("Hover a message and click an emoji to react. Custom server emoji aren't supported here yet.")
        ];
    }
});
