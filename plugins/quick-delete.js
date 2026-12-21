// Quick Delete: hold Ctrl and left-click one of YOUR messages to delete it instantly (no menu).
// Only ever deletes your own messages. Uses Discord's own delete action (no token handling).
window.Skycord.definePlugin({
    id: "quick-delete",
    name: "Quick Delete",
    description: "Ctrl+Left Click your own message to delete it right away — only your messages, through Discord's normal delete.",
    author: "Skycord",
    version: "1.1.0",
    category: "Chat",
    enabledByDefault: true,
    webpack: true,

    start(api) {
        const MessageActions = api.webpack.findByProps(["deleteMessage", "editMessage"], "deleteMessage");
        const UserStore = api.stores.get("UserStore");
        const MessageStore = api.stores.get("MessageStore");
        if (!MessageActions || !UserStore || !MessageStore) return false;

        api.on(document, "click", async e => {
            if (e.button !== 0 || e.metaKey) return;
            const mod = api.settings.get("modifier", "ctrl");
            if (mod === "ctrl" && (!e.ctrlKey || e.shiftKey || e.altKey)) return;
            if (mod === "shift" && (!e.shiftKey || e.ctrlKey || e.altKey)) return;
            if (mod === "alt" && (!e.altKey || e.ctrlKey || e.shiftKey)) return;

            const li = e.target && e.target.closest && e.target.closest('li[id^="chat-messages-"]');
            if (!li) return;
            // don't fire on links, buttons, inputs, edit boxes, reactions, spoilers, avatars, or selected text
            if (e.target.closest('a,button,[role="button"],video,input,textarea,[contenteditable="true"],[data-slate-editor],[class*="reaction"],[class*="spoiler"],[class*="obscured"],[class*="avatar"]')) return;
            if (window.getSelection && String(window.getSelection()).trim()) return;
            const m = /chat-messages-(\d+)-(\d+)/.exec(li.id);
            if (!m) return;
            let msg; try { msg = MessageStore.getMessage(m[1], m[2]); } catch { }
            const me = UserStore.getCurrentUser && UserStore.getCurrentUser();
            if (!msg || !me || !msg.author || msg.author.id !== me.id) return; // only your own
            e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
            if (api.settings.get("confirm", false)) {
                const ok = await api.ui.confirm("Delete this message?", (msg.content || "[no text]").slice(0, 200), "Delete", "Keep");
                if (!ok) return;
            }
            try {
                await Promise.resolve(MessageActions.deleteMessage(m[1], m[2]));
                this.__n = (this.__n || 0) + 1;
            } catch (err) {
                api.toast("Couldn't delete: " + (err && err.message || err), "#e88080", 3000);
            }
        }, true);
        return true;
    },

    options(api) {
        const mod = api.settings.get("modifier", "ctrl");
        const modLabel = mod === "shift" ? "Shift+Left Click" : mod === "alt" ? "Alt+Left Click" : "Ctrl+Left Click";
        return [
            api.ui.row("Shortcut", "Hold this key and left-click your own message to delete it.",
                api.ui.select([
                    ["ctrl", "Ctrl + Left Click"],
                    ["shift", "Shift + Left Click"],
                    ["alt", "Alt + Left Click"]
                ], mod, v => api.settings.set("modifier", v))),
            api.ui.row("Ask before deleting", api.ui.toggle(api.settings.get("confirm", false), v => api.settings.set("confirm", v))),
            api.ui.note(modLabel + " your own message to delete it. Deleted this session: " + (this.__n || 0) + ".")
        ];
    }
});
