// Image Tools: adds Copy / Save / Open Full Size options to the right-click context menu on images,
// avatars, banners & server icons, plus scroll-to-zoom on opened full-size lightbox images.
window.Skycord.definePlugin({
    id: "image-tools",
    name: "Image Tools",
    description: "Right-click any image, avatar, or banner for Copy / Save / Open Full Size in the context menu, and scroll to zoom.",
    author: "Skycord",
    version: "2.0.0",
    category: "Tools",
    enabledByDefault: false,
    webpack: false,

    start(api) {
        const { h } = api.ui;

        api.addStyle(`
            .sc-it-sep {
                height: 1px;
                margin: 4px 8px;
                background: var(--background-modifier-accent, rgba(255,255,255,0.08));
            }
            .sc-it-item {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 10px;
                min-height: 30px;
                padding: 6px 8px;
                margin: 2px 0;
                border-radius: 4px;
                cursor: pointer;
                font-family: var(--font-primary, "gg sans", system-ui, sans-serif);
                font-size: 14px;
                font-weight: 500;
                line-height: 18px;
                color: var(--interactive-normal, #dbdee1);
                user-select: none;
                box-sizing: border-box;
            }
            .sc-it-item:hover {
                background: var(--brand-experiment, #5865f2);
                color: #ffffff;
            }
            .sc-it-item svg {
                width: 16px;
                height: 16px;
                flex: none;
                stroke: currentColor;
                fill: none;
                stroke-width: 2;
                stroke-linecap: round;
                stroke-linejoin: round;
                opacity: 0.9;
            }
            #sc-it-fallback {
                position: fixed;
                z-index: 100005;
                min-width: 188px;
                padding: 6px 8px;
                border-radius: 6px;
                background: var(--background-floating, #111214);
                border: 1px solid rgba(255,255,255,0.08);
                box-shadow: 0 8px 24px rgba(0,0,0,0.55);
                box-sizing: border-box;
            }
        `);

        const fullSrc = s => {
            try {
                const u = new URL(s);
                const isProfileAsset = /\/(avatars|banners|icons|splashes)\//.test(u.pathname);
                u.searchParams.delete("width");
                u.searchParams.delete("height");
                if (isProfileAsset) {
                    u.searchParams.set("size", "4096");
                    const isAnim = /\/a_/.test(u.pathname) || /\.gif$/i.test(u.pathname) || u.searchParams.get("animated") === "true";
                    if (!isAnim) u.pathname = u.pathname.replace(/\.(webp|jpe?g)$/i, ".png");
                    else if (/\/a_/.test(u.pathname) && !/\.gif$/i.test(u.pathname)) u.pathname = u.pathname.replace(/\.(webp|png|jpe?g)$/i, ".gif");
                } else {
                    u.searchParams.delete("size");
                }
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

        const doCopy = async src => {
            if (!src) return;
            try {
                const r = await fetch(src);
                if (!r.ok) throw new Error("HTTP " + r.status);
                const png = await toPngBlob(await r.blob());
                await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
                api.toast("Image copied", "#80d09c", 1800);
            } catch {
                try { await navigator.clipboard.writeText(src); api.toast("Copied image link", "#80d09c", 1800); }
                catch { api.toast("Couldn't copy", "#e88080", 2000); }
            }
        };

        const doSave = async src => {
            if (!src) return;
            const fname = (src.split("/").pop() || "image.png").split("?")[0] || "image.png";
            if (window.SkycordNative && typeof window.SkycordNative.downloadFile === "function") {
                try {
                    window.SkycordNative.downloadFile(src, fname);
                    api.toast("Downloading " + fname, "#80d09c", 1800);
                    return;
                } catch { }
            }
            try {
                const r = await fetch(src);
                if (!r.ok) throw new Error("HTTP " + r.status);
                const blob = await r.blob();
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url; a.download = fname;
                document.body.append(a); a.click(); a.remove();
                setTimeout(() => URL.revokeObjectURL(url), 5000);
                api.toast("Saved " + fname, "#80d09c", 1800);
            } catch {
                try { window.open(src, "_blank", "noopener,noreferrer"); } catch { }
            }
        };

        const doOpen = src => {
            if (!src) return;
            try { window.open(src, "_blank", "noopener,noreferrer"); } catch { }
        };

        const closeDiscordMenu = () => {
            try {
                document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true }));
            } catch { }
        };

        let fallbackMenu = null;
        const onFallbackScroll = () => closeFallback();
        const closeFallback = () => {
            if (!fallbackMenu) return;
            fallbackMenu.remove();
            fallbackMenu = null;
            document.removeEventListener("scroll", onFallbackScroll, true);
        };

        const ICO = {
            copy: `<svg viewBox="0 0 24 24"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`,
            save: `<svg viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M7 10l5 5 5-5"/><path d="M12 15V3"/></svg>`,
            open: `<svg viewBox="0 0 24 24"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><path d="M15 3h6v6"/><path d="M10 14L21 3"/></svg>`
        };

        const buildItems = (src, closeFn) => {
            const mkItem = (label, iconSvg, action) => {
                const el = h("div", { class: "sc-it-item", role: "menuitem", tabindex: "-1" });
                el.innerHTML = `<span>${label}</span>${iconSvg}`;
                el.addEventListener("click", ev => {
                    ev.preventDefault();
                    ev.stopPropagation();
                    closeFn();
                    action();
                });
                return el;
            };
            return [
                mkItem("Copy Image (Full Size)", ICO.copy, () => doCopy(src)),
                mkItem("Save Image (Full Size)", ICO.save, () => doSave(src)),
                mkItem("Open Full Size", ICO.open, () => doOpen(src))
            ];
        };

        const extractImageSrc = target => {
            if (!target || !target.closest) return "";
            if (target.closest("#skycord-panel, #sc-it-fallback")) return "";
            // 1. Direct IMG element (skip tiny emojis / reaction icons)
            const img = target.tagName === "IMG"
                ? target
                : (target.closest('[class*="imageWrapper"], [class*="imageContainer"], [class*="avatar"], [class*="clickable_"]')?.querySelector("img") || null);
            if (img) {
                const s = img.currentSrc || img.src || "";
                const isEmoji = /\/emojis\//i.test(s) || img.classList.contains("emoji") || !!img.closest('[class*="reaction"]');
                if (!isEmoji && /^https?:\/\//i.test(s) && (img.naturalWidth > 28 || /\/(avatars|banners|icons|attachments)\//i.test(s))) {
                    return fullSrc(s);
                }
            }
            // 2. CSS background-image (profile banners)
            const bgEl = target.closest('[class*="banner_"], [class*="bannerImage"], [class*="profileBanner"], [style*="background-image"]');
            if (bgEl) {
                const m = /url\(["']?(https?:\/\/[^"')]+)["']?\)/i.exec(getComputedStyle(bgEl).backgroundImage || "");
                if (m && m[1]) return fullSrc(m[1]);
            }
            return "";
        };

        const findOpenDiscordMenu = () => {
            const menus = document.querySelectorAll('[role="menu"]');
            for (let i = menus.length - 1; i >= 0; i--) {
                const m = menus[i];
                if (!m.closest("#skycord-panel") && !m.closest("#sc-it-fallback") && m.offsetHeight > 0) {
                    return m;
                }
            }
            return null;
        };

        const injectIntoMenu = (menu, src) => {
            if (!menu || !menu.isConnected) return false;
            const scroller = menu.querySelector('[class*="scroller_"]') || menu;
            // Remove any previous injection in this menu
            scroller.querySelectorAll("[data-sc-it]").forEach(n => n.remove());

            const sep = h("div", { class: "sc-it-sep", "data-sc-it": "1" });
            const group = h("div", { role: "group", "data-sc-it": "1" });
            for (const item of buildItems(src, closeDiscordMenu)) group.append(item);
            scroller.append(sep, group);

            // Keep menu inside viewport vertically after adding items
            requestAnimationFrame(() => {
                if (!menu.isConnected) return;
                const layer = menu.closest('[class*="layer_"]');
                const rect = menu.getBoundingClientRect();
                if (rect.bottom > window.innerHeight - 10 && layer) {
                    const shift = rect.bottom - (window.innerHeight - 10);
                    const curTop = parseFloat(layer.style.top || "0");
                    if (!Number.isNaN(curTop) && curTop > 0) {
                        layer.style.top = Math.max(8, curTop - shift) + "px";
                    }
                }
            });
            return true;
        };

        const openFallbackMenu = (x, y, src) => {
            closeFallback();
            const el = h("div", { id: "sc-it-fallback", role: "menu" });
            for (const item of buildItems(src, closeFallback)) el.append(item);
            el.style.left = "-9999px";
            el.style.top = "-9999px";
            document.body.append(el);
            const r = el.getBoundingClientRect();
            el.style.left = Math.max(8, Math.min(x, window.innerWidth - r.width - 8)) + "px";
            el.style.top = Math.max(8, Math.min(y, window.innerHeight - r.height - 8)) + "px";
            fallbackMenu = el;
            document.addEventListener("scroll", onFallbackScroll, { passive: true, capture: true });
        };

        let pendingInjectTimer = null;
        let menuObserver = null;
        const stopPendingInject = () => {
            if (pendingInjectTimer) { clearTimeout(pendingInjectTimer); pendingInjectTimer = null; }
            if (menuObserver) { menuObserver.disconnect(); menuObserver = null; }
        };

        api.on(document, "contextmenu", e => {
            closeFallback();
            stopPendingInject();
            const src = extractImageSrc(e.target);
            if (!src) return;

            const cx = e.clientX, cy = e.clientY;
            let injected = false;

            const tryAttach = () => {
                if (injected) return true;
                const menu = findOpenDiscordMenu();
                if (menu) {
                    injected = injectIntoMenu(menu, src);
                    if (injected) stopPendingInject();
                    return injected;
                }
                return false;
            };

            // Watch briefly for Discord's native context menu to mount, then inject right into it
            menuObserver = new MutationObserver(() => { tryAttach(); });
            menuObserver.observe(document.body, { childList: true, subtree: true });

            setTimeout(() => { tryAttach(); }, 25);
            pendingInjectTimer = setTimeout(() => {
                stopPendingInject();
                if (!injected && !tryAttach()) {
                    openFallbackMenu(cx, cy, src);
                }
            }, 140);
        }, true);

        api.on(document, "mousedown", e => {
            if (fallbackMenu && e.target && !fallbackMenu.contains(e.target)) closeFallback();
        }, true);
        api.on(document, "touchstart", e => {
            if (fallbackMenu && e.target && !fallbackMenu.contains(e.target)) closeFallback();
        }, { passive: true, capture: true });
        api.on(document, "keydown", e => {
            if (e.key === "Escape" && fallbackMenu) closeFallback();
        }, true);

        // Mobile touchscreen support: long-press (520ms) any image, avatar, or banner -> Copy / Save / Open menu
        let lpTimer = 0, lpFiredAt = 0;
        if (window.__skycordInfo && window.__skycordInfo.mobile) {
            let sx = 0, sy = 0;
            const clearLp = () => { if (lpTimer) { clearTimeout(lpTimer); lpTimer = 0; } };
            api.on(document, "touchstart", e => {
                clearLp();
                if (!e.touches || e.touches.length !== 1) return;
                const src = extractImageSrc(e.target);
                if (!src) return;
                sx = e.touches[0].clientX;
                sy = e.touches[0].clientY;
                lpTimer = setTimeout(() => {
                    lpTimer = 0;
                    lpFiredAt = Date.now();
                    openFallbackMenu(sx, sy, src);
                }, 520);
            }, { passive: true, capture: true });
            api.on(document, "touchmove", e => {
                if (!lpTimer || !e.touches || !e.touches.length) return;
                if (Math.hypot(e.touches[0].clientX - sx, e.touches[0].clientY - sy) > 10) clearLp();
            }, { passive: true, capture: true });
            api.on(document, "touchend", clearLp, true);
            api.on(document, "touchcancel", clearLp, true);
            api.on(document, "click", e => {
                if (Date.now() - lpFiredAt < 450 && !(fallbackMenu && fallbackMenu.contains(e.target))) {
                    e.preventDefault();
                    e.stopPropagation();
                }
            }, true);
        }

        // ----- scroll-to-zoom on opened lightbox modal ONLY (never register non-passive wheel on document!) -----
        // Binding { passive: false } on document globally disables Chromium's GPU compositor scroll thread.
        // Instead we bind it lazily ONLY onto an open lightbox modal container and unbind immediately when closed.
        const MODAL_SEL = '[class*="carouselModal"], [class*="mediaViewer"], [role="dialog"][aria-modal="true"]';
        const IMG_SEL = '[class*="zoomLens"] img, [class*="carouselModal"] img, [class*="mediaViewer"] img, [class*="imageWrapper"] img, [aria-label="Image"] img';
        let zoomModal = null;
        const onModalWheel = e => {
            if (!api.settings.get("zoom", true)) return;
            const img = e.target && e.target.closest && e.target.closest(IMG_SEL);
            if (!img || img.closest("#skycord-panel") || img.closest('li[id^="chat-messages-"]') || img.closest('[class*="standardSidebarView"]')) return;
            e.preventDefault();
            const cur = Number(img.__bcZoom || 1);
            const next = Math.min(8, Math.max(1, cur * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
            img.__bcZoom = next;
            img.style.transform = next > 1.01 ? "scale(" + next + ")" : "";
            img.style.transition = "transform .08s";
            img.style.cursor = next > 1.01 ? "zoom-out" : "zoom-in";
        };
        const unbindZoomModal = () => {
            if (zoomModal) {
                zoomModal.removeEventListener("wheel", onModalWheel);
                zoomModal = null;
            }
        };
        api.on(document, "pointerover", e => {
            if (!api.settings.get("zoom", true)) return;
            const t = e.target;
            if (!t || t.tagName !== "IMG") {
                if (zoomModal && !zoomModal.isConnected) unbindZoomModal();
                return;
            }
            const cls = t.className;
            if (typeof cls === "string" && (cls.includes("avatar") || cls.includes("emoji") || cls.includes("icon"))) return;
            if (zoomModal && zoomModal.isConnected && zoomModal.contains(t)) return;
            const modal = t.closest && t.closest(MODAL_SEL);
            if (!modal || modal.closest("#skycord-panel")) {
                if (zoomModal && !zoomModal.isConnected) unbindZoomModal();
                return;
            }
            if (zoomModal !== modal) {
                unbindZoomModal();
                zoomModal = modal;
                zoomModal.addEventListener("wheel", onModalWheel, { passive: false });
            }
        }, { passive: true });

        api.cleanup(() => {
            if (lpTimer) { clearTimeout(lpTimer); lpTimer = 0; }
            stopPendingInject();
            closeFallback();
            unbindZoomModal();
        });
    },

    options(api) {
        return [
            api.ui.row("Scroll to zoom the full-size image", api.ui.toggle(api.settings.get("zoom", true), v => api.settings.set("zoom", v))),
            api.ui.note("Right-click any image, avatar, or profile banner for Copy / Save / Open Full Size inside the context menu. Open an image, then scroll to zoom.")
        ];
    }
});
