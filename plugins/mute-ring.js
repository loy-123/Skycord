// Mute Call Ring: adds an extra button on incoming calls to mute the ringing sound and
// notification without declining, rejecting, or disconnecting the call.
window.Skycord.definePlugin({
    id: "mute-ring",
    name: "Mute Call Ring",
    description: "Adds an extra button when someone calls you on Discord to mute the ringing sound/notification without hanging up or declining.",
    author: "Skycord",
    version: "1.0.0",
    category: "Tools",
    enabledByDefault: true,
    webpack: true,

    start(api) {
        const { h } = api.ui;
        const RING_RE = /call_ringing/i;
        const CALLING_RE = /call_calling/i;
        const ACCEPT_RE = /(?:join\s*call|answer|accept|dołącz|odbierz)/i;
        const DECLINE_RE = /(?:decline|dismiss|ignore|reject|odrzuć|odrzuc|ignoruj|zakończ|rozłącz)/i;
        const CALL_NOTIF_RE = /(?:incoming\s*call|is\s*calling|rozmowa\s*przychodząca|połączenie\s*przychodzące|dzwoni)/i;

        const isTargetSound = name => {
            if (!name) return false;
            const s = String(name);
            if (RING_RE.test(s)) return true;
            if (api.settings.get("muteOutgoing", false) && CALLING_RE.test(s)) return true;
            return false;
        };

        const isSelfUi = el => !el || !!(
            el.closest("#skycord-panel") ||
            el.closest("#bc-mute-ring-pill") ||
            el.closest("#bsp-card, .bsp-card, [data-bsp]")
        );

        // ---------- Stores & active ringing state ----------
        const getStore = name => {
            try { return api.stores && api.stores.get(name); } catch { return null; }
        };
        const getMyId = () => {
            try {
                const us = getStore("UserStore");
                const u = us && us.getCurrentUser && us.getCurrentUser();
                return u && u.id ? String(u.id) : null;
            } catch { return null; }
        };

        const ringingCalls = new Map(); // channelId -> { channelId, startedAt }
        const mutedChannels = new Set(); // per-channel mute for current ring
        const unmutedChannels = new Set(); // per-channel unmute override when autoMute is ON
        let looseMuted = false; // fallback mute flag when channelId isn't exposed yet
        let looseUnmuted = false;
        let lastRingAudioAt = 0;

        const ringPlayers = new Set(); // active AudioPlayer instances for ring sounds
        const ringElements = new Set(); // HTMLMediaElement instances for ring sounds

        const pruneStaleCalls = () => {
            const sel = getStore("SelectedChannelStore");
            let voiceId = null;
            try { voiceId = sel && sel.getVoiceChannelId && sel.getVoiceChannelId(); } catch { }
            if (voiceId && ringingCalls.has(voiceId)) {
                ringingCalls.delete(voiceId);
                mutedChannels.delete(voiceId);
                unmutedChannels.delete(voiceId);
            }
            const cs = getStore("CallStore");
            const myId = getMyId();
            if (cs && typeof cs.getCall === "function" && myId) {
                for (const cid of [...ringingCalls.keys()]) {
                    try {
                        const call = cs.getCall(cid);
                        if (!call) {
                            ringingCalls.delete(cid);
                            mutedChannels.delete(cid);
                            unmutedChannels.delete(cid);
                            continue;
                        }
                        const list = Array.isArray(call.ringing) ? call.ringing : null;
                        if (list && !list.includes(myId)) {
                            ringingCalls.delete(cid);
                            mutedChannels.delete(cid);
                            unmutedChannels.delete(cid);
                        }
                    } catch { }
                }
            }
            if (!ringingCalls.size && !hasActiveRingAudio() && !document.querySelector('[class*="incomingCall"]')) {
                looseMuted = false;
                looseUnmuted = false;
            }
        };

        const syncFromStores = () => {
            const myId = getMyId();
            const seen = new Set();
            let queriedStore = false;
            try {
                const ics = getStore("IncomingCallStore");
                if (ics && (typeof ics.getIncomingCalls === "function" || typeof ics.getIncomingCallChannelIds === "function")) {
                    queriedStore = true;
                    const list = typeof ics.getIncomingCalls === "function" ? ics.getIncomingCalls() : null;
                    if (Array.isArray(list)) {
                        for (const item of list) {
                            const cid = String(item && (item.channelId || (item.channel && item.channel.id) || item.id) || "");
                            if (!cid) continue;
                            seen.add(cid);
                            if (!ringingCalls.has(cid)) ringingCalls.set(cid, { channelId: cid, startedAt: Date.now() });
                        }
                    }
                    if (typeof ics.getIncomingCallChannelIds === "function") {
                        for (const cid of (ics.getIncomingCallChannelIds() || [])) {
                            const id = String(cid);
                            seen.add(id);
                            if (!ringingCalls.has(id)) ringingCalls.set(id, { channelId: id, startedAt: Date.now() });
                        }
                    }
                }
            } catch { }
            try {
                const cs = getStore("CallStore");
                if (cs && typeof cs.getCalls === "function" && myId) {
                    queriedStore = true;
                    const calls = cs.getCalls();
                    const entries = Array.isArray(calls) ? calls : (calls && typeof calls === "object" ? Object.values(calls) : []);
                    for (const call of entries) {
                        if (!call || !call.channelId) continue;
                        const ringing = Array.isArray(call.ringing) ? call.ringing : [];
                        if (ringing.includes(myId)) {
                            const cid = String(call.channelId);
                            seen.add(cid);
                            if (!ringingCalls.has(cid)) ringingCalls.set(cid, { channelId: cid, startedAt: Date.now() });
                        }
                    }
                }
            } catch { }
            if (queriedStore) {
                for (const cid of [...ringingCalls.keys()]) {
                    if (!seen.has(cid)) {
                        ringingCalls.delete(cid);
                        mutedChannels.delete(cid);
                        unmutedChannels.delete(cid);
                    }
                }
            }
            pruneStaleCalls();
        };

        const hasActiveRingAudio = () => {
            for (const p of ringPlayers) {
                if (p && !p.__bcStopped) return true;
            }
            for (const el of ringElements) {
                if (el && !el.ended && (!el.paused || el.__bcPausedByMute)) return true;
            }
            return (Date.now() - lastRingAudioAt) < 4000 && ringingCalls.size > 0;
        };

        const activeChannelId = () => {
            for (const cid of ringingCalls.keys()) return cid;
            return null;
        };

        const isActivelyRinging = () => {
            if (ringingCalls.size > 0) return true;
            if (hasActiveRingAudio()) return true;
            if (document.querySelector('[class*="incomingCall"]')) return true;
            return false;
        };

        const isMutedFor = channelId => {
            const cid = channelId ? String(channelId) : null;
            if (cid) {
                if (unmutedChannels.has(cid)) return false;
                if (api.settings.get("autoMute", false)) return true;
                if (api.settings.get("globalMute", false)) return true;
                return mutedChannels.has(cid);
            }
            if (looseUnmuted) return false;
            if (api.settings.get("autoMute", false)) return true;
            if (api.settings.get("globalMute", false)) return true;
            return looseMuted;
        };

        const shouldSilence = () => {
            const cid = activeChannelId();
            return isMutedFor(cid);
        };

        // ---------- Audio element muting / unmuting ----------
        const elListeners = new Map(); // HTMLMediaElement -> { onPlay, onEnded }
        const applyElMute = (el, ownerPlayer) => {
            if (!el || typeof el !== "object") return;
            ringElements.add(el);
            el.__bcRing = true;
            if (!elListeners.has(el)) {
                const onPlay = () => { if (shouldSilence()) el.muted = true; };
                const onEnded = () => { el.__bcPausedByMute = false; ringElements.delete(el); };
                el.addEventListener("play", onPlay);
                el.addEventListener("ended", onEnded);
                elListeners.set(el, { onPlay, onEnded });
            }
            const muteNow = shouldSilence();
            if (muteNow) {
                el.muted = true;
            } else if (el.__bcMutedByUs) {
                el.muted = false;
            }
            el.__bcMutedByUs = muteNow;
            if (ownerPlayer) ownerPlayer.__bcEl = el;
        };

        const syncAudioMuteState = () => {
            const mute = shouldSilence();
            for (const p of [...ringPlayers]) {
                if (!p) { ringPlayers.delete(p); continue; }
                try {
                    if (p.__bcEl) {
                        p.__bcEl.muted = mute;
                        p.__bcEl.__bcMutedByUs = mute;
                        if (!mute && p.__bcEl.paused && !p.__bcStopped && isActivelyRinging()) {
                            p.__bcEl.play().catch(() => { });
                        }
                    }
                    if (p._audio && typeof p._audio.then === "function") {
                        p._audio.then(el => {
                            if (!el) return;
                            el.muted = mute;
                            el.__bcMutedByUs = mute;
                            if (!mute && el.paused && !p.__bcStopped && isActivelyRinging()) {
                                el.play().catch(() => { });
                            }
                        }).catch(() => { });
                    } else if (p._audio && typeof p._audio === "object") {
                        p._audio.muted = mute;
                        p._audio.__bcMutedByUs = mute;
                    }
                } catch { }
            }
            for (const el of [...ringElements]) {
                if (!el) { ringElements.delete(el); continue; }
                try {
                    el.muted = mute;
                    el.__bcMutedByUs = mute;
                    if (!mute && el.paused && el.__bcPausedByMute && isActivelyRinging()) {
                        el.__bcPausedByMute = false;
                        el.play().catch(() => { });
                    }
                } catch { }
            }
        };

        // ---------- UI helpers ----------
        api.addStyle(`
            .bc-mr-btn{
                all:unset;box-sizing:border-box;
                display:inline-flex;align-items:center;justify-content:center;gap:6px;
                width:40px;height:40px;min-width:40px;border-radius:50%;
                cursor:pointer;flex:none;position:relative;
                background:rgba(255,255,255,.12);
                color:var(--interactive-active,#f2f3f5);
                border:1px solid rgba(255,255,255,.1);
                transition:background .15s ease,color .15s ease,border-color .15s ease,transform .1s ease;
            }
            .bc-mr-btn:hover{background:rgba(255,255,255,.22);color:#fff}
            .bc-mr-btn:active{transform:scale(.95)}
            .bc-mr-btn.bc-mr-muted{
                background:#da373c;color:#fff;border-color:rgba(255,255,255,.18);
                box-shadow:0 2px 10px rgba(218,55,60,.4);
            }
            .bc-mr-btn.bc-mr-muted:hover{background:#a12828}
            .bc-mr-btn svg{width:20px;height:20px;display:block;pointer-events:none}

            #bc-mute-ring-pill{
                position:fixed;top:46px;left:50%;transform:translateX(-50%);
                z-index:99990;display:none;align-items:center;gap:10px;
                padding:6px 8px 6px 12px;border-radius:999px;
                background:var(--background-floating,rgba(17,19,24,.95));
                color:var(--text-normal,#f2f3f5);
                border:1px solid rgba(255,255,255,.12);
                box-shadow:0 10px 28px rgba(0,0,0,.48);
                font-family:var(--font-primary,sans-serif);font-size:12.5px;font-weight:600;
                user-select:none;pointer-events:auto;
            }
            #bc-mute-ring-pill .bc-mr-pill-dot{
                width:8px;height:8px;border-radius:50%;flex:none;
                background:#23a559;box-shadow:0 0 8px rgba(35,165,89,.7);
            }
            #bc-mute-ring-pill.bc-mr-muted .bc-mr-pill-dot{
                background:#da373c;box-shadow:0 0 8px rgba(218,55,60,.7);
            }
            #bc-mute-ring-pill .bc-mr-pill-btn{
                all:unset;box-sizing:border-box;display:inline-flex;align-items:center;gap:6px;
                padding:5px 11px;border-radius:999px;cursor:pointer;font-size:12px;font-weight:600;
                background:rgba(255,255,255,.12);color:#fff;transition:background .15s ease;
            }
            #bc-mute-ring-pill .bc-mr-pill-btn:hover{background:rgba(255,255,255,.2)}
            #bc-mute-ring-pill.bc-mr-muted .bc-mr-pill-btn{background:#da373c}
            #bc-mute-ring-pill.bc-mr-muted .bc-mr-pill-btn:hover{background:#a12828}
            #bc-mute-ring-pill .bc-mr-pill-btn svg{width:15px;height:15px;display:block}
        `);

        const NS = "http://www.w3.org/2000/svg";
        const bellIcon = muted => {
            const svg = document.createElementNS(NS, "svg");
            svg.setAttribute("viewBox", "0 0 24 24");
            svg.setAttribute("fill", "none");
            svg.setAttribute("stroke", "currentColor");
            svg.setAttribute("stroke-width", "2");
            svg.setAttribute("stroke-linecap", "round");
            svg.setAttribute("stroke-linejoin", "round");
            const p = (d) => {
                const el = document.createElementNS(NS, "path");
                el.setAttribute("d", d);
                svg.append(el);
            };
            if (muted) {
                p("M8.7 3A6 6 0 0 1 18 8a21.3 21.3 0 0 0 .6 5");
                p("M17 17H3s3-2 3-9a4.67 4.67 0 0 1 .3-1.7");
                p("M10.3 21a1.94 1.94 0 0 0 3.4 0");
                p("m2 2 20 20");
            } else {
                p("M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9");
                p("M10.3 21a1.94 1.94 0 0 0 3.4 0");
            }
            return svg;
        };

        const getCallerLabel = channelId => {
            try {
                const cs = getStore("ChannelStore");
                const us = getStore("UserStore");
                const ch = channelId && cs && cs.getChannel ? cs.getChannel(channelId) : null;
                if (ch) {
                    if (ch.name) return ch.name;
                    if (Array.isArray(ch.recipients) && ch.recipients.length === 1 && us && us.getUser) {
                        const u = us.getUser(ch.recipients[0]);
                        if (u) return u.globalName || u.global_name || u.username;
                    }
                    if (Array.isArray(ch.recipients) && ch.recipients.length > 1) return "Group Call";
                }
            } catch { }
            return "Incoming Call";
        };

        const toggleMute = channelId => {
            const cid = channelId || activeChannelId();
            const currentlyMuted = isMutedFor(cid);
            if (currentlyMuted) {
                if (cid) {
                    mutedChannels.delete(String(cid));
                    unmutedChannels.add(String(cid));
                } else {
                    looseMuted = false;
                    looseUnmuted = true;
                }
                if (api.settings.get("globalMute", false)) api.settings.set("globalMute", false);
            } else {
                if (cid) {
                    mutedChannels.add(String(cid));
                    unmutedChannels.delete(String(cid));
                } else {
                    looseMuted = true;
                    looseUnmuted = false;
                }
            }
            syncAudioMuteState();
            paintAll();
            try {
                api.toast(
                    !currentlyMuted
                        ? "Call ring muted (call stays connected)"
                        : "Call ring unmuted",
                    !currentlyMuted ? "#da373c" : "#23a559",
                    2000
                );
            } catch { }
        };

        const getFiberChannelId = el => {
            try {
                const key = Object.keys(el).find(k => k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$"));
                let f = key ? el[key] : null;
                for (let i = 0; f && i < 20; i++, f = f.return) {
                    const p = f.memoizedProps || f.pendingProps;
                    if (!p) continue;
                    if (p.channel && p.channel.id) return String(p.channel.id);
                    if (p.channelId && /^\d{15,}$/.test(String(p.channelId))) return String(p.channelId);
                }
            } catch { }
            return null;
        };

        const findCallActionBars = () => {
            const found = [];
            const seenRow = new Set();
            const isPanelArea = el => !!el.closest('section[class*="panels"], [aria-label*="User area"], li[id^="chat-messages-"]');

            // 1. Direct incoming call containers
            for (const box of document.querySelectorAll('[class*="incomingCall"], [class*="incomingCallInner"]')) {
                if (isSelfUi(box) || isPanelArea(box)) continue;
                const btns = [...box.querySelectorAll('button, [role="button"]')].filter(b => !isSelfUi(b) && !b.hasAttribute("data-bc-mr"));
                if (btns.length < 2) continue;
                const row = findSharedButtonRow(btns, box);
                if (row && !seenRow.has(row)) {
                    seenRow.add(row);
                    found.push({ row, container: box, channelId: getFiberChannelId(box) || activeChannelId() });
                }
            }

            // 2. Scoped fallback for incoming call dialogs (avoid scanning all [class*="wrapper_"] buttons in Discord)
            if (found.length || !ringingCalls.size) return found;
            const allBtns = [...document.querySelectorAll('[role="dialog"] button, [class*="incomingCall"] button, [class*="callContainer"] button')]
                .filter(b => !isSelfUi(b) && !isPanelArea(b) && !b.hasAttribute("data-bc-mr"));

            const btnText = b => ((b.getAttribute("aria-label") || b.getAttribute("data-tooltip-content") || b.textContent || "")).trim();
            const declines = allBtns.filter(b => DECLINE_RE.test(btnText(b)));
            for (const dec of declines) {
                const container = dec.closest('[class*="incomingCall"], [class*="callContainer"], [role="dialog"]') || dec.parentElement?.parentElement;
                if (!container || isSelfUi(container) || isPanelArea(container)) continue;
                const peers = [...container.querySelectorAll('button, [role="button"]')].filter(b => !isSelfUi(b) && !b.hasAttribute("data-bc-mr"));
                const acc = peers.find(b => b !== dec && ACCEPT_RE.test(btnText(b)));
                if (!acc) continue;
                const row = findSharedButtonRow([acc, dec], container);
                if (row && !seenRow.has(row)) {
                    seenRow.add(row);
                    found.push({ row, container, channelId: getFiberChannelId(container) || activeChannelId() });
                }
            }
            return found;
        };

        function findSharedButtonRow(btns, limitBox) {
            if (btns.length < 2) return null;
            const b0 = btns[0], b1 = btns[1];
            let p = b0.parentElement;
            while (p && p !== limitBox && p !== document.body) {
                if (p.contains(b1)) {
                    // Verify horizontal button row with few children (not the huge whole card)
                    if (p.children.length <= 8) return p;
                }
                p = p.parentElement;
            }
            return b0.parentElement === limitBox ? limitBox : (b0.parentElement || null);
        }

        const mountedBtns = new Set();

        const paintBtn = btn => {
            const cid = btn.dataset.bcMrChannel || activeChannelId();
            const muted = isMutedFor(cid);
            btn.classList.toggle("bc-mr-muted", muted);
            btn.replaceChildren(bellIcon(muted));
            const label = muted
                ? "Ring muted (call active) — click to unmute"
                : "Mute ring sound & notification (without hanging up)";
            btn.title = label;
            btn.setAttribute("aria-label", label);
            btn.setAttribute("aria-pressed", muted ? "true" : "false");
        };

        // Fallback floating pill
        const pillDot = h("i", { class: "bc-mr-pill-dot" });
        const pillLabel = h("span", null, "Incoming Call");
        const pillBtn = h("button", { type: "button", class: "bc-mr-pill-btn" });
        const pill = h("div", { id: "bc-mute-ring-pill" }, pillDot, pillLabel, pillBtn);
        pillBtn.addEventListener("click", e => {
            e.preventDefault();
            e.stopPropagation();
            toggleMute(activeChannelId());
        });

        const paintPill = hasInline => {
            const showFallback = api.settings.get("floatingFallback", true);
            const active = isActivelyRinging();
            if (!showFallback || !active || hasInline) {
                if (pill.style.display !== "none" && pill.style.display !== "") pill.style.display = "none";
                return;
            }
            const cid = activeChannelId();
            const muted = isMutedFor(cid);
            pill.classList.toggle("bc-mr-muted", muted);
            pillLabel.textContent = getCallerLabel(cid) + (muted ? " (Ring Muted)" : "");
            pillBtn.replaceChildren(bellIcon(muted), h("span", null, muted ? "Unmute Ring" : "Mute Ring"));
            if (!pill.isConnected) document.body.append(pill);
            if (pill.style.display !== "flex") pill.style.display = "flex";
        };

        const paintAll = () => {
            let activeInline = 0;
            for (const btn of [...mountedBtns]) {
                if (!btn.isConnected) {
                    mountedBtns.delete(btn);
                    continue;
                }
                activeInline++;
                paintBtn(btn);
            }
            paintPill(activeInline > 0);
        };

        const ensureUi = () => {
            syncFromStores();
            if (!ringingCalls.size && !mountedBtns.size && !hasActiveRingAudio() && !document.querySelector('[class*="incomingCall"]')) {
                if (pill.style.display !== "none" && pill.style.display !== "") pill.style.display = "none";
                return;
            }
            const bars = (ringingCalls.size || document.querySelector('[class*="incomingCall"]')) ? findCallActionBars() : [];
            for (const { row, channelId } of bars) {
                let btn = row.querySelector('[data-bc-mr="1"]');
                if (!btn) {
                    btn = document.createElement("button");
                    btn.type = "button";
                    btn.className = "bc-mr-btn";
                    btn.setAttribute("data-bc-mr", "1");
                    btn.setAttribute("data-bc-btn", "mute-ring");
                    btn.addEventListener("click", e => {
                        e.preventDefault();
                        e.stopPropagation();
                        toggleMute(btn.dataset.bcMrChannel || activeChannelId());
                    });

                    // Match sibling button size/shape subtly when available
                    const sib = [...row.querySelectorAll("button")].find(b => !b.hasAttribute("data-bc-mr"));
                    if (sib) {
                        try {
                            const rect = sib.getBoundingClientRect();
                            const cs = getComputedStyle(sib);
                            if (rect.height >= 28 && rect.height <= 48) {
                                btn.style.height = Math.round(rect.height) + "px";
                                btn.style.minWidth = Math.round(rect.height) + "px";
                                btn.style.width = Math.round(rect.height) + "px";
                            }
                            if (cs.borderRadius && cs.borderRadius !== "0px") {
                                btn.style.borderRadius = cs.borderRadius;
                            }
                        } catch { }
                    }
                    row.append(btn);
                    mountedBtns.add(btn);
                }
                if (channelId) btn.dataset.bcMrChannel = channelId;
                else delete btn.dataset.bcMrChannel;
                paintBtn(btn);
            }
            paintAll();
            syncAudioMuteState();
        };

        // ---------- 1. Hook Discord's internal AudioPlayer class ----------
        let uiDelayTimer = 0;
        const scheduleUiSoon = () => {
            if (uiDelayTimer) return;
            uiDelayTimer = setTimeout(() => { uiDelayTimer = 0; try { ensureUi(); syncActivePoll(); } catch { } }, 30);
        };
        let audioClassPatched = false;
        const patchAudioClass = () => {
            if (audioClassPatched) return true;
            let AP = null;
            try {
                AP = api.webpack.findBy("mr-audio-cls", ["could not play audio"],
                    e => typeof e === "function" && e.prototype && typeof e.prototype.play === "function");
            } catch { }
            if (!AP) {
                try {
                    AP = api.webpack.findByPrototype(["ensureAudio", "loop", "play"], "ensureAudio");
                } catch { }
            }
            if (!AP || !AP.prototype) return false;
            audioClassPatched = true;

            if (typeof AP.prototype.ensureAudio === "function") {
                api.patch(AP.prototype, "ensureAudio", orig => function (...args) {
                    const res = orig.apply(this, args);
                    const snd = this && (this.audio || this.name || this._name);
                    if (isTargetSound(snd)) {
                        this.__bcStopped = false;
                        ringPlayers.add(this);
                        lastRingAudioAt = Date.now();
                        if (res && typeof res.then === "function") {
                            return res.then(el => {
                                if (el) applyElMute(el, this);
                                return el;
                            });
                        }
                        if (res && typeof res === "object") applyElMute(res, this);
                    }
                    return res;
                });
            }

            for (const m of ["play", "loop"]) {
                if (typeof AP.prototype[m] !== "function") continue;
                api.patch(AP.prototype, m, orig => function (...args) {
                    const snd = this && (this.audio || this.name || this._name);
                    if (isTargetSound(snd)) {
                        this.__bcStopped = false;
                        ringPlayers.add(this);
                        lastRingAudioAt = Date.now();
                        try {
                            if (this._audio && typeof this._audio.then === "function") {
                                this._audio.then(el => { if (el) applyElMute(el, this); }).catch(() => { });
                            } else if (this._audio && typeof this._audio === "object") {
                                applyElMute(this._audio, this);
                            }
                        } catch { }
                        scheduleUiSoon();
                    }
                    return orig.apply(this, args);
                });
            }

            for (const m of ["stop", "destroyAudio", "pause"]) {
                if (typeof AP.prototype[m] !== "function") continue;
                api.patch(AP.prototype, m, orig => function (...args) {
                    if (ringPlayers.has(this) && m !== "pause") {
                        this.__bcStopped = true;
                        ringPlayers.delete(this);
                    }
                    return orig.apply(this, args);
                });
            }
            api.log("hooked AudioPlayer for ring muting");
            return true;
        };

        // ---------- 2. Hook SoundActions (playSound) as backup ----------
        let soundModulePatched = false;
        const patchSoundModule = () => {
            if (soundModulePatched) return true;
            let mod = null;
            try { mod = api.webpack.findByProps(["playSound", "stopSound"], "playSound"); } catch { }
            if (!mod) {
                try { mod = api.webpack.findByProps(["playSound"], "playSound"); } catch { }
            }
            if (!mod || typeof mod.playSound !== "function") return false;
            soundModulePatched = true;
            api.patch(mod, "playSound", orig => function (id, ...rest) {
                if (isTargetSound(id)) {
                    lastRingAudioAt = Date.now();
                    scheduleUiSoon();
                    if (!audioClassPatched && shouldSilence()) return;
                }
                return orig.call(this, id, ...rest);
            });
            api.log("hooked SoundModule.playSound");
            return true;
        };

        // ---------- 3. HTMLMediaElement.prototype.play safety net ----------
        if (typeof HTMLMediaElement !== "undefined" && HTMLMediaElement.prototype && typeof HTMLMediaElement.prototype.play === "function") {
            api.patch(HTMLMediaElement.prototype, "play", orig => function (...args) {
                try {
                    const isMediaInChat = this.controls || (this.isConnected && this.closest && this.closest('li[id^="chat-messages-"], [class*="audioPlayer"], [class*="mediaPlayer"]'));
                    if (!isMediaInChat && !this.isConnected && (this.__bcRing || (this.loop && isActivelyRinging()))) {
                        applyElMute(this, null);
                    }
                } catch { }
                return orig.apply(this, args);
            });
        }

        // ---------- 4. Notification sound / popup suppression when muted ----------
        if (typeof window.Notification === "function") {
            const OrigNotif = window.Notification;
            const WrappedNotif = function (title, options) {
                const opts = options && typeof options === "object" ? { ...options } : {};
                const text = String(title || "") + " " + String(opts.body || "");
                const looksLikeCall = isActivelyRinging() || CALL_NOTIF_RE.test(text);
                if (looksLikeCall && shouldSilence() && api.settings.get("muteNotifSound", true)) {
                    if (api.settings.get("blockDesktopNotif", false)) {
                        const stub = Object.create(OrigNotif.prototype);
                        stub.close = () => { };
                        stub.addEventListener = () => { };
                        stub.removeEventListener = () => { };
                        return stub;
                    }
                    opts.silent = true;
                }
                return new OrigNotif(title, opts);
            };
            WrappedNotif.prototype = OrigNotif.prototype;
            try { Object.defineProperty(WrappedNotif, "permission", { get: () => OrigNotif.permission, configurable: true }); } catch { }
            try { if (OrigNotif.requestPermission) WrappedNotif.requestPermission = OrigNotif.requestPermission.bind(OrigNotif); } catch { }
            try { if ("maxActions" in OrigNotif) WrappedNotif.maxActions = OrigNotif.maxActions; } catch { }
            try {
                window.Notification = WrappedNotif;
                api.cleanup(() => { if (window.Notification === WrappedNotif) window.Notification = OrigNotif; });
            } catch { }
        }

        // ---------- 5. Flux call events ----------
        const onCallEvent = payload => {
            try {
                const cid = payload && payload.channelId ? String(payload.channelId) : null;
                if (!cid) return;
                const myId = getMyId();
                if (payload.type === "CALL_DELETE") {
                    ringingCalls.delete(cid);
                    mutedChannels.delete(cid);
                    unmutedChannels.delete(cid);
                } else {
                    const list = Array.isArray(payload.ringing) ? payload.ringing : [];
                    const isRingingMe = myId ? list.includes(myId) : list.length > 0;
                    if (isRingingMe) {
                        if (!ringingCalls.has(cid)) ringingCalls.set(cid, { channelId: cid, startedAt: Date.now() });
                    } else {
                        ringingCalls.delete(cid);
                        mutedChannels.delete(cid);
                        unmutedChannels.delete(cid);
                    }
                }
                pruneStaleCalls();
                syncAudioMuteState();
                ensureUi();
                syncActivePoll();
            } catch { }
        };

        const onVoiceSelect = payload => {
            try {
                const cid = payload && payload.channelId ? String(payload.channelId) : null;
                if (cid && ringingCalls.has(cid)) {
                    ringingCalls.delete(cid);
                    mutedChannels.delete(cid);
                    unmutedChannels.delete(cid);
                    syncAudioMuteState();
                    ensureUi();
                    syncActivePoll();
                }
            } catch { }
        };

        const bindFlux = () => {
            if (!api.flux || !api.flux.get()) return false;
            api.flux.subscribe("CALL_CREATE", onCallEvent);
            api.flux.subscribe("CALL_UPDATE", onCallEvent);
            api.flux.subscribe("CALL_DELETE", onCallEvent);
            api.flux.subscribe("VOICE_CHANNEL_SELECT", onVoiceSelect);
            return true;
        };

        let pollTimer = 0;
        function syncActivePoll() {
            const active = ringingCalls.size > 0 || mountedBtns.size > 0 || hasActiveRingAudio();
            if (active && !pollTimer) {
                pollTimer = setInterval(() => {
                    if (document.hidden) return;
                    try { ensureUi(); } catch { }
                    if (!ringingCalls.size && !mountedBtns.size && !hasActiveRingAudio()) {
                        clearInterval(pollTimer);
                        pollTimer = 0;
                    }
                }, 2000);
            } else if (!active && pollTimer) {
                clearInterval(pollTimer);
                pollTimer = 0;
            }
        }

        let fluxBound = bindFlux();
        let hookTries = 0;
        const retryTimer = setInterval(() => {
            if (!audioClassPatched) patchAudioClass();
            if (!audioClassPatched && !soundModulePatched) patchSoundModule();
            if (!fluxBound) fluxBound = bindFlux();
            if ((audioClassPatched && fluxBound) || ++hookTries >= 12) {
                clearInterval(retryTimer);
            }
        }, 3000);

        patchAudioClass();
        if (!audioClassPatched) patchSoundModule();

        api.dom.observe(() => {
            if (fluxBound && !ringingCalls.size && !mountedBtns.size && !hasActiveRingAudio()) return;
            try { ensureUi(); syncActivePoll(); } catch { }
        }, { throttle: 900 });

        try { ensureUi(); syncActivePoll(); } catch { }

        this.__ctl = {
            refresh: () => { syncAudioMuteState(); ensureUi(); syncActivePoll(); },
            isMuted: () => shouldSilence(),
            toggle: () => toggleMute(activeChannelId())
        };

        api.cleanup(() => {
            clearInterval(retryTimer);
            if (pollTimer) { clearInterval(pollTimer); pollTimer = 0; }
            clearTimeout(uiDelayTimer);
            for (const [el, { onPlay, onEnded }] of elListeners) {
                try {
                    el.removeEventListener("play", onPlay);
                    el.removeEventListener("ended", onEnded);
                    if (el.__bcMutedByUs) el.muted = false;
                    delete el.__bcMutedByUs;
                    delete el.__bcRing;
                } catch { }
            }
            elListeners.clear();
            for (const p of ringPlayers) {
                try {
                    if (p && p.__bcEl && p.__bcEl.__bcMutedByUs) {
                        p.__bcEl.muted = false;
                        delete p.__bcEl.__bcMutedByUs;
                    }
                } catch { }
            }
            for (const b of mountedBtns) { try { b.remove(); } catch { } }
            mountedBtns.clear();
            try { pill.remove(); } catch { }
            ringPlayers.clear();
            ringElements.clear();
            ringingCalls.clear();
            mutedChannels.clear();
            unmutedChannels.clear();
            this.__ctl = null;
        });

        return true;
    },

    options(api) {
        const { row, toggle, note } = api.ui;
        const refresh = () => { try { if (this.__ctl) this.__ctl.refresh(); } catch { } };
        return [
            row("Auto-mute all incoming call rings", toggle(api.settings.get("autoMute", false), v => {
                api.settings.set("autoMute", v);
                refresh();
            })),
            row("Keep ring muted across calls until unmuted", toggle(api.settings.get("globalMute", false), v => {
                api.settings.set("globalMute", v);
                refresh();
            })),
            row("Silence OS notification sound when ring is muted", toggle(api.settings.get("muteNotifSound", true), v => {
                api.settings.set("muteNotifSound", v);
            })),
            row("Hide OS notification popup when ring is muted", toggle(api.settings.get("blockDesktopNotif", false), v => {
                api.settings.set("blockDesktopNotif", v);
            })),
            row("Also cover outgoing calling sound (call_calling)", toggle(api.settings.get("muteOutgoing", false), v => {
                api.settings.set("muteOutgoing", v);
                refresh();
            })),
            row("Show floating fallback pill if native card is hidden", toggle(api.settings.get("floatingFallback", true), v => {
                api.settings.set("floatingFallback", v);
                refresh();
            })),
            note("When someone calls you, a bell button appears alongside Join and Decline. Clicking it mutes the ringtone and notification sound for that call without declining or hanging up, and resets automatically when the call ends.")
        ];
    }
});
