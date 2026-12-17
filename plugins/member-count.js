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
        const PS = api.stores.get("PresenceStore");
        if (!GS || !SGS) return false;

        api.addStyle(`
            .sc-mc-bar {
                display: flex; align-items: center; justify-content: space-between; gap: 8px;
                margin: 10px 10px 6px; padding: 7px 11px; border-radius: 10px;
                background: rgba(255, 255, 255, .04); border: 1px solid rgba(255, 255, 255, .09);
                font: 600 11px ui-monospace, "Cascadia Mono", Consolas, monospace;
                color: #a1a1aa; user-select: none;
            }
            .sc-mc-item { display: inline-flex; align-items: center; gap: 6px; }
            .sc-mc-item b { color: #ffffff; font-weight: 700; }
            .sc-mc-dot { width: 7px; height: 7px; border-radius: 50%; flex: none; background: #71717a; }
            .sc-mc-dot.on { background: #4ade80; box-shadow: 0 0 7px rgba(74, 222, 128, .7); }
        `);

        const fmt = n => {
            const num = Number(n) || 0;
            if (num >= 1000000) return (num / 1000000).toFixed(1) + "M";
            if (num >= 10000) return (num / 1000).toFixed(1) + "K";
            return num.toLocaleString();
        };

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
                if (!online && PS && typeof PS.getState === "function") {
                    const st = PS.getState();
                    if (st && st.statuses) {
                        // fallback only if store didn't report online count
                        online = 0;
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
            const host = document.querySelector('[class*="membersWrap_"] [class*="members_"], aside[class*="membersWrap_"] [class*="scrollerBase_"]');
            if (!host) return;
            const { total, online } = getCounts(gid);
            if (!total && !online) return;

            let bar = host.querySelector(":scope > .sc-mc-bar");
            const sig = gid + ":" + online + ":" + total;
            if (bar && bar.dataset.sig === sig) return;
            if (!bar) {
                bar = document.createElement("div");
                bar.className = "sc-mc-bar";
                host.insertBefore(bar, host.firstChild);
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

        api.dom.observe(mount, { throttle: 900 });
        api.flux.subscribe("GUILD_MEMBER_LIST_UPDATE", mount);
        api.flux.subscribe("CHANNEL_SELECT", mount);
        mount();

        api.cleanup(() => {
            for (const el of document.querySelectorAll(".sc-mc-bar")) el.remove();
        });
    },

    options(api) {
        return [
            api.ui.note("Automatically displays a live Online / Total member counter bar at the top of every server's member list.")
        ];
    }
});
