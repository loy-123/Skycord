// Full Timestamps: shows message times the way you want (24h, seconds, always with the date).
// Safe with React: we never touch Discord's text, we only add a data attribute and show it with CSS ::after.
window.Skycord.definePlugin({
    id: "full-timestamps",
    name: "Full Timestamps",
    description: "Shows message times in your format: 24-hour clock, seconds, and the full date instead of \"Today at\" / \"Yesterday at\".",
    author: "Skycord",
    version: "1.0.0",
    enabledByDefault: false,
    webpack: false,

    start(api) {
        api.addStyle(`
            li[id^="chat-messages-"] time[data-bc-ts]{font-size:0!important}
            li[id^="chat-messages-"] time[data-bc-ts]::after{content:attr(data-bc-ts);font-size:var(--bc-ts-fs,.75rem)}`);
        const fmtCache = {};
        const fmt = (opts) => { const k = JSON.stringify(opts); return fmtCache[k] || (fmtCache[k] = new Intl.DateTimeFormat(navigator.language || undefined, opts)); };
        const label = (d, short) => {
            const h24 = api.settings.get("h24", true), secs = api.settings.get("seconds", false), mode = api.settings.get("date", "always");
            const time = fmt({ hour: "2-digit", minute: "2-digit", second: secs ? "2-digit" : undefined, hour12: !h24 }).format(d);
            if (short) return time; // the small hover time next to grouped messages
            const now = new Date(), y = new Date(now); y.setDate(now.getDate() - 1);
            const same = (a, b) => a.toDateString() === b.toDateString();
            if (mode === "relative" && same(d, now)) return time;
            const date = fmt({ year: d.getFullYear() === now.getFullYear() && mode !== "always" ? undefined : "numeric", month: "2-digit", day: "2-digit" }).format(d);
            if (mode === "relative" && same(d, y)) return (navigator.language || "").startsWith("pl") ? "wczoraj " + time : "yesterday " + time;
            return date + " " + time;
        };
        let cachedHeaderFs = "", cachedGutterFs = "";
        const fix = el => {
            const iso = el.getAttribute("datetime");
            if (!iso) return;
            const d = new Date(iso);
            if (isNaN(d)) return;
            // grouped messages show a small time in the gutter; keep that one short with its own font size
            const short = !el.closest("h3");
            const text = label(d, short);
            if (el.getAttribute("data-bc-ts") === text) return;
            if (!el.style.getPropertyValue("--bc-ts-fs")) {
                let fs = short ? cachedGutterFs : cachedHeaderFs;
                if (!fs) {
                    el.removeAttribute("data-bc-ts");
                    fs = getComputedStyle(el).fontSize || (short ? ".6875rem" : ".75rem");
                    if (short) cachedGutterFs = fs; else cachedHeaderFs = fs;
                }
                el.style.setProperty("--bc-ts-fs", fs);
            }
            el.setAttribute("data-bc-ts", text);
        };
        const scanNew = () => {
            const ol = document.querySelector('ol[data-list-id="chat-messages"]');
            if (!ol) return;
            for (const el of ol.querySelectorAll('li[id^="chat-messages-"] time[datetime]:not([data-bc-ts])')) fix(el);
        };
        const scanAll = () => {
            const ol = document.querySelector('ol[data-list-id="chat-messages"]');
            if (!ol) return;
            for (const el of ol.querySelectorAll('li[id^="chat-messages-"] time[datetime]')) fix(el);
        };
        // shared core watcher only stamps new timestamps; 60 s interval refreshes relative "today/yesterday" labels
        api.dom.observe(scanNew, { throttle: 1400 });
        const midIv = setInterval(() => { if (!document.hidden) scanAll(); }, 60000);
        this.__rescan = scanAll;
        api.cleanup(() => {
            clearInterval(midIv);
            this.__rescan = null;
            for (const el of document.querySelectorAll("time[data-bc-ts]")) { el.removeAttribute("data-bc-ts"); el.style.removeProperty("--bc-ts-fs"); }
        });
    },

    options(api) {
        const set = (k, v) => { api.settings.set(k, v); if (this.__rescan) this.__rescan(); };
        return [
            api.ui.row("24-hour clock", api.ui.toggle(api.settings.get("h24", true), v => set("h24", v))),
            api.ui.row("Show seconds", api.ui.toggle(api.settings.get("seconds", false), v => set("seconds", v))),
            api.ui.row("Date", api.ui.select([["always", "Always full date"], ["year", "Date, year only if not this year"], ["relative", "Only for older messages"]],
                api.settings.get("date", "always"), v => set("date", v))),
            api.ui.note("Hovering a timestamp still shows Discord's full tooltip.")
        ];
    }
});
