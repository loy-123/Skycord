// Reveal Spoilers: reveal spoilers by just hovering them, or show them all automatically (your view only).
window.Skycord.definePlugin({
    id: "reveal-spoilers",
    name: "Reveal Spoilers",
    description: "Reveal spoilers on hover instead of clicking, or show them all at once. Only affects what you see.",
    author: "Skycord",
    version: "1.0.0",
    category: "Look",
    enabledByDefault: false,
    webpack: false,

    start(api) {
        const build = () => {
            const mode = api.settings.get("mode", "hover");
            if (mode === "all") return `
                [class*="spoilerContent"], [class*="spoilerContainer"], [class*="spoilerInnerContainer"], [class*="obscured_"] { opacity: 1 !important; }
                [class*="spoilerContent"] [class*="hidden"], [class*="spoiler"][class*="hidden"], [class*="hiddenSpoiler"], [class*="obscured_"] img, [class*="obscured_"] video { filter: none !important; opacity: 1 !important; }
                [class*="spoilerWarning"], [class*="obscureWarning"], [class*="explicitContentWarning"] { display: none !important; }
                span[class*="spoilerText"], [class*="spoilerMarkdownContent"], [class*="obscuredTextContentInner"], [class*="inlineContent"] { background: transparent !important; color: inherit !important; opacity: 1 !important; }
                [class*="obscuredTextContentInner"] > * { opacity: 1 !important; }`;
            return `
                span[class*="spoilerText"]:hover, [class*="spoilerContent"]:hover, [class*="spoilerMarkdownContent"]:hover, [class*="obscuredTextContentInner"]:hover { background: transparent !important; color: inherit !important; opacity: 1 !important; }
                [class*="obscuredTextContentInner"]:hover > * { opacity: 1 !important; }
                [class*="spoilerContent"]:hover [class*="hidden"], [class*="obscured_"]:hover img, [class*="obscured_"]:hover video, [class*="hiddenSpoiler"]:hover { filter: none !important; opacity: 1 !important; }
                [class*="spoilerContent"]:hover [class*="spoilerWarning"], [class*="obscured_"]:hover [class*="obscureWarning"], [class*="obscured_"]:hover [class*="explicitContentWarning"] { display: none !important; }`;
        };
        let style = api.addStyle(build());
        this.__refresh = () => { style.textContent = build(); };
        api.cleanup(() => { this.__refresh = null; });
    },

    options(api) {
        return [
            api.ui.row("Spoilers", api.ui.select([["hover", "Reveal on hover"], ["all", "Always show"]], api.settings.get("mode", "hover"), v => { api.settings.set("mode", v); if (this.__refresh) this.__refresh(); })),
            api.ui.note("This only changes your own view; it doesn't tell anyone you revealed a spoiler.")
        ];
    }
});
