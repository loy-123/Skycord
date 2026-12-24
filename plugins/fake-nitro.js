// Free Nitro (FakeNitro): unlocks external/animated custom emojis as clean inline CDN embeds
// (visible to everyone on Discord!) and unlocks higher client-side stream quality presets.
window.Skycord.definePlugin({
    id: "fake-nitro",
    name: "Free Nitro",
    description: "Send external & animated custom emojis from any server as crisp inline images (visible to everyone) and unlock client-side stream presets.",
    author: "Skycord",
    version: "1.1.0",
    category: "Fun",
    enabledByDefault: false,
    webpack: true,

    start(api) {
        const US = api.stores.get("UserStore");
        const ES = api.stores.get("EmojiStore");
        const CS = api.stores.get("ChannelStore");
        const hasRealNitro = () => {
            try {
                const u = US && US.getCurrentUser && US.getCurrentUser();
                return !!(u && Number(u.premiumType || 0) >= 2);
            } catch { return false; }
        };

        // Safe patch helper: Discord Webpack 5 ESM namespaces often freeze getters (configurable:false).
        // Never crash the plugin when a module export is read-only; try prototype / default export too.
        const safePatch = (mod, fnName, make) => {
            if (!mod) return false;
            const candidates = [mod];
            try { if (mod.default && typeof mod.default === "object") candidates.push(mod.default); } catch { }
            try {
                const proto = Object.getPrototypeOf(mod);
                if (proto && proto !== Object.prototype) candidates.push(proto);
            } catch { }
            for (const target of candidates) {
                try {
                    if (typeof target[fnName] !== "function") continue;
                    const desc = Object.getOwnPropertyDescriptor(target, fnName);
                    if (desc && !desc.configurable && !desc.writable) continue;
                    api.patch(target, fnName, make);
                    return true;
                } catch { }
            }
            return false;
        };

        // 1. Unlock Emoji usability checks dynamically (respects live setting changes!)
        const emojiPerms = api.webpack.findByProps(["isEmojiDisabled", "isEmojiFiltered"], "isEmojiDisabled")
            || api.webpack.findByProps(["getEmojiUnavailableReason"], "getEmojiUnavailableReason");
        if (emojiPerms) {
            for (const fn of ["isEmojiDisabled", "isEmojiFiltered", "isEmojiPremiumLocked"]) {
                safePatch(emojiPerms, fn, orig => function (...args) {
                    if (api.settings.get("emojis", true) !== false) return false;
                    return orig.apply(this, args);
                });
            }
            safePatch(emojiPerms, "getEmojiUnavailableReason", orig => function (...args) {
                const r = orig.apply(this, args);
                // 0=DISALLOW_EXTERNAL, 2=PREMIUM_LOCKED, 3=DISALLOW_CUSTOM_ANIMATED
                if (api.settings.get("emojis", true) !== false && (r === 0 || r === 2 || r === 3)) return null;
                return r;
            });
        }

        // 2. Unlock client-side Go Live stream quality checks dynamically (1080p / Source / 60fps)
        const streamMod = api.webpack.findByProps(["canStreamQuality", "canStreamMidQuality"], "canStreamQuality")
            || api.webpack.findByProps(["canUseHighVideoUploadQuality"], "canUseHighVideoUploadQuality")
            || api.webpack.findByProps(["canUseAnimatedEmojis"], "canUseAnimatedEmojis");
        if (streamMod) {
            for (const k of ["canStreamQuality", "canStreamMidQuality", "canStreamHighQuality", "canUseHighVideoUploadQuality"]) {
                safePatch(streamMod, k, orig => function (...args) {
                    if (api.settings.get("streamQuality", true) !== false) return true;
                    return orig.apply(this, args);
                });
            }
            for (const k of ["canUseAnimatedEmojis", "canUseEmojisEverywhere"]) {
                safePatch(streamMod, k, orig => function (...args) {
                    if (api.settings.get("emojis", true) !== false) return true;
                    return orig.apply(this, args);
                });
            }
        }

        // 3. Rewrite unusable <:name:id> / <a:name:id> outside code blocks into crisp Discord CDN links
        api.messages.onSend((msg, ctx) => {
            if (api.settings.get("emojis", true) === false) return;
            if (!msg || typeof msg.content !== "string" || hasRealNitro()) return;
            const size = Number(api.settings.get("emojiSize", 48)) || 48;
            let curGuildId = null;
            try {
                const ch = CS && CS.getChannel && CS.getChannel(ctx.channelId);
                curGuildId = ch && ch.guild_id ? String(ch.guild_id) : null;
            } catch { }

            let changed = false;
            const out = msg.content.split(/(```[\s\S]*?```|`[^`\n]*`)/).map((part, idx) => {
                if (idx % 2 === 1) return part; // leave code blocks untouched
                return part.replace(/<(a)?:([a-zA-Z0-9_~]+):(\d{17,20})>/g, (full, anim, name, id) => {
                    let emojiObj = null;
                    try { emojiObj = ES && ES.getCustomEmojiById && ES.getCustomEmojiById(id); } catch { }
                    const sameGuild = emojiObj && curGuildId && String(emojiObj.guildId) === curGuildId;
                    if (!anim && sameGuild) return full;
                    changed = true;
                    const ext = anim ? "gif" : "webp";
                    const q = anim ? `size=${size}` : `size=${size}&quality=lossless`;
                    return `https://cdn.discordapp.com/emojis/${id}.${ext}?${q}`;
                });
            }).join("");
            if (changed) {
                msg.content = out;
                return msg;
            }
        }, 55);

        return true;
    },

    options(api) {
        return [
            api.ui.note("Pick any external or animated emoji in Discord's picker — Free Nitro automatically converts it into a clean inline image so everyone sees it. Also unlocks high-res stream options."),
            api.ui.row("Unlock external & animated emojis", api.ui.toggle(api.settings.get("emojis", true) !== false, v => api.settings.set("emojis", v))),
            api.ui.row("Emoji image size", api.ui.select([
                ["32", "32px (Small)"],
                ["48", "48px (Standard)"],
                ["64", "64px (Large)"],
                ["96", "96px (Sticker-like)"]
            ], String(api.settings.get("emojiSize", 48)), v => api.settings.set("emojiSize", Number(v) || 48))),
            api.ui.row("Unlock high-res / 60fps stream presets", api.ui.toggle(api.settings.get("streamQuality", true) !== false, v => api.settings.set("streamQuality", v)))
        ];
    }
});
