// View Icons: click an avatar or profile banner to open it full-size in a viewer with a download link.
window.Skycord.definePlugin({
    id: "view-icons",
    name: "View Icons",
    description: "Click an avatar or profile banner to see it full-size, with a download link. Also works on server icons.",
    author: "Skycord",
    version: "1.0.0",
    category: "Look",
    enabledByDefault: false,
    webpack: false,

    start(api) {
        const h = api.ui.h;
        const fullSize = src => {
            try {
                const u = new URL(src);
                u.searchParams.set("size", "4096");
                const isAnim = /\/a_/.test(u.pathname) || /\.gif$/i.test(u.pathname) || u.searchParams.get("animated") === "true";
                if (!isAnim) u.pathname = u.pathname.replace(/\.(webp|jpe?g)$/i, ".png");
                else if (/\/a_/.test(u.pathname) && !/\.gif$/i.test(u.pathname)) u.pathname = u.pathname.replace(/\.(webp|png|jpe?g)$/i, ".gif");
                return u.toString();
            } catch {
                let s = src.replace(/([?&])size=\d+/, "$1size=4096");
                if (!/[?&]size=/.test(s)) s += (s.includes("?") ? "&" : "?") + "size=4096";
                return /\/a_|\.gif/i.test(s) ? s : s.replace(/\.(webp|jpg|jpeg)(\?|$)/, ".png$2");
            }
        };
        const bgUrl = el => { const m = /url\("?([^")]+)"?\)/.exec(getComputedStyle(el).backgroundImage || ""); return m ? m[1] : ""; };

        let overlay = null;
        const close = () => { if (overlay) { overlay.remove(); overlay = null; } };
        const view = src => {
            close();
            const big = fullSize(src);
            const img = h("img", { src: big, style: "max-width:90vw;max-height:80vh;border-radius:12px;box-shadow:0 20px 60px rgba(0,0,0,.6);background:#111" });
            const dl = h("a", { href: big, target: "_blank", rel: "noreferrer", style: "margin-top:12px;color:var(--ig-accent,#9dbfea);font:600 13px var(--ig-font,ui-monospace,monospace);text-decoration:none" }, "Open / download in browser");
            img.addEventListener("click", e => e.stopPropagation());
            dl.addEventListener("click", e => e.stopPropagation());
            overlay = h("div", { style: "position:fixed;inset:0;z-index:100002;display:flex;flex-direction:column;align-items:center;justify-content:center;background:rgba(0,0,0,.72);cursor:zoom-out" }, img, dl);
            overlay.addEventListener("click", close);
            document.body.append(overlay);
        };

        api.on(document, "keydown", e => { if (e.key === "Escape" && overlay) { e.preventDefault(); e.stopPropagation(); close(); } }, true);

        api.on(document, "click", e => {
            if (e.button !== 0 || !api.settings.get("on", true)) return;
            if (e.ctrlKey || e.metaKey || e.shiftKey) return;
            const t = e.target;
            if (!t || !t.closest || t.closest("#skycord-panel")) return;
            let src = "";
            const inProfile = el => el && el.closest('[class*="userPopout"],[class*="userProfileModal"],[class*="userProfileOuter"],[class*="profileBanner"]');
            const inServerRail = el => el && el.closest('nav[class*="guilds_"] [data-list-item-id^="guildsnav"]');
            if (t.tagName === "IMG" && /\/(avatars|icons|guilds|users|banners)\//.test(t.src || "")) {
                if (inProfile(t) && !e.altKey) src = t.src;
                else if (e.altKey && inServerRail(t)) src = t.src; // Alt+click on server rail so normal click still switches servers
            } else if (!e.altKey) {
                const banner = t.closest('[class*="banner_"]:not(img),[class*="bannerImage"],[class*="profileBanner"]');
                if (banner && inProfile(banner)) src = bgUrl(banner) || (banner.querySelector("img") && banner.querySelector("img").src) || "";
            }
            if (src && /^https?:\/\//.test(src)) { e.preventDefault(); e.stopPropagation(); view(src); }
        }, true);
        api.cleanup(close);
    },

    options(api) {
        return [
            api.ui.row("Enable", api.ui.toggle(api.settings.get("on", true), v => api.settings.set("on", v))),
            api.ui.note("Click an avatar or banner inside a profile popout/modal (or Alt+click a server icon in the left rail) to view it full-size. Press Esc to close.")
        ];
    }
});
