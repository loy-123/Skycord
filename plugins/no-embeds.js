// No Link Embeds: links you send don't get a big preview card (SUPPRESS_EMBEDS = 1 << 2).
window.Skycord.definePlugin({
    id: "no-embeds",
    name: "No Link Embeds",
    description: "Links in your messages are sent without the preview card. Start a message with @embed to keep the preview.",
    author: "Skycord",
    version: "1.0.0",
    enabledByDefault: false,
    webpack: false,

    start(api) {
        const SUPPRESS = 1 << 2;
        const isGifUrl = u => {
            try {
                const url = new URL(u);
                if (/(^|\.)(tenor\.com|giphy\.com|gph\.is|klipy\.com)$/i.test(url.hostname)) return true;
                if (/\.(gif|gifv)$/i.test(url.pathname)) return true;
                if (/^gif$/i.test(url.searchParams.get("format") || "")) return true;
            } catch {
                if (/\.(gif|gifv)(?:[?#]|$)/i.test(u)) return true;
            }
            return false;
        };
        api.messages.onSend((msg, ctx) => {
            if (ctx.edit || typeof msg.content !== "string") return;
            if (/^@embed\s/i.test(msg.content)) {
                msg.content = msg.content.replace(/^@embed\s+/i, "");
                return msg;
            }
            const rawLinks = msg.content.match(/https?:\/\/\S+/gi) || [];
            const links = api.settings.get("keepGifs", true) ? rawLinks.filter(u => !isGifUrl(u)) : rawLinks;
            if (links.length < Math.max(1, Number(api.settings.get("min", 1)) || 1)) return;
            msg.flags = (Number(msg.flags) || 0) | SUPPRESS;
            return msg;
        }, 50);
    },

    options(api) {
        return [
            api.ui.row("Keep previews for GIF links (Tenor, Giphy, .gif)",
                api.ui.toggle(api.settings.get("keepGifs", true), v => api.settings.set("keepGifs", v))),
            api.ui.row("Only when the message has at least this many links",
                api.ui.input(api.settings.get("min", 1), v => api.settings.set("min", Math.max(1, Math.round(v) || 1)), "1", "number")),
            api.ui.note("Start a message with \"@embed \" to keep the preview for that one message.")
        ];
    }
});
