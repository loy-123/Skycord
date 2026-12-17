// Skycord UI Rework v2.1.0: Pure Theme-Synced Obsidian Bento rework across the entire Discord client.
// Automatically inherits your active theme's black/dark surfaces & accent color (no hardcoded off-theme hues),
// pure hardware-friendly CSS (zero backdrop-filter, zero keyframe burn, subgrid-safe) for zero lag.
// Toggle off anytime in Plugins or inside this plugin's settings to return straight to normal Discord UI.
let refreshSkycordUi = null;

window.Skycord.definePlugin({
    id: "skycord-ui",
    name: "Skycord UI Rework",
    description: "Theme-synced Bento rework (floating cards, DM command grid, bottom-left dock, user profiles, Friends, Message Requests, chat & settings) with zero lag. Toggle off anytime for stock Discord.",
    author: "Skycord",
    version: "2.1.0",
    category: "Look",
    enabledByDefault: true,
    webpack: false,

    start(api) {
        const styleEl = api.addStyle("");

        const buildCss = () => {
            if (api.settings.get("enabled", true) === false) return "";
            const cardNav = api.settings.get("cardNav", true) !== false;
            const hidePromo = api.settings.get("hidePromo", false) === true;
            const hideGift = api.settings.get("hideGift", true) !== false;
            const cleanEmbeds = api.settings.get("cleanEmbeds", true) !== false;
            const roundedPanels = api.settings.get("roundedPanels", true) !== false;
            const bentoLayout = api.settings.get("bentoLayout", true) !== false;

            const ac = "var(--bc-user-accent, var(--brand-500, var(--ig-accent, #ffffff)))";
            const acText = "var(--button-filled-brand-text, #0a0a0c)";
            const bgDesk = "color-mix(in srgb, var(--background-base-lowest, #080808) 70%, #000000)";
            const bgSide = "var(--background-base-lower, var(--background-secondary, #0c0c0c))";
            const bgStage = "var(--background-base-low, var(--background-primary, #0f0f0f))";
            const bgHead = "var(--background-base-lower, var(--background-secondary, #0c0c0c))";
            const bgCard = "var(--background-surface-high, var(--background-secondary-alt, #121212))";
            const bgLift = "var(--background-surface-higher, var(--background-accent, #171717))";
            const bdRim = "var(--border-faint, #191919)";
            const bdSoft = "color-mix(in srgb, " + ac + " 14%, var(--border-subtle, #202020))";
            const bdStrong = "color-mix(in srgb, " + ac + " 42%, var(--border-normal, #2a2a2a))";

            return `
            /* ===== 1. Theme-Synced Canvas, Titlebar & Lightweight Scrollbars ===== */
            :root {
                --sky-ac: ${ac};
                --sky-ac-ink: ${acText};
                --badge-notification-background: ${ac} !important;
                --sky-desk: ${bgDesk};
                --sky-side: ${bgSide};
                --sky-stage: ${bgStage};
                --sky-head: ${bgHead};
                --sky-card: ${bgCard};
                --sky-lift: ${bgLift};
                --sky-rim: ${bdRim};
                --sky-bd: ${bdSoft};
                --sky-bd-hi: ${bdStrong};
            }
            div[class*="bg_"],
            div[class*="base_"],
            div[class*="base_"] > div[class*="content_"] {
                background: var(--sky-desk) !important;
            }
            div[class*="base_"] > div[class*="bar_"][class*="desktop_"],
            div[class*="titleBar_"] {
                background: var(--sky-desk) !important;
                border-bottom: none !important;
            }
            div[class*="bar_"][class*="desktop_"] [class*="winButton_"],
            div[class*="bar_"][class*="desktop_"] [class*="clickable_"] {
                border-radius: 7px !important;
                transition: background-color .12s ease !important;
            }
            ::-webkit-scrollbar { width: 5px !important; height: 5px !important; }
            ::-webkit-scrollbar-track { background: transparent !important; }
            ::-webkit-scrollbar-thumb {
                background-color: var(--scrollbar-thin-thumb, #262626) !important;
                border-radius: 999px !important;
            }
            ::-webkit-scrollbar-thumb:hover { background-color: var(--border-strong, #3e3e3e) !important; }

            /* ===== 2. Floating Bento Shell (Zero subgrid breakage, zero lag) ===== */
            div[class*="sidebar_"] {
                background: transparent !important;
                border: none !important;
            }
            ${bentoLayout ? `
            div[class*="sidebarList_"] {
                margin: 6px 0 !important;
                height: calc(100% - 12px) !important;
                border-radius: 14px !important;
                border: 1px solid var(--sky-rim) !important;
                background: linear-gradient(180deg, var(--sky-side) 0%, color-mix(in srgb, var(--sky-desk) 88%, var(--sky-side)) 100%) !important;
                box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.035) !important;
                overflow: hidden !important;
            }
            div[class*="page_"] {
                background: transparent !important;
                padding: 6px !important;
                box-sizing: border-box !important;
            }
            div[class*="page_"] > div[class*="chat_"],
            div[class*="page_"] > div[class*="container_"],
            div[class*="page_"] > main {
                border-radius: 14px !important;
                border: 1px solid var(--sky-rim) !important;
                background: var(--sky-stage) !important;
                box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.03) !important;
                overflow: hidden !important;
            }
            ` : `
            div[class*="sidebarList_"] {
                background: var(--sky-side) !important;
                border-right: 1px solid var(--sky-rim) !important;
            }
            `}

            nav[class*="privateChannels_"] {
                background: transparent !important;
            }
            nav[class*="privateChannels_"] [class*="searchBar_"] {
                border-bottom: 1px solid var(--sky-rim) !important;
                box-shadow: none !important;
                padding: 9px 10px !important;
                height: auto !important;
                background: transparent !important;
            }
            nav[class*="privateChannels_"] [class*="searchBar_"] > button {
                height: 33px !important;
                border-radius: 9px !important;
                background: var(--sky-card) !important;
                border: 1px solid var(--border-subtle, #202020) !important;
                color: var(--text-muted, #848484) !important;
                font-size: 12px !important;
                font-weight: 500 !important;
                box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.025) !important;
                transition: border-color .14s ease, background-color .14s ease, color .14s ease !important;
            }
            nav[class*="privateChannels_"] [class*="searchBar_"] > button:hover {
                background: var(--sky-lift) !important;
                border-color: var(--sky-bd-hi) !important;
                color: var(--header-primary, #f0f0f0) !important;
            }

            /* ===== 3. Theme-Synced DM Command Grid (Zero text clipping; preserves native DM virtualizer when DM Folders is OFF) ===== */
            ${cardNav ? `
            /* Only apply grid + virtualizer-spacer hiding when DM Folders manages the list (prevents breaking native DM scroll!) */
            nav[class*="privateChannels_"] ul[class*="content_"].bdf-managed-ul {
                display: grid !important;
                grid-template-columns: repeat(6, minmax(0, 1fr)) !important;
                align-content: start !important;
                gap: 5px !important;
                padding: 8px 10px 0 !important;
                height: auto !important;
                min-height: 0 !important;
                box-sizing: border-box !important;
            }
            nav[class*="privateChannels_"] ul[class*="content_"].bdf-managed-ul > * {
                grid-column: 1 / -1 !important;
                margin: 0 !important;
                padding: 0 !important;
                width: 100% !important;
                max-width: none !important;
                min-width: 0 !important;
                box-sizing: border-box !important;
            }
            nav[class*="privateChannels_"] ul[class*="content_"].bdf-managed-ul > div:empty,
            nav[class*="privateChannels_"] ul[class*="content_"].bdf-managed-ul > div[style*="height"]:empty,
            nav[class*="privateChannels_"] ul[class*="content_"].bdf-managed-ul > span[class*="hiddenVisually_"] {
                display: none !important;
            }
            /* Row 1 & Row 2 full-width feature bars: Friends & Message Requests (never truncate!) */
            nav[class*="privateChannels_"] ul[class*="content_"].bdf-managed-ul > div[class*="friendsButtonContainer_"],
            nav[class*="privateChannels_"] ul[class*="content_"].bdf-managed-ul > li[class*="channel_"]:has(a[href="/message-requests"]) {
                grid-column: 1 / -1 !important;
            }
            /* Row 3: Nitro Home, Shop & Quests 3-up micro launcher strip */
            nav[class*="privateChannels_"] ul[class*="content_"].bdf-managed-ul > div:has(> li a[href="/store"]),
            nav[class*="privateChannels_"] ul[class*="content_"].bdf-managed-ul > li[class*="channel_"]:has(a[href="/shop"]),
            nav[class*="privateChannels_"] ul[class*="content_"].bdf-managed-ul > div[class*="wrapper_"]:has(> li a[href="/quest-home"]) {
                grid-column: span 2 !important;
            }
            nav[class*="privateChannels_"] ul[class*="content_"] li[class*="channel_"]:not([class*="dm_"]) {
                margin: 0 !important;
                padding: 0 !important;
                width: 100% !important;
                max-width: none !important;
                height: auto !important;
                background: transparent !important;
                border: none !important;
            }
            /* Unified single monochrome-compatible card surface */
            nav[class*="privateChannels_"] ul[class*="content_"] [class*="linkButton_"] {
                display: flex !important;
                align-items: center !important;
                width: 100% !important;
                margin: 0 !important;
                box-sizing: border-box !important;
                border-radius: 10px !important;
                background: var(--sky-card) !important;
                border: 1px solid var(--border-subtle, #202020) !important;
                box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.03) !important;
                color: var(--interactive-normal, #b8b8b8) !important;
                transition: background-color .14s ease, border-color .14s ease, color .14s ease !important;
            }
            nav[class*="privateChannels_"] ul[class*="content_"] [class*="linkButton_"]:hover {
                background: var(--sky-lift) !important;
                border-color: color-mix(in srgb, var(--sky-ac) 34%, var(--border-normal, #2c2c2c)) !important;
                color: var(--header-primary, #f4f4f4) !important;
            }
            nav[class*="privateChannels_"] ul[class*="content_"] [class*="linkButton_"][class*="interactiveSelected_"],
            nav[class*="privateChannels_"] ul[class*="content_"] [class*="linkButton_"][class*="selected_"] {
                background: color-mix(in srgb, var(--sky-ac) 13%, var(--sky-card)) !important;
                border-color: color-mix(in srgb, var(--sky-ac) 52%, transparent) !important;
                box-shadow: inset 2px 0 0 var(--sky-ac) !important;
                color: var(--header-primary, #ffffff) !important;
            }
            /* Full-width Friends & Message Requests cards */
            nav[class*="privateChannels_"] [class*="linkButton_"]:has(a[href="/channels/@me"]),
            nav[class*="privateChannels_"] [class*="linkButton_"]:has(a[href="/message-requests"]) {
                min-height: 36px !important;
                height: 36px !important;
                padding: 0 9px 0 7px !important;
            }
            /* 3-up Nitro / Shop / Quests launcher tiles */
            nav[class*="privateChannels_"] [class*="linkButton_"]:has(a[href="/store"]),
            nav[class*="privateChannels_"] [class*="linkButton_"]:has(a[href="/shop"]),
            nav[class*="privateChannels_"] [class*="linkButton_"]:has(a[href="/quest-home"]) {
                min-height: 48px !important;
                height: 48px !important;
                padding: 5px 2px !important;
            }
            nav[class*="privateChannels_"] [class*="linkButton_"] > a[class*="link_"] {
                background: transparent !important;
                border: none !important;
                box-shadow: none !important;
                margin: 0 !important;
                padding: 0 !important;
                width: 100% !important;
                height: 100% !important;
                display: flex !important;
                align-items: center !important;
                justify-content: space-between !important;
            }
            nav[class*="privateChannels_"] [class*="linkButton_"] [class*="layout_"] {
                display: flex !important;
                align-items: center !important;
                padding: 0 !important;
                margin: 0 !important;
                min-width: 0 !important;
                gap: 8px !important;
            }
            /* Centered vertical icon-over-label in 3-up strip with full fit for BC Mono / gg sans */
            nav[class*="privateChannels_"] a[href="/store"],
            nav[class*="privateChannels_"] a[href="/shop"],
            nav[class*="privateChannels_"] a[href="/quest-home"] {
                justify-content: center !important;
            }
            nav[class*="privateChannels_"] a[href="/store"] [class*="layout_"],
            nav[class*="privateChannels_"] a[href="/shop"] [class*="layout_"],
            nav[class*="privateChannels_"] a[href="/quest-home"] [class*="layout_"] {
                flex-direction: column !important;
                justify-content: center !important;
                align-items: center !important;
                width: 100% !important;
                gap: 4px !important;
            }
            nav[class*="privateChannels_"] a[href="/store"] [class*="content_"],
            nav[class*="privateChannels_"] a[href="/shop"] [class*="content_"],
            nav[class*="privateChannels_"] a[href="/quest-home"] [class*="content_"] {
                width: 100% !important;
                text-align: center !important;
                overflow: visible !important;
            }
            nav[class*="privateChannels_"] a[href="/store"] [class*="name_"],
            nav[class*="privateChannels_"] a[href="/shop"] [class*="name_"],
            nav[class*="privateChannels_"] a[href="/quest-home"] [class*="name_"],
            nav[class*="privateChannels_"] a[href="/store"] [class*="nameAndDecorators_"],
            nav[class*="privateChannels_"] a[href="/shop"] [class*="nameAndDecorators_"],
            nav[class*="privateChannels_"] a[href="/quest-home"] [class*="nameAndDecorators_"] {
                justify-content: center !important;
                font-size: 9.5px !important;
                font-weight: 600 !important;
                letter-spacing: -0.03em !important;
                line-height: 1.1 !important;
                overflow: visible !important;
                text-overflow: clip !important;
                white-space: nowrap !important;
            }
            /* Pure theme-accent framed icon badges (NO off-theme rainbow hues!) */
            nav[class*="privateChannels_"] [class*="linkButton_"] [class*="avatar_"] {
                width: 24px !important;
                height: 24px !important;
                min-width: 24px !important;
                margin: 0 !important;
                padding: 0 !important;
                border-radius: 7px !important;
                display: inline-flex !important;
                align-items: center !important;
                justify-content: center !important;
                box-sizing: border-box !important;
                overflow: hidden !important;
                background: color-mix(in srgb, var(--sky-ac) 11%, var(--background-base-lowest, #080808)) !important;
                border: 1px solid color-mix(in srgb, var(--sky-ac) 26%, var(--border-subtle, #242424)) !important;
                color: var(--sky-ac) !important;
            }
            nav[class*="privateChannels_"] a[href="/store"] [class*="avatar_"],
            nav[class*="privateChannels_"] a[href="/shop"] [class*="avatar_"],
            nav[class*="privateChannels_"] a[href="/quest-home"] [class*="avatar_"] {
                width: 20px !important;
                height: 20px !important;
                min-width: 20px !important;
                border-radius: 6px !important;
            }
            nav[class*="privateChannels_"] [class*="linkButton_"] [class*="avatar_"] svg {
                width: 13px !important;
                height: 13px !important;
                margin: 0 !important;
                position: static !important;
                transform: none !important;
                display: block !important;
            }
            /* Theme-accent counter pills (crisp white accent on black theme) */
            nav[class*="privateChannels_"] [class*="numberBadge_"] {
                background: var(--sky-ac) !important;
                color: var(--sky-ac-ink) !important;
                border: none !important;
                border-radius: 999px !important;
                font-size: 10px !important;
                font-weight: 800 !important;
                padding: 0 6px !important;
                min-width: 18px !important;
                height: 17px !important;
                box-shadow: none !important;
                flex-shrink: 0 !important;
            }
            ` : ""}

            /* Strip distracting NEW badges & promo art (preserves Bot/App/Rank badges in DM list!) */
            nav[class*="privateChannels_"] [class*="tabHoverGradient_"],
            nav[class*="privateChannels_"] [class*="marketingButtonBackgroundNew_"],
            nav[class*="privateChannels_"] [class*="questHomeHeroBackgroundImage_"],
            nav[class*="privateChannels_"] [class*="newBadge_"],
            nav[class*="privateChannels_"] [class*="textBadge_"],
            nav[class*="privateChannels_"] [class*="premiumTrialBadge_"] {
                display: none !important;
            }
            ${hidePromo ? `
            nav[class*="privateChannels_"] ul[class*="content_"] > div:has(> li a[href="/store"]),
            nav[class*="privateChannels_"] ul[class*="content_"] > li[class*="channel_"]:has(a[href="/shop"]),
            nav[class*="privateChannels_"] ul[class*="content_"] > div[class*="wrapper_"]:has(> li a[href="/quest-home"]) {
                display: none !important;
            }` : ""}

            /* Tight Direct Messages Header Divider right above DM Folders / DMs */
            nav[class*="privateChannels_"] [class*="privateChannelsHeaderContainer_"] {
                margin: 4px 0 2px !important;
                padding: 6px 2px 3px !important;
                height: auto !important;
                border-top: 1px solid var(--sky-rim) !important;
                font-size: 10.5px !important;
                font-weight: 700 !important;
                letter-spacing: 0.08em !important;
                color: var(--text-subtle, #707070) !important;
            }
            .bdf-folders-root {
                margin-top: 2px !important;
            }
            nav[class*="privateChannels_"] li[class*="dm_"] [class*="interactive_"],
            .bdf-unfiled-list .bdf-dm-item {
                border-radius: 10px !important;
                border: 1px solid transparent !important;
                transition: background-color .12s ease, border-color .12s ease !important;
            }
            nav[class*="privateChannels_"] li[class*="dm_"]:hover [class*="interactive_"],
            .bdf-unfiled-list .bdf-dm-item:hover {
                background: var(--sky-card) !important;
                border-color: var(--border-subtle, #202020) !important;
            }
            nav[class*="privateChannels_"] li[class*="dm_"] [class*="interactiveSelected_"],
            .bdf-unfiled-list .bdf-dm-item.bdf-selected {
                background: color-mix(in srgb, var(--sky-ac) 12%, var(--sky-card)) !important;
                border-color: color-mix(in srgb, var(--sky-ac) 36%, transparent) !important;
                box-shadow: inset 2px 0 0 var(--sky-ac) !important;
            }

            /* Server Channel Sidebar */
            div[class*="sidebarList_"] header[class*="header_"] {
                background: linear-gradient(180deg, color-mix(in srgb, var(--sky-ac) 5%, var(--sky-card)), var(--sky-side)) !important;
                border-bottom: 1px solid var(--sky-rim) !important;
                box-shadow: none !important;
            }
            div[class*="sidebarList_"] [class*="containerDefault_"] [class*="link_"] {
                border-radius: 9px !important;
                transition: background-color .12s ease !important;
            }
            div[class*="sidebarList_"] [class*="containerDefault_"]:hover [class*="link_"] {
                background: var(--bg-mod-subtle, rgba(255, 255, 255, 0.04)) !important;
            }
            div[class*="sidebarList_"] [class*="modeSelected_"] [class*="link_"] {
                background: color-mix(in srgb, var(--sky-ac) 13%, var(--sky-card)) !important;
                box-shadow: inset 2px 0 0 var(--sky-ac) !important;
            }

            /* ===== 4. Bottom-Left Profile, Spotify & Voice Dock (Single Seamless Card + 240Hz Frame Sync) ===== */
            ${roundedPanels ? `
            section[class*="panels_"] {
                --sky-dock-bd: color-mix(in srgb, var(--sky-ac) 18%, var(--border-subtle, #222222));
                border: none !important;
                border-radius: 14px !important;
                background-color: var(--sky-card) !important;
                background-image: linear-gradient(180deg, var(--sky-card) 0%, var(--background-base-lowest, #080808) 100%) !important;
                box-shadow: 0 12px 30px rgba(0, 0, 0, 0.68), inset 0 0 0 1px var(--sky-dock-bd), inset 0 2px 0 rgba(255, 255, 255, 0.05) !important;
                overflow: hidden !important;
            }
            /* During Spotify slide, hide outer shell and split exact 1px border between stationary user bar & sliding GPU wrap */
            section[class*="panels_"].bsp-panel-hide-chrome {
                background: transparent !important;
                background-color: transparent !important;
                background-image: none !important;
                box-shadow: none !important;
                overflow: visible !important;
            }
            section[class*="panels_"].bsp-panel-hide-chrome > div[class*="container_"],
            section[class*="panels_"].bsp-panel-hide-chrome > div[class*="wrapper_"] > div[class*="container_"] {
                background-color: var(--background-base-lowest, #090909) !important;
                box-shadow: inset 1px 0 0 var(--sky-dock-bd), inset -1px 0 0 var(--sky-dock-bd) !important;
            }
            section[class*="panels_"].bsp-panel-hide-chrome > div[class*="container_"]:last-child {
                border-radius: 0 0 14px 14px !important;
                box-shadow: 0 12px 30px rgba(0, 0, 0, 0.68), inset 1px 0 0 var(--sky-dock-bd), inset -1px 0 0 var(--sky-dock-bd), inset 0 -1px 0 var(--sky-dock-bd) !important;
            }
            .bsp-anim-stage,
            .bsp-anim-wrap {
                border-radius: 14px 14px 0 0 !important;
            }
            .bsp-anim-wrap {
                --sky-dock-bd: color-mix(in srgb, var(--sky-ac) 18%, var(--border-subtle, #222222));
                background-color: var(--sky-card) !important;
                background-image: linear-gradient(180deg, var(--sky-card) 0%, color-mix(in srgb, var(--sky-card) 60%, var(--background-base-lowest, #080808)) 100%) !important;
                box-shadow: inset 1px 1px 0 var(--sky-dock-bd), inset -1px 0 0 var(--sky-dock-bd), inset 0 2px 0 rgba(255, 255, 255, 0.05) !important;
            }
            section[class*="panels_"] > div[class*="container_"],
            section[class*="panels_"] > div[class*="wrapper_"] > div[class*="container_"] {
                background: rgba(0, 0, 0, 0.22) !important;
                border: none !important;
                border-top: 1px solid var(--sky-rim) !important;
                padding: 7px 10px !important;
                gap: 6px !important;
            }
            section[class*="panels_"] > div[class*="container_"]:first-child {
                border-top: none !important;
            }
            /* Flush edge-to-edge Spotify header inside unified dock (respects collapsed & compact modes) */
            section[class*="panels_"] .bsp-card:not(.bsp-collapsed):not(.compact),
            .bsp-anim-wrap > .bsp-card:not(.bsp-collapsed):not(.compact) {
                margin: 0 !important;
                padding: 16px 12px 9px !important;
                border-radius: 0 !important;
                background: transparent !important;
                border: none !important;
                box-shadow: none !important;
            }
            section[class*="panels_"] .bsp-card.bsp-collapsed,
            section[class*="panels_"] .bsp-card.compact,
            .bsp-anim-wrap > .bsp-card.bsp-collapsed,
            .bsp-anim-wrap > .bsp-card.compact {
                margin: 0 !important;
                padding: 12px 10px 7px !important;
                border-radius: 0 !important;
                background: transparent !important;
                border: none !important;
                box-shadow: none !important;
            }
            section[class*="panels_"] .bsp-card.bsp-collapsed .bsp-row,
            .bsp-anim-wrap > .bsp-card.bsp-collapsed .bsp-row {
                padding-right: 0 !important;
                gap: 10px !important;
            }
            section[class*="panels_"] .bsp-card.bsp-collapsed .bsp-art,
            .bsp-anim-wrap > .bsp-card.bsp-collapsed .bsp-art {
                width: 32px !important;
                height: 32px !important;
                border-radius: 8px !important;
                box-shadow: 0 2px 10px rgba(0, 0, 0, 0.5) !important;
            }
            section[class*="panels_"] .bsp-art,
            .bsp-anim-wrap > .bsp-card .bsp-art {
                border-radius: 8px !important;
                box-shadow: 0 3px 12px rgba(0, 0, 0, 0.5) !important;
            }
            section[class*="panels_"] .bsp-eq i,
            .bsp-anim-wrap > .bsp-card .bsp-eq i {
                background: var(--sky-ac) !important;
            }
            section[class*="panels_"] .bsp-roll-btn,
            .bsp-anim-wrap > .bsp-card .bsp-roll-btn {
                top: 3px !important;
                left: 50% !important;
                right: auto !important;
                transform: translateX(-50%) !important;
                width: 38px !important;
                height: 11px !important;
                border-radius: 999px !important;
                background: rgba(255, 255, 255, 0.06) !important;
                opacity: 0.72 !important;
            }
            section[class*="panels_"] .bsp-roll-btn:hover {
                background: rgba(255, 255, 255, 0.16) !important;
                opacity: 1 !important;
            }
            /* Crisp profile bar: ringed avatar + breathing room + recessed control pod (fits 4th Fake Voice button) */
            section[class*="panels_"] [class*="accountPopoutButtonWrapper_"] {
                flex: 1 1 auto !important;
                min-width: 0 !important;
                overflow: hidden !important;
                padding: 2px 4px 2px 3px !important;
                border-radius: 9px !important;
                transition: background-color .12s ease !important;
            }
            section[class*="panels_"] [class*="accountPopoutButtonWrapper_"]:hover {
                background: color-mix(in srgb, var(--sky-ac) 10%, rgba(255, 255, 255, 0.04)) !important;
            }
            section[class*="panels_"] [class*="buttons_"] {
                background: var(--background-base-lowest, #080808) !important;
                box-shadow: inset 0 0 0 1px var(--border-subtle, #222222) !important;
                border-radius: 10px !important;
                padding: 2px !important;
                gap: 0 !important;
                flex-shrink: 0 !important;
            }
            section[class*="panels_"] [class*="buttons_"] button {
                border-radius: 7px !important;
                transition: background-color .12s ease, box-shadow .12s ease, color .12s ease !important;
            }
            section[class*="panels_"] [class*="buttons_"] button:hover {
                background: color-mix(in srgb, var(--sky-ac) 14%, rgba(255, 255, 255, 0.05)) !important;
                box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--sky-ac) 30%, transparent) !important;
                color: var(--sky-ac) !important;
            }` : ""}

            /* ===== 5. Chat Stage, Header, Messages, Dividers & Composer ===== */
            section[class*="title_"][class*="container_"],
            div[class*="chat_"] section[class*="title_"] {
                background: var(--sky-head) !important;
                border-bottom: 1px solid var(--sky-rim) !important;
                box-shadow: none !important;
            }
            div[class*="chat_"] section[class*="title_"] [class*="iconWrapper_"] {
                border-radius: 8px !important;
                background: rgba(255, 255, 255, 0.025) !important;
                transition: background-color .12s ease, color .12s ease !important;
            }
            div[class*="chat_"] section[class*="title_"] [class*="iconWrapper_"]:hover {
                background: color-mix(in srgb, var(--sky-ac) 14%, var(--sky-lift)) !important;
                color: var(--sky-ac) !important;
            }
            div[class*="chat_"] [class*="search_"] [class*="searchBar_"] {
                background: var(--sky-card) !important;
                border: 1px solid var(--sky-bd) !important;
                border-radius: 9px !important;
                transition: border-color .14s ease !important;
            }
            div[class*="chat_"] [class*="search_"] [class*="searchBar_"]:focus-within {
                border-color: var(--sky-bd-hi) !important;
            }

            main[class*="chatContent_"] {
                background: var(--sky-stage) !important;
            }
            li[id^="chat-messages-"] [class*="message_"] {
                border-radius: 8px !important;
            }
            li[id^="chat-messages-"] [class*="message_"]:hover {
                background: var(--background-message-hover, rgba(255, 255, 255, 0.024)) !important;
            }
            li[id^="chat-messages-"] [class*="repliedMessage_"]::before {
                border-color: color-mix(in srgb, var(--sky-ac) 56%, var(--border-normal, #333)) !important;
            }
            [class*="newMessagesBar_"],
            [class*="jumpToPresentBar_"] {
                background: color-mix(in srgb, var(--sky-ac) 18%, var(--sky-card)) !important;
                border: 1px solid var(--sky-bd-hi) !important;
                border-radius: 10px !important;
                box-shadow: 0 6px 20px rgba(0, 0, 0, 0.45) !important;
            }

            /* Gradient Pill Date Dividers */
            [class*="divider_"][class*="hasContent_"] {
                border-top: none !important;
                background: linear-gradient(90deg, transparent, var(--border-subtle, #242424) 20%, var(--border-subtle, #242424) 80%, transparent) !important;
                height: 1px !important;
                margin: 14px 16px !important;
            }
            [class*="divider_"] [class*="content_"] {
                background: var(--sky-card) !important;
                border: 1px solid var(--border-subtle, #222222) !important;
                border-radius: 999px !important;
                padding: 2px 12px !important;
                font-size: 10.5px !important;
                font-weight: 600 !important;
                color: var(--text-muted, #848484) !important;
            }

            /* Bento Embeds, Invites, Attachments, Blockquotes, Code & Reactions */
            ${cleanEmbeds ? `
            [class*="embedFull_"],
            [class*="wrapper_"][class*="invite_"],
            [class*="attachment_"][class*="nonMediaAttachment_"],
            [class*="container_"][class*="embed_"] {
                background: var(--sky-card) !important;
                border: 1px solid var(--border-subtle, #202020) !important;
                border-radius: 12px !important;
                box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.03) !important;
            }
            [class*="blockquoteDivider_"] {
                background-color: color-mix(in srgb, var(--sky-ac) 65%, #444) !important;
            }
            [class*="markup_"] pre > code {
                background: var(--background-base-lowest, #080808) !important;
                border: 1px solid var(--border-faint, #1d1d1d) !important;
                border-radius: 10px !important;
            }
            [class*="markup_"] code.inline {
                background: var(--sky-lift) !important;
                border: 1px solid var(--border-subtle, #242424) !important;
                border-radius: 5px !important;
                padding: 0.1em 0.35em !important;
            }
            [class*="reaction_"] {
                background: var(--sky-card) !important;
                border: 1px solid var(--border-subtle, #242424) !important;
                border-radius: 999px !important;
                transition: border-color .12s ease, background-color .12s ease !important;
            }
            [class*="reaction_"]:hover {
                border-color: var(--sky-bd-hi) !important;
                background: var(--sky-lift) !important;
            }
            [class*="reactionMe_"] {
                background: color-mix(in srgb, var(--sky-ac) 16%, var(--sky-card)) !important;
                border-color: color-mix(in srgb, var(--sky-ac) 52%, transparent) !important;
            }` : ""}

            /* Floating Pill Composer */
            [class*="channelTextArea_"] > [class*="scrollableContainer_"] {
                background: var(--sky-card) !important;
                border: 1px solid var(--sky-bd) !important;
                border-radius: 13px !important;
                box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.03) !important;
                transition: border-color .14s ease !important;
            }
            [class*="channelTextArea_"] > [class*="scrollableContainer_"]:focus-within {
                border-color: color-mix(in srgb, var(--sky-ac) 62%, transparent) !important;
                box-shadow: 0 0 0 2px color-mix(in srgb, var(--sky-ac) 12%, transparent) !important;
            }
            [class*="channelTextArea_"] button[class*="attachButton_"] {
                border-radius: 9px !important;
            }
            [class*="channelTextArea_"] [class*="buttons_"] {
                display: flex !important;
                align-items: center !important;
                gap: 2px !important;
            }
            ${hideGift ? `
            [class*="channelTextArea_"] [class*="buttons_"] > div:has([aria-label*="Send a gift" i]),
            [class*="channelTextArea_"] [class*="buttons_"] > div:has([aria-label*="Wyślij prezent" i]),
            [class*="channelTextArea_"] [aria-label*="Send a gift" i],
            [class*="channelTextArea_"] [aria-label*="Wyślij prezent" i],
            [class*="upsellContainer_"],
            [class*="nitroUpsell_"] {
                display: none !important;
            }` : ""}

            /* ===== 6. Reworked Right User Profile Aside, Popouts & Server Members (preserves Nitro & Custom Profile themes!) ===== */
            aside[class*="aside_"],
            aside[class*="membersWrap_"],
            [class*="userPanelOuter_"]:not([class*="profileColors_"]):not([style*="--profile-"]),
            [class*="profilePanel_"]:not([class*="profileColors_"]):not([style*="--profile-"]) {
                background: var(--sky-side) !important;
                border-left: 1px solid var(--sky-rim) !important;
            }
            aside[class*="aside_"] > [class*="outer_"]:not([class*="profileColors_"]):not([style*="--profile-"]),
            [class*="userProfileOuter_"]:not([class*="profileColors_"]):not([style*="--profile-"]),
            [class*="userPopoutOuter_"]:not([class*="profileColors_"]):not([style*="--profile-"]) {
                background: var(--sky-side) !important;
                border: 1px solid var(--border-subtle, #1f1f1f) !important;
                border-radius: 13px !important;
                box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.035) !important;
                overflow: hidden !important;
            }
            aside[class*="aside_"] > [class*="outer_"]:not([class*="profileColors_"]):not([style*="--profile-"]) [class*="inner_"],
            [class*="userProfileOuter_"]:not([class*="profileColors_"]):not([style*="--profile-"]) [class*="inner_"] {
                background: transparent !important;
            }
            aside[class*="aside_"] [class*="header_"] [class*="banner_"],
            [class*="userProfileOuter_"] [class*="header_"] [class*="banner_"],
            [class*="userPopoutOuter_"] [class*="header_"] [class*="banner_"] {
                border-radius: 11px !important;
                overflow: hidden !important;
                position: relative !important;
            }
            aside[class*="aside_"] [class*="header_"] > [class*="banner_"] {
                margin: 10px 10px 0 !important;
                width: calc(100% - 20px) !important;
                box-shadow: 0 4px 16px rgba(0, 0, 0, 0.45) !important;
            }
            aside[class*="aside_"] [class*="header_"] [class*="banner_"]::after,
            [class*="userProfileOuter_"] [class*="header_"] [class*="banner_"]::after {
                content: "" !important;
                position: absolute !important;
                inset: 0 !important;
                background: linear-gradient(180deg, rgba(0, 0, 0, 0.04) 20%, color-mix(in srgb, var(--sky-side) 65%, transparent) 100%) !important;
                pointer-events: none !important;
            }
            aside[class*="aside_"] [class*="bannerButton_"],
            aside[class*="aside_"] [class*="overflowButtonContainer_"] button {
                background: rgba(8, 8, 8, 0.72) !important;
                border: 1px solid rgba(255, 255, 255, 0.16) !important;
                border-radius: 999px !important;
                color: #f4f4f4 !important;
            }
            aside[class*="aside_"] [class*="header_"] [class*="avatar_"],
            [class*="userProfileOuter_"] [class*="header_"] [class*="avatar_"] {
                border-radius: 50% !important;
                box-shadow: 0 0 0 4px var(--sky-side), 0 6px 18px rgba(0, 0, 0, 0.6) !important;
            }
            aside[class*="aside_"] section[class*="section_"],
            aside[class*="aside_"] [class*="cards_"] [class*="overlay_"],
            [class*="userProfileOuter_"] section[class*="section_"],
            [class*="userProfileOuter_"] [class*="overlay_"] {
                background: var(--sky-card) !important;
                border: 1px solid var(--border-subtle, #202020) !important;
                border-radius: 11px !important;
                padding: 10px 12px !important;
                margin-bottom: 8px !important;
                box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.03) !important;
            }
            aside[class*="aside_"] section[class*="section_"] [class*="headings_"] [class*="header_"],
            [class*="userProfileOuter_"] section[class*="section_"] [class*="headings_"] {
                font-size: 10px !important;
                font-weight: 700 !important;
                letter-spacing: 0.08em !important;
                text-transform: uppercase !important;
                color: var(--text-muted, #848484) !important;
            }
            aside[class*="aside_"] [class*="redesignFooter_"] {
                background: var(--background-base-lowest, #0a0a0a) !important;
                border-top: 1px solid var(--sky-rim) !important;
                padding: 12px 14px !important;
            }
            aside[class*="aside_"] [class*="redesignFooter_"] button {
                border-radius: 10px !important;
                background: color-mix(in srgb, var(--sky-ac) 12%, var(--sky-card)) !important;
                border: 1px solid color-mix(in srgb, var(--sky-ac) 34%, var(--border-normal, #2a2a2a)) !important;
                color: var(--header-primary, #f4f4f4) !important;
                transition: background-color .14s ease, border-color .14s ease !important;
            }
            aside[class*="aside_"] [class*="redesignFooter_"] button:hover {
                background: color-mix(in srgb, var(--sky-ac) 20%, var(--sky-lift)) !important;
                border-color: color-mix(in srgb, var(--sky-ac) 56%, transparent) !important;
            }

            /* Server Member List */
            [class*="member_"] [class*="layout_"] {
                border-radius: 9px !important;
                transition: background-color .12s ease !important;
            }
            [class*="member_"]:hover [class*="layout_"] {
                background: color-mix(in srgb, var(--sky-ac) 8%, var(--sky-card)) !important;
            }

            /* ===== 7. Friends View, Message Requests Window, Settings, Modals & Popouts ===== */
            [class*="peopleColumn_"],
            [class*="nowPlayingColumn_"],
            div[class*="container_"] > [class*="tabBody_"],
            [class*="messageRequests"] [class*="container_"] {
                background: var(--sky-stage) !important;
            }
            [class*="nowPlayingColumn_"] {
                border-left: 1px solid var(--sky-rim) !important;
            }
            [class*="tabBar_"][class*="topPill_"] [class*="item_"] {
                border-radius: 9px !important;
                margin-right: 4px !important;
                transition: background-color .12s ease, color .12s ease !important;
            }
            [class*="tabBar_"] [class*="addFriend_"] {
                border-radius: 9px !important;
                background: var(--sky-ac) !important;
                color: var(--sky-ac-ink) !important;
                font-weight: 700 !important;
            }
            [class*="addFriendInputWrapper_"] {
                background: var(--sky-card) !important;
                border: 1px solid var(--sky-bd) !important;
                border-radius: 12px !important;
                padding: 4px 10px !important;
            }
            [class*="peopleColumn_"] [class*="searchBar_"] {
                background: var(--sky-card) !important;
                border: 1px solid var(--sky-bd) !important;
                border-radius: 10px !important;
            }
            [class*="peopleListItem_"] {
                margin: 5px 16px !important;
                padding: 10px 14px !important;
                border-radius: 11px !important;
                border: 1px solid var(--border-subtle, #202020) !important;
                background: var(--sky-card) !important;
                box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.025) !important;
                transition: border-color .14s ease, background-color .14s ease !important;
            }
            [class*="peopleListItem_"]:hover {
                border-color: var(--sky-bd-hi) !important;
                background: var(--sky-lift) !important;
            }
            [class*="peopleListItem_"] [class*="actionButton_"] {
                background: var(--background-base-lowest, #0a0a0a) !important;
                border: 1px solid var(--border-subtle, #242424) !important;
                border-radius: 9px !important;
            }
            [class*="nowPlayingColumn_"] [class*="itemCard_"] {
                background: var(--sky-card) !important;
                border: 1px solid var(--border-subtle, #202020) !important;
                border-radius: 12px !important;
                box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.025) !important;
            }

            /* Message Requests View & Spam Cards */
            [class*="requestList"] [class*="row"],
            [class*="messageRequestItem"],
            [class*="requestsList_"] > div {
                margin: 5px 14px !important;
                border-radius: 11px !important;
                border: 1px solid var(--border-subtle, #202020) !important;
                background: var(--sky-card) !important;
            }
            [class*="messageRequestItem"]:hover,
            [class*="requestsList_"] > div:hover {
                border-color: var(--sky-bd-hi) !important;
                background: var(--sky-lift) !important;
            }

            /* User Settings, Quick Switcher, Menus, Popouts, Tooltips & Modals */
            [class*="standardSidebarView_"] [class*="sidebarRegionScroller_"] {
                background: var(--sky-side) !important;
                border-right: 1px solid var(--sky-rim) !important;
            }
            [class*="standardSidebarView_"] [class*="contentRegionScroller_"] {
                background: var(--sky-stage) !important;
            }
            div[role="menu"],
            [class*="root_"][class*="modal_"],
            [class*="quickswitcher_"] {
                background: var(--background-floating, #141414) !important;
                border: 1px solid var(--border-normal, #262626) !important;
                border-radius: 12px !important;
                box-shadow: 0 14px 36px rgba(0, 0, 0, 0.65) !important;
            }
            [class*="tooltip_"] {
                background: var(--sky-lift) !important;
                border: 1px solid var(--border-normal, #2a2a2a) !important;
                border-radius: 8px !important;
                box-shadow: 0 8px 20px rgba(0, 0, 0, 0.55) !important;
            }`;
        };

        const apply = () => { styleEl.textContent = buildCss(); };
        apply();
        refreshSkycordUi = apply;

        api.cleanup(() => {
            refreshSkycordUi = null;
        });
    },

    options(api) {
        const { row, toggle, note } = api.ui;
        const set = (k, v) => {
            api.settings.set(k, v);
            if (refreshSkycordUi) refreshSkycordUi();
        };
        return [
            note("Theme-synced Obsidian Bento rework across every screen (automatically follows your theme & accent color with zero lag). Turn off below or disable this plugin to return straight to stock Discord."),
            row("Enable Skycord UI Rework", toggle(api.settings.get("enabled", true), v => set("enabled", v))),
            row("Floating Bento panel layout across sidebars & main view", toggle(api.settings.get("bentoLayout", true), v => set("bentoLayout", v))),
            row("Redesigned DM nav cards & launcher strip (Friends, Requests, Nitro, Shop, Quests)", toggle(api.settings.get("cardNav", true), v => set("cardNav", v))),
            row("Hide Nitro, Shop & Quests tabs from DM sidebar", toggle(api.settings.get("hidePromo", false), v => set("hidePromo", v))),
            row("Unified bottom-left user, Spotify & voice control dock", toggle(api.settings.get("roundedPanels", true), v => set("roundedPanels", v))),
            row("Bento card style for embeds, invites, code & reactions", toggle(api.settings.get("cleanEmbeds", true), v => set("cleanEmbeds", v))),
            row("Hide Gift Nitro button in chat box", toggle(api.settings.get("hideGift", true), v => set("hideGift", v)))
        ];
    }
});
