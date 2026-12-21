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
            sendCmd("cmd:bc:social:" + JSON.stringify({ reqId, method, path, body: body || null }));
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
            .sc-rr-wrap {
                display: flex;
                justify-content: flex-end;
                align-items: center;
                gap: 5px;
                margin: 2px 16px 2px 72px;
                padding: 0;
                pointer-events: auto;
                user-select: none;
            }
            .sc-rr-pill {
                display: inline-flex;
                align-items: center;
                gap: 4px;
                padding: 1px 7px;
                border-radius: 999px;
                font-size: 11px;
                font-weight: 600;
                line-height: 16px;
                letter-spacing: 0.01em;
                color: #8ab4f8;
                background: rgba(138, 180, 248, 0.1);
                border: 1px solid rgba(138, 180, 248, 0.22);
                cursor: default;
                transition: background 0.15s ease, border-color 0.15s ease;
            }
            .sc-rr-pill:hover {
                background: rgba(138, 180, 248, 0.18);
                border-color: rgba(138, 180, 248, 0.38);
            }
            .sc-rr-pill svg {
                width: 13px;
                height: 13px;
                flex: none;
                stroke: currentColor;
                fill: none;
                stroke-width: 2.2;
                stroke-linecap: round;
                stroke-linejoin: round;
            }
            .sc-rr-time {
                opacity: 0.72;
                font-weight: 500;
                font-size: 10.5px;
            }
            .sc-rr-avatars {
                display: inline-flex;
                align-items: center;
                margin-right: 1px;
            }
            .sc-rr-av {
                width: 13px;
                height: 13px;
                border-radius: 50%;
                object-fit: cover;
                margin-left: -3px;
                border: 1px solid rgba(15, 18, 26, 0.85);
            }
            .sc-rr-av:first-child { margin-left: 0; }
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

        // ---- Report my read position ----
        const reportCurrentRead = async () => {
            if (stopped || !cfg.send()) return;
            if (document.hidden || !document.hasFocus()) return;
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
                readersByChannel.set(String(cid), res.data.readers);
                renderReceipts();
            } else if (!res || !res.ok) {
                // Allow retry on transient error
                if (lastSentByChannel.get(String(cid)) === latestMid) {
                    if (prevSent) lastSentByChannel.set(String(cid), prevSent);
                    else lastSentByChannel.delete(String(cid));
                }
            }
        };

        const scheduleReport = (delay = 650) => {
            if (stopped) return;
            clearTimeout(reportTimer);
            reportTimer = setTimeout(() => { reportCurrentRead(); }, delay);
        };

        // ---- Poll readers for active channel ----
        const pollCurrentChannel = async (force = false) => {
            if (stopped || document.hidden) return;
            if (document.getElementById("skycord-panel")) return;
            const cid = SCS.getChannelId ? SCS.getChannelId() : null;
            if (!cid || !/^\d{15,22}$/.test(String(cid))) return;
            if (!isChannelAllowed(cid)) return;
            const now = Date.now();
            if (!force && cid === lastPolledCid && (now - lastPollAt) < 4200) return;
            lastPolledCid = String(cid);
            lastPollAt = now;

            const res = await socialApi("GET", `/social/read?channelId=${encodeURIComponent(String(cid))}`);
            if (stopped) return;
            if (res && res.ok && res.data && res.data.readers) {
                readersByChannel.set(String(cid), res.data.readers);
                renderReceipts();
            }
        };

        // ---- Render Seen pills on your latest seen message(s) ----
        const DOUBLE_CHECK_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M1.5 12.5L6 17L15 7"/><path d="M8.5 13.5L12 17L22 6"/></svg>`;

        const clearReceiptsDom = () => {
            for (const el of document.querySelectorAll(".sc-rr-wrap")) el.remove();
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

            // Collect my visible messages in DOM order
            const rows = document.querySelectorAll(`li[id^="chat-messages-${cid}-"]`);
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
                const existing = r.li.querySelector(":scope > .sc-rr-wrap");
                if (!readersHere || !readersHere.length) {
                    if (existing) existing.remove();
                    continue;
                }
                readersHere.sort((a, b) => b.at - a.at);
                const latestAt = readersHere[0].at;
                const sig = readersHere.map(x => x.uid + ":" + x.at).join("|") + "|" + (cfg.showTime() ? "1" : "0");
                if (existing && existing.dataset.sig === sig) continue;

                const wrap = existing || document.createElement("div");
                wrap.className = "sc-rr-wrap";
                wrap.dataset.sig = sig;

                const tipLines = readersHere.map(x => `Seen by ${x.username}${x.at ? " at " + fmtClock(x.at) : ""}`);
                const label = is1on1
                    ? "Seen"
                    : (readersHere.length === 1 ? `Seen by ${readersHere[0].username}` : `Seen by ${readersHere.length}`);
                const timeHtml = (cfg.showTime() && latestAt) ? `<span class="sc-rr-time">· ${fmtClock(latestAt)}</span>` : "";
                const avHtml = !is1on1
                    ? `<span class="sc-rr-avatars">${readersHere.slice(0, 3).filter(x => x.avatar).map(x => `<img class="sc-rr-av" src="${x.avatar}" alt="">`).join("")}</span>`
                    : "";

                wrap.innerHTML = `<span class="sc-rr-pill" title="${tipLines.join("\n").replace(/"/g, "&quot;")}">${avHtml}${DOUBLE_CHECK_SVG}<span>${label.replace(/</g, "&lt;")}</span>${timeHtml}</span>`;
                if (!existing) r.li.appendChild(wrap);
            }

            // Remove any stale badges on non-matching rows
            for (const el of document.querySelectorAll(".sc-rr-wrap")) {
                const li = el.closest('li[id^="chat-messages-"]');
                if (!li) { el.remove(); continue; }
                const m = /chat-messages-(\d+)-(\d+)/.exec(li.id);
                if (!m || m[1] !== String(cid) || !targetMap.has(m[2])) el.remove();
            }
        };

        // ---- Listeners ----
        api.flux.subscribe("CHANNEL_SELECT", () => {
            if (stopped) return;
            scheduleReport(700);
            pollCurrentChannel(true);
            setTimeout(renderReceipts, 250);
        });
        api.flux.subscribe("MESSAGE_CREATE", ev => {
            if (stopped || !ev) return;
            const cid = SCS.getChannelId ? SCS.getChannelId() : null;
            if (cid && String(ev.channelId) === String(cid)) {
                scheduleReport(700);
                setTimeout(renderReceipts, 200);
            }
        });
        api.flux.subscribe("WINDOW_FOCUS", ev => {
            if (stopped) return;
            if (!ev || ev.focused !== false) {
                scheduleReport(500);
                pollCurrentChannel(true);
            }
        });
        api.on(window, "focus", () => { scheduleReport(500); pollCurrentChannel(true); });
        api.on(document, "visibilitychange", () => {
            if (!document.hidden) { scheduleReport(500); pollCurrentChannel(true); }
        });

        api.dom.observe(renderReceipts, { throttle: 450 });
        const pollIv = setInterval(() => {
            pollCurrentChannel(false);
            reportCurrentRead();
        }, 5000);

        scheduleReport(900);
        pollCurrentChannel(true);

        api.cleanup(() => {
            stopped = true;
            clearTimeout(reportTimer);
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
