// Skycord Read Receipts: shows "Seen" checkmarks on your messages when another Skycord user
// reads them in DMs, Group DMs, or server channels (synced via Skycord's Cloudflare Worker).
window.Skycord.definePlugin({
    id: "read-receipts",
    name: "Read Receipts",
    description: "Shows Seen checkmarks on your messages when other Skycord users read them in DMs or servers (Skycord-to-Skycord).",
    author: "Skycord",
    version: "1.0.0",
    category: "Chat",
    enabledByDefault: true,
    webpack: true,

    start(api) {
        const SCS = api.stores.get("SelectedChannelStore");
        const CS = api.stores.get("ChannelStore");
        const MS = api.stores.get("MessageStore");
        const US = api.stores.get("UserStore");
        if (!SCS || !CS || !MS || !US) return false;

        let stopped = false;

        // ---- Authenticated bridge to Cloudflare Worker (/social/*) ----
        let reqSeq = 0;
        const pendingReqs = new Map();
        const sendCmd = c => { if (typeof api.command === "function") api.command(c); };

        api.on(window, "skycord-social-res", e => {
            const d = e && e.detail;
            if (!d || !d.reqId) return;
            const p = pendingReqs.get(d.reqId);
            if (!p) return;
            pendingReqs.delete(d.reqId);
            clearTimeout(p.t);
            p.resolve(d);
        });

        const socialApi = (method, path, body) => new Promise(resolve => {
            const reqId = "rr_" + (++reqSeq) + "_" + Math.random().toString(36).slice(2, 6);
            const t = setTimeout(() => {
                pendingReqs.delete(reqId);
                resolve({ ok: false, error: "timeout" });
            }, 8000);
            pendingReqs.set(reqId, { resolve, t });
            sendCmd("bc:social:" + JSON.stringify({ reqId, method, path, body: body || null }));
        });

        // ---- Settings ----
        const cfg = {
            send: () => api.settings.get("sendReceipts", true) !== false,
            dms: () => api.settings.get("showInDms", true) !== false,
            servers: () => api.settings.get("showInServers", true) !== false,
            showTime: () => api.settings.get("showTime", true) !== false
        };

        // ---- Styles ----
        api.addStyle(`
            .sc-rr-inline {
                display: inline-flex;
                align-items: center;
                gap: 3px;
                margin-left: 6px;
                vertical-align: baseline;
                font-family: ui-monospace, "Cascadia Mono", Consolas, monospace;
                font-size: 11px;
                font-weight: 600;
                line-height: 1;
                color: #8ab4f8;
                opacity: 0.88;
                user-select: none;
                cursor: default;
                transition: opacity 0.15s ease, color 0.15s ease;
            }
            .sc-rr-inline:hover {
                opacity: 1;
                color: #b4d0ff;
            }
            .sc-rr-block {
                display: flex;
                align-items: center;
                margin: 2px 0 2px 72px;
                pointer-events: auto;
                user-select: none;
            }
            .sc-rr-block .sc-rr-inline {
                margin-left: 0;
            }
            .sc-rr-time {
                opacity: 0.7;
                font-weight: 500;
                font-size: 10.5px;
            }
        `);

        // ---- Helpers ----
        const getMe = () => {
            try { return US.getCurrentUser ? US.getCurrentUser() : null; } catch { return null; }
        };
        const getAvatarUrl = u => {
            if (!u || !u.id) return "";
            if (u.avatar) return `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=32`;
            return "";
        };
        const isChannelAllowed = cid => {
            if (!cid) return false;
            try {
                const ch = CS.getChannel ? CS.getChannel(String(cid)) : null;
                if (!ch) return false;
                if (ch.type === 1 || ch.type === 3) return cfg.dms();
                return cfg.servers();
            } catch { return false; }
        };
        const isDmChannel = cid => {
            try {
                const ch = CS.getChannel ? CS.getChannel(String(cid)) : null;
                return !!(ch && ch.type === 1);
            } catch { return false; }
        };
        const getLatestMessageId = cid => {
            try {
                const col = MS.getMessages ? MS.getMessages(String(cid)) : null;
                if (col) {
                    if (typeof col.last === "function") {
                        const l = col.last();
                        if (l && /^\d{15,22}$/.test(String(l.id))) return String(l.id);
                    }
                    const arr = col._array || (Array.isArray(col) ? col : null);
                    if (arr && arr.length) {
                        const l = arr[arr.length - 1];
                        if (l && /^\d{15,22}$/.test(String(l.id))) return String(l.id);
                    }
                }
            } catch { }
            // DOM fallback
            try {
                const rows = document.querySelectorAll(`li[id^="chat-messages-${cid}-"]`);
                if (rows.length) {
                    const last = rows[rows.length - 1];
                    const m = /chat-messages-\d+-(\d+)/.exec(last.id);
                    if (m) return m[1];
                }
            } catch { }
            return null;
        };

        const cmpSnowflake = (a, b) => {
            try {
                const ba = BigInt(a), bb = BigInt(b);
                return ba > bb ? 1 : (ba < bb ? -1 : 0);
            } catch { return 0; }
        };

        const fmtClock = ts => {
            try {
                const d = new Date(Number(ts) || Date.now());
                const now = new Date();
                const hh = String(d.getHours()).padStart(2, "0");
                const mm = String(d.getMinutes()).padStart(2, "0");
                if (d.toDateString() === now.toDateString()) return `${hh}:${mm}`;
                return `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")} ${hh}:${mm}`;
            } catch { return ""; }
        };

        // ---- State ----
        const readersByChannel = new Map(); // cid -> { [uid]: { messageId, username, avatar, at } }
        const lastSentByChannel = new Map(); // cid -> messageId
        let reportTimer = null;
        let lastPolledCid = "";
        let lastPollAt = 0;
        let lastActiveAt = Date.now();

        const bumpActivity = () => { lastActiveAt = Date.now(); };
        api.on(window, "pointerdown", bumpActivity, { passive: true, capture: true });
        api.on(window, "keydown", bumpActivity, { passive: true, capture: true });
        api.on(window, "wheel", bumpActivity, { passive: true, capture: true });
        let lastMoveBump = 0;
        api.on(window, "mousemove", () => {
            const n = Date.now();
            if (n - lastMoveBump > 2000) {
                lastMoveBump = n;
                const wasIdle = (n - lastActiveAt) > 45000;
                lastActiveAt = n;
                if (wasIdle && document.hasFocus() && !document.hidden) scheduleReport(350);
            }
        }, { passive: true, capture: true });

        const isScrolledNearBottom = () => {
            try {
                const scroller = document.querySelector('ol[data-list-id="chat-messages"]')?.closest('[class*="scroller_"]')
                    || document.querySelector('[class*="messagesWrapper_"] [class*="scroller_"]');
                if (!scroller) return true;
                const gap = scroller.scrollHeight - (scroller.scrollTop + scroller.clientHeight);
                return gap <= 220;
            } catch { return true; }
        };

        // Monotonic merge so a slightly older edge-cached KV response can NEVER move [read] backwards
        const mergeChannelReaders = (cid, incoming) => {
            if (!incoming || typeof incoming !== "object") return;
            const cur = Object.assign({}, readersByChannel.get(String(cid)) || {});
            for (const [uid, rec] of Object.entries(incoming)) {
                if (!rec || !/^\d{15,22}$/.test(String(rec.messageId || ""))) continue;
                const prev = cur[uid];
                if (!prev || cmpSnowflake(rec.messageId, prev.messageId) > 0 || (cmpSnowflake(rec.messageId, prev.messageId) === 0 && Number(rec.at || 0) > Number(prev.at || 0))) {
                    cur[uid] = rec;
                }
            }
            readersByChannel.set(String(cid), cur);
        };

        // ---- Report my read position (only when window is focused, user is active, and scrolled to bottom) ----
        const reportCurrentRead = async () => {
            if (stopped || !cfg.send()) return;
            if (document.hidden || !document.hasFocus()) return;
            if ((Date.now() - lastActiveAt) > 45000) return; // User walked away / AFK with Discord open
            if (!isScrolledNearBottom()) return; // Scrolled up reading old messages, hasn't seen bottom yet
            const me = getMe();
            if (!me || !me.id) return;
            const cid = SCS.getChannelId ? SCS.getChannelId() : null;
            if (!cid || !/^\d{15,22}$/.test(String(cid))) return;
            if (!isChannelAllowed(cid)) return;

            const latestMid = getLatestMessageId(cid);
            if (!latestMid) return;
            const prevSent = lastSentByChannel.get(String(cid));
            if (prevSent && cmpSnowflake(latestMid, prevSent) <= 0) return;

            lastSentByChannel.set(String(cid), latestMid);
            const res = await socialApi("POST", "/social/read", {
                userId: String(me.id),
                channelId: String(cid),
                messageId: latestMid,
                username: me.globalName || me.username || String(me.id),
                avatar: getAvatarUrl(me)
            });
            if (res && res.ok && res.data && res.data.readers) {
                mergeChannelReaders(cid, res.data.readers);
                renderReceipts();
            } else if (!res || !res.ok) {
                // Allow retry on transient error
                if (lastSentByChannel.get(String(cid)) === latestMid) {
                    if (prevSent) lastSentByChannel.set(String(cid), prevSent);
                    else lastSentByChannel.delete(String(cid));
                }
            }
        };

        const scheduleReport = (delay = 100) => {
            if (stopped) return;
            clearTimeout(reportTimer);
            reportTimer = setTimeout(() => { reportCurrentRead(); }, delay);
        };

        // ---- Poll readers for active channel (fast 1.5s while focused so [read] jumps live) ----
        let pollBusy = false;
        const pollCurrentChannel = async (force = false) => {
            if (stopped || pollBusy || document.hidden) return;
            if (document.getElementById("skycord-panel")) return;
            const cid = SCS.getChannelId ? SCS.getChannelId() : null;
            if (!cid || !/^\d{15,22}$/.test(String(cid))) return;
            if (!isChannelAllowed(cid)) return;
            const now = Date.now();
            const minGap = document.hasFocus() ? 1300 : 6000;
            if (!force && String(cid) === lastPolledCid && (now - lastPollAt) < minGap) return;
            lastPolledCid = String(cid);
            lastPollAt = now;
            pollBusy = true;
            try {
                const res = await socialApi("GET", `/social/read?channelId=${encodeURIComponent(String(cid))}`);
                if (stopped) return;
                if (res && res.ok && res.data && res.data.readers) {
                    mergeChannelReaders(cid, res.data.readers);
                    renderReceipts();
                }
            } finally {
                pollBusy = false;
            }
        };

        // ---- Render [read] tag inline right next to your latest read message ----
        const clearReceiptsDom = () => {
            for (const el of document.querySelectorAll(".sc-rr-tag, .sc-rr-block")) el.remove();
        };

        const renderReceipts = () => {
            if (stopped) return;
            const me = getMe();
            const cid = SCS.getChannelId ? SCS.getChannelId() : null;
            if (!me || !cid || !isChannelAllowed(cid)) { clearReceiptsDom(); return; }

            const readersMap = readersByChannel.get(String(cid));
            if (!readersMap || typeof readersMap !== "object") { clearReceiptsDom(); return; }

            const otherReaders = Object.entries(readersMap)
                .filter(([uid, rec]) => uid !== String(me.id) && rec && /^\d{15,22}$/.test(String(rec.messageId || "")))
                .map(([uid, rec]) => ({
                    uid,
                    messageId: String(rec.messageId),
                    username: String(rec.username || uid),
                    avatar: String(rec.avatar || ""),
                    at: Number(rec.at || 0)
                }));

            if (!otherReaders.length) { clearReceiptsDom(); return; }

            // Collect my visible messages scoped strictly to chat list (never scan full document!)
            const chatOl = document.querySelector('ol[data-list-id="chat-messages"]');
            if (!chatOl) return;
            const rows = chatOl.querySelectorAll(`li[id^="chat-messages-${cid}-"]`);
            const myRows = [];
            for (const li of rows) {
                const m = /chat-messages-(\d+)-(\d+)/.exec(li.id);
                if (!m) continue;
                let msg = null;
                try { msg = MS.getMessage ? MS.getMessage(m[1], m[2]) : null; } catch { }
                if (!msg || !msg.author || String(msg.author.id) !== String(me.id)) continue;
                myRows.push({ li, mid: m[2] });
            }

            if (!myRows.length) { clearReceiptsDom(); return; }

            // For each reader, attach them to the LATEST of my messages with mid <= reader.messageId
            const targetMap = new Map(); // mid -> reader[]
            for (const reader of otherReaders) {
                let latestSeenRow = null;
                for (const r of myRows) {
                    if (cmpSnowflake(r.mid, reader.messageId) <= 0) {
                        latestSeenRow = r;
                    }
                }
                if (latestSeenRow) {
                    if (!targetMap.has(latestSeenRow.mid)) targetMap.set(latestSeenRow.mid, []);
                    targetMap.get(latestSeenRow.mid).push(reader);
                }
            }

            const is1on1 = isDmChannel(cid);

            // Sync DOM cleanly without flicker
            for (const r of myRows) {
                const readersHere = targetMap.get(r.mid);
                const existing = r.li.querySelector(".sc-rr-tag, .sc-rr-block");
                if (!readersHere || !readersHere.length) {
                    if (existing) existing.remove();
                    continue;
                }
                readersHere.sort((a, b) => b.at - a.at);
                const latestAt = readersHere[0].at;
                const sig = readersHere.map(x => x.uid + ":" + x.at).join("|") + "|" + (cfg.showTime() ? "1" : "0");
                if (existing && existing.dataset.sig === sig) continue;
                if (existing) existing.remove();

                const tipLines = readersHere.map(x => `Read by ${x.username}${x.at ? " at " + fmtClock(x.at) : ""}`);
                const baseLabel = is1on1
                    ? "read"
                    : (readersHere.length === 1 ? `read · ${readersHere[0].username}` : `read by ${readersHere.length}`);
                const timePart = (cfg.showTime() && latestAt) ? ` ${fmtClock(latestAt)}` : "";
                const displayTxt = `[${baseLabel}${timePart}]`;

                const tag = document.createElement("span");
                tag.className = "sc-rr-inline sc-rr-tag";
                tag.dataset.sig = sig;
                tag.title = tipLines.join("\n");
                tag.textContent = displayTxt;

                // Place inline right after message text so it's immediately visible next to the message
                const contentEl = r.li.querySelector('[id^="message-content-"]');
                if (contentEl && (contentEl.textContent || "").trim().length > 0 || (contentEl && contentEl.querySelector("img.emoji"))) {
                    contentEl.appendChild(tag);
                } else {
                    // Pure attachment / image / sticker message with no text: place left-aligned right below it
                    const block = document.createElement("div");
                    block.className = "sc-rr-block";
                    block.dataset.sig = sig;
                    block.appendChild(tag);
                    r.li.appendChild(block);
                }
            }

            // Remove any stale badges on non-matching rows inside chat list
            for (const el of chatOl.querySelectorAll(".sc-rr-tag, .sc-rr-block")) {
                const li = el.closest('li[id^="chat-messages-"]');
                if (!li) { el.remove(); continue; }
                const m = /chat-messages-(\d+)-(\d+)/.exec(li.id);
                if (!m || m[1] !== String(cid) || !targetMap.has(m[2])) el.remove();
            }
        };

        // ---- Listeners ----
        let chRenderTimer = 0;
        const scheduleRender = ms => {
            clearTimeout(chRenderTimer);
            chRenderTimer = setTimeout(() => { chRenderTimer = 0; if (!stopped) renderReceipts(); }, ms);
        };
        api.flux.subscribe("CHANNEL_SELECT", () => {
            if (stopped) return;
            bumpActivity();
            scheduleReport(260);
            pollCurrentChannel(true);
            scheduleRender(220);
        });
        api.flux.subscribe("MESSAGE_CREATE", ev => {
            if (stopped || !ev) return;
            const cid = SCS.getChannelId ? SCS.getChannelId() : null;
            if (cid && String(ev.channelId) === String(cid)) {
                scheduleReport(120);
                scheduleRender(60);
                // Fast follow-up poll right after sending a message so [read] jumps immediately
                const me = getMe();
                const authorId = ev.message && ev.message.author ? String(ev.message.author.id) : "";
                if (me && authorId === String(me.id)) {
                    setTimeout(() => pollCurrentChannel(true), 650);
                }
            }
        });
        api.flux.subscribe("WINDOW_FOCUS", ev => {
            if (stopped) return;
            if (!ev || ev.focused !== false) {
                bumpActivity();
                scheduleReport(100);
                pollCurrentChannel(true);
            }
        });
        api.on(window, "focus", () => { bumpActivity(); scheduleReport(100); pollCurrentChannel(true); });
        api.on(document, "visibilitychange", () => {
            if (!document.hidden && document.hasFocus()) { bumpActivity(); scheduleReport(100); pollCurrentChannel(true); }
        });
        let lastScrollReportAt = 0;
        api.on(document, "scroll", () => {
            if (document.hidden) return;
            const now = performance.now();
            if (now - lastScrollReportAt < 350) return;
            lastScrollReportAt = now;
            // Zero layout reads during scroll — reportCurrentRead() checks isScrolledNearBottom() after scrolling settles
            scheduleReport(380);
        }, { passive: true, capture: true });

        api.dom.observe(renderReceipts, { throttle: 1200 });
        const pollIv = setInterval(() => {
            pollCurrentChannel(false);
            reportCurrentRead();
        }, 2500);

        scheduleReport(300);
        pollCurrentChannel(true);

        api.cleanup(() => {
            stopped = true;
            clearTimeout(reportTimer);
            clearTimeout(chRenderTimer);
            clearInterval(pollIv);
            for (const p of pendingReqs.values()) clearTimeout(p.t);
            pendingReqs.clear();
            clearReceiptsDom();
        });

        return true;
    },

    options(api) {
        const { row, toggle, note } = api.ui;
        return [
            row("Send My Read Receipts", "Let other Skycord users see when you have read their messages.",
                toggle(api.settings.get("sendReceipts", true) !== false, v => api.settings.set("sendReceipts", v))),
            row("Show in DMs & Group DMs", "Display Seen checkmarks on your DM messages.",
                toggle(api.settings.get("showInDms", true) !== false, v => api.settings.set("showInDms", v))),
            row("Show in Server Channels", "Display Seen checkmarks on your server messages.",
                toggle(api.settings.get("showInServers", true) !== false, v => api.settings.set("showInServers", v))),
            row("Show Seen Timestamp", "Include the time the message was seen next to the checkmark.",
                toggle(api.settings.get("showTime", true) !== false, v => api.settings.set("showTime", v))),
            note("Works Skycord-to-Skycord: read status appears when the other person also uses Skycord (Discord never sends read states for regular non-Skycord users).")
        ];
    }
});
