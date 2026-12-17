// Text Replace: your own find -> replace rules, applied to messages you send (and edit).
// Rules, one per line:   shrug => ¯\_(ツ)_/¯      or a regex:   /\bteh\b/gi => the
window.Skycord.definePlugin({
    id: "text-replace",
    name: "Text Replace",
    description: "Your own find → replace rules (text or /regex/) applied to messages before they are sent. Great for shortcuts and typo fixes.",
    author: "Skycord",
    version: "1.0.0",
    enabledByDefault: false,
    webpack: false,

    start(api) {
        // ";word" triggers: ":shrug:" style would not work, Discord turns :shrug: into an emoji before sending
        const DEFAULT = ";shrug => ¯\\\\_(ツ)_/¯\n;flip => (╯°□°)╯︵ ┻━┻\n;unflip => ┬─┬ノ( º _ ºノ)\n;lenny => ( ͡° ͜ʖ ͡°)";
        if (api.settings.get("rules", null) === null) api.settings.set("rules", DEFAULT);

        const parse = text => {
            const out = [];
            for (const line of String(text || "").split(/\r?\n/)) {
                const i = line.indexOf("=>");
                if (i <= 0 || /^\s*#/.test(line)) continue;
                const from = line.slice(0, i).trim(), to = line.slice(i + 2).trim().replace(/\\n/g, "\n");
                if (!from) continue;
                const re = /^\/(.+)\/([gimsuy]*)$/.exec(from);
                if (re) { try { out.push({ re: new RegExp(re[1], re[2].includes("g") ? re[2] : re[2] + "g"), to }); } catch { } }
                else {
                    const esc = from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
                    const isWord = /^[\p{L}\p{N}_]/u.test(from) && /[\p{L}\p{N}_]$/u.test(from);
                    const pat = isWord ? "(?<![\\p{L}\\p{N}_])" + esc + "(?![\\p{L}\\p{N}_])" : esc;
                    out.push({ re: new RegExp(pat, "gu"), to: to.replace(/\$/g, "$$$$") });
                }
            }
            return out;
        };
        api.messages.onSend((msg, ctx) => {
            if (typeof msg.content !== "string" || !msg.content) return;
            if (ctx.edit && !api.settings.get("edits", true)) return;
            const rules = parse(api.settings.get("rules", ""));
            if (!rules.length) return;
            // leave `code` and ```code blocks``` alone
            const orig = msg.content;
            const next = orig.split(/(```[\s\S]*?```|`[^`\n]*`)/).map((part, i) => {
                if (i % 2) return part;
                for (const r of rules) part = part.replace(r.re, r.to);
                return part;
            }).join("");
            if (next === orig) return;
            msg.content = next;
            return msg;
        }, 10);
    },

    options(api) {
        const raw = String(api.settings.get("rules", "") || "");
        const comments = raw.split(/\r?\n/).filter(l => /^\s*#/.test(l));
        const pairs = raw.split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith("#") && l.includes("=>"))
            .map(l => { const i = l.indexOf("=>"); return [l.slice(0, i).trim(), l.slice(i + 2).trim()]; });
        const builder = api.ui.pairList(pairs, next => {
            const lines = [...comments, ...next.map(([k, v]) => `${k} => ${v}`)];
            api.settings.set("rules", lines.join("\n"));
        }, {
            leftPlaceholder: "When I type (e.g. ;shrug)",
            rightPlaceholder: "Replace with…",
            leftWidth: "175px",
            emptyText: "No replace rules yet — add one above (e.g. omw → On my way!)."
        });
        return [
            api.ui.note("Automatically replaces words or shortcuts right before your message is sent. Text inside `code` is never touched."),
            builder,
            api.ui.row("Also apply when editing a message", api.ui.toggle(api.settings.get("edits", true), v => api.settings.set("edits", v)))
        ];
    }
});
