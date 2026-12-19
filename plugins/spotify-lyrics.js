// Spotify Live Lyrics: ultra-compact, clean floating synced lyrics pill.
// Reuses Skycord's existing Windows media bridge (loader.js / media.ps1) with PresenceStore fallback,
// and fetches time-synced LRC lyrics from lrclib.net via loader.js (CSP-free) with direct-fetch fallback.
let refreshLyrics = null;

window.Skycord.definePlugin({
    id: "spotify-lyrics",
    name: "Spotify Live Lyrics",
    description: "Clean, ultra-compact live synced Spotify lyrics pill. Drag anywhere, hover for 1-click drop-to-chat or 1-line/2-line toggle, Alt+Shift+L to hide/show.",
    author: "Skycord",
    version: "1.0.0",
    category: "Look",
    enabledByDefault: true,
    webpack: false,

    start(api) {
        const { h } = api.ui;
        const NS = "http://www.w3.org/2000/svg";
        const CACHE_KEY = "skycord_lyrics_cache_v1";
        const MAX_CACHE = 60;

        // ---------- icons ----------
        const PATH = {
            send: "M2.01 21L23 12 2.01 3 2 10l15 2-15 2z",
            check: "M9 16.2L4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z",
            lines1: "M4 11h16v2H4z",
            lines2: "M4 8h16v2H4zm0 6h12v2H4z",
            close: "M18.3 5.71L12 12l6.3 6.29-1.41 1.41L10.59 13.41 4.29 19.7 2.88 18.29 9.17 12 2.88 5.71 4.29 4.3 10.59 10.59 16.89 4.3z",
            lyrics: "M12 3v10.55A4 4 0 1 0 14 17V7h4V3h-6zM4 6h6v2H4V6zm0 4h6v2H4v-2zm0 4h4v2H4v-2z"
        };
        const ico = (d, sz = 12) => {
            const s = document.createElementNS(NS, "svg");
            s.setAttribute("viewBox", "0 0 24 24");
            s.setAttribute("width", String(sz));
            s.setAttribute("height", String(sz));
            const p = document.createElementNS(NS, "path");
            p.setAttribute("d", d);
            s.append(p);
            return s;
        };

        // ---------- styles ----------
        api.addStyle(`
#sc-lyrics{
    position:fixed;left:50%;bottom:66px;transform:translateX(-50%);
    z-index:9998;display:none;align-items:center;gap:8px;
    max-width:var(--sc-ly-maxw,390px);min-width:120px;
    padding:5px 12px;border-radius:999px;
    background:rgba(10,12,17,var(--sc-ly-alpha,.78));
    border:1px solid rgba(255,255,255,.09);
    box-shadow:0 6px 22px rgba(0,0,0,.42),inset 0 1px 0 rgba(255,255,255,.06);
    backdrop-filter:blur(12px) saturate(135%);-webkit-backdrop-filter:blur(12px) saturate(135%);
    color:#f3f5f8;font-family:var(--font-primary,Inter,system-ui,sans-serif);
    user-select:none;cursor:grab;overflow:hidden;
    transition:opacity .18s ease,border-color .18s ease,background-color .18s ease,box-shadow .18s ease;
    box-sizing:border-box;
}
#sc-lyrics.sc-ly-custom{transform:none}
#sc-lyrics.sc-ly-two{border-radius:13px;padding:6px 13px 7px}
#sc-lyrics.sc-ly-drag{cursor:grabbing;border-color:rgba(255,255,255,.22);box-shadow:0 10px 28px rgba(0,0,0,.55)}
#sc-lyrics:hover{border-color:rgba(255,255,255,.17);background:rgba(12,14,20,var(--sc-ly-alpha-h,.88))}
#sc-lyrics.sc-ly-paused{opacity:.72}
#sc-lyrics.sc-ly-paused .sc-ly-dot{animation:none;opacity:.4;background:#9aa3b2;box-shadow:none}
.sc-ly-dot{
    width:6px;height:6px;border-radius:50%;flex:0 0 auto;
    background:#1ed760;box-shadow:0 0 8px rgba(30,215,96,.55);
    animation:sc-ly-pulse 2.2s ease-in-out infinite;
}
#sc-lyrics.sc-ly-bg-paused .sc-ly-dot{animation-play-state:paused}
@keyframes sc-ly-pulse{0%,100%{opacity:.55;transform:scale(.92)}50%{opacity:1;transform:scale(1.08)}}
.sc-ly-lines{
    min-width:0;flex:1 1 auto;display:flex;flex-direction:column;gap:1px;overflow:hidden;
}
.sc-ly-cur{
    font-size:12.5px;line-height:1.35;font-weight:500;letter-spacing:.005em;
    color:rgba(246,248,252,.96);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
    transition:opacity .14s ease,transform .14s ease;
}
.sc-ly-cur.sc-ly-swap{opacity:0;transform:translateY(2px)}
.sc-ly-cur.sc-ly-muted{color:rgba(195,202,216,.68);font-weight:400;font-style:italic}
.sc-ly-next{
    display:none;font-size:10.5px;line-height:1.25;font-weight:400;
    color:rgba(186,194,208,.52);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
}
#sc-lyrics.sc-ly-two .sc-ly-next{display:block}
#sc-lyrics.sc-ly-two .sc-ly-next:empty{display:none}
.sc-ly-acts{
    display:flex;align-items:center;gap:2px;flex:0 0 auto;
    max-width:0;opacity:0;margin-left:-8px;overflow:hidden;pointer-events:none;
    transition:max-width .18s ease,opacity .15s ease,margin-left .18s ease;
}
#sc-lyrics:hover .sc-ly-acts,#sc-lyrics:focus-within .sc-ly-acts{
    max-width:86px;opacity:1;margin-left:2px;pointer-events:auto;
}
.sc-ly-btn{
    width:22px;height:22px;border-radius:999px;border:0;padding:0;margin:0;
    background:transparent;color:rgba(220,226,236,.72);
    display:inline-flex;align-items:center;justify-content:center;cursor:pointer;
    transition:background-color .12s ease,color .12s ease,transform .1s ease;
}
.sc-ly-btn:hover{background:rgba(255,255,255,.11);color:#fff}
.sc-ly-btn:active{transform:scale(.92)}
.sc-ly-btn.ok{color:#57f287}
.sc-ly-btn svg{fill:currentColor;display:block}
.sc-ly-prog{
    position:absolute;left:12px;right:12px;bottom:0;height:1.5px;
    background:rgba(255,255,255,.06);border-radius:2px;overflow:hidden;pointer-events:none;
}
.sc-ly-prog-fill{
    height:100%;width:0%;background:rgba(255,255,255,.32);border-radius:2px;
    transition:width .16s linear;
}
#sc-lyrics.sc-ly-noprog .sc-ly-prog{display:none}
.sc-ly-sp-btn{
    width:22px;height:22px;border-radius:6px;flex:0 0 auto;
    display:inline-flex!important;align-items:center;justify-content:center;
    color:rgba(255,255,255,.42);background:transparent;border:0;padding:0;
    cursor:pointer;transition:background-color .14s ease,color .14s ease,transform .1s ease;
}
.sc-ly-sp-btn:hover{background:rgba(255,255,255,.12);color:#fff}
.sc-ly-sp-btn:active{transform:scale(.92)}
.sc-ly-sp-btn.on{color:#1ed760;background:rgba(30,215,96,.12)}
.sc-ly-sp-btn.on:hover{background:rgba(30,215,96,.2)}
.sc-ly-sp-btn svg{width:13px;height:13px;fill:currentColor;display:block}
@media (prefers-reduced-motion:reduce){
    #sc-lyrics,.sc-ly-cur,.sc-ly-acts,.sc-ly-prog-fill{transition:none!important}
    .sc-ly-dot{animation:none!important}
}
`);

        // ---------- LRC cache (memory + sessionStorage) ----------
        const memCache = new Map();
        const loadCache = () => {
            try {
                const raw = sessionStorage.getItem(CACHE_KEY);
                if (!raw) return;
                const arr = JSON.parse(raw);
                if (Array.isArray(arr)) {
                    for (const [k, v] of arr.slice(-MAX_CACHE)) {
                        if (typeof k === "string" && v && typeof v === "object") memCache.set(k, v);
                    }
                }
            } catch { }
        };
        const saveCache = () => {
            try {
                const entries = [...memCache.entries()].slice(-MAX_CACHE);
                sessionStorage.setItem(CACHE_KEY, JSON.stringify(entries));
            } catch { }
        };
        const cacheSet = (key, val) => {
            if (memCache.has(key)) memCache.delete(key);
            memCache.set(key, val);
            while (memCache.size > MAX_CACHE) {
                const first = memCache.keys().next().value;
                memCache.delete(first);
            }
            saveCache();
        };
        loadCache();

        // ---------- LRC parser ----------
        function parseLrc(lrc) {
            if (!lrc || typeof lrc !== "string") return [];
            const out = [];
            const rawLines = lrc.split(/\r?\n/);
            const tagRe = /\[(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?\]/g;
            for (const raw of rawLines) {
                tagRe.lastIndex = 0;
                const times = [];
                let m;
                while ((m = tagRe.exec(raw)) !== null) {
                    const mins = parseInt(m[1], 10);
                    const secs = parseInt(m[2], 10);
                    const frac = m[3] ? parseInt(m[3].padEnd(3, "0").slice(0, 3), 10) / 1000 : 0;
                    times.push(mins * 60 + secs + frac);
                }
                if (!times.length) continue;
                const text = raw.replace(tagRe, "").trim();
                for (const t of times) out.push({ t, text });
            }
            out.sort((a, b) => a.t - b.t);
            // Collapse duplicate consecutive empty breaks; keep non-empty lines and long-gap rests
            const cleaned = [];
            for (let i = 0; i < out.length; i++) {
                const item = out[i];
                if (item.text) {
                    cleaned.push(item);
                } else if (cleaned.length && cleaned[cleaned.length - 1].text) {
                    const next = out[i + 1];
                    if (next && (next.t - item.t) >= 6) cleaned.push({ t: item.t, text: "" });
                }
            }
            return cleaned;
        }

        function parsePlainFallback(plain, durSec) {
            if (!plain || typeof plain !== "string" || !(durSec > 15)) return [];
            const lines = plain.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
            if (lines.length < 2) return [];
            const start = Math.min(8, durSec * 0.06);
            const end = Math.max(start + 10, durSec * 0.92);
            const step = (end - start) / lines.length;
            return lines.map((text, i) => ({ t: start + i * step, text }));
        }

        function findLineIndex(lines, sec) {
            if (!lines.length || sec < lines[0].t - 0.15) return -1;
            let lo = 0, hi = lines.length - 1, ans = 0;
            while (lo <= hi) {
                const mid = (lo + hi) >> 1;
                if (lines[mid].t <= sec + 0.08) { ans = mid; lo = mid + 1; }
                else hi = mid - 1;
            }
            return ans;
        }

        // ---------- lyrics fetcher (loader.js bridge + direct lrclib fallback) ----------
        let reqSeq = 0;
        let bridgeKnown = null; // null = unknown, true = works, false = use direct fetch
        const pendingReqs = new Map();

        const onBridgeRes = e => {
            const d = e.detail || {};
            if (!d.reqId) return;
            const cb = pendingReqs.get(d.reqId);
            if (!cb) return;
            pendingReqs.delete(d.reqId);
            bridgeKnown = true;
            cb(d);
        };
        api.on(window, "skycord-lyrics-res", onBridgeRes);

        async function directFetchLrc(title, artist, durSec) {
            const cleanTitle = title
                .replace(/\s*[\(\[](?:feat\.?|ft\.?|with|remaster(?:ed)?|deluxe|bonus|radio edit|explicit|clean|version|mix|live|official)[^\)\]]*[\)\]]/gi, "")
                .replace(/\s*-\s*(?:remaster(?:ed)?|single|radio edit|bonus track|live|deluxe|explicit|clean|acoustic|sped up|slowed).*$/i, "")
                .trim() || title;
            const primaryArtist = artist.split(/\s*(?:,|;|•|&|\bfeat\.?\b|\bft\.?\b|\bx\b)\s*/i)[0].trim() || artist;
            const getJson = async url => {
                const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
                const tid = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch { } }, 4500) : 0;
                try {
                    const res = await fetch(url, { signal: ctrl ? ctrl.signal : undefined, cache: "no-store" });
                    if (!res.ok) return null;
                    return await res.json();
                } finally { if (tid) clearTimeout(tid); }
            };
            let netErr = false;
            try {
                if (artist) {
                    const p = new URLSearchParams({ artist_name: artist, track_name: title });
                    if (durSec > 0) p.set("duration", String(Math.round(durSec)));
                    const exact = await getJson("https://lrclib.net/api/get?" + p.toString());
                    if (exact && (exact.syncedLyrics || exact.instrumental || exact.plainLyrics)) {
                        return { ok: true, syncedLyrics: exact.syncedLyrics || "", plainLyrics: exact.plainLyrics || "", instrumental: !!exact.instrumental };
                    }
                }
            } catch { netErr = true; }
            try {
                const sp = new URLSearchParams({ track_name: cleanTitle });
                if (primaryArtist) sp.set("artist_name", primaryArtist);
                const list = await getJson("https://lrclib.net/api/search?" + sp.toString());
                if (Array.isArray(list) && list.length) {
                    const hit = list.find(x => x && x.syncedLyrics) || list.find(x => x && x.plainLyrics) || list[0];
                    if (hit) return { ok: true, syncedLyrics: hit.syncedLyrics || "", plainLyrics: hit.plainLyrics || "", instrumental: !!hit.instrumental };
                }
                return { ok: false, notFound: true };
            } catch { netErr = true; }
            return netErr ? { ok: false, networkError: true } : { ok: false, notFound: true };
        }

        const sendCmd = c => {
            if (typeof api.command === "function") api.command(c);
            else console.log("[skycord] cmd:" + c);
        };

        function fetchViaBridge(title, artist, durSec) {
            return new Promise(resolve => {
                const reqId = "ly_" + (++reqSeq) + "_" + Date.now().toString(36);
                let settled = false;
                const done = res => {
                    if (settled) return;
                    settled = true;
                    pendingReqs.delete(reqId);
                    resolve(res);
                };
                pendingReqs.set(reqId, done);
                const t = setTimeout(() => done(null), bridgeKnown === true ? 7000 : 1200);
                const orig = pendingReqs.get(reqId);
                pendingReqs.set(reqId, res => { clearTimeout(t); orig(res); });
                sendCmd("bc:lyrics:" + JSON.stringify({ reqId, title, artist, durSec: Math.round(durSec || 0) }));
            });
        }

        async function fetchLyrics(title, artist, durSec) {
            const key = (artist + "||" + title).toLowerCase().trim();
            if (memCache.has(key)) return memCache.get(key);
            let res = null;
            let bridgeTimedOut = false;
            if (bridgeKnown !== false) {
                res = await fetchViaBridge(title, artist, durSec);
                if (!res && bridgeKnown === null) {
                    bridgeTimedOut = true;
                    const direct = await directFetchLrc(title, artist, durSec);
                    if (direct) res = direct;
                }
            } else {
                res = await directFetchLrc(title, artist, durSec);
            }
            if (bridgeTimedOut && (!res || res.networkError)) {
                return { lines: [], instrumental: false, hasPlain: false, notFound: false, needsRestart: true };
            }
            const synced = res && res.syncedLyrics ? parseLrc(res.syncedLyrics) : [];
            const lines = synced.length ? synced : (res && res.plainLyrics ? parsePlainFallback(res.plainLyrics, durSec) : []);
            const parsed = {
                lines,
                approx: !synced.length && lines.length > 0,
                instrumental: !!(res && res.instrumental),
                hasPlain: !!(res && res.plainLyrics),
                notFound: !res || !res.ok,
                needsRestart: false
            };
            if (res && !res.networkError) cacheSet(key, parsed);
            return parsed;
        }

        // ---------- chat composer drop helper ----------
        const findEditor = () =>
            document.querySelector('[class*="channelTextArea_"] [role="textbox"][data-slate-editor="true"]')
            || document.querySelector('[class*="channelTextArea"] [role="textbox"][data-slate-editor="true"]')
            || document.querySelector('[role="textbox"][data-slate-editor="true"]');

        function dropLyricToChat(lineText) {
            if (!lineText) return false;
            const prefix = api.settings.get("quotePrefix", true) ? "\u266A " : "";
            const out = prefix + lineText;
            const box = findEditor();
            if (box) {
                box.focus();
                const before = box.textContent || "";
                try {
                    const dt = new DataTransfer();
                    dt.setData("text/plain", out);
                    box.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
                } catch { }
                if ((box.textContent || "") === before) {
                    try { box.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertText", data: out, bubbles: true, cancelable: true })); } catch { }
                }
                if ((box.textContent || "") === before) {
                    try { document.execCommand("insertText", false, out); } catch { }
                }
                if ((box.textContent || "") !== before) return true;
            }
            try {
                navigator.clipboard.writeText(out);
                api.toast("Copied lyric to clipboard", "#57f287", 1800);
                return true;
            } catch {
                return false;
            }
        }

        // ---------- build compact floating pill ----------
        const dotEl = h("span", { class: "sc-ly-dot", "aria-hidden": "true" });
        const curEl = h("div", { class: "sc-ly-cur" });
        const nextEl = h("div", { class: "sc-ly-next" });
        const linesWrap = h("div", { class: "sc-ly-lines" }, curEl, nextEl);

        const sendBtn = h("button", { type: "button", class: "sc-ly-btn", title: "Drop current lyric into chat (double-click text)", "aria-label": "Drop lyric into chat" }, ico(PATH.send, 11));
        const modeBtn = h("button", { type: "button", class: "sc-ly-btn", title: "Switch 1-line / 2-line view", "aria-label": "Toggle 1-line or 2-line view" }, ico(PATH.lines2, 12));
        const hideBtn = h("button", { type: "button", class: "sc-ly-btn", title: "Hide lyrics (Alt+Shift+L)", "aria-label": "Hide lyrics" }, ico(PATH.close, 11));
        const actsEl = h("div", { class: "sc-ly-acts" }, sendBtn, modeBtn, hideBtn);

        const progFill = h("div", { class: "sc-ly-prog-fill" });
        const progEl = h("div", { class: "sc-ly-prog" }, progFill);

        const pill = h("div", { id: "sc-lyrics", role: "region", "aria-label": "Spotify Live Lyrics" }, dotEl, linesWrap, actsEl, progEl);
        document.body.append(pill);

        // ---------- state ----------
        let st = { running: false, playing: false, title: "", artist: "", pos: 0, dur: 0, at: 0, src: "" };
        let lastMediaEventAt = 0;
        let activeTrackKey = "";
        let trackData = null; // { lines, instrumental, hasPlain, notFound }
        let loadingTrackKey = "";
        let lastRenderedIdx = -999;
        let lastCurText = "";
        let lastNextText = "";
        let userHidden = false;
        let forceRevealHintUntil = 0;
        let swapTimer = 0;
        let sendFeedbackTimer = 0;
        let tickTimer = 0;
        let presenceTimer = 0;
        let winFocused = !document.hidden;

        const currentPosMs = () => {
            if (!st.running) return 0;
            const elapsed = st.playing ? (performance.now() - st.at) : 0;
            const raw = st.pos + elapsed;
            return st.dur > 0 ? Math.max(0, Math.min(st.dur, raw)) : Math.max(0, raw);
        };

        // ---------- layout & saved position ----------
        const clampPos = (x, y) => {
            const w = pill.offsetWidth || 260;
            const hgt = pill.offsetHeight || 34;
            const maxX = Math.max(8, window.innerWidth - w - 8);
            const maxY = Math.max(8, window.innerHeight - hgt - 8);
            return {
                x: Math.round(Math.max(8, Math.min(maxX, x))),
                y: Math.round(Math.max(8, Math.min(maxY, y)))
            };
        };

        function applySettings() {
            const twoLine = !!api.settings.get("twoLine", false);
            pill.classList.toggle("sc-ly-two", twoLine);
            pill.classList.toggle("sc-ly-noprog", !api.settings.get("progressBar", true));
            modeBtn.replaceChildren(ico(twoLine ? PATH.lines1 : PATH.lines2, 12));
            modeBtn.title = twoLine ? "Switch to ultra-compact 1-line mode" : "Switch to 2-line preview mode";

            const maxW = Number(api.settings.get("maxWidth", 390)) || 390;
            pill.style.setProperty("--sc-ly-maxw", maxW + "px");
            const alpha = Math.max(0.35, Math.min(0.96, Number(api.settings.get("opacity", 0.78)) || 0.78));
            pill.style.setProperty("--sc-ly-alpha", String(alpha));
            pill.style.setProperty("--sc-ly-alpha-h", String(Math.min(0.96, alpha + 0.1)));

            const saved = api.settings.get("pos", null);
            if (saved && typeof saved.x === "number" && typeof saved.y === "number") {
                pill.classList.add("sc-ly-custom");
                const c = clampPos(saved.x, saved.y);
                pill.style.left = c.x + "px";
                pill.style.top = c.y + "px";
                pill.style.bottom = "auto";
            } else {
                pill.classList.remove("sc-ly-custom");
                pill.style.left = "50%";
                pill.style.top = "";
                pill.style.bottom = "66px";
            }
        }

        // ---------- drag to reposition ----------
        let dragState = null;
        pill.addEventListener("pointerdown", e => {
            if (e.button !== 0 || e.target.closest("button")) return;
            const rect = pill.getBoundingClientRect();
            dragState = {
                id: e.pointerId,
                startX: e.clientX,
                startY: e.clientY,
                origLeft: rect.left,
                origTop: rect.top,
                moved: false
            };
            try { pill.setPointerCapture(e.pointerId); } catch { }
        });
        pill.addEventListener("pointermove", e => {
            if (!dragState || e.pointerId !== dragState.id) return;
            const dx = e.clientX - dragState.startX;
            const dy = e.clientY - dragState.startY;
            if (!dragState.moved && (dx * dx + dy * dy) < 16) return;
            if (!dragState.moved) {
                dragState.moved = true;
                pill.classList.add("sc-ly-custom", "sc-ly-drag");
                pill.style.bottom = "auto";
            }
            const c = clampPos(dragState.origLeft + dx, dragState.origTop + dy);
            pill.style.left = c.x + "px";
            pill.style.top = c.y + "px";
        });
        const endDrag = e => {
            if (!dragState || e.pointerId !== dragState.id) return;
            const wasMoved = dragState.moved;
            dragState = null;
            pill.classList.remove("sc-ly-drag");
            if (wasMoved) {
                const rect = pill.getBoundingClientRect();
                api.settings.set("pos", { x: Math.round(rect.left), y: Math.round(rect.top) });
            }
        };
        pill.addEventListener("pointerup", endDrag);
        pill.addEventListener("pointercancel", endDrag);

        api.on(window, "resize", () => {
            if (!pill.classList.contains("sc-ly-custom")) return;
            const saved = api.settings.get("pos", null);
            if (!saved) return;
            const c = clampPos(saved.x, saved.y);
            pill.style.left = c.x + "px";
            pill.style.top = c.y + "px";
        });

        // ---------- button interactions ----------
        const triggerDrop = () => {
            const idx = lastRenderedIdx;
            const line = (trackData && trackData.lines && idx >= 0 && trackData.lines[idx]) ? trackData.lines[idx].text : "";
            if (!line) return;
            if (dropLyricToChat(line)) {
                sendBtn.classList.add("ok");
                sendBtn.replaceChildren(ico(PATH.check, 12));
                clearTimeout(sendFeedbackTimer);
                sendFeedbackTimer = setTimeout(() => {
                    sendBtn.classList.remove("ok");
                    sendBtn.replaceChildren(ico(PATH.send, 11));
                }, 900);
            }
        };
        sendBtn.addEventListener("click", e => { e.stopPropagation(); triggerDrop(); });
        linesWrap.addEventListener("dblclick", e => { e.stopPropagation(); triggerDrop(); });
        modeBtn.addEventListener("click", e => {
            e.stopPropagation();
            api.settings.set("twoLine", !api.settings.get("twoLine", false));
            applySettings();
            if (pill.classList.contains("sc-ly-custom")) {
                const saved = api.settings.get("pos", null);
                if (saved) {
                    const c = clampPos(saved.x, saved.y);
                    pill.style.left = c.x + "px";
                    pill.style.top = c.y + "px";
                }
            }
        });
        hideBtn.addEventListener("click", e => {
            e.stopPropagation();
            userHidden = true;
            renderVisibility();
            api.toast("Lyrics hidden (Alt+Shift+L to show)", "#a8b2c4", 1800);
        });

        // ---------- render helpers ----------
        function setCurLine(text, muted) {
            if (text === lastCurText && curEl.classList.contains("sc-ly-muted") === !!muted) return;
            lastCurText = text;
            clearTimeout(swapTimer);
            curEl.classList.add("sc-ly-swap");
            curEl.classList.toggle("sc-ly-muted", !!muted);
            swapTimer = setTimeout(() => {
                curEl.textContent = text;
                curEl.classList.remove("sc-ly-swap");
            }, 65);
        }

        function setNextLine(text) {
            if (text === lastNextText) return;
            lastNextText = text;
            nextEl.textContent = text;
        }

        function shouldShowPill() {
            if (userHidden) return false;
            if (!st.running || !st.title) return false;
            if (!st.playing && api.settings.get("hidePaused", true)) return false;
            if (trackData && trackData.needsRestart) return true;
            if (trackData && trackData.lines && trackData.lines.length > 0) return true;
            if (Date.now() < forceRevealHintUntil) return true;
            if (!api.settings.get("hideNoLyrics", true)) return true;
            return false;
        }

        // ---------- Spotify Controls card Lyrics toggle button ----------
        let spBtn = null;
        function syncSpButton() {
            if (!spBtn) return;
            const on = !userHidden;
            spBtn.classList.toggle("on", on);
            spBtn.title = on ? "Hide Live Lyrics (Alt+Shift+L)" : "Show Live Lyrics (Alt+Shift+L)";
            spBtn.setAttribute("aria-label", spBtn.title);
        }
        function mountSpButton() {
            const row = document.querySelector('[data-bsp="1"] .bsp-row');
            if (!row) return;
            if (spBtn && row.contains(spBtn)) { syncSpButton(); return; }
            if (spBtn) spBtn.remove();
            spBtn = h("button", { type: "button", class: "sc-ly-sp-btn" }, ico(PATH.lyrics, 13));
            spBtn.addEventListener("pointerdown", e => e.stopPropagation());
            spBtn.addEventListener("click", e => {
                e.preventDefault();
                e.stopPropagation();
                toggleLyricsVisibility();
            });
            const eq = row.querySelector(".bsp-eq");
            if (eq) row.insertBefore(spBtn, eq);
            else row.append(spBtn);
            syncSpButton();
        }

        function renderVisibility() {
            const show = shouldShowPill();
            pill.style.display = show ? "flex" : "none";
            pill.classList.toggle("sc-ly-paused", !st.playing);
            pill.title = st.artist ? (st.artist + " \u2014 " + st.title) : st.title;
            syncSpButton();
            syncLoop();
        }

        function updateLineDisplay() {
            if (!shouldShowPill()) {
                pill.style.display = "none";
                return;
            }
            if (pill.style.display !== "flex") pill.style.display = "flex";
            pill.classList.toggle("sc-ly-paused", !st.playing);

            if (!trackData) {
                lastRenderedIdx = -1;
                setCurLine("\u266A Loading lyrics\u2026", true);
                setNextLine("");
                progFill.style.width = "0%";
                return;
            }
            if (trackData.needsRestart) {
                lastRenderedIdx = -1;
                setCurLine("\u266A Restart Discord once to activate lyrics", true);
                setNextLine("");
                progFill.style.width = "0%";
                return;
            }
            const lines = trackData.lines;
            if (!lines || !lines.length) {
                lastRenderedIdx = -1;
                const msg = trackData.instrumental ? "\u266A Instrumental" : "\u266A No lyrics found for this track";
                setCurLine(msg, true);
                setNextLine("");
                progFill.style.width = "0%";
                return;
            }

            const offsetSec = (Number(api.settings.get("offsetMs", 0)) || 0) / 1000;
            const posSec = currentPosMs() / 1000 + offsetSec;
            const idx = findLineIndex(lines, posSec);

            if (idx !== lastRenderedIdx) {
                lastRenderedIdx = idx;
                if (idx < 0) {
                    setCurLine("\u266A \u2022 \u2022 \u2022", true);
                    setNextLine(lines[0] ? lines[0].text : "");
                } else {
                    const active = lines[idx];
                    const nextNonEmpty = (() => {
                        for (let j = idx + 1; j < lines.length; j++) {
                            if (lines[j].text) return lines[j].text;
                        }
                        return "";
                    })();
                    if (active.text) setCurLine(active.text, false);
                    else setCurLine("\u266A \u2022 \u2022 \u2022", true);
                    setNextLine(nextNonEmpty);
                }
            }

            // Micro progress hairline for current lyric line
            if (idx >= 0 && lines[idx]) {
                const startT = lines[idx].t;
                const endT = (idx + 1 < lines.length) ? lines[idx + 1].t : Math.max(startT + 4, (st.dur / 1000) || (startT + 5));
                const span = Math.max(0.4, endT - startT);
                const pct = Math.max(0, Math.min(100, ((posSec - startT) / span) * 100));
                progFill.style.width = pct.toFixed(1) + "%";
            } else if (lines[0] && lines[0].t > 0) {
                const pct = Math.max(0, Math.min(100, (posSec / lines[0].t) * 100));
                progFill.style.width = pct.toFixed(1) + "%";
            } else {
                progFill.style.width = "0%";
            }
        }

        // ---------- 0% idle sync loop ----------
        function syncLoop() {
            const need = pill.style.display !== "none"
                && !document.hidden
                && winFocused
                && st.running
                && st.playing
                && trackData
                && trackData.lines
                && trackData.lines.length > 0;
            if (!need) {
                if (tickTimer) { clearTimeout(tickTimer); tickTimer = 0; }
                return;
            }
            if (!tickTimer) {
                updateLineDisplay();
                tickTimer = setTimeout(loop, 150);
            }
        }
        const loop = () => {
            tickTimer = 0;
            const need = pill.style.display !== "none"
                && !document.hidden
                && winFocused
                && st.running
                && st.playing
                && trackData
                && trackData.lines
                && trackData.lines.length > 0;
            if (need) {
                updateLineDisplay();
                tickTimer = setTimeout(loop, 150);
            }
        };

        function onVisibilityOrFocus() {
            const bg = document.hidden || !winFocused;
            pill.classList.toggle("sc-ly-bg-paused", bg);
            if (!bg) updateLineDisplay();
            syncLoop();
        }
        api.on(document, "visibilitychange", onVisibilityOrFocus);
        api.on(window, "blur", () => { winFocused = false; onVisibilityOrFocus(); });
        api.on(window, "focus", () => { winFocused = true; onVisibilityOrFocus(); });

        // ---------- track change handler ----------
        async function handleTrackState(nextSt) {
            const prevKey = activeTrackKey;
            st = nextSt;
            const trackKey = (st.running && st.title) ? (st.artist + "||" + st.title).toLowerCase().trim() : "";

            if (!trackKey) {
                activeTrackKey = "";
                trackData = null;
                lastRenderedIdx = -999;
                renderVisibility();
                return;
            }

            if (trackKey !== prevKey) {
                activeTrackKey = trackKey;
                lastRenderedIdx = -999;
                lastCurText = "";
                lastNextText = "";
                // Reset hide-until-next-song if user hid the previous track? Keep userHidden respected unless they hit Alt+Shift+L
                const cached = memCache.get(trackKey);
                if (cached) {
                    trackData = cached;
                    renderVisibility();
                    updateLineDisplay();
                    return;
                }
                trackData = null;
                loadingTrackKey = trackKey;
                renderVisibility();
                const res = await fetchLyrics(st.title, st.artist, (st.dur || 0) / 1000);
                if (activeTrackKey !== trackKey || loadingTrackKey !== trackKey) return;
                trackData = res;
                renderVisibility();
                updateLineDisplay();
            } else {
                renderVisibility();
                updateLineDisplay();
            }
        }

        // ---------- primary source: shared skycord-media bridge ----------
        api.on(window, "skycord-media", e => {
            const d = e.detail || {};
            lastMediaEventAt = Date.now();
            if (d.running === false) {
                handleTrackState({ running: false, playing: false, title: "", artist: "", pos: 0, dur: 0, at: performance.now(), src: "media" });
                return;
            }
            handleTrackState({
                running: true,
                playing: !!d.playing,
                title: String(d.title || "").trim(),
                artist: String(d.artist || "").trim(),
                pos: Number(d.pos) || 0,
                dur: Number(d.dur) || 0,
                at: performance.now(),
                src: "media"
            });
        });

        // ---------- secondary fallback: Discord PresenceStore Spotify activity ----------
        let cachedStores = null;
        function pollDiscordPresence() {
            if (document.hidden || (Date.now() - lastMediaEventAt) < 6000) return;
            try {
                if (!cachedStores) {
                    if (!api.stores || typeof api.stores.get !== "function") return;
                    const UserStore = api.stores.get("UserStore");
                    const PresenceStore = api.stores.get("PresenceStore");
                    if (UserStore && PresenceStore) cachedStores = { UserStore, PresenceStore };
                    else return;
                }
                const me = cachedStores.UserStore.getCurrentUser && cachedStores.UserStore.getCurrentUser();
                if (!me || !me.id) return;
                const acts = cachedStores.PresenceStore.getActivities && cachedStores.PresenceStore.getActivities(me.id);
                const sp = Array.isArray(acts) ? acts.find(a => a && a.name === "Spotify" && a.details) : null;
                if (!sp) {
                    if (st.src === "presence" && st.running) {
                        handleTrackState({ running: false, playing: false, title: "", artist: "", pos: 0, dur: 0, at: performance.now(), src: "presence" });
                    }
                    return;
                }
                const ts = sp.timestamps || {};
                const startMs = Number(ts.start) || 0;
                const endMs = Number(ts.end) || 0;
                const nowMs = Date.now();
                const pos = startMs ? Math.max(0, nowMs - startMs) : 0;
                const dur = (startMs && endMs && endMs > startMs) ? (endMs - startMs) : 0;
                const artist = String(sp.state || "").replace(/;\s*/g, ", ").trim();
                handleTrackState({
                    running: true,
                    playing: true,
                    title: String(sp.details || "").trim(),
                    artist,
                    pos,
                    dur,
                    at: performance.now(),
                    src: "presence"
                });
            } catch { }
        }
        presenceTimer = setInterval(pollDiscordPresence, 4000);

        const toggleLyricsVisibility = () => {
            userHidden = !userHidden;
            if (!userHidden) {
                forceRevealHintUntil = Date.now() + 3500;
                renderVisibility();
                updateLineDisplay();
                if (!st.running) api.toast("Spotify Live Lyrics ON — play a song on Spotify", "#1ed760", 2000);
                else if (trackData && trackData.needsRestart) api.toast("Restart Discord once to activate the lyrics bridge", "#e8c478", 2800);
                else if (trackData && (!trackData.lines || !trackData.lines.length)) api.toast("No lyrics found for " + st.title, "#a8b2c4", 2200);
            } else {
                renderVisibility();
                api.toast("Spotify Live Lyrics hidden", "#a8b2c4", 1500);
            }
        };
        this.__toggleLyrics = toggleLyricsVisibility;

        // ---------- hotkey Alt+Shift+L ----------
        api.on(window, "keydown", e => {
            if (!e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey) return;
            if ((e.key || "").toLowerCase() !== "l") return;
            e.preventDefault();
            toggleLyricsVisibility();
        });

        refreshLyrics = () => {
            applySettings();
            renderVisibility();
            updateLineDisplay();
        };

        applySettings();
        mountSpButton();
        api.dom.observe(() => { try { mountSpButton(); } catch { } }, { throttle: 900 });
        // Start/attach to existing Windows media helper (idempotent; replays last track immediately)
        sendCmd("media:start");
        // Quick presence check in case user is on mobile/web Spotify
        setTimeout(pollDiscordPresence, 1500);

        api.cleanup(() => {
            clearTimeout(tickTimer);
            clearTimeout(swapTimer);
            clearTimeout(sendFeedbackTimer);
            clearInterval(presenceTimer);
            pendingReqs.clear();
            if (spBtn) { spBtn.remove(); spBtn = null; }
            pill.remove();
            refreshLyrics = null;
            delete this.__toggleLyrics;
            // Only stop media helper if Spotify Controls plugin isn't using it
            if (!document.querySelector('[data-bsp="1"]')) {
                sendCmd("media:stop");
            }
        });
    },

    options(api) {
        const set = (k, v) => {
            api.settings.set(k, v);
            if (refreshLyrics) refreshLyrics();
        };
        const resetPosBtn = api.ui.h("button", {
            type: "button",
            style: "padding:4px 10px;border-radius:6px;border:1px solid rgba(255,255,255,.14);background:rgba(255,255,255,.06);color:#eef2f7;font-size:12px;cursor:pointer;",
            onclick: () => {
                api.settings.set("pos", null);
                if (refreshLyrics) refreshLyrics();
                api.toast("Lyrics pill position reset", "#57f287", 1500);
            }
        }, "Reset Position");

        return [
            api.ui.row("2-line mode (show upcoming next line below active line)",
                api.ui.toggle(api.settings.get("twoLine", false), v => set("twoLine", v))),
            api.ui.row("Hide pill while Spotify is paused",
                api.ui.toggle(api.settings.get("hidePaused", true), v => set("hidePaused", v))),
            api.ui.row("Auto-hide when song has no synced lyrics",
                api.ui.toggle(api.settings.get("hideNoLyrics", true), v => set("hideNoLyrics", v))),
            api.ui.row("Show subtle lyric line progress hairline",
                api.ui.toggle(api.settings.get("progressBar", true), v => set("progressBar", v))),
            api.ui.row("Prefix dropped chat lyrics with \u266A",
                api.ui.toggle(api.settings.get("quotePrefix", true), v => set("quotePrefix", v))),
            api.ui.row("Pill max width",
                api.ui.select([
                    ["300", "Mini (300px)"],
                    ["390", "Compact (390px)"],
                    ["500", "Wide (500px)"]
                ], String(api.settings.get("maxWidth", 390)), v => set("maxWidth", Number(v)))),
            api.ui.row("Sync timing offset",
                api.ui.select([
                    ["-1500", "-1.5s (later)"],
                    ["-1000", "-1.0s"],
                    ["-500", "-0.5s"],
                    ["-250", "-0.25s"],
                    ["0", "0.0s (default)"],
                    ["250", "+0.25s"],
                    ["500", "+0.5s"],
                    ["1000", "+1.0s"],
                    ["1500", "+1.5s (earlier)"]
                ], String(api.settings.get("offsetMs", 0)), v => set("offsetMs", Number(v)))),
            api.ui.row("Background opacity",
                api.ui.select([
                    ["0.55", "Light glass (55%)"],
                    ["0.78", "Balanced (78%)"],
                    ["0.92", "Dark solid (92%)"]
                ], String(api.settings.get("opacity", 0.78)), v => set("opacity", Number(v)))),
            api.ui.row("Floating pill position", resetPosBtn),
            api.ui.note("Drag the pill anywhere on screen. Hover to drop the active lyric into chat, toggle 1-line/2-line view, or hide. Double-click the lyric text to insert it into chat. Press Alt+Shift+L anytime to show/hide.")
        ];
    }
});
