// Server Member Count: displays live Online & Total member counts in a sleek monochrome pill
// right at the top of the server member list (one of the most requested Discord features).
window.Skycord.definePlugin({
    id: "member-count",
    name: "Member Count",
    description: "Shows live Online and Total server member counts right at the top of every server's member list.",
    author: "Skycord",
    version: "1.0.0",
    category: "Tools",
    enabledByDefault: true,
    webpack: true,

    start(api) {
        const GS = api.stores.get("GuildStore");
        const SGS = api.stores.get("SelectedGuildStore");
        const GMCS = api.stores.get("GuildMemberCountStore");
        const GMS = api.stores.get("GuildMemberStore");
        const PS = api.stores.get("PresenceStore");
        if (!GS || !SGS) return false;

        api.addStyle(`
            [data-sc-mc-wrap="1"] {
                display: flex !important;
                flex-direction: column !important;
                align-items: stretch !important;
            }
            [data-sc-mc-wrap="1"] > :not(.sc-mc-bar) {
                flex: 1 1 auto !important;
                min-height: 0 !important;
                width: 100% !important;
            }
            .sc-mc-bar {
                flex: 0 0 auto !important;
                height: auto !important;
                align-self: stretch !important;
                box-sizing: border-box;
                display: flex; align-items: center; justify-content: space-between; gap: 8px;
                margin: 10px 10px 4px; padding: 7px 11px; border-radius: 10px;
                background: var(--background-secondary-alt, rgba(128, 128, 128, .08));
                border: 1px solid var(--background-modifier-accent, rgba(128, 128, 128, .18));
                font: 600 11px ui-monospace, "Cascadia Mono", Consolas, monospace;
                color: var(--text-muted, #a1a1aa); user-select: none;
            }
            .sc-mc-item { display: inline-flex; align-items: center; gap: 6px; }
            .sc-mc-item b { color: var(--header-primary, #ffffff); font-weight: 700; }
            .sc-mc-dot { width: 7px; height: 7px; border-radius: 50%; flex: none; background: #71717a; }
            .sc-mc-dot.on { background: #4ade80; box-shadow: 0 0 7px rgba(74, 222, 128, .7); }
        `);

        const fmt = n => {
            const num = Number(n) || 0;
            if (num >= 1000000) return (num / 1000000).toFixed(1) + "M";
            if (num >= 10000) return (num / 1000).toFixed(1) + "K";
            return num.toLocaleString();
        };

        let cachedOnlineGid = "", cachedOnlineVal = 0, cachedOnlineAt = 0;
        const getCounts = guildId => {
            let total = 0, online = 0;
            try {
                if (GMCS) {
                    if (typeof GMCS.getMemberCount === "function") total = GMCS.getMemberCount(guildId) || 0;
                    if (typeof GMCS.getOnlineCount === "function") online = GMCS.getOnlineCount(guildId) || 0;
                }
                if (!total && GS && typeof GS.getGuild === "function") {
                    const g = GS.getGuild(guildId);
                    if (g && g.memberCount) total = g.memberCount;
                }
                if (!online && GMS && PS && typeof GMS.getMemberIds === "function" && typeof PS.getStatus === "function") {
                    const now = Date.now();
                    if (cachedOnlineGid === guildId && now - cachedOnlineAt < 10000) {
                        online = cachedOnlineVal;
                    } else {
                        const ids = GMS.getMemberIds(guildId) || [];
                        if (!total && ids.length) total = ids.length;
                        let cnt = 0;
                        const limit = Math.min(ids.length, 1500);
                        for (let i = 0; i < limit; i++) {
                            const st = PS.getStatus(ids[i]);
                            if (st && st !== "offline" && st !== "invisible") cnt++;
                        }
                        online = cnt;
                        cachedOnlineGid = guildId;
                        cachedOnlineVal = cnt;
                        cachedOnlineAt = now;
                    }
                }
            } catch { }
            return { total, online };
        };

        const mount = () => {
            if (document.hidden) return;
            const gid = SGS.getGuildId && SGS.getGuildId();
            if (!gid) {
                for (const el of document.querySelectorAll(".sc-mc-bar")) el.remove();
                return;
            }
            // Mount outside the virtualized scroller on the outer membersWrap column so rows never shift or overlap
            const wrap = document.querySelector('aside[class*="membersWrap_"], div[class*="membersWrap_"]');
            if (!wrap) return;
            const { total, online } = getCounts(gid);
            if (!total && !online) return;

            // Remove any stray bars or attributes on old containers
            for (const old of document.querySelectorAll(".sc-mc-bar")) {
                if (old.parentElement !== wrap) old.remove();
            }
            for (const oldW of document.querySelectorAll('[data-sc-mc-wrap="1"]')) {
                if (oldW !== wrap) oldW.removeAttribute("data-sc-mc-wrap");
            }
            wrap.setAttribute("data-sc-mc-wrap", "1");
            let bar = wrap.querySelector(":scope > .sc-mc-bar");
            const sig = gid + ":" + online + ":" + total;
            if (bar && bar.dataset.sig === sig) return;
            if (!bar) {
                bar = document.createElement("div");
                bar.className = "sc-mc-bar";
                wrap.insertBefore(bar, wrap.firstChild);
            }
            bar.dataset.sig = sig;
            bar.textContent = "";
            bar.append(
                api.ui.h("span", { class: "sc-mc-item", title: "Online members: " + online.toLocaleString() },
                    api.ui.h("i", { class: "sc-mc-dot on" }),
                    api.ui.h("b", null, fmt(online)),
                    api.ui.h("span", null, "ONLINE")),
                api.ui.h("span", { class: "sc-mc-item", title: "Total members: " + total.toLocaleString() },
                    api.ui.h("i", { class: "sc-mc-dot" }),
                    api.ui.h("b", null, fmt(total)),
                    api.ui.h("span", null, "TOTAL"))
            );
        };

        let mountTimer = 0;
        const scheduleMount = ms => {
            if (mountTimer) clearTimeout(mountTimer);
            mountTimer = setTimeout(() => { mountTimer = 0; mount(); }, ms);
        };
        api.dom.observe(mount, { throttle: 1800 });
        api.flux.subscribe("GUILD_MEMBER_LIST_UPDATE", () => scheduleMount(450));
        api.flux.subscribe("CHANNEL_SELECT", () => scheduleMount(320));
        scheduleMount(250);

        api.cleanup(() => {
            if (mountTimer) clearTimeout(mountTimer);
            for (const el of document.querySelectorAll(".sc-mc-bar")) el.remove();
            for (const w of document.querySelectorAll('[data-sc-mc-wrap="1"]')) w.removeAttribute("data-sc-mc-wrap");
        });
    },

    options(api) {
        return [
            api.ui.note("Automatically displays a live Online / Total member counter bar at the top of every server's member list.")
        ];
    }
});
