// Confetti: a burst of confetti when a celebration word shows up (gg, congrats, 🎉, happy birthday),
// or any time you press Ctrl+Alt+C. Purely a local visual.
window.Skycord.definePlugin({
    id: "confetti",
    name: "Confetti",
    description: "A little confetti burst on “gg”, “congrats”, 🎉 or birthday wishes — or press Ctrl+Alt+C any time.",
    author: "Skycord",
    version: "1.0.0",
    category: "Fun",
    enabledByDefault: false,
    webpack: false,

    start(api) {
        const canvas = document.createElement("canvas");
        canvas.style.cssText = "position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:99998;display:none";
        document.body.append(canvas);
        const ctx = canvas.getContext("2d");
        api.cleanup(() => {
            if (raf) { cancelAnimationFrame(raf); raf = 0; }
            parts = [];
            canvas.remove();
            for (const li of document.querySelectorAll("li[data-bc-conf]")) li.removeAttribute("data-bc-conf");
            this.__burst = null;
        });
        let parts = [], raf = 0, sized = false;
        const colors = ["#9dbfea", "#f2a9bc", "#80d09c", "#e8c478", "#c9a9f2", "#ffffff"];
        const resize = () => { const d = window.devicePixelRatio || 1; canvas.width = innerWidth * d; canvas.height = innerHeight * d; ctx.setTransform(d, 0, 0, d, 0, 0); sized = true; };
        api.on(window, "resize", () => { if (parts.length) resize(); else sized = false; });

        const burst = (x, y, n) => {
            if (!sized) resize();
            canvas.style.display = "block";
            for (let i = 0; i < n; i++) {
                const a = Math.random() * Math.PI * 2, sp = 3 + Math.random() * 7;
                parts.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 3, g: 0.12 + Math.random() * 0.1,
                    s: 4 + Math.random() * 5, rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 0.3, c: colors[i % colors.length], life: 1 });
            }
            if (!raf) raf = requestAnimationFrame(loop);
        };
        this.__burst = () => burst(innerWidth / 2, innerHeight / 3, 140);
        const loop = () => {
            ctx.clearRect(0, 0, innerWidth, innerHeight);
            parts = parts.filter(p => p.life > 0 && p.y < innerHeight + 30);
            for (const p of parts) {
                p.vy += p.g; p.x += p.vx; p.y += p.vy; p.vx *= 0.99; p.rot += p.vr; p.life -= 0.006;
                ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.globalAlpha = Math.max(0, Math.min(1, p.life));
                ctx.fillStyle = p.c; ctx.fillRect(-p.s / 2, -p.s / 2, p.s, p.s * 0.6); ctx.restore();
            }
            if (parts.length) raf = requestAnimationFrame(loop); else { raf = 0; ctx.clearRect(0, 0, innerWidth, innerHeight); canvas.style.display = "none"; }
        };

        api.on(window, "keydown", e => { if (e.ctrlKey && e.altKey && !e.shiftKey && e.key.toLowerCase() === "c") { e.preventDefault(); burst(innerWidth / 2, innerHeight / 3, 140); } });

        const s0 = Date.now();
        const RE = /(^|\s)(gg|congrats|congratulations|🎉|🥳|happy birthday|pog)(\s|$|[!.,?])/i;
        const snowflakeMs = id => { try { return Number((BigInt(id) >> 22n) + 1420070400000n); } catch { return 0; } };
        const seenIds = new Set();
        const tryCelebrate = (id, text, rect) => {
            if (!api.settings.get("onWords", true) || !text || !RE.test(text)) return;
            if (id && seenIds.has(id)) return;
            const ts = id ? snowflakeMs(id) : Date.now();
            if (ts && ts < s0 + 1500) return; // Never fire on historical messages loaded on channel switch
            if (id) { seenIds.add(id); if (seenIds.size > 400) seenIds.delete(seenIds.keys().next().value); }
            const cx = rect ? (rect.left + rect.width / 2) : (innerWidth / 2);
            const cy = rect ? (rect.top + rect.height / 2) : (innerHeight / 3);
            burst(cx, cy, 90);
        };

        let fluxUsed = false;
        try {
            if (api.flux && api.flux.get()) {
                fluxUsed = true;
                api.flux.subscribe("MESSAGE_CREATE", ev => {
                    const m = ev && ev.message;
                    if (!m || !m.id || !m.content || document.hidden) return;
                    const li = document.getElementById(`chat-messages-${m.channel_id}-${m.id}`);
                    if (!li) return; // only celebrate messages in the open channel
                    tryCelebrate(String(m.id), m.content, li.getBoundingClientRect());
                });
            }
        } catch { }

        if (!fluxUsed) {
            api.dom.observe(() => {
                if (!api.settings.get("onWords", true) || document.hidden) return;
                const msgs = [...document.querySelectorAll('li[id^="chat-messages-"]:not([data-bc-conf])')].slice(-6);
                for (const li of msgs) {
                    li.setAttribute("data-bc-conf", "1");
                    const id = (li.id || "").split("-").pop();
                    const c = li.querySelector('[id^="message-content-"]');
                    if (c) tryCelebrate(id, c.textContent || "", li.getBoundingClientRect());
                }
            }, { throttle: 1000 });
        }
    },

    options(api) {
        const testBtn = api.ui.h("button", { type: "button", class: "fc-btn", style: "height:28px" }, "Test 🎉");
        testBtn.addEventListener("click", () => {
            if (this.__burst) this.__burst();
            else api.toast("Enable the Confetti plugin first to preview!", "#e8c478");
        });
        return [
            api.ui.row("Confetti on celebration words (gg, congrats, 🎉)", api.ui.toggle(api.settings.get("onWords", true), v => api.settings.set("onWords", v))),
            api.ui.row("Try it", testBtn),
            api.ui.note("You can always set it off with Ctrl+Alt+C.")
        ];
    }
});
