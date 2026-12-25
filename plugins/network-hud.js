// Live Telemetry HUD: sleek draggable monochrome OneClient-style overlay showing live UI FPS,
// Discord Gateway Ping, and RAM usage — ultra-lightweight (~0% CPU, pauses when hidden).
window.Skycord.definePlugin({
    id: "network-hud",
    name: "Live Telemetry HUD",
    description: "Draggable monochrome OneClient mini-HUD showing real-time UI FPS, Discord Gateway Ping, and live RAM usage.",
    author: "Skycord",
    version: "1.0.0",
    category: "Tools",
    enabledByDefault: false,
    webpack: true,

    start(api) {
        api.addStyle(`
            #sc-tel-hud {
                position: fixed; z-index: 99940; display: flex; align-items: center; gap: 10px;
                padding: 6px 11px; border-radius: 10px; cursor: grab; user-select: none;
                background: rgba(10, 10, 14, .88); border: 1px solid rgba(255, 255, 255, .14);
                box-shadow: 0 10px 28px rgba(0, 0, 0, .55); color: #f4f4f5;
                font: 600 11px ui-monospace, "Cascadia Mono", Consolas, monospace;
                contain: layout style paint; transform: translateZ(0);
            }
            #sc-tel-hud:hover { border-color: rgba(255, 255, 255, .32); }
            #sc-tel-hud:active { cursor: grabbing; }
            #sc-tel-hud .t-dot { width: 6px; height: 6px; border-radius: 50%; background: #4ade80; flex: none; will-change: opacity; animation: sc-tel-keepalive 4s linear infinite alternate; }
            @keyframes sc-tel-keepalive { from { opacity: .94; } to { opacity: 1; } }
            #sc-tel-hud .t-dot.mid { background: #facc15; }
            #sc-tel-hud .t-dot.bad { background: #f25f66; }
            #sc-tel-hud .t-kv { display: inline-flex; align-items: baseline; gap: 4px; }
            #sc-tel-hud .t-kv em { font-style: normal; color: #71717a; font-size: 9.5px; letter-spacing: .04em; }
            #sc-tel-hud .t-kv b { color: #ffffff; font-weight: 700; }
            #sc-tel-hud .t-sep { width: 1px; height: 11px; background: rgba(255, 255, 255, .12); }
        `);

        const hud = document.createElement("div");
        hud.id = "sc-tel-hud";
        hud.title = "Drag to move · Double-click to toggle compact mode";
        const clampPos = (x, y) => {
            const r = Math.max(8, Math.min(Math.max(8, window.innerWidth - 140), Number.isFinite(x) ? x : 18));
            const t = Math.max(8, Math.min(Math.max(8, window.innerHeight - 40), Number.isFinite(y) ? y : 48));
            hud.style.right = Math.round(r) + "px";
            hud.style.top = Math.round(t) + "px";
        };
        clampPos(Number(api.settings.get("x", 18)), Number(api.settings.get("y", 48)));

        const dotEl = api.ui.h("i", { class: "t-dot" });
        const fpsVal = api.ui.h("b", null, "--");
        const pingVal = api.ui.h("b", null, "--");
        const pingUnit = api.ui.h("em", null, "MS");
        const ramVal = api.ui.h("b", null, "--");
        const ramWrap = api.ui.h("span", { class: "t-kv" }, ramVal, api.ui.h("em", null, "MB"));
        const sep2 = api.ui.h("i", { class: "t-sep" });

        hud.append(
            dotEl,
            api.ui.h("span", { class: "t-kv" }, fpsVal, api.ui.h("em", null, "FPS")),
            api.ui.h("i", { class: "t-sep" }),
            api.ui.h("span", { class: "t-kv" }, pingVal, pingUnit),
            sep2,
            ramWrap
        );
        document.body.append(hud);

        const applyCompact = () => {
            const compact = !!api.settings.get("compact", false);
            ramWrap.style.display = compact ? "none" : "";
            sep2.style.display = compact ? "none" : "";
        };
        applyCompact();
        this.__refresh = applyCompact;

        hud.addEventListener("dblclick", () => {
            api.settings.set("compact", !api.settings.get("compact", false));
            applyCompact();
        });

        // Smooth drag (mousemove/mouseup attached ONLY during active drag -> 0 idle overhead)
        let dragging = false, sx = 0, sy = 0, sr = 0, st = 0;
        const onHudMove = e => {
            if (!dragging) return;
            clampPos(sr - (e.clientX - sx), st + (e.clientY - sy));
        };
        const endDrag = () => {
            if (!dragging) return;
            dragging = false;
            window.removeEventListener("mousemove", onHudMove);
            window.removeEventListener("mouseup", endDrag);
            window.removeEventListener("blur", endDrag);
            api.settings.set("x", Math.round(parseFloat(hud.style.right) || 18));
            api.settings.set("y", Math.round(parseFloat(hud.style.top) || 48));
        };
        hud.addEventListener("mousedown", e => {
            if (e.button !== 0) return;
            dragging = true;
            sx = e.clientX; sy = e.clientY;
            sr = parseFloat(hud.style.right) || 18;
            st = parseFloat(hud.style.top) || 48;
            window.addEventListener("mousemove", onHudMove, { passive: true });
            window.addEventListener("mouseup", endDrag);
            window.addEventListener("blur", endDrag);
            e.preventDefault();
        });
        api.on(window, "resize", () => clampPos(parseFloat(hud.style.right) || 18, parseFloat(hud.style.top) || 48), { passive: true });

        // Ultra-lightweight FPS counter with configurable ceiling (default 360 FPS) & live dot sync
        const getCap = () => {
            const c = Number(api.settings.get("fpsCap", 360));
            return Number.isFinite(c) && c > 0 ? c : 0;
        };
        let frames = 0, lastFpsAt = performance.now(), curFps = 0, raf = 0, lastFpsStr = "";
        let lastDotCls = "t-dot", lastRamStr = "", lastPingStr = "", lastPingVal = null;
        const syncDot = () => {
            const cls = "t-dot" + ((curFps > 0 && curFps < 60) || (lastPingVal != null && lastPingVal > 180)
                ? " bad"
                : (curFps > 0 && curFps < 144) || (lastPingVal != null && lastPingVal > 95) ? " mid" : "");
            if (cls !== lastDotCls) { lastDotCls = cls; dotEl.className = cls; }
        };
        const step = now => {
            raf = 0;
            if (document.hidden) return;
            frames++;
            const dt = now - lastFpsAt;
            if (dt >= 500) {
                const raw = Math.round((frames * 1000) / Math.max(1, dt));
                const cap = getCap();
                curFps = cap > 0 ? Math.min(cap, raw) : raw;
                frames = 0;
                lastFpsAt = now;
                const s = String(curFps);
                if (s !== lastFpsStr) { lastFpsStr = s; fpsVal.textContent = s; }
                syncDot();
            }
            raf = requestAnimationFrame(step);
        };
        const wake = () => { if (!document.hidden && !raf) { frames = 0; lastFpsAt = performance.now(); raf = requestAnimationFrame(step); } };
        api.on(document, "visibilitychange", () => { if (!document.hidden) wake(); else if (raf) { cancelAnimationFrame(raf); raf = 0; } });
        wake();

        // Cache Discord store lookups so we never rescan webpack every second
        let rtcStore = null, gwStore = null, lastLookupAt = 0;
        const resolveStores = () => {
            if (rtcStore && gwStore) return;
            const now = Date.now();
            if (now - lastLookupAt < 15000) return;
            lastLookupAt = now;
            try { if (!rtcStore) rtcStore = api.stores.get("RTCConnectionStore"); } catch { }
            try { if (!gwStore) gwStore = api.stores.get("GatewayConnectionStore"); } catch { }
        };
        resolveStores();

        const getPing = () => {
            resolveStores();
            try {
                if (rtcStore) {
                    if (typeof rtcStore.getLastPing === "function") {
                        const p = rtcStore.getLastPing();
                        if (typeof p === "number" && p > 0) return Math.round(p);
                    }
                    if (typeof rtcStore.getAveragePing === "function") {
                        const p = rtcStore.getAveragePing();
                        if (typeof p === "number" && p > 0) return Math.round(p);
                    }
                }
                const sock = gwStore && gwStore.getSocket && gwStore.getSocket();
                if (sock) {
                    for (const k of ["ping", "rtt", "lastPing", "heartbeatLatency"]) {
                        if (typeof sock[k] === "number" && sock[k] > 0 && sock[k] < 10000) return Math.round(sock[k]);
                    }
                    const ack = Number(sock.lastHeartbeatAckTime || sock.heartbeatAckTime || 0);
                    const sent = Number(sock.lastHeartbeatTime || sock.heartbeatSendTime || 0);
                    if (ack > sent && ack - sent < 10000) return Math.round(ack - sent);
                }
                // Passive zero-request fallback: read latest Discord API ResourceTiming RTT
                if (performance && typeof performance.getEntriesByType === "function") {
                    const entries = performance.getEntriesByType("resource");
                    for (let i = entries.length - 1; i >= Math.max(0, entries.length - 40); i--) {
                        const e = entries[i];
                        if (e && e.name && e.name.includes("discord.com/api/") && e.responseStart > e.requestStart) {
                            const rtt = Math.round(e.responseStart - e.requestStart);
                            if (rtt > 0 && rtt < 5000) return rtt;
                        }
                    }
                }
            } catch { }
            return null;
        };

        const getRamMb = () => {
            try {
                if (performance && performance.memory && performance.memory.usedJSHeapSize) {
                    return Math.round(performance.memory.usedJSHeapSize / (1024 * 1024));
                }
            } catch { }
            return null;
        };

        const update = () => {
            if (document.hidden) return;
            const fs = curFps > 0 ? String(curFps) : "--";
            if (fs !== lastFpsStr) { lastFpsStr = fs; fpsVal.textContent = fs; }
            const ping = getPing();
            lastPingVal = ping;
            const ps = ping != null ? String(ping) : "--";
            if (ps !== lastPingStr) {
                lastPingStr = ps;
                pingVal.textContent = ps;
                pingUnit.style.display = ping != null ? "" : "none";
            }
            const ram = getRamMb();
            const rs = ram != null ? String(ram) : "--";
            if (rs !== lastRamStr) { lastRamStr = rs; ramVal.textContent = rs; }
            syncDot();
        };
        const iv = setInterval(update, 2000);
        update();

        api.cleanup(() => {
            endDrag();
            clearInterval(iv);
            if (raf) cancelAnimationFrame(raf);
            this.__refresh = null;
            hud.remove();
        });
    },

    options(api) {
        return [
            api.ui.note("Drag the Telemetry HUD anywhere on screen. Double-click it to switch between full (FPS · Ping · RAM) and compact (FPS · Ping) views."),
            api.ui.row("FPS cap", api.ui.select([
                ["360", "360 FPS (Recommended)"],
                ["240", "240 FPS"],
                ["500", "500 FPS"],
                ["0", "Uncapped"]
            ], String(api.settings.get("fpsCap", 360)), v => api.settings.set("fpsCap", Number(v)))),
            api.ui.row("Compact mode (hide RAM)", api.ui.toggle(!!api.settings.get("compact", false), v => { api.settings.set("compact", v); if (this.__refresh) this.__refresh(); }))
        ];
    }
});
