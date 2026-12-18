// DM Profile Media Gallery: loads ALL shared pictures, GIFs, videos & spoiler media from the current DM
// directly inside the right-hand user profile sidebar (underneath Game Status / Bio / Member Since).
// - Optimized static thumbnails by default; GIFs & videos animate/preview ONLY on hover (zero idle CPU/GPU!).
// - Left-click jumps directly to the exact message in chat (with highlight flash).
// - Right-click opens a sleek context menu to Copy image/link, Download, Fullscreen Preview, or Jump to Message.
// - 1-click Hide/Show button right next to the header.
window.Skycord.definePlugin({
    id: "profile-media",
    name: "DM Profile Media",
    description: "Loads ALL shared photos, videos, GIFs & spoilers inside the DM profile sidebar with hover previews, left-click jump to message, right-click Copy/Download, and Hide/Show toggle.",
    author: "Skycord",
    version: "1.2.0",
    category: "Look",
    enabledByDefault: true,
    webpack: true,

    start(api) {
        const getStore = n => { try { return api.stores && api.stores.get(n); } catch { return null; } };
        let cachedRest = undefined;
        const getRest = () => {
            if (cachedRest !== undefined) return cachedRest;
            cachedRest = api.webpack.findByProps(["get", "post", "patch"], "get") || null;
            return cachedRest;
        };
        let cachedJump = undefined;
        let cachedNav = undefined;
        const jumpTo = (cid, mid) => {
            if (cachedJump === undefined) cachedJump = api.webpack.findByProps(["jumpToMessage"], "jumpToMessage") || null;
            if (cachedJump && typeof cachedJump.jumpToMessage === "function") {
                try {
                    cachedJump.jumpToMessage({ channelId: String(cid), messageId: String(mid), flash: true, jumpType: "INSTANT" });
                    return;
                } catch { }
            }
            if (cachedNav === undefined) cachedNav = api.webpack.findByProps(["transitionTo"], "transitionTo") || null;
            if (cachedNav && typeof cachedNav.transitionTo === "function") {
                try { cachedNav.transitionTo(`/channels/@me/${cid}/${mid}`); return; } catch { }
            }
            api.toast("Could not jump to message", "#e8c478", 1800);
        };

        const IMG_EXT = /\.(png|jpe?g|webp|gif|avif|bmp|heic|jfif)(?:[?#]|$)/i;
        const VID_EXT = /\.(mp4|webm|mov|m4v|mkv|ogv|avi)(?:[?#]|$)/i;
        const RAW_MEDIA_URL = /https?:\/\/[^\s<>|)]+?\.(?:png|jpe?g|webp|gif|avif|mp4|webm|mov)(?:\?[^\s<>|)]*)?/gi;

        let stopped = false;

        const chanCache = new Map();
        const getBucket = cid => {
            let b = chanCache.get(cid);
            if (!b) {
                b = {
                    items: new Map(),
                    cursors: { image: 0, video: 0, file: 0 },
                    done: { image: false, video: false, file: false },
                    totals: { image: 0, video: 0, file: 0 },
                    running: false,
                    allDone: false,
                    searchFailed: false,
                    fallbackDone: false
                };
                chanCache.set(cid, b);
                if (chanCache.size > 35) chanCache.delete(chanCache.keys().next().value);
            }
            return b;
        };

        // Always produce a lightweight, STATIC (non-animated!) thumbnail URL for idle grid tiles
        const staticThumbFor = (url, kind, isGif) => {
            if (!url) return "";
            try {
                const u = new URL(url);
                const h = u.hostname.toLowerCase();
                if (h === "media.discordapp.net") {
                    u.searchParams.set("format", "webp");
                    u.searchParams.set("width", "260");
                    u.searchParams.set("animated", "false");
                    return u.toString();
                }
                if (h === "cdn.discordapp.com" && kind === "image") {
                    if (isGif) u.searchParams.set("animated", "false");
                    u.searchParams.set("width", "260");
                    return u.toString();
                }
            } catch { }
            // Never auto-load unproxied external GIFs if we can avoid animating them — still return url for static images
            return kind === "image" ? url : "";
        };

        // Animated thumbnail URL used ONLY while hovering a GIF tile
        const animThumbFor = (url, proxyUrl) => {
            const src = proxyUrl || url;
            if (!src) return "";
            try {
                const u = new URL(src);
                const h = u.hostname.toLowerCase();
                if (h === "media.discordapp.net") {
                    u.searchParams.set("width", "320");
                    u.searchParams.set("animated", "true");
                    u.searchParams.delete("format");
                    return u.toString();
                }
            } catch { }
            return url || src;
        };

        const extractMediaFromMsg = (msg, cid) => {
            const out = [];
            if (!msg || !msg.id) return out;
            const ts = msg.timestamp ? new Date(msg.timestamp).getTime() : Date.now();
            const author = msg.author ? (msg.author.globalName || msg.author.global_name || msg.author.username || "Unknown") : "Unknown";
            const mid = String(msg.id);
            const rawContent = typeof msg.content === "string" ? msg.content : "";
            const seenInMsg = new Set();

            const push = (url, proxyUrl, kind, isGif, isSpoiler, staticThumb, filename) => {
                const full = url || proxyUrl;
                if (!full || !/^https?:\/\//i.test(full)) return;
                const cleanBase = full.split("?")[0];
                const key = mid + "|" + cleanBase;
                if (seenInMsg.has(key)) return;
                seenInMsg.add(key);
                const sThumb = staticThumb || staticThumbFor(proxyUrl || full, kind, isGif);
                out.push({
                    key,
                    cid: String(cid),
                    mid,
                    ts: isFinite(ts) ? ts : Date.now(),
                    author,
                    kind, // "image" | "video"
                    isGif: !!isGif,
                    isSpoiler: !!isSpoiler,
                    filename: filename || "",
                    url: full,
                    proxyUrl: proxyUrl || full,
                    thumb: sThumb,
                    animUrl: isGif && kind === "image" ? animThumbFor(full, proxyUrl) : full
                });
            };

            if (Array.isArray(msg.attachments)) {
                for (const a of msg.attachments) {
                    if (!a) continue;
                    const ct = String(a.content_type || a.contentType || "").toLowerCase();
                    const fn = String(a.filename || "");
                    const url = String(a.url || "");
                    const proxy = String(a.proxy_url || a.proxyUrl || "");
                    const isSpoiler = /^SPOILER_/i.test(fn) || /\/SPOILER_/i.test(url) || !!(a.flags && (a.flags & 1));
                    const isVid = ct.startsWith("video/") || VID_EXT.test(fn) || VID_EXT.test(url);
                    const isImg = ct.startsWith("image/") || IMG_EXT.test(fn) || IMG_EXT.test(url) || (!isVid && (Number(a.width) > 0 || Number(a.height) > 0));
                    if (isVid) {
                        push(url, proxy, "video", false, isSpoiler, staticThumbFor(proxy, "video", false), fn);
                    } else if (isImg) {
                        const isGif = ct === "image/gif" || /\.gif(?:[?#]|$)/i.test(fn) || /\.gif(?:[?#]|$)/i.test(url);
                        push(url, proxy, "image", isGif, isSpoiler, staticThumbFor(proxy || url, "image", isGif), fn);
                    }
                }
            }

            if (Array.isArray(msg.embeds)) {
                for (const e of msg.embeds) {
                    if (!e) continue;
                    const type = String(e.type || "").toLowerCase();
                    const embedUrl = String(e.url || "");
                    const isSpoiler = !!(embedUrl && rawContent.includes("||") && rawContent.indexOf(embedUrl) >= 0 && /\|\|[^|]*https?:\/\//i.test(rawContent));
                    const rawThumb = e.thumbnail && (e.thumbnail.proxyURL || e.thumbnail.proxy_url || e.thumbnail.url) || "";
                    const staticEmbedThumb = rawThumb ? staticThumbFor(rawThumb, "image", true) : "";

                    if (type === "gifv" && e.video && (e.video.url || e.video.proxyURL || e.video.proxy_url)) {
                        const vUrl = e.video.proxyURL || e.video.proxy_url || e.video.url;
                        push(vUrl, vUrl, "video", true, isSpoiler, staticEmbedThumb, "");
                    } else if (e.video && (e.video.url || e.video.proxyURL || e.video.proxy_url)) {
                        const vUrl = e.video.proxyURL || e.video.proxy_url || e.video.url;
                        if (VID_EXT.test(vUrl) || type === "video" || rawThumb) {
                            push(vUrl, vUrl, "video", false, isSpoiler, staticEmbedThumb, "");
                        }
                    } else if (e.image && (e.image.url || e.image.proxyURL || e.image.proxy_url)) {
                        const iUrl = e.image.url || e.image.proxyURL || e.image.proxy_url;
                        const pUrl = e.image.proxyURL || e.image.proxy_url || iUrl;
                        const isGif = /\.gif(?:[?#]|$)/i.test(iUrl);
                        push(iUrl, pUrl, "image", isGif, isSpoiler, staticThumbFor(pUrl, "image", isGif), "");
                    } else if ((type === "image" || type === "gifv") && rawThumb) {
                        const iUrl = e.thumbnail.url || rawThumb;
                        const isGif = /\.gif(?:[?#]|$)/i.test(iUrl);
                        push(iUrl, rawThumb, "image", isGif, isSpoiler, staticThumbFor(rawThumb, "image", isGif), "");
                    }
                }
            }

            if (rawContent && rawContent.includes("http")) {
                RAW_MEDIA_URL.lastIndex = 0;
                let m;
                while ((m = RAW_MEDIA_URL.exec(rawContent))) {
                    const u = m[0];
                    const before = rawContent.slice(Math.max(0, m.index - 24), m.index);
                    const isSpoiler = before.includes("||");
                    const isVid = VID_EXT.test(u);
                    const isGif = /\.gif(?:[?#]|$)/i.test(u);
                    push(u, u, isVid ? "video" : "image", isGif, isSpoiler, isVid ? "" : staticThumbFor(u, "image", isGif), "");
                }
            }
            return out;
        };

        const ingestFromMessageStore = cid => {
            const b = getBucket(cid);
            try {
                const MS = getStore("MessageStore");
                const col = MS && MS.getMessages && MS.getMessages(cid);
                const arr = col ? (Array.isArray(col._array) ? col._array : (typeof col.toArray === "function" ? col.toArray() : [])) : [];
                let added = 0;
                for (const m of arr) {
                    for (const item of extractMediaFromMsg(m, cid)) {
                        if (!b.items.has(item.key)) { b.items.set(item.key, item); added++; }
                    }
                }
                return added;
            } catch { return 0; }
        };

        const sleep = ms => new Promise(r => setTimeout(r, ms));

        const searchOnce = async (Rest, cid, hasType, offset) => {
            for (let attempt = 0; attempt < 4; attempt++) {
                if (stopped || cid !== getCurrentDmId()) return { aborted: true };
                try {
                    const res = await Rest.get({
                        url: `/channels/${cid}/messages/search`,
                        query: { has: hasType, offset, sort_by: "timestamp", sort_order: "desc" }
                    });
                    if (res && res.status === 202) {
                        const wait = Math.min(4000, Math.max(800, Number(res.body && res.body.retry_after || 1.2) * 1000));
                        await sleep(wait);
                        continue;
                    }
                    if (res && res.body) return { ok: true, body: res.body };
                    return { ok: false };
                } catch (err) {
                    const st = err && (err.status || (err.body && err.body.status));
                    if (st === 429) {
                        const wait = Math.min(6000, Math.max(900, Number(err.body && err.body.retry_after || 1.5) * 1000 + 250));
                        await sleep(wait);
                        continue;
                    }
                    if (st === 202) {
                        await sleep(1400);
                        continue;
                    }
                    return { ok: false };
                }
            }
            return { ok: false };
        };

        const loadAllMediaForDm = async (cid, reset) => {
            const b = getBucket(cid);
            if (reset) {
                b.cursors = { image: 0, video: 0, file: 0 };
                b.done = { image: false, video: false, file: false };
                b.totals = { image: 0, video: 0, file: 0 };
                b.allDone = false;
                b.searchFailed = false;
                b.fallbackDone = false;
            }
            if (b.running || b.allDone) return;
            const Rest = getRest();
            if (!Rest || typeof Rest.get !== "function") {
                b.searchFailed = true;
                await loadAllViaHistoryFallback(cid);
                return;
            }

            b.running = true;
            scheduleRender(cid);
            const KINDS = ["image", "video", "file"];
            let anySearchOk = false;

            try {
                let safetyPages = 0;
                while (!stopped && cid === getCurrentDmId() && safetyPages < 400) {
                    const pendingKinds = KINDS.filter(k => !b.done[k]);
                    if (!pendingKinds.length) {
                        b.allDone = true;
                        break;
                    }
                    let progressed = false;
                    for (const k of pendingKinds) {
                        if (stopped || cid !== getCurrentDmId()) break;
                        const off = b.cursors[k];
                        const r = await searchOnce(Rest, cid, k, off);
                        if (r.aborted) break;
                        if (!r.ok || !r.body) {
                            b.done[k] = true;
                            continue;
                        }
                        anySearchOk = true;
                        progressed = true;
                        safetyPages++;
                        const body = r.body;
                        const groups = Array.isArray(body.messages) ? body.messages : [];
                        const totalRes = Number(body.total_results) || 0;
                        b.totals[k] = Math.max(b.totals[k], totalRes);

                        let addedNow = 0;
                        for (const grp of groups) {
                            const hit = Array.isArray(grp) ? (grp.find(x => x && x.hit) || grp[0]) : grp;
                            if (!hit) continue;
                            for (const item of extractMediaFromMsg(hit, cid)) {
                                if (!b.items.has(item.key)) { b.items.set(item.key, item); addedNow++; }
                            }
                        }

                        b.cursors[k] = off + groups.length;
                        if (groups.length < 25 || (totalRes > 0 && b.cursors[k] >= totalRes)) {
                            b.done[k] = true;
                        }
                        if (addedNow > 0 || b.done[k]) scheduleRender(cid);
                        await sleep(320);
                    }
                    if (!progressed) break;
                }

                if (!anySearchOk && !stopped && cid === getCurrentDmId()) {
                    b.searchFailed = true;
                    b.running = false;
                    await loadAllViaHistoryFallback(cid);
                    return;
                }
            } finally {
                b.running = false;
                if (cid === getCurrentDmId()) scheduleRender(cid);
            }
        };

        const loadAllViaHistoryFallback = async cid => {
            const b = getBucket(cid);
            if (b.running || b.fallbackDone) return;
            const MA = api.webpack.findByProps(["fetchMessages"], "fetchMessages");
            const MS = getStore("MessageStore");
            if (!MA || typeof MA.fetchMessages !== "function") return;
            b.running = true;
            scheduleRender(cid);
            try {
                let lastOldest = "";
                for (let page = 0; page < 15; page++) {
                    if (stopped || cid !== getCurrentDmId()) break;
                    const col = MS && MS.getMessages && MS.getMessages(cid);
                    const arr = col ? (Array.isArray(col._array) ? col._array : (typeof col.toArray === "function" ? col.toArray() : [])) : [];
                    const oldest = arr.length ? String(arr[0].id) : "";
                    if (page > 0 && (!oldest || oldest === lastOldest)) { b.fallbackDone = true; b.allDone = true; break; }
                    lastOldest = oldest;
                    const beforeCount = arr.length;
                    await MA.fetchMessages({ channelId: cid, limit: 100, before: oldest || undefined });
                    const added = ingestFromMessageStore(cid);
                    if (added > 0) scheduleRender(cid);
                    const col2 = MS && MS.getMessages && MS.getMessages(cid);
                    const arr2 = col2 ? (Array.isArray(col2._array) ? col2._array : (typeof col2.toArray === "function" ? col2.toArray() : [])) : [];
                    if (arr2.length <= beforeCount) { b.fallbackDone = true; b.allDone = true; break; }
                    await sleep(420);
                }
            } catch { }
            finally {
                b.running = false;
                if (cid === getCurrentDmId()) scheduleRender(cid);
            }
        };

        const getCurrentDmId = () => {
            try {
                const SC = getStore("SelectedChannelStore");
                const CS = getStore("ChannelStore");
                const cid = SC && SC.getChannelId && SC.getChannelId();
                if (cid) {
                    const ch = CS && CS.getChannel && CS.getChannel(cid);
                    if (!ch || ch.type === 1 || ch.type === 3 || !ch.guild_id) {
                        if (ch || /^\/channels\/@me\/\d+/.test(location.pathname || "")) return String(cid);
                    }
                }
            } catch { }
            const m = /^\/channels\/@me\/(\d+)/.exec(location.pathname || "");
            return m ? m[1] : null;
        };

        // ---------- Copy & Download Helpers ----------
        const copyTextFallback = async text => {
            try { await navigator.clipboard.writeText(text); return true; } catch { }
            try {
                const ta = document.createElement("textarea");
                ta.value = text; ta.style.cssText = "position:fixed;left:-9999px;opacity:0";
                document.body.append(ta); ta.select();
                const ok = document.execCommand("copy");
                ta.remove();
                return !!ok;
            } catch { return false; }
        };

        const copyMediaItem = async item => {
            // For static images (non-GIF, non-video), copy the actual PNG image to clipboard!
            if (item.kind === "image" && !item.isGif) {
                try {
                    const res = await fetch(item.url, { mode: "cors" });
                    if (!res.ok) throw new Error("fetch failed");
                    const blob = await res.blob();
                    let pngBlob = blob;
                    if (blob.type !== "image/png") {
                        const bmp = await createImageBitmap(blob);
                        try {
                            const cv = document.createElement("canvas");
                            cv.width = bmp.width; cv.height = bmp.height;
                            cv.getContext("2d").drawImage(bmp, 0, 0);
                            pngBlob = await new Promise((resolve, reject) => cv.toBlob(b => b ? resolve(b) : reject(new Error("toBlob")), "image/png"));
                        } finally {
                            try { bmp.close(); } catch { }
                        }
                    }
                    await navigator.clipboard.write([new ClipboardItem({ "image/png": pngBlob })]);
                    api.toast("Skopiowano zdjęcie do schowka!", "#4ade80", 1900);
                    return;
                } catch {
                    // Fallback to copying link if CORS blocks raw image fetch
                }
            }
            const ok = await copyTextFallback(item.url);
            if (ok) api.toast(item.kind === "video" ? "Skopiowano link do filmiku!" : (item.isGif ? "Skopiowano link do GIF-a!" : "Skopiowano link do zdjęcia!"), "#4ade80", 1900);
            else api.toast("Nie udało się skopiować", "#f25f66", 2000);
        };

        const downloadMediaItem = async item => {
            const rawName = item.filename || (item.url.split("/").pop() || "media").split("?")[0] || (item.kind === "video" ? "video.mp4" : item.isGif ? "animation.gif" : "image.png");
            const cleanName = rawName.replace(/^SPOILER_/i, "").replace(/[<>:"/\\|?*]+/g, "_") || "media";
            try {
                api.toast("Pobieranie…", "#9dbfea", 1300);
                const res = await fetch(item.url);
                if (!res.ok) throw new Error("HTTP " + res.status);
                const blob = await res.blob();
                const objUrl = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = objUrl;
                a.download = cleanName;
                document.body.append(a);
                a.click();
                a.remove();
                setTimeout(() => URL.revokeObjectURL(objUrl), 6000);
                api.toast("Pobrano: " + cleanName, "#4ade80", 2000);
            } catch {
                try { window.open(item.url, "_blank", "noopener,noreferrer"); } catch { }
                api.toast("Otwarto w przeglądarce do pobrania", "#e8c478", 2200);
            }
        };

        // ---------- Styles ----------
        api.addStyle(`
            .sc-pm-card {
                margin: 10px 0 6px;
                padding: 12px;
                border-radius: 10px;
                background: var(--profile-body-background-color, rgba(0, 0, 0, .28));
                border: 1px solid rgba(255, 255, 255, .08);
                display: flex; flex-direction: column; gap: 9px;
                color: var(--text-normal, #dbdee1);
                font-family: "gg sans", "Inter", system-ui, sans-serif;
            }
            .sc-pm-head {
                display: flex; align-items: center; justify-content: space-between; gap: 6px;
            }
            .sc-pm-title {
                display: inline-flex; align-items: center; gap: 6px; min-width: 0;
                font: 700 11.5px "gg sans", "Inter", system-ui, sans-serif;
                text-transform: uppercase; letter-spacing: .04em;
                color: var(--header-secondary, #b5bac1);
            }
            .sc-pm-cnt {
                font: 700 10.5px ui-monospace, Consolas, monospace;
                padding: 1px 6px; border-radius: 999px;
                background: rgba(255, 255, 255, .09); color: var(--header-primary, #f2f3f5);
            }
            .sc-pm-loading {
                font: 600 10px ui-monospace, Consolas, monospace;
                color: #9dbfea; text-transform: none; letter-spacing: 0;
            }
            .sc-pm-acts { display: inline-flex; align-items: center; gap: 5px; flex: none; }
            .sc-pm-hbtn {
                all: unset; box-sizing: border-box;
                height: 22px; padding: 0 8px; border-radius: 6px; cursor: pointer;
                font: 700 11px "gg sans", "Inter", system-ui, sans-serif;
                color: var(--text-normal, #e4e4e7);
                background: rgba(255, 255, 255, .08); border: 1px solid rgba(255, 255, 255, .11);
                display: inline-flex; align-items: center; justify-content: center;
                transition: background .13s, color .13s, border-color .13s;
            }
            .sc-pm-hbtn:hover { background: rgba(255, 255, 255, .18); color: #ffffff; border-color: rgba(255, 255, 255, .25); }
            .sc-pm-tabs { display: flex; gap: 5px; }
            .sc-pm-tab {
                all: unset; box-sizing: border-box; flex: 1; text-align: center;
                height: 24px; padding: 0 5px; border-radius: 7px; cursor: pointer;
                font: 600 10.5px "gg sans", "Inter", system-ui, sans-serif;
                color: var(--text-muted, #949ba4); background: rgba(255, 255, 255, .04);
                border: 1px solid rgba(255, 255, 255, .06);
                transition: background .12s, color .12s, border-color .12s;
            }
            .sc-pm-tab:hover { color: #ffffff; background: rgba(255, 255, 255, .1); }
            .sc-pm-tab.on { background: rgba(255, 255, 255, .92); color: #09090b; border-color: transparent; font-weight: 700; }
            .sc-pm-grid {
                display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px;
                max-height: 380px; overflow-y: auto; scrollbar-width: thin;
                contain: layout paint;
            }
            .sc-pm-tile {
                position: relative; aspect-ratio: 1 / 1; border-radius: 8px; overflow: hidden;
                background: rgba(255, 255, 255, .05); border: 1px solid rgba(255, 255, 255, .08);
                cursor: pointer; display: flex; align-items: center; justify-content: center;
            }
            .sc-pm-tile:hover { border-color: rgba(255, 255, 255, .42); }
            .sc-pm-tile img {
                width: 100%; height: 100%; object-fit: cover; display: block;
                transition: transform .16s ease;
            }
            .sc-pm-tile:hover img { transform: scale(1.04); }
            .sc-pm-tile video.sc-pm-prev {
                position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover;
                background: #09090c; z-index: 2; pointer-events: none;
            }
            .sc-pm-vid-ph {
                font-size: 20px; color: rgba(255,255,255,.55); pointer-events: none;
            }
            .sc-pm-badge {
                position: absolute; bottom: 4px; right: 4px; z-index: 3;
                padding: 1px 5px; border-radius: 5px;
                background: rgba(0, 0, 0, .78); color: #ffffff;
                font: 700 9px ui-monospace, Consolas, monospace;
                pointer-events: none;
            }
            .sc-pm-sp {
                position: absolute; top: 4px; left: 4px; z-index: 3;
                padding: 1px 4px; border-radius: 4px;
                background: rgba(240, 178, 50, .88); color: #09090b;
                font: 800 8.5px ui-monospace, Consolas, monospace;
                pointer-events: none;
            }
            .sc-pm-play {
                position: absolute; inset: 0; z-index: 1; display: flex; align-items: center; justify-content: center;
                background: radial-gradient(circle, rgba(0,0,0,.42), transparent 68%);
                color: #ffffff; font-size: 18px; text-shadow: 0 2px 10px rgba(0,0,0,.85);
                pointer-events: none; transition: opacity .15s ease;
            }
            .sc-pm-tile.previewing .sc-pm-play { opacity: 0; }
            .sc-pm-empty {
                padding: 14px 8px; text-align: center; font-size: 11.5px; color: var(--text-muted, #949ba4);
            }

            .sc-pm-ctx {
                position: fixed; z-index: 100080; min-width: 190px; padding: 5px;
                border-radius: 10px; background: #0e0e13;
                border: 1px solid rgba(255, 255, 255, .16);
                box-shadow: 0 18px 46px rgba(0, 0, 0, .82);
                display: flex; flex-direction: column; gap: 2px;
                font-family: "gg sans", "Inter", system-ui, sans-serif;
            }
            .sc-pm-ctx-item {
                all: unset; box-sizing: border-box;
                display: flex; align-items: center; gap: 8px;
                padding: 7px 10px; border-radius: 7px; cursor: pointer;
                font: 600 12.5px "gg sans", "Inter", system-ui, sans-serif; color: #e4e4e7;
            }
            .sc-pm-ctx-item:hover { background: rgba(255, 255, 255, .12); color: #ffffff; }
            .sc-pm-ctx-sep { height: 1px; margin: 3px 4px; background: rgba(255, 255, 255, .08); }

            .sc-pm-lb {
                position: fixed; inset: 0; z-index: 100070; background: rgba(5,5,9,.86);
                display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; padding: 20px;
                animation: sc-pm-in .14s ease both;
            }
            @keyframes sc-pm-in { from { opacity: 0; } to { opacity: 1; } }
            .sc-pm-lb-stage {
                position: relative; display: flex; align-items: center; justify-content: center;
                max-width: 90vw; max-height: 76vh;
            }
            .sc-pm-lb-stage img, .sc-pm-lb-stage video {
                max-width: 88vw; max-height: 74vh; border-radius: 12px;
                box-shadow: 0 24px 70px rgba(0,0,0,.85); background: #09090c; display: block;
            }
            .sc-pm-lb-bar {
                display: flex; align-items: center; gap: 8px; flex-wrap: wrap; justify-content: center;
                padding: 8px 14px; border-radius: 12px; background: rgba(14,14,19,.95);
                border: 1px solid rgba(255,255,255,.14); color: #e4e4e7;
                font: 600 12px "gg sans", "Inter", system-ui, sans-serif;
            }
            .sc-pm-lb-btn {
                all: unset; box-sizing: border-box; height: 28px; padding: 0 11px; border-radius: 7px; cursor: pointer;
                font: 700 11.5px "gg sans", "Inter", system-ui, sans-serif; color: #e4e4e7;
                background: rgba(255,255,255,.08); border: 1px solid rgba(255,255,255,.12);
                display: inline-flex; align-items: center; justify-content: center;
            }
            .sc-pm-lb-btn:hover { background: rgba(255,255,255,.18); color: #fff; }
            .sc-pm-lb-btn.pri { background: #ffffff; color: #09090b; border-color: #ffffff; }
        `);

        // ---------- Right-Click Context Menu ----------
        let ctxMenu = null;
        const closeCtxMenu = () => { if (ctxMenu) { ctxMenu.remove(); ctxMenu = null; } };

        const openCtxMenu = (e, item, idx, listRef) => {
            closeCtxMenu();
            ctxMenu = document.createElement("div");
            ctxMenu.className = "sc-pm-ctx";

            const addItem = (label, fn) => {
                const b = api.ui.h("button", { type: "button", class: "sc-pm-ctx-item" }, label);
                b.addEventListener("click", ev => { ev.preventDefault(); ev.stopPropagation(); closeCtxMenu(); fn(); });
                ctxMenu.append(b);
            };

            if (item.kind === "image" && !item.isGif) {
                addItem("📋 Kopiuj zdjęcie", () => copyMediaItem(item));
                addItem("🔗 Kopiuj link", async () => {
                    const ok = await copyTextFallback(item.url);
                    api.toast(ok ? "Skopiowano link!" : "Nie udało się skopiować", ok ? "#4ade80" : "#f25f66", 1700);
                });
            } else {
                addItem(item.kind === "video" ? "📋 Kopiuj link do filmiku" : "📋 Kopiuj link do GIF-a", () => copyMediaItem(item));
            }
            addItem(item.kind === "video" ? "⬇️ Pobierz filmik" : (item.isGif ? "⬇️ Pobierz GIF" : "⬇️ Pobierz zdjęcie"), () => downloadMediaItem(item));
            ctxMenu.append(api.ui.h("div", { class: "sc-pm-ctx-sep" }));
            addItem("🔍 Podgląd pełny ekran", () => { lbList = listRef; showLightboxAt(idx); });
            addItem("↗️ Przejdź do wiadomości", () => jumpTo(item.cid, item.mid));

            document.body.append(ctxMenu);
            const r = ctxMenu.getBoundingClientRect();
            const left = Math.max(8, Math.min(window.innerWidth - r.width - 8, e.clientX));
            const top = Math.max(8, Math.min(window.innerHeight - r.height - 8, e.clientY));
            ctxMenu.style.left = Math.round(left) + "px";
            ctxMenu.style.top = Math.round(top) + "px";
        };

        // ---------- Lightbox Viewer (triggered from right-click -> Preview) ----------
        let lightbox = null, lbList = [], lbIdx = 0;
        const closeLightbox = () => {
            if (lightbox) {
                for (const v of lightbox.querySelectorAll("video")) { try { v.pause(); v.removeAttribute("src"); v.load(); } catch { } }
                lightbox.remove();
                lightbox = null;
            }
        };

        const showLightboxAt = idx => {
            if (!lbList.length) return;
            lbIdx = (idx + lbList.length) % lbList.length;
            const item = lbList[lbIdx];
            if (!lightbox) {
                lightbox = document.createElement("div");
                lightbox.className = "sc-pm-lb";
                lightbox.addEventListener("mousedown", e => { if (e.target === lightbox) closeLightbox(); });
                document.body.append(lightbox);
            }
            lightbox.textContent = "";

            const stage = document.createElement("div");
            stage.className = "sc-pm-lb-stage";
            if (item.kind === "video") {
                const v = document.createElement("video");
                v.src = item.url;
                v.controls = true;
                v.autoplay = true;
                v.loop = !!item.isGif;
                v.playsInline = true;
                stage.append(v);
            } else {
                const img = document.createElement("img");
                img.src = item.url;
                img.alt = "Shared media";
                stage.append(img);
            }

            const prevBtn = api.ui.h("button", { type: "button", class: "sc-pm-lb-btn" }, "←");
            prevBtn.addEventListener("click", () => showLightboxAt(lbIdx - 1));
            const nextBtn = api.ui.h("button", { type: "button", class: "sc-pm-lb-btn" }, "→");
            nextBtn.addEventListener("click", () => showLightboxAt(lbIdx + 1));

            const jumpBtn = api.ui.h("button", { type: "button", class: "sc-pm-lb-btn pri" }, "Przejdź do wiadomości");
            jumpBtn.addEventListener("click", () => { closeLightbox(); jumpTo(item.cid, item.mid); });

            const copyBtn = api.ui.h("button", { type: "button", class: "sc-pm-lb-btn" }, "Kopiuj");
            copyBtn.addEventListener("click", () => copyMediaItem(item));

            const dlBtn = api.ui.h("button", { type: "button", class: "sc-pm-lb-btn" }, "Pobierz");
            dlBtn.addEventListener("click", () => downloadMediaItem(item));

            const closeBtn = api.ui.h("button", { type: "button", class: "sc-pm-lb-btn" }, "Zamknij");
            closeBtn.addEventListener("click", closeLightbox);

            const dt = new Date(item.ts).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
            const tag = item.isSpoiler ? " · SPOILER" : "";
            const bar = api.ui.h("div", { class: "sc-pm-lb-bar" },
                lbList.length > 1 ? prevBtn : api.ui.h("span"),
                api.ui.h("span", { style: "color:#a1a1aa;padding:0 6px" }, `${item.author} · ${dt}${tag} (${lbIdx + 1}/${lbList.length})`),
                lbList.length > 1 ? nextBtn : api.ui.h("span"),
                jumpBtn, copyBtn, dlBtn, closeBtn);

            lightbox.append(stage, bar);
        };

        // ---------- Profile Panel Mount & Smooth Hover-Only Preview Rendering ----------
        let filterMode = "all"; // "all" | "image" | "video"
        let renderLimit = 48;
        let cardEl = null;
        let mountedCid = "";
        let renderTimer = null;
        let activeHoverCleanup = null;

        const stopActiveHover = () => {
            if (activeHoverCleanup) {
                const fn = activeHoverCleanup;
                activeHoverCleanup = null;
                fn();
            }
        };

        const scheduleRender = cid => {
            if (renderTimer) return;
            renderTimer = setTimeout(() => {
                renderTimer = null;
                if (!stopped && cid === getCurrentDmId()) renderCard(cid);
            }, 180);
        };

        const findProfileBody = () => {
            const isExcluded = el => !el || !!el.closest('[role="dialog"], [class*="modal_"], [class*="layerContainer_"], #skycord-panel');

            let panel = document.querySelector(
                'aside[class*="profilePanel_"], div[class*="profilePanel_"], [class*="userPanelOuter_"], aside[class*="userProfile"], [class*="userProfileSidebar"]'
            );
            if (panel && isExcluded(panel)) panel = null;

            if (!panel) {
                const main = document.querySelector('main[class*="chatContent_"]');
                const parent = main && main.parentElement;
                if (parent) {
                    for (const sib of parent.children) {
                        if (sib === main || isExcluded(sib)) continue;
                        const r = sib.getBoundingClientRect();
                        if (r.width >= 220 && r.height >= 240) {
                            if (sib.tagName === "ASIDE"
                                || sib.querySelector('[class*="outer_"], [class*="inner_"], [class*="userProfile"], [class*="avatar_"], footer button')) {
                                panel = sib;
                                break;
                            }
                        }
                    }
                }
            }

            if (!panel) {
                for (const el of document.querySelectorAll('aside, [class*="outer_"]')) {
                    if (isExcluded(el)) continue;
                    if (el.closest('nav, [class*="sidebar_"], [class*="membersWrap_"]')) continue;
                    const r = el.getBoundingClientRect();
                    if (r.width >= 240 && r.width <= 480 && r.height >= 280 && r.right > window.innerWidth - 80) {
                        if (el.querySelector('[class*="avatar_"], [class*="banner_"], footer button')) {
                            panel = el;
                            break;
                        }
                    }
                }
            }

            if (!panel) {
                for (const btn of document.querySelectorAll("button")) {
                    if (isExcluded(btn)) continue;
                    const txt = (btn.textContent || "").trim().toLowerCase();
                    if (txt === "view full profile" || txt === "zobacz pełny profil" || txt === "full profile") {
                        const p = btn.closest('aside, [class*="outer_"], [class*="inner_"], [class*="userPanel"], [class*="profilePanel"]')
                            || (btn.parentElement && btn.parentElement.parentElement);
                        if (p && !isExcluded(p)) { panel = p; break; }
                    }
                }
            }
            if (!panel) return null;

            const body =
                panel.querySelector('[class*="userPanelInner_"] [class*="body_"]')
                || panel.querySelector('[class*="inner_"] [class*="body_"]')
                || panel.querySelector('[class*="body_"][class*="scroller"]')
                || panel.querySelector('[class*="scroller_"] [class*="body_"]')
                || panel.querySelector('[class*="body_"]')
                || panel.querySelector('[class*="scroller_"]')
                || panel.querySelector('[class*="scrollerBase_"]')
                || panel.querySelector('[class*="inner_"]');
            return body || panel;
        };

        const makeTile = (item, idx, listRef) => {
            const tile = document.createElement("div");
            tile.className = "sc-pm-tile";
            tile.title = `${item.author} · ${new Date(item.ts).toLocaleDateString()}${item.isSpoiler ? " (Spoiler)" : ""}\nLPM: Przejdź do wiadomości  |  PPM: Kopiuj / Pobierz`;

            let staticImg = null;
            if (item.thumb) {
                staticImg = document.createElement("img");
                staticImg.src = item.thumb;
                staticImg.loading = "lazy";
                staticImg.decoding = "async";
                staticImg.onerror = () => {
                    if (item.kind === "video") {
                        staticImg.remove();
                        staticImg = null;
                    } else if (staticImg.src !== item.url && !item.isGif) {
                        staticImg.src = item.url;
                    }
                };
                tile.append(staticImg);
            } else if (item.kind === "video") {
                tile.append(api.ui.h("span", { class: "sc-pm-vid-ph" }, "🎬"));
            }

            if (item.isSpoiler) {
                tile.append(api.ui.h("span", { class: "sc-pm-sp" }, "SPOILER"));
            }
            if (item.kind === "video") {
                tile.append(api.ui.h("div", { class: "sc-pm-play" }, "▶"));
                tile.append(api.ui.h("span", { class: "sc-pm-badge" }, item.isGif ? "GIF" : "VID"));
            } else if (item.isGif) {
                tile.append(api.ui.h("span", { class: "sc-pm-badge" }, "GIF"));
            }

            // Optimized hover-only animation / video preview (0 idle decoders!)
            if (item.kind === "video" || item.isGif) {
                let hoverT = null;
                const stopThis = () => {
                    if (hoverT) { clearTimeout(hoverT); hoverT = null; }
                    tile.classList.remove("previewing");
                    if (item.kind === "video") {
                        const prev = tile.querySelector("video.sc-pm-prev");
                        if (prev) {
                            try { prev.pause(); prev.removeAttribute("src"); prev.load(); } catch { }
                            prev.remove();
                        }
                    } else if (item.isGif && staticImg && item.thumb && staticImg.src !== item.thumb) {
                        staticImg.src = item.thumb;
                    }
                };

                tile.addEventListener("mouseenter", () => {
                    stopActiveHover();
                    activeHoverCleanup = stopThis;
                    hoverT = setTimeout(() => {
                        hoverT = null;
                        if (!tile.isConnected) return;
                        if (item.kind === "video") {
                            const v = document.createElement("video");
                            v.className = "sc-pm-prev";
                            v.src = item.url;
                            v.muted = true;
                            v.autoplay = true;
                            v.loop = true;
                            v.playsInline = true;
                            v.preload = "auto";
                            v.addEventListener("playing", () => tile.classList.add("previewing"), { once: true });
                            tile.append(v);
                            v.play().catch(() => { });
                        } else if (item.isGif && staticImg && item.animUrl && staticImg.src !== item.animUrl) {
                            staticImg.src = item.animUrl;
                        }
                    }, 150);
                });

                tile.addEventListener("mouseleave", () => {
                    stopThis();
                    if (activeHoverCleanup === stopThis) activeHoverCleanup = null;
                });
            }

            // Left-click -> jump straight to the message where this media was sent!
            tile.addEventListener("click", e => {
                if (e.button !== 0) return;
                e.preventDefault(); e.stopPropagation();
                closeCtxMenu();
                stopActiveHover();
                jumpTo(item.cid, item.mid);
            });

            // Right-click -> context menu with Copy / Download / Fullscreen Preview
            tile.addEventListener("contextmenu", e => {
                e.preventDefault(); e.stopPropagation();
                openCtxMenu(e, item, idx, listRef);
            });

            return tile;
        };

        const renderCard = cid => {
            if (!cid || cid !== getCurrentDmId()) return;
            const body = findProfileBody();
            if (!body) return;

            if (!cardEl || cardEl.parentElement !== body) {
                for (const old of document.querySelectorAll(".sc-pm-card")) {
                    if (old !== cardEl) old.remove();
                }
                if (!cardEl) {
                    cardEl = document.createElement("div");
                    cardEl.className = "sc-pm-card";
                }
                try {
                    const pl = parseFloat(getComputedStyle(body).paddingLeft) || 0;
                    cardEl.style.margin = pl < 6 ? "10px 12px 10px" : "10px 0 6px";
                } catch { }
                const foot = body.querySelector(':scope > footer, :scope > [class*="footer_"]');
                if (foot) body.insertBefore(cardEl, foot);
                else body.append(cardEl);
            }

            const prevGrid = cardEl.querySelector(".sc-pm-grid");
            const prevScrollTop = prevGrid ? prevGrid.scrollTop : 0;

            stopActiveHover();

            const b = getBucket(cid);
            const allItems = [...b.items.values()].sort((a, c) => c.ts - a.ts);
            const filtered = filterMode === "all" ? allItems : allItems.filter(x => x.kind === filterMode);
            const hidden = !!api.settings.get("hidden", false);

            cardEl.textContent = "";

            const toggleBtn = api.ui.h("button", {
                type: "button",
                class: "sc-pm-hbtn",
                title: hidden ? "Pokaż wszystkie media" : "Ukryj wszystkie media"
            }, hidden ? "Show" : "Hide");
            toggleBtn.addEventListener("click", e => {
                e.preventDefault(); e.stopPropagation();
                closeCtxMenu();
                api.settings.set("hidden", !hidden);
                renderCard(cid);
            });

            const refreshBtn = api.ui.h("button", {
                type: "button",
                class: "sc-pm-hbtn",
                title: "Odśwież wszystkie media z tego DM"
            }, "↻");
            refreshBtn.addEventListener("click", e => {
                e.preventDefault(); e.stopPropagation();
                renderLimit = 48;
                ingestFromMessageStore(cid);
                loadAllMediaForDm(cid, true);
            });

            const titleWrap = api.ui.h("span", { class: "sc-pm-title" },
                "Shared Media",
                api.ui.h("span", { class: "sc-pm-cnt" }, String(allItems.length)),
                b.running ? api.ui.h("span", { class: "sc-pm-loading" }, "loading…") : api.ui.h("span"));

            const head = api.ui.h("div", { class: "sc-pm-head" },
                titleWrap,
                api.ui.h("div", { class: "sc-pm-acts" },
                    !hidden ? refreshBtn : api.ui.h("span"),
                    toggleBtn));
            cardEl.append(head);

            if (hidden) return;

            const photoCnt = allItems.filter(x => x.kind === "image").length;
            const vidCnt = allItems.filter(x => x.kind === "video").length;
            const mkTab = (id, lbl) => {
                const t = api.ui.h("button", { type: "button", class: "sc-pm-tab" + (filterMode === id ? " on" : "") }, lbl);
                t.addEventListener("click", () => { filterMode = id; renderLimit = 48; renderCard(cid); });
                return t;
            };
            cardEl.append(api.ui.h("div", { class: "sc-pm-tabs" },
                mkTab("all", `All (${allItems.length})`),
                mkTab("image", `Photos (${photoCnt})`),
                mkTab("video", `Videos (${vidCnt})`)));

            if (!filtered.length) {
                cardEl.append(api.ui.h("div", { class: "sc-pm-empty" },
                    b.running ? "Ładowanie wszystkich mediów…" : "Brak wysłanych " + (filterMode === "all" ? "mediów" : filterMode === "image" ? "zdjęć" : "filmików") + "."));
                return;
            }

            const grid = api.ui.h("div", { class: "sc-pm-grid" });
            const slice = filtered.slice(0, renderLimit);
            slice.forEach((item, idx) => grid.append(makeTile(item, idx, filtered)));

            // Smooth infinite scroll inside the grid
            grid.addEventListener("scroll", () => {
                if (renderLimit >= filtered.length) return;
                if (grid.scrollTop + grid.clientHeight >= grid.scrollHeight - 120) {
                    const prev = renderLimit;
                    renderLimit = Math.min(filtered.length, renderLimit + 48);
                    for (let i = prev; i < renderLimit; i++) {
                        grid.append(makeTile(filtered[i], i, filtered));
                    }
                }
            }, { passive: true });

            cardEl.append(grid);
            if (prevScrollTop > 0) grid.scrollTop = prevScrollTop;
        };

        const syncPanel = () => {
            if (document.hidden || stopped) return;
            const cid = getCurrentDmId();
            if (!cid) {
                mountedCid = "";
                stopActiveHover();
                closeCtxMenu();
                if (cardEl) { cardEl.remove(); cardEl = null; }
                return;
            }
            const body = findProfileBody();
            if (!body) return;
            const changedDm = cid !== mountedCid;
            const detached = !cardEl || cardEl.parentElement !== body;
            if (!changedDm && !detached) return;

            if (changedDm) {
                renderLimit = 48;
                closeCtxMenu();
                stopActiveHover();
            }
            mountedCid = cid;
            ingestFromMessageStore(cid);
            renderCard(cid);

            const b = getBucket(cid);
            if (!b.allDone && !b.running) {
                loadAllMediaForDm(cid, false);
            }
        };

        api.on(document, "pointerdown", e => {
            if (ctxMenu && !ctxMenu.contains(e.target)) closeCtxMenu();
        }, true);
        api.on(document, "scroll", closeCtxMenu, true);
        api.on(document, "visibilitychange", () => {
            if (document.hidden) { stopActiveHover(); closeCtxMenu(); }
            else setTimeout(syncPanel, 60);
        });
        api.flux.subscribe("CHANNEL_SELECT", () => setTimeout(syncPanel, 90));
        api.flux.subscribe("LOAD_MESSAGES_SUCCESS", payload => {
            const cid = payload && payload.channelId ? String(payload.channelId) : "";
            if (cid && cid === getCurrentDmId()) {
                if (ingestFromMessageStore(cid) > 0) scheduleRender(cid);
            }
        });
        api.flux.subscribe("MESSAGE_CREATE", payload => {
            const msg = payload && payload.message;
            if (!msg || !msg.channel_id) return;
            const cid = String(msg.channel_id);
            const media = extractMediaFromMsg(msg, cid);
            if (!media.length) return;
            const b = getBucket(cid);
            for (const item of media) b.items.set(item.key, item);
            if (cid === getCurrentDmId()) scheduleRender(cid);
        });
        api.flux.subscribe("MESSAGE_DELETE", payload => {
            const cid = payload && payload.channelId ? String(payload.channelId) : "";
            const mid = payload && payload.id ? String(payload.id) : "";
            if (!cid || !mid || !chanCache.has(cid)) return;
            const b = chanCache.get(cid);
            let removed = false;
            for (const k of [...b.items.keys()]) {
                if (k.startsWith(mid + "|")) { b.items.delete(k); removed = true; }
            }
            if (removed && cid === getCurrentDmId()) scheduleRender(cid);
        });

        api.on(window, "keydown", e => {
            if (e.key === "Escape" && ctxMenu) { e.preventDefault(); e.stopPropagation(); closeCtxMenu(); return; }
            if (!lightbox) return;
            if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeLightbox(); }
            else if (e.key === "ArrowLeft") { e.preventDefault(); e.stopPropagation(); showLightboxAt(lbIdx - 1); }
            else if (e.key === "ArrowRight") { e.preventDefault(); e.stopPropagation(); showLightboxAt(lbIdx + 1); }
        }, true);

        api.dom.observe(syncPanel, { throttle: 700 });
        syncPanel();

        this.__refresh = () => { const c = getCurrentDmId(); if (c) renderCard(c); };
        api.cleanup(() => {
            stopped = true;
            clearTimeout(renderTimer);
            this.__refresh = null;
            stopActiveHover();
            closeCtxMenu();
            closeLightbox();
            if (cardEl) { cardEl.remove(); cardEl = null; }
            for (const el of document.querySelectorAll(".sc-pm-card")) el.remove();
            chanCache.clear();
        });
        return true;
    },

    options(api) {
        const self = this;
        return [
            api.ui.note("Pokazuje wszystkie zdjęcia, filmiki, GIF-y i spoilery z DM w panelu profilu. Najechanie uruchamia podgląd video/GIF, lewy klik przenosi do wiadomości, a prawy klik pozwala skopiować lub pobrać."),
            api.ui.row("Ukryj media domyślnie", api.ui.toggle(!!api.settings.get("hidden", false), v => {
                api.settings.set("hidden", v);
                if (self.__refresh) self.__refresh();
            }))
        ];
    }
});
