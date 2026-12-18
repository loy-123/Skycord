// Passcode Lock (Hardened): protect Discord behind a strong passcode or PIN.
// Security architecture:
//  - Main-process memory-hard scrypt (N=65536, r=8, p=1) with 32-byte salt + 32-byte per-machine pepper
//  - Verifier, lock state & failed-attempt cooldown stored in Windows DPAPI-encrypted vault (pcl-vault.bin)
//  - Zero passcode hashes stored in config.json or localStorage
//  - Main-process DevTools auto-close & shortcut blocking (F12 / Ctrl+Shift+I / Ctrl+R / Alt+K) while locked
//  - Full #app-mount cloak + MutationObserver anti-tamper watchdog (starts before webpack for zero message flash)
//  - Persistent lock & exponential backoff (5s -> 15s -> 30s -> 60s -> 120s) that survive Discord restarts
//  - One-time 80-bit Recovery Key (SC-XXXX-XXXX-XXXX-XXXX) instead of any console backdoor
//  - Current passcode (or Recovery Key) required before changing or removing protection
window.Skycord.definePlugin({
    id: "passcode-lock",
    name: "Passcode Lock",
    description: "Hardened Discord lock screen backed by main-process scrypt + Windows DPAPI vault, DevTools blocking, anti-tamper cloaking, persistent exponential lockout, and a Recovery Key.",
    author: "arg0NNY (hardened by Skycord)",
    version: "2.0.0",
    category: "Privacy & Safety",
    enabledByDefault: false,
    webpack: false,

    start(api) {
        const S = api.settings;
        const h = api.ui.h;

        // ---------- main-process vault IPC bridge ----------
        const pendingPcl = new Map();
        let reqSeq = 0;
        let vaultState = (window.__skycordInfo && window.__skycordInfo.pcl)
            ? Object.assign({ configured: false, locked: false, attempts: 0, delayUntil: 0 }, window.__skycordInfo.pcl)
            : { configured: false, locked: false, attempts: 0, delayUntil: 0 };

        const onPclRes = ev => {
            const d = ev && ev.detail;
            if (!d || typeof d !== "object") return;
            if (d.state && typeof d.state === "object") {
                vaultState = Object.assign({}, vaultState, d.state);
            }
            const cb = d.reqId ? pendingPcl.get(String(d.reqId)) : null;
            if (cb) {
                pendingPcl.delete(String(d.reqId));
                cb(d);
            }
        };
        api.on(window, "skycord-pcl-res", onPclRes);

        function pclCall(op, payload, timeoutMs = 15000) {
            return new Promise(resolve => {
                const reqId = "pcl_" + (++reqSeq) + "_" + Date.now();
                const timer = setTimeout(() => {
                    if (pendingPcl.has(reqId)) {
                        pendingPcl.delete(reqId);
                        resolve({ ok: false, error: "Vault timeout — restart Discord to load updated loader.js" });
                    }
                }, timeoutMs);
                pendingPcl.set(reqId, res => { clearTimeout(timer); resolve(res); });
                try {
                    api.command("pcl:" + op + ":" + JSON.stringify(Object.assign({ reqId }, payload || {})));
                } catch {
                    clearTimeout(timer);
                    pendingPcl.delete(reqId);
                    resolve({ ok: false, error: "IPC unavailable" });
                }
            });
        }

        // ---------- legacy PBKDF2 migration helper (auto-upgrades old config.json hashes to DPAPI scrypt vault) ----------
        const getLegacyData = () => {
            const d = S.get("data", null);
            return (d && typeof d === "object" && d.hash && d.salt) ? d : null;
        };
        const clearLegacyData = () => {
            if (S.get("data", null)) S.set("data", null);
        };
        function safeHexEq(a, b) {
            if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
            let diff = 0;
            for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
            return diff === 0;
        }
        async function verifyLegacyCode(code, d) {
            try {
                const subtle = window.crypto && window.crypto.subtle;
                if (!subtle || !d || !d.hash || !d.salt) return false;
                const salt = Uint8Array.from(String(d.salt).match(/.{2}/g).map(x => parseInt(x, 16)));
                const base = await subtle.importKey("raw", new TextEncoder().encode(code), "PBKDF2", false, ["deriveBits"]);
                const bits = await subtle.deriveBits({ name: "PBKDF2", salt, iterations: Number(d.iterations) || 150000, hash: "SHA-256" }, base, 256);
                const got = Array.prototype.map.call(new Uint8Array(bits), x => ("00" + x.toString(16)).slice(-2)).join("");
                return safeHexEq(got, String(d.hash));
            } catch { return false; }
        }

        // ---------- helpers ----------
        const codeType = () => S.get("codeType", "passphrase");
        const codeLen = () => { const t = codeType(); return t === "4-digit" ? 4 : t === "6-digit" ? 6 : -1; };
        const MAX_LEN = 64;
        const isConfigured = () => !!(vaultState.configured || getLegacyData());

        function scoreStrength(code) {
            const s = String(code || "");
            if (!s) return { label: "", cls: "", pct: 0 };
            let pool = 0;
            if (/[0-9]/.test(s)) pool += 10;
            if (/[a-z]/.test(s)) pool += 26;
            if (/[A-Z]/.test(s)) pool += 26;
            if (/[^a-zA-Z0-9]/.test(s)) pool += 32;
            const bits = s.length * Math.log2(Math.max(2, pool));
            if (s.length < 4 || bits < 16) return { label: "Weak — easy to guess", cls: "weak", pct: 24 };
            if (bits < 28) return { label: "Fair — consider 6+ digits or passphrase", cls: "fair", pct: 50 };
            if (bits < 48) return { label: "Strong", cls: "good", pct: 76 };
            return { label: "Very Strong (scrypt + DPAPI)", cls: "max", pct: 100 };
        }

        const currentUser = () => {
            try { const US = api.stores.get("UserStore"); return US && US.getCurrentUser && US.getCurrentUser(); }
            catch { return null; }
        };
        const userAssets = () => {
            const u = currentUser();
            if (!u) return { avatar: "", name: "Discord Locked" };
            let avatar = "";
            if (u.avatar) {
                const anim = String(u.avatar).startsWith("a_");
                avatar = "https://cdn.discordapp.com/avatars/" + u.id + "/" + u.avatar + (anim ? ".gif" : ".png") + "?size=128";
            } else {
                let idx = 0;
                try { idx = Number((BigInt(u.id) >> 22n) % 6n); } catch { idx = 0; }
                avatar = "https://cdn.discordapp.com/embed/avatars/" + idx + ".png";
            }
            return { avatar, name: u.globalName || u.username || "Discord" };
        };

        // ---------- styles (monochrome black & white matching Skycord) ----------
        api.addStyle(`
.pcl-layout{position:fixed!important;inset:0!important;z-index:2147483647!important;display:flex!important;align-items:center!important;justify-content:center!important;
    overflow:hidden!important;background:#060609!important;color:#f4f4f5!important;opacity:1!important;visibility:visible!important;pointer-events:auto!important;
    font-family:var(--ig-font,"gg sans","Inter",system-ui,sans-serif);-webkit-app-region:no-drag;user-select:none}
.pcl-glow{position:absolute;width:480px;height:480px;border-radius:50%;pointer-events:none;
    background:radial-gradient(circle,rgba(255,255,255,.09) 0%,rgba(255,255,255,.02) 42%,transparent 70%)}
.pcl-card{position:relative;z-index:2;width:min(380px,calc(100vw - 32px));display:flex;flex-direction:column;align-items:center;gap:12px;
    padding:26px 24px 22px;border-radius:18px;background:#0d0d11;border:1px solid rgba(255,255,255,.14);box-shadow:0 30px 90px rgba(0,0,0,.9);
    animation:pcl-in .22s cubic-bezier(.22,1,.36,1) both}
@keyframes pcl-in{from{opacity:0;transform:translate3d(0,12px,0) scale(.97)}to{opacity:1;transform:none}}
.pcl-avatar{width:76px;height:76px;border-radius:50%;background-size:cover;background-position:center;background-color:#18181b;
    border:2px solid rgba(255,255,255,.16);box-shadow:0 10px 30px rgba(0,0,0,.6)}
.pcl-shield{width:54px;height:54px;border-radius:15px;display:flex;align-items:center;justify-content:center;
    background:#ffffff;color:#09090b;box-shadow:0 8px 26px rgba(255,255,255,.16)}
.pcl-shield svg{width:26px;height:26px;fill:currentColor}
.pcl-name{margin:2px 0 0;font-size:18px;font-weight:800;color:#ffffff;letter-spacing:-.02em;text-align:center}
.pcl-sub{margin:0;font-size:12.5px;color:#a1a1aa;white-space:pre-line;text-align:center;line-height:1.45;max-width:320px}
.pcl-badge{padding:2px 9px;border-radius:999px;font:700 10px var(--ig-mono,ui-monospace,monospace);letter-spacing:.06em;text-transform:uppercase;
    background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.14);color:#d4d4d8}
.pcl-inputwrap{display:flex;align-items:center;gap:8px;margin-top:4px;padding:0 6px 0 12px;height:44px;width:100%;box-sizing:border-box;
    border-radius:11px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.13);transition:border-color .18s,box-shadow .18s}
.pcl-inputwrap:focus-within{border-color:#ffffff;box-shadow:0 0 0 3px rgba(255,255,255,.14)}
.pcl-inputwrap.pcl-err{animation:pcl-shake .48s both;border-color:#f25f66!important;box-shadow:0 0 0 3px rgba(242,95,102,.25)!important}
.pcl-lockico{flex:none;color:#a1a1aa;display:inline-flex}
.pcl-input{flex:1;min-width:0;height:100%;border:0;outline:0;background:transparent;color:#ffffff;font-size:15px;letter-spacing:2px;
    font-family:var(--ig-mono,ui-monospace,Consolas,monospace)}
.pcl-input.pcl-rec{letter-spacing:1px;font-size:13px;text-transform:uppercase}
.pcl-input::placeholder{letter-spacing:normal;color:#71717a;font-family:var(--ig-font,system-ui,sans-serif);text-transform:none}
.pcl-input:disabled{opacity:.45}
.pcl-submit{flex:none;width:32px;height:32px;display:flex;align-items:center;justify-content:center;border:0;border-radius:8px;cursor:pointer;
    background:#ffffff;color:#09090b;transition:background-color .15s,transform .1s}
.pcl-submit:hover{background:#e4e4e7}
.pcl-submit:active{transform:scale(.94)}
.pcl-submit:disabled{opacity:.4;cursor:default}
.pcl-meter{width:100%;display:flex;flex-direction:column;gap:5px}
.pcl-meter-bar{width:100%;height:4px;border-radius:999px;background:rgba(255,255,255,.09);overflow:hidden}
.pcl-meter-fill{height:100%;width:0%;border-radius:999px;transition:width .2s ease,background-color .2s ease}
.pcl-meter-fill.weak{background:#f25f66}
.pcl-meter-fill.fair{background:#facc15}
.pcl-meter-fill.good{background:#4ade80}
.pcl-meter-fill.max{background:#ffffff}
.pcl-meter-txt{font-size:11px;color:#a1a1aa;text-align:left}
.pcl-delay{display:none;align-items:center;gap:7px;width:100%;padding:8px 10px;border-radius:9px;box-sizing:border-box;
    background:rgba(250,204,21,.1);border:1px solid rgba(250,204,21,.24);font-size:12px;color:#fde047;line-height:1.35}
.pcl-delay.pcl-on{display:flex}
.pcl-delay.pcl-bad{background:rgba(242,95,102,.12);border-color:rgba(242,95,102,.3);color:#fda4af}
.pcl-link{all:unset;cursor:pointer;font-size:11.5px;font-weight:600;color:#71717a;margin-top:2px;transition:color .15s}
.pcl-link:hover{color:#ffffff}
.pcl-recbox{width:100%;padding:12px 14px;border-radius:11px;box-sizing:border-box;background:rgba(255,255,255,.05);
    border:1px dashed rgba(255,255,255,.25);text-align:center;user-select:all;
    font:700 14.5px/1.4 var(--ig-mono,ui-monospace,Consolas,monospace);letter-spacing:.08em;color:#ffffff}
.pcl-btnrow{display:flex;gap:8px;width:100%;margin-top:4px}
.pcl-btn{all:unset;box-sizing:border-box;flex:1;height:36px;border-radius:9px;display:inline-flex;align-items:center;justify-content:center;gap:7px;
    cursor:pointer;font:700 12.5px var(--ig-font,system-ui,sans-serif);background:#ffffff;color:#09090b;transition:background-color .15s,transform .12s}
.pcl-btn:hover{background:#e4e4e7}
.pcl-btn:active{transform:scale(.97)}
.pcl-btn.sec{background:rgba(255,255,255,.07);color:#e4e4e7;border:1px solid rgba(255,255,255,.14)}
.pcl-btn.sec:hover{background:rgba(255,255,255,.13);color:#ffffff}
@keyframes pcl-shake{10%,90%{transform:translateX(-2px)}20%,80%{transform:translateX(4px)}30%,50%,70%{transform:translateX(-7px)}40%,60%{transform:translateX(7px)}}
`);

        const LOCK_SVG = '<svg viewBox="0 0 24 24" width="15" height="15"><path fill="currentColor" d="M19,10h-1V7.69c0-3.16-2.57-5.72-5.72-5.72H11.8C8.66,1.97,6,4.62,6,7.77V10H5c-0.55,0-1,0.45-1,1v8c0,1.65,1.35,3,3,3h10c1.65,0,3-1.35,3-3v-8C20,10.45,19.55,10,19,10z M8,7.77c0-2.06,1.74-3.8,3.8-3.8h0.48c2.05,0,3.72,1.67,3.72,3.72V10H8V7.77z M12,18c-0.83,0-1.5-0.67-1.5-1.5S11.17,15,12,15s1.5,0.67,1.5,1.5S12.83,18,12,18z"/></svg>';
        const CHECK_SVG = '<svg viewBox="0 0 24 24" width="17" height="17"><path fill="currentColor" d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z"/></svg>';
        const CLOCK_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" style="flex:none"><path fill="currentColor" d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z"/></svg>';

        // ---------- lock orchestration & anti-tamper cloak ----------
        let isLocked = false;
        let overlay = null;
        let cloakStyle = null;
        let tamperObserver = null;
        let tamperInterval = null;
        let focusGuard = null;
        let blockGuard = null;
        let delayTimer = null;
        let deafened = false;

        const getDeaf = () => {
            try { const MES = api.stores.get("MediaEngineStore"); return MES && MES.isSelfDeaf && MES.isSelfDeaf(); } catch { return false; }
        };
        const toggleDeaf = () => {
            try { const m = api.webpack.findByProps(["toggleSelfDeaf"], "toggleSelfDeaf"); if (m && m.toggleSelfDeaf) { m.toggleSelfDeaf(); return true; } } catch { }
            return false;
        };
        const doLogout = () => {
            try { const m = api.webpack.findByProps(["logout", "login"], "logout"); if (m && typeof m.logout === "function") { m.logout(); return true; } } catch { }
            return false;
        };

        function ensureCloak() {
            if (!isLocked) return;
            if (!cloakStyle || !cloakStyle.isConnected) {
                cloakStyle = document.createElement("style");
                cloakStyle.id = "pcl-cloak";
                cloakStyle.textContent = "#app-mount,#skycord-panel,.sc-cmdk-backdrop,.sc-qt-menu{visibility:hidden!important;opacity:0!important;pointer-events:none!important;user-select:none!important}";
                (document.head || document.documentElement).appendChild(cloakStyle);
            }
        }
        function removeCloak() {
            if (cloakStyle) { try { cloakStyle.remove(); } catch { } cloakStyle = null; }
            try { document.querySelectorAll("#pcl-cloak").forEach(e => e.remove()); } catch { }
        }
        function stopTamperGuards() {
            if (tamperObserver) { try { tamperObserver.disconnect(); } catch { } tamperObserver = null; }
            if (tamperInterval) { clearInterval(tamperInterval); tamperInterval = null; }
            if (focusGuard) { try { document.removeEventListener("focusin", focusGuard, true); } catch { } focusGuard = null; }
            if (blockGuard) {
                for (const ev of ["keydown", "keyup", "keypress", "contextmenu", "mousedown", "pointerdown", "wheel"]) {
                    try { window.removeEventListener(ev, blockGuard, true); } catch { }
                }
                blockGuard = null;
            }
            clearInterval(delayTimer); delayTimer = null;
        }
        function teardownUi() {
            stopTamperGuards();
            removeCloak();
            if (overlay) { try { overlay.remove(); } catch { } overlay = null; }
            try { document.querySelectorAll(".pcl-layout").forEach(e => e.remove()); } catch { }
        }

        // ---------- one-time Recovery Key display dialog ----------
        function showRecoveryKeyModal(recoveryKey, onClose) {
            const root = h("div", { class: "pcl-layout" });
            const card = h("div", { class: "pcl-card" });
            const shield = h("div", { class: "pcl-shield" });
            shield.innerHTML = LOCK_SVG;
            const title = h("div", { class: "pcl-name" }, "Save Your Recovery Key");
            const sub = h("div", { class: "pcl-sub" }, "This key is shown ONCE. Save it somewhere safe — it is the only way to unlock Discord if you forget your passcode.");
            const box = h("div", { class: "pcl-recbox" }, recoveryKey);
            const copyBtn = h("button", { type: "button", class: "pcl-btn sec" }, "Copy Key");
            copyBtn.addEventListener("click", () => {
                try { navigator.clipboard.writeText(recoveryKey); } catch { }
                copyBtn.textContent = "Copied ✓";
                setTimeout(() => { if (copyBtn.isConnected) copyBtn.textContent = "Copy Key"; }, 1800);
            });
            const doneBtn = h("button", { type: "button", class: "pcl-btn" }, "I Saved It");
            doneBtn.addEventListener("click", () => {
                root.remove();
                if (typeof onClose === "function") onClose();
            });
            card.append(shield, title, sub, box, h("div", { class: "pcl-btnrow" }, copyBtn, doneBtn));
            root.append(h("div", { class: "pcl-glow" }), card);
            (document.body || document.documentElement).appendChild(root);
        }

        // ---------- modal overlay: "unlock" | "setup" | "verify-clear" ----------
        function openLocker(mode, onDone) {
            if (overlay) return;
            const { avatar, name } = userAssets();
            const isUnlock = mode === "unlock";
            const isSetup = mode === "setup";
            const isVerifyClear = mode === "verify-clear";
            const needsCurrent = (isSetup && isConfigured()) || isVerifyClear;
            let stage = needsCurrent ? "current" : (isSetup ? "new" : "unlock");
            let currentCode = "";
            let newCode = "";
            let useRecovery = false;

            const len = codeLen();
            overlay = h("div", { class: "pcl-layout" });
            const card = h("div", { class: "pcl-card" });
            const topEl = avatar
                ? (() => { const a = h("div", { class: "pcl-avatar" }); a.style.backgroundImage = "url('" + avatar.replace(/'/g, "%27") + "')"; return a; })()
                : (() => { const s = h("div", { class: "pcl-shield" }); s.innerHTML = LOCK_SVG; return s; })();
            const nm = h("div", { class: "pcl-name" }, isUnlock ? name : (isVerifyClear ? "Remove Passcode" : (needsCurrent ? "Change Passcode" : "Set Up Passcode")));
            const badge = h("div", { class: "pcl-badge" }, "scrypt · DPAPI Vault");
            const sub = h("div", { class: "pcl-sub" });
            const wrap = h("div", { class: "pcl-inputwrap" });
            const lk = h("span", { class: "pcl-lockico" }); lk.innerHTML = LOCK_SVG;
            const input = h("input", { class: "pcl-input", type: "password", placeholder: "Passcode", autocomplete: "off", spellcheck: "false" });
            input.setAttribute("maxlength", String(MAX_LEN));
            const submit = h("button", { class: "pcl-submit", type: "button", title: "Submit" }); submit.innerHTML = CHECK_SVG;

            const meterWrap = h("div", { class: "pcl-meter", style: "display:none" });
            const meterFill = h("div", { class: "pcl-meter-fill" });
            const meterTxt = h("div", { class: "pcl-meter-txt" });
            meterWrap.append(h("div", { class: "pcl-meter-bar" }, meterFill), meterTxt);

            const delay = h("div", { class: "pcl-delay" });
            const delayTxt = h("span");
            delay.innerHTML = CLOCK_SVG; delay.appendChild(delayTxt);

            const recToggle = h("button", { type: "button", class: "pcl-link" }, "Forgot passcode? Use Recovery Key");
            const cancelBtn = !isUnlock ? h("button", { type: "button", class: "pcl-link" }, "Cancel") : null;

            wrap.append(lk, input, submit);
            card.append(topEl, nm, badge, sub, wrap, meterWrap, delay, recToggle);
            if (cancelBtn) card.append(cancelBtn);
            overlay.append(h("div", { class: "pcl-glow" }), card);

            const syncModeUi = () => {
                const showRecLink = (stage === "unlock" || stage === "current") && vaultState.configured;
                recToggle.style.display = showRecLink ? "" : "none";
                recToggle.textContent = useRecovery ? "Back to passcode" : "Forgot passcode? Use Recovery Key";
                input.classList.toggle("pcl-rec", useRecovery);
                input.type = useRecovery ? "text" : "password";
                if (useRecovery) {
                    input.placeholder = "SC-XXXX-XXXX-XXXX-XXXX";
                    input.removeAttribute("inputmode");
                } else {
                    input.placeholder = stage === "confirm" ? "Re-enter passcode" : (len > 0 && stage !== "current" ? (len + "-digit PIN") : "Enter passcode");
                    if (len > 0 && stage !== "current") input.setAttribute("inputmode", "numeric");
                    else input.removeAttribute("inputmode");
                }
                meterWrap.style.display = stage === "new" ? "" : "none";
                if (stage === "current") sub.textContent = useRecovery ? "Enter your Recovery Key to verify identity." : "Enter your current passcode to continue.";
                else if (stage === "new") sub.textContent = len > 0 ? ("Choose a new " + len + "-digit PIN.") : "Choose a strong passcode (4–64 characters, press Enter).";
                else if (stage === "confirm") sub.textContent = "Re-enter your new passcode to confirm.";
                else sub.textContent = useRecovery ? "Enter your Recovery Key (SC-XXXX-XXXX-XXXX-XXXX)." : "Discord is locked. Enter your passcode to continue.";
            };
            syncModeUi();

            recToggle.addEventListener("click", () => {
                useRecovery = !useRecovery;
                input.value = "";
                syncModeUi();
                try { input.focus(); } catch { }
            });

            const mountOverlay = () => {
                if (!overlay) return;
                const host = document.body || document.documentElement;
                if (!overlay.isConnected) host.appendChild(overlay);
                overlay.style.display = "flex";
                overlay.style.opacity = "1";
                overlay.style.visibility = "visible";
                overlay.style.pointerEvents = "auto";
            };
            mountOverlay();
            if (isUnlock) ensureCloak();
            setTimeout(() => { try { input.focus(); } catch { } }, 30);

            // Capture-phase guards: block all interaction & shortcuts outside the lock card
            focusGuard = e => {
                if (!overlay || overlay.contains(e.target)) return;
                e.stopImmediatePropagation();
                try { input.focus(); } catch { }
            };
            document.addEventListener("focusin", focusGuard, true);

            blockGuard = e => {
                if (!overlay) return;
                if (e.type === "contextmenu") { e.preventDefault(); e.stopImmediatePropagation(); return; }
                if (overlay.contains(e.target)) {
                    if (e.type === "keydown") {
                        const k = String(e.key || "").toLowerCase();
                        const ctrl = e.ctrlKey || e.metaKey;
                        if (k === "f12" || k === "f5" || (ctrl && e.shiftKey && (k === "i" || k === "j" || k === "c" || k === "r")) || (ctrl && k === "r") || (e.altKey && k === "k")) {
                            e.preventDefault(); e.stopImmediatePropagation();
                        }
                    }
                    return;
                }
                e.preventDefault();
                e.stopImmediatePropagation();
            };
            if (isUnlock) {
                for (const ev of ["keydown", "keyup", "keypress", "contextmenu", "mousedown", "pointerdown", "wheel"]) {
                    window.addEventListener(ev, blockGuard, true);
                }
                // Anti-tamper MutationObserver + 250ms watchdog: re-attaches cloak & lock screen if removed/hidden
                const guardTick = () => {
                    if (!isLocked) return;
                    ensureCloak();
                    if (overlay) {
                        const cs = getComputedStyle(overlay);
                        if (!overlay.isConnected || cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) < 0.9) {
                            mountOverlay();
                        }
                    }
                };
                try {
                    tamperObserver = new MutationObserver(guardTick);
                    tamperObserver.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "class"] });
                } catch { }
                tamperInterval = setInterval(guardTick, 250);
            }

            let done = false;
            const finish = (success, extra) => {
                if (done) return;
                done = true;
                teardownUi();
                try { if (typeof onDone === "function") onDone(success, extra); } catch (e) { api.log("onDone err: " + (e && e.message)); }
            };
            if (cancelBtn) cancelBtn.addEventListener("click", () => finish(false));

            const showErr = (msg, isBad) => {
                delay.classList.add("pcl-on");
                delay.classList.toggle("pcl-bad", !!isBad);
                delayTxt.textContent = msg;
            };
            const shakeErr = (msg) => {
                input.value = "";
                wrap.classList.remove("pcl-err"); void wrap.offsetWidth; wrap.classList.add("pcl-err");
                setTimeout(() => wrap.classList.remove("pcl-err"), 520);
                if (msg) showErr(msg, true);
            };
            const refreshDelay = () => {
                if (vaultState.delayUntil && Date.now() < vaultState.delayUntil) {
                    const left = Math.ceil((vaultState.delayUntil - Date.now()) / 1000);
                    showErr("Too many wrong tries (" + vaultState.attempts + "). Wait " + left + (left === 1 ? " second." : " seconds."), false);
                    input.disabled = true;
                    submit.disabled = true;
                    return true;
                }
                if (input.disabled && !checking) {
                    input.disabled = false;
                    submit.disabled = false;
                    delay.classList.remove("pcl-on", "pcl-bad");
                    try { input.focus(); } catch { }
                }
                return false;
            };

            let checking = false;
            const accept = async (raw) => {
                const code = String(raw != null ? raw : input.value);
                if (!code || input.disabled || checking) return;
                checking = true;
                submit.disabled = true;
                try {
                    if (stage === "current") {
                        // Verify against vault (or legacy PBKDF2 hash) before allowing change/clear
                        let ok = false;
                        if (vaultState.configured) {
                            const r = await pclCall("unlock", { code, isRecovery: useRecovery });
                            ok = !!(r && r.ok && r.unlocked);
                            if (!ok) {
                                shakeErr(r && r.rateLimited ? "Locked out — wait before retrying." : "Incorrect current passcode.");
                                refreshDelay();
                                return;
                            }
                        } else {
                            const leg = getLegacyData();
                            ok = leg ? await verifyLegacyCode(code, leg) : true;
                            if (!ok) { shakeErr("Incorrect current passcode."); return; }
                        }
                        currentCode = code;
                        useRecovery = false;
                        if (isVerifyClear) {
                            if (vaultState.configured) {
                                const cr = await pclCall("clear", { currentCode });
                                if (!cr || !cr.ok) { shakeErr((cr && cr.error) || "Could not remove passcode."); return; }
                            }
                            clearLegacyData();
                            finish(true, { cleared: true });
                            return;
                        }
                        stage = "new";
                        input.value = "";
                        delay.classList.remove("pcl-on", "pcl-bad");
                        syncModeUi();
                        return;
                    }

                    if (stage === "new") {
                        if (code.length < 4) { shakeErr("Passcode must be at least 4 characters."); return; }
                        newCode = code;
                        stage = "confirm";
                        input.value = "";
                        delay.classList.remove("pcl-on", "pcl-bad");
                        syncModeUi();
                        return;
                    }

                    if (stage === "confirm") {
                        if (code !== newCode) { shakeErr("Passcodes don't match — try again."); return; }
                        const res = await pclCall("setup", { code: newCode, currentCode });
                        if (!res || !res.ok) { shakeErr((res && res.error) || "Could not save passcode."); return; }
                        clearLegacyData();
                        finish(true, { recoveryKey: res.recoveryKey });
                        return;
                    }

                    // Unlock stage
                    if (vaultState.configured) {
                        const res = await pclCall("unlock", { code, isRecovery: useRecovery });
                        if (res && res.ok && res.unlocked) {
                            finish(true, { usedRecovery: !!res.usedRecovery });
                            return;
                        }
                        shakeErr(useRecovery ? "Invalid recovery key." : "Wrong passcode.");
                        refreshDelay();
                    } else {
                        // Legacy PBKDF2 unlock -> auto-migrate to main-process DPAPI scrypt vault
                        const leg = getLegacyData();
                        if (leg && await verifyLegacyCode(code, leg)) {
                            const mig = await pclCall("setup", { code });
                            if (mig && mig.ok) clearLegacyData();
                            finish(true, { migratedRecoveryKey: mig && mig.recoveryKey });
                            return;
                        }
                        vaultState.attempts = (vaultState.attempts || 0) + 1;
                        if (vaultState.attempts >= 3) vaultState.delayUntil = Date.now() + Math.min(120000, 5000 * Math.pow(2, vaultState.attempts - 3));
                        shakeErr("Wrong passcode.");
                        refreshDelay();
                    }

                    // Optional auto-logout on repeated wrong attempts
                    const logoutAfter = Number(S.get("logoutAfter", 0));
                    if (isUnlock && logoutAfter > 0 && vaultState.attempts >= logoutAfter) {
                        input.disabled = true;
                        submit.disabled = true;
                        showErr("Too many wrong tries — logging out of Discord…", true);
                        const ok = doLogout();
                        if (ok) {
                            await pclCall("logout-reset", {});
                            finish(true, { loggedOut: true });
                        } else {
                            showErr("Couldn't log out automatically — Discord stays locked.", true);
                        }
                    }
                } catch (e) {
                    api.log("passcode error: " + (e && e.message));
                    shakeErr("Verification error — try again.");
                } finally {
                    checking = false;
                    if (!refreshDelay()) submit.disabled = false;
                }
            };

            input.addEventListener("input", () => {
                if (stage === "new") {
                    const st = scoreStrength(input.value);
                    meterFill.className = "pcl-meter-fill " + st.cls;
                    meterFill.style.width = st.pct + "%";
                    meterTxt.textContent = st.label;
                }
                if (!useRecovery && len > 0 && (stage === "unlock" || stage === "new" || stage === "confirm") && input.value.length >= len) {
                    accept(input.value);
                }
            });
            input.addEventListener("keydown", e => {
                e.stopPropagation();
                if (e.key === "Enter") { e.preventDefault(); accept(input.value); }
                if (e.key === "Escape" && !isUnlock) { e.preventDefault(); finish(false); }
            });
            input.addEventListener("keyup", e => e.stopPropagation());
            submit.addEventListener("click", () => accept(input.value));

            delayTimer = setInterval(refreshDelay, 400);
            refreshDelay();
        }

        function lock() {
            if (isLocked || overlay || !isConfigured()) return;
            // Close any open Skycord overlays immediately before cloaking
            try { const p = document.getElementById("skycord-panel"); if (p) p.remove(); } catch { }
            try { document.querySelectorAll(".sc-cmdk-backdrop,.sc-qt-menu").forEach(e => e.remove()); } catch { }
            isLocked = true;
            deafened = false;
            if (S.get("deafenWhileLocked", false) && !getDeaf()) deafened = toggleDeaf();
            if (vaultState.configured) pclCall("lock", {}).catch(() => { });
            openLocker("unlock", (ok, extra) => {
                isLocked = false;
                if (deafened) { toggleDeaf(); deafened = false; }
                if (extra && extra.migratedRecoveryKey) {
                    showRecoveryKeyModal(extra.migratedRecoveryKey, () => api.toast("Passcode upgraded to scrypt + DPAPI vault!", "#4ade80", 3200));
                } else if (extra && extra.usedRecovery) {
                    api.toast("Unlocked with Recovery Key — change your passcode if needed.", "#fde047", 3500);
                }
            });
        }

        this.__lock = lock;
        this.__hasCode = isConfigured;
        this.__isVaultBacked = () => !!vaultState.configured;
        this.__openEditor = (onSaved) => {
            if (overlay || isLocked) return;
            openLocker("setup", (ok, extra) => {
                if (ok) {
                    const done = () => {
                        api.toast("Passcode saved in encrypted vault", "#4ade80", 2200);
                        if (typeof onSaved === "function") onSaved();
                    };
                    if (extra && extra.recoveryKey) showRecoveryKeyModal(extra.recoveryKey, done);
                    else done();
                }
            });
        };
        this.__clearCode = (onCleared) => {
            if (overlay || isLocked || !isConfigured()) return;
            openLocker("verify-clear", (ok) => {
                if (ok) {
                    api.toast("Passcode removed", "#9dbfea", 2000);
                    if (typeof onCleared === "function") onCleared();
                }
            });
        };

        // ---------- auto-lock on inactivity ----------
        let autolock = null;
        const resetAutolock = () => {
            clearTimeout(autolock);
            autolock = null;
            const secs = Number(S.get("autolockSeconds", 0));
            if (!secs || !isConfigured()) return;
            autolock = setTimeout(() => lock(), secs * 1000);
        };
        this.__resetAutolock = resetAutolock;
        let lastActivity = 0;
        const activity = () => {
            const now = Date.now();
            if (now - lastActivity < 2000) return;
            lastActivity = now;
            if (!isLocked) resetAutolock();
        };
        api.on(window, "mousemove", activity);
        api.on(window, "mousedown", activity);
        api.on(window, "keydown", activity);
        api.cleanup(() => clearTimeout(autolock));
        resetAutolock();

        // ---------- keybind ----------
        const parseKeybind = str => String(str || "control+l").toLowerCase().split("+").map(k => k.trim()).filter(Boolean);
        const typingInField = () => {
            const a = document.activeElement;
            if (!a) return false;
            const tag = (a.tagName || "").toLowerCase();
            return tag === "input" || tag === "textarea" || a.isContentEditable === true;
        };
        api.on(window, "keydown", e => {
            if (isLocked || e.repeat || ["Control", "Shift", "Alt", "Meta"].includes(e.key)) return;
            if (!overlay && typingInField()) return;
            const combo = parseKeybind(S.get("keybind", "control+l"));
            const pressed = [];
            if (e.ctrlKey) pressed.push("control");
            if (e.shiftKey) pressed.push("shift");
            if (e.altKey) pressed.push("alt");
            const key = e.key.toLowerCase();
            if (!["control", "shift", "alt"].includes(key)) pressed.push(key);
            if (combo.slice().sort().join("|") === pressed.slice().sort().join("|")) {
                e.preventDefault(); e.stopPropagation();
                if (isConfigured()) lock();
                else api.toast("Set a passcode first (Skycord → Passcode Lock)", "#e8c478", 2600);
            }
        }, true);

        // ---------- hide notification content while locked (deferred until webpack is ready) ----------
        let notifPatched = false;
        const tryPatchNotif = () => {
            if (notifPatched) return;
            try {
                const NM = api.webpack && api.webpack.findByProps(["showNotification"], "showNotification", "hasPermission");
                if (NM && typeof NM.showNotification === "function" && api.patch) {
                    notifPatched = true;
                    api.patch(NM, "showNotification", orig => function (...args) {
                        if (isLocked && S.get("hideNotifications", true)) {
                            args[1] = "New notification";
                            args[2] = "You have a new notification.";
                            if (args[4] && args[4].onClick) args[4].onClick = () => { };
                        }
                        return orig.apply(this, args);
                    });
                }
            } catch { }
        };
        const notifPoll = setInterval(() => { tryPatchNotif(); if (notifPatched) clearInterval(notifPoll); }, 1500);
        setTimeout(() => clearInterval(notifPoll), 30000);
        tryPatchNotif();

        // ---------- immediate lock if Discord was restarted while locked OR "Lock on startup" is ON ----------
        if (vaultState.locked || (isConfigured() && S.get("lockOnStartup", false))) {
            lock();
        } else {
            // Sync live vault state asynchronously in case of soft Ctrl+R reload
            pclCall("status", {}).then(res => {
                if (res && res.ok && res.state && res.state.locked && !isLocked) lock();
            }).catch(() => { });
        }

        api.cleanup(() => {
            clearInterval(notifPoll);
            this.__lock = null; this.__openEditor = null; this.__hasCode = null;
            this.__clearCode = null; this.__resetAutolock = null; this.__isVaultBacked = null;
            if (!isLocked) teardownUi();
        });
        api.log("Passcode Lock v2 started (" + (vaultState.configured ? "scrypt+DPAPI vault" : getLegacyData() ? "legacy hash — unlocks will auto-upgrade" : "no passcode set") + ")");
        return true;
    },

    options(api) {
        const h = api.ui.h;
        const self = this;
        const has = () => {
            if (self.__hasCode) return !!self.__hasCode();
            const infoPcl = window.__skycordInfo && window.__skycordInfo.pcl;
            const leg = api.settings.get("data", null);
            return !!((infoPcl && infoPcl.configured) || (leg && typeof leg === "object" && leg.hash));
        };
        const ensureEnabledThen = fn => {
            if (self.__openEditor) { fn(); return; }
            try {
                if (window.Skycord && typeof window.Skycord.enable === "function") {
                    window.Skycord.enable("passcode-lock", true);
                }
            } catch { }
            setTimeout(() => {
                if (self.__openEditor) fn();
                else api.toast("Turn Passcode Lock ON first, then try again.", "#e8c478", 2400);
            }, 35);
        };

        const row = h("div", { style: "display:flex;gap:10px;flex-wrap:wrap;margin:2px 0 4px" });
        const setBtn = h("button", { type: "button", class: "fc-btn", style: "height:32px" }, has() ? "Change passcode" : "Set up passcode");
        const lockBtn = h("button", { type: "button", class: "fc-btn sec", style: "height:32px" }, "Lock now");
        const clearBtn = h("button", { type: "button", class: "fc-btn sec", style: "height:32px" }, "Remove passcode");
        const refresh = () => { setBtn.textContent = has() ? "Change passcode" : "Set up passcode"; clearBtn.style.display = has() ? "" : "none"; };
        setBtn.addEventListener("click", () => ensureEnabledThen(() => { if (self.__openEditor) self.__openEditor(refresh); }));
        lockBtn.addEventListener("click", () => {
            if (!has()) { api.toast("Set a passcode first", "#e8c478", 2200); return; }
            ensureEnabledThen(() => { if (self.__lock) self.__lock(); });
        });
        clearBtn.addEventListener("click", () => {
            if (!has()) return;
            ensureEnabledThen(() => { if (self.__clearCode) self.__clearCode(refresh); });
        });
        refresh();
        row.append(setBtn, lockBtn, clearBtn);

        return [
            row,
            api.ui.note("Protected by memory-hard scrypt (N=65536) + Windows DPAPI encrypted vault, main-process DevTools blocking, #app-mount cloaking, persistent exponential lockout, and a one-time Recovery Key. Changing or removing your passcode requires verifying your current code."),
            api.ui.row("Code type", api.ui.select([
                ["passphrase", "Passphrase / Alphanumeric (Recommended)"],
                ["6-digit", "6-digit numeric PIN"],
                ["4-digit", "4-digit numeric PIN (Weakest)"]
            ], api.settings.get("codeType", "passphrase"), v => api.settings.set("codeType", v))),
            api.ui.row("Lock keybind", api.ui.input(api.settings.get("keybind", "control+l"), v => api.settings.set("keybind", String(v).trim() || "control+l"), "control+l")),
            api.ui.row("Auto-lock after being away for", api.ui.select([["0", "Disabled"], ["60", "1 minute"], ["300", "5 minutes"], ["3600", "1 hour"], ["18000", "5 hours"]],
                String(api.settings.get("autolockSeconds", 0)), v => { api.settings.set("autolockSeconds", Number(v)); if (self.__resetAutolock) self.__resetAutolock(); })),
            api.ui.row("Lock on startup", api.ui.toggle(api.settings.get("lockOnStartup", false), v => api.settings.set("lockOnStartup", v))),
            api.ui.row("Hide notification content while locked", api.ui.toggle(api.settings.get("hideNotifications", true), v => api.settings.set("hideNotifications", v))),
            api.ui.row("Deafen while locked", api.ui.toggle(api.settings.get("deafenWhileLocked", false), v => api.settings.set("deafenWhileLocked", v))),
            api.ui.row("Log out of Discord on wrong passcode", api.ui.select([["0", "Never"], ["3", "After 3 wrong tries"], ["5", "After 5 wrong tries"], ["8", "After 8 wrong tries"]],
                String(api.settings.get("logoutAfter", 0)), v => api.settings.set("logoutAfter", Number(v)))),
            api.ui.note("Exponential cooldown (5s → 15s → 30s → 60s → 120s) and lock state persist across Discord restarts. Keep your Recovery Key saved in case you forget your passcode.")
        ];
    }
});
