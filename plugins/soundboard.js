// Mic Soundboard: free, unlimited soundboard (Alt+Shift+S) with built-in procedural SFX + custom MP3/WAV/OGG uploads.
// Stores custom audio clips in IndexedDB (never bloats config.json), supports per-pad hotkeys, local monitor volume,
// and live getUserMedia Web Audio mic-stream mixing for calls.
window.Skycord.definePlugin({
    id: "soundboard",
    name: "Mic Soundboard",
    description: "Unlimited soundboard (Alt+Shift+S) with built-in SFX, custom MP3/WAV uploads, per-pad hotkeys, and Web Audio mic mixing.",
    author: "Skycord",
    version: "1.0.0",
    category: "Fun",
    enabledByDefault: true,
    webpack: false,

    start(api) {
        const DB_NAME = "skycord_soundboard_v1";
        const STORE_NAME = "clips";
        const BUILTINS = [
            { id: "b_boom", name: "Vine Boom", emoji: "💥", builtin: true },
            { id: "b_airhorn", name: "Airhorn", emoji: "🎺", builtin: true },
            { id: "b_rimshot", name: "Rimshot", emoji: "🥁", builtin: true },
            { id: "b_sad", name: "Sad Trombone", emoji: "📉", builtin: true },
            { id: "b_ding", name: "Correct Ding", emoji: "🛎️", builtin: true },
            { id: "b_buzz", name: "Wrong Buzzer", emoji: "❌", builtin: true },
            { id: "b_crickets", name: "Crickets", emoji: "🦗", builtin: true },
            { id: "b_pop", name: "Pop / Coin", emoji: "✨", builtin: true }
        ];

        // ---------- IndexedDB for custom audio clips (keeps config.json tiny) ----------
        let dbPromise = null;
        const openDb = () => {
            if (dbPromise) return dbPromise;
            dbPromise = new Promise((res, rej) => {
                try {
                    const req = indexedDB.open(DB_NAME, 1);
                    req.onupgradeneeded = () => {
                        const db = req.result;
                        if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME, { keyPath: "id" });
                    };
                    req.onsuccess = () => res(req.result);
                    req.onerror = () => { dbPromise = null; rej(req.error); };
                } catch (e) { dbPromise = null; rej(e); }
            });
            return dbPromise;
        };
        const idbAll = async () => {
            try {
                const db = await openDb();
                return await new Promise((res, rej) => {
                    const tx = db.transaction(STORE_NAME, "readonly");
                    const r = tx.objectStore(STORE_NAME).getAll();
                    r.onsuccess = () => res(Array.isArray(r.result) ? r.result : []);
                    r.onerror = () => rej(r.error);
                });
            } catch { return []; }
        };
        const idbPut = async item => {
            const db = await openDb();
            return await new Promise((res, rej) => {
                const tx = db.transaction(STORE_NAME, "readwrite");
                tx.objectStore(STORE_NAME).put(item);
                tx.oncomplete = () => res(true);
                tx.onerror = () => rej(tx.error);
            });
        };
        const idbDel = async id => {
            const db = await openDb();
            return await new Promise((res, rej) => {
                const tx = db.transaction(STORE_NAME, "readwrite");
                tx.objectStore(STORE_NAME).delete(id);
                tx.oncomplete = () => res(true);
                tx.onerror = () => rej(tx.error);
            });
        };

        let customClips = [];
        const clipMap = new Map();
        const decodedCache = new Map();
        const getBinds = () => {
            const v = api.settings.get("binds", {});
            return v && typeof v === "object" ? v : {};
        };

        const refreshCustomList = async () => {
            customClips = await idbAll();
            clipMap.clear();
            for (const c of customClips) clipMap.set(c.id, c);
            if (modal) renderGrid();
        };
        refreshCustomList();

        // ---------- Web Audio Engine + Optional getUserMedia Mic Mixer ----------
        let playCtx = null, monitorGain = null, micBusGain = null, micDest = null;
        let micMixedStreams = 0;
        const activeNodes = new Set();

        const ensureAudio = () => {
            if (!playCtx || playCtx.state === "closed") {
                const AC = window.AudioContext || window.webkitAudioContext;
                if (!AC) return null;
                playCtx = new AC();
                monitorGain = playCtx.createGain();
                monitorGain.gain.value = (Number(api.settings.get("localVol", 75)) || 75) / 100;
                monitorGain.connect(playCtx.destination);
                micBusGain = playCtx.createGain();
                micBusGain.gain.value = (Number(api.settings.get("micVol", 85)) || 85) / 100;
                micDest = playCtx.createMediaStreamDestination();
                micBusGain.connect(micDest);
            }
            if (playCtx.state === "suspended") playCtx.resume().catch(() => { });
            return playCtx;
        };

        const syncGains = () => {
            if (!playCtx) return;
            const lv = Math.max(0, Math.min(100, Number(api.settings.get("localVol", 75)) || 0)) / 100;
            const mv = Math.max(0, Math.min(100, Number(api.settings.get("micVol", 85)) || 0)) / 100;
            if (monitorGain) monitorGain.gain.setTargetAtTime(lv, playCtx.currentTime, 0.02);
            if (micBusGain) micBusGain.gain.setTargetAtTime(mv, playCtx.currentTime, 0.02);
        };

        // Patch getUserMedia so WebRTC mic streams also receive our soundboard mix when enabled
        if (navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === "function") {
            api.patch(navigator.mediaDevices, "getUserMedia", orig => async function (constraints) {
                const stream = await orig.call(this, constraints);
                try {
                    if (constraints && constraints.audio && api.settings.get("mixMic", true) !== false) {
                        const ac = ensureAudio();
                        if (ac && micDest) {
                            const micSrc = ac.createMediaStreamSource(stream);
                            micSrc.connect(micDest);
                            micMixedStreams++;
                            const out = new MediaStream();
                            for (const vt of stream.getVideoTracks()) out.addTrack(vt);
                            for (const at of micDest.stream.getAudioTracks()) out.addTrack(at);
                            const origStop = out.getAudioTracks()[0] && out.getAudioTracks()[0].stop.bind(out.getAudioTracks()[0]);
                            stream.getAudioTracks().forEach(t => {
                                t.addEventListener("ended", () => { try { micSrc.disconnect(); } catch { } micMixedStreams = Math.max(0, micMixedStreams - 1); });
                            });
                            if (origStop) {
                                out.getAudioTracks()[0].stop = () => {
                                    stream.getAudioTracks().forEach(t => { try { t.stop(); } catch { } });
                                    try { micSrc.disconnect(); } catch { }
                                    micMixedStreams = Math.max(0, micMixedStreams - 1);
                                };
                            }
                            return out;
                        }
                    }
                } catch { }
                return stream;
            });
        }

        const routeOut = node => {
            if (monitorGain) node.connect(monitorGain);
            if (micBusGain && api.settings.get("mixMic", true) !== false) node.connect(micBusGain);
        };

        const trackNode = n => {
            activeNodes.add(n);
            n.onended = () => activeNodes.delete(n);
        };

        const stopAll = () => {
            for (const n of [...activeNodes]) {
                try { n.stop(); } catch { }
                try { n.disconnect(); } catch { }
            }
            activeNodes.clear();
        };

        // ---------- Built-in Procedural SFX ----------
        const playBuiltin = id => {
            const ac = ensureAudio();
            if (!ac) return;
            syncGains();
            const t = ac.currentTime;
            const out = ac.createGain();
            out.gain.value = 0.85;
            routeOut(out);

            if (id === "b_boom") {
                const o = ac.createOscillator(), g = ac.createGain();
                o.type = "sine";
                o.frequency.setValueAtTime(145, t);
                o.frequency.exponentialRampToValueAtTime(34, t + 0.55);
                g.gain.setValueAtTime(0.001, t);
                g.gain.linearRampToValueAtTime(1.0, t + 0.015);
                g.gain.exponentialRampToValueAtTime(0.001, t + 1.05);
                o.connect(g).connect(out);
                o.start(t); o.stop(t + 1.08); trackNode(o);
            } else if (id === "b_airhorn") {
                [440, 554.37, 659.25, 880].forEach(f => {
                    const o = ac.createOscillator(), g = ac.createGain();
                    o.type = "sawtooth";
                    o.frequency.setValueAtTime(f * 0.96, t);
                    o.frequency.linearRampToValueAtTime(f, t + 0.05);
                    g.gain.setValueAtTime(0.001, t);
                    g.gain.linearRampToValueAtTime(0.16, t + 0.03);
                    g.gain.setValueAtTime(0.16, t + 0.55);
                    g.gain.exponentialRampToValueAtTime(0.001, t + 0.82);
                    const flt = ac.createBiquadFilter(); flt.type = "lowpass"; flt.frequency.value = 2600;
                    o.connect(flt).connect(g).connect(out);
                    o.start(t); o.stop(t + 0.85); trackNode(o);
                });
            } else if (id === "b_rimshot") {
                // Ba (tom) - Dum (kick) - Tss (crash noise)
                const mkHit = (start, f0, f1, dur, amp) => {
                    const o = ac.createOscillator(), g = ac.createGain();
                    o.type = "triangle"; o.frequency.setValueAtTime(f0, start); o.frequency.exponentialRampToValueAtTime(f1, start + dur);
                    g.gain.setValueAtTime(amp, start); g.gain.exponentialRampToValueAtTime(0.001, start + dur);
                    o.connect(g).connect(out); o.start(start); o.stop(start + dur + 0.02); trackNode(o);
                };
                mkHit(t, 190, 90, 0.14, 0.7);
                mkHit(t + 0.17, 130, 52, 0.16, 0.85);
                const len = Math.floor(ac.sampleRate * 0.55);
                const buf = ac.createBuffer(1, len, ac.sampleRate);
                const d = buf.getChannelData(0);
                for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 1.8);
                const s = ac.createBufferSource(); s.buffer = buf;
                const hp = ac.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 4200;
                const g = ac.createGain(); g.gain.value = 0.5;
                s.connect(hp).connect(g).connect(out); s.start(t + 0.35); trackNode(s);
            } else if (id === "b_sad") {
                const notes = [[293.66, 0, 0.28], [277.18, 0.3, 0.28], [261.63, 0.6, 0.28], [246.94, 0.9, 0.7]];
                notes.forEach(([f, off, dur], idx) => {
                    const o = ac.createOscillator(), g = ac.createGain(), flt = ac.createBiquadFilter();
                    o.type = "sawtooth"; flt.type = "lowpass"; flt.frequency.value = 950;
                    o.frequency.setValueAtTime(f, t + off);
                    if (idx === 3) o.frequency.linearRampToValueAtTime(f * 0.86, t + off + dur);
                    g.gain.setValueAtTime(0.001, t + off);
                    g.gain.linearRampToValueAtTime(0.28, t + off + 0.03);
                    g.gain.exponentialRampToValueAtTime(0.001, t + off + dur);
                    o.connect(flt).connect(g).connect(out);
                    o.start(t + off); o.stop(t + off + dur + 0.02); trackNode(o);
                });
            } else if (id === "b_ding") {
                [880, 1318.5].forEach((f, i) => {
                    const o = ac.createOscillator(), g = ac.createGain();
                    o.type = "sine"; o.frequency.value = f;
                    const s = t + i * 0.09;
                    g.gain.setValueAtTime(0.001, s); g.gain.linearRampToValueAtTime(0.35, s + 0.015);
                    g.gain.exponentialRampToValueAtTime(0.001, s + 0.55);
                    o.connect(g).connect(out); o.start(s); o.stop(s + 0.58); trackNode(o);
                });
            } else if (id === "b_buzz") {
                [140, 148].forEach(f => {
                    const o = ac.createOscillator(), g = ac.createGain();
                    o.type = "sawtooth"; o.frequency.value = f;
                    g.gain.setValueAtTime(0.24, t); g.gain.setValueAtTime(0.24, t + 0.42);
                    g.gain.exponentialRampToValueAtTime(0.001, t + 0.52);
                    const lp = ac.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 800;
                    o.connect(lp).connect(g).connect(out); o.start(t); o.stop(t + 0.55); trackNode(o);
                });
            } else if (id === "b_crickets") {
                for (let chirp = 0; chirp < 3; chirp++) {
                    for (let p = 0; p < 3; p++) {
                        const s = t + chirp * 0.42 + p * 0.055;
                        const o = ac.createOscillator(), g = ac.createGain();
                        o.type = "sine"; o.frequency.value = 4250;
                        g.gain.setValueAtTime(0.001, s); g.gain.linearRampToValueAtTime(0.18, s + 0.01);
                        g.gain.exponentialRampToValueAtTime(0.001, s + 0.042);
                        o.connect(g).connect(out); o.start(s); o.stop(s + 0.048); trackNode(o);
                    }
                }
            } else if (id === "b_pop") {
                const o = ac.createOscillator(), g = ac.createGain();
                o.type = "sine";
                o.frequency.setValueAtTime(987.77, t); o.frequency.setValueAtTime(1318.51, t + 0.08);
                g.gain.setValueAtTime(0.32, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
                o.connect(g).connect(out); o.start(t); o.stop(t + 0.42); trackNode(o);
            }
        };

        const playSound = async id => {
            if (BUILTINS.some(b => b.id === id)) {
                playBuiltin(id);
                flashPad(id);
                return;
            }
            const clip = clipMap.get(id);
            if (!clip || !clip.buf) return;
            const ac = ensureAudio();
            if (!ac) return;
            syncGains();
            try {
                let audioBuf = decodedCache.get(id);
                if (!audioBuf || audioBuf.sampleRate !== ac.sampleRate) {
                    const copy = clip.buf.slice(0);
                    audioBuf = await ac.decodeAudioData(copy);
                    decodedCache.set(id, audioBuf);
                }
                const src = ac.createBufferSource();
                src.buffer = audioBuf;
                routeOut(src);
                src.start(0);
                trackNode(src);
                flashPad(id);
            } catch (e) {
                api.toast("Could not play clip: " + (e && e.message || "invalid audio"), "#f25f66", 2400);
            }
        };

        const flashPad = id => {
            if (!modal) return;
            const el = modal.querySelector(`.sc-sb-pad[data-id="${CSS.escape(id)}"]`);
            if (!el) return;
            el.classList.add("playing");
            setTimeout(() => { if (el.isConnected) el.classList.remove("playing"); }, 480);
        };

        const importFiles = async files => {
            let added = 0;
            for (const f of files) {
                if (!f) continue;
                if (f.size > 12 * 1024 * 1024) {
                    api.toast(f.name + " is over 12 MB — skipped", "#e8c478", 2500);
                    continue;
                }
                const okType = /^audio\//i.test(f.type) || /\.(mp3|wav|ogg|m4a|webm|flac)$/i.test(f.name || "");
                if (!okType) continue;
                try {
                    const buf = await f.arrayBuffer();
                    const name = (f.name || "Clip").replace(/\.[^.]+$/, "").slice(0, 28);
                    const item = {
                        id: "c_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
                        name,
                        emoji: "🔊",
                        type: f.type || "audio/mpeg",
                        buf
                    };
                    await idbPut(item);
                    added++;
                } catch (e) {
                    api.log("soundboard import failed: " + (e && e.message || e));
                }
            }
            if (added) {
                await refreshCustomList();
                api.toast("Added " + added + " custom sound(s)!", "#4ade80", 2000);
            }
        };

        // ---------- Styles & Modal UI ----------
        api.addStyle(`
            .sc-sb-bg {
                position: fixed; inset: 0; z-index: 100066; background: rgba(5,5,8,.75);
                display: flex; align-items: center; justify-content: center; padding: 18px;
                animation: sc-sb-in .15s cubic-bezier(.22,1,.36,1) both;
            }
            @keyframes sc-sb-in { from { opacity: 0; } to { opacity: 1; } }
            .sc-sb-box {
                width: min(680px, calc(100vw - 32px)); max-height: min(640px, 84vh);
                display: flex; flex-direction: column; border-radius: 16px; overflow: hidden;
                background: #0d0d11; border: 1px solid rgba(255,255,255,.15);
                box-shadow: 0 28px 80px rgba(0,0,0,.85); color: #f4f4f5;
                font-family: "gg sans", "Inter", "Segoe UI", system-ui, sans-serif;
            }
            .sc-sb-head {
                display: flex; align-items: center; justify-content: space-between; gap: 10px;
                padding: 14px 18px; border-bottom: 1px solid rgba(255,255,255,.08); background: rgba(255,255,255,.02);
            }
            .sc-sb-head h3 { margin: 0; font: 700 16px "gg sans", "Inter", system-ui, sans-serif; color: #fff; display: flex; align-items: center; gap: 8px; }
            .sc-sb-badge { font: 600 10.5px ui-monospace, Consolas, monospace; padding: 2px 7px; border-radius: 999px; background: rgba(74,222,128,.14); color: #6ee7a0; border: 1px solid rgba(74,222,128,.35); }
            .sc-sb-tools {
                display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
                padding: 10px 18px; border-bottom: 1px solid rgba(255,255,255,.07); background: rgba(255,255,255,.015);
            }
            .sc-sb-vol { display: flex; align-items: center; gap: 7px; font-size: 11.5px; color: #a1a1aa; }
            .sc-sb-vol input { width: 92px; accent-color: #ffffff; cursor: pointer; }
            .sc-sb-grid {
                flex: 1; overflow-y: auto; padding: 14px 18px 18px;
                display: grid; grid-template-columns: repeat(auto-fill, minmax(142px, 1fr)); gap: 9px;
            }
            .sc-sb-pad {
                position: relative; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 5px;
                min-height: 86px; padding: 10px 8px; border-radius: 12px; cursor: pointer; user-select: none;
                background: rgba(255,255,255,.035); border: 1px solid rgba(255,255,255,.1);
                transition: transform .1s, background .14s, border-color .14s;
            }
            .sc-sb-pad:hover { background: rgba(255,255,255,.085); border-color: rgba(255,255,255,.28); }
            .sc-sb-pad:active { transform: scale(.96); }
            .sc-sb-pad.playing { border-color: #4ade80; background: rgba(74,222,128,.14); box-shadow: 0 0 18px rgba(74,222,128,.25); }
            .sc-sb-em { font-size: 22px; line-height: 1; }
            .sc-sb-nm { font-size: 12px; font-weight: 700; color: #f4f4f5; text-align: center; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
            .sc-sb-kb { font: 600 10px ui-monospace, Consolas, monospace; color: #71717a; padding: 1px 6px; border-radius: 5px; background: rgba(255,255,255,.06); cursor: pointer; }
            .sc-sb-kb:hover { color: #ffffff; background: rgba(255,255,255,.16); }
            .sc-sb-del {
                position: absolute; top: 5px; right: 5px; width: 20px; height: 20px; border-radius: 6px; border: 0;
                background: transparent; color: #71717a; cursor: pointer; font-size: 12px; line-height: 20px; text-align: center;
            }
            .sc-sb-del:hover { background: rgba(242,95,102,.22); color: #f25f66; }
            .sc-sb-btn {
                all: unset; box-sizing: border-box; height: 30px; padding: 0 12px; border-radius: 8px; cursor: pointer;
                font: 700 11.5px "gg sans", "Inter", system-ui, sans-serif; color: #e4e4e7;
                background: rgba(255,255,255,.07); border: 1px solid rgba(255,255,255,.12);
                display: inline-flex; align-items: center; justify-content: center; gap: 5px;
            }
            .sc-sb-btn:hover { background: rgba(255,255,255,.15); color: #fff; }
            .sc-sb-btn.pri { background: #ffffff; color: #09090b; border-color: #ffffff; }
            .sc-sb-btn.pri:hover { background: #e4e4e7; }
            .sc-sb-btn.red { color: #fca5a5; border-color: rgba(242,95,102,.35); background: rgba(242,95,102,.12); }
            .sc-sb-btn.red:hover { background: rgba(242,95,102,.25); color: #fff; }
        `);

        const comboStr = c => c ? [c.ctrl && "Ctrl", c.alt && "Alt", c.shift && "Shift", c.key && c.key.length === 1 ? c.key.toUpperCase() : c.key].filter(Boolean).join("+") : "+ bind";

        let modal = null, gridEl = null, cancelRecord = null;
        const stopRecord = () => { if (cancelRecord) { const fn = cancelRecord; cancelRecord = null; fn(); } };
        const closeModal = () => {
            stopRecord();
            if (modal) { modal.remove(); modal = null; gridEl = null; }
        };

        const renderGrid = () => {
            if (!gridEl) return;
            gridEl.textContent = "";
            const binds = getBinds();
            const all = [...BUILTINS, ...customClips];
            for (const s of all) {
                const pad = api.ui.h("div", { class: "sc-sb-pad", "data-id": s.id });
                pad.addEventListener("click", e => {
                    if (e.target.closest(".sc-sb-kb, .sc-sb-del")) return;
                    playSound(s.id);
                });
                const kb = api.ui.h("span", { class: "sc-sb-kb", title: "Click to bind a hotkey (Esc to clear)" }, comboStr(binds[s.id]));
                kb.addEventListener("click", e => {
                    e.stopPropagation();
                    stopRecord();
                    kb.textContent = "press key…";
                    const cleanup = () => { window.removeEventListener("keydown", onKey, true); clearTimeout(tm); };
                    const tm = setTimeout(() => { stopRecord(); renderGrid(); }, 10000);
                    const onKey = ev => {
                        if (["Control", "Shift", "Alt", "Meta"].includes(ev.key)) return;
                        ev.preventDefault(); ev.stopPropagation();
                        stopRecord();
                        const nb = getBinds();
                        if (ev.key === "Escape") { delete nb[s.id]; api.settings.set("binds", nb); renderGrid(); return; }
                        if (!(ev.ctrlKey || ev.altKey || ev.shiftKey)) {
                            api.toast("Include Alt, Ctrl, or Shift for soundboard hotkeys", "#e8c478", 2000);
                            renderGrid();
                            return;
                        }
                        nb[s.id] = { ctrl: ev.ctrlKey, alt: ev.altKey, shift: ev.shiftKey, key: ev.key.length === 1 ? ev.key.toLowerCase() : ev.key };
                        api.settings.set("binds", nb);
                        renderGrid();
                    };
                    cancelRecord = cleanup;
                    window.addEventListener("keydown", onKey, true);
                });
                pad.append(
                    api.ui.h("div", { class: "sc-sb-em" }, s.emoji || "🔊"),
                    api.ui.h("div", { class: "sc-sb-nm", title: s.name }, s.name),
                    kb
                );
                if (!s.builtin) {
                    const del = api.ui.h("button", { type: "button", class: "sc-sb-del", title: "Remove clip" }, "×");
                    del.addEventListener("click", async e => {
                        e.stopPropagation();
                        await idbDel(s.id);
                        decodedCache.delete(s.id);
                        const nb = getBinds();
                        if (nb[s.id]) { delete nb[s.id]; api.settings.set("binds", nb); }
                        await refreshCustomList();
                    });
                    pad.append(del);
                }
                gridEl.append(pad);
            }
        };

        const openModal = () => {
            if (modal) { closeModal(); return; }
            const fileIn = document.createElement("input");
            fileIn.type = "file";
            fileIn.accept = "audio/*,.mp3,.wav,.ogg,.m4a,.webm";
            fileIn.multiple = true;
            fileIn.style.display = "none";
            fileIn.addEventListener("change", () => {
                if (fileIn.files && fileIn.files.length) importFiles([...fileIn.files]);
                fileIn.value = "";
            });

            const addBtn = api.ui.h("button", { type: "button", class: "sc-sb-btn pri" }, "+ Upload Audio");
            addBtn.addEventListener("click", () => fileIn.click());
            const stopBtn = api.ui.h("button", { type: "button", class: "sc-sb-btn red" }, "Stop All");
            stopBtn.addEventListener("click", stopAll);
            const closeBtn = api.ui.h("button", { type: "button", class: "sc-sb-btn" }, "Close");
            closeBtn.addEventListener("click", closeModal);

            const lVal = api.ui.h("b", { style: "color:#fff;min-width:30px" }, (api.settings.get("localVol", 75)) + "%");
            const lRange = api.ui.h("input", { type: "range", min: "0", max: "100", value: String(api.settings.get("localVol", 75)) });
            lRange.addEventListener("input", () => {
                const v = Number(lRange.value) || 0;
                lVal.textContent = v + "%";
                api.settings.set("localVol", v);
                syncGains();
            });

            const mVal = api.ui.h("b", { style: "color:#fff;min-width:30px" }, (api.settings.get("micVol", 85)) + "%");
            const mRange = api.ui.h("input", { type: "range", min: "0", max: "100", value: String(api.settings.get("micVol", 85)) });
            mRange.addEventListener("input", () => {
                const v = Number(mRange.value) || 0;
                mVal.textContent = v + "%";
                api.settings.set("micVol", v);
                syncGains();
            });

            gridEl = api.ui.h("div", { class: "sc-sb-grid" });
            const statusText = micMixedStreams > 0 ? "Mic Mix Active" : "Local + WebRTC Mic";
            const box = api.ui.h("div", { class: "sc-sb-box", role: "dialog", "aria-label": "Mic Soundboard" },
                api.ui.h("div", { class: "sc-sb-head" },
                    api.ui.h("h3", null, "Mic Soundboard", api.ui.h("span", { class: "sc-sb-badge" }, statusText)),
                    api.ui.h("div", { style: "display:flex;gap:6px" }, addBtn, stopBtn, closeBtn)),
                api.ui.h("div", { class: "sc-sb-tools" },
                    api.ui.h("div", { class: "sc-sb-vol" }, "Local:", lRange, lVal),
                    api.ui.h("div", { class: "sc-sb-vol" }, "Mic Mix:", mRange, mVal),
                    api.ui.h("span", { style: "margin-left:auto;font-size:11px;color:#71717a" }, "Drop MP3/WAV anywhere here")),
                gridEl, fileIn);

            box.addEventListener("dragover", e => { e.preventDefault(); e.stopPropagation(); });
            box.addEventListener("drop", e => {
                e.preventDefault(); e.stopPropagation();
                if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) importFiles([...e.dataTransfer.files]);
            });

            modal = api.ui.h("div", { class: "sc-sb-bg" }, box);
            modal.addEventListener("mousedown", e => { if (e.target === modal) closeModal(); });
            document.body.append(modal);
            renderGrid();
        };

        // Global hotkey handler (Alt+Shift+S opens deck; bound pad combos trigger sounds immediately)
        api.on(window, "keydown", e => {
            if (e.repeat || cancelRecord) return;
            if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "s") {
                e.preventDefault(); e.stopPropagation();
                openModal();
                return;
            }
            if (modal && e.key === "Escape") {
                e.preventDefault(); e.stopPropagation();
                closeModal();
                return;
            }
            if (!(e.ctrlKey || e.altKey || e.shiftKey)) return;
            const ae = document.activeElement;
            if (ae && (ae.isContentEditable || /^(INPUT|TEXTAREA)$/.test(ae.tagName)) && !e.ctrlKey && !e.altKey) return;
            const k = e.key && e.key.length === 1 ? e.key.toLowerCase() : e.key;
            const binds = getBinds();
            for (const [id, c] of Object.entries(binds)) {
                if (c && !!c.ctrl === e.ctrlKey && !!c.alt === e.altKey && !!c.shift === e.shiftKey && c.key === k) {
                    e.preventDefault(); e.stopPropagation();
                    playSound(id);
                    return;
                }
            }
        }, true);

        this.__openModal = openModal;
        api.cleanup(() => {
            this.__openModal = null;
            closeModal();
            stopAll();
            decodedCache.clear();
            if (playCtx) { try { playCtx.close().catch(() => { }); } catch { } playCtx = null; }
            monitorGain = null; micBusGain = null; micDest = null;
            if (dbPromise) { dbPromise.then(db => { try { db.close(); } catch { } }).catch(() => { }); dbPromise = null; }
        });
    },

    options(api) {
        const self = this;
        const openBtn = api.ui.h("button", { type: "button", class: "fc-btn" }, "Open Soundboard (Alt+Shift+S)");
        openBtn.addEventListener("click", () => {
            if (self.__openModal) self.__openModal();
            else api.toast("Enable Mic Soundboard first", "#e8c478", 1800);
        });
        return [
            api.ui.note("Press Alt+Shift+S anywhere to open your unlimited soundboard. Drag & drop MP3/WAV/OGG clips onto the deck and bind per-pad hotkeys."),
            api.ui.row("Soundboard Deck", openBtn),
            api.ui.row("Mix soundboard into WebRTC mic stream", api.ui.toggle(api.settings.get("mixMic", true) !== false, v => api.settings.set("mixMic", v)))
        ];
    }
});
