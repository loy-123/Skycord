// Media Volume: videos and audio files in chat start at your volume instead of full blast,
// and starting one pauses the others.
window.Skycord.definePlugin({
    id: "media-volume",
    name: "Media Volume",
    description: "Videos and audio in chat start at your chosen volume (not 100%), and playing one pauses the others.",
    author: "Skycord",
    version: "1.0.0",
    enabledByDefault: true,
    webpack: false,

    start(api) {
        const seen = new WeakSet();
        const ac = new AbortController();
        const vol = () => Math.min(100, Math.max(0, Number(api.settings.get("volume", 30)))) / 100;
        const inChat = el => !!el.closest('li[id^="chat-messages-"], [class*="imageWrapper"], [class*="mosaicItem"], [class*="modal"], [class*="layer"]');
        const isSilentGif = el => el.muted || (el.tagName === "VIDEO" && el.loop && !el.controls) || !!el.closest('[class*="gif_"], [class*="gifFavoriteButton"]');
        const applyVol = el => {
            if (el.__bcUser || isSilentGif(el)) return;
            el.__bcApplying = true;
            try { el.volume = vol(); } catch { }
            queueMicrotask(() => { el.__bcApplying = false; });
        };
        const setup = el => {
            el.setAttribute("data-bc-mv", "1");
            if (seen.has(el) || !inChat(el) || isSilentGif(el)) return;
            seen.add(el);
            applyVol(el);
            // Discord's player may reset volume on mount/metadata load; apply ours until user manually changes it
            el.addEventListener("loadedmetadata", () => applyVol(el), { signal: ac.signal });
            el.addEventListener("play", () => applyVol(el), { once: true, signal: ac.signal });
            el.addEventListener("volumechange", () => {
                if (el.__bcApplying) return;
                if (!el.paused || el.currentTime > 0) el.__bcUser = true;
            }, { signal: ac.signal });
        };
        const scan = () => { for (const el of document.querySelectorAll("video:not([data-bc-mv]), audio:not([data-bc-mv])")) setup(el); };
        api.dom.observe(scan, { throttle: 1000 }); // shared core watcher

        api.on(document, "play", e => {
            const el = e.target;
            if (!(el instanceof HTMLMediaElement)) return;
            if (isSilentGif(el)) return;
            setup(el);
            if (!api.settings.get("exclusive", true)) return;
            for (const o of document.querySelectorAll("video, audio")) {
                if (o !== el && !o.paused && inChat(o) && !isSilentGif(o)) { try { o.pause(); } catch { } }
            }
        }, true);

        api.cleanup(() => {
            ac.abort();
            for (const el of document.querySelectorAll("[data-bc-mv]")) {
                el.removeAttribute("data-bc-mv");
                delete el.__bcUser;
                delete el.__bcApplying;
            }
        });
    },

    options(api) {
        const label = api.ui.h("span", null, api.settings.get("volume", 30) + "%");
        const slider = api.ui.h("input", { type: "range", min: "0", max: "100", step: "5" });
        slider.value = String(api.settings.get("volume", 30));
        slider.style.cssText = "width:160px;accent-color:#5865f2";
        slider.addEventListener("input", () => { label.textContent = slider.value + "%"; api.settings.set("volume", Number(slider.value)); });
        return [
            api.ui.row("Start volume", api.ui.h("div", { style: "display:flex;align-items:center;gap:10px" }, slider, label)),
            api.ui.row("Pause other media when one starts", api.ui.toggle(api.settings.get("exclusive", true), v => api.settings.set("exclusive", v))),
            api.ui.note("Changing the volume in a player still works as usual; this only sets where each new video starts.")
        ];
    }
});
