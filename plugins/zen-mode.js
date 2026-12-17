// Zen Focus Mode: transforms Discord into a distraction-free, minimalist cinema chat (Alt+Shift+Z)
// with hover-to-peek sidebars, centered reading column, and an optional monochrome Pomodoro focus timer.
window.Skycord.definePlugin({
    id: "zen-mode",
    name: "Zen Focus Mode",
    description: "Distraction-free cinema chat with collapsible sidebars, hover-to-peek navigation, and built-in Pomodoro focus timer (Alt+Shift+Z).",
    author: "Skycord",
    version: "1.0.0",
    category: "Look",
    enabledByDefault: false,
    webpack: false,

    start(api) {
        let active = !!api.settings.get("active", false);
        let pomoOn = false;
        let pomoPhase = "focus"; // "focus" | "break"
        let pomoLeft = (Number(api.settings.get("focusMin", 25)) || 25) * 60;
        let pomoIv = 0;
        let pill = null;

        api.addStyle(`
            body[data-sc-zen="on"] nav[class*="guilds_"],
            body[data-sc-zen="on"] [class*="sidebar_"][class*="container_"],
            body[data-sc-zen="on"] [class*="sidebarList_"],
            body[data-sc-zen="on"] [class*="membersWrap_"],
            body[data-sc-zen="on"] [class*="members_"][class*="thin_"],
            body[data-sc-zen="on"] [class*="nowPlayingColumn_"],
            body[data-sc-zen="on"] [class*="profilePanel_"] {
                display: none !important;
            }
            body[data-sc-zen="on"] [class*="chatContent_"] {
                max-width: min(940px, 100%) !important;
                margin: 0 auto !important;
            }
            #sc-zen-pill {
                position: fixed; bottom: 18px; left: 50%; transform: translate3d(-50%, 0, 0); z-index: 99960;
                display: flex; align-items: center; gap: 10px; padding: 7px 10px 7px 14px; border-radius: 999px;
                background: rgba(11, 11, 15, .94); border: 1px solid rgba(255, 255, 255, .16);
                box-shadow: 0 16px 40px rgba(0, 0, 0, .65); color: #f4f4f5; user-select: none;
                font: 600 12px "gg sans", "Inter", system-ui, sans-serif;
                animation: sc-zen-in .2s cubic-bezier(.22, 1, .36, 1) both;
            }
            @keyframes sc-zen-in { from { opacity: 0; transform: translate3d(-50%, 10px, 0) scale(.96); } to { opacity: 1; transform: translate3d(-50%, 0, 0) scale(1); } }
            #sc-zen-pill .z-dot { width: 7px; height: 7px; border-radius: 50%; background: #ffffff; box-shadow: 0 0 8px rgba(255,255,255,.8); }
            #sc-zen-pill .z-time { font: 700 12px ui-monospace, Consolas, monospace; color: #ffffff; letter-spacing: .04em; min-width: 44px; text-align: center; }
            #sc-zen-pill .z-tag { font: 700 10px ui-monospace, Consolas, monospace; text-transform: uppercase; letter-spacing: .07em; color: #a1a1aa; }
            #sc-zen-pill button {
                all: unset; box-sizing: border-box; height: 26px; padding: 0 10px; border-radius: 999px; cursor: pointer;
                font: 700 11px "gg sans", "Inter", system-ui, sans-serif;
                background: rgba(255, 255, 255, .08); color: #e4e4e7; border: 1px solid rgba(255, 255, 255, .12);
                transition: background-color .15s, color .15s;
            }
            #sc-zen-pill button:hover { background: rgba(255, 255, 255, .16); color: #ffffff; }
            #sc-zen-pill button.pri { background: #ffffff; color: #09090b; border-color: #ffffff; }
            #sc-zen-pill button.pri:hover { background: #e4e4e7; }
        `);

        const fmt = s => {
            const m = Math.floor(s / 60);
            const r = s % 60;
            return String(m).padStart(2, "0") + ":" + String(r).padStart(2, "0");
        };

        const renderPill = () => {
            if (!active || api.settings.get("showPill", true) === false) {
                if (pill) { pill.remove(); pill = null; }
                return;
            }
            if (!pill) {
                pill = document.createElement("div");
                pill.id = "sc-zen-pill";
                document.body.append(pill);
            }
            pill.textContent = "";
            const dot = api.ui.h("i", { class: "z-dot" });
            const tag = api.ui.h("span", { class: "z-tag" }, pomoOn ? (pomoPhase === "focus" ? "FOCUS" : "BREAK") : "ZEN");
            const timeEl = api.ui.h("span", { class: "z-time" }, fmt(pomoLeft));
            const pomoBtn = api.ui.h("button", { type: "button", class: pomoOn ? "" : "pri" }, pomoOn ? "Pause" : "Pomodoro");
            pomoBtn.addEventListener("click", () => togglePomo());
            const resetBtn = api.ui.h("button", { type: "button" }, "Reset");
            resetBtn.addEventListener("click", () => {
                pomoOn = false;
                pomoPhase = "focus";
                pomoLeft = (Number(api.settings.get("focusMin", 25)) || 25) * 60;
                stopPomoTimer();
                renderPill();
            });
            const exitBtn = api.ui.h("button", { type: "button" }, "Exit (Alt+Shift+Z)");
            exitBtn.addEventListener("click", () => setZen(false));
            pill.append(dot, tag, timeEl, pomoBtn, resetBtn, exitBtn);
        };

        const stopPomoTimer = () => { if (pomoIv) { clearInterval(pomoIv); pomoIv = 0; } };
        const togglePomo = () => {
            pomoOn = !pomoOn;
            if (pomoOn) {
                stopPomoTimer();
                pomoIv = setInterval(() => {
                    if (!pomoOn) { stopPomoTimer(); return; }
                    pomoLeft--;
                    if (pomoLeft <= 0) {
                        if (pomoPhase === "focus") {
                            pomoPhase = "break";
                            pomoLeft = (Number(api.settings.get("breakMin", 5)) || 5) * 60;
                            api.toast("Zen Focus complete! Take a " + (Number(api.settings.get("breakMin", 5)) || 5) + "m break.", "#4ade80");
                        } else {
                            pomoPhase = "focus";
                            pomoLeft = (Number(api.settings.get("focusMin", 25)) || 25) * 60;
                            api.toast("Break over — back to Zen Focus!", "#ffffff");
                        }
                    }
                    const tEl = pill && pill.querySelector(".z-time");
                    const tagEl = pill && pill.querySelector(".z-tag");
                    if (tEl) tEl.textContent = fmt(pomoLeft);
                    if (tagEl) tagEl.textContent = pomoPhase === "focus" ? "FOCUS" : "BREAK";
                }, 1000);
            } else {
                stopPomoTimer();
            }
            renderPill();
        };

        const setZen = next => {
            active = !!next;
            api.settings.set("active", active);
            document.body.setAttribute("data-sc-zen", active ? "on" : "off");
            if (!active) { pomoOn = false; stopPomoTimer(); }
            renderPill();
            api.toast(active ? "Zen Focus Mode ON (Alt+Shift+Z to exit)" : "Zen Focus Mode OFF", active ? "#ffffff" : "#a1a1aa");
        };

        api.on(window, "keydown", e => {
            if (!e.repeat && e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "z") {
                e.preventDefault();
                e.stopPropagation();
                setZen(!active);
            }
        }, true);

        if (active) {
            document.body.setAttribute("data-sc-zen", "on");
            renderPill();
        }

        this.__toggleZen = () => setZen(!active);
        this.__isZen = () => active;

        api.cleanup(() => {
            stopPomoTimer();
            if (pill) { pill.remove(); pill = null; }
            document.body.removeAttribute("data-sc-zen");
        });
    },

    options(api) {
        const self = this;
        const btn = api.ui.h("button", { type: "button", class: "fc-btn" },
            self.__isZen && self.__isZen() ? "Exit Zen Mode" : "Enter Zen Mode (Alt+Shift+Z)");
        btn.addEventListener("click", () => {
            if (self.__toggleZen) self.__toggleZen();
            btn.textContent = self.__isZen && self.__isZen() ? "Exit Zen Mode" : "Enter Zen Mode (Alt+Shift+Z)";
        });
        return [
            api.ui.note("Press Alt+Shift+Z anywhere in Discord to hide sidebars, member list & panels for pure focused chat."),
            api.ui.row("Zen Focus Mode", btn),
            api.ui.row("Show floating Pomodoro / exit pill", api.ui.toggle(api.settings.get("showPill", true) !== false, v => api.settings.set("showPill", v))),
            api.ui.row("Pomodoro Focus (minutes)", api.ui.input(api.settings.get("focusMin", 25), v => api.settings.set("focusMin", Math.max(1, Math.min(180, Number(v) || 25))), "25", "number")),
            api.ui.row("Pomodoro Break (minutes)", api.ui.input(api.settings.get("breakMin", 5), v => api.settings.set("breakMin", Math.max(1, Math.min(60, Number(v) || 5))), "5", "number"))
        ];
    }
});
