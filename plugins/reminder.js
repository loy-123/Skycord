// Reminders: set a personal reminder, shown as a Skycord notice when it's due.
//   In any message box type:  ;remind 10m take a break   ;remind 2h meeting   ;remind 1d call mom
// The ;remind message is NOT sent. Reminders survive a reload (re-armed on start; overdue ones fire at once).
window.Skycord.definePlugin({
    id: "reminder",
    name: "Reminders",
    description: "Set personal reminders with ;remind 10m text (s/m/h/d). They pop up as a Skycord notice when due and survive a reload.",
    author: "Skycord",
    version: "1.0.0",
    category: "Tools",
    enabledByDefault: true,
    webpack: false,

    start(api) {
        const UNITS = { s: 1e3, m: 6e4, h: 36e5, d: 864e5 };
        const timers = new Map();
        const list = () => { const v = api.settings.get("list", []); return Array.isArray(v) ? v : []; };
        const saveList = a => api.settings.set("list", a);
        const fmt = ms => ms >= 864e5 ? Math.round(ms / 864e5) + "d" : ms >= 36e5 ? Math.round(ms / 36e5) + "h" : ms >= 6e4 ? Math.round(ms / 6e4) + "m" : Math.max(1, Math.round(ms / 1e3)) + "s";

        let audioCtx = null;
        const chime = () => {
            try {
                if (!audioCtx || audioCtx.state === "closed") audioCtx = new (window.AudioContext || window.webkitAudioContext)();
                if (audioCtx.state === "suspended") audioCtx.resume().catch(() => { });
                const o = audioCtx.createOscillator(), g = audioCtx.createGain();
                o.connect(g); g.connect(audioCtx.destination);
                o.type = "sine"; o.frequency.value = 880;
                const t = audioCtx.currentTime;
                g.gain.setValueAtTime(0.0001, t);
                g.gain.exponentialRampToValueAtTime(0.2, t + 0.02);
                g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
                o.start(t); o.stop(t + 0.52);
            } catch { }
        };

        const fire = r => {
            timers.delete(r.id);
            saveList(list().filter(x => x.id !== r.id));
            api.toast("⏰ Reminder: " + r.text, "#9dbfea", 12000);
            chime();
            if (this.__draw) this.__draw();
        };
        const MAX_TIMEOUT = 2147483647;
        const arm = r => {
            if (timers.has(r.id)) { clearTimeout(timers.get(r.id)); timers.delete(r.id); }
            const delay = r.at - Date.now();
            if (delay <= 0) return fire(r);
            if (delay > MAX_TIMEOUT) {
                timers.set(r.id, setTimeout(() => arm(r), MAX_TIMEOUT));
            } else {
                timers.set(r.id, setTimeout(() => fire(r), delay));
            }
        };
        const cancelReminder = id => {
            if (timers.has(id)) { clearTimeout(timers.get(id)); timers.delete(id); }
            saveList(list().filter(x => x.id !== id));
            if (this.__draw) this.__draw();
        };

        // Coalesce overdue startup reminders into one chime + summary toast
        const bootItems = list();
        const now0 = Date.now();
        const overdue = bootItems.filter(r => r.at <= now0);
        const upcoming = bootItems.filter(r => r.at > now0);
        if (overdue.length) {
            saveList(upcoming);
            const summary = overdue.length === 1
                ? "⏰ Reminder: " + overdue[0].text
                : "⏰ " + overdue.length + " overdue reminders: " + overdue.map(x => x.text).slice(0, 3).join(" · ") + (overdue.length > 3 ? "…" : "");
            api.toast(summary, "#9dbfea", 12000);
            chime();
        }
        for (const r of upcoming) arm(r);

        api.cleanup(() => {
            for (const t of timers.values()) clearTimeout(t);
            timers.clear();
            if (audioCtx) { try { audioCtx.close().catch(() => { }); } catch { } audioCtx = null; }
            this.__draw = null;
            this.__cancel = null;
            this.__add = null;
        });

        const addReminder = (ms, text) => {
            const r = { id: Date.now() + "-" + Math.random().toString(36).slice(2, 6), at: Date.now() + ms, text: text.slice(0, 200) };
            saveList(list().concat([r]));
            arm(r);
            api.toast("Reminder set for " + fmt(ms) + " from now", "#4e5058", 2500);
            if (this.__draw) this.__draw();
        };
        this.__add = addReminder;
        this.__cancel = cancelReminder;

        api.messages.onSend((msg, ctx) => {
            if (ctx.edit || typeof msg.content !== "string") return;
            const m = /^;remind(?:er)?\s+(\d{1,4})\s*([smhd])\s+([\s\S]+)/i.exec(msg.content.trim());
            if (!m) return;
            const qty = Number(m[1]);
            if (!qty || qty <= 0) {
                api.toast("Reminder duration must be greater than 0", "#e8c478", 2400);
                return false;
            }
            const ms = Math.min(qty * UNITS[m[2].toLowerCase()], 30 * 864e5);
            addReminder(ms, m[3].trim());
            return false; // don't send the command as a message
        }, 8);
    },

    options(api) {
        const { h } = api.ui;
        const list = () => { const v = api.settings.get("list", []); return Array.isArray(v) ? v : []; };
        const view = h("div");
        const minutes = api.ui.input(10, () => { }, "10", "number");
        minutes.min = "1";
        const text = api.ui.input("", () => { }, "what to remember");
        text.style.width = "180px";
        const addBtn = h("button", { type: "button", class: "fc-btn", style: "height:28px" }, "Add");
        addBtn.addEventListener("click", () => {
            if (!this.__add) { api.toast("Enable Reminders first", "#e8c478", 1800); return; }
            const mins = Math.max(1, Math.round(Number(minutes.value) || 0));
            const t = (text.value || "").trim();
            if (!t) return;
            this.__add(mins * 60000, t);
            text.value = "";
            draw();
        });
        const listWrap = h("div");
        const fmtLeft = ms => ms >= 60000 ? Math.ceil(ms / 60000) + "m" : Math.max(1, Math.ceil(ms / 1000)) + "s";
        const draw = () => {
            const items = list().slice().sort((a, b) => a.at - b.at);
            listWrap.replaceChildren(
                items.length ? h("div", null, items.map(r => {
                    const left = Math.max(0, r.at - Date.now());
                    const row = h("div", { style: "display:flex;align-items:center;gap:10px;padding:6px 0;border-bottom:1px solid var(--ig-child-border,#161616);font-size:12px" },
                        h("b", { style: "color:var(--ig-accent,#9dbfea);min-width:34px" }, fmtLeft(left)),
                        h("span", { style: "flex:1;min-width:0" }, r.text));
                    const del = h("button", { type: "button", class: "fc-btn sec", style: "height:24px;padding:0 9px;font-size:11px" }, "Cancel");
                    del.addEventListener("click", () => { if (this.__cancel) this.__cancel(r.id); else { api.settings.set("list", list().filter(x => x.id !== r.id)); draw(); } });
                    row.append(del);
                    return row;
                })) : api.ui.note("No active reminders. Set one above, or type “;remind 10m text” in any chat."));
        };
        view.append(
            h("div", { style: "display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px" }, "In", minutes, "min:", text, addBtn),
            listWrap
        );
        const liveIv = setInterval(() => {
            if (!view.isConnected) { clearInterval(liveIv); return; }
            if (list().length) draw();
        }, 10000);
        this.__draw = draw;
        draw();
        return [view];
    }
});
