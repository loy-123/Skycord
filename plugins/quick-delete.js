// Quick Delete: hold Ctrl and left-click any message you can delete (yours, bots, or other users'
// messages where you have Manage Messages) to delete it instantly with no confirmation menu.
window.Skycord.definePlugin({
    id: "quick-delete",
    name: "Quick Delete",
    description: "Ctrl+Left Click any deletable message (yours, bots, or others where you have Manage Messages) to delete it instantly.",
    author: "Skycord",
    version: "1.2.0",
    category: "Chat",
    enabledByDefault: true,
    webpack: true,

    start(api) {
        const MessageActions = api.webpack.findByProps(["deleteMessage", "editMessage"], "deleteMessage");
        const UserStore = api.stores.get("UserStore");
        const MessageStore = api.stores.get("MessageStore");
        const ChannelStore = api.stores.get("ChannelStore");
        const PermissionStore = api.stores.get("PermissionStore");
        if (!MessageActions || !UserStore || !MessageStore) return false;

        const MANAGE_MESSAGES = 1n << 13n; // 8192n

        const canManageMessages = ch => {
            if (!ch || !ch.guild_id) return false;
            if (!PermissionStore || typeof PermissionStore.can !== "function") return true;
            try { return !!PermissionStore.can(MANAGE_MESSAGES, ch); } catch { }
            try { return !!PermissionStore.can(8192, ch); } catch { }
            return true;
        };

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
            const channelId = m[1], messageId = m[2];
            let msg; try { msg = MessageStore.getMessage(channelId, messageId); } catch { }
            const me = UserStore.getCurrentUser && UserStore.getCurrentUser();
            if (!msg || !me) return;

            const isOwn = !!(msg.author && String(msg.author.id) === String(me.id));
            const isEphemeral = ((msg.flags || 0) & 64) !== 0;
            const ch = ChannelStore && ChannelStore.getChannel ? ChannelStore.getChannel(channelId) : null;

            if (!isOwn) {
                if (api.settings.get("ownOnly", false)) return;
                if (!isEphemeral && !canManageMessages(ch)) return;
            }

            e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
            if (api.settings.get("confirm", false)) {
                const who = (!isOwn && msg.author) ? ((msg.author.globalName || msg.author.username) + ": ") : "";
                const ok = await api.ui.confirm("Delete this message?", (who + (msg.content || "[embed / attachment]")).slice(0, 200), "Delete", "Keep");
                if (!ok) return;
            }
            try {
                if (isEphemeral && typeof MessageActions.dismissEphemeralMessage === "function") {
                    await Promise.resolve(MessageActions.dismissEphemeralMessage(channelId, messageId));
                } else {
                    await Promise.resolve(MessageActions.deleteMessage(channelId, messageId));
                }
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
            api.ui.row("Shortcut", "Hold this key and left-click a message to delete it.",
                api.ui.select([
                    ["ctrl", "Ctrl + Left Click"],
                    ["shift", "Shift + Left Click"],
                    ["alt", "Alt + Left Click"]
                ], mod, v => api.settings.set("modifier", v))),
            api.ui.row("Only my own messages", "If off, also deletes bot & other users' messages where you have Manage Messages permission.",
                api.ui.toggle(api.settings.get("ownOnly", false), v => api.settings.set("ownOnly", v))),
            api.ui.row("Ask before deleting", api.ui.toggle(api.settings.get("confirm", false), v => api.settings.set("confirm", v))),
            api.ui.note(modLabel + " any message you have permission to delete (yours, bots, or others in servers where you can manage messages). Deleted this session: " + (this.__n || 0) + ".")
        ];
    }
});
