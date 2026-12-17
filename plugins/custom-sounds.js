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
        if (!api.flux || !api.flux.get()) return false;
        const US = api.stores.get("UserStore");
        const CS = api.stores.get("ChannelStore");
        const PS = api.stores.get("PresenceStore");
        let ac = null;

        const TONES = {
            crystal: [{ f: 880, d: 0.14, t: 0, w: "sine" }, { f: 1318.5, d: 0.22, t: 0.08, w: "sine" }],
            bell: [{ f: 659.25, d: 0.24, t: 0, w: "triangle" }, { f: 987.77, d: 0.28, t: 0.07, w: "sine" }],
            pop: [{ f: 520, d: 0.07, t: 0, w: "sine" }, { f: 780, d: 0.09, t: 0.09, w: "sine" }],
            marimba: [{ f: 440, d: 0.12, t: 0, w: "triangle" }, { f: 554.37, d: 0.12, t: 0.09, w: "triangle" }, { f: 659.25, d: 0.18, t: 0.18, w: "triangle" }],
            radar: [{ f: 740, d: 0.1, t: 0, w: "sine" }, { f: 740, d: 0.1, t: 0.15, w: "sine" }],
            retro: [{ f: 587.33, d: 0.07, t: 0, w: "square" }, { f: 880, d: 0.12, t: 0.08, w: "square" }]
        };

        const playTone = async name => {
            const seq = TONES[name] || TONES.crystal;
            const vol = Math.max(0.02, Math.min(1, (Number(api.settings.get("volume", 55)) || 55) / 100));
            try {
                const AC = window.AudioContext || window.webkitAudioContext;
                if (!AC) return;
                if (!ac || ac.state === "closed") ac = new AC();
                if (ac.state === "suspended") await ac.resume().catch(() => { });
                if (!ac || ac.state === "closed") return;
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
                if (!msg || !msg.author || msg.author.bot) return;
                const me = US && US.getCurrentUser && US.getCurrentUser();
                if (me && String(msg.author.id) === String(me.id)) return;
                if (me && PS && typeof PS.getStatus === "function" && PS.getStatus(me.id) === "dnd") return;
                const dmOnly = api.settings.get("dmOnly", true) !== false;
                if (dmOnly) {
                    const ch = CS && CS.getChannel ? CS.getChannel(msg.channel_id) : null;
                    const isDm = ch ? (ch.type === 1 || ch.type === 3) : !msg.guild_id;
                    if (!isDm) return;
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
            this.__playTone = null;
            try { if (ac) ac.close(); } catch { }
            ac = null;
        });
        return true;
    },

    options(api) {
        const self = this;
        const toneOpts = [
            ["crystal", "Crystal (bright chime)"],
            ["bell", "Soft Bell"],
            ["pop", "Double Pop"],
            ["marimba", "Warm Marimba"],
            ["radar", "Radar Ping"],
            ["retro", "Retro Blip"]
        ];
        const parseList = () => String(api.settings.get("rules", "") || "").split(/\r?\n/)
            .map(l => l.trim()).filter(l => l && !l.startsWith("#") && l.includes("="))
            .map(l => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim().toLowerCase()]; });
        let rules = parseList();
        const saveRules = () => api.settings.set("rules", rules.map(([u, t]) => `${u}=${t}`).join("\n"));

        let pickedTone = "crystal";
        const nameIn = api.ui.h("input", { class: "fc-input", type: "text", placeholder: "Friend username or User ID…", spellcheck: "false" });
        nameIn.style.flex = "1";
        nameIn.addEventListener("keydown", e => { e.stopPropagation(); if (e.key === "Enter") { e.preventDefault(); addFriend(); } });
        const toneSel = api.ui.select(toneOpts, pickedTone, v => { pickedTone = v; if (self.__playTone) self.__playTone(v); });
        toneSel.style.minWidth = "170px";
        const prevBtn = api.ui.h("button", { type: "button", class: "fc-btn sec", style: "height:32px!important;padding:0 10px!important" }, "▶ Test");
        prevBtn.addEventListener("click", () => { if (self.__playTone) self.__playTone(pickedTone); else api.toast("Enable Custom Friend Tones first to preview", "#e8c478"); });
        const listBox = api.ui.h("div", { class: "sc-pair-rows" });

        const render = () => {
            listBox.textContent = "";
            if (!rules.length) {
                listBox.append(api.ui.h("span", { class: "sc-tag-empty" }, "No friends added yet — enter a username above, pick a tone, and click + Add."));
                return;
            }
            rules.forEach(([who, tone], idx) => {
                const playB = api.ui.h("button", { type: "button", class: "fc-btn sec", style: "height:24px!important;padding:0 8px!important;font-size:11px!important" }, "▶ " + tone);
                playB.addEventListener("click", () => { if (self.__playTone) self.__playTone(tone); });
                const rm = api.ui.h("button", { type: "button", class: "sc-tag-x", title: "Remove" }, "×");
                rm.addEventListener("click", () => { rules.splice(idx, 1); saveRules(); render(); });
                listBox.append(api.ui.h("div", { class: "sc-pair-row" },
                    api.ui.h("code", null, "@" + who.replace(/^@/, "")),
                    api.ui.h("span", { class: "sc-pair-arr" }, "→"),
                    api.ui.h("span", { class: "sc-pair-val" }, playB),
                    rm));
            });
        };
        const addFriend = () => {
            const who = nameIn.value.trim().replace(/^@+/, "");
            if (!who) return;
            const i = rules.findIndex(r => r[0].toLowerCase() === who.toLowerCase());
            if (i >= 0) rules[i][1] = pickedTone; else rules.unshift([who, pickedTone]);
            nameIn.value = "";
            saveRules();
            render();
        };
        const addBtn = api.ui.h("button", { type: "button", class: "fc-btn", style: "height:32px!important;padding:0 12px!important" }, "+ Add");
        addBtn.addEventListener("click", addFriend);
        render();

        const builder = api.ui.h("div", { class: "sc-pair-editor" },
            api.ui.h("div", { class: "sc-tag-bar" }, nameIn, toneSel, prevBtn, addBtn),
            listBox);

        return [
            api.ui.note("Pick any friend by username or ID and assign them a unique chime. Selecting a tone automatically previews it!"),
            builder,
            api.ui.row("Volume (%)", api.ui.input(api.settings.get("volume", 55), v => api.settings.set("volume", Math.max(5, Math.min(100, Number(v) || 55))), "55", "number")),
            api.ui.row("Only play on DMs & Group DMs", api.ui.toggle(api.settings.get("dmOnly", true) !== false, v => api.settings.set("dmOnly", v)))
        ];
    }
});
