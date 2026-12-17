// Custom Friend Notification Tones: assign unique pleasant sound chimes to specific close friends
// (by username or user ID) so you instantly know who DM'd you without looking at Discord!
window.Skycord.definePlugin({
    id: "custom-sounds",
    name: "Custom Friend Tones",
    description: "Assign unique notification chimes to specific friends (by username or user ID) so you know who messaged without alt-tabbing.",
    author: "Skycord",
    version: "1.0.0",
    category: "Tools",
    enabledByDefault: false,
    webpack: true,

    start(api) {
        const US = api.stores.get("UserStore");
        const CS = api.stores.get("ChannelStore");
        let ac = null;

        const TONES = {
            crystal: [{ f: 880, d: 0.14, t: 0, w: "sine" }, { f: 1318.5, d: 0.22, t: 0.08, w: "sine" }],
            bell: [{ f: 659.25, d: 0.24, t: 0, w: "triangle" }, { f: 987.77, d: 0.28, t: 0.07, w: "sine" }],
            pop: [{ f: 520, d: 0.07, t: 0, w: "sine" }, { f: 780, d: 0.09, t: 0.09, w: "sine" }],
            marimba: [{ f: 440, d: 0.12, t: 0, w: "triangle" }, { f: 554.37, d: 0.12, t: 0.09, w: "triangle" }, { f: 659.25, d: 0.18, t: 0.18, w: "triangle" }],
            radar: [{ f: 740, d: 0.1, t: 0, w: "sine" }, { f: 740, d: 0.1, t: 0.15, w: "sine" }],
            retro: [{ f: 587.33, d: 0.07, t: 0, w: "square" }, { f: 880, d: 0.12, t: 0.08, w: "square" }]
        };

        const playTone = name => {
            const seq = TONES[name] || TONES.crystal;
            const vol = Math.max(0.02, Math.min(1, (Number(api.settings.get("volume", 55)) || 55) / 100));
            try {
                const AC = window.AudioContext || window.webkitAudioContext;
                if (!AC) return;
                if (!ac || ac.state === "closed") ac = new AC();
                if (ac.state === "suspended") ac.resume().catch(() => { });
                const now = ac.currentTime;
                for (const n of seq) {
                    const osc = ac.createOscillator();
                    const g = ac.createGain();
                    osc.type = n.w;
                    osc.frequency.value = n.f;
                    const t0 = now + n.t;
                    const peak = (n.w === "square" ? 0.08 : 0.18) * vol;
                    g.gain.setValueAtTime(0.0001, t0);
                    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + 0.012);
                    g.gain.exponentialRampToValueAtTime(0.0001, t0 + n.d);
                    osc.connect(g);
                    g.connect(ac.destination);
                    osc.start(t0);
                    osc.stop(t0 + n.d + 0.02);
                }
            } catch { }
        };

        const parseRules = () => {
            const raw = String(api.settings.get("rules", "") || "");
            const map = new Map();
            for (const line of raw.split(/\r?\n/)) {
                const s = line.trim();
                if (!s || s.startsWith("#")) continue;
                const i = s.indexOf("=");
                if (i <= 0) continue;
                const who = s.slice(0, i).trim().replace(/^@/, "").toLowerCase();
                const tone = s.slice(i + 1).trim().toLowerCase();
                if (who && TONES[tone]) map.set(who, tone);
            }
            return map;
        };

        let lastPlayedAt = 0;
        const onMsg = ev => {
            try {
                const msg = ev && ev.message;
                if (!msg || !msg.author) return;
                const me = US && US.getCurrentUser && US.getCurrentUser();
                if (me && String(msg.author.id) === String(me.id)) return;
                const dmOnly = api.settings.get("dmOnly", true) !== false;
                if (dmOnly && CS && CS.getChannel) {
                    const ch = CS.getChannel(msg.channel_id);
                    // type 1 = DM, type 3 = Group DM
                    if (ch && ch.type !== 1 && ch.type !== 3) return;
                }
                const rules = parseRules();
                if (!rules.size) return;
                const uid = String(msg.author.id || "").toLowerCase();
                const uname = String(msg.author.username || "").toLowerCase();
                const gname = String(msg.author.global_name || msg.author.globalName || "").toLowerCase();
                const tone = rules.get(uid) || rules.get(uname) || rules.get(gname);
                if (!tone) return;
                const now = Date.now();
                if (now - lastPlayedAt < 700) return;
                lastPlayedAt = now;
                playTone(tone);
            } catch { }
        };

        api.flux.subscribe("MESSAGE_CREATE", onMsg);
        this.__playTone = playTone;
        api.cleanup(() => {
            try { if (ac) ac.close(); } catch { }
            ac = null;
        });
    },

    options(api) {
        const self = this;
        const toneNames = ["crystal", "bell", "pop", "marimba", "radar", "retro"];
        const previewBar = api.ui.h("div", { style: "display:flex;gap:6px;flex-wrap:wrap" }, ...toneNames.map(t => {
            const b = api.ui.h("button", { type: "button", class: "fc-btn sec", style: "height:28px;padding:0 10px;font-size:11.5px" }, "▶ " + t);
            b.addEventListener("click", () => { if (self.__playTone) self.__playTone(t); });
            return b;
        }));
        return [
            api.ui.note("Format: username=tone or userId=tone (one per line). Available tones: crystal, bell, pop, marimba, radar, retro."),
            api.ui.row("Preview tones", previewBar),
            api.ui.row("Friend tone rules", api.ui.textarea(
                api.settings.get("rules", ""),
                v => api.settings.set("rules", v),
                "bestfriend=crystal\n123456789012345678=marimba"
            )),
            api.ui.row("Volume (%)", api.ui.input(api.settings.get("volume", 55), v => api.settings.set("volume", Math.max(5, Math.min(100, Number(v) || 55))), "55", "number")),
            api.ui.row("Only play on DMs & Group DMs", api.ui.toggle(api.settings.get("dmOnly", true) !== false, v => api.settings.set("dmOnly", v)))
        ];
    }
});
