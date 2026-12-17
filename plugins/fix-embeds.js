// Fix Social Embeds: automatically rewrites X/Twitter, TikTok, Instagram, Reddit & Bluesky links
// before sending so videos & images actually play and embed properly inside Discord! Start with @raw to skip once.
window.Skycord.definePlugin({
    id: "fix-embeds",
    name: "Fix Social Embeds",
    description: "Rewrites X/Twitter, TikTok, Instagram, Reddit & Bluesky links on send so videos and media actually embed in Discord (@raw to skip).",
    author: "Skycord",
    version: "1.0.0",
    category: "Chat",
    enabledByDefault: true,
    webpack: false,

    start(api) {
        const RULES = [
            { key: "twitter", re: /https?:\/\/(?:www\.|mobile\.)?(?:twitter\.com|x\.com)(\/[^\s<>]*\/status\/\d+[^\s<>]*)/gi, rep: "https://fxtwitter.com$1" },
            { key: "tiktok", re: /https?:\/\/(?:www\.|m\.)?(vm\.|vt\.)?tiktok\.com(\/[^\s<>]+)/gi, rep: "https://$1tnktok.com$2" },
            { key: "instagram", re: /https?:\/\/(?:www\.)?instagram\.com(\/(?:(?:p|reel|reels|stories)|share\/(?:reel|p))\/[^\s<>]+)/gi, rep: "https://kkinstagram.com$1" },
            { key: "reddit", re: /https?:\/\/(?:www\.|old\.|new\.)?reddit\.com(\/r\/[^/\s<>]+\/(?:comments|s)\/[^\s<>]+)/gi, rep: "https://rxddit.com$1" },
            { key: "bluesky", re: /https?:\/\/(?:www\.)?bsky\.app(\/profile\/[^/\s<>]+\/post\/[^\s<>]+)/gi, rep: "https://bskx.app$1" }
        ];

        api.messages.onSend(msg => {
            if (!msg || typeof msg.content !== "string") return;
            const raw = msg.content;
            if (raw.startsWith("@raw ")) {
                msg.content = raw.slice(5);
                return msg;
            }
            // Skip code blocks and <suppressed> links
            const out = raw.split(/(```[\s\S]*?```|`[^`\n]*`|<https?:\/\/[^\s<>]+>)/).map((part, i) => {
                if (i % 2 === 1) return part;
                let s = part;
                for (const r of RULES) {
                    if (api.settings.get(r.key, true) === false) continue;
                    s = s.replace(r.re, r.rep);
                }
                return s;
            }).join("");
            if (out !== raw) {
                msg.content = out;
                return msg;
            }
        }, 54);
    },

    options(api) {
        return [
            api.ui.note("Automatically rewrites broken social video links when you send them so everyone in chat gets working video embeds. Start a message with @raw to send the original link."),
            api.ui.row("Fix X / Twitter → fxtwitter.com", api.ui.toggle(api.settings.get("twitter", true) !== false, v => api.settings.set("twitter", v))),
            api.ui.row("Fix TikTok → tnktok.com", api.ui.toggle(api.settings.get("tiktok", true) !== false, v => api.settings.set("tiktok", v))),
            api.ui.row("Fix Instagram Reels/Posts → kkinstagram.com", api.ui.toggle(api.settings.get("instagram", true) !== false, v => api.settings.set("instagram", v))),
            api.ui.row("Fix Reddit → rxddit.com", api.ui.toggle(api.settings.get("reddit", true) !== false, v => api.settings.set("reddit", v))),
            api.ui.row("Fix Bluesky → bskx.app", api.ui.toggle(api.settings.get("bluesky", true) !== false, v => api.settings.set("bluesky", v)))
        ];
    }
});
