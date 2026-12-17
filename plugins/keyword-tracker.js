// Keyword Tracker: get a personal notification when one of your words shows up in any channel,
// like a private @mention. Matches are listed in the Logs tab.
window.Skycord.definePlugin({
    id: "keyword-tracker",
    name: "Keyword Tracker",
    description: "Notifies you when your chosen words appear in any channel (a personal highlight). Matches show in the Logs tab.",
    author: "Skycord",
    version: "1.0.0",
    category: "Tools",
    enabledByDefault: false,
    webpack: true,

    start(api) {
        const UserStore = api.stores.get("UserStore");
        const ChannelStore = api.stores.get("ChannelStore");
        const GuildStore = api.stores.get("GuildStore");
        const SelectedChannel = api.stores.get("SelectedChannelStore");
        if (!UserStore || !api.flux.get()) return false;

        const entries = this.__entries = [];
        const words = () => String(api.settings.get("words", "")).split(/\r?\n|,/).map(w => w.trim()).filter(w => w.length >= 2);
        const makeRe = () => {
            const w = words();
            if (!w.length) return null;
            return new RegExp("(?<![\\p{L}\\p{N}_])(" + w.map(x => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")(?![\\p{L}\\p{N}_])", "iu");
        };
        let re = makeRe();
        this.__rebuild = () => { re = makeRe(); };

        let audioCtx = null, lastBeepAt = 0;
        const beep = () => {
            const now = Date.now();
            if (now - lastBeepAt < 1500) return;
            lastBeepAt = now;
            try {
                if (!audioCtx || audioCtx.state === "closed") audioCtx = new (window.AudioContext || window.webkitAudioContext)();
                if (audioCtx.state === "suspended") audioCtx.resume().catch(() => { });
                const o = audioCtx.createOscillator(), g = audioCtx.createGain();
                o.connect(g); g.connect(audioCtx.destination);
                o.frequency.value = 1050;
                const t = audioCtx.currentTime;
                g.gain.setValueAtTime(0.0001, t);
                g.gain.exponentialRampToValueAtTime(0.18, t + 0.02);
                g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
                o.start(t); o.stop(t + 0.31);
            } catch { }
        };

        api.cleanup(() => {
            this.__rebuild = null;
            this.__entries = null;
            if (audioCtx) { try { audioCtx.close().catch(() => { }); } catch { } audioCtx = null; }
        });

        api.logs.register({
            title: "Keyword Tracker",
            list: () => entries.slice(),
            remove: id => { const i = entries.findIndex(e => e.id === id); if (i >= 0) entries.splice(i, 1); },
            clear: () => { entries.length = 0; }
        });

        api.flux.subscribe("MESSAGE_CREATE", payload => {
            try {
                if (!re) return;
                const msg = payload.message; if (!msg || !msg.content) return;
                const me = UserStore.getCurrentUser && UserStore.getCurrentUser();
                if (me && msg.author && msg.author.id === me.id) return;        // not your own messages
                if (msg.author && msg.author.bot && api.settings.get("skipBots", true)) return;
                const focused = SelectedChannel && SelectedChannel.getChannelId && SelectedChannel.getChannelId();
                if (api.settings.get("onlyAway", true) && focused === msg.channel_id && document.hasFocus()) return; // you're already looking
                const mt = re.exec(msg.content); if (!mt) return;
                let where = "";
                try { const ch = ChannelStore && ChannelStore.getChannel(msg.channel_id); if (ch) { const g = ch.guild_id && GuildStore && GuildStore.getGuild(ch.guild_id); where = (g ? g.name + " #" + (ch.name || "") : (ch.name ? "#" + ch.name : "DM")); } } catch { }
                const name = (msg.author && (msg.author.global_name || msg.author.username)) || "Unknown";
                entries.unshift({ id: msg.id, category: "general", kind: "keyword", tag: "KEYWORD: " + mt[1], name, where, author: msg.author && msg.author.id, text: msg.content.slice(0, 500), content: msg.content.slice(0, 500), ts: Date.now() });
                if (entries.length > 300) entries.pop();
                if (api.settings.get("toast", true)) api.toast("🔔 " + name + (where ? " in " + where : "") + ": " + msg.content.slice(0, 80), "#9dbfea", 6000);
                if (api.settings.get("sound", true)) beep();
                api.logs.refresh();
            } catch (e) { api.log("keyword error: " + (e && e.message || e)); }
        });
        return true;
    },

    options(api) {
        return [
            api.ui.note("Add words to watch across all servers & DMs — you'll get a notice and a log entry whenever someone mentions them."),
            api.ui.tagList(api.settings.get("words", ""), v => { api.settings.set("words", v); if (this.__rebuild) this.__rebuild(); }, "Add watched word (2+ letters) and press Enter…"),
            api.ui.row("Pop-up notice", api.ui.toggle(api.settings.get("toast", true), v => api.settings.set("toast", v))),
            api.ui.row("Sound", api.ui.toggle(api.settings.get("sound", true), v => api.settings.set("sound", v))),
            api.ui.row("Only when I'm not looking at that channel", api.ui.toggle(api.settings.get("onlyAway", true), v => api.settings.set("onlyAway", v))),
            api.ui.row("Ignore bots", api.ui.toggle(api.settings.get("skipBots", true), v => api.settings.set("skipBots", v)))
        ];
    }
});
