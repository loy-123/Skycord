// Pause GIFs: freezes animated GIFs and GIF avatars until you hover them (quieter chat, less CPU).
// Discord already pauses on some, this covers message images and avatars; animated custom emoji get a hover-to-play.
window.Skycord.definePlugin({
    id: "pause-gifs",
    name: "Pause GIFs",
    description: "Freezes GIFs in chat (and animated avatars) until you hover them. Quieter, lighter on the CPU.",
    author: "Skycord",
    version: "1.0.0",
    category: "Look",
    enabledByDefault: false,
    webpack: false,

    start(api) {
        const ac = new AbortController();
        const stillUrlFor = src => {
            if (!src || src.startsWith("data:") || src.startsWith("blob:")) return null;
            try {
                const u = new URL(src);
                const h = u.hostname.toLowerCase();
                const isDiscordCdn = h === "cdn.discordapp.com" || h === "media.discordapp.net" || h.endsWith(".discordapp.net") || h.endsWith(".discordapp.com");
                if (!isDiscordCdn) return null;
                if (u.searchParams.get("animated") === "true") {
                    u.searchParams.set("animated", "false");
                    return u.toString();
                }
                if (/\.gif$/i.test(u.pathname) || /\/a_/.test(u.pathname) || u.searchParams.get("format") === "gif") {
                    u.pathname = u.pathname.replace(/\.gif$/i, ".webp");
                    if (u.searchParams.get("format") === "gif") u.searchParams.set("format", "webp");
                    u.searchParams.set("animated", "false");
                    return u.toString();
                }
            } catch { }
            return null;
        };

        const freezeImg = img => {
            if (img.__bcFrozen || img.closest("#skycord-panel")) return;
            const orig = img.getAttribute("src") || img.src || "";
            const still = stillUrlFor(orig);
            if (!still || still === orig) return;
            img.__bcGifSrc = orig;
            img.__bcStillSrc = still;
            img.__bcFrozen = true;
            img.setAttribute("data-bc-gif", "1");
            img.src = still;
            img.addEventListener("mouseenter", () => { if (img.__bcFrozen && img.__bcGifSrc) img.src = img.__bcGifSrc; }, { signal: ac.signal });
            img.addEventListener("mouseleave", () => { if (img.__bcFrozen && api.settings.get("on", true) && img.__bcStillSrc) img.src = img.__bcStillSrc; }, { signal: ac.signal });
        };

        const isLoopGifVideo = v => !v.controls && (v.loop || v.muted) && !!v.closest('li[id^="chat-messages-"], [class*="imageWrapper"], [class*="embedVideo"], [class*="gif_"]');
        const freezeVideo = v => {
            if (v.__bcGifVid || v.closest("#skycord-panel") || !isLoopGifVideo(v)) return;
            v.__bcGifVid = true;
            v.setAttribute("data-bc-gifv", "1");
            try { v.pause(); } catch { }
            v.addEventListener("play", () => {
                if (v.__bcGifVid && api.settings.get("on", true) && !v.__bcHover) {
                    try { v.pause(); } catch { }
                }
            }, { signal: ac.signal });
            v.addEventListener("mouseenter", () => { v.__bcHover = true; try { v.play().catch(() => { }); } catch { } }, { signal: ac.signal });
            v.addEventListener("mouseleave", () => { v.__bcHover = false; if (api.settings.get("on", true)) { try { v.pause(); } catch { } } }, { signal: ac.signal });
        };

        const unfreezeAll = () => {
            for (const img of document.querySelectorAll("img[data-bc-gif]")) {
                if (img.__bcGifSrc) img.src = img.__bcGifSrc;
                img.removeAttribute("data-bc-gif");
                delete img.__bcFrozen;
                delete img.__bcGifSrc;
                delete img.__bcStillSrc;
            }
            for (const v of document.querySelectorAll("video[data-bc-gifv]")) {
                v.removeAttribute("data-bc-gifv");
                delete v.__bcGifVid;
                delete v.__bcHover;
                try { v.play().catch(() => { }); } catch { }
            }
        };

        const scan = () => {
            if (document.hidden) return;
            if (!api.settings.get("on", true)) { unfreezeAll(); return; }
            for (const img of document.querySelectorAll('li[id^="chat-messages-"] img:not([data-bc-gif]), img[class*="avatar"]:not([data-bc-gif]), [class*="imageWrapper"] img:not([data-bc-gif])')) {
                freezeImg(img);
            }
            for (const v of document.querySelectorAll('li[id^="chat-messages-"] video:not([data-bc-gifv]), [class*="imageWrapper"] video:not([data-bc-gifv])')) {
                freezeVideo(v);
            }
        };
        this.__refresh = scan;
        api.dom.observe(scan, { throttle: 750 });
        api.cleanup(() => {
            ac.abort();
            this.__refresh = null;
            unfreezeAll();
        });
    },

    options(api) {
        return [
            api.ui.row("Freeze GIFs until hover", api.ui.toggle(api.settings.get("on", true), v => { api.settings.set("on", v); if (this.__refresh) this.__refresh(); })),
            api.ui.note("Hover a frozen GIF, Tenor clip, or animated avatar to play it; move away to freeze it again.")
        ];
    }
});
