// Custom CSS: write your own CSS in the settings tab, it applies instantly.
let styleEl = null;

window.Skycord.definePlugin({
    id: "custom-css",
    name: "Custom CSS",
    description: "Write your own CSS to restyle Discord. Applies live while you type.",
    author: "Skycord",
    version: "1.0.0",
    webpack: false, // does not need Discord's internal modules

    start(api) {
        styleEl = api.addStyle(api.settings.get("css", ""));
        styleEl.setAttribute("data-skycord-custom-css", "1");
        if (document.head) document.head.append(styleEl);
        api.cleanup(() => { styleEl = null; });
    },

    options(api) {
        let deb = 0;
        return [
            api.ui.textarea(api.settings.get("css", ""), v => {
                if (styleEl) styleEl.textContent = v;
                clearTimeout(deb);
                deb = setTimeout(() => api.settings.set("css", v), 250);
            }, "/* example: :root { --brand-500: #ff5500; } */"),
            api.ui.note("Tip: use Ctrl+Shift+I (inspect element) to find what to restyle. Your Custom CSS always loads after Skycord themes so your overrides win.")
        ];
    }
});
