// Server Rail & Folders: restyles the guild bar and server folders cleanly to match any active
// Discord / Skycord theme, with live presets, corner shape, folder glass, glow, and hover spring.
let refreshServerRail = null;

window.Skycord.definePlugin({
    id: "server-rail",
    name: "Server Rail & Folders",
    description: "Theme-adaptive styling for the server list & server folders: floating dock / ImGui presets, glowing indicators, frosted folder capsules, custom roundness and accents.",
    author: "Skycord",
    version: "1.0.0",
    category: "Look",
    enabledByDefault: true,
    webpack: false,

    start(api) {
        api.log("Server Rail & Folders loaded");
        const styleEl = api.addStyle("");

        const normHex = hex => {
            let s = String(hex || "").trim();
            if (/^[0-9a-f]{6}$/i.test(s)) s = "#" + s;
            if (/^#[0-9a-f]{3}$/i.test(s)) s = "#" + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
            return /^#[0-9a-f]{6}$/i.test(s) ? s.toLowerCase() : "#9dbfea";
        };

        const resolveAccentExpr = (mode, customHex) => {
            if (mode === "skycord") return "var(--ig-accent,var(--bc-user-accent,var(--brand-500,#9dbfea)))";
            if (mode === "custom") return normHex(customHex);
            return "var(--bc-user-accent,var(--brand-500,var(--brand-experiment,var(--ig-accent,#9dbfea))))";
        };

        const buildCss = () => {
            const preset = api.settings.get("preset", "dock");        // dock | imgui | frost | pill
            const accentMode = api.settings.get("accentMode", "theme"); // theme | skycord | custom
            const customHex = api.settings.get("customColor", "#9dbfea");
            const radius = Math.max(4, Math.min(24, Number(api.settings.get("radius", 12)) || 12));
            const folderOp = Math.max(0, Math.min(100, Number(api.settings.get("folderOpacity", 78))));
            const glow = api.settings.get("glow", true) !== false;
            const hoverAnim = api.settings.get("hoverAnim", true) !== false;
            const recolorFolders = api.settings.get("recolorFolders", true) !== false;
            const insetRail = api.settings.get("insetRail", true) !== false;

            const ac = resolveAccentExpr(accentMode, customHex);
            const effRadius = preset === "imgui" ? Math.min(radius, 8) : preset === "pill" ? Math.max(radius, 22) : radius;
            const hoverRadius = preset === "imgui" ? Math.max(4, effRadius - 2) : Math.max(8, Math.round(effRadius * 0.72));
            const activeRadius = preset === "imgui" ? effRadius : Math.max(8, Math.round(effRadius * 0.68));
            const glowPx = glow ? (preset === "frost" ? 8 : 12) : 0;
            const fAlpha = Math.round(folderOp) + "%";

            const isImgui = preset === "imgui";
            const isFrost = preset === "frost";
            const borderColor = isImgui
                ? `color-mix(in srgb,${ac} 30%,var(--border-normal,var(--border-subtle,#222)))`
                : `color-mix(in srgb,${ac} 22%,var(--border-subtle,#1d2026))`;
            const railBg = "var(--background-base-lowest,var(--background-tertiary,var(--background-secondary,#0a0a0a)))";
            const cardBg = "var(--background-surface-high,var(--background-secondary-alt,var(--background-secondary,#111111)))";
            const tileEase = hoverAnim
                ? "transform .14s cubic-bezier(.22,1,.36,1),background-color .14s ease"
                : "background-color .12s ease";

            return `
            nav[class*="guilds_"]{
                --bsr-ac:${ac};
                --bsr-surf:${cardBg};
                --bsr-rail:${railBg};
                --bsr-bd:${borderColor};
                --bsr-r:${effRadius}px;
                --bsr-hr:${hoverRadius}px;
                --bsr-ar:${activeRadius}px;
                background:transparent!important;
                border-right:none!important;
                box-shadow:none!important
            }
            ${insetRail ? `
            nav[class*="guilds_"] [class*="tree_"]{
                width:100%!important;
                height:100%!important;
                box-sizing:border-box!important
            }
            nav[class*="guilds_"] [class*="scroller_"]{
                margin:6px!important;
                padding:10px 0 10px!important;
                width:calc(100% - 12px)!important;
                min-width:0!important;
                box-sizing:border-box!important;
                scrollbar-gutter:auto!important;
                border-radius:14px!important;
                background:linear-gradient(180deg,color-mix(in srgb,var(--bsr-ac) 3%,var(--bsr-surf)),var(--bsr-rail))!important;
                border:1px solid color-mix(in srgb,var(--bsr-ac) 14%,var(--border-faint,#1c1c1c))!important;
                box-shadow:inset 0 1px 0 rgba(255,255,255,.04)!important;
                scrollbar-width:none!important
            }
            nav[class*="guilds_"] [class*="scroller_"]::-webkit-scrollbar{display:none!important}` : `
            nav[class*="guilds_"] [class*="tree_"]{
                background:radial-gradient(110% 180px at 50% 0%,color-mix(in srgb,var(--bsr-ac) ${isFrost ? "4%" : "7%"},transparent),transparent 70%)
            }`}

            /* Pixel-accurate centering inside the rail regardless of inset margin or scrollbar gutter */
            nav[class*="guilds_"] [class*="listItem_"],
            nav[class*="guilds_"] [class*="folderGroup_"],
            nav[class*="guilds_"] [class*="folderHeader_"],
            nav[class*="guilds_"] [class*="stack_"]{
                width:100%!important;
                box-sizing:border-box!important
            }
            nav[class*="guilds_"] [class*="listItem_"],
            nav[class*="guilds_"] [class*="folderGroup_"]{
                contain:layout style
            }
            nav[class*="guilds_"] [class*="stack_"],
            nav[class*="guilds_"] [class*="folderGroup_"]{
                display:flex!important;
                flex-direction:column!important;
                align-items:center!important
            }
            nav[class*="guilds_"] [class*="listItem_"],
            nav[class*="guilds_"] [class*="folderHeader_"]{
                display:flex!important;
                justify-content:center!important;
                align-items:center!important;
                margin-left:0!important;
                margin-right:0!important;
                padding-left:0!important;
                padding-right:0!important
            }
            nav[class*="guilds_"] [class*="listItemWrapper_"],
            nav[class*="guilds_"] [class*="folderButton_"]{
                margin:0 auto!important
            }
            nav[class*="guilds_"] [class*="pill_"],
            nav[class*="guilds_"] [class*="listItem_"] > [class*="wrapper_"][class*="overlay_"]{
                left:0!important
            }
            nav[class*="guilds_"] [class*="guildSeparator_"]{
                margin-left:auto!important;
                margin-right:auto!important
            }

            /* Server icons & action circles (selector-light, zero :has() overhead) */
            nav[class*="guilds_"] [class*="listItemWrapper_"] [class*="wrapper_"]:not([class*="pill_"]),
            nav[class*="guilds_"] [class*="wrapperSimple_"],
            nav[class*="guilds_"] [class*="childWrapper_"],
            nav[class*="guilds_"] img[class*="icon_"],
            nav[class*="guilds_"] [class*="circleIconButton_"]{
                border-radius:var(--bsr-r)!important;
                transition:${tileEase}!important
            }
            nav[class*="guilds_"] [class*="childWrapper_"],
            nav[class*="guilds_"] [class*="circleIconButton_"]{
                background:color-mix(in srgb,var(--bsr-surf) 92%,var(--bsr-ac) 8%)!important;
                color:var(--header-primary,var(--text-default,#e8ecf2))!important;
                box-shadow:inset 0 0 0 1px ${isFrost ? "rgba(255,255,255,.07)" : "var(--bsr-bd)"},inset 0 1px 0 rgba(255,255,255,.04)!important
            }
            nav[class*="guilds_"] [class*="listItem_"]:hover [class*="listItemWrapper_"] [class*="wrapper_"]:not([class*="pill_"]),
            nav[class*="guilds_"] [class*="listItem_"]:hover [class*="wrapperSimple_"],
            nav[class*="guilds_"] [class*="listItem_"]:hover [class*="childWrapper_"],
            nav[class*="guilds_"] [class*="listItem_"]:hover img[class*="icon_"],
            nav[class*="guilds_"] [class*="circleIconButton_"]:hover{
                ${hoverAnim ? "transform:scale(1.06);" : ""}
                border-radius:var(--bsr-hr)!important
            }
            nav[class*="guilds_"] [class*="listItem_"]:hover [class*="childWrapper_"],
            nav[class*="guilds_"] [class*="circleIconButton_"]:hover{
                background:color-mix(in srgb,var(--bsr-ac) 20%,var(--bsr-surf))!important;
                color:var(--bsr-ac)!important;
                box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--bsr-ac) 56%,transparent)!important
            }
            /* Selected / active guild frame */
            nav[class*="guilds_"] [class*="selected_"] [class*="childWrapper_"],
            nav[class*="guilds_"] [class*="selected_"] img[class*="icon_"],
            nav[class*="guilds_"] [class*="circleIconButton_"][class*="selected_"]{
                border-radius:var(--bsr-ar)!important;
                box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--bsr-ac) 78%,transparent)!important
            }

            /* Keep Skycord Home cloud & rail DM call/text avatars clean: NO white side pill bar */
            nav[class*="guilds_"] [class*="listItem_"]:has([data-list-item-id="guildsnav___home"]) > [class*="wrapper_"][class*="overlay_"],
            nav[class*="guilds_"] [class*="listItem_"]:has([data-list-item-id="guildsnav___home"]) > [class*="pill_"],
            nav[class*="guilds_"] [class*="listItem_"]:has([data-list-item-id="guildsnav___home"]) [class*="pill_"] span,
            nav[class*="guilds_"] [class*="listItem_"]:has([class*="listItemWrapper_"] :is(img,image)) > [class*="wrapper_"][class*="overlay_"],
            nav[class*="guilds_"] [class*="listItem_"]:has([class*="listItemWrapper_"] :is(img,image)) > [class*="pill_"],
            nav[class*="guilds_"] [class*="listItem_"]:has([class*="listItemWrapper_"] :is(img,image)) [class*="pill_"] span{
                display:none!important
            }
            /* Subtle plugin-accent glow around DM avatars in the rail when calling or texting you */
            nav[class*="guilds_"] [class*="listItemWrapper_"]:has(:is(img,image)):has([class*="upperBadge_"],[class*="lowerBadge_"]) > [class*="wrapper_"]{
                border-radius:50%!important;
                box-shadow:0 0 0 1.5px color-mix(in srgb,var(--bsr-ac) 80%,transparent),0 0 10px color-mix(in srgb,var(--bsr-ac) 52%,transparent)!important
            }
            nav[class*="guilds_"] [class*="listItemWrapper_"]:has(:is(img,image)):has([class*="upperBadge_"],[class*="lowerBadge_"]) img[class*="icon_"]{
                border-radius:50%!important
            }
            nav[class*="guilds_"] [data-list-item-id="guildsnav___home"],
            nav[class*="guilds_"] [data-list-item-id="guildsnav___home"] [class*="childWrapper_"],
            nav[class*="guilds_"] [data-list-item-id="guildsnav___home"]:hover [class*="childWrapper_"]{
                background:transparent!important;
                box-shadow:none!important;
                border-radius:0!important
            }
            nav[class*="guilds_"] [data-list-item-id="guildsnav___home"] #bc-home-cloud{
                transition:filter .18s ease,transform .16s cubic-bezier(.22,1,.36,1)!important;
                filter:drop-shadow(0 1px 3px rgba(0,0,0,.45))!important
            }
            nav[class*="guilds_"] [class*="listItem_"]:has([data-list-item-id="guildsnav___home"]):hover #bc-home-cloud{
                transform:scale(1.07)!important;
                filter:drop-shadow(0 0 8px rgba(255,255,255,.55)) drop-shadow(0 0 16px color-mix(in srgb,var(--bsr-ac) 65%,transparent))!important
            }
            nav[class*="guilds_"] [data-list-item-id="guildsnav___home"][class*="selected_"] #bc-home-cloud,
            nav[class*="guilds_"] [class*="listItem_"]:has([data-list-item-id="guildsnav___home"] [class*="selected_"]) #bc-home-cloud{
                filter:drop-shadow(0 0 10px rgba(255,255,255,.72)) drop-shadow(0 0 22px color-mix(in srgb,var(--bsr-ac) 85%,transparent))!important
            }
            nav[class*="guilds_"] [data-list-item-id="guildsnav___home"]:active #bc-home-cloud,
            nav[class*="guilds_"] [class*="listItem_"]:has([data-list-item-id="guildsnav___home"]):active #bc-home-cloud{
                transform:scale(.95)!important;
                filter:drop-shadow(0 0 14px rgba(255,255,255,.95)) drop-shadow(0 0 28px var(--bsr-ac))!important
            }

            /* Expanded Server Folder capsule: perfectly centered & matching DM Folders glass card aesthetic */
            nav[class*="guilds_"] [class*="expandedFolderBackground_"],
            nav[class*="guilds_"] [class*="folderGroupBackground_"]{
                left:50%!important;
                right:auto!important;
                transform:translateX(-50%)!important;
                width:50px!important;
                border-radius:${Math.min(16, effRadius + 3)}px!important;
                background:linear-gradient(180deg,
                    color-mix(in srgb,var(--bsr-ac) 14%,var(--bsr-surf) ${fAlpha}),
                    color-mix(in srgb,var(--bsr-surf) ${fAlpha},rgba(10,10,12,.92)))!important;
                border:1px solid color-mix(in srgb,var(--bsr-ac) 26%,var(--border-subtle,#202020))!important;
                box-shadow:inset 0 1px 0 rgba(255,255,255,.07)!important;
                transition:none!important
            }

            /* Closed & open folder icon tiles (classic + Visual Refresh folderButton_) */
            nav[class*="guilds_"] [class*="folder_"],
            nav[class*="guilds_"] [class*="folderButton_"] > [class*="wrapper_"],
            nav[class*="guilds_"] [class*="folderIconWrapper_"],
            nav[class*="guilds_"] [class*="closedFolderIconWrapper_"],
            nav[class*="guilds_"] [class*="expandedFolderIconWrapper_"]{
                border-radius:var(--bsr-r)!important;
                transition:${tileEase}!important
            }
            ${recolorFolders ? `
            nav[class*="guilds_"] [class*="folderIconWrapper_"],
            nav[class*="guilds_"] [class*="closedFolderIconWrapper_"],
            nav[class*="guilds_"] [class*="expandedFolderIconWrapper_"],
            nav[class*="guilds_"] [class*="folderButton_"] > [class*="wrapper_"]{
                background:linear-gradient(145deg,color-mix(in srgb,var(--bsr-ac) 20%,var(--bsr-surf)),color-mix(in srgb,var(--bsr-surf) 95%,#000))!important;
                box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--bsr-ac) 34%,var(--border-subtle,#202020)),inset 0 1px 0 rgba(255,255,255,.08)!important
            }
            nav[class*="guilds_"] [class*="expandedFolderIconWrapper_"] svg,
            nav[class*="guilds_"] [class*="folder_"] svg,
            nav[class*="guilds_"] [class*="folderButton_"] svg{
                color:var(--bsr-ac)!important
            }` : `
            nav[class*="guilds_"] [class*="folderIconWrapper_"],
            nav[class*="guilds_"] [class*="closedFolderIconWrapper_"],
            nav[class*="guilds_"] [class*="expandedFolderIconWrapper_"],
            nav[class*="guilds_"] [class*="folderButton_"] > [class*="wrapper_"]{
                box-shadow:inset 0 0 0 1px var(--bsr-bd),inset 0 1px 0 rgba(255,255,255,.08)!important
            }`}
            nav[class*="guilds_"] [class*="folder_"]:hover [class*="folderIconWrapper_"],
            nav[class*="guilds_"] [class*="folderHeader_"]:hover [class*="folderIconWrapper_"],
            nav[class*="guilds_"] [class*="folder_"]:hover [class*="closedFolderIconWrapper_"],
            nav[class*="guilds_"] [class*="folderHeader_"]:hover [class*="expandedFolderIconWrapper_"],
            nav[class*="guilds_"] [class*="folderButton_"]:hover > [class*="wrapper_"]{
                ${hoverAnim ? "transform:scale(1.06);" : ""}
                border-radius:var(--bsr-hr)!important;
                box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--bsr-ac) 62%,transparent)!important
            }
            nav[class*="guilds_"] [class*="closedFolderIconWrapper_"]{
                padding:5px!important;
                gap:3px!important
            }
            nav[class*="guilds_"] [class*="closedFolderIconWrapper_"] [class*="guildIcon_"]{
                border-radius:${Math.max(4, Math.round(effRadius * 0.42))}px!important;
                box-shadow:0 1px 3px rgba(0,0,0,.4)
            }

            /* Glowing unread & selected indicator pills matching theme */
            nav[class*="guilds_"] [class*="pill_"] span,
            nav[class*="guilds_"] [class*="listItem_"] > [class*="wrapper_"][class*="overlay_"] [class*="item_"]{
                background-color:var(--bsr-ac)!important;
                border-radius:0 4px 4px 0!important;
                ${glow ? `box-shadow:0 0 ${Math.max(6, glowPx - 2)}px color-mix(in srgb,var(--bsr-ac) 75%,transparent)!important` : ""}
            }

            /* Theme-matched guild separator hairline */
            nav[class*="guilds_"] [class*="guildSeparator_"]{
                background:linear-gradient(90deg,transparent,color-mix(in srgb,var(--bsr-ac) 36%,var(--border-subtle,rgba(255,255,255,.14))),transparent)!important;
                height:1px!important;width:28px!important
            }

            /* Theme-accent unread & DM counter badges (high contrast on black themes + custom accents) */
            nav[class*="guilds_"] [class*="numberBadge_"],
            nav[class*="guilds_"] [class*="lowerBadge_"] [class*="base_"]{
                background:var(--bsr-ac)!important;
                background-color:var(--bsr-ac)!important;
                color:var(--button-filled-brand-text,#0a0a0c)!important;
                font-weight:800!important;
                box-shadow:0 0 0 2.5px var(--bsr-rail),0 2px 6px rgba(0,0,0,.55)!important
            }`;
        };

        const apply = () => { styleEl.textContent = buildCss(); };
        apply();
        refreshServerRail = apply;

        api.cleanup(() => {
            refreshServerRail = null;
        });
    },

    options(api) {
        const { h, row, toggle, select, input, note } = api.ui;
        const wrap = h("div");

        const set = (k, v) => {
            api.settings.set(k, v);
            if (refreshServerRail) refreshServerRail();
        };

        const makeSlider = (min, max, step, val, unit, onChange) => {
            const box = h("div", { style: "display:flex;align-items:center;gap:10px;min-width:175px" });
            const rng = h("input", { type: "range", min: String(min), max: String(max), step: String(step), value: String(val), style: "flex:1;accent-color:var(--ig-accent,#9dbfea);cursor:pointer" });
            const lbl = h("span", { style: "min-width:36px;text-align:right;font-size:11.5px;font-variant-numeric:tabular-nums;color:var(--ig-bright,#f1f6ff)" }, val + unit);
            rng.addEventListener("input", () => {
                const n = Number(rng.value);
                lbl.textContent = n + unit;
                onChange(n);
            });
            box.append(rng, lbl);
            return box;
        };

        const draw = () => {
            const preset = api.settings.get("preset", "dock");
            const accentMode = api.settings.get("accentMode", "theme");
            const customColor = String(api.settings.get("customColor", "#9dbfea"));
            const radius = Number(api.settings.get("radius", 12)) || 12;
            const folderOp = Number(api.settings.get("folderOpacity", 78));
            const glow = api.settings.get("glow", true) !== false;
            const hoverAnim = api.settings.get("hoverAnim", true) !== false;
            const recolorFolders = api.settings.get("recolorFolders", true) !== false;
            const insetRail = api.settings.get("insetRail", true) !== false;

            const customPickerRow = accentMode === "custom" ? row("Custom accent hex", (() => {
                const box = h("div", { style: "display:flex;gap:8px;align-items:center" });
                const picker = h("input", { type: "color", value: /^#[0-9a-f]{6}$/i.test(customColor) ? customColor : "#9dbfea", style: "width:36px;height:30px;padding:0;border:1px solid var(--bc-line);border-radius:6px;background:transparent;cursor:pointer" });
                const hexIn = input(customColor, v => {
                    if (/^#?[0-9a-f]{6}$/i.test(String(v).trim())) set("customColor", String(v).trim().replace(/^#?/, "#"));
                }, "#9dbfea");
                hexIn.style.width = "100px";
                picker.addEventListener("input", () => { hexIn.value = picker.value; set("customColor", picker.value); });
                box.append(picker, hexIn);
                return box;
            })()) : null;

            const resetBtn = h("button", { type: "button", class: "fc-btn", style: "margin-top:6px" }, "Reset defaults");
            resetBtn.addEventListener("click", () => {
                for (const [k, v] of [["preset", "dock"], ["accentMode", "theme"], ["customColor", "#9dbfea"], ["radius", 12], ["folderOpacity", 78], ["glow", true], ["hoverAnim", true], ["recolorFolders", true], ["insetRail", true]]) {
                    api.settings.set(k, v);
                }
                if (refreshServerRail) refreshServerRail();
                draw();
            });

            wrap.replaceChildren(
                note("Restyles Discord's left server rail and server folders using your active theme's colors and surfaces automatically."),
                row("Rail style preset", select([
                    ["dock", "Floating Dock (Recommended)"],
                    ["imgui", "ImGui Sharp Frame"],
                    ["frost", "Clean Frost"],
                    ["pill", "Soft Pill Rail"]
                ], preset, v => { set("preset", v); draw(); })),
                row("Accent source", select([
                    ["theme", "Auto (Accent Color & Active Theme)"],
                    ["skycord", "Match Skycord Accent Color"],
                    ["custom", "Custom color"]
                ], accentMode, v => { set("accentMode", v); draw(); })),
                customPickerRow,
                row("Icon & folder roundness", makeSlider(4, 24, 1, radius, "px", v => set("radius", v))),
                row("Expanded folder glass opacity", makeSlider(0, 100, 2, folderOp, "%", v => set("folderOpacity", v))),
                row("Theme accent glow on active servers & pills", toggle(glow, v => set("glow", v))),
                row("Match folder icons & tints to theme", toggle(recolorFolders, v => set("recolorFolders", v))),
                row("Smooth 240Hz hover lift animation", toggle(hoverAnim, v => set("hoverAnim", v))),
                row("Floating dock frame around server rail", toggle(insetRail, v => set("insetRail", v))),
                row("Restore default Server Rail look", resetBtn)
            );
        };

        draw();
        return [wrap];
    }
});
