// Fake Mute / Deafen: ONE button to the LEFT of the real mic button.
// Everyone in the voice channel sees you as muted / deafened, but your real mic and sound keep working.
// No keyboard shortcuts: the button toggles it, and the settings (Discord Settings > Skycord) choose what it fakes.
//
// How: Discord's desktop client talks to its gateway over a WebSocket using binary ETF
// (wss://gateway.discord.gg/?encoding=etf). The voice state is opcode 4:
//     { op: 4, d: { guild_id, channel_id, self_mute, self_deaf, self_video, flags } }
// We hook WebSocket.send, read that ETF packet at byte level, and flip the self_mute / self_deaf atoms to `true`.
// ETF has no length fields around a value, so the replacement is safe. No Discord internals are needed.
// After each toggle we re-send the last voice state packet so the change shows up for others at once.
let ctl = null; // lets the settings tab talk to the running plugin

window.Skycord.definePlugin({
    id: "voice",
    name: "Fake Mute / Deafen",
    description: "Adds one button (incognito icon) to the left of the real mic button. When it is red, everyone in the voice channel sees you muted and/or deafened while your mic and sound still work. Choose what it fakes below.",
    author: "Skycord",
    version: "9.1.0",
    enabledByDefault: true,
    webpack: false,

    start(api) {
        const ALL = ["mute", "deafen"];
        const targets = () => { const t = api.settings.get("targets", ALL); return Array.isArray(t) && t.length ? t : ALL; };
        const fakeOn = () => !!api.settings.get("fakeOn", false);
        const isOn = kind => fakeOn() && targets().includes(kind === "mute" ? "mute" : "deafen");
        const enc = new TextEncoder();
        const dec = new TextDecoder("utf-8", { fatal: false });

        let stopped = false;
        let lastWs = null;               // the gateway socket
        let lastRaw = null;              // last op-4 packet exactly as Discord sent it (Uint8Array)
        let lastJson = null;             // last JSON op-4 packet (if gateway uses JSON instead of ETF)
        let lastInChannel = false;       // false when the last op-4 was "leave voice" (channel_id = nil)
        const real = { mute: false, deaf: false };
        let seenOp4 = 0, logged = 0;
        // second, independent way in (v9.1.0): Discord's own voiceStateUpdate() on the gateway socket.
        // Used automatically when it is found AND really gets called; then the WebSocket hook below only watches.
        let protoActive = false, protoCalls = 0, protoInstalled = false;
        let lastProto = null;            // { self, arg }: last voiceStateUpdate call with the REAL values
        let frames = 0, binFrames = 0, hookErrs = 0;

        // ---------- minimal ETF reader (only what is needed to find offsets) ----------
        const u16 = (b, i) => (b[i] << 8) | b[i + 1];
        const u32 = (b, i) => ((b[i] * 16777216) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3]);

        // returns the index right after the term that starts at i
        function skip(b, i) {
            const t = b[i++];
            switch (t) {
                case 97: return i + 1;                                   // SMALL_INTEGER
                case 98: return i + 4;                                   // INTEGER
                case 70: return i + 8;                                   // NEW_FLOAT
                case 99: return i + 31;                                  // FLOAT
                case 100: case 118: return i + 2 + u16(b, i);            // ATOM / ATOM_UTF8
                case 115: case 119: return i + 1 + b[i];                 // SMALL_ATOM / SMALL_ATOM_UTF8
                case 104: { let n = b[i++]; while (n--) i = skip(b, i); return i; }              // SMALL_TUPLE
                case 105: { let n = u32(b, i); i += 4; while (n--) i = skip(b, i); return i; }   // LARGE_TUPLE
                case 106: return i;                                      // NIL
                case 107: return i + 2 + u16(b, i);                      // STRING
                case 108: { let n = u32(b, i); i += 4; while (n--) i = skip(b, i); return skip(b, i); } // LIST (+tail)
                case 109: return i + 4 + u32(b, i);                      // BINARY
                case 110: return i + 2 + b[i];                           // SMALL_BIG
                case 111: return i + 5 + u32(b, i);                      // LARGE_BIG
                case 116: { let n = u32(b, i); i += 4; while (n--) { i = skip(b, i); i = skip(b, i); } return i; } // MAP
                default: throw new Error("unsupported ETF tag " + t);
            }
        }

        // text of a binary / atom term at i, or null
        function textAt(b, i) {
            const t = b[i];
            if (t === 109) { const n = u32(b, i + 1); return dec.decode(b.subarray(i + 5, i + 5 + n)); }
            if (t === 100 || t === 118) { const n = u16(b, i + 1); return dec.decode(b.subarray(i + 3, i + 3 + n)); }
            if (t === 115 || t === 119) { const n = b[i + 1]; return dec.decode(b.subarray(i + 2, i + 2 + n)); }
            return null;
        }

        // entries of the map at i: [{ key, vs, ve }] (value start / end offsets)
        function mapEntries(b, i) {
            if (b[i] !== 116) return null;
            let n = u32(b, i + 1);
            let p = i + 5;
            const out = [];
            while (n--) {
                const kEnd = skip(b, p);
                const key = textAt(b, p);
                const vs = kEnd;
                const ve = skip(b, vs);
                out.push({ key, vs, ve });
                p = ve;
            }
            return out;
        }

        // O(1) ASCII byte pre-scan for "self_mute" so 99.9% of non-voice ETF frames skip decoding entirely
        const SELF_MUTE_BYTES = [115, 101, 108, 102, 95, 109, 117, 116, 101];
        function hasSelfMuteBytes(b) {
            const limit = b.length - 9;
            outer: for (let i = 1; i <= limit; i++) {
                if (b[i] !== 115) continue;
                for (let j = 1; j < 9; j++) if (b[i + j] !== SELF_MUTE_BYTES[j]) continue outer;
                return true;
            }
            return false;
        }

        // looks at a binary frame; returns info if it is the voice state (op 4), otherwise null
        function parseOp4(b) {
            if (b.length < 20 || b.length > 2048 || b[0] !== 131 || !hasSelfMuteBytes(b)) return null;
            const top = mapEntries(b, 1);
            if (!top) return null;
            const op = top.find(e => e.key === "op");
            if (!op) return null;
            const opVal = b[op.vs] === 97 ? b[op.vs + 1] : (b[op.vs] === 98 ? u32(b, op.vs + 1) : -1);
            if (opVal !== 4) return null;
            const dE = top.find(e => e.key === "d");
            if (!dE) return null;
            const d = mapEntries(b, dE.vs);
            if (!d) return null;
            const mute = d.find(e => e.key === "self_mute");
            if (!mute) return null;
            const deaf = d.find(e => e.key === "self_deaf") || null;
            const chan = d.find(e => e.key === "channel_id");
            const atomTrue = e => !!e && textAt(b, e.vs) === "true";
            return {
                mute, deaf,
                muteVal: atomTrue(mute),
                deafVal: atomTrue(deaf),
                inChannel: !!chan && textAt(b, chan.vs) !== "nil" && b[chan.vs] !== 106
            };
        }

        // copy of the packet with self_mute / self_deaf set (pass null to leave one of them alone)
        function withValues(b, info, muteVal, deafVal) {
            const edits = [];
            if (muteVal !== null && muteVal !== undefined) edits.push({ e: info.mute, val: muteVal });
            if (deafVal !== null && deafVal !== undefined && info.deaf) edits.push({ e: info.deaf, val: deafVal });
            edits.sort((x, y) => y.e.vs - x.e.vs); // from the end, so earlier offsets stay valid
            let out = b;
            for (const { e, val } of edits) {
                const text = enc.encode(val ? "true" : "false");
                const t = out[e.vs];
                const atom = (t === 119 || t === 115) ? [t, text.length, ...text] : [t, 0, text.length, ...text];
                const n = new Uint8Array(e.vs + atom.length + (out.length - e.ve));
                n.set(out.subarray(0, e.vs), 0);
                n.set(atom, e.vs);
                n.set(out.subarray(e.ve), e.vs + atom.length);
                out = n;
            }
            return out === b ? b.slice() : out;
        }

        const toBytes = d => {
            if (d instanceof ArrayBuffer) return new Uint8Array(d);
            if (ArrayBuffer.isView(d)) return new Uint8Array(d.buffer, d.byteOffset, d.byteLength);
            return null;
        };

        // ---------- the hook ----------
        api.patch(WebSocket.prototype, "send", orig => function (data, ...rest) {
            try {
                frames++;
                const b = toBytes(data);
                if (b) {
                    binFrames++;
                    const info = parseOp4(b);
                    if (info) {
                        lastWs = this;
                        lastRaw = b.slice();
                        lastInChannel = info.inChannel;
                        seenOp4++;
                        // when the voiceStateUpdate hook is working it already faked this packet and knows the real values
                        if (!protoActive) { real.mute = info.muteVal; real.deaf = info.deafVal; }
                        const fm = !stopped && !protoActive && isOn("mute") && !info.muteVal;
                        const fd = !stopped && !protoActive && isOn("deaf") && !info.deafVal && !!info.deaf;
                        if (logged < 8) { logged++; api.log("voice state packet #" + seenOp4 + ": self_mute=" + info.muteVal + " self_deaf=" + info.deafVal + " inChannel=" + info.inChannel + (protoActive ? " (already handled by the voiceStateUpdate hook)" : "") + (fm ? " -> faking mute" : "") + (fd ? " -> faking deafen" : "")); }
                        if (fm || fd) data = withValues(b, info, fm ? true : null, fd ? true : null).buffer;
                    }
                } else if (typeof data === "string" && data.includes('"op":4') && data.includes("self_mute")) {
                    // JSON gateway (web client): same idea
                    const p = JSON.parse(data);
                    if (p && p.op === 4 && p.d && "self_mute" in p.d) {
                        lastWs = this;
                        lastRaw = null;
                        lastJson = data;
                        lastInChannel = !!p.d.channel_id;
                        seenOp4++;
                        if (!protoActive) { real.mute = !!p.d.self_mute; real.deaf = !!p.d.self_deaf; }
                        if (!stopped && !protoActive) {
                            if (isOn("mute")) p.d.self_mute = true;
                            if (isOn("deaf")) p.d.self_deaf = true;
                            data = JSON.stringify(p);
                        }
                    }
                }
            } catch (e) { hookErrs++; if (logged < 12) { logged++; api.log("hook error: " + (e && e.message || e)); } }
            return orig.call(this, data, ...rest);
        });

        // ---------- fallback hook: Discord's own voiceStateUpdate({ guildId, channelId, selfMute, selfDeaf, ... }) ----------
        function installProto() {
            if (stopped || protoInstalled) return true;
            try {
                const C = api.webpack.findByPrototype(["voiceStateUpdate"], "voiceStateUpdate");
                if (!C) return false;
                api.patch(C.prototype, "voiceStateUpdate", orig => function (arg, ...rest) {
                    try {
                        if (arg && typeof arg === "object" && ("selfMute" in arg || "selfDeaf" in arg)) {
                            protoActive = true; protoCalls++;
                            lastProto = { self: this, arg: { ...arg } };   // the REAL values
                            real.mute = !!arg.selfMute; real.deaf = !!arg.selfDeaf;
                            const fm = !stopped && isOn("mute") && !arg.selfMute;
                            const fd = !stopped && isOn("deaf") && !arg.selfDeaf;
                            if (protoCalls <= 4) api.log("voiceStateUpdate #" + protoCalls + ": selfMute=" + !!arg.selfMute + " selfDeaf=" + !!arg.selfDeaf + " channel=" + (arg.channelId || "none") + (fm ? " -> faking mute" : "") + (fd ? " -> faking deafen" : ""));
                            if (fm || fd) { arg = { ...arg }; if (fm) arg.selfMute = true; if (fd) arg.selfDeaf = true; }
                        }
                    } catch (e) { hookErrs++; if (logged < 12) { logged++; api.log("voiceStateUpdate hook error: " + (e && e.message || e)); } }
                    return orig.call(this, arg, ...rest);
                });
                protoInstalled = true;
                api.log("voiceStateUpdate hook installed (second way in)");
                return true;
            } catch (e) { api.log("voiceStateUpdate hook failed: " + (e && e.message || e)); return false; }
        }
        // Discord's modules may not be ready yet: try a few times in the background
        let protoTries = 0;
        const protoTimer = setInterval(() => {
            if (stopped || installProto() || ++protoTries >= 10) clearInterval(protoTimer);
        }, 4000);
        installProto();
        api.cleanup(() => clearInterval(protoTimer));

        // one summary line so the log shows which way in works
        const selfCheck = setTimeout(() => {
            api.log("self-check: websocket sends=" + frames + " (binary " + binFrames + "), voice state packets=" + seenOp4 +
                ", voiceStateUpdate hook " + (protoInstalled ? "installed, calls=" + protoCalls : "NOT found") + ", errors=" + hookErrs +
                (seenOp4 === 0 && protoCalls === 0 ? " | no voice state seen yet: join a voice channel or click the real mute once" : ""));
        }, 25000);
        api.cleanup(() => clearTimeout(selfCheck));

        // Send the last voice state again (with the REAL values; the hooks turn them into the fake ones when on).
        function pushState() {
            try {
                if (protoActive && lastProto && lastProto.self && lastProto.arg && lastProto.arg.channelId) {
                    lastProto.self.voiceStateUpdate({ ...lastProto.arg });
                    return true;
                }
                if (!lastWs || lastWs.readyState !== 1 || !lastInChannel) return false;
                if (lastRaw) {
                    const info = parseOp4(lastRaw);
                    if (!info) return false;
                    lastWs.send(withValues(lastRaw, info, real.mute, real.deaf).buffer);
                    return true;
                }
                if (lastJson) {
                    const p = JSON.parse(lastJson);
                    if (p && p.d) {
                        p.d.self_mute = real.mute;
                        p.d.self_deaf = real.deaf;
                        lastWs.send(JSON.stringify(p));
                        return true;
                    }
                }
                return false;
            } catch (e) { api.log("push failed: " + (e && e.message || e)); return false; }
        }

        // switching the plugin off gives your real state back (runs before the hook is removed)
        api.cleanup(() => { stopped = true; pushState(); });


        let btn = null;
        function setFake(v) {
            api.settings.set("fakeOn", !!v);
            paint();
            const ok = pushState();
            api.log("fake " + targets().join(" + ") + " " + (v ? "ON" : "off") + (ok ? ", voice state re-sent" :
                (lastInChannel ? "" : " (not in a voice channel; it will apply when you join one)") +
                (seenOp4 === 0 && protoCalls === 0 ? " (no voice state seen yet: click the real mute once, or rejoin the channel)" : "")));
        }
        const toggleFake = () => setFake(!fakeOn());
        ctl = { set: setFake, refresh: () => { paint(); pushState(); } };
        api.cleanup(() => { ctl = null; });


        // ---------- the buttons ----------
        api.addStyle(`
            .bc-fakebtn{all:unset;box-sizing:border-box;width:26px;height:28px;border-radius:6px;display:inline-flex;align-items:center;
                justify-content:center;cursor:pointer;flex:none;margin-right:0;color:var(--interactive-normal,#b5bac1);position:relative}
            .bc-fakebtn:hover{background:var(--background-modifier-hover,rgba(255,255,255,.08));color:var(--interactive-hover,#dbdee1)}
            .bc-fakebtn.on{color:#f23f42}
            .bc-fakebtn svg{width:18px;height:18px;display:block}
            section[class*="panels_"] [class*="container_"]:has(.bc-fakebtn){
                gap:2px !important;padding-left:6px !important;padding-right:6px !important;overflow:hidden !important;
            }
            section[class*="panels_"] [class*="container_"]:has(.bc-fakebtn) [class*="avatarWrapper_"]{
                min-width:0 !important;flex:1 1 0px !important;margin-right:2px !important;padding:2px 3px 2px 2px !important;overflow:hidden !important;
            }
            section[class*="panels_"] [class*="container_"]:has(.bc-fakebtn) [class*="nameTag_"]{
                min-width:0 !important;overflow:hidden !important;
            }
            section[class*="panels_"] [class*="container_"]:has(.bc-fakebtn) [class*="buttons_"]{
                display:flex !important;align-items:center !important;flex:0 0 auto !important;gap:1px !important;margin-left:auto !important;
            }
            section[class*="panels_"] [class*="container_"]:has(.bc-fakebtn) [class*="buttons_"] button[class*="button_"],
            section[class*="panels_"] [class*="container_"]:has(.bc-fakebtn) [class*="buttons_"] [class*="button_"][role="button"]{
                width:26px !important;min-width:26px !important;height:28px !important;padding:0 !important;
            }
            section[class*="panels_"] [class*="container_"]:has(.bc-fakebtn) [class*="buttons_"] button[class*="chevronButton_"],
            section[class*="panels_"] [class*="container_"]:has(.bc-fakebtn) [class*="buttons_"] [class*="popoutOpen_"]{
                width:13px !important;min-width:13px !important;padding:0 !important;
            }
            section[class*="panels_"] [class*="container_"]:has(.bc-fakebtn) [class*="buttons_"] svg{
                width:18px !important;height:18px !important;
            }
            section[class*="panels_"] [class*="container_"]:has(.bc-fakebtn) [class*="buttons_"] button[class*="chevronButton_"] svg{
                width:11px !important;height:11px !important;
            }`);

        const NS = "http://www.w3.org/2000/svg";

        // incognito: fedora (crown + brim) over a pair of glasses
        function icon(on) {
            const svg = document.createElementNS(NS, "svg");
            svg.setAttribute("viewBox", "0 0 24 24");
            const add = (tag, attrs) => {
                const el = document.createElementNS(NS, tag);
                for (const k in attrs) el.setAttribute(k, attrs[k]);
                el.setAttribute("fill", "currentColor");
                svg.append(el);
            };
            add("path", { d: "M6.4 10.6 7.8 5.1C8.2 3.9 9.8 3.4 12 3.4s3.8.5 4.2 1.7l1.4 5.5z" });                       // crown
            add("path", { d: "M1.8 12c0-1.3 4.5-2.3 10.2-2.3s10.2 1 10.2 2.3-4.5 2.3-10.2 2.3S1.8 13.3 1.8 12z" });        // brim
            add("circle", { cx: "7.2", cy: "18", r: "3.2" });                                                              // left lens
            add("circle", { cx: "16.8", cy: "18", r: "3.2" });                                                             // right lens
            add("path", { d: "M10 17.2c1.3-.8 2.7-.8 4 0v1.3c-1.3-.8-2.7-.8-4 0z" });                                      // bridge
            if (on) {
                const s = document.createElementNS(NS, "path");
                s.setAttribute("d", "M3.5 3 21 21");
                s.setAttribute("stroke", "currentColor");
                s.setAttribute("stroke-width", "2.4");
                s.setAttribute("stroke-linecap", "round");
                s.setAttribute("fill", "none");
                svg.append(s);
            }
            return svg;
        }

        function paint() {
            if (!btn) return;
            const on = fakeOn();
            btn.classList.toggle("on", on);
            btn.replaceChildren(icon(on));
            const label = "Fake " + targets().join(" + ") + ": " +
                (on ? "ON (others see you " + targets().map(t => t === "mute" ? "muted" : "deafened").join(" + ") + ")" : "off");
            btn.title = label;
            btn.setAttribute("aria-label", label);
        }

        function makeBtn() {
            const el = document.createElement("button");
            el.type = "button";
            el.className = "bc-fakebtn";
            el.setAttribute("data-bc-btn", "fake");
            el.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); toggleFake(); });
            return el;
        }

        // ---------- finding the real buttons ----------
        const MUTE_RE = /(?:^|\b)(mute|unmute|wycisz|wyciszenie|mikrofon|mic)(?:\b|$)/i;
        const DEAF_RE = /(?:^|\b)(deafen|undeafen|dźwięk|ogłuszenie|ogłusz|słuchawki)(?:\b|$)/i;
        const usable = el => !el.hasAttribute("data-bc-btn") &&
            !el.closest("#skycord-panel") &&
                        !el.closest('[role="dialog"],[aria-modal="true"]') &&
            !el.closest('#bsp-card, .bsp-card, [data-bsp]');

        function findButtonsRow() {
            const panels = document.querySelector('section[class*="panels"], [aria-label*="User area"]');
            if (!panels) return null;

            const isValidGroup = group => group && group !== panels && usable(group) && !group.querySelector('[class*="avatar_"]');

            // 1. Prefer the bottom-most account container (the one holding the user's avatar, below any RTC voice panel)
            const accountRows = [...panels.querySelectorAll('div[class*="container_"]')].filter(c => usable(c) && c.querySelector('[class*="avatar_"]'));
            const accountRow = accountRows[accountRows.length - 1];
            if (accountRow) {
                const group = accountRow.querySelector('div[class*="buttons_"], [class*="buttonsContainer_"]');
                if (isValidGroup(group)) return group;
            }

            // 2. Search buttons bottom-up for mic / settings (user area is always the bottom row in section.panels)
            const allBtns = [...panels.querySelectorAll("button, [role='button'], [role='switch']")].filter(usable).reverse();
            const micBtn = allBtns.find(e => MUTE_RE.test((e.getAttribute("aria-label") || e.getAttribute("data-tooltip-content") || "").trim()));
            if (micBtn) {
                const group = micBtn.closest('div[class*="buttons_"], [class*="buttonsContainer_"]') || micBtn.parentElement;
                if (isValidGroup(group)) return group;
            }

            const settingsBtn = allBtns.find(e => /(?:settings|ustawienia)/i.test((e.getAttribute("aria-label") || e.getAttribute("data-tooltip-content") || "").trim()));
            if (settingsBtn) {
                const group = settingsBtn.closest('div[class*="buttons_"], [class*="buttonsContainer_"]') || settingsBtn.parentElement;
                if (isValidGroup(group)) return group;
            }

            // 3. Last buttons_ group in panels
            const groups = [...panels.querySelectorAll('div[class*="buttons_"], [class*="buttonsContainer_"]')].filter(isValidGroup);
            return groups.length ? groups[groups.length - 1] : null;
        }

        function findMicUnit(row) {
            if (!row) return null;
            // Find child inside row that contains the mic button
            const micBtn = [...row.querySelectorAll("button, [role='button'], [role='switch']")].find(e =>
                usable(e) && MUTE_RE.test((e.getAttribute("aria-label") || e.getAttribute("data-tooltip-content") || "").trim())
            );
            if (micBtn) {
                let unit = micBtn;
                while (unit && unit.parentElement && unit.parentElement !== row) {
                    unit = unit.parentElement;
                }
                if (unit && unit.parentElement === row) return unit;
            }
            // If specific mic button not found by regex, the first child (excluding our own button or avatar) in buttons row is the mic unit
            const firstChild = [...row.children].find(c => usable(c) && !c.hasAttribute("data-bc-btn") && !c.querySelector('[class*="avatar_"]'));
            return firstChild || null;
        }

        let placed = false;
        function ensureButtons() {
            const row = findButtonsRow();
            if (!row) return;

            const mUnit = findMicUnit(row);

            // If already correctly placed before mUnit (or as first child) in the bottom user bar row, do nothing
            if (btn && btn.isConnected && btn.parentElement === row) {
                if (mUnit && btn.nextElementSibling === mUnit) return;
                if (!mUnit && row.firstElementChild === btn) return;
            }

            if (!btn) btn = makeBtn();
            if (btn.parentElement) btn.remove();

            if (mUnit) {
                row.insertBefore(btn, mUnit);
            } else {
                row.prepend(btn);
            }
            paint();
            if (!placed) { placed = true; api.log("button added left of the real mic button"); }
        }

        let timer = null;
        api.dom.observe(() => { try { ensureButtons(); } catch (e) { api.log("button error: " + (e && e.message || e)); } }, { throttle: 1000 });   // shared core watcher
        try { ensureButtons(); } catch { }

        const diag = setTimeout(() => {
            if (!placed) {
                try {
                    const sw = [...document.querySelectorAll('[role="switch"]')].map(e => (e.getAttribute("aria-label") || "?").slice(0, 30));
                    api.log("diag: real mic/headphones buttons not found. switches=" + JSON.stringify(sw));
                } catch { }
            }
        }, 20000);

        api.cleanup(() => {
            clearTimeout(timer);
            clearTimeout(diag);
            if (btn) btn.remove();
            btn = null;
        });

        api.__test = { parseOp4, withValues, skip }; // used by the offline test
    },

    options(api) {
        const { row, toggle, chips, note } = api.ui;
        const saved = api.settings.get("targets", ["mute", "deafen"]);
        const sel = (Array.isArray(saved) ? saved : ["mute", "deafen"]).slice();
        return [
            row("Fake voice state (same as the button)", toggle(api.settings.get("fakeOn", false), v => {
                if (ctl) ctl.set(v); else api.settings.set("fakeOn", v);
            })),
            row("The button fakes", chips(["mute", "deafen"], sel, v => {
                api.settings.set("targets", v);
                if (ctl) ctl.refresh();
            })),
            note("One incognito button sits to the left of the real mic button. Red = on: everyone in the channel sees you muted/deafened (whatever is selected above, nothing selected = both) while your real mic and sound keep working. If nothing changes when you switch it on in the middle of a call, click the real mute once or rejoin the channel.")
        ];
    }
});
