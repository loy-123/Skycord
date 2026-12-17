// Image Tools: hover an image in chat to get Copy / Save / Open buttons, and scroll to zoom the full-size view.
window.Skycord.definePlugin({
    id: "image-tools",
    name: "Image Tools",
    description: "Hover a chat image for Copy / Save / Open buttons, and scroll on the full-size image to zoom.",
    author: "Skycord",
    version: "1.0.0",
    category: "Tools",
    enabledByDefault: false,
    webpack: false,

    start(api) {
        const { h } = api.ui;
        // ----- hover toolbar on message images -----
        const bar = h("div", { id: "skycord-imgtools" });
        bar.style.cssText = "position:fixed;z-index:9999;display:none;gap:3px;padding:3px;border-radius:8px;background:rgba(10,10,10,.85);border:1px solid var(--ig-border,#202020)";
        const mk = (label, fn) => { const b = h("button", { type: "button", style: "all:unset;cursor:pointer;padding:3px 8px;border-radius:5px;color:#dbdee1;font:600 11px var(--ig-font,ui-monospace,monospace)" }, label); b.addEventListener("mouseenter", () => b.style.background = "rgba(255,255,255,.1)"); b.addEventListener("mouseleave", () => b.style.background = ""); b.addEventListener("click", e => { e.stopPropagation(); e.preventDefault(); fn(); }); return b; };
        let curSrc = "";
        const fullSrc = s => {
            try {
                const u = new URL(s);
                u.searchParams.delete("width");
                u.searchParams.delete("height");
                u.searchParams.delete("size");
                return u.toString();
            } catch {
                return s;
            }
        };
        const toPngBlob = async blob => {
            if (blob.type === "image/png") return blob;
            const bmp = await createImageBitmap(blob);
            try {
                const cv = document.createElement("canvas");
                cv.width = bmp.width; cv.height = bmp.height;
                const ctx = cv.getContext("2d");
                ctx.drawImage(bmp, 0, 0);
                return await new Promise((res, rej) => cv.toBlob(b => b ? res(b) : rej(new Error("toBlob failed")), "image/png"));
            } finally {
                try { bmp.close(); } catch { }
            }
        };
        const copyBtn = mk("Copy", async () => {
            if (!curSrc) return;
            try {
                const r = await fetch(curSrc);
                if (!r.ok) throw new Error("HTTP " + r.status);
                const png = await toPngBlob(await r.blob());
                await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
                api.toast("Image copied", "#80d09c", 1800);
            } catch {
                try { await navigator.clipboard.writeText(curSrc); api.toast("Copied image link", "#80d09c", 1800); }
                catch { api.toast("Couldn't copy", "#e88080", 2000); }
            }
        });
        const saveBtn = mk("Save", async () => {
            if (!curSrc) return;
            const fname = (curSrc.split("/").pop() || "image.png").split("?")[0] || "image.png";
            try {
                const r = await fetch(curSrc);
                if (!r.ok) throw new Error("HTTP " + r.status);
                const blob = await r.blob();
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url; a.download = fname;
                document.body.append(a); a.click(); a.remove();
                setTimeout(() => URL.revokeObjectURL(url), 5000);
            } catch {
                try { window.open(curSrc, "_blank", "noopener,noreferrer"); } catch { }
            }
        });
        const openBtn = mk("Open", () => { if (!curSrc) return; try { window.open(curSrc, "_blank", "noopener,noreferrer"); } catch { } });
        bar.append(copyBtn, saveBtn, openBtn);
        document.body.append(bar);
        let hideT = null;
        api.cleanup(() => { clearTimeout(hideT); hideT = null; bar.remove(); });
        const hide = () => { bar.style.display = "none"; };
        api.on(document, "mouseover", e => {
            const t = e.target;
            if (t === bar || (t.closest && t.closest("#skycord-imgtools"))) { clearTimeout(hideT); return; }
            const img = t.closest && t.closest('li[id^="chat-messages-"] img[src*="cdn.discordapp"], li[id^="chat-messages-"] img[src*="media.discordapp"], [class*="imageWrapper"] img, [class*="imageContainer"] img');
            if (img && img.closest && !img.closest("#skycord-panel") && img.naturalWidth > 40) {
                curSrc = fullSrc(img.currentSrc || img.src);
                const r = img.getBoundingClientRect();
                bar.style.display = "flex";
                bar.style.left = Math.max(8, r.right - (bar.offsetWidth || 150) - 6) + "px";
                bar.style.top = Math.max(8, r.top + 6) + "px";
                clearTimeout(hideT);
            } else if (bar.style.display !== "none") { clearTimeout(hideT); hideT = setTimeout(hide, 200); }
        }, true);
        api.on(document, "scroll", hide, true);

        // ----- scroll-to-zoom on the opened (lightbox) image only -----
        api.on(document, "wheel", e => {
            if (!api.settings.get("zoom", true)) return;
            const img = e.target && e.target.closest && e.target.closest('[class*="zoomLens"] img, [class*="carouselModal"] img, [class*="mediaViewer"] img, [class*="imageWrapper"] img, [aria-label="Image"] img');
            if (!img || img.closest("#skycord-panel") || img.closest('li[id^="chat-messages-"]') || img.closest('[class*="standardSidebarView"]')) return;
            if (!img.closest('[class*="carouselModal"], [class*="mediaViewer"], [role="dialog"][aria-modal="true"], [class*="modal_"]')) return;
            e.preventDefault();
            const cur = Number(img.__bcZoom || 1);
            const next = Math.min(8, Math.max(1, cur * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
            img.__bcZoom = next;
            img.style.transform = next > 1.01 ? "scale(" + next + ")" : "";
            img.style.transition = "transform .08s";
            img.style.cursor = next > 1.01 ? "zoom-out" : "zoom-in";
        }, { passive: false });
    },

    options(api) {
        return [
            api.ui.row("Scroll to zoom the full-size image", api.ui.toggle(api.settings.get("zoom", true), v => api.settings.set("zoom", v))),
            api.ui.note("Hover an image in chat for Copy / Save / Open. Open an image, then scroll to zoom in and out.")
        ];
    }
});
