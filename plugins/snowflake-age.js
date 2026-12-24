// Snowflake Age: Discord IDs (snowflakes) carry the exact moment they were created in the number
// itself — this plugin finds raw IDs in messages and shows that creation date on hover (and, optionally,
// a small age tag inline). It's pure local math on the ID (id >> 22 + Discord epoch); it reads nothing
// hidden, contacts nothing, and reveals only what Discord already derives from the same number.
window.Skycord.definePlugin({
    id: "snowflake-age",
    name: "Snowflake Age",
    description: "Show the creation date of Discord IDs (snowflakes) found in messages, on hover. Pure local math — no network, nothing hidden.",
    author: "Skycord",
    version: "1.0.0",
    category: "Tools",
    enabledByDefault: false,
    webpack: false,

    start(api) {
        const EPOCH = 1420070400000n;           // Discord epoch: 2015-01-01T00:00:00Z
        const MIN = 1420070400000;              // no snowflake predates the epoch
        const SNOW = /\b\d{17,20}\b/;           // a raw ID is 17–20 digits

        const toDate = id => {
            try {
                const ms = Number((BigInt(id) >> 22n) + EPOCH);
                if (!isFinite(ms) || ms < MIN || ms > Date.now() + 86400000) return null;   // reject non-snowflake numbers
                return new Date(ms);
            } catch { return null; }
        };
        const ago = d => {
            const s = Math.max(0, (Date.now() - d.getTime()) / 1000);
            const u = [["y", 31557600], ["mo", 2629800], ["d", 86400], ["h", 3600], ["m", 60]];
            for (const [label, secs] of u) { const n = Math.floor(s / secs); if (n >= 1) return n + label + " ago"; }
            return "just now";
        };
        const fmt = d => {
            try { return d.toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }); }
            catch { return d.toISOString(); }
        };

        api.addStyle(
            '[data-bc-sfa]::after{content:"  ·  ID " attr(data-bc-sfa);margin-left:4px;padding:0 5px;border-radius:5px;font-size:11px;font-weight:600;' +
            'color:var(--ig-accent,#9dbfea);background:color-mix(in srgb,var(--ig-accent,#9dbfea) 15%,transparent);white-space:nowrap;pointer-events:none}' +
            '#sc-sfa-tip{position:fixed;z-index:100050;display:none;pointer-events:none;padding:6px 10px;border-radius:8px;' +
            'background:rgba(12,13,18,.94);border:1px solid rgba(255,255,255,.14);box-shadow:0 8px 24px rgba(0,0,0,.55);' +
            'color:#e8ecf2;font:600 11.5px ui-monospace,"Cascadia Mono",Consolas,monospace;white-space:nowrap}');

        const tip = document.createElement("div");
        tip.id = "sc-sfa-tip";
        document.body.append(tip);

        const CONTENT = '[id^="message-content-"]';
        const SNOW_G = /\b\d{17,20}\b/g;

        const clearAll = () => {
            for (const el of document.querySelectorAll("[data-bc-sfa], [data-bc-sfa-txt]")) {
                el.removeAttribute("data-bc-sfa");
                delete el.__bcSfaTxt;
            }
        };

        // React-safe: NEVER replace or split React Text nodes (avoids removeChild crashes).
        // Instead attach a CSS ::after badge on the message content element when inlineTag is on,
        // and show a hover tooltip for any snowflake under the pointer.
        const scan = () => {
            if (document.hidden) return;
            const showTag = api.settings.get("inlineTag", true);
            if (!showTag) {
                for (const el of document.querySelectorAll("[data-bc-sfa]")) el.removeAttribute("data-bc-sfa");
                return;
            }
            for (const el of document.querySelectorAll(CONTENT)) {
                const txt = el.textContent || "";
                if (el.__bcSfaTxt === txt) continue;
                el.__bcSfaTxt = txt;
                if (!SNOW.test(txt)) { el.removeAttribute("data-bc-sfa"); continue; }
                // Skip IDs that only appear inside code blocks or links
                let firstDate = null;
                const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
                let n;
                while ((n = walker.nextNode())) {
                    const p = n.parentElement;
                    if (p && p.closest("a, code, pre, input, textarea")) continue;
                    SNOW_G.lastIndex = 0;
                    let m;
                    while ((m = SNOW_G.exec(n.nodeValue || ""))) {
                        const d = toDate(m[0]);
                        if (d) { firstDate = d; break; }
                    }
                    if (firstDate) break;
                }
                if (firstDate) el.setAttribute("data-bc-sfa", ago(firstDate));
                else el.removeAttribute("data-bc-sfa");
            }
        };

        const tokenAtPoint = (x, y) => {
            let node = null, offset = 0;
            try {
                if (document.caretPositionFromPoint) {
                    const pos = document.caretPositionFromPoint(x, y);
                    if (pos) { node = pos.offsetNode; offset = pos.offset; }
                } else if (document.caretRangeFromPoint) {
                    const range = document.caretRangeFromPoint(x, y);
                    if (range) { node = range.startContainer; offset = range.startOffset; }
                }
            } catch { return null; }
            if (!node || node.nodeType !== 3) return null;
            const p = node.parentElement;
            if (!p || !p.closest(CONTENT) || p.closest("a, code, pre, input, textarea")) return null;
            const s = node.nodeValue || "";
            if (offset < 0 || offset > s.length) return null;
            let l = offset, r = offset;
            while (l > 0 && /\d/.test(s[l - 1])) l--;
            while (r < s.length && /\d/.test(s[r])) r++;
            const tok = s.slice(l, r);
            if (tok.length < 17 || tok.length > 20) return null;
            if (l > 0 && /\w/.test(s[l - 1])) return null;
            if (r < s.length && /\w/.test(s[r])) return null;
            const d = toDate(tok);
            return d ? { id: tok, date: d } : null;
        };

        let lastMoveAt = 0;
        api.on(document, "mousemove", e => {
            const now = performance.now();
            if (now - lastMoveAt < 45) return;
            lastMoveAt = now;
            const t = e.target;
            if (!t || !t.closest || !t.closest(CONTENT)) {
                if (tip.style.display !== "none") tip.style.display = "none";
                return;
            }
            const hit = tokenAtPoint(e.clientX, e.clientY);
            if (!hit) {
                if (tip.style.display !== "none") tip.style.display = "none";
                return;
            }
            tip.textContent = "ID " + hit.id + " · Created " + fmt(hit.date) + " (" + ago(hit.date) + ")";
            tip.style.display = "block";
            const w = tip.offsetWidth || 260;
            tip.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, e.clientX + 12)) + "px";
            tip.style.top = Math.max(8, e.clientY - 34) + "px";
        }, { passive: true });
        api.on(document, "scroll", () => { if (tip.style.display !== "none") tip.style.display = "none"; }, { passive: true, capture: true });

        this.__rescan = () => { clearAll(); scan(); };
        api.dom.observe(scan, { throttle: 1400 });

        api.cleanup(() => {
            tip.remove();
            clearAll();
            this.__rescan = null;
        });

        api.log("Snowflake Age started");
    },

    options(api) {
        return [
            api.ui.row("Show an inline age tag on messages containing an ID",
                api.ui.toggle(api.settings.get("inlineTag", true), v => { api.settings.set("inlineTag", v); if (this.__rescan) this.__rescan(); })),
            api.ui.note("Hover any raw 17–20 digit Discord ID in chat to see its exact creation date & age. Pure local math, React-safe, zero network calls.")
        ];
    }
});
