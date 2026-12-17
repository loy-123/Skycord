// Ambient Soundscape Studio: 100% procedural Web Audio ambient mixer built directly into Discord (Ctrl+Shift+A).
// Zero downloads, zero external files, automatic voice-call ducking, and 0% CPU when paused/off.
window.Skycord.definePlugin({
    id: "voice-fx",
    name: "Ambient Soundscape",
    description: "Procedural Web Audio focus soundscape (Soft Rain, Brown Noise, Lo-Fi Pad, Night Wind, Vinyl) with call auto-ducking (Ctrl+Shift+A).",
    author: "Skycord",
    version: "1.0.0",
    category: "Tools",
    enabledByDefault: false,
    webpack: false,

    start(api) {
        const TRACKS = [
            { id: "rain", name: "Soft Rain", desc: "Filtered rainfall texture" },
            { id: "brown", name: "Deep Brown Noise", desc: "Warm low-frequency focus blanket" },
            { id: "wind", name: "Night Wind", desc: "Slow modulated breeze" },
            { id: "lofi", name: "Warm Lo-Fi Pad", desc: "Gentle minor-7th ambient chord" },
            { id: "vinyl", name: "Vinyl Crackle", desc: "Subtle analog warmth" }
        ];

        const getLevels = () => Object.assign({ rain: 0, brown: 0, wind: 0, lofi: 0, vinyl: 0 }, api.settings.get("levels", {}));
        let levels = getLevels();
        let masterVol = Number(api.settings.get("master", 45));
        if (!Number.isFinite(masterVol)) masterVol = 45;
        let playing = false;
        let ctx = null, masterGain = null, nodes = {}, bufs = {};

        const anyActive = () => Object.values(levels).some(v => Number(v) > 0);

        const makeNoiseBuf = (ac, kind) => {
            if (bufs[kind] && bufs[kind].sampleRate === ac.sampleRate) return bufs[kind];
            const len = ac.sampleRate * 3;
            const buf = ac.createBuffer(1, len, ac.sampleRate);
            const data = buf.getChannelData(0);
            let last = 0;
            for (let i = 0; i < len; i++) {
                const w = Math.random() * 2 - 1;
                if (kind === "brown") {
                    last = (last + 0.025 * w) / 1.025;
                    data[i] = last * 3.2;
                } else if (kind === "vinyl") {
                    data[i] = Math.random() < 0.0014 ? (Math.random() * 2 - 1) * 0.55 : w * 0.015;
                } else {
                    data[i] = w * 0.6;
                }
            }
            // Seamless loop crossfade (eliminates 3-second click on brown/white noise)
            const fade = Math.min(2048, Math.floor(len / 8));
            for (let i = 0; i < fade; i++) {
                const a = i / fade;
                data[len - fade + i] = data[len - fade + i] * (1 - a) + data[i] * a;
            }
            bufs[kind] = buf;
            return buf;
        };

        const ensureContext = () => {
            if (ctx && ctx.state !== "closed") return true;
            const AC = window.AudioContext || window.webkitAudioContext;
            if (!AC) return false;
            ctx = new AC();
            bufs = {};
            masterGain = ctx.createGain();
            masterGain.gain.value = (masterVol / 100) * 0.6;
            masterGain.connect(ctx.destination);
            return true;
        };

        const stopTrackNode = id => {
            const n = nodes[id];
            if (!n) return;
            delete nodes[id];
            try { if (n.src) n.src.stop(); } catch { }
            try { if (n.lfo) n.lfo.stop(); } catch { }
            try { if (n.oscs) n.oscs.forEach(o => { try { o.stop(); } catch { } }); } catch { }
            try { if (n.gain) n.gain.disconnect(); } catch { }
        };

        const ensureTrackNode = id => {
            if (nodes[id] || !ctx || !masterGain) return nodes[id];
            const mkLoop = (buf, filterType, freq, q) => {
                const src = ctx.createBufferSource();
                src.buffer = buf;
                src.loop = true;
                const flt = ctx.createBiquadFilter();
                flt.type = filterType;
                flt.frequency.value = freq;
                if (q) flt.Q.value = q;
                const g = ctx.createGain();
                g.gain.value = 0;
                src.connect(flt);
                flt.connect(g);
                g.connect(masterGain);
                src.start();
                return { src, flt, gain: g };
            };
            if (id === "rain") nodes.rain = mkLoop(makeNoiseBuf(ctx, "white"), "bandpass", 1150, 0.7);
            else if (id === "brown") nodes.brown = mkLoop(makeNoiseBuf(ctx, "brown"), "lowpass", 340, 0.5);
            else if (id === "wind") {
                const w = mkLoop(makeNoiseBuf(ctx, "white"), "bandpass", 420, 2.2);
                const lfo = ctx.createOscillator();
                const lfoGain = ctx.createGain();
                lfo.frequency.value = 0.14;
                lfoGain.gain.value = 180;
                lfo.connect(lfoGain);
                lfoGain.connect(w.flt.frequency);
                lfo.start();
                w.lfo = lfo;
                nodes.wind = w;
            } else if (id === "lofi") {
                const padGain = ctx.createGain();
                padGain.gain.value = 0;
                const padFlt = ctx.createBiquadFilter();
                padFlt.type = "lowpass";
                padFlt.frequency.value = 520;
                padFlt.connect(padGain);
                padGain.connect(masterGain);
                const oscs = [130.81, 196.0, 246.94, 329.63].map(f => {
                    const o = ctx.createOscillator();
                    o.type = "triangle";
                    o.frequency.value = f;
                    const og = ctx.createGain();
                    og.gain.value = 0.045;
                    o.connect(og);
                    og.connect(padFlt);
                    o.start();
                    return o;
                });
                nodes.lofi = { gain: padGain, oscs };
            } else if (id === "vinyl") nodes.vinyl = mkLoop(makeNoiseBuf(ctx, "vinyl"), "highpass", 1400, 0.8);
            return nodes[id];
        };

        const destroyEngine = () => {
            for (const id of Object.keys(nodes)) stopTrackNode(id);
            if (!ctx) return;
            try { ctx.close(); } catch { }
            ctx = null; masterGain = null; nodes = {}; bufs = {};
        };

        let cachedScs = null;
        const inVoiceCall = () => {
            try {
                if (!cachedScs) cachedScs = api.stores.get("SelectedChannelStore");
                return !!(cachedScs && cachedScs.getVoiceChannelId && cachedScs.getVoiceChannelId());
            } catch { return false; }
        };

        const syncAudio = () => {
            if (!playing || !anyActive()) {
                if (!anyActive()) playing = false;
                destroyEngine();
                syncModalUi();
                return;
            }
            if (!ensureContext() || !ctx || !masterGain) return;
            if (ctx.state === "suspended") ctx.resume().catch(() => { });
            const duck = api.settings.get("autoDuck", true) !== false && inVoiceCall() ? 0.28 : 1;
            const now = ctx.currentTime;
            masterGain.gain.setTargetAtTime((masterVol / 100) * 0.65 * duck, now, 0.08);
            for (const t of TRACKS) {
                const raw = Math.max(0, Math.min(100, Number(levels[t.id]) || 0));
                if (raw <= 0) {
                    stopTrackNode(t.id);
                    continue;
                }
                const n = ensureTrackNode(t.id);
                if (!n || !n.gain) continue;
                const scale = t.id === "lofi" ? 0.55 : t.id === "vinyl" ? 0.7 : 0.45;
                n.gain.gain.setTargetAtTime((raw / 100) * scale, now, 0.08);
            }
        };

        // React to voice call join/leave via Flux instead of a permanent 2.5s poll
        const onVoiceDuck = () => { if (playing && ctx) syncAudio(); };
        if (api.flux && api.flux.subscribe) {
            api.flux.subscribe("VOICE_CHANNEL_SELECT", onVoiceDuck);
            api.flux.subscribe("VOICE_STATE_UPDATES", onVoiceDuck);
        }
        this.__syncDuck = onVoiceDuck;

        api.addStyle(`
            .sc-fx-bg {
                position: fixed; inset: 0; z-index: 100065; background: rgba(5,5,8,.72);
                display: flex; align-items: center; justify-content: center; padding: 18px;
            }
            .sc-fx-box {
                width: min(440px, calc(100vw - 28px)); border-radius: 16px; overflow: hidden;
                background: #0d0d11; border: 1px solid rgba(255,255,255,.15);
                box-shadow: 0 28px 80px rgba(0,0,0,.85); color: #f4f4f5;
                font-family: "gg sans", "Inter", system-ui, sans-serif;
            }
            .sc-fx-head { display: flex; align-items: center; justify-content: space-between; padding: 14px 18px; border-bottom: 1px solid rgba(255,255,255,.08); }
            .sc-fx-head h3 { margin: 0; font: 700 15.5px "gg sans", "Inter", system-ui, sans-serif; color: #ffffff; }
            .sc-fx-body { padding: 14px 18px 18px; display: flex; flex-direction: column; gap: 11px; }
            .sc-fx-row { display: flex; flex-direction: column; gap: 4px; }
            .sc-fx-lbl { display: flex; justify-content: space-between; align-items: center; font-size: 12.5px; font-weight: 600; color: #ffffff; }
            .sc-fx-lbl small { font: 600 11px ui-monospace, Consolas, monospace; color: #a1a1aa; }
            .sc-fx-box input[type="range"] { width: 100%; accent-color: #ffffff; cursor: pointer; }
            .sc-fx-presets { display: flex; gap: 6px; flex-wrap: wrap; }
            .sc-fx-btn {
                all: unset; box-sizing: border-box; height: 28px; padding: 0 11px; border-radius: 8px; cursor: pointer;
                font: 700 11.5px "gg sans", "Inter", system-ui, sans-serif;
                background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.11); color: #e4e4e7;
            }
            .sc-fx-btn:hover { background: rgba(255,255,255,.14); color: #ffffff; }
            .sc-fx-btn.pri { background: #ffffff; color: #09090b; border-color: #ffffff; }
            .sc-fx-btn.pri:hover { background: #e4e4e7; }
        `);

        let modal = null, uiRefs = null;
        const syncModalUi = () => {
            if (!uiRefs) return;
            uiRefs.playBtn.className = "sc-fx-btn" + (playing ? " pri" : "");
            uiRefs.playBtn.textContent = playing ? "Playing · Pause" : "Play";
            uiRefs.mRange.value = String(masterVol);
            uiRefs.mValLbl.textContent = masterVol + "%";
            for (const t of TRACKS) {
                const ref = uiRefs.tracks[t.id];
                if (!ref) continue;
                const v = Number(levels[t.id]) || 0;
                ref.range.value = String(v);
                ref.lbl.textContent = v + "%";
            }
        };
        const closeModal = () => { if (modal) { modal.remove(); modal = null; uiRefs = null; } };
        const openModal = () => {
            if (modal) { closeModal(); return; }
            const playBtn = api.ui.h("button", { type: "button", class: "sc-fx-btn" + (playing ? " pri" : "") }, playing ? "Playing · Pause" : "Play");
            playBtn.addEventListener("click", () => {
                if (!playing && !anyActive()) { levels.rain = 55; levels.brown = 30; api.settings.set("levels", levels); }
                playing = !playing;
                syncAudio();
                syncModalUi();
            });
            const closeBtn = api.ui.h("button", { type: "button", class: "sc-fx-btn" }, "Close");
            closeBtn.addEventListener("click", closeModal);

            const applyPreset = map => {
                levels = Object.assign({ rain: 0, brown: 0, wind: 0, lofi: 0, vinyl: 0 }, map);
                api.settings.set("levels", levels);
                playing = true;
                syncAudio();
                syncModalUi();
            };

            const presets = api.ui.h("div", { class: "sc-fx-presets" },
                api.ui.h("button", { type: "button", class: "sc-fx-btn", onclick: () => applyPreset({ rain: 65, brown: 25, vinyl: 20 }) }, "Rainy Night"),
                api.ui.h("button", { type: "button", class: "sc-fx-btn", onclick: () => applyPreset({ brown: 70, wind: 25 }) }, "Deep Focus"),
                api.ui.h("button", { type: "button", class: "sc-fx-btn", onclick: () => applyPreset({ lofi: 55, vinyl: 35, rain: 25 }) }, "Lo-Fi Study"),
                api.ui.h("button", { type: "button", class: "sc-fx-btn", onclick: () => { playing = false; syncAudio(); syncModalUi(); } }, "Mute All"));

            const mValLbl = api.ui.h("small", null, masterVol + "%");
            const mRange = api.ui.h("input", { type: "range", min: "0", max: "100", value: String(masterVol) });
            mRange.addEventListener("input", () => {
                masterVol = Number(mRange.value) || 0;
                mValLbl.textContent = masterVol + "%";
                api.settings.set("master", masterVol);
                syncAudio();
            });

            const trackRefs = {};
            const sliders = TRACKS.map(t => {
                const v = Number(levels[t.id]) || 0;
                const vl = api.ui.h("small", null, v + "%");
                const r = api.ui.h("input", { type: "range", min: "0", max: "100", value: String(v) });
                trackRefs[t.id] = { range: r, lbl: vl };
                r.addEventListener("input", () => {
                    const nv = Number(r.value) || 0;
                    levels[t.id] = nv;
                    vl.textContent = nv + "%";
                    api.settings.set("levels", levels);
                    if (nv > 0 && !playing) { playing = true; syncModalUi(); }
                    syncAudio();
                });
                return api.ui.h("div", { class: "sc-fx-row" },
                    api.ui.h("div", { class: "sc-fx-lbl" }, api.ui.h("span", null, t.name), vl),
                    r);
            });
            uiRefs = { playBtn, mRange, mValLbl, tracks: trackRefs };

            const box = api.ui.h("div", { class: "sc-fx-box", role: "dialog", "aria-label": "Ambient Soundscape Studio" },
                api.ui.h("div", { class: "sc-fx-head" },
                    api.ui.h("h3", null, "Ambient Soundscape"),
                    api.ui.h("div", { style: "display:flex;gap:6px" }, playBtn, closeBtn)),
                api.ui.h("div", { class: "sc-fx-body" },
                    presets,
                    api.ui.h("div", { class: "sc-fx-row" },
                        api.ui.h("div", { class: "sc-fx-lbl" }, api.ui.h("span", null, "Master Volume"), mValLbl), mRange),
                    ...sliders));
            modal = api.ui.h("div", { class: "sc-fx-bg" }, box);
            modal.addEventListener("mousedown", e => { if (e.target === modal) closeModal(); });
            document.body.append(modal);
        };

        api.on(window, "keydown", e => {
            if (e.repeat) return;
            if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === "a") {
                e.preventDefault(); e.stopPropagation();
                openModal();
            } else if (e.key === "Escape" && modal) {
                e.preventDefault(); e.stopPropagation();
                closeModal();
            }
        }, true);

        this.__openModal = openModal;
        api.cleanup(() => {
            this.__openModal = null;
            this.__syncDuck = null;
            closeModal();
            destroyEngine();
        });
    },

    options(api) {
        const self = this;
        const b = api.ui.h("button", { type: "button", class: "fc-btn" }, "Open Soundscape Mixer (Ctrl+Shift+A)");
        b.addEventListener("click", () => {
            if (self.__openModal) self.__openModal();
            else api.toast("Enable Ambient Soundscape first", "#e8c478", 1800);
        });
        return [
            api.ui.note("Synthesizes Rain, Brown Noise, Wind, Lo-Fi Pad & Vinyl live using Web Audio (0% CPU when paused). Press Ctrl+Shift+A anywhere."),
            api.ui.row("Soundscape Studio", b),
            api.ui.row("Auto-duck volume during voice calls", api.ui.toggle(api.settings.get("autoDuck", true) !== false, v => { api.settings.set("autoDuck", v); if (self.__syncDuck) self.__syncDuck(); }))
        ];
    }
});
