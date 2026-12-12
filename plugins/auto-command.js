// Auto Command & Popup Clicker: automatically enters/sends a configured command or phrase
// in chat on an interval, and automatically clicks a matching button (e.g. "krolewska")
// when a bot popup / embed message with components appears.
(window.Skycord || window.beecord || window.blxstncord).definePlugin({
    id: "auto-command",
    name: "Auto Command & Clicker",
    description: "Automatically types/sends a command or phrase in chat and clicks matching buttons on bot popups/embeds (e.g. 'krolewska').",
    author: "Skycord",
    version: "1.0.0",
    category: "Tools",
    enabledByDefault: true,
    webpack: true,

    start(api) {
        const { h } = api.ui;

        // ---------- Normalization helper (handles Polish diacritics like ó/ł/ą/ć/ę/ń/ś/ź/ż) ----------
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
        const getChannelLabel = cid => {
            if (!cid) return "None";
            try {
                const cs = getStore("ChannelStore");
                const ch = cs && cs.getChannel && cs.getChannel(cid);
                if (ch) {
                    if (ch.name) return "#" + ch.name;
                    return "DM " + cid;
                }
            } catch { }
            return cid;
        };

        let MessageActions = null;
        const findMessageActions = () => {
            if (MessageActions) return MessageActions;
            try { MessageActions = api.webpack.findByProps(["sendMessage", "editMessage"], "sendMessage"); } catch { }
            return MessageActions;
        };
        findMessageActions();

        // ---------- Runtime state ----------
        let stopped = false;
        let running = false; // auto-send loop is always off on client start for safety
        let sendTimer = null;
        let nextSendAt = 0;
        let sendBusy = false;
        let sentCount = 0;
        let clickedCount = 0;
        let lastStatus = "Idle";
        let clickArmedAt = Date.now();

        const clickedBtns = new WeakSet();
        const clickedMsgSig = new Map(); // msgId -> { sig, at }
        const recentlyUpdated = new Map(); // msgId -> timestamp
        const pendingClickTimers = new Set();

        const getCmd = () => String(api.settings.get("commandText", "") || "").trim();
        const getIntervalMs = () => Math.max(1000, Math.round((Number(api.settings.get("intervalSec", 15)) || 15) * 1000));
        const getJitterMs = () => Math.max(0, Math.round((Number(api.settings.get("jitterSec", 0)) || 0) * 1000));
        const getSendMode = () => String(api.settings.get("sendMode", "smart") || "smart");
        const getChannelMode = () => String(api.settings.get("channelMode", "active") || "active");
        const getLockedChannelId = () => String(api.settings.get("lockedChannelId", "") || "").trim();
        const isAutoClickOn = () => !!api.settings.get("autoClickEnabled", false);
        const getBtnTargets = () => splitTargets(api.settings.get("buttonTargets", "krolewska"));
        const getMsgFilters = () => splitTargets(api.settings.get("messageFilter", ""));
        const getClickDelayMs = () => Math.max(50, Math.min(10000, Math.round(Number(api.settings.get("clickDelayMs", 350)) || 350)));

        const resolveTargetChannelId = () => {
            if (getChannelMode() === "locked" && getLockedChannelId()) return getLockedChannelId();
            return getSelectedChannelId();
        };

        // ---------- Chat Slate input + Enter / Slash command sender ----------
        const getEditor = () => {
            const boxes = [...document.querySelectorAll('[role="textbox"][data-slate-editor="true"]')];
            return boxes.find(b => !b.closest("#beecord-panel, #blxstncord-panel, [role='dialog'] [class*='modal']")) || boxes[0] || null;
        };
        const isBoxEmpty = box => !box || !(box.innerText || "").replace(/[\u200B\uFEFF\s]/g, "");

        const sleep = ms => new Promise(r => setTimeout(r, ms));

        const insertIntoBox = async (box, text) => {
            box.focus();
            await sleep(60);
            try {
                document.execCommand("selectAll", false, null);
                document.execCommand("delete", false, null);
            } catch { }
            let ok = false;
            try {
                ok = document.execCommand("insertText", false, text);
            } catch { ok = false; }
            if (!ok || !norm(box.innerText || "").includes(norm(text).slice(0, 12))) {
                try {
                    const dt = new DataTransfer();
                    dt.setData("text/plain", text);
                    box.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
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
                    const txt = norm(r.innerText || r.textContent || "");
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
            if (!isBoxEmpty(box) && !overwrite) {
                return { ok: false, reason: "Skipped (chat box not empty)" };
            }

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
                        try { document.execCommand("insertText", false, argsPart); } catch { }
                        await sleep(140);
                    }
                }
                dispatchEnter(box);
                await sleep(140);
                // Some slash commands need a second Enter after selecting command option
                if (!isBoxEmpty(box)) {
                    dispatchEnter(box);
                }
            } else {
                await insertIntoBox(box, text);
                await sleep(90);
                if (stopped) return { ok: false, reason: "Stopped" };
                dispatchEnter(box);
            }

            if (prevActive && prevActive !== box && typeof prevActive.focus === "function" &&
                prevActive.closest && prevActive.closest("#beecord-panel, #blxstncord-panel")) {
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

            const cid = resolveTargetChannelId();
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

                // Locked channel check when using Slate
                if ((mode === "slate" || (mode === "smart" && isSlash)) &&
                    getChannelMode() === "locked" && getLockedChannelId() &&
                    getSelectedChannelId() !== getLockedChannelId()) {
                    lastStatus = "Open locked channel for slash command";
                    if (isTest) api.toast("Switch to your locked channel for slash commands", "#e8c478", 2400);
                    return false;
                }

                if (mode === "api" || (mode === "smart" && !isSlash)) {
                    const ma = findMessageActions();
                    if (ma && typeof ma.sendMessage === "function") {
                        const nonce = String(Date.now()) + Math.floor(Math.random() * 1000);
                        ma.sendMessage(cid, {
                            content: text,
                            tts: false,
                            invalidEmojis: [],
                            validNonShortcutEmojis: []
                        }, void 0, { nonce });
                        sentCount++;
                        lastStatus = "Sent (" + getChannelLabel(cid) + ")";
                        return true;
                    }
                    if (mode === "api") {
                        lastStatus = "MessageActions not found";
                        return false;
                    }
                }

                // Slate fallback or slash command
                const res = await sendViaSlate(text);
                if (res.ok) {
                    sentCount++;
                    lastStatus = "Typed & sent (" + getChannelLabel(cid) + ")";
                    return true;
                } else {
                    lastStatus = res.reason || "Send skipped";
                    if (isTest) api.toast(lastStatus, "#e8c478", 2200);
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
                api.toast("Set a command or phrase in Auto Command & Clicker first", "#e8c478", 2500);
                running = false;
                refreshViews();
                return;
            }
            running = want;
            if (running) {
                clickArmedAt = Math.min(clickArmedAt, Date.now());
                lastStatus = "Running every " + (getIntervalMs() / 1000) + "s";
                scheduleNext(true);
                api.toast("Auto Command started (" + getCmd() + ")", "#80d09c", 2000);
            } else {
                clearTimeout(sendTimer);
                sendTimer = null;
                nextSendAt = 0;
                lastStatus = "Stopped";
                api.toast("Auto Command stopped", "#4e5058", 1700);
            }
            refreshViews();
        };

        // ---------- Popup / Message Component Button Auto-Clicker ----------
        const parseMsgDomId = el => {
            const id = el && el.id ? String(el.id) : "";
            const m = /^chat-messages-(\d+)-(\d+)$/.exec(id);
            return m ? { channelId: m[1], messageId: m[2] } : null;
        };

        const snowflakeMs = id => {
            try { return Number((BigInt(id) >> 22n) + 1420070400000n); }
            catch { return 0; }
        };

        const isBotMessageEl = (li, cid, mid) => {
            if (!api.settings.get("botsOnly", true)) return true;
            if (li.querySelector('[class*="botTag"], [class*="botText"], [class*="ephemeral"]')) return true;
            try {
                const ms = getStore("MessageStore");
                const msg = ms && ms.getMessage && ms.getMessage(cid, mid);
                if (msg) {
                    if (msg.webhook_id || msg.application_id || (msg.author && msg.author.bot)) return true;
                    if (msg.flags && (msg.flags & 64)) return true; // EPHEMERAL
                }
            } catch { }
            return false;
        };

        const messageTextForFilter = li => {
            const parts = [];
            for (const sel of ['[id^="message-content-"]', '[class*="embed"]', '[class*="ephemeral"]', '[class*="container_"]']) {
                for (const n of li.querySelectorAll(sel)) {
                    if (n.closest && n.closest('[class*="button"], button')) continue;
                    const t = n.innerText || n.textContent || "";
                    if (t) parts.push(t);
                }
            }
            return norm(parts.join(" ") || li.innerText || "");
        };

        const tryScheduleButtonClick = (btn, key, sig, labelText) => {
            if (clickedBtns.has(btn)) return;
            if (btn.disabled || btn.getAttribute("aria-disabled") === "true") return;

            const prev = clickedMsgSig.get(key);
            if (prev && prev.sig === sig && Date.now() - prev.at < 60000) return;

            clickedBtns.add(btn);
            clickedMsgSig.set(key, { sig, at: Date.now() });
            if (clickedMsgSig.size > 150) {
                const firstKey = clickedMsgSig.keys().next().value;
                clickedMsgSig.delete(firstKey);
            }

            const delay = getClickDelayMs();
            const timer = setTimeout(() => {
                pendingClickTimers.delete(timer);
                if (stopped || !isAutoClickOn()) return;
                if (!btn.isConnected || btn.disabled || btn.getAttribute("aria-disabled") === "true") return;
                try {
                    btn.click();
                    clickedCount++;
                    lastStatus = "Clicked: " + labelText.slice(0, 32);
                    if (api.settings.get("clickToast", true)) {
                        api.toast("Auto-clicked: " + labelText, "#80d09c", 1800);
                    }
                    refreshViews();
                } catch (e) {
                    api.log("button click failed: " + (e && e.message || e));
                }
            }, delay);
            pendingClickTimers.add(timer);
        };

        const scanPopups = () => {
            if (stopped || !isAutoClickOn()) return;
            const targets = getBtnTargets();
            if (!targets.length) return;
            const filters = getMsgFilters();
            const activeCid = getSelectedChannelId();
            const lockCid = (getChannelMode() === "locked" && getLockedChannelId()) ? getLockedChannelId() : null;
            const now = Date.now();

            // 1. Scan chat messages & ephemeral bot popups
            for (const li of document.querySelectorAll('li[id^="chat-messages-"]')) {
                const parsed = parseMsgDomId(li);
                if (!parsed) continue;
                const { channelId, messageId } = parsed;
                if (lockCid && channelId !== lockCid) continue;

                // Only act on messages created after auto-click was armed (within last 45s) OR updated live via MESSAGE_UPDATE
                const msgTime = snowflakeMs(messageId);
                const updTime = recentlyUpdated.get(messageId) || 0;
                const isFreshCreate = msgTime >= (clickArmedAt - 2500) && (now - msgTime) <= 45000;
                const isFreshUpdate = updTime >= (clickArmedAt - 1000) && (now - updTime) <= 15000;
                if (!isFreshCreate && !isFreshUpdate) continue;

                if (!isBotMessageEl(li, channelId, messageId)) continue;

                // Find component action buttons (exclude toolbar/reaction/author buttons)
                const compBtns = [...li.querySelectorAll('[id^="message-accessories-"] button, [class*="accessories"] button, [class*="components"] button, [class*="actionRow"] button, [class*="buttons_"] button')]
                    .filter(b => !b.closest('[class*="buttonContainer"], [class*="reactions"], #beecord-panel, #blxstncord-panel') &&
                        !b.hasAttribute("data-bc-ac"));
                if (!compBtns.length) continue;

                if (filters.length) {
                    const msgNorm = messageTextForFilter(li);
                    if (!filters.some(f => msgNorm.includes(f))) continue;
                }

                const sig = compBtns.map(b => norm(b.innerText || b.textContent || "")).join("|");
                for (const b of compBtns) {
                    const raw = (b.innerText || b.textContent || b.getAttribute("aria-label") || "").trim();
                    const n = norm(raw);
                    if (!n) continue;
                    if (targets.some(t => n.includes(t))) {
                        tryScheduleButtonClick(b, "msg:" + messageId, sig, raw);
                        break;
                    }
                }
            }

            // 2. Optional Discord interaction dialogs/modals
            if (api.settings.get("clickDialogs", false) && (!lockCid || activeCid === lockCid)) {
                for (const dlg of document.querySelectorAll('[role="dialog"][aria-modal="true"]')) {
                    if (dlg.closest("#beecord-panel, #blxstncord-panel")) continue;
                    const dlgNorm = norm(dlg.innerText || dlg.textContent || "");
                    if (filters.length && !filters.some(f => dlgNorm.includes(f))) continue;
                    const btns = [...dlg.querySelectorAll("button")].filter(b => !b.hasAttribute("data-bc-ac"));
                    const sig = btns.map(b => norm(b.innerText || b.textContent || "")).join("|");
                    for (const b of btns) {
                        const raw = (b.innerText || b.textContent || b.getAttribute("aria-label") || "").trim();
                        const n = norm(raw);
                        if (n && targets.some(t => n.includes(t))) {
                            tryScheduleButtonClick(b, "dlg:" + (dlg.id || sig.slice(0, 40)), sig, raw);
                            break;
                        }
                    }
                }
            }
        };

        // Subscribe to Flux MESSAGE_CREATE / MESSAGE_UPDATE for instant reaction even on edited bot popups
        const bindFlux = () => {
            if (!api.flux || !api.flux.get()) return false;
            api.flux.subscribe("MESSAGE_CREATE", () => {
                if (isAutoClickOn()) setTimeout(scanPopups, 60);
            });
            api.flux.subscribe("MESSAGE_UPDATE", payload => {
                try {
                    const m = payload && payload.message;
                    if (m && m.id) {
                        recentlyUpdated.set(String(m.id), Date.now());
                        if (recentlyUpdated.size > 100) recentlyUpdated.delete(recentlyUpdated.keys().next().value);
                    }
                } catch { }
                if (isAutoClickOn()) setTimeout(scanPopups, 60);
            });
            return true;
        };
        let fluxBound = bindFlux();
        let fluxTries = 0;
        const fluxTimer = setInterval(() => {
            if (stopped || fluxBound || ++fluxTries >= 12) clearInterval(fluxTimer);
            else fluxBound = bindFlux();
        }, 3000);

        api.dom.observe(scanPopups, { throttle: 160 });

        // ---------- Chat bar quick Start/Stop button ----------
        api.addStyle(`
            .bc-ac-chatbtn{
                all:unset;box-sizing:border-box;
                display:inline-flex;align-items:center;justify-content:center;
                width:32px;height:32px;margin:0 2px;border-radius:6px;
                cursor:pointer;flex:none;position:relative;
                color:var(--interactive-normal,#b5bac1);
                transition:background .15s ease,color .15s ease;
            }
            .bc-ac-chatbtn:hover{background:var(--background-modifier-hover,rgba(255,255,255,.08));color:var(--interactive-hover,#dbdee1)}
            .bc-ac-chatbtn.on{color:#67d691;background:rgba(103,214,145,.12)}
            .bc-ac-chatbtn.on:hover{background:rgba(103,214,145,.2)}
            .bc-ac-chatbtn svg{width:20px;height:20px;display:block;pointer-events:none}
        `);

        const NS = "http://www.w3.org/2000/svg";
        const robotIcon = on => {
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
            if (on) add("path", { d: "M8.5 17h7" });
            else add("path", { d: "M9 17h6" });
            return svg;
        };

        let chatBtn = null;
        const paintChatBtn = () => {
            if (!chatBtn) return;
            chatBtn.classList.toggle("on", running);
            chatBtn.replaceChildren(robotIcon(running));
            const cmd = getCmd();
            const clickTargets = isAutoClickOn() ? getBtnTargets().join(", ") : "";
            const tip = running
                ? `Auto Command: ON (${cmd || "?"} every ${getIntervalMs() / 1000}s)${clickTargets ? " + Auto-click: " + clickTargets : ""} — click to stop`
                : `Auto Command: OFF${cmd ? " (" + cmd + ")" : " (configure in Skycord)"} — click to start`;
            chatBtn.title = tip;
            chatBtn.setAttribute("aria-label", tip);
        };

        const ensureChatButton = () => {
            const show = api.settings.get("showChatButton", true);
            if (!show) {
                if (chatBtn) { chatBtn.remove(); chatBtn = null; }
                return;
            }
            const form = document.querySelector('form[class*="form_"] [class*="channelTextArea"], [class*="channelTextArea_"]');
            const bar = form && form.querySelector('[class*="buttons_"]');
            if (!bar || bar.closest("#beecord-panel, #blxstncord-panel")) return;
            if (chatBtn && chatBtn.isConnected && chatBtn.parentElement === bar) {
                paintChatBtn();
                return;
            }
            if (!chatBtn) {
                chatBtn = document.createElement("button");
                chatBtn.type = "button";
                chatBtn.className = "bc-ac-chatbtn";
                chatBtn.setAttribute("data-bc-ac", "1");
                chatBtn.addEventListener("click", e => {
                    e.preventDefault();
                    e.stopPropagation();
                    setRunning(!running);
                });
            }
            bar.prepend(chatBtn);
            paintChatBtn();
        };

        api.dom.observe(ensureChatButton, { throttle: 350 });
        try { ensureChatButton(); } catch { }

        // Optional keyboard shortcut Ctrl+Shift+K to start/stop
        api.on(window, "keydown", e => {
            if (e.repeat || !e.ctrlKey || !e.shiftKey || e.altKey || e.metaKey) return;
            if (e.key.toLowerCase() === "k") {
                e.preventDefault();
                e.stopPropagation();
                setRunning(!running);
            }
        }, true);

        const refreshViews = () => {
            paintChatBtn();
            if (this.__draw) {
                try { this.__draw(); } catch { }
            }
        };

        this.__ctl = {
            isRunning: () => running,
            setRunning,
            sendOnce: () => executeSend(true),
            rearmClick: () => { clickArmedAt = Date.now(); scanPopups(); },
            lockCurrentChannel: () => {
                const cid = getSelectedChannelId();
                if (!cid) { api.toast("Open a channel first", "#e8c478", 2000); return; }
                api.settings.set("channelMode", "locked");
                api.settings.set("lockedChannelId", cid);
                api.toast("Locked to " + getChannelLabel(cid), "#80d09c", 2000);
                refreshViews();
            },
            stats: () => ({
                running,
                sentCount,
                clickedCount,
                lastStatus,
                targetLabel: getChannelMode() === "locked" && getLockedChannelId()
                    ? getChannelLabel(getLockedChannelId())
                    : "Current channel (" + getChannelLabel(getSelectedChannelId()) + ")"
            }),
            refresh: refreshViews
        };

        api.cleanup(() => {
            stopped = true;
            running = false;
            clearTimeout(sendTimer);
            clearInterval(fluxTimer);
            for (const t of pendingClickTimers) clearTimeout(t);
            pendingClickTimers.clear();
            if (chatBtn) chatBtn.remove();
            chatBtn = null;
            this.__ctl = null;
        });

        return true;
    },

    options(api) {
        const { h, row, toggle, input, select, note } = api.ui;
        const ctl = () => this.__ctl;
        const view = h("div");

        const statusLine = h("div", {
            style: "padding:7px 10px;border-radius:6px;margin-bottom:8px;background:rgba(255,255,255,.035);border:1px solid var(--ig-child-border,#1c1c1c);font-size:12px;color:var(--ig-bright,#e8ecf2);display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"
        });

        const drawStatus = () => {
            const c = ctl();
            const st = c ? c.stats() : { running: false, sentCount: 0, clickedCount: 0, lastStatus: "Plugin stopped", targetLabel: "Current channel" };
            statusLine.replaceChildren(
                h("span", { style: "color:" + (st.running ? "#67d691" : "#949ba4") + ";font-weight:700" },
                    st.running ? "● AUTO-SEND: ON" : "○ AUTO-SEND: OFF"),
                h("span", { style: "color:#9dbfea" }, "Sent: " + st.sentCount + " · Clicked: " + st.clickedCount),
                h("span", { style: "color:#949ba4" }, st.lastStatus)
            );
        };

        this.__draw = () => {
            drawStatus();
            if (btnRun && ctl()) {
                const on = ctl().isRunning();
                btnRun.textContent = on ? "Stop Auto-Send (Ctrl+Shift+K)" : "Start Auto-Send (Ctrl+Shift+K)";
                btnRun.className = "fc-btn" + (on ? "" : " sec");
                btnRun.style.background = on ? "#da373c" : "";
                btnRun.style.color = on ? "#fff" : "";
            }
            if (chHint && ctl()) {
                chHint.textContent = "Target: " + ctl().stats().targetLabel;
            }
        };

        const btnRun = h("button", { type: "button", class: "fc-btn sec", style: "height:30px" }, "Start Auto-Send (Ctrl+Shift+K)");
        btnRun.addEventListener("click", () => { if (ctl()) ctl().setRunning(!ctl().isRunning()); });

        const btnOnce = h("button", { type: "button", class: "fc-btn sec", style: "height:30px" }, "Send once now");
        btnOnce.addEventListener("click", () => { if (ctl()) ctl().sendOnce(); });

        const btnLock = h("button", { type: "button", class: "fc-btn sec", style: "height:28px" }, "Lock current channel");
        btnLock.addEventListener("click", () => { if (ctl()) ctl().lockCurrentChannel(); });

        const chHint = h("span", { style: "font-size:11.5px;color:var(--ig-secondary,#8a92a0)" }, "");

        const cmdIn = input(api.settings.get("commandText", ""), v => api.settings.set("commandText", v), "/skrzynie or !drop or phrase");
        cmdIn.style.width = "220px";

        const intIn = input(api.settings.get("intervalSec", 15), v => api.settings.set("intervalSec", Math.max(1, Number(v) || 15)), "15", "number");
        intIn.style.width = "80px";

        const jitIn = input(api.settings.get("jitterSec", 0), v => api.settings.set("jitterSec", Math.max(0, Number(v) || 0)), "0", "number");
        jitIn.style.width = "80px";

        const btnTextIn = input(api.settings.get("buttonTargets", "krolewska"), v => {
            api.settings.set("buttonTargets", v);
            if (ctl()) ctl().refresh();
        }, "e.g. krolewska, odbierz");
        btnTextIn.style.width = "220px";

        const filterIn = input(api.settings.get("messageFilter", ""), v => api.settings.set("messageFilter", v), "optional, e.g. Podziemny Drop Skrzyn");
        filterIn.style.width = "220px";

        const delayIn = input(api.settings.get("clickDelayMs", 350), v => api.settings.set("clickDelayMs", Math.max(50, Number(v) || 350)), "350", "number");
        delayIn.style.width = "90px";

        this.__draw();

        view.append(
            statusLine,
            h("div", { style: "display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px" }, btnRun, btnOnce),
            row("Command or phrase to type/send", cmdIn),
            row("Repeat interval (seconds)", intIn),
            row("Random extra delay 0–X (seconds)", jitIn),
            row("Send method", select([
                ["smart", "Smart (/commands in chat box, text via API)"],
                ["slate", "Always type into open chat box"],
                ["api", "Direct API message (no slash commands)"]
            ], api.settings.get("sendMode", "smart"), v => api.settings.set("sendMode", v))),
            row("Channel mode", h("div", { style: "display:flex;align-items:center;gap:8px;flex-wrap:wrap" },
                select([["active", "Currently open channel"], ["locked", "Locked channel"]],
                    api.settings.get("channelMode", "active"), v => { api.settings.set("channelMode", v); if (ctl()) ctl().refresh(); }),
                btnLock)),
            h("div", { style: "margin:-2px 0 8px" }, chHint),
            row("Overwrite existing text in chat box", toggle(api.settings.get("overwriteDraft", false), v => api.settings.set("overwriteDraft", v))),
            row("Show quick robot button in chat bar", toggle(api.settings.get("showChatButton", true), v => {
                api.settings.set("showChatButton", v);
                if (ctl()) ctl().refresh();
            })),

            note("— Auto-Click Popup / Embed Button —"),
            row("Auto-click matching bot buttons", toggle(api.settings.get("autoClickEnabled", false), v => {
                api.settings.set("autoClickEnabled", v);
                if (ctl()) ctl().rearmClick();
                if (ctl()) ctl().refresh();
            })),
            row("Button text to click (comma-separated)", btnTextIn),
            row("Required popup/message text (optional)", filterIn),
            row("Delay before clicking (ms)", delayIn),
            row("Only click buttons on bot/app messages", toggle(api.settings.get("botsOnly", true), v => api.settings.set("botsOnly", v))),
            row("Also check modal dialog popups", toggle(api.settings.get("clickDialogs", false), v => api.settings.set("clickDialogs", v))),
            row("Show toast notification on click", toggle(api.settings.get("clickToast", true), v => api.settings.set("clickToast", v))),
            note("Accent-insensitive & case-insensitive: 'krolewska' matches '👑 Królewska (300k)'. Only freshly appeared or updated popups are clicked (old chat history is ignored). Toggle anytime with the robot icon in the chat bar or Ctrl+Shift+K.")
        );

        return [view];
    }
});
