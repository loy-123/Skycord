// Voice Guard & Join/Leave Alerts:
// 1. Double-Click to Join Voice — prevents accidental misclicks into voice channels!
// 2. Voice Join / Leave / Move Alerts — instant toast + subtle distinct chimes when someone joins or leaves your call.
window.Skycord.definePlugin({
    id: "voice-double-click",
    name: "Voice Guard & Alerts",
    description: "Require double-click to join voice channels (stops misclicks) and get live toast + chime alerts when people join or leave your call.",
    author: "Skycord",
    version: "1.0.0",
    category: "Tools",
    enabledByDefault: true,
    webpack: true,

    start(api) {
        const US = api.stores.get("UserStore");
        const SCS = api.stores.get("SelectedChannelStore");
        const VSS = api.stores.get("VoiceStateStore");
        const CS = api.stores.get("ChannelStore");
        if (!SCS || !VSS || !CS) return false;

        const getRowChannelId = row => {
            const attr = row.getAttribute("data-list-item-id") || "";
            const m = /channels___(\d+)/.exec(attr);
            if (m) return m[1];
            const a = row.tagName === "A" ? row : row.querySelector('a[href*="/channels/"]');
            const hm = a && /\/channels\/\d+\/(\d+)/.exec(a.getAttribute("href") || "");
            return hm ? hm[1] : null;
        };

        // 1. Double-click guard on voice channel links
        let lastVcEl = null, lastVcAt = 0;
        api.on(document, "click", e => {
            if (api.settings.get("doubleClick", true) === false) return;
            if (!e.isTrusted || e.button !== 0) return;
            const t = e.target;
            if (!t || !t.closest) return;
            // Only guard voice channel rows in the server channel list
            const row = t.closest('[data-list-item-id^="channels___"]');
            if (!row) return;
            const cid = getRowChannelId(row);
            const ch = cid && CS.getChannel ? CS.getChannel(cid) : null;
            const isVoice = ch
                ? (ch.type === 2 || ch.type === 13)
                : (!!row.querySelector('[aria-label*="voice" i], [aria-label*="głosow" i]') || /voice|głosow/i.test(row.getAttribute("aria-label") || ""));
            if (!isVoice) return;
            // Allow single-clicking the voice channel you are ALREADY connected to (to open its video/chat view)
            const curVc = SCS.getVoiceChannelId && SCS.getVoiceChannelId();
            if (cid && curVc && String(curVc) === String(cid)) return;
            // Allow clicking action buttons inside the row (invite, settings, open chat)
            if (t.closest('button, [role="button"][aria-label]')) {
                const btn = t.closest('button, [role="button"][aria-label]');
                if (btn && btn !== row && !btn.contains(row)) return;
            }
            const now = Date.now();
            if (lastVcEl === row && (now - lastVcAt) < 420) {
                lastVcEl = null;
                lastVcAt = 0;
                return; // allow the 2nd click through!
            }
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
            lastVcEl = row;
            lastVcAt = now;
            if (api.settings.get("showHint", true) !== false) {
                api.toast("Double-click to join voice channel", "#a1a1aa");
            }
        }, true);

        // 2. Soft procedural chime for join vs leave
        let audioCtx = null;
        const playChime = kind => {
            if (api.settings.get("chimes", true) === false) return;
            try {
                const AC = window.AudioContext || window.webkitAudioContext;
                if (!AC) return;
                if (!audioCtx || audioCtx.state === "closed") audioCtx = new AC();
                if (audioCtx.state === "suspended") audioCtx.resume().catch(() => { });
                const now = audioCtx.currentTime;
                const notes = kind === "join" ? [523.25, 659.25] : [587.33, 440.0];
                notes.forEach((freq, i) => {
                    const osc = audioCtx.createOscillator();
                    const g = audioCtx.createGain();
                    osc.type = "sine";
                    osc.frequency.value = freq;
                    const t0 = now + i * 0.08;
                    g.gain.setValueAtTime(0.0001, t0);
                    g.gain.exponentialRampToValueAtTime(0.07, t0 + 0.015);
                    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.16);
                    osc.connect(g);
                    g.connect(audioCtx.destination);
                    osc.start(t0);
                    osc.stop(t0 + 0.18);
                });
            } catch { }
        };

        // 3. Track voice state changes in our current voice channel
        let prevMembers = new Set();
        let trackedVcId = null;

        const snapshotVc = vcId => {
            const set = new Set();
            if (!vcId || !VSS) return set;
            try {
                const states = VSS.getVoiceStatesForChannel && VSS.getVoiceStatesForChannel(vcId);
                if (states && typeof states === "object") {
                    for (const uid of Object.keys(states)) set.add(String(uid));
                }
            } catch { }
            return set;
        };

        const nameOf = uid => {
            try {
                const u = US && US.getUser && US.getUser(uid);
                return (u && (u.globalName || u.username)) || ("User " + String(uid).slice(-4));
            } catch { return "Someone"; }
        };

        const myId = () => {
            try { const u = US && US.getCurrentUser && US.getCurrentUser(); return u && String(u.id); } catch { return null; }
        };

        const onVoiceUpdate = () => {
            const myVc = SCS && SCS.getVoiceChannelId && SCS.getVoiceChannelId();
            if (!myVc) {
                trackedVcId = null;
                prevMembers.clear();
                return;
            }
            const cur = snapshotVc(myVc);
            if (trackedVcId !== myVc) {
                trackedVcId = myVc;
                prevMembers = cur;
                return;
            }
            const me = myId();
            const joined = [], left = [];
            for (const uid of cur) if (!prevMembers.has(uid) && uid !== me) joined.push(nameOf(uid));
            for (const uid of prevMembers) if (!cur.has(uid) && uid !== me) left.push(nameOf(uid));
            prevMembers = cur;

            if (!joined.length && !left.length) return;
            const showAlerts = api.settings.get("alerts", true) !== false;
            let chName = "";
            if (showAlerts) {
                try { const c = CS && CS.getChannel && CS.getChannel(myVc); chName = c && c.name ? " #" + c.name : ""; } catch { }
            }
            if (joined.length) {
                if (showAlerts) {
                    const who = joined.length <= 2 ? joined.join(" & ") : (joined.slice(0, 2).join(", ") + " +" + (joined.length - 2));
                    api.toast(who + " joined" + chName, "#4ade80");
                }
                playChime("join");
            }
            if (left.length) {
                if (showAlerts) {
                    const who = left.length <= 2 ? left.join(" & ") : (left.slice(0, 2).join(", ") + " +" + (left.length - 2));
                    api.toast(who + " left" + chName, "#a1a1aa");
                }
                if (!joined.length) playChime("leave");
            }
        };

        api.flux.subscribe("VOICE_STATE_UPDATES", onVoiceUpdate);
        api.flux.subscribe("VOICE_CHANNEL_SELECT", onVoiceUpdate);
        onVoiceUpdate();

        api.cleanup(() => {
            try { if (audioCtx) audioCtx.close(); } catch { }
            audioCtx = null;
        });
        return true;
    },

    options(api) {
        return [
            api.ui.note("Prevents accidental single-click voice joins and notifies you with a toast + subtle tone whenever someone joins or leaves your call."),
            api.ui.row("Require double-click to join voice channels", api.ui.toggle(api.settings.get("doubleClick", true) !== false, v => api.settings.set("doubleClick", v))),
            api.ui.row("Show 'Double-click to join' hint toast", api.ui.toggle(api.settings.get("showHint", true) !== false, v => api.settings.set("showHint", v))),
            api.ui.row("Show Join / Leave toast alerts in your call", api.ui.toggle(api.settings.get("alerts", true) !== false, v => api.settings.set("alerts", v))),
            api.ui.row("Play distinct soft chime on Join / Leave", api.ui.toggle(api.settings.get("chimes", true) !== false, v => api.settings.set("chimes", v)))
        ];
    }
});
