// No Track: blocks Discord's analytics/telemetry requests (/science, /metrics, error reporting to Sentry).
// Blocked requests are answered locally with "204 No Content", so Discord does not retry them.
window.Skycord.definePlugin({
    id: "no-track",
    name: "No Track",
    description: "Blocks Discord analytics and telemetry (/science, /metrics, Sentry error reports). Nothing you use stops working.",
    author: "Skycord",
    version: "1.0.0",
    enabledByDefault: true,
    webpack: false,

    start(api) {
        const CORE_BLOCK = [
            /\/api\/v\d+\/science(?:[/?#]|$)/i,
            /\/api\/v\d+\/metrics(?:[/?#]|$)/i,
            /\/api\/v\d+\/track(?:[/?#]|$)/i
        ];
        const CRASH_BLOCK = [
            /\/error-reporting-proxy\//i,
            /^https?:\/\/[^/]*sentry\.io\//i,
            /^https?:\/\/[^/]*\.sentry-cdn\.com\//i
        ];
        const counts = this.__counts = { total: 0 };
        const blocked = url => {
            const s = String(url || "");
            const hit = CORE_BLOCK.some(r => r.test(s)) || (api.settings.get("blockCrashReports", true) !== false && CRASH_BLOCK.some(r => r.test(s)));
            if (!hit) return false;
            counts.total++;
            const k = (/(science|metrics|track|sentry|error-reporting)/i.exec(s) || ["other"])[0].toLowerCase();
            counts[k] = (counts[k] || 0) + 1;
            return true;
        };

        api.patch(window, "fetch", orig => function (input, init) {
            try {
                const url = typeof input === "string" ? input : (input && input.url) || String(input);
                if (blocked(url)) return Promise.resolve(new Response(null, { status: 204, statusText: "No Content" }));
            } catch { }
            return orig.call(this, input, init);
        });

        // XHR: pretend the request finished with 204, so callers (superagent) resolve normally.
        const emptyResponseFor = xhr => {
            const rt = xhr.responseType || "";
            if (rt === "json") return null;
            if (rt === "arraybuffer") return new ArrayBuffer(0);
            if (rt === "blob") return new Blob([]);
            return "";
        };
        const finish = xhr => {
            const def = (k, v) => { try { Object.defineProperty(xhr, k, { configurable: true, get: () => v }); } catch { } };
            const resp = emptyResponseFor(xhr);
            def("readyState", 4); def("status", 204); def("statusText", "No Content");
            if (!xhr.responseType || xhr.responseType === "text") def("responseText", "");
            def("response", resp); def("responseURL", xhr.__bcUrl || "");
            try { xhr.getAllResponseHeaders = () => ""; xhr.getResponseHeader = () => null; } catch { }
            setTimeout(() => {
                if (xhr.__bcAborted) return;
                try { xhr.dispatchEvent(new Event("readystatechange")); } catch { }
                if (xhr.__bcAborted) return;
                try { xhr.dispatchEvent(new ProgressEvent("load")); } catch { }
                if (xhr.__bcAborted) return;
                try { xhr.dispatchEvent(new ProgressEvent("loadend")); } catch { }
            }, 0);
        };
        api.patch(XMLHttpRequest.prototype, "open", orig => function (method, url, ...rest) {
            try { this.__bcAborted = false; this.__bcUrl = String(url); this.__bcBlock = blocked(url); } catch { }
            return orig.call(this, method, url, ...rest);
        });
        api.patch(XMLHttpRequest.prototype, "abort", orig => function (...a) {
            this.__bcAborted = true;
            if (this.__bcBlock) return;
            return orig.apply(this, a);
        });
        api.patch(XMLHttpRequest.prototype, "send", orig => function (...a) {
            if (this.__bcBlock) { finish(this); return; }
            return orig.apply(this, a);
        });

        if (navigator.sendBeacon) {
            api.patch(Navigator.prototype, "sendBeacon", orig => function (url, data) {
                try { if (blocked(url)) return true; } catch { }
                return orig.call(this, url, data);
            });
        }
        api.cleanup(() => { this.__counts = null; });
    },

    options(api) {
        const c = this.__counts || { total: 0 };
        const parts = Object.entries(c).filter(([k]) => k !== "total").map(([k, v]) => k + ": " + v).join(", ");
        return [
            api.ui.row("Also block crash/error reports (Sentry)",
                api.ui.toggle(api.settings.get("blockCrashReports", true), v => api.settings.set("blockCrashReports", v))),
            api.ui.note("Blocked " + c.total + " request(s) this session" + (parts ? " (" + parts + ")" : "") + ". Changes apply immediately.")
        ];
    }
});
