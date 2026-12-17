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
        const isExcludedUrl = (u, keepGifs) => {
            try {
                const url = new URL(u);
                const h = url.hostname.toLowerCase();
                // Preserve Fake Nitro emoji links and Fix Social Embeds rewritten links
                if ((h === "cdn.discordapp.com" || h === "media.discordapp.net") && url.pathname.startsWith("/emojis/")) return true;
                if (/(^|\.)(fxtwitter\.com|vxtwitter\.com|fixupx\.com|tnktok\.com|vxtiktok\.com|kkinstagram\.com|ddinstagram\.com|rxddit\.com|vxreddit\.com|bskx\.app|fxbsky\.app)$/i.test(h)) return true;
                if (keepGifs) {
                    if (/(^|\.)(tenor\.com|giphy\.com|gph\.is|klipy\.com)$/i.test(h)) return true;
                    if (/\.(gif|gifv)$/i.test(url.pathname)) return true;
                    if (/^gif$/i.test(url.searchParams.get("format") || "")) return true;
                }
            } catch {
                if (keepGifs && /\.(gif|gifv)(?:[?#]|$)/i.test(u)) return true;
            }
            return false;
        };
        api.messages.onSend((msg, ctx) => {
            if (ctx.edit || typeof msg.content !== "string") return;
            if (/^@embed\s/i.test(msg.content)) {
                msg.content = msg.content.replace(/^@embed\s+/i, "");
                return msg;
            }
            // Strip code blocks and already angle-bracketed <https://...> links before counting
            const cleaned = msg.content
                .replace(/```[\s\S]*?```|`[^`\n]*`/g, " ")
                .replace(/<https?:\/\/[^>\s]+>/gi, " ");
            const rawLinks = cleaned.match(/https?:\/\/[^\s<>)]+/gi) || [];
            const keepGifs = api.settings.get("keepGifs", true);
            const links = rawLinks.filter(u => !isExcludedUrl(u, keepGifs));
            if (links.length < Math.max(1, Number(api.settings.get("min", 1)) || 1)) return;
            msg.flags = (Number(msg.flags) || 0) | SUPPRESS;
            return msg;
        }, 48);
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
