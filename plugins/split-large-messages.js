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

        api.messages.onSend((msg, ctx) => {
            if (!msg || typeof msg.content !== "string" || ctx.edit) return;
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

            // Send chunk 1 via the current request, and queue remaining chunks cleanly
            msg.content = parts[0];
            const rest = parts.slice(1);
            const cid = ctx.channelId;
            api.toast("Splitting message into " + parts.length + " parts…", "#ffffff");

            rest.forEach((chunk, idx) => {
                const t = setTimeout(() => {
                    pendingTimers.delete(t);
                    try {
                        sender.sendMessage(String(cid), {
                            content: chunk,
                            tts: false,
                            invalidEmojis: [],
                            validNonShortcutEmojis: []
                        });
                    } catch (e) {
                        api.log("failed to send chunk " + (idx + 2) + ": " + (e && e.message || e));
                    }
                }, delayMs * (idx + 1));
                pendingTimers.add(t);
            });
            return msg;
        }, 85);

        api.cleanup(() => {
            for (const t of pendingTimers) clearTimeout(t);
            pendingTimers.clear();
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
