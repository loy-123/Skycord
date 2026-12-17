// Clock: a small always-visible clock in the corner of Discord (your local time, optional seconds and a second zone).
window.Skycord.definePlugin({
    id: "clock",
    name: "Clock",
    description: "A small clock in the corner of Discord, with optional seconds and a second time zone.",
    author: "Skycord",
    version: "1.0.0",
    category: "Fun",
    enabledByDefault: false,
    webpack: false,

    start(api) {
        const { h } = api.ui;
        const el = h("div", { id: "skycord-clock" });
        const EDGES = {
            br: "bottom:74px;right:16px",
            bl: "bottom:74px;left:316px",
            tr: "top:44px;right:16px",
            tl: "top:44px;left:84px"
        };
        const position = () => {
            const pos = api.settings.get("pos", "tr");
            const edge = EDGES[pos] || EDGES.tr;
            el.style.cssText = "position:fixed;" + edge + ";z-index:1000;pointer-events:none;padding:3px 10px;border-radius:8px;" +
                "background:rgba(11,16,24,.88);border:1px solid rgba(155,208,255,.14);color:#e8ecf2;font:600 12px var(--ig-font,ui-monospace,monospace);letter-spacing:.02em";
        };
        position();
        document.body.append(el);
        api.cleanup(() => { el.remove(); this.__tick = null; this.__position = null; });

        let lastTxt = "";
        const tick = () => {
            if (document.hidden) return;
            const secs = api.settings.get("seconds", false), h24 = api.settings.get("h24", true);
            const o = { hour: "2-digit", minute: "2-digit", second: secs ? "2-digit" : undefined, hour12: !h24 };
            let txt = new Date().toLocaleTimeString([], o);
            const tz = api.settings.get("tz", "");
            if (tz) { try { txt += "  ·  " + new Date().toLocaleTimeString([], Object.assign({ timeZone: tz }, o)); } catch { } }
            if (txt !== lastTxt) { lastTxt = txt; el.textContent = txt; }
        };
        tick();
        const t = setInterval(tick, 1000);
        api.cleanup(() => clearInterval(t));
        this.__tick = tick;
        this.__position = position;
    },

    options(api) {
        const re = () => { if (this.__tick) this.__tick(); };
        const zones = ["", "UTC", "America/New_York", "America/Los_Angeles", "America/Chicago", "Europe/London", "Europe/Paris", "Europe/Warsaw", "Europe/Moscow", "Asia/Tokyo", "Asia/Shanghai", "Asia/Kolkata", "Australia/Sydney"];
        return [
            api.ui.row("24-hour clock", api.ui.toggle(api.settings.get("h24", true), v => { api.settings.set("h24", v); re(); })),
            api.ui.row("Show seconds", api.ui.toggle(api.settings.get("seconds", false), v => { api.settings.set("seconds", v); re(); })),
            api.ui.row("Corner", api.ui.select([["tr", "Top-right"], ["tl", "Top-left"], ["br", "Bottom-right"], ["bl", "Bottom-left"]], api.settings.get("pos", "tr"), v => { api.settings.set("pos", v); if (this.__position) this.__position(); })),
            api.ui.row("Second time zone", api.ui.select(zones.map(z => [z, z || "none"]), api.settings.get("tz", ""), v => { api.settings.set("tz", v); re(); }))
        ];
    }
});
