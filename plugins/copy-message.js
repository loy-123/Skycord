// Copy Message: Ctrl+Shift+Click a message to copy its full text to the clipboard (leaves Discord's native Alt+Click "Mark as Unread" untouched).
window.Skycord.definePlugin({
    id: "copy-message",
    name: "Copy Message",
    description: "Ctrl+Shift+Click a message to copy its full text without hijacking Alt+Click (Mark as Unread).",
    author: "Skycord",
    version: "1.1.0",
    category: "Tools",
    enabledByDefault: false,
    webpack: true,

    start(api) {
        const MessageStore = api.stores.get("MessageStore");
        api.on(document, "click", async e => {
            if (!e.ctrlKey || !e.shiftKey || e.altKey || e.metaKey) return;
            const li = e.target.closest && e.target.closest('li[id^="chat-messages-"]');
            if (!li) return;
            if (e.target.closest('a,button,[role="button"],img,video')) return;
            const m = /chat-messages-(\d+)-(\d+)/.exec(li.id);
            let text = "";
            if (m && MessageStore) { try { const msg = MessageStore.getMessage(m[1], m[2]); text = msg && msg.content; } catch { } }
            if (!text) {
                const c = li.querySelector('[id^="message-content-"]');
                if (c) {
                    const clone = c.cloneNode(true);
                    clone.querySelectorAll('[class*="edited_"], [class*="timestamp_"]').forEach(n => n.remove());
                    text = (clone.textContent || "").trim();
                }
            }
            if (!text) return;
            e.preventDefault(); e.stopPropagation();
            let ok = false;
            try { await navigator.clipboard.writeText(text); ok = true; } catch { }
            api.toast(ok ? "Message copied" : "Couldn't copy", ok ? "#80d09c" : "#e88080", 1600);
        }, true);
        return true;
    },

    options(api) {
        return [api.ui.note("Ctrl+Shift+Click any message to copy its full text. Leaves Discord's native Alt+Click (Mark as Unread) completely untouched.")];
    }
});
