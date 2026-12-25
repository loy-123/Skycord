// Performance Mode (v2.1): targeted zero-wildcard CSS optimizer (no slow 5x #app-mount * ancestor walks)
// Strips Discord's heavy GPU blurs, transitions, shadows & profile effects without breaking spoilers or icons.
window.Skycord.definePlugin({
    id: "performance-mode",
    name: "Performance Mode",
    description: "Strips Discord's heavy GPU blurs, transitions, shadows & decorative effects using targeted zero-wildcard CSS for max FPS.",
    author: "Skycord",
    version: "2.1.0",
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
                'li[id^="chat-messages-"],li[id^="chat-messages-"] [class*="buttonsInner_"],[class*="channel_"],[class*="member_"],[class*="listItem_"],[class*="wrapper_"],[class*="popout_"],[class*="layer_"],[class*="button_"]{animation-duration:0.001ms!important;transition-duration:0.001ms!important}');
            if (api.settings.get("blur", true)) css.push(
                '[class*="backdrop_"],[class*="popout_"],[class*="modal_"],[class*="title_"],[class*="header_"],[class*="sidebar_"],[class*="panels_"],[class*="bar_"]{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}');
            if (api.settings.get("shadows", true)) css.push(
                '[class*="buttonsInner_"],[class*="popout_"],[class*="menu_"],[class*="tooltip_"],[class*="elevation"],[class*="card_"]{box-shadow:none!important;text-shadow:none!important}');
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
            api.ui.row("Disable UI animations & hover transitions", api.ui.toggle(api.settings.get("anim", true), v => { api.settings.set("anim", v); re(); })),
            api.ui.row("Disable GPU backdrop blur passes", api.ui.toggle(api.settings.get("blur", true), v => { api.settings.set("blur", v); re(); })),
            api.ui.row("Disable drop shadows (big low-end GPU boost)", api.ui.toggle(api.settings.get("shadows", true), v => { api.settings.set("shadows", v); re(); })),
            api.ui.row("Hide heavy decorations (avatar frames, nameplates, profile effects)", api.ui.toggle(api.settings.get("effects", false), v => { api.settings.set("effects", v); re(); })),
            api.ui.note("Targeted zero-wildcard scoping (never slows down style matching or breaks spoilers/icons).")
        ];
    }
});
