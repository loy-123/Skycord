// Accent Color: recolor Skycord's UI AND cooperate with Discord themes, server rail/folders,
// Spotify embed, active channels, buttons, and HUDs using your chosen accent color live.
let applyAccent = null;

window.Skycord.definePlugin({
    id: "accent-color",
    name: "Accent Color",
    description: "Recolor Skycord, server rail/folders, Discord theme accents, Spotify & HUDs to any color. Live presets + custom hex.",
    author: "Skycord",
    version: "1.1.0",
    category: "Look",
    enabledByDefault: false,
    webpack: false,

    start(api) {
        const style = api.addStyle("");
        const norm = hex => {
            let s = String(hex || "").trim();
            if (/^[0-9a-f]{6}$/i.test(s)) s = "#" + s;
            if (/^#[0-9a-f]{3}$/i.test(s)) s = "#" + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
            return /^#[0-9a-f]{6}$/i.test(s) ? s.toLowerCase() : null;
        };
        const rgb = hex => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];

        applyAccent = () => {
            const hex = norm(api.settings.get("color", "#9dbfea")) || "#9dbfea";
            const syncDiscord = api.settings.get("syncDiscord", true) !== false;
            const [r, g, b] = rgb(hex);
            // Relative luminance so filled accent buttons keep crisp text contrast on dark red or bright pastels.
            const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
            const contrastText = lum < 145 ? "#ffffff" : "#0f1216";

            const skycordVars = `
            :root,:root[data-bc-xmas="on"],.theme-dark,.theme-darker,.theme-midnight,.theme-light,.visual-refresh{
                --ig-accent:${hex}!important;
                --ig-accent-rgb:${r},${g},${b}!important;
                --ig-accent-hover:color-mix(in srgb,${hex} 82%,#fff)!important;
                --ig-accent-active:color-mix(in srgb,${hex} 82%,#000)!important;
                --bc-user-accent:${hex}!important
            }
            [data-bc-xmas="on"] #skycord-panel .fc-item.open{
                border-color:rgba(${r},${g},${b},.34)!important
            }`;

            const discordSyncCss = syncDiscord ? `
            :root,:root[data-bc-xmas="on"],.theme-dark,.theme-darker,.theme-midnight,.theme-light,.visual-refresh,.visual-refresh.theme-dark,.visual-refresh .theme-dark{
                --brand-500:${hex}!important;
                --brand-560:color-mix(in srgb,${hex} 88%,#000)!important;
                --brand-600:color-mix(in srgb,${hex} 76%,#000)!important;
                --brand-experiment:${hex}!important;
                --brand-experiment-560:color-mix(in srgb,${hex} 88%,#000)!important;
                --control-brand-foreground:${hex}!important;
                --control-brand-foreground-new:${hex}!important;
                --button-filled-brand-background:${hex}!important;
                --button-filled-brand-background-hover:color-mix(in srgb,${hex} 84%,#fff)!important;
                --button-filled-brand-background-active:color-mix(in srgb,${hex} 82%,#000)!important;
                --button-filled-brand-text:${contrastText}!important;
                --background-modifier-selected:rgba(${r},${g},${b},.16)!important;
                --background-modifier-active:rgba(${r},${g},${b},.09)!important;
                --mention-foreground:color-mix(in srgb,${hex} 82%,#fff)!important;
                --mention-background:rgba(${r},${g},${b},.13)!important;
                --text-link:color-mix(in srgb,${hex} 78%,#fff)!important
            }
            nav[class*="guilds_"] [class*="pill_"] span{
                background-color:${hex}!important
            }
            [class*="channelTextArea"] [class*="scrollableContainer"]:focus-within{
                border-color:rgba(${r},${g},${b},.58)!important
            }
            [class*="interactiveSelected_"],
            [class*="modeSelected_"] [class*="link_"]{
                background:rgba(${r},${g},${b},.15)!important;
                border-left:2px solid ${hex}!important
            }
            [class*="menu_"] [class*="item_"][class*="focused_"]:not([class*="colorDanger_"]),
            [class*="menu_"] [class*="item_"]:not([class*="colorDanger_"]):hover{
                background:rgba(${r},${g},${b},.18)!important
            }
            [class*="numberBadge_"]{
                background:${hex}!important;
                color:${contrastText}!important
            }
            li[id^="chat-messages-"] [class*="mentioned"]::before{
                background:${hex}!important
            }
            li[id^="chat-messages-"] [class*="mentioned"]{
                background:rgba(${r},${g},${b},.08)!important
            }
            .bsp-card{
                --ac:${hex}!important
            }` : "";

            style.textContent = skycordVars + discordSyncCss;
        };
        applyAccent();
        api.cleanup(() => { applyAccent = null; });
    },

    options(api) {
        const h = api.ui.h;
        const PRESETS = [
            ["#9dbfea", "Blue"], ["#80d09c", "Mint"], ["#f2a9bc", "Pink"], ["#b69cf0", "Purple"],
            ["#e8c478", "Gold"], ["#e53935", "Crimson"], ["#f0888a", "Coral"], ["#76d0d0", "Teal"], ["#e8ecf2", "White"]
        ];
        const current = () => String(api.settings.get("color", "#9dbfea")).toLowerCase();
        const cur0 = current();
        const syncDiscord = api.settings.get("syncDiscord", true) !== false;

        const swMap = new Map();
        const syncActive = hex => {
            const low = String(hex || "").toLowerCase();
            for (const [hVal, sw] of swMap) {
                const on = hVal === low;
                sw.style.boxShadow = on ? ("0 0 0 2px #0c0c0c,0 0 0 4px " + hVal) : "inset 0 0 0 1px rgba(255,255,255,.15)";
            }
            if (/^#[0-9a-f]{6}$/i.test(low)) picker.value = low;
            if (document.activeElement !== hexIn) hexIn.value = low;
        };
        let saveDeb = 0;
        const set = (hex, immediate) => {
            syncActive(hex);
            clearTimeout(saveDeb);
            const commit = () => { api.settings.set("color", hex); if (applyAccent) applyAccent(); };
            if (immediate) commit();
            else saveDeb = setTimeout(commit, 90);
        };

        const swatches = h("div", { style: "display:flex;flex-wrap:wrap;gap:8px;margin:4px 0 10px" },
            ...PRESETS.map(([hex, name]) => {
                const sw = h("div", {
                    title: name + " " + hex,
                    style: "width:30px;height:30px;border-radius:8px;cursor:pointer;background:" + hex + ";transition:transform .12s"
                });
                sw.addEventListener("mouseenter", () => sw.style.transform = "scale(1.12)");
                sw.addEventListener("mouseleave", () => sw.style.transform = "");
                sw.addEventListener("click", () => set(hex, true));
                swMap.set(hex, sw);
                return sw;
            }));
        const picker = h("input", { type: "color", value: /^#[0-9a-f]{6}$/i.test(cur0) ? cur0 : "#9dbfea", style: "width:40px;height:32px;padding:0;border:1px solid var(--bc-line);border-radius:8px;background:transparent;cursor:pointer" });
        picker.addEventListener("input", () => set(picker.value, false));
        picker.addEventListener("change", () => set(picker.value, true));
        const hexIn = api.ui.input(cur0, v => {
            const n = /^#?[0-9a-f]{6}$/i.test(String(v).trim());
            if (n) set(String(v).trim().replace(/^#?/, "#").toLowerCase(), true);
        }, "#9dbfea");
        hexIn.style.width = "110px";
        syncActive(cur0);

        return [
            api.ui.note("Recolors Skycord and harmonizes your active Discord theme, server rail, folders, Spotify & HUDs cleanly with one accent."),
            h("div", { style: "font-size:10.5px;font-weight:700;letter-spacing:.04em;color:var(--ig-accent,#9dbfea);text-transform:uppercase;margin-bottom:6px" }, "Presets"),
            swatches,
            api.ui.row("Custom color", h("div", { style: "display:flex;gap:8px;align-items:center" }, picker, hexIn)),
            api.ui.row("Apply accent to active Discord theme, servers & widgets",
                api.ui.toggle(syncDiscord, v => { api.settings.set("syncDiscord", v); if (applyAccent) applyAccent(); }))
        ];
    }
});
