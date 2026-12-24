// No DM VC Timeout: prevents Discord from automatically kicking you out of a DM or Group DM
// voice call after waiting alone for more than 3 minutes.
//
// How it works (dual-layer protection):
//  1. Client-side guard: patches Discord's selectVoiceChannel(null) / disconnect() so automated
//     3-minute idle call disconnects are blocked while you're waiting alone in a DM / Group DM.
//  2. Server-side guard: if Discord's gateway closes the idle DM/Group DM call at 3:00 anyway
//     (VOICE_STATE_UPDATES -> channelId: null / CALL_DELETE), automatically and silently rejoins
//     the voice call without re-ringing the other person.
//  3. Manual leave always wins: clicking Disconnect / Leave Call / Rozłącz or switching to another
//     voice channel immediately pauses protection so you can always leave normally.
window.Skycord.definePlugin({
    id: "no-dm-vc-timeout",
    name: "No DM VC Timeout",
    description: "Stops Discord from disconnecting you after waiting alone for 3+ minutes in a DM or Group DM voice call (blocks client timeout & silently rejoins if kicked by server).",
    author: "Skycord",
    version: "1.0.0",
    category: "Tools",
    enabledByDefault: true,
    webpack: true,

    start(api) {
        const SCS = api.stores.get("SelectedChannelStore");
        const CS = api.stores.get("ChannelStore");
        const VSS = api.stores.get("VoiceStateStore");
        const US = api.stores.get("UserStore");
        if (!SCS || !CS || !VSS) return false;

        const voiceActions = api.webpack.findByProps(["selectVoiceChannel"]);
        if (!voiceActions || typeof voiceActions.selectVoiceChannel !== "function") return false;

        const cfg = {
            dm: () => api.settings.get("dm", true) !== false,
            group: () => api.settings.get("group", true) !== false,
            silentRejoin: () => api.settings.get("silentRejoin", true) !== false,
            toasts: () => api.settings.get("toasts", true) !== false,
            dismissNotice: () => api.settings.get("dismissNotice", true) !== false,
            hideClyde: () => api.settings.get("hideClyde", true) !== false,
            maxWaitMin: () => Math.max(0, Number(api.settings.get("maxWaitMin", 0)) || 0)
        };

        // Matches Discord's Clyde 3-minute idle call disconnect message (English + Polish + generic)
        const CLYDE_IDLE_RE = /bandwidth\s+patrol|by\s+yourself\s+in\s+this\s+call|alone\s+in\s+this\s+call|save\s+bandwidth|doesn['’]t\s+grow\s+on\s+trees|sam(?:a)?\s+w\s+tej\s+rozmowie|wi[eę]cej\s+ni[zż]\s+3\s+minut|oszcz[eę]dz\w*\s+przepustowo/i;

        // Armed whenever Clyde's 3-min bandwidth patrol fires (100% proof Discord is about to auto-disconnect!)
        let idleKickDetectedUntil = 0;
        let lastUserKeyAt = 0;
        const armIdleKickGuard = (channelId) => {
            idleKickDetectedUntil = Date.now() + 10000;
            if (channelId && isProtectedDmChannel(channelId)) {
                trackedDmId = String(channelId);
                if (!sessionStartedAt) sessionStartedAt = Date.now();
                if (!aloneSince) aloneSince = Date.now() - 180000;
            }
        };

        const isClydeIdleText = txt => typeof txt === "string" && txt.length > 0 && CLYDE_IDLE_RE.test(txt);

        const isClydeIdleMsgObj = msg => {
            if (!msg || typeof msg !== "object") return false;
            const content = typeof msg.content === "string" ? msg.content : "";
            if (!isClydeIdleText(content)) return false;
            const a = msg.author;
            if (!a) return true;
            return String(a.id || "") === "1" || String(a.username || "").toLowerCase() === "clyde" || !!a.bot || ((msg.flags || 0) & 64) !== 0;
        };

        // 0. Block Clyde's 3-min "bandwidth patrol" message BEFORE it ever reaches chat or Message Logger,
        //    AND immediately arm the idle-kick guard for the selectVoiceChannel(null) call that follows right after!
        const msgActions = api.webpack.findByProps(["sendBotMessage"]) || api.webpack.findByProps(["receiveMessage"]);
        if (msgActions) {
            if (typeof msgActions.sendBotMessage === "function") {
                api.patch(msgActions, "sendBotMessage", orig => function (channelId, content, ...rest) {
                    if (isClydeIdleText(content)) {
                        armIdleKickGuard(channelId);
                        if (cfg.hideClyde()) {
                            api.log("Suppressed Clyde 3-min bandwidth patrol bot message & armed kick guard.");
                            return;
                        }
                    }
                    return orig.apply(this, [channelId, content, ...rest]);
                });
            }
            if (typeof msgActions.receiveMessage === "function") {
                api.patch(msgActions, "receiveMessage", orig => function (channelId, msg, ...rest) {
                    if (isClydeIdleMsgObj(msg)) {
                        armIdleKickGuard(channelId || (msg && msg.channel_id));
                        if (cfg.hideClyde()) {
                            api.log("Suppressed Clyde 3-min bandwidth patrol receiveMessage & armed kick guard.");
                            return;
                        }
                    }
                    return orig.apply(this, [channelId, msg, ...rest]);
                });
            }
        }

        const fluxDisp = api.flux.get && api.flux.get();
        if (fluxDisp && typeof fluxDisp.dispatch === "function") {
            api.patch(fluxDisp, "dispatch", orig => function (action, ...rest) {
                if (action && action.type === "MESSAGE_CREATE" && isClydeIdleMsgObj(action.message)) {
                    armIdleKickGuard(action.channelId || (action.message && action.message.channel_id));
                    if (cfg.hideClyde()) {
                        api.log("Blocked Clyde 3-min bandwidth patrol Flux MESSAGE_CREATE & armed kick guard.");
                        return;
                    }
                }
                return orig.apply(this, [action, ...rest]);
            });
        }

        let stopped = false;

        // DOM failsafe: hide any Clyde bandwidth patrol message or Message Logger ghost already on screen
        const sweepClydeDom = () => {
            if (stopped || !cfg.hideClyde()) return;
            try {
                const ol = document.querySelector('ol[data-list-id="chat-messages"]');
                if (!ol) return;
                const rows = ol.children;
                for (let i = 0; i < rows.length; i++) {
                    const row = rows[i];
                    if (row.__scClydeDone || row.style.display === "none") continue;
                    const id = row.id || "";
                    if (!id.startsWith("chat-messages-") && !row.classList.contains("blx-del")) continue;
                    row.__scClydeDone = 1;
                    const txt = row.textContent || "";
                    if (CLYDE_IDLE_RE.test(txt)) {
                        row.style.display = "none";
                    }
                }
            } catch { }
        };
        api.dom.observe(sweepClydeDom, { throttle: 1500 });
        sweepClydeDom();

        const myUserId = () => {
            try {
                const u = US && US.getCurrentUser && US.getCurrentUser();
                return u ? String(u.id) : null;
            } catch { return null; }
        };

        const getChannel = cid => {
            if (!cid) return null;
            try { return CS.getChannel ? CS.getChannel(String(cid)) : null; }
            catch { return null; }
        };

        const isProtectedDmChannel = cid => {
            const ch = getChannel(cid);
            if (!ch) return false;
            if (ch.type === 1) return cfg.dm();
            if (ch.type === 3) return cfg.group();
            return false;
        };

        const getVoiceChannelId = () => {
            try { return SCS.getVoiceChannelId ? (SCS.getVoiceChannelId() || null) : null; }
            catch { return null; }
        };

        const getParticipantCount = cid => {
            if (!cid) return 0;
            try {
                const states = VSS.getVoiceStatesForChannel && VSS.getVoiceStatesForChannel(String(cid));
                if (states && typeof states === "object") return Object.keys(states).length;
            } catch { }
            return 0;
        };

        // ---- State (persisted across plugin hot-reloads via sessionStorage so timers never reset mid-call) ----
        const SESS_KEY = "skycord_nodm_vc_state_v1";
        let trackedDmId = null;       // Currently active protected DM / Group DM voice channel ID
        let sessionStartedAt = 0;     // When we first entered this DM/Group DM call
        let aloneSince = 0;           // Timestamp since participantCount <= 1
        let manualLeaveUntil = 0;     // Grace window after user intentionally clicks Disconnect / switches VC
        let rejoinTimer = null;
        let isAutoRejoining = false;
        let rejoinHistory = [];       // Anti-loop burst protection timestamps
        let preventedCount = 0;

        try {
            const saved = JSON.parse(sessionStorage.getItem(SESS_KEY) || "null");
            const curInit = getVoiceChannelId();
            if (saved && curInit && String(saved.cid) === String(curInit) && isProtectedDmChannel(curInit)) {
                trackedDmId = String(curInit);
                sessionStartedAt = Number(saved.sessionStartedAt) || Date.now();
                aloneSince = Number(saved.aloneSince) || 0;
            }
        } catch { }

        const persistSessionState = () => {
            try {
                if (trackedDmId) {
                    sessionStorage.setItem(SESS_KEY, JSON.stringify({ cid: trackedDmId, sessionStartedAt, aloneSince }));
                } else {
                    sessionStorage.removeItem(SESS_KEY);
                }
            } catch { }
        };

        const clearRejoinTimer = () => {
            if (rejoinTimer) {
                clearTimeout(rejoinTimer);
                rejoinTimer = null;
            }
        };

        const markManualLeave = (ms = 5500) => {
            manualLeaveUntil = Math.max(manualLeaveUntil, Date.now() + ms);
            idleKickDetectedUntil = 0;
            trackedDmId = null;
            aloneSince = 0;
            sessionStartedAt = 0;
            clearRejoinTimer();
            persistSessionState();
        };

        const isManualLeaveActive = () => Date.now() <= manualLeaveUntil;

        const isWithinMaxWait = () => {
            const maxMin = cfg.maxWaitMin();
            if (!maxMin) return true; // 0 = unlimited
            if (!sessionStartedAt) return true;
            return (Date.now() - sessionStartedAt) < (maxMin * 60 * 1000);
        };

        const notifyPrevented = reason => {
            preventedCount++;
            api.log(reason + " (total prevented: " + preventedCount + ")");
            if (cfg.toasts()) {
                api.toast("Stayed in DM call — 3-min timeout prevented", "#67d691", 2800);
            }
        };

        // Dismiss Discord's "You were disconnected because you were alone in the call for more than 3 minutes" dialog if it pops up
        const dismissIdleModalSoon = () => {
            if (!cfg.dismissNotice()) return;
            const check = () => {
                if (stopped) return;
                try {
                    const dialogs = document.querySelectorAll('[role="dialog"], [aria-modal="true"]');
                    for (const dlg of dialogs) {
                        if (dlg.closest && dlg.closest("#skycord-panel")) continue;
                        const txt = (dlg.textContent || "").toLowerCase();
                        const isIdleKick =
                            (txt.includes("3 minute") || txt.includes("3 minut") || txt.includes("alone") || txt.includes("sam w") || txt.includes("nikogo")) &&
                            (txt.includes("disconnect") || txt.includes("rozłącz") || txt.includes("połączen") || txt.includes("call"));
                        if (!isIdleKick) continue;
                        const btn = dlg.querySelector('button[type="submit"], button[class*="lookFilled"], button[aria-label*="Close" i], button[aria-label*="Zamknij" i], button');
                        if (btn) {
                            btn.click();
                            api.log("Dismissed idle-disconnect modal.");
                            break;
                        }
                    }
                } catch { }
            };
            setTimeout(check, 250);
            setTimeout(check, 900);
        };

        // Sync state with Discord's current voice channel & participants
        const syncCurrentCall = () => {
            if (stopped) return;
            const cur = getVoiceChannelId();
            if (cur && isProtectedDmChannel(cur)) {
                if (trackedDmId !== cur) {
                    trackedDmId = cur;
                    if (!sessionStartedAt) sessionStartedAt = Date.now();
                    aloneSince = 0;
                    clearRejoinTimer();
                }
                const count = getParticipantCount(cur);
                if (count <= 1) {
                    if (!aloneSince) aloneSince = Date.now();
                } else {
                    aloneSince = 0;
                    // Someone joined — reset wait clock for max-wait cap
                    sessionStartedAt = Date.now();
                }
                persistSessionState();
            } else if (cur) {
                // Connected to a server VC or unprotected channel
                trackedDmId = null;
                aloneSince = 0;
                sessionStartedAt = 0;
                clearRejoinTimer();
                persistSessionState();
            }
        };

        // Schedule a silent rejoin if Discord's server kicked us from the DM / Group DM call
        const scheduleSilentRejoin = (cid, source) => {
            if (stopped || !cid || !cfg.silentRejoin()) return;
            if (isManualLeaveActive()) return;
            if (!isProtectedDmChannel(cid)) return;
            if (!isWithinMaxWait()) {
                api.log("Max wait limit reached — allowing disconnect.");
                trackedDmId = null;
                aloneSince = 0;
                sessionStartedAt = 0;
                return;
            }

            // Burst guard: prevent infinite loops on network drop / block / group kick
            const now = Date.now();
            rejoinHistory = rejoinHistory.filter(t => (now - t) < 30000);
            if (rejoinHistory.length >= 4) {
                api.log("Paused auto-rejoin (too many rapid disconnects — check connection or permissions).");
                trackedDmId = null;
                aloneSince = 0;
                return;
            }

            clearRejoinTimer();
            rejoinTimer = setTimeout(() => {
                rejoinTimer = null;
                if (stopped || isManualLeaveActive()) return;
                if (!isProtectedDmChannel(cid)) return;
                const cur = getVoiceChannelId();
                if (cur) return; // Already back in a VC

                rejoinHistory.push(Date.now());
                isAutoRejoining = true;
                try {
                    // selectVoiceChannel(cid) joins the DM/Group DM VC silently without re-ringing anyone
                    voiceActions.selectVoiceChannel(String(cid));
                    trackedDmId = String(cid);
                    aloneSince = Date.now();
                    notifyPrevented("Silently rejoined DM/Group VC after " + source);
                    dismissIdleModalSoon();
                } catch (e) {
                    api.log("Silent rejoin error:", e);
                } finally {
                    setTimeout(() => { isAutoRejoining = false; }, 1200);
                }
            }, 700);
        };

        // ---- 1. Detect intentional user Disconnect / Leave Call clicks ----
        const DISCONNECT_LABEL_RE = /disconnect|leave\s*call|leave\s*voice|hang\s*up|end\s*call|rozłącz|opuść\s*(połączenie|rozmowę|kanał)|zakończ\s*połączenie/i;

        const isDisconnectElement = target => {
            if (!target || !target.closest) return false;
            const btn = target.closest('button, [role="button"], [role="menuitem"]');
            if (!btn) return false;
            const aria = (btn.getAttribute("aria-label") || "") + " " + (btn.getAttribute("title") || "");
            if (DISCONNECT_LABEL_RE.test(aria)) return true;
            const cls = typeof btn.className === "string" ? btn.className : "";
            if (/disconnect/i.test(cls)) return true;
            // Context menu item text ("Disconnect" / "Rozłącz")
            if (btn.getAttribute("role") === "menuitem") {
                const txt = (btn.textContent || "").trim();
                if (/^(disconnect|leave\s*call|rozłącz|opuść)$/i.test(txt)) return true;
            }
            // Red hangup button inside call control bar
            if (/red|danger/i.test(cls) && btn.closest('[class*="callContainer"], [class*="voiceCall"], [class*="wrapper_"], [class*="actionButtons"], [class*="panels"]')) {
                const innerText = (btn.textContent || "").trim();
                if (!innerText || DISCONNECT_LABEL_RE.test(innerText)) return true;
            }
            return false;
        };

        const onUserPointer = e => {
            if (!e.isTrusted) return;
            if (isDisconnectElement(e.target)) {
                markManualLeave(5500);
            }
        };

        api.on(document, "pointerdown", onUserPointer, true);
        api.on(document, "click", onUserPointer, true);
        api.on(window, "keydown", e => { if (e && e.isTrusted) lastUserKeyAt = Date.now(); }, true);

        // ---- 2. Layer 1: Patch Discord's selectVoiceChannel (+ disconnect if present) ----
        const isIdleKickArmed = () => Date.now() <= idleKickDetectedUntil;
        const isRecentUserKeybind = () => (Date.now() - lastUserKeyAt) <= 450;

        const shouldBlockAutomatedDisconnect = () => {
            if (isManualLeaveActive()) return false;
            const cur = getVoiceChannelId() || trackedDmId;
            if (!cur || !isProtectedDmChannel(cur)) return false;
            if (!isWithinMaxWait()) return false;
            // 100% certain: Clyde's 3-min bandwidth patrol message JUST fired right before this disconnect!
            if (isIdleKickArmed()) return true;
            const count = getParticipantCount(cur);
            if (count > 1) return false; // Never interfere if other people are in the call
            // Never block if the user just pressed a keyboard shortcut (e.g. Discord Disconnect keybind)
            if (isRecentUserKeybind()) return false;
            const aloneMs = aloneSince ? (Date.now() - aloneSince) : 0;
            // Any automated non-click, non-keybind disconnect while alone in a DM/Group DM for 15s+ is Discord's idle kick
            if (aloneMs >= 15000) return true;
            try {
                const stack = String(new Error().stack || "").toLowerCase();
                if (stack.includes("idle") || stack.includes("timeout") || stack.includes("callstore") || stack.includes("ringing")) {
                    return true;
                }
            } catch { }
            return false;
        };

        api.patch(voiceActions, "selectVoiceChannel", orig => function (channelId, ...rest) {
            // Intentional switch or join to another channel
            if (channelId) {
                if (!isAutoRejoining) {
                    clearRejoinTimer();
                    if (isProtectedDmChannel(channelId)) {
                        trackedDmId = String(channelId);
                        sessionStartedAt = Date.now();
                        aloneSince = Date.now();
                    } else {
                        trackedDmId = null;
                        sessionStartedAt = 0;
                        aloneSince = 0;
                    }
                    persistSessionState();
                }
                return orig.apply(this, [channelId, ...rest]);
            }

            // channelId === null -> disconnect request
            if (shouldBlockAutomatedDisconnect()) {
                aloneSince = Date.now(); // Reset 3-minute window
                persistSessionState();
                notifyPrevented("Blocked client 3-min idle selectVoiceChannel(null)");
                dismissIdleModalSoon();
                return;
            }

            // Allowed disconnect (manual leave or non-DM call)
            trackedDmId = null;
            aloneSince = 0;
            sessionStartedAt = 0;
            clearRejoinTimer();
            persistSessionState();
            return orig.apply(this, [channelId, ...rest]);
        });

        if (typeof voiceActions.disconnect === "function") {
            api.patch(voiceActions, "disconnect", orig => function (...args) {
                if (shouldBlockAutomatedDisconnect()) {
                    aloneSince = Date.now();
                    persistSessionState();
                    notifyPrevented("Blocked client 3-min idle disconnect()");
                    dismissIdleModalSoon();
                    return;
                }
                trackedDmId = null;
                aloneSince = 0;
                sessionStartedAt = 0;
                clearRejoinTimer();
                persistSessionState();
                return orig.apply(this, args);
            });
        }

        // ---- 3. Layer 2: Flux listeners for server-side idle kick & state tracking ----
        api.flux.subscribe("VOICE_CHANNEL_SELECT", ev => {
            if (stopped || !ev) return;
            const nextCid = ev.channelId ? String(ev.channelId) : null;
            if (nextCid) {
                if (isProtectedDmChannel(nextCid)) {
                    if (trackedDmId !== nextCid) {
                        trackedDmId = nextCid;
                        if (!sessionStartedAt) sessionStartedAt = Date.now();
                        aloneSince = getParticipantCount(nextCid) <= 1 ? Date.now() : 0;
                    }
                    clearRejoinTimer();
                } else {
                    trackedDmId = null;
                    aloneSince = 0;
                    sessionStartedAt = 0;
                    clearRejoinTimer();
                }
            } else if (trackedDmId && !isManualLeaveActive()) {
                const aloneMs = aloneSince ? (Date.now() - aloneSince) : 0;
                if (isIdleKickArmed() || (!isRecentUserKeybind() && aloneMs >= 30000)) {
                    scheduleSilentRejoin(trackedDmId, "VOICE_CHANNEL_SELECT(null)");
                } else {
                    trackedDmId = null;
                    aloneSince = 0;
                    sessionStartedAt = 0;
                    persistSessionState();
                }
            }
        });

        api.flux.subscribe("VOICE_STATE_UPDATES", ev => {
            if (stopped || !ev || !Array.isArray(ev.voiceStates)) return;
            const me = myUserId();
            for (const vs of ev.voiceStates) {
                if (!vs) continue;
                const uid = vs.userId ? String(vs.userId) : "";
                const cid = vs.channelId ? String(vs.channelId) : null;

                if (me && uid === me) {
                    if (cid && isProtectedDmChannel(cid)) {
                        trackedDmId = cid;
                        if (!sessionStartedAt) sessionStartedAt = Date.now();
                        const cnt = getParticipantCount(cid);
                        if (cnt <= 1) { if (!aloneSince) aloneSince = Date.now(); }
                        else { aloneSince = 0; sessionStartedAt = Date.now(); }
                        clearRejoinTimer();
                    } else if (!cid && trackedDmId && !isManualLeaveActive()) {
                        const aloneMs = aloneSince ? (Date.now() - aloneSince) : 0;
                        // Server disconnected us while waiting alone in DM / Group DM
                        if (isIdleKickArmed() || (!isRecentUserKeybind() && aloneMs >= 30000)) {
                            scheduleSilentRejoin(trackedDmId, "server VOICE_STATE_UPDATE");
                        } else {
                            trackedDmId = null;
                            aloneSince = 0;
                            sessionStartedAt = 0;
                            persistSessionState();
                        }
                    } else if (cid && !isProtectedDmChannel(cid)) {
                        trackedDmId = null;
                        aloneSince = 0;
                        sessionStartedAt = 0;
                        clearRejoinTimer();
                    }
                } else if (trackedDmId) {
                    // Someone else joined or left our tracked DM/Group DM call
                    const cnt = getParticipantCount(trackedDmId);
                    if (cnt > 1) {
                        aloneSince = 0;
                        sessionStartedAt = Date.now();
                    } else if (!aloneSince) {
                        aloneSince = Date.now();
                    }
                }
            }
        });

        api.flux.subscribe("CALL_DELETE", ev => {
            if (stopped || !ev || !ev.channelId) return;
            const cid = String(ev.channelId);
            if (trackedDmId && cid === trackedDmId && !isManualLeaveActive()) {
                const aloneMs = aloneSince ? (Date.now() - aloneSince) : 0;
                if (isIdleKickArmed() || (!isRecentUserKeybind() && aloneMs >= 20000)) {
                    scheduleSilentRejoin(trackedDmId, "server CALL_DELETE");
                }
            }
        });

        api.flux.subscribe("CHANNEL_DELETE", ev => {
            const cid = ev && ev.channel && ev.channel.id ? String(ev.channel.id) : null;
            if (cid && cid === trackedDmId) {
                trackedDmId = null;
                aloneSince = 0;
                sessionStartedAt = 0;
                clearRejoinTimer();
            }
        });

        // Lightweight background sync (only does real work when inside a DM / Group DM call)
        syncCurrentCall();
        const iv = setInterval(syncCurrentCall, 5000);

        api.cleanup(() => {
            stopped = true;
            clearInterval(iv);
            clearRejoinTimer();
        });

        return true;
    },

    options(api) {
        const { row, toggle, select, note } = api.ui;
        return [
            row("1-on-1 DM Calls", "Prevent 3-minute idle disconnect in private DM voice calls.",
                toggle(api.settings.get("dm", true) !== false, v => api.settings.set("dm", v))),
            row("Group DM Calls", "Prevent 3-minute idle disconnect in Group DM voice calls.",
                toggle(api.settings.get("group", true) !== false, v => api.settings.set("group", v))),
            row("Silent Auto-Rejoin (Server Kick)", "If Discord's server closes the empty call at 3:00, automatically rejoin silently without ringing anyone.",
                toggle(api.settings.get("silentRejoin", true) !== false, v => api.settings.set("silentRejoin", v))),
            row("Show Notification Toast", "Display a brief toast whenever a 3-minute timeout is prevented.",
                toggle(api.settings.get("toasts", true) !== false, v => api.settings.set("toasts", v))),
            row("Auto-Dismiss Idle Popup", "Automatically close Discord's 'disconnected for being alone 3 minutes' notice if it appears.",
                toggle(api.settings.get("dismissNotice", true) !== false, v => api.settings.set("dismissNotice", v))),
            row("Hide Clyde 3-Min Warning", "Completely block Clyde's 'bandwidth patrol / alone for 3 minutes' chat message from ever showing up.",
                toggle(api.settings.get("hideClyde", true) !== false, v => api.settings.set("hideClyde", v))),
            row("Max Wait Limit", "Optional safety limit so you don't stay in a call forever if you walk away.",
                select([
                    ["0", "Unlimited"],
                    ["15", "15 minutes"],
                    ["30", "30 minutes"],
                    ["60", "60 minutes"],
                    ["120", "2 hours"]
                ], String(api.settings.get("maxWaitMin", 0)), v => api.settings.set("maxWaitMin", Number(v) || 0))),
            note("Works automatically in DMs and Group DMs. Clicking Discord's normal Disconnect button or switching channels always leaves immediately.")
        ];
    }
});
