// Custom Rich Presence Studio: craft and broadcast a custom Discord activity (Playing / Listening / Watching / Competing)
// using Discord's native LOCAL_ACTIVITY_UPDATE dispatch — with custom details, images, buttons, elapsed timer & presets (Alt+Shift+R).
window.Skycord.definePlugin({
    id: "rich-presence",
    name: "Custom Rich Presence Studio",
    description: "Create custom Playing / Listening / Watching / Competing Discord activities with images, buttons, live timers & presets (Alt+Shift+R).",
    author: "Skycord",
    version: "1.0.0",
    category: "Look",
    enabledByDefault: true,
    webpack: true,

    start(api) {
        const DEFAULT_APP_ID = "1211781489931452447";
        const TYPE_LABELS = { 0: "Playing", 2: "Listening to", 3: "Watching", 5: "Competing in" };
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

        let startedAt = Date.now();
        let clockIv = 0;
        const assetCache = new Map();

        const resolveAsset = async (appId, input) => {
            const s = String(input || "").trim();
            if (!s) return undefined;
            if (!/^https?:\/\//i.test(s)) return s; // Already a Discord asset key or mp: URI
            const ck = appId + "|" + s;
            if (assetCache.has(ck)) return assetCache.get(ck);
            try {
                const mod = api.webpack.findByProps(["fetchAssetIds"], "fetchAssetIds");
                if (mod && typeof mod.fetchAssetIds === "function") {
                    const ids = await mod.fetchAssetIds(appId, [s]);
                    if (Array.isArray(ids) && ids[0]) {
                        assetCache.set(ck, ids[0]);
                        return ids[0];
                    }
                }
            } catch { }
            // Fallback mp:external form if Discord's helper isn't present
            const stripped = s.replace(/^https?:\/\//i, "");
            return "mp:external/skycord/https/" + stripped;
        };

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
        };

        const pushPresence = async () => {
            const cfg = getCfg();
            if (!cfg.active || !String(cfg.name || "").trim()) {
                clearPresence();
                return;
            }
            const appId = /^\d{17,20}$/.test(String(cfg.appId || "").trim()) ? String(cfg.appId).trim() : DEFAULT_APP_ID;
            const act = {
                application_id: appId,
                name: expandTokens(cfg.name).slice(0, 128),
                type: [0, 2, 3, 5].includes(Number(cfg.type)) ? Number(cfg.type) : 0
            };
            const det = expandTokens(cfg.details).trim();
            const st = expandTokens(cfg.state).trim();
            if (det) act.details = det.slice(0, 128);
            if (st) act.state = st.slice(0, 128);
            if (cfg.timer) act.timestamps = { start: startedAt };

            const [lImg, sImg] = await Promise.all([
                resolveAsset(appId, cfg.largeImg),
                resolveAsset(appId, cfg.smallImg)
            ]);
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
        };

        const syncClockTimer = () => {
            if (clockIv) { clearInterval(clockIv); clockIv = 0; }
            const cfg = getCfg();
            const hasTokens = cfg.active && (cfg.clockMode || /\{(?:time|date)\}/i.test((cfg.name || "") + (cfg.details || "") + (cfg.state || "")));
            if (hasTokens) {
                clockIv = setInterval(() => {
                    if (!document.hidden) pushPresence();
                }, 30000);
            }
        };

        // Re-apply automatically if Discord reconnects gateway
        api.flux.subscribe("CONNECTION_OPEN", () => { if (getCfg().active) pushPresence(); });
        if (getCfg().active) {
            pushPresence();
            syncClockTimer();
        }

        // ---------- Styles & Studio Modal ----------
        api.addStyle(`
            .sc-rpc-bg {
                position: fixed; inset: 0; z-index: 100066; background: rgba(5,5,8,.76);
                display: flex; align-items: center; justify-content: center; padding: 18px;
                animation: sc-rpc-in .15s cubic-bezier(.22,1,.36,1) both;
            }
            @keyframes sc-rpc-in { from { opacity: 0; } to { opacity: 1; } }
            .sc-rpc-box {
                width: min(560px, calc(100vw - 32px)); max-height: min(680px, 86vh);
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
            .sc-rpc-body { flex: 1; overflow-y: auto; padding: 14px 18px 18px; display: flex; flex-direction: column; gap: 11px; }
            .sc-rpc-card {
                display: flex; align-items: center; gap: 12px; padding: 12px 14px; border-radius: 12px;
                background: linear-gradient(135deg, rgba(255,255,255,.06), rgba(255,255,255,.02));
                border: 1px solid rgba(255,255,255,.11);
            }
            .sc-rpc-art {
                width: 60px; height: 60px; border-radius: 10px; flex: none; overflow: hidden;
                background: #18181f; border: 1px solid rgba(255,255,255,.1);
                display: flex; align-items: center; justify-content: center; font-size: 24px; color: #71717a;
            }
            .sc-rpc-art img { width: 100%; height: 100%; object-fit: cover; display: block; }
            .sc-rpc-meta { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 2px; }
            .sc-rpc-kicker { font: 700 10px ui-monospace, Consolas, monospace; text-transform: uppercase; letter-spacing: .07em; color: #a1a1aa; }
            .sc-rpc-name { font: 700 14px "gg sans", "Inter", system-ui, sans-serif; color: #fff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
            .sc-rpc-line { font-size: 12px; color: #d4d4d8; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
            .sc-rpc-presets { display: flex; gap: 6px; flex-wrap: wrap; }
            .sc-rpc-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
            .sc-rpc-field { display: flex; flex-direction: column; gap: 4px; }
            .sc-rpc-field.full { grid-column: 1 / -1; }
            .sc-rpc-field label { font-size: 11px; font-weight: 600; color: #a1a1aa; }
            .sc-rpc-in {
                height: 32px; padding: 0 10px; border-radius: 8px;
                background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.11); color: #fff;
                font: 500 12.5px "gg sans", "Inter", system-ui, sans-serif; outline: none; width: 100%; box-sizing: border-box;
            }
            .sc-rpc-in:focus { border-color: rgba(255,255,255,.6); }
            .sc-rpc-in option { background: #121218; color: #fff; }
            .sc-rpc-btn {
                all: unset; box-sizing: border-box; height: 30px; padding: 0 12px; border-radius: 8px; cursor: pointer;
                font: 700 11.5px "gg sans", "Inter", system-ui, sans-serif; color: #e4e4e7;
                background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.12);
                display: inline-flex; align-items: center; justify-content: center;
            }
            .sc-rpc-btn:hover { background: rgba(255,255,255,.14); color: #fff; }
            .sc-rpc-btn.pri { background: #ffffff; color: #09090b; border-color: #ffffff; }
            .sc-rpc-btn.pri:hover { background: #e4e4e7; }
            .sc-rpc-btn.on { background: #22c55e; color: #052e16; border-color: #22c55e; }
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
            const kickerEl = api.ui.h("div", { class: "sc-rpc-kicker" });
            const nameEl = api.ui.h("div", { class: "sc-rpc-name" });
            const detEl = api.ui.h("div", { class: "sc-rpc-line" });
            const stEl = api.ui.h("div", { class: "sc-rpc-line" });
            const tmEl = api.ui.h("div", { class: "sc-rpc-line", style: "color:#86efac;font-family:ui-monospace,Consolas,monospace;font-size:11px" });

            const updatePreview = () => {
                kickerEl.textContent = (TYPE_LABELS[draft.type] || "Playing") + (draft.active ? " · LIVE" : " · PAUSED");
                nameEl.textContent = expandTokens(draft.name) || "Activity Title";
                detEl.textContent = expandTokens(draft.details) || "";
                detEl.style.display = detEl.textContent ? "" : "none";
                stEl.textContent = expandTokens(draft.state) || "";
                stEl.style.display = stEl.textContent ? "" : "none";
                tmEl.textContent = draft.timer ? "00:01 elapsed" : "";
                tmEl.style.display = draft.timer ? "" : "none";
                artEl.textContent = "";
                if (draft.largeImg && /^https?:\/\//i.test(draft.largeImg)) {
                    const img = document.createElement("img");
                    img.src = draft.largeImg;
                    img.onerror = () => { artEl.textContent = "✦"; };
                    artEl.append(img);
                } else {
                    artEl.textContent = "✦";
                }
            };

            const mkIn = (key, placeholder) => {
                const inp = api.ui.h("input", { class: "sc-rpc-in", value: String(draft[key] || ""), placeholder, spellcheck: "false" });
                inp.addEventListener("keydown", e => e.stopPropagation());
                inp.addEventListener("input", () => { draft[key] = inp.value; updatePreview(); });
                return inp;
            };

            const typeSel = api.ui.h("select", { class: "sc-rpc-in" },
                ...Object.entries(TYPE_LABELS).map(([k, lbl]) => {
                    const o = api.ui.h("option", { value: k }, lbl);
                    if (Number(k) === Number(draft.type)) o.selected = true;
                    return o;
                }));
            typeSel.addEventListener("change", () => { draft.type = Number(typeSel.value) || 0; updatePreview(); });

            const nameIn = mkIn("name", "e.g. Skycord / Valorant / Spotify");
            const detIn = mkIn("details", "Line 1 (supports {time} & {date})");
            const stIn = mkIn("state", "Line 2 (optional)");
            const lImgIn = mkIn("largeImg", "https://... image URL (optional)");
            const lTxtIn = mkIn("largeText", "Hover tooltip text");
            const b1LblIn = mkIn("btn1Label", "Button 1 label (optional)");
            const b1UrlIn = mkIn("btn1Url", "https://...");
            const b2LblIn = mkIn("btn2Label", "Button 2 label (optional)");
            const b2UrlIn = mkIn("btn2Url", "https://...");
            const appIdIn = mkIn("appId", DEFAULT_APP_ID);

            const timerToggle = api.ui.toggle(!!draft.timer, v => { draft.timer = v; updatePreview(); });

            const field = (lbl, el, full) => api.ui.h("div", { class: "sc-rpc-field" + (full ? " full" : "") }, api.ui.h("label", null, lbl), el);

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
            const applyAll = (resetTimer) => {
                if (resetTimer) startedAt = Date.now();
                saveCfg(draft);
                syncClockTimer();
                pushPresence();
                powerBtn.className = "sc-rpc-btn" + (draft.active ? " on" : "");
                powerBtn.textContent = draft.active ? "Active · Turn OFF" : "Turn ON";
                updatePreview();
            };
            powerBtn.addEventListener("click", () => {
                draft.active = !draft.active;
                applyAll(draft.active);
                api.toast(draft.active ? "Custom Rich Presence is LIVE!" : "Custom Rich Presence paused", draft.active ? "#4ade80" : "#a1a1aa", 1800);
            });

            const saveBtn = api.ui.h("button", { type: "button", class: "sc-rpc-btn pri" }, "Save & Broadcast");
            saveBtn.addEventListener("click", () => {
                draft.active = true;
                applyAll(true);
                api.toast("Rich Presence updated!", "#4ade80", 1800);
            });

            const closeBtn = api.ui.h("button", { type: "button", class: "sc-rpc-btn" }, "Close");
            closeBtn.addEventListener("click", closeModal);

            const card = api.ui.h("div", { class: "sc-rpc-card" },
                artEl,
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
                        field("Title / Name", nameIn),
                        field("Details (Line 1)", detIn),
                        field("State (Line 2)", stIn),
                        field("Large Image URL", lImgIn),
                        field("Image Tooltip", lTxtIn),
                        field("Button 1 Label", b1LblIn),
                        field("Button 1 URL", b1UrlIn),
                        field("Button 2 Label", b2LblIn),
                        field("Button 2 URL", b2UrlIn),
                        field("Application ID (optional)", appIdIn, true)),
                    api.ui.row("Show live elapsed timer (00:00 elapsed)", timerToggle)),
                api.ui.h("div", { class: "sc-rpc-foot" },
                    api.ui.h("span", { style: "font-size:11px;color:#71717a" }, "Tip: Use {time} or {date} for auto-updating live status"),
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

        this.__openModal = openModal;
        api.cleanup(() => {
            this.__openModal = null;
            if (clockIv) { clearInterval(clockIv); clockIv = 0; }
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
            api.ui.note("Broadcast custom Playing / Listening / Watching / Competing activities directly on your Discord profile with no external app."),
            api.ui.row("Status: " + (cfg.active ? "LIVE (" + (cfg.name || "Active") + ")" : "Paused"), btn)
        ];
    }
});
