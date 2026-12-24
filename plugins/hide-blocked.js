// Hide Blocked: fully hides messages from users you've blocked or ignored, plus the "N blocked messages" dividers.
window.Skycord.definePlugin({
    id: "hide-blocked",
    name: "Hide Blocked",
    description: "Completely hides messages and “blocked messages” dividers from users you've blocked or ignored.",
    author: "Skycord",
    version: "1.0.0",
    category: "Privacy & Safety",
    enabledByDefault: false,
    webpack: true,

    start(api) {
        const rel = api.stores.get("RelationshipStore");
        const messages = api.stores.get("MessageStore");
        if (!rel) return false;
        const isHidden = id => {
            const hideIgn = api.settings.get("ignored", true);
            try { if (rel.isBlocked && rel.isBlocked(id)) return true; if (hideIgn && rel.isIgnored && rel.isIgnored(id)) return true; } catch { }
            return false;
        };
        api.addStyle(`li[id^="chat-messages-"][data-bc-blocked],[data-bc-blocked-div]{display:none!important}
            [class*="blockedSystemMessage"], [class*="divider"][class*="isBeforeBlocked"]{display:none!important}`);
        const DIV_RE = /(?:\bblocked messages?\b|\bignored messages?\b|zablokowan\w*\s+wiadomoś|ignorowan\w*\s+wiadomoś)/i;
        const scan = (full = false) => {
            if (document.hidden) return;
            const listRoot = document.querySelector('ol[data-list-id="chat-messages"]');
            if (!listRoot) return;
            let n = 0;
            const sel = full ? 'li[id^="chat-messages-"]' : 'li[id^="chat-messages-"]:not([data-bc-checked])';
            for (const li of listRoot.querySelectorAll(sel)) {
                li.setAttribute("data-bc-checked", "1");
                const m = /chat-messages-(\d+)-(\d+)/.exec(li.id);
                if (!m || !messages) continue;
                let author; try { const msg = messages.getMessage(m[1], m[2]); author = msg && msg.author && msg.author.id; } catch { }
                if (author && isHidden(author)) { li.setAttribute("data-bc-blocked", "1"); n++; }
                else if (full) li.removeAttribute("data-bc-blocked");
            }
            // "N Blocked/Ignored Messages" buttons/dividers scoped strictly to chat list (zero full-document scan!)
            const divSel = full ? '[class*="blocked"], [class*="ignored"]' : '[class*="blocked"]:not([data-bc-div-chk]), [class*="ignored"]:not([data-bc-div-chk])';
            for (const b of listRoot.querySelectorAll(divSel)) {
                b.setAttribute("data-bc-div-chk", "1");
                if (DIV_RE.test(b.textContent || "")) {
                    const host = b.closest('li,[class*="divider"]');
                    if (host) host.setAttribute("data-bc-blocked-div", "1");
                }
            }
            if (n) this.__count = (this.__count || 0) + n;
        };
        this.__rescan = () => scan(true);
        try {
            if (api.flux && api.flux.subscribe) {
                for (const ev of ["RELATIONSHIP_ADD", "RELATIONSHIP_REMOVE", "RELATIONSHIP_UPDATE"]) {
                    api.flux.subscribe(ev, () => scan(true));
                }
            }
        } catch { }
        api.dom.observe(() => scan(false), { throttle: 1500 });
        scan(true);
        api.cleanup(() => {
            this.__rescan = null;
            for (const el of document.querySelectorAll("[data-bc-checked],[data-bc-blocked],[data-bc-blocked-div]")) {
                el.removeAttribute("data-bc-blocked");
                el.removeAttribute("data-bc-checked");
                el.removeAttribute("data-bc-blocked-div");
            }
        });
        return true;
    },

    options(api) {
        return [
            api.ui.row("Also hide ignored users", api.ui.toggle(api.settings.get("ignored", true), v => {
                api.settings.set("ignored", v);
                if (this.__rescan) this.__rescan();
            })),
            api.ui.note("Hidden this session: " + (this.__count || 0) + " message(s).")
        ];
    }
});
