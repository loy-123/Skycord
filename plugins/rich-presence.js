// Custom Rich Presence Studio: craft and broadcast a custom Discord activity (Playing / Listening / Watching / Competing)
// with working external image/GIF URL resolution (via Discord's external-assets API), local image & GIF file upload,
// live preview, presets, and a 1-click ON/OFF toggle pill in Discord's top bar (Alt+Shift+R).
window.Skycord.definePlugin({
    id: "rich-presence",
    name: "Custom Rich Presence Studio",
    description: "Custom Playing / Listening / Watching / Competing activities with working image & GIF links, local file upload, live timers & 1-click top-bar toggle (Alt+Shift+R).",
    author: "Skycord",
    version: "2.0.0",
    category: "Look",
    enabledByDefault: true,
    webpack: true,

    start(api) {
        const DEFAULT_APP_ID = "1211781489931452447";
        const TYPE_LABELS = {
            0: "Playing",
            1: "Streaming (Live)",
            2: "Listening to",
            3: "Watching",
            5: "Competing in",
            4: "Custom (Własny opis)"
        };
        const PRESETS = [
            { label: "Skycord", type: 0, name: "Skycord", details: "Customizing Discord", state: "Cloud Client", timer: true, clockMode: false },
            { label: "Late Night", type: 2, name: "Late Night Vibes", details: "Chilling in DMs", state: "Volume 100%", timer: true, clockMode: false },
            { label: "Watching", type: 3, name: "Anime & Streams", details: "Do not disturb", state: "Episode 12", timer: true, clockMode: false },
            { label: "Live Clock", type: 3, name: "Local Time", details: "Live Clock", state: "{time} · {date}", timer: false, clockMode: true },
            { label: "Locked In", type: 5, name: "Ranked Grind", details: "Locked in", state: "Do not ping", timer: true, clockMode: false }
        ];

        const getCfg = () => Object.assign({
            active: false,
            type: 0,
            name: "Skycord",
            details: "Customizing Discord",
            state: "",
            customEmoji: "",
            streamUrl: "https://twitch.tv/discord",
            appId: DEFAULT_APP_ID,
            largeImg: "",
            largeText: "",
            smallImg: "",
            smallText: "",
            btn1Label: "",
            btn1Url: "",
            btn2Label: "",
            btn2Url: "",
            timer: true,
            clockMode: false
        }, api.settings.get("rpc", {}) || {});

        const saveCfg = cfg => api.settings.set("rpc", cfg);

        let stopped = false;
        let startedAt = Date.now();
        let clockIv = 0;
        let ownsCustomStatus = false;
        const assetCache = new Map();
        const previewCache = new Map(); // url -> data: URI or Discord media proxy URL (always allowed by Discord CSP)
        const failedAssets = new Set();

        // Syncs real Discord Custom Status (visible to EVERYONE on Discord) via PreloadedUserSettings protobuf + REST fallback
        const setDiscordCustomStatus = async (text, emoji) => {
            const cleanText = String(text || "").trim().slice(0, 128);
            const cleanEmoji = String(emoji || "").trim().slice(0, 16);
            try {
                const protoMod = api.webpack.find(m => m && typeof m.updateAsync === "function" && (
                    (m.ProtoClass && String(m.ProtoClass.typeName || "").includes("PreloadedUserSettings")) ||
                    m.type === 1
                )) || api.webpack.find(m => m && m.PreloadedUserSettingsActionCreators && typeof m.PreloadedUserSettingsActionCreators.updateAsync === "function");
                const creator = protoMod && (protoMod.PreloadedUserSettingsActionCreators || protoMod);
                if (creator && typeof creator.updateAsync === "function") {
                    const res = creator.updateAsync("status", settings => {
                        if (!cleanText && !cleanEmoji) {
                            settings.customStatus = undefined;
                        } else {
                            settings.customStatus = {
                                text: cleanText,
                                expiresAtMs: "0",
                                emojiId: "0",
                                emojiName: cleanEmoji
                            };
                        }
                    }, 0);
                    if (res && typeof res.then === "function") await res;
                    api.log(cleanText ? ("Synced real Discord Custom Status: " + cleanText) : "Cleared Discord Custom Status");
                    return true;
                }
            } catch (e) {
                api.log("PreloadedUserSettings customStatus error: " + (e && e.message || e));
            }
            // Fallback: Discord's RestAPI / fetch PATCH /users/@me/settings
            const payload = (cleanText || cleanEmoji)
                ? { custom_status: { text: cleanText || null, emoji_name: cleanEmoji || null } }
                : { custom_status: null };
            try {
                const rest = getRestApi();
                if (rest && typeof rest.patch === "function") {
                    await rest.patch({ url: "/users/@me/settings", body: payload });
                    return true;
                }
            } catch { }
            try {
                const tok = getAuthToken();
                if (tok) {
                    const r = await fetch("/api/v9/users/@me/settings", {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json", "Authorization": tok },
                        body: JSON.stringify(payload)
                    });
                    if (r.ok) return true;
                }
            } catch { }
            return false;
        };

        // ---- Discord Auth Token / RestAPI helpers for real external-assets resolution ----
        const getRestApi = () => {
            try {
                return api.webpack.findByProps(["get", "post", "patch"], "post")
                    || api.webpack.find(o => o && typeof o.post === "function" && typeof o.get === "function" && typeof o.del === "function", 2)
                    || null;
            } catch { return null; }
        };
        const getAuthToken = () => {
            try {
                const as = api.stores && api.stores.get("AuthenticationStore");
                if (as && typeof as.getToken === "function") {
                    const t = as.getToken();
                    if (typeof t === "string" && t.length > 30) return t;
                }
            } catch { }
            try {
                const raw = localStorage.getItem("token");
                if (raw) {
                    const t = JSON.parse(raw);
                    if (typeof t === "string" && t.length > 30) return t;
                }
            } catch { }
            return null;
        };

        // Normalize common image-host page URLs into direct image/GIF URLs where possible
        const normalizeImageUrl = raw => {
            let s = String(raw || "").trim();
            if (!s) return "";
            // Imgur direct fallback: https://imgur.com/abc123 -> https://i.imgur.com/abc123.png
            const im = /^https?:\/\/(?:www\.)?imgur\.com\/([a-zA-Z0-9]{5,12})\/?$/i.exec(s);
            if (im) s = `https://i.imgur.com/${im[1]}.png`;
            // Giphy page URL -> direct animated GIF
            const gp = /^https?:\/\/(?:www\.)?giphy\.com\/gifs\/(?:.*-)?([a-zA-Z0-9]+)(?:[/?#].*)?$/i.exec(s);
            if (gp) s = `https://media.giphy.com/media/${gp[1]}/giphy.gif`;
            return s;
        };

        // Resolve ANY image or animated GIF URL through Discord's real external-assets endpoint
        // so Discord's media proxy accepts it and shows it to everyone!
        const resolveAsset = async (appId, input) => {
            const s = normalizeImageUrl(input);
            if (!s) return undefined;
            if (!/^https?:\/\//i.test(s)) return s; // Already a Discord asset key or mp: URI

            // Direct Discord CDN attachment URLs can be used natively as mp:attachments/...
            const attMatch = /^https?:\/\/(?:cdn|media)\.discord(?:app)?\.(?:com|net)\/(attachments\/\d+\/\d+\/[^?#\s]+)/i.exec(s);
            if (attMatch) {
                return "mp:" + attMatch[1];
            }
            // Direct Discord proxy URL already containing external/...
            const extMatch = /^https?:\/\/media\.discordapp\.net\/(external\/[^?#\s]+)/i.exec(s);
            if (extMatch) {
                return "mp:" + extMatch[1];
            }

            const ck = appId + "|" + s;
            if (assetCache.has(ck)) return assetCache.get(ck);

            // Method 1: Discord's built-in fetchAssetIds webpack helper
            const tryExternalForApp = async targetAppId => {
                try {
                    const mod = api.webpack.findByProps(["fetchAssetIds"], "fetchAssetIds");
                    if (mod && typeof mod.fetchAssetIds === "function") {
                        const ids = await mod.fetchAssetIds(targetAppId, [s]);
                        if (Array.isArray(ids) && ids[0] && typeof ids[0] === "string") {
                            return ids[0].startsWith("mp:") || !ids[0].includes("/") ? ids[0] : ("mp:" + ids[0]);
                        }
                    }
                } catch { }
                try {
                    const rest = getRestApi();
                    if (rest && typeof rest.post === "function") {
                        const resp = await rest.post({
                            url: `/applications/${targetAppId}/external-assets`,
                            body: { urls: [s] }
                        });
                        const body = resp && (resp.body || resp);
                        const first = Array.isArray(body) ? body[0] : null;
                        if (first && first.external_asset_path) {
                            return first.external_asset_path.startsWith("mp:")
                                ? first.external_asset_path
                                : ("mp:" + first.external_asset_path);
                        }
                    }
                } catch (e) {
                    api.log("RestAPI external-assets error (" + targetAppId + "): " + (e && e.message || e));
                }
                try {
                    const tok = getAuthToken();
                    if (tok) {
                        const r = await fetch(`/api/v9/applications/${targetAppId}/external-assets`, {
                            method: "POST",
                            headers: { "Content-Type": "application/json", "Authorization": tok },
                            body: JSON.stringify({ urls: [s] })
                        });
                        if (r.ok) {
                            const arr = await r.json();
                            const first = Array.isArray(arr) ? arr[0] : null;
                            if (first && first.external_asset_path) {
                                return first.external_asset_path.startsWith("mp:")
                                    ? first.external_asset_path
                                    : ("mp:" + first.external_asset_path);
                            }
                        } else {
                            api.log("Fetch external-assets HTTP " + r.status + " for app " + targetAppId);
                        }
                    }
                } catch (e) {
                    api.log("Fetch external-assets error: " + (e && e.message || e));
                }
                return null;
            };

            const appCandidates = [...new Set([appId, DEFAULT_APP_ID, "383226320970055681"])];
            for (const aid of appCandidates) {
                const resolved = await tryExternalForApp(aid);
                if (resolved) {
                    assetCache.set(ck, resolved);
                    failedAssets.delete(s);
                    api.log("Resolved RPC image -> " + resolved.slice(0, 64));
                    return resolved;
                }
            }

            failedAssets.add(s);
            api.log("Failed to resolve RPC image URL via Discord external-assets: " + s);
            return undefined;
        };

        // ---- Local Image / GIF File Upload (native loader.js dialog -> catbox.moe, with browser fallback) ----
        let uploadSeq = 0;
        const pendingUploads = new Map();
        api.on(window, "skycord-rpc-upload-res", e => {
            const d = e && e.detail;
            if (!d || !d.reqId) return;
            const p = pendingUploads.get(d.reqId);
            if (!p) return;
            if (d.ack) {
                p.acked = true;
                clearTimeout(p.ackTimer);
                return;
            }
            pendingUploads.delete(d.reqId);
            clearTimeout(p.ackTimer);
            clearTimeout(p.timeout);
            p.resolve(d);
        });

        const browserFallbackPickAndUpload = () => new Promise(resolve => {
            const inp = document.createElement("input");
            inp.type = "file";
            inp.accept = "image/png,image/jpeg,image/gif,image/webp,.gif,.png,.jpg,.jpeg,.webp";
            inp.style.display = "none";
            document.body.append(inp);
            let settled = false;
            const done = res => {
                if (settled) return;
                settled = true;
                inp.remove();
                resolve(res);
            };
            inp.addEventListener("change", async () => {
                const file = inp.files && inp.files[0];
                if (!file) { done({ ok: false, canceled: true }); return; }
                if (file.size > 20 * 1024 * 1024) { done({ ok: false, error: "File too large (max 20 MB)" }); return; }
                try {
                    const fd = new FormData();
                    fd.append("file", file, file.name);
                    const r = await fetch("https://tmpfiles.org/api/v1/upload", { method: "POST", body: fd });
                    const j = await r.json().catch(() => null);
                    const rawUrl = j && j.data && j.data.url ? String(j.data.url) : "";
                    if (rawUrl) {
                        const url = rawUrl.replace(/^http:\/\//i, "https://").replace("tmpfiles.org/", "tmpfiles.org/dl/");
                        done({ ok: true, url, fileName: file.name });
                        return;
                    }
                    done({ ok: false, error: "Restart Discord once to enable permanent Catbox uploads" });
                } catch (err) {
                    done({ ok: false, error: (err && err.message) || "Upload failed (restart Discord once for native uploader)" });
                }
            });
            inp.addEventListener("cancel", () => done({ ok: false, canceled: true }));
            inp.click();
        });

        const pickAndUploadMedia = () => new Promise(resolve => {
            const reqId = "rpcu_" + (++uploadSeq) + "_" + Math.random().toString(36).slice(2, 6);
            const rec = {
                acked: false,
                resolve,
                ackTimer: setTimeout(() => {
                    if (!rec.acked) {
                        pendingUploads.delete(reqId);
                        clearTimeout(rec.timeout);
                        resolve({
                            ok: false,
                            needsRestart: true,
                            error: "Zrestartuj Discorda raz (wyjdź z ikony w trayu obok zegara i otwórz ponownie), żeby aktywować upload GIF/zdjęć!"
                        });
                    }
                }, 450),
                timeout: setTimeout(() => {
                    pendingUploads.delete(reqId);
                    resolve({ ok: false, error: "Upload timed out" });
                }, 60000)
            };
            pendingUploads.set(reqId, rec);
            if (typeof api.command === "function") {
                api.command("bc:rpc-upload:" + JSON.stringify({ reqId }));
            } else {
                clearTimeout(rec.ackTimer);
                clearTimeout(rec.timeout);
                pendingUploads.delete(reqId);
                resolve({ ok: false, error: "Restart Discord once to enable file upload" });
            }
        });

        const expandTokens = str => {
            const now = new Date();
            const time = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
            const date = now.toLocaleDateString([], { month: "short", day: "numeric" });
            return String(str || "").replace(/\{time\}/gi, time).replace(/\{date\}/gi, date);
        };

        const clearPresence = () => {
            try {
                api.flux.dispatch({ type: "LOCAL_ACTIVITY_UPDATE", activity: null, socketId: "skycord-rpc" });
            } catch { }
            if (ownsCustomStatus) {
                ownsCustomStatus = false;
                setDiscordCustomStatus("", "").catch(() => { });
            }
        };

        const mpToPreviewUrl = mp => {
            if (!mp || typeof mp !== "string") return "";
            if (mp.startsWith("mp:")) return "https://media.discordapp.net/" + mp.slice(3);
            if (/^https?:\/\//i.test(mp)) return mp;
            return "";
        };

        const pushPresence = async (showErrorToast = false) => {
            const cfg = getCfg();
            const actType = [0, 1, 2, 3, 4, 5].includes(Number(cfg.type)) ? Number(cfg.type) : 0;
            const titleTxt = expandTokens(cfg.name).trim();
            if (!cfg.active || (!titleTxt && actType !== 4) || (actType === 4 && !titleTxt && !expandTokens(cfg.state).trim())) {
                clearPresence();
                syncTopbarBtn();
                return;
            }
            const appId = /^\d{17,20}$/.test(String(cfg.appId || "").trim()) ? String(cfg.appId).trim() : DEFAULT_APP_ID;

            if (actType === 4) {
                // Real Discord Custom Status synced via PreloadedUserSettings so EVERYONE on Discord sees it!
                const customLine = (titleTxt || expandTokens(cfg.state).trim()).slice(0, 128);
                const em = String(cfg.customEmoji || "").trim();
                try {
                    api.flux.dispatch({ type: "LOCAL_ACTIVITY_UPDATE", activity: null, socketId: "skycord-rpc" });
                } catch { }
                const ok = await setDiscordCustomStatus(customLine, em);
                ownsCustomStatus = true;
                if (!ok && showErrorToast) {
                    api.toast("Nie udało się zsynchronizować Custom Statusu z Discordem", "#f23f42", 2600);
                }
                syncTopbarBtn();
                return;
            }

            // Switching from Custom Status back to rich activity -> clear custom status we set
            if (ownsCustomStatus) {
                ownsCustomStatus = false;
                setDiscordCustomStatus("", "").catch(() => { });
            }

            const act = {
                application_id: appId,
                name: titleTxt.slice(0, 128),
                type: actType,
                created_at: Date.now(),
                platform: "desktop"
            };
            if (actType === 1) {
                const su = String(cfg.streamUrl || "").trim();
                act.url = /^https?:\/\/(?:www\.)?(?:twitch\.tv|youtube\.com)\//i.test(su) ? su : "https://twitch.tv/discord";
            }
            const det = expandTokens(cfg.details).trim();
            const st = expandTokens(cfg.state).trim();
            if (det) act.details = det.slice(0, 128);
            if (st) act.state = st.slice(0, 128);
            if (cfg.timer) act.timestamps = { start: startedAt };

            const [lImg, sImg] = await Promise.all([
                resolveAsset(appId, cfg.largeImg),
                resolveAsset(appId, cfg.smallImg)
            ]);
            if (lImg && cfg.largeImg) previewCache.set(normalizeImageUrl(cfg.largeImg), mpToPreviewUrl(lImg));
            if (sImg && cfg.smallImg) previewCache.set(normalizeImageUrl(cfg.smallImg), mpToPreviewUrl(sImg));
            if (showErrorToast && cfg.largeImg && /^https?:\/\//i.test(cfg.largeImg.trim()) && !lImg) {
                api.toast("Discord rejected that image link — try uploading the file directly!", "#f0b232", 3800);
            }
            if (lImg || sImg || cfg.largeText || cfg.smallText) {
                act.assets = {};
                if (lImg) act.assets.large_image = lImg;
                if (cfg.largeText) act.assets.large_text = expandTokens(cfg.largeText).slice(0, 128);
                if (sImg) act.assets.small_image = sImg;
                if (cfg.smallText) act.assets.small_text = expandTokens(cfg.smallText).slice(0, 128);
            }

            const btns = [];
            const urls = [];
            if (cfg.btn1Label && /^https?:\/\//i.test(cfg.btn1Url || "")) {
                btns.push(String(cfg.btn1Label).trim().slice(0, 32));
                urls.push(String(cfg.btn1Url).trim());
            }
            if (cfg.btn2Label && /^https?:\/\//i.test(cfg.btn2Url || "")) {
                btns.push(String(cfg.btn2Label).trim().slice(0, 32));
                urls.push(String(cfg.btn2Url).trim());
            }
            if (btns.length) {
                act.buttons = btns;
                act.metadata = { button_urls: urls };
            }

            try {
                api.flux.dispatch({ type: "LOCAL_ACTIVITY_UPDATE", activity: act, socketId: "skycord-rpc" });
            } catch (e) {
                api.log("RPC dispatch error: " + (e && e.message || e));
            }
            syncTopbarBtn();
        };

        const syncClockTimer = () => {
            if (clockIv) { clearInterval(clockIv); clockIv = 0; }
            const cfg = getCfg();
            const hasTokens = cfg.active && (cfg.clockMode || /\{(?:time|date)\}/i.test((cfg.name || "") + (cfg.details || "") + (cfg.state || "")));
            if (hasTokens) {
                clockIv = setInterval(() => {
                    if (!document.hidden) pushPresence(false);
                }, 30000);
            }
        };

        // ---- 1-Click RPC Toggle Button in Discord's Top Title Bar (next to Skycord cloud icon) ----
        let topbarBtn = null;
        const syncTopbarBtn = () => {
            if (!topbarBtn) return;
            const cfg = getCfg();
            const live = !!cfg.active;
            topbarBtn.classList.toggle("live", live);
            topbarBtn.title = live
                ? `Custom RPC LIVE (${cfg.name || "Active"}) · Left-click: Turn OFF · Right-click: Open Studio`
                : "Custom RPC OFF · Left-click: Turn ON · Right-click: Open Studio";
        };

        const toggleRpcQuick = () => {
            const cfg = getCfg();
            cfg.active = !cfg.active;
            if (cfg.active) startedAt = Date.now();
            saveCfg(cfg);
            syncClockTimer();
            pushPresence(false);
            syncTopbarBtn();
            api.toast(cfg.active ? `Custom RPC ON (${cfg.name || "Skycord"})` : "Custom RPC OFF", cfg.active ? "#4ade80" : "#a1a1aa", 1800);
        };

        const mountTopbarBtn = () => {
            if (stopped) return;
            if (api.settings.get("showTopbarBtn", true) === false) {
                if (topbarBtn) { topbarBtn.remove(); topbarBtn = null; }
                return;
            }
            const skyBtn = document.getElementById("bc-topbar-plugins-btn");
            if (!skyBtn || !skyBtn.parentElement) return;
            if (topbarBtn && topbarBtn.parentElement === skyBtn.parentElement && topbarBtn.nextSibling === skyBtn) {
                syncTopbarBtn();
                return;
            }
            if (!topbarBtn) {
                topbarBtn = document.createElement("button");
                topbarBtn.id = "sc-rpc-topbar-btn";
                topbarBtn.type = "button";
                topbarBtn.innerHTML = `<span class="sc-rpc-tb-dot"></span><span>RPC</span>`;
                topbarBtn.addEventListener("click", e => {
                    e.preventDefault(); e.stopPropagation();
                    toggleRpcQuick();
                });
                topbarBtn.addEventListener("contextmenu", e => {
                    e.preventDefault(); e.stopPropagation();
                    openModal();
                });
            }
            if (skyBtn.classList.contains("sc-fixed")) {
                topbarBtn.classList.add("sc-fixed");
                if (!topbarBtn.isConnected) document.body.append(topbarBtn);
            } else {
                topbarBtn.classList.remove("sc-fixed");
                skyBtn.parentElement.insertBefore(topbarBtn, skyBtn);
            }
            syncTopbarBtn();
        };

        // Re-apply automatically if Discord reconnects gateway
        api.flux.subscribe("CONNECTION_OPEN", () => { if (getCfg().active) pushPresence(false); });
        if (getCfg().active) {
            pushPresence(false);
            syncClockTimer();
        }

        // ---------- Styles & Studio Modal ----------
        api.addStyle(`
            #sc-rpc-topbar-btn {
                display: inline-flex; align-items: center; gap: 5px;
                height: 22px; padding: 0 8px; margin: 0 4px 0 2px; border-radius: 999px;
                border: 1px solid rgba(255,255,255,.11); background: rgba(255,255,255,.04);
                color: rgba(185,192,204,.82); cursor: pointer; -webkit-app-region: no-drag; flex: none;
                font: 700 10.5px/1 ui-monospace, "Cascadia Mono", Consolas, monospace; letter-spacing: .04em;
                transition: background .16s ease, border-color .16s ease, color .16s ease, transform .14s ease;
            }
            #sc-rpc-topbar-btn:hover { background: rgba(255,255,255,.11); color: #fff; transform: translateY(-1px); }
            #sc-rpc-topbar-btn:active { transform: scale(.94); }
            #sc-rpc-topbar-btn.live {
                background: rgba(34,197,94,.16); border-color: rgba(74,222,128,.48); color: #86efac;
            }
            #sc-rpc-topbar-btn.live:hover { background: rgba(34,197,94,.26); color: #dcfce7; }
            #sc-rpc-topbar-btn.sc-fixed { position: fixed !important; top: 6px !important; right: 180px !important; z-index: 99998 !important; }
            .sc-rpc-tb-dot {
                width: 6px; height: 6px; border-radius: 50%; background: currentColor; opacity: .55; flex: none;
            }
            #sc-rpc-topbar-btn.live .sc-rpc-tb-dot {
                opacity: 1; background: #4ade80; box-shadow: 0 0 7px #4ade80;
            }
            .sc-rpc-bg {
                position: fixed; inset: 0; z-index: 100066; background: rgba(5,5,8,.76);
                display: flex; align-items: center; justify-content: center; padding: 18px;
                animation: sc-rpc-in .15s cubic-bezier(.22,1,.36,1) both;
            }
            @keyframes sc-rpc-in { from { opacity: 0; } to { opacity: 1; } }
            .sc-rpc-box {
                width: min(580px, calc(100vw - 32px)); max-height: min(720px, 88vh);
                display: flex; flex-direction: column; border-radius: 16px; overflow: hidden;
                background: #0d0d11; border: 1px solid rgba(255,255,255,.15);
                box-shadow: 0 28px 80px rgba(0,0,0,.86); color: #f4f4f5;
                font-family: "gg sans", "Inter", "Segoe UI", system-ui, sans-serif;
            }
            .sc-rpc-head {
                display: flex; align-items: center; justify-content: space-between; gap: 10px;
                padding: 14px 18px; border-bottom: 1px solid rgba(255,255,255,.08); background: rgba(255,255,255,.02);
            }
            .sc-rpc-head h3 { margin: 0; font: 700 15.5px "gg sans", "Inter", system-ui, sans-serif; color: #fff; }
            .sc-rpc-body {
                flex: 1; overflow-y: auto; padding: 14px 18px 18px; display: flex; flex-direction: column; gap: 11px;
                scrollbar-width: thin; scrollbar-color: rgba(255,255,255,.18) transparent;
            }
            .sc-rpc-body::-webkit-scrollbar { width: 6px; }
            .sc-rpc-body::-webkit-scrollbar-track { background: transparent; }
            .sc-rpc-body::-webkit-scrollbar-thumb { background: rgba(255,255,255,.18); border-radius: 999px; }
            .sc-rpc-body::-webkit-scrollbar-thumb:hover { background: rgba(255,255,255,.3); }
            .sc-rpc-card {
                display: flex; align-items: center; gap: 12px; padding: 12px 14px; border-radius: 12px;
                background: linear-gradient(135deg, rgba(255,255,255,.06), rgba(255,255,255,.02));
                border: 1px solid rgba(255,255,255,.11);
            }
            .sc-rpc-art-wrap { position: relative; width: 62px; height: 62px; flex: none; }
            .sc-rpc-art {
                width: 62px; height: 62px; border-radius: 10px; overflow: hidden;
                background: #18181f; border: 1px solid rgba(255,255,255,.1);
                display: flex; align-items: center; justify-content: center; font-size: 24px; color: #71717a;
            }
            .sc-rpc-art img { width: 100%; height: 100%; object-fit: cover; display: block; }
            .sc-rpc-small-art {
                position: absolute; right: -4px; bottom: -4px; width: 22px; height: 22px;
                border-radius: 50%; overflow: hidden; border: 2px solid #0d0d11;
                background: #18181f; display: none;
            }
            .sc-rpc-small-art img { width: 100%; height: 100%; object-fit: cover; display: block; }
            .sc-rpc-meta { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 2px; }
            .sc-rpc-kicker { font: 700 10px ui-monospace, Consolas, monospace; text-transform: uppercase; letter-spacing: .07em; color: #a1a1aa; }
            .sc-rpc-name { font: 700 14px "gg sans", "Inter", system-ui, sans-serif; color: #fff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
            .sc-rpc-line { font-size: 12px; color: #d4d4d8; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
            .sc-rpc-presets { display: flex; gap: 6px; flex-wrap: wrap; }
            .sc-rpc-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
            .sc-rpc-field { display: flex; flex-direction: column; gap: 4px; }
            .sc-rpc-field.full { grid-column: 1 / -1; }
            .sc-rpc-field label { font-size: 11px; font-weight: 600; color: #a1a1aa; }
            .sc-rpc-in-row { display: flex; gap: 6px; align-items: center; }
            .sc-rpc-in {
                height: 32px; padding: 0 10px; border-radius: 8px;
                background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.11); color: #fff;
                font: 500 12.5px "gg sans", "Inter", system-ui, sans-serif; outline: none; width: 100%; box-sizing: border-box;
            }
            .sc-rpc-in:focus { border-color: rgba(255,255,255,.6); }
            .sc-rpc-in option { background: #121218; color: #fff; }
            .sc-rpc-btn {
                all: unset; box-sizing: border-box; height: 30px; padding: 0 11px; border-radius: 8px; cursor: pointer;
                font: 700 11.5px "gg sans", "Inter", system-ui, sans-serif; color: #e4e4e7; white-space: nowrap;
                background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.12);
                display: inline-flex; align-items: center; justify-content: center; flex: none;
            }
            .sc-rpc-btn:hover { background: rgba(255,255,255,.14); color: #fff; }
            .sc-rpc-btn:disabled { opacity: .5; cursor: wait; }
            .sc-rpc-btn.pri { background: #ffffff; color: #09090b; border-color: #ffffff; }
            .sc-rpc-btn.pri:hover { background: #e4e4e7; }
            .sc-rpc-btn.on { background: #22c55e; color: #052e16; border-color: #22c55e; }
            .sc-rpc-btn.up { height: 32px; background: rgba(88,101,242,.22); border-color: rgba(120,136,255,.45); color: #dbe4ff; }
            .sc-rpc-btn.up:hover { background: rgba(88,101,242,.36); color: #fff; }
            .sc-rpc-foot {
                display: flex; align-items: center; justify-content: space-between; gap: 8px;
                padding: 12px 18px; border-top: 1px solid rgba(255,255,255,.08); background: rgba(255,255,255,.015);
            }
        `);

        let modal = null;
        const closeModal = () => { if (modal) { modal.remove(); modal = null; } };

        const openModal = () => {
            if (modal) { closeModal(); return; }
            let draft = getCfg();

            const artEl = api.ui.h("div", { class: "sc-rpc-art" }, "✦");
            const smallArtEl = api.ui.h("div", { class: "sc-rpc-small-art" });
            const artWrap = api.ui.h("div", { class: "sc-rpc-art-wrap" }, artEl, smallArtEl);
            const kickerEl = api.ui.h("div", { class: "sc-rpc-kicker" });
            const nameEl = api.ui.h("div", { class: "sc-rpc-name" });
            const detEl = api.ui.h("div", { class: "sc-rpc-line" });
            const stEl = api.ui.h("div", { class: "sc-rpc-line" });
            const tmEl = api.ui.h("div", { class: "sc-rpc-line", style: "color:#86efac;font-family:ui-monospace,Consolas,monospace;font-size:11px" });

            let syncTypeVisibility = null;
            let previewReqSeq = 0;
            const renderArtSlot = (slotEl, rawUrl, isSmall) => {
                const norm = normalizeImageUrl(rawUrl);
                if (!norm || !/^https?:\/\//i.test(norm)) {
                    slotEl.textContent = isSmall ? "" : "✦";
                    if (isSmall) slotEl.style.display = "none";
                    return;
                }
                const mySeq = ++previewReqSeq;
                const setImg = srcUrl => {
                    if (!slotEl.isConnected) return;
                    slotEl.textContent = "";
                    const img = document.createElement("img");
                    img.src = srcUrl;
                    img.onerror = () => {
                        if (isSmall) { slotEl.style.display = "none"; }
                        else { slotEl.textContent = "✦"; }
                    };
                    slotEl.append(img);
                    if (isSmall) slotEl.style.display = "block";
                };
                // 1. Use instant local data: URI or already-resolved Discord media proxy URL (always passes CSP!)
                if (previewCache.has(norm)) {
                    setImg(previewCache.get(norm));
                    return;
                }
                // 2. If already on Discord CDN, render directly
                if (/^https?:\/\/(?:cdn|media)\.discord(?:app)?\.(?:com|net)\//i.test(norm)) {
                    setImg(norm);
                    return;
                }
                // 3. Resolve through Discord's external-assets API so preview uses Discord's CSP-allowed media.discordapp.net proxy!
                const appId = /^\d{17,20}$/.test(String(draft.appId || "").trim()) ? String(draft.appId).trim() : DEFAULT_APP_ID;
                resolveAsset(appId, norm).then(mp => {
                    if (!slotEl.isConnected || mySeq !== previewReqSeq) return;
                    const proxied = mpToPreviewUrl(mp);
                    if (proxied) {
                        previewCache.set(norm, proxied);
                        setImg(proxied);
                    } else {
                        setImg(norm);
                    }
                });
            };

            const updatePreview = () => {
                const isCustom = Number(draft.type) === 4;
                const isStream = Number(draft.type) === 1;
                kickerEl.textContent = (isCustom ? "CUSTOM" : (TYPE_LABELS[draft.type] || "Playing")) + (draft.active ? " · LIVE" : " · PAUSED");
                kickerEl.style.color = isStream ? "#c084fc" : "#a1a1aa";
                const em = isCustom && draft.customEmoji ? (draft.customEmoji.trim() + " ") : "";
                nameEl.textContent = em + (expandTokens(draft.name) || (isCustom ? "Wpisz co robisz…" : "Activity Title"));
                detEl.textContent = isCustom ? "" : (expandTokens(draft.details) || "");
                detEl.style.display = detEl.textContent ? "" : "none";
                stEl.textContent = isCustom ? "" : (expandTokens(draft.state) || "");
                stEl.style.display = stEl.textContent ? "" : "none";
                tmEl.textContent = (!isCustom && draft.timer) ? "00:01 elapsed" : "";
                tmEl.style.display = (!isCustom && draft.timer) ? "" : "none";
                artWrap.style.display = isCustom ? "none" : "";
                if (!isCustom) {
                    renderArtSlot(artEl, draft.largeImg, false);
                    renderArtSlot(smallArtEl, draft.smallImg, true);
                }
                if (typeof syncTypeVisibility === "function") syncTypeVisibility();
            };

            const mkIn = (key, placeholder) => {
                const inp = api.ui.h("input", { class: "sc-rpc-in", value: String(draft[key] || ""), placeholder, spellcheck: "false" });
                inp.addEventListener("keydown", e => e.stopPropagation());
                inp.addEventListener("input", () => { draft[key] = inp.value; updatePreview(); });
                return inp;
            };

            const mkUploadBtn = (targetKey, targetInput) => {
                const b = api.ui.h("button", { type: "button", class: "sc-rpc-btn up", title: "Upload PNG, JPG, WEBP or animated GIF from your PC" }, "Upload File / GIF");
                b.addEventListener("click", async () => {
                    if (b.disabled) return;
                    b.disabled = true;
                    const orig = b.textContent;
                    b.textContent = "Uploading…";
                    const res = await pickAndUploadMedia();
                    b.disabled = false;
                    b.textContent = orig;
                    if (res && res.ok && res.url) {
                        if (res.previewDataUrl) previewCache.set(normalizeImageUrl(res.url), res.previewDataUrl);
                        draft[targetKey] = res.url;
                        targetInput.value = res.url;
                        updatePreview();
                        api.toast("Uploaded " + (res.fileName || "media") + " ✓", "#4ade80", 2200);
                        if (draft.active) {
                            saveCfg(draft);
                            pushPresence(true);
                        }
                    } else if (res && !res.canceled) {
                        api.toast(res.error || "Upload failed", res.needsRestart ? "#f0b232" : "#f23f42", res.needsRestart ? 5200 : 3200);
                    }
                });
                return b;
            };

            const typeSel = api.ui.h("select", { class: "sc-rpc-in" },
                ...Object.entries(TYPE_LABELS).map(([k, lbl]) => {
                    const o = api.ui.h("option", { value: k }, lbl);
                    if (Number(k) === Number(draft.type)) o.selected = true;
                    return o;
                }));
            typeSel.addEventListener("change", () => { draft.type = Number(typeSel.value) || 0; updatePreview(); });

            const nameIn = mkIn("name", "e.g. Skycord / co robisz…");
            const customEmojiIn = mkIn("customEmoji", "Emoji (optional, e.g. 🔥)");
            const streamUrlIn = mkIn("streamUrl", "https://twitch.tv/...");
            const detIn = mkIn("details", "Line 1 (supports {time} & {date})");
            const stIn = mkIn("state", "Line 2 (optional)");
            const lImgIn = mkIn("largeImg", "https://... image/GIF link or click Upload");
            const lUpBtn = mkUploadBtn("largeImg", lImgIn);
            const lTxtIn = mkIn("largeText", "Large image hover tooltip");
            const sImgIn = mkIn("smallImg", "https://... small icon/GIF (optional)");
            const sUpBtn = mkUploadBtn("smallImg", sImgIn);
            const sTxtIn = mkIn("smallText", "Small icon hover tooltip");
            const b1LblIn = mkIn("btn1Label", "Button 1 label (optional)");
            const b1UrlIn = mkIn("btn1Url", "https://...");
            const b2LblIn = mkIn("btn2Label", "Button 2 label (optional)");
            const b2UrlIn = mkIn("btn2Url", "https://...");
            const appIdIn = mkIn("appId", DEFAULT_APP_ID);

            const timerToggle = api.ui.toggle(!!draft.timer, v => { draft.timer = v; updatePreview(); });

            const field = (lbl, el, full) => api.ui.h("div", { class: "sc-rpc-field" + (full ? " full" : "") }, api.ui.h("label", null, lbl), el);
            const customEmojiField = field("Custom Emoji (optional)", customEmojiIn, true);
            const streamUrlField = field("Stream URL (Twitch / YouTube — uwaga: tryb Streaming w Discordzie ukrywa tytuł, timer i przyciski)", streamUrlIn, true);
            const customNote = api.ui.h("div", { style: "grid-column:1/-1;font-size:11px;color:#86efac;padding:6px 10px;border-radius:8px;background:rgba(34,197,94,.08);border:1px solid rgba(74,222,128,.22)" },
                "Tryb Custom zapisuje prawdziwy Custom Status Discorda (widoczny dla WSZYSTKICH — bez napisu Playing/Watching). Jeśli chcesz duży obrazek lub GIF na profilu, wybierz Playing / Streaming / Watching / Listening / Competing.");
            const richFields = [
                field("Details (Line 1)", detIn),
                field("State (Line 2)", stIn),
                field("Large Image / GIF", api.ui.h("div", { class: "sc-rpc-in-row" }, lImgIn, lUpBtn), true),
                field("Large Image Tooltip", lTxtIn, true),
                field("Small Corner Icon / GIF (optional)", api.ui.h("div", { class: "sc-rpc-in-row" }, sImgIn, sUpBtn), true),
                field("Small Icon Tooltip", sTxtIn, true),
                field("Button 1 Label", b1LblIn),
                field("Button 1 URL", b1UrlIn),
                field("Button 2 Label", b2LblIn),
                field("Button 2 URL", b2UrlIn),
                field("Application ID (optional)", appIdIn, true)
            ];
            const timerRowEl = api.ui.row("Show live elapsed timer (00:00 elapsed)", timerToggle);
            syncTypeVisibility = () => {
                const isCustom = Number(draft.type) === 4;
                const isStream = Number(draft.type) === 1;
                customEmojiField.style.display = isCustom ? "" : "none";
                customNote.style.display = isCustom ? "" : "none";
                streamUrlField.style.display = isStream ? "" : "none";
                for (const rf of richFields) rf.style.display = isCustom ? "none" : "";
                timerRowEl.style.display = isCustom ? "none" : "";
            };

            const presetRow = api.ui.h("div", { class: "sc-rpc-presets" },
                ...PRESETS.map(p => {
                    const b = api.ui.h("button", { type: "button", class: "sc-rpc-btn" }, p.label);
                    b.addEventListener("click", () => {
                        draft.type = p.type; draft.name = p.name; draft.details = p.details; draft.state = p.state;
                        draft.timer = p.timer; draft.clockMode = p.clockMode;
                        typeSel.value = String(p.type); nameIn.value = p.name; detIn.value = p.details; stIn.value = p.state;
                        updatePreview();
                    });
                    return b;
                }));

            const powerBtn = api.ui.h("button", { type: "button", class: "sc-rpc-btn" + (draft.active ? " on" : "") }, draft.active ? "Active · Turn OFF" : "Turn ON");
            const applyAll = async (resetTimer, notifyErr) => {
                if (resetTimer) startedAt = Date.now();
                saveCfg(draft);
                syncClockTimer();
                await pushPresence(!!notifyErr);
                powerBtn.className = "sc-rpc-btn" + (draft.active ? " on" : "");
                powerBtn.textContent = draft.active ? "Active · Turn OFF" : "Turn ON";
                updatePreview();
            };
            powerBtn.addEventListener("click", async () => {
                draft.active = !draft.active;
                await applyAll(draft.active, draft.active);
                api.toast(draft.active ? "Custom Rich Presence is LIVE!" : "Custom Rich Presence paused", draft.active ? "#4ade80" : "#a1a1aa", 1800);
            });

            const saveBtn = api.ui.h("button", { type: "button", class: "sc-rpc-btn pri" }, "Save & Broadcast");
            saveBtn.addEventListener("click", async () => {
                saveBtn.disabled = true;
                saveBtn.textContent = "Applying…";
                draft.active = true;
                await applyAll(true, true);
                saveBtn.disabled = false;
                saveBtn.textContent = "Save & Broadcast";
                api.toast("Rich Presence updated!", "#4ade80", 1800);
            });

            const closeBtn = api.ui.h("button", { type: "button", class: "sc-rpc-btn" }, "Close");
            closeBtn.addEventListener("click", closeModal);

            const card = api.ui.h("div", { class: "sc-rpc-card" },
                artWrap,
                api.ui.h("div", { class: "sc-rpc-meta" }, kickerEl, nameEl, detEl, stEl, tmEl));

            const box = api.ui.h("div", { class: "sc-rpc-box", role: "dialog", "aria-label": "Custom Rich Presence Studio" },
                api.ui.h("div", { class: "sc-rpc-head" },
                    api.ui.h("h3", null, "Custom Rich Presence Studio"),
                    api.ui.h("div", { style: "display:flex;gap:6px" }, powerBtn, closeBtn)),
                api.ui.h("div", { class: "sc-rpc-body" },
                    card,
                    presetRow,
                    api.ui.h("div", { class: "sc-rpc-grid" },
                        field("Activity Type", typeSel),
                        field("Title / Co robisz", nameIn),
                        customEmojiField,
                        customNote,
                        streamUrlField,
                        ...richFields),
                    timerRowEl),
                api.ui.h("div", { class: "sc-rpc-foot" },
                    api.ui.h("span", { style: "font-size:11px;color:#71717a" }, "Tip: Click RPC in the top bar anytime to toggle ON/OFF (right-click for Studio)"),
                    saveBtn));

            modal = api.ui.h("div", { class: "sc-rpc-bg" }, box);
            modal.addEventListener("mousedown", e => { if (e.target === modal) closeModal(); });
            document.body.append(modal);
            updatePreview();
        };

        api.on(window, "keydown", e => {
            if (e.repeat) return;
            if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "r") {
                e.preventDefault(); e.stopPropagation();
                openModal();
            } else if (e.key === "Escape" && modal) {
                e.preventDefault(); e.stopPropagation();
                closeModal();
            }
        }, true);

        mountTopbarBtn();
        api.dom.observe(() => { try { mountTopbarBtn(); } catch { } }, { throttle: 900 });

        this.__openModal = openModal;
        this.__toggleRpc = toggleRpcQuick;
        api.cleanup(() => {
            stopped = true;
            this.__openModal = null;
            this.__toggleRpc = null;
            if (clockIv) { clearInterval(clockIv); clockIv = 0; }
            for (const p of pendingUploads.values()) { clearTimeout(p.ackTimer); clearTimeout(p.timeout); }
            pendingUploads.clear();
            if (topbarBtn) { topbarBtn.remove(); topbarBtn = null; }
            closeModal();
            clearPresence();
        });
        return true;
    },

    options(api) {
        const self = this;
        const btn = api.ui.h("button", { type: "button", class: "fc-btn" }, "Open Rich Presence Studio (Alt+Shift+R)");
        btn.addEventListener("click", () => {
            if (self.__openModal) self.__openModal();
            else api.toast("Enable Custom Rich Presence Studio first", "#e8c478", 1800);
        });
        const cfg = api.settings.get("rpc", {}) || {};
        return [
            api.ui.note("Broadcast custom Playing / Listening / Watching / Competing activities with working image & GIF links or local file uploads."),
            api.ui.row("Show 1-click RPC toggle in top bar", "Places a compact ● RPC pill next to the Skycord icon in Discord's top bar (left-click: ON/OFF, right-click: Studio).",
                api.ui.toggle(api.settings.get("showTopbarBtn", true) !== false, v => api.settings.set("showTopbarBtn", v))),
            api.ui.row("Status: " + (cfg.active ? "LIVE (" + (cfg.name || "Active") + ")" : "Paused"), btn)
        ];
    }
});
