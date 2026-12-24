// Skycord Standalone Desktop Preload v2.1 (WebView2 — Phoenix-Grade Optimization)
// Injected BEFORE Discord's first script via CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync.
// - Bridges [skycord:<nonce>] cmd:... & logs straight to C# SkycordHost via chrome.webview.postMessage
// - Zero-cost analytics/science blocker (keeps CPU & network clean like native Phoenix)
// - Layout/style CSS containment on message & list rows for silky 144-240Hz scrolling
// - Instant animation pause when minimized to system tray (~0% background GPU/CPU)
// - Hides Discord Web's "Download Apps" nag buttons so the client looks 100% native
(() => {
    if (window.__skycordDesktopPreload) return;
    window.__skycordDesktopPreload = true;
    window.__skycordStandalone = true;

    const post = obj => {
        try {
            if (window.chrome && window.chrome.webview && typeof window.chrome.webview.postMessage === "function") {
                window.chrome.webview.postMessage(obj);
            }
        } catch { }
    };

    // 1. Native IPC bridge (console.log -> WebView2 WebMessage)
    const origLog = console.log;
    console.log = function (...args) {
        if (args.length && typeof args[0] === "string") {
            const s = args[0];
            if (s.startsWith("[skycord") || s.startsWith("[beecord") || s.startsWith("[blxstncord")) {
                const m = /^\[skycord:([a-f0-9]{32})\]\s+(cmd:[\s\S]+)$/.exec(s);
                if (m) {
                    post({ type: "cmd", nonce: m[1], cmd: m[2] });
                    return;
                }
                if (!/^\[(?:skycord|beecord|blxstncord)\]\s+cmd:/.test(s)) {
                    post({ type: "log", line: s });
                }
            }
        }
        return origLog.apply(this, args);
    };

    // 2. Zero-cost Discord analytics / telemetry blocker (frees main-thread JSON serialization & network jitter)
    const TELEMETRY_RE = /\/api\/v\d+\/(?:science|metrics|track)(?:\?|$)|sentry\.io\/api\//i;
    try {
        const origFetch = window.fetch;
        if (typeof origFetch === "function") {
            window.fetch = function (input, init) {
                try {
                    const url = typeof input === "string" ? input : (input && input.url) || "";
                    if (url && TELEMETRY_RE.test(url)) {
                        return Promise.resolve(new Response(null, { status: 204 }));
                    }
                } catch { }
                return origFetch.apply(this, arguments);
            };
        }
    } catch { }
    try {
        if (navigator && typeof navigator.sendBeacon === "function") {
            const origBeacon = navigator.sendBeacon.bind(navigator);
            navigator.sendBeacon = function (url, data) {
                try { if (typeof url === "string" && TELEMETRY_RE.test(url)) return true; } catch { }
                return origBeacon(url, data);
            };
        }
    } catch { }

    // 3. Phoenix-grade native UI polish & compositor/layout optimizations
    function injectDesktopPolishCss() {
        if (document.getElementById("skycord-standalone-css")) return;
        const st = document.createElement("style");
        st.id = "skycord-standalone-css";
        st.textContent = `
            /* Hide Discord Web "Download Apps" nags so standalone client looks 100% native */
            div[class*="tutorialContainer_"] ~ div [aria-label="Download Apps"],
            [data-list-item-id="guildsnav___app-download-button"],
            [aria-label="Download Apps"],
            div[class*="downloadApps_"],
            div[class*="openAppButton_"] {
                display: none !important;
            }

            /* Isolate layout/style recalcs per chat message & list row (huge 144Hz+ scroll & typing boost) */
            li[id^="chat-messages-"],
            div[class*="messageListItem_"] {
                contain: layout style;
            }

            /* Hardware-promoted smooth scroll containers without breaking popout z-index */
            div[class*="scrollerBase_"],
            ol[data-list-id="chat-messages"] {
                overscroll-behavior: contain;
            }

            /* Crisp dark native scrollbars */
            ::-webkit-scrollbar-corner { background: transparent; }

            /* Pause decorative CSS animations while hidden in tray -> ~0% background GPU/CPU */
            html[data-skycord-hidden="1"] *,
            html[data-skycord-hidden="1"] *::before,
            html[data-skycord-hidden="1"] *::after {
                animation-play-state: paused !important;
            }
        `;
        (document.head || document.documentElement).appendChild(st);
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", injectDesktopPolishCss, { once: true });
    } else {
        injectDesktopPolishCss();
    }

    // 4. Visibility tracking (pauses decorative CSS animations & throttles background polls while hidden)
    const syncVis = () => {
        const hidden = !!document.hidden;
        try { document.documentElement.setAttribute("data-skycord-hidden", hidden ? "1" : "0"); } catch { }
        post({ type: "visibility", hidden });
    };
    document.addEventListener("visibilitychange", syncVis);
})();
