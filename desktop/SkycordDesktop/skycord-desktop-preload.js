// Skycord Standalone Desktop Preload (WebView2 — Phoenix-Proof)
// Injected BEFORE Discord's first script via CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync.
// - Bridges [skycord:<nonce>] cmd:... console IPC straight to C# SkycordHost via chrome.webview.postMessage
// - Hides Discord Web's "Download Desktop App" buttons/nags so the app looks 100% native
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
                // Forward plain Skycord plugin log lines to %APPDATA%\skycord\logs\log.txt
                if (!/^\[(?:skycord|beecord|blxstncord)\]\s+cmd:/.test(s)) {
                    post({ type: "log", line: s });
                }
            }
        }
        return origLog.apply(this, args);
    };

    // Hide Discord Web's "Download Apps" left-rail button & "Get the Discord desktop app" nag banners
    function injectDesktopPolishCss() {
        if (document.getElementById("skycord-standalone-css")) return;
        const st = document.createElement("style");
        st.id = "skycord-standalone-css";
        st.textContent = `
            div[class*="tutorialContainer_"] ~ div [aria-label="Download Apps"],
            [data-list-item-id="guildsnav___app-download-button"],
            [aria-label="Download Apps"],
            div[class*="downloadApps_"],
            div[class*="openAppButton_"] {
                display: none !important;
            }
            /* Clean native scrollbar matching dark Skycord aesthetic */
            ::-webkit-scrollbar-corner { background: transparent; }
        `;
        (document.head || document.documentElement).appendChild(st);
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", injectDesktopPolishCss, { once: true });
    } else {
        injectDesktopPolishCss();
    }

    // Notify host when window visibility changes (lets host throttle background polling)
    document.addEventListener("visibilitychange", () => {
        post({ type: "visibility", hidden: !!document.hidden });
    });
})();
