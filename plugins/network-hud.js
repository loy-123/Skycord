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
    webpack: false,

    start(api) {
        api.addStyle(`
            #sc-tel-hud {
                position: fixed; z-index: 99940; display: flex; align-items: center; gap: 10px;
                padding: 6px 11px; border-radius: 10px; cursor: grab; user-select: none;
                background: rgba(10, 10, 14, .88); border: 1px solid rgba(255, 255, 255, .14);
                box-shadow: 0 10px 28px rgba(0, 0, 0, .55); color: #f4f4f5;
                font: 600 11px ui-monospace, "Cascadia Mono", Consolas, monospace;
                transition: border-color .15s, opacity .15s;
            }
            #sc-tel-hud:hover { border-color: rgba(255, 255, 255, .32); }
            #sc-tel-hud:active { cursor: grabbing; }
            #sc-tel-hud .t-dot { width: 6px; height: 6px; border-radius: 50%; background: #4ade80; flex: none; }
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
        const savedX = Number(api.settings.get("x", 18));
        const savedY = Number(api.settings.get("y", 48));
        hud.style.right = Number.isFinite(savedX) ? savedX + "px" : "18px";
        hud.style.top = Number.isFinite(savedY) ? savedY + "px" : "48px";

        const dotEl = api.ui.h("i", { class: "t-dot" });
        const fpsVal = api.ui.h("b", null, "--");
        const pingVal = api.ui.h("b", null, "--");
        const ramVal = api.ui.h("b", null, "--");
        const ramWrap = api.ui.h("span", { class: "t-kv" }, ramVal, api.ui.h("em", null, "MB"));
        const sep2 = api.ui.h("i", { class: "t-sep" });

        hud.append(
            dotEl,
            api.ui.h("span", { class: "t-kv" }, fpsVal, api.ui.h("em", null, "FPS")),
            api.ui.h("i", { class: "t-sep" }),
            api.ui.h("span", { class: "t-kv" }, pingVal, api.ui.h("em", null, "MS")),
            sep2,
            ramWrap
        );
        document.body.append(hud);

        let compact = !!api.settings.get("compact", false);
        const applyCompact = () => {
            ramWrap.style.display = compact ? "none" : "";
            sep2.style.display = compact ? "none" : "";
        };
        applyCompact();

        hud.addEventListener("dblclick", () => {
            compact = !compact;
            api.settings.set("compact", compact);
            applyCompact();
        });

        // Smooth drag
        let dragging = false, sx = 0, sy = 0, sr = 0, st = 0;
        hud.addEventListener("mousedown", e => {
            if (e.button !== 0) return;
            dragging = true;
            sx = e.clientX; sy = e.clientY;
            sr = parseFloat(hud.style.right) || 18;
            st = parseFloat(hud.style.top) || 48;
            e.preventDefault();
        });
        api.on(window, "mousemove", e => {
            if (!dragging) return;
            const nr = Math.max(8, Math.min(window.innerWidth - 140, sr - (e.clientX - sx)));
            const nt = Math.max(8, Math.min(window.innerHeight - 40, st + (e.clientY - sy)));
            hud.style.right = Math.round(nr) + "px";
            hud.style.top = Math.round(nt) + "px";
        }, { passive: true });
        api.on(window, "mouseup", () => {
            if (!dragging) return;
            dragging = false;
            api.settings.set("x", Math.round(parseFloat(hud.style.right) || 18));
            api.settings.set("y", Math.round(parseFloat(hud.style.top) || 48));
        });

        // Ultra-lightweight FPS counter (pauses completely when document.hidden)
        let frames = 0, lastFpsAt = performance.now(), curFps = 60, raf = 0;
        const step = now => {
            raf = 0;
            if (document.hidden) return;
            frames++;
            if (now - lastFpsAt >= 1000) {
                curFps = Math.min(240, Math.round((frames * 1000) / Math.max(1, now - lastFpsAt)));
                frames = 0;
                lastFpsAt = now;
            }
            raf = requestAnimationFrame(step);
        };
        const wake = () => { if (!document.hidden && !raf) { frames = 0; lastFpsAt = performance.now(); raf = requestAnimationFrame(step); } };
        api.on(document, "visibilitychange", () => { if (!document.hidden) wake(); else if (raf) { cancelAnimationFrame(raf); raf = 0; } });
        wake();

        const getPing = () => {
            try {
                const rtc = api.stores.get("RTCConnectionStore");
                if (rtc && typeof rtc.getLastPing === "function") {
                    const p = rtc.getLastPing();
                    if (typeof p === "number" && p > 0) return Math.round(p);
                }
                const gs = api.stores.get("GatewayConnectionStore");
                const sock = gs && gs.getSocket && gs.getSocket();
                if (sock && typeof sock.ping === "number" && sock.ping > 0) return Math.round(sock.ping);
            } catch { }
            return null;
        };

        const getRamMb = () => {
            try {
                if (performance && performance.memory && performance.memory.usedJSHeapSize) {
                    return Math.round(performance.memory.usedJSHeapSize / (1024 * 1024));
                }
                if (window.__skycordInfo && window.__skycordInfo.metrics && window.__skycordInfo.metrics.ramUsedMb) {
                    return window.__skycordInfo.metrics.ramUsedMb;
                }
            } catch { }
            return null;
        };

        const update = () => {
            if (document.hidden) return;
            fpsVal.textContent = String(curFps);
            const ping = getPing();
            pingVal.textContent = ping != null ? String(ping) : "OK";
            const ram = getRamMb();
            ramVal.textContent = ram != null ? String(ram) : "--";
            dotEl.className = "t-dot" + (curFps < 30 || (ping != null && ping > 180) ? " bad" : curFps < 50 || (ping != null && ping > 95) ? " mid" : "");
        };
        const iv = setInterval(update, 1000);
        update();

        api.cleanup(() => {
            clearInterval(iv);
            if (raf) cancelAnimationFrame(raf);
            hud.remove();
        });
    },

    options(api) {
        return [
            api.ui.note("Drag the Telemetry HUD anywhere on screen. Double-click it to switch between full (FPS · Ping · RAM) and compact (FPS · Ping) views."),
            api.ui.row("Compact mode (hide RAM)", api.ui.toggle(!!api.settings.get("compact", false), v => api.settings.set("compact", v)))
        ];
    }
});
