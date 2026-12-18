// DM Profile Media Gallery: shows all shared pictures & videos from the current DM
// directly inside the right-hand user profile sidebar (underneath Game Status / Bio / Member Since),
// with a 1-click Hide/Show button right next to the header, All/Photos/Videos filters, Load More, and full lightbox viewer.
window.Skycord.definePlugin({
    id: "profile-media",
    name: "DM Profile Media",
    description: "Shows all shared photos and videos from your DM right inside the user profile sidebar under their game status, with a 1-click Hide/Show button.",
    author: "Skycord",
    version: "1.0.0",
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
        let cachedNav = undefined;
        const jumpTo = (cid, mid) => {
            if (cachedNav === undefined) cachedNav = api.webpack.findByProps(["transitionTo"], "transitionTo") || null;
            if (cachedNav && typeof cachedNav.transitionTo === "function") {
                try { cachedNav.transitionTo(`/channels/@me/${cid}/${mid}`); return; } catch { }
            }
            api.toast("Could not jump to message", "#e8c478", 1800);
        };

        const IMG_EXT = /\.(png|jpe?g|webp|gif|avif|bmp)(?:[?#]|$)/i;
        const VID_EXT = /\.(mp4|webm|mov|m4v)(?:[?#]|$)/i;

        // Per-channel media cache: cid -> { items: Map<urlKey, item>, offset, total, hasMore, fetchedAt, loading, searchFailed }
        const chanCache = new Map();
        const getBucket = cid => {
            let b = chanCache.get(cid);
            if (!b) {
                b = { items: new Map(), offset: 0, total: 0, hasMore: true, fetchedAt: 0, loading: false, searchFailed: false };
                chanCache.set(cid, b);
                if (chanCache.size > 40) chanCache.delete(chanCache.keys().next().value);
            }
            return b;
        };

        const thumbUrlFor = (url, kind) => {
            if (!url) return "";
            try {
                const u = new URL(url);
                const h = u.hostname.toLowerCase();
                if (h === "media.discordapp.net" || h === "cdn.discordapp.com") {
                    if (kind === "video") {
                        // Discord media proxy serves a crisp static frame thumbnail when format=webp is requested on media.discordapp.net
                        if (h === "media.discordapp.net") {
                            u.searchParams.set("format", "webp");
                            u.searchParams.set("width", "320");
                            return u.toString();
                        }
                        return "";
                    }
                    u.searchParams.set("width", "280");
                    return u.toString();
                }
            } catch { }
            return kind === "image" ? url : "";
        };

        const extractMediaFromMsg = (msg, cid) => {
            const out = [];
            if (!msg || !msg.id) return out;
            const ts = msg.timestamp ? new Date(msg.timestamp).getTime() : Date.now();
            const author = msg.author ? (msg.author.globalName || msg.author.global_name || msg.author.username || "Unknown") : "Unknown";
            const mid = String(msg.id);

            const push = (url, proxyUrl, kind, isGif, thumb) => {
                const full = url || proxyUrl;
                if (!full || !/^https?:\/\//i.test(full)) return;
                const key = mid + "|" + full.split("?")[0];
                out.push({
                    key,
                    cid: String(cid),
                    mid,
                    ts: isFinite(ts) ? ts : Date.now(),
                    author,
                    kind, // "image" | "video"
                    isGif: !!isGif,
                    url: full,
                    thumb: thumb || thumbUrlFor(proxyUrl || full, kind)
                });
            };

            if (Array.isArray(msg.attachments)) {
                for (const a of msg.attachments) {
                    if (!a) continue;
                    const ct = String(a.content_type || a.contentType || "").toLowerCase();
                    const fn = String(a.filename || a.url || "");
                    if (ct.startsWith("video/") || VID_EXT.test(fn)) {
                        push(a.url, a.proxy_url || a.proxyUrl, "video", false, thumbUrlFor(a.proxy_url || a.proxyUrl || "", "video"));
                    } else if (ct.startsWith("image/") || IMG_EXT.test(fn)) {
                        const isGif = ct === "image/gif" || /\.gif(?:[?#]|$)/i.test(fn);
                        push(a.url, a.proxy_url || a.proxyUrl, "image", isGif, thumbUrlFor(a.proxy_url || a.proxyUrl || a.url, "image"));
                    }
                }
            }

            if (Array.isArray(msg.embeds)) {
                for (const e of msg.embeds) {
                    if (!e) continue;
                    const type = String(e.type || "").toLowerCase();
                    if (type === "gifv" && e.video && (e.video.url || e.video.proxyURL || e.video.proxy_url)) {
                        const vUrl = e.video.proxyURL || e.video.proxy_url || e.video.url;
                        const th = e.thumbnail && (e.thumbnail.proxyURL || e.thumbnail.proxy_url || e.thumbnail.url);
                        push(vUrl, vUrl, "video", true, th || "");
                    } else if (e.video && (e.video.url || e.video.proxyURL || e.video.proxy_url)) {
                        const vUrl = e.video.proxyURL || e.video.proxy_url || e.video.url;
                        if (VID_EXT.test(vUrl) || type === "video") {
                            const th = e.thumbnail && (e.thumbnail.proxyURL || e.thumbnail.proxy_url || e.thumbnail.url);
                            push(vUrl, vUrl, "video", false, th || "");
                        }
                    } else if (e.image && (e.image.url || e.image.proxyURL || e.image.proxy_url)) {
                        const iUrl = e.image.url || e.image.proxyURL || e.image.proxy_url;
                        const pUrl = e.image.proxyURL || e.image.proxy_url || iUrl;
                        push(iUrl, pUrl, "image", /\.gif(?:[?#]|$)/i.test(iUrl), thumbUrlFor(pUrl, "image"));
                    } else if (type === "image" && e.thumbnail && (e.thumbnail.url || e.thumbnail.proxyURL || e.thumbnail.proxy_url)) {
                        const iUrl = e.thumbnail.url || e.thumbnail.proxyURL || e.thumbnail.proxy_url;
                        const pUrl = e.thumbnail.proxyURL || e.thumbnail.proxy_url || iUrl;
                        push(iUrl, pUrl, "image", /\.gif(?:[?#]|$)/i.test(iUrl), thumbUrlFor(pUrl, "image"));
                    }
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

        const fetchSearchPage = async (cid, reset) => {
            const b = getBucket(cid);
            if (b.loading) return;
            const Rest = getRest();
            if (!Rest || typeof Rest.get !== "function") {
                b.searchFailed = true;
                return;
            }
            b.loading = true;
            renderCard(cid);
            try {
                const offset = reset ? 0 : b.offset;
                // Run two clean queries or a combined query via Discord's own search endpoint
                const fetchKind = async hasType => {
                    try {
                        const res = await Rest.get({
                            url: `/channels/${cid}/messages/search`,
                            query: { has: hasType, offset, sort_by: "timestamp", sort_order: "desc" }
                        });
                        return res && res.body ? res.body : null;
                    } catch { return null; }
                };
                const [imgBody, vidBody] = await Promise.all([fetchKind("image"), fetchKind("video")]);
                const bodies = [imgBody, vidBody].filter(Boolean);
                if (!bodies.length) {
                    b.searchFailed = true;
                    return;
                }
                let maxGot = 0, totalEst = 0;
                for (const body of bodies) {
                    const groups = Array.isArray(body.messages) ? body.messages : [];
                    if (groups.length > maxGot) maxGot = groups.length;
                    totalEst += Number(body.total_results) || 0;
                    for (const grp of groups) {
                        const hit = Array.isArray(grp) ? (grp.find(x => x && x.hit) || grp[0]) : grp;
                        if (!hit) continue;
                        for (const item of extractMediaFromMsg(hit, cid)) {
                            b.items.set(item.key, item);
                        }
                    }
                }
                b.offset = offset + 25;
                b.total = Math.max(b.items.size, totalEst);
                b.hasMore = maxGot >= 25;
                b.fetchedAt = Date.now();
                b.searchFailed = false;
            } catch {
                b.searchFailed = true;
            } finally {
                b.loading = false;
                renderCard(cid);
            }
        };

        const fetchOlderFallback = async cid => {
            const b = getBucket(cid);
            if (b.loading) return;
            const MA = api.webpack.findByProps(["fetchMessages"], "fetchMessages");
            const MS = getStore("MessageStore");
            if (!MA || typeof MA.fetchMessages !== "function") return;
            b.loading = true;
            renderCard(cid);
            try {
                for (let i = 0; i < 2; i++) {
                    const col = MS && MS.getMessages && MS.getMessages(cid);
                    const arr = col ? (Array.isArray(col._array) ? col._array : (typeof col.toArray === "function" ? col.toArray() : [])) : [];
                    const oldest = arr.length ? arr[0].id : undefined;
                    await MA.fetchMessages({ channelId: cid, limit: 100, before: oldest });
                    ingestFromMessageStore(cid);
                    await new Promise(r => setTimeout(r, 380));
                }
            } catch { }
            finally {
                b.loading = false;
                renderCard(cid);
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
                display: inline-flex; align-items: center; gap: 6px;
                font: 700 11.5px "gg sans", "Inter", system-ui, sans-serif;
                text-transform: uppercase; letter-spacing: .04em;
                color: var(--header-secondary, #b5bac1);
            }
            .sc-pm-cnt {
                font: 700 10.5px ui-monospace, Consolas, monospace;
                padding: 1px 6px; border-radius: 999px;
                background: rgba(255, 255, 255, .09); color: var(--header-primary, #f2f3f5);
            }
            .sc-pm-acts { display: inline-flex; align-items: center; gap: 5px; }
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
                height: 24px; padding: 0 6px; border-radius: 7px; cursor: pointer;
                font: 600 11px "gg sans", "Inter", system-ui, sans-serif;
                color: var(--text-muted, #949ba4); background: rgba(255, 255, 255, .04);
                border: 1px solid rgba(255, 255, 255, .06);
                transition: background .12s, color .12s, border-color .12s;
            }
            .sc-pm-tab:hover { color: #ffffff; background: rgba(255, 255, 255, .1); }
            .sc-pm-tab.on { background: rgba(255, 255, 255, .92); color: #09090b; border-color: transparent; font-weight: 700; }
            .sc-pm-grid {
                display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px;
                max-height: 290px; overflow-y: auto; scrollbar-width: thin;
            }
            .sc-pm-tile {
                position: relative; aspect-ratio: 1 / 1; border-radius: 8px; overflow: hidden;
                background: rgba(255, 255, 255, .05); border: 1px solid rgba(255, 255, 255, .08);
                cursor: pointer; display: flex; align-items: center; justify-content: center;
            }
            .sc-pm-tile:hover { border-color: rgba(255, 255, 255, .36); }
            .sc-pm-tile img, .sc-pm-tile video {
                width: 100%; height: 100%; object-fit: cover; display: block;
                transition: transform .16s ease;
            }
            .sc-pm-tile:hover img, .sc-pm-tile:hover video { transform: scale(1.06); }
            .sc-pm-badge {
                position: absolute; bottom: 4px; right: 4px;
                padding: 1px 5px; border-radius: 5px;
                background: rgba(0, 0, 0, .74); color: #ffffff;
                font: 700 9.5px ui-monospace, Consolas, monospace;
                pointer-events: none;
            }
            .sc-pm-play {
                position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
                background: radial-gradient(circle, rgba(0,0,0,.45), transparent 68%);
                color: #ffffff; font-size: 20px; text-shadow: 0 2px 10px rgba(0,0,0,.85);
                pointer-events: none;
            }
            .sc-pm-empty {
                padding: 14px 8px; text-align: center; font-size: 11.5px; color: var(--text-muted, #949ba4);
            }
            .sc-pm-more {
                all: unset; box-sizing: border-box; width: 100%; height: 28px; border-radius: 7px; cursor: pointer;
                text-align: center; font: 700 11.5px "gg sans", "Inter", system-ui, sans-serif;
                color: var(--text-normal, #e4e4e7); background: rgba(255, 255, 255, .07);
                border: 1px solid rgba(255, 255, 255, .1);
            }
            .sc-pm-more:hover { background: rgba(255, 255, 255, .15); color: #ffffff; }
            .sc-pm-more:disabled { opacity: .5; cursor: default; }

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

        // ---------- Lightbox Viewer ----------
        let lightbox = null, lbList = [], lbIdx = 0;
        const closeLightbox = () => {
            if (lightbox) {
                for (const v of lightbox.querySelectorAll("video")) { try { v.pause(); v.src = ""; } catch { } }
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

            const prevBtn = api.ui.h("button", { type: "button", class: "sc-pm-lb-btn" }, "← Prev");
            prevBtn.addEventListener("click", () => showLightboxAt(lbIdx - 1));
            const nextBtn = api.ui.h("button", { type: "button", class: "sc-pm-lb-btn" }, "Next →");
            nextBtn.addEventListener("click", () => showLightboxAt(lbIdx + 1));

            const jumpBtn = api.ui.h("button", { type: "button", class: "sc-pm-lb-btn pri" }, "Jump to Message");
            jumpBtn.addEventListener("click", () => { closeLightbox(); jumpTo(item.cid, item.mid); });

            const openBtn = api.ui.h("button", { type: "button", class: "sc-pm-lb-btn" }, "Open");
            openBtn.addEventListener("click", () => { try { window.open(item.url, "_blank", "noopener,noreferrer"); } catch { } });

            const closeBtn = api.ui.h("button", { type: "button", class: "sc-pm-lb-btn" }, "Close");
            closeBtn.addEventListener("click", closeLightbox);

            const dt = new Date(item.ts).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
            const bar = api.ui.h("div", { class: "sc-pm-lb-bar" },
                lbList.length > 1 ? prevBtn : api.ui.h("span"),
                api.ui.h("span", { style: "color:#a1a1aa;padding:0 6px" }, `${item.author} · ${dt} (${lbIdx + 1}/${lbList.length})`),
                lbList.length > 1 ? nextBtn : api.ui.h("span"),
                jumpBtn, openBtn, closeBtn);

            lightbox.append(stage, bar);
        };

        // ---------- Profile Panel Mount & Rendering ----------
        let filterMode = "all"; // "all" | "image" | "video"
        let cardEl = null;
        let mountedCid = "";
        let loggedMount = false;

        const findProfileBody = () => {
            const isExcluded = el => !el || !!el.closest('[role="dialog"], [class*="modal_"], [class*="layerContainer_"], #skycord-panel');

            // Strategy 1: Classic profile panel wrappers
            let panel = document.querySelector(
                'aside[class*="profilePanel_"], div[class*="profilePanel_"], [class*="userPanelOuter_"], aside[class*="userProfile"], [class*="userProfileSidebar"]'
            );
            if (panel && isExcluded(panel)) panel = null;

            // Strategy 2: Right-hand sibling of main[class*="chatContent_"] (modern 2025/2026 Discord DM profile sidebar)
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

            // Strategy 3: Right-edge non-modal profile container with avatar/banner/footer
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

            // Strategy 4: Anchor directly off the "View Full Profile" footer button inside the DM sidebar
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

            // Pick the scrollable profile body container right underneath Game Status / Member Since (and above View Full Profile footer)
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
                // Match horizontal alignment if body itself has no left/right padding
                try {
                    const pl = parseFloat(getComputedStyle(body).paddingLeft) || 0;
                    cardEl.style.margin = pl < 6 ? "10px 12px 10px" : "10px 0 6px";
                } catch { }
                const foot = body.querySelector(':scope > footer, :scope > [class*="footer_"]');
                if (foot) body.insertBefore(cardEl, foot);
                else body.append(cardEl);
                if (!loggedMount) {
                    loggedMount = true;
                    api.log("mounted Shared Media in DM profile sidebar (" + (body.className || body.tagName).slice(0, 60) + ")");
                }
            }

            const b = getBucket(cid);
            const allItems = [...b.items.values()].sort((a, c) => c.ts - a.ts);
            const filtered = filterMode === "all" ? allItems : allItems.filter(x => x.kind === filterMode);
            const hidden = !!api.settings.get("hidden", false);

            cardEl.textContent = "";

            const toggleBtn = api.ui.h("button", {
                type: "button",
                class: "sc-pm-hbtn",
                title: hidden ? "Show all shared media" : "Hide all shared media"
            }, hidden ? "Show" : "Hide");
            toggleBtn.addEventListener("click", e => {
                e.preventDefault(); e.stopPropagation();
                api.settings.set("hidden", !hidden);
                renderCard(cid);
            });

            const refreshBtn = api.ui.h("button", {
                type: "button",
                class: "sc-pm-hbtn",
                title: "Refresh media from DM history"
            }, "↻");
            refreshBtn.addEventListener("click", e => {
                e.preventDefault(); e.stopPropagation();
                ingestFromMessageStore(cid);
                fetchSearchPage(cid, true);
            });

            const head = api.ui.h("div", { class: "sc-pm-head" },
                api.ui.h("span", { class: "sc-pm-title" },
                    "Shared Media",
                    api.ui.h("span", { class: "sc-pm-cnt" }, String(allItems.length))),
                api.ui.h("div", { class: "sc-pm-acts" },
                    !hidden ? refreshBtn : api.ui.h("span"),
                    toggleBtn));
            cardEl.append(head);

            if (hidden) return;

            const photoCnt = allItems.filter(x => x.kind === "image").length;
            const vidCnt = allItems.filter(x => x.kind === "video").length;
            const mkTab = (id, lbl) => {
                const t = api.ui.h("button", { type: "button", class: "sc-pm-tab" + (filterMode === id ? " on" : "") }, lbl);
                t.addEventListener("click", () => { filterMode = id; renderCard(cid); });
                return t;
            };
            cardEl.append(api.ui.h("div", { class: "sc-pm-tabs" },
                mkTab("all", `All (${allItems.length})`),
                mkTab("image", `Photos (${photoCnt})`),
                mkTab("video", `Videos (${vidCnt})`)));

            if (!filtered.length) {
                cardEl.append(api.ui.h("div", { class: "sc-pm-empty" },
                    b.loading ? "Scanning DM media…" : "No shared " + (filterMode === "all" ? "media" : filterMode + "s") + " found yet."));
            } else {
                const grid = api.ui.h("div", { class: "sc-pm-grid" });
                filtered.forEach((item, idx) => {
                    const tile = document.createElement("div");
                    tile.className = "sc-pm-tile";
                    tile.title = `${item.author} · ${new Date(item.ts).toLocaleDateString()}`;
                    if (item.kind === "video" && !item.thumb) {
                        const v = document.createElement("video");
                        v.src = item.url + (item.url.includes("#") ? "" : "#t=0.1");
                        v.muted = true;
                        v.preload = "metadata";
                        v.playsInline = true;
                        tile.append(v);
                    } else {
                        const img = document.createElement("img");
                        img.src = item.thumb || item.url;
                        img.loading = "lazy";
                        img.decoding = "async";
                        img.onerror = () => {
                            if (item.kind === "video") {
                                img.remove();
                                const v = document.createElement("video");
                                v.src = item.url + (item.url.includes("#") ? "" : "#t=0.1");
                                v.muted = true; v.preload = "metadata"; v.playsInline = true;
                                tile.prepend(v);
                            }
                        };
                        tile.append(img);
                    }
                    if (item.kind === "video") {
                        tile.append(api.ui.h("div", { class: "sc-pm-play" }, "▶"));
                        tile.append(api.ui.h("span", { class: "sc-pm-badge" }, item.isGif ? "GIF" : "VID"));
                    } else if (item.isGif) {
                        tile.append(api.ui.h("span", { class: "sc-pm-badge" }, "GIF"));
                    }
                    tile.addEventListener("click", () => {
                        lbList = filtered;
                        showLightboxAt(idx);
                    });
                    grid.append(tile);
                });
                cardEl.append(grid);
            }

            if (b.hasMore || b.searchFailed) {
                const moreBtn = api.ui.h("button", { type: "button", class: "sc-pm-more" },
                    b.loading ? "Loading…" : "Load More Media");
                moreBtn.disabled = b.loading;
                moreBtn.addEventListener("click", () => {
                    if (b.searchFailed) fetchOlderFallback(cid);
                    else fetchSearchPage(cid, false);
                });
                cardEl.append(moreBtn);
            }
        };

        let loggedMiss = false;
        const syncPanel = () => {
            if (document.hidden) return;
            const cid = getCurrentDmId();
            if (!cid) {
                mountedCid = "";
                if (cardEl) { cardEl.remove(); cardEl = null; }
                return;
            }
            const body = findProfileBody();
            if (!body) {
                if (!loggedMiss) {
                    loggedMiss = true;
                    const main = document.querySelector('main[class*="chatContent_"]');
                    const sibs = main && main.parentElement ? [...main.parentElement.children].map(c => c.tagName + "." + String(c.className || "").slice(0, 30)).join(", ") : "no-main";
                    api.log("DM " + cid + " profile sidebar not open/found yet (sibs: " + sibs + ")");
                }
                return;
            }
            loggedMiss = false;
            const changedDm = cid !== mountedCid;
            const detached = !cardEl || cardEl.parentElement !== body;
            if (!changedDm && !detached) return;

            mountedCid = cid;
            ingestFromMessageStore(cid);
            renderCard(cid);

            const b = getBucket(cid);
            // Auto-fetch full DM media search once per DM (cached 90s)
            if (!b.loading && (Date.now() - b.fetchedAt > 90000)) {
                fetchSearchPage(cid, b.offset === 0);
            }
        };

        api.on(document, "visibilitychange", () => { if (!document.hidden) setTimeout(syncPanel, 60); });

        // Live updates when switching DMs or sending/receiving/deleting media
        api.flux.subscribe("CHANNEL_SELECT", () => setTimeout(syncPanel, 90));
        api.flux.subscribe("LOAD_MESSAGES_SUCCESS", payload => {
            const cid = payload && payload.channelId ? String(payload.channelId) : "";
            if (cid && cid === getCurrentDmId()) {
                if (ingestFromMessageStore(cid) > 0) renderCard(cid);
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
            if (cid === getCurrentDmId()) renderCard(cid);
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
            if (removed && cid === getCurrentDmId()) renderCard(cid);
        });

        api.on(window, "keydown", e => {
            if (!lightbox) return;
            if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeLightbox(); }
            else if (e.key === "ArrowLeft") { e.preventDefault(); e.stopPropagation(); showLightboxAt(lbIdx - 1); }
            else if (e.key === "ArrowRight") { e.preventDefault(); e.stopPropagation(); showLightboxAt(lbIdx + 1); }
        }, true);

        api.dom.observe(syncPanel, { throttle: 700 });
        syncPanel();

        this.__refresh = () => { const c = getCurrentDmId(); if (c) renderCard(c); };
        api.cleanup(() => {
            this.__refresh = null;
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
            api.ui.note("Shows all photos and videos shared in the active DM right inside the right-hand user profile sidebar (under their game status / bio), with a 1-click Hide/Show button."),
            api.ui.row("Hide shared media by default", api.ui.toggle(!!api.settings.get("hidden", false), v => {
                api.settings.set("hidden", v);
                if (self.__refresh) self.__refresh();
            }))
        ];
    }
});
