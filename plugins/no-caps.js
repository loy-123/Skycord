// No Caps: if you fire off a MESSAGE THAT'S MOSTLY SHOUTING, it's quietly toned down to normal case
// before sending. Start a message with @caps to keep it loud.
window.Skycord.definePlugin({
    id: "no-caps",
    name: "No Caps",
    description: "Tones down messages that are mostly UPPERCASE to normal case before sending. Begin with @caps to keep it loud.",
    author: "Skycord",
    version: "1.0.0",
    category: "Chat",
    enabledByDefault: false,
    webpack: false,

    start(api) {
        const SKIP_RE = /(```[\s\S]*?```|`[^`\n]*`|<t:-?\d+(?::[tTdDfFR])?>|<a?:\w+:\d+>|<@[!&]?\d+>|<#\d+>|<\/[\w -]+:\d+>|https?:\/\/\S+)/;
        const SKIP_G = new RegExp(SKIP_RE.source, "g");
        api.messages.onSend((msg, ctx) => {
            if (ctx.edit || typeof msg.content !== "string") return;
            if (/^@caps\s/i.test(msg.content)) { msg.content = msg.content.replace(/^@caps\s+/i, ""); return msg; }
            // measure only the parts that aren't code / timestamps / mentions / links / emoji
            const bare = msg.content.replace(SKIP_G, "");
            const letters = bare.match(/\p{L}/gu) || [];
            if (letters.length < Math.max(5, Number(api.settings.get("minLetters", 6)) || 6)) return;
            const upper = (bare.match(/\p{Lu}/gu) || []).length;
            const ratio = upper / letters.length;
            if (ratio < (Number(api.settings.get("threshold", 60)) || 60) / 100) return;
            // lower-case everything except inside code/timestamps/mentions/links/emoji; optionally capitalise sentence starts
            const sentence = api.settings.get("sentence", true);
            msg.content = msg.content.split(SKIP_RE).map((part, i) => {
                if (i % 2) return part;
                let t = part.toLowerCase();
                if (sentence) {
                    if (i === 0) t = t.replace(/^(\s*)(\p{Ll})/u, (m, pre, c) => pre + c.toUpperCase());
                    t = t.replace(/([.!?]\s+)(\p{Ll})/gu, (m, pre, c) => pre + c.toUpperCase());
                }
                return t;
            }).join("");
            this.__n = (this.__n || 0) + 1;
            return msg;
        }, 28);
    },

    options(api) {
        return [
            api.ui.row("Shout threshold (% uppercase)", api.ui.input(api.settings.get("threshold", 60), v => api.settings.set("threshold", Math.min(100, Math.max(30, Math.round(v) || 60))), "60", "number")),
            api.ui.row("Capitalise the start of sentences", api.ui.toggle(api.settings.get("sentence", true), v => api.settings.set("sentence", v))),
            api.ui.note("Toned down " + (this.__n || 0) + " message(s) this session. Start a message with “@caps ” to send it fully uppercase.")
        ];
    }
});
