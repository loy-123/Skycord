// Quote Card Maker ("Quote This"): hover any Discord message and click the Quote icon
// to generate a crisp studio-quality PNG quote card on <canvas>, copy to clipboard, drop into chat, or download.
window.Skycord.definePlugin({
    id: "quote-card",
    name: "Quote Card Maker",
    description: "Hover any message and click Quote to generate a studio-quality PNG quote card (4 styles, 1-click Copy / Attach to Chat / Download).",
    author: "Skycord",
    version: "1.0.0",
    category: "Fun",
    enabledByDefault: true,
    webpack: false,

    start(api) {
        const STYLES = [
            { id: "portrait", name: "Portrait" },
            { id: "obsidian", name: "Obsidian" },
            { id: "editorial", name: "Editorial" },
            { id: "aurora", name: "Midnight" }
        ];

        api.addStyle(`
            .sc-qt-float {
                position: fixed; left: 0; top: 0; z-index: 99985;
                width: 26px; height: 26px; border-radius: 7px;
                border: 1px solid rgba(255,255,255,.14);
                background: rgba(13,13,17,.94); color: #a1a1aa; cursor: pointer;
                display: none; align-items: center; justify-content: center;
                box-shadow: 0 4px 12px rgba(0,0,0,.45);
                contain: layout style paint;
                will-change: transform;
            }
            .sc-qt-float.show { display: inline-flex; }
            .sc-qt-float:hover { background: #ffffff; color: #09090b; border-color: #ffffff; }
            .sc-qt-float svg { width: 13px; height: 13px; fill: currentColor; }

            .sc-qt-bg {
                position: fixed; inset: 0; z-index: 100068; background: rgba(5,5,9,.78);
                display: flex; align-items: center; justify-content: center; padding: 18px;
                animation: sc-qt-in .15s cubic-bezier(.22,1,.36,1) both;
            }
            @keyframes sc-qt-in { from { opacity: 0; } to { opacity: 1; } }
            .sc-qt-modal {
                width: min(740px, calc(100vw - 32px)); max-height: min(680px, 88vh);
                display: flex; flex-direction: column; border-radius: 16px; overflow: hidden;
                background: #0d0d11; border: 1px solid rgba(255,255,255,.15);
                box-shadow: 0 28px 80px rgba(0,0,0,.88); color: #f4f4f5;
                font-family: "gg sans", "Inter", "Segoe UI", system-ui, sans-serif;
            }
            .sc-qt-head {
                display: flex; align-items: center; justify-content: space-between; gap: 10px;
                padding: 13px 18px; border-bottom: 1px solid rgba(255,255,255,.08); background: rgba(255,255,255,.02);
            }
            .sc-qt-head h3 { margin: 0; font: 700 15.5px "gg sans", "Inter", system-ui, sans-serif; color: #ffffff; }
            .sc-qt-preview {
                padding: 16px 18px 12px; display: flex; align-items: center; justify-content: center;
                background: radial-gradient(circle at 50% 0%, rgba(255,255,255,.04), transparent 70%);
            }
            .sc-qt-preview canvas {
                width: 100%; max-width: 680px; height: auto; border-radius: 12px;
                border: 1px solid rgba(255,255,255,.12); box-shadow: 0 18px 50px rgba(0,0,0,.65);
                display: block;
            }
            .sc-qt-bar {
                display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
                padding: 10px 18px 14px; border-top: 1px solid rgba(255,255,255,.07);
            }
            .sc-qt-group { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
            .sc-qt-pill {
                all: unset; box-sizing: border-box; height: 28px; padding: 0 11px; border-radius: 8px; cursor: pointer;
                font: 600 11.5px "gg sans", "Inter", system-ui, sans-serif; color: #a1a1aa;
                background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.1);
                transition: background .12s, color .12s, border-color .12s;
            }
            .sc-qt-pill:hover { color: #ffffff; background: rgba(255,255,255,.12); }
            .sc-qt-pill.on { background: #ffffff; color: #09090b; border-color: #ffffff; font-weight: 700; }
            .sc-qt-btn {
                all: unset; box-sizing: border-box; height: 32px; padding: 0 14px; border-radius: 8px; cursor: pointer;
                font: 700 12px "gg sans", "Inter", system-ui, sans-serif; color: #e4e4e7;
                background: rgba(255,255,255,.07); border: 1px solid rgba(255,255,255,.12);
                display: inline-flex; align-items: center; gap: 6px;
            }
            .sc-qt-btn:hover { background: rgba(255,255,255,.15); color: #ffffff; }
            .sc-qt-btn.pri { background: #ffffff; color: #09090b; border-color: #ffffff; }
            .sc-qt-btn.pri:hover { background: #e4e4e7; }
        `);

        const getStore = name => { try { return api.stores && api.stores.get(name); } catch { return null; } };

        const mkQuoteSvg = () => {
            const ns = "http://www.w3.org/2000/svg";
            const s = document.createElementNS(ns, "svg");
            s.setAttribute("viewBox", "0 0 24 24");
            const p = document.createElementNS(ns, "path");
            p.setAttribute("d", "M9.5 7H4v6h3.5c0 2-1.2 3.2-3 3.7L5.3 19c3.1-.9 4.7-3.2 4.7-6.5V7zm10.5 0h-5.5v6H18c0 2-1.2 3.2-3 3.7l.8 2.3c3.1-.9 4.7-3.2 4.7-6.5V7z");
            s.append(p);
            return s;
        };

        const resolveCleanText = (raw, guildId) => {
            let s = String(raw || "");
            const us = getStore("UserStore");
            const cs = getStore("ChannelStore");
            const gs = getStore("GuildStore");
            s = s.replace(/<@!?(\d+)>/g, (_, id) => {
                try {
                    const u = us && us.getUser && us.getUser(id);
                    if (u) return "@" + (u.globalName || u.username);
                } catch { }
                return "@user";
            });
            s = s.replace(/<#(\d+)>/g, (_, id) => {
                try {
                    const c = cs && cs.getChannel && cs.getChannel(id);
                    if (c && c.name) return "#" + c.name;
                } catch { }
                return "#channel";
            });
            s = s.replace(/<@&(\d+)>/g, (_, id) => {
                try {
                    const g = guildId && gs && gs.getGuild && gs.getGuild(guildId);
                    const r = g && g.roles && g.roles[id];
                    if (r && r.name) return "@" + r.name;
                } catch { }
                return "@role";
            });
            s = s.replace(/<a?:(\w+):\d+>/g, ":$1:");
            s = s.replace(/<t:(\d+)(?::[tTdDfFR])?>/g, (_, ts) => {
                try { return new Date(Number(ts) * 1000).toLocaleDateString(); } catch { return ""; }
            });
            return s.replace(/\r\n/g, "\n").trim();
        };

        const extractMessage = row => {
            const m = /chat-messages-(?:(\d+)-)?(\d+)/.exec((row && row.id) || "");
            if (!m) return null;
            let channelId = m[1];
            if (!channelId) {
                const sc = getStore("SelectedChannelStore");
                channelId = sc && sc.getChannelId && sc.getChannelId();
            }
            if (!channelId) channelId = location.pathname.split("/")[3] || "";
            const messageId = m[2];

            let author = "", handle = "", avatarUrl = "", accent = "#9dbfea", text = "", where = "", ts = Date.now(), guildId = null;
            try {
                const cs = getStore("ChannelStore");
                const gs = getStore("GuildStore");
                const ch = cs && cs.getChannel && cs.getChannel(channelId);
                if (ch) {
                    guildId = ch.guild_id || ch.guildId || null;
                    if (guildId) {
                        const g = gs && gs.getGuild && gs.getGuild(guildId);
                        where = (g && g.name ? g.name + " · " : "") + (ch.name ? "#" + ch.name : "");
                    } else {
                        where = ch.name || "Direct Message";
                    }
                }
                const ms = getStore("MessageStore");
                const msg = ms && ms.getMessage && ms.getMessage(channelId, messageId);
                if (msg) {
                    if (msg.timestamp) {
                        const d = new Date(msg.timestamp);
                        if (!isNaN(d.getTime())) ts = d.getTime();
                    }
                    if (msg.author) {
                        const a = msg.author;
                        author = a.globalName || a.global_name || a.username || "";
                        handle = a.username ? "@" + a.username : "";
                        if (a.avatar) {
                            avatarUrl = `https://cdn.discordapp.com/avatars/${a.id}/${a.avatar}.png?size=512`;
                        } else {
                            const idx = a.discriminator && a.discriminator !== "0"
                                ? Number(a.discriminator) % 5
                                : Number((BigInt(a.id || "0") >> 22n) % 6n);
                            avatarUrl = `https://cdn.discordapp.com/embed/avatars/${idx}.png`;
                        }
                        if (guildId) {
                            const gms = getStore("GuildMemberStore");
                            const mem = gms && gms.getMember && gms.getMember(guildId, a.id);
                            if (mem) {
                                if (mem.nick) author = mem.nick;
                                if (mem.colorString) accent = mem.colorString;
                            }
                        }
                    }
                    if (typeof msg.content === "string" && msg.content.trim()) {
                        text = resolveCleanText(msg.content, guildId);
                    }
                }
            } catch { }

            if (!text) {
                const c = row.querySelector('[id^="message-content-"]');
                text = (c ? c.textContent : "").trim();
            }
            if (!author || !avatarUrl) {
                let cur = row;
                for (let i = 0; i < 20 && cur; i++, cur = cur.previousElementSibling) {
                    if (!author) {
                        const u = cur.querySelector && cur.querySelector('[class*="username_"]');
                        if (u && u.textContent.trim()) {
                            author = u.textContent.trim();
                            const col = getComputedStyle(u).color;
                            if (col && col !== "rgb(255, 255, 255)" && col !== "rgb(242, 243, 245)") accent = col;
                        }
                    }
                    if (!avatarUrl) {
                        const img = cur.querySelector && cur.querySelector('img[class*="avatar_"], img[src*="/avatars/"]');
                        if (img && img.src) avatarUrl = img.src.replace(/size=\d+/, "size=512");
                    }
                    if (author && avatarUrl) break;
                }
            }
            if (!author) author = "Unknown";
            if (!text) text = "[media / attachment]";
            return { author, handle, avatarUrl, accent, text, where, ts };
        };

        const loadBitmap = async url => {
            if (!url) return null;
            try {
                const res = await fetch(url, { mode: "cors", cache: "force-cache" });
                if (!res.ok) return null;
                const blob = await res.blob();
                return await createImageBitmap(blob);
            } catch {
                return null;
            }
        };

        const wrapLines = (ctx, text, maxW, maxLines) => {
            const rawLines = String(text || "").split("\n");
            const out = [];
            for (const para of rawLines) {
                if (!para.trim()) {
                    if (out.length && out.length < maxLines) out.push("");
                    continue;
                }
                const words = para.split(/\s+/);
                let line = "";
                for (const w of words) {
                    const test = line ? line + " " + w : w;
                    if (ctx.measureText(test).width <= maxW) {
                        line = test;
                    } else {
                        if (line) out.push(line);
                        if (ctx.measureText(w).width > maxW) {
                            let part = "";
                            for (const ch of [...w]) {
                                if (ctx.measureText(part + ch).width > maxW && part) {
                                    out.push(part);
                                    part = ch;
                                    if (out.length >= maxLines) break;
                                } else part += ch;
                            }
                            line = part;
                        } else {
                            line = w;
                        }
                    }
                    if (out.length >= maxLines) break;
                }
                if (line && out.length < maxLines) out.push(line);
                if (out.length >= maxLines) break;
            }
            if (out.length > maxLines) out.length = maxLines;
            if (out.length === maxLines) {
                const full = rawLines.join(" ").trim();
                const joined = out.join(" ").trim();
                if (joined.length < full.length - 2) {
                    out[maxLines - 1] = out[maxLines - 1].replace(/\s*\S?$/, "") + "…";
                }
            }
            return out;
        };

        const drawCard = (canvas, data, bmp, opts) => {
            const W = 1200, H = 630;
            canvas.width = W; canvas.height = H;
            const ctx = canvas.getContext("2d");
            const style = opts.style || "portrait";
            const mono = !!opts.mono;
            const showMeta = opts.showMeta !== false;
            const dateStr = new Date(data.ts).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
            const quoteBody = data.text.length > 360 ? data.text.slice(0, 357) + "…" : data.text;
            const baseFont = quoteBody.length > 210 ? 30 : quoteBody.length > 110 ? 37 : 45;

            ctx.clearRect(0, 0, W, H);

            if (style === "portrait") {
                // Classic "Make it a Quote" cinematic split portrait layout
                ctx.fillStyle = "#07080b";
                ctx.fillRect(0, 0, W, H);

                // Left side portrait image with smooth fade into dark canvas
                const imgW = 540;
                if (bmp) {
                    ctx.save();
                    ctx.beginPath();
                    ctx.rect(0, 0, imgW, H);
                    ctx.clip();
                    if (mono) ctx.filter = "grayscale(100%) contrast(1.08)";
                    const scale = Math.max(imgW / bmp.width, H / bmp.height);
                    const dw = bmp.width * scale, dh = bmp.height * scale;
                    ctx.drawImage(bmp, (imgW - dw) / 2, (H - dh) / 2, dw, dh);
                    ctx.restore();
                } else {
                    const g = ctx.createLinearGradient(0, 0, imgW, H);
                    g.addColorStop(0, "#1c2030"); g.addColorStop(1, "#07080b");
                    ctx.fillStyle = g; ctx.fillRect(0, 0, imgW, H);
                }

                // Gradient fade from image into solid black right panel
                const fade = ctx.createLinearGradient(imgW * 0.25, 0, imgW + 20, 0);
                fade.addColorStop(0, "rgba(7,8,11,0)");
                fade.addColorStop(0.55, "rgba(7,8,11,0.55)");
                fade.addColorStop(1, "rgba(7,8,11,1)");
                ctx.fillStyle = fade;
                ctx.fillRect(0, 0, imgW + 30, H);

                // Right quote block
                const rx = 540, rw = W - rx - 76;
                ctx.font = `700 ${baseFont}px "Segoe UI", "Inter", system-ui, sans-serif`;
                const lines = wrapLines(ctx, `“${quoteBody}”`, rw, 7);
                const lh = Math.round(baseFont * 1.32);
                const blockH = lines.length * lh + 84;
                let y = Math.max(96, (H - blockH) / 2 + baseFont);

                ctx.fillStyle = "#f8fafc";
                ctx.textAlign = "center";
                const cx = rx + rw / 2;
                for (const ln of lines) {
                    ctx.fillText(ln, cx, y);
                    y += lh;
                }

                // Author attribution
                y += 18;
                ctx.font = `italic 600 24px "Segoe UI", "Inter", system-ui, sans-serif`;
                ctx.fillStyle = "#d4d4d8";
                ctx.fillText("— " + data.author, cx, y);

                if (data.handle && data.handle.toLowerCase() !== "@" + data.author.toLowerCase()) {
                    y += 28;
                    ctx.font = `500 17px ui-monospace, Consolas, monospace`;
                    ctx.fillStyle = "#71717a";
                    ctx.fillText(data.handle, cx, y);
                }
            } else if (style === "editorial") {
                // High-contrast editorial pull-quote card
                ctx.fillStyle = "#0a0a0d";
                ctx.fillRect(0, 0, W, H);
                // Accent top stripe
                ctx.fillStyle = data.accent || "#ffffff";
                ctx.fillRect(0, 0, W, 6);
                // Giant subtle quote glyph
                ctx.font = `900 220px Georgia, serif`;
                ctx.fillStyle = "rgba(255,255,255,0.05)";
                ctx.textAlign = "left";
                ctx.fillText("“", 56, 215);

                const padX = 92;
                ctx.font = `600 ${baseFont + 2}px Georgia, "Times New Roman", serif`;
                const lines = wrapLines(ctx, quoteBody, W - padX * 2, 6);
                const lh = Math.round((baseFont + 2) * 1.36);
                let y = 175;
                ctx.fillStyle = "#f4f4f5";
                for (const ln of lines) {
                    ctx.fillText(ln, padX, y);
                    y += lh;
                }

                // Bottom divider & author row
                ctx.strokeStyle = "rgba(255,255,255,0.12)";
                ctx.lineWidth = 1.5;
                ctx.beginPath(); ctx.moveTo(padX, H - 128); ctx.lineTo(W - padX, H - 128); ctx.stroke();

                const ar = 30, ax = padX + ar, ay = H - 72;
                ctx.save();
                ctx.beginPath(); ctx.arc(ax, ay, ar, 0, Math.PI * 2); ctx.clip();
                if (bmp) {
                    if (mono) ctx.filter = "grayscale(100%)";
                    ctx.drawImage(bmp, ax - ar, ay - ar, ar * 2, ar * 2);
                } else {
                    ctx.fillStyle = "#27272a"; ctx.fillRect(ax - ar, ay - ar, ar * 2, ar * 2);
                }
                ctx.restore();

                ctx.textAlign = "left";
                ctx.font = `700 24px "Segoe UI", "Inter", system-ui, sans-serif`;
                ctx.fillStyle = "#ffffff";
                ctx.fillText(data.author, ax + ar + 18, ay - 3);
                ctx.font = `500 16px ui-monospace, Consolas, monospace`;
                ctx.fillStyle = "#a1a1aa";
                ctx.fillText([data.handle, showMeta ? data.where : "", showMeta ? dateStr : ""].filter(Boolean).join("  ·  "), ax + ar + 18, ay + 22);
            } else {
                // Obsidian (monochrome glass) or Midnight (aurora glow)
                const isAurora = style === "aurora";
                const bg = ctx.createLinearGradient(0, 0, W, H);
                if (isAurora) {
                    bg.addColorStop(0, "#0b1020"); bg.addColorStop(0.55, "#111428"); bg.addColorStop(1, "#090b12");
                } else {
                    bg.addColorStop(0, "#09090c"); bg.addColorStop(1, "#121218");
                }
                ctx.fillStyle = bg;
                ctx.fillRect(0, 0, W, H);

                const rad = ctx.createRadialGradient(210, 180, 20, 210, 180, 440);
                rad.addColorStop(0, isAurora ? "rgba(126,182,255,0.22)" : "rgba(255,255,255,0.08)");
                rad.addColorStop(1, "rgba(0,0,0,0)");
                ctx.fillStyle = rad;
                ctx.fillRect(0, 0, W, H);

                // Inner glass card
                const cx = 64, cy = 58, cw = W - 128, ch = H - 116;
                ctx.save();
                ctx.beginPath();
                ctx.roundRect(cx, cy, cw, ch, 26);
                ctx.fillStyle = "rgba(255,255,255,0.035)";
                ctx.fill();
                ctx.lineWidth = 1.5;
                ctx.strokeStyle = isAurora ? "rgba(157,191,234,0.22)" : "rgba(255,255,255,0.12)";
                ctx.stroke();
                ctx.restore();

                // Avatar + author header
                const ar = 40, ax = cx + 52 + ar, ay = cy + 54 + ar;
                ctx.save();
                ctx.beginPath(); ctx.arc(ax, ay, ar, 0, Math.PI * 2); ctx.clip();
                if (bmp) {
                    if (mono) ctx.filter = "grayscale(100%)";
                    ctx.drawImage(bmp, ax - ar, ay - ar, ar * 2, ar * 2);
                } else {
                    ctx.fillStyle = "#27272a"; ctx.fillRect(ax - ar, ay - ar, ar * 2, ar * 2);
                    ctx.fillStyle = "#fff"; ctx.font = "700 32px sans-serif"; ctx.textAlign = "center";
                    ctx.fillText((data.author[0] || "?").toUpperCase(), ax, ay + 11);
                }
                ctx.restore();

                ctx.textAlign = "left";
                ctx.font = `700 28px "Segoe UI", "Inter", system-ui, sans-serif`;
                ctx.fillStyle = data.accent || "#ffffff";
                ctx.fillText(data.author, ax + ar + 22, ay - 2);
                ctx.font = `500 18px ui-monospace, Consolas, monospace`;
                ctx.fillStyle = "#8e94a4";
                ctx.fillText([data.handle, showMeta ? dateStr : ""].filter(Boolean).join("  ·  "), ax + ar + 22, ay + 26);

                // Quote text
                ctx.font = `600 ${baseFont}px "Segoe UI", "Inter", system-ui, sans-serif`;
                const lines = wrapLines(ctx, `“${quoteBody}”`, cw - 104, 6);
                const lh = Math.round(baseFont * 1.34);
                let y = ay + ar + 64;
                ctx.fillStyle = "#f4f4f5";
                for (const ln of lines) {
                    ctx.fillText(ln, cx + 52, y);
                    y += lh;
                }
            }

            // Subtle footer metadata
            if (showMeta && style !== "editorial") {
                ctx.textAlign = "right";
                ctx.font = `600 15px ui-monospace, Consolas, monospace`;
                ctx.fillStyle = "rgba(255,255,255,0.34)";
                ctx.fillText([data.where, dateStr].filter(Boolean).join("  ·  "), W - 36, H - 26);
            }
        };

        let modal = null, activeBitmap = null;
        const closeModal = () => {
            if (modal) { modal.remove(); modal = null; }
            if (activeBitmap) { try { activeBitmap.close(); } catch { } activeBitmap = null; }
        };

        const canvasToBlob = cv => new Promise((res, rej) => cv.toBlob(b => b ? res(b) : rej(new Error("toBlob failed")), "image/png"));

        const openQuoteModal = async data => {
            closeModal();
            let style = api.settings.get("defaultStyle", "portrait");
            let mono = !!api.settings.get("mono", true);
            let showMeta = api.settings.get("showMeta", true) !== false;

            const canvas = document.createElement("canvas");
            const closeBtn = api.ui.h("button", { type: "button", class: "sc-qt-pill" }, "Close");
            closeBtn.addEventListener("click", closeModal);

            const rerender = () => drawCard(canvas, data, activeBitmap, { style, mono, showMeta });

            const styleBtns = STYLES.map(st => {
                const b = api.ui.h("button", { type: "button", class: "sc-qt-pill" + (st.id === style ? " on" : "") }, st.name);
                b.addEventListener("click", () => {
                    style = st.id;
                    api.settings.set("defaultStyle", style);
                    styleBtns.forEach((btn, i) => btn.classList.toggle("on", STYLES[i].id === style));
                    rerender();
                });
                return b;
            });

            const monoBtn = api.ui.h("button", { type: "button", class: "sc-qt-pill" + (mono ? " on" : "") }, "B&W Photo");
            monoBtn.addEventListener("click", () => {
                mono = !mono;
                api.settings.set("mono", mono);
                monoBtn.classList.toggle("on", mono);
                rerender();
            });

            const metaBtn = api.ui.h("button", { type: "button", class: "sc-qt-pill" + (showMeta ? " on" : "") }, "Date & Channel");
            metaBtn.addEventListener("click", () => {
                showMeta = !showMeta;
                api.settings.set("showMeta", showMeta);
                metaBtn.classList.toggle("on", showMeta);
                rerender();
            });

            const copyBtn = api.ui.h("button", { type: "button", class: "sc-qt-btn pri" }, "Copy PNG");
            copyBtn.addEventListener("click", async () => {
                try {
                    const blob = await canvasToBlob(canvas);
                    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
                    api.toast("Quote card copied — press Ctrl+V to send!", "#4ade80", 2400);
                    closeModal();
                } catch {
                    api.toast("Clipboard copy blocked — use Attach or Download", "#e8c478", 2400);
                }
            });

            const attachBtn = api.ui.h("button", { type: "button", class: "sc-qt-btn" }, "Attach to Chat");
            attachBtn.addEventListener("click", async () => {
                try {
                    const blob = await canvasToBlob(canvas);
                    const file = new File([blob], "quote-" + (data.author || "user").replace(/[^a-z0-9_-]/gi, "").slice(0, 18) + ".png", { type: "image/png" });
                    const dt = new DataTransfer();
                    dt.items.add(file);
                    const box = document.querySelector('[class*="channelTextArea_"] [role="textbox"][data-slate-editor="true"]')
                        || document.querySelector('[role="textbox"][data-slate-editor="true"]');
                    if (!box) { api.toast("Open a chat channel first", "#e8c478", 2000); return; }
                    closeModal();
                    box.focus();
                    box.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
                    api.toast("Quote card attached to chat!", "#4ade80", 1800);
                } catch {
                    api.toast("Couldn't attach automatically — use Copy PNG", "#e8c478", 2200);
                }
            });

            const dlBtn = api.ui.h("button", { type: "button", class: "sc-qt-btn" }, "Download");
            dlBtn.addEventListener("click", async () => {
                try {
                    const blob = await canvasToBlob(canvas);
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement("a");
                    a.href = url;
                    a.download = "quote-" + (data.author || "user").replace(/[^a-z0-9_-]/gi, "").slice(0, 20) + ".png";
                    document.body.append(a); a.click(); a.remove();
                    setTimeout(() => URL.revokeObjectURL(url), 4000);
                    api.toast("Saved quote card PNG", "#4ade80", 1800);
                } catch { }
            });

            const box = api.ui.h("div", { class: "sc-qt-modal", role: "dialog", "aria-label": "Quote Card Maker" },
                api.ui.h("div", { class: "sc-qt-head" }, api.ui.h("h3", null, "Quote Card Maker"), closeBtn),
                api.ui.h("div", { class: "sc-qt-preview" }, canvas),
                api.ui.h("div", { class: "sc-qt-bar" },
                    api.ui.h("div", { class: "sc-qt-group" }, ...styleBtns, monoBtn, metaBtn),
                    api.ui.h("div", { class: "sc-qt-group" }, dlBtn, attachBtn, copyBtn)));

            modal = api.ui.h("div", { class: "sc-qt-bg" }, box);
            modal.addEventListener("mousedown", e => { if (e.target === modal) closeModal(); });
            document.body.append(modal);

            rerender();
            const bmp = await loadBitmap(data.avatarUrl);
            if (modal && bmp) {
                activeBitmap = bmp;
                rerender();
            } else if (bmp) {
                try { bmp.close(); } catch { }
            }
        };

        // Single delegated floating Quote button on hovered chat messages (0 DOM mutation inside Discord's tree)
        const floatBtn = document.createElement("button");
        floatBtn.type = "button";
        floatBtn.className = "sc-qt-float";
        floatBtn.title = "Create Quote Card";
        floatBtn.append(mkQuoteSvg());
        document.body.append(floatBtn);

        let hoveredRow = null, hideTimer = null, hoverTimer = null, isShown = false;
        const hideFloat = () => {
            if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = null; }
            if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
            if (!hoveredRow && !isShown) return;
            hoveredRow = null;
            if (isShown) {
                isShown = false;
                floatBtn.classList.remove("show");
            }
        };
        const positionFloat = row => {
            if (!row || !row.isConnected) { hideFloat(); return; }
            const r = row.getBoundingClientRect();
            if (r.width === 0 || r.height === 0) { hideFloat(); return; }
            // Place cleanly to the left of Discord's hover bar AND Smart Bookmarks float button
            let rightEdge = r.right - 14;
            const bar = row.querySelector('[class*="buttonsInner_"], [class*="buttonContainer_"] [class*="wrapper_"]');
            if (bar) {
                const br = bar.getBoundingClientRect();
                if (br.width > 0 && br.left > r.left + 80) rightEdge = br.left - 8;
            }
            const bm = document.querySelector(".sc-bm-float.show");
            if (bm) {
                const bmr = bm.getBoundingClientRect();
                if (bmr.width > 0 && Math.abs(bmr.top - r.top) < 36) rightEdge = Math.min(rightEdge, bmr.left - 6);
            } else if (bar) {
                rightEdge -= 32; // leave breathing room in case bookmark icon appears on same hover
            }
            const left = Math.max(8, Math.min(window.innerWidth - 36, rightEdge - 26));
            const top = Math.max(8, Math.min(window.innerHeight - 36, r.top + 3));
            floatBtn.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
            if (!isShown) {
                isShown = true;
                floatBtn.classList.add("show");
            }
        };

        floatBtn.addEventListener("mouseenter", () => { if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; } });
        floatBtn.addEventListener("mouseleave", () => { hideTimer = setTimeout(hideFloat, 140); });
        floatBtn.addEventListener("click", e => {
            e.preventDefault(); e.stopPropagation();
            if (!hoveredRow) return;
            const data = extractMessage(hoveredRow);
            hideFloat();
            if (data) openQuoteModal(data);
        });

        // 70ms hover-intent debounce + scroll quiet bypass: scrolling folders/chat triggers ZERO DOM walks!
        api.on(document, "mouseover", e => {
            if (modal || performance.now() < (window.__skycordScrollUntil || 0)) return;
            const t = e.target;
            if (!t || !t.closest) return;
            if (t === floatBtn || t.closest(".sc-qt-float")) {
                if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
                return;
            }
            const row = t.closest('li[id^="chat-messages-"]');
            if (row) {
                if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
                if (hoveredRow !== row) {
                    hoveredRow = row;
                    if (hoverTimer) clearTimeout(hoverTimer);
                    hoverTimer = setTimeout(() => {
                        hoverTimer = null;
                        if (hoveredRow === row && !modal) positionFloat(row);
                    }, 70);
                }
            } else if ((hoveredRow || hoverTimer) && !hideTimer) {
                if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = null; }
                hideTimer = setTimeout(hideFloat, 140);
            }
        }, { passive: true });
        api.on(document, "scroll", hideFloat, { passive: true, capture: true });
        api.on(window, "keydown", e => {
            if (e.key === "Escape" && modal) { e.preventDefault(); e.stopPropagation(); closeModal(); }
        }, true);

        api.cleanup(() => {
            if (hoverTimer) clearTimeout(hoverTimer);
            if (hideTimer) clearTimeout(hideTimer);
            floatBtn.remove();
            closeModal();
        });
    },

    options(api) {
        return [
            api.ui.note("Hover any message in chat and click the Quote (“) button to generate a 1200×630 studio PNG quote card."),
            api.ui.row("Default card style", api.ui.select([
                ["portrait", "Portrait (Split Quote)"],
                ["obsidian", "Obsidian (Dark Glass)"],
                ["editorial", "Editorial (Magazine)"],
                ["aurora", "Midnight (Soft Glow)"]
            ], api.settings.get("defaultStyle", "portrait"), v => api.settings.set("defaultStyle", v))),
            api.ui.row("Black & white portrait photo by default", api.ui.toggle(!!api.settings.get("mono", true), v => api.settings.set("mono", v))),
            api.ui.row("Show channel name & date", api.ui.toggle(api.settings.get("showMeta", true) !== false, v => api.settings.set("showMeta", v)))
        ];
    }
});
