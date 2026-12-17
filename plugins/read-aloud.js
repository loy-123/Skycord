// Read Aloud: Ctrl+click a message to have your computer read it out loud (local text-to-speech, nothing leaves your PC).
window.Skycord.definePlugin({
    id: "read-aloud",
    name: "Read Aloud",
    description: "Ctrl+click any message text to hear it read with your system voice (offline text-to-speech).",
    author: "Skycord",
    version: "1.0.0",
    category: "Tools",
    enabledByDefault: false,
    webpack: false,

    start(api) {
        if (!window.speechSynthesis) { api.log("speechSynthesis not available"); return; }
        const synth = window.speechSynthesis;
        api.cleanup(() => { try { synth.cancel(); } catch { } });

        const clean = t => t.replace(/<a?:(\w+):\d+>/g, "$1").replace(/<@[!&]?\d+>/g, "").replace(/<#\d+>/g, "")
            .replace(/https?:\/\/\S+/g, "link").replace(/\|\|/g, "").replace(/[*_~`>]/g, "").trim();

        api.on(document, "click", e => {
            if (e.button !== 0 || !e.ctrlKey || e.altKey || e.shiftKey || e.metaKey) return;
            const li = e.target && e.target.closest && e.target.closest('li[id^="chat-messages-"]');
            if (!li) return;
            if (e.target.closest('a,button,[role="button"],input,textarea,[contenteditable="true"],img,video,[class*="reaction"]')) return;
            const content = li.querySelector('[id^="message-content-"]');
            const text = clean((content ? content.textContent : li.textContent) || "");
            if (!text) return;
            e.preventDefault(); e.stopPropagation();
            if (synth.speaking) { synth.cancel(); return; } // Ctrl+click again to stop
            const u = new SpeechSynthesisUtterance(text.slice(0, 600));
            u.rate = Number(api.settings.get("rate", 1)) || 1;
            u.pitch = Number(api.settings.get("pitch", 1)) || 1;
            const vn = api.settings.get("voice", "");
            if (vn) { const v = synth.getVoices().find(x => x.name === vn); if (v) u.voice = v; }
            synth.speak(u);
        }, true);
    },

    options(api) {
        const buildOpts = () => {
            const voices = window.speechSynthesis ? window.speechSynthesis.getVoices() : [];
            return [["", "Default voice"], ...voices.map(v => [v.name, v.name + " (" + v.lang + ")"])];
        };
        const selWrap = api.ui.h("div");
        const renderSelect = () => {
            selWrap.replaceChildren(api.ui.select(buildOpts(), api.settings.get("voice", ""), v => api.settings.set("voice", v)));
        };
        renderSelect();
        if (window.speechSynthesis && typeof window.speechSynthesis.addEventListener === "function") {
            const onVoices = () => {
                if (!selWrap.isConnected) { window.speechSynthesis.removeEventListener("voiceschanged", onVoices); return; }
                renderSelect();
            };
            window.speechSynthesis.addEventListener("voiceschanged", onVoices);
        }
        const speedInput = api.ui.input(api.settings.get("rate", 1), v => api.settings.set("rate", Math.min(2, Math.max(0.5, Number(v) || 1))), "1", "number");
        speedInput.step = "0.1"; speedInput.min = "0.5"; speedInput.max = "2";
        return [
            api.ui.row("Voice", selWrap),
            api.ui.row("Speed", speedInput),
            api.ui.note("Ctrl+click a message to read it (leaves Alt+click free for Discord's Mark as Unread). Ctrl+click again to stop.")
        ];
    }
});
