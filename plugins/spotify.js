// Spotify Controls: a now-playing card above your user bar (mic / headphones) with play, pause, next, previous,
// shuffle, repeat, volume mixer, and waveform seek bar. Works with the Spotify desktop app on Windows via
// Windows media controls (loader.js runs media.ps1 while enabled). No Spotify login or API key needed.
let refreshSpotify = null;

window.Skycord.definePlugin({
    id: "spotify",
    name: "Spotify Controls",
    description: "Now-playing card above your user bar: play/pause, next, previous, shuffle, repeat/loop, volume, progress and album cover.",
    author: "Skycord",
    version: "2.0.0",
    enabledByDefault: true,
    webpack: false,

    start(api) {
        const { h } = api.ui;
        api.log("Spotify Controls loaded (240Hz rewrite)");

        const NS = "http://www.w3.org/2000/svg";
        const COLLAPSE_KEY = "skycord_spotify_collapsed";
        const WAVE_N = 24;

        const PATH = {
            note: "M12 3v10.55A4 4 0 1 0 14 17V7h4V3h-6z",
            prev: "M6 6h2v12H6zm3.5 6 8.5 6V6z",
            next: "M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z",
            play: "M8 5v14l11-7z",
            pause: "M6 19h4V5H6v14zm8-14v14h4V5h-4z",
            shuffle: "M10.59 9.17 5.41 4 4 5.41l5.17 5.17 1.42-1.41zM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.46 20 9.5V4h-5.5zm.33 9.41-1.41 1.41 3.13 3.13L14.5 20H20v-5.5l-2.04 2.04-3.13-3.13z",
            repeat: "M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z",
            repeatOne: "M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4zm-4-2V9h-1l-2 1v1h1.5v4H13z",
            volUp: "M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 7.97v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z",
            volDown: "M18.5 12A4.5 4.5 0 0 0 16 7.97v8.05c1.48-.73 2.5-2.25 2.5-4.02zM5 9v6h4l5 5V4L9 9H5z",
            volOff: "M16.5 12A4.5 4.5 0 0 0 14 7.97v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51A8.796 8.796 0 0 0 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3 3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06a8.99 8.99 0 0 0 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4 9.91 6.09 12 8.18V4z",
            chevron: "M7.41 8.59L12 13.17l4.59-4.58L18 10l-6 6-6-6 1.41-1.41z"
        };

        const send = cmd => api.command("media:" + cmd);

        const ico = d => {
            const s = document.createElementNS(NS, "svg");
            s.setAttribute("viewBox", "0 0 24 24");
            const p = document.createElementNS(NS, "path");
            p.setAttribute("d", d);
            s.append(p);
            return s;
        };

        const fmt = ms => {
            const t = Math.max(0, Math.floor(ms / 1000));
            return Math.floor(t / 60) + ":" + String(t % 60).padStart(2, "0");
        };

        const setText = (el, v) => { if (el.textContent !== v) el.textContent = v; };
        const setVar = (el, k, v) => { if (el._v?.[k] !== v) { (el._v || (el._v = {}))[k] = v; el.style.setProperty(k, v); } };

        // Stored in its own tiny localStorage key so toggling collapse never triggers Skycord's
        // full ~454 KB config.json serialization + IPC flush (~250ms stall on arrow click).
        const readCollapsed = () => {
            try {
                const raw = localStorage.getItem(COLLAPSE_KEY);
                if (raw === "1" || raw === "0") return raw === "1";
            } catch { }
            return !!api.settings.get("collapsed", false);
        };

        let saveCollapseTimer = 0;
        const schedulePersistCollapsed = val => {
            clearTimeout(saveCollapseTimer);
            saveCollapseTimer = setTimeout(() => {
                saveCollapseTimer = 0;
                try { localStorage.setItem(COLLAPSE_KEY, val ? "1" : "0"); } catch { }
            }, 220);
        };

        // ---------- state ----------
        let st = { running: false, playing: false, title: "", artist: "", pos: 0, dur: 0, key: "", shuffle: false, repeat: "none", volume: null, muted: false, at: performance.now() };
        let art = { key: null, src: "" };
        let holdUntil = 0;
        let holdModeUntil = 0;
        let holdVolUntil = 0;
        let isCollapsed = readCollapsed();

        // ---------- styles ----------
        api.addStyle(`
        .bsp-card{--ac:var(--bc-user-accent,var(--brand-500,#9dbfea));position:relative;overflow:hidden;margin:6px 8px 4px;padding:17px 11px 9px;border-radius:10px;box-sizing:border-box;
            background:color-mix(in srgb,var(--background-surface-high,var(--background-secondary-alt,#101722)) 58%,transparent);
            border:none;box-shadow:none;
            color:var(--text-default,var(--text-normal,#dbdee1));font-family:var(--font-primary,"gg sans","Noto Sans",sans-serif);
            user-select:none;contain:layout style paint;isolation:isolate;animation:bsp-in .3s cubic-bezier(.2,.7,.2,1) backwards}
        .bsp-card.bsp-collapsed{padding:15px 10px 7px;margin:4px 8px 2px;border-radius:9px;cursor:pointer}
        .bsp-roll-btn{position:absolute;top:3px;left:50%;transform:translateX(-50%);width:42px;height:12px;border-radius:6px;
            display:flex;align-items:center;justify-content:center;color:rgba(255,255,255,.42);
            background:rgba(255,255,255,.05);border:none;transition:background .14s,color .14s;z-index:20;cursor:pointer}
        .bsp-roll-btn:hover{background:rgba(255,255,255,.16);color:#fff}
        .bsp-roll-svg{width:12px;height:12px;fill:currentColor;will-change:transform;transition:transform .18s cubic-bezier(.3,1.5,.5,1)}
        .bsp-anim-stage{position:fixed;overflow:hidden;border-radius:10px;pointer-events:none;z-index:9999;contain:strict}
        .bsp-anim-wrap{position:absolute;inset:0;border-radius:10px;overflow:hidden;will-change:transform,opacity;transform:translateZ(0);backface-visibility:hidden}
        .bsp-anim-wrap>.bsp-card{position:relative!important;inset:auto!important;margin:0!important;width:100%!important;height:100%!important;animation:none!important;contain:none}
        .bsp-anim-wrap .bsp-wave i,.bsp-anim-wrap .bsp-btn.main::before,.bsp-anim-wrap .bsp-art{animation:none!important}
        .bsp-card.bsp-collapsed .bsp-roll-svg{transform:rotate(180deg)}

        /* Collapsible body: WAAPI drives height/opacity while body-inner stays on a GPU layer */
        .bsp-body{overflow:hidden;height:auto;opacity:1;contain:layout style}
        .bsp-body-inner{display:flex;flex-direction:column;min-height:0;transform:translateZ(0)}
        .bsp-card.bsp-animating .bsp-body{contain:layout size style;will-change:height,opacity;pointer-events:none}
        .bsp-card.bsp-animating .bsp-body-inner{will-change:transform}
        /* Freeze hidden/collapsing/background inner animations without expensive wildcard selectors */
        .bsp-card.bsp-collapsed .bsp-wave i,
        .bsp-card.bsp-collapsed .bsp-btn.main::before,
        .bsp-card.bsp-collapsed .bsp-art,
        .bsp-card.bsp-animating .bsp-wave i,
        .bsp-card.bsp-animating .bsp-btn.main::before,
        .bsp-card.bsp-animating .bsp-art,
        .bsp-card.bsp-bg-paused .bsp-wave i,
        .bsp-card.bsp-bg-paused .bsp-eq i,
        .bsp-card.bsp-bg-paused .bsp-btn.main::before,
        .bsp-card.bsp-bg-paused .bsp-art,
        .bsp-card.bsp-bg-paused .bsp-marq.scroll .bsp-title{animation-play-state:paused!important}
        .bsp-card.compact.bsp-collapsed .bsp-ctl{display:none!important}

        .bsp-card.bsp-collapsed .bsp-row{gap:8px;padding-top:0}
        .bsp-card.bsp-collapsed .bsp-art{width:24px;height:24px;border-radius:5px}
        .bsp-card.bsp-collapsed .bsp-art svg{width:13px;height:13px}
        .bsp-card.bsp-collapsed .bsp-marq{font-size:12px;line-height:15px}
        .bsp-card.bsp-collapsed .bsp-artist{font-size:10.5px;line-height:13px}
        .bsp-card.bsp-float{position:fixed;left:8px;bottom:72px;width:232px;margin:0;z-index:120;background:var(--background-base-low,var(--background-base-lower,#111));border-color:var(--border-subtle,#202020);box-shadow:0 8px 28px rgba(0,0,0,.5)}
        .bsp-card *{box-sizing:border-box}
        :where(.bsp-card) button{all:unset;box-sizing:border-box;cursor:pointer}
        .bsp-card .bsp-btn:focus-visible{outline:2px solid var(--ac);outline-offset:2px}

        /* Lightweight ambient backdrop: hidden when collapsed so slim bar uses zero GPU blur */
        .bsp-bg{position:absolute;top:-24px;left:-24px;right:-24px;height:240px;background-size:cover;background-position:center;filter:blur(10px) saturate(1.06);
            opacity:.14;pointer-events:none;transition:opacity .4s;transform:translateZ(0);backface-visibility:hidden;contain:strict;
            -webkit-mask-image:radial-gradient(110% 100% at 18% 22%,#000 8%,transparent 78%);
            mask-image:radial-gradient(110% 100% at 18% 22%,#000 8%,transparent 78%)}
        .bsp-card.noart .bsp-bg,.bsp-card.bsp-collapsed .bsp-bg{display:none}

        .bsp-row{position:relative;display:flex;align-items:center;gap:10px}
        .bsp-art{width:44px;height:44px;border-radius:8px;flex:none;display:flex;align-items:center;justify-content:center;color:var(--ac);
            background:rgba(127,127,127,.28) center/cover no-repeat;box-shadow:0 4px 14px rgba(0,0,0,.35)}
        .bsp-art svg{width:22px;height:22px;fill:currentColor}
        .bsp-card:not(.noart) .bsp-art svg{display:none}
        .bsp-card.playing .bsp-art{animation:bsp-pulse 3.2s ease-in-out infinite}
        .bsp-text{flex:1;min-width:0}
        .bsp-marq{overflow:hidden;white-space:nowrap;font-weight:700;font-size:13.5px;line-height:18px;color:var(--header-primary,#f2f3f5)}
        .bsp-title{display:inline-block}
        .bsp-marq.scroll .bsp-title{animation:bsp-marq var(--dur,8s) ease-in-out infinite alternate;will-change:transform}
        .bsp-artist{overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-size:12px;line-height:16px;color:var(--text-muted,#949ba4)}

        /* Soundbar stays compositor-driven up to 240Hz whether expanded or collapsed */
        .bsp-eq{display:flex;align-items:flex-end;gap:2px;width:15px;height:14px;flex:none;opacity:.9}
        .bsp-eq i{flex:1;height:100%;border-radius:1px;background:var(--ac);transform:scaleY(.22);transform-origin:bottom;will-change:transform;transition:transform .3s}
        .bsp-card.playing .bsp-eq i{animation:bsp-eq .9s ease-in-out infinite alternate}
        .bsp-card.playing .bsp-eq i:nth-child(2){animation-duration:.65s;animation-delay:-.2s}
        .bsp-card.playing .bsp-eq i:nth-child(3){animation-duration:1.1s;animation-delay:-.45s}
        .bsp-card.playing .bsp-eq i:nth-child(4){animation-duration:.8s;animation-delay:-.1s}

        .bsp-ctl{position:relative;display:flex;align-items:center;justify-content:center;gap:8px;margin-top:8px}
        .bsp-btn{position:relative;width:30px;height:30px;border-radius:50%;display:flex;align-items:center;justify-content:center;color:var(--header-primary,#f2f3f5);
            background:rgba(255,255,255,.04);box-shadow:none;
            transition:background .2s,transform .2s cubic-bezier(.3,1.5,.5,1),color .2s,opacity .2s}
        .bsp-btn:hover{background:rgba(255,255,255,.13);box-shadow:none;transform:translateY(-1px) scale(1.08)}
        .bsp-btn:active{transform:scale(.88);transition-duration:.08s}
        .bsp-btn svg{width:20px;height:20px;fill:currentColor;animation:bsp-pop .32s cubic-bezier(.3,1.7,.5,1);transition:transform .22s cubic-bezier(.3,1.5,.5,1)}
        .bsp-btn.prev:hover svg{transform:translateX(-2px)}
        .bsp-btn.next:hover svg{transform:translateX(2px)}
        .bsp-btn.prev:active svg{transform:translateX(-5px)}
        .bsp-btn.next:active svg{transform:translateX(5px)}
        .bsp-rips{position:absolute;inset:0;border-radius:50%;overflow:hidden;pointer-events:none}
        .bsp-rip{position:absolute;width:10px;height:10px;margin:-5px 0 0 -5px;border-radius:50%;background:currentColor;opacity:.4;animation:bsp-rip .55s ease-out forwards}
        .bsp-btn.opt{width:28px;height:28px;background:transparent;box-shadow:none;opacity:.6}
        .bsp-btn.opt:hover{opacity:1;background:rgba(255,255,255,.12);box-shadow:none}
        .bsp-btn.opt svg{width:17px;height:17px}
        .bsp-btn.opt.on{color:var(--ac);opacity:1;background:color-mix(in srgb,var(--ac) 20%,transparent);
            box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--ac) 45%,transparent),0 0 12px color-mix(in srgb,var(--ac) 40%,transparent)}
        .bsp-btn.opt.on svg{filter:drop-shadow(0 0 3px color-mix(in srgb,var(--ac) 80%,transparent))}
        .bsp-btn.main{width:38px;height:38px;color:#04120a;
            background:linear-gradient(145deg,color-mix(in srgb,var(--ac) 55%,#fff),var(--ac) 55%,color-mix(in srgb,var(--ac) 75%,#000));
            box-shadow:0 4px 14px color-mix(in srgb,var(--ac) 55%,transparent),inset 0 1px 0 rgba(255,255,255,.45),inset 0 -2px 4px rgba(0,0,0,.18)}
        .bsp-btn.main:hover{background:linear-gradient(145deg,color-mix(in srgb,var(--ac) 45%,#fff),var(--ac) 55%,color-mix(in srgb,var(--ac) 80%,#000));
            box-shadow:0 6px 20px color-mix(in srgb,var(--ac) 70%,transparent),inset 0 1px 0 rgba(255,255,255,.5),inset 0 -2px 4px rgba(0,0,0,.18);transform:translateY(-1px) scale(1.1)}
        .bsp-btn.main:active{transform:scale(.9)}
        .bsp-btn.main svg{width:22px;height:22px}
        .bsp-btn.main::before{content:"";position:absolute;inset:0;border-radius:50%;pointer-events:none;box-shadow:0 0 0 2px color-mix(in srgb,var(--ac) 50%,transparent);opacity:0}
        .bsp-card.playing .bsp-btn.main::before{animation:bsp-ring 2.2s ease-out infinite}

        .bsp-prog{position:relative;display:flex;align-items:center;gap:8px;margin-top:8px;font-size:11px;color:var(--text-muted,#949ba4);font-variant-numeric:tabular-nums}
        .bsp-time{min-width:28px;flex:none}
        .bsp-time.r{text-align:right}
        .bsp-bar{position:relative;flex:1;height:26px;cursor:pointer;touch-action:none;--p:0%;--hp:0%}
        .bsp-wave{position:absolute;inset:0;display:flex;align-items:center;gap:2px}
        .bsp-wave i{flex:1;min-width:1px;height:calc(var(--h) * 100%);border-radius:2px;transform-origin:center;transition:transform .25s}
        .bsp-wl{position:absolute;inset:0}
        .bsp-wl.dim i{background:rgba(127,127,127,.38)}
        .bsp-wl.lit{clip-path:inset(0 calc(100% - var(--p)) 0 0)}
        .bsp-wl.lit i{background:linear-gradient(to top,color-mix(in srgb,var(--ac) 70%,#000),var(--ac) 55%,color-mix(in srgb,var(--ac) 60%,#fff))}
        .bsp-wl.ghost{clip-path:inset(0 calc(100% - var(--hp)) 0 0);opacity:0;transition:opacity .15s}
        .bsp-wl.ghost i{background:rgba(255,255,255,.28)}
        .bsp-bar:hover .bsp-wl.ghost,.bsp-bar.drag .bsp-wl.ghost{opacity:1}
        .bsp-card.playing .bsp-wave:not(.ghost) i{animation:bsp-bounce var(--bd,1s) ease-in-out infinite alternate;animation-delay:var(--dl,0s)}
        .bsp-bar:hover .bsp-wave i,.bsp-bar.drag .bsp-wave i{animation-play-state:paused;transform:scaleY(1.12)}
        .bsp-head{position:absolute;top:1px;bottom:1px;left:var(--p);width:2px;margin-left:-1px;border-radius:1px;background:#fff;
            box-shadow:0 0 8px 1px var(--ac),0 0 2px #fff;opacity:0;transition:opacity .2s,transform .2s}
        .bsp-card.playing .bsp-head,.bsp-bar:hover .bsp-head,.bsp-bar.drag .bsp-head{opacity:.95}
        .bsp-bar:hover .bsp-head,.bsp-bar.drag .bsp-head{transform:scaleY(1.15)}
        .bsp-tip{position:absolute;bottom:100%;left:var(--hp);margin-bottom:4px;transform:translateX(-50%) translateY(3px);padding:2px 6px;border-radius:6px;
            font-size:10.5px;font-weight:700;line-height:14px;color:#fff;background:rgba(0,0,0,.78);pointer-events:none;opacity:0;transition:opacity .15s,transform .15s;white-space:nowrap}
        .bsp-bar:hover .bsp-tip,.bsp-bar.drag .bsp-tip{opacity:1;transform:translateX(-50%)}

        .bsp-card.idle .bsp-ctl,.bsp-card.idle .bsp-prog,.bsp-card.idle .bsp-vol,.bsp-vol.novol{opacity:.4;pointer-events:none}
        .bsp-card.compact{padding:8px 10px}
        .bsp-card.compact .bsp-ctl{margin:0;gap:2px}
        .bsp-card.compact .bsp-eq,.bsp-card.compact .bsp-time,.bsp-card.compact .bsp-btn.opt{display:none}
        .bsp-card.compact .bsp-prog{margin-top:7px}
        .bsp-card.compact .bsp-btn{width:26px;height:26px}
        .bsp-card.compact .bsp-btn svg{width:18px;height:18px}
        .bsp-card.compact .bsp-btn.main{width:30px;height:30px}

        .bsp-vol{position:relative;display:flex;align-items:center;gap:6px;margin-top:6px;font-size:11px;color:var(--text-muted,#949ba4);font-variant-numeric:tabular-nums}
        .bsp-vbtn{position:relative;width:24px;height:24px;border-radius:50%;flex:none;display:flex;align-items:center;justify-content:center;color:var(--text-muted,#949ba4);
            transition:background .2s,color .2s,transform .2s cubic-bezier(.3,1.5,.5,1)}
        .bsp-vbtn:hover{background:rgba(255,255,255,.14);color:var(--header-primary,#f2f3f5);transform:scale(1.12)}
        .bsp-vbtn:active{transform:scale(.88)}
        .bsp-vbtn svg{width:16px;height:16px;fill:currentColor;animation:bsp-pop .3s cubic-bezier(.3,1.7,.5,1)}
        .bsp-vbar{position:relative;flex:1;height:20px;cursor:pointer;touch-action:none;--p:0%;--hp:0%}
        .bsp-vbar::before{content:"";position:absolute;inset:-4px 0}
        .bsp-vw{display:flex;align-items:flex-end;gap:2px}
        .bsp-vw i{flex:1;min-width:1px;height:calc(var(--h) * 100%);border-radius:2px;transform-origin:bottom}
        .bsp-wl.bsp-vw.lit i{background:color-mix(in srgb,#ff4d6d calc(var(--t) * .55%),var(--ac))}
        .bsp-wl.bsp-vw.lit{filter:none}
        .bsp-vbar:hover .bsp-wl.ghost,.bsp-vbar.drag .bsp-wl.ghost{opacity:1}
        .bsp-vbar:hover .bsp-tip,.bsp-vbar.drag .bsp-tip{opacity:1;transform:translateX(-50%)}
        .bsp-vnum{min-width:24px;flex:none;text-align:right}

        @keyframes bsp-in{from{opacity:0;transform:translateY(8px) scale(.97)}to{opacity:1;transform:none}}
        @keyframes bsp-pulse{0%,100%{transform:scale(1)}50%{transform:scale(1.045)}}
        @keyframes bsp-bounce{from{transform:scaleY(.62)}to{transform:scaleY(1)}}
        @keyframes bsp-pop{from{transform:scale(.4) rotate(-25deg);opacity:0}to{transform:none;opacity:1}}
        @keyframes bsp-rip{to{transform:scale(7);opacity:0}}
        @keyframes bsp-ring{0%{transform:scale(1);opacity:.55}100%{transform:scale(1.5);opacity:0}}
        @keyframes bsp-eq{from{transform:scaleY(.2)}to{transform:scaleY(1)}}
        @keyframes bsp-marq{0%,18%{transform:translateX(0)}82%,100%{transform:translateX(var(--shift,0px))}}
        @media (prefers-reduced-motion:reduce){:root:not([data-bc-motion="on"]) .bsp-card,:root:not([data-bc-motion="on"]) .bsp-card *{animation:none!important;transition:none!important}}
        `);

        // ---------- UI helpers ----------
        const ripTimers = new Set();
        const withRipple = b => {
            const rips = h("span", { class: "bsp-rips" });
            b.append(rips);
            b.addEventListener("pointerdown", e => {
                const r = b.getBoundingClientRect();
                const d = h("span", { class: "bsp-rip" });
                d.style.left = (e.clientX - r.left) + "px";
                d.style.top = (e.clientY - r.top) + "px";
                rips.append(d);
                const t = setTimeout(() => { ripTimers.delete(t); d.remove(); }, 600);
                ripTimers.add(t);
            });
            return b;
        };

        const setIco = (b, d, key) => {
            if (key && b.getAttribute("data-icon") === key) return;
            if (key) b.setAttribute("data-icon", key);
            const n = ico(d), old = b.querySelector("svg");
            if (old) old.replaceWith(n); else b.prepend(n);
        };

        const ctlBtn = (d, label, cls, onclick) => {
            const b = h("button", { type: "button", class: "bsp-btn" + (cls ? " " + cls : ""), title: label, "aria-label": label }, ico(d));
            b.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); onclick(); });
            return withRipple(b);
        };

        const createWaveLayers = (extraCls, count, initBar) => {
            const layers = ["dim", "ghost", "lit"].map(kind => {
                const layer = h("div", { class: `bsp-wl ${extraCls} ${kind}` });
                for (let i = 0; i < count; i++) {
                    const bar = h("i");
                    if (initBar) initBar(bar, i);
                    layer.append(bar);
                }
                return layer;
            });
            return { dim: layers[0], ghost: layers[1], lit: layers[2] };
        };

        // ---------- card elements ----------
        const els = {};
        const rollSvg = ico(PATH.chevron);
        rollSvg.classList.add("bsp-roll-svg");
        els.rollBtn = h("button", { type: "button", class: "bsp-roll-btn" }, rollSvg);
        els.bg = h("div", { class: "bsp-bg" });
        els.art = h("div", { class: "bsp-art" }, ico(PATH.note));
        els.title = h("span", { class: "bsp-title" });
        els.marq = h("div", { class: "bsp-marq" }, els.title);
        els.artist = h("div", { class: "bsp-artist" });
        els.eq = h("div", { class: "bsp-eq" }, h("i"), h("i"), h("i"), h("i"));
        els.row = h("div", { class: "bsp-row" }, els.art, h("div", { class: "bsp-text" }, els.marq, els.artist), els.eq);

        els.shuf = ctlBtn(PATH.shuffle, "Shuffle", "opt", () => {
            st.shuffle = !st.shuffle;
            holdModeUntil = performance.now() + 1200;
            send("shuffle:" + (st.shuffle ? "on" : "off"));
            syncControls();
        });
        els.rep = ctlBtn(PATH.repeat, "Repeat", "opt", () => {
            const modes = api.settings.get("repeatAll", false) ? ["none", "track", "list"] : ["none", "track"];
            const next = modes[(modes.indexOf(st.repeat) + 1) % modes.length];
            st.repeat = next;
            holdModeUntil = performance.now() + 1200;
            send("repeat:" + next);
            syncControls();
        });
        els.prev = ctlBtn(PATH.prev, "Previous", "prev", () => send("prev"));
        els.play = ctlBtn(PATH.play, "Play / Pause", "main", () => {
            st.pos = currentPos();
            st.at = performance.now();
            st.playing = !st.playing;
            holdUntil = performance.now() + 900;
            send("toggle");
            syncPlayState();
        });
        els.next = ctlBtn(PATH.next, "Next", "next", () => send("next"));
        els.ctl = h("div", { class: "bsp-ctl" }, els.shuf, els.prev, els.play, els.next, els.rep);

        // ---- waveform seek bar ----
        els.cur = h("span", { class: "bsp-time" }, "0:00");
        els.end = h("span", { class: "bsp-time r" }, "0:00");
        const seekLayers = createWaveLayers("bsp-wave", WAVE_N);
        els.dim = seekLayers.dim;
        els.ghost = seekLayers.ghost;
        els.lit = seekLayers.lit;
        els.head = h("div", { class: "bsp-head" });
        els.tip = h("div", { class: "bsp-tip" }, "0:00");
        els.bar = h("div", { class: "bsp-bar", role: "slider", "aria-label": "Seek" }, els.dim, els.ghost, els.lit, els.head, els.tip);

        let waveSeed = null;
        function buildWave(seed) {
            if (waveSeed === seed) return;
            waveSeed = seed;
            let x = 2166136261;
            for (let i = 0; i < seed.length; i++) { x ^= seed.charCodeAt(i); x = Math.imul(x, 16777619); }
            const rnd = () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return ((x >>> 0) % 10000) / 10000; };
            let prev = .5;
            for (let i = 0; i < WAVE_N; i++) {
                const swell = .55 + .45 * Math.sin((i / (WAVE_N - 1)) * Math.PI * (1.2 + rnd()));
                prev = prev * .45 + (.22 + rnd() * .78) * .55;
                const hgt = Math.max(.16, Math.min(1, prev * 0.6 + swell * 0.5)).toFixed(3);
                const dl = (-rnd() * 1.4).toFixed(2) + "s";
                const bd = (.55 + rnd() * .7).toFixed(2) + "s";
                for (const layer of [els.dim, els.ghost, els.lit]) {
                    const bar = layer.children[i];
                    bar.style.setProperty("--h", hgt);
                    bar.style.setProperty("--dl", dl);
                    bar.style.setProperty("--bd", bd);
                }
            }
        }
        buildWave("");

        let seekDrag = false;
        let cachedBarRect = null;
        const fracFrom = e => {
            const r = cachedBarRect || els.bar.getBoundingClientRect();
            return Math.min(1, Math.max(0, (e.clientX - r.left) / (r.width || 1)));
        };
        const hoverSeek = e => {
            if (!st.running || !(st.dur > 0)) return;
            const f = fracFrom(e);
            setVar(els.bar, "--hp", (f * 100).toFixed(2) + "%");
            setText(els.tip, fmt(f * st.dur));
            if (seekDrag) {
                setVar(els.bar, "--p", (f * 100).toFixed(2) + "%");
                setText(els.cur, fmt(f * st.dur));
            }
        };
        els.bar.addEventListener("pointerenter", () => { cachedBarRect = els.bar.getBoundingClientRect(); });
        els.bar.addEventListener("pointerleave", () => { if (!seekDrag) cachedBarRect = null; });
        els.bar.addEventListener("pointermove", hoverSeek);
        els.bar.addEventListener("pointerdown", e => {
            if (e.button !== 0 || !(st.dur > 0)) return;
            e.preventDefault();
            cachedBarRect = els.bar.getBoundingClientRect();
            seekDrag = true;
            try { els.bar.setPointerCapture(e.pointerId); } catch { }
            els.bar.classList.add("drag");
            hoverSeek(e);
        });
        const endSeek = e => {
            if (!seekDrag) return;
            seekDrag = false;
            els.bar.classList.remove("drag");
            if (e.type === "pointercancel") { cachedBarRect = null; return; }
            const ms = Math.round(fracFrom(e) * st.dur);
            cachedBarRect = null;
            st.pos = ms; st.at = performance.now();
            send("seek:" + ms);
            tick();
        };
        els.bar.addEventListener("pointerup", endSeek);
        els.bar.addEventListener("pointercancel", endSeek);
        els.prog = h("div", { class: "bsp-prog" }, els.cur, els.bar, els.end);

        // ---- volume waveform ----
        els.vbtn = h("button", { type: "button", class: "bsp-vbtn", title: "Mute Spotify", "aria-label": "Mute Spotify" }, ico(PATH.volUp));
        withRipple(els.vbtn);
        const volLayers = createWaveLayers("bsp-vw", WAVE_N, (bar, i) => {
            const k = i / (WAVE_N - 1);
            bar.style.setProperty("--h", (.28 + .72 * k).toFixed(3));
            bar.style.setProperty("--t", (k * 100).toFixed(1));
        });
        els.vtip = h("div", { class: "bsp-tip" }, "0");
        els.vbar = h("div", { class: "bsp-vbar", role: "slider", "aria-label": "Volume" },
            volLayers.dim, volLayers.ghost, volLayers.lit, els.vtip);
        els.vnum = h("span", { class: "bsp-vnum" }, "--");
        els.vol = h("div", { class: "bsp-vol novol", title: "Spotify volume (appears once Spotify has played something)" }, els.vbtn, els.vbar, els.vnum);

        let volDrag = false, lastVolSend = 0;
        const setVol = (v, final) => {
            v = Math.max(0, Math.min(100, Math.round(v)));
            st.volume = v;
            if (v > 0) st.muted = false;
            holdVolUntil = performance.now() + 1500;
            const now = performance.now();
            if (final || now - lastVolSend > 90) { lastVolSend = now; send("volume:" + v); }
            syncVolume();
        };
        const volFrom = e => {
            const r = els.vbar.getBoundingClientRect();
            return Math.min(1, Math.max(0, (e.clientX - r.left) / (r.width || 1))) * 100;
        };
        els.vbar.addEventListener("pointerdown", e => {
            if (typeof st.volume !== "number") return;
            e.preventDefault();
            volDrag = true;
            try { els.vbar.setPointerCapture(e.pointerId); } catch { }
            els.vbar.classList.add("drag");
            setVol(volFrom(e));
        });
        els.vbar.addEventListener("pointermove", e => {
            const v = volFrom(e);
            setVar(els.vbar, "--hp", v.toFixed(1) + "%");
            setText(els.vtip, String(Math.round(v)));
            if (volDrag) setVol(v);
        });
        const endVolDrag = () => {
            if (!volDrag) return;
            volDrag = false;
            els.vbar.classList.remove("drag");
            if (typeof st.volume === "number") setVol(st.volume, true);
        };
        els.vbar.addEventListener("pointerup", endVolDrag);
        els.vbar.addEventListener("pointercancel", endVolDrag);
        els.vol.addEventListener("wheel", e => {
            if (typeof st.volume !== "number") return;
            e.preventDefault();
            setVol(st.volume + (e.deltaY < 0 ? 5 : -5), true);
        }, { passive: false });
        els.vbtn.addEventListener("click", e => {
            e.preventDefault(); e.stopPropagation();
            if (typeof st.volume !== "number") return;
            st.muted = !st.muted;
            holdVolUntil = performance.now() + 1500;
            send("mute:" + (st.muted ? "on" : "off"));
            syncVolume();
        });

        // ---- card assembly ----
        els.bodyInner = h("div", { class: "bsp-body-inner" }, els.ctl, els.prog, els.vol);
        els.body = h("div", { class: "bsp-body" }, els.bodyInner);
        const card = h("div", { class: "bsp-card noart idle", "data-bsp": "1" }, els.rollBtn, els.bg, els.row, els.body);
        card.style.display = "none";

        // ---------- instant 240Hz compositor collapse / expand engine ----------
        let activeStage = null;
        let activePanel = null;
        let activeAnims = [];
        let pendingDomRaf = 0;
        let isAnimating = false;
        let cachedFullH = 0;
        let cachedSlimH = 0;

        const cardRo = typeof ResizeObserver === "function"
            ? new ResizeObserver(entries => {
                if (isAnimating || card.style.display === "none") return;
                for (const entry of entries) {
                    const hVal = Math.round(entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height);
                    if (hVal > 1) {
                        if (isCollapsed) cachedSlimH = hVal;
                        else cachedFullH = hVal;
                    }
                }
            })
            : null;
        if (cardRo) cardRo.observe(card);

        const bcMotionOK = () => {
            try {
                if (document.documentElement.getAttribute("data-bc-motion") === "on") return true;
                return !(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
            } catch { return true; }
        };

        const resolveSolidBg = el => {
            let cur = el;
            while (cur && cur.nodeType === 1) {
                const c = getComputedStyle(cur).backgroundColor;
                if (c && c !== "transparent" && !/^rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0\s*\)$/.test(c)) {
                    return c;
                }
                cur = cur.parentElement;
            }
            return "#0b111b";
        };

        const applyDomCollapsedState = () => {
            syncCollapseMeta();
            els.body.style.height = isCollapsed ? "0px" : "auto";
            els.body.style.opacity = isCollapsed ? "0" : "1";
            els.body.style.display = isCollapsed ? "none" : "";
            els.bodyInner.style.transform = "";
        };

        const cancelAnims = () => {
            if (pendingDomRaf) {
                cancelAnimationFrame(pendingDomRaf);
                pendingDomRaf = 0;
                applyDomCollapsedState();
            }
            const anims = activeAnims;
            activeAnims = [];
            for (const a of anims) { try { a.cancel(); } catch { } }
            if (activePanel) {
                activePanel.classList.remove("bsp-panel-hide-chrome");
                activePanel = null;
            }
            if (activeStage) { activeStage.remove(); activeStage = null; }
            card.style.visibility = "";
            isAnimating = false;
            card.classList.remove("bsp-animating");
        };

        const syncCollapseMeta = () => {
            card.classList.toggle("bsp-collapsed", isCollapsed);
            const label = isCollapsed ? "Expand Spotify player" : "Collapse Spotify player";
            if (els.rollBtn.title !== label) els.rollBtn.title = label;
            if (els.rollBtn.getAttribute("aria-label") !== label) els.rollBtn.setAttribute("aria-label", label);
        };

        const makeSnap = expandView => {
            const snap = card.cloneNode(true);
            snap.removeAttribute("data-bsp");
            snap.classList.remove("bsp-float", "bsp-animating");
            if (expandView) snap.classList.remove("bsp-collapsed");
            snap.style.visibility = "visible";
            const snapBody = snap.querySelector(".bsp-body");
            if (snapBody) { snapBody.style.display = ""; snapBody.style.height = "auto"; snapBody.style.opacity = "1"; }
            return snap;
        };

        const animateCollapse = () => {
            const panel = !card.classList.contains("bsp-float") && card.parentElement && card.parentElement.matches('[class*="panels_"]') ? card.parentElement : null;
            cancelAnims();
            if (!bcMotionOK() || !card.isConnected || card.style.display === "none") {
                applyDomCollapsedState();
                if (!isCollapsed) tick();
                fitTitle();
                return;
            }

            const host = document.querySelector("#app-mount") || document.body;
            const bg = resolveSolidBg(card.parentElement);
            const startRect = card.getBoundingClientRect();
            if (startRect.height < 2) {
                applyDomCollapsedState();
                if (!isCollapsed) tick();
                fitTitle();
                return;
            }

            let snap, fullRect, deltaY, needImmediateDom = false;
            if (isCollapsed) {
                cachedFullH = Math.round(startRect.height);
                const slimH = cachedSlimH || 51;
                fullRect = startRect;
                deltaY = Math.max(1, cachedFullH - slimH);
                snap = makeSnap(false);
            } else {
                tick();
                cachedSlimH = Math.round(startRect.height);
                if (cachedFullH > cachedSlimH) {
                    fullRect = { left: startRect.left, top: startRect.bottom - cachedFullH, width: startRect.width, height: cachedFullH };
                    deltaY = cachedFullH - cachedSlimH;
                    snap = makeSnap(true);
                } else {
                    // Cold-start expand with no cached full height yet: measure once.
                    applyDomCollapsedState();
                    card.style.visibility = "hidden";
                    fullRect = card.getBoundingClientRect();
                    cachedFullH = Math.round(fullRect.height);
                    deltaY = Math.max(1, cachedFullH - cachedSlimH);
                    snap = makeSnap(true);
                    needImmediateDom = true;
                }
            }

            const stage = h("div", { class: "bsp-anim-stage" });
            stage.style.left = fullRect.left + "px";
            stage.style.top = fullRect.top + "px";
            stage.style.width = fullRect.width + "px";
            stage.style.height = fullRect.height + "px";

            const wrap = h("div", { class: "bsp-anim-wrap" });
            wrap.style.backgroundColor = bg;
            wrap.append(snap);
            stage.append(wrap);
            host.append(stage);

            activeStage = stage;
            isAnimating = true;
            card.classList.add("bsp-animating");
            if (panel) {
                panel.classList.add("bsp-panel-hide-chrome");
                activePanel = panel;
            }

            const dur = 195;
            const ease = "cubic-bezier(0.22, 1, 0.36, 1)";
            const fromY = isCollapsed ? "translate3d(0,0,0)" : `translate3d(0,${deltaY}px,0)`;
            const toY = isCollapsed ? `translate3d(0,${deltaY}px,0)` : "translate3d(0,0,0)";

            const moveAnim = wrap.animate([{ transform: fromY }, { transform: toY }], { duration: dur, easing: ease, fill: "forwards" });
            const fadeAnim = wrap.animate(
                isCollapsed
                    ? [{ opacity: 1, offset: 0 }, { opacity: 1, offset: 0.9 }, { opacity: 0, offset: 1 }]
                    : [{ opacity: 1 }, { opacity: 1 }],
                { duration: dur, easing: "linear", fill: "forwards" }
            );
            const anims = [moveAnim, fadeAnim];

            const snapBody = snap.querySelector(".bsp-body");
            if (snapBody) {
                anims.push(snapBody.animate(
                    isCollapsed
                        ? [{ opacity: 1, offset: 0 }, { opacity: 0, offset: 0.78 }, { opacity: 0, offset: 1 }]
                        : [{ opacity: 0 }, { opacity: 1 }],
                    { duration: dur, easing: ease, fill: "forwards" }
                ));
            }
            const snapArrow = snap.querySelector(".bsp-roll-svg");
            if (snapArrow) {
                anims.push(snapArrow.animate(
                    [{ transform: isCollapsed ? "rotate(0deg)" : "rotate(180deg)" }, { transform: isCollapsed ? "rotate(180deg)" : "rotate(0deg)" }],
                    { duration: dur, easing: ease, fill: "forwards" }
                ));
            }
            activeAnims = anims;

            // Defer sidebar layout update by 1 frame so GPU animation commits with 0ms delay.
            if (!needImmediateDom) {
                pendingDomRaf = requestAnimationFrame(() => {
                    pendingDomRaf = 0;
                    if (activeStage !== stage) return;
                    if (!isCollapsed) card.style.visibility = "hidden";
                    applyDomCollapsedState();
                });
            }

            const finish = () => {
                if (activeStage !== stage) return;
                cancelAnims();
                if (!isCollapsed) tick();
                fitTitle();
                syncLoop();
            };
            moveAnim.onfinish = finish;
            moveAnim.oncancel = finish;
        };

        const setCollapsed = (next, animate, persist = true) => {
            const target = !!next;
            if (target === isCollapsed && animate) return;
            isCollapsed = target;
            if (persist) schedulePersistCollapsed(isCollapsed);
            if (animate) animateCollapse();
            else {
                cancelAnims();
                applyDomCollapsedState();
                if (!isCollapsed) tick();
                fitTitle();
                syncLoop();
            }
        };

        let skipRollClick = false;
        els.rollBtn.addEventListener("pointerdown", e => {
            if (e.button !== 0) return;
            e.preventDefault();
            e.stopPropagation();
            skipRollClick = true;
            setCollapsed(!isCollapsed, true);
        });
        els.rollBtn.addEventListener("click", e => {
            e.preventDefault();
            e.stopPropagation();
            if (skipRollClick) { skipRollClick = false; return; }
            setCollapsed(!isCollapsed, true);
        });

        let skipCardClick = false;
        card.addEventListener("pointerdown", e => {
            if (e.button === 0 && isCollapsed && !e.target.closest("button")) {
                e.stopPropagation();
                skipCardClick = true;
                setCollapsed(false, true);
            }
        });
        card.addEventListener("click", e => {
            if (skipCardClick) { skipCardClick = false; e.stopPropagation(); return; }
            if (isCollapsed && !e.target.closest("button")) {
                setCollapsed(false, true);
            } else {
                e.stopPropagation();
            }
        });

        // ---------- focused state sync helpers ----------
        let lastLayoutCompact = null;
        let lastArtTag = null;
        let titleRaf = 0;

        function currentPos() {
            let p = st.pos;
            if (st.running && st.playing) p += performance.now() - st.at;
            return st.dur > 0 ? Math.min(Math.max(p, 0), st.dur) : Math.max(p, 0);
        }

        function tick() {
            if (seekDrag) return;
            const p = currentPos();
            const frac = st.dur > 0 ? p / st.dur : 0;
            setVar(els.bar, "--p", (frac * 100).toFixed(2) + "%");
            setText(els.cur, fmt(p));
            setText(els.end, st.dur > 0 ? fmt(st.dur) : "-:--");
        }

        function fitTitle() {
            if (titleRaf) cancelAnimationFrame(titleRaf);
            titleRaf = requestAnimationFrame(() => {
                titleRaf = 0;
                if (!card.isConnected || card.style.display === "none") return;
                const over = els.title.scrollWidth - els.marq.clientWidth;
                els.marq.classList.toggle("scroll", over > 4);
                if (over > 4) {
                    setVar(els.marq, "--shift", -(over + 2) + "px");
                    setVar(els.marq, "--dur", Math.max(5, over / 22 + 3).toFixed(1) + "s");
                }
            });
        }

        function syncPlayState() {
            const wantPause = st.running && st.playing;
            card.classList.toggle("playing", wantPause);
            const icon = wantPause ? "pause" : "play";
            setIco(els.play, PATH[icon], icon);
        }

        function syncControls() {
            const shufOn = st.running && !!st.shuffle;
            els.shuf.classList.toggle("on", shufOn);
            const shufTitle = "Shuffle: " + (shufOn ? "on" : "off");
            if (els.shuf.title !== shufTitle) els.shuf.title = els.shuf.ariaLabel = shufTitle;

            const rep = st.running ? (st.repeat || "none") : "none";
            els.rep.classList.toggle("on", rep !== "none");
            const repTitle = "Repeat: " + (rep === "track" ? "this song" : rep === "list" ? "playlist" : "off");
            if (els.rep.title !== repTitle) els.rep.title = els.rep.ariaLabel = repTitle;
            const repIcon = rep === "track" ? "repeatOne" : "repeat";
            setIco(els.rep, PATH[repIcon], repIcon);
        }

        function syncVolume() {
            const volDisp = api.settings.get("volume", true) ? "" : "none";
            if (els.vol.style.display !== volDisp) {
                els.vol.style.display = volDisp;
                cachedFullH = 0;
            }
            const hasVol = st.running && typeof st.volume === "number";
            els.vol.classList.toggle("novol", !hasVol);
            const shown = hasVol ? (st.muted ? 0 : st.volume) : 0;
            setVar(els.vbar, "--p", shown + "%");
            setText(els.vnum, hasVol ? String(shown) : "--");
            const vTitle = st.muted ? "Unmute Spotify" : "Mute Spotify";
            if (els.vbtn.title !== vTitle) els.vbtn.title = els.vbtn.ariaLabel = vTitle;
            const volIcon = shown === 0 ? "volOff" : shown < 50 ? "volDown" : "volUp";
            setIco(els.vbtn, PATH[volIcon], volIcon);
        }

        function render() {
            const hideIdle = api.settings.get("hideIdle", true);
            const compact = !!api.settings.get("compact", false);
            const showProg = api.settings.get("progress", true);

            const wantDisplay = (!st.running && hideIdle) ? "none" : "";
            if (card.style.display !== wantDisplay) card.style.display = wantDisplay;
            card.classList.toggle("idle", !st.running);
            card.classList.toggle("compact", compact);
            const progDisp = showProg ? "" : "none";
            if (els.prog.style.display !== progDisp) {
                els.prog.style.display = progDisp;
                cachedFullH = 0;
            }

            if (lastLayoutCompact !== compact) {
                lastLayoutCompact = compact;
                cachedFullH = 0;
                if (compact) els.row.insertBefore(els.ctl, els.eq);
                else els.bodyInner.prepend(els.ctl);
            }

            syncCollapseMeta();
            syncPlayState();
            syncControls();
            syncVolume();

            const title = st.running ? (st.title || "Nothing playing") : "Spotify isn't running";
            const artist = st.running ? st.artist : "Open Spotify to use the controls";
            const titleChanged = els.title.textContent !== title;
            setText(els.title, title);
            setText(els.artist, artist);
            if (titleChanged) fitTitle();

            const hasArt = st.running && art.src && art.key === st.key;
            card.classList.toggle("noart", !hasArt);
            const artTag = hasArt ? art.src.length + ":" + art.key : "";
            if (lastArtTag !== artTag) {
                lastArtTag = artTag;
                const url = hasArt ? 'url("' + art.src + '")' : "none";
                els.art.style.backgroundImage = url;
                els.bg.style.backgroundImage = url;
            }

            buildWave(st.running ? (st.key || st.title || "") + "|" + st.artist : "");
            if (!isCollapsed && !isAnimating) tick();
            syncLoop();
        }

        refreshSpotify = () => {
            const saved = readCollapsed();
            if (saved !== isCollapsed) setCollapsed(saved, true, false);
            render();
        };

        // ---------- data from loader.js ----------
        const onMedia = e => {
            const d = e.detail || {};
            if (d.art !== undefined && d.art !== null) art = { key: d.artKey, src: String(d.art) };
            if (d.running === false) {
                st = { running: false, playing: false, title: "", artist: "", pos: 0, dur: 0, key: "", shuffle: false, repeat: "none", volume: null, muted: false, at: performance.now() };
            } else {
                const now = performance.now();
                const keepMode = now < holdModeUntil;
                const keepVol = volDrag || now < holdVolUntil;
                const playing = now < holdUntil ? st.playing : !!d.playing;
                st = {
                    running: true, playing,
                    title: String(d.title || ""), artist: String(d.artist || ""),
                    pos: Number(d.pos) || 0, dur: Number(d.dur) || 0,
                    key: String(d.key || ""), at: now,
                    shuffle: keepMode ? st.shuffle : d.shuffle === true,
                    repeat: keepMode ? st.repeat : (d.repeat === "track" || d.repeat === "list" ? d.repeat : "none"),
                    volume: keepVol ? st.volume : (typeof d.volume === "number" ? d.volume : null),
                    muted: keepVol ? st.muted : d.muted === true
                };
            }
            render();
        };
        api.on(window, "skycord-media", onMedia);

        // ---------- placement above user bar ----------
        const usable = el => !card.contains(el) && !el.closest("#skycord-panel") && !el.closest('[role="dialog"],[aria-modal="true"]');
        function findBar() {
            const sec = [...document.querySelectorAll('section[class*="panels"], section[aria-label="User status and settings"], [aria-label*="User area"], [class*="panels_"]')].find(usable);
            return sec || null;
        }

        let placedAs = "";
        function mount() {
            if (placedAs === "bar" && card.isConnected && card.parentElement?.firstElementChild === card) return;
            const bar = findBar();
            let moved = false;
            if (bar) {
                card.classList.remove("bsp-float");
                if (card.parentElement !== bar || bar.firstElementChild !== card) { bar.prepend(card); moved = true; }
                if (placedAs !== "bar") { placedAs = "bar"; api.log("card placed above the user bar"); moved = true; }
            } else if (card.parentElement !== document.body) {
                card.classList.add("bsp-float");
                document.body.append(card);
                if (placedAs !== "float") { placedAs = "float"; api.log("user bar not on screen, using a floating card"); moved = true; }
            }
            if (moved && card.style.display !== "none") fitTitle();
        }
        api.dom.observe(() => { try { mount(); } catch (e) { api.log("placement error: " + (e && e.message || e)); } }, { throttle: 1800 });

        // 4Hz progress ticker ONLY while playing, expanded, visible, and focused; 0 idle wakeups otherwise
        let tickTimer = 0;
        let winFocused = !document.hidden;
        function syncBgPause() {
            const pausedBg = document.hidden || !winFocused;
            card.classList.toggle("bsp-bg-paused", pausedBg);
            syncLoop();
        }
        function syncLoop() {
            const needTick = card.style.display !== "none" && !document.hidden && winFocused && !isCollapsed && !isAnimating && st.running && st.playing;
            if (!needTick) {
                if (tickTimer) { clearTimeout(tickTimer); tickTimer = 0; }
                return;
            }
            if (!tickTimer) {
                tick();
                tickTimer = setTimeout(loop, 250);
            }
        }
        const loop = () => {
            tickTimer = 0;
            const needTick = card.style.display !== "none" && !document.hidden && winFocused && !isCollapsed && !isAnimating && st.running && st.playing;
            if (needTick) {
                tick();
                tickTimer = setTimeout(loop, 250);
            }
        };
        api.on(document, "visibilitychange", syncBgPause);
        api.on(window, "blur", () => { winFocused = false; syncBgPause(); });
        api.on(window, "focus", () => { winFocused = true; syncBgPause(); if (!isCollapsed && !isAnimating) tick(); });

        render();
        mount();
        setCollapsed(isCollapsed, false, false);
        send("start");

        api.cleanup(() => {
            send("stop");
            clearTimeout(tickTimer);
            clearTimeout(saveCollapseTimer);
            for (const t of ripTimers) clearTimeout(t);
            ripTimers.clear();
            if (titleRaf) cancelAnimationFrame(titleRaf);
            if (cardRo) cardRo.disconnect();
            cancelAnims();
            card.remove();
            refreshSpotify = null;
        });
    },

    options(api) {
        const readCol = () => {
            try {
                const raw = localStorage.getItem("skycord_spotify_collapsed");
                if (raw === "1" || raw === "0") return raw === "1";
            } catch { }
            return !!api.settings.get("collapsed", false);
        };
        const set = (k, v) => {
            if (k === "collapsed") {
                try { localStorage.setItem("skycord_spotify_collapsed", v ? "1" : "0"); } catch { }
            } else {
                api.settings.set(k, v);
            }
            if (refreshSpotify) refreshSpotify();
        };
        return [
            api.ui.row("Collapse player into slim bar",
                api.ui.toggle(readCol(), v => set("collapsed", v))),
            api.ui.row("Hide the card when Spotify isn't running",
                api.ui.toggle(api.settings.get("hideIdle", true), v => set("hideIdle", v))),
            api.ui.row("Show progress bar",
                api.ui.toggle(api.settings.get("progress", true), v => set("progress", v))),
            api.ui.row("Compact layout (buttons next to the cover)",
                api.ui.toggle(api.settings.get("compact", false), v => set("compact", v))),
            api.ui.row("Repeat button also has \"repeat playlist\" (off \u2192 song \u2192 playlist)",
                api.ui.toggle(api.settings.get("repeatAll", false), v => set("repeatAll", v))),
            api.ui.row("Show volume bar",
                api.ui.toggle(api.settings.get("volume", true), v => set("volume", v))),
            api.ui.note("Works with the Spotify desktop app on Windows. Click the progress bar to seek. The volume bar controls Spotify's volume in the Windows mixer (separate from the slider inside Spotify; mouse wheel changes it too, the speaker icon mutes). Shuffle and repeat buttons are hidden in the compact layout.")
        ];
    }
});
