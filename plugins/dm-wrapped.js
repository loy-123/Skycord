// DM & Friend Wrapped: generates a Spotify-Wrapped-style stats card for any DM or channel
// (You vs Them talk ratio, who texts first, median reply speed, 24h activity chart, top emojis & words, vibe badge)
// and exports a crisp 1200x720 PNG card you can copy or drop straight into chat (Alt+Shift+W).
window.Skycord.definePlugin({
    id: "dm-wrapped",
    name: "DM & Friend Wrapped",
    description: "Generate a Spotify-Wrapped stats poster for any DM or chat (talk ratio, reply speed, 24h heatmap, top words & emojis) and export PNG (Alt+Shift+W).",
    author: "Skycord",
    version: "1.0.0",
    category: "Fun",
    enabledByDefault: true,
    webpack: true,

    start(api) {
        const STOPWORDS = new Set([
            "the", "and", "for", "that", "this", "with", "you", "your", "are", "have", "not", "but", "from", "they", "what",
            "just", "like", "can", "will", "was", "were", "been", "about", "there", "their", "here", "some", "more", "very",
            "when", "where", "how", "who", "why", "out", "get", "got", "did", "does", "all", "one", "out", "its", "im", "dont",
            "cant", "yeah", "yes", "nah", "okay", "too", "also", "then", "than", "into", "only", "even", "back", "still",
            "nie", "tak", "jest", "ale", "jak", "cos", "coś", "teraz", "tylko", "juz", "już", "moze", "może", "mam", "masz",
            "sie", "się", "dla", "czy", "tam", "tutaj", "tego", "tym", "tez", "też", "mnie", "cie", "cię", "bylo", "było",
            "bedzie", "będzie", "jestem", "jestes", "jesteś", "ktory", "który", "bardzo", "wszystko", "nic", "albo", "przez",
            "https", "http", "www", "com", "net", "org", "tenor", "giphy", "discord", "cdn"
        ]);

        const getStore = n => { try { return api.stores && api.stores.get(n); } catch { return null; } };

        const avatarFor = u => {
            if (!u) return "";
            if (u.avatar) return `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=256`;
            try {
                const idx = u.discriminator && u.discriminator !== "0"
                    ? Number(u.discriminator) % 5
                    : Number((BigInt(u.id || "0") >> 22n) % 6n);
                return `https://cdn.discordapp.com/embed/avatars/${idx}.png`;
            } catch { return ""; }
        };

        const loadBitmap = async url => {
            if (!url) return null;
            try {
                const r = await fetch(url, { mode: "cors", cache: "force-cache" });
                if (!r.ok) return null;
                return await createImageBitmap(await r.blob());
            } catch { return null; }
        };

        const getChannelContext = () => {
            const SC = getStore("SelectedChannelStore");
            const CS = getStore("ChannelStore");
            const US = getStore("UserStore");
            const GS = getStore("GuildStore");
            const cid = SC && SC.getChannelId && SC.getChannelId();
            if (!cid) return null;
            const ch = CS && CS.getChannel && CS.getChannel(cid);
            const me = US && US.getCurrentUser && US.getCurrentUser();
            const isDm = !!(ch && (ch.type === 1 || ch.type === 3 || !ch.guild_id));
            let title = ch && ch.name ? (isDm ? ch.name : "#" + ch.name) : "Current Chat";
            let peer = null;
            if (ch && ch.type === 1 && Array.isArray(ch.recipients) && ch.recipients.length) {
                peer = US && US.getUser && US.getUser(ch.recipients[0]);
                if (peer) title = peer.globalName || peer.username;
            } else if (ch && ch.guild_id) {
                const g = GS && GS.getGuild && GS.getGuild(ch.guild_id);
                if (g && g.name) title = g.name + " · #" + (ch.name || "");
            }
            return { cid: String(cid), ch, me, peer, isDm, title };
        };

        const getRestApi = () => {
            try {
                return api.webpack.findByProps(['.set("X-Audit-Log-Reason",'], "get", "post")
                    || api.webpack.find(o => o && typeof o.get === "function" && typeof o.post === "function" && typeof o.patch === "function" && typeof o.del === "function");
            } catch { return null; }
        };

        const analyzeMessages = (ctx, overrideMsgs) => {
            const MS = getStore("MessageStore");
            const US = getStore("UserStore");
            let raw;
            if (Array.isArray(overrideMsgs) && overrideMsgs.length) {
                raw = overrideMsgs;
            } else {
                const col = MS && MS.getMessages && MS.getMessages(ctx.cid);
                raw = col ? (Array.isArray(col._array) ? col._array : (typeof col.toArray === "function" ? col.toArray() : [])) : [];
            }
            const msgs = raw.filter(m => m && (m.type === 0 || m.type === 19) && m.author);
            msgs.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

            const myId = ctx.me ? String(ctx.me.id) : "";
            let myCount = 0, otherCount = 0, myChars = 0, otherChars = 0;
            let myStarts = 0, otherStarts = 0;
            let myReplies = [], otherReplies = [];
            const hours = new Array(24).fill(0);
            const wordMap = new Map();
            const emojiMap = new Map();
            const authorCounts = new Map();

            let prevTime = 0, prevAuthor = "";
            const EMOJI_RE = /\p{Extended_Pictographic}|<a?:(\w+):\d+>/gu;

            for (const m of msgs) {
                const aid = String(m.author.id);
                const isMe = myId && aid === myId;
                const ts = new Date(m.timestamp).getTime();
                const content = String(m.content || "");

                if (isMe) { myCount++; myChars += content.length; }
                else { otherCount++; otherChars += content.length; }

                authorCounts.set(aid, (authorCounts.get(aid) || 0) + 1);

                if (isFinite(ts)) {
                    hours[new Date(ts).getHours()]++;
                    if (prevTime > 0) {
                        const gap = ts - prevTime;
                        if (gap >= 3 * 3600000) {
                            if (isMe) myStarts++; else otherStarts++;
                        } else if (prevAuthor && prevAuthor !== aid && gap > 0 && gap < 30 * 60000) {
                            if (isMe) myReplies.push(gap); else otherReplies.push(gap);
                        }
                    } else {
                        if (isMe) myStarts++; else otherStarts++;
                    }
                    prevTime = ts;
                    prevAuthor = aid;
                }

                // Emojis
                EMOJI_RE.lastIndex = 0;
                let em;
                while ((em = EMOJI_RE.exec(content))) {
                    const key = em[1] ? (":" + em[1] + ":") : em[0];
                    emojiMap.set(key, (emojiMap.get(key) || 0) + 1);
                }

                // Words
                const stripped = content
                    .replace(/```[\s\S]*?```|`[^`]+`|https?:\/\/\S+|<a?:\w+:\d+>|<[@#][!&]?\d+>/g, " ")
                    .toLowerCase();
                for (const w of (stripped.match(/\p{L}{3,18}/gu) || [])) {
                    if (STOPWORDS.has(w)) continue;
                    wordMap.set(w, (wordMap.get(w) || 0) + 1);
                }
            }

            const median = arr => {
                if (!arr.length) return null;
                const s = arr.slice().sort((a, b) => a - b);
                return s[Math.floor(s.length / 2)];
            };
            const fmtDur = ms => {
                if (ms == null) return "--";
                const s = Math.round(ms / 1000);
                if (s < 60) return s + "s";
                return Math.round(s / 60) + "m";
            };

            let peakHour = 0;
            for (let i = 1; i < 24; i++) if (hours[i] > hours[peakHour]) peakHour = i;
            const nightMsgs = hours[23] + hours[0] + hours[1] + hours[2] + hours[3] + hours[4];
            const total = msgs.length;

            const topWords = [...wordMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
            const topEmojis = [...emojiMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);

            // Pick top other user if not a 1-on-1 DM
            let topPeer = ctx.peer;
            if (!topPeer) {
                let bestId = "", bestN = 0;
                for (const [id, n] of authorCounts) {
                    if (id !== myId && n > bestN) { bestId = id; bestN = n; }
                }
                if (bestId && US && US.getUser) topPeer = US.getUser(bestId);
            }

            const myReplyMed = median(myReplies);
            const otherReplyMed = median(otherReplies);
            const avgLen = total ? Math.round((myChars + otherChars) / total) : 0;
            const totalEmojis = [...emojiMap.values()].reduce((a, b) => a + b, 0);

            let vibe = "Chill Chatter ✨";
            if (total && nightMsgs / total >= 0.35) vibe = "Certified Night Owls 🦉";
            else if (myReplyMed != null && otherReplyMed != null && (myReplyMed + otherReplyMed) / 2 < 25000) vibe = "Instant Repliers ⚡";
            else if (avgLen >= 68) vibe = "Essay Writers 📜";
            else if (total && totalEmojis / total >= 0.65) vibe = "Emoji Spammers 😂";
            else if (total >= 150) vibe = "Nonstop Yap Squad 🔥";

            const firstDate = msgs.length ? new Date(msgs[0].timestamp) : null;
            const lastDate = msgs.length ? new Date(msgs[msgs.length - 1].timestamp) : null;
            const spanStr = firstDate && lastDate
                ? firstDate.toLocaleDateString([], { month: "short", day: "numeric" }) + " – " + lastDate.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" })
                : "Recent history";

            return {
                total, myCount, otherCount,
                myPct: total ? Math.round((myCount / total) * 100) : 50,
                myStarts, otherStarts,
                myReplyStr: fmtDur(myReplyMed),
                otherReplyStr: fmtDur(otherReplyMed),
                hours, peakHour,
                topWords, topEmojis,
                vibe, spanStr, avgLen,
                peerName: topPeer ? (topPeer.globalName || topPeer.username) : (ctx.isDm ? ctx.title : "Others"),
                myName: ctx.me ? (ctx.me.globalName || ctx.me.username) : "You",
                myAvatar: avatarFor(ctx.me),
                peerAvatar: avatarFor(topPeer)
            };
        };

        const drawPoster = (canvas, ctxInfo, st, bmps) => {
            const W = 1200, H = 720;
            canvas.width = W; canvas.height = H;
            const c = canvas.getContext("2d");

            // Rich obsidian + subtle indigo/emerald radial studio backdrop
            const bg = c.createLinearGradient(0, 0, W, H);
            bg.addColorStop(0, "#08090e"); bg.addColorStop(0.55, "#0d0f18"); bg.addColorStop(1, "#090a0f");
            c.fillStyle = bg; c.fillRect(0, 0, W, H);

            const g1 = c.createRadialGradient(180, 120, 20, 180, 120, 440);
            g1.addColorStop(0, "rgba(126,182,255,0.20)"); g1.addColorStop(1, "rgba(0,0,0,0)");
            c.fillStyle = g1; c.fillRect(0, 0, W, H);

            const g2 = c.createRadialGradient(1040, 620, 20, 1040, 620, 460);
            g2.addColorStop(0, "rgba(74,222,128,0.16)"); g2.addColorStop(1, "rgba(0,0,0,0)");
            c.fillStyle = g2; c.fillRect(0, 0, W, H);

            const drawAvatar = (bmp, cx, cy, r, fallback, ring) => {
                c.save();
                c.beginPath(); c.arc(cx, cy, r + 3, 0, Math.PI * 2);
                c.fillStyle = ring; c.fill();
                c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.clip();
                if (bmp) c.drawImage(bmp, cx - r, cy - r, r * 2, r * 2);
                else {
                    c.fillStyle = "#1f2330"; c.fillRect(cx - r, cy - r, r * 2, r * 2);
                    c.fillStyle = "#fff"; c.font = "700 28px sans-serif"; c.textAlign = "center";
                    c.fillText((fallback || "?")[0].toUpperCase(), cx, cy + 10);
                }
                c.restore();
            };

            // Header
            drawAvatar(bmps.me, 92, 96, 38, st.myName, "rgba(126,182,255,0.7)");
            drawAvatar(bmps.peer, 152, 96, 38, st.peerName, "rgba(74,222,128,0.7)");

            c.textAlign = "left";
            c.font = `700 14px ui-monospace, Consolas, monospace`;
            c.fillStyle = "#9dbfea";
            c.fillText("SKYCORD CHAT WRAPPED  ·  " + st.spanStr.toUpperCase(), 214, 72);

            c.font = `800 36px "Segoe UI", "Inter", system-ui, sans-serif`;
            c.fillStyle = "#ffffff";
            const headTitle = ctxInfo.isDm ? (st.myName + " × " + st.peerName) : ctxInfo.title;
            c.fillText(headTitle.length > 34 ? headTitle.slice(0, 32) + "…" : headTitle, 214, 114);

            // Vibe badge top-right
            c.font = `700 18px "Segoe UI", "Inter", system-ui, sans-serif`;
            const vw = c.measureText(st.vibe).width + 36;
            c.save();
            c.beginPath(); c.roundRect(W - 52 - vw, 66, vw, 44, 22);
            c.fillStyle = "rgba(255,255,255,0.08)"; c.fill();
            c.strokeStyle = "rgba(255,255,255,0.18)"; c.lineWidth = 1.5; c.stroke();
            c.restore();
            c.textAlign = "center";
            c.fillStyle = "#ffffff";
            c.fillText(st.vibe, W - 52 - vw / 2, 95);

            // Helper panel box
            const panel = (x, y, w, h, title) => {
                c.save();
                c.beginPath(); c.roundRect(x, y, w, h, 18);
                c.fillStyle = "rgba(255,255,255,0.038)"; c.fill();
                c.strokeStyle = "rgba(255,255,255,0.10)"; c.lineWidth = 1.2; c.stroke();
                c.restore();
                c.textAlign = "left";
                c.font = `700 12px ui-monospace, Consolas, monospace`;
                c.fillStyle = "#8a94a6";
                c.fillText(title, x + 22, y + 30);
            };

            // Row 1: 4 Stat cards
            const cards = [
                ["MESSAGES ANALYZED", String(st.total), "avg " + st.avgLen + " chars/msg"],
                ["CONVO STARTER", st.myStarts >= st.otherStarts ? st.myName.slice(0, 14) : st.peerName.slice(0, 14), st.myStarts + " you · " + st.otherStarts + " them"],
                ["MEDIAN REPLY SPEED", st.myReplyStr + " / " + st.otherReplyStr, "you vs them"],
                ["PEAK CHAT HOUR", String(st.peakHour).padStart(2, "0") + ":00", st.hours[st.peakHour] + " msgs that hour"]
            ];
            cards.forEach(([k, v, sub], i) => {
                const x = 52 + i * 278, y = 166, w = 262, h = 128;
                panel(x, y, w, h, k);
                c.font = `800 32px "Segoe UI", "Inter", system-ui, sans-serif`;
                c.fillStyle = "#ffffff";
                c.fillText(v, x + 22, y + 78);
                c.font = `500 14px ui-monospace, Consolas, monospace`;
                c.fillStyle = "#94a3b8";
                c.fillText(sub, x + 22, y + 108);
            });

            // Row 2 Left: Talk Split + 24h Activity Bar Chart
            panel(52, 314, 650, 354, "TALK RATIO & 24-HOUR ACTIVITY");
            // Split bar
            const bx = 74, by = 368, bw = 606, bh = 22;
            const myW = Math.max(12, Math.min(bw - 12, Math.round(bw * (st.myPct / 100))));
            c.save();
            c.beginPath(); c.roundRect(bx, by, bw, bh, 11); c.clip();
            c.fillStyle = "#7eb6ff"; c.fillRect(bx, by, myW, bh);
            c.fillStyle = "#4ade80"; c.fillRect(bx + myW + 2, by, bw - myW - 2, bh);
            c.restore();

            c.font = `700 15px "Segoe UI", "Inter", system-ui, sans-serif`;
            c.textAlign = "left"; c.fillStyle = "#9fd0ff";
            c.fillText(`${st.myName.slice(0, 16)} · ${st.myPct}% (${st.myCount})`, bx, by - 10);
            c.textAlign = "right"; c.fillStyle = "#86efac";
            c.fillText(`${100 - st.myPct}% (${st.otherCount}) · ${st.peerName.slice(0, 16)}`, bx + bw, by - 10);

            // 24h bar chart
            const maxH = Math.max(1, ...st.hours);
            const chartX = 74, chartY = 430, chartW = 606, chartH = 180;
            const colW = chartW / 24;
            for (let hr = 0; hr < 24; hr++) {
                const v = st.hours[hr];
                const barH = Math.max(4, Math.round((v / maxH) * chartH));
                const x = chartX + hr * colW + 4;
                const y = chartY + chartH - barH;
                c.fillStyle = hr === st.peakHour ? "#ffffff" : "rgba(157,191,234,0.45)";
                c.beginPath(); c.roundRect(x, y, colW - 8, barH, 4); c.fill();
                if (hr % 4 === 0) {
                    c.textAlign = "center";
                    c.font = `600 11px ui-monospace, Consolas, monospace`;
                    c.fillStyle = "#71717a";
                    c.fillText(String(hr).padStart(2, "0"), x + (colW - 8) / 2, chartY + chartH + 22);
                }
            }

            // Row 2 Right: Top Words & Top Emojis
            panel(722, 314, 426, 170, "TOP WORDS");
            if (st.topWords.length) {
                st.topWords.forEach(([w, cnt], idx) => {
                    const y = 374 + idx * 21;
                    c.textAlign = "left";
                    c.font = `700 15px "Segoe UI", "Inter", system-ui, sans-serif`;
                    c.fillStyle = idx === 0 ? "#ffffff" : "#d4d4d8";
                    c.fillText(`${idx + 1}.  ${w}`, 744, y);
                    c.textAlign = "right";
                    c.font = `600 13px ui-monospace, Consolas, monospace`;
                    c.fillStyle = "#9dbfea";
                    c.fillText(`${cnt}×`, 1126, y);
                });
            } else {
                c.textAlign = "left"; c.font = "500 14px sans-serif"; c.fillStyle = "#71717a";
                c.fillText("Not enough words loaded yet", 744, 392);
            }

            panel(722, 498, 426, 170, "TOP EMOJIS");
            if (st.topEmojis.length) {
                st.topEmojis.forEach(([em, cnt], idx) => {
                    const y = 558 + idx * 21;
                    c.textAlign = "left";
                    c.font = `700 15px "Segoe UI Emoji", "Segoe UI", sans-serif`;
                    c.fillStyle = "#ffffff";
                    c.fillText(`${em}`, 744, y);
                    c.textAlign = "right";
                    c.font = `600 13px ui-monospace, Consolas, monospace`;
                    c.fillStyle = "#86efac";
                    c.fillText(`${cnt}×`, 1126, y);
                });
            } else {
                c.textAlign = "left"; c.font = "500 14px sans-serif"; c.fillStyle = "#71717a";
                c.fillText("No emojis found in loaded history", 744, 578);
            }
        };

        api.addStyle(`
            .sc-wr-bg {
                position: fixed; inset: 0; z-index: 100067; background: rgba(5,5,9,.78);
                display: flex; align-items: center; justify-content: center; padding: 18px;
                animation: sc-wr-in .15s cubic-bezier(.22,1,.36,1) both;
            }
            @keyframes sc-wr-in { from { opacity: 0; } to { opacity: 1; } }
            .sc-wr-box {
                width: min(820px, calc(100vw - 32px)); max-height: min(740px, 90vh);
                display: flex; flex-direction: column; border-radius: 16px; overflow: hidden;
                background: #0d0d11; border: 1px solid rgba(255,255,255,.15);
                box-shadow: 0 28px 80px rgba(0,0,0,.88); color: #f4f4f5;
                font-family: "gg sans", "Inter", "Segoe UI", system-ui, sans-serif;
            }
            .sc-wr-head {
                display: flex; align-items: center; justify-content: space-between; gap: 10px;
                padding: 13px 18px; border-bottom: 1px solid rgba(255,255,255,.08); background: rgba(255,255,255,.02);
            }
            .sc-wr-head h3 { margin: 0; font: 700 15.5px "gg sans", "Inter", system-ui, sans-serif; color: #fff; }
            .sc-wr-stage { position: relative; padding: 14px 18px 10px; display: flex; justify-content: center; align-items: center; }
            .sc-wr-stage canvas { width: 100%; max-width: 760px; height: auto; border-radius: 12px; border: 1px solid rgba(255,255,255,.12); box-shadow: 0 18px 50px rgba(0,0,0,.65); display: block; }
            .sc-wr-load {
                position: absolute; inset: 14px 18px 10px; border-radius: 12px;
                background: rgba(8, 10, 16, .88); backdrop-filter: blur(8px);
                border: 1px solid rgba(157,191,234,.22);
                display: none; flex-direction: column; align-items: center; justify-content: center; gap: 12px;
                padding: 24px; text-align: center; z-index: 4;
                animation: sc-wr-in .16s ease both;
            }
            .sc-wr-load.on { display: flex; }
            .sc-wr-spin {
                width: 38px; height: 38px; border-radius: 50%;
                border: 3px solid rgba(157,191,234,.18); border-top-color: #9dbfea; border-right-color: #67d691;
                animation: sc-wr-rot .85s linear infinite;
                box-shadow: 0 0 20px rgba(157,191,234,.25);
            }
            @keyframes sc-wr-rot { to { transform: rotate(360deg); } }
            .sc-wr-load-title { font: 800 16px "gg sans", "Inter", system-ui, sans-serif; color: #f4f7fc; letter-spacing: -.01em; }
            .sc-wr-load-count { font: 800 28px/1 "JetBrains Mono", ui-monospace, Consolas, monospace; color: #9dbfea; font-variant-numeric: tabular-nums; }
            .sc-wr-load-sub { font: 500 12px ui-monospace, Consolas, monospace; color: #94a3b8; min-height: 16px; }
            .sc-wr-bar-wrap { width: min(440px, 86%); display: flex; flex-direction: column; gap: 6px; margin-top: 2px; }
            .sc-wr-bar-meta { display: flex; justify-content: space-between; font: 700 11px ui-monospace, Consolas, monospace; color: #94a3b8; }
            .sc-wr-bar-pct { color: #9dbfea; }
            .sc-wr-bar-track {
                width: 100%; height: 9px; border-radius: 999px; overflow: hidden;
                background: rgba(255,255,255,.08); border: 1px solid rgba(255,255,255,.08);
                position: relative;
            }
            .sc-wr-bar-fill {
                height: 100%; width: 0%; border-radius: 999px; position: relative; overflow: hidden;
                background: linear-gradient(90deg, #6d9ce3 0%, #9dbfea 55%, #67d691 100%);
                box-shadow: 0 0 14px rgba(157,191,234,.55);
                transition: width .28s cubic-bezier(.22,1,.36,1);
            }
            .sc-wr-bar-fill::after {
                content: ""; position: absolute; inset: 0;
                background: linear-gradient(90deg, transparent 0%, rgba(255,255,255,.45) 50%, transparent 100%);
                transform: translateX(-100%);
                animation: sc-wr-shimmer 1.3s ease-in-out infinite;
            }
            @keyframes sc-wr-shimmer { 100% { transform: translateX(100%); } }
            .sc-wr-foot {
                display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
                padding: 10px 18px 14px; border-top: 1px solid rgba(255,255,255,.07);
            }
            .sc-wr-btn {
                all: unset; box-sizing: border-box; height: 32px; padding: 0 13px; border-radius: 8px; cursor: pointer;
                font: 700 12px "gg sans", "Inter", system-ui, sans-serif; color: #e4e4e7;
                background: rgba(255,255,255,.07); border: 1px solid rgba(255,255,255,.12);
                display: inline-flex; align-items: center; gap: 6px;
            }
            .sc-wr-btn:hover { background: rgba(255,255,255,.15); color: #fff; }
            .sc-wr-btn.pri { background: #ffffff; color: #09090b; border-color: #ffffff; }
            .sc-wr-btn.pri:hover { background: #e4e4e7; }
            .sc-wr-btn.stop { background: rgba(242,63,67,.18); color: #ff8e92; border-color: rgba(242,63,67,.42); }
            .sc-wr-btn.stop:hover { background: rgba(242,63,67,.3); color: #fff; }
            .sc-wr-btn:disabled { opacity: .5; cursor: default; }
            .sc-wr-hdrbtn {
                all: unset; box-sizing: border-box; height: 24px; padding: 0 9px; margin-right: 6px; border-radius: 7px; cursor: pointer;
                font: 700 11px "gg sans", "Inter", system-ui, sans-serif; color: #d4d4d8;
                background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.11);
                display: inline-flex; align-items: center; gap: 5px; flex: none;
            }
            .sc-wr-hdrbtn:hover { background: rgba(255,255,255,.15); color: #fff; }
        `);

        let modal = null, bmps = { me: null, peer: null };
        let cancelAllLoad = null;
        const closeModal = () => {
            if (cancelAllLoad) { try { cancelAllLoad(); } catch { } cancelAllLoad = null; }
            if (modal) { modal.remove(); modal = null; }
            if (bmps.me) { try { bmps.me.close(); } catch { } bmps.me = null; }
            if (bmps.peer) { try { bmps.peer.close(); } catch { } bmps.peer = null; }
        };

        const canvasToBlob = cv => new Promise((res, rej) => cv.toBlob(b => b ? res(b) : rej(new Error("toBlob failed")), "image/png"));

        const openModal = async () => {
            if (modal) { closeModal(); return; }
            const ctxInfo = getChannelContext();
            if (!ctxInfo) { api.toast("Open a DM or channel first", "#e8c478", 2000); return; }

            // Accumulated message map so loading thousands of DMs never gets evicted by Discord's MessageStore
            const allMap = new Map();
            const seedFromStore = () => {
                const MS = getStore("MessageStore");
                const col = MS && MS.getMessages && MS.getMessages(ctxInfo.cid);
                const arr = col ? (Array.isArray(col._array) ? col._array : (typeof col.toArray === "function" ? col.toArray() : [])) : [];
                for (const m of arr) if (m && m.id) allMap.set(String(m.id), m);
            };
            const oldestLoadedId = () => {
                let oldest = null;
                for (const id of allMap.keys()) {
                    try {
                        if (oldest === null || BigInt(id) < BigInt(oldest)) oldest = id;
                    } catch {
                        if (oldest === null || id < oldest) oldest = id;
                    }
                }
                return oldest || undefined;
            };
            seedFromStore();

            let stats = analyzeMessages(ctxInfo, [...allMap.values()]);
            const canvas = document.createElement("canvas");
            const closeBtn = api.ui.h("button", { type: "button", class: "sc-wr-btn", style: "height:28px" }, "Close");
            closeBtn.addEventListener("click", closeModal);

            let loadingAll = false;
            let stopFlag = false;

            // Loading screen overlay with glowing progress bar
            const snowflakeMs = id => {
                try { return Number((BigInt(String(id)) >> 22n) + 1420070400000n); }
                catch { return 0; }
            };
            const chCreatedMs = snowflakeMs(ctxInfo.cid);
            const newestMs = Date.now();

            const loadTitleEl = api.ui.h("div", { class: "sc-wr-load-title" }, "Loading DM History…");
            const loadCountEl = api.ui.h("div", { class: "sc-wr-load-count" }, "0");
            const loadSubEl = api.ui.h("div", { class: "sc-wr-load-sub" }, "Fetching messages…");
            const loadLabelEl = api.ui.h("span", null, "Progress");
            const loadPctEl = api.ui.h("span", { class: "sc-wr-bar-pct" }, "0%");
            const loadFillEl = api.ui.h("div", { class: "sc-wr-bar-fill" });
            const loadStopBtn = api.ui.h("button", { type: "button", class: "sc-wr-btn stop", style: "margin-top:4px;display:none" }, "Stop & Show Wrapped");
            loadStopBtn.addEventListener("click", () => {
                if (loadingAll) {
                    stopFlag = true;
                    loadStopBtn.disabled = true;
                    loadStopBtn.textContent = "Finishing…";
                }
            });
            const loadOverlay = api.ui.h("div", { class: "sc-wr-load" },
                api.ui.h("div", { class: "sc-wr-spin" }),
                loadTitleEl,
                loadCountEl,
                api.ui.h("div", { class: "sc-wr-bar-wrap" },
                    api.ui.h("div", { class: "sc-wr-bar-meta" }, loadLabelEl, loadPctEl),
                    api.ui.h("div", { class: "sc-wr-bar-track" }, loadFillEl)
                ),
                loadSubEl,
                loadStopBtn
            );

            const showLoading = (title, allowStop) => {
                loadTitleEl.textContent = title;
                loadStopBtn.style.display = allowStop ? "inline-flex" : "none";
                loadStopBtn.disabled = false;
                loadStopBtn.textContent = "Stop & Show Wrapped";
                loadOverlay.classList.add("on");
            };
            const updateLoading = (pct, count, label, sub) => {
                const p = Math.max(0, Math.min(100, Math.round(pct)));
                loadCountEl.textContent = Number(count || 0).toLocaleString() + " msgs";
                loadFillEl.style.width = p + "%";
                loadPctEl.textContent = p + "%";
                if (label !== undefined) loadLabelEl.textContent = label;
                if (sub !== undefined) loadSubEl.textContent = sub;
            };
            const hideLoading = () => { loadOverlay.classList.remove("on"); };

            const estimateAllPct = (oldestId, pagesFetched) => {
                const oldMs = oldestId ? snowflakeMs(oldestId) : 0;
                if (chCreatedMs > 0 && oldMs > 0 && newestMs > chCreatedMs + 60000) {
                    const frac = (newestMs - oldMs) / (newestMs - chCreatedMs);
                    return Math.max(4, Math.min(97, Math.round(frac * 100)));
                }
                return Math.min(95, Math.round(8 + 87 * (1 - Math.exp(-pagesFetched / 18))));
            };

            const deeperBtn = api.ui.h("button", { type: "button", class: "sc-wr-btn" }, "Load More (+200)");
            const loadAllBtn = api.ui.h("button", { type: "button", class: "sc-wr-btn", title: "Fetch the entire DM history from the very first message (click again to stop anytime)" }, "Load All DMs");

            const fetchOnePage = async (RestAPI, MA, beforeId) => {
                if (RestAPI && typeof RestAPI.get === "function") {
                    const res = await RestAPI.get({
                        url: `/channels/${ctxInfo.cid}/messages`,
                        query: beforeId ? { limit: 100, before: beforeId } : { limit: 100 }
                    });
                    return Array.isArray(res && res.body) ? res.body : [];
                }
                if (MA && typeof MA.fetchMessages === "function") {
                    const prevCount = allMap.size;
                    await MA.fetchMessages({ channelId: ctxInfo.cid, limit: 100, before: beforeId });
                    seedFromStore();
                    return allMap.size > prevCount ? new Array(Math.min(100, allMap.size - prevCount)) : [];
                }
                return null;
            };

            deeperBtn.addEventListener("click", async () => {
                if (loadingAll) return;
                const RestAPI = getRestApi();
                const MA = api.webpack.findByProps(["fetchMessages"], "fetchMessages");
                if (!RestAPI && (!MA || typeof MA.fetchMessages !== "function")) {
                    api.toast("Scroll up in chat to load older messages first", "#e8c478", 2200);
                    return;
                }
                deeperBtn.disabled = true;
                loadAllBtn.disabled = true;
                deeperBtn.textContent = "Loading…";
                showLoading("Loading More History…", false);
                updateLoading(12, allMap.size, "Batch 1 / 2", "Fetching older messages…");
                try {
                    for (let page = 0; page < 2; page++) {
                        const before = oldestLoadedId();
                        const batch = await fetchOnePage(RestAPI, MA, before);
                        if (!batch || !batch.length) break;
                        for (const m of batch) if (m && m.id) allMap.set(String(m.id), m);
                        const oldMs = snowflakeMs(oldestLoadedId());
                        const dtStr = oldMs ? new Date(oldMs).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" }) : "";
                        updateLoading(page === 0 ? 55 : 95, allMap.size, `Batch ${page + 1} / 2`, dtStr ? ("Reached " + dtStr) : "Processing…");
                        if (batch.length < 100) break;
                        await new Promise(r => setTimeout(r, 380));
                    }
                    updateLoading(100, allMap.size, "Building Wrapped poster…", "Done!");
                    stats = analyzeMessages(ctxInfo, [...allMap.values()]);
                    if (modal) drawPoster(canvas, ctxInfo, stats, bmps);
                    api.toast("Analyzed " + stats.total + " messages!", "#4ade80", 1800);
                } catch {
                    api.toast("Reached start of loaded history", "#a1a1aa", 1800);
                } finally {
                    hideLoading();
                    if (deeperBtn.isConnected) { deeperBtn.disabled = false; deeperBtn.textContent = "Load More (+200)"; }
                    if (loadAllBtn.isConnected) loadAllBtn.disabled = false;
                }
            });

            loadAllBtn.addEventListener("click", async () => {
                if (loadingAll) {
                    stopFlag = true;
                    loadAllBtn.textContent = "Stopping…";
                    loadStopBtn.disabled = true;
                    loadStopBtn.textContent = "Finishing…";
                    return;
                }
                const RestAPI = getRestApi();
                const MA = api.webpack.findByProps(["fetchMessages"], "fetchMessages");
                if (!RestAPI && (!MA || typeof MA.fetchMessages !== "function")) {
                    api.toast("Could not access Discord message API", "#e8c478", 2200);
                    return;
                }
                loadingAll = true;
                stopFlag = false;
                cancelAllLoad = () => { stopFlag = true; };
                deeperBtn.disabled = true;
                loadAllBtn.classList.add("stop");
                loadAllBtn.textContent = `Stop (${allMap.size.toLocaleString()}…)`;
                showLoading("Loading Full DM History…", true);
                updateLoading(estimateAllPct(oldestLoadedId(), 0), allMap.size, "Starting…", "Scanning chat timeline from newest to oldest");

                let reachedStart = false;
                let pagesFetched = 0;
                let lastOldest = oldestLoadedId();
                let staleRounds = 0;
                try {
                    // Fetch backwards page by page (100 msgs/req) with rate-limit safety & live progress bar
                    while (!stopFlag && modal) {
                        const before = oldestLoadedId();
                        let batch = null;
                        try {
                            batch = await fetchOnePage(RestAPI, MA, before);
                        } catch (e) {
                            const status = (e && (e.status || (e.body && e.body.code))) || 0;
                            const retryAfter = Number(e && e.body && e.body.retry_after);
                            if (status === 429 || (isFinite(retryAfter) && retryAfter > 0)) {
                                const waitMs = Math.min(12000, Math.max(1200, Math.ceil((retryAfter || 1.5) * 1000) + 250));
                                if (loadAllBtn.isConnected) loadAllBtn.textContent = `Rate limit… (${allMap.size.toLocaleString()})`;
                                updateLoading(estimateAllPct(lastOldest, pagesFetched), allMap.size, `Page ${pagesFetched}`, `Discord rate limit — resuming in ${(waitMs / 1000).toFixed(1)}s…`);
                                await new Promise(r => setTimeout(r, waitMs));
                                continue;
                            }
                            throw e;
                        }
                        if (!batch || !batch.length) { reachedStart = true; break; }
                        let added = 0;
                        for (const m of batch) {
                            if (m && m.id && !allMap.has(String(m.id))) {
                                allMap.set(String(m.id), m);
                                added++;
                            }
                        }
                        pagesFetched++;
                        const nextOldest = oldestLoadedId();
                        if (nextOldest === lastOldest || added === 0) {
                            if (++staleRounds >= 2) { reachedStart = true; break; }
                        } else {
                            staleRounds = 0;
                            lastOldest = nextOldest;
                        }
                        const oldMs = snowflakeMs(nextOldest);
                        const dtStr = oldMs ? new Date(oldMs).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" }) : "";
                        const pct = estimateAllPct(nextOldest, pagesFetched);
                        updateLoading(pct, allMap.size, `Page ${pagesFetched}`, dtStr ? (`Reached ${dtStr} · ${added} new`) : `Loaded ${pagesFetched} pages…`);
                        if (loadAllBtn.isConnected) loadAllBtn.textContent = `Stop (${allMap.size.toLocaleString()}…)`;
                        if (pagesFetched % 6 === 0 && modal) {
                            stats = analyzeMessages(ctxInfo, [...allMap.values()]);
                            drawPoster(canvas, ctxInfo, stats, bmps);
                        }
                        if (batch.length < 100) { reachedStart = true; break; }
                        await new Promise(r => setTimeout(r, 420));
                    }
                    if (modal) {
                        updateLoading(100, allMap.size, "Analyzing stats…", "Rendering Wrapped poster");
                        stats = analyzeMessages(ctxInfo, [...allMap.values()]);
                        drawPoster(canvas, ctxInfo, stats, bmps);
                        api.toast(
                            reachedStart
                                ? `Loaded ALL ${stats.total.toLocaleString()} messages in this chat!`
                                : `Stopped — analyzed ${stats.total.toLocaleString()} messages!`,
                            "#4ade80", 2600
                        );
                    }
                } catch (e) {
                    if (modal) {
                        stats = analyzeMessages(ctxInfo, [...allMap.values()]);
                        drawPoster(canvas, ctxInfo, stats, bmps);
                        api.toast("Stopped at " + stats.total.toLocaleString() + " messages", "#e8c478", 2200);
                    }
                } finally {
                    loadingAll = false;
                    stopFlag = false;
                    cancelAllLoad = null;
                    hideLoading();
                    if (deeperBtn.isConnected) deeperBtn.disabled = false;
                    if (loadAllBtn.isConnected) {
                        loadAllBtn.classList.remove("stop");
                        loadAllBtn.textContent = reachedStart ? "All DMs Loaded ✓" : "Load All DMs";
                        loadAllBtn.disabled = reachedStart;
                    }
                }
            });

            const copyBtn = api.ui.h("button", { type: "button", class: "sc-wr-btn pri" }, "Copy PNG");
            copyBtn.addEventListener("click", async () => {
                try {
                    const blob = await canvasToBlob(canvas);
                    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
                    api.toast("Wrapped poster copied — Ctrl+V to share!", "#4ade80", 2200);
                } catch { api.toast("Clipboard blocked — use Attach or Download", "#e8c478", 2200); }
            });

            const sendBtn = api.ui.h("button", { type: "button", class: "sc-wr-btn" }, "Attach to Chat");
            sendBtn.addEventListener("click", async () => {
                try {
                    const blob = await canvasToBlob(canvas);
                    const file = new File([blob], "wrapped-" + (ctxInfo.title || "chat").replace(/[^a-z0-9_-]/gi, "").slice(0, 18) + ".png", { type: "image/png" });
                    const dt = new DataTransfer(); dt.items.add(file);
                    const box = document.querySelector('[class*="channelTextArea_"] [role="textbox"][data-slate-editor="true"]')
                        || document.querySelector('[role="textbox"][data-slate-editor="true"]');
                    if (!box) return;
                    closeModal();
                    box.focus();
                    box.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
                    api.toast("Wrapped poster attached!", "#4ade80", 1800);
                } catch { api.toast("Couldn't attach — use Copy PNG", "#e8c478", 2000); }
            });

            const dlBtn = api.ui.h("button", { type: "button", class: "sc-wr-btn" }, "Download");
            dlBtn.addEventListener("click", async () => {
                try {
                    const blob = await canvasToBlob(canvas);
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement("a");
                    a.href = url; a.download = "skycord-wrapped.png";
                    document.body.append(a); a.click(); a.remove();
                    setTimeout(() => URL.revokeObjectURL(url), 4000);
                } catch { }
            });

            const box = api.ui.h("div", { class: "sc-wr-box", role: "dialog", "aria-label": "DM & Friend Wrapped" },
                api.ui.h("div", { class: "sc-wr-head" }, api.ui.h("h3", null, "DM & Friend Wrapped · " + ctxInfo.title), closeBtn),
                api.ui.h("div", { class: "sc-wr-stage" }, canvas, loadOverlay),
                api.ui.h("div", { class: "sc-wr-foot" },
                    api.ui.h("div", { style: "display:flex;gap:6px;flex-wrap:wrap" }, deeperBtn, loadAllBtn),
                    api.ui.h("div", { style: "display:flex;gap:6px;flex-wrap:wrap" }, dlBtn, sendBtn, copyBtn)));

            modal = api.ui.h("div", { class: "sc-wr-bg" }, box);
            modal.addEventListener("mousedown", e => { if (e.target === modal) closeModal(); });
            document.body.append(modal);

            drawPoster(canvas, ctxInfo, stats, bmps);
            const [mBmp, pBmp] = await Promise.all([loadBitmap(stats.myAvatar), loadBitmap(stats.peerAvatar)]);
            if (modal) {
                bmps = { me: mBmp, peer: pBmp };
                drawPoster(canvas, ctxInfo, stats, bmps);
            } else {
                if (mBmp) try { mBmp.close(); } catch { }
                if (pBmp) try { pBmp.close(); } catch { }
            }
        };

        // Subtle "Wrapped" pill in the chat top toolbar
        let hdrBtn = null;
        const mountHdrBtn = () => {
            if (api.settings.get("showHeaderBtn", true) === false) {
                if (hdrBtn) { hdrBtn.remove(); hdrBtn = null; }
                return;
            }
            if (hdrBtn && hdrBtn.isConnected) return;
            const toolbar = document.querySelector('section[class*="title_"] [class*="toolbar_"]');
            if (!toolbar || toolbar.closest("#skycord-panel")) return;
            hdrBtn = api.ui.h("button", { type: "button", class: "sc-wr-hdrbtn", title: "Open DM & Friend Wrapped (Alt+Shift+W)" }, "✦ Wrapped");
            hdrBtn.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); openModal(); });
            toolbar.prepend(hdrBtn);
        };
        api.dom.observe(mountHdrBtn, { throttle: 1000 });
        mountHdrBtn();

        api.on(window, "keydown", e => {
            if (e.repeat) return;
            if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "w") {
                e.preventDefault(); e.stopPropagation();
                openModal();
            } else if (e.key === "Escape" && modal) {
                e.preventDefault(); e.stopPropagation();
                closeModal();
            }
        }, true);

        this.__openModal = openModal;
        this.__refreshHdr = mountHdrBtn;
        api.cleanup(() => {
            this.__openModal = null;
            this.__refreshHdr = null;
            if (hdrBtn) { hdrBtn.remove(); hdrBtn = null; }
            for (const el of document.querySelectorAll(".sc-wr-hdrbtn")) el.remove();
            closeModal();
        });
        return true;
    },

    options(api) {
        const self = this;
        const btn = api.ui.h("button", { type: "button", class: "fc-btn" }, "Open Wrapped for Current Chat (Alt+Shift+W)");
        btn.addEventListener("click", () => {
            if (self.__openModal) self.__openModal();
            else api.toast("Enable DM & Friend Wrapped first", "#e8c478", 1800);
        });
        return [
            api.ui.note("Analyzes the current DM or channel locally and creates a shareable 1200×720 Wrapped stats poster."),
            api.ui.row("Wrapped Poster", btn),
            api.ui.row("Show '✦ Wrapped' button in chat header", api.ui.toggle(api.settings.get("showHeaderBtn", true) !== false, v => {
                api.settings.set("showHeaderBtn", v);
                if (self.__refreshHdr) self.__refreshHdr();
            }))
        ];
    }
});
