// Real Usernames & Clean Discord:
// 1. Displays each user's real @username subtly next to their server nickname in chat (ShowMeYourName).
// 2. Optionally strips annoying Nitro gift buttons, Shop/Nitro/Quest sidebar nags, and upsell clutter.
window.Skycord.definePlugin({
    id: "show-usernames",
    name: "Real Usernames & De-Clutter",
    description: "Shows real @usernames next to server nicknames in chat and removes annoying Nitro Gift, Shop & Quest upsell clutter.",
    author: "Skycord",
    version: "1.0.0",
    category: "Look",
    enabledByDefault: true,
    webpack: true,

    start(api) {
        const MS = api.stores.get("MessageStore");
        const SCS = api.stores.get("SelectedChannelStore");
        if (!MS) return false;

        const upsellCss = `
            [class*="channelTextArea_"] [aria-label*="Send a gift" i],
            [class*="channelTextArea_"] [aria-label*="Wyślij prezent" i],
            [class*="channelTextArea_"] [aria-label*="Gift Nitro" i],
            nav[class*="privateChannels_"] a[href="/store"],
            nav[class*="privateChannels_"] a[href="/shop"],
            nav[class*="privateChannels_"] a[href="/quest-home"],
            nav[class*="privateChannels_"] li:has(> a[href="/store"]),
            nav[class*="privateChannels_"] li:has(> a[href="/shop"]),
            nav[class*="privateChannels_"] li:has(> a[href="/quest-home"]),
            nav[class*="privateChannels_"] ul > div:has(> li > a[href="/store"]),
            nav[class*="privateChannels_"] ul > div:has(> li > a[href="/shop"]),
            nav[class*="privateChannels_"] ul > div:has(> li > a[href="/quest-home"]),
            [class*="upsellContainer_"],
            [class*="nitroUpsell_"] {
                display: none !important;
            }
        `;
        const baseCss = `
            [data-sc-uname]::after {
                content: " " attr(data-sc-uname);
                margin-left: 4px; font: 500 11px ui-monospace, "Cascadia Mono", Consolas, monospace;
                color: rgba(161, 161, 170, .75); vertical-align: baseline; pointer-events: none;
            }
        `;

        const styleEl = api.addStyle(baseCss + (api.settings.get("hideUpsells", true) !== false ? upsellCss : ""));
        this.__syncStyle = () => {
            styleEl.textContent = baseCss + (api.settings.get("hideUpsells", true) !== false ? upsellCss : "");
        };

        const clearAll = () => {
            for (const el of document.querySelectorAll("[data-sc-uname], [data-sc-uname-done]")) {
                el.removeAttribute("data-sc-uname");
                delete el.dataset.scUnameDone;
            }
        };

        const scan = () => {
            if (document.hidden) return;
            if (api.settings.get("showRealNames", true) === false) { clearAll(); return; }
            const scPanel = document.getElementById("skycord-panel");
            if (scPanel && scPanel.isConnected) return;

            for (const el of document.querySelectorAll('li[id^="chat-messages-"] [class*="username_"]')) {
                if (el.dataset.scUnameDone) continue;
                // Never annotate reply preview lines (would show replying author's handle on the replied-to snippet)
                if (el.closest('[class*="repliedMessage_"]')) continue;
                const row = el.closest('li[id^="chat-messages-"]');
                if (!row) continue;
                const m = /chat-messages-(?:(\d+)-)?(\d+)/.exec(row.id || "");
                if (!m) continue;
                const cid = m[1] || (SCS && SCS.getChannelId && SCS.getChannelId());
                if (!cid) continue;
                const msg = MS.getMessage && MS.getMessage(cid, m[2]);
                const author = msg && msg.author;
                if (!author || !author.username) continue;

                el.dataset.scUnameDone = "1";
                const shown = (el.textContent || "").trim().toLowerCase();
                const real = String(author.username).trim();
                if (!real || shown === real.toLowerCase() || shown === "@" + real.toLowerCase()) continue;
                el.setAttribute("data-sc-uname", "@" + real);
            }
        };

        this.__rescan = () => { clearAll(); scan(); };
        api.dom.observe(scan, { throttle: 850 });
        scan();

        api.cleanup(() => {
            clearAll();
            this.__syncStyle = null;
            this.__rescan = null;
        });
        return true;
    },

    options(api) {
        const self = this;
        return [
            api.ui.note("Shows the author's real @username next to confusing server nicknames, and optionally hides Nitro Gift buttons, Shop, Quests & upsell banners."),
            api.ui.row("Show real @username next to server nicknames", api.ui.toggle(api.settings.get("showRealNames", true) !== false, v => {
                api.settings.set("showRealNames", v);
                if (self.__rescan) self.__rescan();
            })),
            api.ui.row("Hide Nitro Gift, Shop & Quest upsell clutter", api.ui.toggle(api.settings.get("hideUpsells", true) !== false, v => {
                api.settings.set("hideUpsells", v);
                if (self.__syncStyle) self.__syncStyle();
            }))
        ];
    }
});
