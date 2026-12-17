// Kaomoji: type a short code like ;;shrug anywhere in a message and it becomes a kaomoji.
// Also a one-click picker in the settings that copies a kaomoji to your clipboard.
(() => {
    const KAOMOJI = {
        shrug: "¯\\_(ツ)_/¯",
        flip: "(╯°□°)╯︵ ┻━┻",
        unflip: "┬─┬ノ( º _ ºノ)",
        happy: "(─◕‿─◕─)",
        lenny: "( ͡° ͜ʖ ͡°)",
        sad: "(｡•́︿•̀｡)",
        cry: "(╥﹏╥)",
        love: "(づ￣ ³￣)づ",
        cat: "(=^･ω･^=)",
        bear: "ʕ•ᴥ•ʔ",
        wink: "(^_~)",
        angry: "(╬ಠ益ಠ)",
        dance: "♪┏(・o･)┛♪",
        magic: "(｡•̀ᴗ-)✧",
        cool: "(⌐■_■)",
        wave: "(ﾉ´ ∀ `)ﾉ",
        confused: "(°◇°)?",
        star: "✧･ﾟ",
        hug: "(づ｡◕‿‿◕｡)づ",
        giveup: "╮(╯_╰)╭",
        why: "ლ(ಠ益ಠ)ლ",
        yay: "\\(^o^)/",
        think: "(._.)",
        run: "ε=ε=ε=┌(;*´Д`)ﾉ"
    };

    const copyText = async text => {
        try { await navigator.clipboard.writeText(text); return true; } catch { }
        try {
            const ta = document.createElement("textarea");
            ta.value = text;
            ta.style.cssText = "position:fixed;left:-9999px;top:-9999px;opacity:0";
            document.body.append(ta);
            ta.select();
            const ok = document.execCommand("copy");
            ta.remove();
            return !!ok;
        } catch { return false; }
    };

    window.Skycord.definePlugin({
        id: "kaomoji",
        name: "Kaomoji",
        description: "Type ;;shrug, ;;flip, ;;happy … to drop in a kaomoji, or pick one from the settings to copy.",
        author: "Skycord",
        version: "1.0.0",
        category: "Chat",
        enabledByDefault: false,
        webpack: false,

        start(api) {
            this.__k = KAOMOJI;
            this.__list = Object.keys(KAOMOJI);

            api.messages.onSend(msg => {
                if (typeof msg.content !== "string" || !msg.content.includes(";;")) return;
                let changed = false;
                msg.content = msg.content.replace(/```[\s\S]*?```|`[^`\n]+`|;;([a-z]+)/gi, (all, name) => {
                    if (!name) return all;
                    const v = KAOMOJI[name.toLowerCase()];
                    if (v) { changed = true; return v; }
                    return all;
                });
                return changed ? msg : undefined;
            }, 12);

            api.cleanup(() => { this.__k = null; this.__list = null; });
        },

        options(api) {
            const { h } = api.ui;
            const grid = h("div", { style: "display:flex;flex-wrap:wrap;gap:6px;margin-top:4px" });
            for (const [name, v] of Object.entries(KAOMOJI)) {
                const b = h("button", { type: "button", title: ";;" + name, style: "all:unset;cursor:pointer;padding:5px 9px;border-radius:6px;border:1px solid var(--ig-input-border,#262626);background:var(--ig-input,#181818);color:var(--ig-bright,#e8ecf2);font-size:12px" }, v);
                b.addEventListener("click", async () => {
                    const ok = await copyText(v);
                    const prev = b.textContent;
                    b.textContent = ok ? "copied!" : v;
                    setTimeout(() => { if (b.isConnected) b.textContent = prev; }, 900);
                });
                grid.append(b);
            }
            return [api.ui.note("Type ;;name in a message (e.g. ;;shrug), or click one to copy it:"), grid];
        }
    });
})();
