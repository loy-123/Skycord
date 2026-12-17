// Mention Guard: asks before sending a message that would ping a lot of people (@everyone, @here, many users/roles).
window.Skycord.definePlugin({
    id: "mention-guard",
    name: "Mention Guard",
    description: "Asks for confirmation before you send a message with @everyone, @here, role pings or many user pings.",
    author: "Skycord",
    version: "1.0.0",
    enabledByDefault: true,
    webpack: false,

    start(api) {
        api.messages.onSend((msg, ctx) => {
            if (ctx.edit || typeof msg.content !== "string" || !msg.content.includes("@")) return;
            // ignore mentions inside code
            const text = msg.content.replace(/```[\s\S]*?```|`[^`\n]*`/g, "");
            if (!text.includes("@")) return;
            const am = msg.allowed_mentions;
            const parse = am && Array.isArray(am.parse) ? am.parse : null;
            const allowEveryone = !parse || parse.includes("everyone");
            const allowRoles = !parse || parse.includes("roles") || (am && Array.isArray(am.roles) && am.roles.length > 0);
            const allowUsers = !parse || parse.includes("users") || (am && Array.isArray(am.users) && am.users.length > 0);
            const reasons = [];
            const mass = text.match(/(?<![\w.])@(everyone|here)\b/g);
            if (mass && api.settings.get("mass", true) && allowEveryone) reasons.push([...new Set(mass)].join(" and "));
            const roles = new Set(text.match(/<@&\d+>/g) || []);
            if (roles.size && api.settings.get("roles", true) && allowRoles) reasons.push(roles.size + " role ping" + (roles.size > 1 ? "s" : ""));
            const users = new Set(text.match(/<@!?\d+>/g) || []);
            const max = Math.max(2, Number(api.settings.get("users", 5)) || 5);
            if (users.size >= max && allowUsers) reasons.push(users.size + " user pings");
            if (!reasons.length) return;
            return api.ui.confirm("Ping " + reasons.join(", ") + "?",
                "This message will notify: " + reasons.join(", ") + ".\n\n" + msg.content.slice(0, 300) + (msg.content.length > 300 ? "…" : ""),
                "Send", "Don't send").then(ok => {
                if (!ok) api.toast("Not sent.", "#4e5058", 2500);
                return ok ? msg : false;
            });
        }, 80);
    },

    options(api) {
        return [
            api.ui.row("Ask before @everyone / @here", api.ui.toggle(api.settings.get("mass", true), v => api.settings.set("mass", v))),
            api.ui.row("Ask before role pings", api.ui.toggle(api.settings.get("roles", true), v => api.settings.set("roles", v))),
            api.ui.row("Ask when pinging at least this many users",
                api.ui.input(api.settings.get("users", 5), v => api.settings.set("users", Math.max(2, Math.round(v) || 5)), "5", "number")),
            api.ui.note("In the dialog: Enter = send, Esc = don't send.")
        ];
    }
});
