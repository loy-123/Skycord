// Call Timer: shows how long you've been connected to the current voice call inside a clean
// borderless bar docked right above the Voice Connected panel (never blocking top bars or lights).
window.Skycord.definePlugin({
    id: "call-timer",
    name: "Call Timer",
    description: "Shows how long you've been in the current voice call, cleanly docked inside the Voice panel.",
    author: "Skycord",
    version: "2.1.0",
    category: "Tools",
    enabledByDefault: false,
    webpack: true,

    start(api) {
        const sel = api.stores && api.stores.get("SelectedChannelStore");
        const getVoiceId = () => {
            try {
                if (sel && typeof sel.getVoiceChannelId === "function") return sel.getVoiceChannelId() || null;
            } catch { }
            return document.querySelector('[class*="rtcConnectionStatus"], [aria-label="Disconnect"], button[aria-label*="Disconnect"], button[aria-label*="Rozłącz" i]') ? "dom" : null;
        };

        api.addStyle(`
        #skycord-calltimer{display:none;margin:4px 8px 0;padding:0;pointer-events:none;user-select:none}
        #skycord-calltimer .bc-ct-pill{
            display:flex;align-items:center;justify-content:space-between;gap:8px;
            padding:5px 10px;border-radius:8px;border:none;outline:none;box-shadow:none;
            background:color-mix(in srgb,var(--status-positive,#67d691) 8%,rgba(255,255,255,.025));
            color:var(--status-positive,var(--text-positive,#67d691));
            font-family:var(--font-primary,"BC Mono","JetBrains Mono",ui-monospace,monospace);
            font-size:11.5px;font-weight:600;line-height:15px;font-variant-numeric:tabular-nums
        }
        #skycord-calltimer .bc-ct-left{display:flex;align-items:center;gap:7px;min-width:0}
        #skycord-calltimer .bc-ct-dot{width:6px;height:6px;border-radius:50%;flex:none;background:currentColor;opacity:.92}
        #skycord-calltimer .bc-ct-time{letter-spacing:.02em;color:var(--header-primary,#f1f6ff);opacity:.9}
        #skycord-calltimer.bc-ct-float{position:fixed;left:8px;bottom:14px;z-index:120;margin:0;width:232px}
        #skycord-calltimer.bc-ct-float .bc-ct-pill{background:var(--background-surface-high,var(--background-floating,#101722));box-shadow:0 6px 20px rgba(0,0,0,.4)}
        `);

        const { h } = api.ui;
        const dot = h("i", { class: "bc-ct-dot" });
        const txt = h("span", null, "In call");
        const time = h("span", { class: "bc-ct-time" }, "00:00");
        const pill = h("div", { class: "bc-ct-pill" }, h("div", { class: "bc-ct-left" }, dot, txt), time);
        const el = h("div", { id: "skycord-calltimer" }, pill);

        let start = 0;
        let curChannel = null;
        let lastTime = "";

        const findPanelsAndVoice = () => {
            const panels = [...document.querySelectorAll('section[class*="panels"], section[aria-label="User status and settings"], [aria-label*="User area"]')]
                .find(n => !n.closest("#skycord-panel") && !n.closest('[role="dialog"],[aria-modal="true"]'));
            if (!panels) return { panels: null, voiceRow: null };
            const rtc = panels.querySelector('[class*="rtcConnectionStatus"], [aria-label="Disconnect"], button[aria-label*="Disconnect"], button[aria-label*="Rozłącz" i]');
            let voiceRow = rtc;
            while (voiceRow && voiceRow.parentElement !== panels) voiceRow = voiceRow.parentElement;
            if (!voiceRow) voiceRow = [...panels.children].find(c => c !== el && !c.classList?.contains("bsp-card")) || null;
            return { panels, voiceRow };
        };

        const mount = () => {
            if (!start) return;
            if (el.isConnected && el.parentElement && el.parentElement.matches && el.parentElement.matches('[class*="panels_"]') && el.style.display === "block") {
                return;
            }
            const { panels, voiceRow } = findPanelsAndVoice();
            if (panels) {
                el.classList.remove("bc-ct-float");
                if (voiceRow && (el.parentElement !== panels || el.nextElementSibling !== voiceRow)) {
                    panels.insertBefore(el, voiceRow);
                } else if (!voiceRow && el.parentElement !== panels) {
                    panels.append(el);
                }
            } else if (el.parentElement !== document.body) {
                el.classList.add("bc-ct-float");
                document.body.append(el);
            }
        };

        const tick = () => {
            const vid = getVoiceId();
            if (vid) {
                if (!start || (vid !== curChannel && vid !== "dom" && curChannel !== "dom")) start = Date.now();
                curChannel = vid;
                if (document.hidden) return;
                const s = Math.floor((Date.now() - start) / 1000);
                const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
                const p = n => String(n).padStart(2, "0");
                const formatted = (hh ? hh + ":" : "") + p(mm) + ":" + p(ss);
                if (formatted !== lastTime) { lastTime = formatted; time.textContent = formatted; }
                mount();
                if (el.style.display !== "block") el.style.display = "block";
            } else if (start) {
                start = 0;
                curChannel = null;
                lastTime = "";
                if (el.style.display !== "none") el.style.display = "none";
            }
        };

        api.dom.observe(() => { if (start) mount(); }, { throttle: 400 });
        tick();
        const iv = setInterval(tick, 1000);

        api.cleanup(() => {
            clearInterval(iv);
            el.remove();
        });
        return true;
    },

    options(api) {
        return [api.ui.note("Shows a clean call duration bar docked directly above Voice Connected while you're in a voice channel, counting continuously from join to disconnect.")];
    }
});
