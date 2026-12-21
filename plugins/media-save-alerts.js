// Skycord Media Save Alerts: logs and notifies you whenever another Skycord user saves,
// downloads, copies, or opens the original of your uploaded pictures, videos, avatar, or banner.
window.Skycord.definePlugin({
    id: "media-save-alerts",
    name: "Media Save Alerts",
    description: "Notifies you and keeps a log whenever another Skycord user downloads, saves, or copies your pictures, videos, avatar, or banner (Skycord-to-Skycord).",
    author: "Skycord",
    version: "1.0.0",
    category: "Privacy & Safety",
    enabledByDefault: true,
    webpack: true,

    start(api) {
        const SCS = api.stores.get("SelectedChannelStore");
        const CS = api.stores.get("ChannelStore");
        const MS = api.stores.get("MessageStore");
        const US = api.stores.get("UserStore");
        if (!SCS || !MS || !US) return false;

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
            const reqId = "msa_" + (++reqSeq) + "_" + Math.random().toString(36).slice(2, 6);
            const t = setTimeout(() => {
                pendingReqs.delete(reqId);
                resolve({ ok: false, error: "timeout" });
            }, 8000);
            pendingReqs.set(reqId, { resolve, t });
            sendCmd("bc:social:" + JSON.stringify({ reqId, method, path, body: body || null }));
        });

        // ---- Settings ----
        const cfg = {
            toasts: () => api.settings.get("toasts", true) !== false,
            sound: () => api.settings.get("sound", true) !== false,
            trackCopied: () => api.settings.get("trackCopied", true) !== false,
            trackOpened: () => api.settings.get("trackOpened", true) !== false
        };

        // ---- Helpers ----
        const getMe = () => {
            try { return US.getCurrentUser ? US.getCurrentUser() : null; } catch { return null; }
        };
        const getAvatarUrl = u => {
            if (!u || !u.id) return "";
            if (u.avatar) return `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=64`;
            return "";
        };
        const getChannelLabel = cid => {
            if (!cid || !CS || !CS.getChannel) return "";
            try {
                const ch = CS.getChannel(String(cid));
                if (!ch) return "";
                if (ch.type === 1) return "DM";
                if (ch.type === 3) return ch.name ? `Group: ${ch.name}` : "Group DM";
                return ch.name ? `#${ch.name}` : "";
            } catch { return ""; }
        };
        const fileNameFromUrl = url => {
            try {
                const u = new URL(url);
                const seg = u.pathname.split("/").filter(Boolean).pop() || "";
                return decodeURIComponent(seg).slice(0, 120);
            } catch { return ""; }
        };
        const inferKindFromUrl = (url, fallback = "image") => {
            const s = String(url || "").toLowerCase();
            if (/\/banners\//.test(s)) return "banner";
            if (/\/avatars\//.test(s)) return "avatar";
            if (/\.(mp4|webm|mov|mkv)(\?|$)/i.test(s)) return "video";
            if (/\.(png|jpe?g|gif|webp|avif|bmp)(\?|$)/i.test(s)) return "image";
            return fallback;
        };
        const parseUserIdFromCdnUrl = url => {
            const s = String(url || "");
            let m = /\/(?:avatars|banners)\/(\d{15,22})\//i.exec(s);
            if (m) return m[1];
            m = /\/guilds\/\d+\/users\/(\d{15,22})\/(?:avatars|banners)\//i.exec(s);
            if (m) return m[1];
            return null;
        };
        const findAuthorForAttachmentUrl = (url, cid) => {
            if (!url || !MS || !MS.getMessages) return null;
            const channelId = cid || (SCS.getChannelId ? SCS.getChannelId() : null);
            if (!channelId) return null;
            try {
                // Match by Discord attachment ID or filename path segment
                const attMatch = /\/attachments\/(\d{15,22})\/(\d{15,22})\//.exec(url);
                const attId = attMatch ? attMatch[2] : "";
                const targetChan = attMatch ? attMatch[1] : String(channelId);
                const col = MS.getMessages(targetChan) || MS.getMessages(String(channelId));
                const arr = col ? (col._array || (Array.isArray(col) ? col : [])) : [];
                const cleanUrl = url.split("?")[0];
                for (let i = arr.length - 1; i >= 0; i--) {
                    const msg = arr[i];
                    if (!msg || !msg.author) continue;
                    const atts = Array.isArray(msg.attachments) ? msg.attachments : [];
                    for (const a of atts) {
                        if (!a) continue;
                        if (attId && String(a.id) === attId) {
                            return { userId: String(msg.author.id), fileName: a.filename || fileNameFromUrl(url), channelId: String(msg.channel_id || targetChan) };
                        }
                        if ((a.url && a.url.split("?")[0] === cleanUrl) || (a.proxy_url && a.proxy_url.split("?")[0] === cleanUrl)) {
                            return { userId: String(msg.author.id), fileName: a.filename || fileNameFromUrl(url), channelId: String(msg.channel_id || targetChan) };
                        }
                    }
                    const embeds = Array.isArray(msg.embeds) ? msg.embeds : [];
                    for (const em of embeds) {
                        const eu = (em && em.image && (em.image.url || em.image.proxyURL)) || (em && em.video && (em.video.url || em.video.proxyURL)) || "";
                        if (eu && eu.split("?")[0] === cleanUrl) {
                            return { userId: String(msg.author.id), fileName: fileNameFromUrl(url), channelId: String(msg.channel_id || targetChan) };
                        }
                    }
                }
            } catch { }
            return null;
        };

        const extractMediaInfoFromElement = el => {
            if (!el || !el.closest) return null;
            let url = "";
            let kind = "image";
            let targetUserId = null;
            let fileName = "";
            let channelId = SCS.getChannelId ? String(SCS.getChannelId() || "") : "";

            // 1. Direct img / video / link URL
            const mediaEl = el.tagName === "IMG" || el.tagName === "VIDEO"
                ? el
                : (el.closest('a[href*="discord"]') || el.querySelector && (el.querySelector("img, video") || el.closest('[class*="imageWrapper"], [class*="media"], [class*="avatar"], [class*="banner"], [class*="modal"], [class*="carousel"]')?.querySelector("img, video")));

            if (mediaEl) {
                url = mediaEl.currentSrc || mediaEl.src || mediaEl.href || "";
                if (mediaEl.tagName === "VIDEO") kind = "video";
            }
            if (!url && el.style && el.style.backgroundImage) {
                const bgm = /url\(["']?(https:\/\/[^"')]+)["']?\)/i.exec(el.style.backgroundImage);
                if (bgm) url = bgm[1];
            }
            if (!url) {
                const bgParent = el.closest('[style*="background-image"]');
                if (bgParent && bgParent.style && bgParent.style.backgroundImage) {
                    const bgm = /url\(["']?(https:\/\/[^"')]+)["']?\)/i.exec(bgParent.style.backgroundImage);
                    if (bgm) url = bgm[1];
                }
            }
            // Also check anchor href inside message attachment / lightbox
            const aEl = el.closest("a[href]");
            if (aEl && /^https:\/\/(?:cdn|media)\.discord(?:app)?\.(?:com|net)\//i.test(aEl.href)) {
                url = aEl.href;
            }
            if (!url || !/^https:\/\/(?:cdn|media)\.discord(?:app)?\.(?:com|net)\//i.test(url)) {
                // Fallback: look inside open media modal/lightbox
                const modal = el.closest('[role="dialog"], [class*="modal"], [class*="carouselModal"], [class*="layer_"]');
                if (modal) {
                    const mMedia = modal.querySelector('img[src*="discord"], video[src*="discord"], a[href*="cdn.discordapp.com"], a[href*="media.discordapp.net"]');
                    if (mMedia) url = mMedia.currentSrc || mMedia.src || mMedia.href || "";
                }
            }
            if (!url || !/^https:\/\/(?:cdn|media)\.discord(?:app)?\.(?:com|net)\//i.test(url)) return null;

            kind = inferKindFromUrl(url, kind);
            fileName = fileNameFromUrl(url);

            // 2. Resolve owner userId
            // 2a. Avatar / banner URL directly contains the owner's user ID
            const cdnUid = parseUserIdFromCdnUrl(url);
            if (cdnUid) {
                targetUserId = cdnUid;
            }
            // 2b. Message DOM row -> MessageStore.getMessage
            if (!targetUserId) {
                const li = el.closest('li[id^="chat-messages-"]');
                if (li) {
                    const m = /chat-messages-(\d+)-(\d+)/.exec(li.id);
                    if (m) {
                        channelId = m[1];
                        try {
                            const msg = MS.getMessage ? MS.getMessage(m[1], m[2]) : null;
                            if (msg && msg.author && msg.author.id) {
                                targetUserId = String(msg.author.id);
                                if (Array.isArray(msg.attachments)) {
                                    const matchAtt = msg.attachments.find(a => a && ((a.url && a.url.split("?")[0] === url.split("?")[0]) || (a.proxy_url && a.proxy_url.split("?")[0] === url.split("?")[0])));
                                    if (matchAtt && matchAtt.filename) fileName = matchAtt.filename;
                                }
                            }
                        } catch { }
                    }
                }
            }
            // 2c. Lightbox / modal attachment -> lookup in MessageStore
            if (!targetUserId) {
                const hit = findAuthorForAttachmentUrl(url, channelId);
                if (hit) {
                    targetUserId = hit.userId;
                    if (hit.fileName) fileName = hit.fileName;
                    if (hit.channelId) channelId = hit.channelId;
                }
            }

            if (!targetUserId) return null;
            return { targetUserId, url, kind, fileName, channelId };
        };

        // ---- Deduplicated media event reporter ----
        const recentReports = new Map();
        const reportMediaEvent = (info, action) => {
            if (stopped || !info || !info.targetUserId) return;
            const me = getMe();
            if (!me || !me.id) return;
            if (String(info.targetUserId) === String(me.id)) return; // never log your own saves
            const key = `${info.targetUserId}:${action}:${info.url.split("?")[0]}`;
            const now = Date.now();
            if (recentReports.has(key) && (now - recentReports.get(key)) < 12000) return;
            recentReports.set(key, now);
            if (recentReports.size > 100) {
                for (const [k, t] of recentReports) { if (now - t > 30000) recentReports.delete(k); }
            }
            socialApi("POST", "/social/media-log", {
                userId: String(me.id),
                targetUserId: String(info.targetUserId),
                actorName: me.globalName || me.username || String(me.id),
                actorAvatar: getAvatarUrl(me),
                kind: info.kind || "image",
                action: action || "saved",
                fileName: info.fileName || "",
                channelId: info.channelId || "",
                channelName: getChannelLabel(info.channelId),
                url: info.url || ""
            });
        };

        // ---- Capture right-click context menu & direct download/open clicks ----
        let lastCtxMedia = null;
        let lastCtxAt = 0;

        api.on(document, "contextmenu", e => {
            if (stopped || !e || !e.target) return;
            const info = extractMediaInfoFromElement(e.target);
            if (info) {
                lastCtxMedia = info;
                lastCtxAt = Date.now();
            }
        }, true);

        const MENU_SAVE_RE = /save\s*(image|video|media|file)|download|zapisz\s*(obraz|wideo|plik)|pobierz/i;
        const MENU_COPY_RE = /copy\s*(image|link|media)|kopiuj\s*(obraz|link)/i;
        const MENU_OPEN_RE = /open\s*(link|original|in\s*browser)|otwórz\s*(link|oryginał|w\s*przeglądarce)/i;

        api.on(document, "click", e => {
            if (stopped || !e || !e.target || !e.target.closest) return;

            // 1. Context menu item clicked after right-clicking someone's media
            const menuItem = e.target.closest('[role="menuitem"], [class*="item_"][id*="image"], [class*="item_"][id*="save"], [class*="item_"][id*="copy"], [class*="item_"][id*="open"]');
            if (menuItem && lastCtxMedia && (Date.now() - lastCtxAt) < 25000) {
                const txt = ((menuItem.textContent || "") + " " + (menuItem.id || "") + " " + (menuItem.getAttribute("aria-label") || "")).trim();
                if (MENU_SAVE_RE.test(txt)) {
                    reportMediaEvent(lastCtxMedia, "saved");
                    lastCtxMedia = null;
                    return;
                }
                if (MENU_COPY_RE.test(txt)) {
                    reportMediaEvent(lastCtxMedia, "copied");
                    lastCtxMedia = null;
                    return;
                }
                if (MENU_OPEN_RE.test(txt)) {
                    reportMediaEvent(lastCtxMedia, "opened");
                    lastCtxMedia = null;
                    return;
                }
            }

            // 2. Direct Download / Open Original / Save button click (in chat attachments, lightbox, View Icons, Image Tools)
            const btn = e.target.closest('a[download], a[href*="cdn.discordapp.com"], a[href*="media.discordapp.net"], button, [role="button"]');
            if (!btn) return;
            if (btn.closest("#sc-msa-modal")) return; // ignore our own log viewer
            const aria = (btn.getAttribute("aria-label") || "") + " " + (btn.getAttribute("title") || "") + " " + (btn.textContent || "");
            const isDownload = btn.hasAttribute("download") || /\b(download|pobierz|save\s*image|zapisz\s*obraz|save\s*video|zapisz\s*wideo)\b/i.test(aria);
            const isOpenOrig = /\b(open\s*in\s*browser|open\s*original|otwórz\s*w\s*przeglądarce|otwórz\s*oryginał)\b/i.test(aria);
            const isCopyImg = /\b(copy\s*image|kopiuj\s*obraz)\b/i.test(aria);
            if (!isDownload && !isOpenOrig && !isCopyImg) return;

            const info = extractMediaInfoFromElement(btn);
            if (info) {
                reportMediaEvent(info, isDownload ? "downloaded" : (isCopyImg ? "copied" : "opened"));
            }
        }, true);

        // ---- Notification Ping ----
        const playPing = () => {
            if (!cfg.sound()) return;
            try {
                const AC = window.AudioContext || window.webkitAudioContext;
                if (!AC) return;
                const ctx = new AC();
                const osc = ctx.createOscillator();
                const g = ctx.createGain();
                osc.type = "sine";
                osc.frequency.setValueAtTime(740, ctx.currentTime);
                osc.frequency.exponentialRampToValueAtTime(1046, ctx.currentTime + 0.09);
                g.gain.setValueAtTime(0.06, ctx.currentTime);
                g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.18);
                osc.connect(g); g.connect(ctx.destination);
                osc.start(); osc.stop(ctx.currentTime + 0.19);
                setTimeout(() => { try { ctx.close(); } catch { } }, 300);
            } catch { }
        };

        // ---- State & Polling for MY incoming alerts ----
        let cachedLogs = [];
        let lastPollMs = 0;
        let initializedSeen = false;
        const getLastSeenAt = uid => Number(api.settings.get("lastSeenAt_" + uid, 0)) || 0;
        const setLastSeenAt = (uid, ts) => api.settings.set("lastSeenAt_" + uid, Number(ts) || 0);

        const actionVerb = a => a === "downloaded" ? "downloaded" : a === "copied" ? "copied" : a === "opened" ? "opened original of" : "saved";
        const kindLabel = k => k === "avatar" ? "your avatar" : k === "banner" ? "your banner" : k === "video" ? "your video" : k === "file" ? "your file" : "your picture";

        const pollMyLogs = async (force = false) => {
            if (stopped) return;
            const me = getMe();
            if (!me || !me.id) return;
            const now = Date.now();
            const minGap = document.hidden ? 28000 : 8000;
            if (!force && (now - lastPollMs) < minGap) return;
            lastPollMs = now;

            const uid = String(me.id);
            const res = await socialApi("POST", "/social/media-logs", { userId: uid });
            if (stopped || !res || !res.ok || !res.data || !Array.isArray(res.data.logs)) return;

            const logs = res.data.logs;
            const prevSig = cachedLogs.length + ":" + (cachedLogs[0] ? cachedLogs[0].id : "");
            const nextSig = logs.length + ":" + (logs[0] ? logs[0].id : "");
            cachedLogs = logs;
            updateModalListIfOpen();
            if (prevSig !== nextSig && api.logs && typeof api.logs.refresh === "function") {
                api.logs.refresh();
            }

            const prevSeen = getLastSeenAt(uid);
            const newestAt = logs.length ? Number(logs[0].at || 0) : 0;

            if (!initializedSeen && prevSeen === 0) {
                // First run: baseline to current newest so we don't blast old history on install
                initializedSeen = true;
                if (newestAt > 0) setLastSeenAt(uid, newestAt);
                return;
            }
            initializedSeen = true;

            if (newestAt > prevSeen) {
                const fresh = logs.filter(x => Number(x && x.at || 0) > prevSeen);
                setLastSeenAt(uid, newestAt);
                const toNotify = fresh.filter(x => {
                    if (x.action === "copied" && !cfg.trackCopied()) return false;
                    if (x.action === "opened" && !cfg.trackOpened()) return false;
                    return true;
                });
                if (toNotify.length && cfg.toasts()) {
                    playPing();
                    const top = toNotify[0];
                    const extra = toNotify.length > 1 ? ` (+${toNotify.length - 1} more)` : "";
                    const fname = top.fileName && top.kind !== "avatar" && top.kind !== "banner" ? ` (${top.fileName})` : "";
                    api.toast(`${top.actorName} ${actionVerb(top.action)} ${kindLabel(top.kind)}${fname}${extra}`, "#f0b232", 4500);
                }
            }
        };

        // ---- Styles & Logs Modal UI ----
        api.addStyle(`
            #sc-msa-backdrop {
                position: fixed; inset: 0; z-index: 999999;
                background: rgba(8, 10, 16, 0.72);
                backdrop-filter: blur(8px);
                display: flex; align-items: center; justify-content: center;
                padding: 20px;
                font-family: var(--font-primary, "gg sans", system-ui, sans-serif);
            }
            #sc-msa-modal {
                width: min(640px, 94vw);
                max-height: min(760px, 86vh);
                display: flex; flex-direction: column;
                background: #131620;
                border: 1px solid rgba(255,255,255,0.1);
                border-radius: 16px;
                box-shadow: 0 24px 64px rgba(0,0,0,0.65);
                overflow: hidden;
                color: #e6ebf5;
            }
            .sc-msa-head {
                display: flex; align-items: center; justify-content: space-between;
                padding: 16px 20px;
                border-bottom: 1px solid rgba(255,255,255,0.08);
                background: rgba(255,255,255,0.02);
            }
            .sc-msa-title { font-size: 16px; font-weight: 700; display: flex; align-items: center; gap: 8px; }
            .sc-msa-sub { font-size: 12px; color: #8c96ab; margin-top: 2px; }
            .sc-msa-close {
                width: 30px; height: 30px; border-radius: 8px;
                border: 1px solid rgba(255,255,255,0.08);
                background: rgba(255,255,255,0.04); color: #b7c0d4;
                cursor: pointer; font-size: 16px; display: flex; align-items: center; justify-content: center;
            }
            .sc-msa-close:hover { background: rgba(255,255,255,0.1); color: #fff; }
            .sc-msa-bar {
                display: flex; gap: 8px; align-items: center; flex-wrap: wrap;
                padding: 12px 20px;
                border-bottom: 1px solid rgba(255,255,255,0.06);
            }
            .sc-msa-pill {
                padding: 5px 11px; border-radius: 999px; font-size: 12px; font-weight: 600;
                border: 1px solid rgba(255,255,255,0.09); background: rgba(255,255,255,0.03);
                color: #aeb8cc; cursor: pointer;
            }
            .sc-msa-pill.on { background: rgba(88,101,242,0.22); border-color: rgba(120,136,255,0.5); color: #fff; }
            .sc-msa-btn {
                margin-left: auto; padding: 5px 11px; border-radius: 8px; font-size: 12px; font-weight: 600;
                border: 1px solid rgba(255,255,255,0.1); background: rgba(255,255,255,0.05);
                color: #d6ddf0; cursor: pointer;
            }
            .sc-msa-btn:hover { background: rgba(255,255,255,0.11); }
            .sc-msa-btn.danger { color: #f38ba8; border-color: rgba(243,139,168,0.28); }
            .sc-msa-btn.danger:hover { background: rgba(243,139,168,0.14); }
            .sc-msa-list {
                flex: 1; overflow-y: auto; padding: 12px 16px;
                display: flex; flex-direction: column; gap: 8px;
            }
            .sc-msa-row {
                display: flex; align-items: center; gap: 12px;
                padding: 10px 12px; border-radius: 12px;
                background: rgba(255,255,255,0.03);
                border: 1px solid rgba(255,255,255,0.06);
            }
            .sc-msa-av {
                width: 34px; height: 34px; border-radius: 50%; object-fit: cover; flex: none;
                background: #23283b;
            }
            .sc-msa-info { flex: 1; min-width: 0; }
            .sc-msa-top { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
            .sc-msa-name { font-weight: 700; font-size: 13.5px; color: #f4f7ff; }
            .sc-msa-tag {
                font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em;
                padding: 1px 6px; border-radius: 999px;
            }
            .sc-msa-tag.saved, .sc-msa-tag.downloaded { background: rgba(240,178,50,0.18); color: #f6c453; }
            .sc-msa-tag.copied { background: rgba(138,180,248,0.18); color: #8ab4f8; }
            .sc-msa-tag.opened { background: rgba(166,227,161,0.16); color: #9ee2a0; }
            .sc-msa-meta {
                font-size: 12px; color: #9aa5bb; margin-top: 3px;
                white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
            }
            .sc-msa-time { font-size: 11px; color: #7e89a0; flex: none; text-align: right; }
            .sc-msa-link {
                color: #8ab4f8; text-decoration: none; font-size: 11px; font-weight: 600;
                display: inline-block; margin-top: 3px;
            }
            .sc-msa-link:hover { text-decoration: underline; }
            .sc-msa-empty {
                padding: 44px 20px; text-align: center; color: #8490a6; font-size: 13px; line-height: 1.5;
            }
        `);

        let modalBackdrop = null;
        let modalFilter = "all";
        let modalListEl = null;

        const fmtWhen = ts => {
            const diff = Math.max(0, Date.now() - Number(ts || 0));
            if (diff < 60000) return "just now";
            if (diff < 3600000) return Math.floor(diff / 60000) + "m ago";
            if (diff < 86400000) return Math.floor(diff / 3600000) + "h ago";
            const d = new Date(Number(ts));
            return `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
        };

        const esc = s => String(s || "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c]));

        const updateModalListIfOpen = () => {
            if (!modalListEl || !modalListEl.isConnected) return;
            const list = cachedLogs.filter(x => {
                if (modalFilter === "media") return x.kind === "image" || x.kind === "video" || x.kind === "file";
                if (modalFilter === "profile") return x.kind === "avatar" || x.kind === "banner";
                return true;
            });
            if (!list.length) {
                modalListEl.innerHTML = `<div class="sc-msa-empty">No media save logs yet.<br>When another Skycord user saves, downloads, copies, or opens the original of your picture, video, avatar, or banner, it will appear here.</div>`;
                return;
            }
            modalListEl.innerHTML = list.map(x => {
                const av = x.actorAvatar || "https://cdn.discordapp.com/embed/avatars/0.png";
                const what = kindLabel(x.kind);
                const extra = [x.fileName && x.kind !== "avatar" && x.kind !== "banner" ? x.fileName : "", x.channelName || ""].filter(Boolean).join(" · ");
                const exact = x.at ? new Date(x.at).toLocaleString() : "";
                return `<div class="sc-msa-row">
                    <img class="sc-msa-av" src="${esc(av)}" alt="">
                    <div class="sc-msa-info">
                        <div class="sc-msa-top">
                            <span class="sc-msa-name">${esc(x.actorName)}</span>
                            <span class="sc-msa-tag ${esc(x.action)}">${esc(x.action)}</span>
                            <span style="font-size:12px;color:#c2cbe0">${esc(what)}</span>
                        </div>
                        ${extra ? `<div class="sc-msa-meta" title="${esc(extra)}">${esc(extra)}</div>` : ""}
                    </div>
                    <div class="sc-msa-time" title="${esc(exact)}">
                        <div>${esc(fmtWhen(x.at))}</div>
                        ${x.url ? `<a class="sc-msa-link" href="${esc(x.url)}" target="_blank" rel="noreferrer">View</a>` : ""}
                    </div>
                </div>`;
            }).join("");
        };

        const closeModal = () => {
            if (modalBackdrop) { modalBackdrop.remove(); modalBackdrop = null; modalListEl = null; }
        };

        const openLogsModal = async () => {
            closeModal();
            const bd = document.createElement("div");
            bd.id = "sc-msa-backdrop";
            bd.innerHTML = `
                <div id="sc-msa-modal">
                    <div class="sc-msa-head">
                        <div>
                            <div class="sc-msa-title">Media Save Logs</div>
                            <div class="sc-msa-sub">Skycord-to-Skycord alerts when someone saves, downloads, copies, or opens your media</div>
                        </div>
                        <button class="sc-msa-close" type="button" title="Close">✕</button>
                    </div>
                    <div class="sc-msa-bar">
                        <button class="sc-msa-pill on" data-f="all" type="button">All</button>
                        <button class="sc-msa-pill" data-f="media" type="button">Pictures &amp; Videos</button>
                        <button class="sc-msa-pill" data-f="profile" type="button">Avatar &amp; Banner</button>
                        <button class="sc-msa-btn" data-act="refresh" type="button">Refresh</button>
                        <button class="sc-msa-btn danger" data-act="clear" type="button">Clear Logs</button>
                    </div>
                    <div class="sc-msa-list"></div>
                </div>
            `;
            bd.addEventListener("click", e => { if (e.target === bd) closeModal(); });
            bd.querySelector(".sc-msa-close").addEventListener("click", closeModal);
            bd.querySelectorAll(".sc-msa-pill").forEach(btn => {
                btn.addEventListener("click", () => {
                    modalFilter = btn.dataset.f || "all";
                    bd.querySelectorAll(".sc-msa-pill").forEach(b => b.classList.toggle("on", b === btn));
                    updateModalListIfOpen();
                });
            });
            bd.querySelector('[data-act="refresh"]').addEventListener("click", () => pollMyLogs(true));
            bd.querySelector('[data-act="clear"]').addEventListener("click", async () => {
                const me = getMe();
                if (!me || !me.id) return;
                const r = await socialApi("POST", "/social/media-logs", { userId: String(me.id), clear: true });
                if (r && r.ok) {
                    cachedLogs = [];
                    updateModalListIfOpen();
                    api.toast("Media save logs cleared", "#80d09c", 2200);
                }
            });
            modalBackdrop = bd;
            modalListEl = bd.querySelector(".sc-msa-list");
            document.body.appendChild(bd);
            updateModalListIfOpen();
            await pollMyLogs(true);
        };

        this.__openLogs = openLogsModal;

        // Register in Skycord's main Logs tab under "Media Downloads" (and "All Logs")
        if (api.logs && typeof api.logs.register === "function") {
            api.logs.register({
                title: "Media Downloads",
                list: () => cachedLogs.map(x => {
                    const isProfile = x.kind === "avatar" || x.kind === "banner";
                    const fname = !isProfile && x.fileName ? x.fileName : "";
                    const tagColor = x.action === "copied" ? "#5865f2"
                        : (x.action === "opened" ? "#3ba55d" : "#d99b26");
                    return {
                        id: x.id,
                        category: "downloads",
                        name: x.actorName || x.actorId || "Unknown",
                        avatar: x.actorAvatar || "",
                        where: x.channelName || (x.kind === "avatar" ? "Profile Avatar" : x.kind === "banner" ? "Profile Banner" : "Chat Media"),
                        tag: String(x.action || "saved").toUpperCase(),
                        color: tagColor,
                        note: fname,
                        content: `${x.actorName || "Someone"} ${actionVerb(x.action)} ${kindLabel(x.kind)}${fname ? ` (${fname})` : ""}`,
                        attachments: x.url ? [{ url: x.url, name: fname || kindLabel(x.kind), type: x.kind === "video" ? "video/mp4" : "image/png" }] : [],
                        ts: Number(x.at || 0)
                    };
                }),
                remove: (id, cat) => {
                    if (cat && cat !== "downloads" && cat !== "all") return false;
                    const idx = cachedLogs.findIndex(x => x && x.id === id);
                    if (idx < 0) return false;
                    cachedLogs.splice(idx, 1);
                    updateModalListIfOpen();
                    const me = getMe();
                    if (me && me.id) {
                        socialApi("POST", "/social/media-logs", { userId: String(me.id), removeId: String(id) });
                    }
                    return true;
                },
                clear: cat => {
                    if (cat && cat !== "all" && cat !== "downloads") return false;
                    cachedLogs = [];
                    updateModalListIfOpen();
                    const me = getMe();
                    if (me && me.id) {
                        socialApi("POST", "/social/media-logs", { userId: String(me.id), clear: true });
                    }
                    return true;
                }
            });
        }

        // Hotkey Alt+Shift+M to open Media Save Logs anytime
        api.on(window, "keydown", e => {
            if (stopped || !e || e.repeat) return;
            if (e.key === "Escape" && modalBackdrop) { closeModal(); return; }
            if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "m") {
                e.preventDefault();
                if (modalBackdrop) closeModal();
                else openLogsModal();
            }
        });

        const pollIv = setInterval(() => { pollMyLogs(false); }, 9000);
        setTimeout(() => { pollMyLogs(true); }, 1500);

        api.cleanup(() => {
            stopped = true;
            clearInterval(pollIv);
            closeModal();
            for (const p of pendingReqs.values()) clearTimeout(p.t);
            pendingReqs.clear();
        });

        return true;
    },

    options(api) {
        const { h, row, toggle, note } = api.ui;
        const openBtn = h("button", {
            type: "button",
            class: "fc-btn",
            style: "height:32px;padding:0 14px;font-size:12.5px",
            onclick: () => { if (typeof this.__openLogs === "function") this.__openLogs(); }
        }, "Open Logs");
        return [
            row("View Media Save Logs", "See everyone (using Skycord) who saved, downloaded, copied, or opened your media. Shortcut: Alt+Shift+M.", openBtn),
            row("Popup Toast Notifications", "Show an instant notification whenever someone saves your picture, video, avatar, or banner.",
                toggle(api.settings.get("toasts", true) !== false, v => api.settings.set("toasts", v))),
            row("Alert Sound", "Play a subtle ping sound when a new media save alert arrives.",
                toggle(api.settings.get("sound", true) !== false, v => api.settings.set("sound", v))),
            row("Notify on Copy Image / Link", "Also alert when someone copies your picture or link.",
                toggle(api.settings.get("trackCopied", true) !== false, v => api.settings.set("trackCopied", v))),
            row("Notify on Open Original", "Also alert when someone opens the full-resolution original link.",
                toggle(api.settings.get("trackOpened", true) !== false, v => api.settings.set("trackOpened", v))),
            note("Works Skycord-to-Skycord: detects Save / Download / Copy / Open Original inside Skycord clients. Regular non-Skycord Discord users and OS screenshots cannot be detected.")
        ];
    }
});
