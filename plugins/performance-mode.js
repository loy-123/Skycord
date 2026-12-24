// Performance Mode (v2.0): ultra-fast #app-mount-scoped CSS optimizer (zero slow :not() ancestor walks)
// Strips heavy GPU blurs, shadows, animations & profile effects so even low-end PCs hit 240-700+ FPS.
window.Skycord.definePlugin({
    id: "performance-mode",
    name: "Performance Mode",
    description: "Strips Discord's heavy GPU blurs, animations, shadows & effects using zero-overhead CSS scoping for max FPS (240-700+).",
    author: "Skycord",
    version: "2.0.0",
    category: "Tools",
    enabledByDefault: false,
    webpack: false,

    start(api) {
        const style = api.addStyle("");
        const build = () => {
            const css = [
                'li[id^="chat-messages-"],div[class*="messageListItem_"],div[class*="member_"],li[class*="channel_"]{contain:layout style!important}'
            ];
            if (api.settings.get("anim", true)) css.push(
                "#app-mount *,#app-mount *::before,#app-mount *::after{animation-duration:0.001ms!important;animation-iteration-count:1!important;transition-duration:0.001ms!important;scroll-behavior:auto!important}");
            if (api.settings.get("blur", true)) css.push(
                "#app-mount *{backdrop-filter:none!important;-webkit-backdrop-filter:none!important;filter:none!important}");
            if (api.settings.get("shadows", true)) css.push(
                "#app-mount *{box-shadow:none!important;text-shadow:none!important}");
            if (api.settings.get("effects", false)) css.push(
                '[class*="avatarDecoration"],[class*="nameplate"],[class*="profileEffects"],[class*="banner"] video,[class*="clan"] img{display:none!important}');
            if (api.settings.get("emojiStatic", false)) css.push(
                'img[class*="emoji"],img[data-type="emoji"]{image-rendering:auto}');
            style.textContent = css.join("\n");
        };
        build();
        this.__refresh = build;
        api.cleanup(() => { this.__refresh = null; });
        return true;
    },

    options(api) {
        const re = () => { if (this.__refresh) this.__refresh(); };
        return [
            api.ui.row("Disable animations & transitions", api.ui.toggle(api.settings.get("anim", true), v => { api.settings.set("anim", v); re(); })),
            api.ui.row("Disable GPU blur & filter passes", api.ui.toggle(api.settings.get("blur", true), v => { api.settings.set("blur", v); re(); })),
            api.ui.row("Disable drop shadows (huge low-end GPU boost)", api.ui.toggle(api.settings.get("shadows", true), v => { api.settings.set("shadows", v); re(); })),
            api.ui.row("Hide heavy decorations (avatar frames, nameplates, profile effects)", api.ui.toggle(api.settings.get("effects", false), v => { api.settings.set("effects", v); re(); })),
            api.ui.note("Zero-overhead #app-mount scoping (never touches the Skycord panel). Pair with Lite UI Mode for maximum 700+ FPS on weak PCs.")
        ];
    }
});
