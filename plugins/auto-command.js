// Auto Command & Popup Clicker:
//  - Runs persistently in the background on a locked channel even after you switch to other channels/servers.
//  - Never acts on any other channel until you explicitly tell it to switch.
//  - Supports slash commands (/cmd) and plain phrases/prefix commands (!cmd) in background via Discord API & Slate.
//  - Automatically clicks matching bot component buttons (e.g. "krolewska" -> "👑 Królewska (300k)") both on-screen and in background.
//  - Right-click the robot icon in the chat bar for an inline settings & control popover.
window.Skycord.definePlugin({
    id: "auto-command",
    name: "Auto Command & Clicker",
    description: "Repeats a command/phrase and clicks bot popup buttons on a locked channel (keeps working in background when you switch channels). Right-click the robot icon in chat for settings.",
    author: "Skycord",
    version: "2.0.0",
    category: "Tools",
    enabledByDefault: true,
    webpack: true,

    start(api) {
        const { h } = api.ui;

        // ---------- Helpers ----------
        const norm = s => String(s || "")
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .replace(/ł/g, "l").replace(/Ł/g, "L")
            .toLowerCase()
            .replace(/\s+/g, " ")
            .trim();

        const splitTargets = s => String(s || "")
            .split(/[,;\n]/)
            .map(norm)
            .filter(Boolean);

        const sleep = ms => new Promise(r => setTimeout(r, ms));
        const DISCORD_EPOCH = 1420070400000n;
        const nonceSnowflake = () => {
            try {
                return String(((BigInt(Date.now()) - DISCORD_EPOCH) << 22n) | BigInt(Math.floor(Math.random() * 4194304)));
            } catch {
                return String(Date.now()) + Math.floor(Math.random() * 1000);
            }
        };
        const snowflakeMs = id => {
            try { return Number((BigInt(id) >> 22n) + DISCORD_EPOCH); }
            catch { return 0; }
        };

        const getStore = name => {
            try { return api.stores && api.stores.get(name); } catch { return null; }
        };
        const getSelectedChannelId = () => {
            try {
                const sc = getStore("SelectedChannelStore");
                if (sc && typeof sc.getChannelId === "function") return sc.getChannelId() || null;
            } catch { }
            const m = /\/channels\/(?:@me|\d+)\/(\d+)/.exec(location.pathname);
            return m ? m[1] : null;
        };
        const getChannelObj = cid => {
            if (!cid) return null;
            try {
                const cs = getStore("ChannelStore");
                return cs && cs.getChannel ? cs.getChannel(cid) : null;
            } catch { return null; }
        };
        const getChannelLabel = cid => {
            if (!cid) return "Not locked";
            const ch = getChannelObj(cid);
            if (ch) {
                if (ch.name) return "#" + ch.name;
                if (Array.isArray(ch.recipients) && ch.recipients.length) {
                    try {
                        const us = getStore("UserStore");
                        const u = us && us.getUser && us.getUser(ch.recipients[0]);
                        if (u) return "@" + (u.globalName || u.global_name || u.username);
                    } catch { }
                }
                return "DM " + cid;
            }
            return "Channel " + cid;
        };

        let MessageActions = null;
        let RestAPI = null;
        let SessionMod = null;
        const resolveModules = () => {
            if (!MessageActions) {
                try { MessageActions = api.webpack.findByProps(["sendMessage", "editMessage"], "sendMessage"); } catch { }
            }
            if (!RestAPI) {
                try {
                    RestAPI = api.webpack.findBy("ac-rest", ['.set("X-Audit-Log-Reason",'], o => o && typeof o.post === "function" && typeof o.get === "function")
                        || api.webpack.findByProps(["get", "post", "patch"], "post")
                        || api.webpack.find(o => o && typeof o.get === "function" && typeof o.post === "function" && typeof o.patch === "function" && typeof o.del === "function");
                } catch { }
            }
            if (!SessionMod) {
                try { SessionMod = api.webpack.findByProps(["getSessionId"], "getSessionId"); } catch { }
            }
        };
        resolveModules();

        const getSessionId = () => {
            resolveModules();
            try {
                if (SessionMod && typeof SessionMod.getSessionId === "function") {
                    const s = SessionMod.getSessionId();
                    if (s) return s;
                }
            } catch { }
            try {
                const auth = getStore("AuthenticationStore");
                if (auth && typeof auth.getSessionId === "function") {
                    const s = auth.getSessionId();
                    if (s) return s;
                }
            } catch { }
            return undefined;
        };
        const getAuthToken = () => {
            try {
                const auth = getStore("AuthenticationStore") || api.webpack.findByProps(["getToken"], "getToken");
                return auth && typeof auth.getToken === "function" ? auth.getToken() : null;
            } catch { return null; }
        };

        // ---------- Settings accessors & strict channel locking ----------
        const getCmd = () => String(api.settings.get("commandText", "") || "").trim();
        const getIntervalMs = () => Math.max(1000, Math.round((Number(api.settings.get("intervalSec", 15)) || 15) * 1000));
        const getJitterMs = () => Math.max(0, Math.round((Number(api.settings.get("jitterSec", 0)) || 0) * 1000));
        const getSendMode = () => String(api.settings.get("sendMode", "smart") || "smart");
        const getLockedChannelId = () => String(api.settings.get("lockedChannelId", "") || "").trim();
        const isAutoClickOn = () => !!api.settings.get("autoClickEnabled", false);
        const getBtnTargets = () => splitTargets(api.settings.get("buttonTargets", "krolewska"));
        const getMsgFilters = () => splitTargets(api.settings.get("messageFilter", ""));
        const getClickDelayMs = () => Math.max(50, Math.min(10000, Math.round(Number(api.settings.get("clickDelayMs", 350)) || 350)));

        // Strict target channel: ONLY works on the locked channel (pins current channel if none locked yet)
        const ensureLockedChannel = () => {
            let cid = getLockedChannelId();
            if (!cid) {
                const cur = getSelectedChannelId();
                if (cur) {
                    cid = cur;
                    api.settings.set("lockedChannelId", cid);
                }
            }
            return cid || null;
        };
        const getTargetChannelId = () => getLockedChannelId() || null;

        // ---------- Runtime state ----------
        let stopped = false;
        let running = false; // auto-send starts OFF on client launch for safety
        let sendTimer = null;
        let nextSendAt = 0;
        let sendBusy = false;
        let sentCount = 0;
        let clickedCount = 0;
        let lastStatus = "Idle";
        let clickArmedAt = Date.now();

        const slashCmdCache = new Map(); // `${channelId}:${cmdName}` -> command object
        const clickedBtns = new WeakSet();
        const clickedMsgSig = new Map(); // msgId -> { sig, at }
        const recentlyUpdated = new Map(); // msgId -> timestamp
        const pendingClickTimers = new Set();

        // Passive read-only capture of slash command schemas if user sends one manually
        try {
            api.patch(window, "fetch", orig => function (input, init) {
                try {
                    const url = typeof input === "string" ? input : (input && input.url) || "";
                    if (url.includes("/interactions") && init && init.body) {
                        let raw = null;
                        if (typeof init.body === "string") raw = init.body;
                        else if (typeof FormData !== "undefined" && init.body instanceof FormData) raw = init.body.get("payload_json");
                        if (typeof raw === "string") {
                            const p = JSON.parse(raw);
                            if (p && p.type === 2 && p.data && p.data.application_command && p.channel_id) {
                                const cmdObj = p.data.application_command;
                                const key = p.channel_id + ":" + norm(cmdObj.name || p.data.name || "");
                                slashCmdCache.set(key, cmdObj);
                            }
                        }
                    }
                } catch { }
                return orig.call(this, input, init);
            });
        } catch { }

        // ---------- Background REST Interaction helpers (work in any channel!) ----------
        async function postInteraction(payload) {
            resolveModules();
            // 1. Try RestAPI with JSON body first (standard for type 3 and works for type 2 without attachments)
            if (RestAPI && typeof RestAPI.post === "function") {
                try {
                    await RestAPI.post({ url: "/interactions", body: payload });
                    return true;
                } catch (err) {
                    // For type 2 slash commands, some Discord routes prefer multipart/form-data payload_json
                    if (payload.type === 2) {
                        const token = getAuthToken();
                        if (token && typeof FormData !== "undefined") {
                            const fd = new FormData();
                            fd.append("payload_json", JSON.stringify(payload));
                            const r = await fetch("https://discord.com/api/v9/interactions", {
                                method: "POST",
                                headers: { Authorization: token },
                                body: fd
                            });
                            if (r.ok) return true;
                        }
                    }
                    throw err;
                }
            }
            const token = getAuthToken();
            if (!token) throw new Error("No RestAPI or auth token");
            const r = await fetch("https://discord.com/api/v9/interactions", {
                method: "POST",
                headers: { Authorization: token, "Content-Type": "application/json" },
                body: JSON.stringify(payload)
            });
            if (!r.ok) throw new Error("HTTP " + r.status);
            return true;
        }

        async function resolveSlashCommand(channelId, cmdName) {
            const key = channelId + ":" + norm(cmdName);
            if (slashCmdCache.has(key)) return slashCmdCache.get(key);

            resolveModules();
            const target = norm(cmdName);
            const url = `/channels/${channelId}/application-commands/search?type=1&query=${encodeURIComponent(cmdName)}&limit=25&include_applications=true`;
            let cmds = null;
            if (RestAPI && typeof RestAPI.get === "function") {
                try {
                    const res = await RestAPI.get({ url });
                    cmds = res && res.body && res.body.application_commands;
                } catch { }
            }
            if (!Array.isArray(cmds)) {
                const token = getAuthToken();
                if (token) {
                    try {
                        const r = await fetch("https://discord.com/api/v9" + url, { headers: { Authorization: token } });
                        if (r.ok) {
                            const j = await r.json();
                            cmds = j && j.application_commands;
                        }
                    } catch { }
                }
            }
            if (Array.isArray(cmds)) {
                const exact = cmds.find(c => norm(c && c.name) === target) || cmds.find(c => norm(c && c.name).startsWith(target));
                if (exact) {
                    slashCmdCache.set(key, exact);
                    return exact;
                }
            }
            return null;
        }

        function buildSlashOptions(cmd, rawArgs) {
            if (!rawArgs || !Array.isArray(cmd.options) || !cmd.options.length) return [];
            const tokens = rawArgs.trim().split(/\s+/);
            const firstTok = norm(tokens[0]);

            // Subcommand group (type 2)
            const grp = cmd.options.find(o => o.type === 2 && norm(o.name) === firstTok);
            if (grp) {
                const rest = tokens.slice(1).join(" ");
                const grpOpts = buildSlashOptions(grp, rest);
                return [{ type: 2, name: grp.name, options: grpOpts }];
            }

            // Subcommand (type 1)
            const sub = cmd.options.find(o => o.type === 1 && norm(o.name) === firstTok);
            if (sub) {
                const rest = tokens.slice(1).join(" ");
                const subOpts = buildSlashOptions(sub, rest);
                return [{ type: 1, name: sub.name, options: subOpts }];
            }

            // Positional fill for simple single/multi options (with NaN guard for int/float)
            const nonSub = cmd.options.filter(o => o.type !== 1 && o.type !== 2);
            if (!nonSub.length) return [];
            const parseTyped = (o, raw) => {
                if (o.type === 4) { const n = parseInt(raw, 10); return Number.isFinite(n) ? n : null; }
                if (o.type === 10) { const n = parseFloat(raw); return Number.isFinite(n) ? n : null; }
                if (o.type === 5) return /^(true|1|yes|tak)$/i.test(raw);
                return raw;
            };
            if (nonSub.length === 1) {
                const o = nonSub[0];
                const val = parseTyped(o, rawArgs.trim());
                return val === null ? [] : [{ type: o.type, name: o.name, value: val }];
            }
            const out = [];
            for (let i = 0; i < Math.min(tokens.length, nonSub.length); i++) {
                const o = nonSub[i];
                const val = parseTyped(o, tokens[i]);
                if (val !== null) out.push({ type: o.type, name: o.name, value: val });
            }
            return out;
        }

        async function sendSlashViaApi(channelId, text) {
            const clean = text.replace(/^\/+/, "").trim();
            const spaceIdx = clean.search(/\s/);
            const cmdName = spaceIdx > 0 ? clean.slice(0, spaceIdx) : clean;
            const rawArgs = spaceIdx > 0 ? clean.slice(spaceIdx + 1).trim() : "";

            const cmd = await resolveSlashCommand(channelId, cmdName);
            if (!cmd) return { ok: false, reason: "Slash command /" + cmdName + " not found in " + getChannelLabel(channelId) };

            const ch = getChannelObj(channelId);
            const payload = {
                type: 2,
                application_id: cmd.application_id,
                channel_id: channelId,
                nonce: nonceSnowflake(),
                data: {
                    version: cmd.version,
                    id: cmd.id,
                    name: cmd.name,
                    type: cmd.type || 1,
                    options: buildSlashOptions(cmd, rawArgs),
                    application_command: cmd,
                    attachments: []
                }
            };
            if (ch && ch.guild_id) payload.guild_id = ch.guild_id;
            const sess = getSessionId();
            if (sess) payload.session_id = sess;

            await postInteraction(payload);
            return { ok: true };
        }

        // ---------- Slate Chat Box Sender (when in open channel & user prefers UI typing) ----------
        const getEditor = () => {
            const boxes = [...document.querySelectorAll('[role="textbox"][data-slate-editor="true"]')];
            return boxes.find(b => !b.closest("#skycord-panel, #bc-ac-popover, [role='dialog'] [class*='modal']")) || boxes[0] || null;
        };
        const isBoxEmpty = box => !box || !(box.textContent || "").replace(/[\u200B\uFEFF\s]/g, "");

        const insertIntoBox = async (box, text, clearFirst = true) => {
            box.focus();
            await sleep(60);
            if (clearFirst) {
                try {
                    document.execCommand("selectAll", false, null);
                    document.execCommand("delete", false, null);
                } catch { }
            }
            let ok = false;
            try { ok = document.execCommand("insertText", false, text); } catch { ok = false; }
            if (!ok || !norm(box.textContent || "").includes(norm(text).slice(0, 12))) {
                try {
                    const dt = new DataTransfer();
                    dt.setData("text/plain", text);
                    box.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
                } catch { }
            }
            if (!norm(box.textContent || "").includes(norm(text).slice(0, 12))) {
                try {
                    box.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertText", data: text, bubbles: true, cancelable: true }));
                } catch { }
            }
        };

        const dispatchEnter = box => {
            const opts = { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true };
            box.dispatchEvent(new KeyboardEvent("keydown", opts));
            box.dispatchEvent(new KeyboardEvent("keypress", opts));
            box.dispatchEvent(new KeyboardEvent("keyup", opts));
        };

        const findSlashAutocompleteRow = cmdToken => {
            const target = norm(cmdToken.replace(/^\//, ""));
            const popups = [...document.querySelectorAll('[class*="autocomplete"], [role="listbox"]')];
            const candidates = [];
            for (const pop of popups) {
                for (const r of pop.querySelectorAll('[role="option"], [class*="autocompleteRow"], [class*="clickable"], [class*="selectable"]')) {
                    const txt = norm(r.textContent || "");
                    if (txt) candidates.push({ r, txt });
                }
            }
            for (const { r, txt } of candidates) {
                const first = txt.split(/\s+/)[0];
                if (first === "/" + target || first === target) return r;
            }
            for (const { r, txt } of candidates) {
                if (txt.includes("/" + target) || txt.includes(target)) return r;
            }
            return null;
        };

        async function sendViaSlate(text) {
            const box = getEditor();
            if (!box) return { ok: false, reason: "No chat box open" };
            const overwrite = api.settings.get("overwriteDraft", false);
            if (!isBoxEmpty(box) && !overwrite) return { ok: false, reason: "Skipped (chat box not empty)" };

            const prevActive = document.activeElement;
            const isSlash = text.startsWith("/");

            if (isSlash) {
                const spaceIdx = text.search(/\s/);
                const cmdPart = spaceIdx > 0 ? text.slice(0, spaceIdx) : text;
                const argsPart = spaceIdx > 0 ? text.slice(spaceIdx + 1).trim() : "";

                await insertIntoBox(box, cmdPart);
                await sleep(450);
                if (stopped) return { ok: false, reason: "Stopped" };

                const row = findSlashAutocompleteRow(cmdPart);
                if (row) {
                    try { row.click(); } catch { }
                    await sleep(180);
                    if (argsPart) {
                        await insertIntoBox(box, argsPart, false);
                        await sleep(140);
                    }
                }
                dispatchEnter(box);
                await sleep(140);
                if (!isBoxEmpty(box)) dispatchEnter(box);
            } else {
                await insertIntoBox(box, text);
                await sleep(90);
                if (stopped) return { ok: false, reason: "Stopped" };
                dispatchEnter(box);
            }

            if (prevActive && prevActive !== box && typeof prevActive.focus === "function" &&
                prevActive.closest && prevActive.closest("#skycord-panel, #bc-ac-popover")) {
                try { prevActive.focus(); } catch { }
            }
            return { ok: true };
        }

        async function executeSend(isTest = false) {
            if (stopped || sendBusy) return false;
            const text = getCmd();
            if (!text) {
                lastStatus = "No command/phrase set";
                if (isTest) api.toast("Enter a command or phrase first", "#e8c478", 2200);
                refreshViews();
                return false;
            }

            const cid = ensureLockedChannel();
            if (!cid) {
                lastStatus = "No target channel";
                if (isTest) api.toast("Open a channel first", "#e8c478", 2200);
                refreshViews();
                return false;
            }

            sendBusy = true;
            try {
                const mode = getSendMode();
                const isSlash = text.startsWith("/");
                const onTargetChannel = getSelectedChannelId() === cid;
                const bgTag = onTargetChannel ? "" : " (bg)";

                // Slate-only mode requires currently viewing the locked channel
                if (mode === "slate") {
                    if (!onTargetChannel) {
                        lastStatus = "Paused (switch to " + getChannelLabel(cid) + " or use Smart/API mode)";
                        if (isTest) api.toast("Chat Box mode only works while viewing " + getChannelLabel(cid), "#e8c478", 2400);
                        return false;
                    }
                    const res = await sendViaSlate(text);
                    if (res.ok) { sentCount++; lastStatus = "Typed in " + getChannelLabel(cid); return true; }
                    lastStatus = res.reason || "Send skipped";
                    if (isTest) api.toast(lastStatus, "#e8c478", 2200);
                    return false;
                }

                // Plain text / prefix command -> MessageActions.sendMessage works in any channel (background safe!)
                if (!isSlash) {
                    resolveModules();
                    if (MessageActions && typeof MessageActions.sendMessage === "function") {
                        MessageActions.sendMessage(cid, {
                            content: text,
                            tts: false,
                            invalidEmojis: [],
                            validNonShortcutEmojis: []
                        }, void 0, { nonce: nonceSnowflake() });
                        sentCount++;
                        lastStatus = "Sent in " + getChannelLabel(cid) + bgTag;
                        return true;
                    }
                    if (onTargetChannel) {
                        const res = await sendViaSlate(text);
                        if (res.ok) { sentCount++; lastStatus = "Typed in " + getChannelLabel(cid); return true; }
                    }
                    lastStatus = "MessageActions unavailable";
                    return false;
                }

                // Slash command (/cmd): send directly via Discord interactions API so it works EVEN IN BACKGROUND!
                try {
                    const apiRes = await sendSlashViaApi(cid, text);
                    if (apiRes.ok) {
                        sentCount++;
                        lastStatus = "Sent /cmd in " + getChannelLabel(cid) + bgTag;
                        return true;
                    }
                    // Fallback to Slate ONLY if we are currently viewing the locked channel
                    if (onTargetChannel && mode === "smart") {
                        const res = await sendViaSlate(text);
                        if (res.ok) { sentCount++; lastStatus = "Typed /cmd in " + getChannelLabel(cid); return true; }
                    }
                    lastStatus = apiRes.reason || "Slash command failed";
                    if (isTest) api.toast(lastStatus, "#e8c478", 2400);
                    return false;
                } catch (err) {
                    if (onTargetChannel && mode === "smart") {
                        const res = await sendViaSlate(text);
                        if (res.ok) { sentCount++; lastStatus = "Typed /cmd in " + getChannelLabel(cid); return true; }
                    }
                    lastStatus = "Error: " + (err && err.message || err);
                    if (isTest) api.toast(lastStatus, "#da373c", 2400);
                    return false;
                }
            } catch (e) {
                lastStatus = "Error: " + (e && e.message || e);
                api.log("send error: " + lastStatus);
                return false;
            } finally {
                sendBusy = false;
                refreshViews();
            }
        }

        const scheduleNext = immediate => {
            clearTimeout(sendTimer);
            sendTimer = null;
            if (stopped || !running) {
                nextSendAt = 0;
                return;
            }
            const base = immediate ? 250 : getIntervalMs();
            const jitter = immediate ? 0 : Math.floor(Math.random() * (getJitterMs() + 1));
            const wait = base + jitter;
            nextSendAt = Date.now() + wait;
            sendTimer = setTimeout(async () => {
                if (stopped || !running) return;
                await executeSend(false);
                scheduleNext(false);
            }, wait);
        };

        const setRunning = v => {
            const want = !!v;
            if (want && !getCmd()) {
                api.toast("Set a command or phrase first (right-click robot icon)", "#e8c478", 2600);
                running = false;
                refreshViews();
                return;
            }
            if (want) {
                const cid = ensureLockedChannel();
                if (!cid) {
                    api.toast("Open a channel first", "#e8c478", 2200);
                    running = false;
                    refreshViews();
                    return;
                }
                clickArmedAt = Math.min(clickArmedAt, Date.now());
                running = true;
                const onCur = getSelectedChannelId() === cid;
                lastStatus = "Running on " + getChannelLabel(cid) + (onCur ? "" : " (bg)");
                scheduleNext(true);
                api.toast("Bot started on " + getChannelLabel(cid) + (onCur ? "" : " (background)"), "#80d09c", 2200);
            } else {
                running = false;
                clearTimeout(sendTimer);
                sendTimer = null;
                nextSendAt = 0;
                lastStatus = "Stopped";
                api.toast("Bot stopped", "#4e5058", 1700);
            }
            refreshViews();
        };

        // ---------- Popup / Message Component Button Auto-Clicker (DOM + Background Flux) ----------
        const isBotMessageEl = (li, cid, mid) => {
            if (!api.settings.get("botsOnly", true)) return true;
            if (li.querySelector('[class*="botTag"], [class*="botText"], [class*="ephemeral"]')) return true;
            try {
                const ms = getStore("MessageStore");
                const msg = ms && ms.getMessage && ms.getMessage(cid, mid);
                if (msg) {
                    if (msg.webhook_id || msg.application_id || (msg.author && msg.author.bot)) return true;
                    if (msg.flags && (msg.flags & 64)) return true;
                }
            } catch { }
            return false;
        };

        const isBotFluxMsg = msg => {
            if (!api.settings.get("botsOnly", true)) return true;
            return !!(
                msg.application_id ||
                msg.webhook_id ||
                (msg.author && msg.author.bot) ||
                (msg.flags && (msg.flags & 64))
            );
        };

        const extractApiMsgText = msg => {
            const parts = [];
            if (msg.content) parts.push(msg.content);
            if (Array.isArray(msg.embeds)) {
                for (const emb of msg.embeds) {
                    if (!emb) continue;
                    if (emb.title) parts.push(emb.title);
                    if (emb.description) parts.push(emb.description);
                    if (emb.author && emb.author.name) parts.push(emb.author.name);
                    if (emb.footer && emb.footer.text) parts.push(emb.footer.text);
                    if (Array.isArray(emb.fields)) {
                        for (const f of emb.fields) {
                            if (f && f.name) parts.push(f.name);
                            if (f && f.value) parts.push(f.value);
                        }
                    }
                }
            }
            const walkComp = arr => {
                if (!Array.isArray(arr)) return;
                for (const c of arr) {
                    if (!c) continue;
                    if (c.content) parts.push(c.content);
                    if (c.label) parts.push(c.label);
                    if (c.accessory) walkComp([c.accessory]);
                    if (Array.isArray(c.components)) walkComp(c.components);
                }
            };
            walkComp(msg.components);
            return norm(parts.join(" "));
        };

        const extractButtonsFromApiComponents = components => {
            const out = [];
            const walk = list => {
                if (!Array.isArray(list)) return;
                for (const c of list) {
                    if (!c) continue;
                    if (c.type === 2 && !c.disabled && c.style !== 5 && c.custom_id) {
                        const label = (c.label || (c.emoji && c.emoji.name) || "").trim();
                        if (label) out.push({ custom_id: c.custom_id, label });
                    }
                    if (c.accessory) walk([c.accessory]);
                    if (Array.isArray(c.components)) walk(c.components);
                }
            };
            walk(components);
            return out;
        };

        const messageTextForFilter = li => {
            const parts = [];
            for (const sel of ['[id^="message-content-"]', '[class*="embed"]', '[class*="ephemeral"]', '[class*="container_"]']) {
                for (const n of li.querySelectorAll(sel)) {
                    if (n.closest && n.closest('[class*="button"], button')) continue;
                    const t = n.textContent || "";
                    if (t) parts.push(t);
                }
            }
            return norm(parts.join(" ") || li.textContent || "");
        };

        const findDomBtnInMessage = (cid, mid, labelTarget) => {
            const li = document.getElementById("chat-messages-" + cid + "-" + mid);
            if (!li) return null;
            const compBtns = [...li.querySelectorAll('[id^="message-accessories-"] button, [class*="accessories"] button, [class*="components"] button, [class*="actionRow"] button, [class*="buttons_"] button')]
                .filter(b => !b.closest('[class*="buttonContainer"], [class*="reactions"], #skycord-panel, #bc-ac-popover') &&
                    !b.hasAttribute("data-bc-ac"));
            const tn = norm(labelTarget);
            return compBtns.find(b => !b.disabled && b.getAttribute("aria-disabled") !== "true" &&
                norm(b.textContent || b.getAttribute("aria-label") || "").includes(tn)) || null;
        };

        const reserveClick = (key, sig) => {
            const prev = clickedMsgSig.get(key);
            if (prev && prev.sig === sig && Date.now() - prev.at < 60000) return false;
            clickedMsgSig.set(key, { sig, at: Date.now() });
            if (clickedMsgSig.size > 150) {
                const firstKey = clickedMsgSig.keys().next().value;
                clickedMsgSig.delete(firstKey);
            }
            return true;
        };

        const scheduleDomClick = (btn, key, sig, labelText) => {
            if (clickedBtns.has(btn) || btn.disabled || btn.getAttribute("aria-disabled") === "true") return;
            if (!reserveClick(key, sig)) return;
            clickedBtns.add(btn);

            const timer = setTimeout(() => {
                pendingClickTimers.delete(timer);
                if (stopped || !isAutoClickOn()) return;
                if (!btn.isConnected || btn.disabled || btn.getAttribute("aria-disabled") === "true") return;
                try {
                    btn.click();
                    clickedCount++;
                    lastStatus = "Clicked: " + labelText.slice(0, 28);
                    if (api.settings.get("clickToast", true)) api.toast("Auto-clicked: " + labelText, "#80d09c", 1800);
                    refreshViews();
                } catch (e) { api.log("DOM click failed: " + (e && e.message || e)); }
            }, getClickDelayMs());
            pendingClickTimers.add(timer);
        };

        const scheduleBackgroundOrDomClick = (msg, matchBtn, sig) => {
            const cid = String(msg.channel_id);
            const mid = String(msg.id);
            if (!reserveClick("msg:" + mid, sig)) return;

            const timer = setTimeout(async () => {
                pendingClickTimers.delete(timer);
                if (stopped || !isAutoClickOn()) return;
                // Re-verify strict channel lock before executing
                const lockedCid = getTargetChannelId();
                if (!lockedCid || cid !== lockedCid) return;

                // Prefer real DOM click if user is viewing that channel right now
                if (getSelectedChannelId() === cid) {
                    const domBtn = findDomBtnInMessage(cid, mid, matchBtn.label);
                    if (domBtn && !clickedBtns.has(domBtn)) {
                        clickedBtns.add(domBtn);
                        domBtn.click();
                        clickedCount++;
                        lastStatus = "Clicked: " + matchBtn.label.slice(0, 28);
                        if (api.settings.get("clickToast", true)) api.toast("Auto-clicked: " + matchBtn.label, "#80d09c", 1800);
                        refreshViews();
                        return;
                    }
                }

                // Background click via Discord /interactions (works when viewing any other channel!)
                const appId = msg.application_id || (msg.author && msg.author.id);
                if (!appId) {
                    api.log("cannot background-click: missing application_id on message " + mid);
                    return;
                }
                const ch = getChannelObj(cid);
                const payload = {
                    type: 3,
                    nonce: nonceSnowflake(),
                    channel_id: cid,
                    message_flags: msg.flags || 0,
                    message_id: mid,
                    application_id: appId,
                    data: { component_type: 2, custom_id: matchBtn.custom_id }
                };
                if (ch && ch.guild_id) payload.guild_id = ch.guild_id;
                const sess = getSessionId();
                if (sess) payload.session_id = sess;

                try {
                    await postInteraction(payload);
                    clickedCount++;
                    lastStatus = "Bg-clicked: " + matchBtn.label.slice(0, 24);
                    if (api.settings.get("clickToast", true)) {
                        api.toast("Auto-clicked in " + getChannelLabel(cid) + ": " + matchBtn.label, "#80d09c", 1800);
                    }
                    refreshViews();
                } catch (e) {
                    api.log("background click error: " + (e && e.message || e));
                    lastStatus = "Click err: " + (e && e.message || e);
                    refreshViews();
                }
            }, getClickDelayMs());
            pendingClickTimers.add(timer);
        };

        const handleFluxMessage = (payload, isUpdate) => {
            if (stopped || !isAutoClickOn()) return;
            const msg = payload && payload.message;
            if (!msg || !msg.id) return;
            const cid = String(msg.channel_id || payload.channelId || "");
            const lockedCid = getTargetChannelId();
            // STRICT CHANNEL LOCK: ignore every channel except lockedChannelId
            if (!lockedCid || cid !== lockedCid) return;

            const mid = String(msg.id);
            if (isUpdate) {
                recentlyUpdated.set(mid, Date.now());
                if (recentlyUpdated.size > 120) recentlyUpdated.delete(recentlyUpdated.keys().next().value);
            }

            if (!isBotFluxMsg(msg)) return;
            const targets = getBtnTargets();
            if (!targets.length) return;
            const btns = extractButtonsFromApiComponents(msg.components);
            if (!btns.length) return;

            const filters = getMsgFilters();
            if (filters.length) {
                const fullText = extractApiMsgText(msg);
                if (!filters.some(f => fullText.includes(f))) return;
            }

            const sig = btns.map(b => norm(b.label)).join("|");
            const match = btns.find(b => targets.some(t => norm(b.label).includes(t)));
            if (!match) return;

            const msgTime = snowflakeMs(mid);
            const now = Date.now();
            if (!isUpdate && msgTime > 0 && (msgTime < clickArmedAt - 2500 || now - msgTime > 45000)) return;

            scheduleBackgroundOrDomClick({ ...msg, channel_id: cid }, match, sig);
        };

        const scanPopupsDom = () => {
            if (stopped || !isAutoClickOn()) return;
            const lockedCid = getTargetChannelId();
            if (!lockedCid) return;
            const targets = getBtnTargets();
            if (!targets.length) return;
            const filters = getMsgFilters();
            const activeCid = getSelectedChannelId();
            const now = Date.now();

            // 1. Messages on screen — STRICTLY only for lockedCid
            if (activeCid === lockedCid) {
                for (const li of document.querySelectorAll('li[id^="chat-messages-"]')) {
                    const m = /^chat-messages-(\d+)-(\d+)$/.exec(li.id || "");
                    if (!m) continue;
                    const channelId = m[1], messageId = m[2];
                    if (channelId !== lockedCid) continue;

                    const msgTime = snowflakeMs(messageId);
                    const updTime = recentlyUpdated.get(messageId) || 0;
                    const isFreshCreate = msgTime >= (clickArmedAt - 2500) && (now - msgTime) <= 45000;
                    const isFreshUpdate = updTime >= (clickArmedAt - 1000) && (now - updTime) <= 15000;
                    if (!isFreshCreate && !isFreshUpdate) continue;

                    if (!isBotMessageEl(li, channelId, messageId)) continue;

                    const compBtns = [...li.querySelectorAll('[id^="message-accessories-"] button, [class*="accessories"] button, [class*="components"] button, [class*="actionRow"] button, [class*="buttons_"] button')]
                        .filter(b => !b.closest('[class*="buttonContainer"], [class*="reactions"], #skycord-panel, #bc-ac-popover') &&
                            !b.hasAttribute("data-bc-ac"));
                    if (!compBtns.length) continue;

                    if (filters.length) {
                        const msgNorm = messageTextForFilter(li);
                        if (!filters.some(f => msgNorm.includes(f))) continue;
                    }

                    const sig = compBtns.map(b => norm(b.textContent || "")).join("|");
                    for (const b of compBtns) {
                        const raw = (b.textContent || b.getAttribute("aria-label") || "").trim();
                        const n = norm(raw);
                        if (n && targets.some(t => n.includes(t))) {
                            scheduleDomClick(b, "msg:" + messageId, sig, raw);
                            break;
                        }
                    }
                }
            }

            // 2. Optional Discord interaction modals — only if viewing lockedCid
            if (api.settings.get("clickDialogs", false) && activeCid === lockedCid) {
                for (const dlg of document.querySelectorAll('[role="dialog"][aria-modal="true"]')) {
                    if (dlg.closest("#skycord-panel, #bc-ac-popover")) continue;
                    const dlgNorm = norm(dlg.textContent || "");
                    if (filters.length && !filters.some(f => dlgNorm.includes(f))) continue;
                    const btns = [...dlg.querySelectorAll("button")].filter(b => !b.hasAttribute("data-bc-ac"));
                    const sig = btns.map(b => norm(b.textContent || "")).join("|");
                    for (const b of btns) {
                        const raw = (b.textContent || b.getAttribute("aria-label") || "").trim();
                        const n = norm(raw);
                        if (n && targets.some(t => n.includes(t))) {
                            scheduleDomClick(b, "dlg:" + (dlg.id || sig.slice(0, 40)), sig, raw);
                            break;
                        }
                    }
                }
            }
        };

        let scanDomTimer = 0;
        const scheduleDomScan = () => {
            if (stopped || !isAutoClickOn() || scanDomTimer) return;
            scanDomTimer = setTimeout(() => { scanDomTimer = 0; scanPopupsDom(); }, 70);
        };

        const bindFlux = () => {
            if (!api.flux || !api.flux.get()) return false;
            api.flux.subscribe("MESSAGE_CREATE", payload => {
                handleFluxMessage(payload, false);
                if (isAutoClickOn()) scheduleDomScan();
            });
            api.flux.subscribe("MESSAGE_UPDATE", payload => {
                handleFluxMessage(payload, true);
                if (isAutoClickOn()) scheduleDomScan();
            });
            api.flux.subscribe("CHANNEL_SELECT", () => refreshViews());
            return true;
        };
        let fluxBound = bindFlux();
        let fluxTries = 0;
        const fluxTimer = setInterval(() => {
            resolveModules();
            if (stopped || fluxBound || ++fluxTries >= 12) clearInterval(fluxTimer);
            else fluxBound = bindFlux();
        }, 3000);

        api.dom.observe(() => {
            if (isAutoClickOn() && getSelectedChannelId() === getTargetChannelId()) scanPopupsDom();
        }, { throttle: 850 });

        // ---------- Shared Styles for Chat Button, Right-Click Popover & Settings GUI ----------
        api.addStyle(`
            .bc-ac-chatbtn{
                all:unset;box-sizing:border-box;
                display:inline-flex;align-items:center;justify-content:center;align-self:center;
                width:32px;height:32px;margin:0;padding:0;border-radius:8px;
                cursor:pointer;flex:none;position:relative;vertical-align:middle;
                color:var(--interactive-normal,#b5bac1);
                transition:background .15s ease,color .15s ease,transform .1s ease;
            }
            .bc-ac-chatbtn:hover{background:var(--background-modifier-hover,rgba(255,255,255,.08));color:var(--interactive-hover,#dbdee1)}
            .bc-ac-chatbtn:active{transform:scale(.94)}
            .bc-ac-chatbtn.on{color:#67d691;background:rgba(103,214,145,.14)}
            .bc-ac-chatbtn.on:hover{background:rgba(103,214,145,.22)}
            .bc-ac-chatbtn.bg{color:#7eb6ff;background:rgba(126,182,255,.15)}
            .bc-ac-chatbtn.bg:hover{background:rgba(126,182,255,.24)}
            .bc-ac-chatbtn svg{width:20px;height:20px;display:block;pointer-events:none}
            .bc-ac-chatbtn .bc-ac-dot{
                position:absolute;top:5px;right:5px;width:5px;height:5px;border-radius:50%;
                background:#67d691;box-shadow:0 0 6px rgba(103,214,145,.9);display:none;pointer-events:none;
            }
            .bc-ac-chatbtn.bg .bc-ac-dot{background:#7eb6ff;box-shadow:0 0 6px rgba(126,182,255,.9)}
            .bc-ac-chatbtn.on .bc-ac-dot,.bc-ac-chatbtn.click-only .bc-ac-dot{display:block}
            .bc-ac-chatbtn.click-only:not(.on) .bc-ac-dot{background:#f0b232;box-shadow:0 0 6px rgba(240,178,50,.85)}

            #bc-ac-popover{
                position:fixed;z-index:100002;width:368px;max-width:calc(100vw - 24px);
                background:var(--ig-panel,#111318);color:var(--ig-bright,#e8ecf2);
                border:1px solid var(--ig-border,#242833);border-radius:12px;
                box-shadow:0 14px 44px rgba(0,0,0,.62),0 0 0 1px rgba(255,255,255,.03);
                font-family:var(--font-primary,"Inter",sans-serif);font-size:12.5px;
                overflow:hidden;user-select:none;
            }
            #bc-ac-popover *{box-sizing:border-box}
            .bc-acp-head{
                display:flex;align-items:center;justify-content:space-between;gap:8px;
                padding:10px 12px;background:rgba(255,255,255,.03);
                border-bottom:1px solid rgba(255,255,255,.07);
            }
            .bc-acp-title{display:flex;align-items:center;gap:8px;font-weight:700;font-size:13px;color:#f2f4f8}
            .bc-acp-badge{
                font-size:11px;font-weight:600;padding:2px 7px;border-radius:999px;
                background:rgba(157,191,234,.12);color:#9dbfea;font-variant-numeric:tabular-nums;
            }
            .bc-acp-close{
                all:unset;cursor:pointer;width:22px;height:22px;border-radius:6px;
                display:inline-flex;align-items:center;justify-content:center;
                color:#8b93a2;font-size:15px;line-height:1;
            }
            .bc-acp-close:hover{background:rgba(255,255,255,.08);color:#fff}

            .bc-acp-body{padding:10px 12px;display:flex;flex-direction:column;gap:9px;max-height:74vh;overflow:auto}
            .bc-acp-ch{
                display:flex;align-items:center;justify-content:space-between;gap:8px;
                padding:8px 10px;border-radius:8px;
                background:rgba(255,255,255,.03);border:1px solid rgba(255,255,255,.07);
            }
            .bc-acp-ch-info{min-width:0;display:flex;flex-direction:column;gap:2px}
            .bc-acp-ch-lbl{font-size:10.5px;text-transform:uppercase;letter-spacing:.04em;color:#828a99;font-weight:700}
            .bc-acp-ch-name{font-size:12.5px;font-weight:700;color:#e6ebf3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
            .bc-acp-ch-tag{font-size:11px;color:#7eb6ff}

            .bc-acp-sec{
                display:flex;flex-direction:column;gap:7px;padding:9px 10px;border-radius:8px;
                background:rgba(255,255,255,.024);border:1px solid rgba(255,255,255,.06);
            }
            .bc-acp-sec-h{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:#9dbfea}
            .bc-acp-lbl{font-size:11px;color:#9aa2b1;margin-bottom:3px;display:block}
            .bc-acp-in,.bc-acp-sel{
                width:100%;height:30px;padding:0 9px;border-radius:7px;
                border:1px solid rgba(255,255,255,.1);background:rgba(0,0,0,.32);
                color:#f1f4f9;font:inherit;font-size:12px;outline:none;
            }
            .bc-acp-in:focus,.bc-acp-sel:focus{border-color:#9dbfea;background:rgba(0,0,0,.45)}
            .bc-acp-sel option{background:#181b22;color:#f1f4f9}
            .bc-acp-grid2{display:grid;grid-template-columns:1fr 1fr;gap:7px}
            .bc-acp-grid3{display:grid;grid-template-columns:1fr 1fr 1.35fr;gap:7px}
            .bc-acp-chk{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;color:#d6dce6;cursor:pointer;padding:2px 0}
            .bc-acp-chk input{accent-color:#67d691;cursor:pointer}

            .bc-acp-btn{
                all:unset;box-sizing:border-box;cursor:pointer;height:30px;padding:0 11px;border-radius:7px;
                display:inline-flex;align-items:center;justify-content:center;gap:6px;
                font-size:12px;font-weight:700;transition:background .15s ease,opacity .15s ease;
                background:rgba(255,255,255,.09);color:#eef2f7;border:1px solid rgba(255,255,255,.08);
            }
            .bc-acp-btn:hover{background:rgba(255,255,255,.16)}
            .bc-acp-btn.go{background:#23a559;color:#fff;border-color:transparent}
            .bc-acp-btn.go:hover{background:#1d8f4c}
            .bc-acp-btn.stop{background:#da373c;color:#fff;border-color:transparent}
            .bc-acp-btn.stop:hover{background:#b82c31}
            .bc-acp-btn.sm{height:25px;padding:0 9px;font-size:11px;border-radius:6px}
            .bc-acp-btn.dim{opacity:.5;cursor:default}

            .bc-acp-foot{
                display:flex;flex-direction:column;gap:6px;padding:9px 12px 10px;
                background:rgba(255,255,255,.025);border-top:1px solid rgba(255,255,255,.07);
            }
            .bc-acp-actions{display:flex;align-items:center;gap:7px}
            .bc-acp-status{font-size:11px;color:#8c94a3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}

            /* Upgraded Settings Panel Cards */
            .bc-ac-opt-wrap{display:flex;flex-direction:column;gap:10px}
            .bc-ac-card{
                padding:11px 12px;border-radius:9px;
                background:var(--ig-child,rgba(255,255,255,.028));
                border:1px solid var(--ig-child-border,rgba(255,255,255,.07));
                display:flex;flex-direction:column;gap:8px;
            }
            .bc-ac-card-title{
                font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;
                color:var(--ig-accent,#9dbfea);display:flex;align-items:center;justify-content:space-between;
            }
        `);

        // ---------- Robot Chat Bar Icon (Left-click = Start/Stop, Right-click = Settings Popover) ----------
        const NS = "http://www.w3.org/2000/svg";
        const robotIcon = () => {
            const svg = document.createElementNS(NS, "svg");
            svg.setAttribute("viewBox", "0 0 24 24");
            svg.setAttribute("fill", "none");
            svg.setAttribute("stroke", "currentColor");
            svg.setAttribute("stroke-width", "2");
            svg.setAttribute("stroke-linecap", "round");
            svg.setAttribute("stroke-linejoin", "round");
            const add = (tag, attrs) => {
                const el = document.createElementNS(NS, tag);
                for (const k in attrs) el.setAttribute(k, attrs[k]);
                svg.append(el);
            };
            add("rect", { x: "3", y: "7", width: "18", height: "13", rx: "3" });
            add("path", { d: "M12 7V3" });
            add("circle", { cx: "12", cy: "2.5", r: "1", fill: "currentColor" });
            add("circle", { cx: "9", cy: "13", r: "1.2", fill: "currentColor" });
            add("circle", { cx: "15", cy: "13", r: "1.2", fill: "currentColor" });
            add("path", { d: "M8.5 17h7" });
            return svg;
        };

        let chatBtn = null;
        let chatDot = null;
        let popover = null;
        let popoverSync = null;

        const paintChatBtn = () => {
            if (!chatBtn) return;
            const lockedCid = getTargetChannelId();
            const curCid = getSelectedChannelId();
            const inBg = running && lockedCid && curCid && lockedCid !== curCid;

            chatBtn.classList.toggle("on", running);
            chatBtn.classList.toggle("bg", !!inBg);
            chatBtn.classList.toggle("click-only", isAutoClickOn());

            const cmd = getCmd();
            const chName = lockedCid ? getChannelLabel(lockedCid) : "current channel";
            const targets = isAutoClickOn() ? getBtnTargets().join(", ") : "";
            const tip = running
                ? `Auto Bot: ON (${chName}${inBg ? " — in background" : ""}) · ${cmd || "?"} / ${getIntervalMs() / 1000}s${targets ? " · Click: " + targets : ""}\nLeft-click: Stop | Right-click: Settings`
                : `Auto Bot: OFF (Pinned: ${chName})${targets ? " · Auto-click: " + targets : ""}\nLeft-click: Start | Right-click: Settings`;
            chatBtn.title = tip;
            chatBtn.setAttribute("aria-label", tip);
        };

        const closePopover = () => {
            if (popover) { popover.remove(); popover = null; }
            popoverSync = null;
        };

        const openPopover = anchorEl => {
            if (popover) { closePopover(); return; }

            const chNameEl = h("div", { class: "bc-acp-ch-name" });
            const chTagEl = h("div", { class: "bc-acp-ch-tag" });
            const chUseBtn = h("button", { type: "button", class: "bc-acp-btn sm" }, "Use this channel");
            chUseBtn.addEventListener("click", () => {
                this.__ctl.lockCurrentChannel();
                syncPop(true);
            });

            const badgeEl = h("span", { class: "bc-acp-badge" });
            const dotEl = h("i", { style: "width:8px;height:8px;border-radius:50%;flex:none;background:#6c7482" });

            const cmdIn = h("input", { class: "bc-acp-in", type: "text", placeholder: "/skrzynie or !drop or phrase", spellcheck: "false" });
            cmdIn.value = getCmd();
            cmdIn.addEventListener("input", () => { api.settings.set("commandText", cmdIn.value); paintChatBtn(); });
            cmdIn.addEventListener("keydown", e => e.stopPropagation());

            const intIn = h("input", { class: "bc-acp-in", type: "number", min: "1", step: "1" });
            intIn.value = String(api.settings.get("intervalSec", 15));
            intIn.addEventListener("input", () => { api.settings.set("intervalSec", Math.max(1, Number(intIn.value) || 15)); paintChatBtn(); });
            intIn.addEventListener("keydown", e => e.stopPropagation());

            const jitIn = h("input", { class: "bc-acp-in", type: "number", min: "0", step: "1" });
            jitIn.value = String(api.settings.get("jitterSec", 0));
            jitIn.addEventListener("input", () => { api.settings.set("jitterSec", Math.max(0, Number(jitIn.value) || 0)); });
            jitIn.addEventListener("keydown", e => e.stopPropagation());

            const MODE_OPTS = [
                ["smart", "Smart (Bg + UI)"],
                ["slate", "Chat Box only"],
                ["api", "Background API"]
            ];
            const modeSel = api.ui.select(MODE_OPTS, getSendMode(), v => api.settings.set("sendMode", v));
            modeSel.style.width = "100%";

            const clickToggle = h("input", { type: "checkbox" });
            clickToggle.checked = isAutoClickOn();
            clickToggle.addEventListener("change", () => {
                api.settings.set("autoClickEnabled", clickToggle.checked);
                if (clickToggle.checked) ensureLockedChannel();
                this.__ctl.rearmClick();
                refreshViews();
            });

            const btnIn = h("input", { class: "bc-acp-in", type: "text", placeholder: "e.g. krolewska, odbierz", spellcheck: "false" });
            btnIn.value = String(api.settings.get("buttonTargets", "krolewska"));
            btnIn.addEventListener("input", () => { api.settings.set("buttonTargets", btnIn.value); paintChatBtn(); });
            btnIn.addEventListener("keydown", e => e.stopPropagation());

            const filtIn = h("input", { class: "bc-acp-in", type: "text", placeholder: "optional embed/msg text", spellcheck: "false" });
            filtIn.value = String(api.settings.get("messageFilter", ""));
            filtIn.addEventListener("input", () => api.settings.set("messageFilter", filtIn.value));
            filtIn.addEventListener("keydown", e => e.stopPropagation());

            const delayIn = h("input", { class: "bc-acp-in", type: "number", min: "50", step: "50" });
            delayIn.value = String(api.settings.get("clickDelayMs", 350));
            delayIn.addEventListener("input", () => api.settings.set("clickDelayMs", Math.max(50, Number(delayIn.value) || 350)));
            delayIn.addEventListener("keydown", e => e.stopPropagation());

            const mkAdvCheck = (label, key, def) => {
                const cb = h("input", { type: "checkbox" });
                cb.checked = !!api.settings.get(key, def);
                cb.addEventListener("change", () => api.settings.set(key, cb.checked));
                return h("label", { class: "bc-acp-chk" }, h("span", null, label), cb);
            };
            const advBox = h("div", { class: "bc-acp-sec", style: "display:none" },
                mkAdvCheck("Bot / app messages only", "botsOnly", true),
                mkAdvCheck("Also click modal dialog popups", "clickDialogs", false),
                mkAdvCheck("Show toast on click", "clickToast", true),
                mkAdvCheck("Overwrite draft in chat box", "overwriteDraft", false));

            const btnAdv = h("button", { type: "button", class: "bc-acp-btn sm" }, "More");
            const positionPop = () => {
                try {
                    const r = anchorEl.getBoundingClientRect();
                    const pw = popover.offsetWidth || 368;
                    const ph = popover.offsetHeight || 420;
                    const left = Math.max(12, Math.min(window.innerWidth - pw - 12, r.right - pw + 16));
                    const top = Math.max(12, Math.min(window.innerHeight - ph - 12, r.top - ph - 10));
                    popover.style.left = left + "px";
                    popover.style.top = top + "px";
                } catch {
                    popover.style.right = "20px";
                    popover.style.bottom = "80px";
                }
            };
            btnAdv.addEventListener("click", () => {
                const show = advBox.style.display === "none";
                advBox.style.display = show ? "flex" : "none";
                btnAdv.textContent = show ? "Less" : "More";
                positionPop();
            });

            const btnStart = h("button", { type: "button", class: "bc-acp-btn go", style: "flex:1" });
            btnStart.addEventListener("click", () => { setRunning(!running); syncPop(false); });

            const btnOnce = h("button", { type: "button", class: "bc-acp-btn" }, "Send 1×");
            btnOnce.addEventListener("click", () => executeSend(true));

            const statusEl = h("div", { class: "bc-acp-status" });
            const closeBtn = h("button", { type: "button", class: "bc-acp-close", title: "Close" }, "×");
            closeBtn.addEventListener("click", closePopover);

            const syncPop = syncInputs => {
                const lockedCid = getLockedChannelId();
                const curCid = getSelectedChannelId();
                const isSame = lockedCid && curCid && lockedCid === curCid;

                dotEl.style.background = running ? (isSame || !lockedCid ? "#67d691" : "#7eb6ff") : "#6c7482";
                dotEl.style.boxShadow = running ? ("0 0 8px " + (isSame || !lockedCid ? "#67d691" : "#7eb6ff")) : "none";
                badgeEl.textContent = `Sent ${sentCount} · Clicked ${clickedCount}`;

                chNameEl.textContent = lockedCid ? getChannelLabel(lockedCid) : (curCid ? getChannelLabel(curCid) + " (auto on start)" : "No channel");
                chTagEl.textContent = lockedCid
                    ? (isSame ? "Pinned to this channel" : (running ? "Running in background here" : "Pinned (viewing another channel)"))
                    : "Will pin when started";
                chUseBtn.textContent = isSame ? "Pinned here" : "Use this channel";
                chUseBtn.classList.toggle("dim", !!isSame);

                btnStart.textContent = running ? "■ Stop Bot" : "▶ Start Bot";
                btnStart.className = "bc-acp-btn " + (running ? "stop" : "go");
                statusEl.textContent = lastStatus;

                if (syncInputs) {
                    cmdIn.value = getCmd();
                    intIn.value = String(api.settings.get("intervalSec", 15));
                    jitIn.value = String(api.settings.get("jitterSec", 0));
                    if (typeof modeSel.setOptions === "function") modeSel.setOptions(MODE_OPTS, getSendMode());
                    else modeSel.value = getSendMode();
                    clickToggle.checked = isAutoClickOn();
                    btnIn.value = String(api.settings.get("buttonTargets", "krolewska"));
                    filtIn.value = String(api.settings.get("messageFilter", ""));
                    delayIn.value = String(api.settings.get("clickDelayMs", 350));
                }
            };

            popover = h("div", { id: "bc-ac-popover" },
                h("div", { class: "bc-acp-head" },
                    h("div", { class: "bc-acp-title" }, dotEl, h("span", null, "Auto Command Bot")),
                    h("div", { style: "display:flex;align-items:center;gap:6px" }, badgeEl, closeBtn)),
                h("div", { class: "bc-acp-body" },
                    h("div", { class: "bc-acp-ch" },
                        h("div", { class: "bc-acp-ch-info" },
                            h("span", { class: "bc-acp-ch-lbl" }, "Locked Target Channel"),
                            chNameEl, chTagEl),
                        chUseBtn),
                    h("div", { class: "bc-acp-sec" },
                        h("div", { class: "bc-acp-sec-h" }, h("span", null, "Command / Phrase")),
                        h("div", null, h("label", { class: "bc-acp-lbl" }, "Text or /slash command"), cmdIn),
                        h("div", { class: "bc-acp-grid3" },
                            h("div", null, h("label", { class: "bc-acp-lbl" }, "Every (sec)"), intIn),
                            h("div", null, h("label", { class: "bc-acp-lbl" }, "+Jitter (s)"), jitIn),
                            h("div", null, h("label", { class: "bc-acp-lbl" }, "Mode"), modeSel))),
                    h("div", { class: "bc-acp-sec" },
                        h("label", { class: "bc-acp-sec-h", style: "cursor:pointer" },
                            h("span", null, "Auto-Click Popup Button"), clickToggle),
                        h("div", null, h("label", { class: "bc-acp-lbl" }, "Button text (e.g. krolewska)"), btnIn),
                        h("div", { class: "bc-acp-grid2" },
                            h("div", null, h("label", { class: "bc-acp-lbl" }, "Popup filter (opt.)"), filtIn),
                            h("div", null, h("label", { class: "bc-acp-lbl" }, "Delay (ms)"), delayIn))),
                    advBox),
                h("div", { class: "bc-acp-foot" },
                    h("div", { class: "bc-acp-actions" }, btnStart, btnOnce, btnAdv),
                    statusEl));

            syncPop(false);
            popoverSync = () => syncPop(false);
            document.body.append(popover);
            positionPop();
        };

        api.on(document, "mousedown", e => {
            if (!popover) return;
            if (popover.contains(e.target) || (chatBtn && chatBtn.contains(e.target)) || (e.target && e.target.closest && e.target.closest(".sc-dd-menu"))) return;
            closePopover();
        }, true);

        const ensureChatButton = () => {
            const show = api.settings.get("showChatButton", true);
            if (!show) {
                if (chatBtn) { chatBtn.remove(); chatBtn = null; chatDot = null; }
                return;
            }
            if (chatBtn && chatBtn.isConnected && chatBtn.parentElement && chatBtn.parentElement.isConnected) {
                return;
            }
            const form = document.querySelector('form[class*="form_"] [class*="channelTextArea"], [class*="channelTextArea_"]');
            const bar = form && form.querySelector('[class*="buttons_"]');
            if (!bar || bar.closest("#skycord-panel, #bc-ac-popover")) return;
            if (!chatBtn) {
                chatBtn = document.createElement("button");
                chatBtn.type = "button";
                chatBtn.className = "bc-ac-chatbtn";
                chatBtn.setAttribute("data-bc-ac", "1");
                chatDot = document.createElement("i");
                chatDot.className = "bc-ac-dot";
                chatBtn.append(robotIcon(), chatDot);
                chatBtn.addEventListener("click", e => {
                    e.preventDefault();
                    e.stopPropagation();
                    setRunning(!running);
                });
                chatBtn.addEventListener("contextmenu", e => {
                    e.preventDefault();
                    e.stopPropagation();
                    openPopover(chatBtn);
                });
            }
            const trBtn = bar.querySelector(".bc-at-chatbtn");
            if (trBtn) bar.insertBefore(chatBtn, trBtn);
            else bar.prepend(chatBtn);
            paintChatBtn();
        };

        api.dom.observe(ensureChatButton, { throttle: 1200 });
        try { ensureChatButton(); } catch { }
        api.on(window, "popstate", () => refreshViews());

        api.on(window, "keydown", e => {
            if (e.key === "Escape" && popover) { closePopover(); return; }
            if (e.repeat || !e.ctrlKey || !e.shiftKey || e.altKey || e.metaKey) return;
            const ae = document.activeElement;
            if (ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.isContentEditable)) return;
            if (e.key.toLowerCase() === "k") {
                e.preventDefault();
                e.stopPropagation();
                setRunning(!running);
            }
        }, true);

        const refreshViews = () => {
            ensureChatButton();
            paintChatBtn();
            if (popoverSync) { try { popoverSync(); } catch { } }
            if (this.__draw) { try { this.__draw(); } catch { } }
        };

        this.__ctl = {
            isRunning: () => running,
            setRunning,
            sendOnce: () => executeSend(true),
            rearmClick: () => { clickArmedAt = Date.now(); scanPopupsDom(); },
            lockCurrentChannel: () => {
                const cid = getSelectedChannelId();
                if (!cid) { api.toast("Open a channel first", "#e8c478", 2000); return; }
                api.settings.set("lockedChannelId", cid);
                api.toast("Bot channel set to " + getChannelLabel(cid), "#80d09c", 2000);
                refreshViews();
            },
            stats: () => {
                const lockedCid = getLockedChannelId();
                const curCid = getSelectedChannelId();
                return {
                    running,
                    sentCount,
                    clickedCount,
                    lastStatus,
                    lockedCid,
                    inBackground: !!(running && lockedCid && curCid && lockedCid !== curCid),
                    targetLabel: lockedCid
                        ? getChannelLabel(lockedCid) + (curCid && lockedCid !== curCid ? " (background)" : "")
                        : (curCid ? getChannelLabel(curCid) + " (auto-pins on start)" : "No channel open")
                };
            },
            refresh: refreshViews
        };

        api.cleanup(() => {
            stopped = true;
            running = false;
            clearTimeout(sendTimer);
            clearTimeout(scanDomTimer);
            clearInterval(fluxTimer);
            for (const t of pendingClickTimers) clearTimeout(t);
            pendingClickTimers.clear();
            closePopover();
            if (chatBtn) chatBtn.remove();
            chatBtn = null;
            chatDot = null;
            this.__ctl = null;
            this.__draw = null;
        });

        return true;
    },

    options(api) {
        const { h, row, toggle, input, select, note } = api.ui;
        const ctl = () => this.__ctl;

        const statusBadge = h("span", { style: "font-weight:700" });
        const countersEl = h("span", { style: "color:#9dbfea;font-variant-numeric:tabular-nums" });
        const lastEl = h("span", { style: "color:#8a92a0;font-size:11.5px" });
        const chVal = h("span", { style: "font-weight:700;color:#e8ecf2" });

        const btnRun = h("button", { type: "button", class: "fc-btn sec", style: "height:30px" });
        btnRun.addEventListener("click", () => { if (ctl()) ctl().setRunning(!ctl().isRunning()); });

        const btnOnce = h("button", { type: "button", class: "fc-btn sec", style: "height:30px" }, "Send once now");
        btnOnce.addEventListener("click", () => { if (ctl()) ctl().sendOnce(); });

        const btnLock = h("button", { type: "button", class: "fc-btn sec", style: "height:28px" }, "Use current channel");
        btnLock.addEventListener("click", () => { if (ctl()) ctl().lockCurrentChannel(); });

        this.__draw = () => {
            const st = ctl() ? ctl().stats() : {
                running: false, sentCount: 0, clickedCount: 0,
                lastStatus: "Plugin stopped", targetLabel: "No channel", inBackground: false
            };
            statusBadge.textContent = st.running ? (st.inBackground ? "● RUNNING IN BACKGROUND" : "● RUNNING") : "○ STOPPED";
            statusBadge.style.color = st.running ? (st.inBackground ? "#7eb6ff" : "#67d691") : "#949ba4";
            countersEl.textContent = `Sent: ${st.sentCount} · Clicked: ${st.clickedCount}`;
            lastEl.textContent = st.lastStatus;
            chVal.textContent = st.targetLabel;

            btnRun.textContent = st.running ? "Stop Bot (Ctrl+Shift+K)" : "Start Bot (Ctrl+Shift+K)";
            btnRun.style.background = st.running ? "#da373c" : "#23a559";
            btnRun.style.color = "#fff";
        };

        const cmdIn = input(api.settings.get("commandText", ""), v => {
            api.settings.set("commandText", v);
            if (ctl()) ctl().refresh();
        }, "/skrzynie or !drop or phrase");
        cmdIn.style.width = "240px";

        const intIn = input(api.settings.get("intervalSec", 15), v => api.settings.set("intervalSec", Math.max(1, Number(v) || 15)), "15", "number");
        intIn.style.width = "85px";

        const jitIn = input(api.settings.get("jitterSec", 0), v => api.settings.set("jitterSec", Math.max(0, Number(v) || 0)), "0", "number");
        jitIn.style.width = "85px";

        const btnTextIn = input(api.settings.get("buttonTargets", "krolewska"), v => {
            api.settings.set("buttonTargets", v);
            if (ctl()) ctl().refresh();
        }, "e.g. krolewska, odbierz");
        btnTextIn.style.width = "240px";

        const filterIn = input(api.settings.get("messageFilter", ""), v => api.settings.set("messageFilter", v), "optional, e.g. Podziemny Drop Skrzyn");
        filterIn.style.width = "240px";

        const delayIn = input(api.settings.get("clickDelayMs", 350), v => api.settings.set("clickDelayMs", Math.max(50, Number(v) || 350)), "350", "number");
        delayIn.style.width = "90px";

        this.__draw();

        return [h("div", { class: "bc-ac-opt-wrap" },
            h("div", { class: "bc-ac-card" },
                h("div", { style: "display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap" }, statusBadge, countersEl),
                h("div", { style: "display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap" },
                    h("div", { style: "font-size:12px;color:#aeb6c4" }, "Locked channel: ", chVal),
                    btnLock),
                h("div", { style: "display:flex;align-items:center;gap:8px;flex-wrap:wrap" }, btnRun, btnOnce, lastEl)),

            h("div", { class: "bc-ac-card" },
                h("div", { class: "bc-ac-card-title" }, "1. Chat Command / Phrase"),
                row("Command or phrase", cmdIn),
                row("Repeat interval (seconds)", intIn),
                row("Random extra delay 0–X (sec)", jitIn),
                row("Send method", select([
                    ["smart", "Smart (background API + UI fallback)"],
                    ["slate", "Chat Box only (when viewing channel)"],
                    ["api", "Background API only"]
                ], api.settings.get("sendMode", "smart"), v => api.settings.set("sendMode", v)))),

            h("div", { class: "bc-ac-card" },
                h("div", { class: "bc-ac-card-title" }, "2. Bot Popup / Embed Auto-Clicker"),
                row("Enable auto-click", toggle(api.settings.get("autoClickEnabled", false), v => {
                    api.settings.set("autoClickEnabled", v);
                    if (ctl()) { ctl().rearmClick(); ctl().refresh(); }
                })),
                row("Button text (comma-separated)", btnTextIn),
                row("Popup/message filter (optional)", filterIn),
                row("Click delay (ms)", delayIn)),

            h("div", { class: "bc-ac-card" },
                h("div", { class: "bc-ac-card-title" }, "3. Behavior & Chat Bar"),
                row("Only click buttons on bot/app messages", toggle(api.settings.get("botsOnly", true), v => api.settings.set("botsOnly", v))),
                row("Also check modal dialog popups", toggle(api.settings.get("clickDialogs", false), v => api.settings.set("clickDialogs", v))),
                row("Show toast notification on click", toggle(api.settings.get("clickToast", true), v => api.settings.set("clickToast", v))),
                row("Overwrite draft text in chat box", toggle(api.settings.get("overwriteDraft", false), v => api.settings.set("overwriteDraft", v))),
                row("Show robot button in chat bar", toggle(api.settings.get("showChatButton", true), v => {
                    api.settings.set("showChatButton", v);
                    if (ctl()) ctl().refresh();
                }))),

            note("Tip: Right-click the robot icon in the chat bar to change all settings inline without opening Skycord Settings. Once locked to a channel, the bot keeps sending & clicking on that channel in the background even when you switch to other channels.")
        )];
    }
});
