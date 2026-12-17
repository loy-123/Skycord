// Custom App Title: set your own text for the Discord window title.
//   {unread} = number of unread pings, {time} = current time. Example: "Discord {unread}"
window.Skycord.definePlugin({
    id: "custom-app-title",
    name: "Custom Window Title",
    description: "Set your own Discord window title. Use {unread} for ping count and {time} for the clock.",
    author: "Skycord",
    version: "1.0.0",
    category: "Fun",
    enabledByDefault: false,
    webpack: false,

    start(api) {
        let lastNativeTitle = document.title;
        let appliedCustom = false;
        const unreadCount = () => {
            try {
                const RS = api.stores && api.stores.get("ReadStateStore");
                if (RS) {
                    if (typeof RS.getTotalMentionCount === "function") return Number(RS.getTotalMentionCount()) || 0;
                    if (typeof RS.getMentionChannelIds === "function" && typeof RS.getMentionCount === "function") {
                        let sum = 0;
                        for (const id of (RS.getMentionChannelIds() || [])) sum += Number(RS.getMentionCount(id)) || 0;
                        return sum;
                    }
                }
            } catch { }
            let n = 0;
            for (const b of document.querySelectorAll('nav[class*="guilds_"] [class*="numberBadge_"]')) {
                const m = /\d+/.exec(b.textContent || ""); if (m) n += Number(m[0]);
            }
            return n;
        };
        const apply = () => {
            let t = String(api.settings.get("title", "")).trim();
            if (!t) {
                if (appliedCustom) {
                    appliedCustom = false;
                    if (lastNativeTitle) document.title = lastNativeTitle;
                } else {
                    lastNativeTitle = document.title;
                }
                return;
            }
            if (!appliedCustom) lastNativeTitle = document.title;
            appliedCustom = true;
            t = t.replace(/\{unread\}/gi, () => { const n = unreadCount(); return n ? "(" + n + ")" : ""; })
                .replace(/\{time\}/gi, () => new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }))
                .replace(/\s+/g, " ").trim();
            if (document.title !== t) document.title = t;
        };
        this.__apply = apply;
        apply();
        api.dom.observe(() => { if (String(api.settings.get("title", "")).trim()) apply(); }, { throttle: 1000 });
        const iv = setInterval(() => { if (!document.hidden && String(api.settings.get("title", "")).trim()) apply(); }, 10000);
        api.cleanup(() => {
            clearInterval(iv);
            if (appliedCustom && lastNativeTitle) document.title = lastNativeTitle;
            this.__apply = null;
        });
    },

    options(api) {
        let deb = 0;
        return [
            api.ui.note("Window title text. {unread} = ping count, {time} = clock. Leave empty to keep Discord's own live channel title."),
            api.ui.textarea(api.settings.get("title", ""), v => {
                clearTimeout(deb);
                deb = setTimeout(() => { api.settings.set("title", v); if (this.__apply) this.__apply(); }, 200);
            }, "Discord {unread}  ·  {time}")
        ];
    }
});
