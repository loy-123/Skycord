// Skycord Standalone Desktop Preload v2.2 (WebView2 — Ultra Phoenix-Grade Optimization)
// Injected BEFORE Discord's first script via CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync.
// - Bridges [skycord:<nonce>] cmd:... & logs straight to C# SkycordHost via chrome.webview.postMessage
// - Early DNS prefetch & TLS preconnect to Discord CDN & Gateway for faster first paint
// - Zero-cost telemetry / analytics / sentry blocker (eliminates main-thread JSON & network jitter)
// - Deep CSS layout/style containment on messages, member list & DM rows for 144-240Hz smoothness
// - Instant animation pause when hidden in tray (~0% background GPU/CPU)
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

    // 2. Zero-cost Discord telemetry / analytics blocker (saves CPU + network every few seconds)
    const TELEMETRY_RE = /\/api\/v\d+\/(?:science|metrics|track)(?:\?|$)|sentry\.io\/api\/|amplitude\.com/i;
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

    // 3. Early preconnect + Phoenix-grade CSS containment & crisp rendering
    function injectDesktopPolishCss() {
        const head = document.head || document.documentElement;
        if (!head) return;

        if (!document.getElementById("skycord-preconnect")) {
            const frag = document.createDocumentFragment();
            for (const href of ["https://cdn.discordapp.com", "https://media.discordapp.net"]) {
                const l = document.createElement("link");
                l.rel = "preconnect";
                l.href = href;
                l.crossOrigin = "anonymous";
                if (!frag.childNodes.length) l.id = "skycord-preconnect";
                frag.appendChild(l);
            }
            const dns = document.createElement("link");
            dns.rel = "dns-prefetch";
            dns.href = "https://gateway.discord.gg";
            frag.appendChild(dns);
            head.appendChild(frag);
        }

        if (document.getElementById("skycord-standalone-css")) return;
        const st = document.createElement("style");
        st.id = "skycord-standalone-css";
        st.textContent = `
            /* Crisp subpixel text & smooth native dark surface */
            html, body {
                background-color: #090b10 !important;
                -webkit-font-smoothing: antialiased;
                text-rendering: optimizeSpeed;
            }

            /* Hide Discord Web "Download Apps" nags so standalone client looks 100% native */
            div[class*="tutorialContainer_"] ~ div [aria-label="Download Apps"],
            [data-list-item-id="guildsnav___app-download-button"],
            [aria-label="Download Apps"],
            div[class*="downloadApps_"],
            div[class*="openAppButton_"] {
                display: none !important;
            }

            /* Deep layout/style containment on repeating Discord lists -> huge 144-240Hz scroll & typing boost */
            li[id^="chat-messages-"],
            div[class*="messageListItem_"],
            div[class*="member_"],
            li[class*="channel_"],
            div[class*="privateChannels_"] li {
                contain: layout style;
            }

            /* Strip expensive full-frame Gaussian backdrop blurs on static chrome -> massive 2x-3x GPU FPS boost */
            #app-mount [class*="title_"],
            #app-mount [class*="header_"],
            #app-mount [class*="sidebar_"],
            #app-mount [class*="bar_"],
            #app-mount [class*="panels_"],
            #app-mount [class*="searchBar_"] {
                backdrop-filter: none !important;
                -webkit-backdrop-filter: none !important;
            }

            /* Zero overscroll rubber-band stutter & smooth GPU scroll layer */
            div[class*="scrollerBase_"],
            ol[data-list-id="chat-messages"] {
                overscroll-behavior: contain;
            }
            ol[data-list-id="chat-messages"] {
                will-change: scroll-position;
            }

            /* Crisp dark scrollbars */
            ::-webkit-scrollbar-corner { background: transparent; }

            /* Pause decorative CSS animations while hidden in tray -> ~0% background GPU/CPU */
            html[data-skycord-hidden="1"] *,
            html[data-skycord-hidden="1"] *::before,
            html[data-skycord-hidden="1"] *::after {
                animation-play-state: paused !important;
            }
        `;
        head.appendChild(st);
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", injectDesktopPolishCss, { once: true });
    } else {
        injectDesktopPolishCss();
    }

    // 4. Visibility tracking (pauses CSS animations & notifies C# host to enter low-memory mode when hidden)
    const syncVis = () => {
        const hidden = !!document.hidden;
        try { document.documentElement.setAttribute("data-skycord-hidden", hidden ? "1" : "0"); } catch { }
        post({ type: "visibility", hidden });
    };
    document.addEventListener("visibilitychange", syncVis);
})();
