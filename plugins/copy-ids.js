// Copy IDs: copy message and user IDs without turning on Developer Mode.
//   Alt+Shift+Click a message  -> copies the message ID
//   Alt+Shift+Click an avatar   -> copies that user's ID
window.Skycord.definePlugin({
    id: "copy-ids",
    name: "Copy IDs",
    description: "Alt+Shift+Click a message to copy its ID, or an avatar to copy the user ID — no Developer Mode needed.",
    author: "Skycord",
    version: "1.0.0",
    category: "Tools",
    enabledByDefault: false,
    webpack: true,

    start(api) {
        const messages = api.stores.get("MessageStore");
        const copy = async (text, what) => {
            let ok = false;
            try { await navigator.clipboard.writeText(text); ok = true; } catch { }
            api.toast(ok ? what + " ID copied: " + text : "Couldn't copy", ok ? "#80d09c" : "#e88080", 2000);
        };
        const uidFromFiber = el => {
            try {
                const k = Object.keys(el).find(x => x.startsWith("__reactFiber$") || x.startsWith("__reactInternalInstance$"));
                let f = k ? el[k] : null;
                for (let i = 0; f && i < 24; i++, f = f.return) {
                    const p = f.memoizedProps;
                    if (!p || typeof p !== "object") continue;
                    const u = (p.user && p.user.id) || p.userId || (p.member && p.member.userId) || (p.author && p.author.id);
                    if (u && /^\d{17,20}$/.test(String(u))) return String(u);
                }
            } catch { }
            return null;
        };
        api.on(document, "click", e => {
            if (!e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey) return;
            if (e.target.closest && e.target.closest("#skycord-panel")) return;
            const avatar = e.target.closest && e.target.closest('img[class*="avatar"], [class*="avatar_"], .bdf-dm-avatar');
            if (avatar) {
                const img = avatar.tagName === "IMG" ? avatar : (avatar.querySelector && avatar.querySelector("img"));
                const src = (img && img.src) || "";
                const um = /\/avatars\/(\d{17,20})\//.exec(src) || /\/users\/(\d{17,20})/.exec(src);
                let uid = (um && um[1]) || uidFromFiber(avatar);
                const li = e.target.closest('li[id^="chat-messages-"]');
                if (!uid && li && messages) {
                    const m = /chat-messages-(\d+)-(\d+)/.exec(li.id);
                    if (m) { try { const msg = messages.getMessage(m[1], m[2]); uid = msg && msg.author && msg.author.id; } catch { } }
                }
                if (uid) {
                    e.preventDefault(); e.stopPropagation();
                    return copy(String(uid), "User");
                }
            }
            const li = e.target.closest && e.target.closest('li[id^="chat-messages-"]');
            if (!li) return;
            const m = /chat-messages-(\d+)-(\d+)/.exec(li.id);
            if (!m) return;
            e.preventDefault(); e.stopPropagation();
            copy(m[2], "Message");
        }, true);
        return true;
    },

    options(api) {
        return [api.ui.note("Alt+Shift+Click a message copies its ID. Alt+Shift+Click an avatar copies the user ID. Works without Developer Mode.")];
    }
});
