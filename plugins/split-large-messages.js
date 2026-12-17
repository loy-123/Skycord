// Split Large Messages: bypass Discord's 2000-character limit without Nitro by smartly splitting
// long messages at paragraph/line/word boundaries (preserving fenced code blocks) and sending in order.
window.Skycord.definePlugin({
    id: "split-large-messages",
    name: "Split Large Messages",
    description: "Automatically splits messages over 2000 characters cleanly into multiple messages (preserving code blocks) instead of forcing .txt uploads.",
    author: "Skycord",
    version: "1.0.0",
    category: "Chat",
    enabledByDefault: true,
    webpack: true,

    start(api) {
        const getSender = () => api.webpack.findByProps(["sendMessage", "editMessage"], "sendMessage")
            || api.webpack.findByProps(["sendMessage", "receiveMessage"], "sendMessage");

        function splitSmart(text, limit) {
            const chunks = [];
            let rest = String(text || "");
            let openFence = ""; // e.g. "```js"

            while (rest.length > limit) {
                const reserve = openFence ? (openFence.length + 6) : 4;
                const maxSlice = Math.max(200, limit - reserve);
                let cut = rest.lastIndexOf("\n\n", maxSlice);
                if (cut < maxSlice * 0.45) cut = rest.lastIndexOf("\n", maxSlice);
                if (cut < maxSlice * 0.45) cut = rest.lastIndexOf(" ", maxSlice);
                if (cut < maxSlice * 0.25) cut = maxSlice;

                let part = rest.slice(0, cut).trimEnd();
                rest = rest.slice(cut).replace(/^\s*\n?/, "");

                if (openFence) part = openFence + "\n" + part;

                // Track fenced code blocks across splits
                const fences = part.match(/```[a-z0-9_-]*/gi) || [];
                if (fences.length % 2 === 1) {
                    const lastFence = fences[fences.length - 1];
                    openFence = lastFence.length > 3 ? lastFence : "```";
                    part += "\n```";
                } else {
                    openFence = "";
                }
                chunks.push(part);
            }
            if (rest.length) chunks.push(openFence ? (openFence + "\n" + rest) : rest);
            return chunks;
        }

        const pendingTimers = new Set();
        const skipSet = window.__scSplitChunks || (window.__scSplitChunks = new Map());
        const markSkipUndo = (cid, text) => {
            const key = String(cid) + "\0" + String(text);
            skipSet.set(key, Date.now() + 30000);
            if (skipSet.size > 60) {
                const now = Date.now();
                for (const [k, exp] of skipSet) if (exp < now) skipSet.delete(k);
            }
        };

        const sendRestSequentially = (cid, rest, delayMs) => {
            const sender = getSender();
            if (!sender || typeof sender.sendMessage !== "function") return;
            let idx = 0;
            const next = () => {
                if (idx >= rest.length) return;
                const chunk = rest[idx++];
                const t = setTimeout(async () => {
                    pendingTimers.delete(t);
                    try {
                        markSkipUndo(cid, chunk);
                        const res = sender.sendMessage(String(cid), {
                            content: chunk,
                            tts: false,
                            invalidEmojis: [],
                            validNonShortcutEmojis: []
                        });
                        if (res && typeof res.then === "function") await res;
                    } catch (e) {
                        api.log("failed to send chunk " + (idx + 1) + ": " + (e && e.message || e));
                    }
                    next();
                }, delayMs);
                pendingTimers.add(t);
            };
            next();
        };

        // 1) Intercept before Discord's 2000-char composer block when pressing Enter in chat
        const SelectedChannel = api.stores.get("SelectedChannelStore");
        const DraftActions = api.webpack.findByProps(["clearDraft", "saveDraft"], "clearDraft");
        api.on(document, "keydown", e => {
            if (e.key !== "Enter" || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || e.repeat) return;
            const box = e.target && e.target.closest && e.target.closest('[class*="channelTextArea_"] [role="textbox"][data-slate-editor="true"]');
            if (!box) return;
            // Don't hijack autocomplete popups (mentions, emojis, slash commands)
            if (document.querySelector('[class*="autocomplete_"][class*="autocomplete"], [role="listbox"]')) return;
            const raw = (box.innerText || "").replace(/\uFEFF/g, "").replace(/\r\n/g, "\n").trimEnd();
            const limit = Math.max(500, Math.min(2000, Number(api.settings.get("chunkSize", 1950)) || 1950));
            if (raw.length <= limit || raw.startsWith("@nosplit ")) return;
            const sender = getSender();
            const cid = SelectedChannel && SelectedChannel.getChannelId && SelectedChannel.getChannelId();
            if (!sender || typeof sender.sendMessage !== "function" || !cid) return;

            const parts = splitSmart(raw, limit);
            if (parts.length <= 1) return;

            e.preventDefault(); e.stopImmediatePropagation();
            // Clear the composer immediately
            try {
                if (DraftActions && typeof DraftActions.clearDraft === "function") DraftActions.clearDraft(cid, 0);
            } catch { }
            try {
                box.focus();
                const sel = window.getSelection();
                const rng = document.createRange();
                rng.selectNodeContents(box);
                sel.removeAllRanges();
                sel.addRange(rng);
                document.execCommand("delete", false);
            } catch { }

            const delayMs = Math.max(250, Number(api.settings.get("delayMs", 650)) || 650);
            api.toast("Splitting message into " + parts.length + " parts…", "#ffffff");
            // Queue remaining chunks keyed to chunk 1's actual HTTP send confirmation (so Undo Send cancels all!)
            pendingFromComposer.set(String(cid) + "\0" + parts[0], { rest: parts.slice(1), delayMs, exp: Date.now() + 60000 });
            try {
                sender.sendMessage(String(cid), {
                    content: parts[0],
                    tts: false,
                    invalidEmojis: [],
                    validNonShortcutEmojis: []
                });
            } catch (err) {
                pendingFromComposer.delete(String(cid) + "\0" + parts[0]);
                api.log("composer split send failed: " + (err && err.message || err));
            }
        }, true);

        const pendingFromComposer = new Map();

        // 2) Also handle messages expanded > limit by other plugins (or sent via API)
        api.messages.onSend((msg, ctx) => {
            if (!msg || typeof msg.content !== "string" || ctx.edit) return;
            const cid = ctx.channelId;
            const compKey = String(cid) + "\0" + msg.content;
            const comp = pendingFromComposer.get(compKey);
            if (comp) {
                pendingFromComposer.delete(compKey);
                if (comp.exp >= Date.now()) {
                    ctx.onSent(() => sendRestSequentially(cid, comp.rest, comp.delayMs));
                }
                return;
            }
            const raw = msg.content;
            if (raw.startsWith("@nosplit ")) {
                msg.content = raw.slice(9);
                return msg;
            }
            const limit = Math.max(500, Math.min(2000, Number(api.settings.get("chunkSize", 1950)) || 1950));
            if (raw.length <= limit) return;

            const parts = splitSmart(raw, limit);
            if (parts.length <= 1) return;

            const delayMs = Math.max(250, Number(api.settings.get("delayMs", 650)) || 650);
            const sender = getSender();
            if (!sender || typeof sender.sendMessage !== "function") return;

            // Send chunk 1 via the current request; ONLY send chunks 2..N inside ctx.onSent (after Undo Send / Guards pass!)
            msg.content = parts[0];
            const rest = parts.slice(1);
            api.toast("Splitting message into " + parts.length + " parts…", "#ffffff");
            ctx.onSent(() => sendRestSequentially(cid, rest, delayMs));
            return msg;
        }, 85);

        api.cleanup(() => {
            for (const t of pendingTimers) clearTimeout(t);
            pendingTimers.clear();
            pendingFromComposer.clear();
        });
    },

    options(api) {
        return [
            api.ui.note("Messages longer than the chunk size are automatically split at clean paragraph/word breaks (keeping ```code``` blocks intact). Start with @nosplit to bypass once."),
            api.ui.row("Max characters per part (default 1950)", api.ui.input(api.settings.get("chunkSize", 1950), v => api.settings.set("chunkSize", Math.max(500, Math.min(2000, Number(v) || 1950))), "1950", "number")),
            api.ui.row("Delay between parts in ms (default 650)", api.ui.input(api.settings.get("delayMs", 650), v => api.settings.set("delayMs", Math.max(250, Math.min(5000, Number(v) || 650))), "650", "number"))
        ];
    }
});
