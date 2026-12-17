// Message Scheduler: schedule any Discord message to send automatically in the background
// via ";at 10m text", ";at 18:30 text", or the live Queue Manager popup (Ctrl+Shift+L).
window.Skycord.definePlugin({
    id: "message-scheduler",
    name: "Message Scheduler",
    description: "Schedule messages with ;at 10m / ;at 18:30 or the Ctrl+Shift+L Queue Manager — sends automatically even after switching channels.",
    author: "Skycord",
    version: "1.0.0",
    category: "Chat",
    enabledByDefault: true,
    webpack: true,

    start(api) {
        const loadQ = () => {
            const arr = api.settings.get("queue", []);
            return Array.isArray(arr) ? arr : [];
        };
        const saveQ = arr => api.settings.set("queue", arr.slice(0, 100));

        const getSender = () => api.webpack.findByProps(["sendMessage", "editMessage"], "sendMessage")
            || api.webpack.findByProps(["sendMessage", "receiveMessage"], "sendMessage");

        let sendingScheduled = 0;
        const sendToChannel = async (channelId, content) => {
            const mod = getSender();
            if (!mod || typeof mod.sendMessage !== "function") return false;
            sendingScheduled++;
            try {
                const res = mod.sendMessage(String(channelId), { content: String(content), tts: false, invalidEmojis: [], validNonShortcutEmojis: [] });
                if (res && typeof res.then === "function") await res;
                return true;
            } catch {
                return false;
            } finally {
                sendingScheduled = Math.max(0, sendingScheduled - 1);
            }
        };

        const parseWhen = token => {
            const s = String(token || "").trim().toLowerCase();
            const rel = /^(\d+(?:\.\d+)?)(s|m|h|d)$/.exec(s);
            if (rel) {
                const n = Number(rel[1]);
                const mult = rel[2] === "s" ? 1000 : rel[2] === "m" ? 60000 : rel[2] === "h" ? 3600000 : 86400000;
                return Date.now() + Math.max(5000, Math.round(n * mult));
            }
            const hm = /^(\d{1,2}):(\d{2})$/.exec(s);
            if (hm) {
                const hh = Number(hm[1]), mm = Number(hm[2]);
                if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
                    const d = new Date();
                    d.setHours(hh, mm, 0, 0);
                    if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
                    return d.getTime();
                }
            }
            return 0;
        };

        const channelLabel = cid => {
            try {
                const CS = api.stores.get("ChannelStore");
                const US = api.stores.get("UserStore");
                const ch = CS && CS.getChannel && CS.getChannel(cid);
                if (ch) {
                    if (ch.name) return "#" + ch.name;
                    const recs = Array.isArray(ch.recipients) ? ch.recipients : (Array.isArray(ch.rawRecipients) ? ch.rawRecipients.map(r => r && r.id) : []);
                    if (recs.length && US && US.getUser) {
                        const names = recs.map(id => {
                            const u = US.getUser(id);
                            return u ? (u.globalName || u.username) : null;
                        }).filter(Boolean);
                        if (names.length) return (names.length === 1 ? "@" : "DM: ") + names.slice(0, 3).join(", ");
                    }
                }
            } catch { }
            return "Channel " + String(cid).slice(-4);
        };

        const curChannelId = () => {
            try {
                const SC = api.stores.get("SelectedChannelStore");
                if (SC && SC.getChannelId) return SC.getChannelId();
            } catch { }
            const parts = location.pathname.split("/");
            return parts[3] || "";
        };

        // Intercept ";at <10m|18:30> <message>" right when sending
        api.messages.onSend((msg, ctx) => {
            if (sendingScheduled > 0) return;
            if (!msg || typeof msg.content !== "string" || ctx.edit) return;
            const m = /^;at\s+(\S+)\s+([\s\S]+)$/i.exec(msg.content.trim());
            if (!m) return;
            const at = parseWhen(m[1]);
            if (!at) {
                api.toast("Invalid schedule time. Use e.g. ;at 10m hello or ;at 18:30 hello", "#f25f66");
                return false;
            }
            const text = m[2].trim();
            if (!text) return false;
            const q = loadQ();
            q.push({ id: String(Date.now()) + Math.random().toString(36).slice(2, 6), channelId: ctx.channelId, where: channelLabel(ctx.channelId), content: text, at });
            q.sort((a, b) => a.at - b.at);
            saveQ(q);
            api.toast("Scheduled for " + new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }) + " (Ctrl+Shift+L)", "#4ade80");
            return false;
        }, 20);

        const inFlight = new Set();
        const tick = async () => {
            const q = loadQ();
            if (!q.length) return;
            const now = Date.now();
            const due = q.filter(x => x.at <= now && !inFlight.has(x.id));
            if (!due.length) {
                if (modal) renderModal();
                return;
            }
            for (const item of due) {
                inFlight.add(item.id);
                const ok = await sendToChannel(item.channelId, item.content);
                inFlight.delete(item.id);
                const cur = loadQ();
                if (ok) {
                    saveQ(cur.filter(x => x.id !== item.id));
                    api.toast("Sent scheduled message to " + (item.where || "channel"), "#ffffff");
                } else {
                    const tries = (item.tries || 0) + 1;
                    if (tries >= 3) {
                        saveQ(cur.filter(x => x.id !== item.id));
                        api.toast("Failed to send scheduled message to " + (item.where || "channel") + " after 3 tries", "#f25f66");
                    } else {
                        saveQ(cur.map(x => x.id === item.id ? { ...x, tries, at: Date.now() + 15000 } : x));
                        api.toast("Scheduled send failed — retrying in 15s (" + tries + "/3)", "#e8c478");
                    }
                }
            }
            if (modal) renderModal();
        };

        const iv = setInterval(tick, 1500);
        api.cleanup(() => { clearInterval(iv); inFlight.clear(); this.__openModal = null; closeModal(); });

        api.addStyle(`
            .sc-ms-bg {
                position: fixed; inset: 0; z-index: 100065; background: rgba(5,5,8,.74);
                display: flex; align-items: center; justify-content: center; padding: 18px;
            }
            .sc-ms-box {
                width: min(560px, calc(100vw - 32px)); max-height: min(580px, 82vh);
                display: flex; flex-direction: column; border-radius: 16px; overflow: hidden;
                background: #0d0d11; border: 1px solid rgba(255,255,255,.15);
                box-shadow: 0 28px 80px rgba(0,0,0,.85); color: #f4f4f5;
                font-family: "gg sans", "Inter", system-ui, sans-serif;
            }
            .sc-ms-head { display: flex; align-items: center; justify-content: space-between; padding: 14px 18px; border-bottom: 1px solid rgba(255,255,255,.08); }
            .sc-ms-head h3 { margin: 0; font: 700 16px "gg sans", "Inter", system-ui, sans-serif; color: #ffffff; }
            .sc-ms-form { display: flex; flex-direction: column; gap: 8px; padding: 14px 16px; border-bottom: 1px solid rgba(255,255,255,.08); background: rgba(255,255,255,.02); }
            .sc-ms-row { display: flex; gap: 8px; flex-wrap: wrap; }
            .sc-ms-in {
                height: 34px; padding: 0 11px; border-radius: 8px; background: rgba(255,255,255,.05);
                border: 1px solid rgba(255,255,255,.11); color: #ffffff; font: 500 12.5px "gg sans", "Inter", system-ui, sans-serif; outline: none;
            }
            .sc-ms-in:focus { border-color: rgba(255,255,255,.65); }
            .sc-ms-list { flex: 1; overflow-y: auto; padding: 12px 16px; display: flex; flex-direction: column; gap: 8px; }
            .sc-ms-item {
                padding: 10px 12px; border-radius: 11px; background: rgba(255,255,255,.03);
                border: 1px solid rgba(255,255,255,.085); display: flex; align-items: center; justify-content: space-between; gap: 10px;
            }
            .sc-ms-item b { font-size: 12.5px; color: #ffffff; display: block; }
            .sc-ms-item small { font: 500 11px ui-monospace, Consolas, monospace; color: #a1a1aa; }
            .sc-ms-btn {
                all: unset; box-sizing: border-box; height: 32px; padding: 0 13px; border-radius: 8px; cursor: pointer;
                font: 700 12px "gg sans", "Inter", system-ui, sans-serif; background: #ffffff; color: #09090b;
                display: inline-flex; align-items: center; justify-content: center;
            }
            .sc-ms-btn:hover { background: #e4e4e7; }
            .sc-ms-btn.sec { background: rgba(255,255,255,.06); color: #e4e4e7; border: 1px solid rgba(255,255,255,.12); }
            .sc-ms-btn.sec:hover { background: rgba(255,255,255,.14); color: #ffffff; }
        `);

        let modal = null, listEl = null;
        const closeModal = () => { if (modal) { modal.remove(); modal = null; listEl = null; } };
        const renderModal = () => {
            if (!listEl) return;
            const q = loadQ();
            listEl.textContent = "";
            if (!q.length) {
                listEl.append(api.ui.h("div", { style: "padding:28px 10px;text-align:center;color:#71717a;font-size:12.5px" },
                    "No messages scheduled. Schedule one above or type ;at 10m your message in any chat."));
                return;
            }
            for (const it of q) {
                const remSec = Math.max(0, Math.round((it.at - Date.now()) / 1000));
                const remStr = remSec >= 3600 ? Math.floor(remSec / 3600) + "h " + Math.floor((remSec % 3600) / 60) + "m"
                    : remSec >= 60 ? Math.floor(remSec / 60) + "m " + (remSec % 60) + "s" : remSec + "s";
                const cancelBtn = api.ui.h("button", { type: "button", class: "sc-ms-btn sec", style: "height:26px;padding:0 10px;font-size:11px" }, "Cancel");
                cancelBtn.addEventListener("click", () => {
                    saveQ(loadQ().filter(x => x.id !== it.id));
                    renderModal();
                });
                listEl.append(api.ui.h("div", { class: "sc-ms-item" },
                    api.ui.h("div", { style: "min-width:0;flex:1" },
                        api.ui.h("b", null, it.content),
                        api.ui.h("small", null, (it.where || "channel") + " · " + new Date(it.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) + " (in " + remStr + ")")),
                    cancelBtn));
            }
        };

        const openModal = () => {
            if (modal) { closeModal(); return; }
            const cid = curChannelId();
            const whenIn = api.ui.h("input", { class: "sc-ms-in", style: "width:120px", placeholder: "10m or 18:30", value: "5m", spellcheck: "false" });
            const msgIn = api.ui.h("input", { class: "sc-ms-in", style: "flex:1", placeholder: "Message to send to " + (cid ? channelLabel(cid) : "current channel") + "…", spellcheck: "false" });
            whenIn.addEventListener("keydown", e => e.stopPropagation());
            msgIn.addEventListener("keydown", e => { e.stopPropagation(); if (e.key === "Enter") addNow(); });
            const addNow = () => {
                const targetCid = curChannelId();
                if (!targetCid) { api.toast("Open a channel or DM first", "#f25f66"); return; }
                const at = parseWhen(whenIn.value);
                if (!at) { api.toast("Use 30s, 10m, 2h, or HH:MM (e.g. 18:30)", "#f25f66"); return; }
                const text = msgIn.value.trim();
                if (!text) return;
                const q = loadQ();
                q.push({ id: String(Date.now()) + Math.random().toString(36).slice(2, 6), channelId: targetCid, where: channelLabel(targetCid), content: text, at });
                q.sort((a, b) => a.at - b.at);
                saveQ(q);
                msgIn.value = "";
                api.toast("Message scheduled!", "#4ade80");
                renderModal();
            };
            const addBtn = api.ui.h("button", { type: "button", class: "sc-ms-btn" }, "Schedule");
            addBtn.addEventListener("click", addNow);
            const closeBtn = api.ui.h("button", { type: "button", class: "sc-ms-btn sec" }, "Close");
            closeBtn.addEventListener("click", closeModal);
            listEl = api.ui.h("div", { class: "sc-ms-list" });
            const box = api.ui.h("div", { class: "sc-ms-box", role: "dialog", "aria-label": "Message Scheduler" },
                api.ui.h("div", { class: "sc-ms-head" }, api.ui.h("h3", null, "Message Scheduler"), closeBtn),
                api.ui.h("div", { class: "sc-ms-form" },
                    api.ui.h("div", { class: "sc-ms-row" }, whenIn, msgIn, addBtn)),
                listEl);
            modal = api.ui.h("div", { class: "sc-ms-bg" }, box);
            modal.addEventListener("mousedown", e => { if (e.target === modal) closeModal(); });
            document.body.append(modal);
            renderModal();
            msgIn.focus();
        };

        api.on(window, "keydown", e => {
            if (e.repeat) return;
            if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === "l") {
                e.preventDefault(); e.stopPropagation();
                openModal();
            } else if (e.key === "Escape" && modal) {
                e.preventDefault(); e.stopPropagation();
                closeModal();
            }
        }, true);

        this.__openModal = openModal;
    },

    options(api) {
        const self = this;
        const b = api.ui.h("button", { type: "button", class: "fc-btn" }, "Open Scheduler Queue (Ctrl+Shift+L)");
        b.addEventListener("click", () => {
            if (self.__openModal) self.__openModal();
            else api.toast("Enable Message Scheduler first", "#e8c478", 1800);
        });
        const cnt = (api.settings.get("queue", []) || []).length;
        return [
            api.ui.note("Type ;at 10m your text or ;at 18:30 your text in any chat, or press Ctrl+Shift+L to manage scheduled messages."),
            api.ui.row("Queued messages (" + cnt + ")", b)
        ];
    }
});
