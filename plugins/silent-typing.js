// Silent Typing: other people never see "is typing...".
// Drops the "POST /channels/<id>/typing" request, so it does not depend on Discord's internal modules.
window.Skycord.definePlugin({
    id: "typing",
    name: "Silent Typing",
    description: "Hides the \"is typing...\" indicator from other people while you type.",
    author: "Skycord",
    version: "3.0.0",
    enabledByDefault: true,
    webpack: false,

    start(api) {
        const TYPING = /\/channels\/\d+\/typing(?:[?#]|$)/;
        const urlOf = i => typeof i === "string" ? i : (i && i.url) || String(i);

        api.patch(window, "fetch", orig => function (input, init) {
            try {
                const method = String((init && init.method) || (input && input.method) || "GET").toUpperCase();
                if (method === "POST" && TYPING.test(urlOf(input))) return Promise.resolve(new Response(null, { status: 204 }));
            } catch { }
            return orig.call(this, input, init);
        });

        api.patch(XMLHttpRequest.prototype, "open", orig => function (method, url, ...rest) {
            try { this.__fcAborted = false; this.__fcTyping = String(method).toUpperCase() === "POST" && TYPING.test(String(url)); } catch { }
            return orig.call(this, method, url, ...rest);
        });
        api.patch(XMLHttpRequest.prototype, "abort", orig => function (...a) {
            this.__fcAborted = true;
            if (this.__fcTyping) return;
            return orig.apply(this, a);
        });
        api.patch(XMLHttpRequest.prototype, "send", orig => function (...a) {
            if (this.__fcTyping) {
                const xhr = this;
                const rt = xhr.responseType || "";
                const resp = rt === "json" ? null : rt === "arraybuffer" ? new ArrayBuffer(0) : rt === "blob" ? new Blob([]) : "";
                const def = (k, v) => { try { Object.defineProperty(xhr, k, { configurable: true, get: () => v }); } catch { } };
                def("readyState", 4); def("status", 204); def("statusText", "No Content");
                if (!rt || rt === "text") def("responseText", "");
                def("response", resp);
                try { xhr.getAllResponseHeaders = () => ""; xhr.getResponseHeader = () => null; } catch { }
                setTimeout(() => {
                    if (xhr.__fcAborted) return;
                    try { xhr.dispatchEvent(new Event("readystatechange")); } catch { }
                    if (xhr.__fcAborted) return;
                    try { xhr.dispatchEvent(new ProgressEvent("load")); } catch { }
                    if (xhr.__fcAborted) return;
                    try { xhr.dispatchEvent(new ProgressEvent("loadend")); } catch { }
                }, 0);
                return;
            }
            return orig.apply(this, a);
        });
    }
});
